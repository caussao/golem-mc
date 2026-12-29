import type { Projeto } from "./contrato.ts";
import type { Pos } from "@golem/corpo";
import { lerEstado } from "./estados.ts";

/** Onde se guardam coisas numa obra, no projeto. Dois baús lado a lado são um só: conta o primeiro. O barril de enfeite, em pé lá fora, não. */
export function bausDoProjeto(p: Pick<Projeto, "blocos">): Pos[] {
	const baus = p.blocos.map((b) => ({ ...b, ...lerEstado(b.estado) })).filter((b) => b.id === "chest" || (b.id === "barrel" && b.props.facing !== "up"))
		.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
	const feitos = new Set<string>();
	const r: Pos[] = [];
	for (const { x, y, z, id, props } of baus) {
		const aoLado = props.facing === "east" || props.facing === "west" ? [x, y, z - 1] : [x - 1, y, z];
		const par = id === "chest" && feitos.has(`${aoLado}|${props.facing}`);
		if (par) continue;
		if (id === "chest") feitos.add(`${[x, y, z]}|${props.facing}`);
		r.push({ x, y, z });
	}
	return r;
}
