import type { Pos } from "@golem/corpo";
import type { BlocoDoProjeto, Estado, Projeto } from "./contrato.ts";
import { escreverEstado, lerEstado } from "./estados.ts";
import { formaDe } from "./blocos.ts";
import { completar, plantaDoEstilo } from "./estilos.ts";
import { gerar } from "./planta.ts";

/**
 * Construções malucas: esculturas grandes, feitas por contas em vez de paredes e telhados.
 * Aqui y=0 é a camada do gramado, a frente é o norte (z negativo) e o meio da peça fica perto de x=0, z=0.
 */
export const MALUCAS = ["dragao", "navio", "cogumelo", "polvo", "bule", "golem", "ilha", "foguete", "avesso", "arvore"] as const;
export type Maluca = (typeof MALUCAS)[number];

type P = readonly [x: number, y: number, z: number];
/** Um bloco só, ou uma conta que escolhe o bloco de cada célula. Sem resposta, a célula fica como estava. */
type Tinta = Estado | ((x: number, y: number, z: number) => Estado | undefined);

/** Sempre o mesmo número entre 0 e 1 para a mesma célula. */
function sorte(x: number, y: number, z: number): number {
	let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
/** Vários blocos parecidos, salpicados. O primeiro aparece mais. */
const mistura = (...b: readonly Estado[]) => (x: number, y: number, z: number): Estado => {
	const s = sorte(x, y, z);
	return s < 0.62 ? b[0]! : b[1 + Math.floor(((s - 0.62) / 0.38) * (b.length - 1))]!;
};
const PEDRA = mistura("stone_bricks", "cracked_stone_bricks", "mossy_stone_bricks", "cobblestone");
const soma = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vezes = (a: P, n: number): P => [a[0] * n, a[1] * n, a[2] * n];
const longe = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Curva macia que passa por todos os pontos; `t` vai de 0 a 1. */
function curva(p: readonly P[], t: number): P {
	const s = Math.min(p.length - 1.000001, Math.max(0, t * (p.length - 1)));
	const i = Math.floor(s), u = s - i;
	const [a, b, c, d] = [p[Math.max(0, i - 1)]!, p[i]!, p[i + 1]!, p[Math.min(p.length - 1, i + 2)]!];
	const n = (k: 0 | 1 | 2) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u ** 3);
	return [n(0), n(1), n(2)];
}

class Escultura {
	readonly #celulas = new Map<string, BlocoDoProjeto>();
	entrada: P = [0, 1, 0];

	ver(x: number, y: number, z: number): Estado | undefined { return this.#celulas.get(`${x},${y},${z}`)?.estado; }
	por(x: number, y: number, z: number, tinta: Tinta): this {
		[x, y, z] = [Math.round(x), Math.round(y), Math.round(z)];
		const estado = typeof tinta === "string" ? tinta : tinta(x, y, z);
		if (estado !== undefined && y >= 0) this.#celulas.set(`${x},${y},${z}`, { x: x + 0, y, z: z + 0, estado });
		return this;
	}
	tirar(x0: number, y0: number, z0: number, x1 = x0, y1 = y0, z1 = z0): this {
		for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) this.#celulas.delete(`${x},${y},${z}`);
		return this;
	}
	caixa(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, tinta: Tinta): this {
		for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) this.por(x, y, z, tinta);
		return this;
	}
	/** Tudo o que a conta aceitar, dentro da caixa. */
	onde(de: P, ate: P, dentro: (x: number, y: number, z: number) => boolean, tinta: Tinta): this {
		return this.caixa(Math.floor(de[0]), Math.floor(de[1]), Math.floor(de[2]), Math.ceil(ate[0]), Math.ceil(ate[1]), Math.ceil(ate[2]), (x, y, z) =>
			!dentro(x, y, z) ? undefined : typeof tinta === "string" ? tinta : tinta(x, y, z));
	}
	bola(c: P, r: P, tinta: Tinta, corte?: (x: number, y: number, z: number) => boolean): this {
		return this.onde(soma(c, vezes(r, -1)), soma(c, r), (x, y, z) =>
			((x - c[0]) / r[0]) ** 2 + ((y - c[1]) / r[1]) ** 2 + ((z - c[2]) / r[2]) ** 2 <= 1 && (!corte || corte(x, y, z)), tinta);
	}
	/** Corpo redondo de pé: o raio muda com a altura. Com `parede`, é oco. */
	torno(cx: number, cz: number, y0: number, y1: number, raio: (y: number) => number, tinta: Tinta, parede = Infinity): this {
		for (let y = y0; y <= y1; y++) {
			const r = raio(y), l = Math.ceil(r);
			for (let x = cx - l; x <= cx + l; x++) for (let z = cz - l; z <= cz + l; z++) {
				const d = Math.hypot(x - cx, z - cz);
				if (d <= r && d > r - parede) this.por(x, y, z, tinta);
			}
		}
		return this;
	}
	/** Mangueira que segue uma curva. A tinta também sabe em que altura da curva está e de que lado da mangueira. */
	tubo(pontos: readonly P[], raio: (t: number) => number, tinta: Estado | ((x: number, y: number, z: number, t: number, lado: P) => Estado | undefined)): this {
		let tamanho = 0;
		for (let i = 1; i < pontos.length; i++) tamanho += longe(pontos[i - 1]!, pontos[i]!);
		const n = Math.ceil(tamanho * 3);
		const perto = new Map<string, { p: P; t: number; lado: P; d: number }>();
		for (let i = 0; i <= n; i++) {
			const t = i / n, c = curva(pontos, t), r = Math.max(0.6, raio(t)), l = Math.ceil(r);
			const [cx, cy, cz] = [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])];
			for (let x = cx - l; x <= cx + l; x++) for (let y = cy - l; y <= cy + l; y++) for (let z = cz - l; z <= cz + l; z++) {
				const d = longe([x, y, z], c) / r;
				if (d > 1 && !(x === cx && y === cy && z === cz)) continue;
				const k = `${x},${y},${z}`, ja = perto.get(k);
				if (!ja || d < ja.d) perto.set(k, { p: [x, y, z], t, lado: [(x - c[0]) / r, (y - c[1]) / r, (z - c[2]) / r], d });
			}
		}
		for (const { p, t, lado } of perto.values()) this.por(...p, typeof tinta === "string" ? tinta : (x, y, z) => tinta(x, y, z, t, lado));
		return this;
	}
	linha(a: P, b: P, tinta: Tinta): this { return this.tubo([a, b], () => 0.6, typeof tinta === "string" ? tinta : (x, y, z) => tinta(x, y, z)); }
	/** Pano esticado entre três pontos. */
	pano(a: P, b: P, c: P, tinta: Tinta): this {
		const n = Math.ceil(Math.max(longe(a, b), longe(b, c), longe(a, c)) * 2.5);
		for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) this.por(...soma(soma(vezes(a, i / n), vezes(b, j / n)), vezes(c, (n - i - j) / n)), tinta);
		return this;
	}
	/** Torre redonda com andar embaixo, ameias ou telhado em bico, e janelas acesas. */
	torre(cx: number, cz: number, y0: number, altura: number, r: number, parede: Tinta, telha?: Tinta): this {
		const topo = y0 + altura;
		this.torno(cx, cz, y0, y0, () => r, parede).torno(cx, cz, y0 + 1, topo, () => r, parede, 1.3);
		for (let y = y0 + 4; y < topo - 1; y += 6) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			const [x, z] = [cx + dx * Math.floor(r), cz + dz * Math.floor(r)];
			this.por(x, y, z, "yellow_stained_glass").por(x, y + 1, z, "yellow_stained_glass").por(x - dx, y, z - dz, "sea_lantern");
		}
		this.torno(cx, cz, topo, topo, () => r + 1, parede);
		if (telha) {
			const alto = Math.round(r * 2.6);
			this.torno(cx, cz, topo + 1, topo + alto, (y) => (r + 1.4) * (1 - (y - topo - 1) / alto), telha);
			return this.por(cx, topo + alto + 1, cz, "lightning_rod");
		}
		return this.torno(cx, cz, topo + 1, topo + 1, () => r + 1, (x, y, z) => ((x + z) % 2 === 0 ? (typeof parede === "string" ? parede : parede(x, y, z)) : undefined), 1.2);
	}
	/** Escada de mão, do pé ao topo, com um poste atrás. `atras` diz de que lado fica o poste. */
	subida(x: number, z: number, y0: number, y1: number, poste: Tinta, atras: 1 | -1 = 1): this {
		return this.caixa(x, y0, z + atras, x, y1, z + atras, poste).caixa(x, y0, z, x, y1, z, `ladder[facing=${atras === 1 ? "north" : "south"}]`);
	}
	porta(x: number, y: number, z: number, madeira: string): this {
		for (const half of ["lower", "upper"]) this.por(x, y + (half === "upper" ? 1 : 0), z, `${madeira}_door[facing=south,half=${half}]`);
		return this;
	}
	juntar(p: Projeto, em: P): this {
		for (const b of p.blocos) this.por(b.x + em[0], b.y + em[1], b.z + em[2], b.estado);
		return this;
	}

	/** Tira o miolo que ninguém vê e o que ficou solto no ar, e põe tudo a partir do zero. */
	projeto(nome: string): Projeto & { soltos: number } {
		const cheio = (x: number, y: number, z: number) => {
			const e = this.ver(x, y, z);
			return e !== undefined && formaDe(e) === "cheio" && !/glass|leaves|ice$|water/.test(e);
		};
		const visiveis = new Map([...this.#celulas].filter(([, b]) => {
			for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
				// Olhar também as quinas deixa a casca inteiriça: só pelas faces, ela se soltaria nas rampas.
				if (Math.abs(i) + Math.abs(j) + Math.abs(k) < 3 && !cheio(b.x + i, b.y + j, b.z + k)) return true;
			}
			return false;
		}));
		const presos = new Set<string>();
		const fila = [...visiveis].filter(([, b]) => b.y <= 1).map(([k]) => k);
		for (const k of fila) presos.add(k);
		for (let i = 0; i < fila.length; i++) {
			const b = visiveis.get(fila[i]!)!;
			for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
				const k = `${b.x + dx},${b.y + dy},${b.z + dz}`;
				if (visiveis.has(k) && !presos.has(k)) { presos.add(k); fila.push(k); }
			}
		}
		const ficam = [...visiveis].filter(([k]) => presos.has(k)).map(([, b]) => b);
		const menor = (k: "x" | "z") => ficam.reduce((m, b) => Math.min(m, b[k]), Infinity);
		const maior = (k: keyof Pos) => ficam.reduce((m, b) => Math.max(m, b[k]), -Infinity);
		const [mx, mz] = [menor("x"), menor("z")];
		return {
			nome, estilo: "maluca", tamanho: { x: maior("x") - mx + 1, y: maior("y") + 1, z: maior("z") - mz + 1 },
			blocos: ficam.map((b) => ({ ...b, x: b.x - mx, z: b.z - mz })).sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x),
			vazios: [], entrada: { x: Math.round(this.entrada[0]) - mx, y: 1, z: Math.round(this.entrada[2]) - mz, rumo: "south" }, soltos: visiveis.size - ficam.length,
		};
	}
}

