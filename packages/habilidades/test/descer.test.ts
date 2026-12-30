import assert from "node:assert/strict";
import { test } from "node:test";
import { descerCavando } from "../src/galeria.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** No mundo de papel as teclas não movem ninguém: aqui, andar para a frente leva ao meio do bloco mirado. */
function comTeclas(w: MundoFalso) {
	w.dar([["stone_pickaxe", 1]]);
	const ctx = w.contexto();
	ctx.corpo.teclas = async (t) => {
		if (!t.frente) return;
		let y = Math.floor(w.mira.y - 0.6);
		while (w.estado({ ...w.mira, y: y - 1 }) === "air") y--;
		w.eu = { x: Math.floor(w.mira.x) + 0.5, y, z: Math.floor(w.mira.z) + 0.5 };
	};
	return ctx;
}

test("desce em escada na direção do destino, um bloco por degrau", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	assert.equal(await descerCavando(comTeclas(w), { x: 10, y: 54, z: 0 }), true);
	assert.deepEqual([w.eu.y, w.eu.z], [54, 0.5]);
	assert.ok(w.eu.x > 9 && w.eu.x < 12, String(w.eu.x));
});

test("não abre parede com lava atrás: contorna", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (let y = 50; y <= 62; y++) w.mundo.set(`5,${y},0`, "lava");
	const lava = [...w.mundo.keys()];
	assert.equal(await descerCavando(comTeclas(w), { x: 14, y: 54, z: 0 }), true);
	assert.ok(w.eu.y <= 60, String(w.eu.y));
	for (const l of lava) {
		const [x, y, z] = l.split(",").map(Number) as [number, number, number];
		assert.equal(w.estado({ x, y, z }), "lava");
		for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]] as const) {
			const v = { x: x + a, y: y + b, z: z + c };
			if (v.y <= 63) assert.notEqual(w.estado(v), "air", JSON.stringify(v));
		}
	}
});

test("em cima de uma caverna não abre o chão: anda até onde há pedra embaixo, ou desiste", async () => {
	const oco = (raio: number) => {
		const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		for (let x = -raio; x <= raio; x++) for (let z = -raio; z <= raio; z++) for (let y = 40; y <= 61; y++) w.mundo.set(`${x},${y},${z}`, "air");
		return w;
	};
	const estreita = oco(5);
	assert.equal(await descerCavando(comTeclas(estreita), { x: 20, y: 50, z: 0 }), true);
	assert.ok(estreita.eu.x > 5 && estreita.eu.y < 60, JSON.stringify(estreita.eu));
	const larga = oco(30);
	assert.equal(await descerCavando(comTeclas(larga), { x: 5, y: 45, z: 0 }), undefined, "diz que ali não há por onde");
	assert.deepEqual(larga.eu, { x: 0.5, y: 64, z: 0.5 });
	assert.equal(larga.estado({ x: 1, y: 63, z: 0 }), "grass_block");
});
