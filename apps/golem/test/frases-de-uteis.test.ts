import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ordem } from "@golem/cerebro";
import type { PedidoDeObra } from "@golem/construcao";
import type { Jogo } from "@golem/planejador";
import { lerOrdem } from "../src/ordens.ts";

const jogo = { conhece: (i: string) => ["wheat", "oak_log"].includes(i) } as unknown as Jogo;
const obra = (pedido: PedidoDeObra): Ordem[] => [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido } }];

test("bosque: plantar árvores para ter madeira", () => {
	for (const [frase, pedido] of [
		["faz um bosque", { campo: "bosque" }], ["faz um bosque pequeno aqui", { campo: "bosque", tamanho: "pequena" }], ["faz um bosque de bétula", { campo: "bosque", madeira: "birch" }],
		["faz uma plantação de madeira", { campo: "bosque" }], ["faz uma plantação de árvores grande", { campo: "bosque", tamanho: "grande" }],
		["quero uma plantação de carvalho aqui", { campo: "bosque", madeira: "oak" }], ["planta umas árvores aqui", { campo: "bosque" }], ["planta árvores de pinheiro", { campo: "bosque", madeira: "spruce" }],
		["faz uma plantação", { campo: "plantacao" }], ["faz uma plantação de trigo", { campo: "plantacao" }], ["faz uma fazenda grande", { campo: "plantacao", tamanho: "grande" }],
	] as [string, PedidoDeObra][]) assert.deepEqual(lerOrdem(frase, jogo), obra(pedido), frase);
	for (const frase of ["corta o bosque", "cuida do bosque", "replanta o bosque", "corta as árvores do bosque"]) assert.deepEqual(lerOrdem(frase, jogo), [{ tipo: "trabalho", tarefa: { tipo: "cuidar", de: "bosque" } }], frase);
});

test("armazém: a sala de baús", () => {
	const pedido: PedidoDeObra = { estilo: "rustico", modelo: "armazem" };
	for (const frase of ["faz um armazém", "faz um armazém aqui", "constrói uma sala de baús", "faz a sala de baús", "quero um depósito aqui", "faz um galpão"]) assert.deepEqual(lerOrdem(frase, jogo), obra(pedido), frase);
});
