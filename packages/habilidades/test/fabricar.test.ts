import assert from "node:assert/strict";
import { test } from "node:test";
import { recolher } from "../src/fabricar.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("sem picareta ele não quebra a fornalha: com a mão ela demora e se perde", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "furnace");
	const ctx = w.contexto();
	const ler = ctx.corpo.blocos.bind(ctx.corpo);
	let quebrou = 0;
	ctx.corpo.blocos = async (ps, detalhe) => (await ler(ps, detalhe)).map((b) => (b.id === "furnace" ? { ...b, soltaItem: false } : b));
	ctx.corpo.quebrar = async () => { quebrou++; };
	await recolher(ctx, { x: 2, y: 64, z: 0 }, "furnace");
	assert.equal(quebrou, 0);
	assert.equal(w.estado({ x: 2, y: 64, z: 0 }), "furnace");
	assert.match(ctx.diario.join(), /sem picareta/);
});
