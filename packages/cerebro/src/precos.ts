import type Anthropic from "@anthropic-ai/sdk";

/** Dólares por 1 milhão de tokens. `escrita` é a do cache de 1 hora, o único que usamos. */
interface Tabela { entrada: number; saida: number; leitura: number; escrita: number }

/** O de outro serviço. Sem saber se ele tem cache, tudo o que entra conta pelo preço cheio. */
export type Preco = Pick<Tabela, "entrada" | "saida">;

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

export function custo(modelo: string, uso: Uso, outro?: Preco): number {
	const preco: Tabela & { longo?: Tabela } | undefined = outro ? { ...outro, leitura: outro.entrada, escrita: outro.entrada } : PRECOS[modelo];
	if (!preco) throw new Error(`Não sei o preço do modelo "${modelo}"`);
	const escrita = uso.cache_creation_input_tokens ?? 0;
	const leitura = uso.cache_read_input_tokens ?? 0;
	const t = uso.input_tokens + escrita + leitura > LONGO ? preco.longo ?? preco : preco;
	return (uso.input_tokens * t.entrada + escrita * t.escrita + leitura * t.leitura + uso.output_tokens * t.saida) / 1e6;
}

/** Cada 28×28 pixels são um token; imagem maior que o limite é reduzida pela API antes de contar. */
const MAIOR_IMAGEM = 4784;

function tokensDaImagem(png: string): number {
	// Largura e altura ficam nos bytes 16 a 23 de todo PNG.
	const inicio = Buffer.from(png.slice(0, 32), "base64");
	if (inicio.length < 24 || inicio.toString("latin1", 1, 4) !== "PNG") return MAIOR_IMAGEM;
	return Math.min(MAIOR_IMAGEM, Math.ceil(inicio.readUInt32BE(16) / 28) * Math.ceil(inicio.readUInt32BE(20) / 28));
}

/**
 * O máximo que a chamada pode custar. Um token de texto nunca tem menos de 1 byte, então o tamanho em bytes
 * é um teto seguro. As imagens saem dessa conta: o que elas custam depende dos pixels.
 */
export function piorCaso(modelo: string, corpo: unknown, maximoDeSaida: number, outro?: Preco): number {
	let imagens = 0;
	const texto = JSON.stringify(corpo, (_, v) => {
		if (v?.type !== "image" || typeof v.source?.data !== "string") return v;
		imagens += tokensDaImagem(v.source.data);
		return "imagem";
	});
	const entrada = Buffer.byteLength(texto) + imagens + 1000;
	return custo(modelo, { input_tokens: 0, cache_creation_input_tokens: entrada, cache_read_input_tokens: 0, output_tokens: maximoDeSaida }, outro);
}
