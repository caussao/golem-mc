import { PASSO, type Rumo } from "@golem/construcao";
import type { Bloco, Entidade, Pos } from "@golem/corpo";
import type { Lugar, Tipo } from "@golem/memoria";
import { COMIDAS, type Pedido, Planejador, SemPlano } from "@golem/planejador";
import { centro, chave, type Contexto, distancia, esperarAte, evitarLugar, Falha, Interrompida, SemSaida, mais, noPlano, pes, serve, texto } from "./contexto.ts";
import { guardarPorTipo } from "./estoque.ts";
import { executarPasso } from "./executar.ts";
import { explorar } from "./explorar.ts";
import { buscarFornada, irAoSeco, colocar, marcarMeu, planosPerto, recolher, reservadoNaBase, RUMOS } from "./fabricar.ts";
import { faltamCamas } from "./camas.ts";
import { alcanceDeCasa, pertoDeCasa } from "./casa.ts";
import { noMeuCercado } from "./cercas.ts";
import { deColega, poupado } from "./poupar.ts";
import { aproveitarEspera } from "./espera.ts";
import { type Fornada, fornadas, mesmaFornalha } from "./fornadas.ts";
import { guardarNoBau, itensDoBau, meusBaus, porBau, tirarDoBau } from "./guardar.ts";
import { abrirEspaco, arrumarBarra, comidaPronta, eCrua, tenho } from "./inventario.ts";
import { aoAlcance, bagasMaduras, CAPIM, colherBagas, colherMaduras, juntarSementes, minhaHorta, plantasMaduras, semearHorta } from "./lavoura.ts";
import { abater, apanhar, cacar, distanciaDaFonte, quebrar, temBloco } from "./minerar.ts";
import { E_NOITE, indefesoNoEscuro, PERTO_NO_ESCURO, SoDeDia } from "./noite.ts";
import { cabeMovel, Redondeza } from "./movel.ts";
import { centralizar, DE_ALGUEM, irPara } from "./mover.ts";
import { dentroDe, estacoes, intocavel, protegidas } from "./protegidas.ts";
import { bichoLembrado } from "./rastro.ts";
import { colegaNaCama } from "./jogadores.ts";
import { armar, encostarNaCama } from "./mutirao.ts";
import { observar } from "./observar.ts";
import { fardosAVista, faltaTrigo, olharTrigo, PAES_DO_FARDO, pegarFardos } from "./pao.ts";
import { itensLivres, prometidos } from "./promessas.ts";
import { acertarRelogio, dormirNaCama, eNoite } from "./sobreviver.ts";
import { camaNaMao, entrarNaToca } from "./toca.ts";
import { comBando } from "./saqueadores.ts";

const NOMES_DE_DIMENSAO: Readonly<Record<string, string>> = { overworld: "mundo normal", the_nether: "Nether", the_end: "End" };
const nomeDaDimensao = (d: string) => NOMES_DE_DIMENSAO[d] ?? d;
const soFalha = (x: unknown): Falha => {
	if (x instanceof Falha) return x;
	throw x;
};

/** Viagem longa, em etapas de meio minuto. A cada uma ele olha em volta e confere se está chegando. */
export async function irAoLugar(ctx: Contexto, destino: Pos & { dimensao: string }): Promise<void> {
	let melhor = Infinity;
	for (let semAvanco = 0, lado = 1; ; ) {
		const e = await ctx.corpo.estado();
		if (e.dimensao !== destino.dimensao) {
			throw new Falha(`esse lugar fica no ${nomeDaDimensao(destino.dimensao)} e eu estou no ${nomeDaDimensao(e.dimensao)}; ainda não sei trocar de dimensão`);
		}
		const falha = await irPara(ctx, destino, { alcance: 2.5, prazo: 30 }).then(() => undefined, soFalha);
		await observar(ctx);
		if (!falha) return;
		const agora = await ctx.corpo.estado();
		const falta = distancia(agora, destino);
		if (falta < melhor - 8) {
			melhor = falta;
			semAvanco = 0;
			continue;
		}
		if (++semAvanco >= 5) throw new SemSaida(`não consegui chegar a ${texto(destino)}: parei a ${Math.round(falta)} blocos. ${falha.message}`);
		// Lago, penhasco ou muro no caminho: tenta passar por um lado e depois pelo outro.
		const a = Math.atan2(destino.z - agora.z, destino.x - agora.x) + (lado * Math.PI) / 2;
		lado = -lado;
		if (falta > 12) await irPara(ctx, { x: agora.x + Math.cos(a) * 32, y: agora.y, z: agora.z + Math.sin(a) * 32 }, { alcance: 8, prazo: 20 }).catch(soFalha);
	}
}

/** Explora até conhecer um lugar destes e o devolve. Não vai até ele. `quer`: recusa os que já se sabe que não servem. */
export async function procurar(ctx: Contexto, chaves: readonly string[], tipo: Tipo, vezes = 12, quer: (l: Lugar) => boolean = () => true): Promise<Lugar> {
	const conhecido = async () => ctx.memoria.buscar({
		tipo, chaves, perto: await ctx.corpo.estado(), limite: 1,
		// Bicho anda: o que foi visto há muito tempo não vale como achado.
		aceitar: (l) => serve(ctx, l) && quer(l) && (tipo !== "mob" || Date.now() - l.vistoUltimo < 10 * 60_000),
	})[0];
	await observar(ctx);
	let andou = 0;
	let presas = 0;
	for (let i = 0; ; i++) {
		const l = await conhecido();
		if (l) {
			ctx.registrar(`achei ${l.chave} em ${texto(l)}`);
			return l;
		}
		if (i >= vezes) break;
		const antes = await ctx.corpo.estado();
		const falha = await explorar(ctx).then(() => undefined, soFalha);
		andou += noPlano(antes, await ctx.corpo.estado());
		if (!falha) presas = 0;
		else if (++presas >= 3) throw falha;
	}
	throw new Falha(`andei uns ${Math.round(andou)} blocos e não achei ${chaves.join(" nem ")}`);
}

