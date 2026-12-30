import assert from "node:assert/strict";
import { test } from "node:test";
import { Cena, escurosEm } from "@golem/construcao";
import { separarEscuros } from "../luz-da-cena.ts";

const AREA = { x: 0, z: 0, largura: 40, fundo: 9 };
type Celula = readonly [number, number, number];
const TOCHAS: readonly Celula[] = [[4, 63, 4], [16, 63, 4], [28, 63, 4], [36, 63, 4]];
/** Um campo de grama, claro de ponta a ponta. `sem`: o que saiu dele. */
function campo(sem: readonly Celula[] = []): Cena {
	const c = new Cena({ x: 0, y: 52, z: 0 }, { x: 40, y: 20, z: 9 });
	for (let i = 0; i < c.celulas.length; i++) {
		const p = c.posicao(i);
		c.por(p, p.y > 62 ? "air" : p.y === 62 ? "grass_block" : "dirt");
	}
	for (const [x, y, z] of TOCHAS) c.por({ x, y, z }, "torch");
	for (const [x, y, z] of sem) c.por({ x, y, z }, "air");
	return c;
}
/** A escada de quem desce atrás de minério: um degrau para baixo a cada bloco, com três de altura. */
const escada = (x: number): Celula[] => [0, 1, 2, 3].flatMap((n) => [0, 1, 2].map((h) => [x, 61 - n + h, 5 + n - 1] as const));
/** A equipe clareou só a primeira metade. */
const separar = (c: Cena) => {
	const escuros = escurosEm(c, { area: AREA }), r = separarEscuros(escuros, campo(), { x: 0, largura: 20 });
	assert.equal(r.daLuz.length + r.abertosDepois.length, escuros.length);
	return r;
};

test("cova que um Golem abriu depois da luz não é tocha que faltou, fora do pedaço que a equipe clareou", () => {
	assert.deepEqual(escurosEm(campo(), { area: AREA }), []);
	const longe = separar(campo(escada(22)));
	assert.equal(longe.daLuz.length, 0);
	assert.ok(longe.abertosDepois.length > 0, "a escada tem de ter um pedaço escuro");
	// No pedaço clareado ela olhou o chão como estava no fim: ali a cova conta.
	const noPedaco = separar(campo(escada(10)));
	assert.equal(noPedaco.abertosDepois.length, 0);
	assert.ok(noPedaco.daLuz.length > 0);
});

test("a tocha que caiu continua contando, mesmo com o chão dela cavado junto", () => {
	const { daLuz, abertosDepois } = separar(campo([TOCHAS[3]!, [36, 62, 4]]));
	assert.ok(daLuz.length > 0);
	assert.ok(abertosDepois.length <= 1);
});
