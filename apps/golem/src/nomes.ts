import { lugarComum, radical, semAcento } from "@golem/memoria";
import type { Estilo, Modelo, PedidoDeObra } from "@golem/construcao";
import type { Jogo } from "@golem/planejador";

/** Itens de nome próprio: id → nomes, com o que ele usa nas respostas na frente. O que é "peça de material" é montado abaixo. */
const ITENS: Readonly<Record<string, string>> = {
	// Minérios e metais
	iron_ingot: "barra de ferro|ferro|lingote de ferro|ferro fundido", gold_ingot: "barra de ouro|ouro|lingote de ouro", copper_ingot: "barra de cobre|cobre|lingote de cobre",
	netherite_ingot: "barra de netherita|netherita|netherite|lingote de netherita", netherite_scrap: "fragmento de netherita|sucata de netherita", ancient_debris: "detrito ancestral|detritos ancestrais",
	raw_iron: "ferro bruto|ferro cru", raw_gold: "ouro bruto|ouro cru", raw_copper: "cobre bruto|cobre cru",
	iron_nugget: "pepita de ferro", gold_nugget: "pepita de ouro", copper_nugget: "pepita de cobre",
	coal: "carvão|carvão mineral", charcoal: "carvão vegetal", diamond: "diamante|dima", emerald: "esmeralda", redstone: "redstone|pó de redstone",
	lapis_lazuli: "lápis-lazúli|lápis", quartz: "quartzo|quartzo do nether", amethyst_shard: "fragmento de ametista|ametista",
	iron_ore: "minério de ferro", gold_ore: "minério de ouro", copper_ore: "minério de cobre", coal_ore: "minério de carvão", diamond_ore: "minério de diamante",
	emerald_ore: "minério de esmeralda", redstone_ore: "minério de redstone", lapis_ore: "minério de lápis-lazúli", nether_quartz_ore: "minério de quartzo",
	iron_block: "bloco de ferro", gold_block: "bloco de ouro", copper_block: "bloco de cobre", diamond_block: "bloco de diamante", emerald_block: "bloco de esmeralda",
	coal_block: "bloco de carvão", redstone_block: "bloco de redstone", lapis_block: "bloco de lápis-lazúli", netherite_block: "bloco de netherita", quartz_block: "bloco de quartzo",
	raw_iron_block: "bloco de ferro bruto", raw_gold_block: "bloco de ouro bruto", raw_copper_block: "bloco de cobre bruto",
	// Terreno
	cobblestone: "pedregulho|pedra|cobblestone|cobble", stone: "pedra assada|pedra fundida|pedra queimada", dirt: "terra", sand: "areia", red_sand: "areia vermelha",
	gravel: "cascalho", clay_ball: "bola de argila|argila", clay: "bloco de argila", mud: "lama", snowball: "bola de neve", snow_block: "bloco de neve", ice: "gelo", packed_ice: "gelo compactado",
	obsidian: "obsidiana", netherrack: "netherrack|rocha do nether", soul_sand: "areia das almas|areia de alma", glowstone: "pedra luminosa|glowstone", glowstone_dust: "pó de pedra luminosa|pó de glowstone",
	end_stone: "pedra do end", basalt: "basalto", calcite: "calcita", magma_block: "bloco de magma", moss_block: "bloco de musgo|musgo", sponge: "esponja", smooth_stone: "pedra lisa", flint: "sílex|pederneira",
	// Vidro e tijolo
	glass: "vidro|bloco de vidro", glass_pane: "painel de vidro|vidraça", brick: "tijolo", bricks: "bloco de tijolos", terracotta: "terracota",
	// Plantas
	sugar_cane: "cana-de-açúcar|cana", bamboo: "bambu", cactus: "cacto", wheat: "trigo", pumpkin: "abóbora", carved_pumpkin: "abóbora esculpida", jack_o_lantern: "abóbora iluminada|lanterna de abóbora",
	melon: "bloco de melancia|melancia inteira", melon_slice: "fatia de melancia|melancia", melon_seeds: "semente de melancia", pumpkin_seeds: "semente de abóbora", cocoa_beans: "cacau|semente de cacau",
	kelp: "alga", vine: "trepadeira|cipó", red_mushroom: "cogumelo vermelho", brown_mushroom: "cogumelo marrom", nether_wart: "fungo do nether|verruga do nether", hay_block: "fardo de feno|feno|fardo de trigo",
	poppy: "papoula", sunflower: "girassol",
	// Comida
	apple: "maçã", golden_apple: "maçã dourada|maçã de ouro", carrot: "cenoura", golden_carrot: "cenoura dourada|cenoura de ouro", potato: "batata", baked_potato: "batata assada|batata cozida",
	beetroot: "beterraba", bread: "pão", cake: "bolo", cookie: "biscoito|cookie", pumpkin_pie: "torta de abóbora", mushroom_stew: "ensopado de cogumelo|sopa de cogumelo", rabbit_stew: "ensopado de coelho",
	beetroot_soup: "sopa de beterraba", dried_kelp: "alga seca", honey_bottle: "frasco de mel|garrafa de mel|mel", sugar: "açúcar", egg: "ovo", milk_bucket: "balde de leite|leite",
	// O que os bichos soltam
	leather: "couro", feather: "pena", string: "linha|teia", bone: "osso", bone_meal: "farinha de osso|pó de osso", gunpowder: "pólvora", spider_eye: "olho de aranha", ender_pearl: "pérola do ender|pérola do fim|ender pearl",
	ender_eye: "olho do ender|olho do fim", slime_ball: "bola de slime|slime", blaze_rod: "vara de blaze", blaze_powder: "pó de blaze", ghast_tear: "lágrima de ghast", ink_sac: "bolsa de tinta", rabbit_hide: "pele de coelho", honeycomb: "favo de mel",
	// Ferramentas e equipamento
	bucket: "balde", shield: "escudo", shears: "tesoura", bow: "arco", crossbow: "besta|balestra", arrow: "flecha", fishing_rod: "vara de pesca|vara de pescar", flint_and_steel: "isqueiro", compass: "bússola", clock: "relógio",
	map: "mapa", spyglass: "luneta", lead: "laço|corda|coleira", saddle: "sela", name_tag: "etiqueta", brush: "pincel", turtle_helmet: "casco de tartaruga", minecart: "carrinho|carrinho de mina", bundle: "trouxa",
	// Móveis e máquinas
	torch: "tocha", soul_torch: "tocha das almas", redstone_torch: "tocha de redstone", lantern: "lanterna|lampião", soul_lantern: "lanterna das almas", campfire: "fogueira", candle: "vela", stick: "graveto|galho|vareta",
	crafting_table: "bancada|bancada de trabalho|mesa de trabalho|crafting table", furnace: "fornalha|forno", blast_furnace: "alto forno", smoker: "defumador", chest: "baú", trapped_chest: "baú com armadilha", ender_chest: "baú do ender|baú do fim",
	barrel: "barril", ladder: "escada|escada de mão", scaffolding: "andaime", bookshelf: "estante|estante de livros", book: "livro", paper: "papel", painting: "quadro|pintura", item_frame: "moldura", armor_stand: "suporte de armadura",
	flower_pot: "vaso|vaso de flor", decorated_pot: "vaso decorado", bowl: "tigela", glass_bottle: "garrafa|frasco|garrafa de vidro|frasco de vidro", cauldron: "caldeirão", brewing_stand: "suporte de poções", enchanting_table: "mesa de encantamento|mesa de encantamentos",
	anvil: "bigorna", grindstone: "rebolo", loom: "tear", stonecutter: "cortador de pedra", smithing_table: "bancada de ferraria|mesa de ferraria", cartography_table: "mesa de cartografia", fletching_table: "mesa de arco e flecha|bancada de arqueiro",
	lectern: "atril|púlpito", composter: "composteira", beehive: "colmeia", jukebox: "toca-discos|jukebox", note_block: "bloco musical", beacon: "sinalizador|beacon", lodestone: "magnetita", shulker_box: "caixa de shulker",
	hopper: "funil", rail: "trilho", powered_rail: "trilho elétrico|trilho energizado", detector_rail: "trilho detector", lever: "alavanca", piston: "pistão", sticky_piston: "pistão grudento|pistão aderente", observer: "observador",
	dispenser: "ejetor", dropper: "liberador", repeater: "repetidor", comparator: "comparador", daylight_detector: "sensor de luz|detector de luz", redstone_lamp: "lâmpada de redstone", lightning_rod: "para-raios", tnt: "dinamite|tnt", target: "alvo",
	iron_bars: "grade de ferro", iron_chain: "corrente|corrente de ferro", firework_rocket: "foguete|fogo de artifício", fire_charge: "bola de fogo",
	iron_door: "porta de ferro", copper_door: "porta de cobre", iron_trapdoor: "alçapão de ferro", copper_trapdoor: "alçapão de cobre", wolf_armor: "armadura de lobo",
	straw_bed: "cama de palha",
};