const NUNCA = /^(player|villager|wandering_trader|iron_golem|snow_golem|copper_golem|allay)$/;
/** O jogo não informa se têm dono, então ficam todos de fora. */
const PODE_TER_DONO = /^(wolf|cat|ocelot|parrot|horse|donkey|mule|skeleton_horse|zombie_horse|llama|trader_llama|camel|camel_husk|fox|happy_ghast|nautilus|zombie_nautilus)$/;
export function podeCacar(bicho: string): void {
	if (NUNCA.test(bicho)) throw new Falha(`não ataco ${bicho}`);
	if (PODE_TER_DONO.test(bicho)) throw new Falha(`não caço ${bicho}: pode ter dono, e não tenho como saber`);
}

const nomeDaEspecie = (tipo: string) => tipo.split("_").map((p) => p[0]!.toUpperCase() + p.slice(1)).join(" ");
/**
 * Se o bicho ganhou nome de alguém. O jogo mostra o nome da espécie, no idioma dele, para quem não tem.
 * Dois iguais na mesma espécie dizem qual é esse nome; na dúvida, conta como nome dado.
 */
export function temNome(vistos: readonly { uuid: string; tipo: string; nome: string }[], uuid: string): boolean {
	const v = vistos.find((x) => x.uuid === uuid);
	if (!v) return true;
	return v.nome !== nomeDaEspecie(v.tipo) && !vistos.some((x) => x.uuid !== uuid && x.tipo === v.tipo && x.nome === v.nome);
}

const FEITO_A_MAO = /_wall$|fence|cobble|polished|concrete|iron_bars|hay_block|_log$/;
const MAIOR_CERCADO = 600;
/**
 * O bicho está fechado por cerca, muro ou parede que não é do Golem? Percorre o chão que ele alcança:
 * se der para sair, está solto. Buraco natural não conta.
 */
export async function emCercado(ctx: Pick<Contexto, "corpo" | "memoria">, onde: Pos): Promise<boolean> {
	const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
	const coluna = (p: Pos) => `${p.x},${p.z}`;
	const inicio = pes(onde);
	const vistos = new Set([coluna(inicio)]);
	const muro: Bloco[] = [];
	const alheio = (b: Bloco) => (DE_ALGUEM.test(b.id) || FEITO_A_MAO.test(b.id)) && b.altura > 0;
	for (let borda = [inicio]; borda.length > 0; ) {
		if (vistos.size > MAIOR_CERCADO) return false;
		const lados = new Map(borda.flatMap((p) => [mais(p, 1, 0, 0), mais(p, -1, 0, 0), mais(p, 0, 0, 1), mais(p, 0, 0, -1)]).map((p) => [coluna(p), p]));
		for (const c of vistos) lados.delete(c);
		borda = [];
		const lista = [...lados.values()];
		for (let i = 0; i < lista.length; i += 100) {
			const parte = lista.slice(i, i + 100);
			const blocos = await ctx.corpo.blocos(parte.flatMap((p) => [p, mais(p, 0, 1, 0), mais(p, 0, -1, 0)]));
			parte.forEach((p, k) => {
				const [pe, cabeca, chao] = blocos.slice(k * 3, k * 3 + 3) as [Bloco, Bloco, Bloco];
				vistos.add(coluna(p));
				// Cerca e muro têm 1,5 de altura: ninguém pula. Portão aberto tem 0.
				if (pe.altura > 1 || (pe.altura > 0.6 && cabeca.altura > 0)) muro.push(...[pe, cabeca].filter(alheio));
				else borda.push(pe.altura > 0.6 ? mais(p, 0, 1, 0) : chao.altura === 0 ? mais(p, 0, -1, 0) : p);
			});
		}
	}
	return muro.length > 0 && !muro.every((b) => meus.has(chave(b)));
}

/** Chega a uma distância de onde se enxerga o bicho e lê os nomes de quem está à vista. `undefined`: não conseguiu vê-lo. */
async function lerNomes(ctx: Contexto, presa: Entidade): Promise<{ uuid: string; tipo: string; nome: string }[] | undefined> {
	const { corpo } = ctx;
	for (const fim = Date.now() + 25_000; Date.now() < fim; ) {
		const agora = (await corpo.entidades(56)).find((x) => x.uuid === presa.uuid);
		if (!agora) return undefined;
		if (agora.distancia <= 9) {
			await corpo.parar();
			await corpo.olhar({ x: agora.x, y: agora.y + 0.6, z: agora.z });
			const vistos = await corpo.nomesAVista(16);
			if (vistos.some((v) => v.uuid === presa.uuid)) return vistos;
		}
		const alcance = agora.distancia <= 9 ? 2 : 6;
		if (!(await corpo.ir(agora, { alcance, cavar: false, segundos: 8 }))) {
			// Em morro ou depois de um barranco, só abrindo caminho.
			try {
				await irPara(ctx, agora, { alcance, prazo: 20 });
			} catch (x) {
				soFalha(x);
				return undefined;
			}
			continue;
		}
		for (let i = 0; i < 8 && (await corpo.navegacao()).ativa; i++) if (await ctx.respirar(120)) break;
	}
	return undefined;
}

/** Na dúvida, conta como de alguém. */
export async function estaComNome(ctx: Contexto, bicho: Entidade): Promise<boolean> {
	const vistos = await lerNomes(ctx, bicho);
	return !vistos || temNome(vistos, bicho.uuid);
}

