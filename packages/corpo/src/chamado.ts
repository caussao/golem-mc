import type { Evento } from "./ponte.ts";

export interface Chamado {
	/** Nome de quem falou. Quem usa precisa conferir se é um dono. */
	de: string;
	pedido: string;
}

/**
 * Lê um pedido no formato `@golem <pedido>`, só no começo da frase.
 *
 * O texto do evento vem como aparece na tela, `<Nome> frase`. O autor sai de `sender`, que é
 * preenchido pelo jogo; o que está escrito na frase nunca define quem falou.
 */
export function lerChamado(evento: Evento): Chamado | undefined {
	const { sender, kind, text, self } = evento.data;
	if (evento.type !== "chat" || kind !== "chat" || self === true) return undefined;
	if (typeof sender !== "string" || typeof text !== "string") return undefined;
	const nomeNaTela = /^<([^>]*)>\s*/.exec(text);
	const frase = nomeNaTela?.[1]?.includes(sender) ? text.slice(nomeNaTela[0].length) : text;
	const pedido = /^\s*@golem(?:[,:]\s*|\s+)(\S.*)$/is.exec(frase)?.[1]?.trim();
	return pedido ? { de: sender, pedido } : undefined;
}