/** Um dragão vermelho enrolado numa torre em ruínas, de asas abertas e cuspindo fogo. */
function dragao(): Escultura {
	const e = new Escultura();
	e.torre(0, 0, 0, 27, 6, PEDRA);
	e.porta(0, 1, -6, "dark_oak").tirar(0, 1, -5, 0, 2, -5).subida(0, 4, 1, 27, "stone_bricks");
	const escama = mistura("red_concrete", "red_terracotta", "red_nether_bricks", "red_wool");
	const volta = (g: number, y: number, r = 9.6): P => [Math.cos(g) * r, y, Math.sin(g) * r];
	const corpo: P[] = [[24, 1, 8], [19, 1.5, 13], [12, 2.5, 13]];
	for (let i = 0; i <= 12; i++) corpo.push(volta(0.9 + (i / 12) * Math.PI * 3.35, 4 + i * 1.95));
	corpo.push([-2, 31, 7], [0, 33, 2], [0, 37, -3], [0, 43, -5], [0, 47, -9], [0, 47, -13]);
	const grosso = (t: number) => (t < 0.55 ? 0.7 + (t / 0.55) * 2.4 : t < 0.86 ? 3.1 + Math.sin(((t - 0.55) / 0.31) * Math.PI) * 0.8 : 3.1 - ((t - 0.86) / 0.14) * 1);
	e.tubo(corpo, grosso, (x, y, z, _, lado) => (lado[1] < -0.45 ? "orange_terracotta" : escama(x, y, z)));
	// Espinhos nas costas, um pouco maiores no meio do corpo.
	for (let t = 0.05; t < 0.97; t += 0.022) {
		const c = curva(corpo, t);
		for (let j = 0; j < (t > 0.4 ? 2 : 1); j++) e.por(c[0], Math.floor(c[1] + grosso(t)) + 1 + j, c[2], "blackstone");
	}
	for (const s of [-1, 1]) {
		const ombro: P = [s * 2.5, 34, 3], cotovelo: P = [s * 13, 46, 7];
		const pontas: P[] = [[s * 33, 45, 3], [s * 31, 34, 10], [s * 23, 27, 14], [s * 12, 25, 13]];
		const pele = mistura("orange_terracotta", "red_terracotta", "orange_terracotta");
		for (let i = 0; i < 3; i++) e.pano(cotovelo, pontas[i]!, pontas[i + 1]!, pele);
		e.pano(ombro, cotovelo, pontas[3]!, pele);
		for (const p of pontas) e.tubo([cotovelo, soma(vezes(soma(cotovelo, p), 0.5), [0, 1.5, 0]), p], (t) => 1 - t * 0.4, "red_nether_bricks");
		e.tubo([ombro, [s * 7, 41, 5], cotovelo], (t) => 2 - t * 0.7, escama).por(cotovelo[0], cotovelo[1] + 2, cotovelo[2], "bone_block").por(cotovelo[0], cotovelo[1] + 3, cotovelo[2], "bone_block");
		// Patas agarradas na beira da torre.
		e.tubo([[s * 2.5, 32, 0], [s * 6, 32, -3], [s * 5, 28.5, -6]], () => 1.4, escama);
		for (const d of [-1, 0, 1]) e.linha([s * 5 + d * 1.5, 28, -7], [s * 5 + d * 1.5, 25, -8], "bone_block");
		e.tubo([[s * 1.8, 49, -13], [s * 3, 52, -10], [s * 3.5, 54, -5]], (t) => 1.2 - t * 0.6, "bone_block");
	}
	e.bola([0, 47.5, -14], [3.6, 3, 4.6], escama).bola([0, 47.5, -19], [2.6, 1.9, 5], escama);
	e.tubo([[0, 45.5, -14], [0, 43.5, -18], [0, 42.8, -22]], (t) => 2 - t * 0.7, (x, y, z, _, l) => (l[1] > 0.45 ? "pink_terracotta" : escama(x, y, z)));
	for (const s of [-1, 1]) {
		for (const z of [-18, -20, -22]) e.por(s * 2, 45.4, z, "bone_block");
		e.por(s * 3, 49, -16, "shroomlight").por(s * 3, 49, -17, "black_concrete").por(s * 3, 50, -16, "red_nether_bricks").por(s, 49, -23, "black_concrete");
	}
	const fogo = (x: number, y: number, z: number) => { const q = sorte(x, y, z); return q < 0.35 ? "orange_stained_glass" : q < 0.6 ? "yellow_stained_glass" : q < 0.8 ? "red_stained_glass" : q < 0.92 ? "shroomlight" : "magma_block"; };
	e.tubo([[0, 45, -21], [0, 43, -27], [1, 38, -33], [-1, 32, -38]], (t) => 0.9 + Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.75) * 3.2, (x, y, z, t) => (t > 0.75 && sorte(z, x, y) < (t - 0.75) * 2.4 ? undefined : fogo(x, y, z)));
	e.entrada = [0, 1, -7];
	return e;
}

