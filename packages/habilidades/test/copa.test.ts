import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Pos } from "@golem/corpo";
import { porOndeDescer } from "../src/copa.ts";

/** Copa de 5 por 5 e um andar em y=70, tronco no meio, chão em y=64. */
const arvore = (tronco: boolean) => (p: Pos): Bloco => {
	const id = p.y <= 64 ? "grass_block" : p.y === 70 && Math.abs(p.x) <= 2 && Math.abs(p.z) <= 2 ? "birch_leaves" : tronco && p.x === 0 && p.z === 0 && p.y < 70 ? "birch_log" : "air";
	return { ...p, id, altura: id === "air" ? 0 : 1 } as Bloco;
};

test("de cima da copa desce pelo tronco, sem queda", () => {
	assert.deepEqual(porOndeDescer(arvore(true), { x: 2, y: 71, z: 1 }, 20), { onde: { x: 0, y: 71, z: 0 }, queda: 0, blocos: 6 });
});

test("sem tronco por perto, só pula com vida de sobra", () => {
	assert.equal(porOndeDescer(arvore(false), { x: 2, y: 71, z: 1 }, 20)?.queda, 5);
	assert.equal(porOndeDescer(arvore(false), { x: 2, y: 71, z: 1 }, 11), undefined);
});

test("copa encostada num barranco: passa para a terra ao lado, em vez de furar as folhas e cair", () => {
	const barranco = (p: Pos): Bloco => (p.x <= -3 && p.y <= 70 ? { ...p, id: "dirt", altura: 1 } as Bloco : arvore(false)(p));
	assert.deepEqual(porOndeDescer(barranco, { x: 1, y: 71, z: 0 }, 20), { onde: { x: -3, y: 71, z: 0 }, queda: 0, blocos: 0 });
});
