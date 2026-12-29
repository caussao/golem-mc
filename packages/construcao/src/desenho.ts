import { crc32, deflateSync } from "node:zlib";
import type { Projeto, Rumo } from "./contrato.ts";
import { clarear, type Cor, type Material, materialDe, misturar, type Trama } from "./cores.ts";
import { girar, lerEstado, oposto, PASSO, RUMOS, virar } from "./estados.ts";

export interface Imagem { largura: number; altura: number; /** RGBA. */ pixels: Uint8Array }
/** De onde se olha: canto da obra (sempre de cima) ou, com `planta`, o corte na altura dos olhos visto de cima. */
export type Vista = "nordeste" | "sudeste" | "sudoeste" | "noroeste" | "planta";

/** Maior lado da imagem, em pixels. */
const LADO = 1000;
/** Maior largura de um bloco: casa pequena não precisa encher a imagem. */
const BLOCO_MAXIMO = 64;
/** Cada pixel sai da média de N x N, para as linhas não serrilharem. */
const N = 2;
const FUNDO: Cor = [240, 243, 238];
const GRAMADO: Material = { cor: [176, 152, 124], topo: [188, 210, 160], trama: "liso" };
const VIDRO_NA_PLANTA: Material = { cor: [112, 184, 226], trama: "liso" };

// ---------------------------------------------------------------- formas

/** Paralelepípedo em dezesseis avos de bloco. */
interface Caixa { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; material: Material }
interface Tipo { id: string; props: Record<string, string>; material: Material; caixas: Caixa[]; cheio: boolean; opaco: boolean; ligado: boolean }
type Vizinho = (r: Rumo) => Tipo | undefined;

const cx = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, material: Material): Caixa => ({ x0, y0, z0, x1, y1, z1, material });
const cor = (r: number, g: number, b: number, luz = false): Material => ({ cor: [r, g, b], trama: "liso", ...(luz ? { luz } : {}) });
const tom = (m: Material, vezes: number): Material => ({ cor: clarear(m.cor, vezes), trama: "liso" });
const ESCURO = cor(38, 36, 36);
const FERRO = cor(112, 114, 120);
const HASTE = cor(74, 122, 44);
const PAU = cor(120, 90, 54);
const BRASA = cor(255, 150, 40, true);
const BRANCO = cor(238, 238, 234);

/** As formas abaixo são escritas como se o bloco olhasse para o norte. */
function voltar(caixas: Caixa[], rumo: string | undefined): Caixa[] {
	let sai = caixas;
	for (let i = RUMOS.indexOf(rumo as Rumo); i > 0; i--) sai = sai.map((c) => ({ ...c, x0: 16 - c.z1, x1: 16 - c.z0, z0: c.x0, z1: c.x1 }));
	return sai;
}

const LIGA = /(_fence|_pane|_bars|_wall|_stairs)$/;
const FLOR = /^(dandelion|golden_dandelion|sunflower|wildflowers|poppy|.+_tulip|rose_bush|blue_orchid|cornflower|allium|lilac|torchflower|peony|pink_petals|azure_bluet|oxeye_daisy|lily_of_the_valley|wither_rose|.+_eyeblossom|.+_fungus|(red|brown)_mushroom)$/;
const MATO = /^(short_grass|tall_grass|fern|large_fern|.+_sapling|mangrove_propagule|bush|dead_bush|.+_dry_grass|wheat|carrots|potatoes|beetroots|.+_roots|nether_wart|sweet_berry_bush|sugar_cane|cobweb|(melon|pumpkin)_stem)$/;

