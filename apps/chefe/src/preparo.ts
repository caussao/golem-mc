import type { Pos } from "@golem/corpo";
import { COMIDA, DE_FERRO, type DeFerro } from "../../golem/src/comum.ts";
import type { RetratoDaEquipe } from "../../golem/src/equipe.ts";

/** O que um Golem só busca para a equipe toda. */
export interface Falta { item: string; quantidade: number }
/** Cama, de qualquer cor. */
export const CAMA = "white_bed";
const LINGOTE = "iron_ingot";
/** Por Golem: o que traz quem vai buscar, e com menos de quanto no estoque alguém vai. */
const COMIDA_POR_GOLEM = 8;
const COMIDA_POUCA = 3;
const MAIOR_VIAGEM = 32;

const soma = (estoque: Readonly<Record<string, number>>, serve: (i: string) => boolean) => Object.entries(estoque).reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
const eCama = (i: string) => i.endsWith("_bed");
export const camasNoEstoque = (e: Readonly<Record<string, number>>): number => soma(e, eCama);
const PRONTA = /^(?:bread|baked_potato|cooked_\w+)$/;
const custo = (r: RetratoDaEquipe) => (r.tem?.semFerro ?? []).reduce((s, f) => s + (DE_FERRO[f as DeFerro] ?? 0), 0);
export const semCama = (r: RetratoDaEquipe, naVila: (p: Pos) => boolean): boolean => !(r.tem?.cama && naVila(r.tem.cama));

/**
 * O que a equipe precisa antes de se espalhar pelas obras, do mais urgente ao menos: cama para todos, para ninguém
 * renascer longe; ferro para as ferramentas de todos; e comida. Cada linha é serviço de um Golem só.
 * `casas`: quantas estão subindo, cada uma com a sua cama. Quem ergue a acha no baú, em vez de sair atrás de ovelha.
 */
export function oQuePreparar(equipe: readonly RetratoDaEquipe[], estoque: Readonly<Record<string, number>>, vindo: Readonly<Record<string, number>>, naVila: (p: Pos) => boolean, pedidos: readonly Falta[] = [], casas = 0): Falta[] {
	const camas = equipe.filter((r) => semCama(r, naVila) && !r.tem?.camaNaMao).length + casas - camasNoEstoque(estoque) - (vindo[CAMA] ?? 0);
	const ferro = equipe.reduce((s, r) => s + custo(r), 0) - (estoque[LINGOTE] ?? 0) - (vindo[LINGOTE] ?? 0);
	const comida = soma(estoque, (i) => PRONTA.test(i)) + (vindo[COMIDA] ?? 0);
	const daEquipe = [
		{ item: CAMA, quantidade: camas }, { item: LINGOTE, quantidade: ferro },
		{ item: COMIDA, quantidade: comida < COMIDA_POUCA * equipe.length ? COMIDA_POR_GOLEM * equipe.length - comida : 0 },
	];
	// O que um dono pediu para a equipe vem antes do que o chefe acha.
	const dosDonos = pedidos.map((p) => ({ ...p, quantidade: p.quantidade - (vindo[p.item] ?? 0) }));
	return [...dosDonos, ...daEquipe.filter((f) => !dosDonos.some((p) => p.item === f.item))].filter((f) => f.quantidade > 0).map((f) => ({ ...f, quantidade: Math.min(MAIOR_VIAGEM, f.quantidade) }));
}

/** O que já há no estoque para este Golem pegar: as ferramentas que o ferro dá e uma cama. `livres`: o que não está prometido a outro. */
export function paraEquipar(r: RetratoDaEquipe, estoque: Readonly<Record<string, number>>, naVila: (p: Pos) => boolean, prometido: { camas: number; ferro: number }): { itens: string[]; cama: boolean } | undefined {
	if (!r.tem) return undefined;
	let ferro = (estoque[LINGOTE] ?? 0) - prometido.ferro;
	const itens = r.tem.semFerro.filter((f) => {
		const n = DE_FERRO[f as DeFerro] ?? Infinity;
		if ((estoque[f] ?? 0) > 0) return true;
		if (n > ferro) return false;
		ferro -= n;
		return true;
	});
	const cama = semCama(r, naVila) && (r.tem.camaNaMao || camasNoEstoque(estoque) - prometido.camas > 0);
	return itens.length > 0 || cama ? { itens, cama } : undefined;
}
export const ferroDe = (itens: readonly string[]): number => itens.reduce((s, i) => s + (DE_FERRO[i as DeFerro] ?? 0), 0);

/** Quantos erguem ao mesmo tempo. O resto junta material: três obras sem madeira andam menos que uma com ela. */
export const maximoErguendo = (golems: number, preparando: boolean): number => Math.max(1, preparando ? Math.floor(golems / 2) : Math.ceil(golems * 0.6));
