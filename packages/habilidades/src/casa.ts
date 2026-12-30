import type { Pos } from "@golem/corpo";
import { type Contexto, noPlano } from "./contexto.ts";
import { longeQueVale, TETO_DA_BUSCA } from "./explorar.ts";

/** De um ponto da última volta da busca, ele ainda enxerga bichos a esta distância. */
const VISTA = 60;

/** O armazém da equipe, a base ou a cama: é para lá que a comida volta. */
export function casa(ctx: Pick<Contexto, "memoria">, dimensao: string): Pos | undefined {
	const base = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
	if (dimensao !== "overworld") return base?.dimensao === dimensao ? base : undefined;
	return ctx.memoria.guardado<Pos[]>("estoque da equipe")?.[0] ?? (base?.dimensao === dimensao ? base : undefined) ?? ctx.memoria.guardado<Pos | null>("cama") ?? undefined;
}

/** Até onde de casa vale ir atrás de `item`: um pouco no começo, e mais conforme ele procura em volta e não acha. */
export const alcanceDeCasa = (ctx: Pick<Contexto, "memoria">, item: string, dimensao: string) => Math.min(TETO_DA_BUSCA + VISTA, longeQueVale(ctx, item, dimensao));

/**
 * Vale ir até lá? Conta de casa, e não de onde ele está: contando dele, cada bicho o levava mais longe que o anterior.
 * Quem já está fora só vai para onde não se afaste mais.
 */
export function pertoDeCasa(ctx: Pick<Contexto, "memoria">, e: Pos & { dimensao: string }, p: { x: number; z: number }, alcance: number): boolean {
	const c = casa(ctx, e.dimensao);
	return !c || noPlano(c, p as Pos) <= Math.max(alcance, noPlano(c, e));
}
