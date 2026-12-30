import type { Bloco, Entidade, Estado, Pos } from "@golem/corpo";
import type { Fonte } from "@golem/planejador";
import { ALCANCA_DO_CHAO, colherDoAlto, peDaArvore, quebrarSeguidos } from "./arvore.ts";
import { anotarToco, comPressa, lugaresDaMuda, mudaDe, replantar, replantarTocos, tocos } from "./bosque.ts";
import {
	centro, chave, type Contexto, contar, debaixoDagua, distancia, eRuim, esperarAte, evitarLugar, Falha, Interrompida, lugarRuim, mais, Morreu, noModoJusto, noPlano, olhos, PARADO, pes, SemDescida, SemPicareta, SemSaida, serve, texto,
} from "./contexto.ts";
import { CavernaCheia, cavernaRecusada, chegarPorCima, comVigia, cruzamCaverna, garantirEspada, naCaverna, passaPeloBando, penaDaCaverna, recusarCaverna } from "./caverna.ts";
import { noMeuCercado } from "./cercas.ts";
import { notarCorte } from "./bocas.ts";
import { poupado } from "./poupar.ts";
import { reservaDaArea } from "./equipe.ts";
import { acabarBusca, explorar, longeQueVale, matasDe } from "./explorar.ts";
import { fabricar } from "./fabricar.ts";
import { DE_PICARETA, fazerComOQueTem, machadoQueFalta, pedrasParaAfiar, refazerPicareta, TRONCOS_DA_TROCA, usosDePicareta } from "./ferramenta.ts";
import { tomarFolego } from "./folego.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { daParaGarimpar, estaNaGaleria, garimpar } from "./galeria.ts";
import { abrirEspaco, arrumarBarra, BARRA, BLOCOS_COMUNS, cabeNaMochila, comidaPronta, espacoParaQuebrar, espacoSemDesgaste, melhorArma, segurar, tenho } from "./inventario.ts";
import { aguardarTrajeto, alturaEm, irPara } from "./mover.ts";
import { AO_LADO, E_NOITE, indefesoNoEscuro, SoDeDia } from "./noite.ts";
import { emCercado } from "./passeios.ts";
import { contarCamas, faltamCamas } from "./camas.ts";
import { alcanceDeCasa, pertoDeCasa } from "./casa.ts";
import { anotarAbate } from "./mapa.ts";
import { acertouRastro, bichoLembrado, conferirBichos, seguirRastro, semRastro } from "./rastro.ts";
import { type Caixa, cruza, dentroDe, intocavel, protegidas } from "./protegidas.ts";
import { comBando } from "./saqueadores.ts";
import { anotarSemCaminho, semCaminhoDaqui } from "./semcaminho.ts";
import { eTochaDePe } from "./tochas.ts";

/** Um pouco menos que os 4,5 blocos do jogo, para não falhar na beirada. */
export const ALCANCE = 4.3;
const LADOS: readonly [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
export const vizinhos = (p: Pos) => LADOS.map(([x, y, z]) => mais(p, x, y, z));

/** Com a cabeça na água, e pior ainda boiando, cada bloco demora de 5 a 25 vezes mais. Parar antes do fim perde tudo. */
const TEMPO_NA_AGUA = 7;

const AR_PARA_DESCER = 220;
/** Boiando ele cava 5 vezes mais devagar que de pé: solta o nado e pousa no fundo, se ele estiver logo ali. */
async function pousarNoFundo(ctx: Contexto, e: Estado, alvo: Pos): Promise<Estado> {
	if (!e.naAgua || e.noChao || e.ar < AR_PARA_DESCER || alvo.y > e.y + 0.5) return e;
	const embaixo = await ctx.corpo.blocos([1, 2, 3].map((h) => mais(pes(e), 0, -h, 0)));
	const fundo = embaixo.find((b) => temBloco(b));
	// Quem abre uma saída lá em cima não pode voltar para o fundo.
	if (!fundo || alvo.y > fundo.y + 1) return e;
	await ctx.corpo.parar();
	await ctx.corpo.teclas({});
	await esperarAte(ctx, 2_000, async () => (await ctx.corpo.estado()).noChao);
	return ctx.corpo.estado();
}

/** Com os olhos na água, a quebra é cinco vezes mais lenta; sem chão embaixo, outras cinco. */
const boiando = (e: Pick<Estado, "naAgua" | "noChao">) => e.naAgua && !e.noChao;
const VELOCIDADE: Readonly<Record<string, number>> = { wooden: 2, stone: 4, copper: 5, iron: 6, diamond: 8, netherite: 9, golden: 12 };

/** Quantos segundos o bloco leva para quebrar, pela conta do jogo. */
export function demoraParaQuebrar(b: Pick<Bloco, "dureza" | "soltaItem">, ferramenta: string | undefined, e: Pick<Estado, "naAgua" | "noChao">): number {
	const nivel = /^([a-z]+)_(?:pickaxe|axe|shovel|hoe)$/.exec(ferramenta ?? "")?.[1] ?? "";
	return b.dureza * (b.soltaItem === false ? 5 : 1.5) / (VELOCIDADE[nivel] ?? 1) * (boiando(e) ? 25 : e.naAgua ? 5 : 1);
}

/** Um lugar seco, com chão, de onde a mão alcança o bloco. `false` se não há, ou se não chegou. */
async function irAoPostoSeco(ctx: Contexto, alvo: Pos): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const aqui = chave(pes(e));
	const celulas: Pos[] = [];
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = -5; y <= 3; y++) celulas.push(mais(pes(alvo), x, y, z));
	const vistos = new Map<string, Bloco>();
	for (let i = 0; i < celulas.length; i += 200) for (const b of await ctx.corpo.blocos(celulas.slice(i, i + 200))) vistos.set(chave(b), b);
	const livre = (p: Pos) => { const b = vistos.get(chave(p)); return b !== undefined && b.carregado && b.altura === 0 && !/water|lava|kelp|seagrass/.test(b.id); };
	const postos = celulas.filter((p) => livre(p) && livre(mais(p, 0, 1, 0)) && temBloco(vistos.get(chave(mais(p, 0, -1, 0)))) && chave(mais(p, 0, -1, 0)) !== chave(alvo)
		&& chave(p) !== aqui && distancia(mais(p, 0.5, 1.62, 0.5), centro(alvo)) <= ALCANCE - 0.2).sort((a, b) => distancia(a, e) - distancia(b, e));
	for (const p of postos.slice(0, 2)) {
		if (await ctx.corpo.ir(centro(p), { alcance: 0.8, cavar: false, segundos: 12 })) await aguardarTrajeto(ctx, 12);
		const la = await ctx.corpo.estado();
		if (!la.naAgua && la.noChao && distancia(olhos(la), centro(alvo)) <= ALCANCE) return true;
	}
	return false;
}

/** Firma o pé antes de quebrar: na margem, no fundo ou num bloco posto embaixo. `false`: dali só dá para quebrar boiando. */
async function firmarOPe(ctx: Contexto, alvo: Pos): Promise<boolean> {
	let e = await ctx.corpo.estado();
	if (!e.naAgua) return true;
	const [b] = await ctx.corpo.blocos([alvo], true);
	// De pé no fundo, areia e argila saem em poucos segundos: não vale sair da água por elas.
	const rapido = async () => { e = await ctx.corpo.estado(); return !boiando(e) && b !== undefined && demoraParaQuebrar(b, (await ctx.corpo.inventario()).find((p) => p.espaco === b.melhorEspaco)?.item, e) < 6; };
	if (await rapido() || await irAoPostoSeco(ctx, alvo)) return true;
	// Sem fôlego ele não desce até o fundo: enche o peito antes.
	if (boiando(await ctx.corpo.estado()) && e.ar < AR_PARA_DESCER) await tomarFolego(ctx);
	e = await pousarNoFundo(ctx, await ctx.corpo.estado(), alvo);
	if (!boiando(e)) return true;
	const p = pes(e);
	const tem = await tenho(ctx);
	const degrau = BLOCOS_COMUNS.find((i) => (tem.get(i) ?? 0) > 0);
	if (!degrau || !(await ctx.corpo.blocos([mais(p, 0, -1, 0)])).every((x) => x.id === "water")) return false;
	await segurar(ctx, degrau);
	if (!(await ctx.corpo.colocar(mais(p, 0, -1, 0), degrau)).aceito) return false;
	await ctx.corpo.teclas({});
	return esperarAte(ctx, 2_500, async () => (await ctx.corpo.estado()).noChao);
}

/** Quebra um bloco ao alcance com a melhor ferramenta da barra. O que não anda no tempo da conta falha logo: quem chamou muda de lugar. */
export async function quebrar(ctx: Contexto, alvo: Pos): Promise<boolean> {
	let demorou = 0;
	for (let tentativa = 0; tentativa < 3 && demorou < 2; tentativa++) {
		// Cada pedido espera um quadro do jogo; juntos, esperam o mesmo.
		const [[b], antes, pilhas] = await Promise.all([ctx.corpo.blocos([alvo], true), ctx.corpo.estado(), ctx.corpo.inventario()]);
		if (!b?.carregado) return false;
		if (b.ar) return true;
		const e = await pousarNoFundo(ctx, antes, alvo);
		if (b.dureza < 0 || distancia(olhos(e), centro(alvo)) > ALCANCE + 0.9 || intocavel(ctx, e.dimensao, alvo)) return false;
		const espaco = espacoParaQuebrar(ctx, pilhas, b);
		const demora = demoraParaQuebrar(b, pilhas.find((p) => p.espaco === (espaco ?? e.espaco))?.item, e);
		if (espaco !== undefined) await ctx.corpo.selecionar(espaco);
		await ctx.corpo.olhar(centro(alvo));
		await ctx.corpo.quebrar(alvo);
		const fim = Date.now() + (e.naAgua ? 4500 : 2500) + Math.min(b.dureza * 6000 * (e.naAgua ? TEMPO_NA_AGUA : 1), Math.max(25_000, b.dureza * 6000), demora * (e.naAgua ? 1.5 : 2.5) * 1000);
		demorou++;
		while (Date.now() < fim) {
			if (await ctx.respirar(50)) {
				demorou--;
				break;
			}
			const [agora] = await ctx.corpo.blocos([alvo]);
			if (agora && agora.id !== b.id) {
				notarCorte(ctx, e.dimensao, b);
				return true;
			}
		}
		await ctx.corpo.pararDeQuebrar();
	}
	return false;
}

/** Uma árvore grande solta dezenas de itens. */
const APANHAR_MS = 60_000;
/** O que sobra no mundo ou ele mesmo joga fora: não vale um passo. */
const NAO_VALE = /^(?:stone|(?:cobbled_)?deepslate|cobblestone|andesite|diorite|granite|tuff|(?:red_)?sand(?:stone)?|gravel|dirt|coarse_dirt|grass_block|netherrack|clay_ball|flint|rotten_flesh|poisonous_potato|spider_eye|pointed_dripstone|snowball|moss_block|ink_sac|egg|feather|kelp|seagrass|\w*grass|leaf_litter|pink_petals|wildflowers|dandelion|poppy|cornflower|azure_bluet|oxeye_daisy|\w+_leaves|stick|\w+_seeds)$/;
export const valeApanhar = (item: string) => !NAO_VALE.test(item);

