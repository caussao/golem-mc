import { type Ajustes, type Cerebro, type PedidoDeRevisao, SemIA } from "@golem/cerebro";
import type { Memoria } from "@golem/memoria";
import type { Andamento } from "./fila.ts";

export interface Projeto { nome: string; passos: Andamento[] }
type Motivo = PedidoDeRevisao["motivo"];
export interface Meta { quantidade: number; de: "dono" | "ia" }

const MINUTO = 60_000;
/** Um acontecimento importante adianta a revisão, mas não mais do que isto. */
const RESPIRO = 2 * MINUTO;

/** Pede a opinião da IA de tempos em tempos, sem nunca parar o que ele está fazendo. */
export class Revisor {
	readonly #cerebro: Cerebro;
	readonly #memoria: Memoria;
	readonly #registrar: (t: string) => void;
	readonly #intervalo: number;
	#proxima: number;
	#ultima = 0;
	#motivo: Motivo = "periodica";
	#parar: AbortController | undefined;
	#ultimoErro = "";

	constructor(o: { cerebro: Cerebro; memoria: Memoria; registrar: (t: string) => void; intervalo?: number }) {
		this.#cerebro = o.cerebro;
		this.#memoria = o.memoria;
		this.#registrar = o.registrar;
		this.#intervalo = o.intervalo ?? 10 * MINUTO;
		this.#proxima = Date.now() + this.#intervalo;
	}

	/** Algo importante aconteceu: revê assim que o respiro permitir. */
	adiantar(motivo: Exclude<Motivo, "periodica">): void {
		this.#motivo = motivo;
		this.#proxima = Math.min(this.#proxima, Math.max(Date.now(), this.#ultima + Math.min(RESPIRO, this.#intervalo)));
	}

	/** Não espera a resposta. `montar` só é chamada se for mesmo a hora. */
	talvez(montar: (motivo: Motivo) => Promise<PedidoDeRevisao>, aindaVale: () => boolean): void {
		if (this.#parar || Date.now() < this.#proxima || !aindaVale()) return;
		const parar = this.#parar = new AbortController();
		const motivo = this.#motivo;
		this.#motivo = "periodica";
		this.#ultima = Date.now();
		this.#proxima = Date.now() + this.#intervalo;
		void (async () => {
			try {
				const a = await this.#cerebro.rever(await montar(motivo), parar.signal);
				if (parar.signal.aborted || !aindaVale()) return;
				this.#aplicar(a);
				this.#ultimoErro = "";
			} catch (e) {
				if (parar.signal.aborted) return;
				const erro = e instanceof SemIA ? e.motivo : (e as Error).message;
				// Uma linha só, e não uma por tentativa enquanto a API estiver fora.
				if (erro !== this.#ultimoErro) this.#registrar(`revisão sem IA (${erro}): sigo com o plano que já tinha`);
				this.#ultimoErro = erro;
				this.#proxima = Date.now() + Math.min(RESPIRO, this.#intervalo);
			} finally {
				this.#parar = undefined;
			}
		})();
	}

	desistir(): void {
		this.#parar?.abort();
	}

	#aplicar(a: Ajustes): void {
		this.#registrar(`revisão da IA: ${a.motivo}`);
		this.#memoria.guardar("pesos", { ate: Date.now() + 2 * this.#intervalo, fatores: Object.fromEntries(a.pesos.map((p) => [p.necessidade, p.fator])) });
		for (const m of a.metas) {
			if (metas(this.#memoria)[m.item]?.de !== "dono") porMeta(this.#memoria, m.item, m.quantidade, "ia");
		}
		// Um projeto por vez: o que está pela metade termina antes.
		if (a.projeto && !projeto(this.#memoria)) {
			const passos = a.projeto.tarefas.filter((t) => !["entregar", "vir", "construir", "reparar"].includes(t.tipo)).map((t): Andamento => ({ tarefa: t.tipo === "obter" ? { ...t, entregar: false } : t, falhas: 0 }));
			if (passos.length > 0) {
				this.#memoria.guardar("projeto", { nome: a.projeto.nome, passos } satisfies Projeto);
				this.#registrar(`projeto novo: ${a.projeto.nome}`);
			}
		}
	}
}

export const projeto = (m: Memoria) => m.guardado<Projeto | null>("projeto") ?? undefined;
export const metas = (m: Memoria) => m.guardado<Record<string, Meta>>("metas") ?? {};

export function porMeta(m: Memoria, item: string, quantidade: number, de: Meta["de"]): void {
	const { [item]: _, ...resto } = metas(m);
	m.guardar("metas", quantidade > 0 ? { ...resto, [item]: { quantidade, de } } : resto);
}

/** O fator que a última revisão deu a cada vontade. Vence sozinho. */
export function pesos(m: Memoria): Record<string, number> {
	const p = m.guardado<{ ate: number; fatores: Record<string, number> }>("pesos");
	return p && p.ate > Date.now() ? p.fatores : {};
}
