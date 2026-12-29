import type { Pilha } from "@golem/corpo";
import { type Contexto, texto } from "./contexto.ts";

/** Do pior para o melhor. */
const MATERIAIS = ["leather", "golden", "copper", "chainmail", "iron", "diamond", "netherite"];
/** Na ordem dos espaços que a ponte usa: 36 a 39, e 40 para a mão esquerda. */
const PECAS = ["helmet", "chestplate", "leggings", "boots"] as const;
const PRIMEIRO = 36;

const forca = (item: string | undefined) => (item ? MATERIAIS.indexOf(item.slice(0, item.lastIndexOf("_"))) : -1);

/** O que trocar para ficar mais bem protegido: de que espaço do inventário para que espaço do corpo. */
export function oQueVestir(pilhas: readonly Pilha[], vestido: readonly (string | undefined)[]): { item: string; de: number; para: number }[] {
	const trocas = PECAS.flatMap((peca, i) => {
		const [melhor] = pilhas.filter((p) => p.item.endsWith(`_${peca}`)).sort((a, b) => forca(b.item) - forca(a.item));
		return melhor && forca(melhor.item) > forca(vestido[i]) ? [{ item: melhor.item, de: melhor.espaco, para: PRIMEIRO + i }] : [];
	});
	const escudo = pilhas.find((p) => p.item === "shield");
	return escudo && !vestido[PECAS.length] ? [...trocas, { item: "shield", de: escudo.espaco, para: PRIMEIRO + PECAS.length }] : trocas;
}

/** Põe a melhor armadura que tem. Devolve se trocou alguma peça. */
export async function vestir(ctx: Contexto): Promise<boolean> {
	const pilhas = await ctx.corpo.inventario();
	// Quase sempre não há nada: não vale perguntar o que ele veste.
	if (!pilhas.some((p) => p.item === "shield" || PECAS.some((x) => p.item.endsWith(`_${x}`)))) return false;
	let mudou = false;
	for (const t of oQueVestir(pilhas, await ctx.corpo.vestido())) {
		await ctx.corpo.trocar(t.para, t.de);
		await ctx.respirar(100);
		if (!(await ctx.corpo.vestido()).includes(t.item)) continue;
		mudou = true;
		ctx.registrar(`vesti ${t.item} em ${texto(await ctx.corpo.estado())}`);
	}
	return mudou;
}

/** Vestido de ferro ou melhor, da cabeça aos pés. */
export async function armadurado(ctx: Contexto): Promise<boolean> {
	const vestido = await ctx.corpo.vestido();
	return ["helmet", "chestplate", "leggings", "boots"].every((peca) => vestido.some((x) => x?.endsWith(`_${peca}`) && !/^(?:leather|golden)_/.test(x)));
}
