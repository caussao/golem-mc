import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, OpcoesIr, Pos } from "@golem/corpo";
import { chave, Falha } from "../src/contexto.ts";
import { Memoria } from "@golem/memoria";
import { longeQueVale } from "../src/explorar.ts";
import { lembrarSuperficie } from "../src/mover.ts";
import { abater, apanhar, cacar, coletar, conhecerVeio, demoraParaQuebrar, noFundo, semOsDoFundo, tempoAte } from "../src/minerar.ts";
import { proteger, protegerArea } from "../src/protegidas.ts";
import { semCaminhoDaqui } from "../src/semcaminho.ts";
import { MundoFalso } from "./mundo-falso.ts";

const mundo = (minerios: readonly [number, number, number][], id: (i: number) => string = () => "iron_ore") => {
	const mapa = new Map(minerios.map(([x, y, z], i) => [chave({ x, y, z }), id(i)]));
	const blocos = async (ps: readonly Pos[]) => {
		assert.ok(ps.length <= 200);
		return ps.map((p) => ({ ...p, id: mapa.get(chave(p)) ?? "stone" }) as Bloco);
	};
	return { corpo: { blocos } as unknown as Corpo };
};

test("o veio inclui o que está ligado pela quina e deixa de fora o que está separado", async () => {
	const veio = new Map<string, Pos>();
	await conhecerVeio(mundo([[0, 0, 0], [1, 0, 0], [2, 1, 1], [3, 2, 2], [6, 2, 2]]), { x: 0, y: 0, z: 0 }, ["iron_ore"], veio);
	assert.deepEqual([...veio.keys()].sort(), ["0,0,0", "1,0,0", "2,1,1", "3,2,2"]);
});

test("veio que passa da pedra para a ardósia é um só; outro minério encostado não conta", async () => {
	const veio = new Map<string, Pos>();
	const tipos = ["iron_ore", "deepslate_iron_ore", "coal_ore"];
	await conhecerVeio(mundo([[0, 0, 0], [0, -1, 0], [1, 0, 0]], (i) => tipos[i]!), { x: 0, y: 0, z: 0 }, ["iron_ore", "deepslate_iron_ore"], veio);
	assert.deepEqual([...veio.keys()].sort(), ["0,-1,0", "0,0,0"]);
});

test("um veio gigante não prende a busca", async () => {
	const veio = new Map<string, Pos>();
	const corpo = { blocos: async (ps: readonly Pos[]) => ps.map((p) => ({ ...p, id: "iron_ore" }) as Bloco) } as unknown as Corpo;
	await conhecerVeio({ corpo }, { x: 0, y: 0, z: 0 }, ["iron_ore"], veio);
	assert.ok(veio.size >= 128 && veio.size < 1000);
});

test("tronco no chão de um mundo plano é árvore; sob o morro, sob o mar ou onde ninguém viu o chão, é escora", () => {
	lembrarSuperficie("overworld", 900, 0, -60);
	lembrarSuperficie("overworld", 901, 0, 70);
	lembrarSuperficie("overworld", 902, 0, 35);
	const em = (cx: number, y: number, meu = 64) => noFundo("overworld", { x: cx * 16 + 8, y, z: 8 }, meu);
	assert.deepEqual([em(900, -60, -60), em(901, 70), em(901, 20), em(902, 15), em(903, -30, -30)], [false, false, true, true, true]);
});

test("areia enterrada no leito do lago não conta; minério embaixo do lago conta", async () => {
	const corpo = { blocos: async (ps: Pos[]) => ps.map((p) => ({ ...p, id: p.y < 60 ? "sand" : p.y < 63 ? "water" : "air" })) } as unknown as Corpo;
	assert.deepEqual((await semOsDoFundo({ corpo }, [{ x: 0, y: 53, z: 0, id: "sand" }, { x: 1, y: 53, z: 0, id: "iron_ore" }])).map((b) => b.x), [1]);
});

test("areia no fundo do mar não conta; a da beira e a seca contam", async () => {
	const agua = new Set(["0,61,0", "0,62,0", "0,63,0", "1,61,0"]);
	const corpo = { blocos: async (ps: readonly Pos[]) => ps.map((p) => ({ ...p, id: agua.has(chave(p)) ? "water" : "air" }) as Bloco) } as unknown as Corpo;
	const areias = [{ x: 0, y: 60, z: 0 }, { x: 1, y: 60, z: 0 }, { x: 2, y: 63, z: 0 }];
	assert.deepEqual((await semOsDoFundo({ corpo }, areias)).map((b) => b.x), [1, 2]);
});

test("bicho longe com o caminho direto fechado: chega mais perto antes de desistir", async () => {
	const destinos: number[] = [];
	let perto = false;
	let vivo = true;
	const corpo = {
		inventario: async () => [],
		entidades: async () => (vivo ? [{ uuid: "a", tipo: "sheep", x: 50, y: 64, z: 0, distancia: perto ? 2 : 50 }] : []),
		estado: async () => ({ x: perto ? 48 : 0, y: 64, z: 0, dimensao: "overworld", noChao: true, naAgua: false, vida: 20 }),
		blocos: async (ps: readonly Pos[]) => ps.map((p) => ({ ...p, id: p.y < 64 ? "stone" : "air", ar: p.y >= 64, carregado: true, altura: p.y < 64 ? 1 : 0, dureza: 1 }) as Bloco),
		ir: async (_: Pos, o: { alcance?: number }) => {
			destinos.push(o.alcance ?? 0);
			if (o.alcance === 1.8) return false;
			perto = true;
			return true;
		},
		navegacao: async () => ({ ativa: false, motivo: "reached" }),
		parar: async () => {}, selecionar: async () => {}, olhar: async () => {}, teclas: async () => {},
		atacar: async () => { vivo = false; return true; },
	} as unknown as Corpo;
	const { MundoFalso } = await import("./mundo-falso.ts");
	const ctx = { ...new MundoFalso({ x: 0, y: 64, z: 0 }).contexto(), corpo };
	assert.equal(await abater(ctx, { uuid: "a", tipo: "sheep", x: 50, y: 64, z: 0, distancia: 50 } as never), true);
	assert.ok(destinos[0] === 1.8 && destinos.length > 1, destinos.join());
});

