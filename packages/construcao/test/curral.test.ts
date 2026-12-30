import assert from "node:assert/strict";
import { test } from "node:test";
import { materiais, projetoDoCampo } from "../src/index.ts";

for (const tamanho of ["pequena", "media", "grande"] as const) test(`cercado rústico (${tamanho}): fechado, sem degrau por dentro, com telheiro e luz`, () => {
	const p = projetoDoCampo({ campo: "cercado", bicho: "sheep", tamanho, madeira: "spruce" });
	const { x: X, z: Z } = p.tamanho, em = new Map(p.blocos.map((b) => [`${b.x},${b.y},${b.z}`, b.estado]));
	assert.equal(em.size, p.blocos.length, "nenhum bloco em cima do outro");
	for (let x = 0; x < X; x++) for (let z = 0; z < Z; z++) {
		const aqui = em.get(`${x},1,${z}`), borda = x === 0 || z === 0 || x === X - 1 || z === Z - 1;
		if (!borda) assert.equal(aqui, undefined, "o chão de dentro é só terra, onde nasce a grama que a ovelha come");
		// Tora sozinha tem um bloco de altura: um bicho em cima de outro passaria. Com duas, não.
		else assert.match(aqui === "spruce_log[axis=y]" ? em.get(`${x},2,${z}`)! : aqui!, /_fence|_log/);
	}
	const porteiras = p.blocos.filter((b) => b.estado.includes("_fence_gate"));
	assert.deepEqual(porteiras.map((b) => [b.x, b.y, b.z]), [[p.entrada.x, 1, 0]]);
	assert.ok(!em.has(`${p.entrada.x},2,0`), "ele passa em pé pela porteira");
	for (let x = 0; x < X; x++) assert.ok([Z - 1, Z - 2, Z - 3].every((z) => [3, 4].some((y) => em.get(`${x},${y},${z}`)?.startsWith("spruce_slab"))), "telheiro de ponta a ponta");
	assert.ok(p.blocos.filter((b) => b.estado.includes("torch")).length >= 4);
	assert.ok(!p.vazios.some((v) => em.has(`${v.x},${v.y},${v.z}`)), "não manda tirar o que ele mesmo pôs");
	assert.deepEqual([...materiais(p.blocos).keys()].filter((i) => !/^spruce_|^dirt$|^torch$/.test(i)), [], "só madeira, terra e tocha: qualquer vila tem");
});
