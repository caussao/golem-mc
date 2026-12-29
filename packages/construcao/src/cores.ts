export type Cor = readonly [r: number, g: number, b: number];
/** Desenho miúdo da face: só escurece ou clareia a cor, para tábua não parecer concreto. */
export type Trama = "liso" | "tabuas" | "tronco" | "tijolos" | "blocao" | "pedregulho" | "folhas" | "la";
export interface Material {
	cor: Cor;
	/** Cor da face de cima (em tronco, a das pontas), quando é outra. */
	topo?: Cor;
	trama: Trama;
	/** De 0 a 1; ausente é opaco. */
	alfa?: number;
	/** Brilha: não recebe sombra. */
	luz?: boolean;
}

export const misturar = (a: Cor, b: Cor, quanto: number): Cor =>
	[a[0] + (b[0] - a[0]) * quanto, a[1] + (b[1] - a[1]) * quanto, a[2] + (b[2] - a[2]) * quanto];
export const clarear = (c: Cor, vezes: number): Cor =>
	[Math.min(255, c[0] * vezes), Math.min(255, c[1] * vezes), Math.min(255, c[2] * vezes)];

const TINTAS: Readonly<Record<string, Cor>> = {
	white: [232, 234, 234], light_gray: [150, 150, 144], gray: [74, 78, 84], black: [30, 31, 36],
	brown: [112, 72, 42], red: [164, 42, 38], orange: [232, 116, 24], yellow: [244, 196, 48],
	lime: [116, 184, 32], green: [82, 106, 36], cyan: [26, 134, 142], light_blue: [66, 166, 212],
	blue: [50, 56, 152], purple: [116, 42, 162], magenta: [180, 64, 172], pink: [232, 142, 172],
};

/** Tábua e casca de cada espécie. */
const MADEIRAS: Readonly<Record<string, readonly [tabua: Cor, casca: Cor]>> = {
	oak: [[178, 144, 90], [106, 84, 52]],
	spruce: [[122, 90, 54], [68, 46, 27]],
	birch: [[204, 186, 132], [216, 214, 206]],
	jungle: [[166, 120, 86], [92, 74, 34]],
	acacia: [[176, 96, 54], [106, 100, 92]],
	dark_oak: [[78, 53, 30], [62, 48, 30]],
	mangrove: [[124, 56, 52], [88, 72, 46]],
	cherry: [[230, 182, 174], [62, 40, 52]],
	pale_oak: [[230, 220, 214], [96, 86, 82]],
	crimson: [[110, 54, 76], [98, 32, 38]],
	warped: [[48, 112, 108], [62, 66, 86]],
	bamboo: [[200, 178, 88], [134, 148, 62]],
};
export const ESPECIES: readonly string[] = Object.keys(MADEIRAS);

const FOLHAS: Readonly<Record<string, Cor>> = {
	oak: [84, 128, 48], spruce: [66, 100, 66], birch: [112, 142, 72], jungle: [66, 136, 38], acacia: [104, 134, 46],
	dark_oak: [72, 112, 40], mangrove: [88, 134, 44], cherry: [236, 176, 206], pale_oak: [142, 150, 134], azalea: [98, 124, 50],
};

const liso = (cor: Cor, resto: Partial<Material> = {}): Material => ({ cor, trama: "liso", ...resto });
const com = (trama: Trama, cor: Cor, topo?: Cor): Material => (topo ? { cor, topo, trama } : { cor, trama });
const LUZ: Cor = [255, 206, 104];
const LUZ_AZUL: Cor = [120, 226, 232];
const TERRACOTA: Cor = [154, 96, 70];
const VIDRO: Cor = [150, 206, 234];

