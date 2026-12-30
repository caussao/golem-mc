import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Bloco, Entidade, Especie, Estado, Pos } from "@golem/corpo";
import { Perdas, pediuParaMorrer } from "../src/bravos.ts";
import { type Contexto, serve } from "../src/contexto.ts";
import { abrigar, comer, Reflexos, voltaAoPerigo } from "../src/sobreviver.ts";
import { esperandoFechado, fechadoNoChao } from "../src/subsolo.ts";
import { acabarPorDentro } from "../src/refugio.ts";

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
		vestido: async () => [],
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
	const lugares: Record<string, unknown>[] = [];
	const memoria = { guardado: () => undefined, todos: () => lugares, lembrar: (l: Record<string, unknown>) => { lugares.push({ ...l, vistoUltimo: Date.now() }); } };
	const ctx = { corpo, memoria, evitar: new Map<string, number>(), registrar: (t: string) => diario.push(t), respirar } as unknown as Contexto;
	const r = new Reflexos(ctx, { noiteNaTerra: () => equipe.tem });
	const equipe = { tem: false };
	return { equipe, e, bichos, golpes, idas, diario, corpo, ctx, reflexos: r, respirar, daqui: (ms: number, faz: () => void) => depois.push({ em: Date.now() + ms, faz }), agir: async () => { await respirar(250); return r.agir(); } };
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

