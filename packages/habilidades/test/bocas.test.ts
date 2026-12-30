import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Entidade, OpcoesIr, Pos } from "@golem/corpo";
import { degrauParaSair } from "../src/folego.ts";
import { subirCavando } from "../src/galeria.ts";
import { quebrar, seguroQuebrar } from "../src/minerar.ts";
import { irPara } from "../src/mover.ts";
import { Oportunidades } from "../src/oportunidade.ts";
import { Perdas } from "../src/bravos.ts";
import { Memoria } from "@golem/memoria";
import { MundoFalso } from "./mundo-falso.ts";

const LOTES = [{ dimensao: "overworld", min: { x: -30, y: -64, z: -30 }, max: { x: -20, y: 320, z: -20 } }, { dimensao: "overworld", min: { x: 20, y: -64, z: 20 }, max: { x: 30, y: 320, z: 30 } }];
/** Cada olhada no relógio vale três segundos: a próxima já pode ver. */
function relogio(t: TestContext) { let agora = Date.now(); t.mock.method(Date, "now", () => (agora += 3_000)); }
function vila(eu: Pos, terras = LOTES) {
	const m = new MundoFalso(eu), ctx = m.contexto();
	Object.assign(ctx, { equipe: { terras, pegar: () => true, soltar: () => {}, alheias: () => new Set() } });
	Object.assign(ctx.corpo, { varrer: async (_: number, ids: readonly string[]) => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [...m.mundo].filter(([, e]) => ids.includes(e)).map(([k, id]) => { const [x, y, z] = k.split(",").map(Number); return { x: x!, y: y!, z: z!, id, exposto: true }; }) }) });
	return { m, ctx };
}
const furo = (m: MundoFalso, ps: readonly (readonly [number, number, number])[]) => { for (const p of ps) m.mundo.set(p.join(), "air"); };
const ESCADA = [[1, 63, 0], [2, 63, 0], [2, 62, 0], [3, 63, 0], [3, 62, 0], [3, 61, 0], [4, 62, 0], [4, 61, 0], [4, 60, 0], [5, 61, 0], [5, 60, 0], [5, 59, 0]] as const;

test("desceu cavando na vila e saiu: fecha a boca com terra; fora da vila não", async (t) => {
	relogio(t);
	for (const longe of [false, true]) {
		const { m, ctx } = vila({ x: 0.5, y: 64, z: 0.5 }, longe ? [{ ...LOTES[0]!, min: { x: -300, y: -64, z: 0 }, max: { x: -290, y: 320, z: 9 } }] : LOTES);
		m.dar([["dirt", 5], ["cobblestone", 20]]);
		const o = new Oportunidades(ctx, { pode: () => true });
		assert.equal(await o.ver(), false);
		furo(m, ESCADA);
		m.eu = { x: 5.5, y: 59, z: 0.5 };
		assert.equal(await o.ver(), false, "lá embaixo ele segue o que fazia");
		m.eu = { x: 1.5, y: 63, z: 0.5 };
		await o.ver();
		m.eu = { x: -8.5, y: 64, z: 0.5 };
		assert.equal(await o.ver(), !longe);
		if (longe) continue;
		await o.pegar();
		assert.deepEqual([2, 3].map((x) => m.estado({ x, y: 63, z: 0 })), ["dirt", "dirt"], ctx.diario.join("\n"));
		m.eu = { x: -8.5, y: 64, z: 0.5 };
		assert.equal(await o.ver(), false, "uma vez basta");
	}
});

test("na escada da galeria a que ele volta, deixa uma tocha em vez de fechar", async (t) => {
	relogio(t);
	const { m, ctx } = vila({ x: 0.5, y: 64, z: 0.5 });
	m.dar([["dirt", 5], ["torch", 3]]);
	ctx.memoria.guardar("galeria", { dimensao: "overworld", nivel: 16, rumo: 0, passos: 9, ponta: { x: 30, y: 16, z: 0 }, trilha: [{ x: 0, y: 64, z: 0 }] });
	const o = new Oportunidades(ctx, { pode: () => true });
	await o.ver();
	furo(m, ESCADA);
	m.eu = { x: 5.5, y: 59, z: 0.5 };
	await o.ver();
	m.eu = { x: -8.5, y: 64, z: 0.5 };
	assert.equal(await o.ver(), true);
	await o.pegar();
	assert.deepEqual([m.estado({ x: 2, y: 63, z: 0 }), [...m.mundo.values()].filter((e) => e === "torch").length], ["air", 1], ctx.diario.join("\n"));
});