/** Mata a quantidade pedida do bicho e apanha o que cair. Poupa os que têm nome ou estão em cercado de alguém. */
export async function cacarBichos(ctx: Contexto, bicho: string, quantidade: number): Promise<number> {
	podeCacar(bicho);
	const pular = new Set<string>();
	let poupados = 0;
	let mortos = 0;
	let buscas = 0;
	await arrumarBarra(ctx);
	while (mortos < quantidade) {
		const e = await ctx.corpo.estado();
		const perto = await ctx.corpo.entidades(56);
		const presa = perto.find((x) => x.tipo === bicho && !pular.has(x.uuid) && !deColega(ctx, x.uuid) && Math.abs(x.y - e.y) < 20);
		if (presa) {
			pular.add(presa.uuid);
			if (await emCercado(ctx, presa) || intocavel(ctx, e.dimensao, presa)) {
				poupados++;
				ctx.registrar(`poupei ${bicho} em ${texto(presa)}: está em um cercado ou em área protegida`);
				continue;
			}
			const vistos = await lerNomes(ctx, presa);
			if (!vistos) {
				ctx.registrar(`não cheguei perto de ${bicho} em ${texto(presa)}`);
				continue;
			}
			if (temNome(vistos, presa.uuid)) {
				poupados++;
				ctx.registrar(`poupei ${bicho} em ${texto(presa)}: ${vistos.find((v) => v.uuid === presa.uuid)?.nome ?? "não deu para ver se tem nome"}`);
				continue;
			}
			// Só usa a espada se ela não puder acertar de raspão alguém que não é caça.
			const aoLado = (await ctx.corpo.entidades(56, ["passive", "player"])).filter((x) => x.uuid !== presa.uuid && distancia(x, presa) < 10);
			try {
				if (await abater(ctx, presa, aoLado.some((x) => x.tipo !== bicho || temNome(vistos, x.uuid)))) mortos++;
				// O que ele solta leva um instante para aparecer e cair.
				await ctx.respirar(400);
				await apanhar(ctx, undefined, 6);
			} catch (x) {
				// Quem pediu precisa saber dos que já morreram, ou mandaria matar de novo.
				if (mortos === 0 || !(x instanceof Interrompida)) throw x;
				return mortos;
			}
			continue;
		}
		const [l] = ctx.memoria.buscar({ tipo: "mob", chaves: [bicho], perto: e, limite: 1, aceitar: (x) => noPlano(x, e) > 40 && !pular.has(`lugar${x.id}`) });
		if (l && l.confianca > 0.1) {
			pular.add(`lugar${l.id}`);
			ctx.registrar(`lembro de ${bicho} em ${texto(l)}`);
			await irPara(ctx, l, { alcance: 16, prazo: 60 + l.distancia }).catch(soFalha);
			continue;
		}
		if (++buscas > 10) break;
		await explorar(ctx).catch(soFalha);
	}
	if (mortos === 0) throw new Falha(`não achei ${bicho} para caçar${poupados > 0 ? `; poupei ${poupados} que podem ser de alguém` : ""}`);
	return mortos;
}

const CARNES: Readonly<Record<string, string>> = { cow: "beef", mooshroom: "beef", pig: "porkchop", sheep: "mutton", chicken: "chicken" };
/** Além disto, a viagem gasta mais do que a comida enche. */
const LONGE_PARA_COMER = 250;
/** Quantas vezes sai à procura antes de dizer que não há. */
const BUSCAS_DE_COMIDA = 3;
/** Trigo que fica no baú para os bichos do cercado, se não é ele quem passa fome. */
const TRIGO_DOS_BICHOS = 6;
/** Um arbusto dá duas ou três bagas, e um pão vale mais que duas: só compensa o que está perto. */
const BAGAS_POR_VEZ = 16;
/** Faltando mais que isto para a fornada, ele junta outra coisa em vez de esperar ao lado dela. */
const DEMORA_MS = 10_000;
/** Com comida no fogo ele não passa disto: mais longe a fornalha para, e a volta come o que se ganhou. */
const PERTO_DO_FOGO = 40;
/** Sem fome, ele só acende o fogo com tantas carnes na mão, se houver mais por perto: assar uma por vez é uma viagem por refeição. */
const VALE_ACENDER = 4;
const PERTO_PARA_JUNTAR = 100;
/** O que não rendeu durante uma espera, para não tentar de novo a cada volta. */
const adiadosNaEspera = new WeakMap<object, Map<string, number>>();

/** O próximo passo para conseguir comida. `custo` é em blocos de caminhada, contando o trabalho de preparar. */
export type PlanoDeComida = { como: string; custo: number } & ({ pedido: Pedido } | { acao: (ctx: Contexto) => Promise<void> });
export interface OpcoesDeComida {
	/** Quantas comidas prontas a mais. */
	quanto?: number;
	/** É ele quem está com fome: vale também o que já está pronto no baú e, no fim, maçã das folhas. */
	paraMim?: boolean;
	/** Só o que houver a esta distância, sem sair à procura. */
	raio?: number;
}

/**
 * De onde tirar comida agora, do mais barato ao mais caro: o que já tem na mochila, os baús dele, bicho, planta madura
 * da equipe ou de uma vila, baga e melancia. O que está no fogo conta como já juntado. Sem nada disso, procura um pouco; por fim semeia uma horta e diz o que falta.
 */
