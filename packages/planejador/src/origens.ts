import { FONTES, MADEIRAS } from "./fontes.ts";

/**
 * De onde vem cada coisa que a vila gasta, quando perto de casa não há. A pergunta é sempre a mesma, e a resposta é a mais
 * barata que serve: baú, criação ou plantação própria, um lugar lembrado aqui perto, fabricar, trocar por outra parecida
 * e só então uma viagem. Quem viaja traz de uma vez tudo o que aquele bioma dá e a vila ainda vai gastar.
 */
const MATAS: Readonly<Record<(typeof MADEIRAS)[number], readonly string[]>> = {
	cherry: ["cherry_grove"], birch: ["birch_forest", "old_growth_birch_forest", "forest"], oak: ["forest", "flower_forest", "wooded_badlands"],
	spruce: ["taiga", "snowy_taiga", "old_growth_pine_taiga", "old_growth_spruce_taiga", "grove", "windswept_forest"],
	jungle: ["jungle", "sparse_jungle", "bamboo_jungle"], acacia: ["savanna", "savanna_plateau", "windswept_savanna"],
	dark_oak: ["dark_forest"], pale_oak: ["pale_garden"], mangrove: ["mangrove_swamp"],
};
const PASTOS = ["plains", "sunflower_plains", "meadow", "savanna", "forest", "taiga", "snowy_plains"];
/** O bloco ou o bicho, e os biomas em que é comum. O que está aqui não é achado cavando em casa. */
const HABITATS: Readonly<Record<string, readonly string[]>> = {
	...Object.fromEntries(MADEIRAS.flatMap((m) => [[`${m}_log`, MATAS[m]], [`${m}_leaves`, MATAS[m]]])),
	sand: ["beach", "snowy_beach", "desert", "river"], gravel: ["river", "stony_shore", "windswept_gravelly_hills"], clay: ["river", "swamp", "mangrove_swamp"],
	sandstone: ["desert", "beach"], red_sand: ["badlands", "eroded_badlands"], cactus: ["desert", "badlands"], sugar_cane: ["river", "swamp", "desert", "beach"],
	bamboo: ["bamboo_jungle", "jungle"], melon: ["jungle", "sparse_jungle"], pumpkin: ["plains", "forest", "taiga", "snowy_plains"], sweet_berry_bush: ["taiga", "old_growth_pine_taiga", "old_growth_spruce_taiga"],
	sheep: PASTOS, cow: PASTOS, chicken: PASTOS, pig: PASTOS,
};
const quebra = (item: string): readonly string[] => FONTES.find((f) => f.item === item)?.de ?? [item];
/** Onde vale procurar isto. Vazio: em qualquer lugar, ou debaixo da terra. Aceita o item, o bloco ou o bicho. */
export const biomasDe = (item: string): readonly string[] => [...new Set([item, ...quebra(item)].flatMap((b) => HABITATS[b] ?? []))];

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
/** Quem vai buscar `item` traz também isto, que há nos mesmos biomas. Do que mais falta ao que menos. */
export function cargaDaViagem(item: string, falta: Readonly<Record<string, number>>): { item: string; quantidade: number }[] {
	const la = new Set(biomasDe(item));
	return Object.entries(falta).filter(([i, n]) => i !== item && n >= 1 && biomasDe(i).some((b) => la.has(b))).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, CARGA)
		.map(([i, n]) => ({ item: i, quantidade: Math.min(POR_ITEM, Math.ceil(n)) }));
}
