import type { Pos } from "@golem/corpo";
import type { Contexto } from "./contexto.ts";

/** Uma construção que não se atravessa cavando nem serve de mina. `max` está dentro. */
export interface Caixa { dimensao: string; min: Pos; max: Pos }

const NOME = "protegidas";
/** Onde um dono mandou não mexer, no arquivo de perfis. As outras são obras dele, em que ele pode trabalhar. */
const PROIBIDAS = "areas-proibidas";
export const proibidas = (ctx: Pick<Contexto, "memoria">, dimensao: string): Caixa[] =>
	(ctx.memoria.guardado<Caixa[]>(PROIBIDAS) ?? []).filter((c) => c.dimensao === dimensao);
/** Vale o arquivo de agora: área tirada de lá deixa de valer. */
export const proibir = (memoria: Contexto["memoria"], areas: readonly Caixa[]) => memoria.guardar(PROIBIDAS, areas);

export const protegidas = (ctx: Pick<Contexto, "memoria">, dimensao: string): Caixa[] =>
	[...(ctx.memoria.guardado<Caixa[]>(NOME) ?? []).filter((c) => c.dimensao === dimensao), ...proibidas(ctx, dimensao)];

export function proteger(ctx: Pick<Contexto, "memoria">, nova: Caixa): void {
	const todas = ctx.memoria.guardado<Caixa[]>(NOME) ?? [];
	const texto = JSON.stringify(nova);
	if (!todas.some((c) => JSON.stringify(c) === texto)) ctx.memoria.guardar(NOME, [...todas, nova]);
}

export function desproteger(ctx: Pick<Contexto, "memoria">, dimensao: string, min: Pos): void {
	const todas = ctx.memoria.guardado<Caixa[]>(NOME) ?? [];
	ctx.memoria.guardar(NOME, todas.filter((c) => c.dimensao !== dimensao || c.min.x !== min.x || c.min.y !== min.y || c.min.z !== min.z));
}

export const dentroDe = (c: Caixa, p: Pos, folga = 0) =>
	p.x >= c.min.x - folga && p.x < c.max.x + 1 + folga && p.y >= c.min.y - folga && p.y < c.max.y + 1 + folga && p.z >= c.min.z - folga && p.z < c.max.z + 1 + folga;

/** O caminho reto entre os dois pontos passa por alguma construção, ou perto dela? */
export function cruza(caixas: readonly Caixa[], a: Pos, b: Pos, folga = 2): boolean {
	return caixas.some((c) => {
		let entra = 0;
		let sai = 1;
		for (const e of ["x", "y", "z"] as const) {
			// Na vertical a folga é maior: o navegador sobe e desce para contornar o terreno.
			const f = e === "y" ? folga + 6 : folga;
			const d = b[e] - a[e];
			const lo = c.min[e] - f - a[e];
			const hi = c.max[e] + 1 + f - a[e];
			if (Math.abs(d) < 1e-6) {
				if (lo > 0 || hi < 0) return false;
				continue;
			}
			entra = Math.max(entra, Math.min(lo / d, hi / d));
			sai = Math.min(sai, Math.max(lo / d, hi / d));
		}
		return entra <= sai;
	});
}
