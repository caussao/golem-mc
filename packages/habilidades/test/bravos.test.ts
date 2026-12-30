import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Bloco, Entidade, Especie, Estado, Pos } from "@golem/corpo";
import type { Contexto } from "../src/contexto.ts";
import { Reflexos } from "../src/sobreviver.ts";

type Bicho = Pos & { uuid: string; tipo: string; vida: number; especie?: Especie; atrasDaParede?: boolean };

/** Um chão plano, os bichos em volta e o relógio na mão. Cada golpe certeiro tira 7. */
function cena(bichos: Bicho[], bloco: (p: Pos) => string = (p) => (p.y < 64 ? "stone" : "air"), anda?: (p: Pos, e: Pos) => boolean) {
	const e = { x: 0.5, y: 64, z: 0.5, vida: 20, fome: 20, ar: 300, paes: 0 };
	const golpes: string[] = [];
	const idas: Pos[] = [];
	const diario: string[] = [];
	const depois: { em: number; faz: () => void }[] = [];
	const respirar = async (ms = 100) => {
		mock.timers.tick(ms);
		for (const d of depois.filter((x) => x.em <= Date.now())) {
			depois.splice(depois.indexOf(d), 1);
			d.faz();
		}
		return false;
	};
	const corpo = {
		estado: async () => ({ ...e, vidaMaxima: 20, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: 0 }) as Estado,
		inventario: async () => [{ espaco: 0, item: "iron_sword", quantidade: 1 }, ...(e.paes > 0 ? [{ espaco: 1, item: "bread", quantidade: e.paes }] : [])],
		segurarUso: async (ligado: boolean) => { if (ligado && e.paes > 0) { e.paes--; e.fome = Math.min(20, e.fome + 5); } },
		navegacao: async () => ({ ativa: false, estado: "", restante: 0, distancia: 0, movimento: "" }),
		selecionar: async () => {}, parar: async () => {}, fechar: async () => {}, olhar: async () => {}, teclas: async () => {},
		ir: async (p: Pos) => { idas.push(p); return anda?.(p, e) ?? true; },
		atacar: async (uuid: string) => {
			golpes.push(uuid);
			const b = bichos.find((x) => x.uuid === uuid);
			if (b && !b.atrasDaParede) b.vida -= 7;
			return b !== undefined;
		},
		entidades: async (raio: number, especies: readonly Especie[] = []) => bichos.filter((b) => b.vida > 0).map((b): Entidade => ({ ...b, especie: b.especie ?? "hostile", distancia: Math.hypot(b.x - e.x, b.y - e.y, b.z - e.z) }))
			.filter((b) => b.distancia <= raio && (especies.length === 0 || especies.includes(b.especie))).sort((a, b) => a.distancia - b.distancia),
		blocos: async (ps: readonly Pos[]) => ps.map((p) => {
			const id = bloco(p);
			return { ...p, carregado: true, id, estado: "", ar: id === "air", altura: id === "air" ? 0 : 1, dureza: 1 } satisfies Bloco;
		}),
	};
	const memoria = { guardado: () => undefined, todos: () => [] };
	const ctx = { corpo, memoria, registrar: (t: string) => diario.push(t), respirar } as unknown as Contexto;
	const r = new Reflexos(ctx);
	return { e, bichos, golpes, idas, diario, reflexos: r, respirar, daqui: (ms: number, faz: () => void) => depois.push({ em: Date.now() + ms, faz }), agir: async () => { await respirar(250); return r.agir(); } };
}
const enderman = (uuid: string, x: number): Bicho => ({ uuid, tipo: "enderman", vida: 40, x, y: 64, z: 0.5 });

test.beforeEach(() => mock.timers.enable({ apis: ["Date"], now: 1_000_000 }));
test.afterEach(() => mock.timers.reset());

test("o enderman calmo é deixado em paz", async () => {
	const c = cena([enderman("e", 2)]);
	for (let i = 0; i < 20; i++) assert.equal(await c.agir(), false);
	assert.deepEqual(c.golpes, []);
});

