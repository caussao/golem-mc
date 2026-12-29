import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, Pos } from "@golem/corpo";
import { chave } from "../src/contexto.ts";
import { abater, coletar, conhecerVeio, semOsDoFundo } from "../src/minerar.ts";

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
	await coletar(ctx, "cobblestone", 20, ["stone"]);
	assert.equal(tirados.length, 20, "nem uma a mais");
	assert.ok(olhadas <= 4, `${olhadas} varreduras`);
	assert.ok(tirados.some((c) => c.startsWith("3,")), "os de trás também saem");
	assert.ok(!tirados.includes("0,63,0") && !tirados.includes("2,64,2"), tirados.join(" "));
});
