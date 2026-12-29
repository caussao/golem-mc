import type { Pilha } from "@golem/corpo";
import { COMIDAS, NIVEIS } from "@golem/planejador";
import { type Contexto, contar, Falha } from "./contexto.ts";

/** Lugar fixo na barra. O navegador e a mineração só enxergam o que está nela. */
export const BARRA = { espada: 0, picareta: 1, machado: 2, pa: 3, blocos: 4, comida: 5 } as const;

/** Blocos baratos, que o navegador sabe empilhar sob os pés. */
export const BLOCOS_COMUNS = ["cobblestone", "dirt", "cobbled_deepslate", "andesite", "diorite", "granite", "tuff", "netherrack"];
const LIXO = [
	"rotten_flesh", "poisonous_potato", "spider_eye", "andesite", "diorite", "granite", "tuff", "gravel", "flint", "sand", "snowball",
	"kelp", "seagrass", "dandelion", "poppy", "egg", "ink_sac", "pointed_dripstone", "short_grass", "moss_block", "clay_ball", "feather",
	"pink_petals", "wildflowers", "leaf_litter", "cornflower", "azure_bluet", "oxeye_daisy",
];
/** Pode ter uso: só sai se nem sem o lixo houver lugar. */
const QUASE_LIXO = ["bone", "string", "arrow", "leather", "raw_copper", "gunpowder"];
/** Ferramenta que outra melhor do mesmo tipo já aposentou. */
const aposentada = (p: Pilha, pilhas: readonly Pilha[]) => {
	const tipo = /^wooden(_(?:pickaxe|axe|shovel|sword|hoe))$/.exec(p.item)?.[1];
	return tipo !== undefined && pilhas.some((x) => x !== p && x.item.endsWith(tipo) && forca(x.item) > forca(p.item));
};

const forca = (item: string) => {
	const nivel = NIVEIS.findIndex((n) => item.startsWith(`${n}_`));
	return nivel < 0 ? (item.startsWith("golden_") ? 0.5 : -1) : nivel + 1;
};
const melhor = (pilhas: readonly Pilha[], nota: (p: Pilha) => number) =>
	pilhas.reduce<Pilha | undefined>((m, p) => (nota(p) > 0 && (!m || nota(p) > nota(m)) ? p : m), undefined);

export const melhorArma = (pilhas: readonly Pilha[]) =>
	melhor(pilhas, (p) => (p.item.endsWith("_sword") ? forca(p.item) + 0.6 : p.item.endsWith("_axe") ? forca(p.item) : 0));
/** Assada, vale de duas a três vezes mais. */
export const eCrua = (item: string) => `cooked_${item}` in COMIDAS || item === "potato";
export const melhorComida = (pilhas: readonly Pilha[]) =>
	melhor(pilhas, (p) => (eCrua(p.item) ? 0 : COMIDAS[p.item] ?? 0)) ?? melhor(pilhas, (p) => COMIDAS[p.item] ?? 0);
export const pontosDeComida = (itens: ReadonlyMap<string, number>) =>
	[...itens].reduce((s, [i, n]) => s + (COMIDAS[i] ?? 0) * n, 0);

/** Põe a melhor ferramenta de cada tipo no seu lugar da barra. */
export async function arrumarBarra(ctx: Contexto): Promise<void> {
	const ferramenta = (sufixo: string) => (ps: readonly Pilha[]) => melhor(ps, (p) => (p.item.endsWith(sufixo) ? forca(p.item) : 0));
	const lugares: [number, (ps: readonly Pilha[]) => Pilha | undefined][] = [
		[BARRA.espada, melhorArma],
		[BARRA.picareta, ferramenta("_pickaxe")],
		[BARRA.machado, ferramenta("_axe")],
		[BARRA.pa, ferramenta("_shovel")],
		[BARRA.blocos, (ps) => melhor(ps, (p) => (BLOCOS_COMUNS.includes(p.item) ? p.quantidade : 0))],
		[BARRA.comida, melhorComida],
	];
	let pilhas = await ctx.corpo.inventario();
	for (const [espaco, escolher] of lugares) {
		const quero = escolher(pilhas);
		const atual = pilhas.find((p) => p.espaco === espaco);
		if (!quero || quero.espaco === espaco || atual?.item === quero.item) continue;
		// A mesma peça pode servir em dois lugares, como o machado de espada enquanto não há espada.
		if (quero.espaco <= BARRA.comida && quero.espaco < espaco) continue;
		await ctx.corpo.trocar(espaco, quero.espaco);
		await ctx.respirar(60);
		pilhas = await ctx.corpo.inventario();
	}
}

