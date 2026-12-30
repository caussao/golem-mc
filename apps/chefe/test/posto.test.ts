import assert from "node:assert/strict";
import { test } from "node:test";
import { comPreparo } from "./mentira.ts";

test("quem segura o lugar de um colega, ou foi em casa por ele, não é dado por travado nem recebe outra coisa no meio", async () => {
	for (const noPosto of [true, false]) {
		const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
		for (const g of m.golems) g.mais = { ...g.mais, hora: { noite: false, falta: 8 * 60_000 } };
		await m.passar(m.chefe);
		const [a, b] = m.golems as [(typeof m.golems)[number], (typeof m.golems)[number]], antes = [a.atual?.chave, b.atual?.chave];
		assert.ok(antes.every(Boolean));
		if (noPosto) {
			a.mais = { ...a.mais, posto: { com: "G2", papel: "fora" } };
			b.mais = { ...b.mais, posto: { com: "G1", papel: "guarda" } };
		}
		for (let i = 0; i < 300; i++) await m.passar(m.chefe, 4000);
		assert.equal([a.atual?.chave, b.atual?.chave].join() === antes.join(), noPosto);
	}
});
