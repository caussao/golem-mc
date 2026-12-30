import type { Jogo, Pedido } from "@golem/planejador";

export type Modo = "autonomo" | "ajudante";
export type Ordem =
	| { tipo: "para" } | { tipo: "continua" } | { tipo: "vem" } | { tipo: "status" } | { tipo: "fila" }
	| { tipo: "cancela"; id?: number }
	| { tipo: "modo"; modo: Modo }
	| { tipo: "trabalho"; pedido: Pedido }
	| { tipo: "nao-entendi" };

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/**
 * Ordens que não precisam de IA. Frases livres ("faz uma casa perto do rio") chegam na fase 2.
 * Os itens são chamados pelo nome do jogo: `pega 3 iron_ingot`.
 */
export function lerOrdem(frase: string, jogo: Jogo): Ordem {
	const f = semAcento(frase).replace(/[.!?]+$/, "");
	const simples = /^(para|pare|continua|continue|vem|venha|status|fila)$/.exec(f)?.[1];
	if (simples) {
		const tipo = ({ pare: "para", continue: "continua", venha: "vem" } as Record<string, string>)[simples] ?? simples;
		return { tipo } as Ordem;
	}
	const cancela = /^cancela(?:r)?(?: #?(\d+))?$/.exec(f);
	if (cancela) return cancela[1] ? { tipo: "cancela", id: Number(cancela[1]) } : { tipo: "cancela" };
	const modo = /^modo (autonomo|ajudante)$/.exec(f)?.[1];
	if (modo) return { tipo: "modo", modo: modo as Modo };
	const trabalho = /^(pega|pegar|consegue|faz|fazer|tenha) (?:(\d{1,4}) )?([a-z_ ]+)$/.exec(f);
	if (trabalho) {
		const item = trabalho[3]!.trim().replace(/ /g, "_");
		if (jogo.conhece(item)) {
			return { tipo: "trabalho", pedido: { tipo: trabalho[1] === "tenha" ? "ter" : "fazer", item, quantidade: Math.max(1, Number(trabalho[2] ?? 1)) } };
		}
	}
	return { tipo: "nao-entendi" };
}
