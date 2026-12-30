import assert from "node:assert/strict";
import { test } from "node:test";
import { ficaParaTras, forcaDoGolpe, passaA, Pavio, PAVIO_MS, rumosDeDesvio } from "../src/creeper.ts";

const p = (x: number, z = 0) => ({ x, y: 64, z });

test("aceso, o creeper não apaga porque se recuou dois passos: só a sete blocos ou fora da vista", () => {
	const pavio = new Pavio();
	assert.equal(pavio.ver(3.4, true, 0), Infinity);
	assert.equal(pavio.ver(2.9, true, 100), PAVIO_MS - 100);
	assert.equal(pavio.ver(5, true, 600), PAVIO_MS - 600);
	assert.equal(pavio.ver(7.2, true, 900), Infinity);
	// O pavio volta aos poucos: aceso de novo logo em seguida, falta menos.
	assert.ok(pavio.ver(2.9, true, 1_000) < PAVIO_MS - 500);
	assert.equal(pavio.ver(2.9, false, 1_100), Infinity);
	pavio.ver(8, true, 5_000);
	assert.equal(pavio.ver(2.9, true, 5_000), PAVIO_MS);
});

test("o creeper que chegou perto e parou de andar está aceso, mesmo que ninguém o tenha visto a três blocos", () => {
	const pavio = new Pavio();
	assert.equal(pavio.ver(4.4, true, 0, p(4.4)), Infinity);
	assert.equal(pavio.ver(3.4, true, 400, p(3.4)), Infinity);
	assert.equal(pavio.ver(4.2, true, 600, p(3.4)), Infinity);
	assert.equal(pavio.ver(4.4, true, 800, p(3.4)), PAVIO_MS - 400);
	assert.equal(pavio.ver(7.2, true, 1_300, p(3.4)), Infinity);
	// Parado longe, sem nunca ter chegado perto: não é isso.
	const outro = new Pavio();
	outro.ver(5, true, 0, p(5));
	assert.equal(outro.ver(5, true, 1_000, p(5)), Infinity);
});

test("quem já ficou para trás não muda a viagem; quem está na frente, sim", () => {
	assert.ok(ficaParaTras(p(0), p(-5), 0));
	assert.ok(!ficaParaTras(p(0), p(8), 0));
	assert.ok(passaA(p(0), p(8), 0) < 2);
});

test("o desvio passa longe do creeper e ainda segue para o mesmo lado", () => {
	const [a] = rumosDeDesvio(p(0), p(8), 0);
	assert.ok(passaA(p(0), p(8), a!) >= 4, `passa a ${passaA(p(0), p(8), a!)}`);
	assert.ok(Math.cos(a!) > 0, `rumo ${a}`);
});

test("a força de cada golpe", () => {
	assert.deepEqual(["stone_sword", "stone_axe", "stone_pickaxe", undefined].map((x) => forcaDoGolpe(x)), [5, 9, 3, 1]);
});
