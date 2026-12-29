import assert from "node:assert/strict";
import { test } from "node:test";
import { confere, girar, girarEstado, type Projeto } from "../src/index.ts";

test("confere só as propriedades que o projeto pede", () => {
	assert.ok(confere("oak_stairs[facing=east]", "minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]"));
	assert.ok(!confere("oak_stairs[facing=east]", "oak_stairs[facing=west,half=bottom]"));
	assert.ok(!confere("oak_planks", "birch_planks"));
});

test("girar troca rumo, eixo e lados", () => {
	assert.equal(girarEstado("oak_stairs[facing=north,half=top]", 1), "oak_stairs[facing=east,half=top]");
	assert.equal(girarEstado("oak_log[axis=x]", 1), "oak_log[axis=z]");
	assert.equal(girarEstado("oak_log[axis=x]", 2), "oak_log[axis=x]");
	assert.equal(girarEstado("oak_fence[north=true,east=false]", 1), "oak_fence[east=true,south=false]");
});

test("girar leva os blocos para o lugar certo, e quatro voltas dão no mesmo", () => {
	const p: Projeto = {
		nome: "t", estilo: "t", tamanho: { x: 3, y: 1, z: 2 },
		blocos: [{ x: 0, y: 0, z: 0, estado: "oak_stairs[facing=north]" }, { x: 2, y: 0, z: 1, estado: "stone" }],
		vazios: [{ x: 1, y: 0, z: 0 }], entrada: { x: 1, y: 0, z: -1, rumo: "south" },
	};
	const g = girar(p, 1);
	assert.deepEqual(g.tamanho, { x: 2, y: 1, z: 3 });
	// O que estava no canto noroeste vai para o nordeste.
	assert.deepEqual(g.blocos[0], { x: 1, y: 0, z: 0, estado: "oak_stairs[facing=east]" });
	assert.deepEqual(g.entrada, { x: 2, y: 0, z: 1, rumo: "west" });
	let volta = p;
	for (let i = 0; i < 4; i++) volta = girar(volta, 1);
	assert.deepEqual(volta, p);
	assert.deepEqual(girar(girar(p, 1), 2), girar(p, 3));
});
