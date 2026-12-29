import assert from "node:assert/strict";
import { test } from "node:test";
import type { Corpo, Estado, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { type Contexto, Falha } from "../src/contexto.ts";
import { planosPerto } from "../src/fabricar.ts";
import { encostadosNaAgua } from "../src/minerar.ts";
import { PuloInutil } from "../src/mover.ts";
import { dormirAgora, emCercado, irAoLugar, podeCacar, sobras, temNome } from "../src/passeios.ts";

const ALTURA: Readonly<Record<string, number>> = { oak_fence: 1.5, stone: 1, dirt: 1, oak_planks: 1, oak_fence_gate: 1.5 };

/** Chão de terra em y 63 e os blocos dados por cima. */
function mundo(blocos: Record<string, string>, meus: string[] = []) {
	const memoria = new Memoria(":memory:");
	memoria.guardar("meus", meus);
	const corpo = {
		estado: async () => ({ x: 0, y: 64, z: 0, dimensao: "overworld" }),
		blocos: async (ps: Pos[]) => ps.map((p) => {
			const id = blocos[`${p.x},${p.y},${p.z}`] ?? (p.y <= 63 ? "dirt" : "air");
			return { ...p, id, carregado: true, ar: id === "air", altura: ALTURA[id] ?? 0 };
		}),
	} as unknown as Corpo;
	return { memoria, corpo } as unknown as Contexto;
}
const quadrado = (raio: number, id: string, alturas = [64]) => Object.fromEntries(
	Array.from({ length: raio * 2 + 1 }, (_, i) => i - raio).flatMap((i) => [[i, -raio], [i, raio], [-raio, i], [raio, i]])
		.flatMap(([x, z]) => alturas.map((y) => [`${x},${y},${z}`, id])));
const VACA = { x: 0.5, y: 64, z: 0.5 };

test("reconhece bicho preso em cercado e deixa de fora o que está solto", async () => {
	const cerca = quadrado(4, "oak_fence");
	assert.equal(await emCercado(mundo(cerca), VACA), true);
	assert.equal(await emCercado(mundo({ ...cerca, "4,64,0": "oak_fence_gate" }), VACA), true);
	assert.equal(await emCercado(mundo({ ...cerca, "4,64,0": "air" }), VACA), false, "cerca com abertura");
	assert.equal(await emCercado(mundo({}), VACA), false, "campo aberto");
	assert.equal(await emCercado(mundo(cerca), { x: 9.5, y: 64, z: 0.5 }), false, "do lado de fora");
	assert.equal(await emCercado(mundo(quadrado(3, "oak_planks", [64, 65])), VACA), true, "celeiro");
	assert.equal(await emCercado(mundo(quadrado(3, "oak_planks")), VACA), false, "parede de um bloco se pula");
	assert.equal(await emCercado(mundo(quadrado(3, "stone", [64, 65])), VACA), false, "buraco natural");
});

test("o cercado do próprio Golem não protege", async () => {
	const cerca = quadrado(4, "oak_fence");
	assert.equal(await emCercado(mundo(cerca, Object.keys(cerca)), VACA), false);
});

test("distingue nome dado de nome da espécie, em qualquer idioma", () => {
	const v = (uuid: string, nome: string, tipo = "cow") => ({ uuid, nome, tipo });
	assert.equal(temNome([v("1", "Cow")], "1"), false);
	assert.equal(temNome([v("1", "Polar Bear", "polar_bear")], "1"), false);
	assert.equal(temNome([v("1", "Mimosa"), v("2", "Cow")], "1"), true);
	assert.equal(temNome([v("1", "Vaca"), v("2", "Vaca")], "1"), false);
	assert.equal(temNome([v("1", "Vaca")], "1"), true, "na dúvida, poupa");
	assert.equal(temNome([], "1"), true, "sem ver, poupa");
});

test("recusa gente, aldeão e bicho que pode ter dono", () => {
	for (const b of ["player", "villager", "wolf", "cat", "horse", "parrot", "llama", "camel", "mule", "donkey"]) assert.throws(() => podeCacar(b), Falha, b);
	for (const b of ["cow", "sheep", "zombie"]) assert.doesNotThrow(() => podeCacar(b));
});

test("outra dimensão é recusada com explicação", async () => {
	await assert.rejects(irAoLugar(mundo({}), { x: 5, y: 64, z: 5, dimensao: "the_nether" }), /fica no Nether e eu estou no mundo normal/);
});

test("ao guardar tudo, ficam ferramentas, um pouco de comida e de blocos", () => {
	const itens = new Map([["iron_pickaxe", 2], ["bread", 5], ["cobblestone", 100], ["iron_ingot", 3], ["torch", 9], ["cooked_beef", 40]]);
	assert.deepEqual(sobras(itens), ["cobblestone", "iron_ingot", "cooked_beef"]);
});

test("percebe o pulo inútil pelo corpo: cavar, subir e nadar não contam", () => {
	const e = (y: number, noChao: boolean, x = 0.7, naAgua = false) => ({ x, y, z: 0.5, noChao, naAgua }) as Estado;
	const ver = (passos: Estado[]) => { const p = new PuloInutil(); return passos.map((s, i) => p.ver(s, i * 150)).at(-1)!; };
	const pulos = Array.from({ length: 16 }, (_, i) => e(67 + [0, 0.8, 1.2, 0.8][i % 4]!, i % 4 === 0));
	assert.ok(ver(pulos) > 1500);
	assert.equal(ver(pulos.map((s) => ({ ...s, noChao: true, y: 67 }))), 0, "cavando com os pés no chão");
	assert.equal(ver([...pulos, ...Array.from({ length: 8 }, () => e(67, true))]), 0, "pulou à toa, depois parou para cavar");
	assert.equal(ver(pulos.map((s) => ({ ...s, naAgua: true }))), 0, "nadando");
	assert.equal(ver(pulos.map((s, i) => ({ ...s, x: i * 0.5 }))), 0, "andando aos pulos");
	assert.equal(ver(pulos.map((s, i) => ({ ...s, y: s.y + Math.floor(i / 4) }))), 0, "subindo um bloco por pulo");
	assert.equal(ver(Array.from({ length: 16 }, (_, i) => e(67 + i * 0.35, false))), 0, "subindo uma escada de mão");
	assert.equal(ver(Array.from({ length: 16 }, (_, i) => e(75 - i * 0.35, false))), 0, "descendo uma escada de mão");
});

test("acha onde pôr a cama ou a bancada em terreno torto, e nunca na água", async () => {
	// Tudo é água no nível dele, menos uma faixa seca de três blocos um degrau acima.
	const seco = new Set(["3,65,0", "4,65,0", "5,65,0"]);
	const corpo = { blocos: async (ps: Pos[]) => ps.map((p) => {
		const solido = p.y < 64 || seco.has(`${p.x},${p.y + 1},${p.z}`);
		return { ...p, carregado: true, id: solido ? "stone" : p.y === 64 ? "water" : "air", estado: "", ar: !solido && p.y > 64, altura: solido ? 1 : 0, dureza: 1 };
	}) } as unknown as Corpo;
	const p = { x: 0, y: 64, z: 0 };
	assert.deepEqual((await planosPerto({ corpo }, p, 2)).map((c) => `${c.x},${c.y},${c.z}`), ["3,65,0", "5,65,0"]);
	assert.equal((await planosPerto({ corpo }, p, 1)).length, 3);
	assert.equal((await planosPerto({ corpo }, p, 3)).length, 0);
});

test("sabe quais blocos têm água encostada", async () => {
	const corpo = { blocos: async (ps: Pos[]) => ps.map((p) => ({ ...p, id: p.x > 5 ? "water" : "stone" })) } as unknown as Corpo;
	const lista = [{ x: 0, y: 60, z: 0 }, { x: 5, y: 60, z: 0 }, { x: 4, y: 60, z: 0 }];
	assert.deepEqual([...await encostadosNaAgua({ corpo }, lista)], ["5,60,0"]);
	assert.equal((await encostadosNaAgua({ corpo }, [])).size, 0);
});

test("de dia, a ordem de dormir arma a cama e já marca onde ele renasce; sem cama, diz que é dia", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const cena = async (cama: boolean, opcoes?: { ficar: boolean }) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) m.mundo.set(`${x},63,${z}`, "stone");
		if (cama) m.dar([["brown_bed", 1]]);
		const memoria = new Memoria(":memory:");
		memoria.guardar("amanheceu", Date.now() - 60_000);
		const ctx = { ...m.contexto(), memoria } as unknown as Contexto;
		const clicou: string[] = [];
		const usarEm = ctx.corpo.usarEm.bind(ctx.corpo);
		Object.assign(ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }), usarEm: async (p: Pos) => { clicou.push(m.estado(p).split("[")[0]!); return usarEm(p); } });
		const erro = await dormirAgora(ctx, opcoes).then(() => undefined, (e: Error) => e.message);
		const dele = memoria.guardado<Pos>("cama");
		const la = dele && m.estado(dele).split("[")[0];
		memoria.fechar();
		return { erro, clicou, la };
	};
	const posta = await cena(true, { ficar: true });
	assert.equal(posta.erro, undefined);
	assert.ok(posta.clicou.includes("brown_bed"), posta.clicou.join());
	assert.equal(posta.la, "brown_bed", "a cama fica posta e lembrada");
	assert.match((await cena(false, { ficar: true })).erro!, /ainda é de dia/);
	assert.match((await cena(true)).erro!, /ainda é de dia/, "por conta própria, só à noite");
});
