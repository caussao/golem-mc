import type { Pos } from "@golem/corpo";
import { ABRE_AO_CLICAR, chaoFirme, deixaLuz, formaDe, luzDe } from "./blocos.ts";
import type { BlocoDoProjeto, Estado, Projeto } from "./contrato.ts";
import { idDe } from "./estados.ts";
import type { Caixa2 } from "./vila.ts";

/** A luz de uma tocha, e quantos blocos ela alcança: monstro nasce onde a luz de bloco é 0. */
const TOCHA = 14;
const ALCANCE = TOCHA - 1;
/** Quanto se entra por baixo de telhado, copa ou beirada a partir do céu aberto. Descer custa mais: caverna não é assunto daqui. */
const ENTRA = 10;
const DESCER = 4;

const LUZ = 1;
/** Um bicho cabe nesta célula. */
const CABE = 2;
/** Monstro nasce em cima deste bloco. */
const NASCE = 4;
/** Uma tocha se apoia em cima deste bloco. */
const APOIA = 8;
/** Dá para pôr a tocha aqui sem quebrar nada. */
const VAGO = 16;
/** Calçada, tábua: a tocha fica melhor fora dali. */
const EVITA = 32;
const PORTA = 64;
const COPA = 128;

const SUBSTITUI = /^(air|cave_air|void_air|short_grass|tall_grass|fern|large_fern|dead_bush|leaf_litter|bush|short_dry_grass|tall_dry_grass)$/;
const LIQUIDO = /^(water|lava|bubble_column|seagrass|tall_seagrass|kelp|kelp_plant)$/;
const NAO_NASCE = /glass$|_leaves$|ice$|^(farmland|dirt_path|magma_block|barrier)$/;
const NAO_APOIA = /_leaves$|ice$|^(farmland|dirt_path|magma_block|tnt|powder_snow)$/;
const CALCADA = /^(cobblestone|gravel|stone_bricks|bricks)$|_planks$|_bricks$|_stairs$|_slab$/;

const conhecidos = new Map<Estado, number>();
/** O que importa de um bloco, em um número só. O nível da luz que ele dá vai do nono bit em diante. */
function traduzir(estado: Estado): number {
	let n = conhecidos.get(estado);
	if (n !== undefined) return n;
	const id = idDe(estado);
	const f = formaDe(estado);
	const liquido = LIQUIDO.test(id) || estado.includes("waterlogged=true");
	n = (deixaLuz(estado, f) || liquido ? LUZ : 0) | (f === "nada" && !liquido ? CABE : 0) | (chaoFirme(f) && !NAO_NASCE.test(id) ? NASCE : 0)
		| (chaoFirme(f) && !NAO_APOIA.test(id) && !ABRE_AO_CLICAR.test(id) ? APOIA : 0) | (SUBSTITUI.test(id) ? VAGO : 0) | (CALCADA.test(id) ? EVITA : 0)
		| (f === "porta" || f === "portao" ? PORTA : 0) | (id.endsWith("_leaves") ? COPA : 0) | luzDe(estado) << 8;
	conhecidos.set(estado, n);
	return n;
}

/** Um pedaço de mundo, só com o que a luz precisa. Fora dele e onde não se enxerga, tudo é parede. */
export class Cena {
	readonly min: Pos;
	readonly tam: Pos;
	readonly celulas: Uint16Array;

	constructor(min: Pos, tam: Pos) {
		this.min = min;
		this.tam = tam;
		this.celulas = new Uint16Array(tam.x * tam.y * tam.z);
	}
	dentro(p: Pos): boolean {
		const { min, tam } = this;
		return p.x >= min.x && p.y >= min.y && p.z >= min.z && p.x < min.x + tam.x && p.y < min.y + tam.y && p.z < min.z + tam.z;
	}
	indice(p: Pos): number {
		return ((p.y - this.min.y) * this.tam.z + p.z - this.min.z) * this.tam.x + p.x - this.min.x;
	}
	posicao(i: number): Pos {
		const { min, tam } = this;
		return { x: min.x + i % tam.x, y: min.y + Math.floor(i / (tam.x * tam.z)), z: min.z + Math.floor(i / tam.x) % tam.z };
	}
	por(p: Pos, estado: Estado): void {
		if (this.dentro(p)) this.celulas[this.indice(p)] = traduzir(estado);
	}
	/** Um bicho cabe nesta célula: não há bloco nem líquido nela. */
	cabe(p: Pos): boolean {
		return this.dentro(p) && (this.celulas[this.indice(p)]! & CABE) !== 0;
	}
}