/** Entre ele e o item há uma construção: não se abre parede nem cerca por uma muda. A que parou encostada na cerca ele pega do bloco ao lado. */
async function porObra(ctx: Contexto, alvo: Pos): Promise<boolean> {
	const e = await ctx.corpo.estado();
	return cruza(protegidas(ctx, e.dimensao), e, alvo, 0);
}

/** Pisa nos itens caídos por perto até eles entrarem no inventário. */
export async function apanhar(ctx: Contexto, item: string | ((id: string, onde: Pos) => boolean) | undefined, raio = 7): Promise<void> {
	const quero = (e: Entidade) => (typeof item === "function" ? item(e.item?.id ?? "", e) : !item || e.item?.id === item);
	const desistir = new Set<string>();
	const interrompidos = new Set<string>();
	let abriu = false;
	let presos = 0;
	for (const fim = Date.now() + APANHAR_MS; Date.now() < fim;) {
		const alvo = (await ctx.corpo.entidades(raio, ["item"])).find((e) => !desistir.has(e.uuid) && quero(e));
		if (!alvo) return;
		desistir.add(alvo.uuid);
		// Com a mochila cheia ele só pisaria no item. O que veio buscar vale abrir lugar; o resto fica.
		if (alvo.item && !cabeNaMochila(await ctx.corpo.inventario(), alvo.item.id)) {
			if (item !== undefined && !abriu) await abrirEspaco(ctx, 2, [alvo.item.id]);
			abriu = true;
			if (item === undefined || !cabeNaMochila(await ctx.corpo.inventario(), alvo.item.id)) continue;
		}
		// Dá tempo de abrir uma parede de pedra com a mão, uns 10 s por bloco; menos que isso recomeçaria sem fim.
		if (alvo.distancia > 1.1 && await ctx.corpo.ir({ x: alvo.x, y: alvo.y + 0.2, z: alvo.z }, { alcance: 0.6, segundos: 40, empilhar: false, ...(await porObra(ctx, alvo) ? { cavar: false, alcance: 1 } : {}) })) {
			const motivo = await aguardarTrajeto(ctx, 40);
			// Um item preso não faz perder os outros; dois seguidos dizem que o preso é ele.
			if (motivo === "preso" && ++presos >= 2) return;
			if (motivo !== "preso") presos = 0;
			// Um susto no caminho não faz o item sumir: tenta mais uma vez.
			if (motivo === "reflexo" && !interrompidos.has(alvo.uuid)) {
				interrompidos.add(alvo.uuid);
				desistir.delete(alvo.uuid);
				continue;
			}
		}
		// O item recém-solto só pode ser pego depois de meio segundo.
		await esperarAte(ctx, 900, async () => !(await ctx.corpo.entidades(raio, ["item"])).some((e) => e.uuid === alvo.uuid));
	}
}

/** Perto disto há uma casa ou base: não se arranca madeira nem pedra dali. */
const sinalDeCasa = (id: string, recipiente: boolean) => recipiente || id.endsWith("_bed") || id === "crafting_table" || id === "bell";

/** Os 26 blocos em volta, com as diagonais: é assim que um veio se espalha. */
export const emVolta = (p: Pos): Pos[] => [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => mais(p, x, y, z))))
	.filter((v) => chave(v) !== chave(p));

/** Teto do que se pega além do pedido: há veios raros com milhares de blocos. */
const MAXIMO_ALEM = 64;
/** Carvão e cobre há em todo morro: um veio de quarenta segurava por um minuto quem veio buscar dezesseis. */
const COMUM = /(?:coal|copper)_ore$/;
const ALEM_DO_COMUM = 8;

/** Anota todos os blocos ligados a `inicio`, antes de mexer: o navegador pode cavar um deles e partir o veio em dois. */
export async function conhecerVeio(ctx: Pick<Contexto, "corpo">, inicio: Pos, blocos: readonly string[], veio: Map<string, Pos>): Promise<void> {
	const vistos = new Set([chave(inicio)]);
	veio.set(chave(inicio), inicio);
	for (let borda: Pos[] = [inicio]; borda.length > 0 && veio.size < MAXIMO_ALEM * 2; ) {
		const novos = new Map(borda.flatMap(emVolta).map((v) => [chave(v), v]));
		for (const c of vistos) novos.delete(c);
		for (const c of novos.keys()) vistos.add(c);
		// Em partes: a ponte recusa listas muito grandes.
		const lista = [...novos.values()];
		borda = [];
		for (let i = 0; i < lista.length; i += 200) {
			for (const b of await ctx.corpo.blocos(lista.slice(i, i + 200))) if (blocos.includes(b.id)) borda.push(b);
		}
		for (const b of borda) veio.set(chave(b), b);
	}
}

const TRONCO = /_(log|stem)$/;
/** Mais alto que isto é árvore gigante: subir e descer custa mais do que a madeira do topo. Um carvalho grande passa de 10, e o topo ficava no ar. */
const ALTURA_DA_ARVORE = 14;

/** Os troncos ligados a este, sem passar para a árvore vizinha nem para a parede de uma obra. */
export async function conhecerArvore(ctx: Contexto, tronco: Pos, blocos: readonly string[], veio: Map<string, Pos>): Promise<void> {
	const { dimensao } = await ctx.corpo.estado();
	const obras = protegidas(ctx, dimensao);
	const ligados = new Map<string, Pos>();
	await conhecerVeio(ctx, tronco, blocos, ligados);
	for (const [c, b] of ligados) {
		if (noPlano(b, tronco) <= 4.5 && b.y - tronco.y <= ALTURA_DA_ARVORE && !obras.some((o) => dentroDe(o, b, 3))) veio.set(c, b);
	}
}

/** A altura dos pés de quem está no chão embaixo deste tronco. As folhas e os outros troncos não contam. */
export async function chaoSob(ctx: Pick<Contexto, "corpo">, tronco: Pos): Promise<number | undefined> {
	const coluna = await ctx.corpo.blocos(Array.from({ length: 24 }, (_, i) => mais(tronco, 0, -1 - i, 0)));
	const chao = coluna.find((b) => b.altura > 0 && !TRONCO.test(b.id) && !b.id.endsWith("_leaves"));
	return chao && chao.y + 1;
}

/** Vai até onde a mão alcança. Do pé da árvore se alcança o sexto tronco: não precisa subir nela. */
async function chegarPerto(ctx: Contexto, bloco: Pos & { id: string }, e: Pos, prazo: number, outros: readonly Pos[]): Promise<void> {
	// Conta do chão embaixo do tronco, e não de onde ele está: no alto de um morro, ele cavaria o morro para ficar embaixo.
	const chao = TRONCO.test(bloco.id) ? await chaoSob(ctx, bloco) ?? Math.floor(e.y) : 0;
	const acima = bloco.y - chao;
	if (TRONCO.test(bloco.id) && acima >= 2 && acima <= 5) {
		try {
			await irPara(ctx, { x: bloco.x + 0.5, y: chao, z: bloco.z + 0.5 }, { alcance: 1.2, prazo: Math.min(prazo, 25 + distancia(bloco, e)) });
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
		}
		if (distancia(olhos(await ctx.corpo.estado()), centro(bloco)) <= ALCANCE) return;
	}
	if (TRONCO.test(bloco.id) && acima > ALCANCA_DO_CHAO && acima <= 14) {
		// O navegador não acha caminho pela copa: põe-se embaixo do galho, sobe reto e volta ao chão com os troncos.
		await irPara(ctx, { x: bloco.x + 0.5, y: chao, z: bloco.z + 0.5 }, { alcance: 1.6, prazo: Math.min(prazo, 20 + distancia(bloco, e)) });
		if (!(await terDegraus(ctx, acima - 3))) throw new Falha(`sem blocos para subir até ${texto(bloco)}`);
		await colherDoAlto(ctx, [bloco, ...outros], [bloco.id]);
		return;
	}
	await irPara(ctx, centro(bloco), { alcance: 2.6, prazo, comPicareta: DE_PICARETA.test(bloco.id) });
}

/** Terra bastante para subir: sem blocos na mão, ele tentaria um galho alto por meio minuto e não chegaria. */
async function terDegraus(ctx: Contexto, quantos: number): Promise<boolean> {
	const degraus = async () => {
		const tem = await tenho(ctx);
		return BLOCOS_COMUNS.reduce((s, i) => s + (tem.get(i) ?? 0), 0);
	};
	const e = await ctx.corpo.estado();
	const p = pes(e);
	const chao: Pos[] = [];
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) if (Math.abs(x) + Math.abs(z) > 1) for (const y of [0, -1]) chao.push(mais(p, x, y, z));
	const terra = (await ctx.corpo.blocos(chao)).filter((b) => (b.id === "dirt" || b.id === "grass_block") && distancia(olhos(e), centro(b)) <= ALCANCE);
	for (let falta = quantos - await degraus(); falta > 0 && terra.length > 0; falta--) await quebrar(ctx, terra.shift()!);
	if (await degraus() < quantos) await apanhar(ctx, "dirt", 5);
	return await degraus() >= quantos;
}

/** O minério mais perto entre os que sobraram do veio e que a ferramenta atual consegue aproveitar. */
async function restoDoVeio(ctx: Contexto, veio: Map<string, Pos>, blocos: readonly string[]): Promise<Bloco | undefined> {
	if (veio.size === 0) return undefined;
	const e = await ctx.corpo.estado();
	const perto = [...veio.values()].sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 64);
	const servem = (await ctx.corpo.blocos(perto, true)).filter((b) => blocos.includes(b.id) && b.soltaItem !== false && distancia(b, e) < 16).slice(0, 24);
	// O que passa do pedido não vale minutos cavando dentro da água.
	const naAgua = await encostadosNaAgua(ctx, servem);
	return servem.find((b) => !naAgua.has(chave(b)));
}

/** Carvão e cobre aparecem em encostas e cavernas: vale olhar em volta antes de cavar. Os outros quase nunca. */
const passeiosAntes = (blocos: readonly string[]) => (blocos.some((b) => b.endsWith("coal_ore")) ? 3 : blocos.some((b) => b.endsWith("copper_ore")) ? 2 : 0);

/** Consegue `quantidade` a mais do item minerando os blocos indicados. Um veio de minério começado vai até o fim. */
/** Só o que está em volta de um ponto: sem nada ali, ele desiste em vez de ir procurar longe. */
export interface Arredores {
	onde: Pos;
	raio: number;
	/** A hora em que ele já precisa estar de volta. */
	ate?: number;
}
/** Andando, uns quatro blocos por segundo. */
const MS_POR_BLOCO = 250;
const horaDaVolta = (e: Pos, perto?: Arredores) => perto?.ate !== undefined && Date.now() + distancia(e, perto.onde) * MS_POR_BLOCO >= perto.ate;

