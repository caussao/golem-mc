import { BAU_SUMIU, abastecer, andaAte, camaNaMao, centro, colegasSemCama, colocarCama, comidaPronta, completarCor, contarCamas, type Contexto, distancia, entregaEsperaODia, faltamCamas, esperarAbrigado, Falha, faltaParaNoite, irPara, itensDoBau, meusBaus, morarEm, ondeProcurar, planoDeComida, renderDeNoite, SoDeDia, tenho, tirarDoBau, trazerCama, vestir, haCamaPorAqui } from "@golem/habilidades";
import type { Rumo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { SemPlano } from "@golem/planejador";
import { daCorQueHouver } from "./cores.ts";
import type { Andamento } from "./fila.ts";
import type { Avanco, Meios } from "./tarefas.ts";

/** O chefe pede "comida": qual, decide quem vai buscar, pelo que há por perto. */
export const COMIDA = "comida";
/** O chefe pede "log" antes de haver plano: serve a árvore que houver mais perto dele. */
export const TORA = "log";
/** As ferramentas que apressam todo o resto, e quantos lingotes cada uma leva. */
export const FERRAMENTAS = { iron_pickaxe: 3, iron_axe: 3, iron_shovel: 1 } as const;
/** O que faz ele parar de morrer. */
export const PROTECAO = { iron_chestplate: 8, iron_leggings: 7, iron_helmet: 5, iron_boots: 4, iron_sword: 2, shield: 1 } as const;
export const DE_FERRO = { ...FERRAMENTAS, ...PROTECAO } as const;
export type DeFerro = keyof typeof DE_FERRO;
/** Da equipe, o que fica com ele quando entrega: o próprio almoço e a própria cama. */
const MEU = { comida: 8, cama: 1 };
/** Com menos do que isto, a viagem até os baús não compensa. */
const POUCA_COMIDA = 4;
/** De quantas em quantas ele caça e assa. */
const FORNADA = 8;

/** O que ele ainda não tem, na mochila nem no corpo. Uma melhor serve. */
export function semFerro(itens: ReadonlyMap<string, number>, vestido: readonly (string | undefined)[] = []): DeFerro[] {
	return (Object.keys(DE_FERRO) as DeFerro[]).filter((f) => ![f, f.replace("iron", "diamond"), f.replace("iron", "netherite")].some((i) => (itens.get(i) ?? 0) > 0 || vestido.includes(i)));
}

const daFamilia = (item: string) => (item === COMIDA ? comidaPronta : (i: string) => i.endsWith("_bed"));
const contar = (itens: ReadonlyMap<string, number>, serve: (i: string) => boolean) => [...itens].reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);

const jaAvisou = new WeakMap<object, number>();

/** Com o serviço feito e a noite lá fora, continua rendendo fechado, uma rodada por vez. A entrega fica para quando clarear. */
export async function renderAteClarear(ctx: Contexto, item: string | undefined, meios: Meios): Promise<Avanco> {
	if (Date.now() - (jaAvisou.get(ctx.memoria) ?? -Infinity) > 12 * 60_000) {
		jaAvisou.set(ctx.memoria, Date.now());
		ctx.registrar("já tenho o que vim buscar, mas é noite e estou sem armadura: sigo trabalhando fechado e entrego quando clarear");
	}
	if (await renderDeNoite(ctx)) return "andou";
	// Ali não dá para se fechar, como no meio de uma mina: mais do mesmo, que é onde ele já está.
	if (item) {
		try {
			const r = await meios.juntar!({ tipo: "ter", item, quantidade: ((await tenho(ctx)).get(item) ?? 0) + 8 });
			return r === "pronto" ? "andou" : r;
		} catch (x) {
			if (!(x instanceof Falha || x instanceof SemPlano)) throw x;
			ctx.registrar(`espero clarear para entregar: ${x.message}`);
		}
	}
	await esperarAbrigado(ctx);
	return "andou";
}

