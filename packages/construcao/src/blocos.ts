import type { Estado } from "./contrato.ts";
import { lerEstado } from "./estados.ts";

/** O que o projeto precisa saber dos blocos do jogo: quais existem e que forma têm. */

export const MADEIRAS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar", "bamboo", "crimson", "warped"] as const;
const CORES = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
/** Pedras com escada e laje. */
const PEDRAS = `andesite blackstone brick calcite cinnabar cinnabar_brick cobbled_deepslate cobblestone dark_prismarine deepslate_brick deepslate_tile diorite end_stone_brick
granite mossy_cobblestone mossy_stone_brick mud_brick nether_brick polished_andesite polished_blackstone polished_blackstone_brick polished_calcite polished_calcite_brick polished_cinnabar
polished_deepslate polished_diorite polished_granite polished_sulfur polished_tuff prismarine prismarine_brick purpur quartz red_nether_brick red_sandstone resin_brick sandstone
smooth_quartz smooth_red_sandstone smooth_sandstone snow_brick stone stone_brick sulfur sulfur_brick tuff tuff_brick cut_copper bamboo_mosaic`.split(/\s+/);
const SEM_MURO = new Set("dark_prismarine polished_andesite polished_diorite polished_granite prismarine_brick purpur quartz smooth_quartz smooth_red_sandstone smooth_sandstone stone cut_copper bamboo_mosaic".split(" "));
const AVULSOS = `amethyst_block anvil barrel basalt bell blast_furnace bone_block bookshelf bricks calcite_pillar campfire candle carved_pumpkin cartography_table cauldron chest chiseled_bookshelf
chiseled_deepslate chiseled_nether_bricks chiseled_polished_blackstone chiseled_quartz_block chiseled_red_sandstone chiseled_sandstone chiseled_stone_bricks chiseled_tuff chiseled_tuff_bricks clay coal_block coarse_dirt
composter copper_bars copper_block copper_bulb copper_chain copper_door copper_grate copper_lantern copper_torch copper_trapdoor copper_wall_torch cracked_deepslate_bricks cracked_stone_bricks crafting_table cut_red_sandstone
cut_red_sandstone_slab cut_sandstone cut_sandstone_slab deepslate deepslate_bricks deepslate_tiles diamond_block dirt dripstone_block emerald_block enchanting_table end_rod end_stone end_stone_bricks ender_chest
fern fletching_table flower_pot furnace glass glass_pane glowstone gold_block grass_block gravel grindstone hay_block honeycomb_block iron_bars iron_block iron_chain iron_door iron_trapdoor jack_o_lantern jukebox ladder lantern
lapis_block lectern lever lightning_rod loom melon moss_block moss_carpet mossy_stone_bricks mud mud_bricks nether_bricks nether_brick_fence netherrack note_block obsidian ochre_froglight packed_ice packed_mud
pearlescent_froglight podzol polished_basalt polished_blackstone_bricks polished_calcite_bricks pumpkin purpur_block purpur_pillar prismarine_bricks quartz_block quartz_bricks quartz_pillar raw_copper_block raw_gold_block
raw_iron_block red_nether_bricks red_sand redstone_block redstone_lamp redstone_torch redstone_wall_torch resin_block resin_bricks rooted_dirt sand sea_lantern shroomlight smithing_table smoker smooth_basalt smooth_stone smooth_stone_slab
snow snow_block snow_bricks soul_campfire soul_lantern soul_sand soul_soil soul_torch soul_wall_torch stone_bricks stone_button stone_pressure_plate stonecutter sulfur_bricks target terracotta tinted_glass torch trapped_chest
tuff_bricks verdant_froglight vine wall_torch cinnabar_bricks azalea flowering_azalea azalea_leaves flowering_azalea_leaves dandelion poppy blue_orchid allium azure_bluet red_tulip orange_tulip white_tulip pink_tulip
oxeye_daisy cornflower lily_of_the_valley short_grass bamboo bamboo_block bamboo_mosaic hyphae mushroom_stem water`.split(/\s+/);

export const tora = (madeira: string): string => madeira === "bamboo" ? "bamboo_block" : madeira === "crimson" || madeira === "warped" ? `${madeira}_stem` : `${madeira}_log`;

