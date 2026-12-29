import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32, inflateSync } from "node:zlib";
import type { BlocoDoProjeto, Projeto } from "../src/contrato.ts";
import { materialDe } from "../src/cores.ts";
import { desenhar, type Imagem, paraPng, type Vista } from "../src/desenho.ts";

const VISTAS: Vista[] = ["nordeste", "sudeste", "sudoeste", "noroeste", "planta"];

function projeto(x: number, y: number, z: number, blocos: BlocoDoProjeto[]): Projeto {
	return { nome: "teste", estilo: "campo", tamanho: { x, y, z }, blocos, vazios: [], entrada: { x: 0, y: 1, z: -1, rumo: "south" } };
}

/** Quantos pixels passam no teste. */
function contar(i: Imagem, serve: (r: number, g: number, b: number) => boolean): number {
	let n = 0;
	for (let o = 0; o < i.pixels.length; o += 4) if (serve(i.pixels[o]!, i.pixels[o + 1]!, i.pixels[o + 2]!)) n++;
	return n;
}
const vermelho = (r: number, g: number, b: number) => r > 80 && g < r * 0.45 && b < r * 0.45;
const azul = (r: number, g: number, b: number) => b > 60 && r < b * 0.6 && g < b * 0.6;

test("cada canto mostra os lados voltados para ele e esconde os outros", () => {
	// Um muro alto com o norte vermelho e o sul azul.
	const blocos: BlocoDoProjeto[] = [];
	for (let x = 0; x < 5; x++) for (let y = 1; y < 5; y++) {
		blocos.push({ x, y, z: 0, estado: "red_concrete" }, { x, y, z: 1, estado: "stone" }, { x, y, z: 2, estado: "blue_concrete" });
	}
	const p = projeto(5, 5, 3, blocos);
	for (const v of ["nordeste", "noroeste"] as const) {
		const i = desenhar(p, v);
		assert.ok(contar(i, vermelho) > contar(i, azul) * 2, v);
	}
	for (const v of ["sudeste", "sudoeste"] as const) {
		const i = desenhar(p, v);
		assert.ok(contar(i, azul) > contar(i, vermelho) * 2, v);
	}
});

test("laje, escada e bloco inteiro ocupam espaços diferentes", () => {
	const area = (estado: string) => contar(desenhar(projeto(1, 2, 1, [{ x: 0, y: 1, z: 0, estado }]), "nordeste"), vermelho);
	const inteiro = area("red_concrete");
	assert.ok(area("red_carpet") < inteiro * 0.6);
	assert.ok(area("red_candle") < area("red_carpet"));
	const tijolo = (estado: string) => contar(desenhar(projeto(1, 2, 1, [{ x: 0, y: 1, z: 0, estado }]), "nordeste"), (r, g) => r > g * 1.45);
	const [bloco, escada, laje] = [tijolo("bricks"), tijolo("brick_stairs[facing=south,half=bottom]"), tijolo("brick_slab[type=bottom]")];
	assert.ok(bloco > escada && escada > laje && laje > 0, `${bloco} ${escada} ${laje}`);
});

test("vidro deixa ver o que está atrás", () => {
	const muro = (frente: string, atras: string) => desenhar(projeto(3, 4, 2, [0, 1, 2].flatMap((x) => [1, 2, 3].flatMap((y) => [
		{ x, y, z: 0, estado: frente }, { x, y, z: 1, estado: atras },
	]))), "nordeste").pixels;
	/** Quantos pixels mudam quando muda o que está atrás. */
	const passa = (frente: string) => {
		const [a, b] = [muro(frente, "red_concrete"), muro(frente, "blue_concrete")];
		return a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0);
	};
	assert.ok(passa("glass") > passa("stone") * 1.5);
});

test("a planta corta o que está acima da cabeça", () => {
	const blocos: BlocoDoProjeto[] = [{ x: 1, y: 1, z: 1, estado: "red_wool" }];
	for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) blocos.push({ x, y: 0, z, estado: "stone" }, { x, y: 4, z, estado: "blue_wool" });
	const p = projeto(3, 5, 3, blocos);
	const i = desenhar(p, "planta");
	assert.ok(contar(i, vermelho) > 500);
	assert.equal(contar(i, azul), 0);
});

test("projeto vazio, bloco desconhecido e obra enorme cabem na imagem", () => {
	for (const v of VISTAS) {
		for (const p of [projeto(1, 1, 1, []), projeto(2, 2, 2, [{ x: 0, y: 1, z: 0, estado: "coisa_do_futuro[facing=up]" }]), projeto(200, 60, 120, [{ x: 199, y: 59, z: 119, estado: "stone" }])]) {
			const i = desenhar(p, v);
			assert.ok(i.largura > 0 && i.altura > 0 && Math.max(i.largura, i.altura) <= 1000, `${v} ${i.largura}x${i.altura}`);
			assert.equal(i.pixels.length, i.largura * i.altura * 4);
		}
	}
	assert.deepEqual(materialDe("coisa_do_futuro"), materialDe("coisa_do_futuro"));
	assert.notDeepEqual(materialDe("coisa_do_futuro").cor, materialDe("outra_coisa").cor);
});

test("2.000 blocos em menos de 1 s", () => {
	const blocos: BlocoDoProjeto[] = [];
	const estados = ["oak_planks", "stone_brick_stairs[facing=east,half=bottom]", "glass_pane", "oak_fence"];
	for (let i = 0; i < 2000; i++) blocos.push({ x: i % 20, y: Math.floor(i / 400), z: Math.floor(i / 20) % 20, estado: estados[(i * 7) % 4]! });
	const p = projeto(20, 5, 20, blocos);
	desenhar(p, "planta");
	const antes = process.cpuUsage();
	desenhar(p, "nordeste");
	// Tempo de processador, e não de relógio: o computador pode estar ocupado com outra coisa.
	assert.ok(process.cpuUsage(antes).user / 1000 < 1000);
});

test("PNG bem formado, com os pixels de volta", () => {
	const pixels = Uint8Array.from({ length: 3 * 2 * 4 }, (_, i) => i * 9);
	const png = paraPng({ largura: 3, altura: 2, pixels });
	assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
	const pedacos = new Map<string, Buffer>();
	for (let o = 8; o < png.length; ) {
		const n = png.readUInt32BE(o);
		const corpo = png.subarray(o + 4, o + 8 + n);
		assert.equal(png.readUInt32BE(o + 8 + n), crc32(corpo));
		pedacos.set(corpo.toString("latin1", 0, 4), corpo.subarray(4));
		o += n + 12;
	}
	assert.deepEqual([...pedacos.keys()], ["IHDR", "IDAT", "IEND"]);
	assert.deepEqual([pedacos.get("IHDR")!.readUInt32BE(0), pedacos.get("IHDR")!.readUInt32BE(4)], [3, 2]);
	const cru = inflateSync(pedacos.get("IDAT")!);
	assert.deepEqual([...cru.subarray(1, 13), ...cru.subarray(14, 26)], [...pixels]);
});