/** Junta para a equipe algo que pode vir de vários jeitos, cama de qualquer cor ou qualquer comida pronta, e leva tudo. */
export async function abastecerDaFamilia(ctx: Contexto, t: Andamento, item: string, quantidade: number, baus: readonly Pos[], meios: Meios): Promise<Avanco> {
	const serve = daFamilia(item);
	const itens = await tenho(ctx);
	const tem = contar(itens, serve);
	if (!t.entregando) {
		t.meta ??= quantidade + Math.min(tem, item === COMIDA ? MEU.comida : MEU.cama);
		if (item !== COMIDA) {
			contarCamas(ctx, itens);
			// O colega que achou lã no caminho já tem a sua: é uma a menos a buscar.
			const sem = colegasSemCama(ctx);
			const ganhas = Math.min((t.semCama ?? sem) - sem, quantidade);
			if (ganhas > 0) {
				ctx.registrar(`${ganhas} colega(s) já têm cama ou lã para ela: faltam ${quantidade - ganhas} de ${quantidade}`);
				t.tarefa = { ...t.tarefa, quantidade: quantidade - ganhas } as typeof t.tarefa;
				t.meta -= ganhas;
				quantidade -= ganhas;
			}
			t.semCama = sem;
		}
		// Com a lã da próxima já na mochila, fazê-la leva segundos.
		const temLa = [...itens].some(([i, n]) => i.endsWith("_wool") && n >= 3);
		// Dois saem atrás de lã no primeiro dia: assim que o que um achou chega para todos, os dois voltam.
		if (item !== COMIDA) {
			const falta = faltamCamas(ctx);
			// A lã que já dá outra cama ele fecha antes de voltar.
			t.faltavam ??= falta;
			// O chefe pede também as das casas em obra, que não são de nenhum colega: essas ele continua buscando.
			t.dasCasas ??= Math.max(0, quantidade - falta);
			if (t.faltavam > 0 && falta === 0 && !temLa && tem < t.dasCasas) {
				t.faltavam = 0;
				t.meta = t.dasCasas + Math.max(0, t.meta - quantidade);
				t.tarefa = { ...t.tarefa, quantidade: t.dasCasas } as typeof t.tarefa;
				ctx.registrar(`os colegas já têm cama ou lã: busco só ${t.dasCasas === 1 ? "a da casa em obra" : `as ${t.dasCasas} das casas em obra`}`);
				meios.salvar();
				return "andou";
			}
			if (t.faltavam > 0 && falta === 0 && !temLa) {
				if (tem === 0) throw new Falha("os colegas já têm cama ou lã para todos");
				ctx.registrar("já há cama ou lã para todos: volto com o que tenho");
				t.entregando = true;
				t.feito = 0;
				t.tarefa = { ...t.tarefa, quantidade: Math.min(quantidade, tem) } as typeof t.tarefa;
				meios.salvar();
				return "andou";
			}
		}
		meios.salvar();
		if (item !== COMIDA && tem > 0 && tem < t.meta && !temLa && await anoiteceNaVolta(ctx, baus)) {
			ctx.registrar(`entrego ${tem} de ${quantidade} ${item}: a noite vem aí, e longe de casa elas não servem a ninguém`);
			t.entregando = true;
			t.feito = 0;
			meios.salvar();
			return "andou";
		}
		if (tem < t.meta) {
			const buscar = async (): Promise<Avanco> => {
				if (item !== COMIDA) {
					const qual = (await daCorQueHouver(ctx, item)).item;
					// A lã que alguém já deixou nos baús vem antes de qualquer ovelha.
					const la = qual.replace("_bed", "_wool");
					if (await buscarLaGuardada(ctx, itens, la)) return "andou";
					if ((itens.get(la) ?? 0) < 3 && await juntarCores(ctx)) return "andou";
					const e = await ctx.corpo.estado(), rumo = t.tarefa.tipo === "abastecer" ? t.tarefa.rumo : undefined;
					if (rumo && !t.tomouRumo) {
						t.tomouRumo = true;
						meios.salvar();
						// Rebanho que alguém já viu vale mais que um lado combinado às cegas.
						if (tem === 0 && !(itens.get(la)! > 0) && distancia({ ...rumo, y: e.y }, e) > PERTO_DO_RUMO && ondeProcurar(ctx, "sheep", e, { limite: 1 })[0]?.como !== "visto") {
							ctx.registrar(`um colega procura ovelha do outro lado: começo por (${Math.round(rumo.x)} ${Math.round(rumo.z)})`);
							await irPara(ctx, { ...rumo, y: e.y }, { alcance: 16, prazo: 60 }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
							return "andou";
						}
					}
					// Madeira há em toda parte; a ovelha pode estar longe, e o dia é curto.
					if ((itens.get(la) ?? 0) < 3) return meios.juntar!({ tipo: "ter", item: la, quantidade: 3 });
					return meios.juntar!({ tipo: "ter", item: qual, quantidade: (itens.get(qual) ?? 0) + 1 });
				}
				const plano = await planoDeComida(ctx, { quanto: Math.min(t.meta! - tem, FORNADA) });
				ctx.registrar(`comida: ${plano.como}`);
				if (!("acao" in plano)) return meios.juntar!(plano.pedido);
				await plano.acao(ctx);
				return "andou";
			};
			const r = await buscar().catch(async (x: unknown) => {
				// Contava com uma fornalha que já não está lá, com a carne crua na mochila: faz a sua, com as oito pedras.
				if (x instanceof Falha && x.message === "não tenho furnace") return meios.juntar!({ tipo: "ter", item: "furnace", quantidade: 1 });
				// Um colega o tirou do lugar enquanto ele ia pegar lã: a busca continua.
				if (x instanceof Falha && x.message === BAU_SUMIU) return "andou" as const;
				// Nos baús, uma cama ou um almoço serve a alguém hoje; na mochila dele, a ninguém. De noite, só se for bastante: a volta é longa.
				const juntou = contar(await tenho(ctx), serve) - (t.meta! - quantidade);
				const basta = x instanceof SoDeDia ? quantidade / 2 : item === COMIDA ? Math.min(POUCA_COMIDA, quantidade) : 1;
				if (!(x instanceof Falha || x instanceof SemPlano) || juntou < basta) throw x;
				ctx.registrar(`entrego ${juntou} de ${quantidade} ${item}: ${x.message}`);
				t.entregando = true;
				t.feito = 0;
				meios.salvar();
				return "andou" as const;
			});
			return r === "pronto" ? "andou" : r;
		}
		t.entregando = true;
		t.feito = 0;
		meios.salvar();
	}
	if (await entregaEsperaODia(ctx, baus)) return renderAteClarear(ctx, undefined, meios);
	await meios.paraCasa?.(baus[0]);
	for (const [i, n] of itens) {
		const falta = quantidade - (t.feito ?? 0);
		if (falta <= 0) break;
		if (!serve(i) || n <= 0) continue;
		const leva = Math.min(n, falta);
		if (await abastecer(ctx, i, leva, baus) !== "pronto") {
			const r = await meios.juntar!({ tipo: "ter", item: "chest", quantidade: 1 });
			return r === "pronto" ? "andou" : r;
		}
		t.feito = (t.feito ?? 0) + leva;
		meios.salvar();
	}
	return "pronto";
}

/** Depois de não conseguir pintar, quando vale tentar de novo. */
const semTinta = new WeakMap<object, number>();
/** Fecha uma cama com lãs de cores diferentes. Não dar certo não segura a caçada. */
async function juntarCores(ctx: Contexto): Promise<boolean> {
	if ((semTinta.get(ctx.memoria) ?? 0) > Date.now()) return false;
	try {
		return await completarCor(ctx);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		semTinta.set(ctx.memoria, Date.now() + 3 * 60_000);
		ctx.registrar(`não pintei a lã: ${x.message}`);
		return false;
	}
}

const PERTO_DO_RUMO = 30;
const ANOITECENDO_MS = 2 * 60_000;
/** Andando, com subidas e desvios. */
const MS_POR_BLOCO = 300;
/** Falta pouco para a noite, contando o caminho até os baús. */
async function anoiteceNaVolta(ctx: Contexto, baus: readonly Pos[]): Promise<boolean> {
	const falta = faltaParaNoite(ctx);
	if (falta === undefined) return false;
	const e = await ctx.corpo.estado();
	return falta < ANOITECENDO_MS + Math.min(...baus.map((b) => andaAte(ctx, e, b)), 300) * MS_POR_BLOCO;
}

async function buscarLaGuardada(ctx: Contexto, itens: ReadonlyMap<string, number>, la: string): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const falta = 3 - (itens.get(la) ?? 0);
	const bau = falta > 0 && meusBaus(ctx, e.dimensao).filter((b) => distancia(b, e) < PERTO_DA_VILA && (itensDoBau(b).get(la) ?? 0) >= falta).sort((a, b) => distancia(a, e) - distancia(b, e))[0];
	if (!bau) return false;
	await irPara(ctx, bau, { alcance: 3, prazo: 120 });
	await tirarDoBau(ctx, bau, la, falta);
	return true;
}

