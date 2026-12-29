import assert from "node:assert/strict";
import { test } from "node:test";
import { gerar, type Planta, validar } from "../src/index.ts";

type Elemento = Planta["elementos"][number];
/** Um anel de 9 por 9 com os cantos cortados, sem nenhum elemento `paredes`. */
const dentroDoAnel = (x: number, z: number, folga = 0) => Math.abs(x - 4) + Math.abs(z - 4) <= 6 - folga && x >= folga && x <= 8 - folga && z >= folga && z <= 8 - folga;
function redonda(porta: { x: number; z: number }): Planta {
	const caixa = (x: number, y: number, z: number, altura = 1): Elemento => ({ tipo: "bloco", x, y, z, bloco: "oak_planks", largura: 1, altura, profundidade: 1 }) as Elemento;
	const e: Elemento[] = [];
	for (let x = 0; x < 9; x++) for (let z = 0; z < 9; z++) {
		if (!dentroDoAnel(x, z)) continue;
		e.push(caixa(x, 0, z), caixa(x, 4, z));
		const borda = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].some(([a, b]) => !dentroDoAnel(x + a!, z + b!));
		if (borda) e.push(caixa(x, 1, z, 3));
	}
	e.push({ tipo: "porta", x: porta.x, y: 1, z: porta.z, bloco: "oak_door" } as Elemento, { tipo: "luz", x: 4, y: 1, z: 4 } as Elemento);
	return { nome: "redonda", estilo: "x", paleta: {}, elementos: e } as unknown as Planta;
}

test("casa redonda, feita só de blocos: a porta é reconhecida em qualquer lado", () => {
	for (const porta of [{ x: 4, z: 0 }, { x: 4, z: 8 }, { x: 0, z: 4 }, { x: 8, z: 4 }]) {
		const p = gerar(redonda(porta));
		assert.equal(p.entrada.rumo, "south", "a casa é virada para a entrada ficar na frente");
		assert.deepEqual(validar(p), []);
	}
});
