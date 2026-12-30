import type { Bloco, Pos } from "@golem/corpo";
import type { Contexto } from "./contexto.ts";

const DE_PE = /^(?:soul_|copper_|redstone_)?torch$/;
/** A tocha de pé cai quando se tira o bloco debaixo dela. A de parede não conta: ali o navegador passa por fora. */
export const eTochaDePe = (b: Pick<Bloco, "id"> | undefined): boolean => b !== undefined && DE_PE.test(b.id);

/** O que ainda é da vila em volta dos lotes: as ruas, a beira do rio, o mato entre as casas. */
const ARREDORES = 16;
/** Este ponto fica na vila da equipe? Vale o quadrado que junta todos os lotes. */
export function naVila(ctx: Pick<Contexto, "equipe">, dimensao: string, p: Pos): boolean {
	const terras = (ctx.equipe?.terras ?? []).filter((c) => c.dimensao === dimensao);
	if (terras.length === 0) return false;
	const de = (e: "x" | "z") => Math.min(...terras.map((c) => c.min[e])) - ARREDORES, ate = (e: "x" | "z") => Math.max(...terras.map((c) => c.max[e])) + ARREDORES;
	return p.x >= de("x") && p.x <= ate("x") && p.z >= de("z") && p.z <= ate("z");
}

/** Para o navegador a tocha é ar, e o bloco dela, terra como outra qualquer: passando a esta distância, ele a derruba. */
const RENTE = 3;
const DESNIVEL = 8;
const VALE_MS = 15_000;
const vistas = new WeakMap<object, { ate: number; tochas: readonly Pos[] }>();

/** O caminho reto passa rente a uma tocha da vila? Ali se tenta primeiro sem cavar. */
export async function renteATocha(ctx: Pick<Contexto, "corpo" | "equipe">, a: Pos & { dimensao: string }, b: Pos): Promise<boolean> {
	if (Math.abs(a.y - b.y) > DESNIVEL || !(naVila(ctx, a.dimensao, a) || naVila(ctx, a.dimensao, b))) return false;
	let v = vistas.get(ctx.corpo);
	if (!v || v.ate < Date.now()) vistas.set(ctx.corpo, v = { ate: Date.now() + VALE_MS, tochas: (await ctx.corpo.varrer(2, ["torch"], 300)).achados });
	const [dx, dz] = [b.x - a.x, b.z - a.z], comprido = dx * dx + dz * dz;
	return v.tochas.some((t) => {
		const [tx, tz] = [t.x + 0.5, t.z + 0.5];
		const n = comprido === 0 ? 0 : Math.min(1, Math.max(0, ((tx - a.x) * dx + (tz - a.z) * dz) / comprido));
		return Math.hypot(a.x + dx * n - tx, a.z + dz * n - tz) <= RENTE && t.y >= Math.min(a.y, b.y) - RENTE && t.y <= Math.max(a.y, b.y) + RENTE;
	});
}