/** A primeira regra que casa com o id vale: as mais específicas vêm antes. */
const REGRAS: readonly (readonly [RegExp, Material])[] = [
	[/^(gramado|grass_block)$/, liso([134, 98, 66], { topo: [112, 160, 72] })],
	[/^tinted_glass$/, liso([62, 54, 70], { alfa: 0.75 })],
	[/^glass(_pane)?$/, liso(VIDRO, { alfa: 0.45 })],
	[/^water$/, liso([58, 104, 200], { alfa: 0.6 })],
	[/^(packed_ice|blue_ice)$/, liso([138, 178, 240])],
	[/^(ice|frosted_ice)$/, liso([150, 188, 246], { alfa: 0.7 })],
	[/^(slime_block|honey_block)$/, liso([150, 190, 90], { alfa: 0.75 })],
	[/^(lava|fire|magma_block)$/, liso([232, 110, 30], { luz: true })],
	[/^soul_fire$/, liso(LUZ_AZUL, { luz: true })],
	[/^soul_(wall_)?(torch|lantern)$/, liso(LUZ_AZUL, { luz: true })],
	[/^copper_(wall_)?torch$/, liso([140, 232, 150], { luz: true })],
	[/^redstone_(wall_)?torch$/, liso([240, 60, 40], { luz: true })],
	[/^sea_lantern$/, liso([206, 226, 218], { luz: true })],
	[/^jack_o_lantern$/, liso([240, 150, 44], { luz: true })],
	[/(torch|lantern|glowstone|shroomlight|froglight|end_rod)$/, liso(LUZ, { luz: true })],
	[/^redstone_lamp$/, liso([150, 92, 54])],
	[/^(furnace|smoker|blast_furnace|dispenser|dropper|observer|stonecutter)$/, com("pedregulho", [122, 122, 122])],
	[/^crafting_table$/, com("tabuas", [150, 108, 66], [190, 140, 84])],
	[/^(fletching_table|cartography_table)$/, com("tabuas", [178, 150, 104])],
	[/^smithing_table$/, liso([74, 50, 40], { topo: [70, 72, 80] })],
	[/^(chest|trapped_chest)$/, com("tabuas", [170, 118, 48])],
	[/^ender_chest$/, liso([38, 56, 60])],
	[/^(barrel|loom|composter|beehive|bee_nest)$/, com("tabuas", [140, 102, 60])],
	[/^(bookshelf|chiseled_bookshelf|lectern)$/, com("tabuas", [178, 144, 90])],
	[/^ladder$/, liso([166, 130, 78])],
	[/^scaffolding$/, liso([206, 174, 92])],
	[/campfire$/, liso([92, 66, 40])],
	[/^(flower_pot|decorated_pot|potted_.+)$/, liso([148, 82, 60])],
	[/^enchanting_table$/, liso([44, 36, 52], { topo: [160, 46, 48] })],
	[/^bell$/, liso([244, 202, 70])],
	[/^cake$/, liso([236, 228, 220])],
	[/^(cactus|sugar_cane|bamboo|kelp|kelp_plant|lily_pad)$/, liso([92, 144, 52])],
	[/^hay_block$/, liso([190, 156, 34], { topo: [176, 144, 32] })],
	[/^melon$/, liso([116, 148, 34])],
	[/pumpkin$/, liso([206, 124, 32])],
	[/^dried_kelp_block$/, liso([56, 62, 42])],
	[/^(brown_)?mushroom(_block)?$/, liso([150, 112, 82])],
	[/^red_mushroom/, liso([200, 48, 44])],
	[/^mushroom_stem$/, liso([204, 198, 188])],
	[/sponge$/, com("pedregulho", [196, 192, 74])],
	[/^bone_block$/, liso([222, 218, 198])],
	[/^(dirt_path)$/, liso([134, 98, 66], { topo: [158, 132, 74] })],
	[/^farmland$/, liso([134, 98, 66], { topo: [92, 60, 34] })],
	[/^mycelium$/, liso([134, 98, 66], { topo: [118, 104, 110] })],
	[/^podzol$/, liso([134, 98, 66], { topo: [98, 68, 28] })],
	[/^(coarse_|rooted_)?dirt$/, com("la", [134, 98, 66])],
	[/^(muddy_mangrove_roots|mud|packed_mud)$/, liso([98, 82, 72])],
	[/^mud_brick/, com("tijolos", [138, 106, 80])],
	[/^clay$/, liso([160, 166, 180])],
	[/^gravel$/, com("la", [132, 128, 126])],
	[/^snow|^powder_snow$/, liso([246, 250, 252])],
	[/moss_(block|carpet)$/, com("la", [90, 112, 46])],
	[/^red_sand$/, com("la", [192, 104, 36])],
	[/^(suspicious_)?sand$/, com("la", [220, 208, 164])],
	[/red_sandstone/, liso([188, 102, 34])],
	[/sandstone/, liso([218, 204, 156])],
	[/^terracotta$/, liso(TERRACOTA)],
	[/red_nether_brick/, com("tijolos", [84, 16, 20])],
	[/nether_brick/, com("tijolos", [58, 30, 36])],
	[/^netherrack$/, com("la", [108, 46, 46])],
	[/nether_wart_block$/, com("la", [122, 14, 12])],
	[/warped_wart_block$/, com("la", [26, 124, 122])],
	[/end_stone_brick/, com("blocao", [220, 226, 166])],
	[/^end_stone$/, com("la", [222, 224, 164])],
	[/polished_blackstone_brick/, com("blocao", [56, 50, 58])],
	[/blackstone/, com("pedregulho", [50, 44, 50])],
	[/deepslate_(brick|tile)/, com("blocao", [76, 76, 80])],
	[/deepslate/, com("pedregulho", [86, 86, 90])],
	[/tuff_brick/, com("blocao", [106, 112, 102])],
	[/tuff/, liso([112, 116, 106])],
	[/mossy_(stone_brick|cobblestone)/, com("blocao", [116, 126, 98])],
	[/stone_brick/, com("blocao", [128, 128, 128])],
	[/cobblestone/, com("pedregulho", [130, 130, 130])],
	[/resin_brick/, com("tijolos", [216, 94, 28])],
	[/^resin/, liso([224, 104, 24])],
	[/^brick(s|_)/, com("tijolos", [156, 88, 74])],
	[/^smooth_stone/, liso([164, 164, 164])],
	[/diorite/, com("la", [196, 196, 198])],
	[/andesite/, com("la", [138, 140, 138])],
	[/granite/, com("la", [156, 108, 90])],
	[/calcite/, liso([224, 226, 220])],
	[/dripstone/, liso([136, 110, 94])],
	[/basalt/, com("tronco", [84, 84, 90], [104, 104, 110])],
	[/^quartz_pillar$/, com("tronco", [236, 230, 222], [236, 230, 222])],
	[/^quartz_bricks$/, com("blocao", [234, 228, 220])],
	[/quartz_ore$/, com("pedregulho", [120, 60, 56])],
	[/quartz/, liso([238, 232, 224])],
	[/purpur/, com("blocao", [172, 126, 172])],
	[/dark_prismarine/, com("blocao", [54, 94, 80])],
	[/prismarine/, com("blocao", [102, 164, 152])],
	[/crying_obsidian|^obsidian$|respawn_anchor/, liso([24, 18, 36])],
	[/amethyst/, liso([138, 100, 194])],
	[/^(iron_(bars|chain|door|trapdoor)|chain|cauldron|hopper|lava_cauldron|water_cauldron)$/, liso([96, 98, 104])],
	[/anvil$/, liso([72, 72, 76])],
	[/^(grindstone|brewing_stand|lightning_rod|heavy_core)$/, liso([140, 138, 134])],
	[/^(iron_block|heavy_weighted_pressure_plate)$/, liso([220, 220, 220])],
	[/^(gold_block|light_weighted_pressure_plate)$/, liso([246, 208, 62])],
	[/^raw_gold/, liso([222, 170, 48])],
	[/^raw_iron/, liso([168, 136, 108])],
	[/^diamond_block$/, liso([100, 236, 228])],
	[/^emerald_block$/, liso([44, 204, 88])],
	[/^lapis_block$/, liso([32, 68, 142])],
	[/^redstone_(block|wire)$/, liso([176, 26, 10])],
	[/^coal_block$/, liso([20, 20, 20])],
	[/^netherite_block$/, liso([68, 62, 64])],
	[/oxidized.*copper|oxidized_.*lightning/, liso([82, 162, 132])],
	[/weathered.*copper/, liso([108, 154, 110])],
	[/exposed.*copper/, liso([162, 126, 104])],
	[/copper/, liso([194, 108, 80])],
	[/_ore$/, com("pedregulho", [126, 126, 126])],
	[/^(bedrock)$/, com("pedregulho", [84, 84, 84])],
	[/^(short_grass|tall_grass|fern|large_fern|vine|cave_vines.*|.*_sapling|.*_propagule|bush|leaf_litter|big_dripleaf|small_dripleaf|spore_blossom|twisting_vines.*|weeping_vines.*)$/, liso([94, 144, 56])],
	[/^(wheat|dead_bush|short_dry_grass|tall_dry_grass)$/, liso([204, 178, 82])],
	[/^(carrots|potatoes|beetroots|melon_stem|pumpkin_stem|sweet_berry_bush)$/, liso([84, 144, 48])],
	[/^(dandelion|sunflower|golden_dandelion|wildflowers)$/, liso([248, 212, 56])],
	[/^(poppy|red_tulip|rose_bush|crimson_fungus|crimson_roots|nether_wart)$/, liso([206, 46, 40])],
	[/^(blue_orchid|warped_fungus|warped_roots)$/, liso([48, 172, 222])],
	[/^cornflower$/, liso([82, 110, 226])],
	[/^(allium|lilac)$/, liso([184, 124, 216])],
	[/^(orange_tulip|torchflower|open_eyeblossom)$/, liso([232, 134, 40])],
	[/^(pink_tulip|peony|pink_petals|flowering_azalea)$/, liso([228, 156, 204])],
	[/^(azure_bluet|oxeye_daisy|lily_of_the_valley|white_tulip|closed_eyeblossom|cobweb)$/, liso([234, 236, 236])],
	[/^wither_rose$/, liso([40, 34, 30])],
	[/^azalea$/, com("folhas", FOLHAS.azalea!)],
	[/(skull|head)$/, liso([196, 192, 180])],
	[/candle/, liso([232, 204, 154])],
	[/^(shulker_box)$/, liso([142, 100, 142])],
	[/^(lever|tripwire_hook|repeater|comparator|daylight_detector|jukebox|note_block)$/, liso([128, 88, 60])],
	[/rail$/, liso([140, 116, 88])],
	[/^(stone|infested_stone|stone_.+)$/, liso([128, 128, 128])],
];