/** Um item tão acima dos pés só se pega subindo: por uma maçã na copa da vizinha ele cavava o tronco dela e perdia meio minuto. */
const SO_SUBINDO = 2;

export async function coletar(ctx: Contexto, item: string, quantidade: number, blocos: readonly string[], perto?: Arredores, basta = quantidade): Promise<void> {
	try {
		await minerar(ctx, item, quantidade, blocos, perto, basta);
		// A maçã, a muda e o carvão que caíram junto também servem a alguém. Com a mochila no fim, só o que ele veio buscar.
		const { y } = await ctx.corpo.estado();
		if ((await ctx.corpo.inventario()).length < 30) await apanhar(ctx, (id, onde) => valeApanhar(id) && onde.y < y + SO_SUBINDO, 8);
	} finally {
		ctx.equipe?.soltarTodas("area:");
	}
}

/** Mudas que ele junta de passagem: uma vai para o pé desta árvore, e as outras para os que ficaram sem. */
const MUDAS_DE_FOLGA = 4;

const LONGE_DO_PE = 6;
const IDA_DEMORADA_MS = 15_000;
/** Árvores seguidas a que ele não chega antes de devolver o serviço. */
const ARVORES_PERDIDAS = 3;

/**
 * Colhe a árvore toda de uma vez, com o tronco do pé servindo de base se ela for alta, e replanta ali mesmo se já tem a
 * muda. Devolve os galhos que ficaram de pé, ou `undefined` se não deu.
 */
async function colherInteira(ctx: Contexto, item: string, bloco: Pos & { id: string }, troncos: ReadonlyMap<string, Pos>, blocos: readonly string[], falta: number): Promise<Pos[] | undefined> {
	const base = await peDaArvore(ctx, [...troncos.values()]);
	if (!base) return undefined;
	const conta = await tenho(ctx);
	const antes = conta.get(item) ?? 0;
	const muda = mudaDe(bloco.id.replace(TRONCO, ""));
	const comMudas = (conta.get(muda) ?? 0) < MUDAS_DE_FOLGA;
	const alta = Math.max(...[...troncos.values()].map((t) => t.y)) - base.y > ALCANCA_DO_CHAO;
	ctx.registrar(`árvore${alta ? " alta" : ""} em ${texto(base)}, ${troncos.size} troncos${falta > 0 ? ` (faltam ${falta} ${item})` : ""}${alta ? ": o pé fica por último, para eu subir nele" : ""}`);
	let ficaram: Pos[] | undefined;
	try {
		// Só com a mão, os primeiros troncos já viram o machado que corta o resto.
		const qual = [...conta.keys()].some((i) => i.endsWith("_axe")) ? undefined : await machadoQueFalta(ctx, falta);
		const primeiros = [...troncos.values()].filter((t) => t.x === base.x && t.z === base.z && t.y > base.y && t.y - base.y <= 3).sort((a, b) => a.y - b.y).slice(0, qual === "stone_axe" ? 2 : 3);
		if (qual && primeiros.length >= 2 && troncos.size > primeiros.length + 1) {
			await irPara(ctx, { ...centro(base), y: base.y }, { alcance: 1.2, prazo: 150 });
			await quebrarSeguidos(ctx, primeiros, (id) => blocos.includes(id));
			// O tronco recém-quebrado leva um instante para aparecer como item: contando antes, faltaria madeira para o machado.
			const juntou = async () => ((await tenho(ctx)).get(item) ?? 0) >= antes + primeiros.length;
			for (let vez = 0; vez < 3 && !(await juntou()); vez++) {
				await esperarAte(ctx, 500, async () => await juntou() || (await ctx.corpo.entidades(4, ["item"])).some((e) => e.item?.id === item));
				await apanhar(ctx, item, 4);
			}
			await garantirMachado(ctx, falta);
		}
		// O que parou no alto da copa desce quando as folhas caírem: subir de novo por uma peça sai caro.
		ficaram = await colherDoAlto(ctx, [...troncos.values()], blocos, base, (id, p) => p.y < base.y + 3 && (blocos.includes(id) || id === "apple" || (comMudas && id === muda)));
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		// Nem ao pé dela chegou: tentar tronco por tronco daria a mesma volta outra vez.
		if (x instanceof SemSaida && distancia(await ctx.corpo.estado(), base) > LONGE_DO_PE) throw x;
		ctx.registrar(x.message);
	}
	const colheu = ((await tenho(ctx)).get(item) ?? 0) - antes;
	if (colheu <= 0) return undefined;
	if (alta) ctx.registrar(`colhi ${colheu} ${bloco.id}`);
	if (ficaram && ficaram.length === 0) {
		const { dimensao } = await ctx.corpo.estado();
		const toco = tocos(ctx, { ...base, dimensao }, 4).find((t) => t.pes.some((p) => chave(p) === chave(base)));
		// Já está ao lado do pé: voltar depois só para plantar custaria a caminhada.
		if (toco && ((await tenho(ctx)).get(muda) ?? 0) >= toco.pes.length) await replantar(ctx, toco, false);
	}
	return ficaram ?? [...troncos.values()];
}

const PE_AO_LADO = 12;
/** Os pés a poucos passos, com a muda que já está na mochila. */
async function replantarAoLado(ctx: Contexto): Promise<void> {
	for (const t of tocos(ctx, await ctx.corpo.estado(), PE_AO_LADO)) {
		if (((await tenho(ctx)).get(mudaDe(t.madeira)) ?? 0) >= t.pes.length) await replantar(ctx, t, false);
	}
}

/** Mais longe que isto não se vai só para sobrar. */
const SOBRA_LONGE = 24;
/** Longe disto, ele não passa mais por aqui: replanta antes de ir. */
const VOLTA_AQUI = 24;
/** Pedra a esta distância ainda vale o machado. */
const PEDRA_DO_MACHADO = 12;

/** Um pedido grande de madeira começa pelo machado, com o que já tem e, se há pedra ali ao lado, com três dela. */
async function garantirMachado(ctx: Contexto, falta: number): Promise<void> {
	let qual = await machadoQueFalta(ctx, falta);
	if (!qual) return;
	const e = await ctx.corpo.estado();
	const tem = await tenho(ctx);
	// Buscar as três pedras leva uns 20 s: por poucos troncos, o de madeira sai na frente.
	if (qual === "wooden_axe" && falta >= TRONCOS_DA_TROCA && [...tem.keys()].some((i) => i.endsWith("_pickaxe"))) {
		const pedras = (await ctx.corpo.varrer(1, ["stone"], 200)).achados.filter((b) => b.exposto && distancia(b, e) <= PEDRA_DO_MACHADO);
		if (pedras.length >= 3) {
			await minerar(ctx, "cobblestone", 3 - (tem.get("cobblestone") ?? 0), ["stone"], { onde: e, raio: PEDRA_DO_MACHADO });
			qual = await machadoQueFalta(ctx, falta) ?? qual;
		}
	}
	if (await fazerComOQueTem(ctx, qual)) ctx.registrar(`fiz ${qual} para cortar ${falta} troncos`);
}

/** Dar a volta no paredão por uma pedra levava onze segundos; nisto ele tira cinco. */
const BUSCAR_S = 4;
/** Quanto custa, em blocos por quebrar, ir a um item a `plano` de distância e `altura` de desnível. */
const custoDeBuscar = (plano: number, altura: number) => plano * 0.4 + Math.abs(altura) * 1.2;

/**
 * Apanha o que caiu perto e deixa o resto. O que rolou barranco abaixo ou ficou preso atrás de terra custava de 3 a 8
 * segundos por peça, cavando até lá; tirar outra pedra custa um. Só cava por um monte encostado nele: num paredão, tudo
 * o que ele tira cai em vãos de um bloco de altura, onde não se entra sem cavar.
 */
async function apanharSeCompensa(ctx: Contexto, item: string): Promise<void> {
	const desistir = new Set<string>();
	let presos = 0;
	for (let i = 0; i < 6; i++) {
		const e = await ctx.corpo.estado();
		const caidos = (await ctx.corpo.entidades(10, ["item"])).filter((x) => x.item?.id === item && !desistir.has(x.uuid));
		const juntos = (a: Pos) => caidos.filter((b) => distancia(a, b) < 2).reduce((s, b) => s + (b.item?.quantidade ?? 1), 0);
		const [melhor] = caidos.map((a) => ({ a, vale: juntos(a) - custoDeBuscar(Math.max(0, noPlano(a, e) - 1), a.y - e.y) })).sort((a, b) => b.vale - a.vale);
		if (!melhor || melhor.vale <= 0) return;
		const { a } = melhor;
		desistir.add(a.uuid);
		const vai = (cavar: boolean) => ctx.corpo.ir({ x: a.x, y: a.y + 0.2, z: a.z }, { alcance: 0.6, segundos: BUSCAR_S, empilhar: false, cavar });
		if (a.distancia > 1.1) {
			if (!(await vai(false)) && !(a.distancia <= PERTO_DE_CAVAR && juntos(a) > 1 && await vai(true))) continue;
			if (await aguardarTrajeto(ctx, BUSCAR_S) === "preso") {
				if (++presos >= 2) return;
				continue;
			}
		}
		await esperarAte(ctx, 600, async () => !(await ctx.corpo.entidades(10, ["item"])).some((x) => x.uuid === a.uuid));
	}
}

/** Até aqui, abrir caminho até um monte de pedras custa menos do que tirar outras tantas. */
const PERTO_DE_CAVAR = 4;

/** Há tanto disto que perder uma peça não faz falta. A pederneira do cascalho é outra história. */
const DE_SOBRA = /^(?:stone|cobblestone|deepslate|cobbled_deepslate|andesite|diorite|granite|tuff|(?:red_)?sandstone|(?:red_)?sand|gravel|dirt|coarse_dirt|grass_block|netherrack)$/;
/** De um lugar só, quantos blocos tira antes de apanhar o que caiu. */
const LEVA = 16;
/** De tempos em tempos, o diário conta quanto falta de pedra, terra ou areia. */
const CONTAR_MS = 20_000;

/**
 * Tira de uma vez os blocos soltos que a mão alcança dali, e só depois apanha. Um por um, escolher o próximo e
 * esperar o item cair custava tanto quanto quebrar. Devolve quantos tirou.
 */
