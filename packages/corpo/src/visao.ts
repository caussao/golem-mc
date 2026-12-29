import type { Bloco, Pos } from "./corpo.ts";

/** A ponte aceita até 200 posições por chamada. As que vão juntas esperam o mesmo quadro do jogo. */
const POR_CHAMADA = 200;
const CHAMADAS_JUNTAS = 5;
/** Quantos blocos de água e de folhas ainda deixam ver o que há do outro lado. */
const AGUA_CLARA = 10;
const FOLHAS_RALAS = 3;

const chave = (p: Pos) => `${p.x},${p.y},${p.z}`;

/** Os blocos por onde passa a reta entre dois pontos, na ordem, com o do começo e o do fim. */
export function celulasNoCaminho(de: Pos, ate: Pos): Pos[] {
	const eixos = ["x", "y", "z"] as const;
	const c = { x: Math.floor(de.x), y: Math.floor(de.y), z: Math.floor(de.z) };
	const passo = { x: 0, y: 0, z: 0 };
	/** Em que fração da reta ela cruza para o próximo bloco, em cada eixo. */
	const cruza = { x: Infinity, y: Infinity, z: Infinity };
	const cada = { x: Infinity, y: Infinity, z: Infinity };
	let faltam = 0;
	for (const e of eixos) {
		const d = ate[e] - de[e];
		faltam += Math.abs(Math.floor(ate[e]) - c[e]);
		if (d === 0) continue;
		passo[e] = Math.sign(d);
		cada[e] = 1 / Math.abs(d);
		cruza[e] = (d > 0 ? c[e] + 1 - de[e] : de[e] - c[e]) * cada[e];
	}
	const saida: Pos[] = [{ ...c }];
	for (; faltam > 0; faltam--) {
		const e = cruza.x < cruza.y ? (cruza.x < cruza.z ? "x" : "z") : cruza.y < cruza.z ? "y" : "z";
		c[e] += passo[e];
		cruza[e] += cada[e];
		saida.push({ ...c });
	}
	return saida;
}

/** Os pontos de um bloco que dá para mirar daqui: só as faces viradas para os olhos. De perto, também os cantos delas. */
export function pontosDoBloco(olhos: Pos, b: Pos): Pos[] {
	const perto = Math.hypot(b.x + 0.5 - olhos.x, b.y + 0.5 - olhos.y, b.z + 0.5 - olhos.z) < 8;
	const saida: Pos[] = [];
	for (const e of ["x", "y", "z"] as const) {
		const lado = olhos[e] < b[e] ? b[e] - 0.01 : olhos[e] > b[e] + 1 ? b[e] + 1.01 : undefined;
		if (lado === undefined) continue;
		for (const d of perto ? [0.5, 0.1, 0.9] : [0.5]) saida.push({ x: b.x + d, y: b.y + d, z: b.z + d, [e]: lado });
	}
	// Com a cabeça dentro do bloco, ele é visto de qualquer jeito.
	return saida.length > 0 ? saida : [olhos];
}

type Passagem = "livre" | "agua" | "folhas" | "fechado";
export function passagem(b: Bloco): Passagem {
	if (!b.carregado) return "fechado";
	if (b.ar) return "livre";
	if (/^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(b.id)) return "agua";
	if (b.id.endsWith("_leaves")) return "folhas";
	if (/^(lava|powder_snow|tinted_glass)$/.test(b.id)) return "fechado";
	return b.altura <= 0.2 || /glass|_bars$|fence|chain$|ladder$|cobweb|lantern$/.test(b.id) ? "livre" : "fechado";
}

export interface Orcamento {
	/** Posições lidas, no máximo. */
	posicoes: number;
	/** Depois disto, o que ainda não foi decidido conta como não visto. */
	ms: number;
}

interface Raio { alvo: number; ponto: Pos; celulas: Pos[]; em: number; agua: number; folhas: number }

/**
 * Para cada alvo, o ponto dele que se enxerga dos olhos, ou `undefined`. Os raios andam juntos, um pedaço por
 * vez: quem bate numa parede logo não gasta leitura, e o que está perto dos olhos é lido uma vez só. Os
 * primeiros da lista têm preferência; sem orçamento, a resposta é "não viu", nunca um palpite.
 */
export async function enxergar(ler: (ps: readonly Pos[]) => Promise<Bloco[]>, olhos: Pos, alvos: readonly (readonly Pos[])[], o: Orcamento): Promise<(Pos | undefined)[]> {
	const vistos: (Pos | undefined)[] = alvos.map(() => undefined);
	const lidos = new Map<string, Passagem>();
	const fim = Date.now() + o.ms;
	let resta = o.posicoes;
	let raios: Raio[] = alvos.flatMap((pontos, alvo) => pontos.map((ponto) => ({ alvo, ponto, celulas: celulasNoCaminho(olhos, ponto), em: 1, agua: 0, folhas: 0 })));
	/** Anda enquanto souber o que há adiante. Devolve `false` quando o raio acabou, vendo ou não. */
	const andar = (r: Raio): boolean => {
		for (; r.em < r.celulas.length; r.em++) {
			const p = lidos.get(chave(r.celulas[r.em]!));
			if (p === undefined) return true;
			if (p === "fechado" || (p === "agua" && ++r.agua > AGUA_CLARA) || (p === "folhas" && ++r.folhas > FOLHAS_RALAS)) return false;
		}
		vistos[r.alvo] ??= r.ponto;
		return false;
	};
	for (let trecho = 8; ; trecho = Math.min(48, trecho * 2)) {
		raios = raios.filter((r) => vistos[r.alvo] === undefined && andar(r));
		if (raios.length === 0 || resta <= 0 || Date.now() >= fim) return vistos;
		const pedir = new Map<string, Pos>();
		const cabem = Math.min(resta, POR_CHAMADA * CHAMADAS_JUNTAS);
		for (const r of raios) {
			for (const c of r.celulas.slice(r.em, r.em + trecho)) if (pedir.size < cabem && !lidos.has(chave(c))) pedir.set(chave(c), c);
			if (pedir.size >= cabem) break;
		}
		const lista = [...pedir.values()];
		resta -= lista.length;
		const partes = Array.from({ length: Math.ceil(lista.length / POR_CHAMADA) }, (_, i) => lista.slice(i * POR_CHAMADA, (i + 1) * POR_CHAMADA));
		const blocos = (await Promise.all(partes.map(ler))).flat();
		lista.forEach((p, i) => lidos.set(chave(p), blocos[i] ? passagem(blocos[i]) : "fechado"));
	}
}
