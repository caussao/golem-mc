import assert from "node:assert/strict";
import { test } from "node:test";
import { formaDe } from "../src/blocos.ts";
import { MALUCAS, maluca } from "../src/malucas.ts";

for (const nome of MALUCAS) test(`${nome}: cabe no arquivo, não repete célula e quase nada fica solto`, () => {
	const p = maluca(nome);
	const { x, y, z } = p.tamanho;
	assert.ok(p.blocos.length > 1000 && p.blocos.length < 15_000, `${p.blocos.length} blocos`);
	assert.ok(x <= 80 && z <= 80 && y <= 80, `${x} x ${y} x ${z}`);
	assert.equal(new Set(p.blocos.map((b) => `${b.x},${b.y},${b.z}`)).size, p.blocos.length);
	assert.ok(p.blocos.every((b) => b.x >= 0 && b.y >= 0 && b.z >= 0 && b.x < x && b.y < y && b.z < z && b.estado !== "air"));
	assert.ok(p.soltos <= 40, `${p.soltos} blocos soltos`);
	// Sempre o mesmo desenho: o que foi começado hoje tem de continuar igual amanhã.
	assert.deepEqual(maluca(nome).blocos, p.blocos);
});

test("onde há porta, dá para ficar de pé diante dela e as duas metades existem", () => {
	for (const nome of MALUCAS) {
		const p = maluca(nome);
		const mapa = new Map(p.blocos.map((b) => [`${b.x},${b.y},${b.z}`, b.estado]));
		for (const b of p.blocos.filter((q) => /_door\[/.test(q.estado) && /half=lower/.test(q.estado))) {
			assert.match(mapa.get(`${b.x},${b.y + 1},${b.z}`) ?? "", /half=upper/, `${nome} em ${b.x} ${b.y} ${b.z}`);
			const chao = mapa.get(`${b.x},${b.y - 1},${b.z}`);
			assert.ok(b.y === 1 || (chao && formaDe(chao) !== "nada"), `${nome}: porta sem chão em ${b.x} ${b.y} ${b.z}`);
		}
	}
});
