import assert from "node:assert/strict";
import { test } from "node:test";
import type { Contexto } from "../src/contexto.ts";
import { chaoSob } from "../src/minerar.ts";

const mundo = (blocos: Record<string, string>) => ({
	corpo: { blocos: async (ps: { x: number; y: number; z: number }[]) => ps.map((p) => ({ ...p, id: blocos[p.y] ?? "air", altura: blocos[p.y] ? 1 : 0 })) },
}) as unknown as Pick<Contexto, "corpo">;

test("o chão de um tronco no alto do morro é o do morro, e não o de onde ele está", async () => {
	assert.equal(await chaoSob(mundo({ 107: "grass_block", 106: "dirt" }), { x: 0, y: 108, z: 0 }), 108);
});

test("folhas e troncos embaixo de um galho não são chão", async () => {
	assert.equal(await chaoSob(mundo({ 109: "oak_leaves", 108: "oak_log", 101: "grass_block" }), { x: 0, y: 110, z: 0 }), 102);
});

test("sem chão à vista, não inventa um", async () => {
	assert.equal(await chaoSob(mundo({}), { x: 0, y: 110, z: 0 }), undefined);
});
