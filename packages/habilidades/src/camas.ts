import type { Pos } from "@golem/corpo";
import { type Contexto, noPlano } from "./contexto.ts";
import { itensDoBau, meusBaus } from "./guardar.ts";
import { LONGE_A_PE } from "./jogadores.ts";

/** Uma linha por Golem na memória comum: as camas que ele tem e a lã que carrega, por cor. */
const CONTA = "camas-da-equipe";
const LAS_DA_CAMA = 3;
interface Conta { camas: number; las: Record<string, number> }
type Ctx = Pick<Contexto, "memoria" | "equipe">;

/** Só três da mesma cor fazem uma cama. */
const rendem = (las: Readonly<Record<string, number>>) => Object.values(las).reduce((s, n) => s + Math.floor(n / LAS_DA_CAMA), 0);
const somar = (itens: Iterable<readonly [string, number]>, em: Conta): Conta => {
	for (const [i, n] of itens) {
		if (i.endsWith("_bed")) em.camas += n;
		else if (i.endsWith("_wool")) em.las[i] = (em.las[i] ?? 0) + n;
	}
	return em;
};

/** Conta aos colegas as camas e a lã que ele tem. Pode ser chamada a toda hora: só escreve quando muda. */
export function contarCamas(ctx: Ctx, itens: ReadonlyMap<string, number>): void {
	const nome = ctx.equipe?.nome;
	if (!nome) return;
	const texto = JSON.stringify(somar(itens, { camas: ctx.memoria.guardado("cama") ? 1 : 0, las: {} }));
	const antes = ctx.memoria.naCelula("overworld", "recurso", nome).find((l) => l.chave === CONTA);
	if (antes?.dados.conta === texto) return;
	ctx.memoria.lembrar({ tipo: "recurso", chave: CONTA, dimensao: "overworld", celula: nome, x: 0, y: 0, z: 0, dados: { conta: texto } });
}

/** De quem não disse nada ainda, vale o pior: não tem cama. */
function contas(ctx: Ctx): { dele: Conta; dos: Conta[] } {
	const ler = (nome: string): Conta => {
		const l = ctx.memoria.naCelula("overworld", "recurso", nome).find((x) => x.chave === CONTA);
		return l ? JSON.parse(String(l.dados.conta)) as Conta : { camas: 0, las: {} };
	};
	return { dele: ler(ctx.equipe?.nome ?? ""), dos: (ctx.equipe?.colegas?.() ?? []).map((c) => ler(c.nome)) };
}

/** Quantas camas ainda faltam à equipe, contando as prontas e as que a lã já dá, nas mochilas e nos baús. Zero para quem joga sozinho. */
export function faltamCamas(ctx: Contexto, dimensao = "overworld"): number {
	if (!ctx.equipe?.nome) return 0;
	const { dele, dos } = contas(ctx);
	let falta = 0;
	for (const c of [dele, ...dos]) falta += 1 - c.camas - rendem(c.las);
	const guardado = somar(meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)]), { camas: 0, las: {} });
	return Math.max(0, falta - guardado.camas - rendem(guardado.las));
}

/**
 * Uma lã no baú e duas na mochila de quem está longe não deitam ninguém. Com três da mesma cor somando baús e mochilas, e
 * cama por fazer, a cor que este Golem deve levar ao estoque; ou a que já está toda lá, se ele está `aoLado` dela.
 */
export function laParaJuntar(ctx: Contexto, dimensao: string, aoLado: boolean): string | undefined {
	if (!ctx.equipe?.nome) return undefined;
	const { dele, dos } = contas(ctx);
	const guardado = somar(meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)]), { camas: 0, las: {} });
	const todos = [dele, ...dos, guardado];
	if (todos.reduce((s, c) => s + c.camas, 0) > dos.length) return undefined;
	const soma = (la: string) => todos.reduce((s, c) => s + (c.las[la] ?? 0), 0);
	return [...new Set(todos.flatMap((c) => Object.keys(c.las)))]
		.filter((la) => soma(la) >= LAS_DA_CAMA && ((dele.las[la] ?? 0) > 0 || (aoLado && (guardado.las[la] ?? 0) >= LAS_DA_CAMA)))
		.sort((a, b) => soma(b) - soma(a))[0];
}

/** Quanto ele anda até o estoque: de muito longe vai de `/tp` até o colega mais perto de lá, e só o resto é a pé. */
export function andaAte(ctx: Contexto, e: Pos & { dimensao: string }, destino: Pos): number {
	const longe = noPlano(e, destino);
	if (longe < LONGE_A_PE || ctx.comandos?.tp === false) return longe;
	const [perto = longe] = (ctx.equipe?.colegas?.() ?? []).filter((c) => c.dimensao === e.dimensao).map((c) => noPlano(c, destino)).sort((a, b) => a - b);
	return perto + LONGE_A_PE / 2 <= longe ? perto : longe;
}

/** Há cama pronta, ou três lãs da mesma cor, com ele ou nos baús. */
export function haCamaPorAqui(ctx: Contexto, itens: ReadonlyMap<string, number>, dimensao: string): boolean {
	const c = somar([...itens, ...meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)])], { camas: 0, las: {} });
	return c.camas + rendem(c.las) > 0;
}

/** Quantos colegas continuam sem cama e sem lã para uma. */
export const colegasSemCama = (ctx: Ctx): number => contas(ctx).dos.filter((c) => c.camas + rendem(c.las) === 0).length;

/** A cama que a lã da mochila já dá, se alguém ainda precisa dela. */
export function camaQueDa(ctx: Contexto, itens: ReadonlyMap<string, number>): string | undefined {
	const [la] = [...itens].filter(([i, n]) => i.endsWith("_wool") && n >= LAS_DA_CAMA).sort((a, b) => b[1] - a[1])[0] ?? [];
	if (!la || !ctx.equipe?.nome) return undefined;
	const { dele, dos } = contas(ctx);
	const prontas = [dele, ...dos].reduce((s, c) => s + c.camas, 0);
	return prontas < dos.length + 1 ? la.replace("_wool", "_bed") : undefined;
}
