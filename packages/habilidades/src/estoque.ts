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
export const carrego = (i: string) => (eCrua(i) || i.startsWith("raw_") ? Infinity : i === "coal" || i === "charcoal" ? 16 : /^(crafting_table|furnace|chest)$/.test(i) ? 1 : ficaComigo(i));

/**
 * Leva `quantidade` do item para o estoque comum, nos lugares combinados. Quem chega primeiro põe o baú.
 * `falta-bau`: nenhum está de pé e ele não tem um para pôr.
 */
export async function abastecer(ctx: Contexto, item: string, quantidade: number, lugares: readonly Pos[]): Promise<"pronto" | "falta-bau"> {
	const tem = (await tenho(ctx)).get(item) ?? 0;
	/** Quanto fica com ele depois de entregar. */
	const fica = Math.max(0, tem - quantidade);
	for (const onde of lugares) {
		const bau = await chegarAoBau(ctx, onde);
		if (bau === "falta-bau") return bau;
		if (bau === "nao-serve") continue;
		await guardarNoBau(ctx, onde, new Map([[item, fica]]), (i) => i !== item);
		// Já que o baú está aberto para ele, deixa também o que só pesa: outro da equipe usa.
		await guardarNoBau(ctx, onde, new Map([...(await tenho(ctx)).keys()].map((i) => [i, i === item ? Infinity : carrego(i)])), () => false);
		const sobrou = ((await tenho(ctx)).get(item) ?? 0) - fica;
		if (sobrou <= 0) {
			ctx.registrar(`deixei ${Math.min(tem, quantidade)} ${item} no estoque, em ${texto(onde)}`);
			return "pronto";
		}
	}
	throw new Falha("não há lugar no estoque comum");
}

/** Vai até este lugar do estoque e, se ainda não há baú, põe o que leva. */
async function chegarAoBau(ctx: Contexto, onde: Pos): Promise<"pronto" | "falta-bau" | "nao-serve"> {
	const e = await ctx.corpo.estado();
	if (distancia(e, onde) > 20) await irPara(ctx, centro(onde), { alcance: 3, prazo: 90 + distancia(e, onde) });
	const [b] = await ctx.corpo.blocos([onde]);
	if (!b?.carregado) return "nao-serve";
	if (!/chest|barrel/.test(b.id)) {
		if (!b.ar && b.altura > 0.2) return "nao-serve";
		if (!(await tenho(ctx)).get("chest")) return "falta-bau";
		await irPara(ctx, centro(onde), { alcance: 3 });
		await porBau(ctx, onde);
	}
	const conhecido = meusBaus(ctx, e.dimensao).find((l) => chave(l) === chave(onde));
	return Object.values((conhecido?.dados.itens ?? {}) as Record<string, number>).reduce((s, n) => s + Math.ceil(n / 64), 0) > CHEIO ? "nao-serve" : "pronto";
}

/** Com tantas pilhas na mochila, o que ele for buscar já não cabe direito. */
const PESADA = 22;
/** Mais longe do que isto, a volta até os baús custa mais do que ajuda. */
const PERTO_DO_ESTOQUE = 120;
/** Tão abaixo dos baús, ele já está na mina: subir só para isso custa a viagem toda. */
const NO_FUNDO = 20;

/** Antes de sair para buscar algo: com a mochila pesada, deixa nos baús comuns o que não vai usar. `leva`: o que é do serviço dele. */
export async function aliviar(ctx: Contexto, lugares: readonly Pos[], leva: (item: string) => boolean, pesada = PESADA): Promise<"pronto" | "falta-bau"> {
	const e = await ctx.corpo.estado();
	if (!lugares[0] || distancia(e, lugares[0]) > PERTO_DO_ESTOQUE || lugares[0].y - e.y > NO_FUNDO || (await ctx.corpo.inventario()).length < pesada) return "pronto";
	const fica = (i: string) => (leva(i) ? Infinity : carrego(i));
	const sobra = async () => [...(await tenho(ctx))].some(([i, n]) => n > fica(i));
	const antes = (await ctx.corpo.inventario()).length;
	let falta = false;
	for (const onde of lugares) {
		if (!(await sobra())) break;
		const bau = await chegarAoBau(ctx, onde);
		if (bau === "falta-bau") {
			falta = true;
			break;
		}
		if (bau === "pronto") await guardarNoBau(ctx, onde, new Map([...(await tenho(ctx)).keys()].map((i) => [i, fica(i)])), () => false);
	}
	const depois = (await ctx.corpo.inventario()).length;
	if (depois < antes) ctx.registrar(`esvaziei a mochila no estoque antes de sair: de ${antes} para ${depois} pilhas`);
	return falta ? "falta-bau" : "pronto";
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