function formas(id: string, props: Readonly<Record<string, string>>, m: Material, viz: Vizinho): Caixa[] {
	const f = props.facing;
	const cubo = cx(0, 0, 0, 16, 16, 16, m);
	const enfeitar = (...mais: Caixa[]) => voltar([cubo, ...mais], f);
	if (/(^|_)air$|^(structure_void|barrier|light|tripwire)$/.test(id)) return [];
	if (/_slab$/.test(id)) return [props.type === "double" ? cubo : props.type === "top" ? cx(0, 8, 0, 16, 16, 16, m) : cx(0, 0, 0, 16, 8, 16, m)];
	if (/_stairs$/.test(id)) return escada(props, m, viz);
	if (/_pane$|_bars$/.test(id)) {
		const folhas = finos(m, viz, 7, 9, 0, 16, (v) => /_pane$|_bars$|_wall$/.test(v.id) || v.cheio);
		return /_bars$/.test(id) ? folhas.flatMap(gradear) : folhas;
	}
	if (/_fence$/.test(id)) {
		const liga = (v: Tipo, r: Rumo) => (/_fence$/.test(v.id) && (v.id === "nether_brick_fence") === (id === "nether_brick_fence")) || firme(v, r) || portao(v, r);
		return [cx(6, 0, 6, 10, 16, 10, m), ...finos(m, viz, 7, 9, 12, 15, liga, 10), ...finos(m, viz, 7, 9, 6, 9, liga, 10)];
	}
	if (/_fence_gate$/.test(id)) {
		const folha = props.open === "true"
			? [cx(0, 6, 1, 2, 15, 7, m), cx(14, 6, 1, 16, 15, 7, m)]
			: [cx(2, 6, 7, 14, 9, 9, m), cx(2, 12, 7, 14, 15, 9, m), cx(6, 9, 7, 10, 12, 9, m)];
		return voltar([cx(0, 5, 7, 2, 16, 9, m), cx(14, 5, 7, 16, 16, 9, m), ...folha], f);
	}
	if (/_wall$/.test(id) && !/wall_/.test(id)) {
		const liga = (v: Tipo, r: Rumo) => /_wall$|_pane$|_bars$/.test(v.id) || firme(v, r) || portao(v, r);
		const lados = RUMOS.filter((r) => { const v = viz(r); return v && liga(v, r); });
		const reto = lados.length === 2 && lados[0] === oposto(lados[1]!);
		return [...(reto ? [] : [cx(4, 0, 4, 12, 16, 12, m)]), ...finos(m, viz, 5, 11, 0, 14, liga, reto ? 8 : 12)];
	}
	if (/_trapdoor$/.test(id)) {
		if (props.open === "true") return voltar([cx(0, 0, 13, 16, 16, 16, m)], f);
		return [props.half === "top" ? cx(0, 13, 0, 16, 16, 16, m) : cx(0, 0, 0, 16, 3, 16, m)];
	}
	if (/_door$/.test(id)) {
		const vao = tom(m, 0.68);
		const puxador = props.hinge === "right" ? 2 : 12;
		const folha = props.half === "upper"
			? [2, 9].flatMap((x) => [cx(x, 7, 12.9, x + 5, 13, 16.1, /iron|copper/.test(id) ? ESCURO : cor(150, 196, 214))])
			: [cx(2, 3, 12.9, 7, 12, 16.1, vao), cx(9, 3, 12.9, 14, 12, 16.1, vao), cx(puxador, 13, 12.5, puxador + 2, 15, 16.5, ESCURO)];
		const inteira = [cx(0, 0, 13, 16, 16, 16, m), ...folha];
		// Aberta, ela gira em volta da dobradiça e encosta no lado dela.
		const lado = props.open === "true" ? virar((f ?? "north") as Rumo, props.hinge === "right" ? -1 : 1) : f;
		return voltar(inteira, lado);
	}
	if (/_bed$/.test(id)) {
		const pes = props.part === "head" ? 0 : 13;
		const pe = [cx(0, 0, pes, 3, 3, pes + 3, PAU), cx(13, 0, pes, 16, 3, pes + 3, PAU), cx(0, 3, 0, 16, 5, 16, PAU)];
		if (props.part === "head") return voltar([...pe, cx(0, 5, 8, 16, 9, 16, m), cx(0, 5, 0, 16, 8.5, 8, BRANCO), cx(2, 8.5, 1, 14, 10, 6, BRANCO)], f);
		return voltar([...pe, cx(0, 5, 0, 16, 9, 16, m)], f);
	}
	if (/_carpet$|^(snow|leaf_litter|pink_petals|wildflowers|lily_pad|redstone_wire|frogspawn)$/.test(id)) {
		return [cx(0, 0, 0, 16, id === "snow" ? 2 * Number(props.layers ?? 1) : 1, 16, m)];
	}
	if (/rail$/.test(id)) {
		const leste = /east|west/.test(props.shape ?? "") ? "east" : "north";
		return voltar([...[1, 5, 9, 13].map((z) => cx(1, 0, z, 15, 1, z + 2, PAU)), cx(3, 0, 0, 5, 2, 16, FERRO), cx(11, 0, 0, 13, 2, 16, FERRO)], leste);
	}
	if (/pressure_plate$/.test(id)) return [cx(1, 0, 1, 15, 1, 15, m)];
	if (/wall_torch$/.test(id)) return voltar([cx(7, 3, 12, 9, 12, 15, PAU), cx(6, 11, 10.5, 10, 15, 14.5, m)], f);
	if (/torch$/.test(id)) return [cx(7, 0, 7, 9, 8, 9, PAU), cx(6, 8, 6, 10, 12, 10, m)];
	if (/^(.+_)?lantern$/.test(id) && !/sea|jack/.test(id)) {
		const y = props.hanging === "true" ? 1 : 0;
		return [
			cx(5, y, 5, 11, y + 1, 11, FERRO), cx(5, y + 1, 5, 11, y + 6, 11, m), cx(5, y + 6, 5, 11, y + 7, 11, FERRO), cx(6, y + 7, 6, 10, y + 9, 10, FERRO),
			...(y ? [cx(7.3, 10, 7.3, 8.7, 16, 8.7, FERRO)] : []),
		];
	}
	if (id === "ladder") return voltar([cx(1.5, 0, 14, 4, 16, 16, m), cx(12, 0, 14, 14.5, 16, 16, m), ...[1, 5, 9, 13].map((y) => cx(0.5, y, 13.5, 15.5, y + 2, 15, m))], f);
	if (/^(vine|glow_lichen)$/.test(id)) return RUMOS.filter((r) => props[r] === "true").flatMap((r) => voltar([cx(0, 0, 0, 16, 16, 1, m)], r));
	if (/chest$/.test(id)) {
		const e = props.type === "right" || props.type === "single" || !props.type ? 1 : 0;
		const d = props.type === "left" || props.type === "single" || !props.type ? 15 : 16;
		return voltar([cx(e, 0, 1, d, 9, 15, m), cx(e, 9, 1, d, 10, 15, tom(m, 0.55)), cx(e, 10, 1, d, 14, 15, m), cx(7, 7, 0, 9, 11, 1, cor(196, 196, 196))], f);
	}
	if (/^(furnace|smoker|blast_furnace)$/.test(id)) return enfeitar(cx(3, 2, -0.1, 13, 7, 0, props.lit === "true" ? BRASA : ESCURO), cx(3, 9, -0.1, 13, 12, 0, tom(m, 0.6)));
	if (id === "crafting_table") {
		return [cubo, cx(2, 15.9, 2, 14, 16.1, 14, tom(m, 1.45)), cx(7.5, 16, 2, 8.5, 16.2, 14, PAU), cx(2, 16, 7.5, 14, 16.2, 8.5, PAU), cx(3, 6, -0.1, 13, 12, 16.1, tom(m, 0.65)), cx(-0.1, 6, 3, 16.1, 12, 13, tom(m, 0.65))];
	}
	if (/bookshelf$/.test(id)) {
		const lombos: Cor[] = [[150, 46, 40], [54, 92, 140], [70, 116, 60], [168, 128, 56], [104, 60, 120], [60, 60, 66]];
		return [cubo, ...[1, 9].flatMap((y) => lombos.flatMap((_, i) => {
			const livro: Material = { cor: lombos[(i + y) % 6]!, trama: "liso" };
			const a = 1 + i * 2.35;
			return [cx(a, y, -0.1, a + 2.1, y + 6 - (i % 2), 16.1, livro), cx(-0.1, y, a, 16.1, y + 6 - (i % 2), a + 2.1, livro)];
		}))];
	}
	if (id === "barrel") return [cubo, cx(-0.1, 3, -0.1, 16.1, 4.5, 16.1, FERRO), cx(-0.1, 11.5, -0.1, 16.1, 13, 16.1, FERRO)];
	if (/campfire$/.test(id)) {
		const fogo = props.lit === "false" ? [] : [cx(5, 5, 5, 11, 11, 11, /soul/.test(id) ? cor(110, 226, 232, true) : BRASA)];
		return [cx(1, 0, 0, 5, 4, 16, m), cx(11, 0, 0, 15, 4, 16, m), cx(0, 3, 1, 16, 6, 5, m), cx(0, 3, 11, 16, 6, 15, m), ...fogo];
	}
	if (/^potted_/.test(id)) {
		const planta = materialDe(id.slice(7));
		return [cx(5, 0, 5, 11, 6, 11, m), cx(7, 6, 7, 9, 10, 9, HASTE), cx(5, 9, 5, 11, 14, 11, planta)];
	}
	if (id === "flower_pot") return [cx(5, 0, 5, 11, 6, 11, m)];
	if (FLOR.test(id)) return [cx(7, 0, 7, 9, 8, 9, HASTE), cx(5, 7, 5, 11, 11, 11, m)];
	if (MATO.test(id)) return [cx(3, 0, 3, 5, 11, 5, m), cx(10, 0, 4, 12, 13, 6, m), cx(6, 0, 9, 8, 14, 11, m), cx(11, 0, 11, 13, 10, 13, m), cx(3, 0, 12, 5, 9, 14, m)];
	if (/candle$/.test(id)) return [cx(7, 0, 7, 9, 6, 9, m), cx(7, 6, 7, 9, 8, 9, cor(255, 206, 104, true))];
	if (/chain$/.test(id)) return [props.axis === "x" ? cx(0, 7, 7, 16, 9, 9, m) : props.axis === "z" ? cx(7, 7, 0, 9, 9, 16, m) : cx(7, 0, 7, 9, 16, 9, m)];
	if (/^(end_rod|.*lightning_rod)$/.test(id)) return [cx(7, 0, 7, 9, 16, 9, m)];
	if (/_wall_hanging_sign$|_hanging_sign$/.test(id)) return voltar([cx(1, 0, 7, 15, 10, 9, m), cx(3, 10, 7.5, 4, 16, 8.5, FERRO), cx(12, 10, 7.5, 13, 16, 8.5, FERRO)], f);
	if (/_wall_sign$/.test(id)) return voltar([cx(0, 4, 14, 16, 12, 16, m)], f);
	if (/_sign$/.test(id)) return voltar([cx(7, 0, 7, 9, 8, 9, m), cx(0, 8, 7, 16, 16, 9, m)], Number(props.rotation ?? 0) % 8 > 2 && Number(props.rotation ?? 0) % 8 < 6 ? "east" : "north");
	if (/_wall_banner$/.test(id)) return voltar([cx(1, 0, 14.5, 15, 15, 15.5, m)], f);
	if (/_banner$/.test(id)) return [cx(7, 0, 7, 9, 16, 9, PAU), cx(1, 2, 6, 15, 16, 7, m)];
	if (/_shelf$/.test(id)) return voltar([cx(0, 0, 13, 16, 16, 16, m), cx(0, 0, 11, 16, 4, 13, m), cx(0, 12, 11, 16, 16, 13, m)], f);
	if (/_button$|^lever$|^tripwire_hook$/.test(id)) {
		if (props.face === "floor") return [cx(5, 0, 6, 11, 2, 10, m)];
		if (props.face === "ceiling") return [cx(5, 14, 6, 11, 16, 10, m)];
		return voltar([cx(5, 6, 14, 11, 10, 16, m)], f);
	}
	if (/wall_(head|skull)$/.test(id)) return voltar([cx(4, 4, 8, 12, 12, 16, m)], f);
	if (/(_head|_skull)$/.test(id)) return [cx(4, 0, 4, 12, 8, 12, m)];
	if (/cauldron$/.test(id)) {
		const dentro = /water/.test(id) ? cor(58, 104, 200) : /lava/.test(id) ? BRASA : ESCURO;
		return [cx(0, 3, 0, 16, 16, 16, m), cx(2, 15.9, 2, 14, 16.1, 14, dentro), cx(0, 0, 0, 4, 3, 4, m), cx(12, 0, 0, 16, 3, 4, m), cx(0, 0, 12, 4, 3, 16, m), cx(12, 0, 12, 16, 3, 16, m)];
	}
	if (id === "composter") return [cubo, cx(2, 15.9, 2, 14, 16.1, 14, cor(92, 70, 40))];
	if (id === "hopper") return [cx(0, 10, 0, 16, 16, 16, m), cx(4, 4, 4, 12, 10, 12, m), cx(2, 15.9, 2, 14, 16.1, 14, ESCURO)];
	if (/anvil$/.test(id)) return voltar([cx(2, 0, 2, 14, 4, 14, m), cx(5, 4, 4, 11, 10, 12, m), cx(3, 10, 0, 13, 16, 16, m)], f);
	if (id === "lectern") return voltar([cx(0, 0, 0, 16, 2, 16, m), cx(4, 2, 4, 12, 13, 12, m), cx(0, 12, 2, 16, 16, 15, m), cx(3, 16, 4, 13, 16.6, 13, BRANCO)], f);
	if (id === "enchanting_table") return [cx(0, 0, 0, 16, 12, 16, m), cx(5, 13, 5, 11, 15, 11, cor(150, 90, 50))];
	if (id === "stonecutter") return voltar([cx(0, 0, 0, 16, 9, 16, m), cx(1, 9, 7.5, 15, 15, 8.5, cor(200, 200, 200))], f);
	if (id === "grindstone") return voltar([cx(4, 4, 2, 12, 16, 14, m), cx(2, 0, 6, 4, 13, 10, PAU), cx(12, 0, 6, 14, 13, 10, PAU)], f);
	if (id === "bell") return [cx(5, 4, 5, 11, 12, 11, m), cx(4, 3, 4, 12, 5, 12, m), cx(0, 13, 7, 16, 15, 9, PAU)];
	if (id === "brewing_stand") return [cx(1, 0, 1, 15, 2, 15, m), cx(7, 2, 7, 9, 14, 9, cor(240, 190, 70))];
	if (id === "cake") return [cx(1, 0, 1, 15, 8, 15, m), cx(1, 5, 1, 15, 8.1, 15, BRANCO)];
	if (id === "decorated_pot") return [cx(1, 0, 1, 15, 14, 15, m), cx(4, 14, 4, 12, 16, 12, m)];
	if (/^(daylight_detector|repeater|comparator)$/.test(id)) return [cx(0, 0, 0, 16, id === "daylight_detector" ? 6 : 2, 16, m)];
	if (id === "scaffolding") return [cx(0, 14, 0, 16, 16, 16, m), ...[0, 14].flatMap((x) => [0, 14].map((z) => cx(x, 0, z, x + 2, 14, z + 2, m)))];
	if (id === "cactus") return [cx(1, 0, 1, 15, 16, 15, m)];
	if (id === "bamboo") return [cx(6.5, 0, 6.5, 9.5, 16, 9.5, m)];
	if (/^(dirt_path|farmland)$/.test(id)) return [cx(0, 0, 0, 16, 15, 16, m)];
	if (/^(water|lava)$/.test(id)) return [cx(0, 0, 0, 16, 14, 16, m)];
	return [cubo];
}