/** O navegador empilha o primeiro bloco comum que achar na barra: deixa lá só o que pode ser gasto. */
export async function separarAndaime(ctx: Contexto, item: string): Promise<void> {
	let pilhas = await ctx.corpo.inventario();
	const trocar = async (a: number, b: number) => {
		await ctx.corpo.trocar(a, b);
		await ctx.respirar(60);
		pilhas = await ctx.corpo.inventario();
	};
	const atual = pilhas.find((p) => p.espaco === BARRA.blocos);
	if (atual?.item !== item) {
		const [fonte] = pilhas.filter((p) => p.item === item).sort((a, b) => b.quantidade - a.quantidade);
		if (fonte) await trocar(BARRA.blocos, fonte.espaco);
	}
	for (let s = 0; s < 9; s++) {
		const p = pilhas.find((x) => x.espaco === s);
		if (!p || p.item === item || !BLOCOS_COMUNS.includes(p.item)) continue;
		const ocupados = new Map(pilhas.map((x) => [x.espaco, x.item]));
		const fora = Array.from({ length: 27 }, (_, i) => i + 9);
		const destino = fora.find((x) => !ocupados.has(x)) ?? fora.find((x) => !BLOCOS_COMUNS.includes(ocupados.get(x)!));
		if (destino !== undefined) await trocar(s, destino);
	}
}

/** Um espaço da barra que não se gasta ao quebrar: vazio ou com um item comum. */
export function espacoSemDesgaste(pilhas: readonly Pilha[]): number | undefined {
	const gasta = new Set(pilhas.filter((p) => p.resistencia !== undefined).map((p) => p.espaco));
	return [BARRA.blocos, 6, 7, 8, BARRA.comida, 3, 2, 1, 0].find((s) => !gasta.has(s));
}

/**
 * O espaço certo para quebrar um bloco. A ponte indica o mais rápido, mas em empate aponta o que já está na
 * mão: a picareta se gastaria em terra sem ganhar nada.
 */
export function espacoParaQuebrar(ctx: Pick<Contexto, "jogo">, pilhas: readonly Pilha[], bloco: { id: string; melhorEspaco?: number }): number | undefined {
	const indicado = pilhas.find((p) => p.espaco === bloco.melhorEspaco);
	if (indicado?.resistencia === undefined) return bloco.melhorEspaco;
	const classe = ctx.jogo.classeDe(bloco.id);
	return classe && indicado.item.endsWith(`_${classe}`) ? bloco.melhorEspaco : espacoSemDesgaste(pilhas) ?? bloco.melhorEspaco;
}

/** Deixa o item na mão e devolve o espaço usado. */
export async function segurar(ctx: Contexto, item: string): Promise<number> {
	const pilhas = await ctx.corpo.inventario();
	const naBarra = pilhas.find((p) => p.item === item && p.espaco < 9);
	if (naBarra) {
		await ctx.corpo.selecionar(naBarra.espaco);
		return naBarra.espaco;
	}
	const guardado = pilhas.find((p) => p.item === item);
	if (!guardado) throw new Falha(`não tenho ${item}`);
	const ocupados = new Set(pilhas.map((p) => p.espaco));
	const destino = [8, 7, 6].find((s) => !ocupados.has(s)) ?? 8;
	await ctx.corpo.trocar(destino, guardado.espaco);
	await ctx.respirar(80);
	await ctx.corpo.selecionar(destino);
	return destino;
}

