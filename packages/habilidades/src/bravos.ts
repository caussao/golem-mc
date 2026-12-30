import type { Bloco, Corpo, Entidade, Estado, Pos } from "@golem/corpo";
import { type Contexto, distancia, mais, pes } from "./contexto.ts";
import { rastroDe } from "./queda.ts";

/** Só atacam se provocados. */
const NEUTROS = new Set(["enderman", "zombified_piglin", "polar_bear"]);
/** Por quanto tempo quem bateu conta como inimigo, a partir do último golpe. */
const RAIVA_MS = 30_000;
/** De quão longe um golpe de mão ainda chega, contando o empurrão e o passo entre duas leituras. */
const ALCANCE = 4;
/** Fogo, veneno, fome e frio tiram um ponto por vez; um golpe de enderman ou piglin tira mais, mesmo com armadura de ferro. */
const GOTA = 1.05;
/** Machucam sem encostar: estando por perto, o golpe pode ter sido deles. */
const A_DISTANCIA = new Set(["skeleton", "stray", "bogged", "parched", "pillager", "witch", "blaze", "ghast", "breeze", "guardian", "elder_guardian", "evoker", "illusioner", "piglin", "shulker", "wither", "warden", "ender_dragon", "drowned"]);
export const atiraDeLonge = (tipo: string) => A_DISTANCIA.has(tipo);
export const MACHUCA = /^(?:fire|soul_fire|lava|magma_block|campfire|soul_campfire|cactus|sweet_berry_bush|wither_rose|pointed_dripstone)$/;
/** Leituras mais afastadas que isto não dizem o que houve no meio. */
const VALE_MS = 2_000;
const LEMBRA_MS = 15_000;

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
			if ((await ctx.corpo.entidades(6, ["player", "passive"])).some((x) => x.especie === "player" || /^(?:wolf|iron_golem|bee|goat|llama|trader_llama|panda|dolphin|pufferfish)$/.test(x.tipo))) return;
			if (await encostaNoQueMachuca(ctx, e)) return;
			embravecer(ctx.corpo, quem.x, vivos, agora);
		}
		return quem.x;
	}
}

async function emVoltaDele(ctx: Pick<Contexto, "corpo">, e: Pos): Promise<Bloco[]> {
	const p = pes(e);
	const volta: Pos[] = [];
	for (let x = -1; x <= 1; x++) for (let y = -1; y <= 2; y++) for (let z = -1; z <= 1; z++) volta.push(mais(p, x, y, z));
	return ctx.corpo.blocos(volta);
}
export const encostaNoQueMachuca = async (ctx: Pick<Contexto, "corpo">, e: Pos): Promise<boolean> => (await emVoltaDele(ctx, e)).some((b) => MACHUCA.test(b.id));

const NOME_DO_QUE_MACHUCA: Readonly<Record<string, string>> = {
	lava: "lava", magma_block: "pedra de magma", cactus: "cacto", sweet_berry_bush: "arbusto de bagas", wither_rose: "rosa do wither", pointed_dripstone: "estalactite",
};
/** Depois de sair do fogo ele ainda queima uns segundos. */
const AINDA_QUEIMA_MS = 9_000;
/** Junta as perdas até passar este tempo sem outra. */
const SEM_PERDER_MS = 6_000;
/** Perdendo aos poucos, sem parar, sai uma linha a cada tanto. */
const LINHA_A_CADA_MS = 30_000;
const BATEM = /^(?:player|wolf|iron_golem|bee|goat|llama|trader_llama|panda|dolphin|pufferfish)$/;

interface Conta { de: number; ate: number; causas: Map<string, number>; desde: number; ultima: number }

const mortesPedidas = new WeakMap<object, number>();
/** Mandou `/kill` nele mesmo: a morte que vem não é de monstro nenhum. */
export const pediuParaMorrer = (memoria: object, agora = Date.now()): void => void mortesPedidas.set(memoria, agora);
/** O servidor atende na hora; mais que isto, a morte foi outra. */
const KILL_VALE_MS = 5_000;

/** Anota no diário cada perda de vida e a causa provável. O jogo só diz quanto resta: a causa sai do que há em volta. */
export class Perdas {
	#antes: { e: Estado; quando: number } | undefined;
	#alturas: { y: number; quando: number }[] = [];
	#vivos: { x: Entidade; quando: number }[] = [];
	#fogo = 0;
	/** Quando a última perda veio de um bloco encostado nele: enquanto não sair dali, continua. */
	encostado = -Infinity;
	/** Quando perdeu vida pela última vez, seja por que for. */
	ferido = -Infinity;
	#conta: Conta | undefined;

