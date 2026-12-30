import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entidade, Pos } from "@golem/corpo";
import { Jogo, type Receita } from "@golem/planejador";
import { CavernaCheia, cavernaRecusada, chegarPorCima, comVigia, garantirEspada, naCaverna, passaPeloBando, penaDaCaverna } from "../src/caverna.ts";
import { chave, Falha } from "../src/contexto.ts";
import { coletar } from "../src/minerar.ts";
import { aguardarTrajeto } from "../src/mover.ts";
import { MundoFalso } from "./mundo-falso.ts";
import { naOficina } from "./oficina-falsa.ts";

/** Um morro de pedra de x = 3 em diante, com uma sala escura de x 8 a 20, um ferro na parede dela e outro enterrado mais longe. */
const EXPOSTO = { x: 21, y: 64, z: 0 };
const ENTERRADO = { x: 14, y: 64, z: 18 };
function morro(eu: Pos): MundoFalso {
	const m = new MundoFalso(eu);
	for (let x = 3; x <= 32; x++) for (let y = 64; y <= 74; y++) for (let z = -10; z <= 24; z++) {
		const sala = x >= 8 && x <= 20 && y <= 68 && z >= -5 && z <= 5;
		if (!sala) m.mundo.set(chave({ x, y, z }), "stone");
	}
	for (const p of [EXPOSTO, ENTERRADO]) m.mundo.set(chave(p), "iron_ore");
	return m;
}
const bicho = (tipo: string, x: number, z: number): Entidade => ({ uuid: `${tipo}${x}`, tipo, especie: "hostile", x, y: 64, z, distancia: 5 });
const BANDO = [bicho("zombie", 15, 0), bicho("skeleton", 17, 2), bicho("creeper", 16, -2)];

async function aonde(peitoral?: string, itens: [string, number][] = [["stone_pickaxe", 1]]): Promise<string | undefined> {
	const m = morro({ x: 0.5, y: 64, z: 0.5 });
	m.dar(itens);
	const ctx = m.contexto();
	const { blocos } = ctx.corpo;
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, soltaItem: true })),
		vestido: async () => [undefined, peitoral],
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [{ ...EXPOSTO, id: "iron_ore", exposto: true }, { ...ENTERRADO, id: "iron_ore", exposto: false }] }),
		ir: async () => { throw new Falha("só importa aonde ele ia"); },
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	await coletar(ctx, "raw_iron", 6, ["iron_ore"]).catch(() => undefined);
	return /em \(([^)]+)\)/.exec(ctx.diario.find((l) => l.startsWith("indo até")) ?? "")?.[1];
}

test("sem peitoral de ferro, o ferro enterrado ganha do que dá para a caverna; com ele, vai ao mais perto", async () => {
	assert.equal(await aonde(), "14 64 18");
	assert.equal(await aonde(undefined, [["stone_pickaxe", 1], ["stone_sword", 1]]), "14 64 18");
	assert.equal(await aonde("leather_chestplate"), "14 64 18");
	assert.equal(await aonde("iron_chestplate"), "21 64 0");
});

test("o minério da encosta, com o céu por cima, não é de caverna", async () => {
	const m = morro({ x: 0.5, y: 64, z: 0.5 });
	const encosta = { x: 3, y: 66, z: 9 };
	assert.deepEqual([...await naCaverna(m.contexto(), [EXPOSTO, ENTERRADO, encosta])], [chave(EXPOSTO)]);
});

/** Ele abre um túnel de dois de altura em direção à sala, um bloco por vez, e a vigia olha. */
async function cavar(deles: Entidade[], z = 0, comecarEm = 1) {
	const m = morro({ x: comecarEm + 0.5, y: 64, z: z + 0.5 });
	m.dar([["cobblestone", 20]]);
	const ctx = m.contexto();
	let parou = false;
	Object.assign(ctx.corpo, {
		entidades: async () => deles,
		parar: async () => { parou = true; },
		navegacao: async () => {
			const x = Math.floor(m.eu.x) + 1;
			for (const y of [64, 65]) m.mundo.set(chave({ x, y, z }), "air");
			m.eu = { ...m.eu, x: x + 0.5 };
			return { ativa: x < 20, estado: "reached", restante: 20 - x, distancia: 20 - x, movimento: "dig" };
		},
	});
	const agora = Date.now;
	let t = agora();
	Date.now = () => (t += 200);
	try {
		await comVigia(ctx, EXPOSTO, async () => void await aguardarTrajeto(ctx, 600));
	} catch (x) {
		if (!(x instanceof CavernaCheia)) throw x;
		return { recusou: true, parou, x: m.eu.x, m, ctx };
	} finally {
		Date.now = agora;
	}
	return { recusou: false, parou, x: m.eu.x, m, ctx };
}

test("com três monstros atrás da parede ele para antes de abrir, e o lugar fica recusado por dez minutos", async () => {
	const r = await cavar(BANDO);
	assert.ok(r.recusou && r.parou);
	assert.ok(r.x < 8, `parou em ${r.x}, com a sala começando em 8`);
	assert.equal(cavernaRecusada(r.ctx, "overworld")(EXPOSTO), true);
	assert.equal(cavernaRecusada(r.ctx, "overworld")(ENTERRADO), false);
	assert.equal(cavernaRecusada(r.ctx, "overworld", Date.now() + 11 * 60_000)(EXPOSTO), false);
});

test("caverna vazia, um monstro só, ou monstros longe do túnel não o param", async () => {
	assert.equal((await cavar([])).recusou, false);
	assert.equal((await cavar(BANDO.slice(0, 1))).recusou, false);
	assert.equal((await cavar(BANDO, 15)).recusou, false, "o túnel do enterrado passa a dez blocos da sala");
});