test("pedra: a da gruta debaixo da própria obra não ganha da que está mais longe, ao lado", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const deBaixo = [-1, 0, 1].map((x) => ({ x, y: 58, z: 2 }));
	const deLado = [-1, 0, 1].map((z) => ({ x: 24, y: 64, z }));
	for (const p of [...deBaixo, ...deLado]) m.mundo.set(chave(p), "stone");
	const ctx = m.contexto();
	const tirados: Pos[] = [];
	const { blocos, quebrar } = ctx.corpo;
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 1.5, soltaItem: true })),
		quebrar: async (p: Pos) => { if (m.estado(p) === "stone") { tirados.push(p); m.dar([["cobblestone", 1]]); } await quebrar(p); },
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [...deBaixo, ...deLado].filter((p) => m.estado(p) === "stone").map((p) => ({ ...p, id: "stone", exposto: true })) }),
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	proteger(ctx, { dimensao: "overworld", min: { x: -4, y: 63, z: -4 }, max: { x: 4, y: 68, z: 4 } });
	await coletar(ctx, "cobblestone", 3, ["stone"]);
	assert.deepEqual(tirados.map((p) => p.x), [24, 24, 24], ctx.diario.join("; "));
});

test("pedra: tira de uma vez o que alcança, sem o chão debaixo dele e sem abrir a lava", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const paredao: Pos[] = [];
	for (let x = 2; x <= 5; x++) for (let y = 63; y <= 67; y++) for (let z = -2; z <= 2; z++) paredao.push({ x, y, z });
	for (const p of [...paredao, { x: 0, y: 63, z: 0 }]) m.mundo.set(chave(p), "stone");
	m.mundo.set("2,64,3", "lava");
	const ctx = m.contexto();
	const tirados: string[] = [];
	let olhadas = 0;
	const { blocos, quebrar } = ctx.corpo;
	const ar = (p: Pos) => m.estado(p) === "air";
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 1.5, soltaItem: true })),
		quebrar: async (p: Pos) => { tirados.push(chave(p)); await quebrar(p); m.dar([["cobblestone", 1]]); },
		varrer: async () => {
			olhadas++;
			const achados = [...paredao, { x: 0, y: 63, z: 0 }].filter((p) => m.estado(p) === "stone")
				.map((p) => ({ ...p, id: "stone", exposto: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([x, y, z]) => ar({ x: p.x + x!, y: p.y + y!, z: p.z + z! })) }));
			return { dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados };
		},
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	await coletar(ctx, "cobblestone", 20, ["stone"], { onde: { x: 0, y: 64, z: 0 }, raio: 20, ate: Date.now() });
	assert.equal(tirados.length, 0, "a fornada já está pronta: larga e volta");
	await coletar(ctx, "cobblestone", 20, ["stone"]);
	assert.equal(tirados.length, 20, "nem uma a mais");
	assert.ok(olhadas <= 4, `${olhadas} varreduras`);
	assert.ok(tirados.some((c) => c.startsWith("3,")), "os de trás também saem");
	assert.ok(!tirados.includes("0,63,0") && !tirados.includes("2,64,2"), tirados.join(" "));
});

for (const [caso, aceita] of [["um monte encostado num vão baixo", (cavar?: boolean) => cavar !== false], ["o caminho só sai no jeito completo", undefined]] as const) {
	test(`pedra: ${caso} vem para a mochila, em vez de ele quebrar outra atrás de outra`, async () => {
		const { MundoFalso } = await import("./mundo-falso.ts");
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const paredao: Pos[] = [];
		for (let x = 2; x <= 5; x++) for (let y = 63; y <= 67; y++) for (let z = -2; z <= 2; z++) paredao.push({ x, y, z });
		for (const p of paredao) m.mundo.set(chave(p), "stone");
		const ctx = m.contexto();
		let quebradas = 0;
		let chao: { uuid: string; x: number; y: number; z: number }[] = [];
		const { blocos, quebrar } = ctx.corpo;
		Object.assign(ctx.corpo, {
			blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 1.5, soltaItem: true })),
			quebrar: async (p: Pos) => { await quebrar(p); chao.push({ uuid: `${quebradas++}`, x: p.x + 0.5, y: p.y, z: p.z + 0.5 }); },
			entidades: async (raio: number) => chao.map((c) => ({ ...c, tipo: "item", item: { id: "cobblestone", quantidade: 1 }, distancia: Math.hypot(c.x - 0.5, c.y - 64, c.z - 0.5) })).filter((c) => c.distancia <= raio),
			// Num vão de um bloco de altura não se entra sem cavar.
			ir: async (p: Pos, o: { cavar?: boolean; segundos?: number }) => {
				if (!(aceita ? aceita(o.cavar) : o.segundos === 40)) return false;
				const antes = chao.length;
				chao = chao.filter((c) => Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) > 1.5);
				m.dar([["cobblestone", antes - chao.length]]);
				return true;
			},
			navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }),
			varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: paredao.filter((p) => m.estado(p) === "stone").map((p) => ({ ...p, id: "stone", exposto: true })) }),
		});
		Object.assign(ctx.memoria, { buscar: () => [] });
		await coletar(ctx, "cobblestone", 11, ["stone"]);
		assert.ok(quebradas <= 22, `${quebradas} pedras quebradas para levar 11`);
	});
}

