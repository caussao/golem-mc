import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { comGerente } from "./mundo.ts";

test("depois do /tp o terreno chega aos poucos: parado, ele olha de novo até ele chegar, e então para", async (t) => {
	let salto = 0, vezes = 0, chegou = false;
	const real = Date.now;
	t.mock.method(Date, "now", () => real() + salto);
	const pedacos = Array.from({ length: 121 }, (_, i) => ({ cx: (i % 11) - 3, cz: Math.floor(i / 11) - 5, y: 64, bioma: "plains", contagem: {} }));
	await comGerente("ajudante", 0, async (m) => {
		m.trocar.varrer = () => { vezes++; return { dimensao: "overworld", raio: 5, pedacos: chegou ? pedacos : [], pontos: [], achados: [] }; };
		const passar = async () => { vezes = 0; salto += 6_000; await dormir(1_200); return vezes; };
		m.fixos.estado = { ...m.fixos.estado as object, x: 40.5 };
		await passar();
		assert.ok(await passar() > 0, "não havia nada: olha de novo");
		chegou = true;
		assert.ok(await passar() > 0);
		await passar();
		assert.equal(await passar(), 0, "já viu tudo, e não saiu do lugar");
	});
	t.mock.restoreAll();
});
