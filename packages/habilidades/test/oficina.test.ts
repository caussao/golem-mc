import assert from "node:assert/strict";
import { test } from "node:test";
import { nichosPara, proximaPeca, troncosQueFaltam } from "../src/oficina.ts";

const m = (o: Record<string, number>) => new Map(Object.entries(o));

test("quantos troncos faltam para a primeira picareta", () => {
	assert.equal(troncosQueFaltam(m({ oak_log: 1, crafting_table: 1 })), 1, "um tronco são quatro tábuas: falta uma para o cabo");
	assert.equal(troncosQueFaltam(m({ oak_planks: 3, stick: 2, crafting_table: 1 })), 0);
	assert.equal(troncosQueFaltam(m({})), 3);
	assert.equal(troncosQueFaltam(m({ cobblestone: 3, oak_log: 1, crafting_table: 1 })), 0, "com pedra só falta o cabo");
	assert.equal(troncosQueFaltam(m({ wooden_pickaxe: 1 })), 0);
});

test("fechado: de madeira, de pedra, e só então a carne no fogo", () => {
	assert.equal(proximaPeca(m({ oak_log: 1, crafting_table: 1, beef: 21 })), undefined, "a madeira não chega");
	assert.deepEqual(proximaPeca(m({ oak_log: 2, crafting_table: 1, beef: 21 })), { fazer: "wooden_pickaxe" });
	assert.deepEqual(proximaPeca(m({ wooden_pickaxe: 1, oak_planks: 3, stick: 2, crafting_table: 1, cobblestone: 3, beef: 21 })), { fazer: "stone_pickaxe" });
	const pronto = { wooden_pickaxe: 1, stone_pickaxe: 1, stone_sword: 1, crafting_table: 1, beef: 21 };
	assert.equal(proximaPeca(m({ ...pronto, cobblestone: 7, coal: 2 })), undefined, "sem pedra para a fornalha");
	assert.equal(proximaPeca(m({ ...pronto, cobblestone: 8 })), undefined, "sem lenha");
	assert.deepEqual(proximaPeca(m({ ...pronto, cobblestone: 8, coal: 1 })), { assar: "beef", vira: "cooked_beef", quantos: 8 });
	assert.deepEqual(proximaPeca(m({ ...pronto, cobblestone: 8, oak_planks: 4 })), { assar: "beef", vira: "cooked_beef", quantos: 3 }, "duas tábuas ficam para os cabos");
	assert.equal(proximaPeca(m({ ...pronto, cobblestone: 8, coal: 1, cooked_beef: 8 })), undefined, "já tem comida pronta");
	assert.equal(proximaPeca(m({ stone_pickaxe: 1, cobblestone: 200, coal: 9 })), undefined);
});

test("fechado com ferro, carvão e pedra: funde e veste, da picareta para o corpo", () => {
	const noite = { stone_pickaxe: 1, stone_sword: 1, crafting_table: 1, cobblestone: 85, coal: 18, stick: 2 };
	assert.deepEqual(proximaPeca(m({ ...noite, raw_iron: 11 })), { assar: "raw_iron", vira: "iron_ingot", quantos: 11 });
	assert.deepEqual(proximaPeca(m({ ...noite, iron_ingot: 11 })), { fazer: "iron_pickaxe" });
	const comPicareta = { ...noite, iron_pickaxe: 1 };
	assert.deepEqual(proximaPeca(m({ ...comPicareta, iron_ingot: 8 })), { fazer: "iron_chestplate" });
	assert.equal(proximaPeca(m({ ...comPicareta, iron_ingot: 7 })), undefined, "junta para o peitoral, que protege mais");
	assert.deepEqual(proximaPeca(m({ ...comPicareta, iron_ingot: 7 }), { ultima: true }), { fazer: "iron_leggings" }, "vai clarear: veste o que der");
	assert.deepEqual(proximaPeca(m({ ...comPicareta, iron_ingot: 7 }), { vestido: [undefined, "iron_chestplate"] }), { fazer: "iron_leggings" });
	assert.equal(proximaPeca(m({ ...comPicareta, iron_ingot: 7, raw_iron: 0 }), { vestido: ["iron_helmet", "diamond_chestplate", "iron_leggings", "iron_boots", "shield"] })?.hasOwnProperty("assar") ?? false, false);
});

test("a carne passa na frente do ferro só quando a fome aperta", () => {
	const tem = m({ stone_pickaxe: 1, stone_sword: 1, crafting_table: 1, cobblestone: 85, coal: 18, stick: 2, raw_iron: 11, beef: 21 });
	assert.equal((proximaPeca(tem, { fome: 3 }) as { assar: string }).assar, "beef");
	assert.equal((proximaPeca(tem, { fome: 18 }) as { assar: string }).assar, "raw_iron");
});

test("o ferro que a equipe pediu é fundido, mas não vira peça dele", () => {
	const tem = { stone_pickaxe: 1, stone_sword: 1, crafting_table: 1, cobblestone: 85, coal: 18, stick: 2 };
	const reserva = m({ iron_ingot: 16 });
	assert.deepEqual(proximaPeca(m({ ...tem, raw_iron: 11 }), { reserva }), { assar: "raw_iron", vira: "iron_ingot", quantos: 11 });
	assert.equal(proximaPeca(m({ ...tem, iron_ingot: 16 }), { reserva }), undefined);
	assert.deepEqual(proximaPeca(m({ ...tem, iron_ingot: 19 }), { reserva }), { fazer: "iron_pickaxe" }, "o que passa do pedido é dele");
	assert.equal(proximaPeca(m({ ...tem, raw_iron: 11 }), { reserva: m({ raw_iron: 30 }) }), undefined, "pediram o ferro cru");
});

test("duas fornalhas só quando há o que pôr e pedra para elas", () => {
	const ferro = { assar: "raw_iron", vira: "iron_ingot", quantos: 11 };
	assert.equal(nichosPara(ferro, m({ cobblestone: 85 })), 3);
	assert.equal(nichosPara(ferro, m({ cobblestone: 8 })), 2);
	assert.equal(nichosPara({ ...ferro, quantos: 3 }, m({ cobblestone: 85 })), 2);
	assert.equal(nichosPara({ fazer: "iron_pickaxe" }, m({})), 1);
});

test("fechado e sem arma: faz a espada com a pedra que cavou, ou de madeira", () => {
	const tem = { stone_pickaxe: 1, crafting_table: 1 };
	assert.deepEqual(proximaPeca(m({ ...tem, cobblestone: 2, stick: 1 })), { fazer: "stone_sword" });
	assert.deepEqual(proximaPeca(m({ ...tem, oak_planks: 4 })), { fazer: "wooden_sword" });
	assert.equal(proximaPeca(m({ ...tem, cobblestone: 2 })), undefined, "sem cabo");
	assert.equal(proximaPeca(m({ ...tem, stone_axe: 1, cobblestone: 2, stick: 1 })), undefined, "o machado já serve");
});
