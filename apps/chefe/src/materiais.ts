import { type Lote, materiais, type Vila } from "@golem/construcao";

/** Quanto pedir por viagem. A pedra se cava em qualquer canto, e a mochila leva duas pilhas dela no mesmo caminho. */
const VIAGEM = 64;
const viagemDe = (item: string) => (item === "cobblestone" ? 2 * VIAGEM : VIAGEM);
const MINIMO = 16;

/**
 * De que material bruto sai um item, e quantos dele uma unidade gasta. Só madeira e pedra, que são quase tudo e
 * que qualquer um consegue: do resto cuida quem ergue.
 */
export function bruto(item: string, madeira: string): readonly [string, number] | undefined {
	if (item === `${madeira}_log`) return [item, 1];
	if (item === `${madeira}_planks`) return [`${madeira}_log`, 0.25];
	if (item === `${madeira}_stairs`) return [`${madeira}_log`, 0.375];
	if (item === `${madeira}_slab`) return [`${madeira}_log`, 0.125];
	if (item === `${madeira}_fence_gate`) return [`${madeira}_log`, 1];
	if (item === `${madeira}_fence`) return [`${madeira}_log`, 0.42];
	if (item === "cobblestone" || item === "cobblestone_wall") return ["cobblestone", 1];
	if (item === "cobblestone_stairs") return ["cobblestone", 1.5];
	if (item === "cobblestone_slab") return ["cobblestone", 0.5];
	return undefined;
}

/** Quantas toras de `madeira` há nisto, contando a tábua, a laje e a escada que já saíram delas. */
export const emToras = (itens: Iterable<readonly [string, number]>, madeira: string): number => [...itens].reduce((s, [item, n]) => {
	const b = bruto(item, madeira);
	return s + (b?.[0] === `${madeira}_log` ? n * b[1] : 0);
}, 0);

/** Toras e pedras que estas obras ainda gastam. */
export function brutosDasObras(v: Pick<Vila, "madeira">, esperam: readonly Lote[], resta: (l: Lote) => number = () => 1): Map<string, number> {
	const falta = new Map<string, number>();
	for (const l of esperam) {
		for (const [item, n] of materiais(l.projeto?.blocos ?? [])) {
			const b = bruto(item, l.pedido?.madeira ?? v.madeira);
			if (b) falta.set(b[0], (falta.get(b[0]) ?? 0) + n * b[1] * resta(l));
		}
	}
	return falta;
}

/** O que mais vai faltar nas obras, descontado o que já há ou está vindo. `resta`: que parte de cada uma ainda não subiu. */
export function oQueJuntar(v: Vila, esperam: readonly Lote[], ha: Readonly<Record<string, number>>, resta: (l: Lote) => number = () => 1): { item: string; quantidade: number } | undefined {
	const falta = brutosDasObras(v, esperam, resta);
	const [maior] = [...falta].map(([item, n]) => ({ item, quantidade: Math.min(viagemDe(item), Math.ceil(n - (ha[item] ?? 0))) })).filter((x) => x.quantidade >= MINIMO)
		.sort((a, b) => (falta.get(b.item)! - (ha[b.item] ?? 0)) - (falta.get(a.item)! - (ha[a.item] ?? 0)) || (a.item < b.item ? -1 : 1));
	return maior;
}

/** O mesmo estoque, com a tábua, a escada e a laje já contadas como a tora ou a pedra que pouparam. */
export function emBrutos(itens: Readonly<Record<string, number>>): Record<string, number> {
	const r = { ...itens };
	for (const [item, n] of Object.entries(itens)) {
		const b = bruto(item, item.startsWith("cobblestone") ? "" : item.replace(/_(?:planks|stairs|slab|fence_gate|fence)$/, ""));
		if (b && b[0] !== item) r[b[0]] = (r[b[0]] ?? 0) + n * b[1];
	}
	return r;
}

/**
 * O que buscar primeiro: o que falta para acabar a obra mais adiantada; com as começadas servidas, o que mais falta a todas.
 * `comecadas`: da mais adiantada à menos. A viagem já traz o que as outras gastam do mesmo. `vem`: o que alguém já foi buscar fica para depois do que ninguém busca.
 */
export function oQueTrava(v: Vila, comecadas: readonly Lote[], todas: readonly Lote[], ha: Readonly<Record<string, number>>, resta: (l: Lote) => number = () => 1, vem: readonly string[] = []): { item: string; quantidade: number } | undefined {
	if (vem.length > 0) {
		const outro = oQueTrava(v, comecadas, todas, { ...ha, ...Object.fromEntries(vem.map((i) => [i, Infinity])) }, resta);
		if (outro) return outro;
	}
	for (let n = 1; n <= comecadas.length; n++) {
		const este = oQueJuntar(v, comecadas.slice(0, n), ha, resta);
		if (!este) continue;
		const total = (brutosDasObras(v, todas, resta).get(este.item) ?? 0) - (ha[este.item] ?? 0);
		return { item: este.item, quantidade: Math.max(este.quantidade, Math.min(viagemDe(este.item), Math.ceil(total))) };
	}
	return oQueJuntar(v, todas, ha, resta);
}
