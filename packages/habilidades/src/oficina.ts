import { type Bloco, CorpoEnvolto, type Entidade, type Especie, type Estado, type OpcoesIr, type Pilha, type Pos, type Varredura } from "@golem/corpo";
import { Planejador, SemPlano } from "@golem/planejador";
import { hostil } from "./bravos.ts";
import { centro, type Contexto, contar, distancia, esperarAte, Falha, mais, Morreu, noPlano } from "./contexto.ts";
import { buscarFornada, fabricar, fundir, levarBancada } from "./fabricar.ts";
import { fornadas } from "./fornadas.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { eCrua, tenho } from "./inventario.ts";
import { apanhar, quebrar, temBloco } from "./minerar.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { vestir } from "./vestir.ts";

const TRONCOS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak"].map((m) => `${m}_log`);
const TRONCO = /_(?:log|stem|wood|hyphae)$/;

const conta = (tem: ReadonlyMap<string, number>, serve: (i: string) => boolean) => [...tem].reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
/** Toda a madeira, em tábuas. */
const tabuas = (tem: ReadonlyMap<string, number>) => conta(tem, (i) => i.endsWith("_planks")) + conta(tem, (i) => TRONCO.test(i)) * 4;
const temPicareta = (tem: ReadonlyMap<string, number>) => conta(tem, (i) => i.endsWith("_pickaxe")) > 0;
/** Bancada e cabo: duas tábuas dão quatro gravetos. */
const cabo = (tem: ReadonlyMap<string, number>) => ((tem.get("stick") ?? 0) >= 2 ? 0 : 2) + (tem.has("crafting_table") ? 0 : 4);
const CABECA = 3;

/** Quantos troncos faltam para a primeira picareta. Com alguma na mochila, nenhum. */
export function troncosQueFaltam(tem: ReadonlyMap<string, number>): number {
	if (temPicareta(tem)) return 0;
	const madeira = (tem.get("cobblestone") ?? 0) >= CABECA ? 0 : CABECA;
	return Math.max(0, Math.ceil((cabo(tem) + madeira - tabuas(tem)) / 4));
}

/** A de madeira dura um minuto cavando, e a noite tem dez: depois dela, só com pedra e cabo para outra. */
const USOS_PARA_A_NOITE = 40;
export function troncosParaANoite(pilhas: readonly Pilha[]): number {
	const picaretas = pilhas.filter((p) => p.item.endsWith("_pickaxe"));
	if (picaretas.some((p) => !/^(?:wooden|golden)_/.test(p.item) && (p.resistencia ?? 999) - (p.desgaste ?? 0) >= USOS_PARA_A_NOITE)) return 0;
	const tem = contar(pilhas.filter((p) => !p.item.endsWith("_pickaxe")));
	if (picaretas.some((p) => (p.resistencia ?? 999) - (p.desgaste ?? 0) > CABECA + 1)) tem.set("cobblestone", CABECA + (tem.get("cobblestone") ?? 0));
	return troncosQueFaltam(tem);
}

/** Carne: uma fornada curta, que cada item leva dez segundos. */
const FORNADA = 8;
const FORNADA_DE_FERRO = 16;
/** Com isto de comida pronta, a carne crua espera. */
const COMIDA_BASTA = 8;
/** Com fome assim, a carne passa na frente do ferro. */
const FOME = 14;
const POR_TABUA = 1.5;
const PEDRAS_DA_FORNALHA = 8;

/** O que ele faz para si com o ferro, na ordem do que mais ajuda: quantas barras, quantos gravetos e quantas tábuas. */
const PARA_SI = [
	["iron_pickaxe", 3, 2, 0], ["iron_chestplate", 8, 0, 0], ["iron_leggings", 7, 0, 0], ["iron_helmet", 5, 0, 0], ["iron_boots", 4, 0, 0], ["iron_sword", 2, 1, 0], ["shield", 1, 0, 6],
] as const;

export type Peca = { fazer: string } | { assar: string; vira: string; quantos: number };
export interface SobreEle {
	fome?: number;
	vestido?: readonly (string | undefined)[];
	/** O que já é do serviço da equipe: não vira peça dele nem lenha. */
	reserva?: ReadonlyMap<string, number>;
	/** Está para clarear: serve a peça que der, sem esperar juntar para a seguinte. */
	ultima?: boolean;
}

