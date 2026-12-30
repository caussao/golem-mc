/** A cor de cada coisa vista de cima. Os nomes são os do jogo; a primeira regra que servir vale. */

const BIOMAS: readonly (readonly [RegExp, string])[] = [
	[/^frozen_(?:ocean|river)|^deep_frozen/, "#a9c6e8"], [/^warm_ocean/, "#3f9fc4"], [/ocean|river/, "#3e6fbf"],
	[/^mushroom/, "#8d7a8a"], [/beach|shore/, "#dccd95"], [/^desert/, "#dbc98f"], [/badlands/, "#c0653a"],
	[/^mangrove/, "#6f8b45"], [/swamp/, "#5d6f42"], [/^cherry/, "#e3a9c4"], [/^pale_garden/, "#a7ada0"],
	[/snow|frozen|ice|^grove$/, "#e6eef2"], [/jagged|stony|windswept/, "#8d938a"], [/^meadow/, "#86b85e"],
	[/^dark_forest/, "#3f6428"], [/old_growth_birch|^birch/, "#7aa653"], [/taiga|old_growth/, "#557f52"], [/jungle/, "#4c9a28"],
	[/^flower/, "#79b04c"], [/forest|poplar/, "#5d9440"], [/savanna/, "#a9a552"], [/plains/, "#83b453"],
	[/^crimson/, "#8c2b32"], [/^warped/, "#2c7d78"], [/^soul/, "#5d4a3c"], [/^basalt/, "#56545b"], [/nether|wastes/, "#723232"],
	[/end/, "#d9dba0"], [/dripstone/, "#86695a"], [/lush/, "#6d8f3a"], [/deep_dark/, "#1c3038"],
];
const BLOCOS: readonly (readonly [RegExp, string])[] = [
	[/^water|kelp|seagrass|bubble/, "#3e6fbf"], [/^lava|^magma/, "#e0661c"], [/ice$/, "#a9c6f0"], [/^snow|^powder_snow/, "#eef3f5"],
	[/red_sand/, "#bf6a35"], [/sand/, "#dccd95"], [/gravel/, "#8d8783"], [/clay/, "#9ea6b5"], [/terracotta/, "#a5603f"], [/^mud/, "#55494a"],
	[/grass_block|short_grass|fern|tall_grass/, "#7fae52"], [/podzol/, "#7a5a33"], [/mycelium/, "#8a7683"], [/moss/, "#62803a"], [/farmland|^dirt|coarse|rooted/, "#8f6a48"], [/path/, "#a58c52"],
	[/cherry_leaves|pink/, "#e6b0c9"], [/birch_leaves/, "#74984d"], [/spruce_leaves/, "#48704a"], [/pale_oak_leaves/, "#8d9488"], [/leaves|vine|azalea|bamboo|cactus|melon/, "#4c7c30"],
	[/pumpkin/, "#c9791f"], [/netherrack/, "#723232"], [/end_stone/, "#d9dba0"], [/deepslate|basalt|blackstone/, "#56565b"],
	[/_log|planks|wood|fence|chest|crafting|composter|_door|slab|stairs/, "#9a7646"], [/diorite|calcite|quartz/, "#cfcfca"], [/granite/, "#96705e"],
	[/stone|andesite|cobble|tuff|ore|brick|furnace/, "#8a8b87"], [/wheat|hay/, "#cfae45"],
];
const PADRAO = "#7b8a72";

const achar = (id: string, tabela: typeof BIOMAS) => tabela.find(([r]) => r.test(id))?.[1];
export const corDoBioma = (id: string): string => achar(id, BIOMAS) ?? PADRAO;
export const corDoBloco = (id: string): string => achar(id, BLOCOS) ?? PADRAO;