test("o próprio /kill não é posto na conta do esqueleto que estava por perto", async () => {
	for (const pediu of [true, false]) {
		const c = cena([], (p) => (p.y < 60 ? "stone" : "air"));
		c.bichos.push({ ...enderman("s", 12), tipo: "skeleton", atrasDaParede: true });
		await ficar(c, 1_000);
		if (pediu) pediuParaMorrer(c.ctx.memoria);
		c.e.vida = 0;
		await ficar(c, 8_000);
		assert.equal(perdas(c).length, pediu ? 0 : 1, c.diario.join(" | "));
		assert.equal(c.diario.filter((l) => l.startsWith("morri pelo meu /kill")).length, pediu ? 1 : 0);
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

test("cascalho caiu na cabeça dele enquanto fabricava: abre até parar de cair", async () => {
	// O de cima leva um instante para cair no lugar do que saiu.
	let pilha = 3, caiu = 0;
	const c = cena([], (p) => (p.y === 65 && Date.now() < caiu ? "air" : p.y < 64 || (p.x === 0 && p.z === 0 && p.y >= 65 && p.y < 65 + pilha) ? (p.y < 64 ? "stone" : "gravel") : "air"));
	const abertos: string[] = [];
	Object.assign(c.corpo, { quebrar: async (p: Pos) => { abertos.push(`${p.x},${p.y},${p.z}`); pilha--; caiu = Date.now() + 200; }, pararDeQuebrar: async () => {} });
	c.corpo.inventario = async () => [];
	await c.agir();
	assert.deepEqual(abertos, [], "sem perder vida não é com ele");
	c.e.vida -= 1;
	assert.equal(await c.agir(), true, c.diario.join(" | "));
	assert.deepEqual(abertos, ["0,65,0", "0,65,0", "0,65,0"]);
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

/** A mesma cena, mas em que ele cava, põe blocos e anda de verdade. */
function cenaViva(bichos: Bicho[], aberto: (p: Pos) => boolean, itens: Record<string, number>) {
	const mudou = new Map<string, string>();
	const k = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
	const id = (p: Pos) => mudou.get(k(p)) ?? (aberto(p) ? "air" : "dirt");
	const c = cena(bichos, id);
	const postos: Pos[] = [];
	const cavados: Pos[] = [];
	let hora = 18_000;
	const cai = () => { while (id({ ...c.e, y: c.e.y - 1 }) === "air" && c.e.y > 0) c.e.y--; };
	const { blocos } = c.corpo;
	Object.assign(c.corpo, {
		blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => ({ ...b, dureza: 0.5, soltaItem: true })),
		inventario: async () => Object.entries(itens).filter(([, n]) => n > 0).map(([item, quantidade], espaco) => ({ item, quantidade, espaco })),
		hora: async () => hora, pararDeQuebrar: async () => {}, falar: async () => {}, trocar: async () => {}, varrer: async () => ({ pontos: [], achados: [], pedacos: [] }),
		colocar: async (p: Pos, item: string) => {
			if (id(p) !== "air") return { aceito: false, motivo: "CANNOT_PLACE" };
			mudou.set(k(p), item);
			itens[item]!--;
			postos.push(p);
			return { aceito: true };
		},
		quebrar: async (p: Pos) => { mudou.set(k(p), "air"); cavados.push(p); cai(); },
		ir: async (p: Pos) => { c.idas.push(p); if (id(p) === "air") Object.assign(c.e, { x: p.x, z: p.z }); return true; },
	});
	Object.assign(c.ctx.memoria, { guardar: (nome: string, v: unknown) => { guardados.set(nome, v); }, guardado: (nome: string) => guardados.get(nome) });
	const guardados = new Map<string, unknown>();
	return { ...c, postos, cavados, id, hora: (h: number) => { hora = h; } };
}
const tunel = (p: Pos) => p.z >= 0 && p.z < 1 && p.x >= 0 && p.x < 7 && (Math.floor(p.y) === 64 || Math.floor(p.y) === 65);
const bicho = (tipo: string, x: number, z = 0.5, vida = 20): Bicho => ({ uuid: `${tipo}${x},${z}`, tipo, vida, x, y: 64, z });

test("creeper num túnel sem saída: fecha o túnel e bate pela fresta, em vez de tentar correr", async () => {
	const c = cenaViva([bicho("creeper", 4.5)], tunel, { stone_pickaxe: 1, cobblestone: 8 });
	await c.agir();
	assert.ok(c.postos.length > 0, c.diario.join("; "));
	assert.deepEqual(c.idas, []);
});

test("creeper do outro lado da parede: para de cavar até ele se afastar", async () => {
	const c = cenaViva([bicho("creeper", 3.5)], (p) => tunel(p) && Math.floor(p.x) !== 1, { stone_pickaxe: 1, cobblestone: 8 });
	c.daqui(2_000, () => { c.bichos[0]!.x = 12; });
	assert.equal(await c.agir(), true);
	assert.match(c.diario.join("; "), /paro de cavar/);
	assert.deepEqual([c.postos, c.cavados, c.idas], [[], [], []]);
});

const cova = (p: Pos) => Math.floor(p.x) === 0 && Math.floor(p.z) === 0 && Math.floor(p.y) >= 64 && Math.floor(p.y) <= 65;
test("fechado, ferido e sem comida, com vários lá fora: não abre a porta nem cava: espera quieto até irem embora", async () => {
	const c = cenaViva([bicho("zombie", 2.5), bicho("zombie", 0.5, 3.5), bicho("skeleton", 5.5)].map((b) => ({ ...b, y: 67 })), (p) => cova(p) || p.y >= 67, { stone_pickaxe: 1, cobblestone: 20 });
	Object.assign(c.e, { vida: 6, fome: 10 });
	c.daqui(60_000, () => { c.bichos.length = 0; c.hora(1_000); });
	const comeco = Date.now();
	await c.agir();
	assert.doesNotMatch(c.diario.join("; "), /enfrent/);
	assert.ok(Date.now() - comeco >= 60_000, `saiu depois de ${Date.now() - comeco} ms`);
	assert.deepEqual(c.cavados, []);
});

test("fechado e sem comida, contra um só e com arma: sai e enfrenta", async () => {
	const c = cenaViva([{ ...bicho("zombie", 2.5), y: 67 }], (p) => cova(p) || p.y >= 67, { iron_sword: 1, cobblestone: 20 });
	Object.assign(c.e, { vida: 8, fome: 10 });
	await c.agir();
	assert.match(c.diario.join("; "), /só há um zombie/);
});

test("três zumbis e sem armadura: sai com a vida cheia, e não com seis", async () => {
	const c = cena([bicho("zombie", 3.5), bicho("zombie", 4.5, 2.5), bicho("zombie", 5.5, -2.5)]);
	Object.assign(c.corpo, { inventario: async () => [{ espaco: 0, item: "stone_axe", quantidade: 1 }] });
	c.daqui(3_000, () => { c.bichos.length = 0; });
	await c.agir();
	assert.deepEqual(c.golpes, []);
	assert.match(c.diario.join("; "), /recuando com 20/);
	// Um só, ele enfrenta.
	const d = cena([bicho("zombie", 2.5)]);
	await d.agir();
	assert.ok(d.golpes.length > 0);
});

test("com o corpo no lugar da parede, não insiste no bloco que o jogo recusa", async () => {
	// Na beira de dois blocos, com o chão duro demais para se enterrar.
	const c = cenaViva([], (p) => p.y >= 64, { cobblestone: 30 });
	Object.assign(c.corpo, { blocos: async (ps: readonly Pos[]) => ps.map((p) => ({ ...p, carregado: true, id: c.id(p), estado: "", ar: c.id(p) === "air", altura: c.id(p) === "air" ? 0 : 1, dureza: 50 })) });
	c.e.x = 0.95;
	const recusados: Pos[] = [];
	const { colocar } = c.corpo as unknown as { colocar: (p: Pos, i: string) => Promise<unknown> };
	Object.assign(c.corpo, { colocar: async (p: Pos, item: string) => {
		if (Math.floor(p.x) === 1 && Math.floor(p.z) === 0 && p.y < 66) { recusados.push(p); return { aceito: false, motivo: "CANNOT_PLACE" }; }
		return colocar(p, item);
	} });
	await assert.rejects(abrigar(c.ctx));
	assert.deepEqual(recusados, []);
});

test("morreu com eles ainda lá: por uns minutos procura o material em outro pedaço do mapa", async () => {
	const c = cena([bicho("skeleton", 5.5)]);
	c.e.vida = 0;
	await assert.rejects(c.agir());
	assert.ok((c.ctx.evitar.get("molhado:0,0") ?? 0) > Date.now());
	assert.ok(voltaAoPerigo({ ...c.ctx, memoria: { guardado: () => Date.now() - 15 * 60_000 } } as unknown as Contexto, { x: 20, y: 64, z: 0 }, "overworld"));
	assert.equal(voltaAoPerigo(c.ctx, { x: 200, y: 64, z: 0 }, "overworld"), false);
});

test("viajando sem arma, dá a volta em quem está na frente em vez de parar para brigar", async () => {
	const c = cena([bicho("zombie", 6.5), bicho("zombie", 7.5, 2.5)]);
	Object.assign(c.corpo, { inventario: async () => [], navegacao: async () => ({ ativa: true, estado: "", restante: 0, distancia: 60, movimento: "walk" }) });
	await c.agir();
	c.e.x += 1.2;
	await c.agir();
	assert.deepEqual(c.golpes, []);
	assert.ok(c.idas.length > 0);
	assert.ok(c.idas.every((p) => Math.abs(p.z - 0.5) > 4 || p.x < c.e.x), JSON.stringify(c.idas));
});

test("em cima da coluna e sem comida, não desce no meio deles", async () => {
	// Pedra dura no chão: não dá para se enterrar, e com dois colados não dá para erguer parede.
	const c = cenaViva([bicho("zombie", 2.5), bicho("zombie", 0.5, 2.5), bicho("zombie", -1.5)], (p) => p.y >= 64, { cobblestone: 30 });
	Object.assign(c.e, { vida: 6, fome: 10 });
	Object.assign(c.corpo, { ir: async (p: Pos, o: { empilhar?: boolean }) => {
		if (o.empilhar) c.e.y = 67;
		return o.empilhar ?? false;
	} });
	c.daqui(40_000, () => { c.bichos.length = 0; });
	const comeco = Date.now();
	await c.agir();
	assert.equal(c.e.y, 67);
	assert.ok(Date.now() - comeco >= 40_000, `desceu depois de ${Date.now() - comeco} ms`);
});

test("um deles caiu no buraco do abrigo: luta, porque ali dentro não há para onde ir", async () => {
	const c = cenaViva([bicho("skeleton", 0.9)], cova, { iron_sword: 1, cobblestone: 20 });
	Object.assign(c.e, { vida: 5, fome: 10 });
	await c.agir();
	assert.ok(c.golpes.length > 0, c.diario.join("; "));
});

test("arqueiro quase morto e ao alcance da mão: acaba com ele mesmo com pouca vida", async () => {
	const c = cena([bicho("skeleton", 2.5, 0.5, 10)]);
	c.e.vida = 7;
	await c.agir();
	assert.ok(c.golpes.length > 0);
	assert.deepEqual(c.idas, [], "não deu as costas a ele");
});

test("fechado por minutos, nunca fica 100 s sem se mexer nem juntar nada: a vigia o mandaria sair", async () => {
	for (const mole of [true, false]) {
		const c = cenaViva([bicho("zombie", 2.5), bicho("zombie", 0.5, 3.5)].map((b) => ({ ...b, y: 67 })), (p) => cova(p) || p.y >= 67, { cobblestone: 20 });
		const { blocos } = c.corpo;
		// Sem picareta, a pedra dos lados não vale a pena.
		if (!mole) Object.assign(c.corpo, { blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => ({ ...b, dureza: 1.5, soltaItem: false })) });
		Object.assign(c.e, { vida: 6, fome: 10 });
		c.daqui(150_000, () => { c.bichos.length = 0; });
		let ultima = Date.now();
		let maior = 0;
		const { quebrar } = c.corpo as unknown as { quebrar: (p: Pos) => Promise<void> };
		Object.assign(c.corpo, { quebrar: async (p: Pos) => { maior = Math.max(maior, Date.now() - ultima); ultima = Date.now(); return quebrar(p); } });
		await c.agir();
		assert.ok(Date.now() - 1_000_000 > 150_000 * (mole ? 1 : 2), "ficou até irem embora");
		assert.ok(maior < 60_000, `${maior} ms parado, mole ${mole}`);
	}
});

test("fugindo e preso num tronco, tenta logo outro lado em vez de esperar apanhando", async () => {
	const c = cena([bicho("zombie", 3.5)]);
	c.e.vida = 6;
	const quando: number[] = [];
	Object.assign(c.corpo, { navegacao: async () => ({ ativa: true, estado: "", restante: 0, distancia: 20, movimento: "walk" }), ir: async (p: Pos) => { c.idas.push(p); quando.push(Date.now()); return true; } });
	c.daqui(4_000, () => { c.bichos.length = 0; });
	await c.agir().catch(() => {});
	assert.ok(quando[1]! - quando[0]! < 1_500, `${quando[1]! - quando[0]!} ms parado`);
	assert.ok(Math.hypot(c.idas[1]!.x - c.idas[0]!.x, c.idas[1]!.z - c.idas[0]!.z) > 5, "outro rumo");
});

/** Meia-noite, em equipe e sem armadura, num campo de terra sobre pedra. */
function noite(bichos: Bicho[], itens: Record<string, number>, aberto: (p: Pos) => boolean = (p) => p.y >= 64) {
	const c = cenaViva(bichos, aberto, itens);
	const { blocos, quebrar } = c.corpo as unknown as { blocos: (ps: readonly Pos[]) => Promise<Bloco[]>; quebrar: (p: Pos) => Promise<void> };
	const pedra = (p: Pos) => p.y < 60;
	Object.assign(c.corpo, {
		blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => (pedra(b) && b.id === "dirt" ? { ...b, id: "stone", dureza: 1.5, soltaItem: (itens.stone_pickaxe ?? 0) > 0 } : b)),
		quebrar: async (p: Pos) => {
			const vem = pedra(p) ? ((itens.stone_pickaxe ?? 0) > 0 ? "cobblestone" : undefined) : "dirt";
			await quebrar(p);
			if (vem) itens[vem] = (itens[vem] ?? 0) + 1;
		},
	});
	c.equipe.tem = true;
	return { ...c, itens, amanhece: (ms: number) => c.daqui(ms, () => { (c.ctx.memoria as unknown as { guardar: (n: string, v: number) => void }).guardar("amanheceu", Date.now()); }) };
}

test("em equipe, à noite e sem armadura, entra no chão, fecha a boca e trabalha por dentro até clarear", async () => {
	for (const picareta of [true, false]) {
		const c = noite([bicho("skeleton", 18), bicho("zombie", -15)], picareta ? { stone_pickaxe: 1 } : {});
		c.amanhece(5 * 60_000);
		// É o que o chefe lê para não o dar por parado: vale também com o túnel aberto em volta dele.
		const fechado: Promise<boolean>[] = [fechadoNoChao(c.ctx as unknown as Contexto, await c.ctx.corpo.estado())];
		for (const m of [2, 3, 4]) c.daqui(m * 60_000, () => { fechado.push(c.ctx.corpo.estado().then((e) => fechadoNoChao(c.ctx as unknown as Contexto, e))); });
		assert.equal(await c.agir(), true);
		assert.deepEqual(await Promise.all(fechado), [false, true, true, true]);
		assert.ok(Date.now() - 1_000_000 >= 5 * 60_000, `saiu cedo: ${c.diario.join("; ")}`);
		assert.ok((c.itens[picareta ? "cobblestone" : "dirt"] ?? 0) > (picareta ? 60 : 8), JSON.stringify(c.itens));
		// Nada do que ele abriu ficou à vista do céu, e ele continua fechado.
		assert.ok(c.cavados.every((p) => c.id({ ...p, y: 63 }) !== "air" || p.y < 63), "boca aberta");
		assert.ok(c.e.y < 63);
		assert.equal(c.e.vida, 20);
	}
});

test("o túnel da noite não abre para uma caverna, nem para a água, nem para a obra da vila", async () => {
	const caverna = (p: Pos) => p.y >= 64 || (Math.floor(p.x) === 5 && p.y >= 50 && p.y < 62);
	const c = noite([], { stone_pickaxe: 1 }, caverna);
	Object.assign(c.ctx, { equipe: { terras: [{ dimensao: "overworld", min: { x: -9, y: 0, z: -9 }, max: { x: -4, y: 100, z: 9 } }] } });
	c.amanhece(4 * 60_000);
	await c.agir();
	assert.ok(c.cavados.length > 40, String(c.cavados.length));
	assert.ok(c.cavados.every((p) => ![[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]].some(([x, y, z]) => p.y < 62 && caverna({ x: p.x + x!, y: p.y + y!, z: p.z + z! })) && !(p.x >= -10 && p.x <= -3 && p.z >= -10 && p.z <= 10 && p.y >= 58)), "encostou na caverna ou no lote da vila");
});

/** O maior tempo sem abrir nem pôr bloco. */
function semMexer(c: ReturnType<typeof noite>): () => number {
	let ultima = Date.now(), maior = 0;
	for (const nome of ["quebrar", "colocar"] as const) {
		const antes = (c.corpo as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[nome]!;
		Object.assign(c.corpo, { [nome]: async (...a: unknown[]) => { maior = Math.max(maior, Date.now() - ultima); ultima = Date.now(); return antes(...a); } });
	}
	return () => Math.max(maior, Date.now() - ultima);
}

test("entre os lotes da vila, com a obra em cima e um barranco de um lado: desce e cava por baixo, em vez de passar a noite parado", async () => {
	const barranco = (p: Pos) => p.y >= 64 || (p.x >= 3 && p.y >= 40);
	const c = noite([], { stone_pickaxe: 1 }, barranco);
	const lote = (x0: number, z0: number, x1: number, z1: number) => ({ dimensao: "overworld", min: { x: x0, y: -64, z: z0 }, max: { x: x1, y: 320, z: z1 } });
	const lotes = [lote(2, -9, 12, 9), lote(-20, -9, -2, 9), lote(-20, 2, 12, 20), lote(-20, -20, 12, -2)];
	Object.assign(c.ctx, { equipe: { terras: lotes } });
	c.ctx.memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: -20, y: 63, z: 2 }, max: { x: 12, y: 70, z: 20 } }]);
	const parado = semMexer(c);
	c.amanhece(5 * 60_000);
	assert.equal(await c.agir(), true);
	assert.ok(parado() <= 30_000, `${parado()} ms parado: ${c.diario.join("; ")}`);
	assert.ok((c.itens.cobblestone ?? 0) > 60, JSON.stringify(c.itens));
	assert.ok(c.cavados.every((p) => p.y < 58 || (p.x === 0 && p.z === 0)), "perto do chão, o lote dos outros fica como está");
	assert.ok(c.diario.some((l) => /^fechado no chão em .*mais \d+ cobblestone/.test(l)), "conta o que faz lá embaixo");
});

