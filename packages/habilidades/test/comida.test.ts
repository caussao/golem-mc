import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entidade, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { Contexto } from "../src/contexto.ts";
import { bagasMaduras, colherBagas, colherMaduras, minhaHorta, plantasMaduras, semearHorta } from "../src/lavoura.ts";
import { cacar } from "../src/minerar.ts";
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

test("bagas: não pisa no arbusto para pegar o que caiu nele, e larga a moita quando se espeta", async () => {
	const moita = Object.fromEntries([3, 4, 5, 6].flatMap((x) => [0, 1, 2].map((z) => [`${x},64,${z}`, "sweet_berry_bush[age=3]"])));
	for (const espeta of [false, true]) {
		const { w, ctx } = campo(moita);
		const { ir, estado, usarEm } = ctx.corpo;
		const pisou: string[] = [];
		let vida = 20, colhidos = 0;
		const caidas = new Set<string>();
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await estado(), vida }),
			ir: async (p: Pos, o: never) => { const la = k({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }); if ((o as { alcance?: number }).alcance === 0.6) { pisou.push(la); caidas.clear(); w.dar([["sweet_berries", 1]]); } return ir(p, o); },
			usarEm: async (p: Pos) => { colhidos++; if (espeta) vida -= 1; caidas.add(k(p)); await usarEm(p); },
			entidades: async (_: number, especies: readonly string[] = []) => (especies.includes("item") ? [...caidas].map((c, i) => { const [x, y, z] = c.split(",").map(Number) as [number, number, number]; return { uuid: `b${i}`, tipo: "item", x: x + 0.5, y, z: z + 0.5, distancia: 2, item: { id: "sweet_berries", quantidade: 1 } }; }) : []),
		});
		const todos = await bagasMaduras(ctx);
		assert.equal(todos.length, 12);
		await colherBagas(ctx, todos, espeta ? 64 : 3);
		assert.ok(pisou.every((p) => !moita[p]), `pisou em ${pisou.join(" ")}`);
		if (espeta) assert.ok(colhidos < 12, `colheu ${colhidos}, com ${vida} de vida`);
		else assert.ok(pisou.length > 0, "o que caiu na beira ele pega do lado");
	}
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

/** Oito frangos no fogo, a três passos, e um minuto e tanto pela frente. */
const NO_FOGO = { onde: { x: 3, y: 64, z: 3 }, dimensao: "overworld", item: "cooked_chicken", quantidade: 8, faltaMs: 80_000, pus: true, falhas: 0 };

test("com a fornada demorando, junta o que falta ali em volta em vez de esperar ao lado dela", async () => {
	const { ctx, memoria } = campo({}, [{ tipo: "cow", x: 30 }]);
	memoria.guardar("fornadas", [NO_FOGO]);
	assert.match(await como(ctx, { quanto: 8 }), /^faltam 80 s para 8 cooked_chicken: aproveitar/, "o que está no fogo já conta como juntado");
	assert.match(await como(ctx, { quanto: 12 }), /^caçar cow/);
	assert.equal(await como(ctx, { quanto: 12, paraMim: true }), "buscar 8 cooked_chicken no fogo", "com fome, o que está mais perto de ficar pronto");
	memoria.guardar("fornadas", [{ ...NO_FOGO, faltaMs: 0 }]);
	assert.equal(await como(ctx, { quanto: 12 }), "buscar 8 cooked_chicken no fogo", "pronta, ela vem primeiro");
});

test("com comida no fogo não se afasta: bicho longe da fornalha fica para depois", async () => {
	const { w, ctx, memoria } = campo(horta(46), [{ tipo: "cow", x: 50 }, { tipo: "villager", x: 46 }]);
	w.eu = { x: 10.5, y: 64, z: 0.5 };
	memoria.guardar("fornadas", [NO_FOGO]);
	assert.match(await como(ctx, { quanto: 12 }), /^faltam 80 s/);
	memoria.guardar("fornadas", []);
	assert.match(await como(ctx, { quanto: 12 }), /^colher|^caçar/);
});

test("a carne crua que ele tem na mão soma com a do fogo: o pedido não nasce cumprido", async () => {
	const { ctx, memoria } = campo({}, [], { chicken: 4 });
	memoria.guardar("fornadas", [NO_FOGO]);
	assert.deepEqual((await planoDeComida(ctx) as { pedido: unknown }).pedido, { tipo: "ter", item: "cooked_chicken", quantidade: 12 });
	const outra = campo({}, [], { beef: 6 });
	outra.memoria.guardar("fornadas", [NO_FOGO]);
	assert.match(await como(outra.ctx), /^faltam 80 s/, "fornalha ocupada com outra carne: aproveita a espera");
	outra.memoria.guardar("fornadas", [{ ...NO_FOGO, faltaMs: 5_000 }]);
	assert.equal(await como(outra.ctx), "buscar 8 cooked_chicken no fogo");
	outra.w.dar([["furnace", 1]]);
	assert.equal(await como(outra.ctx), "assar 6 beef", "com outra fornalha, acende as duas");
});

