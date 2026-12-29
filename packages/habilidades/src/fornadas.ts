import type { Pos } from "@golem/corpo";
import type { Passo } from "@golem/planejador";
import { type Contexto, noPlano } from "./contexto.ts";

/** A fornalha leva 200 ticks por item. */
export const MS_POR_ITEM = 10_000;
/** Mais longe que isto o jogo para de simular a fornalha, e o fogo congela. */
const ALCANCE_DO_FOGO = 64;

/** Algo que ficou fundindo enquanto ele faz outra coisa. */
export interface Fornada {
	onde: Pos;
	dimensao: string;
	item: string;
	quantidade: number;
	faltaMs: number;
	/** Ele mesmo pôs a fornalha ali, então a leva embora ao buscar. */
	pus: boolean;
	falhas: number;
}

export const fornadas = (ctx: Contexto) => ctx.memoria.guardado<Fornada[]>("fornadas") ?? [];
export const salvarFornadas = (ctx: Contexto, f: readonly Fornada[]) => ctx.memoria.guardar("fornadas", f);
export const mesmaFornalha = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y && a.z === b.z;

/** Desconta o tempo passado das fornadas próximas. O relógio das distantes fica parado, como o fogo. */
export function passarTempo(ctx: Contexto, e: Pos & { dimensao: string }, ms: number): void {
	const lista = fornadas(ctx);
	let mudou = false;
	for (const f of lista) {
		if (f.faltaMs <= 0 || f.dimensao !== e.dimensao || noPlano(f.onde, e) > ALCANCE_DO_FOGO) continue;
		f.faltaMs = Math.max(0, f.faltaMs - ms);
		mudou = true;
		if (f.faltaMs === 0) ctx.registrar(`lembrete: ${f.quantidade} ${f.item} prontos na fornalha`);
	}
	if (mudou) salvarFornadas(ctx, lista);
}

/** O primeiro passo que já pode ser feito com o que está na mão, sem contar o que ainda está no fogo. */
export function primeiroPossivel(passos: readonly Passo[], tem: ReadonlyMap<string, number>): Passo | undefined {
	return passos.find((p) => {
		switch (p.tipo) {
			case "bau":
			case "cacar": return true;
			case "coletar": return !p.ferramentas || p.ferramentas.some((f) => (tem.get(f) ?? 0) > 0);
			case "fundir": return (tem.get(p.entrada) ?? 0) >= p.vezes && (tem.get(p.combustivel) ?? 0) >= p.quantidadeCombustivel;
			case "fabricar": {
				const gasto = new Map<string, number>();
				for (const i of p.escolha) if (i) gasto.set(i, (gasto.get(i) ?? 0) + p.vezes);
				return [...gasto].every(([i, n]) => (tem.get(i) ?? 0) >= n);
			}
		}
	});
}

const SUBTERRANEO = /stone$|_ore$|^(?:deepslate|granite|diorite|andesite|tuff)$/;
const CEU_ABERTO = /_(?:log|stem|leaves)$|sand$/;

/** À noite e sem armadura, a pedra e o minério vêm antes da madeira e da caça: debaixo da terra há menos monstros. */
export function passoDaNoite(passos: readonly Passo[], tem: ReadonlyMap<string, number>): Passo | undefined {
	const [p] = passos;
	if (!p || !(p.tipo === "cacar" || (p.tipo === "coletar" && p.blocos.some((b) => CEU_ABERTO.test(b) && !SUBTERRANEO.test(b))))) return p;
	return passos.find((x) => x.tipo === "coletar" && x.blocos.every((b) => SUBTERRANEO.test(b)) && primeiroPossivel([x], tem)) ?? p;
}