test("o minério tirado de cima, sem entrar no buraco, também se fecha", async (t) => {
	const { m, ctx } = vila({ x: 0.5, y: 64, z: 0.5 });
	m.dar([["dirt", 5]]);
	for (const y of [63, 62, 61]) assert.equal(await quebrar(ctx, { x: 2, y, z: 0 }), true);
	relogio(t);
	m.eu = { x: -8.5, y: 64, z: 0.5 };
	const o = new Oportunidades(ctx, { pode: () => true });
	assert.equal(await o.ver(), true);
	await o.pegar();
	assert.equal(m.estado({ x: 2, y: 63, z: 0 }), "dirt", ctx.diario.join("\n"));
});

test("o bloco debaixo da tocha não se quebra: nem como minério, nem no degrau da saída da água, nem na escada", async () => {
	const { m, ctx } = vila({ x: 0.5, y: 60, z: 0.5 });
	m.mundo.set("2,64,0", "torch");
	assert.deepEqual([await seguroQuebrar(ctx, { x: 2, y: 63, z: 0 }), await seguroQuebrar(ctx, { x: 3, y: 63, z: 0 })], [false, true]);
	// Boiando em 0 62 0, com a tocha na margem do leste, a primeira que ele escolheria.
	const rio = new MundoFalso({ x: 0.5, y: 62, z: 0.5 }), c = rio.contexto();
	for (let y = 60; y <= 62; y++) rio.mundo.set(`0,${y},0`, "water");
	rio.mundo.set("0,63,0", "air");
	const saida = async () => {
		const blocos = new Map<string, Awaited<ReturnType<typeof c.corpo.blocos>>[number]>();
		for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (const b of await c.corpo.blocos([60, 61, 62, 63, 64, 65, 66].map((y) => ({ x, y, z })))) blocos.set(`${b.x},${b.y},${b.z}`, b);
		return degrauParaSair((p) => blocos.get(`${p.x},${p.y},${p.z}`), { x: 0, y: 63, z: 0 })?.piso.x;
	};
	assert.equal(await saida(), 1);
	rio.mundo.set("1,64,0", "torch");
	assert.equal(await saida(), -1);
	// Subindo de baixo da terra: a leste está a tocha, e ele vira para outro lado.
	const f = vila({ x: 0.5, y: 61, z: 0.5 });
	furo(f.m, [[0, 61, 0], [0, 62, 0]]);
	f.m.mundo.set("1,64,0", "torch");
	f.m.dar([["wooden_pickaxe", 1]]);
	const tirou: Pos[] = [], { quebrar: tirar } = f.ctx.corpo;
	f.ctx.corpo.quebrar = async (p) => { tirou.push(p); await tirar(p); };
	await subirCavando(f.ctx, 2, { x: 20, y: 64, z: 0 }, true);
	assert.ok(tirou.length > 0, f.ctx.diario.join("\n"));
	assert.ok(!tirou.some((p) => p.x === 1 && p.y === 63 && p.z === 0), JSON.stringify(tirou));
});

test("o creeper que explode perto dele fica anotado com o lugar, para o chefe mandar conferir a luz dali", async () => {
	const { ctx } = vila({ x: 7.5, y: 64, z: 0.5 }), memoria = new Memoria(":memory:"), com = { ...ctx, memoria }, ps = new Perdas(), e = await ctx.corpo.estado();
	for (const [tipo, vida] of [["zombie", 16], ["creeper", 8]] as const) {
		const perto = [{ uuid: tipo, tipo, especie: "hostile", x: 9, y: 64, z: 0, distancia: 1.5 } as unknown as Entidade];
		await ps.ver(com, { ...e, vida: vida + 6 }, perto);
		await ps.ver(com, { ...e, vida }, perto);
		assert.deepEqual(memoria.todos("acontecimento").map((l) => [l.chave, Math.floor(l.x)]), tipo === "creeper" ? [["explosao", 7]] : [], tipo);
	}
	memoria.fechar();
});

test("andando rente a uma tocha da vila, primeiro tenta sem cavar; sem caminho assim, cava como sempre", async () => {
	for (const [z, longe, espera] of [[1, false, [false, undefined]], [9, false, [undefined]], [1, true, [undefined]]] as const) {
		const { m, ctx } = vila({ x: 0.5, y: 64, z: 0.5 }, longe ? [{ ...LOTES[0]!, min: { x: -300, y: -64, z: 0 }, max: { x: -290, y: 320, z: 9 } }] : LOTES);
		m.mundo.set(`8,64,${z}`, "torch");
		const pedidos: OpcoesIr[] = [];
		ctx.corpo.ir = async (p, o) => { pedidos.push(o ?? {}); if (o?.cavar === false) return false; m.eu = { ...p }; return true; };
		await irPara(ctx, { x: 15.5, y: 64, z: 0.5 });
		assert.deepEqual(pedidos.map((o) => o.cavar), espera);
	}
});