async function tirarLeva(ctx: Contexto, item: string, quantos: number, achados: readonly Alvo[], perto?: Arredores): Promise<number> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	// Nada sob os pés nem mais de um bloco abaixo: ele cairia no próprio buraco.
	const daqui = (b: Pos) => b.y >= p.y - 1 && (b.y >= p.y || noPlano(centro(b), e) > 1.2) && distancia(olhos(e), centro(b)) <= ALCANCE;
	const minerio = achados[0]?.id.endsWith("_ore") ?? false;
	const aoAlcance = achados.filter(daqui);
	// O túnel até aqui abriu o que a varredura viu enterrado.
	const emTorno = minerio ? await ctx.corpo.blocos(aoAlcance.slice(0, 40).flatMap(vizinhos)) : [];
	const outros = new Map(aoAlcance.map((b, i) => [chave(b), minerio ? { ...b, exposto: emTorno.slice(i * LADOS.length, (i + 1) * LADOS.length).some((v) => v.ar) } : b]));
	// De cima para baixo, a areia não escorre.
	const fila = [...outros.values()].filter((b) => b.exposto).sort((a, b) => b.y - a.y || distancia(a, e) - distancia(b, e));
	if (fila.length < 2) return 0;
	for (const b of fila) outros.delete(chave(b));
	let tirou = 0;
	const tinha = (await tenho(ctx)).get(item) ?? 0;
	while (fila.length > 0 && tirou < Math.min(quantos, LEVA) && !horaDaVolta(e, perto)) {
		const b = fila.shift()!;
		const [agora, ...lados] = await ctx.corpo.blocos([b, ...vizinhos(b)], true);
		if (agora?.id !== b.id || lados.some((v) => v.id === "lava" || v.id === "water")) continue;
		if (agora.soltaItem === false || !(await quebrar(ctx, b))) break;
		tirou++;
		// Os de trás ficaram à mostra.
		for (const c of vizinhos(b).map(chave)) {
			const atras = outros.get(c);
			if (atras && outros.delete(c)) fila.push(atras);
		}
	}
	if (tirou > 0) {
		await ctx.respirar(400);
		await (minerio ? apanhar : apanharSeCompensa)(ctx, item);
		// Nada na mochila: sem buscar o que já tirou, ele quebraria pedra atrás de pedra sem ganhar nenhuma.
		if (!minerio && ((await tenho(ctx)).get(item) ?? 0) <= tinha) await apanhar(ctx, item, 5);
	}
	return tirou;
}

/** O que ele anota ao passar. A areia e a terra, só procurando: um deserto encheria a memória. */
const ANOTADO = /_(?:log|stem|ore)$|^(?:clay|sugar_cane|pumpkin|melon|bamboo|sweet_berry_bush)$/;

/** O que um segundo de caminhada até o baú vale em troncos cortados. */
const ANDANDO_POR_TRONCO = 12;
/** Quanto disto há nos baús da equipe a que compensa ir, faltando `falta`. */
function nosBausPerto(ctx: Contexto, e: Estado, item: string, falta: number): number {
	return meusBaus(ctx, e.dimensao).filter((b) => distancia(b, e) < falta * ANDANDO_POR_TRONCO).reduce((s, b) => s + (itensDoBau(b).get(item) ?? 0), 0);
}