/** Degrau de baixo (ou de cima) e a metade alta do lado de `facing`; encostada em outra escada, vira canto como no jogo. */
function escada(props: Readonly<Record<string, string>>, m: Material, viz: Vizinho): Caixa[] {
	const f = (RUMOS.includes(props.facing as Rumo) ? props.facing : "north") as Rumo;
	const alto = props.half === "top";
	const irma = (r: Rumo) => { const v = viz(r); return v && /_stairs$/.test(v.id) && (v.props.half === "top") === alto ? v.props.facing as Rumo : undefined; };
	const cruza = (r: Rumo | undefined) => r !== undefined && r !== f && r !== oposto(f);
	const frente = irma(f);
	const costas = irma(oposto(f));
	const base = alto ? cx(0, 8, 0, 16, 16, 16, m) : cx(0, 0, 0, 16, 8, 16, m);
	const [a, b] = alto ? [0, 8] : [8, 16];
	const meia = cx(0, a, 0, 16, b, 8, m);
	const quarto = (lado: Rumo, z: number) => lado === virar(f, -1) ? cx(0, a, z, 8, b, z + 8, m) : cx(8, a, z, 16, b, z + 8, m);
	if (cruza(frente) && irma(oposto(frente!)) !== f) return [base, ...voltar([quarto(frente!, 0)], f)];
	if (cruza(costas) && irma(costas!) !== f) return [base, ...voltar([meia, quarto(costas!, 8)], f)];
	return [base, ...voltar([meia], f)];
}

