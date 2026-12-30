import { Planejador, SemPlano } from "@golem/planejador";
import { type Contexto, distancia, Falha } from "./contexto.ts";
import { bancadaAoPe, fabricar } from "./fabricar.ts";
import { tenho } from "./inventario.ts";
import { estacoes } from "./protegidas.ts";

/** Uma bancada a esta distância ainda serve, a quem não tem como fazer outra. */
const BANCADA_PERTO = 20;
/** Quem já está no meio disto: indo até a bancada ele precisa cavar, e cavando pede a picareta outra vez. */
const fazendo = new WeakSet<object>();

/** Somar o custo de cada receita leva tempo: um planejador por jogo basta. */
const planejadores = new WeakMap<object, Planejador>();

/** Faz um agora, só com o que já está na mochila, sem sair para buscar nada. Três pedras da obra voltam logo com ela. */
export async function fazerComOQueTem(ctx: Contexto, item: string): Promise<boolean> {
	if (ctx.jogo.receitasDe(item).length === 0) return false;
	const inventario = await tenho(ctx);
	const planejador = planejadores.get(ctx.jogo) ?? new Planejador(ctx.jogo);
	planejadores.set(ctx.jogo, planejador);
	const e = await ctx.corpo.estado();
	if (fazendo.has(ctx.memoria)) return false;
	const mesas = estacoes(ctx, e.dimensao).filter((l) => l.chave === "crafting_table" && distancia(l, e) < BANCADA_PERTO);
	const comMesa = (mesa: boolean) => {
		try {
			const passos = planejador.planejar({ tipo: "ter", item, quantidade: (inventario.get(item) ?? 0) + 1 }, { inventario, estacoes: { mesa, fornalha: false } });
			const prontos = passos.filter((p) => p.tipo === "fabricar");
			return prontos.length > 0 && prontos.length === passos.length ? prontos : undefined;
		} catch (x) {
			if (!(x instanceof SemPlano)) throw x;
			return undefined;
		}
	};
	const aoPe = mesas.some((l) => bancadaAoPe(l, e));
	// Com madeira para outra, não vai até a que está longe: do fundo de um túnel, subir até lá sem picareta levava minutos.
	const passos = comMesa(aoPe) ?? (mesas.length > 0 && !aoPe ? comMesa(true) : undefined);
	if (!passos) return false;
	fazendo.add(ctx.memoria);
	try {
		for (const p of passos) await fabricar(ctx, p);
		return true;
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		return false;
	} finally {
		fazendo.delete(ctx.memoria);
	}
}

/** Só estes pedem mais que pedra. */
const PEDE_FERRO = /(?:gold|diamond|emerald|redstone)_ore$|^obsidian$/;
/** Com menos que isto por tirar, a picareta melhor não se paga. */
const COMPENSA = 9;
export const DE_PICARETA = /_ore$|stone$|^(?:andesite|diorite|granite|tuff)$/;
const PEDRAS = 3;

/** A picareta quebrou no meio do serviço: com pedra e madeira na mochila, faz outra ali mesmo. */
export async function refazerPicareta(ctx: Contexto, bloco = "stone"): Promise<boolean> {
	return fazerComOQueTem(ctx, PEDE_FERRO.test(bloco) ? "iron_pickaxe" : "stone_pickaxe");
}

/** Só tem a de madeira, e o serviço é grande: quantas pedras faltam para a de pedra, que quebra no dobro da velocidade. */
export async function pedrasParaAfiar(ctx: Contexto, bloco: string, falta: number): Promise<number | undefined> {
	const tem = await tenho(ctx);
	// As três que ele acabou de tirar para isto não diminuem o serviço.
	if (!DE_PICARETA.test(bloco) || falta + Math.min(PEDRAS, tem.get("cobblestone") ?? 0) < COMPENSA) return undefined;
	const picaretas = [...tem.keys()].filter((i) => i.endsWith("_pickaxe"));
	if (picaretas.length === 0 || picaretas.some((i) => !i.startsWith("wooden_"))) return undefined;
	const madeira = [...tem].some(([i, n]) => (i === "stick" || i.endsWith("_planks") ? n >= 2 : i.endsWith("_log")));
	return madeira ? Math.max(0, PEDRAS - (tem.get("cobblestone") ?? 0)) : undefined;
}

/** Com menos troncos que isto por cortar, o machado não se paga: na mão são 3 s em cada, no de madeira 1,5 s e no de pedra 0,75 s. */
const TRONCOS_DO_MACHADO = 6;
/** Trocar o de madeira pelo de pedra poupa bem menos. */
export const TRONCOS_DA_TROCA = 24;

/** O machado que valeria fazer antes de cortar tantos troncos. `undefined`: o que ele tem basta. */
export async function machadoQueFalta(ctx: Contexto, falta: number): Promise<"stone_axe" | "wooden_axe" | undefined> {
	const tem = await tenho(ctx);
	const meus = [...tem.keys()].filter((i) => i.endsWith("_axe"));
	if (meus.some((i) => !i.startsWith("wooden_")) || falta < (meus.length > 0 ? TRONCOS_DA_TROCA : TRONCOS_DO_MACHADO)) return undefined;
	return (tem.get("cobblestone") ?? 0) >= PEDRAS ? "stone_axe" : meus.length > 0 ? undefined : "wooden_axe";
}

/** Quantos blocos as picaretas da mochila ainda quebram. */
export async function usosDePicareta(ctx: Contexto): Promise<number> {
	return (await ctx.corpo.inventario()).reduce((s, p) => s + (p.item.endsWith("_pickaxe") ? (p.resistencia ?? 999) - (p.desgaste ?? 0) : 0), 0);
}
