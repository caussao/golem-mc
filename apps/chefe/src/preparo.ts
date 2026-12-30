import { type Lote, type Rumo, vagasDeCama, type Vila } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { COMIDA, DE_FERRO, type DeFerro, FERRAMENTAS } from "../../golem/src/comum.ts";
import type { BauVisto, RetratoDaEquipe } from "../../golem/src/equipe.ts";

/** O que um Golem só busca para a equipe toda. */
export interface Falta { item: string; quantidade: number }
/** Cama, de qualquer cor. */
export const CAMA = "white_bed";
export const LINGOTE = "iron_ingot";
/** Por Golem: o que traz quem vai buscar, e com menos de quanto no estoque alguém vai. */
const COMIDA_POR_GOLEM = 8;
export const COMIDA_POUCA = 3;
const MAIOR_VIAGEM = 32;
/** Só o que chega ao baú serve a alguém: em viagens menores, as primeiras ferramentas e o primeiro almoço saem logo. */
const COMIDA_POR_VIAGEM = 16;
const FERRO_DE_FERRAMENTA = 12;
/** A mina fica longe: ninguém desce por um ferro só. O que sobrar conserta a próxima ferramenta. */
const FERRO_DE_ARMADURA = 32;

const soma = (estoque: Readonly<Record<string, number>>, serve: (i: string) => boolean) => Object.entries(estoque).reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
const eCama = (i: string) => i.endsWith("_bed");
export const camasNoEstoque = (e: Readonly<Record<string, number>>): number => soma(e, eCama);
const PRONTA = /^(?:bread|baked_potato|cooked_\w+)$/;
/** Junta o que cada Golem sabe dos baús: de cada um vale a visita mais nova. De quem só manda a soma, a maior. */
export function estoqueDaEquipe(retratos: readonly Pick<RetratoDaEquipe, "estoque" | "baus">[]): Record<string, number> {
	const baus = new Map<string, BauVisto>(), todos: Record<string, number> = {};
	for (const b of retratos.flatMap((r) => r.baus ?? [])) if (b.visto > (baus.get(b.onde)?.visto ?? -1)) baus.set(b.onde, b);
	for (const b of baus.values()) for (const [i, n] of Object.entries(b.itens)) todos[i] = (todos[i] ?? 0) + n;
	for (const r of retratos) if (!r.baus) for (const [i, n] of Object.entries(r.estoque)) todos[i] = Math.max(todos[i] ?? 0, n);
	return todos;
}
export const comidaNoEstoque = (e: Readonly<Record<string, number>>): number => soma(e, (i) => PRONTA.test(i));
const custoDe = (itens: readonly string[]) => itens.reduce((s, f) => s + (DE_FERRO[f as DeFerro] ?? 0), 0);
const ferramenta = (i: string) => i in FERRAMENTAS;
/** `junto`: é ali que a equipe dorme. `perto`: dá para ir lá desarmar a cama e trazer. `deOutro`: a que ele diz ser sua já é de um colega. */
export interface Onde { junto(p: Pos): boolean; perto(p: Pos): boolean; deOutro?(r: RetratoDaEquipe): boolean }
export const semCama = (r: RetratoDaEquipe, onde: Onde): boolean => !(r.tem?.cama && onde.junto(r.tem.cama)) || onde.deOutro?.(r) === true;
/** Já tem uma, na mochila ou armada por ali: ninguém precisa sair atrás de lã por ele. */
const temUma = (r: RetratoDaEquipe, onde: Onde) => Boolean(r.tem?.camaNaMao || (r.tem?.cama && onde.perto(r.tem.cama) && !onde.deOutro?.(r)));

/**
 * O que a equipe precisa antes de se espalhar pelas obras, do mais urgente ao menos: cama para todos, para ninguém
 * renascer longe; ferro para as ferramentas de todos; comida; e ferro para a armadura de todos. Cada linha é serviço de um Golem só.
 * `casas`: quantas estão subindo, cada uma com a sua cama. Quem ergue a acha no baú, em vez de sair atrás de ovelha.
 */
export function oQuePreparar(equipe: readonly RetratoDaEquipe[], estoque: Readonly<Record<string, number>>, vindo: Readonly<Record<string, number>>, onde: Onde, pedidos: readonly Falta[] = [], casas = 0): Falta[] {
	const camas = equipe.filter((r) => semCama(r, onde) && !temUma(r, onde)).length + casas - camasNoEstoque(estoque) - (vindo[CAMA] ?? 0);
	const ha = (estoque[LINGOTE] ?? 0) + (vindo[LINGOTE] ?? 0);
	const ferro = custoDe(equipe.flatMap((r) => (r.tem?.semFerro ?? []).filter(ferramenta))) - ha, jaVem = (vindo[LINGOTE] ?? 0) > 0;
	const armadura = custoDe(equipe.flatMap((r) => r.tem?.semFerro ?? [])) - ha;
	const comida = comidaNoEstoque(estoque) + (vindo[COMIDA] ?? 0);
	// As primeiras picaretas saem logo; depois disso, a descida à mina rende mais trazendo o dobro.
	const viagem = equipe.some((r) => r.tem?.semFerro.includes("iron_pickaxe")) ? FERRO_DE_FERRAMENTA : FERRO_DE_FERRAMENTA * 2;
	const ferramentas = { item: LINGOTE, quantidade: ferro > 0 && !jaVem ? viagem : 0 };
	const comer = { item: COMIDA, quantidade: comida < COMIDA_POUCA * equipe.length ? Math.min(COMIDA_POR_VIAGEM, COMIDA_POR_GOLEM * equipe.length - comida) : 0 };
	// Baús sem nada de comer: quem saísse atrás de ferro voltaria do meio do caminho quando a fome apertasse.
	const daEquipe = [
		{ item: CAMA, quantidade: camas }, ...(comida === 0 ? [comer, ferramentas] : [ferramentas, comer]),
		// Um só de cada vez atrás de ferro: dois com o mesmo serviço disputam o mesmo minério.
		{ item: LINGOTE, quantidade: ferro <= 0 && armadura > 0 && !jaVem ? FERRO_DE_ARMADURA : 0 },
	];
	// O que um dono pediu para a equipe vem antes do que o chefe acha.
	const dosDonos = pedidos.map((p) => ({ ...p, quantidade: p.quantidade - (vindo[p.item] ?? 0) }));
	return [...dosDonos, ...daEquipe.filter((f) => !dosDonos.some((p) => p.item === f.item))].filter((f) => f.quantidade > 0).map((f) => ({ ...f, quantidade: Math.min(MAIOR_VIAGEM, f.quantidade) }));
}


