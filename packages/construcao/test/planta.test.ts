import assert from "node:assert/strict";
import { test } from "node:test";
import { segue } from "../../cerebro/src/esquemas.ts";
import { type BlocoDoProjeto, type Elemento, ESQUEMA_PLANTA, gerar, GUIA_DA_PLANTA, itemDe, materiais, type Projeto, validar } from "../src/index.ts";
import { EXEMPLO_DE_PLANTA } from "../src/guia.ts";

/** Uma caixa de 7 por 7 com porta no meio da frente e telhado plano, mais o que o teste quiser. */
const planta = (...mais: Elemento[]) => ({
	nome: "t", estilo: "t", paleta: { parede: "oak_planks", tora: "oak_log" },
	elementos: [
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: 7, profundidade: 7, bloco: "parede", borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 7, profundidade: 7, altura: 3, bloco: "parede" },
		{ tipo: "porta", x: 3, y: 1, z: 0, bloco: "oak_door" },
		...mais,
	] as Elemento[],
});
const plano: Elemento = { tipo: "telhado", forma: "plano", x: 0, y: 4, z: 0, largura: 7, profundidade: 7, beiral: 0, bloco: "oak_slab" };
const em = (p: Projeto, x: number, y: number, z: number) => p.blocos.find((b: BlocoDoProjeto) => b.x === x && b.y === y && b.z === z)?.estado;

test("piso, paredes, porta e entrada", () => {
	const p = gerar(planta(plano));
	assert.deepEqual(p.tamanho, { x: 7, y: 5, z: 7 });
	assert.equal(em(p, 0, 0, 3), "cobblestone");
	assert.equal(em(p, 3, 0, 3), "oak_planks");
	assert.equal(em(p, 3, 1, 0), "oak_door[facing=south,half=lower]");
	assert.equal(em(p, 3, 2, 0), "oak_door[facing=south,half=upper]");
	assert.equal(em(p, 3, 4, 3), "oak_slab[type=bottom]");
	assert.deepEqual(p.entrada, { x: 3, y: 1, z: -1, rumo: "south" });
	// 5 × 5 × 3 de ar dentro, mais 2 de altura por 2 de fundo na frente.
	assert.equal(p.vazios.length, 79);
	assert.ok(p.vazios.some((v) => v.x === 3 && v.y === 1 && v.z === -2));
});

test("a obra é recortada para o canto e a porta vira para o norte", () => {
	const d = planta(plano);
	d.elementos = d.elementos.map((e) => e.tipo === "porta" ? { ...e, x: 6, z: 3 } : e).map((e) => ({ ...e, x: e.x - 20, z: e.z + 9 }));
	const p = gerar(d);
	assert.deepEqual(p.entrada, { x: 3, y: 1, z: -1, rumo: "south" });
	assert.equal(em(p, 3, 1, 0), "oak_door[facing=south,half=lower]");
	assert.ok(p.blocos.every((b) => b.x >= 0 && b.z >= 0 && b.x < p.tamanho.x && b.z < p.tamanho.z));
});

test("paredes com cantos, pilares, base e topo; toras deitam ao longo da parede", () => {
	const p = gerar({ ...planta(), elementos: [
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 7, profundidade: 7, altura: 4, bloco: "tora", cantos: "tora", pilares: 3, base: "cobblestone", topo: "tora" },
		{ tipo: "porta", x: 2, y: 1, z: 0, bloco: "oak_door" },
	] });
	assert.equal(em(p, 1, 1, 0), "cobblestone");
	assert.equal(em(p, 0, 2, 0), "oak_log[axis=y]");
	assert.equal(em(p, 3, 2, 0), "oak_log[axis=y]");
	assert.equal(em(p, 1, 2, 0), "oak_log[axis=x]");
	assert.equal(em(p, 0, 2, 1), "oak_log[axis=z]");
	assert.equal(em(p, 3, 4, 0), "oak_log[axis=y]");
});

