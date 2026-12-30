import { FONTES, MADEIRAS } from "./fontes.ts";

/**
 * De onde vem cada coisa que a vila gasta, quando perto de casa não há. A pergunta é sempre a mesma, e a resposta é a mais
 * barata que serve: baú, criação ou plantação própria, um lugar lembrado aqui perto, fabricar, trocar por outra parecida
 * e só então uma viagem. Quem viaja traz de uma vez tudo o que aquele bioma dá e a vila ainda vai gastar.
 */

/** Matas de verdade perto de 0,9; árvores soltas no campo, menos. */
const ARVORES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
	oak: { forest: 0.9, flower_forest: 0.85, wooded_badlands: 0.85, swamp: 0.8, dark_forest: 0.7, sparse_jungle: 0.6, windswept_forest: 0.6, savanna: 0.4, meadow: 0.2, plains: 0.35, sunflower_plains: 0.35, windswept_hills: 0.35 },
	birch: { birch_forest: 0.95, old_growth_birch_forest: 0.95, forest: 0.7, flower_forest: 0.6, dark_forest: 0.4 },
	spruce: { taiga: 0.95, old_growth_pine_taiga: 0.95, old_growth_spruce_taiga: 0.95, snowy_taiga: 0.95, grove: 0.9, windswept_forest: 0.8, windswept_hills: 0.35, snowy_plains: 0.3 },
	jungle: { jungle: 0.95, bamboo_jungle: 0.85, sparse_jungle: 0.85 },
	acacia: { savanna: 0.9, savanna_plateau: 0.9, windswept_savanna: 0.85 },
	dark_oak: { dark_forest: 0.95 }, pale_oak: { pale_garden: 0.95 }, cherry: { cherry_grove: 0.95 }, mangrove: { mangrove_swamp: 0.95 }, poplar: { dappled_forest: 0.95 },
};
const MESAS = ["badlands", "eroded_badlands", "wooded_badlands"];
const todos = (biomas: readonly string[], certeza: number) => Object.fromEntries(biomas.map((b) => [b, certeza]));
/** Areia, argila e cascalho de rio ficam quase sempre debaixo d'água: por isso o rio vale menos que a praia. */
const BLOCOS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
	sand: { desert: 0.98, beach: 0.95, snowy_beach: 0.9, river: 0.35 },
	sandstone: { desert: 0.9, beach: 0.6, snowy_beach: 0.5 },
	red_sand: { badlands: 0.95, eroded_badlands: 0.9, wooded_badlands: 0.6 },
	terracotta: todos(MESAS, 0.95),
	gravel: { windswept_gravelly_hills: 0.95, stony_shore: 0.4, river: 0.35 },
	clay: { river: 0.5, swamp: 0.5, mangrove_swamp: 0.4, frozen_river: 0.4 },
	cactus: { desert: 0.85, badlands: 0.6, eroded_badlands: 0.5, wooded_badlands: 0.4 },
	sugar_cane: { swamp: 0.5, river: 0.45, desert: 0.35, beach: 0.25 },
	bamboo: { bamboo_jungle: 0.95, jungle: 0.6 },
	melon: { jungle: 0.6, bamboo_jungle: 0.6, sparse_jungle: 0.35 },
	sweet_berry_bush: { taiga: 0.6, old_growth_pine_taiga: 0.6, old_growth_spruce_taiga: 0.6, snowy_taiga: 0.3 },
	snow_block: { snowy_plains: 0.9, snowy_slopes: 0.95, grove: 0.9, ice_spikes: 0.9 },
	packed_ice: { ice_spikes: 0.95, frozen_peaks: 0.8 },
	pumpkin: { plains: 0.4, forest: 0.4, taiga: 0.4, snowy_plains: 0.4 },
	mud: { mangrove_swamp: 0.95 }, mycelium: { mushroom_fields: 0.98 }, red_mushroom_block: { mushroom_fields: 0.8, dark_forest: 0.5 },
	hay_block: { village: 0.5 }, bell: { village: 0.8 }, villager: { village: 0.9 }, village: { village: 0.9 },
	crimson_stem: { crimson_forest: 0.95 }, warped_stem: { warped_forest: 0.95 }, soul_sand: { soul_sand_valley: 0.95 }, basalt: { basalt_deltas: 0.95 },
};
/** Onde nascem os quatro bichos de criação nesta versão, como o próprio jogo diz: todos nos mesmos biomas, e nenhum na planície nevada. */
const PASTOS = todos(["plains", "sunflower_plains", "forest", "flower_forest", "birch_forest", "old_growth_birch_forest", "dark_forest", "dappled_forest", "taiga", "snowy_taiga", "old_growth_pine_taiga", "old_growth_spruce_taiga",
	"savanna", "savanna_plateau", "windswept_savanna", "windswept_hills", "windswept_forest", "windswept_gravelly_hills", "swamp", "jungle", "sparse_jungle", "bamboo_jungle", ...MESAS], 0.6);