const MATERIAIS = { wooden: "madeira", stone: "pedra", copper: "cobre", iron: "ferro", golden: "ouro", diamond: "diamante|dima", netherite: "netherita|netherite", leather: "couro", chainmail: "malha|cota de malha" };
const PECAS = {
	pickaxe: "picareta", axe: "machado|machadinha", shovel: "pá", hoe: "enxada", sword: "espada", spear: "lança",
	helmet: "capacete|elmo", chestplate: "peitoral", leggings: "calças|perneiras", boots: "botas",
};

const MADEIRAS = {
	oak: "carvalho", spruce: "abeto|pinheiro", birch: "bétula", jungle: "selva", acacia: "acácia", dark_oak: "carvalho escuro", mangrove: "mangue", cherry: "cerejeira",
	pale_oak: "carvalho pálido", poplar: "álamo|choupo", bamboo: "bambu", crimson: "carmesim", warped: "distorcido|distorcida",
};
/** `true`: sem dizer a árvore, vale a de carvalho. */
const DE_MADEIRA: Readonly<Record<string, readonly [string, boolean]>> = {
	planks: ["tábua|tábua de madeira", true], slab: ["laje|laje de madeira", false], stairs: ["escada|escada de madeira", false], fence: ["cerca", true], fence_gate: ["portão|portão de cerca|porteira", true],
	door: ["porta", true], trapdoor: ["alçapão", true], sign: ["placa", true], hanging_sign: ["placa suspensa|placa pendurada", true], button: ["botão", true], pressure_plate: ["placa de pressão", true],
	boat: ["barco|bote", true], chest_boat: ["barco com baú|bote com baú", true], leaves: ["folha", false], shelf: ["prateleira", true],
};

