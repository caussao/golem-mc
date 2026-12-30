import type { Pos } from "@golem/corpo";
import { type Contexto, Falha, noPlano, SemSaida, texto } from "./contexto.ts";
import { alturaEm, irPara } from "./mover.ts";
import { observar } from "./observar.ts";
import { comBando } from "./saqueadores.ts";

const CASA = 48;

/** Onde cada madeira costuma crescer. */
const MATAS: Readonly<Record<string, readonly string[]>> = {
	cherry: ["cherry_grove"], birch: ["birch_forest", "old_growth_birch_forest", "forest"], oak: ["forest", "flower_forest", "wooded_badlands"],
	spruce: ["taiga", "snowy_taiga", "old_growth_pine_taiga", "old_growth_spruce_taiga", "grove", "windswept_forest"],
	jungle: ["jungle", "sparse_jungle", "bamboo_jungle"], acacia: ["savanna", "savanna_plateau", "windswept_savanna"],
	dark_oak: ["dark_forest"], pale_oak: ["pale_garden"], mangrove: ["mangrove_swamp"],
};
/** A areia não é anotada bloco por bloco: um deserto encheria a memória. Pelo bioma ele sabe onde procurar. */
const DO_CHAO: Readonly<Record<string, readonly string[]>> = {
	sand: ["beach", "snowy_beach", "desert", "river"], gravel: ["river", "stony_shore", "windswept_gravelly_hills"], clay: ["river", "swamp", "mangrove_swamp"],
};
export const matasDe = (blocos: readonly string[]) => blocos.flatMap((b) => DO_CHAO[b] ?? MATAS[/^(\w+)_log$/.exec(b)?.[1] ?? ""] ?? []);

/** As voltas em torno de casa: a que distância e quantos pontos cada uma tem. De cada ponto ele enxerga uns 100 blocos. */
const VOLTAS = [[100, 6], [200, 10], [300, 14]] as const;
export const TETO_DA_BUSCA = 300;
/** Mais longe de casa do que isto, ele já está de viagem: a volta é em torno de onde está. */
const DE_VIAGEM = 400;
/** Depois disto o mundo já mudou, e vale olhar de novo. */
const BUSCA_VALE_MS = 20 * 60_000;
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
/** Até onde vale ir por uma lembrança: quanto mais ele já olhou em volta, mais longe. */
export const longeQueVale = (ctx: Pick<Contexto, "memoria">, item: string, dimensao: string) => 200 + 100 * (buscaDe(ctx, item, dimensao)?.olhados.length ?? 0);

/** A vila da equipe, a base ou a cama: é em volta dela que se procura. */
function casaDele(ctx: Pick<Contexto, "memoria">, e: Pos & { dimensao: string }): Pos | undefined {
	const base = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
	const lugares = [ctx.memoria.guardado<Pos[]>("estoque da equipe")?.[0], base?.dimensao === e.dimensao ? base : undefined, ctx.memoria.guardado<Pos | null>("cama")];
	return e.dimensao === "overworld" ? lugares.find((p) => p && noPlano(p, e) < DE_VIAGEM) ?? undefined : undefined;
}

/** Ele ou um colega já passou os olhos por ali. O que é bicho, árvore ou minério estaria na memória. */
function jaVisto(ctx: Contexto, dimensao: string, p: { x: number; z: number }): boolean {
	if (alturaEm(dimensao, p) !== undefined) return true;
	const regiao = (v: number) => Math.floor(v / 64);
	return [-32, 32].every((x) => [-32, 32].every((z) => ctx.memoria.naCelula(dimensao, "bioma", `${regiao(p.x + x)},${regiao(p.z + z)}`).length > 0));
}

/** A altura do chão onde ele quer ir ou, se ninguém viu, a do último pedaço conhecido no caminho. */
function alturaRumoA(e: Pos & { dimensao: string }, p: { x: number; z: number }): number {
	const passos = Math.ceil(noPlano(p as Pos, e) / 16);
	for (let i = 0; i <= passos; i++) {
		const y = alturaEm(e.dimensao, { x: p.x + ((e.x - p.x) * i) / passos, z: p.z + ((e.z - p.z) * i) / passos });
		if (y !== undefined) return y;
	}
	return Math.max(e.y, 64);
}

/**
 * Procura `item` dando voltas em torno de casa, da mais curta para a mais longa. Em linha reta ele acabava a dois mil
 * blocos de uma coisa que havia do outro lado da vila.
 */