/** O bloco ou o bicho, e a certeza de o achar em cada bioma. É a única lista: o atlas usa esta. O que está aqui não é achado cavando em casa. */
export const CERTEZAS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
	...BLOCOS, ...Object.fromEntries(Object.entries(ARVORES).map(([m, onde]) => [`${m}_log`, onde])),
	sheep: { ...PASTOS, meadow: 0.27, cherry_grove: 0.27 }, cow: PASTOS, pig: { ...PASTOS, cherry_grove: 0.23 }, chicken: PASTOS,
};
/** A certeza que justifica ir até lá só por ele. Para árvore pede-se mais: no campo há uma ou outra solta. */
const COMUM = 0.35, MATA = 0.6;
const quebra = (item: string): readonly string[] => FONTES.find((f) => f.item === item)?.de ?? [item];
/** Onde vale procurar isto. Vazio: em qualquer lugar, ou debaixo da terra. Aceita o item, o bloco ou o bicho. */
export const biomasDe = (item: string): readonly string[] => [...new Set([item, ...quebra(item)].flatMap((b) => {
	const bloco = b.replace(/_leaves$/, "_log");
	return Object.entries(CERTEZAS[bloco] ?? {}).filter(([bioma, c]) => bioma !== "village" && c >= (bloco.endsWith("_log") ? MATA : COMUM)).sort((x, y) => y[1] - x[1]).map(([bioma]) => bioma);
}))];

/** A matéria que alguém busca no mundo, e quantas uma unidade gasta. O resto (madeira e pedra) o chefe já conta. */
const MATERIAS: Readonly<Record<string, readonly [string, number]>> = {
	glass: ["sand", 1], glass_pane: ["sand", 6 / 16], sandstone: ["sand", 4], flower_pot: ["clay_ball", 3], bricks: ["clay_ball", 4], hay_block: ["wheat", 9], bookshelf: ["leather", 3],
};
export function materiaDe(item: string): readonly [string, number] | undefined {
	return /^\w+_bed$/.test(item) ? ["white_wool", 3] : /_wool$/.test(item) ? ["white_wool", 1] : /_carpet$/.test(item) ? ["white_wool", 2 / 3] : MATERIAS[item];
}

/** O que cada campo da vila dá sem ninguém sair de casa. */
export type FarmPropria = "plantacao" | "bosque" | "mina" | "sheep" | "cow" | "pig" | "chicken";
const DAS_FARMS: Readonly<Record<FarmPropria, (item: string) => boolean>> = {
	plantacao: (i) => /^(?:wheat|bread|carrot|potato|beetroot)$/.test(i), bosque: (i) => /^(?:oak|birch|spruce|jungle|acacia|cherry)_(?:log|sapling)$/.test(i), mina: (i) => /^(?:cobblestone|coal|raw_\w+|andesite|cobbled_deepslate)$/.test(i),
	sheep: (i) => /_wool$|^mutton$/.test(i), cow: (i) => /^(?:beef|leather)$/.test(i), pig: (i) => i === "porkchop", chicken: (i) => /^(?:chicken|feather|egg)$/.test(i),
};

export interface OndeHa { item: string; /** O bloco, o bicho ou o bioma em que ele se fia. */ chave: string; x: number; z: number; /** Blocos até lá, de casa. */ longe: number }
export interface OQueSeSabe { baus: Readonly<Record<string, number>>; farms: readonly FarmPropria[]; lugares: readonly OndeHa[]; /** Quanto se gasta. */ precisa?: number }
export type Origem =
	| { como: "baus" } | { como: "farm"; farm: FarmPropria } | { como: "perto"; onde: OndeHa } | { como: "fabricar"; de: string }
	| { como: "trocar"; por: string } | { como: "viagem"; biomas: readonly string[]; onde?: OndeHa };

/** Até aqui uma busca comum chega sozinha; mais longe é viagem. */
export const PERTO_DE_CASA = 300;
const FABRICAM: Readonly<Record<string, string>> = { charcoal: "tronco no forno", stone: "pedregulho no forno", glass: "areia no forno", white_wool: "4 string" };

/** A primeira resposta que serve, da mais barata para a mais cara. */
export function deOnde(item: string, { baus, farms, lugares, precisa = 1 }: OQueSeSabe): Origem {
	if ((baus[item] ?? 0) >= precisa) return { como: "baus" };
	const farm = farms.find((f) => DAS_FARMS[f](item));
	if (farm) return { como: "farm", farm };
	const daqui = lugares.filter((l) => l.item === item).sort((a, b) => a.longe - b.longe), [onde] = daqui;
	if (onde && onde.longe <= PERTO_DE_CASA) return { como: "perto", onde };
	if (item === "white_wool" ? (baus.string ?? 0) >= 4 * precisa : FABRICAM[item]) return { como: "fabricar", de: FABRICAM[item]! };
	const outra = item.endsWith("_log") ? MADEIRAS.map((m) => `${m}_log`).find((l) => l !== item && ((baus[l] ?? 0) >= precisa || lugares.some((x) => x.item === l && x.longe <= PERTO_DE_CASA)))
		: item === "white_wool" ? Object.keys(baus).find((i) => i !== item && i.endsWith("_wool") && baus[i]! >= Math.min(3, precisa)) : undefined;
	if (outra) return { como: "trocar", por: outra };
	return { como: "viagem", biomas: biomasDe(item), ...(onde ? { onde } : {}) };
}

/** Quanto cabe trazer de uma viagem sem voltar com a mochila cheia só disso. */
const POR_ITEM = 64, CARGA = 3;
/** Quem vai buscar `item` traz também isto, que há nos mesmos biomas: um só em comum, entre muitos, seria outra viagem. Do que mais falta ao que menos. */
export function cargaDaViagem(item: string, falta: Readonly<Record<string, number>>): { item: string; quantidade: number }[] {
	const la = biomasDe(item), junto = (i: string) => { const b = biomasDe(i); return b.length > 0 && la.filter((x) => b.includes(x)).length >= la.length / 4 && la.length > 0; };
	return Object.entries(falta).filter(([i, n]) => i !== item && n >= 1 && junto(i)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, CARGA)
		.map(([i, n]) => ({ item: i, quantidade: Math.min(POR_ITEM, Math.ceil(n)) }));
}
