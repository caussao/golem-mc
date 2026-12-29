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
	/** Respostas que um teste troca no meio do caminho. */
	const trocar: Record<string, () => unknown> = {};
	const corpo = new Proxy({}, {
		get: (_, nome: string) => async (...args: unknown[]) => {
			if (trocar[nome]) return trocar[nome]();
			if (nome === "ouvir") return falas.splice(0);
			if (nome === "falar") return void ditos.push(String(args[0]));
			if (["ir", "quebrar", "colocar", "atacar", "teclas"].includes(nome)) acoes.push(nome);
			return fixos[nome];
		},
	}) as Corpo;
	return { corpo, acoes, ditos, fixos, trocar, dizer: (de: string, texto: string, uuid?: string) => falas.push({ de, texto, sistema: false, ...(uuid ? { uuid } : {}) }) };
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

const obter = (item: string): Ordem => ({ tipo: "trabalho", tarefa: { tipo: "obter", modo: "ter", item, quantidade: 1, entregar: false } });

test("uma frase lida devagar não passa por cima de quem falou depois, e nenhum pedido some", async () => {
	const { cerebro } = cerebroFalso(async () => { await dormir(400); return [{ tipo: "modo", modo: "autonomo" }, { tipo: "vem" }, obter("coal")]; });
	await comGerente("ajudante", 0, async (_, g) => {
		const lenta = g.pedir(donos[0]!, LIVRE);
		await dormir(50);
		await g.pedir(donos[1]!, "modo ajudante");
		await g.pedir(donos[1]!, "para");
		await g.pedir(donos[1]!, "explora");
		const r = await lenta;
		assert.equal(g.modo, "ajudante");
		assert.equal(g.pausado, true);
		assert.match(r, /recebi outra ordem depois/);
		assert.deepEqual(g.fila.itens.map((t) => t.autor.nome), ["Ana", "Beto"], "por ordem de quem falou primeiro");
	}, { cerebro });
});

test("cancela sem número também vale para a frase que a IA está lendo; com número, não", async () => {
	const { cerebro } = cerebroFalso(async (_p, sinal) => { await dormir(300); sinal?.throwIfAborted(); return [obter("coal")]; });
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(donos[1]!, "para");
		const a = g.pedir(donos[0]!, LIVRE);
		await dormir(50);
		await g.pedir(donos[0]!, "cancela 7");
		assert.match(await a, /anotei/);
		const b = g.pedir(donos[0]!, LIVRE);
		await dormir(50);
		await g.pedir(donos[0]!, "cancela");
		assert.match(await b, /deixei de lado/);
		assert.equal(g.fila.itens.length, 0);
	}, { cerebro });
});

test("todas as ordens de uma frase longa entram", async () => {
	const { cerebro } = cerebroFalso(async () => Array.from({ length: 10 }, () => obter("coal")));
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(donos[1]!, "para");
		await g.pedir(donos[0]!, LIVRE);
		assert.equal(g.fila.itens.length, 10);
	}, { cerebro });
});

test("um erro que se repete não trava a fila, e quem pediu fica sabendo", async () => {
	const m = await comGerente("ajudante", 0, async (mundo, g) => {
		mundo.trocar.inventario = () => { throw new Error("posição inválida"); };
		g.fila.entrar(donos[0]!, "pega carvão", (obter("coal") as Extract<Ordem, { tipo: "trabalho" }>).tarefa);
		await dormir(6500);
		assert.equal(g.fila.itens.length, 0);
	});
	assert.ok(m.ditos.some((d) => /^Ana, desisti: pega carvão\. Motivo: posição inválida/.test(d)), m.ditos.join("|"));
});

test("a ponte falhando enquanto ele renasce não derruba o programa", async () => {
	await comGerente("ajudante", 0, async (mundo, g) => {
		mundo.fixos.estado = { ...(mundo.fixos.estado as object), vida: 0 };
		await dormir(700);
		mundo.trocar.estado = () => { throw new Error("a ponte não respondeu"); };
		await dormir(2500);
		delete mundo.trocar.estado;
		mundo.fixos.estado = { ...(mundo.fixos.estado as object), vida: 20 };
		await dormir(1800);
		assert.equal(g.mortes, 1);
		assert.equal(g.atividade, "esperando um pedido");
	});
});

test("pedido impossível não é sinal de que está preso", async () => {
	const notas: string[] = [];
	await comGerente("ajudante", 0, async (_, g) => {
		for (const l of ["mina velha", "torre alta"]) await g.pedir(donos[0]!, `vai pra ${l}`);
		await dormir(3500);
		assert.equal(g.fila.itens.length, 0);
	}, { registrar: (t) => notas.push(t) });
	assert.ok(notas.some((n) => n.includes("não sei onde fica")), notas.join("|"));
	assert.ok(!notas.some((n) => n.includes("preso")));
});

test("resposta longa: a continuação nunca começa com uma barra", async () => {
	const texto = `${"a".repeat(225)} /kill ${"b".repeat(200)}`;
	const { cerebro } = cerebroFalso(async () => [{ tipo: "responder", texto }]);
	const m = await comGerente("ajudante", 0, async (mundo) => { mundo.dizer("Ana", LIVRE); await dormir(800); }, { cerebro });
	assert.ok(m.ditos.length > 1);
	assert.ok(m.ditos.every((d) => !d.startsWith("/") && d.length <= 256));
});
