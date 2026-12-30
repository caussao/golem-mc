import assert from "node:assert/strict";
import { test } from "node:test";
import { irParaACama } from "../src/mutirao.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("o guia arma a cama pelo lado que estiver livre: num deles alguém deixou uma bancada", async () => {
	for (const lado of [undefined, "crafting_table", "white_bed[facing=north,part=foot]"]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		if (lado) m.mundo.set("1,64,0", lado);
		m.dar([["white_bed", 1]]);
		await irParaACama(ctx, { cama, armar: [cama] });
		assert.match(m.estado(cama), /_bed/, lado);
		assert.deepEqual(ctx.memoria.guardado("cama"), cama);
		if (lado) assert.equal(m.estado({ x: 1, y: 64, z: 0 }), lado, "o que é de outro fica");
	}
});
