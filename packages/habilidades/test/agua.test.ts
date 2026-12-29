import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pos } from "@golem/corpo";
import { chave } from "../src/contexto.ts";
import { matasDe } from "../src/explorar.ts";
import { quebrar } from "../src/minerar.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("areia do rio: boiando, ele pousa no fundo antes de cavar, e espera o tempo que a água cobra", async () => {
	const m = new MundoFalso({ x: 0.5, y: 62.4, z: 0.5 });
	m.mundo.set("1,60,0", "sand");
	const ctx = m.contexto();
	ctx.respirar = async (ms = 0) => { await new Promise((ok) => setTimeout(ok, ms)); return false; };
	const { estado } = ctx.corpo;
	let boiando = true;
	let paradas = 0;
	let demora = 0;
	Object.assign(ctx.corpo, {
		estado: async () => ({ ...await estado(), naAgua: true, noChao: !boiando }),
		blocos: ((ler) => async (ps: readonly Pos[], f?: boolean) => (await ler(ps, f)).map((b) => ({ ...b, dureza: 0.05 })))(ctx.corpo.blocos),
		teclas: async () => { boiando = false; },
		parar: async () => {},
		pararDeQuebrar: async () => { paradas++; },
		// Leva mais que os 2,8 segundos que ele esperaria no seco.
		quebrar: async (p: Pos) => { assert.equal(boiando, false, "cavou boiando"); demora = Date.now(); setTimeout(() => m.mundo.set(chave(p), "water"), 3_300); },
	});
	assert.equal(await quebrar(ctx, { x: 1, y: 60, z: 0 }), true);
	assert.equal(paradas, 0, "parar no meio perde o que já cavou");
	assert.ok(Date.now() - demora >= 3_000);
});

test("quem procura areia vai primeiro a uma praia ou a um rio que já viu", () => {
	assert.ok(matasDe(["sand"]).includes("beach") && matasDe(["sand"]).includes("river"));
});