/** Uma vaca lembrada a 100 blocos, e ele caçando duas vezes seguidas. Devolve quantas vezes foi atrás dela. */
async function idasAtrasDaVaca(preparar: (m: MundoFalso, ctx: ReturnType<MundoFalso["contexto"]>) => void): Promise<number> {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const memoria = new Memoria(":memory:");
	memoria.lembrar({ tipo: "mob", chave: "cow", dimensao: "overworld", x: 100, y: 64, z: 0 });
	const ctx = { ...m.contexto(), memoria };
	// Sem nada para ver em volta, explorar falha logo: aqui só importa a caça.
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		entidades: async () => (Math.abs(m.eu.x - 100) < 50 ? [{ uuid: "v", tipo: "cow", x: 100.5, y: 64, z: 0.5, distancia: Math.abs(m.eu.x - 100) }] : []),
	});
	preparar(m, ctx);
	for (let i = 0; i < 2; i++) {
		m.eu = { x: 0.5, y: 64, z: 0.5 };
		await cacar(ctx, "beef", 1, ["cow"]).catch(() => undefined);
	}
	memoria.fechar();
	return ctx.diario.filter((l) => l.startsWith("lembro de cow")).length;
}

test("vaca em área protegida não é lembrada como caça", async () => {
	assert.equal(await idasAtrasDaVaca((_, ctx) => protegerArea(ctx, "overworld", { x: 100, y: 64, z: 0 }, 12, "Ana")), 0);
});

test("lugar em que só há bicho de alguém é visitado uma vez, não sempre", async () => {
	assert.equal(await idasAtrasDaVaca((m) => {
		for (let i = -3; i <= 3; i++) for (const [x, z] of [[100 + i, -3], [100 + i, 3], [97, i], [103, i]]) m.mundo.set(`${x},64,${z}`, "oak_fence");
	}), 1);
});

test("bicho lembrado a que ele não chega fica para depois", async () => {
	assert.equal(await idasAtrasDaVaca((_, ctx) => {
		// Sem caminho, e sem blocos em volta para abrir: a viagem falha depressa.
		ctx.corpo.ir = async () => false;
		ctx.corpo.blocos = async (ps) => ps.map((p) => ({ ...p, id: "air", estado: "air", carregado: true, ar: true, altura: 0, dureza: 0 }) as Bloco);
	}), 1);
});

test("caça de ovelha: leva a lã e a carne de cada uma antes da próxima, mesmo com um susto no meio", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const vivas = new Map([["a", { x: 6.5, y: 64, z: 0.5 }], ["b", { x: 20.5, y: 64, z: 0.5 }]]);
	const chao = new Map<string, Pos & { item: string }>();
	const feitos: string[] = [];
	const longe = (p: Pos) => Math.hypot(p.x - m.eu.x, p.z - m.eu.z);
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		entidades: async (alcance: number, tipos?: readonly string[]) => {
			for (const [u, c] of chao) if (longe(c) < 1.2) { chao.delete(u); m.dar([[c.item, 1]]); feitos.push(`${u.slice(2)} ${u[0]}`); }
			const itens = [...chao].map(([uuid, c]) => ({ uuid, tipo: "item", x: c.x, y: c.y, z: c.z, distancia: longe(c), item: { id: c.item, quantidade: 1 } }));
			const bichos = [...vivas].map(([uuid, p]) => ({ uuid, tipo: "sheep", ...p, distancia: longe(p) }));
			return (tipos?.includes("item") ? itens : tipos ? [] : [...bichos, ...itens]).filter((x) => x.distancia <= alcance).sort((a, b) => a.distancia - b.distancia);
		},
		atacar: async (uuid: string) => {
			const p = vivas.get(uuid)!;
			vivas.delete(uuid);
			feitos.push(`morreu ${uuid}`);
			chao.set(`${uuid}-la`, { ...p, x: p.x + 2, item: "white_wool" });
			chao.set(`${uuid}-carne`, { ...p, z: p.z + 3, item: "mutton" });
			// Um susto o tira dali logo depois do golpe.
			if (uuid === "a") m.eu = { x: -14.5, y: 64, z: 0.5 };
			return true;
		},
	});
	await cacar(ctx, "white_wool", 2, ["sheep"]);
	assert.equal(chao.size, 0, `ficou no chão: ${[...chao.keys()].join()}`);
	assert.ok(feitos.indexOf("morreu b") > Math.max(feitos.indexOf("la a"), feitos.indexOf("carne a")), feitos.join(", "));
	ctx.memoria.fechar();
});

/** Um campo sem galinha nenhuma, e ele lembrando de várias. */
function semGalinhas(ha = 0, agora = () => Date.now()) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	let hora = agora() - ha;
	const memoria = new Memoria(":memory:", () => hora);
	const galinha = (x: number, z: number, y = 64) => memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", x, y, z, celula: `${Math.floor(x / 32)},${Math.floor(z / 32)}` });
	const vivas = new Map<string, Pos>();
	const ctx = { ...m.contexto(), memoria };
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		entidades: async (alcance: number, tipos?: readonly string[]) => (tipos ? [] : [...vivas].map(([uuid, p]) => ({ uuid, tipo: "chicken", ...p, distancia: Math.hypot(p.x - m.eu.x, p.z - m.eu.z) })).filter((v) => v.distancia <= alcance)),
		atacar: async (uuid: string) => { vivas.delete(uuid); m.dar([["chicken", 1]]); return true; },
	});
	return { m, ctx, memoria, galinha, vivas, agoraE: () => { hora = agora(); }, idas: () => ctx.diario.filter((l) => l.startsWith("lembro de chicken")).length };
}

