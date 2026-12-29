import { type ColunaDoRelevo, colunaEm, girar, type Obra, type Projeto, type Relevo } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { MARGEM } from "./canteiro.ts";
import { type Contexto, Falha, noPlano, texto } from "./contexto.ts";
import { alturaEm, DE_ALGUEM } from "./mover.ts";
import { protegidas } from "./protegidas.ts";

const RAIO = 22;
const ACIMA = 12;
const ABAIXO = 10;
/** Nível do mar. O topo de um pedaço de mapa nesta altura costuma ser água. */
const MAR = 62;
const VEGETAL = /_log$|_wood$|_leaves$|_stem$|mushroom_block$|^bee_nest$|^(bamboo|sugar_cane|vine|cocoa|snow)$/;

export type Coluna = ColunaDoRelevo;
export type Mapa = Relevo;
export type Terreno = Required<Pick<Obra, "projeto" | "origem" | "alicerce" | "chao">>;

export function lerColuna(blocos: readonly Bloco[]): Coluna {
	let arvore = 0;
	// De cima para baixo. Se já começa dentro do morro, o topo dele fica fora do que foi lido.
	const [topo] = blocos;
	if (topo?.carregado && !topo.ar && topo.altura > 0.2 && !VEGETAL.test(topo.id)) return { y: topo.y + 64, ruim: true, arvore };
	for (const b of blocos) {
		if (!b.carregado) return { y: b.y, ruim: true, arvore };
		if (/^(water|lava)$/.test(b.id) || b.id.endsWith("ice")) return { y: b.y, ruim: true, arvore };
		if (VEGETAL.test(b.id)) {
			arvore++;
			continue;
		}
		if (b.ar || b.altura <= 0.2) continue;
		return { y: b.y, ruim: DE_ALGUEM.test(b.id) || b.dureza < 0 || b.altura > 1, arvore };
	}
	return { y: blocos.at(-1)?.y ?? 0, ruim: true, arvore };
}

/** Escolhe a posição e a rotação que dão menos trabalho, com a frente para quem pediu. `undefined`: não cabe em lugar nenhum. */
export function escolher(mapa: Mapa, projeto: Projeto, perto: Pos, proibido: (x: number, z: number) => boolean = () => false): Terreno | undefined {
	const em = (x: number, z: number) => colunaEm(mapa, x, z);
	let melhor: { custo: number; projeto: Projeto; origem: Pos } | undefined;
	for (let v = 0; v < 4; v++) {
		const p = v === 0 ? projeto : girar(projeto, v);
		const { x: X, z: Z } = p.tamanho;
		const pisos = new Set(p.blocos.filter((b) => b.y <= 1).map((b) => b.z * X + b.x));
		for (let oz = mapa.z + 1; oz + Z < mapa.z + mapa.fundo; oz++) for (let ox = mapa.x + 1; ox + X < mapa.x + mapa.largura; ox++) {
			const alturas: number[] = [];
			let custo = 0;
			let serve = true;
			for (let z = -1; z <= Z && serve; z++) for (let x = -1; x <= X; x++) {
				const c = em(ox + x, oz + z);
				if (!c || c.ruim || proibido(ox + x, oz + z)) {
					serve = false;
					break;
				}
				custo += c.arvore * 0.7;
				if (pisos.has(z * X + x) && x >= 0 && x < X) alturas.push(c.y);
			}
			if (!serve) continue;
			alturas.sort((a, b) => a - b);
			const base = alturas[Math.floor(alturas.length / 2)]!;
			if (alturas.at(-1)! - base > 5 || base - alturas[0]! > 3) continue;
			for (const y of alturas) custo += y > base ? (y - base) * 1.2 : (base - y) * 1.5;
			// Barranco encostado na parede tapa as janelas e dificulta andar em volta.
			for (let z = -1; z <= Z; z++) for (let x = -1; x <= X; x++) if (x < 0 || z < 0 || x === X || z === Z) custo += Math.max(0, em(ox + x, oz + z)!.y - base) * 0.6;
			const porta = { x: ox + p.entrada.x, z: oz + p.entrada.z };
			const frente = em(porta.x, porta.z);
			if (!frente || frente.ruim || Math.abs(frente.y - base) > 1) continue;
			custo += Math.abs(frente.y - base) * 4;
			// Nem em cima de quem pediu nem longe: uns 3 a 10 blocos.
			const dx = Math.max(ox - perto.x, 0, perto.x - ox - X);
			const dz = Math.max(oz - perto.z, 0, perto.z - oz - Z);
			const d = Math.hypot(dx, dz);
			custo += d < 2 ? 25 : Math.max(0, d - 8) * 0.8;
			custo += Math.hypot(porta.x + 0.5 - perto.x, porta.z + 0.5 - perto.z) * 0.4;
			if (!melhor || custo < melhor.custo) melhor = { custo, projeto: p, origem: { x: ox, y: base, z: oz } };
		}
	}
	if (!melhor) return undefined;
	const { projeto: p, origem } = melhor;
	const alicerce: Pos[] = [];
	for (const b of p.blocos) if (b.y === 0) for (let y = origem.y - 1; y > em(origem.x + b.x, origem.z + b.z)!.y; y--) alicerce.push({ x: b.x, y: y - origem.y, z: b.z });
	const chao = { x: origem.x - MARGEM, z: origem.z - MARGEM, largura: p.tamanho.x + 2 * MARGEM, alturas: [] as number[] };
	for (let z = 0; z < p.tamanho.z + 2 * MARGEM; z++) for (let x = 0; x < chao.largura; x++) chao.alturas.push(em(chao.x + x, chao.z + z)?.y ?? origem.y + 64);
	return { projeto: p, origem, alicerce, chao };
}

