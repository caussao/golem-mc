import assert from "node:assert/strict";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import type { Passo } from "@golem/planejador";
import type { Contexto } from "../src/contexto.ts";
import { type Fornada, fornadas, passarTempo, passoDaNoite, primeiroPossivel, salvarFornadas } from "../src/fornadas.ts";

const fornada: Fornada = { onde: { x: 0, y: 64, z: 0 }, dimensao: "overworld", item: "iron_ingot", quantidade: 3, faltaMs: 30_000, pus: true, falhas: 0 };

test("o relógio da fornada só anda com o Golem por perto, e o lembrete sai uma vez", () => {
	const ditos: string[] = [];
	const memoria = new Memoria(":memory:");
	const ctx = { memoria, registrar: (t: string) => ditos.push(t) } as unknown as Contexto;
	salvarFornadas(ctx, [fornada]);
	const aqui = (x: number, dimensao = "overworld") => ({ x, y: 64, z: 0, dimensao });
	passarTempo(ctx, aqui(10), 20_000);
	passarTempo(ctx, aqui(300), 60_000);
	passarTempo(ctx, aqui(10, "the_nether"), 60_000);
	assert.equal(fornadas(ctx)[0]!.faltaMs, 10_000);
	passarTempo(ctx, aqui(10), 10_000);
	passarTempo(ctx, aqui(10), 10_000);
	assert.deepEqual(ditos, ["lembrete: 3 iron_ingot prontos na fornalha"]);
	memoria.fechar();
});

test("pula o passo que depende do ferro no fogo e adianta o seguinte", () => {
	const receita = { id: "x", resultado: "iron_pickaxe", quantidade: 1, onde: "mesa", grade: [], largura: 3, cabeNoInventario: false } as const;
	const fabricar: Passo = { tipo: "fabricar", receita: { ...receita, grade: [] }, vezes: 1, escolha: ["iron_ingot", "stick"], mesa: true };
	const coletar: Passo = { tipo: "coletar", item: "raw_iron", quantidade: 2, blocos: ["iron_ore"], ferramentas: ["stone_pickaxe"] };
	const tem = new Map([["stick", 2], ["stone_pickaxe", 1]]);
	assert.equal(primeiroPossivel([fabricar, coletar], tem), coletar);
	assert.equal(primeiroPossivel([fabricar], tem), undefined);
	assert.equal(primeiroPossivel([fabricar], new Map(tem).set("iron_ingot", 1)), fabricar);
});

test("à noite a pedra vem antes da madeira, se a ferramenta dela já existe", () => {
	const madeira: Passo = { tipo: "coletar", item: "oak_log", quantidade: 40, blocos: ["oak_log"] };
	const pedra: Passo = { tipo: "coletar", item: "cobblestone", quantidade: 90, blocos: ["stone", "cobblestone"], ferramentas: ["stone_pickaxe"] };
	assert.equal(passoDaNoite([madeira, pedra], new Map([["stone_pickaxe", 1]])), pedra);
	assert.equal(passoDaNoite([madeira, pedra], new Map()), madeira);
	assert.equal(passoDaNoite([pedra, madeira], new Map()), pedra);
	assert.equal(passoDaNoite([], new Map()), undefined);
});