test("de lembrança em lembrança: depois de duas vazias larga o rastro, e quem foi avisa que ali não há mais", async () => {
	const c = semGalinhas();
	for (const [x, z] of [[100, 0], [160, 40], [0, 120], [-90, 30], [-150, -30], [60, -140]] as const) c.galinha(x, z);
	c.agoraE();
	for (let i = 0; i < 4; i++) await cacar(c.ctx, "chicken", 8, ["chicken"]).catch((x) => { if (!(x instanceof Falha)) throw x; });
	assert.equal(c.idas(), 2, c.ctx.diario.filter((l) => /lembro|largo/.test(l)).join("\n"));
	const sumidas = c.memoria.todos("mob", "overworld").filter((l) => l.esgotado);
	assert.ok(sumidas.length >= 2, "a equipe recebe só o que mudou: esgotada, e não apagada");
	c.memoria.fechar();
});

test("galinha vista há dez minutos ou no fundo de uma caverna não é rastro", async () => {
	const velha = semGalinhas(10 * 60_000);
	velha.galinha(100, 0);
	velha.agoraE();
	await cacar(velha.ctx, "chicken", 1, ["chicken"]).catch(() => undefined);
	const funda = semGalinhas();
	funda.galinha(100, 0, 24);
	await cacar(funda.ctx, "chicken", 1, ["chicken"]).catch(() => undefined);
	assert.deepEqual([velha.idas(), funda.idas()], [0, 0]);
	velha.memoria.fechar();
	funda.memoria.fechar();
});

test("matou a última que lembrava ali: ela sai da memória de todos", async () => {
	const c = semGalinhas();
	c.galinha(6, 0);
	c.galinha(100, 0);
	c.vivas.set("g", { x: 6.5, y: 64, z: 0.5 });
	await cacar(c.ctx, "chicken", 1, ["chicken"]);
	assert.deepEqual(c.memoria.todos("mob", "overworld").map((l) => [l.x, l.esgotado]), [[6, true], [100, false]]);
	c.memoria.fechar();
});

test("uma fila de vacas que se afasta de casa não o leva atrás dela", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	ctx.memoria.guardar("estoque da equipe", [{ x: 0, y: 64, z: 0 }]);
	const vivas = new Map(Array.from({ length: 14 }, (_, i) => [`v${i}`, { x: 45.5 * (i + 1), y: 64, z: 0.5 }]));
	let longe = 0;
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		entidades: async (alcance: number, tipos?: readonly string[]) => {
			longe = Math.max(longe, Math.hypot(m.eu.x, m.eu.z));
			return tipos ? [] : [...vivas].map(([uuid, p]) => ({ uuid, tipo: "cow", ...p, distancia: Math.hypot(p.x - m.eu.x, p.z - m.eu.z) })).filter((v) => v.distancia <= alcance).sort((a, b) => a.distancia - b.distancia);
		},
		atacar: async (uuid: string) => { vivas.delete(uuid); m.dar([["beef", 1]]); return true; },
	});
	for (let i = 0; i < 30 && (m.itens.get("beef") ?? 0) < 14; i++) await cacar(ctx, "beef", 14 - (m.itens.get("beef") ?? 0), ["cow"]).catch((x: Error) => { if (!(x instanceof Falha)) throw x; });
	assert.ok(longe < 370, `foi a ${Math.round(longe)} blocos de casa`);
	assert.ok((m.itens.get("beef") ?? 0) >= 4, "as de perto ele pega");
	ctx.memoria.fechar();
});

test("cortou a árvore por madeira e tem a muda: replanta no lugar; sem muda dela, não", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const cortar = async (preparar: (m: MundoFalso, ctx: ReturnType<MundoFalso["contexto"]>) => void) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const tronco = [64, 65, 66, 67].map((y) => ({ x: 4, y, z: 0 }));
		for (const p of tronco) m.mundo.set(chave(p), "oak_log[axis=y]");
		const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
		Object.assign(ctx.corpo, {
			varrer: async () => ({ dimensao: "overworld", raio: 16, pedacos: [], pontos: [], achados: tronco.filter((p) => m.estado(p).startsWith("oak_log")).map((p) => ({ ...p, id: "oak_log", exposto: true })) }),
			quebrar: async (p: Pos) => { if (m.estado(p).startsWith("oak_log")) m.dar([["oak_log", 1]]); m.mundo.set(chave(p), "air"); },
		});
		preparar(m, ctx);
		await coletar(ctx, "oak_log", 4, ["oak_log"]);
		assert.equal(m.itens.get("oak_log"), 4);
		ctx.memoria.fechar();
		return m.estado(tronco[0]!);
	};
	assert.equal(await cortar((m) => m.dar([["oak_sapling", 2]])), "oak_sapling");
	assert.equal(await cortar((m) => m.dar([["birch_sapling", 2]])), "air", "muda de outra árvore não vai no lugar");
	assert.equal(await cortar(() => {}), "air");
});

