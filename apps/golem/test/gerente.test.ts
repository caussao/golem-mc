import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Corpo, Fala } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../src/gerente.ts";
import type { Modo } from "../src/ordens.ts";

const donos = [{ nome: "Ana", uuid: "a" }, { nome: "Beto", uuid: "b" }];

/** Um corpo parado em um mundo vazio. Anota tudo o que mexeria no jogo. */
function mundoVazio() {
	const acoes: string[] = [];
	const ditos: string[] = [];
	const falas: Fala[] = [];
	const fixos: Record<string, unknown> = {
		estado: { x: 0.5, y: 64, z: 0.5, vida: 20, vidaMaxima: 20, fome: 20, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: 0 },
		inventario: [], blocos: [], entidades: [], ir: false,
		varrer: { dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] },
		navegacao: { ativa: false, estado: "", restante: 0, distancia: 0, movimento: "" },
		janela: { aberta: false, tipo: "", tamanho: 0, itens: [] },
	};
	const corpo = new Proxy({}, {
		get: (_, nome: string) => async (...args: unknown[]) => {
			if (nome === "ouvir") return falas.splice(0);
			if (nome === "falar") return void ditos.push(String(args[0]));
			if (["ir", "quebrar", "colocar", "atacar", "teclas"].includes(nome)) acoes.push(nome);
			return fixos[nome];
		},
	}) as Corpo;
	return { corpo, acoes, ditos, dizer: (de: string, texto: string) => falas.push({ de, texto, sistema: false }) };
}

async function comGerente(modo: Modo, ms: number, roteiro: (m: ReturnType<typeof mundoVazio>, g: Gerente) => Promise<void>) {
	const m = mundoVazio();
	const memoria = new Memoria(":memory:");
	const g = new Gerente({ corpo: m.corpo, memoria, jogo: new Jogo([], new Map(), new Map()), donos, modo });
	const rodando = g.rodar();
	try {
		await dormir(100);
		await roteiro(m, g);
		await dormir(ms);
	} finally {
		g.encerrar();
		await rodando;
		memoria.fechar();
	}
	return m;
}

test("ajudante sem pedidos não sai do lugar", async () => {
	const m = await comGerente("ajudante", 1500, async () => {});
	assert.deepEqual(m.acoes, []);
});

test("autônomo sem pedidos age por conta própria", async () => {
	const m = await comGerente("autonomo", 2500, async () => {});
	assert.ok(m.acoes.length > 0);
});

test("quem não é dono é ignorado; dono manda parar e trocar de modo", async () => {
	const m = await comGerente("autonomo", 300, async (mundo, g) => {
		mundo.dizer("Intruso", "modo ajudante");
		await dormir(600);
		assert.equal(g.modo, "autonomo");
		assert.equal(mundo.ditos.length, 0);
		mundo.dizer("Ana", "para");
		await dormir(900);
		assert.equal(g.pausado, true);
		mundo.dizer("Beto", "modo ajudante");
		await dormir(900);
		assert.equal(g.modo, "ajudante");
	});
	assert.match(m.ditos[0]!, /^Ana, parei/);
	assert.match(m.ditos[1]!, /^Beto, modo ajudante/);
});