test("telhado de duas águas: sobe para o meio, cumeeira de laje, empena fechada, ponta arrematada", () => {
	const p = gerar(planta({ tipo: "telhado", forma: "duas-aguas", x: 0, y: 4, z: 0, largura: 7, profundidade: 7, eixo: "z", beiral: 1, bloco: "oak_planks", borda: "cobblestone" }));
	// O beiral empurrou tudo um para leste e um para o sul.
	assert.equal(em(p, 0, 3, 4), "oak_stairs[facing=east,half=bottom]");
	assert.equal(em(p, 8, 3, 4), "oak_stairs[facing=west,half=bottom]");
	assert.equal(em(p, 3, 6, 4), "oak_stairs[facing=east,half=bottom]");
	assert.equal(em(p, 4, 7, 4), "oak_slab[type=bottom]");
	assert.equal(em(p, 4, 6, 1), "oak_planks");
	assert.equal(em(p, 0, 3, 0), "cobblestone_stairs[facing=east,half=bottom]");
	assert.equal(em(p, 1, 3, 0), "cobblestone_stairs[facing=west,half=top]");
	assert.ok(!validar(p).some((e) => /telhado|apoio/.test(e)));
});

test("telhado de quatro águas fecha em pirâmide e em cumeeira", () => {
	for (const largura of [7, 8, 12]) {
		const p = gerar({ ...planta(), elementos: [
			{ tipo: "piso", x: 0, y: 0, z: 0, largura, profundidade: 7, bloco: "parede" },
			{ tipo: "paredes", x: 0, y: 1, z: 0, largura, profundidade: 7, altura: 3, bloco: "parede" },
			{ tipo: "porta", x: 3, y: 1, z: 0, bloco: "oak_door" },
			{ tipo: "telhado", forma: "quatro-aguas", x: 0, y: 4, z: 0, largura, profundidade: 7, beiral: 2, bloco: "oak_stairs" },
			{ tipo: "luz", x: 3, y: 2, z: 5 },
		] });
		assert.deepEqual(validar(p), []);
		assert.equal(p.tamanho.y, 8);
		assert.equal(p.tamanho.x, largura + 4);
	}
});

test("janela corre ao longo da parede, com peitoril do lado de fora", () => {
	const p = gerar(planta(plano, { tipo: "janela", x: 6, y: 2, z: 2, largura: 3, altura: 1, bloco: "glass_pane", peitoril: "cobblestone" }));
	for (const z of [2, 3, 4]) assert.equal(em(p, 6, 2, z), "glass_pane");
	assert.equal(em(p, 7, 1, 3), "cobblestone_stairs[facing=west,half=top]");
	assert.equal(em(p, 7, 0, 3), undefined);
});

test("escada abre o piso de cima, e a de mão se prende na parede", () => {
	const alto = (e: Elemento) => gerar({ ...planta(), elementos: [
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: 7, profundidade: 9, bloco: "parede" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 7, profundidade: 9, altura: 7, bloco: "parede" },
		{ tipo: "piso", x: 1, y: 4, z: 1, largura: 5, profundidade: 7, bloco: "parede" },
		{ ...plano, y: 8, profundidade: 9 } as Elemento,
		{ tipo: "porta", x: 3, y: 1, z: 0, bloco: "oak_door" }, e, { tipo: "luz", x: 5, y: 3, z: 4 }, { tipo: "luz", x: 5, y: 7, z: 4 },
	] });
	const degraus = alto({ tipo: "escada", x: 1, y: 1, z: 2, altura: 4, rumo: "south", bloco: "oak_planks" });
	assert.equal(em(degraus, 1, 4, 5), "oak_stairs[facing=south,half=bottom]");
	assert.equal(em(degraus, 1, 4, 4), undefined);
	assert.deepEqual(validar(degraus), []);
	// Longe da parede, cada degrau ganha um apoio virado embaixo.
	const solta = alto({ tipo: "escada", x: 3, y: 1, z: 2, altura: 4, rumo: "south", bloco: "oak_planks" });
	assert.equal(em(solta, 3, 1, 3), "oak_stairs[facing=north,half=top]");
	assert.deepEqual(validar(solta), []);
	const mao = alto({ tipo: "escada", x: 1, y: 1, z: 7, altura: 4, rumo: "south", bloco: "ladder" });
	assert.equal(em(mao, 1, 4, 7), "ladder[facing=north]");
	assert.deepEqual(validar(mao), []);
});