export interface PedidoDeLuz {
	/** Onde não pode sobrar escuro, em coordenadas do mundo. */
	area: Caixa2;
	/** Ali não se põe nada, nem se cobra que fique claro: é de outra pessoa. */
	fora?: (p: Pos) => boolean;
	/** Ali já se tentou pôr uma tocha e não deu: o ponto continua contando como escuro, e outro lugar tem de clareá-lo. */
	evitar?: (p: Pos) => boolean;
	/** Com a madeira, a tocha vai no alto de um poste de cerca onde houver espaço. */
	poste?: string | undefined;
}

export interface PlanoDeLuz {
	blocos: BlocoDoProjeto[];
	/** Quantas tochas são. */
	tochas: number;
	/** Pontos em que monstro nasceria hoje. */
	escuros: Pos[];
	/** Os que nenhuma tocha alcança. */
	semJeito: Pos[];
}

/** As seis direções, com cuidado para não dar a volta na beirada. */
function vizinhos(c: Cena, i: number, fazer: (j: number, dy: number) => void): void {
	const { x: X, y: Y, z: Z } = c.tam;
	const camada = X * Z;
	const x = i % X;
	const z = Math.floor(i / X) % Z;
	const y = Math.floor(i / camada);
	if (x > 0) fazer(i - 1, 0);
	if (x < X - 1) fazer(i + 1, 0);
	if (z > 0) fazer(i - X, 0);
	if (z < Z - 1) fazer(i + X, 0);
	if (y > 0) fazer(i - camada, -1);
	if (y < Y - 1) fazer(i + camada, 1);
}

/** O nível de luz de bloco em cada célula, como o jogo calcula: perde 1 por bloco de distância. */
export function luzDeBloco(c: Cena): Uint8Array {
	const luz = new Uint8Array(c.celulas.length);
	const niveis: number[][] = Array.from({ length: 16 }, () => []);
	for (const [i, n] of c.celulas.entries()) if (n >> 8) {
		luz[i] = n >> 8;
		niveis[n >> 8]!.push(i);
	}
	for (let l = 15; l > 1; l--) for (const i of niveis[l]!) {
		if (luz[i] !== l) continue;
		vizinhos(c, i, (j) => {
			if (luz[j]! >= l - 1 || !(c.celulas[j]! & LUZ)) return;
			luz[j] = l - 1;
			niveis[l - 1]!.push(j);
		});
	}
	return luz;
}

/** As células a que se chega do céu aberto: o chão, os telhados, o que há debaixo de copa, varanda e telhado. */
function aCeuAberto(c: Cena): Uint8Array {
	const chega = new Uint8Array(c.celulas.length);
	const custo = new Uint8Array(c.celulas.length).fill(255);
	const camada = c.tam.x * c.tam.z;
	const filas: number[][] = Array.from({ length: ENTRA + 1 }, () => []);
	for (let coluna = 0; coluna < camada; coluna++) for (let i = coluna + (c.tam.y - 1) * camada; i >= 0; i -= camada) {
		if (!(c.celulas[i]! & (CABE | COPA | PORTA))) break;
		custo[i] = 0;
		filas[0]!.push(i);
	}
	for (let d = 0; d <= ENTRA; d++) for (const i of filas[d]!) {
		if (custo[i] !== d) continue;
		chega[i] = 1;
		vizinhos(c, i, (j, dy) => {
			const novo = d + (dy < 0 ? DESCER : 1);
			if (novo > ENTRA || custo[j]! <= novo || !(c.celulas[j]! & (CABE | PORTA))) return;
			custo[j] = novo;
			filas[novo]!.push(j);
		});
	}
	return chega;
}

/** Os pontos em que monstro pode nascer dentro da área: chão firme, dois blocos livres e nenhuma luz. */
function pontosEscuros(c: Cena, { area, fora }: PedidoDeLuz, chega: Uint8Array, luz: Uint8Array): number[] {
	const camada = c.tam.x * c.tam.z;
	const saida: number[] = [];
	for (let i = camada; i < c.celulas.length - camada; i++) {
		if (!chega[i] || luz[i] || !(c.celulas[i]! & CABE) || !(c.celulas[i + camada]! & CABE) || !(c.celulas[i - camada]! & NASCE)) continue;
		const p = c.posicao(i);
		if (p.x < area.x || p.z < area.z || p.x >= area.x + area.largura || p.z >= area.z + area.fundo || fora?.(p)) continue;
		saida.push(i);
	}
	return saida;
}

export const escurosEm = (c: Cena, pedido: PedidoDeLuz): Pos[] => pontosEscuros(c, pedido, aCeuAberto(c), luzDeBloco(c)).map((i) => c.posicao(i));

/** Um lugar de tocha. `alto`: quantas cercas vão embaixo dela. */
interface Lugar { i: number; alto: number; peso: number }