test("quem bateu é revidado, e só ele", async () => {
	for (const tipo of ["enderman", "zombified_piglin"]) {
		const c = cena([{ ...enderman("calmo", 3), tipo: "enderman" }, { ...enderman("bravo", 1.8), tipo }]);
		await c.agir();
		c.e.vida -= 3.8;
		assert.equal(await c.agir(), true, tipo);
		assert.equal(c.bichos[1]!.vida <= 0, true, "lutou até o fim");
		assert.deepEqual([...new Set(c.golpes)], ["bravo"]);
	}
});

test("bateu e se teleportou: continua inimigo quando volta", async () => {
	const c = cena([enderman("e", 1.8)]);
	await c.agir();
	c.e.vida -= 5;
	c.bichos[0]!.x = 12;
	await c.agir();
	assert.deepEqual(c.golpes, []);
	c.bichos[0]!.x = 2;
	assert.equal(await c.agir(), true);
	assert.ok(c.golpes.length > 0);
});

test("o zombified_piglin bravo traz os outros; depois de 30 s sem golpe a briga acaba", async () => {
	const c = cena([{ ...enderman("a", 2), tipo: "zombified_piglin", vida: 7 }, { ...enderman("b", 9), tipo: "zombified_piglin" }]);
	await c.agir();
	c.e.vida -= 3;
	await c.agir();
	assert.deepEqual(c.golpes, ["a"]);
	c.e.vida = 20;
	c.bichos[1]!.x = 12;
	await c.respirar(10_000);
	c.bichos[1]!.x = 2;
	c.bichos[1]!.vida = 7;
	await c.agir();
	assert.deepEqual(c.golpes, ["a", "b"]);

	const d = cena([enderman("e", 1.8)]);
	await d.agir();
	d.e.vida -= 5;
	d.bichos[0]!.x = 12;
	await d.agir();
	await d.respirar(31_000);
	d.bichos[0]!.x = 2;
	for (let i = 0; i < 5; i++) await d.agir();
	assert.deepEqual(d.golpes, []);
});

test("queda, fogo, afogamento, fome e o golpe de outro não provocam o enderman calmo", async () => {
	const fere: [string, (c: ReturnType<typeof cena>) => void, (p: Pos) => string][] = [];
	const chao = (p: Pos) => (p.y < 60 ? "stone" : "air");
	fere.push(["queda", (c) => { c.e.y -= 6; c.e.vida -= 3; for (const b of c.bichos) b.y = c.e.y; }, chao]);
	fere.push(["lava", (c) => { c.e.vida -= 4; }, (p) => (p.x === 1 ? "lava" : chao(p))]);
	fere.push(["fome ou chama", (c) => { c.e.vida -= 1; }, chao]);
	fere.push(["afogamento", (c) => { c.e.ar = 0; c.e.vida -= 2; }, chao]);
	fere.push(["zumbi", (c) => { c.bichos.push({ ...enderman("z", -1), tipo: "zombie", vida: 7 }); c.e.vida -= 3; }, chao]);
	fere.push(["flecha", (c) => { c.bichos.push({ ...enderman("s", -12), tipo: "skeleton" }); c.e.vida -= 3; }, chao]);
	fere.push(["lobo", (c) => { c.bichos.push({ ...enderman("w", -1), tipo: "wolf", especie: "passive" }); c.e.vida -= 3; }, chao]);
	for (const [nome, golpe, mundo] of fere) {
		const c = cena([enderman("e", 2)], mundo);
		await c.agir().catch(() => {});
		golpe(c);
		for (let i = 0; i < 4; i++) {
			await c.agir().catch(() => {});
			c.e.ar = 300;
		}
		assert.ok(!c.golpes.includes("e"), nome);
	}
});

test("sem acertar, desiste do alvo por um tempo; se ele ainda bate, volta a revidar", async () => {
	const c = cena([{ ...enderman("e", 2), atrasDaParede: true }]);
	await c.agir();
	c.e.vida -= 4;
	await c.agir();
	const antes = c.golpes.length;
	await c.agir();
	assert.equal(c.golpes.length, antes, "desistiu");
	c.bichos[0]!.atrasDaParede = false;
	c.e.vida -= 4;
	await c.agir();
	assert.ok(c.golpes.length > antes, "voltou a bater");
});