/** O que vale fazer já, fechado, só com o que há na mochila. */
export function proximaPeca(tudo: ReadonlyMap<string, number>, { fome = 20, vestido = [], reserva, ultima = false }: SobreEle = {}): Peca | undefined {
	const picaretas = [...tudo.keys()].filter((i) => i.endsWith("_pickaxe"));
	const boa = picaretas.some((i) => !/^(?:wooden|golden)_/.test(i));
	// A picareta apressa o próprio serviço da equipe: não olha a reserva.
	if (!boa && (tudo.get("cobblestone") ?? 0) >= CABECA && tabuas(tudo) >= cabo(tudo)) return { fazer: "stone_pickaxe" };
	if (picaretas.length === 0 && tabuas(tudo) - cabo(tudo) >= CABECA) return { fazer: "wooden_pickaxe" };
	// Sem arma ele foge de um esqueleto só.
	if (picaretas.length > 0 && ![...tudo.keys()].some((i) => /_(?:sword|axe)$/.test(i))) {
		const sobra = tabuas(tudo) - (tudo.has("crafting_table") ? 0 : 4) - (tudo.has("stick") ? 0 : 2);
		if ((tudo.get("cobblestone") ?? 0) >= 2 && sobra >= 0) return { fazer: "stone_sword" };
		if (sobra >= 2) return { fazer: "wooden_sword" };
	}
	const tem = new Map([...tudo].map(([i, n]) => [i, Math.max(0, n - (reserva?.get(i) ?? 0))] as const));
	const n = (i: string) => tem.get(i) ?? 0;
	const bancada = tudo.has("crafting_table") ? 0 : 4;
	const assar = (cru: string, vira: string, teto: number): Peca | undefined => {
		const mesa = tudo.has("furnace") ? 0 : bancada;
		if ((!tudo.has("furnace") && n("cobblestone") < PEDRAS_DA_FORNALHA) || tabuas(tem) < mesa) return undefined;
		// O carvão primeiro; a madeira que ainda vai virar cabo não queima.
		const carvao = Math.max(n("coal"), n("charcoal")) * 8;
		const lenha = Math.max(0, tabuas(tem) - mesa - (picaretas.includes("iron_pickaxe") ? 0 : 2)) * POR_TABUA;
		const quantos = Math.min(teto, n(cru), Math.floor(Math.max(carvao, lenha)));
		return quantos > 0 ? { assar: cru, vira, quantos } : undefined;
	};
	const pronta = [...tudo].reduce((s, [i, q]) => s + (i.startsWith("cooked_") || i === "bread" ? q : 0), 0);
	const [crua] = [...tem].filter(([i, q]) => q > 0 && i !== "potato" && eCrua(i)).sort((a, b) => b[1] - a[1]);
	const carne = () => (crua && pronta < COMIDA_BASTA ? assar(crua[0], `cooked_${crua[0]}`, FORNADA) : undefined);
	const comFome = fome <= FOME ? carne() : undefined;
	if (comFome) return comFome;
	const barras = n("iron_ingot");
	const falta = PARA_SI.filter(([item]) => !tudo.has(item) && !vestido.some((v) => v === item || (v !== undefined && /^(?:iron|diamond|netherite)_/.test(v) && v.slice(v.lastIndexOf("_")) === item.slice(item.lastIndexOf("_")))));
	const da = ([, ferro, gravetos, madeira]: (typeof PARA_SI)[number], com = barras) =>
		com >= ferro && tabuas(tem) >= bancada + madeira + (n("stick") >= gravetos ? 0 : 2);
	const seguinte = falta.find((p) => da(p, Infinity));
	const peca = seguinte && da(seguinte) ? seguinte : ultima ? falta.find((p) => da(p)) : undefined;
	if (peca) return { fazer: peca[0] };
	// Para o serviço da equipe a barra vale sempre; para ele, quando dá a peça seguinte.
	const devidas = (reserva?.get("iron_ingot") ?? 0) - (tudo.get("iron_ingot") ?? 0);
	if (n("raw_iron") > 0 && ((devidas > 0 && n("raw_iron") >= Math.min(devidas, 4)) || (seguinte !== undefined && (ultima || barras + n("raw_iron") - Math.max(0, devidas) >= seguinte[1])))) {
		const ferro = assar("raw_iron", "iron_ingot", FORNADA_DE_FERRO);
		if (ferro) return ferro;
	}
	return carne();
}

/** Quantas células livres ao lado a peça pede: a bancada, e cada fornalha acesa ao mesmo tempo. */
export const nichosPara = (p: Peca, tem: ReadonlyMap<string, number>): number =>
	("fazer" in p ? 1 : 1 + Math.min(2, Math.ceil(p.quantos / 6), (tem.get("furnace") ?? 0) + Math.floor((tem.get("cobblestone") ?? 0) / PEDRAS_DA_FORNALHA)));

const reservas = new WeakMap<object, () => ReadonlyMap<string, number>>();
/** Quem conduz os serviços diz o que o de agora está juntando. */
export const reservarParaServico = (ctx: Contexto, quais: () => ReadonlyMap<string, number>): void => { reservas.set(ctx.memoria, quais); };
export const reservaDoServico = (ctx: Contexto): ReadonlyMap<string, number> | undefined => reservas.get(ctx.memoria)?.();

