import assert from "node:assert/strict";
import { test } from "node:test";
import { completar, gerar, plantaDoEstilo } from "@golem/construcao";
import { Memoria } from "@golem/memoria";
import { reservadoNaBase } from "../src/fabricar.ts";
import { lembrarSuperficie } from "../src/mover.ts";
import { escolherTerreno, lugaresPlanos } from "../src/terreno.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("lugares planos: ficam de fora o mar, a encosta e o que ele nunca viu", () => {
	const d = "teste-planos";
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) lembrarSuperficie(d, x, z, x < 0 ? 62 : z < 0 ? 70 + 20 * Math.abs(x + z) : 80);
	const lugares = lugaresPlanos(d, { x: 0, y: 40, z: 0 });
	assert.ok(lugares.length > 0);
	for (const p of lugares) assert.ok(p.y === 80 && p.x > 0 && p.z > 0 && p.x < 48 && p.z < 48, JSON.stringify(p));
	assert.deepEqual(lugaresPlanos("nunca-vista", { x: 0, y: 64, z: 0 }), []);
});

test("com a base no subsolo, a obra vai na superfície em cima dela", async () => {
	const w = new MundoFalso({ x: 0, y: 40, z: 0 }, () => 80);
	const memoria = new Memoria(":memory:");
	const ctx = { ...w.contexto(), memoria };
	const projeto = gerar(plantaDoEstilo(completar({ campo: "plantacao", tamanho: "pequena" }, "oak")));
	const { dimensao } = await ctx.corpo.estado();
	await assert.rejects(escolherTerreno(ctx, projeto, { x: 0, y: 40, z: 0 }));
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) lembrarSuperficie(dimensao, x, z, 80);
	assert.equal((await escolherTerreno(ctx, projeto, { x: 0, y: 40, z: 0 })).origem.y, 80);
	memoria.fechar();
});

test("o meio da base e o lugar da cama não recebem fornalha", () => {
	const memoria = new Memoria(":memory:");
	const base = { x: 10, y: 50, z: 10, dimensao: "overworld" };
	memoria.guardar("base", base);
	const r = (x: number, y: number, z: number, d = "overworld") => reservadoNaBase({ memoria }, d, { x, y, z });
	assert.deepEqual([r(10, 50, 10), r(9, 50, 10), r(9, 50, 9)], [true, true, true]);
	assert.deepEqual([r(11, 50, 10), r(10, 50, 11), r(10, 51, 10), r(10, 50, 10, "the_nether")], [false, false, false, false]);
	memoria.fechar();
});
