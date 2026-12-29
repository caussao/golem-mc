import { gunzipSync } from "node:zlib";
import type { Pos } from "@golem/corpo";
import type { BlocoDoProjeto, Estado, Projeto, Rumo } from "./contrato.ts";
import { escreverEstado, girar, lerEstado, oposto, PASSO, RUMOS } from "./estados.ts";

// O arquivo vem de qualquer lugar: nada nele pode custar mais memória ou tempo do que estes limites.
const MAXIMO_DE_BYTES = 64 * 1024 * 1024;
const MAXIMO_DE_LADO = 256;
const MAXIMO_DE_CELULAS = 1_000_000;
const MAXIMO_DE_NIVEIS = 64;
const MAXIMO_DE_ESTADOS = 65_536;

/** Lê um arquivo `.schem` (Sponge v2 e v3) e o transforma em projeto. */
export function lerSchem(dados: Uint8Array, nome: string): Projeto {
	const cru = descomprimir(dados);
	const s = lerCampos(new Leitor(cru));
	const { x: X, y: Y, z: Z } = s.tamanho;
	const estados = lerCelulas(s.dados, X * Y * Z);
	const limpos = new Map<number, Estado | undefined>();
	const blocos: BlocoDoProjeto[] = [];
	for (let i = 0; i < estados.length; i++) {
		const n = estados[i]!;
		if (!limpos.has(n)) {
			const escrito = s.paleta.get(n);
			if (escrito === undefined) throw new Error(`arquivo .schem com defeito: o bloco número ${n} não está na paleta`);
			limpos.set(n, limpar(escrito));
		}
		const estado = limpos.get(n);
		if (estado !== undefined) blocos.push({ x: i % X, y: Math.floor(i / (X * Z)), z: Math.floor(i / X) % Z, estado });
	}
	if (blocos.length === 0) throw new Error("o arquivo .schem não tem nenhum bloco para construir");
	return montar(blocos, nome.trim() || "construção");
}