/** Navio de madeira pendurado num balão listrado, preso ao chão pela âncora e por uma torre de atracar. */
function navio(): Escultura {
	const e = new Escultura(), Y = 20, L = 18;
	const casco = mistura("spruce_planks", "dark_oak_planks", "stripped_spruce_log[axis=z]");
	const largura = (z: number, y: number) => {
		const ponta = z < 0 ? 1 - (Math.abs(z) / (L + (y - Y) * 0.6)) ** 2.2 : 1 - (z / (L + 4)) ** 4;
		return 6.4 * Math.max(0, ponta) * Math.sqrt(Math.max(0, (y - Y + 0.6) / 7.6));
	};
	for (let y = Y; y <= Y + 7; y++) for (let z = -L - 5; z <= L; z++) {
		const w = largura(z, y);
		if (w <= 0.3) continue;
		for (let x = -Math.round(w); x <= Math.round(w); x++) {
			const beira = Math.abs(x) >= Math.round(w) - 1 || z === L || largura(z - 1, y) < Math.abs(x) - 0.5 || y <= Y + 1;
			if (y === Y + 7 && !beira) continue;
			if (beira) e.por(x, y, z, y === Y + 5 ? "gold_block" : y === Y + 6 ? "red_terracotta" : casco);
			else if (y === Y + 6) e.por(x, y, z, "oak_planks");
		}
	}
	// Amurada, castelo de popa com camarote e janelão, e a carranca.
	for (let z = -L - 4; z <= L; z++) {
		const w = Math.round(largura(z, Y + 7));
		if (w > 0) for (const s of [-1, 1]) e.por(s * w, Y + 8, z, z % 6 === 0 ? "lantern" : "dark_oak_fence");
	}
	e.caixa(-5, Y + 7, 9, 5, Y + 11, L, (x, y, z) => (Math.abs(x) === 5 || z === 9 || z === L ? (y === Y + 9 && (z % 3 === 1 || (z === L && x % 2 === 0)) ? "yellow_stained_glass" : casco(x, y, z)) : undefined));
	e.caixa(-6, Y + 12, 8, 6, Y + 12, L + 1, "dark_oak_planks").tirar(0, Y + 7, 9, 0, Y + 8, 9).porta(0, Y + 7, 9, "spruce");
	for (let x = -6; x <= 6; x++) for (let z = 8; z <= L + 1; z++) if (Math.abs(x) === 6 || z === L + 1 || (z === 8 && Math.abs(x) > 1)) e.por(x, Y + 13, z, "dark_oak_fence");
	e.por(0, Y + 11, 13, "lantern[hanging=true]").por(3, Y + 7, 16, "chest[facing=north]").por(-3, Y + 7, 16, "crafting_table");
	e.por(0, Y + 13, 15, "dark_oak_fence").por(0, Y + 14, 15, "dark_oak_trapdoor[facing=north,half=bottom]");
	e.tubo([[0, Y + 7, -L - 3], [0, Y + 9, -L - 7], [0, Y + 12, -L - 9]], (t) => 1.2 - t * 0.5, "gold_block");
	// Asas de lona e hélice.
	for (const s of [-1, 1]) {
		e.pano([s * 6, Y + 5, -6], [s * 6, Y + 5, 6], [s * 17, Y + 8, 8], "white_wool").pano([s * 6, Y + 5, -6], [s * 17, Y + 8, 8], [s * 16, Y + 8, 1], "white_wool");
		for (const z of [-6, 0, 6]) e.linha([s * 6, Y + 5, z], [s * 17, Y + 8, 4 + z * 0.6], "stripped_dark_oak_log[axis=x]");
	}
	e.caixa(0, Y + 4, L + 1, 0, Y + 4, L + 3, "iron_block");
	for (let i = -5; i <= 5; i++) e.por(i, Y + 4 + (i > 0 ? 1 : i < 0 ? -1 : 0), L + 3, "stripped_birch_log[axis=x]").por(i > 0 ? -1 : 1, Y + 4 + i, L + 3, "stripped_birch_log").por(0, Y + 4 + Math.sign(i), L + 3, "iron_block");
	// Balão: gomos vermelhos e brancos, com faixa dourada.
	const B = Y + 27;
	e.bola([0, B, 0], [9.5, 8.5, 20], (x, y, z) => (Math.abs(y - B) < 1 ? "yellow_wool" : Math.floor((z + 40) / 4) % 2 === 0 ? "red_wool" : "white_wool"));
	for (const s of [-1, 1]) {
		e.pano([0, B, 17], [0, B + s * 9, 25], [0, B + s * 2, 26], "red_wool").pano([0, B, 17], [s * 9, B, 25], [s * 2, B, 26], "red_wool");
		for (const z of [-12, -5, 2, 8]) {
			const w = Math.round(largura(z, Y + 7));
			e.caixa(s * w, Y + 9, z, s * w, B - 1, z, (x, y, q) => (e.ver(x, y, q) ? undefined : "dark_oak_fence")).por(s * w, Y + 8, z, "dark_oak_log");
			if (w < 6) continue;
			e.caixa(Math.min(s * w, 0), Y + 18, z, Math.max(s * w, 0), Y + 18, z, (x, y, q) => (e.ver(x, y, q) ? undefined : "dark_oak_fence"));
		}
	}
	// Âncora, com a corrente até a proa, e o cais de subir.
	e.caixa(0, 3, -L - 1, 0, Y + 4, -L - 1, (x, y, z) => (e.ver(x, y, z) ? undefined : "iron_chain"));
	e.caixa(0, 1, -L - 1, 0, 3, -L - 1, "polished_blackstone").caixa(-2, 1, -L - 1, 2, 1, -L - 1, "polished_blackstone");
	for (const s of [-1, 1]) e.por(s * 3, 1, -L - 1, "polished_blackstone").por(s * 3, 2, -L - 1, "polished_blackstone").por(s, 3, -L - 1, "polished_blackstone");
	const C = -11;
	for (const x of [C - 2, C + 2]) for (const z of [-2, 2]) e.caixa(x, 0, z, x, Y + 7, z, "spruce_log");
	for (const y of [7, 14, Y + 7]) e.caixa(C - 2, y, -2, C + 2, y, 2, (x, _, z) => (x === C && z === 0 ? undefined : "spruce_planks"));
	e.caixa(C, 1, 1, C, Y + 7, 1, "spruce_log").caixa(C, 1, 0, C, Y + 7, 0, "ladder[facing=north]").caixa(C + 2, Y + 7, -1, -6, Y + 7, 1, "spruce_planks");
	for (const z of [-2, 2]) for (let x = C - 2; x <= C + 2; x++) e.por(x, Y + 8, z, "spruce_fence");
	e.tirar(-7, Y + 8, -1, -5, Y + 9, 1);
	e.entrada = [C, 1, -3];
	return e;
}

