import type { Pos } from "@golem/corpo";
import type { BlocoDoProjeto, Estado, Projeto, Rumo } from "./contrato.ts";

export const RUMOS: readonly Rumo[] = ["north", "east", "south", "west"];
export const PASSO: Readonly<Record<Rumo, { x: number; z: number }>> = {
	north: { x: 0, z: -1 }, east: { x: 1, z: 0 }, south: { x: 0, z: 1 }, west: { x: -1, z: 0 },
};
/** Um quarto de volta no sentido do relógio, visto de cima, `vezes` vezes. */
export const virar = (r: Rumo, vezes: number): Rumo => RUMOS[(((RUMOS.indexOf(r) + vezes) % 4) + 4) % 4]!;
export const oposto = (r: Rumo): Rumo => virar(r, 2);

export function lerEstado(estado: Estado): { id: string; props: Record<string, string> } {
	const m = /^(?:minecraft:)?([a-z0-9_]+)(?:\[(.*)\])?$/.exec(estado.trim());
	if (!m) throw new Error(`estado de bloco inválido: ${estado}`);
	const props: Record<string, string> = {};
	for (const par of m[2]?.split(",") ?? []) {
		const [nome, valor] = par.split("=").map((s) => s.trim());
		if (!nome || !valor) throw new Error(`estado de bloco inválido: ${estado}`);
		props[nome] = valor;
	}
	return { id: m[1]!, props };
}

export function escreverEstado(id: string, props: Readonly<Record<string, string>> = {}): Estado {
	const pares = Object.entries(props).sort(([a], [b]) => (a < b ? -1 : 1));
	return pares.length === 0 ? id : `${id}[${pares.map(([n, v]) => `${n}=${v}`).join(",")}]`;
}

export const idDe = (estado: Estado) => lerEstado(estado).id;

/** Terra vira grama sozinha e chão arado na mão dele. A água é a do poço da plantação. */
const TERRA = /^(dirt|grass_block|farmland|coarse_dirt|rooted_dirt|podzol|mycelium|dirt_path)$/;

/** O bloco do mundo serve para o que o projeto pede? Só contam as propriedades que o projeto diz. */
export function confere(quer: Estado, tem: Estado): boolean {
	const q = lerEstado(quer);
	const t = lerEstado(tem);
	if (q.id === "dirt" && (TERRA.test(t.id) || (t.id === "water" && (t.props.level ?? "0") === "0") || (t.id.endsWith("_slab") && t.props.waterlogged === "true"))) return true;
	// Quem abre a porteira por dentro vira a frente dela.
	if (q.id.endsWith("_fence_gate") && q.id === t.id && q.props.facing && t.props.facing) return q.props.facing === t.props.facing || oposto(q.props.facing as Rumo) === t.props.facing;
	return q.id === t.id && Object.entries(q.props).every(([n, v]) => t.props[n] === v);
}

/** Como o bloco sai da mão: a tora se descasca com o machado depois de posta, e o alçapão se abre com um clique. */
export const comoSePoe = (estado: Estado): Estado => estado.replace(/^stripped_/, "").replace(/open=true/, "open=false");

/** O estado depois de girar a obra. */
export function girarEstado(estado: Estado, vezes: number): Estado {
	const v = ((vezes % 4) + 4) % 4;
	if (v === 0 || !estado.includes("[")) return estado;
	const { id, props } = lerEstado(estado);
	const novas: Record<string, string> = {};
	for (const [nome, valor] of Object.entries(props)) {
		// Cerca, vidraça e muro têm uma propriedade por lado.
		if ((RUMOS as readonly string[]).includes(nome)) novas[virar(nome as Rumo, v)] = valor;
		else if (nome === "facing" && (RUMOS as readonly string[]).includes(valor)) novas.facing = virar(valor as Rumo, v);
		else if (nome === "axis" && v % 2 === 1 && valor !== "y") novas.axis = valor === "x" ? "z" : "x";
		else if (nome === "rotation") novas.rotation = String((Number(valor) + v * 4) % 16);
		else novas[nome] = valor;
	}
	return escreverEstado(id, novas);
}

/** Gira a obra em quartos de volta no sentido do relógio, vista de cima. */
export function girar(p: Projeto, vezes: number): Projeto {
	const v = ((vezes % 4) + 4) % 4;
	if (v === 0) return p;
	const { x: X, y: Y, z: Z } = p.tamanho;
	const mover = <T extends Pos>(c: T): T => {
		if (v === 1) return { ...c, x: Z - 1 - c.z, z: c.x };
		if (v === 2) return { ...c, x: X - 1 - c.x, z: Z - 1 - c.z };
		return { ...c, x: c.z, z: X - 1 - c.x };
	};
	return {
		...p,
		tamanho: v % 2 === 1 ? { x: Z, y: Y, z: X } : p.tamanho,
		blocos: p.blocos.map((b): BlocoDoProjeto => ({ ...mover(b), estado: girarEstado(b.estado, v) })),
		vazios: p.vazios.map(mover),
		entrada: { ...mover(p.entrada), rumo: virar(p.entrada.rumo, v) },
	};
}
