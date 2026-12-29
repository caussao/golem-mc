import assert from "node:assert/strict";
import { test } from "node:test";
import { completar, ESTILOS as TODOS, gerar, girar, materiais, plantaDoEstilo, TAMANHOS, validar } from "../src/index.ts";

/** As casas rústicas têm medidas e paredes próprias: ver `rustico.test.ts`. */
const ESTILOS = TODOS.filter((e) => e !== "rustico");
const FAIXA = { pequena: [150, 350], media: [350, 700], grande: [600, 1800] } as const;
const PERMITIDOS = /^(oak|spruce|birch)_(planks|log|slab|stairs|fence|door)$|^cobblestone(_stairs|_slab|_wall)?$|^(glass_pane|torch|crafting_table|furnace|chest|barrel|white_bed|ladder)$/;

for (const estilo of ESTILOS) test(`${estilo}: todo tamanho, andar, madeira e parede dá uma obra válida`, () => {
	for (const tamanho of TAMANHOS) for (const andares of [1, 2, 3]) for (const madeira of ["oak", "spruce", "birch"]) for (const parede of [undefined, "planks", "log", "cobblestone", "stone_bricks"]) {
		const caso = [estilo, tamanho, andares, madeira, parede].join(" ");
		const pedido = completar({ estilo, tamanho, andares, madeira, ...(parede ? { parede } : {}) });
		const projeto = gerar(plantaDoEstilo(pedido));
		assert.deepEqual(validar(projeto), [], caso);
		assert.ok(projeto.blocos.length <= 1400, `${caso}: ${projeto.blocos.length} blocos`);
		assert.equal(projeto.entrada.rumo, "south", caso);
		assert.equal(new Set(projeto.blocos.map((b) => `${b.x},${b.y},${b.z}`)).size, projeto.blocos.length, caso);
		if (madeira === "oak" && !parede) for (const v of [1, 2, 3]) assert.deepEqual(validar(girar(projeto, v)), [], `${caso}, girada ${v}`);
	}
});

test("sem pedir nada especial, a obra tem o tamanho certo e só material barato", () => {
	for (const estilo of ESTILOS) for (const tamanho of TAMANHOS) {
		const { blocos } = gerar(plantaDoEstilo(completar({ estilo, tamanho })));
		const [menos, mais] = FAIXA[tamanho];
		assert.ok(blocos.length >= menos && blocos.length <= mais, `${estilo} ${tamanho}: ${blocos.length} blocos`);
		const m = materiais(blocos);
		for (const item of m.keys()) assert.ok(PERMITIDOS.test(item) || estilo === "deserto" && /^sandstone(_slab)?$/.test(item), `${estilo} ${tamanho} pede ${item}`);
		assert.ok((m.get("glass_pane") ?? 0) <= (tamanho === "pequena" ? 16 : 36), `${estilo} ${tamanho}: ${m.get("glass_pane")} vidraças`);
		for (const item of ["white_bed", "chest", "crafting_table", "furnace"]) assert.ok(m.has(item), `${estilo} ${tamanho} sem ${item}`);
	}
});

test("madeira e parede pedidas aparecem na obra, e as que ninguém pediu não", () => {
	for (const estilo of ESTILOS) {
		const m = [...materiais(gerar(plantaDoEstilo(completar({ estilo, madeira: "dark_oak", parede: "bricks" }))).blocos).keys()];
		assert.ok(m.includes("bricks"), estilo);
		assert.ok(m.some((i) => i.startsWith("dark_oak_")) && !m.some((i) => /^(oak|spruce)_/.test(i)), estilo);
	}
});

test("completar respeita o pedido e preenche o resto", () => {
	assert.deepEqual(completar({}, "spruce"), { estilo: "cabana", tamanho: "pequena", madeira: "spruce", parede: "log", andares: 1 });
	assert.deepEqual(completar({ parede: "sandstone" }), { estilo: "deserto", tamanho: "pequena", madeira: "oak", parede: "sandstone", andares: 1 });
	assert.deepEqual(completar({ parede: "birch_planks", andares: 2 }), { estilo: "campo", tamanho: "media", madeira: "birch", parede: "planks", andares: 2 });
	assert.equal(completar({ parede: "stone_brick" }).parede, "stone_bricks");
	assert.equal(completar({ estilo: "torre", andares: 1 }).andares, 2);
	assert.equal(completar({ estilo: "pedra", andares: 9 }).andares, 3);
	assert.equal(completar({ madeira: "madeira que não existe" }, "outra").madeira, "oak");
	assert.throws(() => completar({ parede: "queijo" }), /queijo/);
});