test("com um vão atrás da parede de todos os lados, cava e tapa o furo; nada fica aberto", async () => {
	// Um muro de pedra de dois blocos entre dois barrancos, e uma tampa nas costas dele.
	const muro = (p: Pos) => p.y >= 64 || (!(p.z >= 0 && p.z < 2) && !(Math.floor(p.z) === -1 && Math.floor(p.x) === 0));
	const c = noite([], { stone_pickaxe: 1, cobblestone: 40 }, muro);
	Object.assign(c.e, { x: 0.5, y: 50, z: 0.5 });
	const { id } = c;
	const { blocos } = c.corpo;
	// Já está dentro do muro, na célula em que se fechou.
	const dentro = new Set(["0,50,0", "0,51,0"]);
	Object.assign(c.corpo, { blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => (dentro.has(`${b.x},${b.y},${b.z}`) ? { ...b, id: "air", ar: true, altura: 0 } : b)) });
	const parado = semMexer(c);
	c.amanhece(2 * 60_000);
	assert.equal(await c.agir(), true);
	assert.ok(c.cavados.length > 20 && parado() <= 30_000, `${c.cavados.length} cavados, ${parado()} ms parado: ${c.diario.join("; ")}`);
	const aberto = new Set(c.cavados.filter((p) => id(p) === "air").map((p) => `${p.x},${p.y},${p.z}`).concat([...dentro]));
	assert.ok(c.cavados.filter((p) => id(p) === "air").every((p) => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].every(([x, y, z]) => { const v = { x: p.x + x!, y: p.y + y!, z: p.z + z! }; return id(v) !== "air" || aberto.has(`${v.x},${v.y},${v.z}`); })), "ficou um furo");
});

