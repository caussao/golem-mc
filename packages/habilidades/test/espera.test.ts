import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Corpo, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { ElosDaEquipe } from "../src/equipe.ts";
import { aproveitarEspera } from "../src/espera.ts";
import { MundoFalso } from "./mundo-falso.ts";

const fogo = { onde: { x: 0, y: 64, z: 0 }, dimensao: "overworld", item: "iron_ingot", quantidade: 6, faltaMs: 60_000, pus: true, falhas: 0 };

/** O que ele resolveu juntar, sem deixar que saia de fato: a coleta para na primeira olhada. */
async function escolha(achados: (Pos & { id: string; exposto: boolean })[], tem: [string, number][] = [], faltaMs = 60_000, emEquipe = false, monstros: Pos[] = []): Promise<string | undefined> {
	const ditos: string[] = [];
	const memoria = new Memoria(":memory:");
	const corpo = {
		estado: async () => ({ x: 1, y: 64, z: 0, dimensao: "overworld", vida: 20, vidaMaxima: 20, fome: 20, noChao: true }),
		vestido: async () => [],
		inventario: async () => tem.map(([item, quantidade], espaco) => ({ item, quantidade, espaco })),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: ditos.length > 0 ? [] : achados }),
		blocos: async (ps: readonly (Pos & { id?: string })[]) => ps.map((p) => ({ ...p, id: p.id ?? "air", soltaItem: true }) as unknown as Bloco),
		entidades: async (_: number, quais?: readonly string[]) => (quais?.includes("hostile") ? monstros : []).map((p, i) => ({ ...p, uuid: `m${i}`, tipo: "zombie", especie: "hostile", distancia: 8, vida: 20 })),
	} as unknown as Corpo;
	const ctx = { ...new MundoFalso({ x: 0, y: 64, z: 0 }).contexto(), corpo, memoria, registrar: (t: string) => void ditos.push(t), ...(emEquipe ? { equipe: { soltarTodas: () => {}, alheias: () => new Set() } as unknown as ElosDaEquipe } : {}) };
	const adiar = new Map<string, number>();
	try {
		await aproveitarEspera(ctx, { ...fogo, faltaMs }, adiar);
	} finally {
		memoria.fechar();
	}
	return /: (\w+)$/.exec(ditos[0] ?? "")?.[1];
}
const bloco = (id: string, x: number, exposto = true) => ({ id, x, y: 64, z: 3, exposto });

test("na espera da fornalha, escolhe o que falta, à vista e perto dela", async () => {
	assert.equal(await escolha([bloco("oak_log", 5), bloco("coal_ore", 8)]), "coal");
	assert.equal(await escolha([bloco("oak_log", 5), bloco("coal_ore", 8)], [["coal", 30]]), "oak_log");
	assert.equal(await escolha([bloco("coal_ore", 40)]), undefined, "longe, a fornalha pararia");
	assert.equal(await escolha([bloco("coal_ore", 8, false)]), undefined, "enterrado");
	assert.equal(await escolha([bloco("coal_ore", 8)], [], 5_000), undefined, "já está quase pronto");
	assert.equal(await escolha([bloco("iron_ore", 12, false)], [["coal", 30]], 160_000), "raw_iron", "numa espera longa dá tempo de cavar até ele");
	assert.equal(await escolha([bloco("oak_log", 28)], [], 160_000), "oak_log", "e de ir mais longe");
	assert.equal(await escolha([bloco("oak_log", 28)]), undefined);
	assert.equal(await escolha([bloco("stone", 5)], [["cobblestone", 64]]), undefined, "sozinho, uma pilha basta");
	assert.equal(await escolha([bloco("stone", 5)], [["cobblestone", 64]], 60_000, true), "cobblestone", "a vila leva centenas");
});

test("monstro na caverna de baixo não o deixa parado; no mesmo andar, só pega o que está ao lado do fogo", async () => {
	const comMonstro = (tronco: number, y: number) => escolha([bloco("oak_log", tronco)], [], 60_000, false, [{ x: 8, y, z: 0 }]);
	assert.equal(await comMonstro(12, 50), "oak_log");
	assert.equal(await comMonstro(12, 64), undefined);
	assert.equal(await comMonstro(3, 64), "oak_log");
});
