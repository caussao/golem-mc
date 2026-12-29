import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tarefa } from "@golem/cerebro";
import type { Contexto } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import type { Pedido } from "@golem/planejador";
import { comACorDaFrase } from "../src/cores.ts";
import type { Andamento } from "../src/fila.ts";
import { descreverTarefa, fazerTarefa } from "../src/tarefas.ts";

const cama: Tarefa = { tipo: "obter", modo: "ter", item: "white_bed", quantidade: 1, entregar: false };

test("cama sem cor dita sai da lã que houver; \"cama branca\" é branca", async () => {
	const memoria = new Memoria(":memory:");
	const pedir = async (tarefa: Tarefa, mochila: Record<string, number>, t: Partial<Andamento> = {}) => {
		const ctx = {
			memoria, registrar: () => {}, respirar: async () => false,
			corpo: {
				estado: async () => ({ x: 0, y: 64, z: 0, dimensao: "overworld", vida: 20 }),
				inventario: async () => Object.entries(mochila).map(([item, quantidade], espaco) => ({ espaco, item, quantidade })),
			},
		} as unknown as Contexto;
		const pedidos: Pedido[] = [];
		const r = await fazerTarefa(ctx, { tarefa, falhas: 0, ...t } as Andamento, undefined, { salvar: () => {}, avancar: async (p) => { pedidos.push(p); return "andou"; } });
		return pedidos[0] ? `${pedidos[0].item} ${"quantidade" in pedidos[0] ? pedidos[0].quantidade : ""}` : r;
	};
	assert.equal(await pedir(cama, { brown_wool: 3 }), "brown_bed 1");
	assert.equal(await pedir(cama, { brown_wool: 2 }), "white_bed 1");
	assert.equal(await pedir(cama, { brown_bed: 1 }), "pronto", "a marrom serve");
	assert.equal(await pedir({ ...cama, quantidade: 3 }, { brown_bed: 1, gray_wool: 3 }), "gray_bed 2", "a marrom já conta");
	const branca = comACorDaFrase(cama, "faz uma cama branca");
	assert.equal(await pedir(branca, { brown_bed: 1, brown_wool: 9 }), "white_bed 1");
	assert.equal(comACorDaFrase(cama, "faz uma cama"), cama);
	assert.match(descreverTarefa(cama), /cama$/);
	assert.match(descreverTarefa(branca), /cama branca$/);
	memoria.fechar();
});
