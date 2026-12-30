import type { Pos } from "@golem/corpo";
import { COMIDA, DE_FERRO, type DeFerro, FERRAMENTAS } from "../../golem/src/comum.ts";
import type { RetratoDaEquipe } from "../../golem/src/equipe.ts";

/** O que um Golem só busca para a equipe toda. */
export interface Falta { item: string; quantidade: number }
/** Cama, de qualquer cor. */
export const CAMA = "white_bed";
export const LINGOTE = "iron_ingot";
/** Por Golem: o que traz quem vai buscar, e com menos de quanto no estoque alguém vai. */
const COMIDA_POR_GOLEM = 8;
const COMIDA_POUCA = 3;
const MAIOR_VIAGEM = 32;
/** A mina fica longe: ninguém desce por um ferro só. O que sobrar conserta a próxima ferramenta. */
const FERRO_POR_VIAGEM = 16;

const soma = (estoque: Readonly<Record<string, number>>, serve: (i: string) => boolean) => Object.entries(estoque).reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
const eCama = (i: string) => i.endsWith("_bed");
export const camasNoEstoque = (e: Readonly<Record<string, number>>): number => soma(e, eCama);
const PRONTA = /^(?:bread|baked_potato|cooked_\w+)$/;
const custoDe = (itens: readonly string[]) => itens.reduce((s, f) => s + (DE_FERRO[f as DeFerro] ?? 0), 0);
const ferramenta = (i: string) => i in FERRAMENTAS;
/** `junto`: é ali que a equipe dorme. `perto`: dá para ir lá desarmar a cama e trazer. */
export interface Onde { junto(p: Pos): boolean; perto(p: Pos): boolean }
export const semCama = (r: RetratoDaEquipe, onde: Onde): boolean => !(r.tem?.cama && onde.junto(r.tem.cama));
/** Já tem uma, na mochila ou armada por ali: ninguém precisa sair atrás de lã por ele. */
const temUma = (r: RetratoDaEquipe, onde: Onde) => Boolean(r.tem?.camaNaMao || (r.tem?.cama && onde.perto(r.tem.cama)));

/**
 * O que a equipe precisa antes de se espalhar pelas obras, do mais urgente ao menos: cama para todos, para ninguém
 * renascer longe; ferro para as ferramentas de todos; comida; e ferro para a armadura de todos. Cada linha é serviço de um Golem só.
 * `casas`: quantas estão subindo, cada uma com a sua cama. Quem ergue a acha no baú, em vez de sair atrás de ovelha.
 */
export function oQuePreparar(equipe: readonly RetratoDaEquipe[], estoque: Readonly<Record<string, number>>, vindo: Readonly<Record<string, number>>, onde: Onde, pedidos: readonly Falta[] = [], casas = 0): Falta[] {
	const camas = equipe.filter((r) => semCama(r, onde) && !temUma(r, onde)).length + casas - camasNoEstoque(estoque) - (vindo[CAMA] ?? 0);
	const ha = (estoque[LINGOTE] ?? 0) + (vindo[LINGOTE] ?? 0);
	const ferro = custoDe(equipe.flatMap((r) => (r.tem?.semFerro ?? []).filter(ferramenta))) - ha;
	const armadura = custoDe(equipe.flatMap((r) => r.tem?.semFerro ?? [])) - ha;
	const comida = soma(estoque, (i) => PRONTA.test(i)) + (vindo[COMIDA] ?? 0);
	const viagem = (n: number) => (n > 0 ? Math.max(FERRO_POR_VIAGEM, n) : 0);
	const daEquipe = [
		{ item: CAMA, quantidade: camas }, { item: LINGOTE, quantidade: viagem(ferro) },
		{ item: COMIDA, quantidade: comida < COMIDA_POUCA * equipe.length ? COMIDA_POR_GOLEM * equipe.length - comida : 0 },
		{ item: LINGOTE, quantidade: ferro > 0 ? 0 : viagem(armadura) },
	];
	// O que um dono pediu para a equipe vem antes do que o chefe acha.
	const dosDonos = pedidos.map((p) => ({ ...p, quantidade: p.quantidade - (vindo[p.item] ?? 0) }));
	return [...dosDonos, ...daEquipe.filter((f) => !dosDonos.some((p) => p.item === f.item))].filter((f) => f.quantidade > 0).map((f) => ({ ...f, quantidade: Math.min(MAIOR_VIAGEM, f.quantidade) }));
}

/** O que já há no estoque para este Golem pegar: as ferramentas que o ferro dá e uma cama. `livres`: o que não está prometido a outro. */
export function paraEquipar(r: RetratoDaEquipe, estoque: Readonly<Record<string, number>>, onde: Onde, prometido: { camas: number; ferro: number }): { itens: string[]; cama: boolean } | undefined {
	if (!r.tem) return undefined;
	let ferro = (estoque[LINGOTE] ?? 0) - prometido.ferro;
	const itens = r.tem.semFerro.filter(ferramenta).filter((f) => {
		const n = DE_FERRO[f as DeFerro] ?? Infinity;
		if ((estoque[f] ?? 0) > 0) return true;
		if (n > ferro) return false;
		ferro -= n;
		return true;
	});
	// A armadura sai de uma vez só: a cada peça ele largaria a obra de novo.
	const protecao = r.tem.semFerro.filter((f) => f in DE_FERRO && !ferramenta(f));
	if (protecao.length > 0 && custoDe(protecao.filter((f) => !((estoque[f] ?? 0) > 0))) <= ferro) itens.push(...protecao);
	const cama = semCama(r, onde) && (temUma(r, onde) || camasNoEstoque(estoque) - prometido.camas > 0);
	return itens.length > 0 || cama ? { itens, cama } : undefined;
}
export const ferroDe = custoDe;

/** Quantos erguem ao mesmo tempo. O resto junta material: três obras sem madeira andam menos que uma com ela. */
export const maximoErguendo = (golems: number, preparando: boolean): number => Math.max(1, preparando ? Math.floor(golems / 2) : Math.ceil(golems * 0.6));
