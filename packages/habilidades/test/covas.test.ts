import assert from "node:assert/strict";
import { test } from "node:test";
import type { Obra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { avancarObra, prepararLuz } from "../src/index.ts";
import { acharCovas, type Chao } from "../src/covas.ts";
import { MundoFalso } from "./mundo-falso.ts";

const mapa = (de: Record<string, number>, id = "grass_block") => (x: number, z: number): Chao => ({ y: de[`${x},${z}`] ?? 63, id });
const area = { x: -8, z: -8, largura: 17, fundo: 17 };

test("cova é o buraco estreito e fundo; degrau, barranco e vala comprida não são", () => {
	const [poco] = acharCovas(area, mapa({ "0,0": 60 }));
	assert.deepEqual(poco?.tampas, [{ x: 0, y: 63, z: 0, id: "dirt" }]);
	// A escada de quem desce: o primeiro degrau é raso e fica.
	assert.deepEqual(acharCovas(area, mapa({ "0,0": 62, "1,0": 61, "2,0": 60 })).flatMap((c) => c.tampas.map((t) => t.x)), [1, 2]);
	assert.equal(acharCovas(area, mapa({ "0,0": 62 })).length, 0, "um degrau");
	const barranco = Object.fromEntries(Array.from({ length: 17 }, (_, x) => Array.from({ length: 4 }, (_, z) => [`${x - 8},${z}`, 58])).flat());
	assert.equal(acharCovas(area, mapa(barranco)).length, 0, "largo demais");
	assert.equal(acharCovas(area, mapa(Object.fromEntries(Array.from({ length: 17 }, (_, x) => [`${x - 8},0`, 58])))).length, 0, "vala do terreno");
	assert.equal(acharCovas(area, (x, z) => (x === 0 && z === 0 ? { y: 60, id: "dirt" } : { y: 63, id: "oak_planks" })).length, 0, "parede de gente");
	assert.equal(acharCovas(area, mapa({ "0,0": 60 }, "stone"))[0]!.tampas[0]!.id, "cobblestone");
});

/** Um campo claro, com a luz do próprio Golem. */
async function clareado() {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), onde = { x: -14, z: -14, largura: 29, fundo: 29 };
	const rodar = async () => {
		const luz = await prepararLuz(ctx, onde, 64);
		if (!luz.obra) return luz;
		const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "luz", pedido: { terreno: "luz" }, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", limpo: true, ...luz.obra };
		const avancar = async (ps: readonly { item: string; quantidade: number }[]) => {
			const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
			m.dar(falta);
			return falta.length === 0 ? "pronto" as const : "andou" as const;
		};
		let r = "";
		for (let i = 0; i < 200 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar });
		assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
		return luz;
	};
	await rodar();
	return { m, ctx, onde, rodar };
}
const furar = (m: MundoFalso, ps: readonly Pos[]) => { for (const p of ps) m.mundo.set(`${p.x},${p.y},${p.z}`, "air"); };

test("a luz de um campo já claro: repõe a tocha que caiu e fecha a cova escura com terra; claro, não faz nada", async () => {
	const { m, ctx, onde, rodar } = await clareado();
	const tochas = () => [...m.mundo].filter(([, e]) => e === "torch").map(([k]) => k);
	assert.deepEqual(await prepararLuz(ctx, onde, 64), { tochas: 0, escuros: 0, semJeito: 0 });
	const antes = tochas().length;
	m.mundo.set(tochas()[0]!, "air");
	// Uma escada de quem desceu: três degraus e o túnel.
	furar(m, [{ x: 5, y: 63, z: 5 }, { x: 6, y: 63, z: 5 }, { x: 6, y: 62, z: 5 }, { x: 7, y: 63, z: 5 }, { x: 7, y: 62, z: 5 }, { x: 7, y: 61, z: 5 }]);
	for (const [x, y] of [[8, 62], [8, 61], [8, 60], [9, 61], [9, 60], [9, 59], [10, 60], [10, 59], [10, 58], [11, 59], [11, 58], [11, 57], [12, 58], [12, 57], [12, 56]]) furar(m, [{ x: x!, y: y!, z: 5 }]);
	const luz = await rodar();
	assert.ok(luz.escuros > 0);
	assert.deepEqual([m.estado({ x: 6, y: 63, z: 5 }), m.estado({ x: 7, y: 63, z: 5 })], ["dirt", "dirt"]);
	assert.ok(tochas().length >= antes, `${tochas().length} de ${antes}`);
	assert.deepEqual(await prepararLuz(ctx, onde, 64), { tochas: 0, escuros: 0, semJeito: 0 });
});

test("não fecha a entrada da mina da vila, nem o buraco com alguém dentro", async () => {
	const { m, ctx, onde } = await clareado();
	const poco = [63, 62, 61, 60, 59, 58, 57, 56, 55, 54, 53, 52, 51, 50].map((y) => ({ x: 5, y, z: 5 }));
	furar(m, poco);
	const tampas = async () => (await prepararLuz(ctx, onde, 64)).obra?.projeto.blocos.filter((b) => b.estado === "dirt").length ?? 0;
	assert.equal(await tampas(), 1);
	const entidades = ctx.corpo.entidades.bind(ctx.corpo);
	ctx.corpo.entidades = (async () => [{ x: 5.5, y: 50, z: 5.5, tipo: "player" }]) as unknown as typeof ctx.corpo.entidades;
	assert.equal(await tampas(), 0);
	ctx.corpo.entidades = entidades;
	Object.assign(ctx, { equipe: { terras: [{ dimensao: "overworld", min: { x: 3, y: -64, z: 3 }, max: { x: 8, y: 320, z: 8 } }] } });
	assert.equal(await tampas(), 0);
});
