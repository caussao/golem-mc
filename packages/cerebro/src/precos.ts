import type Anthropic from "@anthropic-ai/sdk";

/** Dólares por 1 milhão de tokens. `escrita` é a do cache de 1 hora, o único que usamos. */
interface Tabela { entrada: number; saida: number; leitura: number; escrita: number }

/** Preços consultados em 28/12/2026. Só entram modelos com esforço ajustável e saída estruturada. */
const PRECOS: Readonly<Record<string, Tabela & { longo?: Tabela }>> = {
	"claude-haiku-5-5": {
		entrada: 0.1, saida: 0.5, leitura: 0.01, escrita: 0.2,
		longo: { entrada: 0.5, saida: 2.5, leitura: 0.05, escrita: 1 },
	},
	"claude-sonnet-5-6": { entrada: 2, saida: 10, leitura: 0.1, escrita: 4 },
	"claude-opus-5-5": { entrada: 4, saida: 20, leitura: 0.2, escrita: 8 },
	"claude-opus-5-6": { entrada: 4, saida: 20, leitura: 0.2, escrita: 8 },
};
/** Acima disso, a chamada inteira usa o preço `longo`. */
const LONGO = 100_000;

export const MODELOS: readonly string[] = Object.keys(PRECOS);

export type Uso = Pick<Anthropic.Usage, "input_tokens" | "output_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens">;

export function custo(modelo: string, uso: Uso): number {
	const preco = PRECOS[modelo];
	if (!preco) throw new Error(`Não sei o preço do modelo "${modelo}"`);
	const escrita = uso.cache_creation_input_tokens ?? 0;
	const leitura = uso.cache_read_input_tokens ?? 0;
	const t = uso.input_tokens + escrita + leitura > LONGO ? preco.longo ?? preco : preco;
	return (uso.input_tokens * t.entrada + escrita * t.escrita + leitura * t.leitura + uso.output_tokens * t.saida) / 1e6;
}

/** O máximo que a chamada pode custar. Um token nunca tem menos de 1 byte, então o tamanho em bytes é um teto seguro. */
export function piorCaso(modelo: string, corpo: unknown, maximoDeSaida: number): number {
	const entrada = Buffer.byteLength(JSON.stringify(corpo)) + 1000;
	return custo(modelo, { input_tokens: 0, cache_creation_input_tokens: entrada, cache_read_input_tokens: 0, output_tokens: maximoDeSaida });
}