/** Castelo em cima do chapéu de um cogumelo gigante. Sobe-se por dentro do pé. */
function cogumelo(): Escultura {
	const e = new Escultura(), Y = 23;
	const pe = (y: number) => 5.2 + 4 * Math.exp(-y / 3) + 1.5 * Math.exp((y - Y) / 3);
	e.torno(0, 0, 0, Y + 2, pe, "mushroom_stem").torno(0, 0, 1, Y + 2, () => 3.4, () => "air");
	e.onde([-3, 1, -3], [3, Y + 2, 3], (x, _, z) => Math.hypot(x, z) <= 3.4, () => undefined);
	// Chapéu: em cima vermelho com pintas, embaixo lâminas claras e luz.
	const pintas: P[] = [[14, 27, -8], [-15, 28, -5], [3, 27, -18], [-9, 28, 15], [15, 28, 9], [18, 25, 0], [-18, 25, 6], [-10, 26, -15], [5, 26, 18]];
	e.bola([0, Y, 0], [21, 10, 21], (x, y, z) => (y === Y ? (Math.floor(((Math.atan2(z, x) + Math.PI) / Math.PI) * 14) % 2 === 0 ? "birch_planks" : "mushroom_stem") : pintas.some((p) => longe(p, [x, y, z]) < 3.3) ? "white_wool" : "red_mushroom_block"), (_, y) => y >= Y);
	for (let i = 0; i < 12; i++) e.por(Math.cos((i * Math.PI) / 6) * 13, Y, Math.sin((i * Math.PI) / 6) * 13, "shroomlight");
	const T = Y + 8;
	e.torno(0, 0, T - 3, T, () => 13, PEDRA).tirar(-2, 1, -2, 2, T, 2);
	e.onde([-13, T + 1, -13], [13, T + 6, 13], (x, y, z) => Math.max(Math.abs(x), Math.abs(z)) === 9 && (y < T + 6 || (x + z) % 2 === 0), PEDRA);
	for (const x of [-9, 9]) for (const z of [-9, 9]) e.torre(x, z, T, 10, 3, PEDRA, mistura("purple_terracotta", "purple_wool", "purple_concrete"));
	e.torre(0, 3, T, 19, 5, PEDRA, mistura("purple_terracotta", "purple_wool", "purple_concrete"));
	// Portão com arco, portas e bandeiras compridas.
	e.caixa(-3, T + 1, -10, 3, T + 7, -8, PEDRA).tirar(-1, T + 1, -10, 1, T + 4, -8);
	for (const s of [-1, 1]) e.caixa(s * 2, T + 3, -11, s * 2, T + 6, -11, "purple_wool").por(s * 2, T + 2, -11, "yellow_wool").por(s * 3, T + 8, -9, "lantern");
	e.tirar(0, T + 1, -2, 0, T + 2, -1).porta(0, T + 1, -2, "dark_oak");
	// Por dentro: escada de mão no miolo do pé até o pátio, com luz.
	e.torno(0, 0, 0, 0, () => 3.4, "polished_andesite").tirar(0, 1, -10, 0, 2, -3).porta(0, 1, -5, "birch").subida(0, 2, 1, T, "mushroom_stem");
	for (let y = 4; y < T; y += 6) e.por(3, y, 0, "shroomlight").por(-3, y, 0, "shroomlight");
	e.caixa(0, T + 1, 3, 0, T + 1, 3, "stone_bricks");
	// Filhotes em volta.
	for (const [x, z, h, r, cor] of [[13, -9, 6, 4, "brown"], [-14, -6, 9, 5, "red"], [12, 11, 4, 3, "red"], [-10, 12, 5, 4, "brown"]] as const) {
		e.torno(x, z, 0, h, () => 1.3, "mushroom_stem").bola([x, h, z], [r, r * 0.75, r], (a, b, c) => (sorte(a, b, c) < 0.12 && cor === "red" ? "white_wool" : `${cor}_mushroom_block`), (_, y) => y >= h);
	}
	e.entrada = [0, 1, -10];
	return e;
}

/** Polvo de cartola: um tentáculo ergue um barquinho e outro segura um lampião. */
function polvo(): Escultura {
	const e = new Escultura();
	const pele = mistura("magenta_terracotta", "purple_terracotta", "magenta_wool", "purple_wool");
	const ventosa = mistura("pink_terracotta", "pink_wool");
	const braco = (pontos: P[], grosso = 2.8) => e.tubo(pontos, (t) => grosso * (1 - t) ** 0.7 + 0.7, (x, y, z, t, l) => (l[1] < -0.35 || (t > 0.55 && Math.hypot(l[0], l[2]) > 0.55 && (l[0] * x + l[2] * z) < -0.3) ? ventosa(x, y, z) : pele(x, y, z)));
	for (let i = 0; i < 8; i++) {
		const g = (i / 8) * Math.PI * 2 + Math.PI / 8, d = (r: number, y: number, torto = 0): P => [Math.cos(g + torto) * r, y, Math.sin(g + torto) * r];
		if (i === 4) braco([d(4, 7), d(12, 4), d(19, 8), d(21, 17), d(19, 27)]);
		else if (i === 7) braco([d(4, 7), d(11, 4), d(17, 9), d(19, 17), d(16, 22), d(14, 20)]);
		else { const s = i % 2 === 0 ? 1 : -1; braco([d(4, 7), d(10, 4), d(16, 1.8), d(22, 1.6, 0.12 * s), d(26, 2, 0.3 * s), d(25, 3.4, 0.46 * s), d(22, 4.4, 0.42 * s)]); }
	}
	e.bola([0, 9, 0], [7.6, 5.5, 7.6], pele).bola([0, 19, 1.5], [9.6, 10.5, 9.6], pele);
	for (const [x, y, z] of [[6, 25, -4], [-7, 23, 5], [3, 27, 5], [8, 18, 6], [-8, 17, -2]] as const) e.bola([x, y, z], [2.2, 2.2, 2.2], (a, b, c) => (e.ver(a, b, c) ? "pink_terracotta" : undefined));
	for (const s of [-1, 1]) {
		e.bola([s * 4.2, 15.5, -7], [3, 3.4, 2.6], "white_concrete").bola([s * 3.8, 15.2, -8.7], [1.7, 2.1, 1.6], "black_concrete").por(s * 4 + 1, 17, -10, "sea_lantern");
		e.tubo([[s * 1.8, 20, -8.4], [s * 4.5, 20.6, -8], [s * 7, 19.3, -6]], () => 0.8, "purple_concrete");
	}
	e.tubo([[-3, 10.5, -7.6], [0, 9.4, -8.6], [3, 10.5, -7.6]], () => 0.8, "black_concrete");
	// Cartola um pouco de lado.
	const chapeu = (y: number): P => [(y - 28) * 0.16, y, 1.5];
	for (let y = 28; y <= 37; y++) e.torno(Math.round(chapeu(y)[0]), 2, y, y, () => (y === 28 ? 8 : 5.3), y === 29 || y === 30 ? "red_wool" : "black_wool");
	// O barquinho lá no alto e o lampião.
	const [bx, by, bz] = [Math.round(Math.cos(Math.PI * 1.125) * 19), 28, Math.round(Math.sin(Math.PI * 1.125) * 19)];
	for (let z = -5; z <= 5; z++) for (let x = -2; x <= 2; x++) if (Math.abs(x) <= 2.6 - Math.abs(z) * 0.36) e.por(bx + x, by, bz + z, "spruce_planks");
	for (let z = -6; z <= 6; z++) for (const s of [-1, 1]) { const w = Math.max(0, Math.round(3.3 - Math.abs(z) * 0.5)); e.por(bx + s * w, by + 1, bz + z, "dark_oak_planks"); if (Math.abs(z) > 4) e.caixa(bx - w, by + 1, bz + z, bx + w, by + 1, bz + z, "dark_oak_planks"); }
	e.caixa(bx, by + 1, bz, bx, by + 9, bz, "stripped_spruce_log").pano([bx, by + 8, bz - 1], [bx, by + 3, bz - 1], [bx, by + 3, bz - 5], "white_wool").pano([bx, by + 8, bz + 1], [bx, by + 3, bz + 1], [bx, by + 3, bz + 4], "white_wool");
	const g = (7 / 8) * Math.PI * 2 + Math.PI / 8, [lx, lz] = [Math.round(Math.cos(g) * 14), Math.round(Math.sin(g) * 14)];
	e.caixa(lx, 16, lz, lx, 19, lz, (x, y, z) => (e.ver(x, y, z) ? undefined : "iron_chain")).caixa(lx - 1, 13, lz - 1, lx + 1, 15, lz + 1, (x, y, z) => (y === 14 ? "yellow_stained_glass" : "polished_blackstone")).por(lx, 14, lz, "glowstone");
	e.entrada = [0, 1, -16];
	return e;
}