test("de dia, com armadura, sem equipe ou com a cama ao lado, a noite não o tira do serviço", async () => {
	const casos: Record<string, (c: ReturnType<typeof noite>) => void> = {
		dia: (c) => c.hora(6_000),
		armadura: (c) => { Object.assign(c.corpo, { vestido: async () => ["helmet", "chestplate", "leggings", "boots"].map((x) => `iron_${x}`) }); },
		sozinho: (c) => { c.equipe.tem = false; },
		cama: (c) => { c.hora(12_700); c.ctx.memoria.guardar("cama", { x: 9, y: 64, z: 0 }); },
	};
	for (const [nome, arrumar] of Object.entries(casos)) {
		const c = noite([], { stone_pickaxe: 1 });
		arrumar(c);
		assert.equal(await c.agir(), false, nome);
		assert.deepEqual(c.cavados, [], nome);
	}
});

test("cama ao lado, mas falta a de um colega: a noite não vai acabar em segundos, e ele entra logo no chão", async () => {
	const c = noite([], { stone_pickaxe: 1 });
	c.hora(12_700);
	c.ctx.memoria.guardar("cama", { x: 9, y: 64, z: 0 });
	const tem = new Set<string>(["Ana"]);
	Object.assign(c.ctx.memoria, { naCelula: (_: string, __: string, nome: string) => (tem.has(nome) ? [{ chave: "camas", dados: { conta: '{"camas":1,"las":{}}' } }] : []) });
	Object.assign(c.ctx, { equipe: { nome: "Ana", terras: [], colegas: () => [{ nome: "Bia" }], alheias: () => new Map(), pegar: () => true, soltar() {} } });
	c.amanhece(60_000);
	assert.equal(await c.agir(), true);
	assert.ok(c.cavados.length > 0, c.diario.join("; "));
});

test("com um zumbi já em cima não começa a cavar; recém-renascido, não cava onde renasce", async () => {
	const c = noite([bicho("zombie", 5)], { stone_pickaxe: 1 });
	await c.agir().catch(() => {});
	assert.ok(!c.diario.join().includes("entro no chão") || c.cavados.length === 0, c.diario.join("; "));
	const r = noite([bicho("zombie", 22)], {});
	r.e.vida = 0;
	await assert.rejects(r.agir());
	r.e.vida = 20;
	r.amanhece(60_000);
	assert.equal(await r.agir(), true);
	assert.match(r.diario.join("; "), /fechado em/);
	assert.ok(r.cavados.slice(0, 2).every((p) => Math.hypot(p.x, p.z) >= 3.5), "não onde renasce: o próximo a renascer cairia no buraco");
});

test("ao pé de um degrau cava só dois blocos: a tampa se apoia nele", async () => {
	const c = noite([], {}, (p) => p.y >= 65 || (p.y >= 64 && p.x < 3));
	c.amanhece(60_000);
	assert.equal(await c.agir(), true);
	assert.deepEqual(c.cavados.slice(0, 2).map((p) => [p.x, p.y]), [[2, 63], [2, 62]], c.diario.join("; "));
	assert.deepEqual([c.postos[0]!.x, c.postos[0]!.y], [2, 64]);
});

/** Um vão fechado de três células de comprimento, bem abaixo da terra. */
const sobraDeTunel = (p: Pos) => p.y >= 64 || (Math.floor(p.z) === 0 && Math.floor(p.x) >= 0 && Math.floor(p.x) <= 2 && (Math.floor(p.y) === 50 || Math.floor(p.y) === 51));

test("uma ordem nova no meio do golpe deixou uma célula a mais aberta: ele continua fechado e trabalhando, não sobe", async () => {
	const c = noite([], { stone_pickaxe: 1 }, sobraDeTunel);
	Object.assign(c.e, { x: 0.5, y: 50, z: 0.5 });
	c.amanhece(60_000);
	assert.equal(await c.agir(), true);
	assert.ok(Date.now() - 1_000_000 >= 60_000, `saiu cedo: ${c.diario.join("; ")}`);
	assert.ok(c.cavados.length > 10 && c.cavados.every((p) => p.y < 60), JSON.stringify(c.cavados.slice(0, 5)));
});

test("fechado com pouca vida e sem comida: não cava mais nada, espera quieto, e a vigia sabe que não está preso", async () => {
	const c = noite([bicho("skeleton", 12)], { stone_pickaxe: 1, cobblestone: 20 }, sobraDeTunel);
	Object.assign(c.e, { x: 0.5, y: 50, z: 0.5, vida: 4, fome: 8 });
	c.amanhece(5 * 60_000);
	let sabia = false;
	c.daqui(150_000, () => { sabia = esperandoFechado(c.ctx); });
	await c.agir();
	assert.ok(sabia, c.diario.join("; "));
	assert.ok(Date.now() - 1_000_000 >= 5 * 60_000, `saiu cedo: ${c.diario.join("; ")}`);
	assert.deepEqual(c.cavados, []);
	assert.equal(esperandoFechado(c.ctx), false);
});

test("o túnel da noite não abre célula encostada em lava", async () => {
	const c = noite([], { stone_pickaxe: 1 });
	const { blocos } = c.corpo;
	const lava = (p: Pos) => p.y < 62 && Math.floor(p.x) === 4;
	Object.assign(c.corpo, { blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => (lava(b) ? { ...b, id: "lava", altura: 0, ar: false, dureza: 100 } : b)) });
	c.amanhece(4 * 60_000);
	await c.agir();
	assert.ok(c.cavados.length > 40, String(c.cavados.length));
	assert.ok(c.cavados.every((p) => p.y >= 62 || Math.abs(p.x - 4) > 1), JSON.stringify(c.cavados.filter((p) => Math.abs(p.x - 4) <= 1)));
});

