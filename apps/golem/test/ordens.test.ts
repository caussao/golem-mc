import assert from "node:assert/strict";
import { test } from "node:test";
import type { Jogo } from "@golem/planejador";
import { lerOrdem } from "../src/ordens.ts";

const jogo = { conhece: (i: string) => ["torch", "iron_ingot"].includes(i) } as unknown as Jogo;

test("entende as ordens simples, com ou sem acento e pontuação", () => {
	assert.equal(lerOrdem("Para!", jogo).tipo, "para");
	assert.equal(lerOrdem("venha", jogo).tipo, "vem");
	assert.deepEqual(lerOrdem("modo autônomo", jogo), { tipo: "modo", modo: "autonomo" });
	assert.deepEqual(lerOrdem("cancela #3", jogo), { tipo: "cancela", id: 3 });
	assert.deepEqual(lerOrdem("pega 3 iron ingot", jogo), { tipo: "trabalho", pedido: { tipo: "fazer", item: "iron_ingot", quantidade: 3 } });
	assert.deepEqual(lerOrdem("faz torch", jogo), { tipo: "trabalho", pedido: { tipo: "fazer", item: "torch", quantidade: 1 } });
});

test("não inventa: frase livre ou item desconhecido não vira trabalho", () => {
	assert.equal(lerOrdem("faz uma casa perto do rio", jogo).tipo, "nao-entendi");
	assert.equal(lerOrdem("para de cavar aí", jogo).tipo, "nao-entendi");
});
