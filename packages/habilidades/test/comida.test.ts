import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entidade, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { Contexto } from "../src/contexto.ts";
import { colherMaduras, minhaHorta, plantasMaduras, semearHorta } from "../src/lavoura.ts";
import { planoDeComida } from "../src/passeios.ts";
import { MundoFalso } from "./mundo-falso.ts";

const k = (p: Pos) => `${p.x},${p.y},${p.z}`;

/** Um campo plano, com o que o teste puser nele. `pondo`: bloco por posição. */
function campo(pondo: Record<string, string> = {}, vivos: Partial<Entidade>[] = [], itens: Record<string, number> = {}) {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (const [onde, b] of Object.entries(pondo)) w.mundo.set(onde, b);
	w.dar(Object.entries(itens));
	const memoria = new Memoria(":memory:");
	const ctx: Contexto = { ...w.contexto(), memoria };
	ctx.corpo.entidades = async (_, especies = []) => vivos.map((v, i) => ({ uuid: `v${i}`, y: 64, z: 0.5, especie: "passive", distancia: Math.abs((v.x ?? 0) - w.eu.x), ...v }) as Entidade).filter((v) => especies.length === 0 || especies.includes(v.especie));
	ctx.corpo.varrer = async (_, procurar = []) => ({ dimensao: "overworld", raio: 6, pedacos: [], pontos: [],
		achados: [...w.mundo].map(([p, b]) => { const [x, y, z] = p.split(",").map(Number) as [number, number, number]; return { x, y, z, id: b.split("[")[0]!, exposto: true }; }).filter((a) => procurar.includes(a.id)) });
	return { w, ctx, memoria };
}
const horta = (x: number, planta = "wheat[age=7]", pes = 6) => Object.fromEntries(Array.from({ length: pes }, (_, i) => [[`${x},63,${i}`, "farmland[moisture=7]"], [`${x},64,${i}`, planta]]).flat() as [string, string][]);
const como = async (ctx: Contexto, o = {}) => (await planoDeComida(ctx, o)).como;

test("sem bicho por perto, a comida vem da horta da vila de aldeões", async () => {
	const { ctx } = campo(horta(10), [{ tipo: "villager", x: 14 }]);
	assert.match(await como(ctx), /^colher 6 wheat/);
});

test("a horta sem aldeão nem vila é de algum jogador: não se toca nela", async () => {
	const { ctx, memoria } = campo(horta(10));
	assert.deepEqual(await plantasMaduras(ctx), []);
	assert.equal(await como(ctx), "procurar comida");
	memoria.lembrar({ tipo: "estrutura", chave: "vila", dimensao: "overworld", x: 30, y: 64, z: 0 });
	assert.equal((await plantasMaduras(ctx)).length, 6, "a vila abandonada que ele conhece vale");
	memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: 0, y: 0, z: -9 }, max: { x: 40, y: 99, z: 9 }, dono: "Ana" }]);
	assert.deepEqual(await plantasMaduras(ctx), [], "onde um dono pediu para não mexer, não");
});

test("a plantação da equipe serve; a verde, não", async () => {
	const { ctx, memoria } = campo({ ...horta(10), ...horta(12, "wheat[age=5]") });
	memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: 8, y: 60, z: -2 }, max: { x: 14, y: 70, z: 8 } }]);
	assert.deepEqual([...new Set((await plantasMaduras(ctx)).map((p) => p.x))], [10]);
});

test("colhe e planta de novo no mesmo lugar", async () => {
	const { w, ctx } = campo(horta(4), [{ tipo: "villager", x: 14 }]);
	assert.equal(await colherMaduras(ctx, await plantasMaduras(ctx), 6), 6);
	assert.equal(w.itens.get("wheat"), 6);
	for (let z = 0; z < 6; z++) assert.equal(w.estado({ x: 4, y: 64, z }), "wheat[age=0]");
});

test("no meio da plantação, colhe e sai da terra arada: ali a bancada não cabe e um pulo estraga tudo", async () => {
	const { w, ctx } = campo(Object.assign({}, ...[3, 4, 5, 6, 7].map((x) => horta(x))), [{ tipo: "villager", x: 14 }]);
	w.eu = { x: 5.5, y: 64, z: 2.5 };
	await colherMaduras(ctx, await plantasMaduras(ctx), 6);
	assert.ok(!w.estado({ x: w.eu.x, y: w.eu.y - 1, z: w.eu.z }).startsWith("farmland"), JSON.stringify(w.eu));
});

test("a ordem é a do custo", async () => {
	const longe = campo(horta(40), [{ tipo: "villager", x: 41 }, { tipo: "cow", x: 9 }]);
	assert.match(await como(longe.ctx), /^caçar cow/);
	const perto = campo(horta(6), [{ tipo: "villager", x: 8 }, { tipo: "cow", x: 40 }]);
	assert.match(await como(perto.ctx), /^colher/);
	const mochila = campo(horta(6), [{ tipo: "villager", x: 8 }], { wheat: 7 });
	assert.deepEqual((await planoDeComida(mochila.ctx) as { pedido: unknown }).pedido, { tipo: "ter", item: "bread", quantidade: 2 });
	const bagas = campo({ "9,64,0": "sweet_berry_bush[age=3]", "5,64,0": "sweet_berry_bush[age=1]" });
	assert.equal(await como(bagas.ctx), "colher bagas em (9 64 0)");
});

