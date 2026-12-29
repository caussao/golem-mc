import { abastecer, camaNaMao, colocarCama, comidaPronta, type Contexto, itensDoBau, meusBaus, tenho } from "@golem/habilidades";
import type { Pos } from "@golem/corpo";
import { daCorQueHouver } from "./cores.ts";
import type { Andamento } from "./fila.ts";
import type { Avanco, Meios } from "./tarefas.ts";

/** O chefe pede "comida": qual, decide quem vai buscar, pelo que há por perto. */
export const COMIDA = "comida";
/** As ferramentas que apressam todo o resto, e quantos lingotes cada uma leva. */
export const DE_FERRO = { iron_pickaxe: 3, iron_axe: 3, iron_shovel: 1 } as const;
export type DeFerro = keyof typeof DE_FERRO;
const CARNE_DE: Readonly<Record<string, string>> = { cow: "cooked_beef", pig: "cooked_porkchop", sheep: "cooked_mutton", chicken: "cooked_chicken" };
/** De quantas em quantas ele caça e assa. */
const FORNADA = 8;

/** Já tem esta, ou uma melhor. */
export function semFerro(itens: ReadonlyMap<string, number>): DeFerro[] {
	return (Object.keys(DE_FERRO) as DeFerro[]).filter((f) => ![f, f.replace("iron", "diamond"), f.replace("iron", "netherite")].some((i) => (itens.get(i) ?? 0) > 0));
}

const daFamilia = (item: string) => (item === COMIDA ? comidaPronta : (i: string) => i.endsWith("_bed"));
const contar = (itens: ReadonlyMap<string, number>, serve: (i: string) => boolean) => [...itens].reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);

/** Junta para a equipe algo que pode vir de vários jeitos, cama de qualquer cor ou qualquer comida pronta, e leva tudo. */
export async function abastecerDaFamilia(ctx: Contexto, t: Andamento, item: string, quantidade: number, baus: readonly Pos[], meios: Meios): Promise<Avanco> {
	const serve = daFamilia(item);
	const itens = await tenho(ctx);
	const tem = contar(itens, serve);
	if (!t.entregando) {
		t.meta ??= quantidade + tem;
		meios.salvar();
		if (tem < t.meta) {
			const qual = item === COMIDA ? await qualComida(ctx, itens) : (await daCorQueHouver(ctx, item)).item;
			const passo = Math.min(t.meta - tem, item === COMIDA ? FORNADA : 1);
			const r = await meios.juntar!({ tipo: "ter", item: qual, quantidade: (itens.get(qual) ?? 0) + passo });
			return r === "pronto" ? "andou" : r;
		}
		t.entregando = true;
		t.feito = 0;
		meios.salvar();
	}
	for (const [i, n] of itens) {
		const falta = quantidade - (t.feito ?? 0);
		if (falta <= 0) break;
		if (!serve(i) || n <= 0) continue;
		const leva = Math.min(n, falta);
		if (await abastecer(ctx, i, leva, baus) !== "pronto") {
			const r = await meios.juntar!({ tipo: "ter", item: "chest", quantidade: 1 });
			return r === "pronto" ? "andou" : r;
		}
		t.feito = (t.feito ?? 0) + leva;
		meios.salvar();
	}
	return "pronto";
}

/** A carne do bicho mais perto; sem nenhum à vista nem na lembrança, pão. */
async function qualComida(ctx: Contexto, itens: ReadonlyMap<string, number>): Promise<string> {
	const crua = Object.values(CARNE_DE).find((c) => (itens.get(c.replace("cooked_", "")) ?? 0) >= 2);
	if (crua) return crua;
	const [bicho] = ctx.memoria.buscar({ tipo: "mob", chaves: Object.keys(CARNE_DE), perto: await ctx.corpo.estado(), limite: 1 });
	return bicho && bicho.confianca > 0.1 ? CARNE_DE[bicho.chave]! : "bread";
}

/** Pega do estoque o que o chefe separou para ele e arma a cama na vila, para renascer ali. */
export async function equipar(ctx: Contexto, itens: readonly string[], camas: readonly Pos[], meios: Meios): Promise<Avanco> {
	const mochila = await tenho(ctx);
	for (const item of itens) {
		if ((mochila.get(item) ?? 0) > 0) continue;
		const r = await meios.avancar({ tipo: "ter", item, quantidade: 1 });
		return r === "pronto" ? "andou" : r;
	}
	if (camas.length === 0) return "pronto";
	if (!camaNaMao(mochila)) {
		const { dimensao } = await ctx.corpo.estado();
		const guardada = meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)]).find(([i, n]) => i.endsWith("_bed") && n > 0)?.[0];
		const r = await meios.avancar({ tipo: "ter", item: guardada ?? (await daCorQueHouver(ctx, "white_bed")).item, quantidade: 1 });
		return r === "pronto" ? "andou" : r;
	}
	await colocarCama(ctx, camas);
	return "pronto";
}
