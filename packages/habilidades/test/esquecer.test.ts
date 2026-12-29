import assert from "node:assert/strict";
import { test } from "node:test";
import { eRuim, esquecerRuins, evitarLugar, lugarRuim } from "../src/index.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("ao sair de onde estava preso, esquece só os lugares ruins de há pouco", () => {
	const ctx = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }).contexto();
	const antigo = { x: 100, z: 0 }, novo = { x: 200, z: 0 };
	lugarRuim(ctx, "oak_log", antigo);
	// O primeiro foi marcado há uma hora.
	for (const [k, ate] of ctx.evitar) ctx.evitar.set(k, ate - 60 * 60_000);
	lugarRuim(ctx, "oak_log", novo);
	evitarLugar(ctx, "sand", novo);
	esquecerRuins(ctx, 10 * 60_000);
	assert.deepEqual([eRuim(ctx, "oak_log", antigo), eRuim(ctx, "oak_log", novo), ctx.evitar.size], [true, false, 2]);
});
