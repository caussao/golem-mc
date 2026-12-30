import assert from "node:assert/strict";
import { test } from "node:test";
import { irPara } from "../src/mover.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Chegou por `/tp` até um colega deitado: está na cabeceira, com a parede de um lado e um baú do outro. */
async function naCamaDo(colega: boolean, prazo = 20) {
	const m = new MundoFalso({ x: 0.5, y: 64.5625, z: 0.5 }), ctx = m.contexto();
	m.mundo.set("0,64,0", "white_bed[facing=north,part=head]");
	m.mundo.set("0,64,1", "white_bed[facing=north,part=foot]");
	for (const [x, z] of [[-1, 0], [-1, 1], [0, -1]]) for (const y of [64, 65]) m.mundo.set(`${x},${y},${z}`, "oak_planks");
	for (const y of [64, 65]) m.mundo.set(`1,${y},0`, "chest");
	const estado = ctx.corpo.estado.bind(ctx.corpo), ir = ctx.corpo.ir.bind(ctx.corpo), teclas = ctx.corpo.teclas.bind(ctx.corpo);
	const eu = { x: 0.5, y: 64.5625, z: 0.5 }, quebrados: string[] = [];
	let solto = false;
	Object.assign(ctx.corpo, {
		estado: async () => ({ ...await estado(), ...(solto ? {} : eu) }),
		varrer: async () => ({ pontos: [{ x: 0, y: 64, z: 0, id: "white_bed" }, { x: 0, y: 64, z: 1, id: "white_bed" }], limitado: false }),
		entidades: async (_: number, especies: string[]) => colega && especies.includes("player") ? [{ id: "c", tipo: "player", especie: "player", x: 0.5, y: 64.6875, z: 0.5, vida: 20, distancia: 0.1 }] : [],
		// Da cabeceira o navegador não acha saída; do pé, sim.
		ir: async (...a: Parameters<typeof ir>) => {
			if (!solto && eu.z < 1) return false;
			solto = true;
			return ir(...a);
		},
		teclas: async (t: { frente?: boolean }) => { if (t.frente && m.mira && m.mira.z > 1) eu.z = 1.5; return teclas(t); },
		quebrar: async (p: { x: number; y: number; z: number }) => { quebrados.push(`${p.x},${p.y},${p.z}`); m.mundo.set(`${p.x},${p.y},${p.z}`, "air"); },
	});
	const erro = await irPara(ctx, { x: 1.5, y: 64, z: 3.5 }, { alcance: 1, prazo }).then(() => undefined, (x: Error) => x.message);
	return { erro, quebrados, diario: ctx.diario.join("\n") };
}

test("em cima da cama de um colega, sai pelo pé dela sem desarmá-la", async () => {
	const { erro, quebrados, diario } = await naCamaDo(true);
	assert.equal(erro, undefined, diario);
	assert.deepEqual(quebrados, []);
	assert.doesNotMatch(diario, /estou deitado/);
});

test("deitado na sua, levanta", async () => {
	assert.match((await naCamaDo(false, 2)).diario, /estou deitado/);
});
