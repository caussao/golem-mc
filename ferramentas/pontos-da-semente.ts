/** Onde começar a prova da semente: em terra, com o alvo longe da vista, mas a uma distância em que ele existe. */
import { type AtlasAberto, certezasDe } from "@golem/atlas";

export const ALVOS = [["sand", 16], ["clay_ball", 8], ["white_wool", 3]] as const;
const SO_AGUA = /ocean|river|beach|shore/, PASSO = 32;

/** O ponto mais perto do centro cujo bioma certo mais próximo fica entre `min` e `max` blocos. */
export function comecoPara(atlas: AtlasAberto, alvo: string, raio: number, min = 240, max = 480): { x: number; z: number; ate: number } | undefined {
	// Uma lista de biomas igual para os dois códigos: só vale o que dá mesmo o alvo.
	const certezas = [...certezasDe(alvo, new Map())], de = (c: number) => new Set(certezas.filter(([, x]) => x >= c).map(([b]) => b));
	// O rio às vezes tem areia: não serve de destino, mas também não pode estar à vista.
	const certos = de(alvo === "sand" ? 0.9 : 0.25), talvez = de(0.25), n = Math.floor(raio / PASSO);
	const bioma = new Map<string, string | undefined>(), em = (i: number, j: number) => { const k = `${i},${j}`; if (!bioma.has(k)) bioma.set(k, atlas.biomaEm(i * PASSO, j * PASSO)); return bioma.get(k); };
	// Rio estreito passa entre os pontos da grade.
	const aVista = (x: number, z: number) => Array.from({ length: 33 * 33 }, (_, k) => [x + ((k % 33) - 16) * 9, z + (Math.floor(k / 33) - 16) * 9] as const).some(([a, b]) => talvez.has(atlas.biomaEm(a, b) ?? ""));
	const alcance = Math.ceil(max / PASSO);
	const pontos = Array.from({ length: (2 * n + 1) ** 2 }, (_, k) => [(k % (2 * n + 1)) - n, Math.floor(k / (2 * n + 1)) - n] as const).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
	for (const [i, j] of pontos) {
		// Terra firme em volta de onde ele começa.
		if ([-2, 0, 2].some((a) => [-2, 0, 2].some((b) => SO_AGUA.test(em(i + a, j + b) ?? "ocean")))) continue;
		let ate = Infinity, perto = Infinity;
		for (let a = -alcance; a <= alcance; a++) for (let b = -alcance; b <= alcance; b++) {
			const la = em(i + a, j + b) ?? "", longe = Math.hypot(a, b) * PASSO;
			if (certos.has(la)) ate = Math.min(ate, longe);
			if (talvez.has(la)) perto = Math.min(perto, longe);
		}
		if (ate >= min && ate <= max && perto >= 140 && !aVista(i * PASSO, j * PASSO)) return { x: i * PASSO, z: j * PASSO, ate: Math.round(ate) };
	}
	return undefined;
}
