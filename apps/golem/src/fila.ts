import type { Tarefa } from "@golem/cerebro";
import type { Expedicao } from "@golem/habilidades";
import type { Memoria } from "@golem/memoria";

export interface Dono { nome: string; uuid: string }
/** Por onde o pedido chegou: é por ali que ele avisa quando termina. */
export type Via = "chat" | "terminal";

/** Uma tarefa e o quanto dela já foi feito. Vai para o disco, para retomar certo depois de uma queda. */
export interface Andamento {
	tarefa: Tarefa;
	/** Total a ter no inventário. Fixado ao começar. */
	meta?: number;
	/** Bichos já caçados ou itens já entregues. */
	feito?: number;
	/** Já conseguiu tudo; falta levar. Sem isto, entregar parte faria ele coletar de novo. */
	entregando?: boolean;
	/** Já passou no estoque para esvaziar a mochila antes de sair. */
	aliviou?: boolean;
	/** Parou de arrumar para fazer um baú: até ele ficar pronto, a mochila não se esvazia. */
	faltaBau?: true;
	/** Quantos colegas estavam sem cama quando ele saiu atrás de lã. */
	semCama?: number;
	/** Quantas camas faltavam à equipe toda quando ele começou. */
	faltavam?: number;
	/** Das camas que ele busca, quantas vão para casas em obra. */
	dasCasas?: number;
	tomouRumo?: true;
	/** A ida a um bioma longe, quando por perto já procuraram. */
	viagem?: Expedicao;
	/** Quantos dos itens da mesma viagem ele já tentou. */
	extras?: number;
	/** Quantos tinha ao começar a entregar. Se ainda está aqui ao voltar, o programa caiu no meio, e a diferença já saiu. */
	levava?: number;
	/** A construção que este pedido ergue ou conserta. */
	obra?: number;
	falhas: number;
	/** Quantas vezes morreu fazendo isto. */
	mortes?: number;
	/** Erros seguidos que não são da tarefa, como uma resposta estranha do jogo. */
	erros?: number;
}

export interface Trabalho extends Andamento {
	id: number;
	autor: Dono;
	texto: string;
	via: Via;
	criado: number;
	/** Veio do chefe da equipe: a chave da entrega. */
	equipe?: string;
}

/** Como a fila era gravada na fase 1. */
interface Antigo { pedido?: { tipo: "ter" | "fazer"; item: string; quantidade: number } }

/** Pedidos dos donos, por ordem de chegada. Fica em disco a cada mudança. */
export class Fila {
	readonly #memoria: Memoria;
	#itens: Trabalho[];
	#proximo: number;

	constructor(memoria: Memoria) {
		this.#memoria = memoria;
		const salvo = memoria.guardado<{ itens: (Trabalho & Antigo)[]; proximo: number }>("fila");
		this.#itens = (salvo?.itens ?? []).map(({ pedido, ...t }) =>
			pedido ? { ...t, via: "chat", tarefa: { tipo: "obter", modo: pedido.tipo, item: pedido.item, quantidade: pedido.quantidade, entregar: false } } : t);
		this.#proximo = salvo?.proximo ?? 1;
	}

	get itens(): readonly Trabalho[] {
		return this.#itens;
	}

	get atual(): Trabalho | undefined {
		return this.#itens[0];
	}

	/**
	 * Entra por ordem de quando o pedido foi feito: a IA pode demorar a ler um, e quem falou depois não passa
	 * na frente. O que já está sendo feito (`fazendo`) não perde a vez.
	 */
	entrar(autor: Dono, texto: string, tarefa: Tarefa, via: Via = "chat", criado = Date.now(), fazendo?: number): Trabalho {
		const t: Trabalho = { id: this.#proximo++, autor, texto, tarefa, via, criado, falhas: 0 };
		const antes = this.#itens.findLastIndex((x) => x.criado <= criado || x.id === fazendo);
		this.#itens.splice(antes + 1, 0, t);
		this.salvar();
		return t;
	}

	/** Passa na frente de tudo: "para com isso e faz uma casa". */
	naFrente(id: number): void {
		this.#itens = [...this.#itens.filter((t) => t.id === id), ...this.#itens.filter((t) => t.id !== id)];
		this.salvar();
	}

	sair(id: number): void {
		this.#itens = this.#itens.filter((t) => t.id !== id);
		this.salvar();
	}

	/** Cada um cancela o que pediu; o principal cancela o de qualquer um. Devolve os que saíram. */
	cancelar(quem: Dono, principal: Dono | undefined, id?: number): Trabalho[] {
		const pode = (t: Trabalho) => t.autor.uuid === quem.uuid || (id !== undefined && quem.uuid === principal?.uuid);
		const saem = this.#itens.filter((t) => (id === undefined || t.id === id) && pode(t));
		this.#itens = this.#itens.filter((t) => !saem.includes(t));
		this.salvar();
		return saem;
	}

	salvar(): void {
		this.#memoria.guardar("fila", { itens: this.#itens, proximo: this.#proximo });
	}
}
