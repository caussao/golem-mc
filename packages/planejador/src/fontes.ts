import type { Classe } from "./dados.ts";

/** De onde um item sai no mundo, sem fabricar. */
export interface Fonte {
	item: string;
	tipo: "bloco" | "mob";
	/** Blocos que soltam o item, ou mobs que o deixam cair. */
	de: readonly string[];
	/** Classe da ferramenta sem a qual o bloco não solta nada. */
	exige?: Classe;
	/** Segundos por item, já no local e com a ferramenta mais simples que serve. */
	segundos: number;
}

export const MADEIRAS = ["oak", "birch", "spruce", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak"] as const;

const bloco = (item: string, de: string[], segundos: number, exige?: Classe): Fonte =>
	({ item, tipo: "bloco", de, segundos, ...(exige ? { exige } : {}) });
const minerio = (item: string, nome: string, segundos: number) =>
	bloco(item, [`${nome}_ore`, `deepslate_${nome}_ore`], segundos, "pickaxe");
const mob = (item: string, de: string[], segundos: number): Fonte => ({ item, tipo: "mob", de, segundos });

export const FONTES: readonly Fonte[] = [
	...MADEIRAS.map((m) => bloco(`${m}_log`, [`${m}_log`], 4)),
	// As que crescem de uma muda só: é o que se planta num bosque.
	...["oak", "birch", "spruce", "jungle", "acacia", "cherry"].map((m) => bloco(`${m}_sapling`, [`${m}_leaves`], 9)),
	bloco("cobblestone", ["stone", "cobblestone"], 2, "pickaxe"),
	bloco("cobbled_deepslate", ["deepslate"], 4, "pickaxe"),
	bloco("andesite", ["andesite"], 2, "pickaxe"),
	bloco("dirt", ["dirt", "grass_block"], 1.2),
	bloco("sand", ["sand"], 1.2),
	bloco("sandstone", ["sandstone"], 2.5, "pickaxe"),
	bloco("gravel", ["gravel"], 1.3),
	bloco("clay_ball", ["clay"], 0.5),
	bloco("obsidian", ["obsidian"], 12, "pickaxe"),
	minerio("coal", "coal", 4),
	minerio("raw_copper", "copper", 2),
	minerio("raw_iron", "iron", 5),
	minerio("raw_gold", "gold", 8),
	minerio("redstone", "redstone", 3),
	minerio("lapis_lazuli", "lapis", 3),
	minerio("diamond", "diamond", 15),
	minerio("emerald", "emerald", 30),
	bloco("sugar_cane", ["sugar_cane"], 1),
	bloco("bamboo", ["bamboo"], 1),
	bloco("cactus", ["cactus"], 1),
	bloco("wheat_seeds", ["short_grass", "tall_grass", "fern", "large_fern"], 5),
	bloco("pumpkin", ["pumpkin"], 2),
	bloco("melon_slice", ["melon"], 1),
	bloco("sweet_berries", ["sweet_berry_bush"], 1),
	mob("beef", ["cow", "mooshroom"], 10),
	mob("leather", ["cow", "mooshroom"], 15),
	mob("porkchop", ["pig"], 10),
	mob("mutton", ["sheep"], 10),
	mob("chicken", ["chicken"], 12),
	mob("feather", ["chicken"], 15),
	mob("rabbit", ["rabbit"], 30),
	...["white", "black", "gray", "light_gray", "brown", "pink"].map((c) => mob(`${c}_wool`, ["sheep"], c === "white" ? 14 : 60)),
	mob("string", ["spider"], 40),
	mob("bone", ["skeleton"], 40),
];

/** Pontos de fome que cada comida recupera. Comida que faz mal fica de fora. */
export const COMIDAS: Readonly<Record<string, number>> = {
	cooked_beef: 8, cooked_porkchop: 8, cooked_mutton: 6, cooked_chicken: 6, cooked_salmon: 6, cooked_rabbit: 5,
	cooked_cod: 5, baked_potato: 5, bread: 5, golden_carrot: 6, pumpkin_pie: 8, apple: 4, carrot: 3, beef: 3,
	porkchop: 3, rabbit: 3, mutton: 2, melon_slice: 2, sweet_berries: 2, cookie: 2, salmon: 2, cod: 2, potato: 1,
};