test("com pouca vida, recua do enderman que bateu", async () => {
	const c = cena([enderman("e", 2)]);
	c.e.vida = 11;
	await c.agir();
	c.e.vida = 6;
	c.daqui(600, () => { c.bichos.length = 0; });
	await c.agir().catch(() => {});
	assert.equal(c.reflexos.recuos, 1);
	assert.match(c.diario.join("; "), /recuando com 6 de vida de enderman/);
});

const bruxa = (x: number): Bicho => ({ uuid: "w", tipo: "witch", vida: 26, x, y: 64, z: 0.5, atrasDaParede: true });

test("bruxa que ele não alcança: sai da mira dela em vez de fingir que ela não existe", async () => {
	// Medido no lugar da morte na semente 909: ela a 3 blocos, inteira, e ele parado de 20 a 6 de vida.
	const c = cena([bruxa(6)]);
	await c.agir();
	assert.ok(c.idas.length < 10 && c.idas.at(-1)!.x < -10, `tentou chegar nela, e depois saiu: ${JSON.stringify(c.idas)}`);
	// Com uma parede no meio ela não o atinge, e ele volta ao que fazia; mas se a vida cai, foi ela.
	const d = cena([bruxa(6)], (p) => (p.y < 64 || p.x === 3 ? "stone" : "air"));
	await d.agir();
	assert.equal(await d.agir(), false);
	assert.deepEqual(d.idas, []);
	d.e.vida -= 3;
	assert.equal(await d.agir(), true);
});

test("a espada alcança o corpo, não os pés", async () => {
	const c = cena([{ ...bruxa(3.55), atrasDaParede: false }]);
	await c.agir();
	assert.deepEqual([...new Set(c.golpes)], ["w"]);
	assert.ok(c.bichos[0]!.vida <= 0);
});

test("com pouca vida, encara a bruxa sozinha e encostada; longe ou acompanhada, foge", async () => {
	const casos: [Bicho[], number][] = [
		[[{ ...bruxa(2.5), atrasDaParede: false }], 0],
		[[{ ...bruxa(7), atrasDaParede: false }], 1],
		[[{ ...bruxa(2.5), atrasDaParede: false }, { ...enderman("z", -2), tipo: "zombie" }], 1],
	];
	for (const [bichos, recuos] of casos) {
		const c = cena(bichos);
		c.e.vida = 7;
		c.daqui(3_000, () => { bichos.length = 0; });
		await c.agir().catch(() => {});
		assert.equal(c.reflexos.recuos, recuos, JSON.stringify(bichos));
		if (recuos === 0) assert.ok(c.golpes.length > 0);
	}
});

test("entre dois inimigos, foge do mais próximo", async () => {
	const c = cena([{ ...enderman("z", 2), tipo: "zombie" }, { ...bruxa(-8) }]);
	c.e.vida = 6;
	c.daqui(3_000, () => { c.bichos.length = 0; });
	await c.agir().catch(() => {});
	assert.ok(c.idas[0]!.x < -10, JSON.stringify(c.idas[0]));
});

test("reage a quem o alcança de longe: a bruxa a dez blocos e a flecha que acertou", async () => {
	// A bruxa que o matou estava a 9,7 blocos, quatro abaixo, e o reflexo só olhava até nove.
	const longe = { ...bruxa(9.3), y: 60 };
	const c = cena([longe], () => "air");
	await c.agir();
	assert.ok(c.idas.length > 0);
	const d = cena([longe], (p) => (p.x === 3 ? "stone" : "air"));
	assert.equal(await d.agir(), false, "com uma parede no meio, segue o trabalho");

	const s = cena([{ ...bruxa(12), tipo: "skeleton" }]);
	assert.equal(await s.agir(), false);
	s.e.vida -= 3;
	assert.equal(await s.agir(), true);
	assert.ok(s.idas.length > 0);
});

test("a bruxa embaixo do barranco: dá a volta e a mata, em vez de ficar na beira tomando poção", async () => {
	const c = cena([{ ...bruxa(5), y: 60, atrasDaParede: false }], () => "air", (p, e) => { Object.assign(e, { x: p.x - 1.5, y: p.y, z: p.z }); return true; });
	await c.agir();
	assert.ok(c.bichos[0]!.vida <= 0, JSON.stringify(c.bichos));
	assert.equal(c.golpes.length, 4);
});

