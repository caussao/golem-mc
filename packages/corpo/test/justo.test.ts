import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, Entidade, Pos, Varredura } from "../src/corpo.ts";
import { CorpoJusto, type Vista } from "../src/justo.ts";
import { celulasNoCaminho, enxergar, pontosDoBloco } from "../src/visao.ts";

const k = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;

/** Pedra por todo lado, com o que for cavado ou posto. Os olhos ficam em 0.5 65.62 0.5. */
class Rocha {
	readonly mundo = new Map<string, string>();
	eu = { x: 0.5, y: 64, z: 0.5 };
	bichos: Entidade[] = [];
	chamadas: number[] = [];
	quebrados: string[] = [];

	por(id: string, ...ps: [number, number, number][]): this {
		for (const [x, y, z] of ps) this.mundo.set(`${x},${y},${z}`, id);
		return this;
	}
	cavar(de: [number, number, number], ate: [number, number, number]): this {
		for (let x = de[0]; x <= ate[0]; x++) for (let y = de[1]; y <= ate[1]; y++) for (let z = de[2]; z <= ate[2]; z++) this.por("air", [x, y, z]);
		return this;
	}
	id(p: Pos): string { return this.mundo.get(k(p)) ?? "stone"; }
	#bloco(p: Pos): Bloco {
		const id = this.id(p);
		const vazio = /^(air|water|lava)$/.test(id);
		return { x: p.x, y: p.y, z: p.z, carregado: true, id, estado: id, ar: id === "air", altura: vazio ? 0 : 1, dureza: id.endsWith("_ore") ? 3 : 1.5, soltaItem: false };
	}
	corpo(): Corpo {
		return {
			estado: async () => ({ ...this.eu, dimensao: "overworld" }),
			blocos: async (ps: readonly Pos[]) => { this.chamadas.push(ps.length); return ps.map((p) => this.#bloco(p)); },
			varrer: async (raio: number, procurar: readonly string[] = [], limite = 64): Promise<Varredura> => {
				const lista = [...this.mundo].map(([c, id]) => { const [x, y, z] = c.split(",").map(Number) as [number, number, number]; return { x, y, z, id }; });
				const longe = (b: Pos) => Math.hypot(b.x - this.eu.x, b.y - this.eu.y, b.z - this.eu.z);
				const contagem: Record<string, number> = {};
				for (const b of lista) if (/_ore$|_log$/.test(b.id)) contagem[b.id] = (contagem[b.id] ?? 0) + 1;
				return {
					dimensao: "overworld", raio, pedacos: [{ cx: 0, cz: 0, y: 80, bioma: "plains", contagem }],
					pontos: lista.filter((b) => /chest|spawner/.test(b.id)).map((b) => ({ ...b, recipiente: b.id === "chest" })),
					achados: lista.filter((b) => procurar.includes(b.id)).sort((a, b) => longe(a) - longe(b)).slice(0, limite)
						.map((b) => ({ ...b, exposto: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([x, y, z]) => /^(air|water|lava)$/.test(this.id({ x: b.x + x!, y: b.y + y!, z: b.z + z! }))) })),
				};
			},
			entidades: async () => this.bichos,
			quebrar: async (p: Pos) => { this.quebrados.push(k(p)); },
			pararDeQuebrar: async () => {},
			colocar: async (p: Pos, e: string) => { this.mundo.set(k(p), e); return { aceito: true, motivo: "" }; },
		} as unknown as Corpo;
	}
}
/** Um corredor de 10 blocos para leste, na altura dele, e uma caverna fechada mais ao norte. */
const corredor = () => new Rocha().cavar([0, 64, 0], [10, 65, 0]).cavar([4, 64, -8], [8, 66, -6]);
const bicho = (uuid: string, x: number, z: number, extra: Partial<Entidade> = {}): Entidade => ({ uuid, x, y: 64, z, tipo: "zombie", especie: "hostile", distancia: Math.hypot(x - 0.5, z - 0.5), ...extra });
const ORES = ["iron_ore"];