/** Casa dentro de um bule, que serve chá numa xícara. Dois andares, porta, janelas redondas. */
function bule(): Escultura {
	const e = new Escultura(), C = 11;
	const flor = (g: number, y: number) => { const q = (((g / (Math.PI * 2)) * 10) % 1) - 0.5, h = (y - C) / 4.4; return q * q * 8 + h * h; };
	const louca: Tinta = (x, y, z) => {
		const g = Math.atan2(z, x) + Math.PI, f = flor(g, y);
		if (y === 3 || y === 4 || y === 18 || y === 17) return "blue_concrete";
		return f < 0.12 ? "yellow_concrete" : f < 0.62 ? "light_blue_concrete" : f < 0.95 ? "blue_concrete" : "white_concrete";
	};
	const dentro = (x: number, y: number, z: number, m: number) => (x / (13 - m)) ** 2 + ((y - C) / (10.5 - m)) ** 2 + (z / (13 - m)) ** 2 <= 1;
	e.torno(0, 0, 0, 2, () => 8, "blue_concrete");
	e.onde([-13, 1, -13], [13, 21, 13], (x, y, z) => dentro(x, y, z, 0), louca);
	e.onde([-13, 3, -13], [13, 19, 13], (x, y, z) => dentro(x, y, z, 1.6), "air");
	// Tampa com botão, bico e asa.
	e.torno(0, 0, 20, 23, (y) => 7.5 - (y - 20) * 1.7, (_, y) => (y === 20 ? "blue_concrete" : "white_concrete")).bola([0, 25.4, 0], [2, 2, 2], "gold_block");
	e.tubo([[-11, 8, 0], [-16, 10, 0], [-19, 15, 0], [-22, 20, 0]], (t) => 3.2 - t * 1.3, (x, y, z, t) => (t > 0.93 ? "gold_block" : "white_concrete"));
	e.tubo([[11, 17, 0], [17, 18.5, 0], [20, 14, 0], [18, 8, 0], [11.5, 6, 0]], () => 1.5, (x, y, z, t) => (t > 0.1 && t < 0.9 && Math.floor(t * 20) % 5 === 0 ? "gold_block" : "blue_concrete"));
	// Chá caindo na xícara, com pires e vapor.
	const X = -28;
	e.tubo([[-23, 20, 0], [-26, 19, 0], [X, 14, 0], [X, 4, 0]], () => 1.1, "orange_stained_glass");
	e.torno(X, 0, 0, 1, (y) => 9 + y, (x, y, z) => (Math.hypot(x - X, z) > 8.6 ? "blue_concrete" : "white_concrete"));
	const xicara = (y: number) => 3.5 + Math.sqrt(y - 1) * 1.5;
	e.torno(X, 0, 2, 2, () => 4, "white_concrete").torno(X, 0, 2, 9, xicara, (_, y) => (y === 9 ? "gold_block" : y === 6 ? "blue_concrete" : "white_concrete"), 1.5);
	e.torno(X, 0, 7, 7, (y) => xicara(y) - 1.4, (x, _, z) => (sorte(x, 0, z) < 0.3 ? "yellow_stained_glass" : "orange_stained_glass")).torno(X, 0, 6, 6, (y) => xicara(y) - 1.4, "orange_terracotta");
	e.tubo([[X, 8, -6], [X, 8.5, -10], [X, 5, -11], [X, 4, -6]], () => 1, "blue_concrete");
	// Biscoitos no pires, um torrão de açúcar.
	e.torno(X + 3, 8, 2, 2, () => 2, mistura("brown_terracotta", "brown_concrete")).caixa(X - 4, 2, 7, X - 3, 3, 8, "quartz_block");
	// Por dentro: dois pisos, porta com degrau, janelas redondas.
	for (const y of [3, 11]) e.onde([-13, y, -13], [13, y, 13], (x, q, z) => dentro(x, q, z, 1), (x, _, z) => (x === 0 && z === 8 && y === 11 ? "air" : "birch_planks"));
	e.subida(0, 8, 4, 11, "birch_log");
	for (const [y, m] of [[7, 13], [14, 13]] as const) for (const [dx, dz] of [[1, 0], [0, 1], [0, -1]] as const) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
		if (Math.hypot(i, j) > 2.3 || (dz === -1 && y === 7)) continue;
		for (let r = m; r > 7; r--) { const [x, z] = [dx * r + dz * i, dz * r + dx * i]; if (e.ver(x, y + j, z) && e.ver(x, y + j, z) !== "air") { e.por(x, y + j, z, Math.hypot(i, j) > 1.6 ? "gold_block" : "light_blue_stained_glass"); if (!dentro(x, y + j, z, 1.6)) continue; break; } }
	}
	e.caixa(-1, 3, -13, 1, 3, -9, "birch_planks").caixa(-2, 4, -12, 2, 7, -10, "blue_concrete").tirar(-1, 4, -12, 1, 6, -9).caixa(-1, 4, -11, 1, 6, -11, "white_concrete").porta(0, 4, -11, "birch");
	e.caixa(-1, 2, -14, 1, 2, -13, "smooth_quartz_slab[type=top]").caixa(-1, 1, -15, 1, 1, -14, "smooth_quartz").caixa(-1, 1, -16, 1, 1, -16, "smooth_quartz_slab");
	e.por(-7, 4, 5, "crafting_table").por(-7, 4, 4, "furnace[facing=east]").por(7, 4, 5, "chest[facing=west]").por(-5, 12, 6, "white_bed[facing=south,part=foot]").por(-5, 12, 7, "white_bed[facing=south,part=head]");
	for (const [x, y, z] of [[0, 10, 0], [5, 10, 0], [-5, 10, 0], [0, 19, 0]] as const) e.por(x, y, z, "lantern[hanging=true]");
	for (const [x, z] of [[8, 0], [-8, 0], [0, -7]] as const) e.por(x, 12, z, "lantern");
	e.entrada = [0, 1, -17];
	return e;
}

