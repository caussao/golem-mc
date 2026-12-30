import { abastecer, camaNaMao, centro, colocarCama, comidaPronta, type Contexto, Falha, irPara, itensDoBau, meusBaus, recolher, tenho, vestir } from "@golem/habilidades";
import type { Pos } from "@golem/corpo";
import { SemPlano } from "@golem/planejador";
import { daCorQueHouver } from "./cores.ts";
import type { Andamento } from "./fila.ts";
import type { Avanco, Meios } from "./tarefas.ts";

/** O chefe pede "comida": qual, decide quem vai buscar, pelo que há por perto. */
export const COMIDA = "comida";
/** As ferramentas que apressam todo o resto, e quantos lingotes cada uma leva. */
export const FERRAMENTAS = { iron_pickaxe: 3, iron_axe: 3, iron_shovel: 1 } as const;
/** O que faz ele parar de morrer. */
export const PROTECAO = { iron_chestplate: 8, iron_leggings: 7, iron_helmet: 5, iron_boots: 4, iron_sword: 2, shield: 1 } as const;
export const DE_FERRO = { ...FERRAMENTAS, ...PROTECAO } as const;
export type DeFerro = keyof typeof DE_FERRO;
const CARNE_DE: Readonly<Record<string, string>> = { cow: "cooked_beef", pig: "cooked_porkchop", sheep: "cooked_mutton", chicken: "cooked_chicken" };
/** De quantas em quantas ele caça e assa. */
const FORNADA = 8;

/** O que ele ainda não tem, na mochila nem no corpo. Uma melhor serve. */
export function semFerro(itens: ReadonlyMap<string, number>, vestido: readonly (string | undefined)[] = []): DeFerro[] {
	return (Object.keys(DE_FERRO) as DeFerro[]).filter((f) => ![f, f.replace("iron", "diamond"), f.replace("iron", "netherite")].some((i) => (itens.get(i) ?? 0) > 0 || vestido.includes(i)));
}

const daFamilia = (item: string) => (item === COMIDA ? comidaPronta : (i: string) => i.endsWith("_bed"));
const contar = (itens: ReadonlyMap<string, number>, serve: (i: string) => boolean) => [...itens].reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);

/** Junta para a equipe algo que pode vir de vários jeitos, cama de qualquer cor ou qualquer comida pronta, e leva tudo. */
export async function abastecerDaFamilia(ctx: Contexto, t: Andamento, item: string, quantidade: number, baus: readonly Pos[], meios: Meios): Promise<Avanco> {
	const serve = daFamilia(item);
	const itens = await tenho(ctx);
	const tem = contar(itens, serve);
	if (!t.entregando) {
		t.meta ??= quantidade + tem;
		meios.salvar();
		if (tem < t.meta) {
			const qual = item === COMIDA ? await qualComida(ctx, itens) : (await daCorQueHouver(ctx, item)).item;
			const passo = Math.min(t.meta - tem, item === COMIDA ? FORNADA : 1);
			const r = await meios.juntar!({ tipo: "ter", item: qual, quantidade: (itens.get(qual) ?? 0) + passo }).catch(async (x) => {
				// Metade nos baús serve a alguém hoje; na mochila dele, a ninguém.
				const juntou = contar(await tenho(ctx), serve) - (t.meta! - quantidade);
				if (!(x instanceof Falha || x instanceof SemPlano) || juntou * 2 < quantidade) throw x;
				ctx.registrar(`entrego ${juntou} de ${quantidade} ${item}: ${x.message}`);
				t.entregando = true;
				t.feito = 0;
				meios.salvar();
				return "andou" as const;
			});
			return r === "pronto" ? "andou" : r;
		}
		t.entregando = true;
		t.feito = 0;
		meios.salvar();
	}
	for (const [i, n] of itens) {
		const falta = quantidade - (t.feito ?? 0);
		if (falta <= 0) break;
		if (!serve(i) || n <= 0) continue;
		const leva = Math.min(n, falta);
		if (await abastecer(ctx, i, leva, baus) !== "pronto") {
			const r = await meios.juntar!({ tipo: "ter", item: "chest", quantidade: 1 });
			return r === "pronto" ? "andou" : r;
		}
		t.feito = (t.feito ?? 0) + leva;
		meios.salvar();
	}
	return "pronto";
}

/** A carne do bicho mais perto; sem nenhum à vista nem na lembrança, pão. */
async function qualComida(ctx: Contexto, itens: ReadonlyMap<string, number>): Promise<string> {
	const crua = Object.values(CARNE_DE).find((c) => (itens.get(c.replace("cooked_", "")) ?? 0) >= 2);
	if (crua) return crua;
	const [bicho] = ctx.memoria.buscar({ tipo: "mob", chaves: Object.keys(CARNE_DE), perto: await ctx.corpo.estado(), limite: 1 });
	return bicho && bicho.confianca > 0.1 ? CARNE_DE[bicho.chave]! : "bread";
}

/** Até onde vale ir buscar a própria cama, em vez de fazer outra. */
const PERTO_DA_VILA = 200;

/** Pega do estoque o que o chefe separou para ele, veste, e arma a cama na vila, junto das outras, para renascer ali. */
export async function equipar(ctx: Contexto, itens: readonly string[], camas: readonly Pos[], meios: Meios): Promise<Avanco> {
	const mochila = await tenho(ctx);
	const vestido = await ctx.corpo.vestido();
	for (const item of itens) {
		if ((mochila.get(item) ?? 0) > 0 || vestido.includes(item)) continue;
		const r = await meios.avancar({ tipo: "ter", item, quantidade: 1 });
		return r === "pronto" ? "andou" : r;
	}
	await vestir(ctx);
	if (camas.length === 0) return "pronto";
	if (!camaNaMao(mochila)) {
		const { dimensao } = await ctx.corpo.estado();
		if (await trazerCama(ctx, camas[0]!)) return "andou";
		const guardada = meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)]).find(([i, n]) => i.endsWith("_bed") && n > 0)?.[0];
		const r = await meios.avancar({ tipo: "ter", item: guardada ?? (await daCorQueHouver(ctx, "white_bed")).item, quantidade: 1 });
		return r === "pronto" ? "andou" : r;
	}
	await colocarCama(ctx, camas);
	return "pronto";
}

/** Desarma a cama dele que ficou longe das outras, para armar de novo no lugar combinado. */
async function trazerCama(ctx: Contexto, para: Pos): Promise<boolean> {
	const cama = ctx.memoria.guardado<Pos | null>("cama");
	if (!cama || Math.hypot(cama.x - para.x, cama.z - para.z) > PERTO_DA_VILA) return false;
	const e = await ctx.corpo.estado();
	if (e.dimensao !== "overworld") return false;
	await irPara(ctx, centro({ x: cama.x + 1, y: cama.y, z: cama.z }), { alcance: 2.5, prazo: 120 + Math.hypot(cama.x - e.x, cama.z - e.z) });
	const [b] = await ctx.corpo.blocos([cama]);
	if (!b?.carregado) return false;
	// Já não está lá: não vale voltar a procurar.
	if (!b.id.endsWith("_bed")) {
		ctx.memoria.guardar("cama", null);
		return false;
	}
	await recolher(ctx, cama, b.id);
	const veio = camaNaMao(await tenho(ctx)) !== undefined;
	if (veio) ctx.memoria.guardar("cama", null);
	return veio;
}