test("árvore no alto a que não chega: tenta uma vez, larga as do lado dela, e o colega que sai do mesmo lugar nem tenta", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const pes = [{ x: 20, y: 90, z: 0 }, { x: 24, y: 90, z: 4 }, { x: 70, y: 64, z: 0 }];
	const troncos = pes.flatMap((p) => [0, 1, 2, 3].map((h) => ({ ...p, y: p.y + h })));
	for (const p of pes.slice(0, 2)) m.mundo.set(chave({ ...p, y: 89 }), "dirt");
	for (const p of troncos) m.mundo.set(chave(p), "oak_log[axis=y]");
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const { ir } = ctx.corpo;
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 16, pedacos: [], pontos: [], achados: troncos.filter((p) => m.estado(p).startsWith("oak_log")).map((p) => ({ ...p, id: "oak_log", exposto: true })) }),
		quebrar: async (p: Pos) => { if (m.estado(p).startsWith("oak_log")) m.dar([["oak_log", 1]]); m.mundo.set(chave(p), "air"); },
		ir: async (p: Pos, o?: OpcoesIr) => p.y <= 68 && ir(p, o),
	});
	await coletar(ctx, "oak_log", 4, ["oak_log"]);
	assert.equal(m.itens.get("oak_log"), 4, ctx.diario.join("\n"));
	assert.deepEqual(ctx.diario.filter((l) => /^árvore em/.test(l)).map((l) => /\((\d+)/.exec(l)![1]), ["20", "70"], ctx.diario.join("\n"));
	const colega = { memoria: ctx.memoria };
	const barrado = semCaminhoDaqui(colega, { x: 3, y: 64, z: 3, dimensao: "overworld" });
	assert.deepEqual(pes.map(barrado), [true, true, false]);
	assert.equal(semCaminhoDaqui(colega, { x: 30, y: 90, z: 0, dimensao: "overworld" })(pes[0]!), false, "quem já está lá em cima corta");
	assert.equal(semCaminhoDaqui(colega, { x: 3, y: 64, z: 3, dimensao: "overworld" }, Date.now() + 30 * 60_000)(pes[0]!), false, "meia hora depois vale tentar");
	ctx.memoria.fechar();
});

test("nenhum minério se alcança e cada ida leva meio minuto: devolve o serviço na quarta, e não na décima terceira", async (t) => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ferros = Array.from({ length: 16 }, (_, i) => ({ x: 20 + 20 * (i % 4), y: 64, z: 20 * Math.floor(i / 4) }));
	for (const p of ferros) m.mundo.set(chave(p), "iron_ore");
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	m.dar([["stone_pickaxe", 1]]);
	let agora = Date.now();
	t.mock.method(Date, "now", () => (agora += 20));
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 16, pedacos: [], pontos: [], achados: ferros.map((p) => ({ ...p, id: "iron_ore", exposto: true })) }),
		// Anda sempre um pouco, e nunca chega.
		ir: async () => { agora += 10_000; m.eu = { ...m.eu, z: m.eu.z - 3 }; return false; },
	});
	await assert.rejects(coletar(ctx, "raw_iron", 4, ["iron_ore"]), Falha);
	const idas = ctx.diario.filter((l) => l.startsWith("indo até")).length;
	assert.ok(idas >= 2 && idas <= 4, `${idas} idas\n${ctx.diario.join("\n")}`);
	ctx.memoria.fechar();
});

test("ovelhas só marrons: com lã de outra cor que já baste, para em vez de matar o rebanho atrás da branca", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const vivas = new Set(Array.from({ length: 9 }, (_, i) => `o${i}`));
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		entidades: async (_: number, tipos?: readonly string[]) => (tipos ? [] : [...vivas].map((uuid) => ({ uuid, tipo: "sheep", x: 2.5, y: 64, z: 0.5, distancia: 2 }))),
		atacar: async (uuid: string) => { vivas.delete(uuid); m.dar([["brown_wool", 1], ["mutton", 1]]); return true; },
	});
	await cacar(ctx, "white_wool", 3, ["sheep"]);
	assert.equal(vivas.size, 6);
	ctx.memoria.fechar();
});

test("mochila cheia: não corre atrás do que não cabe, e para o que veio buscar abre lugar", async () => {
	const cena = async (item?: string) => {
		let pilhas = Array.from({ length: 36 }, (_, espaco) => ({ espaco, item: espaco < 6 ? "gravel" : "oak_log", quantidade: 64 }));
		let chao = [{ uuid: "a", tipo: "item", x: 5, y: 64, z: 0.5, distancia: 5, item: { id: "white_wool", quantidade: 1 } }];
		let andou = 0;
		const ctx = {
			separado: new Set(["oak_log"]), respirar: async () => false, registrar: () => {}, memoria: { guardado: () => undefined },
			corpo: {
				inventario: async () => [...pilhas], estado: async () => ({ x: 0.5, y: 64, z: 0.5 }), blocos: async () => [], olhar: async () => {},
				largar: async (s: number) => { pilhas = pilhas.filter((p) => p.espaco !== s); },
				entidades: async () => chao, navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }),
				ir: async (p: { x: number }) => { if (p.x === 5) { andou++; if (pilhas.length < 36) chao = []; } return true; }, parar: async () => {}, teclas: async () => {},
			},
		} as unknown as Parameters<typeof apanhar>[0];
		await apanhar(ctx, item);
		return { andou, sobrou: chao.length, vagos: 36 - pilhas.length };
	};
	assert.deepEqual(await cena(), { andou: 0, sobrou: 1, vagos: 0 });
	const la = await cena("white_wool");
	assert.deepEqual([la.andou, la.sobrou], [1, 0]);
	assert.ok(la.vagos >= 2);
});

test("o tempo de quebra segue a conta do jogo: boiando, um tronco leva mais de um minuto", () => {
	const tronco = { dureza: 2, soltaItem: true };
	const seco = { naAgua: false, noChao: true };
	assert.equal(demoraParaQuebrar(tronco, undefined, seco), 3);
	assert.equal(demoraParaQuebrar(tronco, "stone_axe", seco), 0.75);
	assert.equal(demoraParaQuebrar(tronco, undefined, { naAgua: true, noChao: false }), 75);
	assert.equal(demoraParaQuebrar({ dureza: 1.5, soltaItem: false }, "dirt", seco), 7.5);
});