const PEDRAS: Readonly<Record<string, string>> = {
	stone: "pedra", cobblestone: "pedregulho", mossy_cobblestone: "pedregulho musgoso", stone_brick: "tijolos de pedra", mossy_stone_brick: "tijolos de pedra musgosos",
	granite: "granito", polished_granite: "granito polido", diorite: "diorito", polished_diorite: "diorito polido", andesite: "andesito", polished_andesite: "andesito polido",
	deepslate: "ardósia", cobbled_deepslate: "pedregulho de ardósia", polished_deepslate: "ardósia polida", deepslate_brick: "tijolos de ardósia", deepslate_tile: "ladrilhos de ardósia",
	sandstone: "arenito", red_sandstone: "arenito vermelho", smooth_sandstone: "arenito liso", smooth_stone: "pedra lisa", brick: "tijolos", mud_brick: "tijolos de barro", nether_brick: "tijolos do nether",
	blackstone: "pedra negra", polished_blackstone: "pedra negra polida", tuff: "tufo", polished_tuff: "tufo polido", quartz: "quartzo", prismarine: "prismarinho", dark_prismarine: "prismarinho escuro",
	end_stone_brick: "tijolos de pedra do end", purpur: "púrpura", cut_copper: "cobre cortado",
};
const DE_PEDRA = { stairs: "escada", slab: "laje", wall: "muro|mureta" };