export async function planoDeComida(ctx: Contexto, { quanto = 8, paraMim = false, raio = LONGE_PARA_COMER }: OpcoesDeComida = {}): Promise<PlanoDeComida> {
	const { corpo, memoria } = ctx;
	const e = await corpo.estado();
	const itens = await tenho(ctx);
	const n = (i: string) => itens.get(i) ?? 0;
	// Quem executa o pedido conta também com o que está no fogo: sem somá-lo aqui, o pedido já nasceria cumprido.
	const noFogo = (item: string) => (paraMim ? 0 : fornadas(ctx).reduce((s, f) => s + (f.item === item ? f.quantidade : 0), 0));
	const fazer = (item: string, mais: number, como: string, custo: number): PlanoDeComida => ({ como, custo, pedido: { tipo: "ter", item, quantidade: n(item) + noFogo(item) + Math.min(mais, quanto) } });
	if (n("wheat") >= 3) return fazer("bread", Math.floor(n("wheat") / 3), "fazer pão com o trigo que tenho", 0);
	// O feno separado para a obra é da obra.
	if (n("hay_block") > 0 && !ctx.separado?.has("hay_block")) return fazer("bread", n("hay_block") * PAES_DO_FARDO, "desfazer o feno e fazer pão", 0);
	const [crua] = [...itens.keys()].filter((i) => `cooked_${i}` in COMIDAS && n(i) > 0).sort((a, b) => n(b) - n(a));
	const assando = fornadas(ctx).filter((f) => f.dimensao === e.dimensao && noPlano(f.onde, e) < 64 && comidaPronta(f.item)).sort((a, b) => a.faltaMs - b.faltaMs);
	const [fogo] = assando;
	// Com outra coisa no fogo e nenhuma fornalha livre, a carne crua espera a vez.
	const cabe = !fogo || assando.some((f) => f.item === `cooked_${crua}`) || n("furnace") > 0
		|| estacoes(ctx, e.dimensao).some((l) => l.chave === "furnace" && distancia(l, e) < 20 && !fornadas(ctx).some((f) => mesmaFornalha(f.onde, l)));
	const assar = crua && cabe && fazer(`cooked_${crua}`, n(crua), `assar ${n(crua)} ${crua}`, 0);
	const cruas = [...itens].reduce((s, [i, q]) => s + (`cooked_${i}` in COMIDAS ? q : 0), 0);
	const juntarMais = !paraMim && cruas < Math.min(quanto, VALE_ACENDER);
	if (assar && !juntarMais) return assar;
	if (n("potato") > 0) return fazer("baked_potato", n("potato"), "assar batata", 0);
	if (fogo && (paraMim || fogo.faltaMs <= DEMORA_MS)) return { como: `buscar ${fogo.quantidade} ${fogo.item} no fogo`, custo: 0, acao: (c) => buscarFornada(c, fogo) };
	const enquantoAssa = (f: Fornada): PlanoDeComida => ({ como: `faltam ${Math.ceil(f.faltaMs / 1000)} s para ${f.quantidade} ${f.item}: aproveitar enquanto assa`, custo: 0, acao: async (c) => {
		const adiar = adiadosNaEspera.get(c.memoria) ?? new Map<string, number>();
		adiadosNaEspera.set(c.memoria, adiar);
		if (!(await aproveitarEspera(c, f, adiar))) await buscarFornada(c, f);
	} });
	quanto -= cruas + assando.reduce((s, f) => s + f.quantidade, 0);
	if (fogo && quanto <= 0) return assar || enquantoAssa(fogo);

	const escuro = !(paraMim && e.fome <= 3) && await indefesoNoEscuro(ctx);
	const ate = Math.min(raio, escuro ? PERTO_NO_ESCURO : LONGE_PARA_COMER);
	const alcance = alcanceDeCasa(ctx, PROCURA_DE_COMIDA, e.dimensao);
	const vale = (p: Pos) => noPlano(p, e) <= ate && !comBando(ctx, { ...p, dimensao: e.dimensao }) && (fogo ? noPlano(p, fogo.onde) <= PERTO_DO_FOGO : pertoDeCasa(ctx, e, p, alcance));
	const planos: PlanoDeComida[] = [];
	const deles = prometidos(ctx, e.dimensao);
	for (const b of meusBaus(ctx, e.dimensao)) {
		const longe = noPlano(b, e);
		if (longe > Math.min(ate, 150) || (fogo && !vale(b))) continue;
		const la = itensDoBau(b);
		const tirar = (item: string, q: number) => planos.push({ como: `tirar ${q} ${item} do baú`, custo: longe, acao: (c) => tirarDoBau(c, b, item, q) });
		const [pronta] = paraMim ? [...la].filter(([i, q]) => q > 0 && comidaPronta(i)).sort((x, y) => COMIDAS[y[0]]! * y[1] - COMIDAS[x[0]]! * x[1]) : [];
		if (pronta) tirar(pronta[0], Math.min(pronta[1], quanto));
		const trigo = (la.get("wheat") ?? 0) - (paraMim ? 0 : TRIGO_DOS_BICHOS);
		if (trigo >= 3) tirar("wheat", Math.min(quanto * 3, trigo - trigo % 3));
		const feno = itensLivres(b, deles).get("hay_block") ?? 0;
		if (feno > 0) tirar("hay_block", Math.min(feno, Math.ceil(quanto / PAES_DO_FARDO)));
		const [carne] = [...la].filter(([i, q]) => q > 0 && eCrua(i)).sort((x, y) => y[1] - x[1]);
		if (carne) tirar(carne[0], Math.min(carne[1], quanto));
	}
	const caca = (tipo: string, custo: number, onde: Pos) => planos.push({ como: `caçar ${tipo} em ${texto(onde)}`, custo,
		...(paraMim ? { acao: (c: Contexto) => cacar(c, CARNES[tipo]!, 2, [tipo], { paraMim }) }
			: fogo ? { acao: async (c: Contexto) => {
				const antes = (await tenho(c)).get(CARNES[tipo]!) ?? 0;
				await cacar(c, CARNES[tipo]!, quanto, [tipo], { aoRedor: { onde: fogo.onde, raio: PERTO_DO_FOGO } });
				// Não alcançou nenhum: na próxima volta, outra coisa rende mais.
				if (((await tenho(c)).get(CARNES[tipo]!) ?? 0) === antes) evitarLugar(c, tipo, onde);
			} } : { pedido: { tipo: "ter" as const, item: `cooked_${CARNES[tipo]!}`, quantidade: n(`cooked_${CARNES[tipo]!}`) + noFogo(`cooked_${CARNES[tipo]!}`) + n(CARNES[tipo]!) + quanto } }) });
	const poupa = poupado(ctx, e.dimensao);
	const vivos = (await corpo.entidades(Math.min(56, ate), ["passive"])).filter((x) => x.tipo in CARNES && !poupa(x, paraMim) && Math.abs(x.y - e.y) < 20 && (paraMim || vale(x)) && !(fogo && !serve(ctx, { chave: x.tipo, x: x.x, z: x.z })) && !intocavel(ctx, e.dimensao, x) && !noMeuCercado(ctx, e.dimensao, x));
	// Enquanto falta cama à equipe, a ovelha um pouco mais longe vale mais: dá a carne e a lã.
	const querLa = !paraMim && !fogo && faltamCamas(ctx, e.dimensao) > 0;
	if (querLa) vivos.sort((a, b) => a.distancia - (a.tipo === "sheep" ? LA_VALE : 0) - b.distancia + (b.tipo === "sheep" ? LA_VALE : 0));
	for (const x of vivos.slice(0, 4)) {
		if (await emCercado(ctx, x)) continue;
		caca(x.tipo, x.distancia + 15, x);
		break;
	}
	// Com o fogo aceso, só o que está à vista: bicho lembrado pode já não estar lá.
	const lembrar = (quais: readonly string[]) => bichoLembrado(ctx, CARNES.cow!, quais, e, (l) => vale(l) && !poupa({ ...l, tipo: l.chave }, paraMim) && !noMeuCercado(ctx, e.dimensao, l));
	const [qualquer, ovelha] = fogo ? [] : [lembrar(Object.keys(CARNES)), querLa ? lembrar(["sheep"]) : undefined];
	const lembrado = ovelha && noPlano(ovelha, e) - LA_VALE < noPlano(qualquer!, e) ? ovelha : qualquer;
	if (lembrado) caca(lembrado.chave, noPlano(lembrado, e) + 40, lembrado);
	const chunks = Math.max(1, Math.min(6, Math.ceil(ate / 16)));
	const maduras = (await plantasMaduras(ctx, chunks)).filter(vale);
	for (const id of ["wheat", "carrots", "potatoes"]) {
		const pes = maduras.filter((p) => p.id === id);
		if (pes.length + (id === "wheat" ? n("wheat") : 2) < 3) continue;
		planos.push({ como: `colher ${pes.length} ${id} em ${texto(pes[0]!)}`, custo: distancia(pes[0]!, e) + (id === "wheat" ? 5 : id === "potatoes" ? 10 : 0),
			acao: async (c) => { if (await colherMaduras(c, pes, id === "wheat" ? quanto * 3 : quanto) === 0) throw new Falha(`não cheguei à plantação em ${texto(pes[0]!)}`); } });
	}
	const fardos = (await fardosAVista(ctx, e.dimensao, chunks)).filter((p) => vale(p) && serve(ctx, { chave: "hay_block", ...p }));
	if (fardos[0]) planos.push({ como: `tirar o feno em ${texto(fardos[0])}`, custo: distancia(fardos[0], e) + 5, acao: async (c) => {
		if (await pegarFardos(c, fardos, Math.ceil(quanto / PAES_DO_FARDO)) === 0) evitarLugar(c, "hay_block", fardos[0]!);
	} });
	const bagas = (await bagasMaduras(ctx, chunks)).filter((p) => vale(p) && serve(ctx, { chave: "sweet_berry_bush", ...p }));
	if (bagas[0]) planos.push({ como: `colher bagas em ${texto(bagas[0])}`, custo: distancia(bagas[0], e) + 25, acao: async (c) => {
		const antes = (await tenho(c)).get("sweet_berries") ?? 0;
		await colherBagas(c, bagas, BAGAS_POR_VEZ);
		// Sem trazer nada, outro lugar serve melhor da próxima vez.
		if (((await tenho(c)).get("sweet_berries") ?? 0) === antes) evitarLugar(c, "sweet_berry_bush", bagas[0]!);
	} });
	const [melancia] = memoria.buscar({ tipo: "recurso", chaves: ["melon"], perto: e, limite: 1, aceitar: (l) => vale(l) && serve(ctx, l) && !intocavel(ctx, e.dimensao, l) });
	if (melancia) planos.push({ ...fazer("melon_slice", quanto, `colher melancia em ${texto(melancia)}`, noPlano(melancia, e) + 20) });
	const [melhor] = planos.sort((a, b) => a.custo - b.custo);
	if (assar && !(melhor && melhor.custo <= PERTO_PARA_JUNTAR)) return assar;
	if (melhor) return melhor;
	if (fogo) return enquantoAssa(fogo);
	if (escuro) return { como: "esperar o dia", custo: Infinity, acao: async () => { throw new SoDeDia(E_NOITE); } };
	if (raio < LONGE_PARA_COMER) return { como: "desistir", custo: Infinity, acao: async () => { throw new Falha(`não há nada de comer a ${raio} blocos daqui`); } };
	const vezes = ctx.procura.item === PROCURA_DE_COMIDA ? ctx.procura.vezes : 0;
	// Ainda perto da lavoura: se a procura não der em nada, ele sabe dizer quando há trigo.
	await olharTrigo(ctx, e.dimensao);
	// Antes de se afastar: perto de casa ela será colhida; do outro lado do mundo, não.
	if (!paraMim && vezes === 0 && !semeouAgora.has(ctx.memoria) && await daParaSemear(ctx)) {
		return { como: "semear uma horta", custo: Infinity, acao: async (c) => {
			semeouAgora.add(c.memoria);
			await semear(c);
		} };
	}
	if (vezes < BUSCAS_DE_COMIDA) {
		return { como: "procurar comida", custo: Infinity, acao: async (c) => {
			c.procura = { item: PROCURA_DE_COMIDA, vezes: vezes + 1 };
			await explorar(c, [], PROCURA_DE_COMIDA);
		} };
	}
	return { como: "o último recurso", custo: Infinity, acao: async (c) => { if (!paraMim || !(await macaDasFolhas(c))) await semComida(c); } };
}
const PROCURA_DE_COMIDA = "comida";
/** Quantos blocos a mais ele anda por uma ovelha, enquanto falta cama. */
const LA_VALE = 40;
/** Se não deu certo uma vez, não tenta outra no mesmo lugar. */
const semeouAgora = new WeakSet<object>();

