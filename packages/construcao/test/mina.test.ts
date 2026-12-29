import assert from "node:assert/strict";
import { test } from "node:test";
import { acabar } from "../src/estilos.ts";
import { projetoDaMina } from "../src/mina.ts";
import { TODO_LUXO } from "../src/rustico.ts";
import { validar } from "../src/validar.ts";

for (const tamanho of ["pequena", "media", "grande"] as const) for (const madeiras of [["oak"], ["spruce", "oak"], ["birch", "spruce", "dark_oak"]]) {
	test(`casa da mina ${tamanho} de ${madeiras.join(", ")}: dá para erguer e morar, com baús, bancada, fogo e a boca aberta no piso`, () => {
		for (const luxos of [{}, TODO_LUXO]) {
			const p = acabar(projetoDaMina(madeiras, tamanho), luxos);
			assert.deepEqual(validar(p), []);
			const conta = (id: string) => p.blocos.filter((b) => b.estado.split("[")[0] === id).length;
			assert.ok(conta("chest") >= 2 && conta("crafting_table") === 1 && conta("furnace") >= 1, "falta móvel");
			assert.equal(p.entrada.rumo, "south");
			const piso = new Set(p.blocos.filter((b) => b.y === 0).map((b) => `${b.x},${b.z}`));
			const boca = p.vazios.filter((v) => v.y === 1 && !piso.has(`${v.x},${v.z}`) && v.z > p.entrada.z + 1);
			assert.equal(boca.length, 3);
			assert.equal(new Set(boca.map((b) => b.x)).size, 1, "a boca é uma fileira só");
		}
	});
}
test("sem madeira, diz o que falta", () => assert.throws(() => projetoDaMina([]), /madeira/));