/**
 * Onde pôr tochas para não sobrar ponto escuro. Primeiro uma malha em xadrez, que é o desenho com menos tochas em
 * campo aberto; depois uma a uma, onde casa, árvore ou barranco fizeram sombra. No fim saem as que sobraram.
 */
export function planejarLuz(c: Cena, pedido: PedidoDeLuz): PlanoDeLuz {
	const { celulas, tam } = c;
	const camada = tam.x * tam.z;
	const chega = aCeuAberto(c);
	const alvos = pontosEscuros(c, pedido, chega, luzDeBloco(c));
	const escuro = new Uint8Array(celulas.length);
	for (const i of alvos) escuro[i] = 1;

	/** Até onde o chão desce em volta: quem está bem acima disso está num telhado. */
	const topo = new Int32Array(camada).fill(-1);
	for (let coluna = 0; coluna < camada; coluna++) for (let y = tam.y - 1; y >= 0; y--) if (!(celulas[y * camada + coluna]! & (CABE | COPA))) {
		topo[coluna] = y;
		break;
	}
	const noTelhado = (i: number) => {
		const y = Math.floor(i / camada);
		const x = i % tam.x;
		const z = Math.floor(i / tam.x) % tam.z;
		for (let dz = -4; dz <= 4; dz += 2) for (let dx = -4; dx <= 4; dx += 2) {
			if (x + dx < 0 || z + dz < 0 || x + dx >= tam.x || z + dz >= tam.z) continue;
			if (y - 1 - topo[(z + dz) * tam.x + x + dx]! >= 4) return true;
		}
		return false;
	};
	const lugares = new Map<number, Lugar | undefined>();
	const lugar = (i: number): Lugar | undefined => {
		if (lugares.has(i)) return lugares.get(i);
		let l: Lugar | undefined;
		if (i >= camada && i < celulas.length - camada && chega[i] && celulas[i]! & VAGO && celulas[i - camada]! & APOIA && !pedido.fora?.(c.posicao(i)) && !pedido.evitar?.(c.posicao(i))) {
			let porta = false;
			vizinhos(c, i, (j) => { if (celulas[j]! & PORTA) porta = true; });
			if (!porta) {
				const telhado = noTelhado(i);
				const chao = celulas[i - camada]!;
				const poste = pedido.poste !== undefined && !telhado && !(chao & EVITA) && i + 3 * camada < celulas.length && [1, 2, 3].every((n) => celulas[i + n * camada]! & VAGO);
				l = { i, alto: poste ? 2 : 0, peso: telhado ? 0.25 : chao & EVITA ? 0.6 : 1 };
			}
		}
		lugares.set(i, l);
		return l;
	};

	const marca = new Uint32Array(celulas.length);
	let vez = 0;
	const fila = new Int32Array(celulas.length);
	/** Os pontos, escuros no começo, que uma tocha ali clareia. */
	const clareia = ({ i, alto }: Lugar): number[] => {
		const achados: number[] = [];
		const inicio = i + alto * camada;
		vez++;
		marca[inicio] = vez;
		fila[0] = inicio;
		let [de, ate] = [0, 1];
		for (let d = 0; d <= ALCANCE && de < ate; d++) for (const fim = ate; de < fim; de++) {
			const j = fila[de]!;
			if (escuro[j]) achados.push(j);
			if (d < ALCANCE) vizinhos(c, j, (k) => {
				if (marca[k] === vez || !(celulas[k]! & LUZ)) return;
				marca[k] = vez;
				fila[ate++] = k;
			});
		}
		return achados;
	};

	const coberto = new Uint16Array(celulas.length);
	const escolhidas: { l: Lugar; pontos: number[] }[] = [];
	const usar = (l: Lugar, pontos: number[]) => {
		escolhidas.push({ l, pontos });
		for (const j of pontos) coberto[j]!++;
	};
	const novos = (pontos: readonly number[]) => pontos.reduce((s, j) => s + (coberto[j] ? 0 : 1), 0);

	const passo = ALCANCE - 1 - (pedido.poste === undefined ? 0 : 2);
	const { area } = pedido;
	const meio = { x: area.x + Math.floor(area.largura / 2), z: area.z + Math.floor(area.fundo / 2) };
	const porColuna = new Map<number, number[]>();
	for (const i of alvos) {
		const k = i % camada;
		const l = porColuna.get(k);
		if (l) l.push(i);
		else porColuna.set(k, [i]);
	}
	const linhas = Math.ceil(Math.max(area.largura, area.fundo) / 2 / passo);
	for (let b = -linhas; b <= linhas; b++) for (let a = -linhas; a <= linhas; a++) {
		if ((a + b) % 2 !== 0) continue;
		const [x, z] = [meio.x + a * passo - c.min.x, meio.z + b * passo - c.min.z];
		let melhor: { l: Lugar; nota: number } | undefined;
		for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
			if (x + dx < 0 || z + dz < 0 || x + dx >= tam.x || z + dz >= tam.z) continue;
			for (const i of porColuna.get((z + dz) * tam.x + x + dx) ?? []) {
				const l = lugar(i);
				if (!l || l.peso < 0.5) continue;
				const nota = Math.abs(dx) + Math.abs(dz) + (1 - l.peso) * 8;
				if (!melhor || nota < melhor.nota) melhor = { l, nota };
			}
		}
		if (!melhor) continue;
		const pontos = clareia(melhor.l);
		if (novos(pontos) >= passo * passo * 0.5) usar(melhor.l, pontos);
	}

	const semJeito: number[] = [];
	// Do canto para o meio: cada tocha cobre o ponto da vez e o máximo do que ainda falta em volta dele.
	const ordem = [...alvos].sort((a, b) => (a % tam.x + Math.floor(a / tam.x) % tam.z) - (b % tam.x + Math.floor(b / tam.x) % tam.z));
	for (const alvo of ordem) {
		if (coberto[alvo]) continue;
		// A luz vai e volta pelo mesmo caminho: quem clareia o ponto está onde a luz dele chegaria.
		vez++;
		marca[alvo] = vez;
		const perto = [alvo];
		const distancias = [0];
		for (let n = 0; n < perto.length; n++) if (distancias[n]! < ALCANCE) vizinhos(c, perto[n]!, (k) => {
			if (marca[k] === vez || !(celulas[k]! & LUZ)) return;
			marca[k] = vez;
			perto.push(k);
			distancias.push(distancias[n]! + 1);
		});
		const alcancaveis = perto.flatMap((i, n) => {
			const l = lugar(i);
			return l && (l.alto === 0 || distancias[n]! + l.alto <= ALCANCE) ? [l] : [];
		});
		let melhor: { l: Lugar; pontos: number[]; nota: number } | undefined;
		// Um em cada três já dá quase o mesmo resultado, em um terço do tempo.
		const salto = alcancaveis.length > 60 ? 3 : 1;
		for (let n = 0; n < alcancaveis.length; n += salto) {
			const l = alcancaveis[n]!;
			const pontos = clareia(l);
			const nota = novos(pontos) * l.peso;
			if ((!melhor || nota > melhor.nota) && pontos.includes(alvo)) melhor = { l, pontos, nota };
		}
		if (melhor) usar(melhor.l, melhor.pontos);
		else semJeito.push(alvo);
	}
	for (const e of [...escolhidas].sort((a, b) => a.l.peso - b.l.peso || a.pontos.length - b.pontos.length)) {
		if (!e.pontos.every((j) => coberto[j]! > 1)) continue;
		for (const j of e.pontos) coberto[j]!--;
		escolhidas.splice(escolhidas.indexOf(e), 1);
	}
	const blocos = escolhidas.flatMap(({ l }): BlocoDoProjeto[] => {
		const p = c.posicao(l.i);
		return [...Array.from({ length: l.alto }, (_, n) => ({ ...p, y: p.y + n, estado: `${pedido.poste}_fence` })), { ...p, y: p.y + l.alto, estado: "torch" }];
	});
	return { blocos, tochas: escolhidas.length, escuros: alvos.map((i) => c.posicao(i)), semJeito: semJeito.map((i) => c.posicao(i)) };
}