test("um frango só: sem fome, junta mais antes de acender o fogo; com fome, ou sem outro por perto, assa", async () => {
	const com = campo({}, [{ tipo: "chicken", x: 20 }], { chicken: 1 });
	assert.match(await como(com.ctx), /^caçar chicken/);
	assert.equal(await como(com.ctx, { paraMim: true }), "assar 1 chicken");
	assert.equal(await como(campo({}, [{ tipo: "chicken", x: 20 }], { chicken: 4 }).ctx), "assar 4 chicken");
	assert.equal(await como(campo({}, [], { chicken: 1 }).ctx), "assar 1 chicken");
});

test("rastro que deu em nada duas vezes: a comida vem da horta, e não de uma terceira lembrança", async () => {
	const { ctx, memoria } = campo(horta(230), [{ tipo: "villager", x: 225 }]);
	const { entidades } = ctx.corpo;
	ctx.corpo.entidades = async (r, q) => (await entidades(r, q)).filter((x) => x.tipo === "villager" || r >= x.distancia);
	for (const x of [60, 120, -60, -120]) memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", x, y: 64, z: 0 });
	assert.match(await como(ctx), /^caçar chicken/);
	await cacar(ctx, "chicken", 8, ["chicken"]);
	assert.match(await como(ctx), /^colher 6 wheat/);
});

test("a distância que vale é a de casa: longe dela não vai mais longe ainda, a não ser com fome e o bicho à vista", async () => {
	const vaca = (x: number, eu = 180) => {
		const c = campo({}, [{ tipo: "cow", x }], { wooden_hoe: 1 });
		c.w.eu = { x: eu, y: 64, z: 0.5 };
		return c;
	};
	const comCasa = (c: ReturnType<typeof campo>) => { c.memoria.guardar("estoque da equipe", [{ x: 0, y: 64, z: 0 }]); return c.ctx; };
	assert.match(await como(vaca(220).ctx), /^caçar cow/, "sem casa, tanto faz");
	assert.equal(await como(comCasa(vaca(220))), "procurar comida");
	assert.match(await como(comCasa(vaca(190))), /^caçar cow/);
	assert.match(await como(comCasa(vaca(220)), { paraMim: true }), /^caçar cow/);
	assert.match(await como(comCasa(vaca(270, 300))), /^caçar cow/, "já fora, no caminho de volta serve");
	const lembrada = vaca(9_999);
	lembrada.memoria.lembrar({ tipo: "mob", chave: "cow", dimensao: "overworld", x: 330, y: 64, z: 0 });
	assert.equal(await como(comCasa(lembrada)), "procurar comida");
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

test("feno da vila de aldeões vira pão; o do telhado da equipe e o de um jogador ficam", async () => {
	const fardos = { "10,64,0": "hay_block", "10,64,1": "hay_block", "10,64,2": "hay_block", "10,64,3": "hay_block" };
	const { w, ctx, memoria } = campo(fardos);
	assert.equal(await como(ctx), "procurar comida", "sem aldeão por perto, é de alguém");
	memoria.lembrar({ tipo: "estrutura", chave: "vila", dimensao: "overworld", x: 30, y: 64, z: 0 });
	const p = await planoDeComida(ctx, { quanto: 8 });
	assert.match(p.como, /^tirar o feno em \(10 64 0\)/);
	assert.ok("acao" in p);
	await p.acao(ctx);
	assert.equal([...w.mundo.values()].filter((b) => b === "hay_block").length, 1, "oito pães são três fardos");
	w.itens.set("hay_block", 3);
	assert.deepEqual((await planoDeComida(ctx) as { pedido: unknown }).pedido, { tipo: "ter", item: "bread", quantidade: 8 });
	ctx.separado = new Set(["hay_block"]);
	assert.doesNotMatch(await como(ctx), /pão/, "o que está separado para a obra não se desfaz");
	const nossa = campo(fardos, [{ tipo: "villager", x: 14 }]);
	nossa.memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: 8, y: 60, z: -2 }, max: { x: 14, y: 70, z: 8 } }]);
	assert.equal(await como(nossa.ctx), "procurar comida");
});

test("sem nada para comer e com o trigo verde, diz em quantos minutos é a colheita, mesmo já longe dela", async () => {
	const { w, ctx, memoria } = campo(horta(10, "wheat[age=5]"), [], { wooden_hoe: 1 });
	memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: 8, y: 60, z: -2 }, max: { x: 14, y: 70, z: 8 } }]);
	assert.equal(await como(ctx), "procurar comida");
	w.mundo.clear();
	ctx.procura = { item: "comida", vezes: 3 };
	const p = await planoDeComida(ctx);
	assert.ok("acao" in p);
	await assert.rejects(p.acao(ctx), /falta trigo: a próxima colheita é em 7 min/);
});