test("boiando ao pé do barranco: vai para um lugar seco antes de quebrar a pedra; sem lugar, desiste logo e muda de canto", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const cena = async (margem: boolean) => {
		// Rio de x 0 a 4, fundo; barranco de pedra em x 5 e 6; do outro lado, terra.
		const m = new MundoFalso({ x: 4.5, y: 62, z: 0.5 });
		for (let z = -4; z <= 4; z++) {
			for (let x = -8; x <= 4; x++) for (let y = 56; y <= 63; y++) m.mundo.set(`${x},${y},${z}`, "water");
			for (const y of [64, 65]) m.mundo.set(`5,${y},${z}`, "stone");
		}
		const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
		const { estado, blocos, quebrar } = ctx.corpo;
		const pedras = [-1, 0, 1].flatMap((z) => [64, 65].map((y) => ({ x: 5, y, z })));
		const boia = () => m.estado(m.eu).startsWith("water");
		const boiando: string[] = [];
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await estado(), naAgua: boia(), noChao: !boia() }),
			blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 1.5, soltaItem: true })),
			varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: pedras.filter((p) => m.estado(p) === "stone").map((p) => ({ ...p, id: "stone", exposto: true })) }),
			ir: async (p: Pos) => { if (!margem || m.estado(p).startsWith("water")) return false; m.eu = { x: Math.floor(p.x) + 0.5, y: Math.floor(p.y), z: Math.floor(p.z) + 0.5 }; return true; },
			// Boiando não sai: é o que o jogo faz no tempo que ele esperava.
			quebrar: async (p: Pos) => { if (boia()) boiando.push(chave(p)); else { await quebrar(p); m.dar([["cobblestone", 1]]); } },
		});
		const comeco = Date.now();
		const falha = await coletar(ctx, "cobblestone", 3, ["stone"], { onde: m.eu, raio: 20 }).then(() => undefined, (x: Error) => x);
		ctx.memoria.fechar();
		return { ctx, boiando, falha, ms: Date.now() - comeco, tem: m.itens.get("cobblestone") ?? 0 };
	};
	const seco = await cena(true);
	assert.equal(seco.tem, 3, seco.ctx.diario.join("\n"));
	assert.deepEqual(seco.boiando, [], "não bate na pedra enquanto boia");
	const preso = await cena(false);
	assert.deepEqual(preso.boiando, []);
	assert.ok(preso.ms < 8_000 && preso.ctx.diario.some((l) => l.includes("em outro lugar")), preso.ctx.diario.join("\n"));
});

test("junta tudo o que caiu, mesmo que um item esteja preso e que sejam mais de oito", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const chao = new Map(Array.from({ length: 14 }, (_, i) => [`i${i}`, { x: 2.5 + (i % 5), y: 64, z: 0.5 + Math.floor(i / 5) }]));
	const longe = (p: Pos) => Math.hypot(p.x - m.eu.x, p.z - m.eu.z);
	let preso = false;
	Object.assign(ctx.corpo, {
		entidades: async () => {
			for (const [u, p] of chao) if (u !== "i0" && longe(p) < 1.15) { chao.delete(u); m.dar([["oak_log", 1]]); }
			return [...chao].map(([uuid, p]) => ({ uuid, tipo: "item", ...p, distancia: longe(p), item: { id: "oak_log", quantidade: 1 } })).sort((a, b) => a.distancia - b.distancia);
		},
		ir: async (p: Pos) => { preso = p.x === 2.5 && p.z === 0.5; if (!preso) m.eu = { x: p.x, y: 64, z: p.z }; return true; },
		navegacao: async () => ({ ativa: false, estado: preso ? "stuck" : "reached", restante: 0, distancia: 0, movimento: "" }),
	});
	await apanhar(ctx, "oak_log", 12);
	assert.deepEqual([...chao.keys()], ["i0"]);
});

test("para seis lãs, com dois ferros na mochila, faz a tesoura e não mata nenhuma ovelha", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const receita = { id: "shears", onde: "mesa", resultado: "shears", quantidade: 1, largura: 2, grade: [null, ["iron_ingot"], ["iron_ingot"], null], cabeNoInventario: true };
	Object.assign(ctx, { jogo: { classeDe: () => undefined, receitasDe: (i: string) => (i === "shears" ? [receita] : []) } });
	m.dar([["shears", 1]]);
	const comLa = new Set(["a", "b", "c", "d"]);
	let mortes = 0;
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		entidades: async (_: number, tipos?: readonly string[]) => (tipos?.includes("item") ? [] : ["a", "b", "c", "d"].map((uuid) => ({ uuid, tipo: "sheep", x: 2.5, y: 64, z: 0.5, distancia: 2 }))),
		usarNaEntidade: async (u: string) => { if (comLa.delete(u)) m.dar([["white_wool", 2]]); return true; },
		atacar: async () => { mortes++; return true; },
	});
	await cacar(ctx, "white_wool", 6, ["sheep"]);
	assert.equal(mortes, 0);
	assert.ok(m.itens.get("white_wool")! >= 6);
	ctx.memoria.fechar();
});