/** Braços do centro até cada vizinho a que ele se liga. Sem nenhum, a vidraça vira um poste. */
function finos(m: Material, viz: Vizinho, a: number, b: number, y0: number, y1: number, liga: (v: Tipo, r: Rumo) => boolean, fim = 9): Caixa[] {
	const lados = RUMOS.filter((r) => { const v = viz(r); return v !== undefined && liga(v, r); });
	if (fim !== 9) return lados.flatMap((r) => voltar([cx(a, y0, 0, b, y1, 16 - fim, m)], r));
	if (lados.length === 0) return [cx(a, y0, a, b, y1, b, m)];
	// Reta passa direto: emendada no meio, ela mostraria uma junta que não existe.
	if (lados.length === 2 && lados[0] === oposto(lados[1]!)) return voltar([cx(a, y0, 0, b, y1, 16, m)], lados[0]);
	return [cx(a, y0, a, b, y1, b, m), ...lados.flatMap((r) => voltar([cx(a, y0, 0, b, y1, a, m)], r))];
}

/** Folha de grade: barras em pé entre duas travessas, para se ver o que há atrás. */
function gradear(c: Caixa): Caixa[] {
	const deitada = c.x1 - c.x0 > c.z1 - c.z0;
	const [de, ate] = deitada ? [c.x0, c.x1] : [c.z0, c.z1];
	const sai: Caixa[] = [{ ...c, y0: 1, y1: 2 }, { ...c, y0: 14, y1: 15 }];
	for (let i = Math.ceil((de - 1) / 4) * 4 + 1; i < ate; i += 4) sai.push(deitada ? { ...c, x0: i, x1: i + 1.5 } : { ...c, z0: i, z1: i + 1.5 });
	return sai;
}

/** O vizinho no rumo `r` oferece uma face inteira para cerca e muro se ligarem? */
const firme = (v: Tipo, r: Rumo) => (v.cheio && !/leaves$|pumpkin$|^melon$|shulker_box$/.test(v.id)) || (/_stairs$/.test(v.id) && v.props.facing === oposto(r));
const portao = (v: Tipo, r: Rumo) => /_fence_gate$/.test(v.id) && v.props.facing !== r && v.props.facing !== oposto(r);

const TIPOS = new Map<string, Tipo>();
function tipoDe(estado: string): Tipo {
	let t = TIPOS.get(estado);
	if (!t) {
		const { id, props } = lerEstado(estado);
		const material = materialDe(id);
		const caixas = formas(id, props, material, () => undefined);
		const c = caixas[0];
		const cheio = c !== undefined && c.x0 === 0 && c.y0 === 0 && c.z0 === 0 && c.x1 === 16 && c.y1 === 16 && c.z1 === 16;
		t = { id, props, material, caixas, cheio, opaco: cheio && !material.alfa, ligado: LIGA.test(id) && !/wall_/.test(id) };
		if (TIPOS.size > 8000) TIPOS.clear();
		TIPOS.set(estado, t);
	}
	return t;
}

