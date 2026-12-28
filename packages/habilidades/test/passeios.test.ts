import assert from "node:assert/strict";
import { test } from "node:test";
import type { Corpo, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { type Contexto, Falha } from "../src/contexto.ts";
import { emCercado, irAoLugar, podeCacar, sobras, temNome } from "../src/passeios.ts";

const ALTURA: Readonly<Record<string, number>> = { oak_fence: 1.5, stone: 1, dirt: 1, oak_planks: 1, oak_fence_gate: 1.5 };

/** Chão de terra em y 63 e os blocos dados por cima. */
function mundo(blocos: Record<string, string>, meus: string[] = []) {
	const memoria = new Memoria(":memory:");
	memoria.guardar("meus", meus);
	const corpo = {
		estado: async () => ({ x: 0, y: 64, z: 0, dimensao: "overworld" }),
		blocos: async (ps: Pos[]) => ps.map((p) => {
			const id = blocos[`${p.x},${p.y},${p.z}`] ?? (p.y <= 63 ? "dirt" : "air");
			return { ...p, id, carregado: true, ar: id === "air", altura: ALTURA[id] ?? 0 };
		}),
	} as unknown as Corpo;
	return { memoria, corpo } as unknown as Contexto;
}
const quadrado = (raio: number, id: string, alturas = [64]) => Object.fromEntries(
	Array.from({ length: raio * 2 + 1 }, (_, i) => i - raio).flatMap((i) => [[i, -raio], [i, raio], [-raio, i], [raio, i]])
		.flatMap(([x, z]) => alturas.map((y) => [`${x},${y},${z}`, id])));
const VACA = { x: 0.5, y: 64, z: 0.5 };

test("reconhece bicho preso em cercado e deixa de fora o que está solto", async () => {
	const cerca = quadrado(4, "oak_fence");
	assert.equal(await emCercado(mundo(cerca), VACA), true);
	assert.equal(await emCercado(mundo({ ...cerca, "4,64,0": "oak_fence_gate" }), VACA), true);
	assert.equal(await emCercado(mundo({ ...cerca, "4,64,0": "air" }), VACA), false, "cerca com abertura");
	assert.equal(await emCercado(mundo({}), VACA), false, "campo aberto");
	assert.equal(await emCercado(mundo(cerca), { x: 9.5, y: 64, z: 0.5 }), false, "do lado de fora");
	assert.equal(await emCercado(mundo(quadrado(3, "oak_planks", [64, 65])), VACA), true, "celeiro");
	assert.equal(await emCercado(mundo(quadrado(3, "oak_planks")), VACA), false, "parede de um bloco se pula");
	assert.equal(await emCercado(mundo(quadrado(3, "stone", [64, 65])), VACA), false, "buraco natural");
});

test("o cercado do próprio Golem não protege", async () => {
	const cerca = quadrado(4, "oak_fence");
	assert.equal(await emCercado(mundo(cerca, Object.keys(cerca)), VACA), false);
});

test("distingue nome dado de nome da espécie, em qualquer idioma", () => {
	const v = (uuid: string, nome: string, tipo = "cow") => ({ uuid, nome, tipo });
	assert.equal(temNome([v("1", "Cow")], "1"), false);
	assert.equal(temNome([v("1", "Polar Bear", "polar_bear")], "1"), false);
	assert.equal(temNome([v("1", "Mimosa"), v("2", "Cow")], "1"), true);
	assert.equal(temNome([v("1", "Vaca"), v("2", "Vaca")], "1"), false);
	assert.equal(temNome([v("1", "Vaca")], "1"), true, "na dúvida, poupa");
	assert.equal(temNome([], "1"), true, "sem ver, poupa");
});

test("recusa gente, aldeão e bicho que pode ter dono", () => {
	for (const b of ["player", "villager", "wolf", "cat", "horse", "parrot", "llama", "camel", "mule", "donkey"]) assert.throws(() => podeCacar(b), Falha, b);
	for (const b of ["cow", "sheep", "zombie"]) assert.doesNotThrow(() => podeCacar(b));
});

test("outra dimensão é recusada com explicação", async () => {
	await assert.rejects(irAoLugar(mundo({}), { x: 5, y: 64, z: 5, dimensao: "the_nether" }), /fica no Nether e eu estou no mundo normal/);
});

test("ao guardar tudo, ficam ferramentas, um pouco de comida e de blocos", () => {
	const itens = new Map([["iron_pickaxe", 2], ["bread", 5], ["cobblestone", 100], ["iron_ingot", 3], ["torch", 9], ["cooked_beef", 40]]);
	assert.deepEqual(sobras(itens), ["cobblestone", "iron_ingot", "cooked_beef"]);
});
