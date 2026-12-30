import assert from "node:assert/strict";
import { test } from "node:test";
import { ondeCavar } from "../src/subsolo.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Beira de um degrau: ali dois blocos bastam para se esconder. Logo abaixo do fundo há água, menos a oeste de `seco`. */
function beira(seco: number) {
	const m = new MundoFalso({ x: -0.5, y: 64, z: 0.5 }, (x) => (x >= 0 ? 64 : 63));
	for (let x = seco; x <= 16; x++) for (let z = -16; z <= 16; z++) m.mundo.set(`${x},60,${z}`, "water");
	m.dar([["dirt", 8]]);
	const ctx = m.contexto(), ler = ctx.corpo.blocos.bind(ctx.corpo);
	// Terra sai com a mão.
	ctx.corpo.blocos = async (ps, tudo) => (await ler(ps, tudo)).map((b) => ({ ...b, dureza: 0.5 }));
	return ctx;
}

test("para passar a noite, não se enterra num poço raso com água embaixo, de onde não sairia do lugar", async () => {
	const ctx = beira(-6), e = await ctx.corpo.estado();
	const perto = await ondeCavar(ctx, e, 12);
	assert.ok(perto?.x === -1, `com pressa, o mais perto serve: ${JSON.stringify(perto)}`);
	const bom = await ondeCavar(ctx, e, 12, true, undefined, true);
	// Em cima do degrau o poço tem três blocos, e há terra por cima dos lados.
	assert.ok(bom && (bom.x >= 0 || bom.x < -6), `para a noite, onde dá para seguir cavando: ${JSON.stringify(bom)}`);
});

test("boiando no mar, não escolhe a caverna de baixo; se vê a margem, vai a ela", async () => {
	const m = new MundoFalso({ x: 0.5, y: 63, z: 0.5 }, (x) => (x >= 10 ? 63 : 55));
	for (let x = -14; x < 10; x++) for (let z = -14; z <= 14; z++) for (let y = 56; y <= 63; y++) m.mundo.set(`${x},${y},${z}`, "water");
	for (const y of [51, 52]) for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) m.mundo.set(`${x},${y},${z}`, "air");
	m.dar([["dirt", 8]]);
	const ctx = m.contexto(), ler = ctx.corpo.blocos.bind(ctx.corpo), e = { ...await ctx.corpo.estado(), naAgua: true };
	ctx.corpo.blocos = async (ps, tudo) => (await ler(ps, tudo)).map((b) => ({ ...b, dureza: 0.5 }));
	assert.equal(await ondeCavar(ctx, e, 8), undefined);
	const margem = await ondeCavar(ctx, e, 16);
	assert.ok(margem && margem.x >= 10 && margem.y === 64, JSON.stringify(margem));
	assert.ok((await ondeCavar(ctx, { ...e, naAgua: false }, 8))!.y < 55, "a caverna está mesmo ao alcance da vista");
});

test("com terra firme embaixo, o poço raso continua servindo", async () => {
	const ctx = beira(17), e = await ctx.corpo.estado();
	const perto = await ondeCavar(ctx, e, 12);
	assert.ok(perto);
	assert.deepEqual(await ondeCavar(ctx, e, 12, true, undefined, true), perto);
});