// ---------------------------------------------------------------- tela

/** Quanto cada eixo do mundo anda na tela (`x`, `y`) e na direção de quem olha (`d`). */
interface Eixo { x: number; y: number; d: number }
interface Camera { x: Eixo; y: Eixo; z: Eixo; ox: number; oy: number }
type Lado = 0 | 1 | 2; // de cima, do sul, do leste
interface Face { lado: Lado; plano: number; bloco: number; material: Material }

const SOMBRA = [1, 0.88, 0.73] as const;

class Tela {
	readonly largura: number;
	readonly altura: number;
	private readonly cores: Float32Array;
	private readonly fundura: Float32Array;
	private readonly dono: Int32Array;
	private readonly faces: Face[] = [];
	private readonly camera: Camera;

	constructor(largura: number, altura: number, camera: Camera) {
		this.largura = largura;
		this.altura = altura;
		this.camera = camera;
		const n = largura * altura;
		this.cores = new Float32Array(n * 3);
		for (let i = 0; i < n * 3; i++) this.cores[i] = FUNDO[i % 3]!;
		this.fundura = new Float32Array(n).fill(-Infinity);
		this.dono = new Int32Array(n).fill(-1);
	}

	/** Pinta uma das três faces visíveis de uma caixa que está na célula (bx, by, bz). */
	face(lado: Lado, c: Caixa, bx: number, by: number, bz: number, bloco: number): void {
		const { camera: k, largura, altura } = this;
		const m = c.material;
		// Canto de cima da face, visto de fora; `h` corre na horizontal e `v` desce (ou vai para o sul, no topo).
		const x = bx + (lado === 2 ? c.x1 : c.x0) / 16;
		const y = by + c.y1 / 16;
		const z = bz + (lado === 1 ? c.z1 : c.z0) / 16;
		const lh = (lado === 2 ? c.z1 - c.z0 : c.x1 - c.x0) / 16;
		const lv = (lado === 0 ? c.z1 - c.z0 : c.y1 - c.y0) / 16;
		const eh = lado === 2 ? k.z : k.x;
		const ev = lado === 0 ? k.z : k.y;
		const sv = lado === 0 ? lv : -lv;
		const ux = eh.x * lh, uy = eh.y * lh, ud = eh.d * lh;
		const vx = ev.x * sv, vy = ev.y * sv, vd = ev.d * sv;
		const px = k.ox + x * k.x.x + y * k.y.x + z * k.z.x;
		const py = k.oy + x * k.x.y + y * k.y.y + z * k.z.y;
		const pd = x * k.x.d + y * k.y.d + z * k.z.d;
		const det = ux * vy - uy * vx;
		if (Math.abs(det) < 1e-9) return;
		const base = lado === 0 ? m.topo ?? m.cor : m.cor;
		const pintada = clarear(base, m.luz ? 1 : SOMBRA[lado]);
		const indice = this.faces.length;
		const alfa = m.alfa ?? 1;
		const planoEm = lado === 0 ? y : lado === 1 ? z : x;
		if (alfa === 1) this.faces.push({ lado, plano: Math.round(planoEm * 160), bloco, material: m });
		const h0 = lado === 2 ? c.z0 : c.x0, dh = lh * 16;
		const v0 = lado === 0 ? c.z0 : 16 - c.y1, dv = lv * 16;
		const trama = m.trama === "tronco" && lado === 0 && m.topo ? "topo" : m.trama;
		const semente = (Math.floor(bx) * 73 + Math.floor(by) * 179 + Math.floor(bz) * 283 + lado * 31) | 0;
		const au = vy / det, bu = -vx / det, av = -uy / det, bv = ux / det;
		const deY = Math.max(0, Math.ceil(py + Math.min(0, uy, vy, uy + vy) - 0.5));
		const ateY = Math.min(altura - 1, Math.floor(py + Math.max(0, uy, vy, uy + vy) - 0.5));
		for (let j = deY; j <= ateY; j++) {
			const ry = j + 0.5 - py;
			let de = Math.max(0, Math.ceil(px + Math.min(0, ux, vx, ux + vx) - 0.5));
			let ate = Math.min(largura - 1, Math.floor(px + Math.max(0, ux, vx, ux + vx) - 0.5));
			for (const [a, b] of [[au, bu * ry], [av, bv * ry]] as const) {
				// Em cada linha, só o trecho em que 0 <= a·x + b <= 1.
				if (Math.abs(a) < 1e-9) { if (b < -1e-4 || b > 1.0001) ate = -1; continue; }
				const p = (-1e-4 - b) / a, q = (1.0001 - b) / a;
				de = Math.max(de, Math.ceil(Math.min(p, q) + px - 0.5));
				ate = Math.min(ate, Math.floor(Math.max(p, q) + px - 0.5));
			}
			for (let i = de; i <= ate; i++) {
				const rx = i + 0.5 - px;
				const u = au * rx + bu * ry, v = av * rx + bv * ry;
				const d = pd + u * ud + v * vd;
				const n = j * largura + i;
				if (d <= this.fundura[n]!) continue;
				const h16 = h0 + u * dh, v16 = v0 + v * dv;
				const o = n * 3;
				if (alfa < 1) {
					// Moldura mais forte: sem ela, vidro claro some contra a parede.
					const borda = u * dh < 1 || (1 - u) * dh < 1 || v * dv < 1 || (1 - v) * dv < 1;
					const a = borda ? Math.min(1, alfa + 0.4) : alfa;
					for (let c3 = 0; c3 < 3; c3++) this.cores[o + c3] = this.cores[o + c3]! * (1 - a) + pintada[c3]! * a;
					continue;
				}
				const t = tramar(trama, h16, v16, semente);
				this.fundura[n] = d;
				this.dono[n] = indice;
				this.cores[o] = pintada[0] * t;
				this.cores[o + 1] = pintada[1] * t;
				this.cores[o + 2] = pintada[2] * t;
			}
		}
	}

