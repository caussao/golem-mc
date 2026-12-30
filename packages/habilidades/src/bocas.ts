import type { Bloco, Estado, Pos } from "@golem/corpo";
import { centro, chave, type Contexto, Falha, mais, noPlano, pes, texto } from "./contexto.ts";
import { acharCovas, type Chao, type Cova, eDaCova, ehNatural, naoEChao } from "./covas.ts";
import { colocar } from "./fabricar.ts";
import { tenho } from "./inventario.ts";
import { irPara } from "./mover.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { eNoite } from "./sobreviver.ts";
import { naVila } from "./tochas.ts";

/** Um lugar da vila em que ele abriu o chão, e que ainda tem de conferir. */
interface Boca extends Pos { dimensao: string }
const NOME = "bocas abertas";
const MESMA = 3;
const LEMBRA = 12;
const lembradas = (ctx: Pick<Contexto, "memoria">): Boca[] => ctx.memoria.guardado<Boca[]>(NOME) ?? [];
const daObra = (ctx: Pick<Contexto, "memoria" | "equipe">, dimensao: string, p: Pos) => [...protegidas(ctx, dimensao), ...(ctx.equipe?.terras ?? []).filter((c) => c.dimensao === dimensao)].some((c) => dentroDe(c, p, 1));

/** Abriu o chão da vila aqui. Dentro de lote ou de obra não conta: ali o buraco é do projeto. */
export function notarBoca(ctx: Pick<Contexto, "memoria" | "equipe">, dimensao: string, p: Pos): void {
	if (!naVila(ctx, dimensao, p) || daObra(ctx, dimensao, p)) return;
	const { x, y, z } = pes(p), todas = lembradas(ctx);
	if (todas.some((b) => b.dimensao === dimensao && Math.abs(b.x - x) <= MESMA && Math.abs(b.z - z) <= MESMA && Math.abs(b.y - y) <= MESMA)) return;
	ctx.memoria.guardar(NOME, [...todas, { x, y, z, dimensao }].slice(-LEMBRA));
}
/** O que ele quebrou com as próprias mãos. */
export function notarCorte(ctx: Pick<Contexto, "memoria" | "equipe">, dimensao: string, b: Pos & { id: string }): void {
	if (ctx.equipe?.terras?.length && ehNatural(b.id)) notarBoca(ctx, dimensao, b);
}
const esquecer = (ctx: Contexto, b: Boca) => ctx.memoria.guardar(NOME, lembradas(ctx).filter((o) => chave(o) !== chave(b) || o.dimensao !== b.dimensao));

const OLHA_A_CADA_MS = 2_500;
const TETO = 14;
const LADOS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Debaixo da terra, ou dentro de um buraco mais fundo que ele. */
async function noBuraco(ctx: Contexto, e: Estado): Promise<boolean> {
	const p = pes(e), natural = (b: Bloco) => b.altura > 0 && ehNatural(b.id);
	const acima = Array.from({ length: TETO }, (_, i) => mais(p, 0, i + 2, 0)), lados = LADOS.map(([x, z]) => mais(p, x, 1, z));
	const blocos = await ctx.corpo.blocos([...lados, ...acima]);
	const [a, b, c, d] = blocos.slice(0, 4).map(natural);
	return (a! && b!) || (c! && d!) || blocos.slice(4).some(natural);
}

/** Mais perto que isto ele ainda pode estar tirando dali; mais longe, a ronda de luz fecha. */
const SAIU = 3;
const VOLTA_ATE = 32;
const RAIO = 6;
const ABAIXO = 6;
const ACIMA = 6;

async function covasEm(ctx: Contexto, b: Boca): Promise<Cova[]> {
	const celulas: Pos[] = [], chaos = new Map<string, Chao>();
	// A mais, dos lados: a parede da cova da ponta.
	const lado = RAIO + 2;
	for (let x = -lado; x <= lado; x++) for (let z = -lado; z <= lado; z++) for (let y = ACIMA; y >= -ABAIXO; y--) celulas.push(mais(b, x, y, z));
	for (let i = 0; i < celulas.length; i += 500) for (const c of await ctx.corpo.blocos(celulas.slice(i, i + 500))) {
		const k = `${c.x},${c.z}`;
		if (!c.carregado || chaos.has(k)) continue;
		if (!naoEChao(c.id)) chaos.set(k, { y: c.y, id: c.id });
		else if (c.y === b.y - ABAIXO) chaos.set(k, { y: c.y - 1, id: "stone" });
	}
	const chaoEm = (x: number, z: number) => chaos.get(`${x},${z}`);
	const covas = acharCovas({ x: b.x - RAIO, z: b.z - RAIO, largura: 2 * RAIO + 1, fundo: 2 * RAIO + 1 }, chaoEm).filter((c) => !c.tampas.some((t) => daObra(ctx, b.dimensao, t)));
	if (covas.length === 0) return covas;
	const gente = await ctx.corpo.entidades(48, ["player"]);
	return covas.filter((c) => !gente.some((g) => eDaCova(c, pes(g), chaoEm)));
}

