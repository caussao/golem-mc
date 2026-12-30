import assert from "node:assert/strict";
import { test } from "node:test";
import { type Projeto, terraEmVolta } from "../src/index.ts";

/** Uma caixa de 5 por 5 com beiral de um bloco no alto. */
const casa = (): Projeto => {
	const blocos = [];
	for (let x = 1; x <= 5; x++) for (let z = 1; z <= 5; z++) blocos.push({ x, y: 0, z, estado: "oak_planks" });
	for (let x = 0; x <= 6; x++) for (let z = 0; z <= 6; z++) blocos.push({ x, y: 5, z, estado: "oak_planks" });
	return { nome: "t", estilo: "t", tamanho: { x: 7, y: 6, z: 7 }, blocos, vazios: [], entrada: { x: 3, y: 1, z: 0, rumo: "south" } };
};
const o = { x: 100, y: 64, z: 100 };
const em = (v: { x: number; y: number; z: number }[], x: number, z: number) => v.filter((p) => p.x === x && p.z === z).map((p) => p.y).sort();

test("em volta da casa: dois blocos na altura do piso, depois degraus; embaixo do beiral também", () => {
	const { volta: v, aterro } = terraEmVolta(casa(), o, (x) => (x > 103 ? 67 : 64));
	assert.deepEqual([em(v, 6, 3), em(v, 7, 3), em(v, 8, 3), em(v, 9, 3)], [[1, 2, 3], [1, 2, 3], [2, 3], [3]]);
	assert.deepEqual(em(v, 10, 3), [], "a três blocos de altura a encosta já alcançou o terreno");
	assert.deepEqual(aterro, []);
	assert.deepEqual(em(v, 0, 3), [], "do lado plano não há o que tirar");
	assert.deepEqual(em(v, 3, 3), [], "dentro da casa quem cuida é o projeto");
});

test("morro grande: só o corredor; terreno mais baixo ou de outro: nada", () => {
	const { volta: v } = terraEmVolta(casa(), o, () => 70);
	assert.equal(em(v, 7, 3).length, 6);
	assert.ok(v.length > 0 && v.length <= 500);
	assert.equal(em(v, 9, 3).length, 0);
	assert.deepEqual(terraEmVolta(casa(), o, () => 60).volta, []);
	assert.deepEqual(terraEmVolta(casa(), o, () => undefined), { volta: [], aterro: [] });
});