test("já dentro da caverna, ele se fecha antes de escolher outro veio", async () => {
	const m = morro({ x: 10.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const postos: string[] = [];
	m.dar([["cobblestone", 20]]);
	m.barra[0] = "cobblestone";
	const { colocar } = ctx.corpo;
	let x = 9;
	Object.assign(ctx.corpo, {
		entidades: async () => (x >= 13 ? BANDO.map((b) => ({ ...b, x: b.x + 2 })) : []),
		navegacao: async () => { m.eu = { ...m.eu, x: ++x + 0.5 }; return { ativa: true, estado: "", restante: 9, distancia: 20 - x, movimento: "walk" }; },
		colocar: async (p: Pos, e: string) => { const r = await colocar(p, e); if (r.aceito) postos.push(chave(p)); return r; },
	});
	const agora = Date.now;
	let t = agora();
	Date.now = () => (t += 200);
	try {
		await assert.rejects(comVigia(ctx, EXPOSTO, async () => void await aguardarTrajeto(ctx, 600)), CavernaCheia);
	} finally {
		Date.now = agora;
	}
	assert.equal(postos.length, 8, ctx.diario.join("\n"));
});

const receita = (resultado: string, quantidade: number, largura: number, grade: (string | null)[]): Receita =>
	({ id: resultado, onde: "mesa", resultado, quantidade, largura, grade: grade.map((i) => (i ? [i] : null)), cabeNoInventario: largura < 3 });
const jogo = new Jogo([
	receita("oak_planks", 4, 1, ["oak_log"]), receita("stick", 4, 1, ["oak_planks", "oak_planks"]), receita("crafting_table", 1, 2, ["oak_planks", "oak_planks", "oak_planks", "oak_planks"]),
	receita("stone_sword", 1, 1, ["cobblestone", "cobblestone", "stick"]),
], new Map([["stone", "pickaxe"]]), new Map());

test("antes do ferro, a espada de pedra; para carvão, sem madeira ou já com uma, não", async () => {
	const fazer = async (itens: Record<string, number>, bloco = "iron_ore") => {
		let buscou = 0;
		const o = await naOficina(jogo, itens, async (ctx) => { await garantirEspada(ctx, [bloco], async (n) => { buscou += n; }); return true; });
		return { espadas: o.tem("stone_sword"), buscou };
	};
	assert.deepEqual(await fazer({ stone_pickaxe: 1, cobblestone: 5, oak_log: 2 }), { espadas: 1, buscou: 0 });
	assert.deepEqual(await fazer({ stone_pickaxe: 1, cobblestone: 1, oak_log: 2 }), { espadas: 0, buscou: 1 });
	assert.deepEqual(await fazer({ stone_pickaxe: 1, cobblestone: 5, oak_log: 2 }, "coal_ore"), { espadas: 0, buscou: 0 });
	assert.deepEqual(await fazer({ stone_pickaxe: 1, cobblestone: 5 }), { espadas: 0, buscou: 0 });
	assert.deepEqual(await fazer({ stone_pickaxe: 1, cobblestone: 5, oak_log: 2, iron_sword: 1 }), { espadas: 0, buscou: 0 });
});

test("a pena some com o peitoral de ferro e diminui com a espada", async () => {
	const m = morro({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const nua = await penaDaCaverna(ctx);
	m.dar([["stone_sword", 1]]);
	const armado = await penaDaCaverna(ctx);
	assert.ok(nua > armado && armado > 0);
	Object.assign(ctx.corpo, { vestido: async () => ["iron_chestplate"] });
	assert.equal(await penaDaCaverna(ctx), 0);
});

test("até o veio enterrado ele vai por cima e desce por escada própria, sem entrar pela boca da caverna", async () => {
	const m = morro({ x: 0.5, y: 64, z: 0.5 });
	// A boca aberta: por dentro, o caminho seria o mais curto.
	for (let x = 3; x <= 8; x++) for (let y = 64; y <= 66; y++) for (let z = -2; z <= 2; z++) m.mundo.set(chave({ x, y, z }), "air");
	const ctx = m.contexto();
	const idas: Pos[] = [];
	const { ir } = ctx.corpo;
	Object.assign(ctx.corpo, { ir: async (p: Pos, o: object) => { idas.push(p); return ir(p, { ...o, cavar: true }); } });
	await chegarPorCima(ctx, ENTERRADO).catch((x) => { if (!(x instanceof Falha)) throw x; });
	assert.equal(idas[0]?.y, 75, `${JSON.stringify(idas[0])}\n${ctx.diario.join("\n")}`);
	idas.length = 0;
	m.eu = { x: 10.5, y: 64, z: 0.5 };
	await chegarPorCima(ctx, ENTERRADO);
	assert.equal(idas.length, 0, "de dentro da terra, segue reto");
});

test("com o bando já do lado de fora, ele procura ferro para o outro lado", async () => {
	const ctx = morro({ x: 0.5, y: 64, z: 0.5 }).contexto();
	Object.assign(ctx.corpo, { entidades: async () => BANDO });
	const passa = await passaPeloBando(ctx, { x: 0.5, y: 64, z: 0.5 });
	assert.equal(passa(EXPOSTO), true);
	assert.equal(passa({ x: -20, y: 60, z: 0 }), false);
	assert.equal(passa({ x: 0, y: 64, z: 25 }), false);
	Object.assign(ctx.corpo, { entidades: async () => BANDO.slice(0, 1) });
	assert.equal((await passaPeloBando(ctx, { x: 0.5, y: 64, z: 0.5 }))(EXPOSTO), false, "um só ele enfrenta");
});
