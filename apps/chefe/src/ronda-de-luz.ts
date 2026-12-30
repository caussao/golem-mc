import type { Caixa2 } from "@golem/construcao";
import type { Pos } from "@golem/corpo";

/** Quando cada pedaço claro da vila foi conferido pela última vez. `suspeita`: morreu alguém ou algo explodiu ali depois disso. */
export interface RondaDeLuz { vila: string; partes: Record<number, { quando: number; suspeita?: true }> }
/** Nas entregas, o pedaço da ronda é o número dele mais isto: não se confunde com o que ainda falta clarear. */
export const PEDACO_DA_RONDA = 100;
export const eRonda = (e: { tipo: string; parte?: number }): e is { tipo: "iluminar"; parte: number } => e.tipo === "iluminar" && (e.parte ?? 0) >= PEDACO_DA_RONDA;
/** Um dia do jogo. */
const UM_POR_DIA = 20 * 60_000;
/** Mais fundo ou mais alto que isto não foi na vila: é mina ou morro. */
const DESNIVEL = 14;
/** Com menos que isto até anoitecer, a volta acabaria no escuro. */
export const TEMPO_DE_RONDA = 2 * 60_000;

/** O que aconteceu dentro da vila depois da última volta põe o pedaço na frente. Uma vez por acontecimento: a volta o deixa para trás. */
export function suspeitar(ronda: RondaDeLuz, partes: readonly Caixa2[], y: number, casos: readonly { quando: number; onde?: Pos }[]): void {
	for (const { quando, onde } of casos) if (onde && Math.abs(onde.y - y) <= DESNIVEL) for (const [i, a] of partes.entries()) {
		const p = ronda.partes[i];
		if (p && p.quando < quando && onde.x >= a.x && onde.x < a.x + a.largura && onde.z >= a.z && onde.z < a.z + a.fundo) p.suspeita = true;
	}
}

/** O pedaço claro que está na hora de conferir: primeiro o suspeito, depois o que há mais tempo ninguém olha. */
export function pedacoDaVez(ronda: RondaDeLuz, claros: readonly number[], agora: number): number | undefined {
	// Claro desde antes desta conta: o dia dele começa agora.
	for (const p of claros) ronda.partes[p] ??= { quando: agora };
	return claros.filter((p) => ronda.partes[p]!.suspeita || agora - ronda.partes[p]!.quando >= UM_POR_DIA)
		.sort((a, b) => Number(ronda.partes[b]!.suspeita ?? false) - Number(ronda.partes[a]!.suspeita ?? false) || ronda.partes[a]!.quando - ronda.partes[b]!.quando)[0];
}
