import type { Pos } from "@golem/corpo";
import type { Colega, Mapa, Quadro } from "@golem/memoria";
import { chave as chaveDe, type Contexto, Falha } from "./contexto.ts";
import { type Caixa, esquecerProtegidas, proteger, todasAsProtegidas } from "./protegidas.ts";

/** O que liga um Golem aos outros. Sem equipe, nada disto existe e ele age sozinho. */
export interface ElosDaEquipe {
	/** Como ele se chama no quadro. */
	readonly nome?: string;
	/** O mapa de todos. Ausente, cada um usa o seu. */
	readonly mapa?: Mapa;
	/** Reserva para mim, ou renova a minha. `false`: está com outro. */
	pegar(chave: string): boolean;
	soltar(chave: string): void;
	/** Solta todas as minhas que começam assim. */
	soltarTodas(inicio: string): void;
	/** O que está reservado por outros, e por quem. */
	alheias(): ReadonlyMap<string, string>;
	/** Onde está cada um dos outros agora. */
	colegas?(): Colega[];
	/** Terreno da vila, mesmo onde nada começou: não se tira material dali. */
	readonly terras: readonly Caixa[];
}

export const reservaDaObra = (chave: string) => `obra:${chave}`;
export const reservaDoBau = (dimensao: string, p: Pos) => `bau:${dimensao}:${chaveDe(p)}`;
export const reservaDaEstacao = (dimensao: string, p: Pos) => `estacao:${dimensao}:${chaveDe(p)}`;
/** Um quadrado de 8 por 8, do céu ao fundo: dois Golems não cavam embaixo um do outro nem dividem a mesma árvore. */
export const reservaDaArea = (dimensao: string, p: { x: number; z: number }) => `area:${dimensao}:${Math.floor(p.x / 8)},${Math.floor(p.z / 8)}`;

/** Faz algo que só um pode fazer por vez. Se está com outro, espera um pouco. */
export async function comReserva<T>(ctx: Contexto, chave: string, oque: string, fazer: () => Promise<T>, espera = 20_000): Promise<T> {
	const { equipe } = ctx;
	if (!equipe) return fazer();
	for (const fim = Date.now() + espera; !equipe.pegar(chave); await ctx.respirar(500)) {
		if (Date.now() >= fim) throw new Falha(`${oque} está com ${equipe.alheias().get(chave) ?? "outro Golem"}`);
	}
	try {
		return await fazer();
	} finally {
		equipe.soltar(chave);
	}
}

const PULSO_MS = 4000;

/** A ligação de verdade, pelo quadro comum. `pulsar` corre ao lado do trabalho. */
export class Elos implements ElosDaEquipe {
	terras: readonly Caixa[] = [];
	readonly #quadro: Quadro;
	#ultimo = 0;
	#disse = 0;

	constructor(quadro: Quadro) {
		this.#quadro = quadro;
	}

	get nome(): string { return this.#quadro.nome; }
	get mapa(): Mapa { return this.#quadro.mapa; }
	pegar(chave: string): boolean { return this.#quadro.pegar(chave); }
	soltar(chave: string): void { this.#quadro.soltar(chave); }
	soltarTodas(inicio: string): void { this.#quadro.soltarTodas(inicio); }
	alheias(): ReadonlyMap<string, string> { return this.#quadro.alheias(); }

	colegas(): Colega[] { return this.#quadro.colegas(); }

	/** Diz aos outros onde ele está. Pode ser chamada a toda hora. */
	estou(aqui: Pos & { dimensao: string }): void {
		if (Date.now() - this.#disse < PULSO_MS) return;
		this.#disse = Date.now();
		this.#quadro.estou(aqui);
	}

	/** Dá sinal de vida e troca novidades com os outros. Pode ser chamada a toda hora. */
	pulsar(ctx: Pick<Contexto, "memoria">, intervalo = PULSO_MS): void {
		if (Date.now() - this.#ultimo < intervalo) return;
		this.#ultimo = Date.now();
		const { memoria } = ctx;
		this.#quadro.renovar();
		const meus = memoria.guardado<string[]>("meus") ?? [];
		const novos = this.#quadro.trocar(memoria, new Set(meus)).filter((b) => !meus.includes(b));
		// Baú da equipe é de todos.
		if (novos.length > 0) memoria.guardar("meus", [...meus, ...novos].slice(-500));
		const { valem, retiradas } = this.#quadro.caixas(todasAsProtegidas(ctx));
		esquecerProtegidas(ctx, new Set(retiradas));
		for (const c of valem as Caixa[]) proteger(ctx, c);
	}

	/** Muda as construções e áreas protegidas, e conta aos outros o que entrou e o que saiu. */
	decidir<T>(ctx: Pick<Contexto, "memoria">, mudar: () => T): T {
		const antes = todasAsProtegidas(ctx);
		const r = mudar();
		const depois = todasAsProtegidas(ctx);
		const falta = (de: readonly Caixa[], em: readonly Caixa[]) => { const ha = new Set(em.map((c) => JSON.stringify(c))); return de.filter((c) => !ha.has(JSON.stringify(c))); };
		// Uma área pedida de novo entra mesmo que já estivesse na lista dele.
		this.#quadro.decidir(falta(depois, antes), true);
		this.#quadro.decidir(falta(antes, depois), false);
		return r;
	}
}
