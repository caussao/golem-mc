import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { type Ajustes, type Cerebro, type Ordem, SemIA } from "@golem/cerebro";
import type { Corpo, Fala } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente, type OpcoesGerente } from "../src/gerente.ts";
import type { Modo } from "../src/ordens.ts";
import { metas, projeto } from "../src/revisor.ts";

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
	return { corpo, acoes, ditos, dizer: (de: string, texto: string, uuid?: string) => falas.push({ de, texto, sistema: false, ...(uuid ? { uuid } : {}) }) };
}

async function comGerente(modo: Modo, ms: number, roteiro: (m: ReturnType<typeof mundoVazio>, g: Gerente, memoria: Memoria) => Promise<void>, extras: Partial<OpcoesGerente> = {}) {
	const m = mundoVazio();
	const memoria = new Memoria(":memory:");
	const g = new Gerente({ corpo: m.corpo, memoria, jogo: new Jogo([], new Map(), new Map()), donos, modo, ...extras });
	const rodando = g.rodar();
	try {
		await dormir(100);
		await roteiro(m, g, memoria);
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

/** Um cérebro com respostas prontas. Conta as chamadas. */
function cerebroFalso(entender: (frase: string, sinal?: AbortSignal) => Promise<Ordem[]>, rever?: () => Promise<Ajustes>) {
	const chamadas = { entender: 0, rever: 0 };
	const cerebro: Cerebro = {
		entender: (p, sinal) => { chamadas.entender++; return entender(p.frase, sinal); },
		rever: () => { chamadas.rever++; return rever ? rever() : Promise.reject(new SemIA("fora-do-ar")); },
		gasto: () => ({ hora: 0, dia: 0, vidaPropriaDia: 0, total: 0, chamadas: 0, tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 } }),
	};
	return { cerebro, chamadas };
}
const LIVRE = "xablau, dá um jeito nisso aí pra gente";

test("frase livre vira ordens pela IA; as conhecidas nem chegam a ela", async () => {
	const { cerebro, chamadas } = cerebroFalso(async () => [{ tipo: "modo", modo: "autonomo" }, { tipo: "responder", texto: "deixa comigo" }]);
	const m = await comGerente("ajudante", 300, async (mundo, g) => {
		mundo.dizer("Ana", "status");
		mundo.dizer("Ana", LIVRE);
		await dormir(900);
		assert.equal(g.modo, "autonomo");
	}, { cerebro });
	assert.equal(chamadas.entender, 1);
	assert.ok(m.ditos.some((d) => d.includes("deixa comigo")));
});

test("para age enquanto a IA pensa, e a resposta atrasada é descartada", async () => {
	const { cerebro } = cerebroFalso(async () => { await dormir(1500); return [{ tipo: "continua" }]; });
	await comGerente("autonomo", 0, async (mundo, g) => {
		mundo.dizer("Ana", LIVRE);
		await dormir(500);
		mundo.dizer("Beto", "para");
		await dormir(900);
		assert.equal(g.pausado, true);
		await dormir(1200);
		assert.equal(g.pausado, true);
	}, { cerebro });
});

test("sem IA, avisa o motivo e segue atendendo", async () => {
	const { cerebro } = cerebroFalso(() => Promise.reject(new SemIA("teto")));
	await comGerente("ajudante", 0, async (_, g) => {
		assert.match(await g.pedir(donos[0]!, LIVRE), /limite de gasto/);
		assert.match(await g.pedir(donos[0]!, "status"), /Vida 20/);
	}, { cerebro });
});

test("pelo /golem vale o UUID, não o nome", async () => {
	await comGerente("autonomo", 0, async (mundo, g) => {
		mundo.dizer("Ana", "para", "outra-pessoa");
		await dormir(700);
		assert.equal(g.pausado, false);
		mundo.dizer("AnaComNomeNovo", "para", "a");
		await dormir(700);
		assert.equal(g.pausado, true);
	});
});

test("pedido do terminal responde no terminal, e não no chat", async () => {
	const avisos: string[] = [];
	const m = await comGerente("ajudante", 0, async (_, g) => {
		g.avisos((a) => avisos.push(a.texto));
		assert.match(await g.pedir(donos[1]!, "para"), /^parei/);
		assert.match(await g.pedir(donos[1]!, "fila"), /vazia/);
		const r = await g.retrato();
		assert.deepEqual([r.pausado, r.donos, r.corpo?.vida], [true, ["Ana", "Beto"], 20]);
	});
	assert.deepEqual(m.ditos, []);
	assert.ok(avisos.some((a) => a.includes("Beto pediu")));
});

test("a revisão muda metas e propõe projeto só no modo autônomo, sem passar por cima do dono", async () => {
	const ajustes: Ajustes = {
		pesos: [], metas: [{ item: "torch", quantidade: 64 }, { item: "coal", quantidade: 20 }], motivo: "teste",
		projeto: { nome: "minerar", tarefas: [{ tipo: "obter", modo: "ter", item: "coal", quantidade: 5, entregar: true }] },
	};
	for (const modo of ["autonomo", "ajudante"] as const) {
		const { cerebro, chamadas } = cerebroFalso(async () => [], async () => ajustes);
		await comGerente(modo, 0, async (_, g, memoria) => {
			memoria.guardar("metas", { torch: { quantidade: 8, de: "dono" } });
			await dormir(1300);
			assert.equal(chamadas.rever > 0, modo === "autonomo");
			assert.equal(metas(memoria).torch?.quantidade, 8);
			assert.equal(metas(memoria).coal?.quantidade, modo === "autonomo" ? 20 : undefined);
			if (modo === "ajudante") assert.equal(projeto(memoria), undefined);
			assert.ok(g);
		}, { cerebro, intervaloRevisao: 300 });
	}
});

test("vem depois de um trabalho espera a vez; antes, vale na hora", async () => {
	const { cerebro } = cerebroFalso(async () => [{ tipo: "trabalho", tarefa: { tipo: "explorar" } }, { tipo: "vem" }, { tipo: "para" }]);
	await comGerente("ajudante", 0, async (_, g) => {
		const r = await g.pedir(donos[0]!, LIVRE);
		assert.deepEqual(g.fila.itens.map((t) => t.tarefa.tipo), ["explorar", "vir"]);
		assert.equal(g.pausado, false);
		assert.match(r, /quando eu terminar/);
	}, { cerebro });
});
