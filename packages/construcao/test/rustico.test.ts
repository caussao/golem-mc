import assert from "node:assert/strict";
import { test } from "node:test";
import { acabar, completar, gerar, girar, LUXOS, materiais, MODELOS, plantaDoEstilo, TODO_LUXO, validar } from "../src/index.ts";

const MADEIRAS = [["oak"], ["birch"], ["dark_oak", "oak"], ["spruce", "birch", "dark_oak"]];

for (const modelo of MODELOS) test(`rústico, ${modelo}: com qualquer madeira, com e sem luxo, dá para erguer e morar`, () => {
	for (const madeiras of MADEIRAS) for (const luxos of [{}, TODO_LUXO, { hay_block: 3, lantern: 1 }]) {
		const caso = `${madeiras.join("+")} ${JSON.stringify(luxos)}`;
		const pedido = completar({ modelo }, madeiras[0]);
		assert.equal(pedido.estilo, "rustico");
		const fazer = () => acabar(gerar(plantaDoEstilo(pedido, madeiras)), luxos);
		const projeto = fazer();
		assert.deepEqual(validar(projeto), [], caso);
		assert.deepEqual(validar(girar(projeto, 1)), [], `${caso}, girada`);
		assert.deepEqual(fazer(), projeto, caso);
		const m = materiais(projeto.blocos);
		for (const l of LUXOS) assert.ok((m.get(l) ?? 0) <= ((luxos as Record<string, number>)[l] ?? 0), `${caso}: ${l}`);
		for (const i of m.keys()) if (/_(planks|log|stairs|door)$/.test(i) && !i.startsWith("cobblestone")) assert.ok(madeiras.some((x) => i.startsWith(`${x}_`)), `${caso}: ${i}`);
		assert.ok(![...m.keys()].some((i) => i.startsWith("stripped_")), "a tora se descasca no lugar");
		// No criativo o comando aceita; em sobrevivência, a lanterna só pende de quem chega até embaixo.
		const em = new Map(projeto.blocos.map((b) => [`${b.x},${b.y},${b.z}`, b.estado]));
		for (const b of projeto.blocos) if (b.estado.includes("hanging=true")) assert.doesNotMatch(em.get(`${b.x},${b.y + 1},${b.z}`) ?? "nada", /^nada$|type=top|half=top|trapdoor/, `${caso}: lanterna em ${b.x} ${b.y} ${b.z}`);
	}
});

test("rústico sem modelo escolhe pelo tamanho", () => {
	assert.equal(completar({ estilo: "rustico" }).modelo, "lenhador");
	assert.equal(completar({ estilo: "rustico", tamanho: "media" }).modelo, "fazenda");
	assert.equal(completar({ estilo: "rustico", tamanho: "grande" }).modelo, "estalagem");
	assert.equal(completar({ modelo: "celeiro", tamanho: "pequena" }).tamanho, "grande");
});
