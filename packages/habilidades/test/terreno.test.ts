import assert from "node:assert/strict";
import { test } from "node:test";
import { completar, gerar, plantaDoEstilo, type Relevo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { reservadoNaBase } from "../src/fabricar.ts";
import { lembrarSuperficie } from "../src/mover.ts";
import { escolherTerreno, lerRelevo, lugaresPlanos, terraFirme } from "../src/terreno.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("lugares planos: ficam de fora o mar, a encosta e o que ele nunca viu", () => {
	const d = "teste-planos";
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) lembrarSuperficie(d, x, z, x < 0 ? 62 : z < 0 ? 70 + 20 * Math.abs(x + z) : 80);
	const lugares = lugaresPlanos(d, { x: 0, y: 40, z: 0 });
	assert.ok(lugares.length > 0);
	for (const p of lugares) assert.ok(p.y === 80 && p.x > 0 && p.z > 0 && p.x < 48 && p.z < 48, JSON.stringify(p));
	assert.deepEqual(lugaresPlanos("nunca-vista", { x: 0, y: 64, z: 0 }), []);
});

test("terra firme: num mapa de mar, vai para o campo que um colega viu, e não para a ilhota ao lado", () => {
	const memoria = new Memoria(":memory:"), visto = (chave: string, x: number, z: number, y = 66) => memoria.lembrar({ tipo: "bioma", chave, dimensao: "overworld", x, y, z, celula: `${x},${z}` });
	visto("plains", 60, 0);
	for (const [x, z] of [[28, 0], [92, 0], [60, 32], [60, -32]] as const) visto("ocean", x, z, 64);
	for (const z of [0, 32, -32]) visto("forest", -130, z, 70);
	visto("forest", 900, 0);
	const xs = terraFirme({ memoria }, "overworld", { x: 0, y: 64, z: 0 }, 220, 4).map((p) => p.x);
	assert.deepEqual([xs[0], xs.at(-1), xs.includes(900)], [-130, 60, false]);
});

test("lugares planos: entre o alto da montanha e a planície um pouco mais longe, a planície vem antes", () => {
	const d = "teste-planalto";
	for (let x = -3; x <= 8; x++) for (let z = -3; z <= 3; z++) lembrarSuperficie(d, x, z, x < 3 ? 120 : 68);
	const lugares = lugaresPlanos(d, { x: 8, y: 120, z: 8 }, 220, 8);
	assert.equal(lugares[0]!.y, 68, JSON.stringify(lugares));
	assert.ok(lugares.some((p) => p.y === 120), "sem nada melhor, o alto ainda serve");
});

test("com a base no subsolo, a obra vai na superfície em cima dela", async () => {
	const w = new MundoFalso({ x: 0, y: 40, z: 0 }, () => 80);
	const memoria = new Memoria(":memory:");
	const ctx = { ...w.contexto(), memoria };
	const projeto = gerar(plantaDoEstilo(completar({ campo: "plantacao", tamanho: "pequena" }, "oak")));
	const { dimensao } = await ctx.corpo.estado();
	await assert.rejects(escolherTerreno(ctx, projeto, { x: 0, y: 40, z: 0 }));
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) lembrarSuperficie(dimensao, x, z, 80);
	assert.equal((await escolherTerreno(ctx, projeto, { x: 0, y: 40, z: 0 })).origem.y, 80);
	memoria.fechar();
});

test("o meio da base e o lugar da cama não recebem fornalha", () => {
	const memoria = new Memoria(":memory:");
	const base = { x: 10, y: 50, z: 10, dimensao: "overworld" };
	memoria.guardar("base", base);
	const r = (x: number, y: number, z: number, d = "overworld") => reservadoNaBase({ memoria }, d, { x, y, z });
	assert.deepEqual([r(10, 50, 10), r(9, 50, 10), r(9, 50, 9)], [true, true, true]);
	assert.deepEqual([r(11, 50, 10), r(10, 50, 11), r(10, 51, 10), r(10, 50, 10, "the_nether")], [false, false, false, false]);
	memoria.fechar();
});

const CASA = gerar(plantaDoEstilo(completar({ estilo: "cabana", tamanho: "pequena" }, "oak")));
/** Chão em `chao`, com água onde `molhado`; a varredura vê os pedaços a até 100 blocos. */
function lugar(molhado: (x: number, z: number) => boolean, chao: (x: number, z: number) => number = () => 63) {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, chao);
	for (let x = -110; x <= 110; x++) for (let z = -110; z <= 110; z++) if (molhado(x, z)) w.mundo.set(`${x},${chao(x, z)},${z}`, "water");
	const pedacos = Array.from({ length: 169 }, (_, i) => ({ cx: i % 13 - 6, cz: Math.floor(i / 13) - 6, contagem: {} })).map((p) => {
		const [x, z] = [p.cx * 16 + 8, p.cz * 16 + 8];
		lembrarSuperficie("overworld", p.cx, p.cz, chao(x, z));
		return molhado(x, z) ? p : { ...p, y: chao(x, z) };
	});
	const ctx = w.contexto();
	Object.assign(ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 7, pedacos, pontos: [], achados: [] }) });
	return ctx;
}
/** Da parede até a água, em linha reta. */
function ateAgua(t: { origem: { x: number; z: number }; projeto: { tamanho: { x: number; z: number } } }, molhado: (x: number, z: number) => boolean): number {
	for (let d = 1; d < 60; d++) for (let x = -d; x < t.projeto.tamanho.x + d; x++) for (let z = -d; z < t.projeto.tamanho.z + d; z++) if (molhado(t.origem.x + x, t.origem.z + z)) return d;
	return Infinity;
}