const CORES: Readonly<Record<string, readonly [string, string]>> = {
	white: ["branco", "branca"], orange: ["laranja", "laranja"], magenta: ["magenta", "magenta"], light_blue: ["azul-claro", "azul-clara"], yellow: ["amarelo", "amarela"], lime: ["verde-claro", "verde-limão"],
	pink: ["rosa", "rosa"], gray: ["cinza", "cinza"], light_gray: ["cinza-claro", "cinza-clara"], cyan: ["ciano", "ciano"], purple: ["roxo", "roxa"], blue: ["azul", "azul"], brown: ["marrom", "marrom"],
	green: ["verde", "verde"], red: ["vermelho", "vermelha"], black: ["preto", "preta"],
};
/** Nomes, gênero e se o branco vale quando não dizem a cor. */
const COLORIDOS: Readonly<Record<string, readonly [string, 0 | 1, boolean]>> = {
	wool: ["lã", 1, true], bed: ["cama", 1, true], carpet: ["tapete", 0, true], banner: ["estandarte|bandeira", 0, true], stained_glass: ["vidro", 0, false], stained_glass_pane: ["painel de vidro|vidraça", 0, false],
	candle: ["vela", 1, false], concrete: ["concreto", 0, false], concrete_powder: ["concreto em pó|pó de concreto", 0, false], terracotta: ["terracota", 1, false], glazed_terracotta: ["terracota vitrificada", 1, false],
	dye: ["corante|tinta", 0, false], shulker_box: ["caixa de shulker", 1, false], cushion: ["almofada", 1, false],
};

const CARNES: Readonly<Record<string, string>> = {
	beef: "carne|carne de vaca|carne de boi", porkchop: "carne de porco|costeleta de porco|costeleta|bisteca", mutton: "carne de carneiro|carne de ovelha|carneiro|cordeiro", chicken: "frango|carne de frango|galinha",
	rabbit: "coelho|carne de coelho", cod: "bacalhau|peixe", salmon: "salmão",
};

/** Nome → ids possíveis, do melhor ao pior. */
const POR_NOME = new Map<string, string[]>();
const NOME_DE = new Map<string, string>();

function registrar(id: string, nomes: readonly string[]): void {
	if (nomes[0] && !NOME_DE.has(id)) NOME_DE.set(id, nomes[0]);
	for (const n of nomes) {
		const chave = radical(n);
		const ids = POR_NOME.get(chave);
		if (!ids) POR_NOME.set(chave, [id]);
		else if (!ids.includes(id)) ids.push(id);
	}
}
const cruzar = (a: string, b: string, juntar: (x: string, y: string) => string) => a.split("|").flatMap((x) => b.split("|").map((y) => juntar(x, y)));

// Quem pede "pedra" quer pedregulho, mas a pedra inteira também se chama assim.
NOME_DE.set("stone", "pedra");
for (const [id, nomes] of Object.entries(ITENS)) registrar(id, nomes.split("|"));
for (const [m, material] of Object.entries(MATERIAIS)) for (const [p, peca] of Object.entries(PECAS)) registrar(`${m}_${p}`, cruzar(peca, material, (x, y) => `${x} de ${y}`));
for (const [m, madeira] of Object.entries(MADEIRAS)) {
	const tronco = m === "crimson" || m === "warped" ? `${m}_stem` : m === "bamboo" ? "bamboo_block" : `${m}_log`;
	const sozinha = /^(jungle|mangrove|bamboo|crimson|warped)$/.test(m) ? [] : madeira.split("|");
	registrar(tronco, [...cruzar("madeira|tronco|tora", madeira, (x, y) => `${x} de ${y}`), ...(m === "oak" ? ["madeira", "tronco", "tora"] : []), ...sozinha]);
	for (const [p, [peca, padrao]] of Object.entries(DE_MADEIRA)) {
		const id = p === "boat" && m === "bamboo" ? "bamboo_raft" : p === "chest_boat" && m === "bamboo" ? "bamboo_chest_raft" : `${m}_${p}`;
		registrar(id, [...cruzar(peca, madeira, (x, y) => `${x} de ${y}`), ...(padrao && m === "oak" ? peca.split("|").flatMap((x) => [x, `${x} de madeira`]) : [])]);
	}
}
for (const [m, pedra] of Object.entries(PEDRAS)) {
	registrar(/_(brick|tile)$/.test(m) ? `${m}s` : m === "purpur" ? "purpur_block" : m, m === "brick" || m === "quartz" ? [] : [pedra]);
	for (const [p, peca] of Object.entries(DE_PEDRA)) registrar(`${m}_${p}`, cruzar(peca, pedra, (x, y) => `${x} de ${y}`));
}
registrar("cobblestone_wall", ["muro de pedregulho", "muro de pedra"]);
for (const [c, cor] of Object.entries(CORES)) for (const [p, [peca, genero, padrao]] of Object.entries(COLORIDOS)) {
	registrar(`${c}_${p}`, [...cruzar(peca, `${cor[genero]}|${cor[0]}|${cor[1]}`, (x, y) => `${x} ${y}`), ...(padrao && c === "white" ? peca.split("|") : [])]);
}
for (const [c, nomes] of Object.entries(CARNES)) {
	registrar(c, [...nomes.split("|"), ...cruzar(nomes, "cru|crua", (x, y) => `${x} ${y}`)]);
	registrar(`cooked_${c}`, cruzar(nomes, `${/^(beef|porkchop|mutton)$/.test(c) ? "assada|assado" : "assado|assada"}|cozido|cozida|grelhado|grelhada|frito|frita`, (x, y) => `${x} ${y}`));
}
registrar("cooked_beef", ["carne assada", "bife", "filé"]);

