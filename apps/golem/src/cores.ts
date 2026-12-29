import type { Tarefa } from "@golem/cerebro";
import { type Contexto, itensDoBau, meusBaus, tenho } from "@golem/habilidades";

/** Cama e lã saem da cor que houver: branco é só o nome que o planejador usa quando ninguém disse a cor. */
const SEM_COR = /^white_(bed|wool)$/;
const LAS_DA_CAMA = 3;

export const qualquerCor = (t: Tarefa): boolean => t.tipo === "obter" && t.soBranca !== true && SEM_COR.test(t.item);

/** "Uma cama branca" é branca mesmo; "uma cama" é a que der. */
export const comACorDaFrase = (t: Tarefa, frase: string): Tarefa =>
	t.tipo === "obter" && SEM_COR.test(t.item) && /\b(?:branc[ao]s?|white)\b/i.test(frase) ? { ...t, soBranca: true } : t;

/** A cama da cor de que já há três lãs, na mochila ou nos baús. Sem isso, branca: ovelha de outra cor é rara. */
export function corDaCama(ctx: Contexto, itens: ReadonlyMap<string, number>, dimensao: string): string {
	const las = new Map<string, number>();
	for (const [i, q] of [...itens, ...meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)])]) if (i.endsWith("_wool")) las.set(i, (las.get(i) ?? 0) + q);
	const [la, quantas] = [...las].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
	return quantas >= LAS_DA_CAMA ? la.replace("_wool", "_bed") : "white_bed";
}

export interface DaCor { item: string; /** Quantos há, somando todas as cores. */ total: number; /** Quantos há das outras cores. */ outras: number }

/** Qual cor buscar agora, e o que já há de todas. */
export async function daCorQueHouver(ctx: Contexto, item: string): Promise<DaCor> {
	const itens = await tenho(ctx);
	const fim = item.endsWith("_bed") ? "_bed" : "_wool";
	const daFamilia = [...itens].filter(([i, n]) => i.endsWith(fim) && n > 0).sort((a, b) => b[1] - a[1]);
	const total = daFamilia.reduce((s, [, n]) => s + n, 0);
	const cor = fim === "_bed" ? corDaCama(ctx, itens, (await ctx.corpo.estado()).dimensao) : item;
	return { item: cor, total, outras: total - (itens.get(cor) ?? 0) };
}
