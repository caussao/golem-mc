import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pilha } from "@golem/corpo";
import { Jogo } from "@golem/planejador";
import type { Contexto } from "../src/contexto.ts";
import { abrirEspaco, cabeNaMochila, espacoParaQuebrar, melhorComida } from "../src/inventario.ts";

const jogo = new Jogo([], new Map([["dirt", "shovel"], ["snow", "shovel"], ["stone", "pickaxe"]]), new Map());
const picareta: Pilha = { espaco: 1, item: "stone_pickaxe", quantidade: 1, desgaste: 3, resistencia: 131 };
const pa: Pilha = { espaco: 3, item: "stone_shovel", quantidade: 1, desgaste: 0, resistencia: 131 };
const terra: Pilha = { espaco: 4, item: "dirt", quantidade: 9 };

test("não gasta a picareta em terra, mas usa em pedra", () => {
	assert.equal(espacoParaQuebrar({ jogo }, [picareta, terra], { id: "dirt", melhorEspaco: 1 }), 4);
	assert.equal(espacoParaQuebrar({ jogo }, [picareta, terra], { id: "stone", melhorEspaco: 1 }), 1);
	assert.equal(espacoParaQuebrar({ jogo }, [picareta, pa, terra], { id: "dirt", melhorEspaco: 3 }), 3);
	assert.equal(espacoParaQuebrar({ jogo }, [picareta], { id: "short_grass", melhorEspaco: 1 }), 4);
	// Numa obra, neve sai com a mão, para não soltar bolas.
	assert.equal(espacoParaQuebrar({ jogo, separado: new Set() }, [pa, terra], { id: "snow", melhorEspaco: 3 }), 4);
	assert.equal(espacoParaQuebrar({ jogo }, [pa, terra], { id: "snow", melhorEspaco: 3 }), 3);
});

test("prefere comida pronta; crua só se não houver outra", () => {
	const crua: Pilha = { espaco: 5, item: "beef", quantidade: 5 };
	const pao: Pilha = { espaco: 6, item: "bread", quantidade: 1 };
	assert.equal(melhorComida([crua, pao])?.item, "bread");
	assert.equal(melhorComida([crua])?.item, "beef");
});

test("o que está no chão volta para a mochila: ele sai de perto e joga fora de novo", async () => {
	let pilhas: { espaco: number; item: string; quantidade: number }[] = Array.from({ length: 36 }, (_, espaco) => ({ espaco, item: espaco < 4 ? "granite" : "oak_log", quantidade: 64 }));
	let x = 0.5;
	const ctx = {
		separado: new Set(["oak_log"]), registrar: () => {},
		// Perto do lixo, cada espaço vago é tomado na hora.
		respirar: async () => { for (let s = 0; x < 4 && s < 36; s++) if (!pilhas.some((p) => p.espaco === s)) pilhas.push({ espaco: s, item: "gravel", quantidade: 1 }); return false; },
		corpo: {
			inventario: async () => [...pilhas], estado: async () => ({ x, y: 64, z: 0.5 }), blocos: async () => [], olhar: async () => {},
			largar: async (s: number) => { pilhas = pilhas.filter((p) => p.espaco !== s); },
			entidades: async () => [{ x: 0, y: 64, z: 0 }], navegacao: async () => ({ ativa: false }), ir: async (p: { x: number }) => { x = p.x; return true; },
		},
	} as unknown as Contexto;
	await abrirEspaco(ctx, 2);
	assert.ok(x > 4 || x < -4);
	assert.ok(pilhas.length <= 34, String(pilhas.length));
});

test("sabe o que ainda entra na mochila cheia", () => {
	const cheia = Array.from({ length: 36 }, (_, espaco) => ({ espaco, item: ["egg", "bread", "stone_axe", "dirt"][espaco] ?? "oak_log", quantidade: espaco === 1 ? 5 : espaco === 0 ? 16 : espaco === 2 ? 1 : 64 }));
	assert.deepEqual(["bread", "egg", "stone_axe", "dirt", "white_wool"].map((i) => cabeNaMochila(cheia, i)), [true, false, false, false, false]);
	assert.equal(cabeNaMochila(cheia.slice(1), "white_wool"), true);
});

test("com a mochila cheia joga fora o lixo, e nunca o que a obra ou o passo usa", async () => {
	const itens = ["stone_pickaxe", "wooden_pickaxe", "sand", "gravel", "raw_copper", "bone", "cherry_stairs", ...Array.from({ length: 27 }, () => "snowball"), "oak_log", "coal"];
	let olhou = 0;
	const abrir = async (livres: number, cheia: string[], separado: string[] = []) => {
		let pilhas = cheia.map((item, espaco) => ({ espaco, item, quantidade: 16 }));
		const ctx = {
			separado: new Set(separado), respirar: async () => false, registrar: () => {},
			corpo: { inventario: async () => pilhas, entidades: async () => [], estado: async () => ({ x: 0.5, y: 64, z: 0.5 }), blocos: async (ps: { x: number }[]) => ps.map((p) => ({ ...p, altura: p.x === 0 ? 1 : 0 })), olhar: async (p: { x: number }) => void (olhou = p.x), largar: async (s: number) => { pilhas = pilhas.filter((p) => p.espaco !== s); } },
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
	assert.equal(obra.length, 34);
	assert.equal(obra.filter((i) => i === "birch_planks").length, 28);
});
