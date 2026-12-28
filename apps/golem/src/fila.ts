import type { Memoria } from "@golem/memoria";
import type { Pedido } from "@golem/planejador";

export interface Dono { nome: string; uuid: string }
export interface Trabalho {
	id: number;
	autor: Dono;
	texto: string;
	pedido: Pedido;
	criado: number;
	/** Total a ter no inventário. Fixado ao começar, para retomar certo depois de uma queda. */
	meta?: number;
	falhas: number;
}

/** Pedidos dos donos, por ordem de chegada. Fica em disco a cada mudança. */
export class Fila {
	readonly #memoria: Memoria;
	#itens: Trabalho[];
	#proximo: number;

	constructor(memoria: Memoria) {
		this.#memoria = memoria;
		const salvo = memoria.guardado<{ itens: Trabalho[]; proximo: number }>("fila");
		this.#itens = salvo?.itens ?? [];
		this.#proximo = salvo?.proximo ?? 1;
	}

	get itens(): readonly Trabalho[] {
		return this.#itens;
	}

	get atual(): Trabalho | undefined {
		return this.#itens[0];
	}

	entrar(autor: Dono, texto: string, pedido: Pedido): Trabalho {
		const t: Trabalho = { id: this.#proximo++, autor, texto, pedido, criado: Date.now(), falhas: 0 };
		this.#itens.push(t);
		this.salvar();
		return t;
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