	/** Escurece as bordas: de leve entre blocos iguais, mais entre materiais, bem marcado onde um passa na frente do outro. */
	contornar(pixelsPorBloco: number): void {
		const { largura, altura, dono, fundura, faces } = this;
		const forca = new Float32Array(largura * altura);
		const miudo = Math.min(1, pixelsPorBloco / 28);
		const salto = 5 / pixelsPorBloco;
		const marcar = (i: number, quanto: number) => { if (forca[i]! < quanto) forca[i] = quanto; };
		const comparar = (i: number, j: number) => {
			const a = dono[i]!, b = dono[j]!;
			if (a === b) return;
			if (a < 0 || b < 0) return marcar(a < 0 ? j : i, 0.45);
			const fa = faces[a]!, fb = faces[b]!;
			const chao = fa.material === GRAMADO && fb.material === GRAMADO;
			if (fa.lado === fb.lado && fa.plano === fb.plano) {
				if (fa.material !== fb.material) { marcar(i, 0.3 * miudo); marcar(j, 0.3 * miudo); }
				else if (fa.bloco !== fb.bloco) marcar(i, (chao ? 0.05 : 0.16) * miudo);
			} else if (Math.abs(fundura[i]! - fundura[j]!) > salto) {
				const perto = fundura[i]! > fundura[j]! ? i : j;
				marcar(perto, 0.5 * Math.max(0.5, miudo));
			} else {
				marcar(i, 0.28 * miudo);
				marcar(j, 0.28 * miudo);
			}
		};
		for (let y = 0; y < altura; y++) {
			for (let x = 0; x < largura; x++) {
				const i = y * largura + x;
				if (x + 1 < largura) comparar(i, i + 1);
				if (y + 1 < altura) comparar(i, i + largura);
			}
		}
		for (let i = 0; i < forca.length; i++) {
			const f = 1 - forca[i]!;
			if (f === 1) continue;
			for (let c = i * 3; c < i * 3 + 3; c++) this.cores[c] = this.cores[c]! * f;
		}
	}

	/** Traço por cima de tudo, em pixels da tela. */
	traco(x0: number, y0: number, x1: number, y1: number, grossura: number, c: Cor): void {
		const { largura, altura } = this;
		const r = grossura / 2;
		const dx = x1 - x0, dy = y1 - y0;
		const q = dx * dx + dy * dy || 1;
		for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - r)); y <= Math.min(altura - 1, Math.max(y0, y1) + r); y++) {
			for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - r)); x <= Math.min(largura - 1, Math.max(x0, x1) + r); x++) {
				const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / q));
				if (Math.hypot(x - x0 - t * dx, y - y0 - t * dy) > r) continue;
				this.cores.set(c, (y * largura + x) * 3);
			}
		}
	}

	reduzir(): Imagem {
		const largura = Math.floor(this.largura / N), altura = Math.floor(this.altura / N);
		const pixels = new Uint8Array(largura * altura * 4);
		for (let y = 0; y < altura; y++) {
			for (let x = 0; x < largura; x++) {
				const o = (y * largura + x) * 4;
				for (let c = 0; c < 3; c++) {
					let soma = 0;
					for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) soma += this.cores[((y * N + j) * this.largura + x * N + i) * 3 + c]!;
					pixels[o + c] = Math.min(255, Math.round(soma / (N * N)));
				}
				pixels[o + 3] = 255;
			}
		}
		return { largura, altura, pixels };
	}
}

const acaso = (a: number, b: number, c: number) => {
	const h = Math.imul(Math.imul(a + 374, 668265263) ^ Math.imul(b + 91, 374761393) ^ Math.imul(c + 17, 1274126177), 1103515245);
	return ((h ^ (h >>> 15)) & 255) / 255;
};

/** Quanto escurecer o ponto (h, v), em dezesseis avos, conforme o material. */
function tramar(t: Trama | "topo", h: number, v: number, semente: number): number {
	switch (t) {
		case "liso": return 1;
		case "tabuas": {
			const linha = Math.floor(v / 4);
			return v - linha * 4 > 3.3 ? 0.84 : 0.97 + 0.06 * acaso(linha, 0, semente & 7);
		}
		case "tronco": return 0.84 + 0.24 * acaso(Math.floor(h / 2), 0, 5);
		case "topo": return Math.floor(Math.max(Math.abs(h - 8), Math.abs(v - 8))) % 3 === 2 ? 0.84 : 1;
		case "tijolos": {
			const linha = Math.floor(v / 4);
			return v - linha * 4 > 3.2 || (h + (linha % 2) * 4) % 8 > 7.2 ? 1.22 : 0.96 + 0.08 * acaso(linha, Math.floor((h + (linha % 2) * 4) / 8), semente);
		}
		case "blocao": {
			const linha = Math.floor(v / 8);
			return v - linha * 8 > 7.2 || (h + (linha % 2) * 8) % 16 > 15.2 ? 0.76 : 1;
		}
		case "pedregulho": return 0.8 + 0.3 * acaso(Math.floor((h + (Math.floor(v / 4) % 2) * 2) / 4), Math.floor(v / 4), semente);
		case "folhas": return 0.72 + 0.42 * acaso(Math.floor(h / 2), Math.floor(v / 2), semente);
		case "la": return 0.95 + 0.08 * acaso(Math.floor(h / 2), Math.floor(v / 2), semente);
	}
}

// ---------------------------------------------------------------- desenho

/** Quartos de volta para o canto de onde se olha virar o sudeste, o único que a câmera conhece. */
const VOLTAS = { sudeste: 0, nordeste: 1, noroeste: 2, sudoeste: 3 } as const;