/** O golem de ferro do jogo, um bloco para cada pontinho dele. Tem porta no pé, uma sala no peito e outra na cabeça. */
function golem(): Escultura {
	const e = new Escultura();
	const ferro = mistura("light_gray_concrete", "iron_block", "smooth_stone", "light_gray_wool");
	const limo = (x: number, y: number, z: number) => sorte(Math.floor(x / 2), Math.floor(y / 3), Math.floor(z / 2)) < 0.07 + Math.max(0, 14 - y) * 0.008;
	const lata: Tinta = (x, y, z) => (limo(x, y, z) ? (sorte(x, y, z) < 0.7 ? "moss_block" : "mossy_cobblestone") : ferro(x, y, z));
	for (const s of [-1, 1]) e.caixa(s === 1 ? 2 : -7, 1, -3, s === 1 ? 7 : -2, 16, 2, (x, y, z) => (y === 16 || y === 1 ? "gray_concrete" : lata(x, y, z)));
	e.caixa(-5, 17, -3, 5, 21, 3, (x, y, z) => (y % 2 === 0 ? "gray_concrete" : lata(x, y, z)));
	e.caixa(-9, 22, -6, 9, 33, 5, lata);
	// Rachadura, rebites e a trepadeira que desce do ombro.
	for (const [x, y] of [[-3, 32], [-2, 31], [-2, 30], [-1, 29], [-2, 28], [-3, 27], [-1, 28], [0, 27], [0, 26]] as const) e.por(x, y, -6, "gray_concrete");
	for (const x of [-8, 8]) for (const y of [23, 32]) e.por(x, y, -7, "polished_blackstone_button[face=wall,facing=north]");
	const cipo: P[] = [[8, 33, -5], [7, 34, -6], [6, 31, -7], [7, 27, -7], [5, 24, -7], [6, 20, -4], [6, 15, -4], [5, 10, -4]];
	e.tubo(cipo, () => 0.7, (x, y, z) => (sorte(x, y, z) < 0.35 ? "flowering_azalea_leaves[persistent=true]" : "azalea_leaves[persistent=true]"));
	// Braços: um caído, outro erguido com uma papoula.
	e.caixa(-14, 5, -3, -10, 34, 2, lata).caixa(-14, 5, -3, -10, 6, 2, "gray_concrete");
	e.caixa(10, 25, -3, 14, 34, 2, lata).caixa(10, 25, -17, 14, 30, -4, lata).caixa(10, 25, -18, 14, 30, -18, "gray_concrete");
	e.caixa(12, 31, -16, 12, 40, -16, "green_wool").por(11, 34, -16, "green_wool").por(10, 35, -16, "green_wool").por(13, 36, -16, "green_wool").por(14, 37, -16, "green_wool");
	e.bola([12, 43, -16], [3.6, 3.6, 1.6], mistura("red_wool", "red_concrete")).bola([12, 43, -17], [1.3, 1.3, 1.3], "black_wool");
	// Cabeça, com nariz, sobrancelha e os olhos vermelhos acesos.
	e.caixa(-4, 34, -9, 4, 44, 0, lata).caixa(-1, 34, -12, 1, 38, -10, mistura("light_gray_terracotta", "light_gray_concrete"));
	e.caixa(-4, 41, -9, 4, 41, -9, "gray_concrete");
	for (const s of [-1, 1]) e.caixa(s * 2 - (s > 0 ? 0 : 1), 39, -9, s * 2 + (s > 0 ? 1 : 0), 40, -9, "red_stained_glass").caixa(s * 2 - (s > 0 ? 0 : 1), 39, -8, s * 2 + (s > 0 ? 1 : 0), 40, -8, "redstone_block");
	// Salas: do pé ao peito e do peito à cabeça.
	e.caixa(3, 1, -2, 6, 21, 1, "air").caixa(-7, 23, -4, 7, 32, 3, "air").caixa(-3, 35, -7, 3, 43, -1, "air");
	e.caixa(3, 0, -2, 6, 0, 1, "spruce_planks").caixa(-7, 22, -4, 7, 22, 3, "spruce_planks").caixa(-3, 34, -7, 3, 34, -1, "spruce_planks");
	e.subida(4, 0, 1, 22, "stone_bricks").subida(0, -2, 23, 34, "stone_bricks").caixa(4, 1, -3, 4, 2, -3, "air").porta(4, 1, -3, "spruce");
	for (const s of [-1, 1]) for (const y of [26, 29]) e.caixa(s * 6 - 1, y, 5, s * 6 + 1, y + 1, 5, "light_blue_stained_glass").caixa(s * 6 - 1, y, 4, s * 6 + 1, y + 1, 4, "air");
	for (const [x, y, z] of [[6, 7, 1], [6, 14, 1], [6, 20, -2]] as const) e.por(x, y, z, "sea_lantern");
	for (const x of [-5, 5]) e.por(x, 32, 0, "lantern[hanging=true]");
	e.por(2, 43, -4, "lantern[hanging=true]").por(-6, 23, 2, "chest[facing=east]").por(-6, 23, 0, "crafting_table").por(-6, 23, -1, "furnace[facing=east]");
	e.por(6, 23, 1, "red_bed[facing=south,part=foot]").por(6, 23, 2, "red_bed[facing=south,part=head]");
	e.entrada = [4, 1, -4];
	return e;
}

/** Um pedaço de campo que flutua, com casinha, cerejeira, cristais por baixo e uma cachoeira por onde se sobe. */
function ilha(): Escultura {
	const e = new Escultura(), Y = 26;
	const beira = (x: number, z: number) => { const g = Math.atan2(z, x); return 17 + Math.sin(g * 3 + 1) * 1.8 + Math.sin(g * 5) * 1.2; };
	for (let x = -21; x <= 21; x++) for (let z = -21; z <= 21; z++) {
		const d = Math.hypot(x, z) / beira(x, z);
		if (d > 1) continue;
		const fundo = Math.round((1 - d ** 1.4) * 15 + sorte(x, 1, z) * 3 + (sorte(Math.floor(x / 2), 2, Math.floor(z / 2)) > 0.8 ? 3 * (1 - d) : 0)) + 1;
		for (let i = 0; i <= fundo; i++) e.por(x, Y - i, z, i === 0 ? "grass_block" : i <= 2 ? "dirt" : mistura("stone", "andesite", "cobblestone", "tuff"));
		if (i(x, z) < 0.05 && d < 0.85) e.por(x, Y - fundo - 1, z, "amethyst_block").por(x, Y - fundo - 2, z, "amethyst_block").por(x, Y - fundo - 3, z, "amethyst_cluster[facing=down]");
		else if (i(x, z) < 0.09 && d < 0.8) e.por(x, Y - fundo - 1, z, "sea_lantern");
		const s = sorte(x, 5, z);
		if (d < 0.93 && s < 0.2) e.por(x, Y + 1, z, s < 0.03 ? "poppy" : s < 0.06 ? "oxeye_daisy" : s < 0.09 ? "cornflower" : "short_grass");
	}
	const casa = gerar(plantaDoEstilo(completar({ modelo: "pastor" }), ["cherry", "spruce", "dark_oak"]));
	const [cx, cz] = [-11, -4];
	e.tirar(cx - 1, Y + 1, cz - 3, cx + casa.tamanho.x, Y + 3, cz + casa.tamanho.z).juntar(casa, [cx, Y, cz]);
	for (let z = cz + casa.entrada.z; z > -14; z--) e.por(cx + casa.entrada.x, Y, z, "dirt_path").tirar(cx + casa.entrada.x, Y + 1, z);
	// Cerejeira torta.
	e.tirar(5, Y + 1, 3, 12, Y + 1, 9).tubo([[9, Y, 6], [9, Y + 4, 6], [7, Y + 8, 5], [8, Y + 11, 4]], (t) => 1.5 - t * 0.6, "cherry_wood").tubo([[8, Y + 6, 5.5], [12, Y + 9, 8]], () => 0.8, "cherry_wood");
	for (const [x, y, z, r] of [[7, Y + 13, 4, 5], [12, Y + 11, 8, 4], [3, Y + 11, 2, 3.6], [9, Y + 11, -1, 3.6]] as const) e.bola([x, y, z], [r, r * 0.65, r], (a, b, c) => (e.ver(a, b, c) || sorte(a, b, c) < 0.07 ? undefined : "cherry_leaves[persistent=true]"));
	// Laguinho com a saída para o norte: a água cai sozinha até a bacia no chão.
	const zf = Math.round(-beira(9, -14));
	let zq = -9;
	while (Math.hypot(9, zq - 1) <= beira(9, zq - 1) && zq > zf - 4) zq--;
	e.onde([4, Y, -10], [13, Y, -3], (x, _, z) => Math.hypot(x - 9, (z + 6) * 1.2) <= 3.6, "water").tirar(5, Y + 1, -10, 13, Y + 1, -3);
	for (let z = -9; z >= zq; z--) e.por(9, Y, z, "water").tirar(8, Y + 1, z, 10, Y + 1, z);
	for (let z = -9; z >= zq; z--) for (const x of [8, 10]) if (!e.ver(x, Y, z)) e.por(x, Y, z, "mossy_cobblestone");
	for (let z = -9; z >= zq; z--) if (!e.ver(9, Y - 1, z)) e.por(9, Y - 1, z, "stone");
	const queda = zq - 1;
	e.torno(9, queda, 0, 1, () => 4.6, mistura("mossy_cobblestone", "stone", "cobblestone")).torno(9, queda, 1, 1, () => 3.3, "water");
	// Quatro correntes compridas, presas em pedras.
	for (const [x, z] of [[-13, -7], [13, 6], [-9, 12], [2, -15]] as const) {
		let y = Y;
		while (e.ver(x, y - 1, z)) y--;
		e.caixa(x, 2, z, x, y - 1, z, "iron_chain").bola([x, 0, z], [2.4, 2.2, 2.4], mistura("mossy_cobblestone", "stone", "andesite"));
	}
	e.entrada = [9, 1, queda - 6];
	return e;
	function i(x: number, z: number): number { return sorte(x, 9, z); }
}

