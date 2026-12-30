import type { BlocoDoProjeto } from "./contrato.ts";

/** Quantos blocos de fundo o telheiro cobre, contando a cerca de trás. */
const TELHEIRO = 3;

/**
 * O que faz o cercado combinar com a vila: esteios de tora, um pórtico na porteira e um telheiro no fundo, com luz embaixo.
 * Nada fica no chão de dentro: de cima de um bloco encostado na cerca, o bicho pula para fora.
 */
export function enfeitesDoCurral(X: number, Z: number, porta: number, madeira: string): BlocoDoProjeto[] {
	const tora = `${madeira}_log[axis=y]`, laje = (type: "top" | "bottom") => `${madeira}_slab[type=${type}]`;
	const esteio = (x: number, z: number, alto: number): BlocoDoProjeto[] => Array.from({ length: alto }, (_, i) => ({ x, y: i + 1, z, estado: tora }));
	const fundo = Z - 1, meio = X >> 1;
	const blocos = [
		...[0, X - 1].flatMap((x) => [...esteio(x, 0, 2), { x, y: 3, z: 0, estado: "torch" }]),
		...[porta - 1, porta + 1].flatMap((x) => esteio(x, 0, 2)),
		...[porta - 1, porta, porta + 1].map((x) => ({ x, y: 3, z: 0, estado: `${madeira}_log[axis=x]` })),
		{ x: porta, y: 4, z: 0, estado: "torch" },
		...[0, meio, X - 1].flatMap((x) => esteio(x, fundo, 3)),
		{ x: meio, y: 2, z: fundo - 1, estado: "wall_torch[facing=north]" },
	];
	// A fila de trás em cima dos esteios, as outras meio bloco abaixo. As duas de dentro são iguais: ao lado de uma laje
	// de cima o jogo não deixa pôr uma de baixo.
	for (let x = 0; x < X; x++) blocos.push({ x, y: 4, z: fundo, estado: laje("bottom") }, ...Array.from({ length: TELHEIRO - 1 }, (_, i) => ({ x, y: 3, z: fundo - 1 - i, estado: laje("top") })));
	return blocos;
}
