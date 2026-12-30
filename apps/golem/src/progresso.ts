import type { Pos } from "@golem/corpo";
import { distancia, Falha } from "@golem/habilidades";
import { COMIDAS } from "@golem/planejador";

/** O serviço repete a mesma coisa e nada muda: insistir não resolve. */
export class SemProgresso extends Falha {}

/** Quem chegou a esta distância de onde estava foi a algum lugar. */
const ANDOU = 24;

/** Percebe quando um serviço dá voltas sem mudar nada: nem o que ele leva, nem a obra, nem o lugar. */
export class Progresso {
	#marca = "";
	#onde: Pos | undefined;
	#desde = 0;

	/** Há quanto tempo, em ms, nada muda neste serviço. */
	parado(servico: string, itens: ReadonlyMap<string, number>, certos: number, onde: Pos, agora: number): number {
		// Comer não conta: é o que ele faz enquanto dá voltas.
		const marca = `${servico}|${certos}|${[...itens].filter(([i]) => !(i in COMIDAS)).sort(([a], [b]) => (a < b ? -1 : 1)).join(" ")}`;
		if (marca === this.#marca && this.#onde && distancia(onde, this.#onde) < ANDOU) return agora - this.#desde;
		this.#marca = marca;
		this.#onde = { x: onde.x, y: onde.y, z: onde.z };
		this.#desde = agora;
		return 0;
	}

	/** Está esperando algo, e sabe o quê. */
	zerar(): void {
		this.#onde = undefined;
	}
}
