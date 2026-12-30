import type { Projeto, Rumo } from "./contrato.ts";
import type { Pos } from "@golem/corpo";
import { escreverEstado, lerEstado, PASSO, virar } from "./estados.ts";

/** Um lugar do estoque. Do baú duplo só se fala por uma das metades, sempre a mesma: contar as duas dobraria o que há dentro. */
export interface LugarDeBau extends Pos {
	/** Onde fica a outra metade, se ele é duplo ou se ali cabe um duplo. */
	outra?: Pos;
	/** Para onde ele abre. Só dois virados para o mesmo lado se juntam. */
	frente?: Rumo;
	/** Dentro do armazém: é para lá que o estoque inteiro se muda. */
	armazem?: true;
}

const QUE_JUNTA = /^(?:minecraft:)?(?:trapped_|(?:\w+_)?copper_)?chest\[/;
const vizinha = (p: Pos, rumo: Rumo): Pos => ({ x: p.x + PASSO[rumo].x, y: p.y, z: p.z + PASSO[rumo].z });

/** A outra metade deste baú, pelo que o próprio bloco diz. `undefined`: é simples, ou nem é baú. */
export function outraMetade(p: Pos, estado: string): Pos | undefined {
	if (!QUE_JUNTA.test(estado)) return undefined;
	const { facing, type } = lerEstado(estado).props;
	if (!facing || (type !== "left" && type !== "right")) return undefined;
	return vizinha(p, virar(facing as Rumo, type === "left" ? 1 : -1));
}
/** Das duas metades, a que vale pelo baú inteiro: a mais a oeste, ou a mais ao norte. */
export const metadePrincipal = (a: Pos, b: Pos): Pos => { const { x, y, z } = a.x < b.x || a.z < b.z ? a : b; return { x, y, z }; };
/** Como fica o baú em `p` depois de se juntar ao que está em `outra`. */
export const estadoDaMetade = (p: Pos, outra: Pos, frente: Rumo): string => {
	const depois = vizinha(p, virar(frente, 1));
	return escreverEstado("chest", { facing: frente, type: depois.x === outra.x && depois.z === outra.z ? "left" : "right" });
};

/** O mesmo lugar, contado de outra origem. */
export const deslocarBau = (b: LugarDeBau, o: Pos): LugarDeBau => {
	const soma = (p: Pos): Pos => ({ x: o.x + p.x, y: o.y + p.y, z: o.z + p.z });
	return { ...b, ...soma(b), ...(b.outra ? { outra: soma(b.outra) } : {}) };
};

/** Onde se guardam coisas numa obra, no projeto. Dois baús que se juntam são um só. O barril de enfeite, em pé lá fora, não conta. */
export function bausDoProjeto(p: Pick<Projeto, "blocos">): LugarDeBau[] {
	const baus = p.blocos.map((b) => ({ ...b, ...lerEstado(b.estado) })).filter((b) => b.id === "chest" || (b.id === "barrel" && b.props.facing !== "up"))
		.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
	const nome = (q: Pos) => `${q.x},${q.y},${q.z}`;
	const em = new Map(baus.map((b) => [nome(b), b]));
	const feitos = new Set<string>();
	const r: LugarDeBau[] = [];
	for (const b of baus) {
		if (feitos.has(nome(b))) continue;
		const { x, y, z, id, props } = b;
		const frente = props.facing as Rumo | undefined;
		// Os projetos de antes não dizem qual metade é cada uma: vale o vizinho seguinte, virado para o mesmo lado.
		const la = id !== "chest" || !frente || props.type === "single" ? undefined : props.type ? outraMetade(b, b.estado) : { x: x + Math.abs(PASSO[frente].z), y, z: z + Math.abs(PASSO[frente].x) };
		const outra = la && em.get(nome(la));
		if (!la || outra?.id !== "chest" || outra.props.facing !== frente || (outra.props.type === undefined) !== (props.type === undefined) || feitos.has(nome(la))) {
			r.push({ x, y, z });
			continue;
		}
		feitos.add(nome(la));
		r.push({ x, y, z, outra: { x: la.x, y: la.y, z: la.z }, frente: frente! });
	}
	return r;
}