async function darAVolta(ctx: Contexto, item: string, e: Pos & { dimensao: string }, biomas: readonly string[], anotado: boolean): Promise<void> {
	const { memoria } = ctx;
	if (alturaEm(e.dimensao, e) === undefined) await observar(ctx, 5);
	const marca = `busca:${e.dimensao}:${item}:`, velha = buscaDe(ctx, item, e.dimensao);
	if (!velha) ctx.equipe?.soltarTodas(marca);
	const b: Busca = velha ?? { de: { ...(casaDele(ctx, e) ?? { x: e.x, y: e.y, z: e.z }) }, dimensao: e.dimensao, desde: Date.now(), olhados: [] };
	const olhar = async (p: { x: number; z: number }, dizer: string): Promise<boolean> => {
		b.olhados.push([Math.round(p.x), Math.round(p.z)]);
		ctx.equipe?.pegar(`${marca}${Math.round(p.x)}:${Math.round(p.z)}:${Date.now()}`);
		memoria.guardar(nomeDaBusca(item), b);
		const destino = { x: p.x, y: alturaRumoA(e, p), z: p.z };
		ctx.registrar(`${dizer} ${texto(destino)}`);
		await irPara(ctx, destino, { alcance: 14, prazo: 60 + noPlano(p as Pos, e) }).catch((f) => { if (!(f instanceof Falha)) throw f; });
		if (noPlano(await ctx.corpo.estado(), e) <= 16) return false;
		await observar(ctx, 6);
		return true;
	};
	// O que um colega olhou há pouco, ou vai olhar, é dele: dois atrás de ovelha davam a mesma volta, um atrás do outro.
	const deles = () => [...ctx.equipe?.alheias().keys() ?? []].filter((k) => k.startsWith(marca)).map((k) => k.slice(marca.length).split(":").map(Number) as [number, number, number]).filter(([, , quando]) => Date.now() - quando < BUSCA_VALE_MS);
	const olhado = (p: { x: number; z: number }, raio: number) => [...b.olhados, ...deles()].some(([x, z]) => Math.hypot(x! - p.x, z! - p.z) < raio);
	const [mata] = biomas.length === 0 ? [] : memoria.buscar({ tipo: "bioma", chaves: [...biomas], perto: e, limite: 1, aceitar: (l) => !comBando(ctx, l) && noPlano(l, b.de) < TETO_DA_BUSCA + 60 && !olhado(l, 56) });
	if (mata && await olhar(mata, `procurando ${item} em ${mata.chave}, em`)) return;
	const mar = (p: { x: number; z: number }) => memoria.buscar({ tipo: "bioma", chaves: MARES, perto: { ...p, y: 64, dimensao: e.dimensao }, limite: 1, raio: 40 }).length > 0;
	let parado = 0;
	const voltas = VOLTAS.map(([raio, pontos]) => Array.from({ length: pontos }, (_, i) => ({ x: b.de.x + Math.cos((i * 2 * Math.PI) / pontos) * raio, z: b.de.z + Math.sin((i * 2 * Math.PI) / pontos) * raio, raio }))
		.filter((p) => !(anotado && jaVisto(ctx, e.dimensao, p)) && !mar(p) && !comBando(ctx, { ...p, dimensao: e.dimensao })));
	// Onde pasta uma ovelha pastam outras: quem acabou de achar olha em volta dali, em vez de cruzar a vila para fechar a volta de perto.
	for (const volta of b.achou ? [voltas.flat()] : voltas) {
		for (;;) {
			// Bicho só se vê de perto: passar por ali conta pouco, mas ajuda a escolher.
			const custo = (q: { x: number; z: number }) => noPlano(q as Pos, e) + (jaVisto(ctx, e.dimensao, q) ? 80 : 0) + (b.achou ? noPlano(q as Pos, b.de) / 2 : 0);
			const [p] = volta.filter((q) => !olhado(q, 40)).sort((q, r) => custo(q) - custo(r));
			if (!p) break;
			if (await olhar(p, `procurando ${item} a ${p.raio} blocos de casa, em`)) return;
			if (++parado >= 3) throw new SemSaida(`não consegui sair de ${texto(e)} para procurar ${item}`);
		}
	}
	memoria.guardar(nomeDaBusca(item), b);
	throw new Falha(`procurei ${item} em volta de ${texto(b.de)}, até ${TETO_DA_BUSCA} blocos, e não achei`);
}

const MARES = ["ocean", "deep_ocean", "cold_ocean", "lukewarm_ocean", "warm_ocean", "deep_cold_ocean"];

/**
 * Anda até onde ainda não olhou e memoriza o que vê. Com `item`, dá voltas em torno de casa e desiste no teto; sem ele, vai
 * à região menos conhecida, preferindo seguir em frente. `anotado`: se aquilo estaria na memória de quem já passou por lá.
 */
export async function explorar(ctx: Contexto, biomas: readonly string[] = [], item?: string, anotado = true): Promise<void> {
	const e = await ctx.corpo.estado();
	if (item) return darAVolta(ctx, item, e, biomas, anotado);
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
		const agua = ctx.memoria.buscar({ tipo: "bioma", chaves: MARES, perto: { ...p, y: 64, dimensao: e.dimensao }, limite: 1, raio: 40 }).length;
		return { a, p, nota: (visitas[casa(p.x, p.z)] ?? 0) * 2 + (1 - Math.cos(a - rumo)) + agua * 2.5 + Math.random() * 0.2 };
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
