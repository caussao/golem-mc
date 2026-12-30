import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { Memoria } from "@golem/memoria";
import { Jogo, type Receita } from "@golem/planejador";
import { comGerente, mundoVazio } from "./mundo.ts";

const assada = (resultado: string, de: string): Receita => ({ id: resultado, onde: "fornalha", resultado, quantidade: 1, largura: 1, grade: [[de]], cabeNoInventario: false });
const pedra = ["cobblestone"];
const jogo = new Jogo([
	assada("cooked_porkchop", "porkchop"),
	{ id: "furnace", onde: "mesa", resultado: "furnace", quantidade: 1, largura: 3, grade: [pedra, pedra, pedra, pedra, null, pedra, pedra, pedra, pedra], cabeNoInventario: false },
], new Map(), new Map());

const fornada = (item: string, faltaMs: number, x: number, pus = true) => ({ onde: { x, y: 64, z: 0 }, dimensao: "overworld", item, quantidade: 8, faltaMs, pus, falhas: 0 });

/** O que ele decidiu fazer nos primeiros instantes, de dia, com fome e com `itens` na mochila. */
async function decide(itens: Record<string, number>, fogos: ReturnType<typeof fornada>[], fome = 10, base?: { x: number }): Promise<string[]> {
	const memoria = new Memoria(":memory:");
	memoria.guardar("amanheceu", Date.now() - 60_000);
	memoria.guardar("fornadas", fogos);
	if (base) memoria.guardar("base", { x: base.x, y: 64, z: 0, dimensao: "overworld" });
	const mundo = mundoVazio();
	mundo.fixos.estado = { ...(mundo.fixos.estado as object), fome };
	mundo.fixos.inventario = Object.entries(itens).map(([item, quantidade], espaco) => ({ espaco, item, quantidade }));
	if (fogos[0]) {
		mundo.trocar.blocos = () => [{ ...fogos[0]!.onde, id: "furnace", estado: "furnace", carregado: true, ar: false, altura: 1, dureza: 3.5 }];
		mundo.fixos.janela = { aberta: true, tipo: "furnace", tamanho: 3, itens: [{ espaco: 0, item: "beef", quantidade: 8 }] };
	}
	const diario: string[] = [];
	await comGerente("autonomo", 0, async () => { await dormir(1_200); }, { corpo: mundo.corpo, memoria, jogo, registrar: (t) => diario.push(t) });
	return diario;
}
test("à noite, a fornada que ficou longe espera, e a de casa é buscada", async () => {
	const memoria = new Memoria(":memory:");
	memoria.guardar("amanheceu", Date.now() - 12 * 60_000);
	memoria.guardar("fornadas", [fornada("cooked_mutton", 0, 200), fornada("iron_ingot", 0, 3, false)]);
	const mundo = mundoVazio();
	mundo.trocar.blocos = () => [{ x: 3, y: 64, z: 0, id: "furnace", estado: "furnace", carregado: true, ar: false, altura: 1, dureza: 3.5 }];
	mundo.fixos.janela = { aberta: true, tipo: "furnace", tamanho: 3, itens: [] };
	const diario: string[] = [];
	await comGerente("autonomo", 0, async () => { await dormir(1_500); }, { corpo: mundo.corpo, memoria, jogo, registrar: (t) => diario.push(t) });
	assert.ok(diario.includes("busquei a fornada de iron_ingot"), diario.join("\n"));
	assert.ok(!diario.includes("busquei a fornada de cooked_mutton"));
});