function descomprimir(dados: Uint8Array): Buffer {
	if (dados[0] !== 0x1f || dados[1] !== 0x8b) throw new Error("isto não é um arquivo .schem: falta a compressão gzip");
	try {
		return gunzipSync(dados, { maxOutputLength: MAXIMO_DE_BYTES });
	} catch (x) {
		if ((x as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new Error(`arquivo .schem grande demais: passa de ${MAXIMO_DE_BYTES / 1024 / 1024} MB descomprimido`);
		throw new Error("arquivo .schem com defeito: não consegui descomprimir");
	}
}

// ---------------------------------------------------------------- NBT

const FIM = 0, CURTO = 2, INTEIRO = 3, BYTES = 7, LISTA = 9, COMPOSTO = 10;
/** Bytes de cada tipo de tamanho fixo, e de cada item das listas de números. */
const FIXOS: Readonly<Record<number, number>> = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 4, 6: 8 };
const ITENS: Readonly<Record<number, number>> = { 7: 1, 11: 4, 12: 8 };

/** Anda pelo NBT sem montar nada: só o que interessa vira objeto, e o resto é pulado. */
class Leitor {
	private readonly b: Buffer;
	private o = 0;
	constructor(b: Buffer) { this.b = b; }

	private andar(n: number): number {
		const antes = this.o;
		if (n < 0 || antes + n > this.b.length) throw new Error("arquivo .schem com defeito: acaba no meio");
		this.o += n;
		return antes;
	}
	tipo(): number { return this.b.readUInt8(this.andar(1)); }
	curto(): number { return this.b.readUInt16BE(this.andar(2)); }
	inteiro(): number { return this.b.readInt32BE(this.andar(4)); }
	texto(): string { const n = this.curto(); const de = this.andar(n); return this.b.toString("utf8", de, de + n); }
	bytes(): Buffer { const n = this.inteiro(); const de = this.andar(n); return this.b.subarray(de, de + n); }

	/** Passa por cada campo de um composto; `ver` lê o valor e devolve true, ou devolve false para pular. */
	campos(nivel: number, ver: (nome: string, tipo: number) => boolean): void {
		if (nivel > MAXIMO_DE_NIVEIS) throw new Error("arquivo .schem recusado: tem dados aninhados demais");
		for (let tipo = this.tipo(); tipo !== FIM; tipo = this.tipo()) {
			const nome = this.texto();
			if (!ver(nome, tipo)) this.pular(tipo, nivel);
		}
	}

	private pular(tipo: number, nivel: number): void {
		const fixo = FIXOS[tipo];
		if (fixo) this.andar(fixo);
		else if (ITENS[tipo]) this.andar(this.inteiro() * ITENS[tipo]);
		else if (tipo === 8) this.andar(this.curto());
		else if (tipo === COMPOSTO) this.campos(nivel + 1, () => false);
		else if (tipo === LISTA) {
			if (nivel > MAXIMO_DE_NIVEIS) throw new Error("arquivo .schem recusado: tem dados aninhados demais");
			const item = this.tipo();
			const quantos = this.inteiro();
			if (quantos <= 0) return;
			// Item sem tamanho deixaria a contagem rodar bilhões de vezes de graça.
			if (item === FIM) throw new Error("arquivo .schem com defeito: lista sem tipo");
			if (FIXOS[item]) this.andar(quantos * FIXOS[item]);
			else for (let i = 0; i < quantos; i++) this.pular(item, nivel + 1);
		} else throw new Error(`arquivo .schem com defeito: tipo de dado desconhecido (${tipo})`);
	}
}

interface Schem { tamanho: Pos; paleta: Map<number, string>; dados: Buffer }

function lerCampos(l: Leitor): Schem {
	if (l.tipo() !== COMPOSTO) throw new Error("isto não é um arquivo .schem");
	l.texto();
	let versao: number | undefined;
	let antigo = false;
	const lados: { Width?: number; Height?: number; Length?: number } = {};
	const paleta = new Map<number, string>();
	let dados: Buffer | undefined;
	const lerPaleta = (nivel: number) => l.campos(nivel, (nome, tipo) => {
		if (tipo !== INTEIRO) return false;
		paleta.set(l.inteiro(), nome);
		if (paleta.size > MAXIMO_DE_ESTADOS) throw new Error("arquivo .schem recusado: tem tipos de bloco demais");
		return true;
	});
	const raiz = (nivel: number) => l.campos(nivel, (nome, tipo) => {
		if (nome === "Schematic" && tipo === COMPOSTO && nivel === 0) raiz(1);
		else if (nome === "Version" && tipo === INTEIRO) versao = l.inteiro();
		else if ((nome === "Width" || nome === "Height" || nome === "Length") && tipo === CURTO) lados[nome] = l.curto();
		else if (nome === "Palette" && tipo === COMPOSTO) lerPaleta(nivel + 1);
		else if (nome === "BlockData" && tipo === BYTES) dados = l.bytes();
		else if (nome === "Blocks" && tipo === COMPOSTO) l.campos(nivel + 1, (campo, t) => {
			if (campo === "Palette" && t === COMPOSTO) lerPaleta(nivel + 2);
			else if (campo === "Data" && t === BYTES) dados = l.bytes();
			else return false;
			return true;
		});
		else {
			if (nome === "Materials" || (nome === "Blocks" && tipo === BYTES)) antigo = true;
			return false;
		}
		return true;
	});
	raiz(0);

	if (versao === undefined) {
		throw new Error(antigo ? "este é um .schematic antigo, de antes do Minecraft 1.13: salve de novo como .schem" : "isto não é um arquivo .schem: falta a versão do formato");
	}
	if (versao !== 2 && versao !== 3) throw new Error(`só sei ler .schem das versões 2 e 3, e este é da versão ${versao}`);
	const { Width: x, Height: y, Length: z } = lados;
	if (!x || !y || !z) throw new Error("arquivo .schem com defeito: falta o tamanho da construção");
	if (Math.max(x, y, z) > MAXIMO_DE_LADO) throw new Error(`construção grande demais: ${x} x ${y} x ${z} blocos, e o limite é ${MAXIMO_DE_LADO} por lado`);
	if (x * y * z > MAXIMO_DE_CELULAS) throw new Error(`construção grande demais: ${x} x ${y} x ${z} passa de 1 milhão de blocos`);
	if (!dados || paleta.size === 0) throw new Error("arquivo .schem com defeito: não achei os blocos");
	return { tamanho: { x, y, z }, paleta, dados };
}

/** Um número por célula, em varint: 7 bits por byte, o mais baixo primeiro. */
function lerCelulas(dados: Buffer, quantas: number): Int32Array {
	const sai = new Int32Array(quantas);
	let o = 0;
	for (let i = 0; i < quantas; i++) {
		let valor = 0;
		for (let desvio = 0; ; desvio += 7) {
			const b = dados[o++];
			if (b === undefined) throw new Error("arquivo .schem com defeito: faltam blocos");
			if (desvio > 21) throw new Error("arquivo .schem com defeito: número de bloco inválido");
			valor |= (b & 0x7f) << desvio;
			if ((b & 0x80) === 0) break;
		}
		sai[i] = valor;
	}
	if (o !== dados.length) throw new Error("arquivo .schem com defeito: sobram blocos para o tamanho dito");
	return sai;
}

// ---------------------------------------------------------------- estados

const ESTADO = /^(?:minecraft:)?[a-z0-9_]{1,64}(?:\[(?:[a-z0-9_]{1,32}=[a-z0-9_]{1,32}(?:,(?!\])|(?=\])))+\])?$/;
const NAO_SE_CONSTROI = /^(air|cave_air|void_air|structure_void|water|lava|bubble_column)$/;
/** O que quem coloca o bloco escolhe. Todo o resto o jogo decide sozinho, inclusive o que ainda vão inventar. */
const ESCOLHIDAS = new Set(["facing", "half", "hinge", "axis", "part", "hanging", "face", "attachment", "layers", "candles", "pickles", "flower_amount", "segment_amount", "orientation", "vertical_direction"]);
/** Nestes, cada lado é uma folha posta à mão, e não uma ligação com o vizinho. */
const FOLHA_POR_LADO = /^(vine|glow_lichen|sculk_vein|resin_clump)$/;

