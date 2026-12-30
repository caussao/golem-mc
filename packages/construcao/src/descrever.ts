import type { Projeto } from "./contrato.ts";
import { lerEstado } from "./estados.ts";

/** Uma obra desenhada bloco a bloco, em mapas de letras, para quem não vê os blocos. */
export interface EmLetras {
	tamanho: { x: number; altura: number; z: number };
	legenda: Record<string, string>;
	/** Altura do bloco mais alto de cada coluna. Uma linha por z, com um número por x. */
	alturas: string[];
	/** Cortes deitados: a altura e uma linha por z, com uma letra por x. O ponto é ar. */
	camadas: { y: number; linhas: string[] }[];
}

const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** Letras ao todo, somando as camadas: umas dez mil palavras para a IA. */
const CABE = 24_000;

export function emLetras(p: Projeto, cabe = CABE): EmLetras {
	const { x: X, y: Y, z: Z } = p.tamanho;
	const conta = new Map<string, number>();
	for (const b of p.blocos) conta.set(lerEstado(b.estado).id, (conta.get(lerEstado(b.estado).id) ?? 0) + 1);
	const ids = [...conta].sort((a, b) => b[1] - a[1]).map(([id]) => id);
	// Mais tipos do que letras: os raros dividem o "?".
	const letra = new Map(ids.map((id, i) => [id, LETRAS[i] ?? "?"]));
	const quantas = Math.max(3, Math.min(Y, Math.floor(cabe / (X * Z))));
	// Do chão para cima, espaçadas por igual quando não cabem todas.
	const ys = [...new Set(Array.from({ length: Math.min(quantas, Y) }, (_, i) => Math.round((i * (Y - 1)) / Math.max(1, Math.min(quantas, Y) - 1))))];
	const grade = new Map(ys.map((y) => [y, Array.from({ length: Z }, () => Array<string>(X).fill("."))]));
	const alto = Array.from({ length: Z }, () => Array<number>(X).fill(-1));
	for (const b of p.blocos) {
		const linha = alto[b.z];
		if (!linha || b.x < 0 || b.x >= X) continue;
		linha[b.x] = Math.max(linha[b.x]!, b.y);
		const corte = grade.get(b.y)?.[b.z];
		if (corte) corte[b.x] = letra.get(lerEstado(b.estado).id)!;
	}
	return {
		tamanho: { x: X, altura: Y, z: Z },
		legenda: Object.fromEntries(ids.slice(0, LETRAS.length).map((id) => [letra.get(id)!, id])),
		alturas: alto.map((l) => l.map((n) => (n < 0 ? "." : n)).join(" ")),
		camadas: ys.map((y) => ({ y, linhas: grade.get(y)!.map((l) => l.join("")) })),
	};
}