const BLOCOS = new Set<string>(AVULSOS);
for (const m of MADEIRAS) {
	for (const s of ["planks", "stairs", "slab", "fence", "fence_gate", "door", "trapdoor", "button", "pressure_plate", "sign", "wall_sign", "hanging_sign", "wall_hanging_sign", "shelf"]) BLOCOS.add(`${m}_${s}`);
	BLOCOS.add(tora(m)).add(`stripped_${tora(m)}`);
	if (m === "bamboo") continue;
	const casca = tora(m).replace(/_log$/, "_wood").replace(/_stem$/, "_hyphae");
	BLOCOS.add(casca).add(`stripped_${casca}`);
	if (casca.endsWith("_wood")) BLOCOS.add(m === "poplar" ? "red_poplar_leaves" : `${m}_leaves`);
}
for (const c of CORES) {
	for (const s of ["wool", "wool_stairs", "wool_slab", "carpet", "bed", "concrete", "concrete_stairs", "concrete_slab", "concrete_powder", "terracotta", "glazed_terracotta", "stained_glass", "stained_glass_pane", "candle", "banner", "wall_banner", "shulker_box"]) BLOCOS.add(`${c}_${s}`);
}
for (const p of PEDRAS) {
	BLOCOS.add(`${p}_stairs`).add(`${p}_slab`);
	if (!SEM_MURO.has(p)) BLOCOS.add(`${p}_wall`);
	if (!/_brick$|^brick$|_tile$|^quartz$|^purpur$/.test(p)) BLOCOS.add(p);
}
BLOCOS.delete("hyphae");

export const existe = (id: string): boolean => BLOCOS.has(id);
export const blocosConhecidos = (): readonly string[] => [...BLOCOS];

/** O mesmo material em bloco inteiro, escada, laje e muro. Aceita qualquer um deles, ou a tora. */
export function familia(id: string): { cheio: string; escada?: string; laje?: string; muro?: string } {
	const madeira = MADEIRAS.find((m) => id === tora(m) || id === `${m}_wood` || id === `${m}_planks` || id === `${m}_stairs` || id === `${m}_slab`);
	if (madeira) return { cheio: `${madeira}_planks`, escada: `${madeira}_stairs`, laje: `${madeira}_slab` };
	const raiz = id.replace(/_(stairs|slab|wall|block)$/, "").replace(/(brick|tile)s$/, "$1");
	const cheio = [raiz, `${raiz}s`, `${raiz}_block`].find((x) => BLOCOS.has(x)) ?? id;
	const ter = (x: string) => BLOCOS.has(x) ? x : undefined;
	return { cheio, escada: ter(`${raiz}_stairs`), laje: ter(`${raiz}_slab`), muro: ter(`${raiz}_wall`) };
}

export type Forma =
	/** Não segura ninguém nem tapa buraco: ar, tocha, flor, tapete. */
	| "nada"
	| "mao" | "porta" | "portao"
	/** Meio bloco na parte de baixo, ou na de cima. */
	| "baixa" | "alta"
	| "escada" | "escada-virada"
	/** Mais alto que um pulo: cerca e muro. */
	| "cerca"
	/** Ocupa a célula sem servir de chão: vidraça, cama, baú. */
	| "parcial"
	| "cheio";

const SEM_CORPO = /^(air|cave_air|void_air|light|structure_void|water|lava|fire|soul_fire|bubble_column|nether_portal|cobweb|frogspawn|short_dry_grass|tall_dry_grass|cactus_flower|open_eyeblossom|closed_eyeblossom|torchflower_crop|pitcher_crop|pitcher_plant|small_dripleaf|item_frame|glow_item_frame|vine|glow_lichen|sculk_vein|resin_clump|snow|redstone_wire|tripwire|tripwire_hook|lever|repeater|comparator|wheat|carrots|potatoes|beetroots|sugar_cane|kelp|kelp_plant|bamboo_sapling|nether_wart|short_grass|tall_grass|fern|large_fern|dead_bush|bush|firefly_bush|seagrass|tall_seagrass|dandelion|golden_dandelion|poppy|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower|sunflower|lilac|rose_bush|peony|pink_petals|wildflowers|leaf_litter|sweet_berry_bush|brown_mushroom|red_mushroom|crimson_roots|warped_roots|nether_sprouts|crimson_fungus|warped_fungus|hanging_roots|pale_hanging_moss|spore_blossom)$|(^|_)torch$|_carpet$|(^|_)sign$|_banner$|(^|_)rail$|_button$|_pressure_plate$|_sapling$|_tulip$|_vines(_plant)?$|_wall_fan$|_coral$|_coral_fan$|_stem$(?<!mushroom_stem|crimson_stem|warped_stem)/;
const PARCIAL = /(^|_)(pane|bars|bed|chest|chain|(?<!sea_|jack_o_)lantern|candle|cake|anvil|cauldron|shelf|head|skull|pot|campfire|cactus|egg)$|^(potted_.*|brewing_stand|enchanting_table|grindstone|stonecutter|lectern|bell|composter|hopper|conduit|end_rod|lightning_rod|scaffolding|bamboo|flower_pot|daylight_detector|sea_pickle|chorus_plant|azalea|flowering_azalea|decorated_pot|dirt_path|farmland|soul_sand|honey_block|heavy_core|turtle_egg)$/;