test("na beira do lago: a casa fica encostada na água, com a porta para ela, e não dentro dela", async () => {
	const lago = (x: number, z: number) => x >= 18 && Math.abs(z) < 30;
	const ctx = lugar(lago);
	const t = await escolherTerreno(ctx, CASA, { x: 0, y: 64, z: 0 }, "agua");
	assert.equal(t.semLugar, undefined);
	assert.ok(ateAgua(t, lago) <= 5, `a ${ateAgua(t, lago)} blocos`);
	assert.ok(!lago(t.origem.x + t.projeto.tamanho.x, 0));
	assert.equal(t.projeto.entrada.rumo, "west", "quem entra vem do lago");
	assert.ok(ateAgua(await escolherTerreno(ctx, CASA, { x: 0, y: 64, z: 0 }), lago) > 5, "sem pedir, ele não vai para lá");
});

test("o lago está longe: procura além do que há em volta de quem pediu", async () => {
	const lago = (x: number, z: number) => Math.hypot(x + 72, z - 20) < 14;
	const t = await escolherTerreno(lugar(lago), CASA, { x: 0, y: 64, z: 0 }, "agua");
	assert.equal(t.semLugar, undefined);
	assert.ok(ateAgua(t, lago) <= 5);
});

test("poça não é lago: sem água que conte, faz em outro lugar e diz que foi assim", async () => {
	const ctx = lugar((x, z) => Math.abs(x - 12) < 2 && Math.abs(z) < 2);
	const t = await escolherTerreno(ctx, CASA, { x: 0, y: 64, z: 0 }, "agua");
	assert.equal(t.semLugar, true);
	assert.ok(ctx.diario.some((l) => l.includes("não achei onde pôr")));
});

test("no alto do morro: sobe até perto do topo; no plano, avisa que não há morro", async () => {
	const morro = (x: number, z: number) => 63 + Math.round(Math.max(0, Math.min(16, 26 - Math.hypot(x - 56, z) * 0.6)));
	const t = await escolherTerreno(lugar(() => false, morro), CASA, { x: 0, y: 64, z: 0 }, "alto");
	assert.equal(t.semLugar, undefined);
	assert.ok(t.origem.y >= 74, `ficou em ${t.origem.y}`);
	assert.equal((await escolherTerreno(lugar(() => false), CASA, { x: 0, y: 64, z: 0 }, "alto")).semLugar, true);
});

test("o pedaço do mapa que ainda não chegou é relido, em vez de passar por terreno ruim; o que nunca vem não o prende", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), ler = ctx.corpo.blocos.bind(ctx.corpo);
	let esperas = 0;
	Object.assign(ctx, { respirar: async (ms: number) => { if (ms > 0) esperas++; } });
	// A leste, só depois de duas esperas; no canto, nunca.
	Object.assign(ctx.corpo, { blocos: async (ps: Pos[]) => (await ler(ps)).map((b) => (b.x > 3 && esperas < 2 || b.x < -8 && b.z < -8 ? { ...b, carregado: false } : b)) });
	const r = await lerRelevo(ctx, { x: 0, y: 64, z: 0 }, 10);
	assert.equal(r.colunas.length, 21 * 21);
	assert.deepEqual(r.colunas.filter((c) => c.ruim).length, 4, "só o canto fica sem mapa");
	assert.ok(esperas <= 5, `${esperas} esperas`);
});

test("de cima de uma árvore alta ou do fundo de um vale, o chão em volta aparece na altura certa", async () => {
	// Planalto a leste, vale a oeste e, num canto, um buraco sem fim.
	const m = new MundoFalso({ x: 0.5, y: 80, z: 0.5 }, (x, z) => (x < -8 && z < -8 ? 0 : x > 5 ? 100 : 63)), ctx = m.contexto();
	for (let y = 64; y < 72; y++) m.mundo.set(`2,${y},2`, "oak_log");
	const em = (r: Relevo, x: number, z: number) => r.colunas[(z - r.z) * r.largura + x - r.x]!;
	const r = await lerRelevo(ctx, { x: 0, y: 80, z: 0 }, 10);
	assert.deepEqual([em(r, 0, 5), em(r, 8, 0)], [{ y: 63, ruim: false, arvore: 0 }, { y: 100, ruim: false, arvore: 0 }]);
	assert.deepEqual(em(r, 2, 2), { y: 63, ruim: false, arvore: 8 }, "a árvore continua contada, uma vez só");
	assert.deepEqual([em(r, -10, -10).ruim, em(r, -10, -10).y < 55], [true, true]);
	// Quem diz até onde quer olhar continua mandando.
	assert.equal(em(await lerRelevo(ctx, { x: 0, y: 80, z: 0 }, 10, 5, 5), 0, 5).ruim, true);
});
