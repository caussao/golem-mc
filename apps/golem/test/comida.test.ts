import assert from "node:assert/strict";
import { test } from "node:test";
import type { Estado } from "@golem/corpo";
import { type Contexto, esperarAbrigado } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { desvioAte, comidaGuardada, comidaParaObra, necessidades, precisaComerJa, refeicaoAMao } from "../src/necessidades.ts";

const corpo = (vida: number, fome: number) => ({ vida, vidaMaxima: 20, fome }) as Estado;

test("na obra, só para para comer com fome ou ferido sem poder se curar", () => {
	const nada = new Map<string, number>();
	assert.equal(comidaParaObra(nada, corpo(20, 16)), undefined);
	assert.ok(comidaParaObra(nada, corpo(20, 14)));
	assert.equal(comidaParaObra(nada, corpo(20, 10), { abrigo: true }), undefined, "o dormitório da primeira noite vem antes da caça");
	assert.ok(comidaParaObra(nada, corpo(20, 7), { abrigo: true }));
	assert.ok(comidaParaObra(nada, corpo(9, 10), { abrigo: true }), "ferido, come");
	assert.ok(comidaParaObra(nada, corpo(9, 17)));
	assert.equal(comidaParaObra(nada, corpo(9, 19)), undefined);
	assert.equal(comidaParaObra(new Map([["cooked_beef", 1]]), corpo(9, 10)), undefined);
});

test("carne crua na mochila não mata a fome: assa a que tem mais, com a fornalha que leva; no fogo, espera", () => {
	const leva = new Map([["wooden_pickaxe", 1], ["furnace", 3], ["porkchop", 3], ["chicken", 6]]);
	assert.deepEqual(comidaParaObra(leva, corpo(6, 5), { escuro: true, noite: true }), { pedido: { tipo: "ter", item: "cooked_chicken", quantidade: 6 } });
	assert.equal(comidaParaObra(new Map([["wooden_pickaxe", 1], ["furnace", 3]]), corpo(6, 5), { noFogo: new Map([["cooked_chicken", 6]]) }), undefined);
	const semNada = comidaParaObra(new Map([["wooden_pickaxe", 1], ["chicken", 6]]), corpo(20, 5));
	assert.ok(semNada && "acao" in semNada, "sem como assar, vai atrás de comida");
});

test("com carne crua e picareta de pedra, assa em vez de caçar", () => {
	assert.deepEqual(comidaParaObra(new Map([["beef", 2], ["stone_pickaxe", 1]]), corpo(20, 10)), { pedido: { tipo: "ter", item: "cooked_beef", quantidade: 2 } });
});

test("comida em uma fornalha longe não conta, e o trigo do baú vira pão", async () => {
	const memoria = new Memoria(":memory:");
	const estado = { ...corpo(20, 10), x: 0, y: 64, z: 0, dimensao: "overworld" } as unknown as Estado;
	const ctx = { memoria, corpo: { inventario: async () => [], vestido: async () => [], estado: async () => estado, entidades: async () => [] } } as unknown as Contexto;
	const nomes = async () => (await necessidades(ctx, estado)).map((v) => v.nome);
	const bife = (z: number) => memoria.guardar("fornadas", [{ onde: { x: 0, y: 64, z }, dimensao: "overworld", item: "cooked_beef", quantidade: 3, faltaMs: 0, pus: false, falhas: 0 }]);
	bife(130);
	assert.ok((await nomes()).includes("comida"));
	bife(10);
	assert.ok(!(await nomes()).includes("comida"));
	assert.ok(!(await nomes()).includes("pão"));
	memoria.guardar("meus", ["3,64,3"]);
	memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 3, y: 64, z: 3, dados: { dono: "golem", itens: { wheat: 12 } } });
	bife(130);
	// Com trigo guardado, o pão vem antes de sair para caçar, com qualquer fome.
	for (const fome of [4, 10, 18]) {
		estado.fome = fome;
		assert.ok((await nomes()).indexOf("pão") < (await nomes()).indexOf("comida"), `fome ${fome}`);
	}
	memoria.fechar();
});

test("na obra, no escuro e sem armadura: não sai para caçar, a não ser com a fome no fim", () => {
	const nada = new Map<string, number>();
	const escuro = { escuro: true, noite: true };
	assert.equal(comidaParaObra(nada, corpo(20, 10), escuro), undefined, "com fome, a obra continua");
	const ferido = comidaParaObra(nada, corpo(9, 10), escuro);
	assert.ok(ferido && "acao" in ferido && ferido.acao === esperarAbrigado, "ferido, espera o dia fechado");
	assert.equal(comidaParaObra(nada, corpo(9, 10), { escuro: true, noite: false }), undefined, "antes de escurecer, ainda trabalha");
	const caca = comidaParaObra(nada, corpo(20, 10));
	assert.ok(caca && "acao" in caca && caca.acao !== esperarAbrigado);
	assert.deepEqual(comidaParaObra(nada, corpo(20, 3), escuro), caca, "com a fome no fim, caça mesmo assim");
	const guardada = { tipo: "ter", item: "bread", quantidade: 4 } as const;
	assert.deepEqual(comidaParaObra(nada, corpo(9, 10), { ...escuro, guardada }), { pedido: guardada }, "o que há no baú vem antes de tudo");
	assert.ok(comidaParaObra(new Map([["beef", 2], ["stone_pickaxe", 1]]), corpo(9, 10), escuro), "carne na mão, assa ali mesmo");
});