/** Uma folha de carvalho em cada duzentas solta maçã: só vale para quem está passando fome. */
async function macaDasFolhas(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const tem = async () => (await tenho(ctx)).get("apple") ?? 0;
	const antes = await tem();
	const obras = protegidas(ctx, e.dimensao);
	const folhas = (await ctx.corpo.varrer(2, ["oak_leaves", "dark_oak_leaves"], 400)).achados.filter((p) => Math.abs(p.y - e.y) < 6 && !obras.some((c) => dentroDe(c, p, 4)))
		.sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 150);
	if (folhas.length < 20) return false;
	ctx.registrar("comida: tirando folhas de carvalho atrás de maçã");
	await aoAlcance(ctx, folhas, 3, async (perto) => {
		for (const p of perto) await quebrar(ctx, p);
		await apanhar(ctx, "apple", 7);
		return await tem() === antes;
	});
	return await tem() > antes;
}

const TUFOS_PARA_SEMEAR = 24;
/** Ainda não tem horta, e o capim daqui dá sementes para uma: sem capim à vista, a procura por ele não teria fim. */
async function daParaSemear(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const horta = minhaHorta(ctx, e.dimensao);
	// Pisada, comida por um bicho ou já colhida por outro: não é mais horta.
	if (horta && (await ctx.corpo.blocos(horta.celulas.map((c) => mais(c, 0, 1, 0)))).some((b) => !b.carregado || b.id === "wheat")) return false;
	const itens = await tenho(ctx);
	if ((itens.get("wheat_seeds") ?? 0) >= 6) return true;
	return (await ctx.corpo.varrer(2, CAPIM, 200)).achados.filter((p) => Math.abs(p.y - e.y) < 8).length >= TUFOS_PARA_SEMEAR;
}

