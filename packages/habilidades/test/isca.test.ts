import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pos } from "@golem/corpo";
import { levarParaLonge } from "../src/isca.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Um Golem ao lado das camas, um colega com ele, e um monstro do lado de fora. `segue`: o monstro vem atrás. */
async function cena({ segue = true, colega = true, vida = 20, tipo = "creeper", ocupado = false } = {}) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), cama = { x: 1, y: 64, z: 0 };
	const monstro = { uuid: "c1", tipo, x: 6.5, y: 64, z: 0.5, distancia: 6, vida: 20 };
	let rumo: Pos | undefined, chegou = false;
	const antes = ctx.corpo.estado.bind(ctx.corpo), ditos: string[] = [];
	const passo = (de: { x: number; z: number }, ate: { x: number; z: number }, n: number) => {
		const d = Math.hypot(ate.x - de.x, ate.z - de.z);
		if (d > n) { de.x += (ate.x - de.x) / d * n; de.z += (ate.z - de.z) / d * n; }
	};
	Object.assign(ctx.corpo, {
		estado: async () => ({ ...await antes(), vida }),
		ir: async (p: Pos) => { rumo ??= p; return true; },
		navegacao: async () => ({ ativa: rumo !== undefined && !chegou }),
		parar: async () => { rumo = undefined; },
		entidades: async () => {
			// Cada leitura é um instante: ele anda dois blocos e meio, e o monstro dois.
			if (rumo) { passo(m.eu, rumo, 2.5); chegou = Math.hypot(rumo.x - m.eu.x, rumo.z - m.eu.z) <= 3; if (segue) passo(monstro, m.eu, 2); }
			return [{ ...monstro }, { uuid: "beto", tipo: "player", nome: "Beto", x: 2.5, y: 64, z: 2.5, distancia: 2 }];
		},
		falar: async (t: string) => { ditos.push(t); Object.assign(m.eu, { x: 2.5, z: 2.5 }); },
	});
	const pegas: string[] = [];
	Object.assign(ctx, { equipe: {
		colegas: () => colega ? [{ nome: "Beto", x: 2.5, y: 64, z: 2.5, dimensao: "overworld", quando: Date.now() }] : [],
		alheias: () => new Map(), pegar: (k: string) => { pegas.push(k); return !ocupado; }, soltar: (k: string) => { pegas.push(`-${k}`); },
	} });
	const levou = await levarParaLonge(ctx, cama, monstro as never, 8);
	return { levou, ditos, pegas, longe: Math.hypot(monstro.x - cama.x, monstro.z - cama.z), diario: ctx.diario.join("\n") };
}

test("creeper parado ao lado das camas: um só o leva para longe e volta de /tp até quem ficou", async () => {
	const r = await cena();
	assert.equal(r.levou, true, r.diario);
	assert.ok(r.longe > 14, `${r.longe}`);
	assert.deepEqual(r.ditos, ["/tp Beto"]);
	assert.deepEqual(r.pegas, ["isca:cama", "-isca:cama"]);
});

test("se o monstro não vem atrás, ele volta logo e diz que não deu", async () => {
	const r = await cena({ segue: false });
	assert.deepEqual([r.levou, r.ditos], [false, ["/tp Beto"]], r.diario);
});

test("não sai quem está ferido, quem não tem para quem voltar, nem o segundo; e de esqueleto, só com armadura", async () => {
	for (const o of [{ vida: 8 }, { colega: false }, { ocupado: true }, { tipo: "skeleton" }]) {
		const r = await cena(o);
		assert.deepEqual([r.levou, r.ditos], [false, []], JSON.stringify(o));
	}
});
