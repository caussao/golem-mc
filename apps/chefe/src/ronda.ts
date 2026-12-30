import type { DecisaoDoChefe } from "@golem/cerebro";
import type { Lote } from "@golem/construcao";
import { COMIDA, FERRAMENTAS, TORA } from "../../golem/src/comum.ts";
import type { RetratoDaEquipe } from "../../golem/src/equipe.ts";
import { CAMA, COMIDA_POUCA, comidaNoEstoque, type Onde, semCama } from "./preparo.ts";

/** Uma entrega e no que deu. É o que o chefe lembra para não repetir um erro, e o que a IA lê. */
export interface Feito {
	quando: number;
	golem: string;
	/** O serviço, como em `erguer 5`. */
	oque: string;
	texto: string;
	/** Por que a IA mandou. Ausente: foi o código que escolheu. */
	porque?: string;
	acabou?: number;
	fim?: "pronto" | "falhou" | "largou";
	motivo?: string;
}
export const MAX_FEITOS = 40;

export interface Problema {
	/** O mesmo enquanto o problema for o mesmo. */
	chave: string;
	texto: string;
	/** Quando aparece, a IA olha antes da hora. */
	ja: boolean;
}

/** O que a IA respondeu, e como estava cada um quando ela olhou. */
export interface Resposta { vila: string; maos: ReadonlyMap<string, string | undefined>; leitura: string; decisoes: readonly DecisaoDoChefe[] }

export const emMinutos = (ms: number): number => Math.max(0, Math.round(ms / 60_000));
const DE_POUCO = 25 * 60_000;

/** `há 6 min, Golem2: juntar 32 barras de ferro, por você (faltava armadura): falhou em 4 min, sem picareta`. */
export function contarFeito(f: Feito, nome: string, agora: number): string {
	const fim = f.fim === undefined ? "em andamento" : `${{ pronto: "deu certo", falhou: "falhou", largou: "largou" }[f.fim]} em ${emMinutos(f.acabou! - f.quando)} min${f.motivo ? `, ${f.motivo}` : ""}`;
	return `há ${emMinutos(agora - f.quando)} min, ${nome}: ${f.oque.trim()}${f.porque === undefined ? "" : `, por você (${f.porque})`}: ${fim}`;
}

/** O mesmo serviço dando errado mais de uma vez há pouco, com quem for. Depois que deu certo, passou. */
export function falhasRepetidas(feitos: readonly Feito[], agora: number): { oque: string; texto: string; vezes: number; golems: string[]; motivo: string }[] {
	const por = new Map<string, Feito[]>();
	for (const f of feitos) {
		if (f.fim === "pronto") por.delete(f.oque);
		else if (f.fim === "falhou" && f.acabou! > agora - DE_POUCO) por.set(f.oque, [...por.get(f.oque) ?? [], f]);
	}
	return [...por].filter(([, l]) => l.length > 1).map(([oque, l]) => ({ oque, texto: l.at(-1)!.texto, vezes: l.length, golems: [...new Set(l.map((f) => f.golem))], motivo: l.at(-1)!.motivo ?? "não disse por quê" }));
}

export const ARMADURA = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots"] as const;
export const semArmadura = (r: RetratoDaEquipe): boolean => ARMADURA.some((p) => r.tem?.semFerro.includes(p));

/** O que se busca na superfície e longe: à noite, sem armadura, ou ele recusa, ou espera fechado até clarear, ou morre. */
export function soDeDia(item: string, estoque: Readonly<Record<string, number>>): boolean {
	// Com trigo ou carne crua nos baús, a comida se faz em casa.
	if (item === COMIDA) return !Object.entries(estoque).some(([i, n]) => n >= 3 && /^(?:wheat|potato|beef|porkchop|mutton|chicken|rabbit|cod|salmon)$/.test(i));
	return item === CAMA || item === TORA || /_(?:log|wool)$|^(?:sand|leather|string)$/.test(item);
}

/** Do mais urgente ao menos. `falta` vazia: já está feito. */
export function metasDaEquipe(o: { equipe: readonly RetratoDaEquipe[]; onde: Onde; estoque: Readonly<Record<string, number>>; lotes: readonly Lote[]; escura: boolean }): { meta: string; falta: string }[] {
	const nomes = (serve: (r: RetratoDaEquipe) => boolean) => o.equipe.filter(serve).map((r) => r.nome).join(", ");
	const obras = (serve: (l: Lote) => boolean) => {
		const faltam = o.lotes.filter((l) => l.estado !== "pronto" && serve(l));
		return faltam.length === 0 ? "" : `${faltam.length} por fazer: ${faltam.slice(0, 6).map((l) => l.id).join(", ")}`;
	};
	const armazem = (l: Lote) => l.pedido?.modelo === "armazem", campo = (l: Lote) => l.tipo in { plantacao: 1, cercado: 1, bosque: 1, mina: 1 };
	const comida = comidaNoEstoque(o.estoque), precisa = COMIDA_POUCA * o.equipe.length;
	const de = (meta: string, falta: string) => ({ meta, falta });
	return [
		...(o.lotes.some((l) => l.dormitorio) ? [de("dormitório, para passar a noite", obras((l) => l.dormitorio === true))] : []),
		de("cama na vila para todos", nomes((r) => semCama(r, o.onde))),
		de("picareta, machado e pá de ferro para todos", nomes((r) => r.tem?.semFerro.some((f) => f in FERRAMENTAS) === true)),
		de("comida pronta nos baús", comida >= precisa ? "" : `há ${comida}, e o mínimo é ${precisa}`),
		de("armazém", obras(armazem)),
		de("armadura de ferro completa para todos", nomes(semArmadura)),
		de("casas", obras((l) => l.tipo === "casa" && !armazem(l) && !l.dormitorio)),
		de("plantação, bosque, bichos e mina", obras(campo)),
		de("praça e ruas", obras((l) => l.tipo !== "casa" && !campo(l))),
		de("vila iluminada", o.escura ? "ainda há partes escuras" : ""),
	];
}
