import assert from "node:assert/strict";
import { test } from "node:test";
import { projetoDoCampo } from "@golem/construcao";
import type { Entidade } from "@golem/corpo";
import { type Campo, cercado, cercaDe, cuidarDoRebanho, mais } from "../src/index.ts";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Um cercado de pé, com estes bichos dentro. Trigo dá cria; tesoura dá lã, uma vez por ovelha. */
async function criar(bicho: string, quantos: number, mochila: [string, number][]) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, projetoDoCampo({ campo: "cercado", bicho, tamanho: "pequena" }));
	assert.equal(r, "pronto");
	m.itens.clear();
	m.dar(mochila);
	const campo = { ...obra, pedido: { campo: "cercado", bicho }, fase: "pronta" } as Campo, cerca = cercaDe(campo);
	const vivos = new Map(Array.from({ length: quantos }, (_, i) => [`b${i}`, mais(cerca.min, 2 + (i % 4) + 0.5, 1, 2 + Math.floor(i / 4) + 0.5)]));
	const peladas = new Set<string>(), comeram = new Set<string>(), pedidos: string[] = [];
	const d = (p: { x: number; y: number; z: number }) => Math.hypot(p.x - m.eu.x, p.y - m.eu.y, p.z - m.eu.z);
	Object.assign(ctx.corpo, {
		entidades: async (raio: number, especies?: string[]) => (especies && !especies.includes("passive") ? [] : [...vivos].map(([uuid, p]) => ({ uuid, tipo: bicho, especie: "passive", ...p, distancia: d(p) }) as Entidade).filter((x) => x.distancia < raio)),
		atacar: async (uuid: string) => { if (vivos.delete(uuid)) m.dar([["beef", 2]]); return true; },
		usarNaEntidade: async (uuid: string) => {
			const mao = m.barra[m.mao] ?? "";
			if (mao === "shears" && bicho === "sheep" && !peladas.has(uuid)) { peladas.add(uuid); m.dar([["white_wool", 2]]); }
			if (mao === "wheat" && !comeram.has(uuid)) { comeram.add(uuid); m.dar([["wheat", -1]]); }
			return true;
		},
	});
	const meios = { salvar: () => {}, avancar: async (ps: readonly { tipo: string; item: string; quantidade: number }[]) => {
		for (const p of ps) { pedidos.push(`${p.quantidade} ${p.item}`); if (p.item === "chest") return "andou" as const; m.dar([[p.item, p.quantidade - (m.itens.get(p.item) ?? 0)]]); }
		return "pronto" as const;
	} };
	return { m, ctx, campo, cerca, vivos, peladas, comeram, pedidos, cuidar: () => cuidarDoRebanho(ctx, campo, meios) };
}

test("ovelhas: alimenta, tosquia todas e não mata nenhuma", async () => {
	const c = await criar("sheep", 5, [["wheat", 8], ["shears", 1]]);
	assert.equal(await c.cuidar(), "pronto");
	assert.deepEqual([c.peladas.size, c.comeram.size, c.vivos.size], [5, 5, 5], "quem já estava lá quando ele chegou também come: outro pode ter trazido");
	assert.equal(c.m.itens.get("white_wool"), 10);
	assert.equal(cercado(c.cerca, c.m.eu), false, "saiu");
	assert.match(c.m.estado(c.cerca.porteira), /open=false|gate\[facing=\w+\]/);
});

test("sem trigo, as ovelhas que já há são tosquiadas mesmo assim; com vaca, ele diz o que falta", async () => {
	const c = await criar("sheep", 3, [["shears", 1]]);
	assert.equal(await c.cuidar(), "pronto");
	assert.deepEqual([c.peladas.size, c.comeram.size], [3, 0]);
	const v = await criar("cow", 3, []);
	await assert.rejects(v.cuidar(), /preciso de trigo/);
});

test("vacas: quatro adultas ficam para dar cria, e só o que passa disso vira carne; filhote não se abate", async () => {
	const c = await criar("cow", 7, [["wheat", 10], ["iron_sword", 1]]);
	// Seis já crescidas e uma que nasceu agora há pouco.
	c.campo.bichos = Object.fromEntries([...c.vivos.keys()].map((u, i) => [u, i === 6 ? Date.now() : 1]));
	assert.equal(await c.cuidar(), "pronto");
	assert.equal(c.comeram.size, 4, "o trigo é só de quem fica");
	assert.equal(c.vivos.size, 5);
	assert.ok(c.vivos.has("b6"), "o filhote ficou");
	assert.equal(c.m.itens.get("beef"), 4);
});

test("o trigo dos bichos sai dos baús da vila, e a lã vai para eles", async () => {
	const c = await criar("sheep", 3, [["shears", 1]]);
	const bau = { ...mais(c.cerca.fora, 0, 0, -5), dimensao: "overworld" };
	const dados = { itens: { wheat: 7 } };
	Object.assign(c.ctx.memoria, { todos: (tipo: string) => (tipo === "bau" ? [{ id: 1, tipo: "bau", chave: "chest", ...bau, dados, esgotado: false }] : []) });
	c.ctx.memoria.guardar("meus", [`${bau.x},${bau.y},${bau.z}`]);
	assert.equal(await c.cuidar(), "andou");
	assert.deepEqual(c.pedidos, ["7 wheat"]);
	Object.assign(c.ctx.memoria, { todos: () => [] });
	c.ctx.memoria.guardar("estoque da equipe", [{ x: bau.x, y: bau.y, z: bau.z }]);
	await c.cuidar();
	assert.equal(c.comeram.size, 3);
	assert.ok(c.pedidos.includes("1 chest"), "sem baú de pé ele faz um, em vez de sair com a lã na mochila");
});
