import type { Atlas } from "@golem/atlas";
import type { Corpo, Estado, Pilha, Pos } from "@golem/corpo";
import type { Memoria } from "@golem/memoria";
import type { Jogo } from "@golem/planejador";
import { setTimeout as dormir } from "node:timers/promises";
import type { ElosDaEquipe } from "./equipe.ts";
import { comBando } from "./saqueadores.ts";

/** A habilidade não conseguiu. O motivo é legível, para o registro e, mais tarde, para a IA. */
export class Falha extends Error {
	override name = "Falha";
}
/** Não conseguiu sair do lugar ou chegar aonde ia. Várias seguidas, no mesmo ponto, são sinal de que está preso. */
export class SemSaida extends Falha {}
/** Embaixo é água ou vazio: daqui não se desce até lá, nem até o que está ao lado de lá. */
export class SemDescida extends SemSaida {}
/** Há pedra no caminho e nenhuma picareta, nem com que fazer uma. Quem pediu o serviço busca madeira antes. */
export class SemPicareta extends SemSaida {}
/** Um dono mandou parar, ou entrou algo mais urgente. Não é erro: a tarefa volta depois. */
/** O motivo da vigia para interromper: ele não saiu do lugar por tempo demais. */
export const PARADO = "parado demais";
export class Interrompida extends Error {
	override name = "Interrompida";
}
export class Morreu extends Error {
	override name = "Morreu";
}

export interface Contexto {
	readonly corpo: Corpo;
	readonly memoria: Memoria;
	readonly jogo: Jogo;
	readonly registrar: (texto: string) => void;
	/**
	 * Toda espera passa por aqui. É onde os reflexos agem e onde uma ordem de parar é percebida.
	 * Devolve `true` se um reflexo mexeu no corpo: quem estava andando ou quebrando precisa recomeçar.
	 */
	respirar(ms?: number): Promise<boolean>;
	/** Lugares lembrados que não servem, como a madeira de um navio afundado, e até quando ignorá-los. */
	readonly evitar: Map<string, number>;
	/** Quantas vezes seguidas saiu para explorar atrás do mesmo item. */
	procura: { item: string; vezes: number };
	/** Itens de uma obra em andamento: não são sobra para jogar fora. */
	separado?: ReadonlySet<string> | undefined;
	/** O que está de graça no caminho. Ausente, ele segue reto. */
	oportunidades?: { ver(): Promise<boolean>; pegar(): Promise<void> } | undefined;
	/** Os comandos que valem neste servidor. Ausente, os dois. */
	readonly comandos?: Comandos | undefined;
	/** Reservas e terras combinadas com os outros Golems. Ausente em quem joga sozinho. */
	readonly equipe?: ElosDaEquipe | undefined;
	/** Onde cada coisa deve estar, pela semente do mundo. Ausente quando ninguém a disse. */
	readonly atlas?: Atlas | undefined;
}

export interface Comandos {
	kill: boolean;
	tp: boolean;
	/** Servidor sem o golem-guard: ele pode recusar os comandos, e morrer ali pode custar o inventário. */
	incerto?: boolean;
}
export const noModoJusto = (ctx: Pick<Contexto, "corpo">) => ctx.corpo.percepcao === "justo";

const EVITAR_MS = 20 * 60_000;
const chaveEvitar = (id: string, p: { x: number; z: number }) => `${id}:${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}`;
export const evitarLugar = (ctx: Contexto, id: string, p: { x: number; z: number }) => { ctx.evitar.set(chaveEvitar(id, p), Date.now() + EVITAR_MS); };
/** Onde ele morreu tentando chegar, ou não chegou de jeito nenhum: buscar outro sai mais barato que insistir. */
export const lugarRuim = (ctx: Contexto, id: string, p: { x: number; z: number }) => { ctx.evitar.set(chaveEvitar(`ruim ${id}`, p), Date.now() + 9 * EVITAR_MS); };
/** Esquece os lugares marcados como ruins nos últimos `ms`: o que não dava para alcançar de um buraco pode dar de fora dele. */
export function esquecerRuins(ctx: Pick<Contexto, "evitar">, ms: number, agora = Date.now()): void {
	for (const [chave, ate] of ctx.evitar) if (chave.startsWith("ruim ") && ate - 9 * EVITAR_MS >= agora - ms) ctx.evitar.delete(chave);
}
export const eRuim = (ctx: Contexto, id: string, p: { x: number; z: number }) => (ctx.evitar.get(chaveEvitar(`ruim ${id}`, p)) ?? 0) > Date.now();
/**
 * Ele não mergulha, então o que está embaixo de mar, rio ou lago não conta como fonte.
 * A varredura só omite a altura quando a superfície é líquida (no Nether, por causa do teto, omite sempre).
 */