test("a cama sai da cor de que já há três lãs, na mochila ou nos baús; senão, branca", async () => {
	const memoria = new Memoria(":memory:");
	const estado = { ...corpo(20, 20), x: 0, y: 64, z: 0, dimensao: "overworld" } as unknown as Estado;
	let itens: Record<string, number> = {};
	const ctx = { memoria, corpo: { inventario: async () => Object.entries(itens).map(([item, quantidade], espaco) => ({ item, quantidade, espaco })), vestido: async () => [], estado: async () => estado, entidades: async () => [] } } as unknown as Contexto;
	memoria.guardar("base", { x: 0, y: 64, z: 0, dimensao: "overworld" });
	memoria.lembrar({ tipo: "mob", chave: "sheep", dimensao: "overworld", x: 60, y: 64, z: 0 });
	const cama = async (mochila: Record<string, number>, bau: Record<string, number> = {}) => {
		itens = mochila;
		memoria.guardar("meus", ["3,64,3"]);
		memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 3, y: 64, z: 3, dados: { dono: "golem", itens: bau } });
		const v = (await necessidades(ctx, estado)).find((x) => x.nome === "cama");
		return v && "pedido" in v.fazer && v.fazer.pedido.tipo === "ter" ? v.fazer.pedido.item : undefined;
	};
	assert.equal(await cama({}), "white_bed");
	assert.equal(await cama({ black_wool: 6 }), "black_bed");
	assert.equal(await cama({ black_wool: 2 }), "white_bed", "com duas, ovelha preta é rara");
	assert.equal(await cama({ white_wool: 2, black_wool: 3, gray_wool: 5 }), "gray_bed", "a que mais houver");
	assert.equal(await cama({ black_wool: 1, white_wool: 1 }, { black_wool: 2 }), "black_bed", "a do baú soma");
	memoria.fechar();
});

test("quase sem vida e sem nada pronto para comer, a comida de perto vem antes de tudo; com pão, os reflexos bastam", async () => {
	const memoria = new Memoria(":memory:");
	const estado = { ...corpo(5, 10), x: 0, y: 64, z: 0, dimensao: "overworld" } as unknown as Estado;
	let itens: Record<string, number> = { beef: 0 };
	const ctx = { memoria, evitar: new Map(), procura: { item: "", vezes: 0 }, registrar: () => {}, corpo: {
		inventario: async () => Object.entries(itens).map(([item, quantidade], espaco) => ({ item, quantidade, espaco })), vestido: async () => [], estado: async () => estado, entidades: async () => [],
		varrer: async () => ({ dimensao: "overworld", raio: 3, pedacos: [], pontos: [], achados: [] }), blocos: async () => [],
	} } as unknown as Contexto;
	const [primeira] = await necessidades(ctx, estado);
	assert.equal(primeira!.nome, "comida para me curar");
	assert.ok("acao" in primeira!.fazer);
	await assert.rejects(primeira!.fazer.acao(ctx), /não há nada de comer a 48 blocos/, "não sai andando para longe");
	const naObra = comidaParaObra(new Map(), corpo(5, 10));
	assert.ok(naObra && "acao" in naObra && naObra.acao === primeira!.fazer.acao);
	assert.equal(await precisaComerJa(ctx), true);
	itens = { bread: 1 };
	assert.equal(await precisaComerJa(ctx), false);
	assert.ok(!(await necessidades(ctx, estado)).some((v) => v.nome === "comida para me curar"));
	assert.equal(await refeicaoAMao(ctx), false, "tem o que comer");
	for (const [leva, fome, vale] of [[{ chicken: 10, furnace: 1, wooden_pickaxe: 1 }, 6, true], [{ chicken: 10, furnace: 1, wooden_pickaxe: 1 }, 18, false], [{ cobblestone: 20 }, 6, false]] as const) {
		itens = leva;
		Object.assign(estado, corpo(18, fome));
		assert.equal(await refeicaoAMao(ctx), vale, JSON.stringify(leva) + fome);
	}
	itens = {};
	Object.assign(estado, corpo(5, 19));
	assert.equal(await precisaComerJa(ctx), false, "com a fome cheia a vida volta sozinha");
	memoria.fechar();
});

test("qualquer comida pronta do baú serve, a que mais enche primeiro; a crua, não", () => {
	const memoria = new Memoria(":memory:");
	const estado = { ...corpo(20, 10), x: 0, y: 64, z: 0, dimensao: "overworld" } as unknown as Estado;
	const ctx = { memoria } as unknown as Contexto;
	memoria.guardar("meus", ["3,64,3"]);
	const com = (itens: Record<string, number>) => {
		for (const l of memoria.todos("bau", "overworld")) memoria.esquecer(l.id);
		memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 3, y: 64, z: 3, dados: { dono: "golem", itens } });
		return comidaGuardada(ctx, estado, new Map(), false);
	};
	assert.deepEqual(com({ baked_potato: 6, beef: 9 }), { tipo: "ter", item: "baked_potato", quantidade: 6 });
	assert.deepEqual(com({ sweet_berries: 40, bread: 5 }), { tipo: "ter", item: "bread", quantidade: 5 });
	assert.equal(com({ beef: 9 }), undefined);
	memoria.fechar();
});

test("baú no rumo da obra não custa caminhada; o do outro lado custa a ida e a volta", () => {
	const obra = { x: 0, y: 64, z: 0 }, longe = { x: 110, y: 64, z: 0 };
	assert.equal(desvioAte({ x: 4, y: 64, z: 0 }, longe, obra), 0);
	assert.equal(desvioAte({ x: 4, y: 64, z: 0 }, longe, undefined), 106);
	assert.equal(desvioAte({ x: 130, y: 64, z: 0 }, longe, obra), 20);
});