const BICHOS: Readonly<Record<string, string>> = {
	cow: "vaca|boi", pig: "porco", sheep: "ovelha|carneiro", chicken: "galinha|frango|galo", rabbit: "coelho", goat: "cabra|bode", mooshroom: "vaca de cogumelo|coguvaca", cod: "bacalhau|peixe", salmon: "salmão", squid: "lula", glow_squid: "lula brilhante",
	horse: "cavalo", donkey: "burro|jumento|jegue", mule: "mula", llama: "lhama", camel: "camelo", wolf: "lobo", cat: "gato", ocelot: "jaguatirica", parrot: "papagaio", fox: "raposa", bee: "abelha", panda: "panda", polar_bear: "urso polar|urso",
	turtle: "tartaruga", frog: "sapo", dolphin: "golfinho", axolotl: "axolote", bat: "morcego", armadillo: "tatu", sniffer: "farejador", allay: "allay", strider: "lavagante",
	villager: "aldeão", wandering_trader: "vendedor ambulante|mercador ambulante", iron_golem: "golem de ferro", snow_golem: "golem de neve",
	zombie: "zumbi", husk: "zumbi do deserto", drowned: "afogado", zombie_villager: "aldeão zumbi", skeleton: "esqueleto", stray: "esqueleto do gelo", wither_skeleton: "esqueleto wither", creeper: "creeper", spider: "aranha", cave_spider: "aranha das cavernas",
	enderman: "enderman", silverfish: "traça", slime: "slime", magma_cube: "cubo de magma", witch: "bruxa", phantom: "phantom|fantasma", blaze: "blaze", ghast: "ghast", piglin: "piglin", zombified_piglin: "piglin zumbi|porco zumbi", hoglin: "hoglin",
	guardian: "guardião", shulker: "shulker", pillager: "saqueador", vindicator: "vingador", ravager: "devastador", breeze: "breeze",
};
const BICHO_POR_NOME = new Map(Object.entries(BICHOS).flatMap(([id, nomes]) => [id, ...nomes.split("|")].map((n) => [radical(n), id] as const)));

const MADEIRA_POR_NOME = new Map(Object.entries(MADEIRAS).filter(([m]) => !/^(?:jungle|mangrove|bamboo|crimson|warped)$/.test(m)).flatMap(([m, nomes]) => nomes.split("|").map((n) => [radical(n), m] as const)));
/** Espécie de árvore: "carvalho escuro" → `dark_oak`. */
export const acharMadeira = (texto: string): string | undefined => MADEIRA_POR_NOME.get(radical(texto));
/** "de carvalho", para compor o nome de uma obra. */
export const nomeDaMadeira = (id: string): string => MADEIRAS[id as keyof typeof MADEIRAS]?.split("|")[0] ?? id.replaceAll("_", " ");