/** Um chão com uma árvore a seis blocos, e os troncos que ele corta entram na mochila. */
function anoitecerComArvore(bichos: Bicho[], itens: Record<string, number>) {
	const ehTronco = (p: Pos) => Math.floor(p.x) === 6 && Math.floor(p.z) === 0 && p.y >= 64 && p.y < 69;
	const c = noite(bichos, itens, (p) => p.y >= 64);
	const cortados = new Set<number>();
	const { blocos, quebrar } = c.corpo as unknown as { blocos: (ps: readonly Pos[]) => Promise<Bloco[]>; quebrar: (p: Pos) => Promise<void> };
	const tem = (p: Pos) => ehTronco(p) && !cortados.has(Math.floor(p.y));
	Object.assign(c.corpo, {
		blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => (tem(b) ? { ...b, id: "oak_log", ar: false, altura: 1, dureza: 2 } : ehTronco({ ...b, y: b.y - 2 }) && b.y >= 69 ? { ...b, id: "oak_leaves", ar: false, altura: 1, dureza: 0.2 } : b)),
		varrer: async (_: number, quais: readonly string[] = []) => ({ pontos: [], pedacos: [], achados: quais.includes("oak_log") ? [64, 65, 66, 67, 68].map((y) => ({ x: 6, y, z: 0, id: "oak_log" })).filter(tem) : [] }),
		quebrar: async (p: Pos) => {
			if (!tem(p)) return quebrar(p);
			cortados.add(Math.floor(p.y));
			itens.oak_log = (itens.oak_log ?? 0) + 1;
		},
	});
	Object.assign(c.ctx, { jogo: { receitas: [], receitasDe: () => [], classeDe: () => undefined } });
	c.amanhece(3_000);
	return { ...c, cortados };
}

test("escureceu e não tem com que fazer picareta: corta antes a árvore ao lado; com bicho por perto, entra logo no chão", async () => {
	const so = anoitecerComArvore([], { crafting_table: 1, oak_log: 1, dirt: 64 });
	await so.agir();
	assert.equal(so.itens.oak_log, 2, so.diario.join("; "));
	assert.ok(so.diario.findIndex((l) => /corto antes/.test(l)) < so.diario.findIndex((l) => /entro no chão/.test(l)));
	const perto = anoitecerComArvore([{ ...bicho("zombie", -14.5) }], { crafting_table: 1, oak_log: 1, dirt: 64 });
	await perto.agir();
	assert.equal(perto.cortados.size, 0, "zumbi a quinze blocos");
	const equipado = anoitecerComArvore([], { stone_pickaxe: 1, dirt: 64 });
	await equipado.agir();
	assert.equal(equipado.cortados.size, 0, "já tem picareta");
});

test("aparece um zumbi no meio do corte: larga a madeira", async () => {
	const c = anoitecerComArvore([], { crafting_table: 1, dirt: 64 });
	const { ir } = c.corpo as unknown as { ir: (p: Pos) => Promise<boolean> };
	Object.assign(c.corpo, { ir: async (p: Pos) => { if (p.x > 5) c.bichos.push(bicho("zombie", 18)); return ir(p); } });
	await c.agir().catch(() => {});
	assert.ok(c.cortados.size < 3, `cortou ${c.cortados.size}`);
});

test("carne crua: de sobra, come a partir de fome 6; com pouca, espera a fornalha até fome 2; e o frango cru, nunca", async () => {
	const come = async (itens: Record<string, number>, fome: number) => {
		const c = cenaViva([], () => false, itens);
		let mao = "";
		c.e.fome = fome;
		const nomes = Object.keys(itens);
		Object.assign(c.corpo, { selecionar: async (s: number) => { mao = nomes[s] ?? ""; }, segurarUso: async (ligado: boolean) => { if (ligado) c.e.fome += 3; } });
		return (await comer(c.ctx)) ? mao : false;
	};
	assert.equal(await come({ beef: 8 }, 6), "beef");
	assert.equal(await come({ beef: 8 }, 7), false);
	assert.equal(await come({ beef: 7 }, 6), false);
	assert.equal(await come({ beef: 7 }, 2), "beef");
	assert.equal(await come({ chicken: 20, mutton: 8 }, 6), "mutton");
	assert.equal(await come({ chicken: 20 }, 6), false);
	assert.equal(await come({ chicken: 20 }, 0), false, "frango cru envenena: nunca");
});

test("ferido e subindo por um túnel aberto quando percebe que é noite: fecha-se ali, não segue para a superfície", async () => {
	const tunel = (p: Pos) => p.y >= 64 || (p.z === 0 && p.x >= 0 && p.x < 40 && (p.y === 45 || p.y === 46)) || (p.x === 40 && p.z === 0 && p.y >= 45);
	const subindo = (vida: number) => {
		const c = noite([], { stone_pickaxe: 1, cobblestone: 20 }, tunel);
		Object.assign(c.e, { x: 5.5, y: 45, z: 0.5, vida, fome: 10 });
		c.amanhece(2_500);
		return c;
	};
	const ferido = subindo(6);
	const antes = Date.now();
	assert.equal(await ferido.agir(), true, ferido.diario.join("; "));
	assert.ok(Date.now() - antes > 1_500, "esperou clarear");
	assert.ok(ferido.diario.some((l) => /fecho-me aqui/.test(l)));
	const inteiro = subindo(20);
	assert.equal(await inteiro.agir(), false, "inteiro, segue o serviço da mina");
});

const bando = (x: number) => [0, 2, 4, 6, 8].map((z) => bicho("pillager", x, z, 24));

test("cinco saqueadores a trinta blocos e sem armadura: sai antes da primeira flecha, e pede outro alvo", async () => {
	const c = cena(bando(30), undefined, (p, e) => { Object.assign(e, { x: p.x, z: p.z }); return true; });
	assert.equal(await c.agir(), true);
	assert.ok(c.e.x < -10, `correu para x ${c.e.x}`);
	assert.equal(c.e.vida, 20);
	assert.match(c.reflexos.largar ?? "", /5 saqueadores/);
	assert.equal(await c.agir(), false, "longe deles, volta ao serviço");
});

test("onde há um bando, nada serve de alvo por vinte minutos, nem para os outros da equipe", async () => {
	const c = cena(bando(30));
	await c.agir();
	const arvore = (x: number) => ({ chave: "oak_log", x, z: 0 });
	assert.deepEqual([serve(c.ctx, arvore(35)), serve(c.ctx, arvore(-60))], [false, true]);
	c.bichos.length = 0;
	await c.respirar(19 * 60_000);
	assert.equal(serve(c.ctx, arvore(35)), false);
	await c.respirar(2 * 60_000);
	assert.equal(serve(c.ctx, arvore(35)), true, "passado o tempo, vale de novo");
});

test("um saqueador só, ou com a armadura inteira: não larga o serviço por isso", async () => {
	const um = cena([bicho("pillager", 30)]);
	assert.equal(await um.agir(), false);
	const vestido = cena(bando(30));
	Object.assign(vestido.corpo, { vestido: async () => ["helmet", "chestplate", "leggings", "boots"].map((x) => `iron_${x}`) });
	assert.equal(await vestido.agir(), false);
	assert.equal(serve(vestido.ctx, { chave: "oak_log", x: 30, z: 0 }), false, "mas a equipe fica sabendo");
});


/** Quase morto, faminto, com um saqueador que ele viu há pouco. */
function cacado(atirador: Bicho[], { vida = 2, fome = 4, itens = { stone_pickaxe: 1, dirt: 20 } as Record<string, number>, colegas = [] as { nome: string; x: number }[], recomecar = async () => false } = {}) {
	const c = cenaViva(atirador, (p) => p.y >= 64, itens);
	c.hora(6_000);
	Object.assign(c.e, { vida, fome });
	const ditos: string[] = [];
	Object.assign(c.corpo, { nomesAVista: async () => [], falar: async (t: string) => { ditos.push(t); const l = colegas.find((x) => t.endsWith(x.nome)); if (l) { Object.assign(c.e, { x: l.x }); c.bichos.push({ ...bicho("player", l.x), especie: "player" }); } } });
	Object.assign(c.ctx, { comandos: { kill: true, tp: true }, equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, terras: [], alheias: () => new Map(), colegas: () => colegas.map((l) => ({ dimensao: "overworld", y: 64, z: 0.5, ...l })) } });
	const r = new Reflexos(c.ctx, { recomecar });
	return { ...c, ditos, reflexos: r, agir: async () => { await c.respirar(250); return r.agir(); } };
}