/** O estado como o projeto o escreve, ou nada se for ar ou líquido. */
function limpar(escrito: string): Estado | undefined {
	if (!ESTADO.test(escrito)) {
		const mostrado = escrito.replace(/[^\w:./[\]=,-]/g, "?").slice(0, 60);
		throw new Error(/^(?!minecraft:)[a-z0-9_.-]+:/.test(escrito) ? `a construção usa um bloco de mod: ${mostrado}` : `arquivo .schem com defeito: bloco inválido (${mostrado})`);
	}
	const { id, props } = lerEstado(escrito);
	if (NAO_SE_CONSTROI.test(id)) return undefined;
	const ficam = Object.entries(props).filter(([nome, valor]) =>
		ESCOLHIDAS.has(nome)
		|| (nome === "rotation" && /^(\d|1[0-5])$/.test(valor))
		|| (nome === "type" && /_slab$/.test(id))
		|| (nome === "open" && valor === "true" && /_trapdoor$/.test(id))
		|| (valor === "true" && FOLHA_POR_LADO.test(id) && /^(north|east|south|west|up|down)$/.test(nome)));
	return escreverEstado(id, Object.fromEntries(ficam));
}

// ---------------------------------------------------------------- projeto

const AR = 0, BLOCO = 1, FORA = 2;

/** Tira as sobras em volta, acha o interior e a entrada, e vira a frente para o norte. */
function montar(blocos: BlocoDoProjeto[], nome: string): Projeto {
	const de = { x: Infinity, y: Infinity, z: Infinity }, ate = { x: 0, y: 0, z: 0 };
	for (const b of blocos) for (const e of ["x", "y", "z"] as const) {
		de[e] = Math.min(de[e], b[e]);
		ate[e] = Math.max(ate[e], b[e]);
	}
	// Porta na camada mais baixa quer dizer que o arquivo veio sem piso: a casa inteira sobe, e o gramado faz de chão.
	if (blocos.some((b) => b.y === de.y && ehPorta(b))) de.y--;
	for (const b of blocos) for (const e of ["x", "y", "z"] as const) b[e] -= de[e];
	const tamanho = { x: ate.x - de.x + 1, y: ate.y - de.y + 1, z: ate.z - de.z + 1 };
	const { x: X, y: Y, z: Z } = tamanho;

	const mapa = new Uint8Array(X * Y * Z);
	const lugar = (x: number, y: number, z: number) => (y * Z + z) * X + x;
	for (const b of blocos) mapa[lugar(b.x, b.y, b.z)] = BLOCO;
	inundar(mapa, tamanho);
	/** Além da caixa é sempre o lado de fora. */
	const em = (c: Pos) => (c.x < 0 || c.z < 0 || c.y < 0 || c.x >= X || c.y >= Y || c.z >= Z ? FORA : mapa[lugar(c.x, c.y, c.z)]!);

	const vazios: Pos[] = [];
	// O que está no nível do piso é chão, mesmo onde o arquivo não diz nada.
	for (let y = 1; y < Y; y++) for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) if (mapa[lugar(x, y, z)] === AR) vazios.push({ x, y, z });
	const portas = blocos.filter(ehPorta);
	const postos = new Set<string>();
	for (const p of portas) for (const r of ladosDaPorta(p)) for (const y of [p.y, p.y + 1]) {
		const c = { x: p.x + PASSO[r].x, y, z: p.z + PASSO[r].z };
		const chave = `${c.x},${c.y},${c.z}`;
		// O de dentro já entrou acima.
		if (em(c) !== FORA || postos.has(chave)) continue;
		postos.add(chave);
		vazios.push(c);
	}

	const { entrada, saida } = acharEntrada(portas, tamanho, em);
	return girar({ nome, estilo: "arquivo", tamanho, blocos, vazios, entrada }, (4 - RUMOS.indexOf(saida)) % 4);
}