const ESTILOS: Readonly<Record<Estilo, string>> = { cabana: "cabana", campo: "casa de campo", pedra: "casa de pedra", moderna: "casa moderna", torre: "torre", deserto: "casa do deserto", rustico: "casa rústica" };
const MODELOS: Readonly<Record<Modelo, string>> = { lenhador: "cabana do lenhador", pastor: "casa do pastor", fazenda: "casa de fazenda", chale: "chalé", celeiro: "celeiro", estalagem: "estalagem", armazem: "armazém" };
const PAREDES: Readonly<Record<string, string>> = { log: "troncos", cobblestone: "pedra", stone_bricks: "tijolos de pedra", bricks: "tijolos", sandstone: "arenito" };
/** "a cabana", "o celeiro". */
export const comArtigo = (obra: string): string => `${/^(?:chalé|celeiro|cercado|bosque|armazém|terreno)/.test(obra) ? "o" : "a"} ${obra}`;
/** Como a obra é chamada depois: "cabana de carvalho". */
export function nomeDaObra({ estilo, modelo, madeira, parede, arquivo, campo, bicho, terreno }: PedidoDeObra): string {
	if (arquivo) return arquivo;
	if (terreno) return terreno === "luz" ? "iluminação" : "terreno plano";
	if (campo) return campo === "plantacao" ? "plantação" : campo === "mina" ? "mina" : campo === "bosque" ? `bosque${madeira ? ` de ${nomeDaMadeira(madeira)}` : ""}` : `cercado${bicho ? ` de ${nomeEmPortugues(bicho, 2)}` : ""}`;
	const material = madeira ? nomeDaMadeira(madeira) : parede && PAREDES[parede];
	return `${modelo ? MODELOS[modelo] : estilo ? ESTILOS[estilo] : "casa"}${material ? ` de ${material}` : ""}`;
}

const semArtigo = (t: string) => t.trim().replace(/^(?:[ao]s?|uma?|un?s|umas) (?=\S)/i, "");

/** Ids que o nome em português pode ser, sem conferir se existem nesta versão do jogo. */
export const itensComNome = (texto: string): readonly string[] => POR_NOME.get(radical(semArtigo(texto))) ?? [];

export function acharItem(texto: string, jogo: Jogo): string | undefined {
	const id = semAcento(semArtigo(texto)).replace(/^minecraft:/, "").replace(/ +/g, "_");
	return [id, ...itensComNome(texto), id.replace(/s$/, ""), id.replace(/es$/, "")].find((i) => jogo.conhece(i));
}

export const acharBicho = (texto: string): string | undefined => BICHO_POR_NOME.get(radical(semArtigo(texto)));

/** Chave com que o lugar está na memória. Aceita também o nome do jogo: `village` e "vila" dão `vila`. */
export const acharLugarComum = (texto: string): string | undefined => lugarComum(texto)?.chave;

const PLURAIS: readonly (readonly [RegExp, string])[] = [[/pão$/, "pães"], [/ão$/, "ões"], [/m$/, "ns"], [/([rz])$/, "$1es"], [/al$/, "ais"], [/el$/, "éis"], [/ol$/, "óis"], [/ul$/, "uis"], [/il$/, "is"], [/([^s])$/, "$1s"]];
/** Cor com nome de coisa não vai para o plural, nem palavra composta. */
const INVARIAVEL = /^(laranja|rosa|cinza|magenta|ciano)$|-/;

function plural(nome: string): string {
	const palavras = nome.split(" ");
	const fim = palavras.findIndex((p) => /^(d[eoa]s?|com|em)$/.test(p));
	return palavras.map((p, i) => {
		if ((fim >= 0 && i >= fim) || (i > 0 && INVARIAVEL.test(p)) || p.includes("-")) return p;
		const regra = PLURAIS.find(([final]) => final.test(p));
		return regra ? p.replace(regra[0], regra[1]) : p;
	}).join(" ");
}

/**
 * O nome sem o número: quem chama escreve "6 " na frente. A quantidade só decide o plural.
 * Vale para item, bicho e lugar; nome que ninguém traduziu volta igual, com espaços.
 */
export function nomeEmPortugues(id: string, quantidade?: number): string {
	const nome = NOME_DE.get(id.replace(/^deepslate_(?=\w+_ore$)/, "")) ?? BICHOS[id]?.split("|")[0] ?? (id === "log" ? "madeira" : lugarComum(id.replaceAll("_", " "))?.nome);
	if (!nome) return id.replaceAll("_", " ");
	return quantidade !== undefined && quantidade !== 1 ? plural(nome) : nome;
}
