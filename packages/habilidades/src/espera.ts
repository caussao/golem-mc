import type { Pos } from "@golem/corpo";
import { hostil } from "./bravos.ts";
import { type Contexto, distancia, Falha, noModoJusto } from "./contexto.ts";
import { refazerPicareta } from "./ferramenta.ts";
import type { Fornada } from "./fornadas.ts";
import { tenho } from "./inventario.ts";
import { colherAVista, estaNaMina, estragaMina, minasPerto } from "./mina.ts";
import { coletar } from "./minerar.ts";
import { eNoite } from "./sobreviver.ts";
import { armadurado } from "./vestir.ts";

/** Mais longe que isto, a volta custaria mais que uma espera curta. */
const RAIO = 20;
/** Numa espera longa dá tempo de ir mais longe e de cavar até o que está enterrado. O jogo segue esquentando a fornalha. */
const RAIO_NA_LONGA = 32;
const ESPERA_LONGA_MS = 60_000;
const ENTERRADO_ATE = 16;
/** À noite e sem armadura, só o que está encostado, com a volta a poucos passos. */
const RAIO_NA_NOITE = 10;
/** Com monstro no mesmo andar, só o que está ao lado da fornalha. O da caverna lá embaixo não conta. */
const RAIO_COM_MONSTRO = 5;
const MESMO_ANDAR = 5;
/** Com menos que isto para ficar pronto, sair não compensa. */
const VALE_SAIR_MS = 12_000;
const POR_VEZ = 8;

/** O que sempre volta a faltar, na ordem em que faz mais falta, e com quanto ele se dá por satisfeito. */
const UTEIS: readonly { item: string; soma: RegExp; chega: number; blocos: readonly string[] }[] = [
	{ item: "coal", soma: /^(char)?coal$/, chega: 24, blocos: ["coal_ore", "deepslate_coal_ore"] },
	{ item: "raw_iron", soma: /^(raw_iron|iron_ingot)$/, chega: 48, blocos: ["iron_ore", "deepslate_iron_ore"] },
	...["oak", "birch", "spruce", "jungle", "acacia", "dark_oak", "cherry", "mangrove", "pale_oak"].map((m) => ({ item: `${m}_log`, soma: /_log$/, chega: 16, blocos: [`${m}_log`] })),
	{ item: "cobblestone", soma: /^cobblestone$/, chega: 64, blocos: ["stone"] },
];

/** Uma vila leva centenas de pedras e troncos: em equipe, ele só se dá por satisfeito com três vezes mais. */
const EM_EQUIPE = 3;

/**
 * Enquanto a fornalha esquenta, junta ali por perto algo de que sempre precisa. `false`: não havia nada que valesse,
 * e é melhor esperar ao lado dela. `adiar` guarda o que não rendeu, para não tentar de novo a cada volta.
 */
export async function aproveitarEspera(ctx: Contexto, fogo: Fornada, adiar: Map<string, number>): Promise<boolean> {
	if (fogo.faltaMs < VALE_SAIR_MS) return false;
	const vezes = ctx.equipe ? EM_EQUIPE : 1;
	/** Pronta a fornada, ele larga o que estiver fazendo e vai buscá-la. */
	const pronta = Date.now() + fogo.faltaMs;
	const e = await ctx.corpo.estado();
	if (e.dimensao !== fogo.dimensao || distancia(e, fogo.onde) > RAIO * 2 || e.vida < 12) return false;
	const longa = fogo.faltaMs > ESPERA_LONGA_MS;
	const bravo = (await ctx.corpo.entidades(14, ["hostile"])).some((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) <= MESMO_ANDAR);
	const raio = bravo ? RAIO_COM_MONSTRO : eNoite(ctx) && !(await armadurado(ctx)) ? RAIO_NA_NOITE : longa ? RAIO_NA_LONGA : RAIO;
	const minas = minasPerto(ctx, e);
	const dentro = minas.find((t) => estaNaMina(t, e));
	if (dentro) {
		const tem = await tenho(ctx);
		const faltam = UTEIS.filter((u) => faltaDe(u, tem, vezes) > 0 && (adiar.get(`mina ${u.item}`) ?? 0) <= Date.now());
		if (faltam.length === 0 || await colherAVista(ctx, dentro, faltam.flatMap((u) => u.blocos).filter((b) => b.endsWith("_ore")))) return faltam.length > 0;
		for (const u of faltam) adiar.set(`mina ${u.item}`, Date.now() + 120_000);
		return false;
	}
	if (![...(await tenho(ctx)).keys()].some((i) => i.endsWith("_pickaxe"))) await refazerPicareta(ctx);
	const estraga = (b: Pos & { exposto: boolean }) => minas.some((t) => estragaMina(t, b));
	const [tem, visto] = [await tenho(ctx), await ctx.corpo.varrer(longa ? 2 : 1, UTEIS.flatMap((u) => u.blocos), 500)];
	const perto = visto.achados.filter((b) => distancia(b, fogo.onde) <= raio && (b.exposto || (longa && !noModoJusto(ctx) && b.id.endsWith("_ore") && distancia(b, e) <= ENTERRADO_ATE)) && !estraga(b));
	// A coleta olha de novo por conta própria: ela também não pode ver as paredes da mina.
	const semParedes = minas.length === 0 ? ctx : trocando(ctx, { corpo: trocando(ctx.corpo, {
		varrer: async (...a) => { const v = await ctx.corpo.varrer(...a); return { ...v, achados: v.achados.filter((b) => !estraga(b)) }; },
	}) });
	const servem = new Set((await ctx.corpo.blocos(umDeCada(perto), true)).filter((b) => b.soltaItem !== false).map((b) => b.id));
	for (const u of UTEIS) {
		const falta = faltaDe(u, tem, vezes);
		const aVista = perto.filter((b) => u.blocos.includes(b.id) && servem.has(b.id)).length;
		if (falta <= 0 || aVista === 0 || (adiar.get(`espera ${u.item}`) ?? 0) > Date.now()) continue;
		ctx.registrar(`enquanto a fornalha esquenta (${Math.ceil(fogo.faltaMs / 1000)} s): ${u.item}`);
		const antes = tem.get(u.item) ?? 0;
		try {
			await coletar(semParedes, u.item, Math.min(falta, POR_VEZ), u.blocos, { onde: fogo.onde, raio, ate: pronta });
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(x.message);
		}
		if (((await tenho(ctx)).get(u.item) ?? 0) > antes) return true;
		adiar.set(`espera ${u.item}`, Date.now() + 120_000);
	}
	return false;
}

const faltaDe = (u: typeof UTEIS[number], tem: ReadonlyMap<string, number>, vezes: number) => u.chega * vezes - [...tem].reduce((s, [i, n]) => s + (u.soma.test(i) ? n : 0), 0);

/** O mesmo objeto, com estas partes no lugar das dele. */
const trocando = <T extends object>(de: T, partes: Partial<T>): T => new Proxy(de, {
	get(alvo, nome) {
		if (nome in partes) return partes[nome as keyof T];
		const v: unknown = Reflect.get(alvo, nome, alvo);
		return typeof v === "function" ? v.bind(alvo) : v;
	},
	set: (alvo, nome, v) => Reflect.set(alvo, nome, v, alvo),
});

/** Um bloco de cada tipo basta para saber se a ferramenta serve. */
const umDeCada = (bs: readonly (Pos & { id: string })[]) => [...new Map(bs.map((b) => [b.id, b])).values()];