/** Daqui para lá já não é a célula ao lado. */
const AO_LADO = 3;
const ESTACAO = /^(?:furnace|crafting_table)$/;
/** O corpo de quem está fechado: só vê, só alcança e só quebra o que está na célula dele. Uma bancada lá fora faria ele abrir caminho até ela. */
class CorpoFechado extends CorpoEnvolto {
	override async varrer(raio: number, procurar?: readonly string[], limite?: number): Promise<Varredura> {
		const [v, e] = await Promise.all([super.varrer(raio, procurar, limite), this.estado()]);
		return { ...v, achados: v.achados.filter((b) => distancia(centro(b), e) < AO_LADO) };
	}
	override async entidades(raio: number, especies?: readonly Especie[]): Promise<Entidade[]> {
		return (await super.entidades(raio, especies)).filter((x) => x.distancia < AO_LADO);
	}
	override async blocos(ps: readonly Pos[], comFerramenta?: boolean): Promise<Bloco[]> {
		return (await super.blocos(ps, comFerramenta)).map((b) => (b.ar || ESTACAO.test(b.id) ? b : { ...b, dureza: -1 }));
	}
	override async ir(p: Pos, o?: OpcoesIr): Promise<boolean> {
		return distancia(p, await this.estado()) < AO_LADO && super.ir(p, { ...o, cavar: false, empilhar: false });
	}
}

const planejadores = new WeakMap<object, Planejador>();

/** Os passos, se todos se fazem ali mesmo. */
async function planejarAqui(ctx: Contexto, item: string, mais_: number, guardar?: ReadonlyMap<string, number>): Promise<ReturnType<Planejador["planejar"]> | undefined> {
	const inventario = await tenho(ctx);
	const planejador = planejadores.get(ctx.jogo) ?? new Planejador(ctx.jogo);
	planejadores.set(ctx.jogo, planejador);
	try {
		const passos = planejador.planejar({ tipo: "ter", item, quantidade: (inventario.get(item) ?? 0) + mais_ }, { inventario, estacoes: { mesa: false, fornalha: false } }, guardar ? { guardar } : {});
		return passos.length > 0 && passos.every((p) => p.tipo === "fabricar" || p.tipo === "fundir") ? passos : undefined;
	} catch (x) {
		if (!(x instanceof SemPlano)) throw x;
		return undefined;
	}
}

/** Faz a peça ali dentro. É preciso já haver uma célula livre ao lado. Devolve se fez. */
export async function fazerFechado(ctx: Contexto, peca: Peca): Promise<boolean> {
	const aqui: Contexto = {
		corpo: new CorpoFechado(ctx.corpo), memoria: ctx.memoria, jogo: ctx.jogo, registrar: ctx.registrar, respirar: (ms) => ctx.respirar(ms),
		evitar: ctx.evitar, procura: ctx.procura, separado: ctx.separado, comandos: ctx.comandos, equipe: ctx.equipe,
	};
	const nome = "fazer" in peca ? peca.fazer : peca.vira;
	const passos = await planejarAqui(aqui, nome, "fazer" in peca ? 1 : peca.quantos, /(?:wooden|stone)_pickaxe/.test(nome) ? undefined : reservaDoServico(ctx));
	if (!passos) return false;
	const { x, y, z } = await ctx.corpo.estado();
	const guardar = () => levarBancada(aqui, { x: x + 1000, y, z });
	try {
		for (const p of passos) {
			if (p.tipo === "fabricar") await fabricar(aqui, p);
			if (p.tipo !== "fundir") continue;
			// A célula ao lado é uma só: a bancada sai para a fornalha entrar.
			await guardar();
			// A segunda fornalha pode não caber: o que já está no fogo ele espera e leva.
			let falhou: Falha | undefined;
			await fundir(aqui, p).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; falhou = x; });
			const e = await ctx.corpo.estado();
			const acesas = fornadas(aqui).filter((g) => g.dimensao === e.dimensao && distancia(centro(g.onde), e) < AO_LADO);
			for (const f of acesas) await buscarFornada(aqui, f);
			if (acesas.length === 0 && falhou) throw falhou;
		}
		await vestir(ctx);
		return true;
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`fechado, não deu para fazer ${nome}: ${x.message}`);
		return false;
	} finally {
		await guardar().catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
	}
}

const ARVORE_AO_LADO = 12;
/** Uns seis segundos de corrida: sem isto, a noite inteira cavando com a mão, ou parado. */
const BAU_AO_LADO = 32;
const BICHO_LONGE = 16;
const TETO_DA_MADEIRA_MS = 25_000;
/** Uma vez por noite: se não deu, não dá. */
const tentou = new WeakMap<object, number>();