/**
 * O que já há no estoque para este Golem pegar: as ferramentas que o ferro dá e uma cama. `prometido`: o que já é de outro.
 * `livre`: não está no meio de nada. `vem`: alguém está atrás de mais ferro.
 */
export function paraEquipar(r: RetratoDaEquipe, estoque: Readonly<Record<string, number>>, onde: Onde, prometido: { camas: number; ferro: number; vem?: boolean }, livre = false, sobrando = true): { itens: string[]; cama: boolean } | undefined {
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
	const dos = (pecas: readonly string[]) => custoDe(pecas.filter((f) => !((estoque[f] ?? 0) > 0)));
	if (protecao.length > 0 && dos(protecao) <= ferro) itens.push(...protecao);
	else if (livre) {
		let resta = ferro;
		const parte = protecao.filter((f) => {
			const n = dos([f]);
			// Sem ninguém atrás de mais ferro, esperar o que falta para o peitoral é esperar por nada: faz a peça que cabe.
			if (n > resta) { if (prometido.vem !== false) resta = 0; return false; }
			resta -= n;
			return true;
		});
		// Peça por peça, assim que há ferro para ela, e na ordem: quem fazia primeiro a bota e o capacete ficava o dobro do tempo sem peitoral. Só pela espada ou pelo escudo ele não vai.
		if (parte.some((f) => dos([f]) === 0) || ((parte[0] === protecao[0] || prometido.vem === false) && dos(parte) >= DE_FERRO.iron_boots)) itens.push(...parte);
	}
	// Por uma pá ou um machado só, a de pedra serve: ele pega na próxima vez que tiver mais a buscar.
	if (!sobrando && itens.length === 1 && /_(?:axe|shovel)$/.test(itens[0]!)) itens.length = 0;
	const cama = semCama(r, onde) && (temUma(r, onde) || camasNoEstoque(estoque) - prometido.camas > 0);
	return itens.length > 0 || cama ? { itens, cama } : undefined;
}
export const ferroDe = custoDe;

/**
 * Onde a equipe dorme: debaixo de teto, no dormitório ou, em vila sem um, nas casas prontas.
 * Vazio: ainda não há abrigo, e cada um guarda a cama na mochila. Armada no mato, ele renasce no meio dos monstros.
 */
export function lugaresDeDormir(vila: Vila): Pos[] {
	const dormitorios = vila.lotes.filter((l) => l.dormitorio);
	const abrigos = dormitorios.length > 0 ? dormitorios : vila.lotes.filter((l) => l.tipo === "casa" && l.pedido?.modelo !== "armazem");
	return abrigos.filter((l) => l.estado === "pronto" && l.projeto && l.origem).flatMap((l) => vagasDeCama(l.projeto!).map((p) => ({ x: l.origem!.x + p.x, y: l.origem!.y + p.y, z: l.origem!.z + p.z })));
}

/** As camas que o projeto desta casa tem: o pé de cada uma, e para onde vai a cabeceira. */
export const rumoDaCama = (l: Lote, p: Pos): Rumo | undefined =>
	/facing=(\w+)/.exec(l.projeto?.blocos.find((b) => /_bed\[.*part=foot/.test(b.estado) && l.origem!.x + b.x === p.x && l.origem!.y + b.y === p.y && l.origem!.z + b.z === p.z)?.estado ?? "")?.[1] as Rumo | undefined;
export const camasDaCasa = (l: Lote): Pos[] => (l.tipo !== "casa" || l.dormitorio || l.estado !== "pronto" || !l.origem ? [] : (l.projeto?.blocos ?? []).filter((b) => /_bed\[.*part=foot/.test(b.estado)).map((b) => ({ x: l.origem!.x + b.x, y: l.origem!.y + b.y, z: l.origem!.z + b.z })));

/** Quantos erguem ao mesmo tempo. O resto junta material: três obras sem madeira andam menos que uma com ela. */
export const maximoErguendo = (golems: number, preparando: boolean): number => Math.max(1, preparando ? Math.floor(golems / 2) : Math.ceil(golems * 0.6));