test("quase morto, sem comida e com um saqueador por perto: vai de /tp para o lado de um colega longe dele", async () => {
	const c = cacado([bicho("pillager", 30, 0.5, 24)], { colegas: [{ nome: "Golem2", x: 60 }, { nome: "Golem3", x: -200 }] });
	await c.agir();
	assert.deepEqual(c.ditos, ["/tp Golem3"], c.diario.join("; "));
	assert.match(c.reflexos.largar ?? "", /pillager/);
	// Há outro atirador do lado do colega: não fica pulando de um para o outro.
	c.bichos.push(bicho("pillager", -180, 0.5, 24));
	for (let i = 0; i < 20; i++) await c.agir().catch(() => {});
	assert.deepEqual(c.ditos, ["/tp Golem3"], "um refúgio por minuto");
	const inteiro = cacado([bicho("pillager", 30, 0.5, 24)], { vida: 15, colegas: [{ nome: "Golem3", x: -200 }] });
	await inteiro.agir();
	assert.deepEqual(inteiro.ditos, [], "com vida de sobra, segue o que já fazia");
	const comPao = cacado([bicho("pillager", 30, 0.5, 24)], { itens: { bread: 4, dirt: 20 }, colegas: [{ nome: "Golem3", x: -200 }] });
	await comPao.agir().catch(() => {});
	assert.deepEqual(comPao.ditos, [], "com pão ele se cura fechado");
});

test("bando de esqueletos: vai de /tp na hora, com a vida cheia; contra um só, não", async () => {
	const colegas = [{ nome: "Golem2", x: 20 }, { nome: "Golem3", x: -80 }];
	const bando = cacado([4, 5, 6, 7].map((x) => bicho("skeleton", x)), { vida: 20, fome: 20, colegas });
	await bando.agir();
	assert.deepEqual(bando.ditos, ["/tp Golem3"], bando.diario.join("; "));
	assert.match(bando.diario.join("; "), /20 de vida e quem atira/);
	const um = cacado([bicho("skeleton", 4)], { vida: 20, fome: 20, colegas });
	um.daqui(4_000, () => { um.bichos.length = 0; });
	await um.agir().catch(() => {});
	assert.deepEqual(um.ditos, [], um.diario.join("; "));
});

test("ursa com filhote: sai de /tp antes do primeiro golpe; urso sozinho e calmo é deixado em paz; o que bateu vira inimigo", async () => {
	const urso = (x: number): Bicho => ({ ...bicho("polar_bear", x), vida: 30 });
	const colegas = [{ nome: "Golem3", x: -80 }];
	const comFilhote = cacado([urso(8), urso(11)], { vida: 20, fome: 20, colegas });
	await comFilhote.agir();
	assert.deepEqual(comFilhote.ditos, ["/tp Golem3"], comFilhote.diario.join("; "));
	assert.match(comFilhote.diario.join("; "), /um urso bravo/);
	const so = cacado([urso(6)], { vida: 20, fome: 20, colegas });
	for (let i = 0; i < 8; i++) await so.agir();
	assert.deepEqual([so.ditos, so.golpes], [[], []], so.diario.join("; "));
	const bateu = cacado([urso(1.8)], { vida: 20, fome: 20, colegas });
	await bateu.agir();
	bateu.e.vida -= 6;
	await bateu.agir();
	assert.deepEqual(bateu.ditos, ["/tp Golem3"], bateu.diario.join("; "));
});

test("a flecha levada enquanto ele se fechava é do esqueleto, e não do colega ao lado", async () => {
	const c = cena([bicho("skeleton", 9)]);
	const ps = new Perdas();
	await ps.ver(c.ctx, await c.corpo.estado(), await c.corpo.entidades(16, ["hostile"]));
	await c.respirar(6_000);
	c.e.vida = 5;
	c.bichos.length = 0;
	c.bichos.push({ ...bicho("player", 1), especie: "player" });
	await ps.ver(c.ctx, await c.corpo.estado(), []);
	ps.dizer(c.ctx);
	assert.match(c.diario.join("; "), /perdi 15 de vida .*: skeleton/);
});

test("sem colega: fecha-se e cava trinta blocos para longe, mesmo quase sem vida; e o saqueador que sumiu ainda conta", async () => {
	const c = cacado([bicho("pillager", 30, 0.5, 24)]);
	await c.agir();
	assert.ok(Math.hypot(c.e.x - 0.5, c.e.z - 0.5) >= 30, `andou até ${c.e.x} ${c.e.z}: ${c.diario.join("; ")}`);
	assert.ok(c.e.x < 0, "para o lado contrário");
	assert.ok(c.e.y < 64, "por baixo da terra");
	const sumiu = cacado([bicho("pillager", 30, 0.5, 24)], { fome: 10 });
	Object.assign(sumiu.ctx, { comandos: { kill: true, tp: true } });
	const { Falha } = await import("../src/contexto.ts");
	const { blocos } = sumiu.corpo;
	// Da primeira vez não consegue se fechar; quando tenta de novo, o saqueador já está atrás do morro.
	Object.assign(sumiu.corpo, { blocos: async () => { throw new Falha("mundo carregando"); } });
	await sumiu.agir().catch(() => {});
	Object.assign(sumiu.corpo, { blocos });
	sumiu.bichos.length = 0;
	await sumiu.respirar(60_000);
	await sumiu.agir();
	assert.ok(sumiu.diario.some((l) => /cavo para longe/.test(l)), sumiu.diario.join("; "));
});

test("com a vida e a fome no fim recomeça pela cama; com fome 10, não", async () => {
	let vezes = 0;
	const recomecar = async () => { vezes++; return true; };
	await assert.rejects(cacado([bicho("pillager", 30, 0.5, 24)], { recomecar }).agir(), /recomecei pela cama/);
	await cacado([bicho("pillager", 30, 0.5, 24)], { fome: 10, recomecar }).agir();
	await cacado([bicho("zombie", 30)], { recomecar }).agir();
	assert.equal(vezes, 1);
});

/** De noite, dentro de uma casa de outro: paredes e teto de um bloco, a cama dele ali, e a obra não está nas anotações dele. */
function noDormitorio(bichos: Bicho[] = [], itens: Record<string, number> = { dirt: 20 }) {
	const dentro = (p: Pos) => p.x >= -2 && p.x <= 4 && p.z >= -2 && p.z <= 4 && p.y >= 64 && p.y <= 66;
	const casca = (p: Pos) => !dentro(p) && p.x >= -3 && p.x <= 5 && p.z >= -3 && p.z <= 5 && p.y >= 64 && p.y <= 67;
	const c = noite(bichos, itens, (p) => p.y >= 64 && !casca(p));
	(c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void }).guardar("cama", { x: 3, y: 64, z: 3 });
	c.amanhece(4_000);
	return c;
}