export interface BocaAberta { boca: Boca; covas: Cova[] }

/** Vê quando ele entra no chão da vila e quando sai, e diz o que ficou aberto atrás dele. */
export class Bocas {
	#proxima = 0;
	#antes: { p: Pos & { dimensao: string }; embaixo: boolean } | undefined;

	async ver(ctx: Contexto): Promise<BocaAberta | undefined> {
		if (!ctx.equipe?.terras?.length || Date.now() < this.#proxima) return undefined;
		this.#proxima = Date.now() + OLHA_A_CADA_MS;
		const e = await ctx.corpo.estado(), antes = this.#antes;
		if (!naVila(ctx, e.dimensao, e)) return void (this.#antes = undefined);
		const embaixo = await noBuraco(ctx, e);
		this.#antes = { p: { ...pes(e), dimensao: e.dimensao }, embaixo };
		// A boca fica entre as duas olhadas.
		if (antes && antes.embaixo !== embaixo && antes.p.dimensao === e.dimensao) for (const p of [antes.p, e]) notarBoca(ctx, e.dimensao, p);
		if (embaixo || e.naAgua || e.vida < 12 || eNoite(ctx) === true) return undefined;
		const boca = lembradas(ctx).filter((b) => b.dimensao === e.dimensao && noPlano(b, e) >= SAIU && noPlano(b, e) <= VOLTA_ATE && Math.abs(b.y - e.y) <= 12).sort((a, b) => noPlano(a, e) - noPlano(b, e))[0];
		if (!boca) return undefined;
		const covas = await covasEm(ctx, boca);
		if (covas.length > 0) return { boca, covas };
		esquecer(ctx, boca);
		return undefined;
	}
}

/** A escada da galeria a que ele volta fica aberta, com uma tocha. */
const daGaleria = (ctx: Contexto, b: Boca): boolean => {
	const g = ctx.memoria.guardado<{ dimensao: string; passos: number; trilha: Pos[] } | null>("galeria");
	return !!g && g.dimensao === b.dimensao && g.passos > 0 && g.trilha.slice(0, 4).some((p) => noPlano(p, b) <= RAIO);
};

/** Fecha o que abriu, com terra onde era grama; sem bloco, ou se vai voltar, deixa uma tocha lá dentro. */
export async function fecharBoca(ctx: Contexto, { boca, covas }: BocaAberta): Promise<void> {
	esquecer(ctx, boca);
	for (const c of covas) {
		const funda = c.colunas.reduce((a, b) => (b.y < a.y ? b : a)), volta = daGaleria(ctx, boca);
		const itens = await tenho(ctx), serve = (id: string) => (itens.get(id) ?? 0) > 0;
		if (volta ? !serve("torch") : !c.tampas.some((t) => serve(t.id)) && !serve("torch")) continue;
		await irPara(ctx, centro({ ...funda, y: funda.tampa + 1 }), { alcance: 3, prazo: 30, cavar: false, empilhar: false });
		let faltam = volta ? [] : c.tampas.filter((t) => serve(t.id));
		// A do meio se apoia na que já foi posta.
		for (let antes = -1; faltam.length > 0 && faltam.length !== antes;) {
			antes = faltam.length;
			const ficam: typeof faltam = [];
			for (const t of faltam) if (!(await colocar(ctx, { x: t.x, y: t.y, z: t.z }, t.id))) ficam.push(t);
			faltam = ficam;
		}
		const [aberta] = await ctx.corpo.blocos([{ x: funda.x, y: funda.tampa, z: funda.z }]);
		if (aberta && aberta.altura > 0) ctx.registrar(`fechei a cova que abri na vila, em ${texto({ ...funda, y: funda.tampa })}`);
		else if (serve("torch") && await colocar(ctx, { x: funda.x, y: funda.y + 1, z: funda.z }, "torch")) ctx.registrar(`deixo uma tocha na boca que abri na vila, em ${texto(funda)}${volta ? ": volto a esta mina" : ""}`);
		else throw new Falha(`a cova em ${texto(funda)} ficou aberta`);
	}
}
