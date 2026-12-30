import type { Pos } from "@golem/corpo";
import { biomasDe } from "@golem/planejador";
import { type Contexto, Falha, noPlano, SemSaida, texto } from "./contexto.ts";
import { atento, type Destino, mapaDe, OLHADO_VALE_MS, ondeProcurar } from "./mapa.ts";
import { alturaEm, irPara } from "./mover.ts";
import { observar } from "./observar.ts";

const CASA = 48;

/** A areia não é anotada bloco por bloco: um deserto encheria a memória. Pelo bioma ele sabe onde procurar. */
export const matasDe = (blocos: readonly string[]) => [...new Set(blocos.flatMap(biomasDe))];

export const TETO_DA_BUSCA = 300;
/** Pelo que alguém viu vale ir mais longe: as voltas até o teto somam muito mais que a ida direta. */
const SABIDO_ATE = 640;
/** Mais longe de casa do que isto, ele já está de viagem: a volta é em torno de onde está. */
const DE_VIAGEM = 400;
/** Depois disto o mundo já mudou, e vale olhar de novo. */
const BUSCA_VALE_MS = OLHADO_VALE_MS;
interface Busca { de: Pos; dimensao: string; desde: number; olhados: [number, number][]; /** Já achou um há pouco, e quer mais. */ achou?: true }
const nomeDaBusca = (item: string) => `busca:${item}`;

function buscaDe(ctx: Pick<Contexto, "memoria">, item: string, dimensao: string): Busca | undefined {
	const b = ctx.memoria.guardado<Busca | null>(nomeDaBusca(item));
	return b?.dimensao === dimensao && Date.now() - b.desde < BUSCA_VALE_MS ? b : undefined;
}
/** Depois de achar, quanto ele ainda lembra por onde passou. */
const ACHOU_VALE_MS = 5 * 60_000;
/** Achou: por uns minutos, contados da última que achou, ele não volta aonde já olhou, porque quem quer quatro camas procura ovelha três vezes seguidas. Depois começa do zero. */
export function acabarBusca(ctx: Pick<Contexto, "memoria">, item: string): void {
	const b = ctx.memoria.guardado<Busca | null>(nomeDaBusca(item));
	if (b) ctx.memoria.guardar(nomeDaBusca(item), { ...b, achou: true, desde: Date.now() - BUSCA_VALE_MS + ACHOU_VALE_MS });
}
/** Chegou de viagem: as voltas atrás disto são em torno daqui, e não de casa, onde já procuraram. */
export function procurarDaqui(ctx: Pick<Contexto, "memoria">, item: string, e: Pos & { dimensao: string }): void {
	ctx.memoria.guardar(nomeDaBusca(item), { de: { x: e.x, y: e.y, z: e.z }, dimensao: e.dimensao, desde: Date.now(), olhados: [] } satisfies Busca);
}
/** Até onde vale ir por uma lembrança: quanto mais ele já olhou em volta, mais longe. */
export const longeQueVale = (ctx: Pick<Contexto, "memoria">, item: string, dimensao: string) => 200 + 100 * (buscaDe(ctx, item, dimensao)?.olhados.length ?? 0);

/** A vila da equipe, a base ou a cama: é em volta dela que se procura. */
function casaDele(ctx: Pick<Contexto, "memoria">, e: Pos & { dimensao: string }): Pos | undefined {
	const base = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
	const lugares = [ctx.memoria.guardado<Pos[]>("estoque da equipe")?.[0], base?.dimensao === e.dimensao ? base : undefined, ctx.memoria.guardado<Pos | null>("cama")];
	return e.dimensao === "overworld" ? lugares.find((p) => p && noPlano(p, e) < DE_VIAGEM) ?? undefined : undefined;
}

/** A altura do chão onde ele quer ir ou, se ninguém viu, a do último pedaço conhecido no caminho. */
function alturaRumoA(ctx: Contexto, e: Pos & { dimensao: string }, p: { x: number; z: number }): number {
	const passos = Math.ceil(noPlano(p as Pos, e) / 16);
	for (let i = 0; i <= passos; i++) {
		const q = { x: p.x + ((e.x - p.x) * i) / passos, z: p.z + ((e.z - p.z) * i) / passos };
		const y = alturaEm(e.dimensao, q) ?? mapaDe(ctx).pedaco(e.dimensao, q)?.y;
		if (y !== undefined) return y;
	}
	return Math.max(e.y, 64);
}

/**
 * Procura `item` onde a equipe tem mais motivo para crer que haja, por perto de casa: o que alguém viu, onde já se abateu, o
 * bioma certo que ninguém olhou, a seed; e, sem nada disso, voltas em torno de casa, da mais curta para a mais longa.
 */
