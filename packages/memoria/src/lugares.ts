import type { Tipo } from "./memoria.ts";

export const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

const FINAIS: readonly (readonly [RegExp, string])[] = [
	[/(oes|aes)$/, "ao"], [/ais$/, "al"], [/eis$/, "el"], [/ois$/, "ol"], [/uis$/, "ul"], [/is$/, "il"], [/ns$/, "m"], [/s$/, ""], [/e$/, ""],
];

/** Forma só para comparar nomes: sem acento, plural nem "de". "Barras de ferro" e "barra de ferro" dão o mesmo. */
export const radical = (nome: string) => semAcento(nome).split(/[^a-z0-9]+/).filter((p) => p && !/^d[eoa]s?$/.test(p))
	.map((p) => {
		// "Lápis-lazúli" e "gás" não são plural, mas passam pela mesma regra dos dois lados da comparação.
		let r = p;
		for (const [final, novo] of FINAIS) if (r.length > 2 && final.test(r)) {
			r = r.replace(final, novo);
			if (novo) break;
		}
		return r;
	}).join(" ");

/** Chave gravada na memória → nomes, com o preferido na frente. O que ele não sabe reconhecer no mundo não entra aqui. */
const TABELA: Partial<Record<Tipo, Readonly<Record<string, string>>>> = {
	construcao: { base: "base|casa|sua base|sua casa|toca|abrigo" },
	estrutura: {
		vila: "vila|aldeia|vilarejo|village",
		masmorra: "masmorra|calabouço|dungeon|monster_room",
		camara_de_desafio: "câmara de desafio|câmara de provação|trial_chambers|trial_chamber",
		portal_do_nether: "portal do nether|portal|nether_portal|ruined_portal",
		fortaleza: "fortaleza|fortaleza do end|stronghold",
	},
	recurso: {
		iron_ore: "ferro|minério de ferro", coal_ore: "carvão|minério de carvão", copper_ore: "cobre|minério de cobre",
		gold_ore: "ouro|minério de ouro", diamond_ore: "diamante|minério de diamante", redstone_ore: "redstone|minério de redstone",
		lapis_ore: "lápis-lazúli|lápis|minério de lápis-lazúli", emerald_ore: "esmeralda|minério de esmeralda",
		oak_log: "carvalho|madeira|árvore|tronco|madeira de carvalho", spruce_log: "abeto|pinheiro|madeira de abeto", birch_log: "bétula|madeira de bétula",
		jungle_log: "madeira da selva", acacia_log: "acácia|madeira de acácia", dark_oak_log: "carvalho escuro|madeira de carvalho escuro",
		mangrove_log: "madeira de mangue", cherry_log: "madeira de cerejeira", pale_oak_log: "carvalho pálido|madeira de carvalho pálido",
		poplar_log: "álamo|choupo|madeira de álamo",
		sugar_cane: "cana-de-açúcar|cana", pumpkin: "abóbora", melon: "melancia", sweet_berry_bush: "frutinha|baga doce|arbusto de bagas",
		bamboo: "bambu", clay: "argila",
	},
	bioma: {
		plains: "planície|campo", desert: "deserto", forest: "floresta|bosque|mata", birch_forest: "floresta de bétulas", dark_forest: "floresta escura|floresta negra",
		flower_forest: "floresta de flores|floresta florida", taiga: "taiga", snowy_plains: "planície nevada|campo de neve|neve", jungle: "selva",
		savanna: "savana", badlands: "terras áridas|ermo|mesa", swamp: "pântano|brejo", mangrove_swamp: "manguezal|mangue", beach: "praia", river: "rio",
		ocean: "oceano|mar", mushroom_fields: "ilha de cogumelos|campo de cogumelos", cherry_grove: "bosque de cerejeiras|cerejeira", meadow: "prado|campina",
		windswept_hills: "montanha|morro|colina|serra",
	},
	estacao: {
		bed: "cama", crafting_table: "bancada|mesa de trabalho", furnace: "fornalha|forno", blast_furnace: "alto forno", smoker: "defumador",
		smithing_table: "bancada de ferraria|mesa de ferraria", stonecutter: "cortador de pedra", anvil: "bigorna", enchanting_table: "mesa de encantamento",
	},
	bau: { chest: "baú", barrel: "barril" },
};

export interface LugarComum { tipo: Tipo; chave: string; nome: string }

const POR_NOME = new Map<string, LugarComum>();
for (const [tipo, lugares] of Object.entries(TABELA) as [Tipo, Record<string, string>][]) {
	for (const [chave, nomes] of Object.entries(lugares)) {
		const lista = nomes.split("|");
		for (const n of [chave, ...lista]) POR_NOME.set(radical(n), { tipo, chave, nome: lista[0]! });
	}
}

/** O que é o lugar chamado assim, em português ou pelo nome do jogo. */
export const lugarComum = (nome: string) => POR_NOME.get(radical(semAcento(nome).replace(/^(?:[ao]s?|uma?) (?=.)/, "")));

const MADEIRAS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar"].map((m) => `${m}_log`);
/** Quem pergunta pela floresta aceita qualquer uma. `log` é "madeira, de qualquer árvore". */
const FAMILIAS: Readonly<Record<string, readonly string[]>> = {
	log: MADEIRAS,
	forest: ["birch_forest", "old_growth_birch_forest", "dark_forest", "flower_forest", "pale_garden"],
	taiga: ["snowy_taiga", "old_growth_pine_taiga", "old_growth_spruce_taiga"],
	jungle: ["sparse_jungle", "bamboo_jungle"],
	plains: ["sunflower_plains"],
	snowy_plains: ["snowy_taiga", "ice_spikes", "snowy_slopes", "snowy_beach", "grove"],
	savanna: ["savanna_plateau", "windswept_savanna"],
	badlands: ["wooded_badlands", "eroded_badlands"],
	swamp: ["mangrove_swamp"],
	beach: ["snowy_beach", "stony_shore"],
	river: ["frozen_river"],
	ocean: ["deep_ocean", "cold_ocean", "deep_cold_ocean", "lukewarm_ocean", "deep_lukewarm_ocean", "warm_ocean", "frozen_ocean", "deep_frozen_ocean"],
	windswept_hills: ["windswept_gravelly_hills", "windswept_forest", "stony_peaks", "jagged_peaks", "frozen_peaks", "snowy_slopes"],
};

const MINERIOS: readonly (readonly string[])[] = [
	["iron_ore", "raw_iron", "iron_ingot"], ["coal_ore", "coal"], ["copper_ore", "raw_copper", "copper_ingot"], ["gold_ore", "raw_gold", "gold_ingot"],
	["diamond_ore", "diamond"], ["redstone_ore", "redstone"], ["lapis_ore", "lapis_lazuli"], ["emerald_ore", "emerald"],
];

/** O que procurar no chão (`blocos`) e dentro dos baús (`itens`) para achar isto. */
export function expandir(chave: string): { blocos: string[]; itens: string[] } {
	const minerio = MINERIOS.find((m) => m.includes(chave.replace(/^deepslate_/, "")));
	if (minerio) return { blocos: [minerio[0]!, `deepslate_${minerio[0]}`], itens: chave.endsWith("_ore") ? [chave, ...minerio] : [chave] };
	const familia = [chave, ...(FAMILIAS[chave] ?? [])];
	return { blocos: familia, itens: familia };
}
