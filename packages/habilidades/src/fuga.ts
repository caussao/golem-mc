import type { Estado, Pos } from "@golem/corpo";
import { chave, type Contexto, mais, pes } from "./contexto.ts";
import { MACHUCA } from "./bravos.ts";

/** Quantos passos em linha reta dá para correr em cada rumo sem parede, poço nem lava: sobe um degrau, desce até três. */
export async function passosLivres(ctx: Pick<Contexto, "corpo">, e: Estado, rumos: readonly number[], ate = 6): Promise<number[]> {
	const p = pes(e), celulas = new Map<string, Pos>(), ALTO = 3, FUNDO = -5;
	const naLinha = (a: number, d: number) => ({ x: Math.floor(e.x + Math.cos(a) * d) - p.x, z: Math.floor(e.z + Math.sin(a) * d) - p.z });
	for (const a of rumos) for (let d = 1; d <= ate; d++) {
		const { x, z } = naLinha(a, d);
		for (let y = FUNDO; y <= ALTO; y++) { const c = mais(p, x, y, z); celulas.set(chave(c), c); }
	}
	const pedir = [...celulas.values()], partes = await Promise.all(Array.from({ length: Math.ceil(pedir.length / 500) }, (_, i) => ctx.corpo.blocos(pedir.slice(i * 500, i * 500 + 500))));
	const vistos = new Map(partes.flat().map((b) => [chave(b), b]));
	return rumos.map((a) => {
		let y = 0;
		for (let d = 1; d <= ate; d++) {
			const { x, z } = naLinha(a, d), em = (dy: number) => vistos.get(chave(mais(p, x, dy, z)));
			const vazio = (dy: number) => { const b = em(dy); return b !== undefined && b.altura < 0.3 && !MACHUCA.test(b.id) && b.id !== "water"; };
			const chao = [y + 1, y, y - 1, y - 2, y - 3].find((dy) => dy > FUNDO && dy < ALTO && vazio(dy) && vazio(dy + 1) && (em(dy - 1)?.altura ?? 0) > 0 && !MACHUCA.test(em(dy - 1)!.id));
			// Para descer, a cabeça também passa; para subir, há de caber o pulo.
			if (chao === undefined || !vazio(Math.max(y, chao) + 1) || (chao < y && !vazio(y))) return d - 1;
			y = chao;
		}
		return ate;
	});
}
