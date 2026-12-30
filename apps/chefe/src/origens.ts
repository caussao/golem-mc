import { type Lote, materiais } from "@golem/construcao";
import { biomasDe, cargaDaViagem, deOnde, type FarmPropria, materiaDe, type OndeHa, type Origem, PERTO_DE_CASA } from "@golem/planejador";
import type { Falta } from "./preparo.ts";

/** Uma viagem por areia só vale juntando a de várias casas. */
const JUNTOS = 12, VIAGEM = 64;

/** A matéria que as obras ainda vão gastar e só se acha em certos lugares: areia do vidro, lã das camas, barro dos vasos. */
export function materiasQueFaltam(lotes: readonly Lote[], ha: Readonly<Record<string, number>>, resta: (l: Lote) => number = () => 1): Record<string, number> {
	const itens = new Map<string, number>(), falta: Record<string, number> = {};
	for (const l of lotes) for (const [item, n] of materiais(l.projeto?.blocos ?? [])) if (materiaDe(item)) itens.set(item, (itens.get(item) ?? 0) + n * resta(l));
	for (const [item, n] of itens) {
		const [materia, cada] = materiaDe(item)!;
		if (biomasDe(materia).length > 0) falta[materia] = (falta[materia] ?? 0) + Math.max(0, n - (ha[item] ?? 0)) * cada;
	}
	return Object.fromEntries(Object.entries(falta).flatMap(([m, n]) => { const r = Math.ceil(n - (ha[m] ?? 0)); return r > 0 ? [[m, r]] : []; }));
}

/** O que buscar de uma vez para todas as casas. A lã fica com quem busca camas. */
export function viagemDeMateria(falta: Readonly<Record<string, number>>): Falta | undefined {
	const [maior] = Object.entries(falta).filter(([i, n]) => i !== "white_wool" && n >= JUNTOS).sort((a, b) => b[1] - a[1]);
	return maior && { item: maior[0], quantidade: Math.min(VIAGEM, maior[1]) };
}
/** Quem vai buscar isto traz junto o que mais há por lá. Madeira e pedra perto de casa são idas curtas: não levam lista. */
export function trazerJunto(item: string, longe: boolean, falta: Readonly<Record<string, number>>): { tambem?: Falta[] } {
	const carga = longe || !/_log$|^cobblestone$/.test(item) ? cargaDaViagem(materiaDe(item)?.[0] ?? item, falta) : [];
	return carga.length > 0 ? { tambem: carga } : {};
}

export const farmsProntas = (lotes: readonly Lote[]): FarmPropria[] => [...new Set(lotes.flatMap((l): FarmPropria[] => (l.estado !== "pronto" ? [] : l.tipo === "plantacao" || l.tipo === "bosque" || l.tipo === "mina" ? [l.tipo] : l.tipo === "cercado" ? [(l.pedido?.bicho ?? "chicken") as FarmPropria] : [])))];

/** Cada Golem conta o que sabe; vale o lugar mais perto. */
export function juntarLugares(todos: readonly (readonly OndeHa[] | undefined)[]): OndeHa[] {
	const melhor = new Map<string, OndeHa>();
	for (const l of todos.flatMap((x) => x ?? [])) if (l.longe < (melhor.get(l.item)?.longe ?? Infinity)) melhor.set(l.item, l);
	return [...melhor.values()];
}

const FARMS: Readonly<Record<FarmPropria, string>> = { plantacao: "a plantação dá", bosque: "o bosque dá", mina: "a mina dá", sheep: "as ovelhas da vila dão", cow: "as vacas da vila dão", pig: "os porcos da vila dão", chicken: "as galinhas da vila dão" };
const emPalavras = (o: Origem): string => {
	switch (o.como) {
		case "baus": return "há nos baús";
		case "farm": return FARMS[o.farm];
		case "perto": return `${o.onde.chave} a ${o.onde.longe} blocos`;
		case "fabricar": return `fabricar: ${o.de}`;
		case "trocar": return `não há por perto; serve ${o.por}`;
		case "viagem": return o.onde ? `viagem: ${o.onde.chave} a ${o.onde.longe} blocos` : `viagem: ninguém conhece ${o.biomas.slice(0, 3).join(", ") || "onde há"}`;
	}
};
/** De onde vem cada coisa que falta, para a IA escolher a ordem. Do que mais falta ao que menos. */
export function planoDeFontes(falta: Readonly<Record<string, number>>, sabe: { baus: Readonly<Record<string, number>>; farms: readonly FarmPropria[]; lugares: readonly OndeHa[] }): string[] {
	return Object.entries(falta).filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([item, n]) => `faltam ${Math.ceil(n)} ${item}: ${emPalavras(deOnde(item, { ...sabe, baus: { ...sabe.baus, [item]: 0 }, precisa: Math.min(32, n) }))}`);
}
/** Já se sabe que só há longe: ele vai direto, sem dar antes as voltas em torno de casa. */
export function soLonge(item: string, lugares: readonly OndeHa[]): boolean {
	const l = lugares.find((x) => x.item === item);
	return l !== undefined && l.longe > PERTO_DE_CASA;
}
/** Outra madeira que há perto, quando a da vila já não se acha. */
export function outraMadeira(item: string, sabe: Parameters<typeof planoDeFontes>[1]): string | undefined {
	const o = item.endsWith("_log") ? deOnde(item, { ...sabe, precisa: 32 }) : undefined;
	return o?.como === "trocar" ? o.por.replace(/_log$/, "") : undefined;
}