/**
 * Desenha a obra vista de um canto, ou em planta. `piso` é a altura do chão cortado na planta:
 * 0 é o térreo; para outro andar, a camada em que se pisa.
 */
export function desenhar(p: Projeto, vista: Vista, piso = 0): Imagem {
	const planta = vista === "planta";
	const obra = planta ? p : girar(p, VOLTAS[vista]);
	const margem = planta ? 1 : 2;
	const X = obra.tamanho.x + margem * 2, Z = obra.tamanho.z + margem * 2, Y = Math.max(1, obra.tamanho.y);

	const grade = new Map<number, Tipo>();
	const lugar = (x: number, y: number, z: number) => (y + 1) * X * Z + (z + margem) * X + x + margem;
	const ver = (x: number, y: number, z: number) =>
		x < -margem || z < -margem || x >= X - margem || z >= Z - margem ? undefined : grade.get(lugar(x, y, z));
	const celulas: { x: number; y: number; z: number; tipo: Tipo }[] = [];
	for (const b of obra.blocos) {
		if (planta && (b.y < piso || b.y > piso + 2)) continue;
		if (b.x < 0 || b.y < 0 || b.z < 0 || b.x >= obra.tamanho.x || b.y >= Y || b.z >= obra.tamanho.z) continue;
		const tipo = tipoDe(b.estado);
		if (tipo.caixas.length === 0) continue;
		grade.set(lugar(b.x, b.y, b.z), tipo);
		celulas.push({ x: b.x, y: b.y, z: b.z, tipo });
	}
	if (piso === 0) {
		const gramado: Tipo = { id: "gramado", props: {}, material: GRAMADO, caixas: [cx(0, 0, 0, 16, 16, 16, GRAMADO)], cheio: true, opaco: true, ligado: false };
		for (let x = -margem; x < obra.tamanho.x + margem; x++) for (let z = -margem; z < obra.tamanho.z + margem; z++) {
			if (grade.has(lugar(x, 0, z))) continue;
			grade.set(lugar(x, 0, z), gramado);
			celulas.push({ x, y: 0, z, tipo: gramado });
		}
	}

	// Eixos para um bloco de largura 1 (na vista de canto, meio losango); a altura é a de quem olha 30 graus de cima.
	const alto = 1.2247;
	const eixos = planta
		? { x: { x: 1, y: 0, d: 0 }, y: { x: 0, y: 0, d: 1 }, z: { x: 0, y: 1, d: 0 } }
		: { x: { x: 1, y: 0.5, d: 0.6124 }, y: { x: 0, y: -alto, d: 0.5 }, z: { x: -1, y: 0.5, d: 0.6124 } };
	let esquerda = Infinity, direita = -Infinity, topo = Infinity, fundo = -Infinity;
	for (const c of celulas) {
		const px = c.x * eixos.x.x + c.z * eixos.z.x, py = c.x * eixos.x.y + c.y * eixos.y.y + c.z * eixos.z.y;
		esquerda = Math.min(esquerda, planta ? px : px - 1);
		direita = Math.max(direita, px + 1);
		topo = Math.min(topo, planta ? py : py - alto);
		fundo = Math.max(fundo, py + 1);
	}
	if (celulas.length === 0) esquerda = topo = 0, direita = fundo = 1;
	const largo = direita - esquerda, comprido = fundo - topo;
	const folga = 12;
	let e = Math.min(planta ? BLOCO_MAXIMO : BLOCO_MAXIMO / 2, (LADO - folga * 2) / largo, (LADO - folga * 2) / comprido);
	// Largura inteira por bloco deixa as linhas iguais entre si.
	if (e > 6) e = Math.floor(e);
	const s = e * N;
	const esticar = (i: Eixo): Eixo => ({ x: i.x * s, y: i.y * s, d: i.d });
	const camera: Camera = {
		x: esticar(eixos.x), y: esticar(eixos.y), z: esticar(eixos.z),
		ox: folga * N - esquerda * s, oy: folga * N - topo * s,
	};
	const tela = new Tela((Math.ceil(largo * e) + folga * 2) * N, (Math.ceil(comprido * e) + folga * 2) * N, camera);

	const vidros: { lado: Lado; c: Caixa; x: number; y: number; z: number; bloco: number; d: number }[] = [];
	const tapado = (tipo: Tipo, x: number, y: number, z: number) => {
		const v = ver(x, y, z);
		return v !== undefined && (v.opaco || (v.material.alfa !== undefined && v.cheio && v.id === tipo.id));
	};
	celulas.forEach(({ x, y, z, tipo }, bloco) => {
		const viz: Vizinho = (r) => ver(x + PASSO[r].x, y, z + PASSO[r].z);
		const escondido = [tapado(tipo, x, y + 1, z), tapado(tipo, x, y, z + 1), tapado(tipo, x + 1, y, z)] as const;
		if (!planta && tipo.cheio && escondido.every(Boolean)) return;
		const caixas = tipo.ligado ? formas(tipo.id, tipo.props, tipo.material, viz) : tipo.caixas;
		const acima = planta ? ver(x, y + 1, z) : undefined;
		for (const crua of caixas) {
			const c = planta ? paraPlanta(crua, tipo, y - piso, acima) : crua;
			for (const lado of planta ? [0] as const : [0, 1, 2] as const) {
				const encosta = lado === 0 ? c.y1 === 16 : lado === 1 ? c.z1 === 16 : c.x1 === 16;
				// Na planta os móveis encolhem, e o piso em volta deles aparece.
				if (!planta && encosta && escondido[lado]) continue;
				if (c.material.alfa === undefined) tela.face(lado, c, x, y, z, bloco);
				else vidros.push({ lado, c, x, y, z, bloco, d: (x + c.x1 / 16 + z + c.z1 / 16) * 0.6124 + (y + c.y1 / 16) * 0.5 });
			}
		}
	});
	tela.contornar(s);
	// Vidro por último e do fundo para a frente: ele deixa ver o que já está pintado atrás.
	vidros.sort((a, b) => a.d - b.d);
	for (const v of vidros) tela.face(v.lado, v.c, v.x, v.y, v.z, v.bloco);
	if (planta) anotar(tela, camera, obra, piso, s);
	return tela.reduzir();
}

