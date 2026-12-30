import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pilha } from "@golem/corpo";
import { Jogo } from "@golem/planejador";
import { espacoParaQuebrar, melhorComida } from "../src/inventario.ts";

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