async function semear(ctx: Contexto): Promise<void> {
	try {
		if (![...(await tenho(ctx)).keys()].some((i) => i.endsWith("_hoe"))) await conseguirSo(ctx, "wooden_hoe", 1, "uma enxada");
		const tem = (await tenho(ctx)).get("wheat_seeds") ?? 0;
		if (tem < 6) await juntarSementes(ctx, 9 - tem);
		const pes = await semearHorta(ctx);
		const horta = minhaHorta(ctx, (await ctx.corpo.estado()).dimensao);
		ctx.registrar(pes > 0 ? `semeei ${pes} pés de trigo em ${texto(horta!.celulas[0]!)}: dão pão em uns 30 min` : "aqui não há terra livre para uma horta");
	} catch (x) {
		ctx.registrar(`sem horta: ${soFalha(x).message}`);
	}
}

/** Nada serviu. Não é falha de percurso, que se tenta de novo em seguida: é falta do que comer, e quem pediu precisa saber. */
async function semComida(ctx: Contexto): Promise<void> {
	ctx.procura = { item: "", vezes: 0 };
	if (await daParaSemear(ctx)) await semear(ctx);
	const horta = minhaHorta(ctx, (await ctx.corpo.estado()).dimensao);
	throw new SemPlano(`não achei comida: nada nos baús, nem bicho, plantação madura, baga ou melancia por perto${horta ? `. A horta que semeei em ${texto(horta.celulas[0]!)} há ${Math.round((Date.now() - horta.desde) / 60_000)} min ainda cresce` : ""}. ${faltaTrigo(ctx)}`);
}

/** Dá um passo atrás de comida para ele mesmo. */
export async function buscarComida(ctx: Contexto, o: OpcoesDeComida = {}): Promise<void> {
	const plano = await planoDeComida(ctx, { quanto: 4, paraMim: true, ...o });
	ctx.registrar(`comida: ${plano.como}`);
	if ("acao" in plano) return plano.acao(ctx);
	// Um passo só: o que vai para o fogo fica assando, e quem chamou já conta com ele.
	await conseguirSo(ctx, plano.pedido.item, plano.pedido.quantidade, plano.pedido.item, 1);
}

/** O que fica com ele: ferramentas, armadura, um pouco de comida, luz e blocos para se virar no caminho. */
const COMIGO: Readonly<Record<string, number>> = { cobblestone: 32, torch: 16 };
const EQUIPAMENTO = /_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)$|^(shield|bow|crossbow|shears|bucket|water_bucket|flint_and_steel)$/;
export const ficaComigo = (item: string) => (EQUIPAMENTO.test(item) ? Infinity : item in COMIDAS && !eCrua(item) ? 16 : COMIGO[item] ?? 0);
export const sobras = (itens: ReadonlyMap<string, number>, fica: (item: string) => number = ficaComigo) => [...itens].filter(([i, n]) => n > fica(i)).map(([i]) => i);

/** Onde o app guarda o lugar dos baús comuns da vila. */
const ESTOQUE = "estoque da equipe";
/** Baús dele a esta distância um do outro são do mesmo depósito: dividem os tipos entre si. */
const MESMO_DEPOSITO = 16;

/** Guarda o que não precisa carregar, cada coisa no baú do seu tipo: nos da equipe, se estão a `raio`; senão, nos dele mais perto. Sem nenhum, põe um novo. */
export async function guardarTudo(ctx: Contexto, fica: (item: string) => number = ficaComigo, raio = 200): Promise<void> {
	if (sobras(await tenho(ctx), fica).length === 0) throw new Falha("não tenho nada para guardar: só o que uso no dia a dia");
	const tentados = new Set<string>();
	for (let i = 0; i < 8; i++) {
		const e = await ctx.corpo.estado();
		const perto = (ps: readonly Pos[]) => ps.filter((p) => !tentados.has(chave(p)) && noPlano(p, e) < raio).sort((a, b) => distancia(a, e) - distancia(b, e));
		const daEquipe = e.dimensao === "overworld" ? ctx.memoria.guardado<Pos[]>(ESTOQUE) ?? [] : [];
		const meus = perto(meusBaus(ctx, e.dimensao).filter((b) => !daEquipe.some((p) => chave(p) === chave(b))));
		// Os da equipe vão na ordem combinada: é por ela que todos escolhem o mesmo baú.
		const grupo = perto(daEquipe).length > 0 ? daEquipe : meus.filter((b) => noPlano(b, meus[0]!) <= MESMO_DEPOSITO).sort((a, b) => a.x - b.x || a.z - b.z || a.y - b.y);
		if (grupo.length === 0) break;
		const r = await guardarPorTipo(ctx, grupo, fica).catch((x) => { ctx.registrar(soFalha(x).message); return "cheio" as const; });
		if (r === "pronto") return;
		if (r === "falta-bau") await conseguirBau(ctx);
		else for (const p of grupo) tentados.add(chave(p));
	}
	await conseguirBau(ctx);
	const onde = await lugarParaBau(ctx).catch(async (x) => {
		if (!(x instanceof Falha) || !(await irAoSeco(ctx))) throw x;
		return lugarParaBau(ctx);
	});
	await porBau(ctx, onde);
	ctx.registrar(`pus um baú em ${texto(onde)}`);
	await guardarNoBau(ctx, onde, new Map([...(await tenho(ctx)).keys()].map((i) => [i, fica(i)])), () => false);
	if (sobras(await tenho(ctx), fica).length > 0) throw new Falha("o baú encheu e ainda sobrou coisa para guardar");
}

const conseguirBau = (ctx: Contexto) => conseguirSo(ctx, "chest", 1, "um baú");