async function darAVolta(ctx: Contexto, item: string, e: Pos & { dimensao: string }, biomas: readonly string[]): Promise<void> {
	const { memoria } = ctx;
	if (alturaEm(e.dimensao, e) === undefined) await observar(ctx, 5);
	const marca = `busca:${e.dimensao}:${item}:`, velha = buscaDe(ctx, item, e.dimensao);
	if (!velha) ctx.equipe?.soltarTodas(marca);
	const b: Busca = velha ?? { de: { ...(casaDele(ctx, e) ?? { x: e.x, y: e.y, z: e.z }) }, dimensao: e.dimensao, desde: Date.now(), olhados: [] };
	const olhar = async (d: Destino): Promise<boolean> => {
		b.olhados.push([Math.round(d.x), Math.round(d.z)]);
		ctx.equipe?.pegar(`${marca}${Math.round(d.x)}:${Math.round(d.z)}:${Date.now()}`);
		memoria.guardar(nomeDaBusca(item), b);
		const destino = { x: d.x, y: d.y ?? alturaRumoA(ctx, e, d), z: d.z };
		ctx.registrar(`procurando ${item} em ${texto(destino)}, a ${Math.round(d.distancia)} blocos: ${d.motivo}`);
		await irPara(ctx, destino, { alcance: 14, prazo: 60 + noPlano(destino, e), basta: await atento(ctx, item) }).catch((f) => { if (!(f instanceof Falha)) throw f; });
		if (noPlano(await ctx.corpo.estado(), e) <= 16) return false;
		await observar(ctx, 6);
		return true;
	};
	for (let parado = 0; parado < 3; parado++) {
		const [d] = ondeProcurar(ctx, item, e, { casa: b.de, teto: TETO_DA_BUSCA + 60, sabidoAte: SABIDO_ATE, biomas, olhados: b.olhados, aquiPerto: b.achou, limite: 1 });
		if (!d) {
			memoria.guardar(nomeDaBusca(item), b);
			throw new Falha(`procurei ${item} em volta de ${texto(b.de)}, até ${TETO_DA_BUSCA} blocos, e não achei`);
		}
		if (await olhar(d)) return;
	}
	throw new SemSaida(`não consegui sair de ${texto(e)} para procurar ${item}`);
}

const MARES = ["ocean", "deep_ocean", "cold_ocean", "lukewarm_ocean", "warm_ocean", "deep_cold_ocean"];

/**
 * Anda até onde ainda não olhou e memoriza o que vê. Com `item`, dá voltas em torno de casa e desiste no teto; sem ele, vai
 * à região menos conhecida, preferindo seguir em frente.
 */
export async function explorar(ctx: Contexto, biomas: readonly string[] = [], item?: string): Promise<void> {
	const e = await ctx.corpo.estado();
	if (item) return darAVolta(ctx, item, e, biomas);
	const chave = `explorado:${e.dimensao}`;
	const visitas = ctx.memoria.guardado<Record<string, number>>(chave) ?? {};
	const rumo = ctx.memoria.guardado<number>("rumo") ?? Math.random() * Math.PI * 2;
	const casa = (x: number, z: number) => `${Math.floor(x / CASA)},${Math.floor(z / CASA)}`;
	visitas[casa(e.x, e.z)] = (visitas[casa(e.x, e.z)] ?? 0) + 1;

	// Um pedaço ainda não visitado da mata certa vale mais que qualquer direção nova.
	const [mata] = biomas.length === 0 ? [] : ctx.memoria.buscar({ tipo: "bioma", chaves: [...biomas], perto: e, limite: 1, aceitar: (l) => !visitas[casa(l.x, l.z)] && noPlano(l, e) < 400 });
	if (mata) {
		ctx.registrar(`procurando em ${mata.chave}, em ${texto(mata)}`);
		visitas[casa(mata.x, mata.z)] = 1;
		ctx.memoria.guardar(chave, visitas);
		await irPara(ctx, mata, { alcance: 14, prazo: 60 + noPlano(mata, e) }).catch((f) => { if (!(f instanceof Falha)) throw f; });
		if (noPlano(await ctx.corpo.estado(), e) > 10) return void await observar(ctx, 6);
	}

	const opcoes = Array.from({ length: 12 }, (_, i) => {
		const a = (i * Math.PI) / 6;
		const p = { x: e.x + Math.cos(a) * 56, z: e.z + Math.sin(a) * 56 };
		const visto = mapaDe(ctx).pedaco(e.dimensao, p) ? 1 : 0;
		const agua = ctx.memoria.buscar({ tipo: "bioma", chaves: MARES, perto: { ...p, y: 64, dimensao: e.dimensao }, limite: 1, raio: 40 }).length;
		return { a, p, nota: (visitas[casa(p.x, p.z)] ?? 0) * 2 + (1 - Math.cos(a - rumo)) + agua * 2.5 + visto * 1.5 + Math.random() * 0.2 };
	}).sort((x, y) => x.nota - y.nota);

	for (const o of opcoes.slice(0, 3)) {
		const destino = { ...o.p, y: alturaEm(e.dimensao, o.p) ?? Math.max(e.y, 64) };
		ctx.registrar(`explorando na direção de ${texto(destino)}`);
		ctx.memoria.guardar("rumo", o.a);
		try {
			await irPara(ctx, destino, { alcance: 12, prazo: 90 });
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
		}
		visitas[casa(o.p.x, o.p.z)] = (visitas[casa(o.p.x, o.p.z)] ?? 0) + 1;
		ctx.memoria.guardar(chave, visitas);
		if (noPlano(await ctx.corpo.estado(), e) > 16) {
			await observar(ctx, 6);
			return;
		}
	}
	// Nem uma direção deu certo: quem chamou decide o que fazer.
	throw new SemSaida(`não consegui sair de ${texto(e)} para explorar`);
}
