import { lerEstado } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { type Contexto, noPlano, texto } from "./contexto.ts";
import { aoAlcance, deAldeao } from "./lavoura.ts";
import { apanhar, quebrar } from "./minerar.ts";
import { dentroDe, protegidas } from "./protegidas.ts";

/** Trigo para o pão, além do que há nos baús: os fardos de feno das vilas de aldeões, e quando a lavoura dá mais. */

/** Um fardo são nove trigos, que são três pães. */
export const PAES_DO_FARDO = 3;

/** Os fardos de uma vila de aldeões. Os de qualquer construção nossa ou de um jogador ficam. */
export async function fardosAVista(ctx: Contexto, dimensao: string, raio: number): Promise<Pos[]> {
	const vistos = (await ctx.corpo.varrer(raio, ["hay_block"], 100)).achados;
	if (vistos.length === 0) return [];
	const obras = protegidas(ctx, dimensao), deles = await deAldeao(ctx, dimensao), e = await ctx.corpo.estado();
	return vistos.filter((p) => deles(p) && !obras.some((c) => dentroDe(c, p, 1))).sort((a, b) => noPlano(a, e) - noPlano(b, e));
}

export async function pegarFardos(ctx: Contexto, fardos: readonly Pos[], quantos: number): Promise<number> {
	let tirou = 0;
	ctx.registrar(`tirando fardos de feno em ${texto(fardos[0]!)}: cada um dá ${PAES_DO_FARDO} pães`);
	await aoAlcance(ctx, fardos.map((p) => ({ x: p.x, y: p.y, z: p.z, id: "hay_block" })), 2.5, async (perto) => {
		for (const p of perto) if (tirou < quantos && await quebrar(ctx, p)) tirou++;
		await apanhar(ctx, "hay_block", 7);
		return tirou < quantos;
	});
	return tirou;
}

/** Em fileiras alternadas o trigo leva uns 24 min, em sete idades. */
const POR_IDADE_MS = 24 * 60_000 / 7;
/** Longe da lavoura ele ainda sabe o que viu quando passou por ela. */
const prevista = new WeakMap<object, number>();

/** Olha o trigo que a equipe pode colher e guarda quando o mais crescido fica maduro. */
export async function olharTrigo(ctx: Contexto, dimensao: string): Promise<void> {
	const pes = (await ctx.corpo.varrer(6, ["wheat"], 500)).achados;
	const nossas = protegidas(ctx, dimensao).filter((c) => !c.dono), deles = pes.length > 0 ? await deAldeao(ctx, dimensao) : () => false;
	const pode = pes.filter((p) => nossas.some((c) => dentroDe(c, p)) || deles(p)).slice(0, 200);
	if (pode.length === 0) return;
	const idade = Math.max(...(await ctx.corpo.blocos(pode)).filter((b) => b.id === "wheat").map((b) => Number(lerEstado(b.estado).props.age ?? 0)));
	if (Number.isFinite(idade)) prevista.set(ctx.memoria, Date.now() + (7 - idade) * POR_IDADE_MS);
}

/** O que dizer a quem pediu, quando não deu: assim ele sabe quando vale pedir de novo. */
export function faltaTrigo(ctx: Pick<Contexto, "memoria">): string {
	const quando = prevista.get(ctx.memoria);
	if (quando === undefined) return "falta trigo, e não vi nenhuma lavoura crescendo";
	const min = Math.ceil((quando - Date.now()) / 60_000);
	return min > 0 ? `falta trigo: a próxima colheita é em ${min} min` : "falta trigo: a lavoura já deve estar madura";
}