/** Foguete de desenho animado saindo do chão, com a torre de lançamento ao lado. */
function foguete(): Escultura {
	const e = new Escultura(), Y = 10, H = 34;
	const raio = (y: number) => { const t = (y - Y) / H; return t < 0.55 ? 3.6 + Math.sin((t / 0.55) * Math.PI * 0.5) * 3 : 6.6 * Math.sqrt(Math.max(0, 1 - ((t - 0.55) / 0.45) ** 2)); };
	e.torno(0, 0, Y, Y + H, raio, (x, y, z) => {
		const t = (y - Y) / H;
		if (t > 0.74) return "red_concrete";
		if (Math.abs(t - 0.72) < 0.02 || Math.abs(t - 0.1) < 0.02) return "light_gray_concrete";
		return t < 0.24 && t > 0.12 ? ((Math.floor((Math.atan2(z, x) + Math.PI) / (Math.PI / 4)) + Math.floor((y - Y) / 2)) % 2 === 0 ? "red_concrete" : "white_concrete") : "white_concrete";
	});
	e.torno(0, 0, Y + 2, Y + 27, (y) => raio(y) - 1.5, "air").torno(0, 0, Y - 2, Y - 1, (y) => 3 + (Y - y) * 0.5, "gray_concrete").por(0, Y + H + 1, 0, "end_rod").por(0, Y + H, 0, "gold_block");
	// Três aletas; a quarta ficaria na frente da porta.
	for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1]] as const) for (let y = 3; y <= Y + 12; y++) {
		const fora = y < 9 ? 11 : 11 - (y - 9) * 0.45, dentro = y < 8 ? 7 + (8 - y) * 0.5 : 2.5;
		for (let r = Math.ceil(dentro); r <= fora; r++) for (const l of [0, 1]) if (l === 0 || r > fora - 1.2) e.por(dx * r + (dx === 0 ? l : 0), y, dz * r + (dz === 0 ? l : 0), r > fora - 1.2 ? "red_nether_bricks" : "red_concrete");
	}
	// Escotilhas.
	for (const y of [Y + 13, Y + 21]) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (Math.hypot(i, j) <= 2.4) {
		for (let z = -8; z < -2; z++) if (e.ver(i, y + j, z) && e.ver(i, y + j, z) !== "air") { e.por(i, y + j, z, Math.hypot(i, j) > 1.5 ? "gold_block" : "light_blue_stained_glass"); if (Math.hypot(i, j) <= 1.5) e.por(i, y + j, z + 1, "air"); break; }
	}
	// Por dentro: três pisos, escada e luz.
	for (const y of [Y + 1, Y + 10, Y + 18]) e.torno(0, 0, y, y, (q) => raio(q) - 1, (x, _, z) => (x === 0 && z === 3 && y > Y + 1 ? "air" : "smooth_quartz")).por(3, y + 1, 0, "sea_lantern").por(-3, y + 1, 0, "sea_lantern");
	e.subida(0, 3, Y + 2, Y + 18, "light_gray_concrete");
	e.por(0, Y + 19, -3, "lever[face=floor,facing=north]").por(-1, Y + 19, -3, "observer[facing=north]").por(1, Y + 19, -3, "lightning_rod").por(-2, Y + 11, 2, "chest[facing=north]");
	// Fogo e fumaça.
	const fogo = (x: number, y: number, z: number) => { const s = sorte(x, y, z); return s < 0.4 ? "orange_stained_glass" : s < 0.7 ? "yellow_stained_glass" : s < 0.85 ? "shroomlight" : "red_stained_glass"; };
	e.torno(0, 0, 1, Y - 3, (y) => 1.6 + Math.sin((y / (Y - 2)) * Math.PI) * 1.8, fogo);
	for (const [x, y, z, r] of [[4, 1, 3, 3.4], [-5, 1, 2, 3.8], [0, 1, -4, 3], [7, 1, -3, 2.8], [-6, 1, -5, 3], [2, 1, 8, 3.4], [-9, 1, 6, 2.6], [10, 1, 4, 2.4], [-4, 2, 7, 2.6]] as const) e.bola([x, y, z], [r, r * 0.85, r], (a, b, c) => (e.ver(a, b, c) ? undefined : sorte(a, b, c) < 0.75 ? "white_wool" : "light_gray_wool"));
	// Torre de lançamento, a leste, com ponte até a porta.
	const X = 15, topo = Y + 26;
	for (const x of [X, X + 4]) for (const z of [-2, 2]) e.caixa(x, 0, z, x, topo, z, "red_terracotta");
	for (let y = 6; y <= topo; y += 6) e.caixa(X, y, -2, X + 4, y, 2, (x, _, z) => (x === X + 2 && z === 0 ? undefined : "smooth_stone"));
	for (let y = 1; y <= topo; y++) for (const z of [-2, 2]) { const k = y % 8; e.por(X + (k < 4 ? k : 8 - k), y, z, (a, b, c) => (e.ver(a, b, c) ? undefined : "iron_bars")); }
	e.caixa(X + 2, 1, 1, X + 2, topo, 1, "light_gray_concrete").caixa(X + 2, 1, 0, X + 2, topo, 0, "ladder[facing=north]");
	const P = 18;
	e.caixa(5, P, -1, X, P, 1, "smooth_stone").caixa(5, P + 1, -1, X, P + 1, -1, "iron_bars").caixa(5, P + 1, 1, X, P + 1, 1, "iron_bars").caixa(4, P + 1, 0, 8, P + 2, 0, "air").por(5, P, 0, "smooth_quartz").por(4, P, 0, "smooth_quartz").por(3, P, 0, "smooth_quartz");
	e.caixa(5, topo - 2, 0, X, topo - 2, 0, "light_gray_concrete").por(X + 2, topo + 1, 1, "redstone_block").por(X + 2, topo + 2, 1, "lightning_rod");
	e.entrada = [X + 2, 1, -4];
	return e;
}

