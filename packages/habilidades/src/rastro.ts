import type { Entidade, Pos } from "@golem/corpo";
import type { Achado, Lugar } from "@golem/memoria";
import { type Contexto, distancia, evitarLugar, Falha, noPlano, serve, texto } from "./contexto.ts";
import { alturaEm, irPara } from "./mover.ts";
import { intocavel } from "./protegidas.ts";

/** Bicho anda, e os colegas também caçam: depois disto, onde ele estava já não diz nada. */
const RECENTE_MS = 5 * 60_000;
/** Mais perto que isto ele já o veria. */
const A_VISTA = 40;
/** Quem está tão abaixo da superfície está numa caverna: cavar até ele custa mais que a carne. */
const ENTERRADO = 10;
const OUTRA_ALTURA = 30;
/** Lembranças vazias seguidas antes de largar o rastro. */
const MAX_VAZIAS = 2;
const LARGOU_MS = 5 * 60_000;
/** Os bichos lembrados formam grupos de até este tamanho. */
const GRUPO = 32;

const CARNE_CRUA = new Set(["beef", "porkchop", "mutton", "chicken", "rabbit"]);
/** Toda carne serve à mesma fome: a conta das viagens perdidas é uma só. */
const assunto = (item: string) => (CARNE_CRUA.has(item) ? "carne" : item);
const perdidas = new WeakMap<object, Map<string, { vezes: number; quando: number }>>();
const contaDe = (ctx: Pick<Contexto, "memoria">) => {
	const c = perdidas.get(ctx.memoria) ?? new Map<string, { vezes: number; quando: number }>();
	perdidas.set(ctx.memoria, c);
	return c;
};

/** Já perdeu viagens demais por lembranças: por uns minutos, só vale o que ele vê ou o que achar procurando. */
export function semRastro(ctx: Pick<Contexto, "memoria">, item: string): boolean {
	const p = contaDe(ctx).get(assunto(item));
	return p !== undefined && p.vezes >= MAX_VAZIAS && Date.now() - p.quando < LARGOU_MS;
}
/** Achou: a conta recomeça. */
export const acertouRastro = (ctx: Pick<Contexto, "memoria">, item: string) => { contaDe(ctx).delete(assunto(item)); };

/** O bicho lembrado que vale a viagem: visto há pouco, na superfície e de ninguém. */
export function bichoLembrado(ctx: Contexto, item: string, bichos: readonly string[], e: Pos & { dimensao: string }, aceitar: (l: Lugar) => boolean): Achado | undefined {
	if (semRastro(ctx, item)) return undefined;
	const agora = Date.now();
	const [l] = ctx.memoria.buscar({ tipo: "mob", chaves: bichos, perto: e, limite: 1, aceitar: (x) => {
		const chao = alturaEm(e.dimensao, x);
		return agora - x.vistoUltimo < RECENTE_MS && noPlano(x, e) > A_VISTA && (chao === undefined ? Math.abs(x.y - e.y) < OUTRA_ALTURA : x.y >= chao - ENTERRADO)
			&& serve(ctx, x) && !intocavel(ctx, e.dimensao, x) && aceitar(x);
	} });
	return l;
}

/** Dos que ele lembrava aqui em volta, os que já não estão saem da memória. A equipe recebe a notícia pelo quadro. */
export async function conferirBichos(ctx: Contexto, bichos: readonly string[]): Promise<Entidade[]> {
	const e = await ctx.corpo.estado();
	const vivos = (await ctx.corpo.entidades(A_VISTA + 16)).filter((x) => bichos.includes(x.tipo));
	for (const l of ctx.memoria.todos("mob", e.dimensao)) {
		if (l.esgotado || !bichos.includes(l.chave) || distancia(l, e) >= A_VISTA || vivos.some((v) => v.tipo === l.chave && noPlano(v, l) < GRUPO)) continue;
		ctx.memoria.esgotar(l.id);
	}
	return vivos;
}

/** Vai até onde lembra de ter visto o bicho. `false`: não chegou, ou não há mais nenhum ali. */
export async function seguirRastro(ctx: Contexto, item: string, l: Achado, bichos: readonly string[]): Promise<boolean> {
	ctx.registrar(`lembro de ${l.chave} em ${texto(l)}`);
	await irPara(ctx, l, { alcance: 16, prazo: 60 + l.distancia }).catch((x) => {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`não cheguei a ${l.chave} em ${texto(l)}: deixo para depois`);
		evitarLugar(ctx, l.chave, l);
	});
	if ((await conferirBichos(ctx, bichos)).length > 0) return true;
	const conta = contaDe(ctx);
	const antes = conta.get(assunto(item));
	const vezes = (antes && Date.now() - antes.quando < LARGOU_MS ? antes.vezes : 0) + 1;
	conta.set(assunto(item), { vezes, quando: Date.now() });
	if (vezes >= MAX_VAZIAS) ctx.registrar(`fui a ${vezes} lugares onde lembrava de haver ${bichos.length > 1 ? "bicho" : l.chave} e não havia: largo o rastro`);
	return false;
}