/** Até onde vale ir buscar a própria cama, em vez de fazer outra. */
const PERTO_DA_VILA = 200;

/** Pega do estoque o que o chefe separou para ele, veste, e arma a cama na vila, junto das outras, para renascer ali. */
export async function equipar(ctx: Contexto, itens: readonly string[], camas: readonly Pos[], meios: Meios): Promise<Avanco> {
	const mochila = await tenho(ctx);
	const vestido = await ctx.corpo.vestido();
	for (const item of itens) {
		if ((mochila.get(item) ?? 0) > 0 || vestido.includes(item)) continue;
		const r = await meios.avancar({ tipo: "ter", item, quantidade: 1 });
		return r === "pronto" ? "andou" : r;
	}
	await vestir(ctx);
	if (camas.length === 0) return "pronto";
	if (!camaNaMao(mochila)) {
		return await trazerCama(ctx, camas[0]!) ? "andou" : conseguirCama(ctx, meios);
	}
	await colocarCama(ctx, camas);
	return "pronto";
}

/** Do estoque, se há uma pronta; senão, com a lã que houver. */
async function conseguirCama(ctx: Contexto, meios: Meios): Promise<Avanco> {
	const { dimensao } = await ctx.corpo.estado();
	const guardada = meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)]).find(([i, n]) => i.endsWith("_bed") && n > 0)?.[0];
	const r = await meios.avancar({ tipo: "ter", item: guardada ?? (await daCorQueHouver(ctx, "white_bed")).item, quantidade: 1 });
	return r === "pronto" ? "andou" : r;
}

/** Passa a morar na casa. Sem cama nela nem na mochila, pega a que há no estoque, se nenhum colega precisa mais; não havendo, leva a sua. */
export async function mudar(ctx: Contexto, cama: Pos, rumo: Rumo | undefined, meios: Meios): Promise<Avanco> {
	const [b] = await ctx.corpo.blocos([cama]), itens = await tenho(ctx), { dimensao } = await ctx.corpo.estado();
	const falta = b?.carregado === true && !b.id.endsWith("_bed") && !camaNaMao(itens);
	const sobra = colegasSemCama(ctx) === 0 || !ctx.memoria.guardado<Pos | null>("cama");
	if (falta && sobra && haCamaPorAqui(ctx, itens, dimensao)) return conseguirCama(ctx, meios);
	await morarEm(ctx, cama, rumo);
	return "pronto";
}
