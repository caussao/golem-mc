import type { Pos } from "@golem/corpo";
import type { Projeto } from "./contrato.ts";

/** Até onde se cava em volta da casa: o mesmo que a margem do canteiro. */
const ATE = 4;
/** Livre e na altura do piso, encostado nas paredes. */
const CORREDOR = 2;
/** Mais terra do que isto não vale os degraus: abre só o corredor. */
const MUITA_TERRA = 500;
/** Acima do piso até onde o canteiro enxerga, além da altura da casa. */
const ACIMA = 4;

/** De `d` blocos da parede, quanto o chão pode passar do piso. Do melhor jeito ao mais barato. */
const JEITOS: readonly ((d: number) => number)[] = [
	(d) => Math.max(0, d - CORREDOR),
	(d) => (d <= CORREDOR ? 0 : Infinity),
	(d) => (d <= 1 ? 0 : Infinity),
];

/**
 * A terra a tirar em volta de uma casa, em coordenadas do projeto: um corredor na altura do piso, colado nas paredes,
 * e degraus até o terreno. `alturaDoChao` dá o topo do chão no mundo, ou `undefined` onde não se mexe.
 */
export function terraEmVolta(projeto: Projeto, origem: Pos, alturaDoChao: (x: number, z: number) => number | undefined): Pos[] {
	const { x: X, y: Y, z: Z } = projeto.tamanho;
	const chave = (x: number, z: number) => (z + ATE) * (X + 2 * ATE) + x + ATE;
	// O beiral fica no alto: embaixo dele também é volta da casa.
	const casa = projeto.blocos.filter((b) => b.y <= 2);
	const longe = new Map<number, number>();
	for (const b of casa) for (let dz = -ATE; dz <= ATE; dz++) for (let dx = -ATE; dx <= ATE; dx++) {
		const [x, z] = [b.x + dx, b.z + dz];
		if (x < -ATE || z < -ATE || x >= X + ATE || z >= Z + ATE) continue;
		const d = Math.max(Math.abs(dx), Math.abs(dz));
		const k = chave(x, z);
		if (d < (longe.get(k) ?? Infinity)) longe.set(k, d);
	}
	const colunas: { x: number; z: number; d: number; alto: number }[] = [];
	for (let z = -ATE; z < Z + ATE; z++) for (let x = -ATE; x < X + ATE; x++) {
		const d = longe.get(chave(x, z));
		const y = d ? alturaDoChao(origem.x + x, origem.z + z) : undefined;
		if (d && y !== undefined && y > origem.y && y - origem.y < Y + ACIMA) colunas.push({ x, z, d, alto: y - origem.y });
	}
	const quanto = (fica: (d: number) => number) => colunas.reduce((s, c) => s + Math.max(0, c.alto - fica(c.d)), 0);
	const jeito = JEITOS.find((j) => quanto(j) <= MUITA_TERRA) ?? JEITOS.at(-1)!;
	const doProjeto = new Set([...projeto.blocos, ...projeto.vazios].map((p) => `${p.x},${p.y},${p.z}`));
	return colunas.flatMap(({ x, z, d, alto }) => {
		const saida: Pos[] = [];
		for (let y = alto; y > jeito(d); y--) if (!doProjeto.has(`${x},${y},${z}`)) saida.push({ x, y, z });
		return saida;
	});
}
