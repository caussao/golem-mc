import type { Relevo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { centro, chave, type Contexto, distancia, Falha, texto } from "./contexto.ts";
import { guardarNoBau, meusBaus, porBau } from "./guardar.ts";
import { eCrua, tenho } from "./inventario.ts";
import { irPara } from "./mover.ts";
import { ficaComigo } from "./passeios.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { lerRelevo } from "./terreno.ts";

const CHEIO = 26;
/** Quanto de cada coisa ele leva consigo ao sair do estoque: o do dia a dia, o que ainda vai ao fogo, e com que acender. */
const carrego = (i: string) => (eCrua(i) || i.startsWith("raw_") ? Infinity : i === "coal" || i === "charcoal" ? 16 : /^(crafting_table|furnace|chest)$/.test(i) ? 1 : ficaComigo(i));

/**
 * Leva `quantidade` do item para o estoque comum, nos lugares combinados. Quem chega primeiro põe o baú.
 * `falta-bau`: nenhum está de pé e ele não tem um para pôr.
 */
export async function abastecer(ctx: Contexto, item: string, quantidade: number, lugares: readonly Pos[]): Promise<"pronto" | "falta-bau"> {
	const tem = (await tenho(ctx)).get(item) ?? 0;
	/** Quanto fica com ele depois de entregar. */
	const fica = Math.max(0, tem - quantidade);
	for (const onde of lugares) {
		const e = await ctx.corpo.estado();
		if (distancia(e, onde) > 20) await irPara(ctx, centro(onde), { alcance: 3, prazo: 90 + distancia(e, onde) });
		const [b] = await ctx.corpo.blocos([onde]);
		if (!b?.carregado) continue;
		if (!/chest|barrel/.test(b.id)) {
			if (!b.ar && b.altura > 0.2) continue;
			if (!(await tenho(ctx)).get("chest")) return "falta-bau";
			await irPara(ctx, centro(onde), { alcance: 3 });
			await porBau(ctx, onde);
		}
		const conhecido = meusBaus(ctx, e.dimensao).find((l) => chave(l) === chave(onde));
		if (Object.values((conhecido?.dados.itens ?? {}) as Record<string, number>).reduce((s, n) => s + Math.ceil(n / 64), 0) > CHEIO) continue;
		await guardarNoBau(ctx, onde, new Map([[item, fica]]), (i) => i !== item);
		// Já que o baú está aberto para ele, deixa também o que só pesa: outro da equipe usa.
		await guardarNoBau(ctx, onde, new Map([...(await tenho(ctx)).keys()].map((i) => [i, i === item ? Infinity : carrego(i)])), () => false);
		const sobrou = ((await tenho(ctx)).get(item) ?? 0) - fica;
		if (sobrou <= 0) {
			ctx.registrar(`deixei ${quantidade} ${item} no estoque, em ${texto(onde)}`);
			return "pronto";
		}
	}
	throw new Falha("não há lugar no estoque comum");
}

/** Vai até lá e descreve o chão em volta, para quem planeja sem estar no jogo. */
export async function olharTerreno(ctx: Contexto, onde: Pos, raio: number): Promise<Relevo> {
	const e = await ctx.corpo.estado();
	if (distancia(e, onde) > 16) await irPara(ctx, onde, { alcance: 8, prazo: 120 + distancia(e, onde) });
	const { y, dimensao } = await ctx.corpo.estado();
	const relevo = await lerRelevo(ctx, { x: Math.floor(onde.x), y: Math.floor(y), z: Math.floor(onde.z) }, raio);
	// Onde um dono pediu para não mexer, não se planeja nada.
	const donas = protegidas(ctx, dimensao).filter((c) => c.dono);
	relevo.colunas.forEach((c, i) => {
		const p = { x: relevo.x + i % relevo.largura, y: c.y, z: relevo.z + Math.floor(i / relevo.largura) };
		if (donas.some((d) => dentroDe(d, p))) c.ruim = true;
	});
	return relevo;
}