test("com um lugar lembrado muito longe, olha em volta antes de ir até lá", () => {
	const memoria = new Memoria(":memory:");
	assert.equal(longeQueVale({ memoria }, "sand", "overworld"), 200);
	memoria.guardar("busca:sand", { de: { x: 0, y: 64, z: 0 }, dimensao: "overworld", desde: Date.now(), olhados: [[100, 0], [50, 87], [-50, 87]] });
	assert.equal(longeQueVale({ memoria }, "sand", "overworld"), 500, "quanto mais já olhou, mais longe aceita ir");
	memoria.fechar();
});

test("o item do outro lado de uma construção não vale abrir a cerca; em campo aberto, cava até ele", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	for (const comCerca of [true, false]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const ctx = m.contexto();
		if (comCerca) proteger(ctx, { dimensao: "overworld", min: { x: 3, y: 63, z: -5 }, max: { x: 3, y: 66, z: 5 } });
		const cavou: (boolean | undefined)[] = [];
		Object.assign(ctx.corpo, {
			entidades: async () => [{ uuid: "a", tipo: "item", x: 6.5, y: 64, z: 0.5, distancia: 6, item: { id: "oak_sapling", quantidade: 1 } }],
			ir: async (_p: Pos, o: { cavar?: boolean }) => { cavou.push(o.cavar); return false; },
		});
		await apanhar(ctx, "oak_sapling", 12);
		assert.deepEqual(cavou, [comCerca ? false : undefined]);
	}
});

test("no fundo do lago e sem fôlego: sobe para respirar e volta ao cascalho, em vez de largar o lago", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 4.5, y: 63, z: 0.5 });
	for (let x = 0; x <= 8; x++) for (let z = -4; z <= 4; z++) {
		for (const y of [60, 61]) m.mundo.set(`${x},${y},${z}`, "gravel");
		for (const y of [62, 63]) m.mundo.set(`${x},${y},${z}`, "water");
	}
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const { estado, blocos, quebrar } = ctx.corpo;
	let ar = 90;
	const noFundo = () => m.eu.y === 62;
	const cascalho = [-1, 0, 1].map((z) => ({ x: 5, y: 61, z }));
	Object.assign(ctx.corpo, {
		estado: async () => ({ ...await estado(), ar, naAgua: true, noChao: noFundo() }),
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 0.6, soltaItem: true })),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: cascalho.filter((p) => m.estado(p) === "gravel").map((p) => ({ ...p, id: "gravel", exposto: true })) }),
		ir: async () => false,
		// Solto, ele afunda; pulando, sobe e respira.
		teclas: async (t: { pular?: boolean }) => { m.eu = { ...m.eu, y: t.pular ? 63 : 62 }; if (t.pular) ar = 300; },
		quebrar: async (p: Pos) => { if (noFundo()) { await quebrar(p); m.dar([["gravel", 1]]); } },
	});
	await coletar(ctx, "gravel", 2, ["gravel"], { onde: m.eu, raio: 20 });
	ctx.memoria.fechar();
	assert.ok((m.itens.get("gravel") ?? 0) >= 2, ctx.diario.join("\n"));
	assert.equal(ctx.diario.some((l) => l.includes("em outro lugar")), false);
});

test("por muito minério vale andar um pouco mais até o veio grande; por um só, vai ao mais perto", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const aonde = async (quantos: number) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const veio = [0, 1, 2].flatMap((y) => [0, 1].map((z) => ({ x: 14, y: 64 + y, z })));
		const minerios = [{ x: -9, y: 64, z: 0 }, ...veio];
		for (const p of minerios) m.mundo.set(chave(p), "coal_ore");
		const ctx = m.contexto();
		const { blocos } = ctx.corpo;
		Object.assign(ctx.corpo, {
			blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, soltaItem: true })),
			varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: minerios.map((p) => ({ ...p, id: "coal_ore", exposto: true })) }),
			ir: async () => { throw new Falha("só importa aonde ele ia"); },
		});
		Object.assign(ctx.memoria, { buscar: () => [] });
		await coletar(ctx, "coal", quantos, ["coal_ore"]).catch(() => undefined);
		return /em \((-?\d+)/.exec(ctx.diario.find((l) => l.startsWith("indo até")) ?? "")?.[1];
	};
	assert.equal(await aonde(1), "-9");
	assert.equal(await aonde(12), "14");
});

test("dois ferros a oito blocos de fundo saem antes de três a vinte, e atravessar um morro custa caro", () => {
	const e = { x: 0, y: 70, z: 0 };
	const ate = (x: number, y: number, fechados: number) => tempoAte(e, { x, y, z: 0, exposto: false }, fechados, () => 70);
	assert.ok(ate(8, 62, 7) / 2 < ate(8, 50, 19) / 3);
	assert.ok(ate(30, 69, 0) < ate(4, 60, 9), "longe na superfície ainda é mais perto que fundo");
	assert.ok(ate(30, 69, 0) * 5 < ate(30, 69, 25), "com um morro no meio, não");
	assert.ok(ate(60, 69, 0) < 30);
});

test("com um morro na frente do minério mais perto, vai ao que está em campo aberto", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const minerios = [{ x: 16, y: 64, z: 0 }, { x: -20, y: 64, z: 0 }];
	for (let x = 3; x < 16; x++) for (let y = 64; y < 70; y++) for (let z = -6; z <= 6; z++) m.mundo.set(chave({ x, y, z }), "stone");
	for (const p of minerios) m.mundo.set(chave(p), "iron_ore");
	const ctx = m.contexto();
	const { blocos } = ctx.corpo;
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, soltaItem: true })),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: minerios.map((p) => ({ ...p, id: "iron_ore", exposto: true })) }),
		ir: async () => { throw new Falha("só importa aonde ele ia"); },
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	await coletar(ctx, "raw_iron", 6, ["iron_ore"]).catch(() => undefined);
	assert.match(ctx.diario.find((l) => l.startsWith("indo até")) ?? "", /em \(-20 /);
});