/** Vira para o lado mais aberto: o que bate numa parede cai aos pés dele, e volta sozinho para a mochila. */
async function mirarNoAberto(ctx: Contexto): Promise<void> {
	const e = await ctx.corpo.estado();
	const [x, y, z] = [Math.floor(e.x), Math.floor(e.y + 0.01), Math.floor(e.z)];
	const lados = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dz]) => [1, 2, 3, 4].map((n) => ({ x: x + dx * n, y: y + 1, z: z + dz * n })));
	const fechado = new Set((await ctx.corpo.blocos(lados.flat())).filter((b) => b.altura > 0).map((b) => `${b.x},${b.z}`));
	const livre = (l: typeof lados[number]) => { const n = l.findIndex((p) => fechado.has(`${p.x},${p.z}`)); return n < 0 ? l.length : n; };
	const [melhor] = [...lados].sort((a, b) => livre(b) - livre(a));
	const longe = melhor![3]!;
	await ctx.corpo.olhar({ x: longe.x + 0.5, y: e.y + 1.6, z: longe.z + 0.5 });
}

/** Joga fora o que não serve quando o inventário está enchendo. */
export async function abrirEspaco(ctx: Contexto, livres = 4, poupar: readonly string[] = []): Promise<void> {
	let pilhas = await ctx.corpo.inventario();
	if (36 - pilhas.length >= livres) return;
	const total = contar(pilhas);
	const serve = (p: Pilha) => ctx.separado?.has(p.item) === true || poupar.includes(p.item);
	const sobra = pilhas.filter((p) => !serve(p) && (LIXO.includes(p.item) || aposentada(p, pilhas) || p.item.endsWith("_leaves") || (p.item.endsWith("_sapling") && (!ctx.memoria.guardado("bosque") || pilhas.find((q) => q.item === p.item) !== p))));
	// Uma pilha de sementes basta para qualquer plantação.
	sobra.push(...pilhas.filter((p) => p.item === "wheat_seeds").slice(1));
	for (const item of BLOCOS_COMUNS) {
		if (ctx.separado?.has(item) || poupar.includes(item)) continue;
		let excesso = (total.get(item) ?? 0) - 128;
		for (const p of pilhas.filter((x) => x.item === item && x.espaco !== BARRA.blocos)) {
			if (excesso < p.quantidade) break;
			if (!sobra.includes(p)) sobra.push(p);
			excesso -= p.quantidade;
		}
	}
	let mirou = false;
	const largar = async (lista: readonly Pilha[], ate: number) => {
		for (const p of lista) {
			if (36 - pilhas.length >= ate) return;
			if (!mirou) await mirarNoAberto(ctx);
			mirou = true;
			await ctx.corpo.largar(p.espaco);
			await ctx.respirar(60);
			pilhas = pilhas.filter((x) => x !== p);
		}
	};
	await largar(sobra, livres + 2);
	await largar(pilhas.filter((p) => QUASE_LIXO.includes(p.item) && !serve(p)), livres);
	// Cheia só de material de construção, nem uma bancada cabe: solta um monte repetido, de preferência do que a obra não usa.
	if (36 - pilhas.length >= Math.min(livres, 2)) return;
	const repetido = (p: Pilha) => pilhas.some((q) => q !== p && q.item === p.item);
	const [monte] = pilhas.filter((p) => (BLOCOS_COMUNS.includes(p.item) || /_(?:planks|log|stem|stairs|slab|fence)$/.test(p.item)) && (repetido(p) || !serve(p)) && p.espaco !== BARRA.blocos)
		.sort((a, b) => Number(serve(a)) - Number(serve(b)) || a.quantidade - b.quantidade);
	if (!monte) return;
	ctx.registrar(`mochila cheia de material: deixo ${monte.quantidade} ${monte.item}`);
	await largar([monte], 36);
}

export const tenho = async (ctx: Contexto) => contar(await ctx.corpo.inventario());
