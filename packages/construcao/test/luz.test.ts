import assert from "node:assert/strict";
import { test } from "node:test";
import { Cena, escurosEm, obraDeLuz, planejarLuz, type PedidoDeLuz } from "../src/luz.ts";
import type { Estado } from "../src/contrato.ts";

/** Um campo de grama de `lado` por `lado`, com o chão em y=0, e o que mais for posto por cima. */
function campo(lado: number, altura = (_x: number, _z: number) => 0): Cena {
	const c = new Cena({ x: 0, y: -8, z: 0 }, { x: lado, y: 28, z: lado });
	for (let z = 0; z < lado; z++) for (let x = 0; x < lado; x++) for (let y = -8; y < 20; y++) c.por({ x, y, z }, y < altura(x, z) ? "dirt" : y === altura(x, z) ? "grass_block" : "air");
	return c;
}
const encher = (c: Cena, [x0, y0, z0]: number[], [x1, y1, z1]: number[], estado: Estado) => {
	for (let y = y0!; y <= y1!; y++) for (let z = z0!; z <= z1!; z++) for (let x = x0!; x <= x1!; x++) c.por({ x, y, z }, estado);
};
const iluminar = (c: Cena, pedido: PedidoDeLuz) => {
	const plano = planejarLuz(c, pedido);
	for (const b of plano.blocos) c.por(b, b.estado);
	return plano;
};

test("campo aberto fica sem ponto escuro, com poucas tochas em xadrez", () => {
	const c = campo(80);
	const area = { x: 8, z: 8, largura: 64, fundo: 64 };
	const p = iluminar(c, { area });
	assert.equal(p.escuros.length, 64 * 64);
	assert.deepEqual(p.semJeito, []);
	assert.deepEqual(escurosEm(c, { area }), []);
	// Uma tocha clareia no máximo 365 blocos de chão plano.
	assert.ok(p.tochas <= 28, `${p.tochas} tochas`);
});

test("morro, casa com varanda, telhado plano e árvore não deixam sombra", () => {
	const c = campo(60, (x, z) => Math.max(0, Math.round(7 - Math.hypot(x - 42, z - 42) / 2)));
	encher(c, [10, 1, 10], [20, 5, 18], "oak_planks");
	encher(c, [11, 1, 11], [19, 4, 17], "air");
	encher(c, [15, 1, 10], [15, 1, 10], "oak_door[facing=south,half=lower]");
	encher(c, [15, 2, 10], [15, 2, 10], "oak_door[facing=south,half=upper]");
	encher(c, [10, 5, 5], [20, 5, 9], "oak_slab[type=top]");
	encher(c, [30, 1, 10], [30, 5, 10], "oak_log");
	encher(c, [28, 4, 8], [32, 6, 12], "oak_leaves");
	const area = { x: 4, z: 4, largura: 52, fundo: 52 };
	const antes = escurosEm(c, { area });
	assert.ok(antes.some((p) => p.y === 1 && p.x === 15 && p.z === 14), "dentro da casa conta");
	assert.ok(antes.some((p) => p.y === 6 && p.x === 15 && p.z === 14), "o telhado plano conta");
	assert.ok(antes.some((p) => p.y === 1 && p.x === 15 && p.z === 7), "a varanda conta");
	const p = iluminar(c, { area });
	assert.deepEqual(p.semJeito, []);
	assert.deepEqual(escurosEm(c, { area }), []);
	assert.ok(!p.blocos.some((b) => b.x === 15 && b.y === 1 && (b.z === 9 || b.z === 11)), "nada na frente da porta");
});

test("com poste, a tocha fica no alto e o campo também fica claro", () => {
	const c = campo(60);
	const area = { x: 8, z: 8, largura: 44, fundo: 44 };
	const p = iluminar(c, { area, poste: "spruce" });
	assert.equal(p.blocos.filter((b) => b.estado === "spruce_fence").length, p.tochas * 2);
	assert.ok(p.blocos.filter((b) => b.estado === "torch").every((b) => b.y === 3));
	assert.deepEqual(escurosEm(c, { area }), []);
});

test("o que já tem luz não ganha tocha, e o que é de outro não se toca", () => {
	const c = campo(40);
	const area = { x: 14, z: 14, largura: 12, fundo: 12 };
	c.por({ x: 20, y: 1, z: 20 }, "torch");
	assert.equal(iluminar(c, { area }).tochas, 0);
	const d = campo(40);
	const p = planejarLuz(d, { area, fora: (q) => q.x >= 20 });
	assert.ok(p.blocos.length > 0 && p.blocos.every((b) => b.x < 20) && p.escuros.every((q) => q.x < 20));
});

test("caverna fechada fica fora da conta; água e grama arada não são chão de monstro", () => {
	const c = campo(40);
	encher(c, [10, -6, 10], [30, -4, 30], "air");
	encher(c, [0, 0, 0], [39, 0, 19], "water");
	encher(c, [0, 0, 20], [39, 0, 39], "farmland");
	assert.deepEqual(escurosEm(c, { area: { x: 0, z: 0, largura: 40, fundo: 40 } }), []);
});

test("a obra de luz só tem tochas e não limpa nada", () => {
	const { projeto, origem } = obraDeLuz([{ x: 5, y: 64, z: 9, estado: "torch" }, { x: -7, y: 66, z: 20, estado: "torch" }]);
	assert.deepEqual(origem, { x: -7, y: 64, z: 9 });
	assert.deepEqual(projeto.tamanho, { x: 13, y: 3, z: 12 });
	assert.deepEqual(projeto.vazios, []);
	assert.equal(projeto.blocos.length, 2);
});

test("uma vila inteira se resolve em poucos segundos", () => {
	const c = campo(130, (x, z) => Math.round(2 + 2 * Math.sin(x / 9) * Math.cos(z / 11)));
	for (let n = 0; n < 8; n++) encher(c, [10 + 14 * n, 0, 40 + (n % 2) * 24], [18 + 14 * n, 7, 48 + (n % 2) * 24], "oak_planks");
	const area = { x: 5, z: 25, largura: 120, fundo: 70 };
	const comeco = Date.now();
	iluminar(c, { area, poste: "oak" });
	assert.deepEqual(escurosEm(c, { area }), []);
	assert.ok(Date.now() - comeco < 15_000, `${Date.now() - comeco} ms`);
});