/** Na planta, o piso fica desbotado, o que foi cortado na altura da cabeça escurece e vidro vira uma faixa azul. */
function paraPlanta(c: Caixa, tipo: Tipo, camada: number, acima: Tipo | undefined): Caixa {
	if (tipo.id === "gramado") return c;
	if (tipo.material.alfa !== undefined && tipo.id !== "water") {
		const engrossar = (a: number, b: number) => (b - a < 6 ? [a - 2, b + 2] as const : [a, b] as const);
		const [x0, x1] = engrossar(c.x0, c.x1), [z0, z1] = engrossar(c.z0, c.z1);
		return { ...c, x0, x1, z0, z1, material: VIDRO_NA_PLANTA };
	}
	const m = c.material;
	const pintar = (f: (cor: Cor) => Cor): Material => ({ ...m, cor: f(m.cor), ...(m.topo ? { topo: f(m.topo) } : {}) });
	if (camada === 0) return { ...c, material: guardarTom(m, "piso", () => pintar((k) => misturar(k, [255, 255, 255], 0.5))) };
	if (camada === 2 && tipo.cheio) return { ...c, material: guardarTom(m, "corte", () => ({ ...pintar((k) => clarear(k, 0.62)), trama: "liso" })) };
	if (camada === 1 && tipo.cheio && acima && (acima.cheio || acima.material.alfa !== undefined)) return { ...c, material: guardarTom(m, "peitoril", () => pintar((k) => clarear(k, 0.8))) };
	// Bloco inteiro sem nada em cima é móvel: a folga em volta o separa da parede.
	if (camada === 1 && tipo.cheio) return { ...c, x0: Math.max(1, c.x0), z0: Math.max(1, c.z0), x1: Math.min(15, c.x1), z1: Math.min(15, c.z1) };
	return c;
}

/** O contorno compara materiais por identidade: o mesmo tom precisa ser sempre o mesmo objeto. */
const TONS = { piso: new WeakMap<Material, Material>(), corte: new WeakMap<Material, Material>(), peitoril: new WeakMap<Material, Material>() };
function guardarTom(m: Material, qual: keyof typeof TONS, fazer: () => Material): Material {
	let t = TONS[qual].get(m);
	if (!t) TONS[qual].set(m, t = fazer());
	return t;
}

/** Arco de abertura das portas e seta da entrada, como em planta de arquiteto. */
function anotar(tela: Tela, k: Camera, p: Projeto, piso: number, s: number): void {
	const em = (x: number, z: number) => [k.ox + x * s, k.oy + z * s] as const;
	const linha = (a: readonly [number, number], b: readonly [number, number], grossura: number, c: Cor) => tela.traco(a[0], a[1], b[0], b[1], grossura, c);
	for (const b of p.blocos) {
		if (b.y !== piso + 1 || !/_door\[/.test(b.estado)) continue;
		const { props } = lerEstado(b.estado);
		const f = props.facing as Rumo;
		if (!RUMOS.includes(f) || props.half === "upper") continue;
		const dobra = virar(f, props.hinge === "right" ? 1 : -1);
		// Da dobradiça, a folha varre um quarto de círculo para dentro da célula.
		const frente = PASSO[f], lado = PASSO[dobra];
		const gx = b.x + 0.5 + lado.x * 0.5 - frente.x * 0.4, gz = b.z + 0.5 + lado.z * 0.5 - frente.z * 0.4;
		let antes: readonly [number, number] | undefined;
		for (let i = 0; i <= 10; i++) {
			const a = (i / 10) * (Math.PI / 2);
			const c = Math.cos(a) * 0.86, d = Math.sin(a) * 0.86;
			const ponto = em(gx - lado.x * c + frente.x * d, gz - lado.z * c + frente.z * d);
			if (antes) linha(antes, ponto, s / 22, [70, 50, 34]);
			antes = ponto;
		}
		linha(em(gx - lado.x * 0.05, gz - lado.z * 0.05), antes!, s / 12, [70, 50, 34]);
	}
	if (piso !== 0 || !RUMOS.includes(p.entrada.rumo)) return;
	const { x, z } = PASSO[p.entrada.rumo];
	const mx = p.entrada.x + 0.5, mz = p.entrada.z + 0.5;
	const ponta = em(mx + x * 0.36, mz + z * 0.36);
	const vermelho: Cor = [206, 70, 44];
	linha(em(mx - x * 0.36, mz - z * 0.36), ponta, s / 10, vermelho);
	for (const d of [-0.26, 0.26]) linha(em(mx + x * 0.08 + z * d, mz + z * 0.08 + x * d), ponta, s / 10, vermelho);
}

export function paraPng(i: Imagem): Buffer {
	const linha = i.largura * 4;
	const cru = Buffer.alloc((linha + 1) * i.altura);
	for (let y = 0; y < i.altura; y++) cru.set(i.pixels.subarray(y * linha, (y + 1) * linha), y * (linha + 1) + 1);
	const cabeca = Buffer.alloc(13);
	cabeca.writeUInt32BE(i.largura, 0);
	cabeca.writeUInt32BE(i.altura, 4);
	cabeca.set([8, 6, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pedaco("IHDR", cabeca), pedaco("IDAT", deflateSync(cru)), pedaco("IEND", Buffer.alloc(0)),
	]);
}

function pedaco(tipo: string, dados: Buffer): Buffer {
	const corpo = Buffer.concat([Buffer.from(tipo, "latin1"), dados]);
	const sai = Buffer.alloc(corpo.length + 8);
	sai.writeUInt32BE(dados.length, 0);
	sai.set(corpo, 4);
	sai.writeUInt32BE(crc32(corpo), corpo.length + 4);
	return sai;
}
