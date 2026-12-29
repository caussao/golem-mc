import assert from "node:assert/strict";
import { test } from "node:test";
import type { Estado } from "@golem/corpo";
import { comidaParaObra } from "../src/necessidades.ts";

const corpo = (vida: number, fome: number) => ({ vida, vidaMaxima: 20, fome }) as Estado;

test("na obra, só para para comer com fome ou ferido sem poder se curar", () => {
	const nada = new Map<string, number>();
	assert.equal(comidaParaObra(nada, corpo(20, 16)), undefined);
	assert.ok(comidaParaObra(nada, corpo(20, 14)));
	assert.ok(comidaParaObra(nada, corpo(9, 17)));
	assert.equal(comidaParaObra(nada, corpo(9, 19)), undefined);
	assert.equal(comidaParaObra(new Map([["cooked_beef", 1]]), corpo(9, 10)), undefined);
});

test("com carne crua e picareta de pedra, assa em vez de caçar", () => {
	assert.deepEqual(comidaParaObra(new Map([["beef", 2], ["stone_pickaxe", 1]]), corpo(20, 10)), { pedido: { tipo: "ter", item: "cooked_beef", quantidade: 2 } });
});