const BAU_A_MAO = 48;
/** Consegue um item sem depender de quem distribui o trabalho. `nome`: como ele aparece no motivo, se não der. */
export async function conseguirSo(ctx: Contexto, item: string, quantidade: number, nome: string, passos = 20): Promise<void> {
	const planejador = new Planejador(ctx.jogo);
	for (let i = 0; i < passos; i++) {
		const inventario = await tenho(ctx);
		if ((inventario.get(item) ?? 0) >= quantidade) return;
		// Fabricar precisa de lugar na mochila.
		await abrirEspaco(ctx, 2);
		try {
			const e = await ctx.corpo.estado();
			const ha = (qual: string) => estacoes(ctx, e.dimensao).some((l) => l.chave === qual && distancia(l, e) < 20);
			// Sem as distâncias, o bambu do outro lado do mapa parecia tão perto quanto a árvore ao lado.
			const baus = meusBaus(ctx, e.dimensao).filter((l) => noPlano(l, e) < BAU_A_MAO).map((l) => {
				const itens = itensDoBau(l);
				itens.delete(item);
				return { id: `${l.x},${l.y},${l.z}`, itens, custo: 4 + noPlano(l, e) / 3 };
			});
			const [passo] = planejador.planejar({ tipo: "ter", item, quantidade }, { inventario, baus, distancia: distanciaDaFonte(ctx, e), estacoes: { mesa: ha("crafting_table"), fornalha: ha("furnace") } });
			if (passo) await executarPasso(ctx, passo);
		} catch (x) {
			if (x instanceof SemPlano) throw new Falha(`não sei como conseguir ${nome}: ${x.message}`);
			throw x;
		}
	}
	if (passos > 1) throw new Falha(`não consegui fazer ${nome}`);
}

/** Chão firme, dois blocos livres para a tampa abrir e nenhum baú ao lado, que se juntaria a este. */
async function lugarParaBau(ctx: Contexto): Promise<Pos> {
	const e = await ctx.corpo.estado();
	const base = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
	const naBase = base && base.dimensao === e.dimensao && base.y === pes(e).y && noPlano(centro(base), e) < 2;
	// Do meio da sala os lados livres são sempre os mesmos, e o corpo não fica no lugar do baú.
	if (naBase) await centralizar(ctx, base);
	const p = pes(await ctx.corpo.estado());
	const lados = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]] as const;
	const volta = await Redondeza.ver(ctx, p);
	for (const cavar of [false, true]) {
		for (const [x, z] of cavar ? lados.slice(0, 4) : lados) {
			const onde = mais(p, x, 0, z);
			const [aqui, acima, chao, ...emVolta] = await ctx.corpo.blocos([onde, mais(onde, 0, 1, 0), mais(onde, 0, -1, 0),
				mais(onde, 1, 0, 0), mais(onde, -1, 0, 0), mais(onde, 0, 0, 1), mais(onde, 0, 0, -1)]);
			if (!temBloco(chao) || /torch|lantern/.test(aqui!.id) || reservadoNaBase(ctx, e.dimensao, onde) || !volta.serve([onde]) || emVolta.some((b) => b.id.endsWith("chest"))) continue;
			const fechados = [acima!, aqui!].filter((b) => b.altura > 0 || /water|lava/.test(b.id));
			if (fechados.length === 0) return onde;
			if (!cavar || fechados.some((b) => b.altura === 0 || b.dureza < 0 || b.dureza > 5 || DE_ALGUEM.test(b.id))) continue;
			let livre = true;
			for (const b of fechados) livre &&= await quebrar(ctx, b);
			if (livre) return onde;
		}
	}
	throw new Falha(`sem lugar para pôr um baú perto de ${texto(p)}`);
}

/** Põe a cama da mochila ao lado dele. A cabeceira fica para o lado oposto. */
async function porCamaAqui(ctx: Contexto, cama: string): Promise<Pos> {
	const { corpo } = ctx;
	const daqui = async (cavar: boolean): Promise<Pos | undefined> => {
		const p = pes(await corpo.estado());
		for (const [rumo, x, z] of RUMOS) {
			const pe = mais(p, x, 0, z);
			const cabeceira = mais(p, x * 2, 0, z * 2);
			const b = await corpo.blocos([pe, cabeceira, mais(pe, 0, 1, 0), mais(cabeceira, 0, 1, 0), mais(pe, 0, -1, 0), mais(cabeceira, 0, -1, 0)]);
			if (!b.slice(4).every(temBloco) || b.slice(0, 4).some((c) => /water|lava/.test(c.id))) continue;
			const fechados = b.slice(0, 4).filter((c) => c.altura > 0);
			if (fechados.length > 0 && (!cavar || fechados.some((c) => c.dureza < 0 || c.dureza > 5 || DE_ALGUEM.test(c.id)))) continue;
			if (!(await cabeMovel(ctx, [pe, cabeceira]))) continue;
			let livre = true;
			for (const c of fechados) livre &&= await quebrar(ctx, c);
			if (livre && await colocar(ctx, pe, cama, `${cama}[facing=${rumo}]`)) {
				marcarMeu(ctx, pe, true);
				return pe;
			}
		}
		return undefined;
	};
	const aqui = await daqui(false);
	if (aqui) return aqui;
	// Em barranco: procura três blocos planos em fila por perto; sem eles, abre espaço no morro.
	const e = await corpo.estado();
	for (const p of (await planosPerto(ctx, pes(e), 2)).slice(0, 3)) {
		await irPara(ctx, centro(p), { alcance: 0.8, prazo: 20 }).catch(soFalha);
		const la = await daqui(false);
		if (la) return la;
	}
	const cavada = await daqui(true);
	if (cavada) return cavada;
	throw new Falha("não achei lugar plano aqui para pôr a cama");
}

/** Clicar na cama já marca onde ele renasce, mesmo de dia, quando o jogo não deixa dormir. */
async function renascerAqui(ctx: Contexto, cama: Pos): Promise<void> {
	if (distancia(await ctx.corpo.estado(), centro(cama)) > 3) await irPara(ctx, centro(cama), { alcance: 2, prazo: 60 + distancia(cama, await ctx.corpo.estado()) });
	await ctx.corpo.olhar(centro(cama));
	await ctx.corpo.usarEm(cama);
	await ctx.respirar(300);
	ctx.memoria.guardar("cama", cama);
	ctx.registrar(`marquei a cama em ${texto(cama)}: é aqui que eu renasço`);
}