/** A estalagem caiu do céu de telhado para baixo. Até a árvore do quintal está ao contrário. */
function avesso(): Escultura {
	const e = new Escultura();
	const casa = gerar(plantaDoEstilo(completar({ modelo: "estalagem" }), ["birch", "spruce", "dark_oak"]));
	const H = casa.tamanho.y, troca: Record<string, string> = { top: "bottom", bottom: "top", upper: "lower", lower: "upper", true: "false", false: "true" };
	for (const b of casa.blocos) {
		const { id, props } = lerEstado(b.estado);
		// Brasa, vaso, tapete e tocha de chão não se seguram no teto.
		if (/campfire|carpet|pressure_plate|^torch$|flower_pot|potted|ladder|fern|poppy|grass$|snow$/.test(id)) continue;
		const p = { ...props };
		for (const k of ["half", "type", "hanging"]) if (p[k] !== undefined && troca[p[k]!]) p[k] = troca[p[k]!]!;
		if (/_stairs$/.test(id) && !p.half) p.half = "top";
		if (/_slab$/.test(id) && !p.type) p.type = "top";
		if (id === "lantern" && !p.hanging) p.hanging = "true";
		e.por(b.x, H - 1 - b.y, b.z, escreverEstado(id, p));
	}
	const { x: X, z: Z } = casa.tamanho;
	// O gramado que veio junto, ainda preso no piso.
	for (let x = -3; x < X + 3; x++) for (let z = -3; z < Z + 3; z++) {
		const d = Math.hypot(Math.max(0, -x, x - X + 1), Math.max(0, -z, z - Z + 1));
		if (d + sorte(x, 0, z) > 1.6) continue;
		if (!e.ver(x, H - 1, z)) e.por(x, H - 1, z, "dirt");
		const meio = Math.hypot((x - X / 2) / X, (z - Z / 2) / Z);
		for (let i = 0; i < 4 * (0.62 - meio) + sorte(x, 1, z) * 1.4; i++) e.por(x, H + i, z, mistura("dirt", "coarse_dirt", "rooted_dirt"));
	}
	// Buraco da queda, com terra jogada em volta.
	for (let x = -4; x < X + 4; x++) for (let z = -4; z < Z + 4; z++) if (!e.ver(x, 1, z) && sorte(x, 3, z) < 0.18) e.por(x, 1, z, mistura("coarse_dirt", "cobblestone"));
	const [ax, az] = [-3, 1];
	e.caixa(ax - 1, H - 1, az - 1, 0, H, az + 1, (x, y, z) => (e.ver(x, y, z) ? undefined : y === H ? "dirt" : "dirt")).tubo([[ax, H, az], [ax, H - 6, az], [ax + 1, H - 9, az]], (t) => 1.3 - t * 0.4, "oak_log").bola([ax + 1, H - 11, az], [4.4, 3.6, 4.4], (a, b, c) => (e.ver(a, b, c) || sorte(a, b, c) < 0.06 ? undefined : "oak_leaves[persistent=true]"));
	// Sobe-se por uma escada de mão até a porta.
	const porta = casa.blocos.find((b) => /_door\[/.test(b.estado) && /half=lower/.test(b.estado) && b.z < Z / 2)!;
	const base = H - 1 - porta.y - 1;
	e.caixa(porta.x - 1, base - 1, porta.z - 3, porta.x + 1, base - 1, porta.z - 1, (x, y, z) => (e.ver(x, y, z) && z === porta.z - 1 ? undefined : "spruce_planks")).caixa(porta.x, base, porta.z - 3, porta.x, base + 1, porta.z - 1, "air");
	e.caixa(porta.x, 1, porta.z - 4, porta.x, base - 1, porta.z - 4, "ladder[facing=north]").caixa(porta.x, 0, porta.z - 3, porta.x, base - 1, porta.z - 3, "spruce_log");
	e.entrada = [porta.x, 1, porta.z - 6];
	return e;
}

/** Árvore enorme com casinhas redondas nos galhos, uma escada que dá a volta no tronco e pontes. */
function arvore(): Escultura {
	const e = new Escultura(), T = 34;
	const casca = mistura("oak_wood", "spruce_wood", "oak_wood", "dark_oak_wood");
	const tronco = (y: number) => 4.4 + 4.5 * Math.exp(-y / 3.5) - (y / T) * 1.2;
	e.torno(0, 0, 0, T, tronco, casca);
	for (let i = 0; i < 7; i++) { const g = i * 0.9 + 0.2; e.tubo([[Math.cos(g) * 5, 5, Math.sin(g) * 5], [Math.cos(g) * 9, 2, Math.sin(g) * 9], [Math.cos(g + 0.2) * 14, 0.4, Math.sin(g + 0.2) * 14]], (t) => 2 - t * 1.3, casca); }
	const folha = mistura("oak_leaves[persistent=true]", "azalea_leaves[persistent=true]", "flowering_azalea_leaves[persistent=true]", "oak_leaves[persistent=true]");
	const galhos: { g: number; y: number; l: number; h: number }[] = [{ g: 0.3, y: 17, l: 16, h: 5 }, { g: 2.3, y: 21, l: 17, h: 5 }, { g: 4.3, y: 25, l: 16, h: 5 }, { g: 5.4, y: 30, l: 14, h: 8 }, { g: 1.3, y: 31, l: 13, h: 9 }, { g: 3.3, y: 32, l: 13, h: 9 }];
	for (const { g, y, l, h } of galhos) {
		const [c, s] = [Math.cos(g), Math.sin(g)];
		e.tubo([[c * 2, y, s * 2], [c * l * 0.5, y + h * 0.35, s * l * 0.5], [c * l, y + h, s * l]], (t) => 2.3 - t * 1.2, casca);
	}
	for (const [x, y, z, r] of [[0, T + 9, 0, 11], [9, T + 6, -7, 8], [-10, T + 6, 5, 8], [8, T + 5, 9, 8], [-8, T + 6, -9, 8]] as const) e.bola([x, y, z], [r, r * 0.62, r], (a, b, c) => (e.ver(a, b, c) || sorte(a, b, c) < 0.08 ? undefined : folha(a, b, c)));
	// Uma casinha na ponta de cada um dos três galhos de baixo.
	galhos.slice(0, 3).forEach(({ g, y, l, h }, n) => {
		const [x, z, p] = [Math.round(Math.cos(g) * l), Math.round(Math.sin(g) * l), y + h + 1];
		const telha = ["red_terracotta", "blue_terracotta", "yellow_terracotta"][n]!;
		e.torno(x, z, p, p, () => 5.4, "spruce_planks").torno(x, z, p - 1, p - 1, () => 3.4, "stripped_oak_wood").torno(x, z, p + 1, p + 5, () => 3.9, (a, b, c) => (b === p + 1 || b === p + 5 ? "stripped_dark_oak_wood" : a % 3 === 0 || c % 3 === 0 ? "stripped_oak_wood" : "white_terracotta"), 1.3);
		e.torno(x, z, p + 6, p + 11, (q) => 5.4 * (1 - (q - p - 6) / 6.2), telha).por(x, p + 5, z, "lantern[hanging=true]");
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			// A porta fica virada para o tronco.
			const praDentro = Math.abs(x) > Math.abs(z) ? dx === -Math.sign(x) && dz === 0 : dz === -Math.sign(z) && dx === 0;
			if (praDentro) e.tirar(x + dx * 3, p + 1, z + dz * 3, x + dx * 3, p + 2, z + dz * 3);
			else e.por(x + dx * 3, p + 3, z + dz * 3, "yellow_stained_glass");
		}
		e.torno(x, z, p + 1, p + 1, () => 5.4, (a, b, c) => (e.ver(a, b, c) || Math.hypot(a, c) < Math.hypot(x, z) - 3.4 ? undefined : "spruce_fence"), 1);
		// Ponte de tábuas até o tronco.
		e.tubo([[Math.cos(g) * 6, p, Math.sin(g) * 6], [Math.cos(g) * (l - 4), p, Math.sin(g) * (l - 4)]], () => 1.2, (a, b, c) => (b === p && !/wood|log/.test(e.ver(a, b, c) ?? "") ? "spruce_planks" : undefined));
		for (const d of [-1, 1]) e.caixa(x + d * 4, p - 3, z, x + d * 4, p - 1, z, (a, b, c) => (e.ver(a, b, c) ? undefined : b === p - 3 ? "lantern[hanging=true]" : "iron_chain"));
	});
	// Escada em volta do tronco: meio bloco a cada passo, até a casinha mais alta.
	const passos = 2 * 31;
	for (let i = 0; i < passos; i++) {
		const y = 1 + Math.floor(i / 2), g = -Math.PI / 2 + i * 0.19;
		for (const r of [tronco(y) + 0.6, tronco(y) + 1.5, tronco(y) + 2.4]) e.por(Math.cos(g) * r, y, Math.sin(g) * r, (a, b, c) => (e.ver(a, b, c) ? undefined : `spruce_slab[type=${i % 2 === 0 ? "bottom" : "top"}]`));
		for (let k = 1; k <= 3; k++) for (const r of [tronco(y) + 1.5, tronco(y) + 2.4]) { const [a, b, c] = [Math.round(Math.cos(g) * r), y + k, Math.round(Math.sin(g) * r)]; if (/wood|fence/.test(e.ver(a, b, c) ?? "")) e.tirar(a, b, c); }
	}
	e.entrada = [0, 1, -15];
	return e;
}

const FAZER: Readonly<Record<Maluca, readonly [nome: string, fazer: () => Escultura]>> = {
	dragao: ["dragão na torre", dragao], navio: ["navio voador", navio], cogumelo: ["castelo no cogumelo", cogumelo], polvo: ["polvo de cartola", polvo], bule: ["casa no bule de chá", bule],
	golem: ["golem gigante", golem], ilha: ["ilha flutuante", ilha], foguete: ["foguete", foguete], avesso: ["casa de ponta-cabeça", avesso], arvore: ["árvore das casinhas", arvore],
};

/** O desenho pronto. `soltos` conta os blocos jogados fora por não encostarem em nada. */
export function maluca(qual: Maluca): Projeto & { soltos: number } {
	const [nome, fazer] = FAZER[qual];
	const p = fazer().projeto(nome);
	return { ...p, blocos: p.blocos.filter((b) => b.estado !== "air") };
}