const DE_TINTA = new RegExp(`^(${Object.keys(TINTAS).join("|")})_(.+)$`);
const DE_MADEIRA = new RegExp(`^(stripped_)?(${ESPECIES.join("|")})_(.+)$`);
const guardados = new Map<string, Material>();

/** Como pintar um bloco, pelo id sem `minecraft:`. */
export function materialDe(id: string): Material {
	let m = guardados.get(id);
	if (!m) {
		// Ids vêm de arquivos de fora: a memória não pode crescer para sempre.
		if (guardados.size > 4000) guardados.clear();
		guardados.set(id, m = achar(id));
	}
	return m;
}

function achar(id: string): Material {
	const tinta = DE_TINTA.exec(id);
	if (tinta) {
		const cor = TINTAS[tinta[1]!]!;
		const oque = tinta[2]!;
		if (/^stained_glass/.test(oque)) return liso(cor, { alfa: 0.5 });
		if (oque === "terracotta") return liso(misturar(cor, TERRACOTA, 0.48));
		if (oque === "glazed_terracotta") return liso(misturar(cor, [255, 255, 255], 0.12));
		if (oque === "concrete_powder") return com("la", misturar(cor, [255, 255, 255], 0.16));
		if (oque === "concrete") return liso(clarear(cor, 0.97));
		if (/^(wool|carpet|bed|banner|wall_banner|harness)$/.test(oque)) return com("la", misturar(cor, [255, 255, 255], 0.06));
		if (/^(candle|shulker_box)/.test(oque)) return liso(cor);
	}
	const madeira = DE_MADEIRA.exec(id);
	if (madeira) {
		const [tabua, casca] = MADEIRAS[madeira[2]!]!;
		const oque = madeira[3]!;
		if (/^(log|wood|stem|hyphae|block)$/.test(oque)) {
			return madeira[1] ? com("tronco", clarear(tabua, 1.06), clarear(tabua, 1.02)) : com("tronco", casca, oque === "wood" || oque === "hyphae" ? casca : tabua);
		}
		if (oque === "leaves") return com("folhas", FOLHAS[madeira[2]!] ?? FOLHAS.oak!);
		if (/^(door|trapdoor)$/.test(oque)) return com("tabuas", clarear(tabua, 0.88));
		if (/^(planks|mosaic|stairs|slab|mosaic_stairs|mosaic_slab|fence|fence_gate|pressure_plate|button|sign|wall_sign|hanging_sign|wall_hanging_sign|shelf)$/.test(oque)) return com("tabuas", tabua);
	}
	if (/leaves$/.test(id)) return com("folhas", FOLHAS.azalea!);
	for (const [regra, material] of REGRAS) if (regra.test(id)) return material;
	return reserva(id);
}

/** Bloco que ninguém ensinou: cor apagada tirada do nome, sempre a mesma para o mesmo nome. */
function reserva(id: string): Material {
	let h = 2166136261;
	for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
	const parte = (desvio: number) => 120 + ((h >>> desvio) % 70);
	return liso([parte(0), parte(8), parte(16)]);
}
