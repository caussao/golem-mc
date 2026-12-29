import type { Fala } from "./corpo.ts";
import type { Evento } from "./ponte.ts";

export interface Chamado {
	/** Nome de quem falou. Quem usa precisa conferir se é um dono. */
	de: string;
	pedido: string;
}

/**
 * Lê um pedido no formato `@golem <pedido>`, só no começo da frase. Com vários Golems no mundo, cada um atende
 * por `nomes`: o dele e os que valem para todos.
 *
 * O texto do evento vem como aparece na tela, `<Nome> frase`. O autor sai de `sender`, que é
 * preenchido pelo jogo; o que está escrito na frase nunca define quem falou.
 */
export function lerChamado(evento: Evento, nomes: readonly string[] = ["golem"]): Chamado | undefined {
	const { sender, kind, text, self } = evento.data;
	if (evento.type !== "chat" || kind !== "chat" || self === true) return undefined;
	if (typeof sender !== "string" || typeof text !== "string") return undefined;
	const nomeNaTela = /^<([^>]*)>\s*/.exec(text);
	const frase = nomeNaTela?.[1]?.includes(sender) ? text.slice(nomeNaTela[0].length) : text;
	const [, nome, pedido] = /^\s*@(\w{1,16})(?:[,:]\s*|\s+)(\S.*)$/s.exec(frase) ?? [];
	return nome && pedido && nomes.some((n) => n.toLowerCase() === nome.toLowerCase()) ? { de: sender, pedido: pedido.trim() } : undefined;
}

/**
 * A marca do começo é a prova de origem. Ninguém digita `§` no jogo, e o golem-guard descarta toda
 * mensagem do servidor ao Golem que tenha U+E6A1 e não seja um pedido conferido por ele.
 */
const PEDIDO = /^\u00A7\uE6A1\[golem-guard\] pedido ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) (\S{1,16}): ([^\p{Cc}\p{Zl}\p{Zp}\u00A7\uE6A1]+)$/u;

/** Lê um `/golem <pedido>` repassado pelo golem-guard, que já conferiu o UUID de quem pediu. */
export function lerPedidoDoServidor(evento: Evento): Fala | undefined {
	const { text, overlay } = evento.data;
	if (evento.type !== "system_message" || overlay !== false || typeof text !== "string") return undefined;
	const [, uuid, de, texto] = PEDIDO.exec(text) ?? [];
	return uuid && de && texto ? { de, uuid, texto, sistema: false } : undefined;
}