test("varanda abre passagem na frente da porta e não cobre a casa", () => {
	const p = gerar(planta(plano, { tipo: "varanda", x: 0, y: 0, z: -3, largura: 7, profundidade: 3, altura: 2, piso: "parede", pilares: "tora", guarda: "oak_fence", cobertura: "oak_slab" }, { tipo: "luz", x: 3, y: 3, z: 5 }));
	assert.equal(em(p, 0, 2, 0), "oak_log[axis=y]");
	assert.equal(em(p, 2, 1, 0), "oak_fence");
	assert.equal(em(p, 3, 1, 0), undefined);
	assert.equal(em(p, 0, 1, 1), "oak_fence");
	assert.equal(em(p, 3, 3, 1), "oak_slab[type=bottom]");
	assert.deepEqual(validar(p), []);
});

test("móveis viram para o rumo, cama tem duas metades e tocha acha a parede", () => {
	const p = gerar(planta(plano,
		{ tipo: "movel", x: 4, y: 1, z: 5, bloco: "white_bed", rumo: "east" }, { tipo: "movel", x: 1, y: 1, z: 1, bloco: "chest", rumo: "south" },
		{ tipo: "movel", x: 1, y: 1, z: 2, bloco: "crafting_table", rumo: "south" }, { tipo: "luz", x: 5, y: 2, z: 3 }, { tipo: "luz", x: 3, y: 1, z: 3 }));
	assert.equal(em(p, 4, 1, 5), "white_bed[facing=east,part=foot]");
	assert.equal(em(p, 5, 1, 5), "white_bed[facing=east,part=head]");
	assert.equal(em(p, 1, 1, 1), "chest[facing=south]");
	assert.equal(em(p, 1, 1, 2), "crafting_table");
	assert.equal(em(p, 5, 2, 3), "wall_torch[facing=west]");
	assert.equal(em(p, 3, 1, 3), "torch");
});

test("a chaminé atravessa o telhado e o beiral de uma ala não entra na casa", () => {
	const chamine: Elemento = { tipo: "chamine", x: 3, y: 1, z: 5, altura: 6, bloco: "cobblestone" };
	assert.equal(em(gerar(planta(chamine, plano)), 3, 4, 5), "cobblestone");
	assert.equal(em(gerar(planta(plano, chamine)), 3, 6, 5), "cobblestone_wall");
	const ala = gerar(planta(plano, { tipo: "telhado", forma: "plano", x: 7, y: 2, z: 0, largura: 4, profundidade: 7, beiral: 2, bloco: "cobblestone" }));
	assert.equal(em(ala, 5, 2, 5), undefined);
	assert.equal(em(ala, 6, 2, 5), "oak_planks");
});

test("coluna que começa no gramado ganha um bloco enterrado", () => {
	assert.equal(em(gerar(planta(plano, { tipo: "pilar", x: 8, y: 1, z: 0, altura: 2, bloco: "oak_fence" })), 8, 0, 0), "cobblestone");
});

test("os erros saem todos juntos e em português", () => {
	const erro = (...e: Elemento[]) => { try { gerar(planta(...e)); } catch (x) { return (x as Error).message; } return ""; };
	assert.match(erro({ tipo: "bloco", x: 1, y: 1, z: 1, bloco: "oak_plank" }), /"oak_plank" não está na paleta nem é um bloco/);
	assert.match(erro({ tipo: "janela", x: 2, y: 2, z: 3, largura: 1, altura: 1, bloco: "glass_pane" }), /janela em \(2, 2, 3\).*não cabe em nenhuma parede/);
	assert.match(erro({ tipo: "porta", x: 0, y: 1, z: 0, bloco: "oak_door" }, { tipo: "porta", x: 3, y: 1, z: 3, bloco: "oak_door" }), /porta em \(3, 1, 3\) precisa estar no meio de uma parede/);
	assert.match(erro({ tipo: "luz", x: 3, y: 3, z: 3 }), /luz em \(3, 3, 3\) não tem parede/);
	assert.match(erro({ tipo: "movel", x: 5, y: 1, z: 5, bloco: "white_bed", rumo: "east" }), /não cabe: \(6, 1, 5\) já tem oak_planks/);
	assert.match(erro({ tipo: "bloco", x: 1, y: 5, z: 1, bloco: "oak_stairs" }), /precisa de rumo/);
	assert.match(erro({ tipo: "pilar", x: 1, y: -1, z: 1, altura: 2, bloco: "tora" }), /y = -1/);
	assert.match(erro({ tipo: "piso", x: 1, y: 1, z: 1, largura: 100000, profundidade: 2, bloco: "tora" }), /largura = 100000/);
	assert.match(erro({ tipo: "torreao", x: 1, y: 1, z: 1 } as unknown as Elemento), /não existe: "torreao"/);
	assert.equal(erro({ tipo: "luz", x: 3, y: 3, z: 3 }, { tipo: "luz", x: 3, y: 3, z: 2 }).split("\n").length, 2);
	assert.throws(() => gerar({ ...planta(), elementos: planta().elementos.slice(0, 2) }), /falta a porta de entrada/);
	assert.throws(() => gerar({ ...planta(), elementos: [] }), /nenhum bloco/);
});