	/** O creeper que explodiu e o enderman que se foi já não estão lá na hora de procurar a causa. */
	#lembrar(hostis: readonly Entidade[], agora: number): void {
		this.#vivos = [...this.#vivos.filter((v) => agora - v.quando < LEMBRA_MS && !hostis.some((h) => h.uuid === v.x.uuid)), ...hostis.map((x) => ({ x, quando: agora }))];
	}

	/** `hostis`: os que já foram lidos agora. */
	async ver(ctx: Pick<Contexto, "corpo" | "registrar"> & Partial<Pick<Contexto, "memoria">>, e: Estado, hostis?: readonly Entidade[], agora = Date.now()): Promise<void> {
		const antes = this.#antes;
		this.#antes = { e, quando: agora };
		if (hostis) this.#lembrar(hostis, agora);
		this.#alturas = [...this.#alturas.filter((a) => agora - a.quando < VALE_MS), { y: e.y, quando: agora }];
		if (!antes || antes.e.vida <= 0 || antes.e.dimensao !== e.dimensao) {
			this.#alturas = [{ y: e.y, quando: agora }];
			return;
		}
		const perdeu = antes.e.vida - e.vida;
		if (e.vida <= 0 && ctx.memoria && agora - (mortesPedidas.get(ctx.memoria) ?? -Infinity) < KILL_VALE_MS) {
			mortesPedidas.delete(ctx.memoria);
			this.dizer(ctx);
			ctx.registrar(`morri pelo meu /kill (${antes.e.vida.toFixed(0)} → 0)`);
			return;
		}
		// Meio coração de diferença também pode ser arredondamento da cura.
		if (perdeu >= 0.5) {
			this.ferido = agora;
			const causa = await this.#causa(ctx, e, antes, perdeu, agora);
			// O chefe manda olhar a luz e as covas de onde explodiu.
			if (causa === "creeper") ctx.memoria?.lembrar({ tipo: "acontecimento", chave: "explosao", celula: `${agora}`, dimensao: e.dimensao, x: e.x, y: e.y, z: e.z });
			const passos = /^queda de \d\d/.test(causa) && rastroDe(ctx.corpo, agora);
			if (passos) ctx.registrar(`caí de alto; antes disso: ${passos}`);
			const c = (this.#conta ??= { de: antes.e.vida, ate: e.vida, causas: new Map(), desde: agora, ultima: agora });
			c.causas.set(causa, (c.causas.get(causa) ?? 0) + perdeu);
			c.ate = e.vida;
			c.ultima = agora;
		}
		const c = this.#conta;
		if (c && (e.vida <= 0 || agora - c.ultima >= SEM_PERDER_MS || agora - c.desde >= LINHA_A_CADA_MS)) this.#contar(ctx, c);
	}

	/** Diz já o que perdeu até aqui: quem vai se fechar num abrigo só volta a olhar minutos depois. */
	dizer(ctx: Pick<Contexto, "registrar">): void {
		if (this.#conta) this.#contar(ctx, this.#conta);
	}

	#contar(ctx: Pick<Contexto, "registrar">, c: Conta): void {
		this.#conta = undefined;
		const causas = [...c.causas].sort((a, b) => b[1] - a[1]);
		const total = causas.reduce((s, [, n]) => s + n, 0);
		const como = causas.length === 1 ? causas[0]![0] : causas.map(([k, n]) => `${k} ${n.toFixed(0)}`).join(", ");
		ctx.registrar(`perdi ${total.toFixed(0)} de vida${c.ultima - c.desde >= 2_000 ? ` em ${Math.round((c.ultima - c.desde) / 1000)} s` : ""} (${c.de.toFixed(0)} → ${Math.max(0, c.ate).toFixed(0)}): ${como}`);
	}

	async #causa(ctx: Pick<Contexto, "corpo">, e: Estado, antes: { e: Estado; quando: number }, perdeu: number, agora: number): Promise<string> {
		if (e.ar <= 0 || antes.e.ar <= 0) return "afogamento";
		const caiu = Math.max(...this.#alturas.map((a) => a.y)) - e.y;
		if (caiu > 3 && !e.naAgua) {
			this.#alturas = [{ y: e.y, quando: agora }];
			return `queda de ${Math.round(caiu)} blocos`;
		}
		const aosPoucos = perdeu <= GOTA * Math.ceil((agora - antes.quando) / 1000);
		this.#lembrar(await ctx.corpo.entidades(16, ["hostile"]), agora);
		const volta = await emVoltaDele(ctx, e);
		const p = pes(e);
		const dentro = volta.filter((b) => MACHUCA.test(b.id)).sort((a, b) => distancia(a, p) - distancia(b, p))[0];
		const longe = (x: Entidade) => Math.min(distancia(x, e), distancia(x, antes.e));
		// Correndo ou se fechando, ele passa segundos sem ler a vida: vale quem foi visto desde a última leitura.
		const perto = this.#vivos.filter((v) => agora - v.quando < VALE_MS + (agora - antes.quando) && hostil(ctx.corpo as Corpo, v.x, agora)).map((v) => v.x).sort((a, b) => longe(a) - longe(b));
		const daMao = perto.find((x) => longe(x) <= ALCANCE);
		// Lava tira quatro por vez, e o resto um: mais que isso, ou com alguém batendo, não foi o bloco.
		if (dentro && (aosPoucos || !daMao)) {
			this.encostado = agora;
			const nome = NOME_DO_QUE_MACHUCA[dentro.id];
			if (!nome || dentro.id === "lava") this.#fogo = agora;
			return nome ?? "fogo";
		}
		if (aosPoucos && agora - this.#fogo < AINDA_QUEIMA_MS) return "fogo";
		if (aosPoucos && e.fome <= 0) return "fome";
		const creeper = perto.find((x) => x.tipo === "creeper" && longe(x) < 8);
		if (creeper && perdeu > 2) return "creeper";
		if (daMao) return daMao.tipo;
		const deLonge = perto.find((x) => A_DISTANCIA.has(x.tipo));
		if (deLonge) return deLonge.tipo;
		if (volta.some((b) => b.x === p.x && b.z === p.z && b.y === Math.floor(e.y + 1.62) && !b.ar && b.altura >= 1)) return "sufocado dentro de um bloco";
		const outro = (await ctx.corpo.entidades(6, ["player", "passive"])).find((x) => BATEM.test(x.tipo));
		return outro?.tipo ?? "causa que não vi";
	}
}
