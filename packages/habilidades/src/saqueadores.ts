import type { Pos } from "@golem/corpo";
import type { Memoria } from "@golem/memoria";

/** Andam em bando e atiram de longe: sem a armadura inteira, um bando é a morte. */
export const SAQUEADORES = new Set(["pillager", "vindicator", "evoker", "ravager", "illusioner"]);
/** A lembrança passa sozinha aos outros da equipe, como todo lugar de perigo. */
const CHAVE = "saqueadores";
/** Um bando anda pouco enquanto ninguém o provoca. */
export const RAIO_DO_BANDO = 70;
const VALE_MS = 20 * 60_000;
const RELER_MS = 2_000;

type Zona = Pos & { dimensao: string };
type ComMemoria = { memoria: Memoria };
const lidas = new WeakMap<object, { quando: number; zonas: Zona[] }>();

/** Avisa a equipe de que há um bando ali. */
export function marcarBando(ctx: ComMemoria, onde: Zona): void {
	const { x, y, z, dimensao } = onde;
	ctx.memoria.lembrar({ tipo: "perigo", chave: CHAVE, x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), dimensao });
	lidas.delete(ctx.memoria);
}

function zonas(ctx: ComMemoria): Zona[] {
	const antes = lidas.get(ctx.memoria);
	if (antes && Math.abs(Date.now() - antes.quando) < RELER_MS) return antes.zonas;
	const achadas = ctx.memoria.todos("perigo").filter((l) => l.chave === CHAVE && Date.now() - l.vistoUltimo < VALE_MS);
	lidas.set(ctx.memoria, { quando: Date.now(), zonas: achadas });
	return achadas;
}

/** Aqui há, ou houve há pouco, um bando de saqueadores. Sem dimensão, vale o mundo normal. */
export const comBando = (ctx: ComMemoria, p: { x: number; z: number; dimensao?: string }): boolean =>
	zonas(ctx).some((z) => z.dimensao === (p.dimensao ?? "overworld") && Math.hypot(z.x - p.x, z.z - p.z) < RAIO_DO_BANDO);