async function minerar(ctx: Contexto, item: string, quantidade: number, blocos: readonly string[], perto?: Arredores, basta = quantidade): Promise<void> {
	const alvoTotal = ((await tenho(ctx)).get(item) ?? 0) + quantidade;
	/** Já tem o que o pedido usa: o que falta é só para sobrar. */
	const chega = async () => basta < quantidade && ((await tenho(ctx)).get(item) ?? 0) >= alvoTotal - quantidade + basta;
	const haviaNosBaus = nosBausPerto(ctx, await ctx.corpo.estado(), item, Infinity);
	const pular = new Set<string>();
	const veio = new Map<string, Pos>();
	const conhecidos = new Set<string>();
	/** O que já apareceu na galeria: uma vez que não serviu, ela segue adiante. */
	const naGaleria = new Set<string>();
	/** Quantas vezes ele não chegou, por pedaço do mapa. */
	const semChegar = new Map<string, number>();
	let falhas = 0;
	let alem = 0;
	const arvore = blocos.some((b) => TRONCO.test(b));
	/** Destinos que falharam sem ele sair do lugar: a culpa pode ser de onde ele está, e não deles. */
	const semSair: (Pos & { id: string })[] = [];
	let galhos = 0;
	let perdidas = 0;
	/** Já tentou fazer o machado com o que tinha. */
	let semMachado = false;
	let molhadas = 0;
	let naoQuebrou = 0;
	/** No leito do lago a falha é curta, e o bloco vizinho costuma dar. */
	const LARGA_O_CANTO = blocos.every((b) => LEITO.test(b)) ? 4 : 2;
	/** Blocos seguidos com lava encostada: a beirada toda deve ser assim. */
	let comLava = 0;
	const solto = item !== "flint" && blocos.every((b) => DE_SOBRA.test(b));
	const achados: Alvo[] = [];
	let contou = Date.now();
	let picaretas = 0;
	let saidas = 0;
	if (!perto) await garantirEspada(ctx, blocos, async (n) => minerar(ctx, "cobblestone", n, ["stone"], { onde: await ctx.corpo.estado(), raio: PEDRA_DO_MACHADO }));
	for (;;) {
		if (horaDaVolta(await ctx.corpo.estado(), perto)) return apanhar(ctx, item);
		let paraAfiar = await pedrasParaAfiar(ctx, blocos[0] ?? "", alvoTotal - ((await tenho(ctx)).get(item) ?? 0));
		if (paraAfiar === 0 && picaretas++ < 3 && await refazerPicareta(ctx)) paraAfiar = undefined;
		if (arvore && !semMachado) {
			const faltam = alvoTotal - ((await tenho(ctx)).get(item) ?? 0);
			const antes = (await tenho(ctx)).get(item) ?? 0;
			await garantirMachado(ctx, faltam);
			// Sem madeira na mochila ainda não dava. Depois da primeira árvore dá, ou não vai dar.
			semMachado = antes > 0;
		}
		await arrumarBarra(ctx);
		const itens = await tenho(ctx);
		const falta = alvoTotal - (itens.get(item) ?? 0);
		const completo = falta <= 0;
		/** Quanto deste minério ele ainda leva nesta viagem. */
		const sobra = () => falta + (COMUM.test(blocos[0] ?? "") ? ALEM_DO_COMUM : MAXIMO_ALEM);
		await abrirEspaco(ctx, 4, [item]);
		// Árvore começada vai até o último tronco: os do alto sempre pareceriam mais caros que o pé da vizinha.
		const bloco = !completo ? (arvore ? await restoDoVeio(ctx, veio, blocos) : undefined) ?? await escolherBloco(ctx, blocos, pular, true, perto, achados, falta)
			: alem++ < MAXIMO_ALEM && sobra() > 0 ? await restoDoVeio(ctx, veio, blocos) : undefined;
		// A muda cai das folhas aos poucos: a árvore seguinte, se é ali do lado, dá tempo a ela. Voltar a cada pé, um por um,
		// custava 5 s por muda: ficam para o fim, ou para quando ele for embora dali.
		// Tronco que sobrou fora de alcance não segura a muda.
		if (arvore && !(bloco && veio.has(chave(bloco))) && (completo || !bloco || noPlano(bloco, await ctx.corpo.estado()) > VOLTA_AQUI)) {
			// Com pressa, voltar 36 blocos por uma muda custava meio minuto no meio do serviço: só os pés aqui ao lado.
			if (!completo && bloco && comPressa(ctx)) await replantarAoLado(ctx);
			else await replantarTocos(ctx, completo ? undefined : bloco);
		}
		// Um item que chega atrasado se passa pelo do bloco seguinte, e o último fica no chão.
		if (completo && !bloco) return solto ? undefined : apanhar(ctx, item);
		if (!bloco) {
			if (perto || await chega()) return apanhar(ctx, item);
			if (saidas++ < 2 && blocos.some((b) => EM_TODA_PARTE.test(b)) && await sairDoTerreno(ctx)) continue;
			if (await irAoLembrado(ctx, item, blocos, pular)) continue;
			ctx.procura = { item, vezes: ctx.procura.item === item ? ctx.procura.vezes + 1 : 1 };
			if (ctx.procura.vezes > 25) {
				ctx.procura.vezes = 0;
				throw new Falha(`explorei bastante e não achei ${item}`);
			}
			if (noModoJusto(ctx) && daParaGarimpar((await ctx.corpo.estado()).dimensao, blocos)
				&& (ctx.procura.vezes > passeiosAntes(blocos) || await estaNaGaleria(ctx))) {
				// Quatro minutos de galeria valem por três passeios.
				ctx.procura.vezes += 2;
				try {
					if (await garimpar(ctx, blocos, naGaleria)) continue;
					return;
				} catch (x) {
					if (!(x instanceof Falha)) throw x;
					ctx.registrar(x.message);
				}
			}
			if (arvore) await replantarTocos(ctx);
			await explorar(ctx, matasDe(blocos), item);
			// Volta ao planejador: o que apareceu no caminho pode servir melhor.
			return;
		}
		if (!completo && noPlano(bloco, await ctx.corpo.estado()) > SOBRA_LONGE && await chega()) return apanhar(ctx, item);
		if (ctx.equipe && !ctx.equipe.pegar(reservaDaArea((await ctx.corpo.estado()).dimensao, bloco))) {
			// Outro Golem chegou antes: este pedaço é dele.
			veio.delete(chave(bloco));
			pular.add(chave(bloco));
			continue;
		}
		if (arvore && ctx.equipe && !completo && !perto && !conhecidos.has(chave(bloco))) {
			// Um colega guardou a mesma madeira enquanto ele cortava: antes de outra árvore, o planejador olha os baús de novo.
			const ha = nosBausPerto(ctx, await ctx.corpo.estado(), item, falta);
			if (ha >= falta && ha > haviaNosBaus) {
				ctx.registrar(`já há ${ha} ${item} nos baús: não corto mais`);
				return replantarTocos(ctx);
			}
		}
		if ((arvore || bloco.id.endsWith("_ore")) && !conhecidos.has(chave(bloco))) {
			const novos = new Map<string, Pos>();
			await (arvore ? conhecerArvore : conhecerVeio)(ctx, bloco, blocos, novos);
			for (const [c, b] of novos) {
				veio.set(c, b);
				conhecidos.add(c);
			}
			const pe = arvore ? await peDaArvore(ctx, [...novos.values()]) : undefined;
			if (pe) anotarToco(ctx, (await ctx.corpo.estado()).dimensao, bloco.id, lugaresDaMuda(pe, bloco.id, [...novos.values()]));
			const daqui = await ctx.corpo.estado();
			let ficaram: Pos[] | undefined;
			try {
				if (arvore) ficaram = await colherInteira(ctx, item, bloco, novos, blocos, falta);
			} catch (x) {
				if (!(x instanceof SemSaida)) throw x;
				ctx.registrar(`${x.message}: largo esta árvore e as do lado dela`);
				if (!(x instanceof SemPicareta)) anotarSemCaminho(ctx, daqui, bloco);
				for (const c of novos.keys()) { veio.delete(c); pular.add(c); }
				// O pé ficou de pé: não há o que replantar ali.
				if (pe) for (const t of tocos(ctx, { ...pe, dimensao: daqui.dimensao }, 2)) if (t.pes.some((p) => chave(p) === chave(pe))) ctx.memoria.esgotar(t.id);
				if (++perdidas >= ARVORES_PERDIDAS) throw x instanceof SemPicareta ? x : new SemSaida(`não chego a nenhuma árvore daqui: tentei ${perdidas}`);
				continue;
			}
			if (ficaram) {
				perdidas = 0;
				const galhos = new Set(ficaram.map(chave));
				for (const c of novos.keys()) if (!galhos.has(c)) veio.delete(c);
				falhas = 0;
				ctx.procura.vezes = 0;
				continue;
			}
		}
		// Dando certo ou não, este já foi tentado.
		veio.delete(chave(bloco));
		const e = await ctx.corpo.estado();
		if (noPlano(bloco, e) < 100) acabarBusca(ctx, item);
		if (distancia(olhos(e), centro(bloco)) > ALCANCE) {
			const partida = Date.now();
			ctx.registrar(`indo até ${bloco.id} em ${texto(bloco)} (${completo ? (arvore ? "resto da árvore" : "resto do veio") : `faltam ${falta} ${item}`})`);
			try {
				// O que passa do pedido só vale a pena se for rápido.
				if (DE_PICARETA.test(bloco.id) && await usosDePicareta(ctx) < distancia(bloco, e) * 2) await refazerPicareta(ctx, bloco.id);
				const chegar = () => chegarPerto(ctx, bloco, e, completo ? 30 : 150, [...veio.values()]);
				if (bloco.id.endsWith("_ore") && await penaDaCaverna(ctx) > 0) await comVigia(ctx, bloco, async () => {
					if (!(bloco as Alvo).exposto) await chegarPorCima(ctx, bloco);
					await chegar();
				});
				else await chegar();
				for (const s of semSair.splice(0)) evitarLugar(ctx, s.id, s);
			} catch (x) {
				if (x instanceof Morreu || (x instanceof Interrompida && x.message === PARADO)) lugarRuim(ctx, bloco.id, bloco);
				if (!(x instanceof Falha)) throw x;
				// Sem ela, os outros também estão atrás de pedra.
				if (x instanceof SemPicareta && !arvore) throw x;
				pular.add(chave(bloco));
				// A gruta ou o lago embaixo dele barra também os vizinhos: por um tempo, só o que está mais alto ou em outro canto.
				if (x instanceof SemDescida) semDescerEm(ctx, await ctx.corpo.estado());
				// O resto do veio está atrás da mesma pedra: insistir nele dava outra volta de um minuto.
				if (bloco.id.endsWith("_ore") && Date.now() - partida > 15_000) for (const [c, b] of veio) if (distancia(b, bloco) < RAIO_DO_VEIO * 2) { veio.delete(c); pular.add(c); }
				ctx.registrar(x.message);
				if (x instanceof CavernaCheia) {
					recusarCaverna(ctx, e.dimensao, ...[...veio.values()].filter((b) => distancia(b, bloco) < RAIO_DO_VEIO * 2));
					veio.clear();
					if (!completo && ++falhas > 12) throw x;
					continue;
				}
				const canto = `${bloco.id} ${Math.floor(bloco.x / 16)},${Math.floor(bloco.z / 16)}`;
				// Uma tentativa longa custa o mesmo que várias curtas: o vizinho dele não merece outras três.
				semChegar.set(canto, (semChegar.get(canto) ?? 0) + (Date.now() - partida > 45_000 ? 2 : 1));
				if (!arvore && semChegar.get(canto)! >= 4) lugarRuim(ctx, bloco.id, bloco);
				if (distancia(await ctx.corpo.estado(), e) > 4) evitarLugar(ctx, bloco.id, bloco);
				// Um galho alto fora do alcance não quer dizer que ele esteja preso, mas insistir na árvore toda sai caro.
				else if (arvore && bloco.y - e.y > 5) {
					if (completo && ++galhos >= 2) return replantarTocos(ctx);
				} else if (semSair.push(bloco) >= 3) throw new SemSaida(`não consigo sair de ${texto(e)}`);
				// Doze idas de meio minuto eram seis minutos à toa: a demorada conta por quatro.
				if (!completo && (falhas += Date.now() - partida > IDA_DEMORADA_MS ? 4 : 1) > 12) throw new SemSaida(`não consigo chegar em nenhum ${blocos.join("/")}`);
				continue;
			}
		}
		const firme = await firmarOPe(ctx, bloco);
		if (firme && bloco.id.endsWith("_ore")) {
			// O veio sai inteiro de qualquer jeito: quebra tudo o que alcança e apanha uma vez só.
			const alcanca = [bloco, ...veio.values()].map((b) => ({ x: b.x, y: b.y, z: b.z, id: bloco.id, exposto: true }));
			const doVeio = (await ctx.corpo.blocos(alcanca)).flatMap((b, i) => (blocos.includes(b.id) ? [{ ...alcanca[i]!, id: b.id }] : []));
			if (await tirarLeva(ctx, item, Math.min(LEVA, Math.max(1, sobra())), doVeio, perto) > 0) {
				// Num veio grande a leva pode acabar antes de chegar nele.
				veio.set(chave(bloco), bloco);
				if (noModoJusto(ctx)) for (const b of doVeio) await conhecerVeio(ctx, b, blocos, veio);
				falhas = 0;
				ctx.procura.vezes = 0;
				continue;
			}
		}
		if (firme && solto && !completo && falta > 1) {
			if (Date.now() - contou > CONTAR_MS) {
				contou = Date.now();
				ctx.registrar(`juntando ${item}: faltam ${falta}`);
			}
			if (await tirarLeva(ctx, item, paraAfiar || falta, achados, perto) > 0) {
				anotarFonte(ctx, e.dimensao, bloco);
				falhas = 0;
				ctx.procura.vezes = 0;
				continue;
			}
		}
		if (arvore && !blocos.includes((await ctx.corpo.blocos([bloco]))[0]!.id)) continue;
		if ((await ctx.corpo.blocos([bloco], true))[0]?.soltaItem === false) {
			if (picaretas++ < 3 && await refazerPicareta(ctx, bloco.id)) {
				ctx.registrar("a picareta acabou: fiz outra ali mesmo");
				continue;
			}
			// Com a mão, a pedra não rende nada: o planejador busca o que falta para outra.
			ctx.registrar(`sem ferramenta que sirva para ${bloco.id}`);
			return;
		}
		const seguro = await seguroQuebrar(ctx, bloco);
		if (!firme || !seguro || !(await quebrar(ctx, bloco))) {
			ctx.registrar(`não deu para quebrar ${bloco.id} em ${texto(bloco)}${seguro ? "" : ": há lava encostada, ou uma tocha em cima"}`);
			pular.add(chave(bloco));
			// Boiando, cada bloco demora 25 vezes mais. O resto deste canto daria no mesmo.
			// Um só pode ter sido azar: riscar este canto manda buscar a areia do outro lado do mapa.
			if ((await ctx.corpo.estado()).naAgua && ++molhadas >= 3) evitarLugar(ctx, MOLHADO, bloco);
			// Da primeira vez a culpa pode ser de onde ele está: tenta de outro lado. Da segunda, troca de lugar.
			if (seguro && ++naoQuebrou < LARGA_O_CANTO) {
				if (firme && naoQuebrou === 1 && await irAoPostoSeco(ctx, bloco)) pular.delete(chave(bloco));
			} else if (seguro || ++comLava >= 3) {
				naoQuebrou = comLava = 0;
				ctx.registrar(`daqui não sai: procuro ${bloco.id} em outro lugar`);
				evitarLugar(ctx, `preso ${bloco.id}`, bloco);
				veio.clear();
			}
			if (!completo && ++falhas > 12) throw new Falha(`não consigo quebrar ${blocos.join("/")}`);
			continue;
		}
		falhas = 0;
		naoQuebrou = 0;
		ctx.procura.vezes = 0;
		if (!ANOTADO.test(bloco.id)) anotarFonte(ctx, e.dimensao, bloco);
		const antes = itens.get(item) ?? 0;
		if (!(await esperarAte(ctx, 350, async () => ((await tenho(ctx)).get(item) ?? 0) > antes))) await (solto ? apanharSeCompensa : apanhar)(ctx, item);
		// Sem raio-X, o resto do veio só aparece quando o bloco da frente sai.
		if (noModoJusto(ctx) && bloco.id.endsWith("_ore")) {
			await conhecerVeio(ctx, bloco, blocos, veio);
			veio.delete(chave(bloco));
		}
	}
}

/** Lava ao lado escorreria para dentro do buraco, e a tocha em cima cairia com o bloco dela. */
export async function seguroQuebrar(ctx: Contexto, b: Pos): Promise<boolean> {
	return !(await ctx.corpo.blocos(vizinhos(b))).some((v) => v.id === "lava" || (v.y > b.y && eTochaDePe(v)));
}

/** Quais destes blocos têm água encostada. */
export async function encostadosNaAgua(ctx: Pick<Contexto, "corpo">, blocos: readonly Pos[]): Promise<Set<string>> {
	if (blocos.length === 0) return new Set();
	const lados = await ctx.corpo.blocos(blocos.flatMap(vizinhos));
	return new Set(blocos.filter((_, i) => lados.slice(i * LADOS.length, (i + 1) * LADOS.length).some((l) => l.id === "water")).map(chave));
}

