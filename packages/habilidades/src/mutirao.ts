import { PASSO, type Rumo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, texto } from "./contexto.ts";
import { colocar, marcarMeu } from "./fabricar.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { tenho } from "./inventario.ts";
import { chegarPerto } from "./jogadores.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { centralizar, irPara } from "./mover.ts";

/** A cama dele no dormitório, as que ele arma (cada uma pelo pé, a dele por último) e o colega que já está lá ou perto. */
export interface LugarDeDormir { cama: Pos; armar: Pos[]; junto?: string }

/** Daqui para cima, no escuro, vale o `/tp`. */
const A_PE = 12;
/** Sem achar o colega, até aqui ele vai sozinho. */
const CAMA_A_PE = 64;
const eCama = (i: string) => i.endsWith("_bed");
const nivel = (a: Pos, b: Pos) => Math.abs(a.y - b.y) < 3;

/** Já está ao lado da cama, com todas armadas. */
export async function prontoParaDeitar(ctx: Contexto, o: LugarDeDormir): Promise<boolean> {
	const minha = ctx.memoria.guardado<Pos | null>("cama");
	return minha != null && chave(minha) === chave(o.cama) && distancia(o.cama, await ctx.corpo.estado()) <= 4 && (await porArmar(ctx, o.armar)).length === 0;
}

/** De longe não se vê: conta como por armar. */
async function porArmar(ctx: Contexto, camas: readonly Pos[]): Promise<Pos[]> {
	if (camas.length === 0) return [];
	const vistas = await ctx.corpo.blocos(camas);
	return camas.filter((_, i) => !eCama(vistas[i]!.id));
}

/** Pega nos baús as camas que faltam, vai ao dormitório e arma todas. Os outros só precisam chegar e deitar. */
export async function irParaACama(ctx: Contexto, o: LugarDeDormir): Promise<void> {
	await buscarCamas(ctx, (await porArmar(ctx, o.armar)).length);
	const e = await ctx.corpo.estado(), longe = noPlano(o.cama, e) > A_PE || !nivel(o.cama, e);
	if (longe && o.junto) try {
		await chegarPerto(ctx, { nome: o.junto, uuid: `nome:${o.junto.toLowerCase()}` }, 3, true);
	} catch (x) {
		// Já perto da cama, tanto faz se ele viu o colega: ela é que importa.
		if (!(x instanceof Falha) || noPlano(o.cama, await ctx.corpo.estado()) > CAMA_A_PE) throw x;
		ctx.registrar(`${x.message}; sigo a pé até a cama`);
	}
	for (const pe of await porArmar(ctx, o.armar)) await armar(ctx, pe);
	const faltam = await porArmar(ctx, o.armar);
	if (faltam.length > 0) throw new Falha(`não consegui armar a cama em ${texto(faltam[0]!)}`);
	await encostarNaCama(ctx, o.cama);
	ctx.memoria.guardar("cama", o.cama);
	marcarMeu(ctx, o.cama, true);
}

/** Vai até um lugar encostado na cama. A dois blocos dela pode haver uma parede no meio, e do lado de fora ninguém deita. */
export async function encostarNaCama(ctx: Contexto, pe: Pos): Promise<void> {
	const { corpo } = ctx, prazo = 60 + distancia(pe, await corpo.estado());
	const lados = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
	const emVolta = await corpo.blocos([pe, ...lados.map(([x, z]) => mais(pe, x, 0, z))]);
	if (!emVolta[0]!.carregado || !eCama(emVolta[0]!.id)) return void await irPara(ctx, centro(pe), { alcance: 2, prazo });
	const partes = [pe, ...lados.map(([x, z]) => mais(pe, x, 0, z)).filter((_, i) => eCama(emVolta[i + 1]!.id))];
	const vaos = [...new Map(partes.flatMap((c) => lados.map(([x, z]) => mais(c, x, 0, z))).map((p) => [chave(p), p])).values()];
	const vistos = await corpo.blocos(vaos.flatMap((p) => [p, mais(p, 0, 1, 0), mais(p, 0, -1, 0)]));
	const livres = vaos.filter((_, i) => vistos[3 * i]!.altura < 0.1 && vistos[3 * i + 1]!.altura < 0.1 && temBloco(vistos[3 * i + 2]!));
	const e = await corpo.estado();
	if (livres.some((p) => p.x === Math.floor(e.x) && p.z === Math.floor(e.z) && Math.abs(p.y - e.y) < 1)) return;
	for (const p of livres.sort((a, b) => distancia(a, e) - distancia(b, e))) try {
		return void await irPara(ctx, centro(p), { alcance: 0.6, prazo });
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
	}
	await irPara(ctx, centro(pe), { alcance: 2, prazo });
}

