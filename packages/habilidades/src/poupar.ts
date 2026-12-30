import type { Pos } from "@golem/corpo";
import { type Contexto, noPlano } from "./contexto.ts";

/**
 * O que um cria o outro não caça: o bicho que um colega está conduzindo e, enquanto o cercado da vila não tem um casal,
 * os da mesma espécie em volta dele. As marcas são reservas da equipe: somem sozinhas se quem as pôs fechar.
 */

type Bicho = Pos & { uuid?: string; tipo: string };
/** O que ele mesmo conduz: a oportunidade do caminho o tomaria por comida. */
const conduzidos = new WeakMap<object, string>();
/** A mesma da caça: quem caça já deixa a que outro persegue. */
const doBicho = (uuid: string) => `bicho:${uuid}`;
const CRIA = "cria:";
/** Um cercado por encher vale tantos blocos em volta: é de onde se traz a pé em um minuto ou dois. */
const EM_VOLTA = 64;
/** Sem ninguém voltar a cuidar do cercado, a marca cai. */
const VALE_MS = 20 * 60_000;

/** Reserva o bicho enquanto o conduz. `false`: um colega já está atrás dele. */
export function reservarBicho(ctx: Contexto, uuid: string): boolean {
	if (ctx.equipe && !ctx.equipe.pegar(doBicho(uuid))) return false;
	conduzidos.set(ctx.memoria, uuid);
	return true;
}
export function soltarBicho(ctx: Contexto, uuid: string): void {
	if (conduzidos.get(ctx.memoria) === uuid) conduzidos.delete(ctx.memoria);
	ctx.equipe?.soltar(doBicho(uuid));
}
export const deColega = (ctx: Contexto, uuid: string): boolean => ctx.equipe?.alheias().has(doBicho(uuid)) ?? false;

const minhas = new WeakMap<object, Map<string, number>>();
/** Diz à equipe que este cercado ainda não tem um casal, ou que já tem. */
export function marcarSemCasal(ctx: Contexto, bicho: string, dimensao: string, onde: { x: number; z: number }, falta: boolean): void {
	const chave = `${CRIA}${bicho}:${dimensao}:${Math.floor(onde.x)},${Math.floor(onde.z)}`;
	const m = minhas.get(ctx.memoria) ?? new Map<string, number>();
	minhas.set(ctx.memoria, m);
	if (falta) {
		m.set(chave, Date.now() + VALE_MS);
		ctx.equipe?.pegar(chave);
	} else if (m.delete(chave)) ctx.equipe?.soltar(chave);
}

/** Os cercados que esperam por um casal desta espécie, meus e dos outros. */
function esperando(ctx: Contexto, dimensao: string): { bicho: string; x: number; z: number }[] {
	const m = minhas.get(ctx.memoria);
	for (const [c, ate] of m ?? []) if (ate < Date.now()) {
		m!.delete(c);
		ctx.equipe?.soltar(c);
	}
	return [...m?.keys() ?? [], ...ctx.equipe?.alheias().keys() ?? []].flatMap((c) => {
		const r = /^cria:(\w+):(\w+):(-?\d+),(-?\d+)$/.exec(c);
		return r && r[2] === dimensao ? [{ bicho: r[1]!, x: Number(r[3]), z: Number(r[4]) }] : [];
	});
}

/** Este bicho não é caça agora? Quem está com fome come o que houver em volta do cercado, mas não o que um colega conduz. */
export function poupado(ctx: Contexto, dimensao: string): (b: Bicho, comFome?: boolean) => boolean {
	const deles = ctx.equipe?.alheias(), vazios = esperando(ctx, dimensao);
	return (b, comFome = false) => (b.uuid !== undefined && (deles?.has(doBicho(b.uuid)) === true || conduzidos.get(ctx.memoria) === b.uuid)) || (!comFome && vazios.some((v) => v.bicho === b.tipo && noPlano({ ...v, y: b.y }, b) <= EM_VOLTA));
}