const SUBMERSO = /^(water|kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/;

const MOLHADO = "molhado";
const LEITO = /^(?:sand|red_sand|gravel|clay)$/;

/** Os que não estão no fundo da água. Ele não mergulha: com três blocos de água por cima, tenta por minutos e não chega. */
export async function semOsDoFundo<T extends Pos>(ctx: Pick<Contexto, "corpo">, blocos: readonly T[]): Promise<T[]> {
	const saida: T[] = [];
	// Em partes: a ponte recusa listas muito grandes.
	for (let i = 0; i < blocos.length; i += 100) {
		const parte = blocos.slice(i, i + 100);
		const alturas = [3, 6, 9, 12];
		const acima = await ctx.corpo.blocos(parte.flatMap((b) => alturas.map((h) => mais(b, 0, h, 0))));
		// O leito do lago é grosso: a areia de baixo tem areia por cima, e só depois a água. Já um minério tem outro caminho.
		saida.push(...parte.filter((b, k) => !acima.slice(k * alturas.length, (k + 1) * alturas.length)
			.some((a, j) => SUBMERSO.test(a.id) && (j === 0 || LEITO.test((b as { id?: string }).id ?? "")))));
	}
	return saida;
}

/** Sai de perto da obra, em linha reta a partir do meio dela. A varredura só traz os blocos mais próximos. */
async function afastarDaObra(ctx: Contexto, obra: Caixa, e: Pos): Promise<void> {
	const meio = { x: (obra.min.x + obra.max.x + 1) / 2, z: (obra.min.z + obra.max.z + 1) / 2 };
	const d = Math.max(0.1, noPlano(e, { ...meio, y: 0 }));
	const longe = Math.max(obra.max.x - obra.min.x, obra.max.z - obra.min.z) / 2 + 16;
	const la = { x: meio.x + ((e.x - meio.x) / d) * longe, z: meio.z + ((e.z - meio.z) / d) * longe };
	ctx.registrar("o que há aqui está embaixo da obra: vou procurar mais longe");
	await irPara(ctx, { ...la, y: alturaEm(obra.dimensao, la) ?? e.y }, { alcance: 5, prazo: 40 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
}

/** Pedra e terra há em toda parte: o que falta é sair do terreno da vila. */
const EM_TODA_PARTE = /^(?:stone|dirt|grass_block)$/;
/** A olhada traz os 500 blocos mais próximos, e de pedra isso são só uns nove passos: tão longe do terreno já sobram livres. */
const ALEM_DO_TERRENO = 8;

/**
 * No meio dos lotes toda pedra à vista é de alguma obra. Vai ao lugar livre mais próximo, em vez de partir para longe.
 * `false`: não está no terreno, ou não há lugar conhecido por perto.
 */
async function sairDoTerreno(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const [daEquipe, obras] = [terraDaEquipe(ctx, e.dimensao), protegidas(ctx, e.dimensao)];
	const ocupado = (p: Pos) => daEquipe(p) || obras.some((c) => dentroDe({ ...c, min: { ...c.min, y: -64 } }, p, 3));
	const folga = (p: Pos) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, z]) => !ocupado(mais(p, x! * ALEM_DO_TERRENO, 0, z! * ALEM_DO_TERRENO)));
	if (folga(e)) return false;
	for (let raio = 12; raio <= 96; raio += 12) for (let i = 0; i < 16; i++) {
		// No meio do pedaço do mapa: é dali que ele sabe a altura do chão.
		const [x, z] = [e.x + Math.cos((i * Math.PI) / 8) * raio, e.z + Math.sin((i * Math.PI) / 8) * raio].map((v) => Math.floor(v / 16) * 16 + 8) as [number, number];
		const p = { x, y: e.y, z };
		const chao = alturaEm(e.dimensao, p);
		if (chao === undefined || Math.abs(chao - e.y) > 20 || !folga(p) || !serve(ctx, { chave: MOLHADO, ...p }) || (await ctx.corpo.blocos([{ ...p, y: chao }, { ...p, y: chao - 1 }])).some((b) => SUBMERSO.test(b.id))) continue;
		ctx.registrar(`aqui é tudo terreno da vila: vou até ${texto({ ...p, y: chao })}, fora dele`);
		try {
			await irPara(ctx, { ...p, y: chao }, { alcance: 3, prazo: 30 + raio });
			return true;
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(x.message);
			return false;
		}
	}
	return false;
}

type Alvo = Pos & { id: string; exposto: boolean };
const NIVEL_DO_MAR = 62;
/** Bem abaixo do chão, onde tronco é escora. Fundo de mar não desce de zero: chão conhecido lá embaixo é mundo plano, com árvore em cima. */
export function noFundo(dimensao: string, b: Pos, y: number): boolean {
	const chao = alturaEm(dimensao, b);
	return b.y < (chao !== undefined && chao < 0 ? chao : Math.max(chao ?? y, dimensao === "overworld" ? NIVEL_DO_MAR : -64)) - 25;
}
/** Minérios iguais a esta distância saem na mesma viagem. */
const RAIO_DO_VEIO = 4;
/** Medido em jogo com picareta de pedra: andar leva um quarto de segundo por bloco, e abrir caminho na pedra, três segundos. */
const ANDAR_S = 0.25;
const CAVAR_S = 3;
/** Com saída para uma caverna, parte do caminho já está aberta. */
const NA_CAVERNA_S = 2;
/** Até aqui ele vai em linha reta, abrindo o que estiver no meio, mesmo com um morro na frente. */
const RETO = 40;
/** O que qualquer ida custa, por mais perto que seja. */
const CHEGAR_S = 3;

const vaiReto = (e: Pos, b: Pos) => noPlano(b, e) <= RETO && Math.abs(b.y - e.y) <= RETO / 2;
/** A linha reta daqui até lá, bloco a bloco. */
function linha(e: Pos, b: Pos): Pos[] {
	const passos = Math.max(1, Math.round(Math.max(noPlano(b, e), Math.abs(b.y - e.y))));
	return Array.from({ length: passos - 1 }, (_, i) => (i + 1) / passos).map((t) => ({ x: Math.floor(e.x + (b.x + 0.5 - e.x) * t), y: Math.floor(e.y + 0.5 + (b.y - e.y) * t), z: Math.floor(e.z + (b.z + 0.5 - e.z) * t) }));
}

/** Uns quantos segundos até este minério, com `fechados` blocos na linha reta até ele. `altura` é a do chão conhecido. */
export function tempoAte(e: Pos, b: Pos & { exposto: boolean }, fechados: number, altura: (p: Pos) => number | undefined): number {
	const [plano, porBloco] = [noPlano(b, e), b.exposto ? NA_CAVERNA_S : CAVAR_S];
	if (vaiReto(e, b)) return CHEGAR_S + Math.max(plano, Math.abs(b.y - e.y)) * ANDAR_S + fechados * CAVAR_S;
	const chao = (p: Pos) => altura(p) ?? e.y;
	const [sobe, desce] = [Math.max(0, chao(e) - e.y), Math.max(0, chao(b) - b.y)];
	return CHEGAR_S + sobe + plano * ANDAR_S + desce * porBloco;
}

/** Quantos blocos fechados há em linha reta até cada um, e se há uma caverna no meio. */
async function fechadosAte(ctx: Contexto, e: Pos, alvos: readonly Pos[]): Promise<Map<string, { fechados: number; caverna: boolean }>> {
	const linhas = alvos.map((b) => (vaiReto(e, b) ? linha(e, b) : []));
	const todos = linhas.flat();
	const fechado: boolean[] = [];
	for (let i = 0; i < todos.length; i += 400) fechado.push(...(await ctx.corpo.blocos(todos.slice(i, i + 400))).map((b) => b.altura > 0 && !b.id.endsWith("_leaves")));
	let n = 0;
	const vistas = linhas.map((l) => l.map((p) => ({ p, fechado: fechado[n++]! })));
	const cavernas = await cruzamCaverna(ctx, vistas);
	return new Map(alvos.map((b, i) => [chave(b), { fechados: vistas[i]!.filter((c) => c.fechado).length, caverna: cavernas[i]! }]));
}

/** O que é natural e está no terreno da vila, ou onde um colega já trabalha, não se colhe. Quem planeja precisa saber: senão conta com a árvore que não pode cortar. */
export function terraDaEquipe(ctx: Pick<Contexto, "equipe">, dimensao: string): (p: Pos) => boolean {
	const terras = (ctx.equipe?.terras ?? []).filter((c) => c.dimensao === dimensao);
	const deOutros = ctx.equipe?.alheias();
	return (p) => terras.some((c) => dentroDe(c, p, 3)) || (deOutros?.has(reservaDaArea(dimensao, p)) ?? false);
}

const EM_TODO_LUGAR = new Set(["cobblestone", "dirt"]);
/** Segundos até a fonte mais perto de que ele se lembra. `undefined`: não sabe de nenhuma, e teria de procurar. */
export function distanciaDaFonte(ctx: Contexto, e: Pos & { dimensao: string }): (f: Fonte) => number | undefined {
	const daEquipe = terraDaEquipe(ctx, e.dimensao);
	return (f) => {
		if (EM_TODO_LUGAR.has(f.item)) return 5;
		const [l] = ctx.memoria.buscar({ tipo: f.tipo === "mob" ? "mob" : "recurso", chaves: f.de, perto: e, limite: 1, aceitar: (x) => serve(ctx, x) && !(x.chave.endsWith("_log") && daEquipe(x)) });
		return l && (noPlano(l, e) / 4 + Math.abs(l.y - e.y) / 1.2) / Math.max(0.2, l.confianca);
	};
}

const SEM_DESCIDA = "sem descida";
/** Até aqui ele chega sem abrir escada. */
const DESCIDA_CURTA = 3;
/** Marca este pedaço do mapa e os oito em volta: dali não se desce. */
export function semDescerEm(ctx: Contexto, e: Pos): void {
	for (const x of [-16, 0, 16]) for (const z of [-16, 0, 16]) evitarLugar(ctx, SEM_DESCIDA, { x: e.x + x, z: e.z + z });
}

