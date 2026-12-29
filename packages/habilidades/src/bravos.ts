import type { Corpo, Entidade, Estado, Pos } from "@golem/corpo";
import { type Contexto, distancia, mais, pes } from "./contexto.ts";

/** Só atacam se provocados. */
const NEUTROS = new Set(["enderman", "zombified_piglin"]);
/** Por quanto tempo quem bateu conta como inimigo, a partir do último golpe. */
const RAIVA_MS = 30_000;
/** De quão longe um golpe de mão ainda chega, contando o empurrão e o passo entre duas leituras. */
const ALCANCE = 4;
/** Fogo, veneno, fome e frio tiram um ponto por vez; um golpe de enderman ou piglin tira mais, mesmo com armadura de ferro. */
const GOTA = 1.05;
/** Machucam sem encostar: estando por perto, o golpe pode ter sido deles. */
const A_DISTANCIA = new Set(["skeleton", "stray", "bogged", "parched", "pillager", "witch", "blaze", "ghast", "breeze", "guardian", "elder_guardian", "evoker", "illusioner", "piglin", "shulker", "wither", "warden", "ender_dragon", "drowned"]);
const MACHUCA = /^(?:fire|soul_fire|lava|magma_block|campfire|soul_campfire|cactus|sweet_berry_bush|wither_rose|pointed_dripstone)$/;
/** Leituras mais afastadas que isto não dizem o que houve no meio. */
const VALE_MS = 2_000;

const bravos = new WeakMap<Corpo, Map<string, number>>();

/** Um neutro só é inimigo enquanto está bravo com ele. */
export function hostil(corpo: Corpo, x: Entidade, agora = Date.now()): boolean {
	return !NEUTROS.has(x.tipo) || (bravos.get(corpo)?.get(x.uuid) ?? 0) > agora;
}

/** Marca o neutro como inimigo, ou renova a marca. O zombified_piglin chama os outros, que vêm junto. */
export function embravecer(corpo: Corpo, x: Entidade, vivos: readonly Entidade[], agora = Date.now()): void {
	if (!NEUTROS.has(x.tipo)) return;
	const m = bravos.get(corpo) ?? new Map<string, number>();
	bravos.set(corpo, m);
	for (const [id, ate] of m) if (ate < agora) m.delete(id);
	m.set(x.uuid, agora + RAIVA_MS);
	if (x.tipo === "zombified_piglin") for (const v of vivos) if (v.tipo === x.tipo) m.set(v.uuid, agora + RAIVA_MS);
}

interface Leitura { e: Estado; vivos: readonly Entidade[]; quando: number }

/**
 * Descobre quem bateu nele. O jogo não conta isso a quem joga em um servidor, então sai da vida que caiu entre duas
 * leituras, e só vale quando nada mais explica: errar aqui é provocar um enderman que estava quieto.
 */
export class Golpes {
	#antes: Leitura[] = [];

	/** Devolve quem acabou de bater com a mão, neutro ou não; `undefined` se não houve golpe ou se há dúvida. */
	async sentir(ctx: Contexto, e: Estado, vivos: readonly Entidade[], foraDeAlcance: (uuid: string) => boolean, agora = Date.now()): Promise<Entidade | undefined> {
		this.#antes = this.#antes.filter((l) => agora - l.quando < VALE_MS);
		const antes = this.#antes.at(-1);
		this.#antes.push({ e, vivos, quando: agora });
		if (!antes || antes.e.dimensao !== e.dimensao) return;
		const perdeu = antes.e.vida - e.vida;
		if (perdeu <= GOTA * Math.ceil((agora - antes.quando) / 1000)) return;
		if (e.ar <= 0 || antes.e.ar <= 0) return;
		if (Math.max(...this.#antes.map((l) => l.e.y)) - e.y > 2.5) return;

		// Ele pode ter batido e se teleportado: vale também onde cada um estava na leitura anterior.
		const perto = new Map<string, { x: Entidade; longe: number }>();
		for (const l of [antes, { e, vivos }]) {
			for (const x of l.vivos) {
				const longe = distancia(x, l.e);
				if (longe < (perto.get(x.uuid)?.longe ?? Infinity)) perto.set(x.uuid, { x, longe });
			}
		}
		const todos = [...perto.values()].sort((a, b) => a.longe - b.longe);
		if (todos.some(({ x, longe }) => A_DISTANCIA.has(x.tipo) || (x.tipo === "creeper" && longe < 8))) return;
		const alcancam = todos.filter((t) => t.longe <= ALCANCE);
		// O zumbi atrás da parede não explica golpe nenhum se há um neutro encostado.
		const quem = alcancam.find((t) => hostil(ctx.corpo, t.x, agora) && !foraDeAlcance(t.x.uuid)) ?? alcancam[0];
		if (!quem) return;
		if (NEUTROS.has(quem.x.tipo)) {
			// Um jogador, um lobo ou um golem de ferro também batem.
			if ((await ctx.corpo.entidades(6, ["player", "passive"])).some((x) => x.especie === "player" || /^(?:wolf|iron_golem|bee|polar_bear|goat|llama|trader_llama|panda|dolphin|pufferfish)$/.test(x.tipo))) return;
			if (await encostaNoQueMachuca(ctx, e)) return;
			embravecer(ctx.corpo, quem.x, vivos, agora);
		}
		return quem.x;
	}
}

async function encostaNoQueMachuca(ctx: Contexto, e: Pos): Promise<boolean> {
	const p = pes(e);
	const volta: Pos[] = [];
	for (let x = -1; x <= 1; x++) for (let y = -1; y <= 2; y++) for (let z = -1; z <= 1; z++) volta.push(mais(p, x, y, z));
	return (await ctx.corpo.blocos(volta)).some((b) => MACHUCA.test(b.id));
}
