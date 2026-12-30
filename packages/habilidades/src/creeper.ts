import type { Pos } from "@golem/corpo";
import { noPlano } from "./contexto.ts";
import { type Caixa, cruza, dentroDe } from "./protegidas.ts";

/**
 * As contas do creeper. Ele acende a menos de três blocos de quem está vendo, para de andar e explode em um segundo e meio.
 * Uma vez aceso, só apaga se o alvo passa de sete blocos ou some da vista: recuar dois passos não basta.
 */
const ACENDE_A = 3;
export const APAGA_A = 7;
export const PAVIO_MS = 1_500;
/** O jogo mostra o bicho com um instante de atraso: ele já está um pouco mais perto do que parece. */
const ATRASO = 0.1;
/** Blocos por segundo: o que o Golem faz numa viagem, contando curvas, e o que o creeper faz atrás dele. */
const PASSO_DELE = 4;
const PASSO_NA_AGUA = 2;
const PASSO_DO_CREEPER = 2.6;
/** Passar a esta distância não o acende, mesmo que ele venha ao encontro. */
export const PASSA_LONGE = 4.5;

/** Quem persegue não para. Quieto por este tempo, depois de ter chegado a esta distância, ele está queimando. */
const QUIETO_MS = 350;
const QUASE_ACENDE = 3.7;

/**
 * Quanto falta para explodir. O jogo não conta: sai de há quanto tempo os dois estão perto e se vendo. Com o atraso, ele pode ter
 * acendido sem que ninguém o visse tão perto: aí o que o denuncia é ter parado de andar.
 */
export class Pavio {
	#aceso = false;
	#queimou = 0;
	#visto: number | undefined;
	#onde: Pos | undefined;
	#parou = 0;
	#chegou = -Infinity;

	/** Em ms. `Infinity`: está apagado. */
	ver(distancia: number, seVeem: boolean, agora = Date.now(), onde?: Pos): number {
		const passou = agora - (this.#visto ?? agora);
		this.#visto = agora;
		const antes = this.#aceso;
		this.#aceso = seVeem && distancia <= APAGA_A && (antes || distancia < ACENDE_A + ATRASO);
		// Entre duas leituras não se sabe quando acendeu: conta desde a primeira.
		if (distancia < QUASE_ACENDE) this.#chegou = agora;
		if (onde && (!this.#onde || Math.hypot(onde.x - this.#onde.x, onde.y - this.#onde.y, onde.z - this.#onde.z) > 0.12)) [this.#onde, this.#parou] = [{ ...onde }, agora];
		const desde = Math.min(this.#chegou, this.#parou);
		// Quieto há mais do que o pavio dura, já teria explodido: esse está é preso num buraco ou num cercado.
		if (onde && !this.#aceso && seVeem && distancia <= APAGA_A && agora - this.#parou >= QUIETO_MS && agora - this.#parou < PAVIO_MS + 500 && agora - this.#chegou < PAVIO_MS) {
			this.#aceso = true;
			this.#queimou = agora - desde;
			return PAVIO_MS - this.#queimou;
		}
		this.#queimou = antes || this.#aceso ? this.#queimou + passou : Math.max(0, this.#queimou - passou);
		return this.#aceso ? PAVIO_MS - this.#queimou : Infinity;
	}
}

/** Quanto tira um golpe cheio. */
export function forcaDoGolpe(arma = ""): number {
	const metal = /^(?:iron|diamond|netherite)_/.test(arma) ? 2 : arma.startsWith("stone_") ? 1 : 0;
	return arma.endsWith("_sword") ? 4 + metal : arma.endsWith("_axe") ? 7 + Math.min(2, metal * 2) : arma.endsWith("_pickaxe") ? 2 + metal : arma.endsWith("_shovel") ? 2.5 + metal : 1;
}

/** Correndo em linha reta para esse lado, com o creeper vindo atrás, a que distância dele passa? */
export function passaA(e: Pos, creeper: Pos, rumo: number, naAgua = false): number {
	const eu = { x: e.x, y: e.y, z: e.z }, ele = { x: creeper.x, y: creeper.y, z: creeper.z }, passo = (naAgua ? PASSO_NA_AGUA : PASSO_DELE) * 0.1;
	let menor = noPlano(eu, ele);
	for (let t = 0; t < 2.5; t += 0.1) {
		eu.x += Math.cos(rumo) * passo;
		eu.z += Math.sin(rumo) * passo;
		const d = noPlano(eu, ele);
		if (d > 0.1) {
			ele.x += (eu.x - ele.x) / d * PASSO_DO_CREEPER * 0.1;
			ele.z += (eu.z - ele.z) / d * PASSO_DO_CREEPER * 0.1;
		}
		menor = Math.min(menor, noPlano(eu, ele));
	}
	return menor;
}

/** Seguir por ali já o deixa para trás? */
export const ficaParaTras = (e: Pos, creeper: Pos, rumo: number, naAgua = false): boolean => passaA(e, creeper, rumo, naAgua) >= Math.min(PASSA_LONGE, noPlano(e, creeper) - 0.3);

/** Por onde dar a volta nele sem perder a viagem, do melhor para o pior. `frente`: para onde ia. */
export function rumosDeDesvio(e: Pos, creeper: Pos, frente: number, naAgua = false): number[] {
	const virada = (a: number) => Math.abs(Math.atan2(Math.sin(a - frente), Math.cos(a - frente)));
	const vale = new Map(Array.from({ length: 16 }, (_, i) => i * Math.PI / 8).map((a) => [a, Math.min(PASSA_LONGE + 1, passaA(e, creeper, a, naAgua)) * 1.5 - virada(a)]));
	return [...vale.keys()].sort((p, q) => vale.get(q)! - vale.get(p)!);
}

/** A explosão abre um buraco de uns quatro blocos para cada lado. */
const ESTRAGO = 5;
/** Se ele está ao lado de uma obra, o lugar aberto mais perto em que a explosão não a alcançaria, sem passar rente ao creeper. */
export function abertoPerto(e: Pos, creeper: Pos, obras: readonly Caixa[]): Pos | undefined {
	const casas = obras.filter((c) => !c.dono), junto = (p: Pos, folga = ESTRAGO) => casas.some((c) => dentroDe(c, p, folga));
	if (!junto(e)) return undefined;
	// Quem explode é o creeper, uns três blocos à frente dele: o lugar da briga fica essa distância mais longe.
	// Ele vem atrás em linha reta: dar a volta na casa o traria rente à parede. Se já está rente a ela, basta tirá-lo dali.
	for (const folga of [ESTRAGO, 0]) for (const d of [5, 8, 11, 14]) {
		const [melhor] = Array.from({ length: 16 }, (_, i) => i * Math.PI / 8).map((a) => ({ a, p: { x: e.x + Math.cos(a) * d, y: e.y, z: e.z + Math.sin(a) * d } }))
			.filter(({ a, p }) => !junto(p, ESTRAGO + 3) && !cruza(casas, creeper, p, folga) && passaA(e, creeper, a) >= PASSA_LONGE - 0.5).sort((p, q) => passaA(e, creeper, q.a) - passaA(e, creeper, p.a));
		if (melhor) return melhor.p;
	}
	return undefined;
}
