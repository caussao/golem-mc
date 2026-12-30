import type { BlocoDoProjeto, Projeto } from "./contrato.ts";
import type { Planta } from "./elementos.ts";

/** Uma construção guardada em arquivo. Os elementos vão junto quando existem, para ela poder ser mudada peça a peça. */
export interface Guardada { projeto: Projeto; planta?: Planta }

/** Milhares de blocos: cada tipo é escrito uma vez, e cada bloco vira quatro números. */
export function escreverGuardada({ projeto: { blocos, vazios, ...resto }, planta }: Guardada): string {
	const tipos = [...new Set(blocos.map((b) => b.estado))];
	const numero = new Map(tipos.map((t, i) => [t, i]));
	return JSON.stringify({ ...resto, tipos, blocos: blocos.map((b) => [b.x, b.y, b.z, numero.get(b.estado)]), vazios: vazios.map((v) => [v.x, v.y, v.z]), ...(planta ? { planta } : {}) });
}

export function lerGuardada(texto: string): Guardada {
	const { tipos, blocos, vazios, planta, ...resto } = JSON.parse(texto) as Omit<Projeto, "blocos" | "vazios"> & { tipos: string[]; blocos: [number, number, number, number][]; vazios: [number, number, number][]; planta?: Planta };
	const lidos = blocos.map(([x, y, z, t]): BlocoDoProjeto => ({ x, y, z, estado: tipos[t]! }));
	if (lidos.length === 0 || lidos.some((b) => typeof b.estado !== "string")) throw new Error("o arquivo dessa construção está estragado");
	return { projeto: { ...resto, blocos: lidos, vazios: vazios.map(([x, y, z]) => ({ x, y, z })) }, ...(planta ? { planta } : {}) };
}
