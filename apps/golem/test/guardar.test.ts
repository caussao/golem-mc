import assert from "node:assert/strict";
import { test } from "node:test";
import type { Estado } from "@golem/corpo";
import type { Contexto } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { necessidades } from "../src/necessidades.ts";
import { comGerente } from "./mundo.ts";

const ITENS = ["white_bed", "white_wool", "diorite", "andesite", "granite"];

test("só volta de longe para guardar com a mochila no fim, e cama e lã não contam como sobra", async () => {
	const memoria = new Memoria(":memory:");
	const estado = { vida: 20, vidaMaxima: 20, fome: 20, x: 0, y: 64, z: 0, dimensao: "overworld" } as unknown as Estado;
	let itens: string[] = [];
	const ctx = { memoria, corpo: {
		inventario: async () => itens.map((item, espaco) => ({ item, espaco, quantidade: 64 })), vestido: async () => [], estado: async () => estado, entidades: async () => [],
	} } as unknown as Contexto;
	memoria.guardar("meus", ["0,64,0"]);
	memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 0, y: 64, z: 0, dados: { itens: {} } });
	const quer = async (x: number, n: number, tipos = ITENS) => {
		estado.x = x;
		itens = Array.from({ length: n }, (_, i) => tipos[i % tipos.length]!);
		return (await necessidades(ctx, estado)).some((v) => v.nome === "guardar");
	};
	assert.equal(await quer(10, 28), true, "perto do baú");
	assert.equal(await quer(100, 28), false, "longe, com espaço");
	assert.equal(await quer(100, 33), true, "longe, no fim do espaço");
	const comCama = ["white_bed", "white_wool", "diorite", "andesite"];
	assert.equal(await quer(10, 28, comCama), false, "a cama ainda vai ser posta");
	memoria.guardar("cama", { x: 0, y: 64, z: 0 });
	assert.equal(await quer(10, 28, comCama), true, "com a cama posta, a outra sobra");
	memoria.fechar();
});

test("a fornalha que fica livre logo conta como fornalha; a demorada e a distante, não", async () => {
	await comGerente("ajudante", 0, async (_, g, memoria) => {
		const com = async (faltaMs: number, x = 3) => {
			memoria.guardar("fornadas", [{ onde: { x, y: 64, z: 0 }, dimensao: "overworld", item: "iron_ingot", quantidade: 3, faltaMs, pus: false, falhas: 0 }]);
			return (await g.situacao()).estacoes?.fornalha;
		};
		memoria.lembrar({ tipo: "estacao", chave: "furnace", dimensao: "overworld", x: 3, y: 64, z: 0 });
		assert.deepEqual([await com(30_000), await com(90_000), await com(30_000, 40)], [true, false, true]);
		memoria.guardar("fornadas", [{ onde: { x: 40, y: 64, z: 0 }, dimensao: "overworld", item: "iron_ingot", quantidade: 3, faltaMs: 30_000, pus: false, falhas: 0 }]);
		for (const l of memoria.todos("estacao", "overworld")) memoria.esquecer(l.id);
		assert.equal((await g.situacao()).estacoes?.fornalha, false, "a que ferve longe não serve");
	});
});

test("árvore no terreno da vila não conta como madeira perto: ele não pode cortá-la", async () => {
	await comGerente("ajudante", 0, async (_, g, memoria) => {
		memoria.lembrar({ tipo: "recurso", chave: "oak_log", dimensao: "overworld", x: 60, y: 64, z: 0 });
		memoria.lembrar({ tipo: "recurso", chave: "dark_oak_log", dimensao: "overworld", x: 10, y: 64, z: 0 });
		const custa = async (tora: string) => (await g.situacao()).distancia!({ tipo: "bloco", item: tora, de: [tora] } as never);
		assert.ok((await custa("dark_oak_log"))! < (await custa("oak_log"))!);
		Object.assign(g.ctx, { equipe: { terras: [{ dimensao: "overworld", min: { x: 5, y: 60, z: -5 }, max: { x: 20, y: 70, z: 5 } }], alheias: () => new Map() } });
		assert.equal(await custa("dark_oak_log"), undefined, "a do terreno sai da conta");
		assert.ok((await custa("oak_log"))! > 0, "a de fora continua");
	});
});
