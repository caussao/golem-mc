import type { Atlas, AtlasAberto, LugarProvavel } from "./index.ts";

const TENTAR_CADA = 30_000;

/**
 * O atlas de um mundo novo em folha: o jogo só grava a semente na pasta no primeiro salvamento, minutos depois de o
 * mundo nascer. Até lá responde vazio, e abre sozinho quando ela aparece.
 */
export class AtlasTardio implements Atlas {
	readonly #abrir: () => Promise<AtlasAberto | undefined> | undefined;
	readonly #cada: number;
	#atlas: AtlasAberto | undefined;
	#abrindo = false;
	#fechado = false;
	#tentouEm = -Infinity;

	/** `abrir` devolve `undefined` na hora enquanto não há semente; a promessa, quando há, vale de vez. */
	constructor(abrir: () => Promise<AtlasAberto | undefined> | undefined, cada = TENTAR_CADA) {
		this.#abrir = abrir;
		this.#cada = cada;
	}

	#tentar(): AtlasAberto | undefined {
		if (this.#atlas || this.#abrindo || this.#fechado || Date.now() - this.#tentouEm < this.#cada) return this.#atlas;
		this.#tentouEm = Date.now();
		const p = this.#abrir();
		if (!p) return undefined;
		this.#abrindo = true;
		void p.then((a) => { if (this.#fechado) a?.fechar(); else this.#atlas = a; }).catch(() => undefined);
		return undefined;
	}

	procurar(alvo: string, perto: { x: number; z: number; dimensao: string }, raio: number, limite?: number): LugarProvavel[] {
		return this.#tentar()?.procurar(alvo, perto, raio, limite) ?? [];
	}
	biomaEm(x: number, z: number, dimensao?: string): string | undefined {
		return this.#tentar()?.biomaEm(x, z, dimensao);
	}
	fechar(): void {
		this.#fechado = true;
		this.#atlas?.fechar();
	}
}
