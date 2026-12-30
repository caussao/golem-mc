import type { Dono } from "../../golem/src/fila.ts";
import { chamarPorta } from "../../golem/src/cliente.ts";
import type { RetratoDaEquipe, TarefaDeEquipe } from "../../golem/src/equipe.ts";
import type { LugarDeBau } from "@golem/construcao";

/** Como o chefe fala com um Golem. O `id` não muda quando ele religa. */
export interface Contato {
	readonly id: string;
	retrato(): Promise<RetratoDaEquipe>;
	entregar(t: TarefaDeEquipe): Promise<void>;
	soltar(chave: string): Promise<void>;
	mudarBaus?(baus: LugarDeBau[]): Promise<void>;
	/** Uma frase, como se o dono tivesse falado com ele. */
	pedir(dono: Dono, frase: string): Promise<string>;
}

/** Pela porta local de cada Golem, com o segredo que ele grava ao ligar. */
export function pelaPorta(arquivo: string): Contato {
	return {
		id: arquivo,
		retrato: () => chamarPorta(arquivo, "GET /equipe", undefined, 5000),
		entregar: async (tarefa) => void await chamarPorta(arquivo, "POST /equipe", { tarefa }, 30_000),
		mudarBaus: async (baus) => void await chamarPorta(arquivo, "POST /equipe", { baus }),
		soltar: async (chave) => void await chamarPorta(arquivo, "POST /equipe", { soltar: chave }),
		pedir: async (dono, frase) => (await chamarPorta<{ resposta: string }>(arquivo, "POST /pedir", { dono: dono.nome, frase }, 60_000)).resposta,
	};
}