test("a reta passa por blocos vizinhos, do começo ao fim", () => {
	let s = 11;
	const sorteio = () => ((s = (s * 48271) % 2147483647) / 2147483647 - 0.5) * 60;
	for (let i = 0; i < 300; i++) {
		const [a, b] = [0, 1].map(() => ({ x: sorteio(), y: sorteio(), z: sorteio() })) as [Pos, Pos];
		const c = celulasNoCaminho(a, b);
		assert.equal(k(c[0]!), k(a));
		assert.equal(k(c.at(-1)!), k(b));
		c.slice(1).forEach((p, j) => assert.equal(Math.abs(p.x - c[j]!.x) + Math.abs(p.y - c[j]!.y) + Math.abs(p.z - c[j]!.z), 1));
	}
});

test("vê o minério da parede e não o de trás dela", async () => {
	const r = corredor().por("iron_ore", [5, 65, 1], [5, 65, 3], [6, 65, -9]);
	const vistas: Vista[] = [];
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo", aoVer: (v) => vistas.push(v) });
	const v = await c.varrer(1, ORES);
	// O de 6 65 -9 está exposto, mas em outra caverna: não há como vê-lo daqui.
	assert.deepEqual(v.achados.map(k), ["5,65,1"]);
	assert.equal(v.parcial, true);
	assert.deepEqual(v.pedacos[0], { cx: 0, cz: 0, y: 80, bioma: "plains", contagem: {} });
	assert.deepEqual(vistas.map(k), ["5,65,1"]);
});

test("no modo total repassa tudo, e a troca vale na hora", async () => {
	const r = corredor().por("iron_ore", [5, 65, 3]);
	const c = new CorpoJusto(r.corpo());
	assert.equal(c.percepcao, "total");
	assert.equal((await c.varrer(1, ORES)).achados.length, 1);
	assert.equal((await c.varrer(1, ORES)).parcial, undefined);
	c.percepcao = "justo";
	assert.equal((await c.varrer(1, ORES)).achados.length, 0);
});

