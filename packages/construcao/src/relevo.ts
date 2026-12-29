import type { Pos } from "@golem/corpo";
import type { BlocoDoProjeto, Estado, Projeto } from "./contrato.ts";

/** Uma coluna do terreno. `y` é o bloco de cima do chão, sem contar árvores. `ruim`: água, lava, coisa de alguém ou fora de vista. */
export interface ColunaDoRelevo { y: number; ruim: boolean; arvore: number; agua?: true }
/** O chão visto de cima, coluna a coluna, x primeiro. */
export interface Relevo { x: number; z: number; largura: number; fundo: number; colunas: ColunaDoRelevo[] }

export function colunaEm(r: Relevo, x: number, z: number): ColunaDoRelevo | undefined {
	const c = x - r.x;
	const l = z - r.z;
	return c < 0 || l < 0 || c >= r.largura || l >= r.fundo ? undefined : r.colunas[l * r.largura + c];
}

export const mediana = (ns: readonly number[]): number => [...ns].sort((a, b) => a - b)[Math.floor(ns.length / 2)]!;

/**
 * Alturas em que se anda sem pular dois blocos: vizinhas diferem no máximo em 1. Fica no meio entre cortar os
 * morros e encher os buracos, para não sobrar trabalho de um lado só.
 */
export function suavizar(alturas: readonly number[]): number[] {
	const n = alturas.length;
	const passar = (sinal: 1 | -1) => {
		const s = [...alturas];
		const junta = (a: number, b: number) => (sinal > 0 ? Math.max(a, b - 1) : Math.min(a, b + 1));
		for (let i = 1; i < n; i++) s[i] = junta(s[i]!, s[i - 1]!);
		for (let i = n - 2; i >= 0; i--) s[i] = junta(s[i]!, s[i + 1]!);
		return s;
	};
	const cheio = passar(1);
	const cortado = passar(-1);
	// A média de duas linhas que mudam no máximo 1 por passo também muda no máximo 1, mesmo arredondada para baixo.
	return cheio.map((c, i) => Math.floor((c + cortado[i]!) / 2));
}

/** Uma célula calçada: `y` é a altura no mundo do bloco em que se pisa. */
export interface Piso { x: number; z: number; y: number; estado: Estado }

/** Quanto fica livre em cima do calçamento, e quanto se limpa onde passa um tronco. */
const LIVRE = 3;
const LIVRE_SOB_ARVORE = 7;

/** Junta piso e enfeites, em coordenadas do mundo, numa obra já no lugar. O que ficaria no ar ganha apoio embaixo. */
export function calcar(nome: string, pisos: readonly Piso[], enfeites: readonly BlocoDoProjeto[], relevo: Relevo): Required<Pick<ObraNoLugar, "projeto" | "origem" | "alicerce">> {
	if (pisos.length === 0) throw new Error(`${nome}: não há chão bom para calçar`);
	const chave = (p: Pos) => `${p.x},${p.y},${p.z}`;
	const blocos = new Map<string, BlocoDoProjeto>();
	const vazios = new Map<string, Pos>();
	const alicerce: Pos[] = [];
	for (const p of pisos) {
		blocos.set(chave(p), { x: p.x, y: p.y, z: p.z, estado: p.estado });
		const c = colunaEm(relevo, p.x, p.z);
		for (let y = p.y - 1; c && !c.ruim && y > c.y; y--) alicerce.push({ x: p.x, y, z: p.z });
		const ate = Math.max(p.y + ((c?.arvore ?? 0) >= 4 ? LIVRE_SOB_ARVORE : LIVRE), c && !c.ruim ? c.y : 0);
		for (let y = p.y + 1; y <= ate; y++) vazios.set(chave({ ...p, y }), { x: p.x, y, z: p.z });
	}
	for (const b of enfeites) {
		blocos.set(chave(b), b);
		vazios.delete(chave(b));
	}
	const todos = [...blocos.values(), ...vazios.values()];
	const menor = (e: "x" | "y" | "z") => todos.reduce((m, p) => Math.min(m, p[e]), Infinity);
	const maior = (e: "x" | "y" | "z") => todos.reduce((m, p) => Math.max(m, p[e]), -Infinity);
	const origem = { x: menor("x"), y: menor("y"), z: menor("z") };
	const daqui = <T extends Pos>(p: T): T => ({ ...p, x: p.x - origem.x, y: p.y - origem.y, z: p.z - origem.z });
	const meio = { x: (menor("x") + maior("x")) / 2, z: (menor("z") + maior("z")) / 2 };
	const livre = pisos.filter((p) => !blocos.has(chave({ ...p, y: p.y + 1 })));
	const parada = (livre.length > 0 ? livre : pisos).reduce((a, b) => (Math.hypot(b.x - meio.x, b.z - meio.z) < Math.hypot(a.x - meio.x, a.z - meio.z) ? b : a));
	const projeto: Projeto = {
		nome, estilo: "vila", tamanho: { x: maior("x") - origem.x + 1, y: maior("y") - origem.y + 1, z: maior("z") - origem.z + 1 },
		blocos: [...blocos.values()].map(daqui), vazios: [...vazios.values()].map(daqui),
		entrada: { ...daqui({ x: parada.x, y: parada.y + 1, z: parada.z }), rumo: "south" },
	};
	return { projeto, origem, alicerce: alicerce.map(daqui) };
}

interface ObraNoLugar { projeto: Projeto; origem: Pos; alicerce: Pos[] }
