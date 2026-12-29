import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pilha } from "@golem/corpo";
import { Jogo } from "@golem/planejador";
import type { Contexto } from "../src/contexto.ts";
import { abrirEspaco, espacoParaQuebrar, melhorComida } from "../src/inventario.ts";

const jogo = new Jogo([], new Map([["dirt", "shovel"], ["stone", "pickaxe"]]), new Map());
const picareta: Pilha = { espaco: 1, item: "stone_pickaxe", quantidade: 1, desgaste: 3, resistencia: 131 };
const pa: Pilha = { espaco: 3, item: "stone_shovel", quantidade: 1, desgaste: 0, resistencia: 131 };
const terra: Pilha = { espaco: 4, item: "dirt", quantidade: 9 };

test("não gasta a picareta em terra, mas usa em pedra", () => {
	assert.equal(espacoParaQuebrar({ jogo }, [picareta, terra], { id: "dirt", melhorEspaco: 1 }), 4);
	assert.equal(espacoParaQuebrar({ jogo }, [picareta, terra], { id: "stone", melhorEspaco: 1 }), 1);
	assert.equal(espacoParaQuebrar({ jogo }, [picareta, pa, terra], { id: "dirt", melhorEspaco: 3 }), 3);
	assert.equal(espacoParaQuebrar({ jogo }, [picareta], { id: "short_grass", melhorEspaco: 1 }), 4);
});

test("prefere comida pronta; crua só se não houver outra", () => {
	const crua: Pilha = { espaco: 5, item: "beef", quantidade: 5 };
	const pao: Pilha = { espaco: 6, item: "bread", quantidade: 1 };
	assert.equal(melhorComida([crua, pao])?.item, "bread");
	assert.equal(melhorComida([crua])?.item, "beef");
});

test("com a mochila cheia joga fora o lixo, e nunca o que a obra ou o passo usa", async () => {
	const itens = ["stone_pickaxe", "wooden_pickaxe", "sand", "gravel", "raw_copper", "bone", "cherry_stairs", ...Array.from({ length: 27 }, () => "snowball"), "oak_log", "coal"];
	let olhou = 0;
	const abrir = async (livres: number, cheia: string[], separado: string[] = []) => {
		let pilhas = cheia.map((item, espaco) => ({ espaco, item, quantidade: 16 }));
		const ctx = {
			separado: new Set(separado), respirar: async () => false, registrar: () => {},
			corpo: { inventario: async () => pilhas, estado: async () => ({ x: 0.5, y: 64, z: 0.5 }), blocos: async (ps: { x: number }[]) => ps.map((p) => ({ ...p, altura: p.x === 0 ? 1 : 0 })), olhar: async (p: { x: number }) => void (olhou = p.x), largar: async (s: number) => { pilhas = pilhas.filter((p) => p.espaco !== s); } },
		} as unknown as Contexto;
		await abrirEspaco(ctx, livres, ["raw_copper"]);
		return pilhas.map((p) => p.item);
	};
	const ficou = await abrir(3, itens, ["sand"]);
	assert.equal(ficou.length, 31);
	for (const i of ["stone_pickaxe", "sand", "raw_copper", "bone", "cherry_stairs", "oak_log", "coal"]) assert.ok(ficou.includes(i), i);
	assert.ok(!ficou.includes("wooden_pickaxe"));
	assert.equal(olhou, 4.5, "joga para o lado sem parede");
	const apertado = await abrir(1, [...Array.from({ length: 34 }, () => "oak_log"), "bone", "raw_copper"]);
	assert.ok(!apertado.includes("bone") && apertado.includes("raw_copper"));
	// Só material: um monte repetido sai para caber a bancada; o único da obra e a ferramenta ficam.
	const obra = await abrir(2, [...Array.from({ length: 30 }, () => "birch_planks"), "birch_stairs", "stone_pickaxe", "torch", "glass", "coal", "chest"], ["birch_planks", "birch_stairs"]);
	assert.equal(obra.length, 35);
	assert.equal(obra.filter((i) => i === "birch_planks").length, 29);
});