export function formaDe(estado: Estado): Forma {
	const { id, props } = lerEstado(estado);
	if (id === "ladder" || id === "scaffolding") return "mao";
	if (id.endsWith("_door")) return id === "iron_door" ? "parcial" : "porta";
	if (id.endsWith("_fence_gate")) return "portao";
	if (id.endsWith("_trapdoor")) return "parcial";
	if (id.endsWith("_slab")) return props.type === "double" ? "cheio" : props.type === "top" ? "alta" : "baixa";
	if (id.endsWith("_stairs")) return props.half === "top" ? "escada-virada" : "escada";
	if (id.endsWith("_fence") || id.endsWith("_wall")) return "cerca";
	if (SEM_CORPO.test(id)) return "nada";
	return PARCIAL.test(id) ? "parcial" : "cheio";
}

/** A face de cima segura tocha, porta e gente, e também deixa nascer monstro. */
export const chaoFirme = (f: Forma): boolean => f === "cheio" || f === "alta" || f === "escada-virada";
/** Vidro e folha são inteiros, mas a luz passa. */
export const deixaLuz = (estado: Estado, f: Forma): boolean =>
	f === "nada" || f === "mao" || f === "porta" || f === "portao" || f === "cerca" || f === "parcial" || /glass$|_leaves$|^(ice|slime_block|honey_block)$|_grate$/.test(lerEstado(estado).id) && !estado.startsWith("tinted");

/** Clicar neles abre um menu ou muda algo, em vez de apoiar outro bloco. */
export const ABRE_AO_CLICAR = /_door$|_bed$|_trapdoor$|_fence_gate$|(^|_)chest$|_shulker_box$|_sign$|_button$|_shelf$|(^|_)anvil$|^(crafting_table|furnace|blast_furnace|smoker|barrel|lever|note_block|jukebox|enchanting_table|brewing_stand|grindstone|stonecutter|loom|cartography_table|smithing_table|beacon|dispenser|dropper|hopper|crafter|repeater|comparator|daylight_detector|bell|lectern|composter|cauldron|cake|respawn_anchor|chiseled_bookshelf|decorated_pot|flower_pot)$/;

const LUZES: Readonly<Record<string, number>> = {
	torch: 14, wall_torch: 14, copper_torch: 14, copper_wall_torch: 14, end_rod: 14, soul_torch: 10, soul_wall_torch: 10, soul_lantern: 10, soul_campfire: 10,
	redstone_torch: 7, redstone_wall_torch: 7, enchanting_table: 7, ender_chest: 7, glow_lichen: 7, magma_block: 3, crying_obsidian: 10, lava: 15, fire: 15, campfire: 15,
	glowstone: 15, sea_lantern: 15, shroomlight: 15, jack_o_lantern: 15, beacon: 15, conduit: 15, lantern: 15, copper_lantern: 15,
	ochre_froglight: 15, verdant_froglight: 15, pearlescent_froglight: 15,
};
export function luzDe(estado: Estado): number {
	const { id, props } = lerEstado(estado);
	if (props.lit === "false") return 0;
	return LUZES[id.replace(/^(waxed_)?(exposed_|weathered_|oxidized_)?(?=copper_lantern$)/, "")] ?? 0;
}

export const CAI = /^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|dragon_egg|anvil|chipped_anvil|damaged_anvil)$|_concrete_powder$/;
export const FORA_DA_SOBREVIVENCIA = /^(bedrock|barrier|light|structure_void|structure_block|jigsaw|test_block|test_instance_block|(chain_|repeating_)?command_block|end_portal(_frame)?|end_gateway|nether_portal|spawner|trial_spawner|vault|reinforced_deepslate|moving_piston|piston_head|budding_amethyst|petrified_oak_slab|player_(wall_)?head|frosted_ice|farmland|dirt_path|infested_.*|suspicious_(sand|gravel)|chorus_plant)$/;
