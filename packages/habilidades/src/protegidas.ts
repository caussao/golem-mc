import type { Pos } from "@golem/corpo";
import type { Contexto } from "./contexto.ts";

/** Uma construção que não se atravessa cavando nem serve de mina. `max` está dentro. */
export interface Caixa {
	dimensao: string;
	min: Pos;
	max: Pos;
	/** Um dono pediu para não mexer ali: nada é quebrado, posto nem caçado. Sem isto, é uma obra do próprio Golem. */
	dono?: string;
}

const NOME = "protegidas";
/** As áreas do arquivo de perfis. Vale o arquivo de agora: a que sai de lá deixa de valer, e nenhuma frase a libera. */
const DO_PERFIL = "areas-do-perfil";
export const protegerDoPerfil = (memoria: Pick<Contexto["memoria"], "guardar">, areas: readonly (Caixa & { dono: string })[]) => memoria.guardar(DO_PERFIL, areas);

export const protegidas = (ctx: Pick<Contexto, "memoria">, dimensao: string): Caixa[] =>
	[NOME, DO_PERFIL].flatMap((n) => ctx.memoria.guardado<Caixa[]>(n) ?? []).filter((c) => c.dimensao === dimensao);

export const todasAsProtegidas = (ctx: Pick<Contexto, "memoria">): Caixa[] => ctx.memoria.guardado<Caixa[]>(NOME) ?? [];

/** Tira estas, escritas como `JSON.stringify` as escreve. */
export function esquecerProtegidas(ctx: Pick<Contexto, "memoria">, textos: ReadonlySet<string>): void {
	const todas = todasAsProtegidas(ctx);
	const ficam = todas.filter((c) => !textos.has(JSON.stringify(c)));
	if (ficam.length < todas.length) ctx.memoria.guardar(NOME, ficam);
}

export function proteger(ctx: Pick<Contexto, "memoria">, nova: Caixa): void {
	const todas = ctx.memoria.guardado<Caixa[]>(NOME) ?? [];
	const texto = JSON.stringify(nova);
	if (!todas.some((c) => JSON.stringify(c) === texto)) ctx.memoria.guardar(NOME, [...todas, nova]);
}

export function desproteger(ctx: Pick<Contexto, "memoria">, dimensao: string, min: Pos): void {
	const todas = ctx.memoria.guardado<Caixa[]>(NOME) ?? [];
	ctx.memoria.guardar(NOME, todas.filter((c) => c.dimensao !== dimensao || c.min.x !== min.x || c.min.y !== min.y || c.min.z !== min.z));
}

/** Protege um quadrado inteiro, do fundo ao céu, em volta de um ponto. */
export function protegerArea(ctx: Pick<Contexto, "memoria">, dimensao: string, centro: Pos, raio: number, dono: string): void {
	const [x, z] = [Math.floor(centro.x), Math.floor(centro.z)];
	proteger(ctx, { dimensao, min: { x: x - raio, y: -64, z: z - raio }, max: { x: x + raio, y: 320, z: z + raio }, dono });
}

/** Desfaz as proteções de donos que cobrem o ponto. Devolve quantas eram. */
export function desprotegerArea(ctx: Pick<Contexto, "memoria">, dimensao: string, p: Pos): number {
	const saem = (ctx.memoria.guardado<Caixa[]>(NOME) ?? []).filter((c) => c.dimensao === dimensao && c.dono && dentroDe(c, p));
	for (const c of saem) desproteger(ctx, dimensao, c.min);
	return saem.length;
}

/** Um dono pediu para não mexer neste ponto? O que o próprio Golem construiu ali antes continua podendo ser cuidado. */
export function intocavel(ctx: Pick<Contexto, "memoria">, dimensao: string, p: Pos): boolean {
	const caixas = protegidas(ctx, dimensao).filter((c) => dentroDe(c, p));
	return caixas.some((c) => c.dono) && !caixas.some((c) => !c.dono);
}

/** As estações que ele conhece e pode usar: a bancada da casa de um dono não conta. */
export const estacoes = (ctx: Pick<Contexto, "memoria">, dimensao: string) => ctx.memoria.todos("estacao", dimensao).filter((l) => !intocavel(ctx, dimensao, l));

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
