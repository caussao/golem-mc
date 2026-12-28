import type { Gasto, Modo } from "@golem/cerebro";
import type { Dono } from "./fila.ts";

/** Uma foto do Golem para o terminal e o painel. */
export interface Retrato {
	nome: string;
	modo: Modo;
	pausado: boolean;
	atividade: string;
	mortes: number;
	/** Ausente quando o jogo não respondeu. */
	corpo?: { vida: number; fome: number; dimensao: string; x: number; y: number; z: number };
	inventario: Record<string, number>;
	fila: { id: number; autor: string; texto: string; atual: boolean }[];
	metas: Record<string, number>;
	/** Ausente quando a IA está desligada. */
	gasto?: Gasto;
	donos: string[];
}

export interface Aviso {
	quando: number;
	/** `fala`: dito a um dono. `diario`: o que ele está fazendo. */
	tipo: "fala" | "diario";
	texto: string;
}

/** O que o terminal e o painel podem fazer. As regras são as mesmas do chat. */
export interface Central {
	readonly donos: readonly Dono[];
	retrato(): Promise<Retrato>;
	/** Atende como se o dono tivesse falado. Devolve a resposta imediata; o resto chega por `avisos`. */
	pedir(dono: Dono, frase: string): Promise<string>;
	/** Chama `ouvinte` a cada aviso novo. Devolve como parar de ouvir. */
	avisos(ouvinte: (a: Aviso) => void): () => void;
}
