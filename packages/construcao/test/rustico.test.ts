import assert from "node:assert/strict";
import { test } from "node:test";
import { acabar, bausDoProjeto, completar, gerar, girar, LUXOS, materiais, MODELOS, outraMetade, PASSO, plantaDoEstilo, RUMOS, TODO_LUXO, validar } from "../src/index.ts";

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

test("armazém: catorze baús duplos que abrem, separados uns dos outros, e da porta se chega à frente de cada um", () => {
	for (const giro of [0, 1, 2, 3] as const) {
		const p = girar(gerar(plantaDoEstilo(completar({ modelo: "armazem" }))), giro), baus = bausDoProjeto(p), nome = (c: { x: number; y: number; z: number }) => `${c.x},${c.y},${c.z}`;
		const em = new Map(p.blocos.map((b) => [nome(b), b.estado])), livre = new Set(p.vazios.map(nome));
		assert.equal(baus.length, 14);
		assert.equal(p.blocos.filter((b) => b.estado.startsWith("chest")).length, 28, "nenhum fica sem par");
		const porta = p.blocos.find((b) => b.y === 1 && /_door/.test(b.estado))!, visto = new Set([`${porta.x},${porta.z}`]);
		for (const c of visto) for (const r of RUMOS) {
			const [x, z] = c.split(",").map(Number) as [number, number], n = { x: x + PASSO[r].x, z: z + PASSO[r].z };
			if (livre.has(nome({ ...n, y: 1 })) && livre.has(nome({ ...n, y: 2 }))) visto.add(`${n.x},${n.z}`);
		}
		for (const b of baus) for (const m of [b, b.outra!]) {
			assert.deepEqual(outraMetade(m, em.get(nome(m))!), m === b ? b.outra : { x: b.x, y: b.y, z: b.z });
			assert.match(em.get(nome({ ...m, y: m.y + 1 })) ?? "ar", /^(ar|chest\[.*|wall_torch\[.*)$/, "bloco cheio em cima de uma das metades não o deixa abrir");
			assert.ok(visto.has(`${m.x + PASSO[b.frente!].x},${m.z + PASSO[b.frente!].z}`), `sem caminho até ${nome(m)}, giro ${giro}`);
		}
	}
});

test("rústico sem modelo escolhe pelo tamanho", () => {
	assert.equal(completar({ estilo: "rustico" }).modelo, "lenhador");
	assert.equal(completar({ estilo: "rustico", tamanho: "media" }).modelo, "fazenda");
	assert.equal(completar({ estilo: "rustico", tamanho: "grande" }).modelo, "estalagem");
	assert.equal(completar({ modelo: "celeiro", tamanho: "pequena" }).tamanho, "grande");
});
