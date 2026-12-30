import type { Estado, Pos } from "@golem/corpo";
import type { Passo } from "@golem/planejador";
import { type Contexto, esperarAte, Falha, noPlano } from "./contexto.ts";
import { comidaPronta, pontosDeComida, tenho } from "./inventario.ts";
import { alturaEm } from "./mover.ts";
import { abrigar, eNoite, faltaParaNoite } from "./sobreviver.ts";
import { armadurado } from "./vestir.ts";

/** Até onde ele anda no escuro sem a armadura inteira. */
export const PERTO_NO_ESCURO = 40;
/** Pela superfície o caminho é aberto a tudo o que atira: só o que está quase ao lado. */
const PERTO_NA_SUPERFICIE = 24;
/** Com menos que isto de claro, nada que leve para longe começa. */
const ANOITECENDO_MS = 60_000;
/** Blocos por segundo em viagem longa, contando subidas, desvios e o que aparece no caminho. */
const PASSO_DE_VIAGEM = 2.5;

type Lugar = Pos & { dimensao: string };

/** Já é noite, ou falta menos de um minuto. Sem saber a hora, não. */
export const escurecendo = (ctx: Contexto, agora = Date.now()): boolean => (faltaParaNoite(ctx, agora) ?? Infinity) <= ANOITECENDO_MS;

/** Chegou a hora de voltar: mais um pouco e a noite o pegaria no caminho. */
export function horaDeVoltar(ctx: Contexto, distancia: number, agora = Date.now()): boolean {
	const falta = faltaParaNoite(ctx, agora);
	return falta !== undefined && falta > 0 && distancia > PERTO_NO_ESCURO && falta <= (distancia / PASSO_DE_VIAGEM) * 1000 + ANOITECENDO_MS;
}

/** Está a céu aberto, ou quase. Onde ele nunca viu a superfície, conta que sim. */
export const naSuperficie = (e: Lugar): boolean => e.y >= (alturaEm(e.dimensao, e) ?? -Infinity) - 10;

const EM_TODA_PARTE = /^(?:stone|cobblestone|deepslate|dirt)$/;
const NA_RUA = /_(?:log|stem|leaves)$|sand$/;

/** No escuro e sem armadura, este passo o levaria para longe ou para a superfície? */
export function passoArriscado(ctx: Pick<Contexto, "memoria">, p: Passo, e: Lugar): boolean {
	if (p.tipo === "cacar") return true;
	if (p.tipo === "bau") {
		const [x, , z] = p.bau.split(",").map(Number) as [number, number, number];
		return noPlano({ x, y: 0, z }, e) > PERTO_NO_ESCURO;
	}
	if (p.tipo !== "coletar" || p.blocos.some((b) => EM_TODA_PARTE.test(b))) return false;
	if (p.blocos.some((b) => NA_RUA.test(b))) return true;
	const [l] = ctx.memoria.buscar({ tipo: "recurso", chaves: p.blocos, perto: e, limite: 1 });
	return !l || noPlano(l, e) > (naSuperficie({ ...l, dimensao: e.dimensao }) ? PERTO_NA_SUPERFICIE : PERTO_NO_ESCURO);
}

/** Abaixo desta fome a vida não volta sozinha. */
export const FOME_QUE_CURA = 18;
export const ferido = (e: Pick<Estado, "vida" | "vidaMaxima">): boolean => e.vida <= e.vidaMaxima / 2;
/** Mais um susto e morre, ou não tem como se curar de um: a armadura não muda isso. */
export const semFolga = (e: Pick<Estado, "vida" | "vidaMaxima" | "fome">, itens: ReadonlyMap<string, number>): boolean =>
	ferido(e) || (e.fome < FOME_QUE_CURA && pontosDeComida(itens) === 0);

/** Noite, ou quase, e sem a armadura inteira, com pouca vida ou sem comida: hora de não se arriscar. */
export async function indefesoNoEscuro(ctx: Contexto): Promise<boolean> {
	if (!escurecendo(ctx)) return false;
	return !(await armadurado(ctx)) || semFolga(await ctx.corpo.estado(), await tenho(ctx));
}

export const E_NOITE = "é noite, e sem armadura eu não vou caçar longe";
/** Serviço que só vale tentar de novo com sol. */
export class SoDeDia extends Falha {}
/** Um bicho a esta distância não é viagem. */
export const AO_LADO = 16;

/** Sair atrás de bicho no escuro e sem armadura custa a vida. Com ele ao lado, ou com a fome no fim, não há o que esperar. */
export async function cacaDeDia(ctx: Contexto, p: Passo, fomeNoFim: number): Promise<boolean> {
	if (p.tipo !== "cacar" || !(await indefesoNoEscuro(ctx))) return false;
	// Com o almoço pronto na mochila a fome se resolve ali mesmo.
	if ((await ctx.corpo.estado()).fome <= fomeNoFim && ![...(await tenho(ctx)).keys()].some(comidaPronta)) return false;
	return !(await ctx.corpo.entidades(AO_LADO, ["passive"])).some((b) => p.mobs.includes(b.tipo));
}

/** Fecha-se onde está e espera clarear, um pouco por vez, para poder mudar de ideia. */
export async function esperarAbrigado(ctx: Contexto, ms = 30_000): Promise<void> {
	await abrigar(ctx);
	await esperarAte(ctx, ms, async () => (await ctx.corpo.estado()).vida <= 0 || eNoite(ctx) === false);
}

