import type { Entidade, Pos } from "@golem/corpo";
import { type Contexto, distancia, Falha } from "./contexto.ts";
import { guardarPorTipo } from "./estoque.ts";
import { itensDoBau, meusBaus } from "./guardar.ts";
import { tenho } from "./inventario.ts";
import { apanhar, arranjarTesoura, tosquiar } from "./minerar.ts";
import type { MeiosDaObra } from "./obra.ts";

/** Onde o app guarda o lugar dos baús comuns da vila. */
const ESTOQUE = "estoque da equipe";
/** O que os bichos dão. A carne vai crua mesmo: quem estiver com fome assa. */
const DO_REBANHO = /^(?:beef|mutton|porkchop|chicken|leather|feather|(?:\w+_)?egg|\w+_wool)$/;
/** Os baús a esta distância do cercado valem a ida. */
const BAUS_PERTO = 120;

/** Das comidas que este bicho aceita, a que mais há nos baús, e quanta. */
export function iscaGuardada(ctx: Contexto, e: Pos & { dimensao: string }, iscas: readonly string[]): { item: string; quantidade: number } | undefined {
	const perto = meusBaus(ctx, e.dimensao).filter((b) => distancia(b, e) < BAUS_PERTO).map(itensDoBau);
	return iscas.map((item) => ({ item, quantidade: perto.reduce((s, b) => s + (b.get(item) ?? 0), 0) })).filter((i) => i.quantidade > 0).sort((a, b) => b.quantidade - a.quantidade)[0];
}

/** Tosquia as que têm lã e apanha tudo. A ovelha fica, e a lã volta quando ela come grama. Devolve quantas deram lã. */
export async function tosquiarRebanho(ctx: Contexto, ovelhas: readonly Entidade[]): Promise<number> {
	if (((await tenho(ctx)).get("shears") ?? 0) === 0) return 0;
	let deram = 0;
	for (const o of ovelhas) {
		// A cerca não se cava nem se pula.
		if (await tosquiar(ctx, o, { cavar: false, empilhar: false }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; return false; })) {
			deram++;
			await ctx.respirar(400);
			await apanhar(ctx, (i) => i.endsWith("_wool"), 5);
		}
		if (((await tenho(ctx)).get("shears") ?? 0) === 0) break;
	}
	return deram;
}

/** A tesoura para a próxima tosquia. Sem ferro nos baús nem na mochila, a lã espera: ninguém desce à mina por isso. */
export const prepararTosquia = arranjarTesoura;

/** Lã, couro e carne são de todos: vão para os baús da vila. Quem joga sozinho fica com eles. */
export async function entregarCriacao(ctx: Contexto, meios: Pick<MeiosDaObra, "avancar">): Promise<"pronto" | "andou"> {
	const baus = ctx.memoria.guardado<Pos[]>(ESTOQUE) ?? [];
	const fica = (i: string) => (DO_REBANHO.test(i) ? 0 : Infinity);
	if (baus.length === 0 || ![...(await tenho(ctx)).keys()].some((i) => fica(i) === 0)) return "pronto";
	try {
		const r = await guardarPorTipo(ctx, baus, fica);
		if (r !== "falta-bau") return "pronto";
		if (await meios.avancar([{ tipo: "ter", item: "chest", quantidade: 1 }]) !== "pronto") return "andou";
		await guardarPorTipo(ctx, baus, fica);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		// O rebanho está em dia: a entrega não o faz recomeçar.
		ctx.registrar(`o que os bichos deram fica comigo por enquanto: ${x.message}`);
	}
	return "pronto";
}