test("dentro do dormitório, de noite: não cava, não tapa e não repete que vai entrar no chão; fica ali até clarear", async () => {
	const c = noDormitorio([bicho("zombie", -3.5), bicho("zombie", 0.5, -3.5)]);
	const comeco = Date.now();
	await c.agir();
	assert.ok(Date.now() - comeco >= 3_500, `saiu em ${Date.now() - comeco} ms`);
	assert.deepEqual([c.cavados, c.postos], [[], []], c.diario.join("; "));
	assert.doesNotMatch(c.diario.join("; "), /entro no chão/);
	assert.match(c.diario.join("; "), /estou no dormitório/);
	const longe = noDormitorio();
	Object.assign(longe.e, { x: 30.5 });
	await longe.agir();
	assert.ok(longe.cavados.length > 0, "a trinta blocos da cama, entra no chão como sempre");
});

test("indo para a cama no escuro: sem ninguém à vista segue; com um monstro no caminho fecha-se ali; ao pé da cama, não", async () => {
	const indo = async (bichos: Bicho[], x = 40.5) => {
		const c = noite(bichos, { dirt: 20, stone_pickaxe: 1 });
		(c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void }).guardar("cama", { x: 0, y: 64, z: 0 });
		Object.assign(c.e, { x });
		c.amanhece(6_000);
		const r = new Reflexos(c.ctx, { noiteNaTerra: () => "cama" });
		await c.respirar(250);
		await r.agir();
		return c;
	};
	assert.deepEqual((await indo([])).cavados, []);
	assert.ok((await indo([bicho("zombie", 56)])).cavados.length > 0, "zumbi a quinze blocos");
	assert.deepEqual((await indo([bicho("zombie", 25)], 5.5)).cavados, [], "a cinco da cama, chega antes");
});

test("com monstro entre ele e a cama, quem pode volta para ela pelo /kill, em vez de se fechar e estragar a noite dos outros", async () => {
	for (const lugar of ["cama", { cama: { x: 0, y: 64, z: 0 }, armar: [], junto: "Golem2" }] as const) for (const pode of [true, false]) {
		const c = noite([bicho("zombie", 56)], { dirt: 20, stone_pickaxe: 1 }), pediu: Pos[] = [];
		(c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void }).guardar("cama", { x: 0, y: 64, z: 0 });
		Object.assign(c.e, { x: 40.5 });
		c.amanhece(6_000);
		const r = new Reflexos(c.ctx, { noiteNaTerra: () => (lugar === "cama" ? lugar : { ...lugar, armar: [] }), paraCama: async (p) => { pediu.push(p); return pode; } });
		await c.respirar(250);
		if (pode) await assert.rejects(r.agir(), /pelo atalho/); else await r.agir();
		assert.deepEqual(pediu[0], { x: 0, y: 64, z: 0 });
		assert.equal(c.cavados.length > 0, !pode, "só se fecha se não deu");
	}
});

test("já fechado quando mandam dormir, e sem ninguém por perto: a ordem vale, não fica preso ali", async () => {
	const c = noite([], { dirt: 20 }, (p) => cova(p) || p.y >= 67);
	(c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void }).guardar("cama", { x: 40, y: 64, z: 0 });
	const r = new Reflexos(c.ctx, { noiteNaTerra: () => "cama" });
	const comeco = Date.now();
	await c.respirar(250);
	assert.equal(await r.agir(), false);
	assert.ok(Date.now() - comeco < 2_000);
});

test("em casa no começo da noite, com serviço lá fora: já não sai", async () => {
	const c = noDormitorio();
	c.hora(13_500);
	await c.agir();
	assert.match(c.diario.join("; "), /estou no dormitório/);
});

test("um esqueleto e nenhuma arma: não troca soco por flecha, sai da mira e fecha-se; com espada enfrenta", async () => {
	const soco = noite([bicho("skeleton", 7)], { dirt: 30 });
	soco.equipe.tem = false;
	soco.hora(6_000);
	soco.daqui(20_000, () => { soco.bichos.length = 0; });
	await soco.agir();
	assert.deepEqual(soco.golpes, [], soco.diario.join("; "));
	assert.match(soco.diario.join("; "), /recuando/);
	const picareta = noite([bicho("skeleton", 7)], { dirt: 30, stone_pickaxe: 1 });
	picareta.equipe.tem = false;
	picareta.hora(6_000);
	picareta.daqui(20_000, () => { picareta.bichos.length = 0; });
	await picareta.agir();
	assert.deepEqual(picareta.golpes, [], "picareta não é arma");
	const armado = cena([bicho("skeleton", 2.5)]);
	await armado.agir();
	assert.ok(armado.golpes.length > 0, "com espada, como sempre");
	const zumbi = noite([bicho("zombie", 2.5)], { dirt: 30 });
	zumbi.equipe.tem = false;
	await zumbi.agir();
	assert.ok(zumbi.golpes.length > 0, "um zumbi sozinho ele enfrenta na mão");
});

test("chamado para o dormitório com um colega já lá: com monstro no caminho vai de /tp e não cava; se o /tp falha, ou não há ninguém lá, fecha-se", async () => {
	const chamar = async ({ colega = true, chega = true, vida = 20, hora = 0, sua = false } = {}) => {
		const c = noite([bicho("zombie", 56)], { dirt: 20, stone_pickaxe: 1 });
		const memoria = c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void };
		// A cama de antes fica longe: a nova só entra na memória quando ele chega.
		memoria.guardar("cama", { x: sua ? 0 : 300, y: 64, z: 0 });
		Object.assign(c.e, { x: 40.5, vida });
		if (hora) c.hora(hora);
		const ditos: string[] = [];
		const { entidades } = c.ctx.corpo;
		Object.assign(c.ctx, { comandos: { kill: true, tp: true }, equipe: { tem: true, terras: [], pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(),
			colegas: () => (colega ? [{ nome: "Golem2", dimensao: "overworld", x: 2, y: 64, z: 0 }] : []) } });
		Object.assign(c.ctx.corpo, {
			nomesAVista: async () => [],
			falar: async (t: string) => { ditos.push(t); if (chega) c.e.x = 2.5; },
			entidades: async (r: number, especies?: readonly string[]) => (especies?.[0] === "player"
				? (c.e.x < 10 ? [{ uuid: "g2", tipo: "player", especie: "player", x: 1, y: 64, z: 0.5, distancia: 1.5 }] : []) : entidades.call(c.ctx.corpo, r, especies as never)),
			navegacao: async () => ({ ativa: false }),
		});
		c.amanhece(60_000);
		const r = new Reflexos(c.ctx, { noiteNaTerra: () => (sua ? "cama" : { cama: { x: 0, y: 64, z: 0 }, armar: [], junto: "Golem2" }) });
		await c.respirar(250);
		await r.agir();
		return { ditos, cavou: c.cavados.length > 0, la: c.e.x < 10 };
	};
	assert.deepEqual(await chamar(), { ditos: ["/tp Golem2"], cavou: false, la: true });
	assert.deepEqual((await chamar({ vida: 5 })).ditos, ["/tp Golem2"], "ferido também");
	assert.deepEqual(await chamar({ sua: true }), { ditos: ["/tp Golem2"], cavou: false, la: true }, "a cama já era a dele: o mesmo");
	const falhou = await chamar({ chega: false });
	assert.deepEqual([falhou.ditos, falhou.cavou], [["/tp Golem2"], true], "o /tp não deu certo");
	const sozinho = await chamar({ colega: false });
	assert.deepEqual([sozinho.ditos, sozinho.cavou], [[], true], "ninguém lá");
});

