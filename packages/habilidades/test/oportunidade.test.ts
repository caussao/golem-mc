import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, Entidade, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { anotarToco } from "../src/bosque.ts";
import { CABE_EM_UMA, vagasNoFogo } from "../src/fabricar.ts";
import { Oportunidades } from "../src/oportunidade.ts";
import { MundoFalso } from "./mundo-falso.ts";

const eu = { x: 0.5, y: 64, z: 0.5, dimensao: "overworld", noChao: true, naAgua: false, vida: 20, vidaMaxima: 20, fome: 20 };
interface Cena { bosque?: string; minerios?: (Pos & { id: string; exposto: boolean })[]; vivos?: Partial<Entidade>[]; caidos?: Partial<Entidade>[]; gente?: Partial<Entidade>[]; tem?: [string, number][]; vida?: number; solta?: boolean; lava?: boolean; estado?: string; toco?: string }

async function vale(c: Cena, pode = true): Promise<boolean> {
	const corpo = {
		estado: async () => ({ ...eu, vida: c.vida ?? 20 }),
		inventario: async () => (c.tem ?? []).map(([item, quantidade], espaco) => ({ item, quantidade, espaco })),
		varrer: async (_: number, ids: readonly string[]) => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: (c.minerios ?? []).filter((b) => ids.includes(b.id)) }),
		entidades: async (_: number, tipos: readonly string[] = []) => ((tipos.includes("item") ? c.caidos : tipos.includes("player") ? c.gente : c.vivos) ?? []).map((v, i) => ({ uuid: String(i), x: 4, y: 64, z: 0, distancia: 4, especie: "passive", ...v })),
		blocos: async (ps: readonly Pos[], ferramenta?: boolean) => ps.map((p) => ({ ...p, id: ferramenta ? c.minerios?.[0]?.id ?? "stone" : c.lava ? "lava" : p.y < 64 ? "stone" : "air", ar: p.y >= 64, carregado: true, altura: p.y < 64 ? 1 : 0, soltaItem: c.solta ?? true, estado: c.estado ?? "" }) as Bloco),
	} as unknown as Corpo;
	const memoria = new Memoria(":memory:");
	const ctx = { ...new MundoFalso({ x: 0, y: 64, z: 0 }).contexto(), corpo, memoria };
	if (c.toco) anotarToco(ctx, eu.dimensao, c.toco, [{ x: 10, y: 64, z: 0 }]);
	if (c.bosque) memoria.lembrar({ tipo: "recurso", chave: "arvores-do-bosque", dimensao: eu.dimensao, x: 300, y: 64, z: 0, dados: { especies: c.bosque } });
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

test("árvore de uma espécie que o bosque da vila não tem vale o desvio, até haver mudas dela guardadas", async () => {
	const cerejeira = { minerios: [{ x: 12, y: 66, z: 0, id: "cherry_leaves", exposto: true }] }, bosque = "oak,birch";
	assert.equal(await vale({ ...cerejeira, bosque }), true);
	assert.equal(await vale(cerejeira), false, "sem bosque");
	assert.equal(await vale({ ...cerejeira, bosque: "birch,cherry,oak" }), false, "já tem no bosque");
	assert.equal(await vale({ ...cerejeira, bosque, tem: [["cherry_sapling", 2]] }), false, "já leva as mudas");
	assert.equal(await vale({ minerios: [{ ...cerejeira.minerios[0]!, x: 40 }], bosque }), false, "longe");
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
	assert.equal(await vale({ caidos: [caido("oak_sapling")], tem: [["birch_sapling", 9]] }), true);
	assert.equal(await vale({ caidos: [caido("oak_sapling")], tem: [["oak_sapling", 4]] }), false, "já tem com que replantar");
});

test("passando por um pé cortado com a muda daquela árvore, replanta", async () => {
	assert.equal(await vale({ toco: "oak_log", tem: [["oak_sapling", 1]] }), true);
	assert.equal(await vale({ toco: "oak_log", tem: [["birch_sapling", 1]] }), false);
	assert.equal(await vale({ toco: "dark_oak_log", tem: [["dark_oak_sapling", 1]] }), true);
	assert.equal(await vale({ tem: [["oak_sapling", 1]] }), false);
});

test("carvão no caminho: tira uma parte do veio, segue a tarefa e não volta ao resto", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const veio: Pos[] = [];
	for (let x = 2; x <= 5; x++) for (let y = 63; y <= 67; y++) veio.push({ x, y, z: 0 });
	for (const p of veio) m.mundo.set(`${p.x},${p.y},${p.z}`, "coal_ore");
	const memoria = new Memoria(":memory:");
	const ctx = Object.assign(m.contexto(), { memoria });
	const { blocos, quebrar } = ctx.corpo;
	const agora = Date.now;
	let passou = 0, tirados = 0;
	Object.assign(ctx.corpo, {
		blocos: async (ps: readonly Pos[], f?: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 3, soltaItem: true })),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: veio.filter((p) => m.estado(p) === "coal_ore").map((p) => ({ ...p, id: "coal_ore", exposto: true })) }),
		// Cada um leva dois segundos e meio, sem que o teste espere por eles.
		quebrar: async (p: Pos) => { if (m.estado(p) === "coal_ore") { tirados++; passou += 2_500; m.dar([["coal", 1]]); } await quebrar(p); },
	});
	Date.now = () => agora() + passou;
	try {
		const o = new Oportunidades(ctx, { pode: () => true });
		assert.equal(await o.ver(), true);
		await o.pegar();
		assert.ok(tirados >= 6 && tirados <= 10, `tirou ${tirados} de ${veio.length}`);
		assert.match(ctx.diario.join("; "), /o desvio rendeu \d+ coal em \d+ s/);
		passou += 10_000;
		assert.equal(await o.ver(), false, "o resto do veio fica");
	} finally {
		Date.now = agora;
		memoria.fechar();
	}
});