test("o que ele viu continua valendo depois de sair de vista, até mudar", async () => {
	const r = corredor().por("iron_ore", [5, 65, 1]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	await c.varrer(1, ORES);
	r.por("stone", [1, 64, 0], [1, 65, 0]);
	assert.equal((await c.varrer(1, ORES)).achados.length, 1);
	assert.equal((await c.blocos([{ x: 5, y: 65, z: 1 }]))[0]!.id, "iron_ore");
	r.por("air", [5, 65, 1]);
	assert.equal((await c.varrer(1, ORES)).achados.length, 0);
});

test("lembrança de outra ocasião vale como vista", async () => {
	const r = corredor().por("iron_ore", [5, 65, 3]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	c.conhecer("overworld", [{ x: 5, y: 65, z: 3, id: "iron_ore" }]);
	assert.equal((await c.varrer(1, ORES)).achados.length, 1);
});

test("perguntar por um bloco escondido devolve a rocha em volta", async () => {
	const r = corredor().por("iron_ore", [5, 65, 3]).por("deepslate_diamond_ore", [5, 65, 4]).por("ancient_debris", [5, 65, 5]).por("lava", [5, 65, 6]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	const b = await c.blocos([3, 4, 5, 6].map((z) => ({ x: 5, y: 65, z })), true);
	assert.deepEqual(b.map((x) => x.id), ["stone", "deepslate", "netherrack", "lava"]);
	assert.deepEqual(b.map((x) => x.dureza).slice(0, 2), [1.5, 3]);
	assert.equal(b[0]!.soltaItem, true);
});

test("o minério cavado sem saber só muda de nome quando sai", async () => {
	const r = corredor().por("iron_ore", [1, 65, 2]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	const alvo = { x: 1, y: 65, z: 2 };
	assert.equal((await c.blocos([alvo]))[0]!.id, "stone");
	await c.quebrar(alvo);
	r.por("air", [1, 65, 1]);
	assert.equal((await c.blocos([alvo]))[0]!.id, "stone");
	r.por("air", [1, 65, 2]);
	assert.equal((await c.blocos([alvo]))[0]!.id, "air");
	await c.pararDeQuebrar();
});

test("o terreno comum de perto não precisa ser visto; o de longe não vem", async () => {
	const r = corredor().por("dirt", [3, 60, 5], [3, 60, 40]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	assert.deepEqual((await c.varrer(3, ["dirt"])).achados.map(k), ["3,60,5"]);
});

test("baú atrás da parede não aparece; o do corredor sim", async () => {
	const r = corredor().por("chest", [9, 64, 0], [6, 64, -7]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	assert.deepEqual((await c.varrer(1)).pontos.map(k), ["9,64,0"]);
});

test("um tronco à vista mostra a floresta", async () => {
	const r = corredor().por("oak_log", [9, 64, 0], [5, 60, 5], [5, 61, 5]).por("birch_log", [5, 60, 9]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	assert.deepEqual((await c.varrer(1, ["oak_log", "birch_log"])).pedacos[0]!.contagem, { oak_log: 3 });
});

test("bicho atrás da parede some, o ouvido e o jogador ficam", async () => {
	const r = corredor();
	r.bichos = [bicho("ouvido", 0.5, 4), bicho("a-vista", 9.5, 0.5), bicho("escondido", 6, -7), bicho("ana", 30, 30, { especie: "player", tipo: "player" })];
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	assert.deepEqual((await c.entidades(48)).map((x) => x.uuid).sort(), ["a-vista", "ana", "ouvido"]);
	// Dobrou a esquina: fica onde foi visto, não onde está.
	r.bichos = [bicho("a-vista", 6.5, -6.5)];
	const [x] = await c.entidades(48);
	assert.deepEqual([x!.x, x!.z], [9.5, 0.5]);
});

test("água e folhas deixam ver só um pouco", async () => {
	const corpo = new Rocha().cavar([0, 65, 0], [30, 65, 0]);
	const ve = async (id: string, n: number) => {
		for (let x = 1; x <= n; x++) corpo.por(id, [x, 65, 0]);
		const [p] = await enxergar((ps) => corpo.corpo().blocos(ps), { x: 0.5, y: 65.5, z: 0.5 }, [pontosDoBloco({ x: 0.5, y: 65.5, z: 0.5 }, { x: 31, y: 65, z: 0 })], { posicoes: 5000, ms: 1000 });
		corpo.cavar([0, 65, 0], [30, 65, 0]);
		return p !== undefined;
	};
	assert.deepEqual([await ve("air", 1), await ve("water", 8), await ve("water", 14), await ve("oak_leaves", 2), await ve("oak_leaves", 6)], [true, true, false, true, false]);
});

test("nunca pede mais de 200 posições por vez, e sem orçamento responde que não viu", async () => {
	const r = new Rocha().cavar([-30, 60, -30], [30, 75, 30]);
	for (let x = -30; x <= 30; x += 2) for (let z = -30; z <= 30; z += 4) r.por("iron_ore", [x, 59, z]);
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	const v = await c.varrer(3, ORES);
	assert.ok(v.achados.length > 40, `${v.achados.length}`);
	assert.ok(Math.max(...r.chamadas) <= 200);
	const olhos = { x: 0.5, y: 65.62, z: 0.5 };
	const nada = await enxergar((ps) => r.corpo().blocos(ps), olhos, [pontosDoBloco(olhos, { x: 30, y: 59, z: 30 })], { posicoes: 5, ms: 1000 });
	assert.deepEqual(nada, [undefined]);
});

test("cerca não tapa a vista: os bichos do cercado contam", async () => {
	const r = new Rocha().cavar([0, 64, 0], [14, 66, 0]).por("oak_fence", [6, 64, 0]);
	r.bichos = [bicho("vaca", 10.5, 0.5, { especie: "passive", tipo: "cow" })];
	const c = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	assert.equal((await c.entidades(56, ["passive"])).length, 1);
	r.por("oak_planks", [6, 64, 0], [6, 65, 0], [6, 66, 0]);
	const outro = new CorpoJusto(r.corpo(), { percepcao: "justo" });
	assert.equal((await outro.entidades(56, ["passive"])).length, 0);
});

test("repassa o que as fases novas usam: o que veste, usar o item e usar no bicho", async () => {
	const feito: unknown[] = [];
	const corpo = { vestido: async () => ["iron_helmet"], usar: async () => void feito.push("usar"), usarNaEntidade: async (u: string) => { feito.push(u); return true; } } as unknown as Corpo;
	const c = new CorpoJusto(corpo, { percepcao: "justo" });
	assert.deepEqual(await c.vestido(), ["iron_helmet"]);
	await c.usar();
	assert.equal(await c.usarNaEntidade("vaca"), true);
	assert.deepEqual(feito, ["usar", "vaca"]);
});