test("mandado dormir pelo chefe, não vai antes buscar a fornada que ficou no fundo da mina", async () => {
	const buscou = async (mandado: boolean) => {
		const memoria = new Memoria(":memory:");
		memoria.guardar("amanheceu", Date.now() - 60_000);
		memoria.guardar("fornadas", [fornada("iron_ingot", 0, 60, false)]);
		const mundo = mundoVazio();
		let foi: boolean | undefined;
		mundo.trocar.blocos = () => [{ x: 60, y: 64, z: 0, id: "furnace", estado: "furnace", carregado: true, ar: false, altura: 1, dureza: 3.5 }];
		mundo.fixos.janela = { aberta: true, tipo: "furnace", tamanho: 3, itens: [] };
		await comGerente("ajudante", 0, async (_, g) => {
			if (mandado) g.equipe.receber({ chave: "v/d1", tipo: "dormir", texto: "dormir até amanhecer" });
			await dormir(1_200);
		}, { corpo: mundo.corpo, memoria, jogo, registrar: (t) => { if (t.includes("dormir")) foi ??= mundo.acoes.includes("ir"); } });
		// Sem cama ele desiste da ordem logo, e aí sim pode ir: vale o que fez até ali.
		return foi ?? mundo.acoes.includes("ir");
	};
	assert.deepEqual([await buscou(false), await buscou(true)], [true, false]);
});

const FERRAMENTAS = { stone_pickaxe: 1, stone_sword: 1, stone_axe: 1, stone_shovel: 1, crafting_table: 1, torch: 16, oak_log: 16, coal: 16, cobblestone: 64 };
const cacou = (d: string[]) => d.some((l) => l === "vontade: comida");
const fezFornalha = (d: string[]) => d.some((l) => l.includes("fabricar 1 furnace") && l.startsWith("assar carne"));

test("com pouca carne no fogo, não sai para caçar longe: espera ao lado da fornalha", async () => {
	assert.equal(cacou(await decide(FERRAMENTAS, [])), true, "sem nada no fogo ele caça");
	assert.equal(cacou(await decide(FERRAMENTAS, [fornada("cooked_beef", 60_000, 3)])), false, "a carne está a três passos");
	assert.equal(cacou(await decide(FERRAMENTAS, [fornada("cooked_beef", 60_000, 200)])), true, "a que ficou longe não o prende");
	assert.equal(cacou(await decide(FERRAMENTAS, [fornada("iron_ingot", 60_000, 3)], 3)), true, "morrendo de fome, ferro não o segura");
});

test("para pouca carne não faz outra fornalha com uma acesa ao lado; sem nenhuma, faz", async () => {
	const comPorco = { ...FERRAMENTAS, porkchop: 4 };
	assert.equal(fezFornalha(await decide(comPorco, [])), true, "sem nenhuma por perto");
	for (const x of [3, 24]) {
		const d = await decide(comPorco, [fornada("cooked_chicken", 81_000, x)]);
		assert.equal(fezFornalha(d), false, `a acesa, a ${x} blocos, demora 81 s, mas são quatro costeletas`);
		assert.ok(!d.some((l) => /fundir|não tenho furnace/.test(l)), "e não tenta fundir sem fornalha: " + d.join("\n"));
	}
	assert.equal(fezFornalha(await decide({ ...FERRAMENTAS, porkchop: 40 }, [fornada("cooked_chicken", 81_000, 3)])), true, "com muita coisa vale outra");
});

test("a pedido, sem saber onde há areia, não larga a carne que fica pronta logo: sai com ela na mochila", async () => {
	const foi = async (faltaMs: number) => {
		const memoria = new Memoria(":memory:");
		memoria.guardar("amanheceu", Date.now() - 60_000);
		memoria.guardar("fornadas", [fornada("cooked_porkchop", faltaMs, 3)]);
		const mundo = mundoVazio();
		mundo.trocar.blocos = () => [{ x: 3, y: 64, z: 0, id: "furnace", estado: "furnace", carregado: true, ar: false, altura: 1, dureza: 3.5 }];
		const comAreia = new Jogo([], new Map([["sand", "shovel"]]), new Map());
		const diario: string[] = [];
		await comGerente("ajudante", 0, async (_, g) => { g.fila.entrar({ nome: "Ana", uuid: "a" }, "areia", { tipo: "obter", modo: "ter", item: "sand", quantidade: 3, entregar: false }); await dormir(1_500); }, { corpo: mundo.corpo, memoria, jogo: comAreia, registrar: (t) => diario.push(t) });
		return diario;
	};
	const saiu = (d: string[]) => d.some((l) => l.includes("coletar 3 sand"));
	const curta = await foi(20_000), longa = await foi(120_000);
	assert.equal(saiu(curta), false, curta.join("\n"));
	assert.equal(saiu(longa), true, longa.join("\n"));
});
