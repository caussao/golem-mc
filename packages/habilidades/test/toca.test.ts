import assert from "node:assert/strict";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import { fazerToca, fecharToca, tocaFechada } from "../src/toca.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("caído no buraco que abriu no piso da base, sai dele antes de tapar", async () => {
	for (const [dx, dz] of [[0, 0], [1, 0]] as const) {
		const c = { x: 0, y: 50, z: 0 };
		const w = new MundoFalso({ x: dx + 0.5, y: 49, z: dz + 0.5 });
		for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (const y of [50, 51]) w.mundo.set(`${x},${y},${z}`, "air");
		w.mundo.set(`${dx},49,${dz}`, "air");
		w.dar([["cobblestone", 8]]);
		const ctx = w.contexto();
		await fecharToca(ctx, c);
		assert.equal(await tocaFechada(ctx, c), true);
		assert.equal(w.eu.y, 50);
		assert.deepEqual(w.recusas, []);
	}
});

test("a bancada e a fornalha da base nova ficam lembradas na hora", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.dar([["iron_pickaxe", 1], ["cobblestone", 32], ["crafting_table", 1], ["furnace", 1]]);
	const memoria = new Memoria(":memory:");
	const ctx = { ...w.contexto(), memoria };
	// O navegador do jogo cava até lá; o de papel só chega onde já há chão livre.
	ctx.corpo.ir = async (p) => {
		w.eu = { x: Math.floor(p.x) + 0.5, y: Math.floor(p.y), z: Math.floor(p.z) + 0.5 };
		for (const y of [0, 1]) w.mundo.set(`${Math.floor(p.x)},${Math.floor(p.y) + y},${Math.floor(p.z)}`, "air");
		return true;
	};
	const c = await fazerToca(ctx);
	assert.deepEqual(memoria.todos("estacao", "overworld").map((l) => [l.chave, l.x - c.x, l.y - c.y, l.z - c.z]).sort(), [["crafting_table", 1, 0, 1], ["furnace", 1, 0, -1]]);
	memoria.fechar();
});

test("vão em cima de um baú: fecha por fora, e o baú continua abrindo", async () => {
	// Como no diário: um baú posto no vão da parede por onde ele entrou, com o vão de cima ainda aberto para o túnel.
	const c = { x: 0, y: 50, z: 0 };
	const w = new MundoFalso({ x: 0.5, y: 50, z: 0.5 });
	for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (const y of [50, 51]) w.mundo.set(`${x},${y},${z}`, "air");
	w.mundo.set("0,50,-2", "chest");
	w.mundo.set("0,51,-2", "air");
	w.mundo.set("0,51,-3", "air");
	w.dar([["cobblestone", 8]]);
	const ctx = w.contexto();
	assert.equal(await tocaFechada(ctx, c), false);
	await fecharToca(ctx, c);
	assert.equal(w.estado({ x: 0, y: 51, z: -2 }), "air");
	assert.equal(w.estado({ x: 0, y: 51, z: -3 }), "cobblestone");
	assert.equal(await tocaFechada(ctx, c), true);
	assert.equal(w.itens.get("cobblestone"), 7);
});
