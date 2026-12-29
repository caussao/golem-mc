import assert from "node:assert/strict";
import { test } from "node:test";
import { lembrarSuperficie, pontosDePassagem } from "../src/mover.ts";

test("desce o morro pela encosta, e só cava quando o destino está enterrado", () => {
	// Uma encosta: 110 de altura no começo, um bloco a menos a cada bloco andado.
	for (let cx = -4; cx < 8; cx++) for (let cz = -4; cz < 4; cz++) lembrarSuperficie("encosta", cx, cz, Math.max(57, 110 - Math.max(0, cx * 16 + 8)));
	const e = { x: 8, y: 102, z: 8, dimensao: "encosta" };
	const praia = pontosDePassagem(e, { x: 72, y: 57, z: 8 }, 2.6, 0);
	assert.ok(praia.length > 0);
	for (const { p } of praia.slice(0, 5)) assert.ok(p.y >= 57 && Math.abs(p.y - Math.max(57, 110 - Math.max(0, Math.floor(p.x / 16) * 16 + 8))) <= 1, JSON.stringify(p));
	const veio = pontosDePassagem(e, { x: 28, y: 40, z: 8 }, 2.6, 0);
	assert.ok(veio[0]!.p.y < 102 && veio[0]!.alcance === 2.5);
});
