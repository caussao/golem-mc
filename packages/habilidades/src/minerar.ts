import type { Bloco, Entidade, Estado, Pos } from "@golem/corpo";
import { ALCANCA_DO_CHAO, colherDoAlto, peDaArvore } from "./arvore.ts";
import { replantar } from "./bosque.ts";
import {
	centro, chave, type Contexto, contar, debaixoDagua, distancia, eRuim, esperarAte, evitarLugar, Falha, Interrompida, lugarRuim, mais, Morreu, noModoJusto, noPlano, olhos, PARADO, pes, SemSaida, serve, texto,
} from "./contexto.ts";
import { noMeuCercado } from "./cercas.ts";
import { reservaDaArea } from "./equipe.ts";
import { explorar, matasDe } from "./explorar.ts";
import { daParaGarimpar, estaNaGaleria, garimpar } from "./galeria.ts";
import { abrirEspaco, arrumarBarra, BARRA, BLOCOS_COMUNS, cabeNaMochila, espacoParaQuebrar, espacoSemDesgaste, melhorArma, tenho } from "./inventario.ts";
import { aguardarTrajeto, alturaEm, irPara } from "./mover.ts";
import { emCercado } from "./passeios.ts";
import { type Caixa, cruza, dentroDe, intocavel, protegidas } from "./protegidas.ts";