test("sem conseguir se abrigar, foge de onde está agora, e não de onde estava", async () => {
	// Aqui o caminho o levou para o outro lado da bruxa: fugir da posição antiga era correr para ela.
	let vez = 0;
	const c = cena([bruxa(8)], undefined, (_p, e) => { if (vez++ === 0) e.x = 16; return true; });
	c.e.vida = 5;
	c.reflexos.agir().catch(() => {});
	for (let i = 0; i < 400; i++) await new Promise((ok) => setImmediate(ok));
	assert.ok(c.idas.length > 1 && c.idas.slice(1).every((p) => p.x > 16), JSON.stringify(c.idas.map((p) => p.x)));
});

test("a caminhada até a bruxa não conta como tempo sem acertar: chegou, bate", async () => {
	let vez = 0;
	// Ela estava encostada, levou um golpe e caiu do barranco.
	const c = cena([{ ...bruxa(2.2), atrasDaParede: false }], () => "air", (p, e) => {
		mock.timers.tick(1_200);
		Object.assign(e, ++vez < 3 ? { x: e.x + 0.55 } : { x: p.x - 1, y: p.y, z: p.z });
		return true;
	});
	c.daqui(300, () => Object.assign(c.bichos[0]!, { x: 4, y: 60 }));
	await c.agir();
	assert.ok(c.bichos[0]!.vida <= 0, JSON.stringify([c.golpes, c.diario]));
});

const perdas = (c: ReturnType<typeof cena>) => c.diario.filter((d) => d.startsWith("perdi"));
const ficar = async (c: ReturnType<typeof cena>, ms: number) => { for (let i = 0; i < ms / 250; i++) await c.agir().catch(() => {}); };

test("cada perda de vida vai para o diário com a causa provável", async () => {
	const chao = (p: Pos) => (p.y < 60 ? "stone" : "air");
	const casos: [string, (c: ReturnType<typeof cena>) => void, (p: Pos) => string][] = [
		["queda de 6 blocos", (c) => { c.e.y -= 6; c.e.vida -= 3; }, chao],
		["lava", (c) => { c.e.vida -= 4; }, (p) => (p.x === 1 ? "lava" : chao(p))],
		["cacto", (c) => { c.e.vida -= 1; }, (p) => (p.x === 1 ? "cactus" : chao(p))],
		["fome", (c) => { c.e.fome = 0; c.e.vida -= 1; }, chao],
		["afogamento", (c) => { c.e.ar = 0; c.e.vida -= 2; }, chao],
		["zombie", (c) => { c.bichos.push({ ...enderman("z", 1.5), tipo: "zombie", vida: 7 }); c.e.vida -= 3; }, chao],
		["skeleton", (c) => { c.bichos.push({ ...enderman("s", 12), tipo: "skeleton", atrasDaParede: true }); c.e.vida -= 3; }, chao],
		["wolf", (c) => { c.bichos.push({ ...enderman("w", 1), tipo: "wolf", especie: "passive" }); c.e.vida -= 3; }, chao],
		["causa que não vi", (c) => { c.e.vida -= 3; }, chao],
	];
	for (const [causa, golpe, mundo] of casos) {
		const c = cena([], mundo);
		await ficar(c, 1_000);
		golpe(c);
		await ficar(c, 8_000);
		assert.equal(perdas(c).length, 1, `${causa}: ${c.diario.join(" | ")}`);
		assert.match(perdas(c)[0]!, new RegExp(`^perdi \\d+ de vida \\(20 → \\d+\\): ${causa}$`));
	}
});

