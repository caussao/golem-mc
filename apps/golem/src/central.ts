import type { Gasto, Modo } from "@golem/cerebro";
import type { FaseDaObra, Vista } from "@golem/construcao";
import type { PortaDaEquipe } from "./equipe.ts";
import type { Dono } from "./fila.ts";

/** Uma construção, para o painel. */
export interface RetratoDaObra {
	id: number;
	nome: string;
	dono: string;
	/** `parada`: começou, não terminou e saiu da fila. */
	fase: FaseDaObra | "parada";
	/** O número do pedido na fila: é por ele que se aprova ou cancela. */
	pedido?: number;
	/** Blocos no lugar certo, na última conferência. */
	porcento?: number;
	/** Ausente quando não dá para saber. */
	faltam?: Record<string, number>;
	/** Há prévia para mostrar. Muda quando o desenho muda. */
	previa?: string;
}

/** Uma foto do Golem para o terminal e o painel. */
export interface Retrato {
	nome: string;
	modo: Modo;
	pausado: boolean;
	/** Uma pessoa joga por ele agora. */
	assumido?: boolean;
	/** Com raio-X ou só o que ele vê. */
	percepcao?: "total" | "justo";
	atividade: string;
	mortes: number;
	/** Ausente quando o jogo não respondeu. */
	corpo?: { vida: number; fome: number; dimensao: string; x: number; y: number; z: number };
	inventario: Record<string, number>;
	fila: { id: number; autor: string; texto: string; atual: boolean }[];
	metas: Record<string, number>;
	/** As que estão na fila e, depois, as mais novas. */
	obras: RetratoDaObra[];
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
	/** A imagem da obra em PNG, ou nada se ela não existe ou ainda não tem projeto. */
	previa(obra: number, vista: Vista): Buffer | undefined;
	/** Chama `ouvinte` a cada aviso novo. Devolve como parar de ouvir. */
	avisos(ouvinte: (a: Aviso) => void): () => void;
	/** Entrega o corpo a quem joga por ele, ou o pega de volta. Ausente em quem não tem corpo. */
	assumir?(sim: boolean): Promise<void>;
	/** Tarefas do chefe da equipe. Ausente em quem não as aceita. */
	readonly equipe?: PortaDaEquipe;
}
