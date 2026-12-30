import type { Pos } from "@golem/corpo";

/** O chão de uma coluna: o bloco mais alto que não é ar, planta nem árvore. */
export interface Chao { y: number; id: string }
/** Um buraco aberto no chão. `tampas`: onde vai um bloco, na altura do chão em volta. */
export interface Cova { colunas: (Pos & { tampa: number })[]; tampas: (Pos & { id: string })[] }

/** O que o mundo traz pronto: parede de casa, calçada e cerca não fazem cova. */
const NATURAL = /^(?:grass_block|(?:coarse_|rooted_)?dirt|podzol|mycelium|mud|moss_block|(?:smooth_)?stone|andesite|diorite|granite|tuff|calcite|deepslate|(?:red_)?sand(?:stone)?|gravel|clay|snow_block|\w*terracotta|\w+_ore)$/;
const PEDRA = /^(?:stone|andesite|diorite|granite|tuff|calcite|deepslate|\w+_ore)$/;
/** Não é chão: a coluna continua para baixo. */
const POR_CIMA = /^(?:air|cave_air|void_air|snow|leaf_litter|\w*torch|\w*(?:grass|fern|bush|flower|tulip|sapling|petals|mushroom|vine|vines)|dandelion|poppy|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|wildflowers|\w+_(?:leaves|log|wood))$/;
export const ehNatural = (id: string): boolean => NATURAL.test(id);
export const naoEChao = (id: string): boolean => POR_CIMA.test(id);

/** Mais raso que isto é só um degrau: monstro não cabe embaixo da tampa, e ele sai de lá andando. */
const FUNDA = 2;
/** De parede a parede. Mais larga, é barranco ou cratera, e quem resolve é a tocha. */
const VAO = 3;
/** Mais comprida, é vala do terreno. */
const MAIOR = 12;

/** Os buracos estreitos entre paredes naturais: a boca da escada que alguém cavou, o poço que ficou de um minério. */
export function acharCovas(area: { x: number; z: number; largura: number; fundo: number }, chaoEm: (x: number, z: number) => Chao | undefined): Cova[] {
	const parede = (x: number, z: number, dx: number, dz: number, acimaDe: number) => {
		for (let n = 1; n < VAO; n++) {
			const c = chaoEm(x + dx * n, z + dz * n);
			if (!c) return undefined;
			if (c.y >= acimaDe && ehNatural(c.id)) return { n, y: c.y, id: c.id };
		}
		return undefined;
	};
	const fundas = new Map<string, Pos & { tampa: number; id: string }>();
	for (let z = area.z; z < area.z + area.fundo; z++) for (let x = area.x; x < area.x + area.largura; x++) {
		const c = chaoEm(x, z);
		if (!c || !ehNatural(c.id)) continue;
		for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
			const [a, b] = [parede(x, z, dx, dz, c.y + FUNDA), parede(x, z, -dx, -dz, c.y + FUNDA)];
			if (!a || !b || a.n + b.n > VAO) continue;
			const baixa = a.y <= b.y ? a : b, antes = fundas.get(`${x},${z}`);
			if (!antes || baixa.y > antes.tampa) fundas.set(`${x},${z}`, { x, y: c.y, z, tampa: baixa.y, id: baixa.id });
		}
	}
	const covas: Cova[] = [], vistas = new Set<string>();
	for (const [k, primeira] of fundas) {
		if (vistas.has(k)) continue;
		vistas.add(k);
		const juntas = [primeira];
		for (const c of juntas) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			const v = `${c.x + dx},${c.z + dz}`, d = fundas.get(v);
			if (!d || vistas.has(v)) continue;
			vistas.add(v);
			juntas.push(d);
		}
		if (juntas.length <= MAIOR) covas.push({ colunas: juntas, tampas: juntas.map((c) => ({ x: c.x, y: c.tampa, z: c.z, id: PEDRA.test(c.id) ? "cobblestone" : "dirt" })) });
	}
	return covas;
}

/** Até onde o escuro de um túnel ainda é da boca dele. */
const DA_BOCA = 6;
/** Este ponto fica dentro da cova, ou no túnel que sai dela. */
export const eDaCova = (cova: Cova, p: Pos, chaoEm: (x: number, z: number) => Chao | undefined): boolean => cova.colunas.some((c) =>
	(p.x === c.x && p.z === c.z && p.y <= c.tampa) || (Math.max(Math.abs(p.x - c.x), Math.abs(p.z - c.z)) <= DA_BOCA && p.y < c.tampa && p.y < (chaoEm(p.x, p.z)?.y ?? -Infinity)));