/** O chão em volta de `c`, coluna a coluna. */
export async function lerRelevo(ctx: Contexto, c: Pos, raio: number): Promise<Relevo> {
	const mapa: Relevo = { x: c.x - raio, z: c.z - raio, largura: raio * 2 + 1, fundo: raio * 2 + 1, colunas: [] };
	const altura = ACIMA + ABAIXO + 1;
	let fila: Pos[] = [];
	const lidos: Bloco[] = [];
	const ler = async () => {
		lidos.push(...await ctx.corpo.blocos(fila));
		fila = [];
		await ctx.respirar(0);
	};
	for (let z = 0; z < mapa.fundo; z++) for (let x = 0; x < mapa.largura; x++) {
		for (let y = ACIMA; y >= -ABAIXO; y--) {
			fila.push({ x: mapa.x + x, y: c.y + y, z: mapa.z + z });
			if (fila.length === 500) await ler();
		}
	}
	await ler();
	for (let i = 0; i < lidos.length; i += altura) mapa.colunas.push(lerColuna(lidos.slice(i, i + altura)));
	return mapa;
}

/** Os lugares já vistos que parecem mais planos em volta de `c`, os melhores primeiro e longe uns dos outros. */
export function lugaresPlanos(dimensao: string, c: Pos, ate = 110, quantos = 6): Pos[] {
	const [cx, cz, n] = [Math.floor(c.x / 16), Math.floor(c.z / 16), Math.ceil(ate / 16)];
	const lugares: { p: Pos; nota: number }[] = [];
	for (let dx = -n; dx <= n; dx++) for (let dz = -n; dz <= n; dz++) {
		const em = (a: number, b: number) => alturaEm(dimensao, { x: (cx + dx + a) * 16, z: (cz + dz + b) * 16 });
		const y = em(0, 0);
		if (y === undefined || y <= MAR) continue;
		const p = { x: (cx + dx) * 16 + 8, y, z: (cz + dz) * 16 + 8 };
		const longe = noPlano(p, c);
		const vizinhos = [em(1, 0), em(-1, 0), em(0, 1), em(0, -1)];
		if (longe > ate || vizinhos.some((v) => v === undefined)) continue;
		const desnivel = Math.max(...vizinhos.map((v) => Math.abs(v! - y)));
		if (desnivel <= 8) lugares.push({ p, nota: desnivel * 12 + longe });
	}
	const saida: Pos[] = [];
	for (const { p } of lugares.sort((a, b) => a.nota - b.nota)) if (saida.length < quantos && saida.every((s) => noPlano(s, p) >= 32)) saida.push(p);
	return saida;
}

/** Acha onde a obra cabe perto de `perto`, já com a frente virada para lá. Lança `Falha` se não houver lugar. */
export async function escolherTerreno(ctx: Contexto, projeto: Projeto, perto: Pos): Promise<Terreno> {
	const { dimensao } = await ctx.corpo.estado();
	const raio = RAIO + Math.ceil(Math.max(projeto.tamanho.x, projeto.tamanho.z) / 2);
	// A base dele fica debaixo da terra: a obra vai na superfície, em cima dela.
	const topo = alturaEm(dimensao, perto);
	const y = topo !== undefined && perto.y < topo - 6 ? topo : perto.y;
	const mapa = await lerRelevo(ctx, { x: Math.floor(perto.x), y: Math.floor(y), z: Math.floor(perto.z) }, raio);
	const outras = protegidas(ctx, dimensao);
	const terreno = escolher(mapa, projeto, perto, (x, z) => outras.some((o) => x >= o.min.x - 3 && x <= o.max.x + 3 && z >= o.min.z - 3 && z <= o.max.z + 3));
	if (!terreno) throw new Falha(`não achei perto de ${texto(perto)} um terreno seco e plano para ${projeto.tamanho.x}×${projeto.tamanho.z} blocos`);
	ctx.registrar(`terreno para ${projeto.nome} em ${texto(terreno.origem)}`);
	return terreno;
}
