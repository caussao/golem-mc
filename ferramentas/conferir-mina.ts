/** O que o servidor gravou de uma mina: tudo o que está aberto a partir da boca, com luz ou não. */
import { type Obra, PASSO } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import type { abrirMundo } from "./mundo-gravado.ts";

const LIQUIDO = /^(water|lava)/;
export interface MinaNoMundo { boca: Pos | undefined; abertas: Pos[]; escuras: Pos[]; molhadas: Pos[]; tochas: number; fundo: number }

export function minaNoMundo(mundo: ReturnType<typeof abrirMundo>, { projeto, origem: o }: Required<Pick<Obra, "projeto" | "origem">>): MinaNoMundo {
	const passa = (p: Pos) => /^(air|cave_air|void_air)$|torch|^(water|lava|glow_lichen)/.test(mundo.estado(p) ?? "stone");
	const k = (p: Pos) => `${p.x},${p.y},${p.z}`;
	const piso = new Set(projeto.blocos.filter((b) => b.y === 0).map((b) => k({ x: o.x + b.x, y: o.y, z: o.z + b.z })));
	const frente = PASSO[projeto.entrada.rumo];
	const longe = (p: Pos) => (p.x - o.x - projeto.entrada.x) * frente.x + (p.z - o.z - projeto.entrada.z) * frente.z;
	const inicio = projeto.vazios.filter((v) => v.y === 1).map((v) => ({ x: o.x + v.x, y: o.y, z: o.z + v.z })).filter((p) => !piso.has(k(p)) && passa(p) && longe(p) >= 2).sort((a, b) => longe(a) - longe(b));
	const vistos = new Map(inicio.map((p) => [k(p), p]));
	for (const p of vistos.values()) {
		if (vistos.size > 20_000) break;
		for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
			const v = { x: p.x + dx, y: p.y + dy, z: p.z + dz };
			if (v.y <= o.y && !vistos.has(k(v)) && passa(v)) vistos.set(k(v), v);
		}
	}
	const abertas = [...vistos.values()];
	const de = (qual: RegExp) => abertas.filter((p) => qual.test(mundo.estado(p) ?? ""));
	return {
		boca: inicio[0], abertas, molhadas: de(LIQUIDO), tochas: de(/torch/).length, fundo: Math.min(o.y, ...abertas.map((p) => p.y)),
		escuras: abertas.filter((p) => mundo.luz(p) === 0 && !LIQUIDO.test(mundo.estado(p) ?? "")),
	};
}
