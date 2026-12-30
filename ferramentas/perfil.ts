/**
 * Onde o tempo vai, função por função. Tudo o que ele faz acaba em um pedido ao corpo ou em uma espera: cada um deles
 * conta para todas as funções que estavam no caminho.
 */
import type { ContextoVivo } from "@golem/habilidades";

export class Perfil {
	readonly tempos = new Map<string, { ms: number; vezes: number }>();

	readonly #aoPedir: ((nome: string, a: unknown[], ms: number) => void) | undefined;
	/** `aoPedir` ouve cada pedido ao corpo, quando ele termina. */
	constructor(aoPedir?: (nome: string, a: unknown[], ms: number) => void) { this.#aoPedir = aoPedir; }

	/** Devolve o mesmo contexto, medido. */
	medir(ctx: ContextoVivo): ContextoVivo {
		const { corpo } = ctx;
		const contar = <T>(nome: string, fazer: () => T): T => {
			const pilha = [...new Set([...(new Error().stack ?? "").matchAll(/at (?:async )?(?:\w+\.)*([\w#]+) .*?packages[\\/]habilidades/g)].map((m) => m[1]!))];
			const t = performance.now();
			const fim = () => { for (const f of [`> ${nome}`, ...pilha]) { const a = this.tempos.get(f) ?? { ms: 0, vezes: 0 }; a.ms += performance.now() - t; a.vezes++; this.tempos.set(f, a); } };
			const r = fazer();
			if (r instanceof Promise) r.then(fim, fim);
			return r;
		};
		const medido = new Proxy(corpo, { get: (alvo, nome) => {
			const v: unknown = Reflect.get(alvo, nome, alvo);
			return typeof v === "function" ? (...a: unknown[]) => {
				const t = performance.now();
				const r = contar(String(nome), () => (v as (...x: unknown[]) => unknown).apply(alvo, a));
				if (this.#aoPedir) void Promise.resolve(r).then(() => this.#aoPedir!(String(nome), a, performance.now() - t), () => {});
				return r;
			} : v;
		} });
		return new Proxy(ctx, {
			get: (alvo, nome) => {
				if (nome === "corpo") return medido;
				const v: unknown = Reflect.get(alvo, nome, alvo);
				if (nome === "respirar") return (ms: number) => contar("respirar", () => alvo.respirar(ms));
				return typeof v === "function" ? v.bind(alvo) : v;
			},
			set: (alvo, nome, v) => Reflect.set(alvo, nome, v, alvo),
		});
	}

	linhas(quantas = 25): string[] {
		return [...this.tempos].sort((a, b) => b[1].ms - a[1].ms).slice(0, quantas).map(([f, { ms, vezes }]) => `${(ms / 1000).toFixed(1).padStart(7)} s ${String(vezes).padStart(6)}  ${f}`);
	}
	zerar(): void { this.tempos.clear(); }
}