/** Um pouco menos que os 4,5 blocos do jogo, para não falhar na beirada. */
export const ALCANCE = 4.3;
const LADOS: readonly [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
export const vizinhos = (p: Pos) => LADOS.map(([x, y, z]) => mais(p, x, y, z));

/** Com a cabeça na água, e pior ainda boiando, cada bloco demora de 5 a 25 vezes mais. Parar antes do fim perde tudo. */
const TEMPO_NA_AGUA = 7;

/** Boiando ele cava 5 vezes mais devagar que de pé: solta o nado e pousa no fundo, se ele estiver logo ali. */
async function pousarNoFundo(ctx: Contexto, e: Estado, alvo: Pos): Promise<Estado> {
	if (!e.naAgua || e.noChao || e.ar < 220 || alvo.y > e.y + 0.5) return e;
	const embaixo = await ctx.corpo.blocos([1, 2, 3].map((h) => mais(pes(e), 0, -h, 0)));
	const fundo = embaixo.find((b) => temBloco(b));
	// Quem abre uma saída lá em cima não pode voltar para o fundo.
	if (!fundo || alvo.y > fundo.y + 1) return e;
	await ctx.corpo.parar();
	await ctx.corpo.teclas({});
	await esperarAte(ctx, 2_000, async () => (await ctx.corpo.estado()).noChao);
	return ctx.corpo.estado();
}

/** Quebra um bloco ao alcance com a melhor ferramenta da barra. */
export async function quebrar(ctx: Contexto, alvo: Pos): Promise<boolean> {
	for (let tentativa = 0; tentativa < 3; tentativa++) {
		// Cada pedido espera um quadro do jogo; juntos, esperam o mesmo.
		const [[b], antes, pilhas] = await Promise.all([ctx.corpo.blocos([alvo], true), ctx.corpo.estado(), ctx.corpo.inventario()]);
		if (!b?.carregado) return false;
		if (b.ar) return true;
		const e = await pousarNoFundo(ctx, antes, alvo);
		if (b.dureza < 0 || distancia(olhos(e), centro(alvo)) > ALCANCE + 0.9 || intocavel(ctx, e.dimensao, alvo)) return false;
		const espaco = espacoParaQuebrar(ctx, pilhas, b);
		if (espaco !== undefined) await ctx.corpo.selecionar(espaco);
		await ctx.corpo.olhar(centro(alvo));
		await ctx.corpo.quebrar(alvo);
		const fim = Date.now() + 2500 + Math.min(b.dureza * 6000 * (e.naAgua ? TEMPO_NA_AGUA : 1), Math.max(25_000, b.dureza * 6000));
		while (Date.now() < fim) {
			if (await ctx.respirar(50)) break;
			const [agora] = await ctx.corpo.blocos([alvo]);
			if (agora && agora.id !== b.id) return true;
		}
		await ctx.corpo.pararDeQuebrar();
	}
	return false;
}

/** Pisa nos itens caídos por perto até eles entrarem no inventário. */
export async function apanhar(ctx: Contexto, item: string | ((id: string) => boolean) | undefined, raio = 7): Promise<void> {
	const quero = (id = "") => (typeof item === "function" ? item(id) : !item || id === item);
	const desistir = new Set<string>();
	const interrompidos = new Set<string>();
	let abriu = false;
	for (let i = 0; i < 8; i++) {
		const alvo = (await ctx.corpo.entidades(raio, ["item"])).find((e) => !desistir.has(e.uuid) && quero(e.item?.id));
		if (!alvo) return;
		desistir.add(alvo.uuid);
		// Com a mochila cheia ele só pisaria no item. O que veio buscar vale abrir lugar; o resto fica.
		if (alvo.item && !cabeNaMochila(await ctx.corpo.inventario(), alvo.item.id)) {
			if (item !== undefined && !abriu) await abrirEspaco(ctx, 2, [alvo.item.id]);
			abriu = true;
			if (item === undefined || !cabeNaMochila(await ctx.corpo.inventario(), alvo.item.id)) continue;
		}
		// Dá tempo de abrir uma parede de pedra com a mão, uns 10 s por bloco; menos que isso recomeçaria sem fim.
		if (alvo.distancia > 1.1 && await ctx.corpo.ir({ x: alvo.x, y: alvo.y + 0.2, z: alvo.z }, { alcance: 0.6, segundos: 40, empilhar: false })) {
			const motivo = await aguardarTrajeto(ctx, 40);
			if (motivo === "preso") return;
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
/** Mais alto que isto é árvore gigante: subir e descer custa mais do que a madeira do topo. */
const ALTURA_DA_ARVORE = 10;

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
	await irPara(ctx, centro(bloco), { alcance: 2.6, prazo });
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
export interface Arredores { onde: Pos; raio: number }

export async function coletar(ctx: Contexto, item: string, quantidade: number, blocos: readonly string[], perto?: Arredores): Promise<void> {
	try {
		await minerar(ctx, item, quantidade, blocos, perto);
	} finally {
		ctx.equipe?.soltarTodas("area:");
	}
}

/** Árvore alta: colhe tudo de uma vez, com o tronco do pé servindo de base. `false` se do chão já se alcança, ou se não deu. */
async function colherInteira(ctx: Contexto, item: string, bloco: Pos & { id: string }, troncos: ReadonlyMap<string, Pos>, blocos: readonly string[]): Promise<boolean> {
	const base = await peDaArvore(ctx, [...troncos.values()]);
	if (!base || Math.max(...[...troncos.values()].map((t) => t.y)) - base.y <= ALCANCA_DO_CHAO) return false;
	const antes = (await tenho(ctx)).get(item) ?? 0;
	ctx.registrar(`árvore alta em ${texto(base)}, ${troncos.size} troncos: o pé fica por último, para eu subir nele`);
	try {
		await colherDoAlto(ctx, [...troncos.values()], blocos, base);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(x.message);
	}
	const colheu = ((await tenho(ctx)).get(item) ?? 0) - antes;
	if (colheu > 0) ctx.registrar(`colhi ${colheu} ${bloco.id}`);
	return colheu > 0;
}

/** Quanto custa, em blocos por quebrar, ir a um item a `plano` de distância e `altura` de desnível. */
const custoDeBuscar = (plano: number, altura: number) => plano * 0.4 + Math.abs(altura) * 1.2;

/**
 * Apanha o que caiu perto e deixa o resto. O que rolou barranco abaixo ou ficou preso atrás de terra custava de 3 a 8
 * segundos por peça, cavando até lá; tirar outra pedra custa um.
 */
async function apanharSeCompensa(ctx: Contexto, item: string): Promise<void> {
	const desistir = new Set<string>();
	for (let i = 0; i < 6; i++) {
		const e = await ctx.corpo.estado();
		const caidos = (await ctx.corpo.entidades(10, ["item"])).filter((x) => x.item?.id === item && !desistir.has(x.uuid));
		const juntos = (a: Pos) => caidos.filter((b) => distancia(a, b) < 2).reduce((s, b) => s + (b.item?.quantidade ?? 1), 0);
		const [melhor] = caidos.map((a) => ({ a, vale: juntos(a) - custoDeBuscar(Math.max(0, noPlano(a, e) - 1), a.y - e.y) })).sort((a, b) => b.vale - a.vale);
		if (!melhor || melhor.vale <= 0) return;
		const { a } = melhor;
		desistir.add(a.uuid);
		if (a.distancia > 1.1 && await ctx.corpo.ir({ x: a.x, y: a.y + 0.2, z: a.z }, { alcance: 0.6, segundos: 15, empilhar: false })) {
			if (await aguardarTrajeto(ctx, 15) === "preso") return;
		}
		await esperarAte(ctx, 600, async () => !(await ctx.corpo.entidades(10, ["item"])).some((x) => x.uuid === a.uuid));
	}
}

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
async function tirarLeva(ctx: Contexto, item: string, quantos: number, achados: readonly Alvo[]): Promise<number> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	// Nada sob os pés nem mais de um bloco abaixo: ele cairia no próprio buraco.
	const daqui = (b: Pos) => b.y >= p.y - 1 && (b.y >= p.y || noPlano(centro(b), e) > 1.2) && distancia(olhos(e), centro(b)) <= ALCANCE;
	const outros = new Map(achados.filter(daqui).map((b) => [chave(b), b]));
	// De cima para baixo, a areia não escorre.
	const fila = [...outros.values()].filter((b) => b.exposto).sort((a, b) => b.y - a.y || distancia(a, e) - distancia(b, e));
	if (fila.length < 2) return 0;
	for (const b of fila) outros.delete(chave(b));
	let tirou = 0;
	while (fila.length > 0 && tirou < Math.min(quantos, LEVA)) {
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
		await apanharSeCompensa(ctx, item);
	}
	return tirou;
}

async function minerar(ctx: Contexto, item: string, quantidade: number, blocos: readonly string[], perto?: Arredores): Promise<void> {
	const alvoTotal = ((await tenho(ctx)).get(item) ?? 0) + quantidade;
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
	/** Os pés das árvores que ele começou a cortar: quando não sobra tronco, a muda vai ali. */
	const pesCortados: (Pos & { id: string })[] = [];
	/** Destinos que falharam sem ele sair do lugar: a culpa pode ser de onde ele está, e não deles. */
	const semSair: (Pos & { id: string })[] = [];
	let galhos = 0;
	let molhadas = 0;
	const solto = item !== "flint" && blocos.every((b) => DE_SOBRA.test(b));
	const achados: Alvo[] = [];
	let contou = Date.now();
	for (;;) {
		await arrumarBarra(ctx);
		const itens = await tenho(ctx);
		const falta = alvoTotal - (itens.get(item) ?? 0);
		const completo = falta <= 0;
		await abrirEspaco(ctx, 4, [item]);
		// Árvore começada vai até o último tronco: os do alto sempre pareceriam mais caros que o pé da vizinha.
		const bloco = !completo ? (arvore ? await restoDoVeio(ctx, veio, blocos) : undefined) ?? await escolherBloco(ctx, blocos, pular, true, perto, achados)
			: alem++ < MAXIMO_ALEM ? await restoDoVeio(ctx, veio, blocos) : undefined;
		if (pesCortados.length > 0 && veio.size === 0) for (const pe of pesCortados.splice(0)) await replantar(ctx, pe, pe.id);
		// Um item que chega atrasado se passa pelo do bloco seguinte, e o último fica no chão.
		if (completo && !bloco) return solto ? undefined : apanhar(ctx, item);
		if (!bloco) {
			if (perto) return apanhar(ctx, item);
			if (await irAoLembrado(ctx, blocos, pular)) continue;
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
			await explorar(ctx, matasDe(blocos));
			// Volta ao planejador: o que apareceu no caminho pode servir melhor.
			return;
		}
		if (ctx.equipe && !ctx.equipe.pegar(reservaDaArea((await ctx.corpo.estado()).dimensao, bloco))) {
			// Outro Golem chegou antes: este pedaço é dele.
			veio.delete(chave(bloco));
			pular.add(chave(bloco));
			continue;
		}
		if ((arvore || bloco.id.endsWith("_ore")) && !conhecidos.has(chave(bloco))) {
			const novos = new Map<string, Pos>();
			await (arvore ? conhecerArvore : conhecerVeio)(ctx, bloco, blocos, novos);
			for (const [c, b] of novos) {
				veio.set(c, b);
				conhecidos.add(c);
			}
			const pe = arvore ? await peDaArvore(ctx, [...novos.values()]) : undefined;
			if (pe) pesCortados.push({ x: pe.x, y: pe.y, z: pe.z, id: bloco.id });
			if (arvore && await colherInteira(ctx, item, bloco, novos, blocos)) {
				for (const c of novos.keys()) veio.delete(c);
				falhas = 0;
				ctx.procura.vezes = 0;
				continue;
			}
		}
		// Dando certo ou não, este já foi tentado.
		veio.delete(chave(bloco));
		const e = await ctx.corpo.estado();
		if (distancia(olhos(e), centro(bloco)) > ALCANCE) {
			const partida = Date.now();
			ctx.registrar(`indo até ${bloco.id} em ${texto(bloco)} (${completo ? (arvore ? "resto da árvore" : "resto do veio") : `faltam ${falta} ${item}`})`);
			try {
				// O que passa do pedido só vale a pena se for rápido.
				await chegarPerto(ctx, bloco, e, completo ? 30 : 150, [...veio.values()]);
				for (const s of semSair.splice(0)) evitarLugar(ctx, s.id, s);
			} catch (x) {
				if (x instanceof Morreu || (x instanceof Interrompida && x.message === PARADO)) lugarRuim(ctx, bloco.id, bloco);
				if (!(x instanceof Falha)) throw x;
				pular.add(chave(bloco));
				ctx.registrar(x.message);
				const canto = `${bloco.id} ${Math.floor(bloco.x / 16)},${Math.floor(bloco.z / 16)}`;
				// Uma tentativa longa custa o mesmo que várias curtas: o vizinho dele não merece outras três.
				semChegar.set(canto, (semChegar.get(canto) ?? 0) + (Date.now() - partida > 45_000 ? 2 : 1));
				if (!arvore && semChegar.get(canto)! >= 4) lugarRuim(ctx, bloco.id, bloco);
				if (distancia(await ctx.corpo.estado(), e) > 4) evitarLugar(ctx, bloco.id, bloco);
				// Um galho alto fora do alcance não quer dizer que ele esteja preso, mas insistir na árvore toda sai caro.
				else if (arvore && bloco.y - e.y > 5) {
					if (completo && ++galhos >= 2) return;
				} else if (semSair.push(bloco) >= 3) throw new SemSaida(`não consigo sair de ${texto(e)}`);
				if (!completo && ++falhas > 12) throw new SemSaida(`não consigo chegar em nenhum ${blocos.join("/")}`);
				continue;
			}
		}
		if (solto && !completo && falta > 1) {
			if (Date.now() - contou > CONTAR_MS) {
				contou = Date.now();
				ctx.registrar(`juntando ${item}: faltam ${falta}`);
			}
			if (await tirarLeva(ctx, item, falta, achados) > 0) {
				falhas = 0;
				ctx.procura.vezes = 0;
				continue;
			}
		}
		if (arvore && !blocos.includes((await ctx.corpo.blocos([bloco]))[0]!.id)) continue;
		if ((await ctx.corpo.blocos([bloco], true))[0]?.soltaItem === false) {
			// A picareta quebrou no meio do serviço: com a mão, a pedra não rende nada. O planejador faz outra.
			ctx.registrar(`sem ferramenta que sirva para ${bloco.id}`);
			return;
		}
		if (!(await seguroQuebrar(ctx, bloco)) || !(await quebrar(ctx, bloco))) {
			ctx.registrar(`não deu para quebrar ${bloco.id} em ${texto(bloco)}`);
			pular.add(chave(bloco));
			// Boiando, cada bloco demora 25 vezes mais. O resto deste canto daria no mesmo.
			// Um só pode ter sido azar: riscar este canto manda buscar a areia do outro lado do mapa.
			if ((await ctx.corpo.estado()).naAgua && ++molhadas >= 3) evitarLugar(ctx, MOLHADO, bloco);
			if (!completo && ++falhas > 12) throw new Falha(`não consigo quebrar ${blocos.join("/")}`);
			continue;
		}
		falhas = 0;
		ctx.procura.vezes = 0;
		const antes = itens.get(item) ?? 0;
		if (!(await esperarAte(ctx, 350, async () => ((await tenho(ctx)).get(item) ?? 0) > antes))) await (solto ? apanharSeCompensa : apanhar)(ctx, item);
		// Sem raio-X, o resto do veio só aparece quando o bloco da frente sai.
		if (noModoJusto(ctx) && bloco.id.endsWith("_ore")) {
			await conhecerVeio(ctx, bloco, blocos, veio);
			veio.delete(chave(bloco));
		}
	}
}

/** Lava ao lado escorreria para dentro do buraco. */
export async function seguroQuebrar(ctx: Contexto, b: Pos): Promise<boolean> {
	return !(await ctx.corpo.blocos(vizinhos(b))).some((v) => v.id === "lava");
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

type Alvo = Pos & { id: string; exposto: boolean };

/** Em `todos` deixa os outros que também servem. */
async function escolherBloco(ctx: Contexto, blocos: readonly string[], pular: ReadonlySet<string>, afastar = true, arredores?: Arredores, todos: Alvo[] = []): Promise<Alvo | undefined> {
	const e = await ctx.corpo.estado();
	const obras = protegidas(ctx, e.dimensao);
	const terras = (ctx.equipe?.terras ?? []).filter((c) => c.dimensao === e.dimensao);
	const deOutros = ctx.equipe?.alheias();
	const daEquipe = (b: Pos) => terras.some((c) => dentroDe(c, b, 3)) || (deOutros?.has(reservaDaArea(e.dimensao, b)) ?? false);
	const natural = blocos.some((b) => b.endsWith("_log") || b === "stone" || b === "dirt" || b === "sandstone");
	/** Perto de uma obra ele não cava para passar: o que está enterrado ali, ou do outro lado dela, sai caro. */
	const foraDeMao = (b: Pos & { exposto: boolean }) => (b.exposto || obras.length === 0 ? 0
		: (cruza(obras, e, b) ? 30 : 0) + (obras.some((c) => b.y < c.min.y && dentroDe({ ...c, min: { ...c.min, y: -64 } }, b, 8)) ? 30 : 0));
	for (const raio of arredores ? [arredores.raio > 20 ? 2 : 1] : [1, 3, 7]) {
		const v = await ctx.corpo.varrer(raio, blocos, raio === 7 ? 500 : 200);
		const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
		const casas = natural ? v.pontos.filter((p) => sinalDeCasa(p.id, p.recipiente) && !meus.has(chave(p))) : [];
		const molhados = new Set(v.pedacos.filter((p) => debaixoDagua(v.dimensao, p)).map((p) => `${p.cx},${p.cz}`));
		const custo = (b: Pos & { id: string; exposto: boolean }) => (molhados.has(`${Math.floor(b.x / 16)},${Math.floor(b.z / 16)}`) ? 60 : 0) +
			noPlano(b, e) + Math.abs(b.y - e.y) * 1.6 + (b.exposto ? 0 : LEITO.test(b.id) ? 45 : 5) + foraDeMao(b) + (b.y < e.y - 1 && noPlano(b, e) < 1 ? 6 : 0);
		// Tronco enterrado é escora de mina ou de ruína, no fundo e no escuro.
		const enterrado = (b: Pos & { id: string }) => TRONCO.test(b.id) && b.y < (alturaEm(v.dimensao, b) ?? e.y) - 25;
		const servem = v.achados.filter((b) => (!arredores || distancia(b, arredores.onde) <= arredores.raio) && !enterrado(b) && !eRuim(ctx, b.id, b) && serve(ctx, { chave: MOLHADO, x: b.x, z: b.z }) && !pular.has(chave(b)) && !obras.some((c) => dentroDe(c, b, 3)) && !casas.some((c) => distancia(c, b) < 10) && !daEquipe(b));
		todos.splice(0, Infinity, ...servem);
		const melhores = (await semOsDoFundo(ctx, servem))
			.map((b) => ({ b, c: custo(b) }))
			.sort((x, y) => x.c - y.c).slice(0, 24);
		// Debaixo d'água e sem pé, um bloco demora até 25 vezes mais: vale andar bem mais por um seco.
		const naAgua = await encostadosNaAgua(ctx, melhores.map((x) => x.b));
		for (const x of melhores) if (naAgua.has(chave(x.b))) x.c += 60;
		const melhor = melhores.sort((x, y) => x.c - y.c)[0];
		// Se o melhor está longe, uma varredura maior pode achar algo mais barato.
		if (melhor && (arredores || melhor.c < raio * 16 || raio === 7)) {
			const perto = afastar && foraDeMao(melhor.b) > 0 ? [...obras].sort((x, y) => distancia(x.min, e) - distancia(y.min, e))[0] : undefined;
			if (!perto) return melhor.b;
			await afastarDaObra(ctx, perto, e);
			return escolherBloco(ctx, blocos, pular, false, arredores, todos);
		}
		if (raio === 7) for (const a of v.achados) evitarLugar(ctx, a.id, a);
	}
	return undefined;
}

async function irAoLembrado(ctx: Contexto, blocos: readonly string[], pular: Set<string>): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const [l] = ctx.memoria.buscar({
		tipo: "recurso", chaves: blocos, perto: e, limite: 1, aceitar: (x) => serve(ctx, x) && !pular.has(`lugar${x.id}`) && noPlano(x, e) > 100,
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

/** Caça até conseguir `quantidade` a mais do item. */
export async function cacar(ctx: Contexto, item: string, quantidade: number, mobs: readonly string[]): Promise<void> {
	const tinha = await tenho(ctx);
	const alvoTotal = (tinha.get(item) ?? 0) + quantidade;
	const pular = new Set<string>();
	/** Onde ficou coisa no chão. Volta uma vez a cada um antes de ir atrás de outro bicho. */
	const largados: Pos[] = [];
	/** O lugar de que se lembrou por último: se lá só há bicho de alguém, também não serve. */
	let lembrado: Pos & { chave: string } | undefined;
	let fim = Date.now() + TURNO_DA_CACA_MS;
	await arrumarBarra(ctx);
	for (;;) {
		const largado = largados.pop();
		if (largado && noPlano(await ctx.corpo.estado(), largado) < 40) await saquear(ctx, item, largado);
		if (Date.now() > fim) return;
		const falta = alvoTotal - ((await tenho(ctx)).get(item) ?? 0);
		// A ovelha era de outra cor. Se dessa já dá, quem pediu decide se serve, em vez de matar o rebanho atrás da branca.
		if (falta > 0 && item.endsWith("_wool") && [...await tenho(ctx)].some(([i, n]) => i !== item && i.endsWith("_wool") && n >= quantidade && n > (tinha.get(i) ?? 0))) return;
		// Em equipe há mais camas por fazer: com o rebanho ali na frente, leva a lã da próxima também.
		if (falta <= (ctx.equipe && item.endsWith("_wool") ? -3 : 0)) return;
		const e = await ctx.corpo.estado();
		if (falta <= 0 && !(await ctx.corpo.entidades(20)).some((x) => mobs.includes(x.tipo) && !pular.has(x.uuid) && Math.abs(x.y - e.y) < 8)) return;
		const presa = (await ctx.corpo.entidades(56)).find((x) => mobs.includes(x.tipo) && !pular.has(x.uuid) && Math.abs(x.y - e.y) < 20 && !noMeuCercado(ctx, e.dimensao, x));
		if (presa && (intocavel(ctx, e.dimensao, presa) || await emCercado(ctx, presa))) {
			// Bicho de alguém: não é caça, e ele estará ali na próxima vez também.
			pular.add(presa.uuid);
			evitarLugar(ctx, presa.tipo, presa);
			if (lembrado && noPlano(lembrado, presa) < 24) evitarLugar(ctx, lembrado.chave, lembrado);
			continue;
		}
		if (presa) {
			const caiu = { ...presa };
			if (await abater(ctx, presa, false, caiu)) {
				ctx.procura.vezes = 0;
				if (!(await saquear(ctx, item, caiu))) largados.push(caiu);
				fim = Date.now() + TURNO_DA_CACA_MS;
			} else pular.add(presa.uuid);
			continue;
		}
		const [l] = ctx.memoria.buscar({ tipo: "mob", chaves: mobs, perto: e, limite: 1, aceitar: (x) => noPlano(x, e) > 40 && noPlano(x, e) < LONGE_DEMAIS && !pular.has(`lugar${x.id}`) && serve(ctx, x) && !intocavel(ctx, e.dimensao, x) });
		if (l && l.confianca > 0.1) {
			lembrado = l;
			pular.add(`lugar${l.id}`);
			ctx.registrar(`lembro de ${l.chave} em ${texto(l)}`);
			await irPara(ctx, l, { alcance: 16, prazo: 60 + l.distancia }).catch((x) => {
				if (!(x instanceof Falha)) throw x;
				ctx.registrar(`não cheguei a ${l.chave} em ${texto(l)}: deixo para depois`);
				evitarLugar(ctx, l.chave, l);
			});
			// Bicho anda. Se já não há nenhum ali, o lugar sai da lista até ver outro; senão ele voltaria sem parar.
			if (noPlano(await ctx.corpo.estado(), l) < 40 && !(await ctx.corpo.entidades(56)).some((x) => mobs.includes(x.tipo))) ctx.memoria.esgotar(l.id);
			continue;
		}
		ctx.procura = { item, vezes: ctx.procura.item === item ? ctx.procura.vezes + 1 : 1 };
		if (ctx.procura.vezes > 20) {
			ctx.procura.vezes = 0;
			throw new Falha(`não achei ${mobs.join("/")}`);
		}
		await explorar(ctx);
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
		if (!agora) return bateu || !noModoJusto(ctx);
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
