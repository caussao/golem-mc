import type { Pos } from "@golem/corpo";
import type { BlocoDoProjeto, Estado, Projeto } from "./contrato.ts";

/** Uma coluna do terreno. `y` é o bloco de cima do chão, sem contar árvores. `ruim`: água, lava, coisa de alguém ou fora de vista. */
export interface ColunaDoRelevo { y: number; ruim: boolean; arvore: number; agua?: true; /** Só o que há ali é um poste de luz, e `y` é o chão dele. */ poste?: true }
/** O chão visto de cima, coluna a coluna, x primeiro. */
export interface Relevo { x: number; z: number; largura: number; fundo: number; colunas: ColunaDoRelevo[] }

export function colunaEm(r: Relevo, x: number, z: number): ColunaDoRelevo | undefined {
	const c = x - r.x;
	const l = z - r.z;
	return c < 0 || l < 0 || c >= r.largura || l >= r.fundo ? undefined : r.colunas[l * r.largura + c];
}

/** Os dois mapas em um só. O antigo manda onde os dois veem: foi por ele que se planejou, e o que já se ergueu mudou o chão. Em `nossa`, os postes de luz são da vila e podem sair. */
export function juntarRelevos(antes: Relevo, novo: Relevo, nossa?: { x: number; z: number; largura: number; fundo: number }): Relevo {
	const daVila = (c: ColunaDoRelevo | undefined, x: number, z: number) =>
		(c?.poste && nossa && x >= nossa.x && z >= nossa.z && x < nossa.x + nossa.largura && z < nossa.z + nossa.fundo ? { y: c.y, ruim: false, arvore: c.arvore } : c);
	const x = Math.min(antes.x, novo.x), z = Math.min(antes.z, novo.z);
	const largura = Math.max(antes.x + antes.largura, novo.x + novo.largura) - x, fundo = Math.max(antes.z + antes.fundo, novo.z + novo.fundo) - z;
	const colunas = Array.from({ length: largura * fundo }, (_, i): ColunaDoRelevo => {
		const [cx, cz] = [x + i % largura, z + Math.floor(i / largura)];
		const a = colunaEm(antes, cx, cz);
		return a && !a.ruim ? a : daVila(colunaEm(novo, cx, cz), cx, cz) ?? a ?? { y: 0, ruim: true, arvore: 0 };
	});
	return { x, z, largura, fundo, colunas };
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

/** Uma célula calçada: `y` é a altura no mundo do bloco em que se pisa. Sem `estado`, serve qualquer chão firme. */
export interface Piso { x: number; z: number; y: number; estado?: Estado }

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
		if (p.estado === undefined) alicerce.push({ x: p.x, y: p.y, z: p.z });
		else blocos.set(chave(p), { x: p.x, y: p.y, z: p.z, estado: p.estado });
		const c = colunaEm(relevo, p.x, p.z);
		for (let y = p.y - 1; c && !c.ruim && y > c.y; y--) alicerce.push({ x: p.x, y, z: p.z });
		const ate = Math.max(p.y, c && !c.ruim ? c.y : p.y) + ((c?.arvore ?? 0) >= 4 ? LIVRE_SOB_ARVORE : 0);
		for (let y = p.y + 1; y <= Math.max(ate, p.y + LIVRE); y++) vazios.set(chave({ ...p, y }), { x: p.x, y, z: p.z });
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

/** Em volta da parte plana, o terreno vira degraus de um bloco até encontrar o que havia, em no máximo tantos passos. */
const RAMPA = 6;
/** Quanto pesa cada bloco de enchimento que não sai do próprio lugar. */
const FORA = 3;

export interface Plano extends ObraNoLugar {
	/** A altura do chão plano. */
	y: number;
	/** Blocos a tirar e a pôr. */
	corte: number;
	aterro: number;
	/** Colunas que ficam como estão: água, lava, construção ou fora de vista. */
	ficam: number;
}

/**
 * Deixa a área toda numa altura só: a que dá menos trabalho. `solo` é o que se põe na superfície; sem ele, terra
 * de pedra, vale o que houver embaixo. Em volta, degraus de um bloco, para dar para subir e descer andando.
 */
export function aplainar(nome: string, area: { x: number; z: number; largura: number; fundo: number }, relevo: Relevo, solo?: Estado): Plano {
	const dentro: { x: number; z: number; c: ColunaDoRelevo }[] = [];
	let ficam = 0;
	for (let z = area.z; z < area.z + area.fundo; z++) for (let x = area.x; x < area.x + area.largura; x++) {
		const c = colunaEm(relevo, x, z);
		if (c && !c.ruim) dentro.push({ x, z, c });
		else ficam++;
	}
	if (dentro.length === 0) throw new Error(`${nome}: não há chão bom ali`);
	const volta: { x: number; z: number; c: ColunaDoRelevo; d: number }[] = [];
	for (let z = area.z - RAMPA; z < area.z + area.fundo + RAMPA; z++) for (let x = area.x - RAMPA; x < area.x + area.largura + RAMPA; x++) {
		const d = Math.max(area.x - x, x - area.x - area.largura + 1, area.z - z, z - area.z - area.fundo + 1);
		const c = d > 0 ? colunaEm(relevo, x, z) : undefined;
		if (c && !c.ruim) volta.push({ x, z, c, d });
	}
	/** Como o chão ficaria com a área nesta altura. */
	const aplainado = (y: number) => {
		const pisos: Piso[] = [];
		let [corte, aterro] = [0, 0];
		const por = (x: number, z: number, c: ColunaDoRelevo, altura: number) => {
			corte += Math.max(0, c.y - altura);
			aterro += Math.max(0, altura - c.y);
			pisos.push({ x, z, y: altura, ...(solo ? { estado: solo } : {}) });
		};
		for (const { x, z, c } of dentro) por(x, z, c, y);
		for (const { x, z, c, d } of volta) if (Math.abs(c.y - y) > d) por(x, z, c, c.y > y ? y + d : y - d);
		return { y, pisos, corte, aterro };
	};
	// O que se tira enche os buracos. O que faltar precisa ser cavado em outro lugar e trazido, e isso custa bem mais.
	const trabalho = (a: { corte: number; aterro: number }) => a.corte + a.aterro + FORA * Math.max(0, a.aterro - a.corte);
	const meio = mediana(dentro.map((d) => d.c.y));
	const { y, pisos, corte, aterro } = Array.from({ length: 2 * RAMPA + 1 }, (_, i) => aplainado(meio + i - RAMPA))
		.reduce((a, b) => (trabalho(b) < trabalho(a) || (trabalho(b) === trabalho(a) && Math.abs(b.y - meio) < Math.abs(a.y - meio)) ? b : a));
	return { ...calcar(nome, pisos, [], relevo), y, corte, aterro, ficam };
}

interface ObraNoLugar { projeto: Projeto; origem: Pos; alicerce: Pos[] }
