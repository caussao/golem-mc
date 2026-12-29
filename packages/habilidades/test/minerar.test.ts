import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, Pos } from "@golem/corpo";
import { chave } from "../src/contexto.ts";
import { conhecerVeio, semOsDoFundo } from "../src/minerar.ts";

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

test("areia no fundo do mar não conta; a da beira e a seca contam", async () => {
	const agua = new Set(["0,61,0", "0,62,0", "0,63,0", "1,61,0"]);
	const corpo = { blocos: async (ps: readonly Pos[]) => ps.map((p) => ({ ...p, id: agua.has(chave(p)) ? "water" : "air" }) as Bloco) } as unknown as Corpo;
	const areias = [{ x: 0, y: 60, z: 0 }, { x: 1, y: 60, z: 0 }, { x: 2, y: 63, z: 0 }];
	assert.deepEqual((await semOsDoFundo({ corpo }, areias)).map((b) => b.x), [1, 2]);
});