test("o baú: para a equipe conta só o que falta preparar; com fome, o que já está pronto", async () => {
	const { ctx, memoria } = campo();
	memoria.guardar("meus", ["5,64,5"]);
	const bau = (itens: Record<string, number>) => {
		for (const l of memoria.todos("bau", "overworld")) memoria.esquecer(l.id);
		memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 5, y: 64, z: 5, dados: { dono: "golem", itens } });
	};
	bau({ bread: 9 });
	assert.equal(await como(ctx), "procurar comida");
	assert.equal(await como(ctx, { paraMim: true, quanto: 4 }), "tirar 4 bread do baú");
	bau({ wheat: 8 });
	assert.equal(await como(ctx), "procurar comida", "o trigo dos bichos fica");
	bau({ wheat: 20 });
	assert.equal(await como(ctx), "tirar 12 wheat do baú");
});

test("o que já está no fogo vem antes de sair à procura de mais", async () => {
	const { ctx, memoria } = campo();
	const fogo = (z: number) => memoria.guardar("fornadas", [{ onde: { x: 3, y: 64, z }, dimensao: "overworld", item: "cooked_mutton", quantidade: 2, faltaMs: 9_000, pus: true, falhas: 0 }]);
	fogo(3);
	assert.equal(await como(ctx), "buscar 2 cooked_mutton no fogo");
	fogo(90);
	assert.equal(await como(ctx), "procurar comida", "de longe, a fornalha está parada");
});

test("com sementes à mão, semeia ali mesmo antes de sair à procura", async () => {
	const { ctx } = campo({}, [], { wooden_hoe: 1, wheat_seeds: 8 });
	const p = await planoDeComida(ctx);
	assert.ok("acao" in p && p.como === "semear uma horta");
	await p.acao(ctx);
	assert.equal(minhaHorta(ctx, "overworld")!.celulas.length, 8);
	assert.equal(await como(ctx), "procurar comida");
});

test("sem capim nem sementes, não sai atrás delas: diz logo que não há o que comer", async () => {
	const { ctx } = campo({}, [], { wooden_hoe: 1 });
	ctx.procura = { item: "comida", vezes: 3 };
	const p = await planoDeComida(ctx);
	assert.ok("acao" in p);
	await assert.rejects(p.acao(ctx), (x: Error) => x.name === "SemPlano" && /não achei comida/.test(x.message) && !/horta/.test(x.message));
});

test("sem nada em lugar nenhum, procura três vezes e então diz por quê, em vez de andar sem fim", async () => {
	const { ctx, w } = campo({}, [], { wooden_hoe: 1, wheat_seeds: 8 });
	ctx.procura = { item: "comida", vezes: 1 };
	for (let i = 1; i <= 3; i++) {
		assert.equal(await como(ctx), "procurar comida");
		ctx.procura = { item: "comida", vezes: i };
	}
	const fim = await planoDeComida(ctx);
	assert.ok("acao" in fim);
	await assert.rejects(fim.acao(ctx), /não achei comida: .*A horta que semeei .* há 0 min ainda cresce/);
	const minha = minhaHorta(ctx, "overworld")!;
	assert.equal(minha.celulas.length, 8);
	assert.equal(await como(ctx), "procurar comida", "a conta recomeça");
	ctx.procura = { item: "comida", vezes: 3 };
	const depois = await planoDeComida(ctx);
	assert.ok("acao" in depois);
	await assert.rejects(depois.acao(ctx), /A horta que semeei .* ainda cresce/);
	for (const c of minha.celulas) w.mundo.set(k({ ...c, y: c.y + 1 }), "air");
	const outra = await planoDeComida(ctx, { paraMim: true });
	assert.ok("acao" in outra);
	await outra.acao(ctx);
	w.dar([["wheat_seeds", 8]]);
	ctx.procura = { item: "", vezes: 0 };
	assert.equal(await como(ctx), "semear uma horta", "a que foi pisada não conta mais");
	for (const c of minha.celulas) w.mundo.set(k({ ...c, y: c.y + 1 }), "wheat[age=7]");
	assert.match(await como(ctx), /^colher 8 wheat/, "e a dele, madura, ele colhe");
});

test("quase sem vida, só o que há perto; sem nada, desiste na hora", async () => {
	const { ctx } = campo(horta(90), [{ tipo: "villager", x: 90 }]);
	const p = await planoDeComida(ctx, { paraMim: true, raio: 48 });
	assert.ok("acao" in p);
	await assert.rejects(p.acao(ctx), /não há nada de comer a 48 blocos/);
});

test("sem terra onde semear, a horta não fica na memória", async () => {
	const { w, ctx } = campo({}, [], { wooden_hoe: 1, wheat_seeds: 8 });
	for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) w.mundo.set(`${x},63,${z}`, "stone");
	assert.equal(await semearHorta(ctx), 0);
	assert.equal(minhaHorta(ctx, "overworld"), undefined);
});