export const debaixoDagua = (dimensao: string, p: { y?: number; bioma?: string }) =>
	dimensao !== "the_nether" && (p.y === undefined || (p.bioma?.includes("ocean") ?? false));
export const serve = (ctx: Contexto, l: { chave: string; x: number; z: number; dimensao?: string; dados?: Record<string, unknown> }) =>
	l.dados?.agua !== true && !comBando(ctx, l) && (ctx.evitar.get(chaveEvitar(l.chave, l)) ?? 0) < Date.now();

export type Reflexo = () => Promise<boolean>;

export class ContextoVivo implements Contexto {
	readonly corpo: Corpo;
	readonly memoria: Memoria;
	readonly jogo: Jogo;
	readonly registrar: (texto: string) => void;
	readonly evitar = new Map<string, number>();
	procura = { item: "", vezes: 0 };
	separado: ReadonlySet<string> | undefined;
	oportunidades: Contexto["oportunidades"];
	readonly comandos: Comandos | undefined;
	readonly equipe: ElosDaEquipe | undefined;
	readonly atlas: Atlas | undefined;
	#reflexo: Reflexo = async () => false;
	#parar: string | undefined;
	#dentroDoReflexo = false;
	#ultimoReflexo = 0;

	constructor(p: { corpo: Corpo; memoria: Memoria; jogo: Jogo; registrar: (texto: string) => void; comandos?: Comandos | undefined; equipe?: ElosDaEquipe | undefined; atlas?: Atlas | undefined }) {
		this.corpo = p.corpo;
		this.memoria = p.memoria;
		this.jogo = p.jogo;
		this.registrar = p.registrar;
		this.comandos = p.comandos;
		this.equipe = p.equipe;
		this.atlas = p.atlas;
	}

	usarReflexo(r: Reflexo): void {
		this.#reflexo = r;
	}

	/** Pede para a habilidade atual soltar o corpo na próxima respiração. */
	interromper(motivo: string): void {
		this.#parar = motivo;
	}

	liberar(): void {
		this.#parar = undefined;
	}

	async respirar(ms = 100): Promise<boolean> {
		await dormir(ms);
		this.#conferirParada();
		// Os reflexos também esperam; sem isto, um chamaria o outro sem fim.
		if (this.#dentroDoReflexo || Date.now() - this.#ultimoReflexo < 200) return false;
		this.#dentroDoReflexo = true;
		try {
			return await this.#reflexo();
		} finally {
			this.#dentroDoReflexo = false;
			this.#ultimoReflexo = Date.now();
			this.#conferirParada();
		}
	}

	#conferirParada(): void {
		if (this.#parar !== undefined) throw new Interrompida(this.#parar);
	}
}

export const distancia = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const noPlano = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.z - b.z);
export const centro = (b: Pos): Pos => ({ x: Math.floor(b.x) + 0.5, y: Math.floor(b.y) + 0.5, z: Math.floor(b.z) + 0.5 });
export const olhos = (e: Estado): Pos => ({ x: e.x, y: e.y + 1.62, z: e.z });
/** A célula dos pés. O caminho de terra e a terra arada têm 15/16 de altura: de pé neles, a célula é a de cima. */
export const pes = (p: Pos): Pos => ({ x: Math.floor(p.x), y: Math.floor(p.y + 0.07), z: Math.floor(p.z) });
export const mais = (p: Pos, x: number, y: number, z: number): Pos => ({ x: p.x + x, y: p.y + y, z: p.z + z });
export const chave = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
export const texto = (p: Pos) => `(${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)})`;

export function contar(pilhas: readonly Pilha[]): Map<string, number> {
	const m = new Map<string, number>();
	for (const p of pilhas) m.set(p.item, (m.get(p.item) ?? 0) + p.quantidade);
	return m;
}

export async function esperarAte(ctx: Contexto, ms: number, pronto: () => Promise<boolean>): Promise<boolean> {
	for (const fim = Date.now() + ms; ; ) {
		if (await pronto()) return true;
		if (Date.now() >= fim) return false;
		await ctx.respirar(60);
	}
}