/** O chefe sabe da cama assim que ela entra no baú; ao quadro da equipe a notícia chega de 4 em 4 s de cada lado. */
const NOTICIA_MS = 9_000;
async function buscarCamas(ctx: Contexto, quantas: number): Promise<void> {
	const naMao = async () => [...await tenho(ctx)].reduce((s, [i, n]) => s + (eCama(i) ? n : 0), 0);
	const e = await ctx.corpo.estado();
	let faltam = quantas - await naMao();
	const nosBaus = () => meusBaus(ctx, e.dimensao).reduce((s, b) => s + [...itensDoBau(b)].reduce((t, [i, n]) => t + (eCama(i) ? n : 0), 0), 0);
	if (faltam > 0) await esperarAte(ctx, NOTICIA_MS, async () => nosBaus() >= faltam);
	for (const bau of meusBaus(ctx, e.dimensao).sort((a, b) => distancia(a, e) - distancia(b, e))) for (const [item, n] of itensDoBau(bau)) {
		if (faltam <= 0) return;
		if (!eCama(item) || n <= 0) continue;
		await tirarDoBau(ctx, bau, item, Math.min(n, faltam));
		faltam = quantas - await naMao();
	}
	if (faltam > 0) throw new Falha(`faltam ${faltam} camas nos baús`);
}

/** De um lado da cama ou do outro: num deles pode haver uma bancada, um baú ou outra cama. */
async function aoLado(ctx: Contexto, pe: Pos, { x, z }: { x: number; z: number }): Promise<void> {
	const lados = [mais(pe, -z, 0, -x), mais(pe, z, 0, x), mais(pe, -x, 0, -z)], vistos = await ctx.corpo.blocos(lados);
	const livres = lados.filter((_, i) => !vistos[i]!.carregado || vistos[i]!.altura < 0.1);
	let falhou: unknown = new Falha(`não há onde pisar ao lado de ${texto(pe)}`);
	for (const lado of livres) try {
		await irPara(ctx, centro(lado), { alcance: 0.6, prazo: 60 + noPlano(await ctx.corpo.estado(), pe) });
		return await centralizar(ctx, lado);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		falhou = x;
	}
	throw falhou;
}

/** Sem clicar nela: de noite o clique o deitaria antes de armar as outras. */
export async function armar(ctx: Contexto, pe: Pos, rumo: Rumo = "north"): Promise<void> {
	const cama = [...(await tenho(ctx)).keys()].find(eCama);
	if (!cama) throw new Falha("acabaram as camas da mochila");
	const { x, z } = PASSO[rumo];
	await aoLado(ctx, pe, { x, z });
	for (const b of await ctx.corpo.blocos([pe, mais(pe, x, 0, z)])) if (temBloco(b) && !/chest|barrel|shulker|_bed$/.test(b.id)) await quebrar(ctx, b);
	if (!(await colocar(ctx, pe, cama, `${cama}[facing=${rumo}]`))) return;
	marcarMeu(ctx, pe, true);
	ctx.registrar(`armei uma cama em ${texto(pe)}`);
}