test("encostado no fogo ou no cacto, sai dali em vez de ficar até morrer", async () => {
	for (const [bloco, onde] of [["fire", 0], ["cactus", 1]] as const) {
		const c = cena([], (p) => (p.y < 64 ? "stone" : p.y === 64 && p.x === onde && p.z === 0 ? bloco : "air"), (p, e) => { Object.assign(e, { x: p.x, z: p.z }); return true; });
		for (let i = 0; i < 40; i++) {
			if (Math.abs(Math.floor(c.e.x) - onde) + Math.abs(Math.floor(c.e.z)) <= (bloco === "fire" ? 0 : 1)) c.e.vida -= 0.5;
			await c.agir();
		}
		assert.ok(c.e.vida >= 18, `${bloco}: vida ${c.e.vida}, ${c.diario.join(" | ")}`);
		assert.equal(c.idas.length, 1, "vai uma vez só");
	}
});

test("perder vida aos poucos sai em poucas linhas, e ganhar não sai em nenhuma", async () => {
	const c = cena([], (p) => (p.y < 64 ? "stone" : "air"));
	c.e.fome = 0;
	await c.agir();
	for (let i = 0; i < 12; i++) {
		c.e.vida -= 1;
		await ficar(c, 4_000);
	}
	await ficar(c, 8_000);
	assert.ok(perdas(c).length <= 2, perdas(c).join(" | "));
	assert.equal(perdas(c).reduce((s, d) => s + Number(/perdi (\d+)/.exec(d)![1]), 0), 12);
	const antes = perdas(c).length;
	for (; c.e.vida < 20; c.e.vida++) await ficar(c, 1_000);
	await ficar(c, 8_000);
	assert.equal(perdas(c).length, antes);
});

test("quase sem vida e com pão, para no meio do que faz até se recuperar", async () => {
	const c = cena([]);
	Object.assign(c.e, { vida: 5, fome: 16, paes: 3 });
	for (let s = 1; s <= 60; s++) c.daqui(s * 4_000, () => { if (c.e.fome >= 18 && c.e.vida < 20) c.e.vida++; });
	for (let i = 0; i < 4 && c.e.vida < 14; i++) await c.agir();
	assert.ok(c.e.vida >= 14, `vida ${c.e.vida}: ${c.diario.join(" | ")}`);
	assert.ok(c.diario.some((d) => d.startsWith("recuperado")));
	assert.equal(await c.agir(), false, "segue o que fazia");
});

test("a perda sai no diário antes de ele se fechar para se curar", async () => {
	const c = cena([]);
	Object.assign(c.e, { vida: 20, fome: 16, paes: 3 });
	await c.agir();
	c.e.vida = 5;
	for (let s = 1; s <= 60; s++) c.daqui(s * 4_000, () => { if (c.e.fome >= 18 && c.e.vida < 20) c.e.vida++; });
	for (let i = 0; i < 4 && c.e.vida < 14; i++) await c.agir();
	const [perda, descanso] = ["perdi 15", "só 5 de vida"].map((t) => c.diario.findIndex((d) => d.startsWith(t)));
	assert.ok(perda! >= 0 && perda! < descanso!, c.diario.join(" | "));
});

test("sem nada para comer, não fica parado esperando uma cura que não vem", async () => {
	const c = cena([]);
	Object.assign(c.e, { vida: 5, fome: 10 });
	const inicio = Date.now();
	for (let i = 0; i < 40; i++) assert.equal(await c.agir(), false);
	assert.ok(Date.now() - inicio < 15_000);
	for (let i = 0; i < 100; i++) await c.agir();
	assert.equal(c.diario.filter((d) => d.includes("nada para comer")).length, 1);
	// Achou bagas no caminho e encheu a fome: agora, sim, para e se cura.
	c.e.fome = 20;
	for (let s = 1; s <= 30; s++) c.daqui(10_000 + s * 4_000, () => { c.e.vida++; });
	for (let i = 0; i < 60 && c.e.vida < 14; i++) await c.agir();
	assert.ok(c.diario.some((d) => d.startsWith("recuperado")), c.diario.join(" | "));
});

test("a cura que não anda tem fim: solta a tarefa e só tenta de novo depois", async () => {
	const c = cena([]);
	Object.assign(c.e, { vida: 5, fome: 20 });
	const inicio = Date.now();
	assert.equal(await c.agir(), true);
	assert.ok(Date.now() - inicio < 90_000, `${Date.now() - inicio} ms`);
	for (let i = 0; i < 20; i++) assert.equal(await c.agir(), false);
});
