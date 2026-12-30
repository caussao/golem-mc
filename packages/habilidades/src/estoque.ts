import type { LugarDeBau, Relevo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { type BauVisto, casaDoItem, combinarTipos, escolherBau, faltaPor, type ForaDoLugar, foraDoLugar, pilhasDe, repartidos, type TipoDeBau, tipoDoItem, verBaus } from "./baus.ts";
import { centro, type Contexto, distancia, esperarAte, Falha, noPlano, texto } from "./contexto.ts";
import { aoRelento, bauEm, deixarNoBau, meusBaus, porBau, sumiuBau, tirarParaArrumar } from "./guardar.ts";
import { recolher } from "./fabricar.ts";
import { aoEncher, cabeNaMochila, eCrua, forca, maxPilha, tenho } from "./inventario.ts";
import { aguardarTrajeto, irPara } from "./mover.ts";
import { escurecendo, horaDeVoltar, indefesoNoEscuro, naSuperficie, PERTO_NO_ESCURO } from "./noite.ts";
import { entregaEsperaODia } from "./subsolo.ts";
import { ficaComigo, guardarTudo } from "./passeios.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { lerRelevo } from "./terreno.ts";
import { vestir } from "./vestir.ts";

/** O que fica com ele de cada ferramenta: uma em uso e outra para quando ela quebrar. */
const COTA: Readonly<Record<string, number>> = { pickaxe: 2, axe: 2, shovel: 2, sword: 1, hoe: 1 };
const FERRAMENTA = /_(pickaxe|axe|shovel|sword|hoe)$/;
const ARMADURA = /_(?:helmet|chestplate|leggings|boots)$/;
/** Quanto de cada coisa ele leva consigo ao sair do estoque: o do dia a dia, o que ainda vai ao fogo, e com que acender. */
export const carrego = (i: string): number => (eCrua(i) || i.startsWith("raw_") ? maxPilha(i) : i === "coal" || i === "charcoal" ? 16 : /^(crafting_table|furnace|chest)$|^(?:water_)?bucket$/.test(i) ? 1 : ficaComigo(i));

/** O mesmo, olhando o que ele tem: das ferramentas repetidas, só as melhores; armadura, só a que veste. */
export function deUso(itens: ReadonlyMap<string, number>): (item: string) => number {
	const cota = { ...COTA };
	const ficam = new Map<string, number>();
	for (const [i, n] of [...itens].sort((a, b) => forca(b[0]) - forca(a[0]))) {
		const classe = FERRAMENTA.exec(i)?.[1];
		if (!classe) continue;
		ficam.set(i, Math.min(n, cota[classe]!));
		cota[classe]! -= ficam.get(i)!;
	}
	return (i) => ficam.get(i) ?? (ARMADURA.test(i) ? 0 : carrego(i));
}

/** Vai para perto dos baús, de onde dá para ver quais estão de pé. */
async function aproximar(ctx: Contexto, lugares: readonly Pos[]): Promise<void> {
	const e = await ctx.corpo.estado();
	const [perto] = [...lugares].sort((a, b) => distancia(a, e) - distancia(b, e));
	if (perto && distancia(e, perto) > 20) await irPara(ctx, centro(perto), { alcance: 3, prazo: 90 + distancia(e, perto) });
}

const verAgora = async (ctx: Contexto, lugares: readonly LugarDeBau[]) => verBaus(ctx, (await ctx.corpo.estado()).dimensao, lugares, await ctx.corpo.blocos([...lugares, ...lugares.flatMap((p) => p.outra ?? [])]), await aoRelento(ctx, lugares));

/** Até aqui, um baú da equipe largado no mato entra na arrumação mesmo sem estar na lista do chefe. */
const PERTO_DA_VILA = 64;
const largados = (ctx: Contexto, dimensao: string, lugares: readonly Pos[]) => meusBaus(ctx, dimensao)
	.filter((l) => l.dados.relento === true && distancia(l, lugares[0]!) < PERTO_DA_VILA && !lugares.some((p) => distancia(p, l) < 1)).map(({ x, y, z }): Pos => ({ x, y, z }));

/** Leva embora o baú vazio que estava no mato: o próximo a ser posto, debaixo de um teto, é ele. */
async function levarOBau(ctx: Contexto, qual: Pos): Promise<void> {
	const { dimensao } = await ctx.corpo.estado(), { onde, outra } = await bauEm(ctx, qual);
	// Do duplo, a metade que ninguém tem anotada sai primeiro: se algo o parar no meio, a que fica ainda é de alguém.
	if (outra) await recolher(ctx, outra, "chest");
	await recolher(ctx, onde, "chest");
	const [b] = await ctx.corpo.blocos([onde]);
	if (b?.carregado && b.id !== "chest") {
		sumiuBau(ctx, dimensao, onde);
		ctx.registrar(`tirei o baú do mato, em ${texto(onde)}: ele vai para debaixo de um teto`);
	}
}

const DESISTE = 3;
/** Daqui para cima, chegar ao baú pede mais tempo do que atravessar a sala. */
const LONGE_DO_BAU = 20;

/** Dá para fazer um baú com o que ele leva, sem sair daqui. */
export const daParaUmBau = (itens: ReadonlyMap<string, number>) => [...itens].reduce((s, [i, n]) => s + (i.endsWith("_planks") ? n : /_(?:log|stem|wood|hyphae)$/.test(i) ? n * 4 : 0), 0) >= 8;

/**
 * Leva o que passa de `fica` aos baús da equipe, cada coisa ao baú do seu tipo, do mais perto ao mais longe.
 * `falta-bau`: é hora de um baú novo, e ele não tem um. `cheio`: nenhum serve mais. `criar`: pode pedir baú novo.
 */
export async function guardarPorTipo(ctx: Contexto, lugares: readonly LugarDeBau[], fica: (item: string) => number, criar = true): Promise<"pronto" | "falta-bau" | "cheio"> {
	const sobra = async () => [...(await tenho(ctx))].filter(([i, n]) => n > fica(i)).map(([i, n]): [string, number] => [i, n - fica(i)]);
	const fora = new Set<string>();
	let seguidas = 0;
	if ((await sobra()).length === 0) return "pronto";
	await aproximar(ctx, lugares);
	for (let volta = 0; volta < 60; volta++) {
		const levar = await sobra();
		if (levar.length === 0) return "pronto";
		const itens = await tenho(ctx);
		const baus = (await verAgora(ctx, lugares)).filter((b) => !fora.has(b.chave));
		const novo = (itens.get("chest") ?? 0) > 0;
		const dePe = baus.filter((b) => b.dePe);
		const destinos = new Map<BauVisto, [TipoDeBau, Map<string, number>]>();
		let falta = false;
		for (const tipo of new Set(levar.map(([i]) => tipoDoItem(i)))) {
			const doTipo = new Map(levar.filter(([i]) => tipoDoItem(i) === tipo));
			// Cada coisa vai para junto das iguais; o que ainda não tem onde fica segue a regra do tipo.
			const casas = new Map([...doTipo.keys()].map((i) => [i, casaDoItem(i, dePe)]));
			for (const casa of new Set(casas.values())) if (casa && !destinos.has(casa)) destinos.set(casa, [tipo, new Map([...doTipo].filter(([i]) => casas.get(i) === casa))]);
			const destes = new Map([...doTipo].filter(([i]) => !casas.get(i)));
			if (destes.size === 0) continue;
			let bau = escolherBau(tipo, destes, baus);
			if (bau && faltaPor(bau, destes) && !novo) {
				// Sem baú nem madeira à mão, um baú de outra coisa ainda é melhor que o chão.
				const outro = criar && daParaUmBau(itens) ? undefined : escolherBau(tipo, destes, dePe.map(({ crescer: _, ...b }) => b));
				if (!outro || (!criar && outro.tipo && outro.tipo !== tipo && outro.tipo !== "diversos")) falta ||= criar;
				bau = outro && baus.find((b) => b.chave === outro.chave);
			}
			// Dois tipos no mesmo baú: um de cada vez, que o primeiro pode mudar o que cabe.
			if (bau && !destinos.has(bau)) destinos.set(bau, [tipo, destes]);
		}
		const e = await ctx.corpo.estado();
		const [vez] = [...destinos].sort((a, b) => distancia(a[0].onde, e) - distancia(b[0].onde, e));
		if (!vez) return falta ? "falta-bau" : "cheio";
		const [bau, [tipo, destes]] = vez;
		const tinha = [...itens.values()].reduce((s, n) => s + n, 0);
		try {
			const falta = faltaPor(bau, destes), longe = distancia(e, bau.onde);
			if (falta || longe > LONGE_DO_BAU) await irPara(ctx, centro(falta ?? bau.onde), { alcance: 3, ...(longe > LONGE_DO_BAU ? { prazo: 90 + longe } : {}) });
			let onde = bau.onde;
			if (falta) {
				onde = await porBau(ctx, falta, bau.tipo ?? tipo, { ...(bau.frente ? { frente: bau.frente } : {}), ...(bau.dePe ? { par: bau.onde } : {}) });
				ctx.registrar(bau.dePe ? `dobrei o baú de ${tipo} em ${texto(onde)}` : `pus um baú para ${tipo} em ${texto(onde)}`);
			}
			const deixou = await deixarNoBau(ctx, onde, tipo, destes, bau.tipo !== undefined && bau.tipo !== tipo);
			// Nada saiu da mochila: insistir neste baú não adianta.
			if (deixou && [...(await tenho(ctx)).values()].reduce((s, n) => s + n, 0) >= tinha) fora.add(bau.chave);
			seguidas = 0;
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(`o baú em ${texto(bau.onde)} fica para depois: ${x.message}`);
			fora.add(bau.chave);
			// Cada um que não abre custa segundos, e a fila tem dezenas: se nenhum abre, o problema não é o baú.
			if (++seguidas >= DESISTE) return "cheio";
		}
	}
	return "cheio";
}

/** Recolhe o que está caído em volta dos baús, enquanto couber. Devolve se pegou algo. */
async function recolherDoChao(ctx: Contexto): Promise<boolean> {
	const soma = async () => [...(await tenho(ctx)).values()].reduce((s, n) => s + n, 0);
	const antes = await soma();
	const tentados = new Set<string>();
	for (let vez = 0; vez < 24; vez++) {
		const e = await ctx.corpo.estado();
		const pilhas = await ctx.corpo.inventario();
		const [c] = (await ctx.corpo.entidades(NO_CHAO, ["item"])).filter((x) => Math.abs(x.y - e.y) <= 3 && !tentados.has(x.uuid) && x.item && cabeNaMochila(pilhas, x.item.id)).sort((a, b) => a.distancia - b.distancia);
		if (!c) break;
		tentados.add(c.uuid);
		// Só andando: por um item ele não cava o chão nem a parede do armazém.
		if (c.distancia > 1.1 && !(await ctx.corpo.ir({ x: c.x, y: c.y + 0.2, z: c.z }, { alcance: 0.6, segundos: 15, cavar: false, empilhar: false }))) continue;
		if (c.distancia > 1.1) await aguardarTrajeto(ctx, 15);
		await esperarAte(ctx, 700, async () => !(await ctx.corpo.entidades(NO_CHAO, ["item"])).some((x) => x.uuid === c.uuid));
	}
	const pegou = await soma() - antes;
	if (pegou > 0) ctx.registrar(`recolhi ${pegou} itens caídos no chão`);
	return pegou > 0;
}
const NO_CHAO = 9;

/**
 * Leva `quantidade` do item para o estoque comum, ao baú do tipo dele. Quem chega primeiro põe o baú.
 * `falta-bau`: ele não tem um para pôr.
 */
export async function abastecer(ctx: Contexto, item: string, quantidade: number, lugares: readonly LugarDeBau[]): Promise<"pronto" | "falta-bau"> {
	// O chefe ainda procura onde vai ser a vila: isto segue na mochila.
	if (lugares.length === 0) return "pronto";
	const tem = (await tenho(ctx)).get(item) ?? 0;
	/** Quanto fica com ele depois de entregar. */
	const fica = Math.max(0, tem - quantidade);
	const r = await guardarPorTipo(ctx, lugares, (i) => (i === item ? fica : Infinity));
	if (r === "falta-bau") return r;
	if (r === "cheio") throw new Falha("não há lugar no estoque comum");
	ctx.registrar(`deixei ${Math.min(tem, quantidade)} ${item} no estoque, em ${texto(await ctx.corpo.estado())}`);
	// Já que está ali, deixa também o que só pesa: outro da equipe usa. Só nos baús que já existem.
	const uso = deUso(await tenho(ctx));
	await guardarPorTipo(ctx, lugares, (i) => (i === item ? Infinity : uso(i)), false);
	return "pronto";
}

/** Com tantas pilhas na mochila, o que ele for buscar já não cabe direito. */
const PESADA = 22;
/** Mais longe do que isto, a volta até os baús custa mais do que ajuda. */
const PERTO_DO_ESTOQUE = 120;
/** Tão abaixo dos baús, ele já está na mina: subir só para isso custa a viagem toda. */
const NO_FUNDO = 20;

/** O que é do serviço de agora: `true`, tudo; um número, até tantos. */
export type Leva = (item: string) => boolean | number;
export const comLeva = (leva: Leva, uso: (item: string) => number) => (i: string) => {
	const l = leva(i);
	return l === true ? Infinity : Math.max(l === false ? 0 : l, uso(i));
};

/** Antes de sair para buscar algo: com a mochila pesada, deixa nos baús comuns o que não vai usar. `leva`: o que é do serviço dele. */
export async function aliviar(ctx: Contexto, lugares: readonly LugarDeBau[], leva: Leva, pesada = PESADA): Promise<"pronto" | "falta-bau"> {
	const e = await ctx.corpo.estado();
	const antes = (await ctx.corpo.inventario()).length;
	const [perto] = [...lugares].sort((a, b) => distancia(a, e) - distancia(b, e));
	if (!perto || distancia(e, perto) > PERTO_DO_ESTOQUE || perto.y - e.y > NO_FUNDO || antes < pesada) return "pronto";
	// A armadura que sobrar depois disto é de outro.
	await vestir(ctx);
	const fica = comLeva(leva, deUso(await tenho(ctx)));
	let r = await guardarPorTipo(ctx, lugares, fica);
	// Com a mochila leve, cabe o que ficou no chão por falta de espaço.
	for (let vez = 0; r === "pronto" && vez < 3 && await recolherDoChao(ctx); vez++) r = await guardarPorTipo(ctx, lugares, fica);
	const depois = (await ctx.corpo.inventario()).length;
	if (depois < antes) ctx.registrar(`esvaziei a mochila no estoque: de ${antes} para ${depois} pilhas`);
	return r === "falta-bau" ? r : "pronto";
}

/** Daqui em diante vale parar para guardar, se os baús estão perto. */
export const QUASE_CHEIA = 30;
/** Daqui em diante o que ele colher vai ficar no chão. */
const LOTADA = 33;
const VOLTA_CURTA = 70;
const VOLTA_LONGA = 110;
/** Longe da vila, um baú dele a esta distância ainda serve; sem nenhum, põe outro. */
const AQUI_PERTO = 48;
const ENTRE_PAUSAS_MS = 180_000;

export interface EmServico {
	/** Os baús da equipe. Vazio para quem joga sozinho. */
	lugares: readonly LugarDeBau[];
	leva: Leva;
	/** Está juntando algo por ali: depois de guardar, volta ao ponto em que parou. */
	voltar: boolean;
	/** Avisa que ele largou o serviço para ir guardar. */
	aoIr?: () => void;
}

/** Quantas pilhas a mochila perde se só ficar isto. */
export const pilhasASoltar = (itens: ReadonlyMap<string, number>, fica: (item: string) => number) => [...itens].reduce((s, [i, n]) => s + Math.max(0, pilhasDe(i, n) - pilhasDe(i, Math.min(n, fica(i)))), 0);

/**
 * No meio de um serviço, com a mochila quase cheia: guarda o que não é dele e volta aonde estava. Por poucas pilhas não vale a viagem.
 * Com os baús da equipe longe, usa um seu ali perto ou põe um.
 */
export async function pausarParaGuardar(ctx: Contexto, s: EmServico): Promise<"nada" | "guardou" | "falta-bau"> {
	const pilhas = (await ctx.corpo.inventario()).length;
	if (pilhas < QUASE_CHEIA) return "nada";
	const e = await ctx.corpo.estado();
	const itens = await tenho(ctx);
	const fica = comLeva((i) => ctx.separado?.has(i) || s.leva(i), deUso(itens));
	if (pilhasASoltar(itens, fica) < (pilhas >= LOTADA ? 3 : 6)) return "nada";
	const [perto] = e.dimensao === "overworld" ? [...s.lugares].sort((a, b) => noPlano(a, e) - noPlano(b, e)) : [];
	// De noite, em equipe, o que pesa fica no buraco: quem abre espaço ali joga fora a pedra, e o resto sobe com o sol.
	const ate = await entregaEsperaODia(ctx, s.lugares) ? 0 : await indefesoNoEscuro(ctx) ? PERTO_NO_ESCURO : pilhas >= LOTADA ? VOLTA_LONGA : VOLTA_CURTA;
	const nosDaEquipe = perto !== undefined && noPlano(perto, e) <= ate && perto.y - e.y <= NO_FUNDO;
	const aqui = pilhas >= LOTADA && ((itens.get("chest") ?? 0) > 0 || daParaUmBau(itens)) && !protegidas(ctx, e.dimensao).some((c) => dentroDe(c, e, 3));
	if (!nosDaEquipe && !aqui) return "nada";
	s.aoIr?.();
	let r: "pronto" | "falta-bau" = "pronto";
	if (nosDaEquipe) r = await aliviar(ctx, s.lugares, fica, 1);
	else {
		await guardarTudo(ctx, fica, AQUI_PERTO).catch(async (x: unknown) => {
			// O baú encheu, mas a mochila já respira.
			if (!(x instanceof Falha) || (await ctx.corpo.inventario()).length >= QUASE_CHEIA) throw x;
		});
	}
	if (s.voltar && distancia(await ctx.corpo.estado(), e) > 8) {
		await irPara(ctx, e, { alcance: 3, prazo: 60 + distancia(await ctx.corpo.estado(), e) }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
	}
	// O que não coube antes ainda está ali.
	await recolherDoChao(ctx);
	return r === "falta-bau" ? r : "guardou";
}

/** Deixa dito o que este serviço usa: se a mochila encher no meio de uma coleta, ele guarda em vez de jogar fora. */
export function avisarServico(ctx: Contexto, s: EmServico): void {
	const vale = Date.now() + 15 * 60_000;
	let proxima = proximaPausa.get(ctx.memoria) ?? 0;
	aoEncher.set(ctx.memoria, async (poupar) => {
		const agora = Date.now();
		if (agora > vale || agora < proxima || !naSuperficie(await ctx.corpo.estado())) return;
		// Antes de começar: fazer o baú também abre espaço, e chamaria isto de novo.
		proxima = agora + ENTRE_PAUSAS_MS;
		proximaPausa.set(ctx.memoria, proxima);
		await pausarParaGuardar(ctx, { ...s, voltar: true, leva: (i) => poupar.includes(i) || s.leva(i) }).catch((x: unknown) => {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(`não esvaziei a mochila: ${x.message}`);
		});
	});
}
const proximaPausa = new WeakMap<object, number>();

/** Tudo o que entra na receita de um item, até a matéria-prima: guardar isto no meio do serviço seria buscar de novo em seguida. */
export function ingredientesDe(jogo: Contexto["jogo"], item: string): Set<string> {
	const todos = new Set<string>();
	for (let borda = [item], fundo = 0; borda.length > 0 && fundo < 5; fundo++) {
		borda = borda.flatMap((i) => jogo.receitasDe(i)).flatMap((r) => r.grade.flatMap((g) => g ?? [])).filter((i) => i !== item && !todos.has(i) && todos.add(i));
	}
	return todos;
}

/** Um baú que ninguém abriu há tanto tempo pode ter sido mexido por um jogador. */
const VISTO_HA_POUCO_MS = 10 * 60_000;
const ARRUMAR = "arrumar os baús";
/** Baús a esta distância um do outro se esvaziam na mesma viagem. */
const MESMA_SALA = 24;
/** Com menos espaço que isto a viagem não paga: antes, ele deixa o que carrega. */
const VALE_A_VIAGEM = 12;
/** Com a noite chegando, só o que está à mão: o resto espera a manhã. */
const A_MAO = 24;
const LONGE_PARA_OLHAR = 48;

/**
 * Enche a mochila com o que está nos baús de um depósito e vai para o armazém, passando de baú em baú: a ida pode ter cem blocos.
 * Devolve o que tirou.
 */
async function encherParaMudar(ctx: Contexto, fora: readonly ForaDoLugar[], fechados: Set<string>): Promise<Map<string, number>> {
	const e = await ctx.corpo.estado(), veio = new Map<string, number>();
	const baus = [...new Set(fora.map((f) => f.de))].sort((a, b) => distancia(a.onde, e) - distancia(b.onde, e));
	const antes = await tenho(ctx);
	const sala = baus.filter((b) => distancia(b.onde, baus[0]!.onde) <= MESMA_SALA);
	for (const de of sala) {
		let cabem = 34 - (await ctx.corpo.inventario()).length;
		const tirar = new Map<string, number>();
		for (const [i, n] of fora.filter((f) => f.de === de).flatMap((f) => [...f.itens])) {
			if (cabem <= 0) break;
			tirar.set(i, Math.min(n, cabem * maxPilha(i)));
			cabem -= pilhasDe(i, tirar.get(i)!);
		}
		if (tirar.size === 0) break;
		try {
			await tirarParaArrumar(ctx, de.onde, tirar, undefined, true);
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(`o baú em ${texto(de.onde)} fica para depois: ${x.message}`);
			fechados.add(de.chave);
		}
	}
	for (const [i, n] of await tenho(ctx)) if (n > (antes.get(i) ?? 0)) veio.set(i, n - (antes.get(i) ?? 0));
	return veio;
}

/**
 * Para quem não tem coisa melhor a fazer: guarda o que carrega, recolhe o que está no chão em volta e leva cada coisa ao baú do seu tipo.
 * `andou`: ainda falta, chame de novo. `falta-bau`: precisa de um baú na mochila para continuar.
 */
export async function arrumarBaus(ctx: Contexto, combinados: readonly LugarDeBau[], viagens = 6): Promise<"pronto" | "andou" | "falta-bau"> {
	if (!combinados[0]) throw new Falha("não sei onde ficam os baús da equipe");
	const lugares = [...combinados, ...largados(ctx, (await ctx.corpo.estado()).dimensao, combinados)];
	if (ctx.equipe && !ctx.equipe.pegar(ARRUMAR)) {
		ctx.registrar(`${ctx.equipe.alheias().get(ARRUMAR) ?? "outro Golem"} já está arrumando os baús`);
		return "pronto";
	}
	try {
		await aproximar(ctx, lugares);
		const fechados = new Set<string>();
		/** O que falta levar para o armazém. */
		const porMudar = (baus: readonly BauVisto[]) => foraDoLugar(baus).filter((f) => f.mudanca && !fechados.has(f.de.chave));
		// Ao lado do que vai mudar de lugar, o que ele carrega segue na mesma viagem.
		const aqui = await ctx.corpo.estado();
		const segue = 36 - (await ctx.corpo.inventario()).length >= VALE_A_VIAGEM && porMudar(await verAgora(ctx, lugares)).some((f) => distancia(f.de.onde, aqui) <= MESMA_SALA);
		if (!segue && await aliviar(ctx, lugares, () => false, 1) === "falta-bau") return "falta-bau";
		// Os baús podem ficar espalhados: olha o chão em volta de cada grupo deles.
		const olhados: Pos[] = [];
		const vistos = new Set<string>(), semLevar = new Set<string>();
		let antes = Infinity, antesDeMudar = Infinity, juntando = false;
		for (let viagem = 0; viagem < viagens;) {
			const baus = await verAgora(ctx, lugares);
			const e = await ctx.corpo.estado(), tarde = escurecendo(ctx), daTempo = (b: BauVisto) => distancia(b.onde, e) <= A_MAO || !tarde && !horaDeVoltar(ctx, 2 * distancia(b.onde, e));
			// Primeiro o que vai para o armazém: olhar os baús de lá e voltar seriam duas viagens à toa.
			const mudar = porMudar(baus).filter((f) => daTempo(f.de));
			// Só para dar uma olhada ninguém atravessa a vila: longe, só o baú bagunçado ou de que há o que trazer.
			const valeIr = (b: BauVisto) => daTempo(b) && (distancia(b.onde, e) <= LONGE_PARA_OLHAR || !b.emOrdem || foraDoLugar(baus).some((f) => f.de === b));
			const porVer = baus.filter((b) => b.dePe && valeIr(b) && !vistos.has(b.chave) && !(b.armazem && mudar.length > 0) && (b.visto < Date.now() - VISTO_HA_POUCO_MS || !b.emOrdem)).sort((a, b) => distancia(a.onde, e) - distancia(b.onde, e))[0];
			if (porVer) {
				vistos.add(porVer.chave);
				await tirarParaArrumar(ctx, porVer.onde, new Map()).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; ctx.registrar(`não olhei o baú em ${texto(porVer.onde)}: ${x.message}`); });
				continue;
			}
			if (mudar.length > 0) {
				const pilhas = mudar.reduce((s, f) => s + f.pilhas, 0);
				if (pilhas >= antesDeMudar) {
					ctx.registrar(`ficam ${pilhas} pilhas fora do armazém: não coube mais nada lá`);
					for (const f of mudar) fechados.add(f.de.chave);
					continue;
				}
				antesDeMudar = pilhas;
				combinarTipos(ctx, e.dimensao, baus);
				const itens = await tenho(ctx), uso = deUso(itens);
				if (36 - (await ctx.corpo.inventario()).length < VALE_A_VIAGEM && await guardarPorTipo(ctx, lugares, uso) === "falta-bau") return "falta-bau";
				const veio = await encherParaMudar(ctx, mudar, fechados);
				// Voltar só para olhar o chão daqui seria outra viagem.
				if (veio.size > 0 && 36 - (await ctx.corpo.inventario()).length > 0) await recolherDoChao(ctx);
				for (const f of mudar) if (distancia(f.de.onde, await ctx.corpo.estado()) < NO_CHAO) olhados.push(f.de.onde);
				if (veio.size === 0) continue;
				viagem++;
				ctx.registrar(`levo para o armazém ${[...veio].reduce((s, [i, n]) => s + pilhasDe(i, n), 0)} das ${pilhas} pilhas que estavam em outros baús`);
				// Do que ele já tinha, vai junto o que não é de uso.
				if (await guardarPorTipo(ctx, lugares, (i) => (veio.has(i) ? Math.min(itens.get(i) ?? 0, uso(i)) : uso(i))) === "falta-bau") return "falta-bau";
				continue;
			}
			const canto = baus.find((b) => b.dePe && valeIr(b) && !olhados.some((o) => distancia(o, b.onde) < NO_CHAO - 2));
			if (canto) {
				olhados.push(canto.onde);
				if (distancia(e, canto.onde) > 4) await irPara(ctx, centro(canto.onde), { alcance: 3, prazo: 60 }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
				if (await recolherDoChao(ctx)) await aliviar(ctx, lugares, () => false, 1);
				continue;
			}
			// Todos vistos: a divisão se decide uma vez, com tudo à vista.
			combinarTipos(ctx, e.dimensao, baus);
			const vazio = baus.find((b) => b.dePe && daTempo(b) && b.relento && b.itens.size === 0 && !semLevar.has(b.chave) && baus.some((o) => !o.relento && (o.dePe || o.vago)));
			if (vazio) {
				semLevar.add(vazio.chave);
				await levarOBau(ctx, vazio.onde).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; ctx.registrar(`o baú em ${texto(vazio.onde)} fica ali: ${x.message}`); });
				continue;
			}
			const errados = foraDoLugar(baus).filter((f) => !f.mudanca && daTempo(f.de)), fora = errados.length > 0 ? errados : repartidos(baus).filter((f) => daTempo(f.de));
			const pilhas = fora.reduce((s, f) => s + f.pilhas, 0);
			if (pilhas === 0) return "pronto";
			if (errados.length === 0 && !juntando) {
				// Tudo no baú do tipo certo: agora as coisas iguais que ficaram em dois.
				juntando = true;
				antes = Infinity;
			}
			if (pilhas >= antes) {
				ctx.registrar(`ficam ${pilhas} pilhas fora do lugar: não há baú para elas`);
				return "pronto";
			}
			antes = pilhas;
			const itens = await tenho(ctx);
			const espaco = 36 - (await ctx.corpo.inventario()).length - 2;
			// O que cabe inteiro na mochila sai do mato com baú e tudo: é ele que vai para o lugar novo.
			const inteiro = fora.some((f) => f.de.relento && fora.filter((o) => o.de === f.de).reduce((s, o) => s + o.pilhas, 0) <= espaco && f.de.itens.size > 0);
			if (fora.some((f) => faltaPor(f.para, f.itens)) && !itens.get("chest") && !inteiro) return "falta-bau";
			if (espaco < 3) throw new Falha("a mochila está cheia: não dá para arrumar os baús");
			const cada = new Map<BauVisto, ForaDoLugar[]>();
			for (const f of fora) cada.set(f.de, [...(cada.get(f.de) ?? []), f]);
			const total = (fs: ForaDoLugar[]) => fs.reduce((s, f) => s + f.pilhas, 0);
			const vai = (b: BauVisto, fs: ForaDoLugar[]) => Number(inteiro && b.relento && total(fs) <= espaco);
			const [de, dele] = [...cada].sort((a, b) => vai(...b) - vai(...a) || total(b[1]) - total(a[1]))[0]!;
			const tirar = new Map<string, number>();
			let cabem = espaco;
			for (const [i, n] of dele.flatMap((f) => [...f.itens])) {
				if (cabem <= 0) break;
				tirar.set(i, Math.min(n, cabem * maxPilha(i)));
				cabem -= pilhasDe(i, tirar.get(i)!);
			}
			ctx.registrar(de.relento ? `o baú de ${de.tipo} em ${texto(de.onde)} está no mato: levo ${espaco - cabem} pilhas para debaixo de um teto` : `arrumando o baú de ${de.tipo} em ${texto(de.onde)}: tiro ${espaco - cabem} pilhas que ${juntando ? "têm iguais em outro" : "não são dele"}`);
			await tirarParaArrumar(ctx, de.onde, tirar, de.tipo);
			// Das coisas iguais são poucas pilhas por baú: tira de todos os que estão ali e guarda de uma vez.
			if (juntando) for (const [b, dali] of cada) {
				if (b === de || distancia(b.onde, de.onde) > MESMA_SALA) continue;
				const mais = new Map(dali.flatMap((f) => [...f.itens]).filter(([i, n]) => pilhasDe(i, n) <= cabem));
				if (mais.size === 0) continue;
				for (const [i, n] of mais) {
					cabem -= pilhasDe(i, n);
					tirar.set(i, (tirar.get(i) ?? 0) + n);
				}
				await tirarParaArrumar(ctx, b.onde, mais, b.tipo);
			}
			viagem++;
			const [ficou] = await verAgora(ctx, [de.onde]);
			if (de.relento && ficou?.dePe && ficou.itens.size === 0) await levarOBau(ctx, de.onde);
			if (await guardarPorTipo(ctx, lugares, (i) => (tirar.has(i) ? itens.get(i) ?? 0 : Infinity)) === "falta-bau") return "falta-bau";
		}
		return "andou";
	} finally {
		ctx.equipe?.soltar(ARRUMAR);
	}
}

/** Vai até lá e descreve o chão em volta, para quem planeja sem estar no jogo. */
export async function olharTerreno(ctx: Contexto, onde: Pos, raio: number): Promise<Relevo> {
	const e = await ctx.corpo.estado();
	if (distancia(e, onde) > 16) await irPara(ctx, onde, { alcance: 8, prazo: 120 + distancia(e, onde) });
	const { y, dimensao } = await ctx.corpo.estado();
	const relevo = await lerRelevo(ctx, { x: Math.floor(onde.x), y: Math.floor(y), z: Math.floor(onde.z) }, raio);
	// Onde um dono pediu para não mexer, não se planeja nada.
	const donas = protegidas(ctx, dimensao).filter((c) => c.dono);
	relevo.colunas.forEach((c, i) => {
		const p = { x: relevo.x + i % relevo.largura, y: c.y, z: relevo.z + Math.floor(i / relevo.largura) };
		if (donas.some((d) => dentroDe(d, p))) c.ruim = true;
	});
	return relevo;
}