const ehPorta = (b: BlocoDoProjeto) => /_door\[/.test(b.estado) && !b.estado.includes("half=upper");
/** Os dois lados por onde se passa; primeiro o de fora, para quem pôs a porta ao entrar. */
function ladosDaPorta(p: BlocoDoProjeto): readonly [Rumo, Rumo] {
	const f = lerEstado(p.estado).props.facing as Rumo;
	return RUMOS.includes(f) ? [oposto(f), f] : ["north", "south"];
}

/** Marca o ar que chega ao lado de fora. Por baixo não se entra: ali é o chão. */
function inundar(mapa: Uint8Array, { x: X, y: Y, z: Z }: Pos): void {
	const fila = new Int32Array(mapa.length);
	let fim = 0;
	const entrar = (x: number, y: number, z: number) => {
		if (x < 0 || y < 1 || z < 0 || x >= X || y >= Y || z >= Z) return;
		const i = (y * Z + z) * X + x;
		if (mapa[i] !== AR) return;
		mapa[i] = FORA;
		fila[fim++] = i;
	};
	for (let y = 1; y < Y; y++) {
		for (let x = 0; x < X; x++) { entrar(x, y, 0); entrar(x, y, Z - 1); }
		for (let z = 0; z < Z; z++) { entrar(0, y, z); entrar(X - 1, y, z); }
	}
	for (let x = 0; x < X; x++) for (let z = 0; z < Z; z++) entrar(x, Y - 1, z);
	for (let i = 0; i < fim; i++) {
		const n = fila[i]!;
		const x = n % X, z = Math.floor(n / X) % Z, y = Math.floor(n / (X * Z));
		entrar(x + 1, y, z); entrar(x - 1, y, z);
		entrar(x, y + 1, z); entrar(x, y - 1, z);
		entrar(x, y, z + 1); entrar(x, y, z - 1);
	}
}

/** A célula de onde se entra e o rumo de quem sai por ela. */
function acharEntrada(portas: BlocoDoProjeto[], { x: X, y: Y, z: Z }: Pos, em: (c: Pos) => number): { entrada: Projeto["entrada"]; saida: Rumo } {
	/** Quantos passos no rumo `r` até deixar a caixa. */
	const ateSair = (c: Pos, r: Rumo) => (r === "north" ? c.z + 1 : r === "south" ? Z - c.z : r === "west" ? c.x + 1 : X - c.x);
	const pronta = (c: Pos, saida: Rumo) => ({ entrada: { x: c.x, y: 1, z: c.z, rumo: oposto(saida) }, saida });

	let melhor: { porta: BlocoDoProjeto; r: Rumo; nota: number } | undefined;
	for (const porta of portas) for (const r of ladosDaPorta(porta)) {
		const da = em({ x: porta.x + PASSO[r].x, y: porta.y, z: porta.z + PASSO[r].z });
		// Mais baixa primeiro; depois a que dá para fora; depois a mais perto da borda.
		const nota = porta.y * 10_000 + (da === FORA ? 0 : 1000) + ateSair(porta, r);
		if (!melhor || nota < melhor.nota) melhor = { porta, r, nota };
	}
	if (melhor) {
		// Degraus e vasos ficam entre a porta e quem chega: segue em frente até caber alguém em pé.
		const { porta, r } = melhor;
		const c = { x: porta.x, y: 1, z: porta.z };
		do { c.x += PASSO[r].x; c.z += PASSO[r].z; } while (em(c) === BLOCO || em({ ...c, y: 2 }) === BLOCO);
		return pronta(c, r);
	}

	let aberta: { c: Pos; r: Rumo; nota: number } | undefined;
	for (const [vez, r] of RUMOS.entries()) {
		const deitado = r === "north" || r === "south";
		const n = deitado ? X : Z;
		for (let i = 0; i < n; i++) for (let y = 1; y < Y; y++) {
			const c = { x: deitado ? i : r === "west" ? 0 : X - 1, y, z: !deitado ? i : r === "north" ? 0 : Z - 1 };
			if (em(c) === BLOCO || em({ ...c, y: y + 1 }) === BLOCO) continue;
			// No empate, a mais central.
			const nota = y * 10_000 + Math.abs(i - (n - 1) / 2) * 10 + vez;
			if (!aberta || nota < aberta.nota) aberta = { c, r, nota };
			break;
		}
	}
	const { c, r } = aberta ?? { c: { x: Math.floor(X / 2), y: 1, z: 0 }, r: "north" as Rumo };
	return pronta({ x: c.x + PASSO[r].x, y: 1, z: c.z + PASSO[r].z }, r);
}