test("chamado para armar a cama nova, já no dormitório e com zumbi por perto: não cava ali, mesmo com a cama antiga longe", async () => {
	const c = noite([bicho("zombie", 21)], { dirt: 20, stone_pickaxe: 1 });
	(c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void }).guardar("cama", { x: 300, y: 64, z: 0 });
	Object.assign(c.e, { x: 5.5 });
	c.amanhece(6_000);
	const r = new Reflexos(c.ctx, { noiteNaTerra: () => ({ cama: { x: 0, y: 64, z: 0 }, armar: [{ x: 0, y: 64, z: 0 }], junto: "Golem2" }) });
	await c.respirar(250);
	await r.agir();
	assert.deepEqual(c.cavados, []);
});

test("quem leva as camas, com monstro no caminho: vai de /tp até o colega bem mais perto; sem ele não se enterra; muito ferido, devolve a tarefa", async () => {
	const guiar = async ({ colega = undefined as number | undefined, camas = 4, vida = 20, longe = 56, espada = true } = {}) => {
		const c = noite([bicho("zombie", longe)], { dirt: 20, stone_pickaxe: 1, ...(espada ? { stone_sword: 1 } : {}), ...(camas ? { white_bed: camas } : {}) });
		(c.ctx.memoria as unknown as { guardar: (n: string, v: unknown) => void }).guardar("cama", { x: 300, y: 64, z: 0 });
		Object.assign(c.e, { x: 40.5, vida });
		const ditos: string[] = [];
		const { entidades } = c.ctx.corpo;
		Object.assign(c.ctx, { comandos: { kill: true, tp: true }, equipe: { terras: [], pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(),
			colegas: () => (colega === undefined ? [] : [{ nome: "Golem3", dimensao: "overworld", x: colega, y: 61, z: 0 }]) } });
		Object.assign(c.ctx.corpo, {
			nomesAVista: async () => [], navegacao: async () => ({ ativa: false }),
			falar: async (t: string) => { ditos.push(t); c.e.x = colega! + 1.5; },
			entidades: async (r: number, especies?: readonly string[]) => (especies?.[0] === "player"
				? (colega !== undefined && Math.abs(c.e.x - colega) < 3 ? [{ uuid: "g3", tipo: "player", especie: "player", x: colega, y: 64, z: 0.5, distancia: 1.5 }] : []) : entidades.call(c.ctx.corpo, r, especies as never)),
		});
		c.amanhece(60_000);
		const armar = [0, 2, 4, 6].map((x) => ({ x, y: 64, z: 0 }));
		const r = new Reflexos(c.ctx, { noiteNaTerra: () => ({ cama: armar[0]!, armar }) });
		await c.respirar(250);
		const falha = await r.agir().then(() => undefined, (x: Error) => `${x.constructor.name}: ${x.message}`);
		return { ditos, falha, cavou: c.cavados.length > 0 };
	};
	assert.deepEqual(await guiar({ colega: 15 }), { ditos: ["/tp Golem3"], falha: undefined, cavou: false });
	assert.deepEqual((await guiar({ colega: 15, camas: 0 })).ditos, [], "as camas ainda estão no baú");
	assert.deepEqual((await guiar({ colega: 30 })).ditos, [], "o colega não adianta quase nada");
	assert.deepEqual(await guiar(), { ditos: [], falha: undefined, cavou: false }, "inteiro, segue");
	const ferido = await guiar({ vida: 7 });
	assert.match(ferido.falha!, /^SoDeDia: fiquei com 7 de vida e há zombie por perto, a 4\d blocos do dormitório/);
	assert.equal((await guiar({ vida: 7, longe: 100 })).falha, undefined, "ferido, mas sozinho");
});

/** Uma casa de pedra fechada, com porta, a dez blocos dele. */
function comCasa(itens: Record<string, number>, { telhado = true } = {}) {
	const C = { min: { x: 10, y: 63, z: -3 }, max: { x: 16, y: 68, z: 3 } };
	const casca = (p: Pos) => p.x >= C.min.x && p.x <= C.max.x && p.z >= C.min.z && p.z <= C.max.z && p.y >= 63 && p.y <= 68 && (p.x === C.min.x || p.x === C.max.x || p.z === C.min.z || p.z === C.max.z || p.y === 63 || (p.y === 68 && telhado));
	const c = noite([], itens, (p) => p.y >= 64 && !casca({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }));
	const { blocos } = c.corpo;
	Object.assign(c.corpo, { blocos: async (ps: readonly Pos[]) => (await blocos(ps)).map((b) => (b.x === 10 && b.z === 0 && (b.y === 64 || b.y === 65) ? { ...b, id: "oak_door", estado: "oak_door", ar: false } : b)) });
	c.ctx.memoria.guardar("protegidas", [{ dimensao: "overworld", ...C }]);
	return { ...c, C, dentro: (p: Pos) => p.x > 11 && p.x < 16 && p.z > -2 && p.z < 3 && p.y >= 64 && p.y < 68 };
}

test("com uma casa fechada da vila por perto, põe nela o que falta em vez de se enterrar; acabado isso, vai cavar", async () => {
	const c = comCasa({ stone_pickaxe: 1, oak_planks: 2 });
	acabarPorDentro(c.ctx as unknown as Contexto, () => [{ x: 12, y: 64, z: 2, item: "oak_planks", estado: "oak_planks" }, { x: 14, y: 64, z: 2, item: "oak_planks", estado: "oak_planks" }, { x: 40, y: 64, z: 2, item: "oak_planks", estado: "oak_planks" }]);
	c.amanhece(5 * 60_000);
	assert.equal(await c.agir(), true);
	assert.deepEqual([{ x: 12, y: 64, z: 2 }, { x: 14, y: 64, z: 2 }].map((p) => c.id(p)), ["oak_planks", "oak_planks"], c.diario.join("; "));
	const ditos = c.diario.join("; ");
	assert.match(ditos, /passo a noite dentro da casa.*pus oak_planks.*acabei o que havia.*fechado em/);
	assert.ok(c.cavados.every((p) => !(p.x >= 10 && p.x <= 16 && p.z >= -3 && p.z <= 3 && p.y >= 63)), "não abriu a casa");
});

test("ferido ou sem picareta espera dentro da casa, e diz uma vez por quê; casa sem telhado não serve", async () => {
	const c = comCasa({});
	c.amanhece(3 * 60_000);
	assert.equal(await c.agir(), true);
	assert.ok(c.dentro(c.e), JSON.stringify(c.e));
	assert.equal(c.diario.filter((l) => l.startsWith("espero dentro de casa")).length, 1, c.diario.join("; "));
	const aberta = comCasa({}, { telhado: false });
	aberta.amanhece(60_000);
	await aberta.agir();
	assert.ok(!aberta.diario.some((l) => /dentro da casa/.test(l)));
});
