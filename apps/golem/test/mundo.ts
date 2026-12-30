/** Um mundo e um cérebro de mentira, para testar o gerente inteiro sem jogo e sem IA. */
import { setTimeout as dormir } from "node:timers/promises";
import { type Ajustes, type Cerebro, type Ordem, SemIA } from "@golem/cerebro";
import type { Corpo, Fala } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente, type OpcoesGerente } from "../src/gerente.ts";
import type { Modo } from "../src/ordens.ts";

export const donos = [{ nome: "Ana", uuid: "a" }, { nome: "Beto", uuid: "b" }];

/** Um corpo parado em um mundo vazio. Anota tudo o que mexeria no jogo. */
export function mundoVazio() {
	const acoes: string[] = [];
	const ditos: string[] = [];
	const falas: Fala[] = [];
	const fixos: Record<string, unknown> = {
		estado: { x: 0.5, y: 64, z: 0.5, vida: 20, vidaMaxima: 20, fome: 20, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: 0 },
		inventario: [], vestido: [], blocos: [], entidades: [], nomesAVista: [], ir: false,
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
	return { avisar: (texto: string) => falas.push({ texto, sistema: true }), corpo, acoes, ditos, fixos, trocar, dizer: (de: string, texto: string, uuid?: string) => falas.push({ de, texto, sistema: false, ...(uuid ? { uuid } : {}) }) };
}

export async function comGerente(modo: Modo, ms: number, roteiro: (m: ReturnType<typeof mundoVazio>, g: Gerente, memoria: Memoria) => Promise<void>, extras: Partial<OpcoesGerente> = {}) {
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

/** Um cérebro com respostas prontas. Conta as chamadas. */
export function cerebroFalso(entender: (frase: string, sinal?: AbortSignal) => Promise<Ordem[]>, rever?: () => Promise<Ajustes>, projetar?: Cerebro["projetar"], socorrer?: Cerebro["socorrer"]) {
	const chamadas = { entender: 0, rever: 0, conversa: [] as readonly string[] };
	const cerebro: Cerebro = {
		entender: (p, sinal) => { chamadas.entender++; chamadas.conversa = p.conversa ?? []; return entender(p.frase, sinal); },
		mandar: () => Promise.reject(new SemIA("desligada")),
		conduzir: () => Promise.reject(new SemIA("desligada")),
		rever: () => { chamadas.rever++; return rever ? rever() : Promise.reject(new SemIA("fora-do-ar")); },
		socorrer: socorrer ?? (() => Promise.reject(new SemIA("teto"))),
		projetar: projetar ?? (() => Promise.reject(new SemIA("teto"))),
		gasto: () => ({ hora: 0, dia: 0, vidaPropriaDia: 0, total: 0, chamadas: 0, tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 } }),
	};
	return { cerebro, chamadas };
}