test("o veio sai todo de uma vez do mesmo lugar, e ele só então se abaixa para apanhar", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const veio = [{ x: 2, y: 64, z: 0 }, { x: 2, y: 65, z: 0 }, { x: 3, y: 64, z: 0 }, { x: 3, y: 65, z: 0 }];
	for (const p of veio) m.mundo.set(chave(p), "coal_ore");
	const ctx = m.contexto();
	const feitos: string[] = [];
	const { blocos, quebrar } = ctx.corpo;
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 3, soltaItem: true })),
		quebrar: async (p: Pos) => { feitos.push("quebra"); await quebrar(p); m.dar([["coal", 1]]); },
		entidades: async (_raio: number, especies?: string[]) => { if (especies?.includes("item")) feitos.push("olha o chão"); return []; },
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: veio.filter((p) => m.estado(p) === "coal_ore").map((p) => ({ ...p, id: "coal_ore", exposto: true })) }),
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	await coletar(ctx, "coal", 4, ["coal_ore"]);
	assert.deepEqual(feitos.slice(0, 4), ["quebra", "quebra", "quebra", "quebra"]);
	assert.equal(m.itens.get("coal"), 4);
});

test("de um veio enorme de carvão ele leva o pedido e um pouco mais; o de ferro sai inteiro", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const tirar = async (minerio: string, item: string) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const veio: Pos[] = [];
		for (let x = 2; x <= 4; x++) for (let y = 64; y <= 66; y++) for (let z = -1; z <= 2; z++) veio.push({ x, y, z });
		for (const p of veio) m.mundo.set(chave(p), minerio);
		const ctx = m.contexto();
		const { blocos, quebrar } = ctx.corpo;
		Object.assign(ctx.corpo, {
			blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 3, soltaItem: true })),
			quebrar: async (p: Pos) => { await quebrar(p); m.dar([[item, 1]]); },
			varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: veio.filter((p) => m.estado(p) === minerio).map((p) => ({ ...p, id: minerio, exposto: true })) }),
		});
		Object.assign(ctx.memoria, { buscar: () => [] });
		await coletar(ctx, item, 6, [minerio]);
		return m.itens.get(item) ?? 0;
	};
	const carvao = await tirar("coal_ore", "coal");
	assert.ok(carvao >= 6 && carvao <= 14, `${carvao} carvões`);
	assert.equal(await tirar("iron_ore", "raw_iron"), 36);
});

test("no meio da vila, toda pedra à vista é de um lote: sai do terreno e tira ali ao lado, em vez de partir para longe", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) lembrarSuperficie("overworld", cx, cz, 64);
	const pedras: Pos[] = [];
	for (let x = -45; x <= 45; x++) for (let z = -45; z <= 45; z++) pedras.push({ x, y: 63, z });
	for (const p of pedras) m.mundo.set(chave(p), "stone");
	const ctx = m.contexto();
	const { blocos, quebrar } = ctx.corpo;
	const perto = (p: Pos) => Math.hypot(p.x - m.eu.x, p.z - m.eu.z);
	Object.assign(ctx, { equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), pulsar() {}, colegas: () => [], terras: [{ dimensao: "overworld", min: { x: -12, y: -64, z: -12 }, max: { x: 12, y: 320, z: 12 } }] } });
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 1.5, soltaItem: true })),
		quebrar: async (p: Pos) => { await quebrar(p); m.dar([["cobblestone", 1]]); },
		// Como a ponte: só os 200 mais próximos.
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: pedras.filter((p) => m.estado(p) === "stone").sort((a, b) => perto(a) - perto(b)).slice(0, 200).map((p) => ({ ...p, id: "stone", exposto: true })) }),
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	await coletar(ctx, "cobblestone", 6, ["stone"]);
	assert.ok((m.itens.get("cobblestone") ?? 0) >= 6, ctx.diario.join("; "));
	assert.ok(!ctx.diario.some((l) => l.startsWith("procurando")), ctx.diario.join("; "));
	assert.ok(perto({ x: 0.5, y: 64, z: 0.5 }) < 60, `foi parar em ${m.eu.x} ${m.eu.z}`);
});

test("com a areia que a obra usa na mão, não vai a outro rio só para completar a leva; o que está ao lado, leva", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (let i = 0; i < 8; i++) w.mundo.set(`${2 + i % 4},63,${2 + Math.floor(i / 4)}`, "sand");
	for (let i = 0; i < 16; i++) w.mundo.set(`${60 + i % 4},63,${Math.floor(i / 4)}`, "sand");
	const areia = [...w.mundo.keys()].map((c) => { const [x, y, z] = c.split(",").map(Number); return { x: x!, y: y!, z: z! }; });
	const ctx = w.contexto(), { blocos, quebrar } = ctx.corpo;
	let pegou = 0;
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 0.5, soltaItem: true })),
		quebrar: async (p: Pos) => { const era = w.estado(p) === "sand"; await quebrar(p); if (era) { pegou++; w.dar([["sand", 1]]); } },
		varrer: async () => ({ dimensao: "overworld", raio: 5, pedacos: [], pontos: [], achados: areia.filter((p) => w.estado(p) === "sand").map((p) => ({ ...p, id: "sand", exposto: true })) }),
	});
	Object.assign(ctx.memoria, { buscar: () => [] });
	await coletar(ctx, "sand", 24, ["sand"], undefined, 6);
	assert.equal(pegou, 8, ctx.diario.join("; "));
	assert.ok(w.eu.x < 20, `foi até ${w.eu.x}`);
});