/** Em `todos` deixa os outros que também servem. */
async function escolherBloco(ctx: Contexto, blocos: readonly string[], pular: ReadonlySet<string>, afastar = true, arredores?: Arredores, todos: Alvo[] = [], falta = 1): Promise<Alvo | undefined> {
	const e = await ctx.corpo.estado();
	const obras = protegidas(ctx, e.dimensao);
	const daEquipe = terraDaEquipe(ctx, e.dimensao);
	const recusado = cavernaRecusada(ctx, e.dimensao), semCaminho = blocos.some((b) => TRONCO.test(b)) ? semCaminhoDaqui(ctx, e) : () => false;
	/** Sem armadura, o veio que dá para uma caverna custa isto a mais por peça. */
	const pena = blocos[0]?.endsWith("_ore") ? await penaDaCaverna(ctx) : 0;
	const natural = blocos.some((b) => b.endsWith("_log") || b === "stone" || b === "dirt" || b === "sandstone");
	/** Perto de uma obra ele não cava para passar: o que está enterrado ali, ou do outro lado dela, sai caro. */
	const embaixo = (b: Pos, folga: number) => obras.some((c) => b.y < c.min.y && dentroDe({ ...c, min: { ...c.min, y: -64 } }, b, folga));
	// O que dá para uma gruta debaixo da obra também: de cima não há por onde descer.
	const foraDeMao = (b: Pos & { exposto: boolean }) => (b.exposto ? (embaixo(b, 2) ? 30 : 0)
		: (cruza(obras, e, b) ? 30 : 0) + (embaixo(b, 8) ? 30 : 0));
	for (const raio of arredores ? [arredores.raio > 20 ? 2 : 1] : [1, 3, 7]) {
		const v = await ctx.corpo.varrer(raio, blocos, raio === 7 ? 500 : 200);
		const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
		const casas = natural ? v.pontos.filter((p) => sinalDeCasa(p.id, p.recipiente) && !meus.has(chave(p))) : [];
		const molhados = new Set(v.pedacos.filter((p) => debaixoDagua(v.dimensao, p)).map((p) => `${p.cx},${p.cz}`));
		const custo = (b: Pos & { id: string; exposto: boolean }) => (molhados.has(`${Math.floor(b.x / 16)},${Math.floor(b.z / 16)}`) ? 60 : 0) +
			noPlano(b, e) + Math.abs(b.y - e.y) * 1.6 + (b.exposto ? 0 : LEITO.test(b.id) ? 45 : 5) + foraDeMao(b) + (b.y < e.y - 1 && noPlano(b, e) < 1 ? 6 : 0);
		// Tronco enterrado é escora de mina ou de ruína, no fundo e no escuro.
		// No mar a altura é a do fundo: debaixo dele também há mina.
		const enterrado = (b: Pos & { id: string }) => TRONCO.test(b.id) && noFundo(v.dimensao, b, e.y);
		const servem = v.achados.filter((b) => (!arredores || distancia(b, arredores.onde) <= arredores.raio) && !enterrado(b) && !eRuim(ctx, b.id, b) && serve(ctx, { chave: MOLHADO, x: b.x, z: b.z }) && serve(ctx, { chave: `preso ${b.id}`, x: b.x, z: b.z }) && !pular.has(chave(b)) && !(pena > 0 && recusado(b)) && !obras.some((c) => dentroDe(c, b, 3)) && !casas.some((c) => distancia(c, b) < 10) && !daEquipe(b) && !semCaminho(b) && !(b.y < e.y - 1 - DESCIDA_CURTA && !serve(ctx, { chave: SEM_DESCIDA, x: b.x, z: b.z })));
		todos.splice(0, Infinity, ...servem);
		const emOrdem = (await semOsDoFundo(ctx, servem)).map((b) => ({ b, c: custo(b) })).sort((x, y) => x.c - y.c);
		// Os da caverna ao lado encheriam a lista: metade dela é de enterrados.
		const enterrados = pena > 0 ? new Set(emOrdem.filter((x) => !x.b.exposto).slice(0, 12)) : undefined;
		const melhores = enterrados ? emOrdem.filter((x, i) => i < 12 || enterrados.has(x)) : emOrdem.slice(0, 24);
		// Debaixo d'água e sem pé, um bloco demora até 25 vezes mais: vale andar bem mais por um seco.
		const naAgua = await encostadosNaAgua(ctx, melhores.map((x) => x.b));
		for (const x of melhores) if (naAgua.has(chave(x.b))) x.c += 60;
		let melhor = melhores.sort((x, y) => x.c - y.c)[0];
		let arriscado = false;
		// Cavar até um minério sozinho custa o mesmo que cavar até um veio de oito: ganha o de menos segundos por peça.
		if ((falta > 1 || pena > 0) && melhores[0]?.b.id.endsWith("_ore")) {
			const fechados = await fechadosAte(ctx, e, melhores.map((x) => x.b));
			const abertos = pena > 0 ? await naCaverna(ctx, melhores.filter((x) => x.b.exposto).map((x) => x.b)) : new Set<string>();
			const peloBando = pena > 0 ? await passaPeloBando(ctx, e) : () => false;
			const daCaverna = melhores.filter((x) => abertos.has(chave(x.b)));
			const temCaverna = (b: Alvo) => pena > 0 && (peloBando(b) || fechados.get(chave(b))!.caverna || daCaverna.some((o) => distancia(o.b, b) < RAIO_DO_VEIO));
			const segundos = ({ b }: { b: Alvo }) => (temCaverna(b) ? pena : 0) + (tempoAte(e, b, fechados.get(chave(b))!.fechados, (p) => alturaEm(v.dimensao, p)) + foraDeMao(b) / 4 + (naAgua.has(chave(b)) ? 15 : 0))
				/ Math.min(falta, servem.filter((o) => distancia(o, b) < RAIO_DO_VEIO).length);
			melhor = melhores.map((x) => ({ x, s: segundos(x) })).sort((a, b) => a.s - b.s)[0]!.x;
			arriscado = temCaverna(melhor.b);
		}
		// Se o melhor está longe, uma varredura maior pode achar algo mais barato.
		if (melhor && (arredores || (melhor.c < raio * 16 && !arriscado) || raio === 7)) {
			const perto = afastar && foraDeMao(melhor.b) > 0 ? [...obras].sort((x, y) => distancia(x.min, e) - distancia(y.min, e))[0] : undefined;
			if (!perto) return melhor.b;
			await afastarDaObra(ctx, perto, e);
			return escolherBloco(ctx, blocos, pular, false, arredores, todos, falta);
		}
		if (raio === 7) for (const a of v.achados) evitarLugar(ctx, a.id, a);
	}
	return undefined;
}

/** Os últimos lugares em que ele achou areia ou terra: isso a memória do mundo não guarda. */
const FONTES_DO_CHAO = "fontes do chão";
type FonteDoChao = Pos & { id: string; dimensao: string };
function anotarFonte(ctx: Contexto, dimensao: string, b: Pos & { id: string }): void {
	const antes = (ctx.memoria.guardado<FonteDoChao[]>(FONTES_DO_CHAO) ?? []).filter((f) => f.id !== b.id || noPlano(f, b) > 32);
	ctx.memoria.guardar(FONTES_DO_CHAO, [...antes, { id: b.id, dimensao, x: b.x, y: b.y, z: b.z }].slice(-12));
}

async function irAoLembrado(ctx: Contexto, item: string, blocos: readonly string[], pular: Set<string>): Promise<boolean> {
	const e = await ctx.corpo.estado();
	// Lembrança longe não ganha de um rio que ninguém olhou ainda, aqui ao lado.
	const teto = longeQueVale(ctx, item, e.dimensao);
	const [doChao] = (ctx.memoria.guardado<FonteDoChao[]>(FONTES_DO_CHAO) ?? []).filter((f) => f.dimensao === e.dimensao && blocos.includes(f.id) && serve(ctx, { chave: f.id, ...f }) && !pular.has(`fonte${chave(f)}`) && noPlano(f, e) > 100 && noPlano(f, e) <= teto)
		.sort((a, b) => noPlano(a, e) - noPlano(b, e));
	if (doChao) {
		pular.add(`fonte${chave(doChao)}`);
		ctx.registrar(`já peguei ${doChao.id} em ${texto(doChao)}, a ${Math.round(noPlano(doChao, e))} blocos`);
		await irPara(ctx, doChao, { alcance: 16, prazo: 60 + noPlano(doChao, e) }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		return true;
	}
	const [l] = ctx.memoria.buscar({
		tipo: "recurso", chaves: blocos, perto: e, limite: 1, aceitar: (x) => serve(ctx, x) && !pular.has(`lugar${x.id}`) && noPlano(x, e) > 100 && noPlano(x, e) <= teto,
	});
	if (!l) return false;
	pular.add(`lugar${l.id}`);
	ctx.registrar(`lembro de ${l.chave} em ${texto(l)}, a ${Math.round(l.distancia)} blocos`);
	try {
		await irPara(ctx, l, { alcance: 24, prazo: 60 + l.distancia });
		return true;
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(x.message);
		return true;
	}
}

/** Procurar bicho novo por perto sai mais barato que atravessar o mapa atrás de um lembrado. */
const LONGE_DEMAIS = 250;
/** Depois disso, sem pegar nada, devolve o controle: pode haver coisa melhor a fazer. */
const TURNO_DA_CACA_MS = 100_000;

/** O que os bichos soltam e vale levar, mesmo que a caça seja por outra coisa. */
const DO_BICHO = /^(?:(?:cooked_)?(?:beef|porkchop|mutton|chicken|rabbit)|leather|rabbit_hide|feather|\w+_wool|string|bone|arrow|gunpowder|ender_pearl|slime_ball)$/;

/** Recolhe tudo o que caiu onde o bicho morreu, mesmo que ele já tenha se afastado. `false` se ficou algo para trás. */
async function saquear(ctx: Contexto, item: string, onde: Pos): Promise<boolean> {
	const quero = (id: string) => id === item || DO_BICHO.test(id);
	for (let vez = 0; vez < 3; vez++) {
		if (noPlano(await ctx.corpo.estado(), onde) > 5) {
			try {
				await irPara(ctx, onde, { alcance: 3, prazo: 30 });
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				return false;
			}
		}
		if (!(await ctx.corpo.entidades(12, ["item"])).some((x) => quero(x.item?.id ?? "") && noPlano(x, onde) < 8)) return true;
		await apanhar(ctx, quero, 12);
	}
	return false;
}

/** Com menos lã do que isto por juntar, a tesoura não se paga. */
const LA_PARA_TESOURA = 3;
/** Os baús a esta distância valem a ida pelos dois ferros. */
const FERRO_PERTO = 100;
/** Quando cada ovelha foi tosquiada: a lã volta quando ela come grama. */
const tosquiadas = new Map<string, number>();
const LA_VOLTA_MS = 8 * 60_000;
export const semLa = (uuid: string) => (tosquiadas.get(uuid) ?? 0) > Date.now();

/** Matar dá uma lã por ovelha e acaba com o rebanho; a tesoura dá de uma a três. Usa a que tem, ou faz com dois ferros dele ou do estoque. */
export async function arranjarTesoura(ctx: Contexto): Promise<boolean> {
	const n = async (i: string) => (await tenho(ctx)).get(i) ?? 0;
	if (await n("shears") > 0) return true;
	const receita = ctx.jogo.receitasDe("shears")[0];
	if (!receita) return false;
	const e = await ctx.corpo.estado();
	const bau = (i: string, q: number) => meusBaus(ctx, e.dimensao).filter((b) => distancia(b, e) < FERRO_PERTO && (itensDoBau(b).get(i) ?? 0) >= q).sort((a, b) => distancia(a, e) - distancia(b, e))[0];
	try {
		const pronta = bau("shears", 1);
		const ferro = await n("iron_ingot") < 2 ? bau("iron_ingot", 2) : undefined;
		if (pronta) await tirarDoBau(ctx, pronta, "shears", 1);
		else if (ferro) await tirarDoBau(ctx, ferro, "iron_ingot", 2 - await n("iron_ingot"));
		if (await n("shears") === 0 && await n("iron_ingot") >= 2) await fabricar(ctx, { tipo: "fabricar", receita, vezes: 1, escolha: receita.grade.map((g) => g?.[0] ?? null), mesa: false });
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`sem tesoura: ${x.message}`);
	}
	return await n("shears") > 0;
}

/** Chega perto e tosquia. `false`: filhote, já sem lã ou fora de alcance. */
export async function tosquiar(ctx: Contexto, ovelha: Entidade, andar: { cavar?: boolean; empilhar?: boolean } = {}): Promise<boolean> {
	const lans = async () => (await ctx.corpo.entidades(6, ["item"])).filter((x) => x.item?.id.endsWith("_wool")).length;
	const minhas = async () => [...await tenho(ctx)].reduce((s, [i, n]) => s + (i.endsWith("_wool") ? n : 0), 0);
	tosquiadas.set(ovelha.uuid, Date.now() + LA_VOLTA_MS);
	for (let i = 0; i < 8; i++) {
		const agora = (await ctx.corpo.entidades(56, ["passive"])).find((x) => x.uuid === ovelha.uuid);
		if (!agora) return false;
		if (agora.distancia <= 2.8) {
			await ctx.corpo.parar();
			const [antes, tinha] = [await lans(), await minhas()];
			await segurar(ctx, "shears");
			await ctx.corpo.usarNaEntidade(ovelha.uuid);
			return esperarAte(ctx, 900, async () => await lans() > antes || await minhas() > tinha);
		}
		if (agora.distancia > 12) await irPara(ctx, agora, { alcance: 6, prazo: 40 });
		else if (!(await ctx.corpo.ir(agora, { alcance: 1.8, segundos: 8, ...andar }))) return false;
		for (let k = 0; k < 8 && (await ctx.corpo.navegacao()).ativa; k++) await ctx.respirar(120);
	}
	return false;
}