/** As tochas viram uma obra já no lugar. Não limpa nem cava nada. */
export function obraDeLuz(blocos: readonly BlocoDoProjeto[]): { projeto: Projeto; origem: Pos } {
	if (blocos.length === 0) throw new Error("não há tocha nenhuma para pôr");
	const de = (e: "x" | "y" | "z") => blocos.reduce((m, b) => Math.min(m, b[e]), Infinity);
	const ate = (e: "x" | "y" | "z") => blocos.reduce((m, b) => Math.max(m, b[e]), -Infinity);
	const origem = { x: de("x"), y: de("y"), z: de("z") };
	const tamanho = { x: ate("x") - origem.x + 1, y: ate("y") - origem.y + 1, z: ate("z") - origem.z + 1 };
	const daqui = blocos.map((b) => ({ ...b, x: b.x - origem.x, y: b.y - origem.y, z: b.z - origem.z }));
	const longe = (b: Pos) => Math.hypot(b.x - tamanho.x / 2, b.z - tamanho.z / 2);
	const { x, y, z } = daqui.filter((b) => !daqui.some((o) => o.x === b.x && o.z === b.z && o.y < b.y)).reduce((a, b) => (longe(b) < longe(a) ? b : a));
	return { origem, projeto: { nome: "tochas", estilo: "luz", tamanho, blocos: daqui, vazios: [], entrada: { x, y, z, rumo: "south" } } };
}
