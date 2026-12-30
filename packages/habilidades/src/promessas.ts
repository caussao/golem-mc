import type { Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
import { chave, type Contexto } from "./contexto.ts";

/**
 * Dois Golems contavam com as mesmas dezesseis tábuas: o segundo atravessava a vila e achava o baú vazio. Quem sai para
 * buscar diz aos outros o que vai tirar, e ninguém mais conta com aquilo.
 */
const PROMESSA = "leva:";

/** Enquanto ele vai ao baú e tira, estes itens são dele. A reserva vence sozinha se ele sumir. */
export async function comPromessa<T>(ctx: Contexto, bau: Pos, item: string, quantidade: number, fazer: () => Promise<T>): Promise<T> {
	const { equipe } = ctx;
	if (!equipe) return fazer();
	const { dimensao } = await ctx.corpo.estado();
	// Com o nome no fim: dois podem tirar do mesmo baú, cada um a sua parte.
	const minha = `${PROMESSA}${dimensao}:${chave(bau)}:${item}:${quantidade}:${equipe.nome ?? ""}`;
	equipe.pegar(minha);
	try {
		return await fazer();
	} finally {
		equipe.soltar(minha);
	}
}

/** O que os colegas já saíram para buscar, por baú. */
export function prometidos(ctx: Pick<Contexto, "equipe">, dimensao: string): (bau: Pos, item: string) => number {
	const soma = new Map<string, number>();
	for (const k of ctx.equipe?.alheias().keys() ?? []) {
		if (!k.startsWith(PROMESSA)) continue;
		const [, dim, bau, item, n] = k.split(":");
		if (dim === dimensao) soma.set(`${bau}:${item}`, (soma.get(`${bau}:${item}`) ?? 0) + Number(n));
	}
	return (bau, item) => soma.get(`${chave(bau)}:${item}`) ?? 0;
}

/** O que há no baú, menos o que um colega já vem buscar. */
export function itensLivres(l: Lugar, deles: (bau: Pos, item: string) => number): Map<string, number> {
	return new Map(Object.entries((l.dados.itens ?? {}) as Record<string, number>).map(([i, n]): [string, number] => [i, n - deles(l, i)]).filter(([, n]) => n > 0));
}
