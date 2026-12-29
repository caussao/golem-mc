import assert from "node:assert/strict";
import { test } from "node:test";
import { colocar, desprotegerArea, intocavel, oQueVestir, proteger, protegerArea, quebrar } from "../src/index.ts";
import { MundoFalso } from "./mundo-falso.ts";

const pilha = (item: string, espaco: number) => ({ item, espaco, quantidade: 1 });

test("veste só o que é melhor do que já está no corpo", () => {
	const tem = [pilha("iron_chestplate", 10), pilha("leather_chestplate", 11), pilha("golden_boots", 12), pilha("shield", 13), pilha("diamond_sword", 0)];
	assert.deepEqual(oQueVestir(tem, []), [
		{ item: "iron_chestplate", de: 10, para: 37 }, { item: "golden_boots", de: 12, para: 39 }, { item: "shield", de: 13, para: 40 },
	]);
	assert.deepEqual(oQueVestir(tem, [undefined, "diamond_chestplate", undefined, "iron_boots", "torch"]), []);
});

test("na área que um dono protegeu nada é quebrado nem posto; na obra do Golem lá dentro, sim", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	m.dar([["cobblestone", 8]]);
	const alvo = { x: 2, y: 63, z: 0 };
	protegerArea(ctx, "overworld", { x: 0, y: 64, z: 0 }, 5, "Ana");
	assert.equal(await quebrar(ctx, alvo), false);
	assert.equal(await colocar(ctx, { x: 2, y: 64, z: 0 }, "cobblestone"), false);
	assert.notEqual(m.estado(alvo), "air");
	assert.equal(intocavel(ctx, "overworld", { x: 6, y: 64, z: 0 }), false);
	assert.equal(intocavel(ctx, "the_nether", alvo), false);
	proteger(ctx, { dimensao: "overworld", min: { x: 2, y: 63, z: 0 }, max: { x: 3, y: 66, z: 1 } });
	assert.equal(intocavel(ctx, "overworld", alvo), false);
	assert.equal(desprotegerArea(ctx, "overworld", { x: 1, y: 70, z: 1 }), 1);
	assert.equal(desprotegerArea(ctx, "overworld", { x: 1, y: 70, z: 1 }), 0);
	assert.equal(await quebrar(ctx, { x: 1, y: 63, z: 1 }), true);
});