export interface OpcoesDaCaca {
	/** É a fome dele: o bicho à vista serve, por mais longe de casa que ele esteja. */
	paraMim?: boolean;
	/** Só os que estão ali em volta, sem sair à procura: ele precisa voltar logo. */
	aoRedor?: Arredores;
}

/** Até onde o jogo dele mostra os bichos com folga: entre um ponto e outro da busca não fica rebanho escondido. */
const VE_BICHO = 100;

const quantasLas = (itens: ReadonlyMap<string, number>) => [...itens].reduce((s, [i, n]) => s + (i.endsWith("_wool") ? n : 0), 0);

/** Caça até conseguir `quantidade` a mais do item. */
export async function cacar(ctx: Contexto, item: string, quantidade: number, mobs: readonly string[], { paraMim = false, aoRedor }: OpcoesDaCaca = {}): Promise<void> {
	const tinha = await tenho(ctx);
	const alvoTotal = (tinha.get(item) ?? 0) + quantidade;
	const pular = new Set<string>();
	/** Onde ficou coisa no chão. Volta uma vez a cada um antes de ir atrás de outro bicho. */
	const largados: Pos[] = [];
	/** O lugar de que se lembrou por último: se lá só há bicho de alguém, também não serve. */
	let lembrado: Pos & { chave: string } | undefined;
	const tesoura = item.endsWith("_wool") && (quantidade >= LA_PARA_TESOURA || (tinha.get("shears") ?? 0) > 0 || faltamCamas(ctx) >= 2) && await arranjarTesoura(ctx);
	let fim = Date.now() + TURNO_DA_CACA_MS;
	/** Só cresce: no rebanho que achou no fim da busca, ele pega o que veio buscar. */
	let alcance = 0;
	await arrumarBarra(ctx);
	for (;;) {
		const largado = largados.pop();
		if (largado && noPlano(await ctx.corpo.estado(), largado) < 40) await saquear(ctx, item, largado);
		if (Date.now() > fim) return;
		const e = await ctx.corpo.estado();
		const falta = alvoTotal - ((await tenho(ctx)).get(item) ?? 0);
		// A ovelha era de outra cor. Se dessa já dá, quem pediu decide se serve, em vez de matar o rebanho atrás da branca.
		if (falta > 0 && item.endsWith("_wool") && [...await tenho(ctx)].some(([i, n]) => i !== item && i.endsWith("_wool") && n >= quantidade && n > (tinha.get(i) ?? 0))) return;
		// Em equipe há mais camas por fazer: com o rebanho ali na frente, leva a lã das próximas também.
		if (item.endsWith("_wool")) contarCamas(ctx, await tenho(ctx));
		if (falta <= (!ctx.equipe || !item.endsWith("_wool") ? 0 : faltamCamas(ctx, e.dimensao) > 0 ? -Infinity : -3)) return;
		alcance = Math.max(alcance, alcanceDeCasa(ctx, mobs[0]!, e.dimensao));
		const vale = (p: Pos) => (aoRedor ? noPlano(p, aoRedor.onde) <= aoRedor.raio : pertoDeCasa(ctx, e, p, alcance));
		if (falta <= 0 && !(await ctx.corpo.entidades(20)).some((x) => mobs.includes(x.tipo) && (paraMim || vale(x)) && !pular.has(x.uuid) && !(tesoura && semLa(x.uuid)) && Math.abs(x.y - e.y) < 8)) return;
		// Dois atrás de lã corriam atrás da mesma ovelha: a que um persegue o outro deixa.
		ctx.equipe?.soltarTodas("bicho:");
		const poupa = poupado(ctx, e.dimensao);
		const presa = (await ctx.corpo.entidades(VE_BICHO)).find((x) => mobs.includes(x.tipo) && !poupa(x, paraMim) && (paraMim || vale(x)) && !comBando(ctx, { ...x, dimensao: e.dimensao }) && !pular.has(x.uuid) && !(tesoura && semLa(x.uuid)) && Math.abs(x.y - e.y) < 20 && !noMeuCercado(ctx, e.dimensao, x));
		if (presa && (intocavel(ctx, e.dimensao, presa) || await emCercado(ctx, presa))) {
			// Bicho de alguém: não é caça, e ele estará ali na próxima vez também.
			pular.add(presa.uuid);
			evitarLugar(ctx, presa.tipo, presa);
			if (lembrado && noPlano(lembrado, presa) < 24) evitarLugar(ctx, lembrado.chave, lembrado);
			continue;
		}
		// O primeiro estava ao lado; o próximo, no escuro e sem armadura, já é viagem. Quem está com fome e sem nada decide antes de vir.
		if (ctx.equipe && !paraMim && presa && presa.distancia > AO_LADO && [...await tenho(ctx)].some(([i]) => i === item || comidaPronta(i)) && await indefesoNoEscuro(ctx)) throw new SoDeDia(E_NOITE);
		if (presa) {
			acabarBusca(ctx, mobs[0]!);
			ctx.equipe?.pegar(`bicho:${presa.uuid}`);
		}
		if (presa && presa.distancia > 48) {
			ctx.registrar(`vi ${presa.tipo} em ${texto(presa)}, a ${Math.round(presa.distancia)} blocos`);
			await irPara(ctx, presa, { alcance: 24, prazo: 60 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
			if (distancia(await ctx.corpo.estado(), presa) > 48) pular.add(presa.uuid);
			continue;
		}
		if (presa && tesoura && ((await tenho(ctx)).get("shears") ?? 0) > 0) {
			const deu = await tosquiar(ctx, presa).catch((x) => { if (!(x instanceof Falha)) throw x; return false; });
			if (deu) {
				ctx.registrar(`tosquiei uma ovelha em ${texto(presa)}`);
				ctx.procura.vezes = 0;
				await ctx.respirar(500);
				await apanhar(ctx, (i) => i.endsWith("_wool"), 7);
				fim = Date.now() + TURNO_DA_CACA_MS;
			}
			continue;
		}
		if (presa) {
			const caiu = { ...presa };
			if (await abater(ctx, presa, false, caiu)) {
				ctx.procura.vezes = 0;
				acertouRastro(ctx, item);
				await conferirBichos(ctx, mobs);
				if (!(await saquear(ctx, item, caiu))) largados.push(caiu);
				fim = Date.now() + TURNO_DA_CACA_MS;
			} else pular.add(presa.uuid);
			continue;
		}
		if (aoRedor) return;
		// Três lãs de cores diferentes também fecham uma cama, com tinta: quem pediu decide antes de ele ir mais longe.
		if (ctx.equipe && item.endsWith("_wool") && quantasLas(await tenho(ctx)) >= Math.max(3, quantasLas(tinha) + 1)) return;
		const l = bichoLembrado(ctx, item, mobs, e, (x) => noPlano(x, e) < LONGE_DEMAIS && vale(x) && !poupa({ ...x, tipo: x.chave }, paraMim) && !pular.has(`lugar${x.id}`));
		if (l) {
			lembrado = l;
			pular.add(`lugar${l.id}`);
			// Largado o rastro, quem pediu decide: a comida vem de outro lugar, e o resto ele sai procurando.
			if (!(await seguirRastro(ctx, item, l, mobs)) && semRastro(ctx, item)) return;
			continue;
		}
		ctx.procura = { item, vezes: ctx.procura.item === item ? ctx.procura.vezes + 1 : 1 };
		if (ctx.procura.vezes > 20) {
			ctx.procura.vezes = 0;
			throw new Falha(`não achei ${mobs.join("/")}`);
		}
		await explorar(ctx, [], mobs[0]);
		return;
	}
}

/**
 * Persegue e bate até o bicho morrer. A espada também fere quem estiver encostado: `semEspada` evita isso.
 * `visto` recebe por onde ele andou: no fim, é onde caiu o que ele soltou.
 */
export async function abater(ctx: Contexto, presa: Entidade, semEspada = false, visto?: Pos): Promise<boolean> {
	ctx.registrar(`caçando ${presa.tipo} em ${texto(presa)}`);
	const pilhas = await ctx.corpo.inventario();
	const arma = melhorArma(semEspada ? pilhas.filter((p) => p.espaco < 9 && !p.item.endsWith("_sword")) : pilhas);
	const espera = arma?.item.endsWith("_axe") ? 1150 : 640;
	let aproximou = false;
	let bateu = false;
	for (let fim = Date.now() + 45_000; Date.now() < fim; ) {
		const agora = (await ctx.corpo.entidades(56)).find((x) => x.uuid === presa.uuid);
		// Sem raio-X, sumir também é passar para trás de um morro: só conta como morto se ele chegou a acertar.
		if (!agora) {
			if (bateu) await anotarAbate(ctx, presa.tipo, visto ?? presa);
			return bateu || !noModoJusto(ctx);
		}
		if (visto) Object.assign(visto, { x: agora.x, y: agora.y, z: agora.z });
		if (agora.distancia > 2.8) {
			if (!(await ctx.corpo.ir(agora, { alcance: 1.8, segundos: 8, cavar: agora.distancia > 6 }))) {
				// De longe, com morro no meio, o caminho direto falha: chega perto por etapas e tenta mais uma vez.
				if (aproximou || agora.distancia <= 12) return false;
				aproximou = true;
				try {
					await irPara(ctx, agora, { alcance: 8, prazo: 45 });
				} catch (x) {
					if (!(x instanceof Falha)) throw x;
					return false;
				}
				fim = Date.now() + 45_000;
				continue;
			}
			// Curto de propósito: o alvo anda, então o caminho é refeito sempre.
			for (let i = 0; i < 8 && (await ctx.corpo.navegacao()).ativa; i++) if (await ctx.respirar(120)) break;
			continue;
		}
		await ctx.corpo.parar();
		if (arma) await ctx.corpo.selecionar(arma.espaco < 9 ? arma.espaco : BARRA.espada);
		else if (semEspada) await ctx.corpo.selecionar(espacoSemDesgaste(pilhas) ?? BARRA.comida);
		await ctx.corpo.olhar({ x: agora.x, y: agora.y + 0.6, z: agora.z });
		bateu = await ctx.corpo.atacar(agora.uuid) || bateu;
		await ctx.respirar(espera);
	}
	return false;
}

export const temBloco = (b: Bloco | undefined) => b !== undefined && b.carregado && !b.ar && b.altura >= 0.9;
export { contar };