/** Até onde vale ir buscar a própria cama, em vez de fazer outra. */
const PERTO_DA_VILA = 200;
/** Desarma a cama dele que ficou longe, para armar de novo no lugar combinado. Com outro dormindo nela, não. */
export async function trazerCama(ctx: Contexto, para: Pos): Promise<boolean> {
	const cama = ctx.memoria.guardado<Pos | null>("cama");
	if (!cama || noPlano(cama, para) > PERTO_DA_VILA) return false;
	const e = await ctx.corpo.estado();
	if (e.dimensao !== "overworld") return false;
	await irPara(ctx, centro(mais(cama, 1, 0, 0)), { alcance: 2.5, prazo: 120 + noPlano(cama, e) });
	const [b] = await ctx.corpo.blocos([cama]);
	if (!b?.carregado) return false;
	// Já não está lá: não vale voltar a procurar.
	if (!b.id.endsWith("_bed")) {
		ctx.memoria.guardar("cama", null);
		return false;
	}
	if ((await ctx.corpo.entidades(6, ["player"])).some((x) => noPlano(x, centro(cama)) < 1.6 && x.y - cama.y > 0.5 && x.y - cama.y < 0.75)) return false;
	await recolher(ctx, cama, b.id);
	const veio = camaNaMao(await tenho(ctx)) !== undefined;
	if (veio) ctx.memoria.guardar("cama", null);
	return veio;
}

/** Para onde a cabeceira cabe a partir deste pé, sem tampar porta nem baú e sem fechar ninguém. */
async function rumoQueCabe(ctx: Contexto, pe: Pos): Promise<Rumo | undefined> {
	for (const rumo of ["north", "south", "east", "west"] as const) {
		const cabeceira = mais(pe, PASSO[rumo].x, 0, PASSO[rumo].z);
		const b = await ctx.corpo.blocos([pe, cabeceira, mais(pe, 0, -1, 0), mais(cabeceira, 0, -1, 0)]);
		if (b.slice(0, 2).every((x) => x.altura < 0.1) && b.slice(2).every(temBloco) && await cabeMovel(ctx, [pe, cabeceira])) return rumo;
	}
	return undefined;
}

/** O chefe lê isto e manda fazer uma cama antes de mandar outro morar ali. */
export const CASA_SEM_CAMA = "a casa ainda não tem cama";
/**
 * Passa a morar numa casa pronta. Se a cama ainda não está nela, leva: a da mochila ou, sem nenhuma, a dele mesmo, nunca a de um colega.
 * `rumo`: para onde o projeto vira a cabeceira.
 */
export async function morarEm(ctx: Contexto, cama: Pos, rumo?: Rumo): Promise<void> {
	const la = async () => (await ctx.corpo.blocos([cama]))[0]!;
	// De longe não se vê se ela está lá.
	if (!(await la()).carregado) await encostarNaCama(ctx, cama);
	if (!(await la()).id.endsWith("_bed")) {
		if (!camaNaMao(await tenho(ctx)) && !(await trazerCama(ctx, cama))) throw new Falha(`${CASA_SEM_CAMA} em ${texto(cama)}`);
		ctx.registrar(`a casa está sem cama: levo a minha para ${texto(cama)}`);
		if (noPlano(await ctx.corpo.estado(), cama) > 8) await irPara(ctx, centro(cama), { alcance: 3, prazo: 60 + distancia(cama, await ctx.corpo.estado()) });
		const cabe = rumo ?? await rumoQueCabe(ctx, cama);
		if (!cabe) throw new Falha(`a cama não cabe em ${texto(cama)}`);
		await armar(ctx, cama, cabe);
		if (!(await la()).id.endsWith("_bed")) throw new Falha(`não consegui armar a cama em ${texto(cama)}`);
	}
	await encostarNaCama(ctx, cama);
	await colegaNaCama(ctx, cama);
	await renascerAqui(ctx, cama);
}

/**
 * Dorme na cama dele, em uma da mochila ou em outra que conheça por perto, nessa ordem.
 * `ficar`: a cama da mochila fica posta, e de dia ele ao menos marca nela onde renasce.
 */
export async function dormirAgora(ctx: Contexto, { ficar = false } = {}): Promise<void> {
	const { memoria } = ctx;
	const e = await ctx.corpo.estado();
	if (e.dimensao !== "overworld") throw new Falha(`cama explode no ${nomeDaDimensao(e.dimensao)}: só durmo no mundo normal`);
	await acertarRelogio(ctx, true);
	const camas = estacoes(ctx, e.dimensao).filter((l) => l.chave === "bed").sort((a, b) => distancia(a, e) - distancia(b, e));
	// A conta da hora erra se outra pessoa dormiu ou se mexeram no relógio: com cama ao lado, vale tentar.
	const naMao = camaNaMao(await tenho(ctx));
	const minha = memoria.guardado<Pos | null>("cama");
	const temCama = naMao !== undefined || (minha && distancia(minha, e) < 300);
	if (eNoite(ctx) === false && !(camas[0] && distancia(camas[0], e) < 24) && !(ficar && temCama)) throw new Falha("ainda é de dia: só dá para dormir à noite");
	const conhecida = minha && distancia(minha, e) < 300 ? minha : naMao ? undefined : camas.find((c) => distancia(c, e) < 100);
	let posta: Pos | undefined;
	if (conhecida) {
		await colegaNaCama(ctx, conhecida);
		const base = memoria.guardado<(Pos & { dimensao: string }) | null>("base");
		if (conhecida === minha && base && distancia(base, minha) < 5) await entrarNaToca(ctx, base);
		else await encostarNaCama(ctx, conhecida);
	} else if (naMao) posta = await porCamaAqui(ctx, naMao);
	else throw new Falha("não tenho cama nem sei de uma por perto");

	const cama = posta ?? conhecida!;
	if (ficar && (posta || conhecida === minha)) await renascerAqui(ctx, cama);
	const dormiu = !(ficar && eNoite(ctx) === false) && await dormirNaCama(ctx);
	// Também o tira de cima dela se a noite não passou.
	if (posta && naMao && !ficar) await recolher(ctx, posta, naMao);
	// De dia não há como dormir, e o que dava para fazer está feito.
	if (!dormiu && ficar && (posta || conhecida === minha) && eNoite(ctx) === false) return;
	if (!dormiu) throw new Falha(eNoite(ctx) === false ? "ainda é de dia: só dá para dormir à noite" : "não consegui dormir: precisa ser noite, sem monstros por perto e com todos os jogadores na cama");
}