/** O baú ao lado que tem uma picareta, ou os troncos que faltam para ela. */
export function picaretaDoBau(ctx: Contexto, e: Estado, faltam: number): { onde: Pos; item: string; quantos: number } | undefined {
	const perto = meusBaus(ctx, e.dimensao).filter((l) => distancia(centro(l), e) <= BAU_AO_LADO).sort((a, b) => distancia(a, e) - distancia(b, e));
	for (const serve of [(i: string) => /(?<!wooden|golden)_pickaxe$/.test(i), (i: string, n: number) => TRONCO.test(i) && n >= faltam]) for (const l of perto) {
		const [item] = [...itensDoBau(l)].find(([i, n]) => serve(i, n)) ?? [];
		if (item) return { onde: { x: l.x, y: l.y, z: l.z }, item, quantos: item.endsWith("_pickaxe") ? 1 : faltam };
	}
	return undefined;
}

/**
 * Vai se fechar no chão por dez minutos sem picareta: com um baú ou uma árvore ao lado e ninguém por perto, pega antes o que falta para
 * uma. Para no meio se algo aparecer, se perder vida ou no fim do tempo.
 */
export async function madeiraAntesDoChao(ctx: Contexto, e: Estado): Promise<void> {
	const { corpo } = ctx;
	if (Date.now() - (tentou.get(corpo) ?? -Infinity) < 10 * 60_000) return;
	const faltam = async () => troncosParaANoite(await corpo.inventario());
	if (await faltam() === 0) return;
	const calmo = async (x: Estado) => !(await corpo.entidades(BICHO_LONGE, ["hostile"])).some((b) => hostil(corpo, b) && Math.abs(b.y - x.y) < 10);
	if (!(await calmo(e))) return;
	const doBau = picaretaDoBau(ctx, e, await faltam());
	if (doBau) {
		tentou.set(corpo, Date.now());
		ctx.registrar(`escureceu e estou sem picareta para a noite toda: pego antes ${doBau.quantos} ${doBau.item} no baú`);
		try {
			return await tirarDoBau(ctx, doBau.onde, doBau.item, doBau.quantos);
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(x.message);
			e = await corpo.estado();
		}
	}
	const obras = [...protegidas(ctx, e.dimensao), ...(ctx.equipe?.terras ?? []).filter((c) => c.dimensao === e.dimensao)];
	const alvos = (await corpo.varrer(1, TRONCOS, 200)).achados
		.filter((b) => noPlano(b, e) <= ARVORE_AO_LADO && b.y >= e.y - 3 && b.y <= e.y + 4 && !obras.some((o) => dentroDe(o, b, 3)));
	// Tronco sem copa é parede de alguém.
	const copas = await corpo.blocos(alvos.slice(0, 40).flatMap((b) => Array.from({ length: 10 }, (_, i) => mais(b, 0, i + 1, 0))));
	const arvore = alvos.slice(0, 40).filter((_, i) => copas.slice(i * 10, i * 10 + 10).some((c) => c.id.endsWith("_leaves"))).sort((a, b) => distancia(a, e) - distancia(b, e));
	if (arvore.length === 0) return;
	tentou.set(corpo, Date.now());
	ctx.registrar("escureceu e estou sem picareta para a noite toda: corto antes a madeira de uma");
	const fim = Date.now() + TETO_DA_MADEIRA_MS;
	let vida = e.vida;
	const seguro = async () => {
		const x = await corpo.estado();
		if (x.vida <= 0) throw new Morreu("morri cortando madeira");
		const bem = x.vida >= vida - 1 && Date.now() < fim && await calmo(x);
		vida = Math.max(vida, x.vida);
		return bem;
	};
	for (const b of arvore) {
		if (await faltam() === 0 || !(await seguro())) break;
		if (distancia(centro(b), { ...await corpo.estado(), y: (await corpo.estado()).y + 1.6 }) > 4) {
			if (!(await corpo.ir(centro(b), { alcance: 2.6, cavar: false, empilhar: false, segundos: 8 }))) continue;
			let bem = true;
			await esperarAte(ctx, 8_000, async () => !(bem = await seguro()) || !(await corpo.navegacao()).ativa);
			await corpo.parar();
			if (!bem) break;
		}
		const [la] = await corpo.blocos([b]);
		const antes = contar(await corpo.inventario()).get(b.id) ?? 0;
		if (!temBloco(la) || !(await quebrar(ctx, b))) continue;
		if (!(await esperarAte(ctx, 700, async () => ((await tenho(ctx)).get(b.id) ?? 0) > antes))) await apanhar(ctx, b.id, 5);
	}
}
