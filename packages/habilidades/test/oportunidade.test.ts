import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, Entidade, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { anotarToco } from "../src/bosque.ts";
import { CABE_EM_UMA, vagasNoFogo } from "../src/fabricar.ts";
import { Oportunidades } from "../src/oportunidade.ts";
import { MundoFalso } from "./mundo-falso.ts";

const eu = { x: 0.5, y: 64, z: 0.5, dimensao: "overworld", noChao: true, naAgua: false, vida: 20, vidaMaxima: 20, fome: 20 };
interface Cena { minerios?: (Pos & { id: string; exposto: boolean })[]; vivos?: Partial<Entidade>[]; caidos?: Partial<Entidade>[]; gente?: Partial<Entidade>[]; tem?: [string, number][]; vida?: number; solta?: boolean; lava?: boolean; estado?: string; toco?: string }

async function vale(c: Cena, pode = true): Promise<boolean> {
	const corpo = {
		estado: async () => ({ ...eu, vida: c.vida ?? 20 }),
		inventario: async () => (c.tem ?? []).map(([item, quantidade], espaco) => ({ item, quantidade, espaco })),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: c.minerios ?? [] }),
		entidades: async (_: number, tipos: readonly string[] = []) => ((tipos.includes("item") ? c.caidos : tipos.includes("player") ? c.gente : c.vivos) ?? []).map((v, i) => ({ uuid: String(i), x: 4, y: 64, z: 0, distancia: 4, especie: "passive", ...v })),
		blocos: async (ps: readonly Pos[], ferramenta?: boolean) => ps.map((p) => ({ ...p, id: ferramenta ? c.minerios?.[0]?.id ?? "stone" : c.lava ? "lava" : p.y < 64 ? "stone" : "air", ar: p.y >= 64, carregado: true, altura: p.y < 64 ? 1 : 0, soltaItem: c.solta ?? true, estado: c.estado ?? "" }) as Bloco),
	} as unknown as Corpo;
	const memoria = new Memoria(":memory:");
	const ctx = { ...new MundoFalso({ x: 0, y: 64, z: 0 }).contexto(), corpo, memoria };
	if (c.toco) anotarToco(ctx, eu.dimensao, c.toco, [{ x: 10, y: 64, z: 0 }]);
	try {
		return await new Oportunidades(ctx, { pode: () => pode }).ver();
	} finally {
		memoria.fechar();
	}
}
const minerio = (id: string, x: number, exposto = true) => ({ x, y: 64, z: 0, id, exposto });

test("minério à mostra e perto vale o desvio; longe, enterrado ou sobrando, não", async () => {
	assert.equal(await vale({ minerios: [minerio("emerald_ore", 12)] }), true);
	assert.equal(await vale({ minerios: [minerio("emerald_ore", 12, false)] }), false);
	assert.equal(await vale({ minerios: [minerio("iron_ore", 5)] }), true);
	assert.equal(await vale({ minerios: [minerio("iron_ore", 12)] }), false);
	assert.equal(await vale({ minerios: [minerio("iron_ore", 5)], tem: [["raw_iron", 30], ["iron_ingot", 10]] }), false);
	assert.equal(await vale({ minerios: [minerio("diamond_ore", 5)], solta: false }), false, "sem picareta que sirva");
	assert.equal(await vale({ minerios: [minerio("diamond_ore", 5)], lava: true }), false, "lava encostada");
});

test("muda de cenoura: só a madura, da horta de aldeões, e até ter com que começar", async () => {
	const c: Cena = { minerios: [minerio("carrots", 5)], estado: "carrots[age=7]", vivos: [{ tipo: "villager", distancia: 20 }] };
	assert.equal(await vale(c), true);
	assert.equal(await vale({ ...c, estado: "carrots[age=3]" }), false, "ainda verde");
	assert.equal(await vale({ ...c, vivos: [] }), false, "sem aldeão, é de alguém");
	assert.equal(await vale({ ...c, tem: [["carrot", 4]] }), false, "já tem muda");
});

test("bicho no caminho: só com pouca comida, sem monstro por perto e sem estar ferido", async () => {
	const vaca = { tipo: "cow" };
	assert.equal(await vale({ vivos: [vaca] }), true);
	assert.equal(await vale({ vivos: [vaca], tem: [["cooked_beef", 16]] }), false);
	assert.equal(await vale({ vivos: [vaca, { tipo: "zombie", especie: "hostile" }] }), false);
	assert.equal(await vale({ vivos: [vaca, { tipo: "enderman", especie: "hostile" }] }), true, "enderman quieto não é perigo");
	assert.equal(await vale({ vivos: [vaca], vida: 8 }), false);
	assert.equal(await vale({ vivos: [vaca] }, false), false, "quem chamou não espera");
	assert.equal(await vale({ vivos: [{ tipo: "sheep" }], tem: [["cooked_beef", 16]] }), true, "ainda falta lã para a cama");
});

test("a mesma fornalha recebe até 16 itens; longe ou cheia, não", () => {
	const f = { onde: { x: 0, y: 64, z: 0 }, dimensao: "overworld", item: "iron_ingot", quantidade: 2, faltaMs: 1, pus: true, falhas: 0 };
	assert.equal(vagasNoFogo(f, eu), CABE_EM_UMA - 2);
	assert.equal(vagasNoFogo({ ...f, quantidade: 16 }, eu), 0);
	assert.equal(vagasNoFogo(f, { ...eu, x: 60 }), 0);
	assert.equal(vagasNoFogo(f, { ...eu, dimensao: "the_nether" }), 0);
});

test("o que ficou no chão: apanha o que é útil, e deixa lixo, o que está com um colega e as coisas de quem morreu", async () => {
	const caido = (id: string): Partial<Entidade> => ({ tipo: "item", especie: "item", item: { id, quantidade: 3 } });
	assert.equal(await vale({ caidos: [caido("oak_log")] }), true);
	assert.equal(await vale({ caidos: [caido("cobblestone")] }), false);
	assert.equal(await vale({ caidos: [caido("oak_log")], gente: [{ tipo: "player", especie: "player", x: 5 }] }), false);
	assert.equal(await vale({ caidos: [caido("oak_log"), caido("iron_pickaxe")] }), false);
});

test("passando por um pé cortado com a muda daquela árvore, replanta", async () => {
	assert.equal(await vale({ toco: "oak_log", tem: [["oak_sapling", 1]] }), true);
	assert.equal(await vale({ toco: "oak_log", tem: [["birch_sapling", 1]] }), false);
	assert.equal(await vale({ toco: "dark_oak_log", tem: [["dark_oak_sapling", 1]] }), true);
	assert.equal(await vale({ tem: [["oak_sapling", 1]] }), false);
});