test("o exemplo do guia segue o esquema e passa na conferência", () => {
	assert.ok(segue(ESQUEMA_PLANTA, EXEMPLO_DE_PLANTA));
	assert.deepEqual(validar(gerar(EXEMPLO_DE_PLANTA)), []);
	assert.ok(GUIA_DA_PLANTA.includes("Coordenadas"));
});

test("o esquema é fechado, cabe nos limites da API e o guia fala de todos os tipos", () => {
	let opcionais = 0;
	const aceitos = new Set(["type", "description", "properties", "required", "additionalProperties", "items", "anyOf", "enum", "const"]);
	const ver = (e: Record<string, unknown>) => {
		for (const campo of Object.keys(e)) assert.ok(aceitos.has(campo), campo);
		if (e.type === "object") {
			assert.equal(e.additionalProperties, false);
			const campos = e.properties as Record<string, Record<string, unknown>>;
			opcionais += Object.keys(campos).length - (e.required as string[]).length;
			Object.values(campos).forEach(ver);
		}
		if (e.items) ver(e.items as Record<string, unknown>);
		for (const x of (e.anyOf ?? []) as Record<string, unknown>[]) {
			ver(x);
			const tipo = (x.properties as { tipo: { const: string } }).tipo.const;
			assert.ok(GUIA_DA_PLANTA.includes(`- ${tipo}:`), tipo);
		}
	};
	ver(ESQUEMA_PLANTA);
	assert.ok(opcionais <= 24, `${opcionais} campos opcionais`);
});

test("cada bloco sabe o item que o põe", () => {
	const casos: [string, string, number][] = [
		["wall_torch[facing=east]", "torch", 1], ["redstone_wall_torch[facing=east]", "redstone_torch", 1], ["oak_wall_sign[facing=east]", "oak_sign", 1], ["oak_wall_hanging_sign[facing=east]", "oak_hanging_sign", 1],
		["white_wall_banner[facing=east]", "white_banner", 1], ["creeper_wall_head[facing=east]", "creeper_head", 1], ["tube_coral_wall_fan", "tube_coral_fan", 1],
		["oak_door[half=lower]", "oak_door", 1], ["oak_door[half=upper]", "oak_door", 0], ["white_bed[part=head]", "white_bed", 0], ["white_bed[part=foot]", "white_bed", 1],
		["oak_slab[type=double]", "oak_slab", 2], ["oak_slab[type=top]", "oak_slab", 1], ["oak_stairs[half=top]", "oak_stairs", 1], ["redstone_wire", "redstone", 1], ["wheat[age=7]", "wheat_seeds", 1],
		["water", "water_bucket", 1], ["candle[candles=3]", "candle", 3], ["stone_brick_wall", "stone_brick_wall", 1], ["air", "air", 0], ["farmland", "dirt", 1],
	];
	for (const [estado, item, quantidade] of casos) assert.deepEqual(itemDe(estado), { item, quantidade }, estado);
	assert.deepEqual([...materiais([{ x: 0, y: 0, z: 0, estado: "potted_poppy" }])], [["flower_pot", 1], ["poppy", 1]]);
});
