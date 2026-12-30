import type { Bloco, Estado, Pos } from "@golem/corpo";
import { centro, chave, type Contexto, esperarAte, mais, Morreu, noPlano, olhos, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { DE_ALGUEM } from "./mover.ts";
import { eTochaDePe } from "./tochas.ts";

/** De 300: com isto, faltam 6 segundos para começar a se afogar. */
const POUCO_AR = 120;
/** Com um teto em cima, a saída pode estar longe ou ter de ser aberta: ele vai antes. */
const POUCO_AR_COM_TETO = 200;
const MOLHA = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;
const LADOS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as const;

const molhado = (b: Bloco | undefined) => b !== undefined && (MOLHA.test(b.id) || b.estado.includes("waterlogged=true"));
const passa = (b: Bloco | undefined): boolean => b !== undefined && b.carregado && b.altura === 0 && b.id !== "lava";
const celula = (p: Pos): Pos => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });

/** Onde estão os olhos. Encostado em um teto ele fica deitado, nadando: os olhos descem de 1,62 para 0,4 acima dos pés. */
function olhar(e: Estado, ver: (p: Pos) => Bloco | undefined): Pos {
	const emPe = [0.01, 0.9, 1.79].every((h) => passa(ver(celula({ ...e, y: e.y + h }))));
	return emPe ? olhos(e) : { x: e.x, y: e.y + 0.4, z: e.z };
}
const lista = (blocos: readonly Bloco[]) => {
	const m = new Map(blocos.map((b) => [chave(b), b]));
	return (p: Pos) => m.get(chave(p));
};

export async function cabecaNaAgua(ctx: Pick<Contexto, "corpo">): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const ver = lista(await ctx.corpo.blocos([0, 1, 2].map((y) => mais(celula(e), 0, y, 0))));
	return molhado(ver(olhar(e, ver)));
}

export async function faltaAr(ctx: Pick<Contexto, "corpo">, agora?: Estado): Promise<boolean> {
	const e = agora ?? await ctx.corpo.estado();
	if (!e.naAgua || e.ar >= POUCO_AR_COM_TETO) return false;
	if (e.ar < POUCO_AR) return true;
	const coluna = await ctx.corpo.blocos(Array.from({ length: 14 }, (_, i) => mais(celula(e), 0, i, 0)));
	const { y } = celula(olhar(e, lista(coluna)));
	const fim = coluna.find((b) => b.y >= y && !molhado(b));
	return fim !== undefined && !passa(fim);
}

const NO_MEIO = 0.15;
const RAIO = 5;
const ACIMA = 11;
const ABAIXO = 3;
/** Em passos de nado: abrir uma pedra debaixo d'água leva uns 3 segundos. */
const CUSTO_DE_CAVAR = 7;

export interface RotaDoAr { celulas: Pos[]; cavar?: Pos }

/**
 * Por onde a cabeça chega ao ar mais depressa: nadando até ele ou abrindo o teto. A água não sobe, então o
 * bloco tirado do teto vira uma bolha, desde que não haja água ao lado dele.
 */
export function rotaDoAr(ver: (p: Pos) => Bloco | undefined, de: Pos): RotaDoAr | undefined {
	const veio = new Map<string, Pos | undefined>([[chave(de), undefined]]);
	const passos = new Map([[chave(de), 0]]);
	const ate = (p: Pos): Pos[] => {
		const r: Pos[] = [];
		for (let c: Pos | undefined = p; c; c = veio.get(chave(c))) r.unshift(c);
		return r;
	};
	let teto: { em: Pos; cavar: Pos; custo: number; seco: boolean } | undefined;
	const fila = [de];
	for (let i = 0; i < fila.length; i++) {
		const c = fila[i]!;
		const n = passos.get(chave(c))!;
		if (teto?.seco && n >= teto.custo) break;
		// No alto do que ele enxerga ainda há água: a superfície fica por ali.
		if (passa(ver(c)) && (!molhado(ver(c)) || c.y - de.y >= ACIMA - 1)) return { celulas: ate(c) };
		const acima = mais(c, 0, 1, 0);
		const b = ver(acima);
		if (temBloco(b) && b!.dureza >= 0 && b!.dureza <= 5 && !DE_ALGUEM.test(b!.id)) {
			const vizinhos = [...LADOS.map(([x, y, z]) => ver(mais(acima, x, y, z))), ver(mais(acima, 0, 1, 0))];
			const seco = !vizinhos.some(molhado);
			const custo = n + CUSTO_DE_CAVAR + (seco ? 0 : 20);
			if (!vizinhos.some((v) => v?.id === "lava") && (!teto || custo < teto.custo)) teto = { em: c, cavar: acima, custo, seco };
		}
		for (const [x, y, z] of [[0, 1, 0], ...LADOS, [0, -1, 0]] as const) {
			const p = mais(c, x, y, z);
			// O corpo vai junto: embaixo da cabeça também precisa caber.
			if (veio.has(chave(p)) || !passa(ver(p)) || !passa(ver(mais(p, 0, -1, 0)))) continue;
			veio.set(chave(p), c);
			passos.set(chave(p), n + 1);
			fila.push(p);
		}
	}
	return teto && { celulas: ate(teto.em), cavar: teto.cavar };
}

/** Segue as células com a cabeça. `false`: travou, ou já está respirando e não precisa chegar ao fim. */
async function nadar(ctx: Contexto, celulas: readonly Pos[], ver: (p: Pos) => Bloco | undefined): Promise<boolean> {
	const { corpo } = ctx;
	const { ar } = await corpo.estado();
	let respirou = false;
	for (const c of celulas) {
		const meio = centro(c);
		const chegou = await esperarAte(ctx, 1_500, async () => {
			const e = await corpo.estado();
			if (e.vida <= 0) throw new Morreu("morri afogado");
			respirou = e.ar > ar || !e.naAgua;
			const o = olhar(e, ver);
			const lado = noPlano(o, meio);
			const dy = meio.y - o.y;
			if (respirou || (lado < 0.35 && Math.abs(dy) < 0.6)) return true;
			// Para subir por um buraco de um bloco, só bem no meio: o corpo tem 0,6 de largura.
			const torto = lado > (dy > 0.3 ? NO_MEIO : 0.25);
			if (torto) await corpo.olhar({ x: meio.x, y: o.y, z: meio.z });
			await corpo.teclas({ frente: torto, pular: dy > -0.2, agachar: dy < -0.5 });
			return false;
		});
		if (respirou || !chegou) return false;
	}
	return true;
}

async function verEmVolta(ctx: Contexto, e: Estado): Promise<(p: Pos) => Bloco | undefined> {
	const de = mais(celula(e), 0, 1, 0);
	const celulas: Pos[] = [];
	for (let x = -RAIO; x <= RAIO; x++) for (let z = -RAIO; z <= RAIO; z++) for (let y = -ABAIXO; y <= ACIMA; y++) celulas.push(mais(de, x, y, z));
	return lista((await Promise.all(Array.from({ length: Math.ceil(celulas.length / 500) }, (_, i) => ctx.corpo.blocos(celulas.slice(i * 500, (i + 1) * 500))))).flat());
}

/** Volta a respirar: sobe, nada até o ar mais próximo ou abre uma bolha no teto. `false`: não conseguiu a tempo. */
export async function tomarFolego(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	await corpo.parar();
	let ar = -1;
	try {
		for (const fim = Date.now() + 30_000; Date.now() < fim;) {
			const e = await corpo.estado();
			if (e.vida <= 0) throw new Morreu("morri afogado");
			if (!e.naAgua || e.ar >= 280) return true;
			const respirando = e.ar > ar && ar >= 0;
			ar = e.ar;
			if (respirando) {
				await corpo.teclas({ pular: true });
				await ctx.respirar(200);
				continue;
			}
			const ver = await verEmVolta(ctx, e);
			const rota = rotaDoAr(ver, celula(olhar(e, ver)));
			if (!rota) {
				await corpo.teclas({ pular: true });
				await ctx.respirar(500);
				continue;
			}
			const chegou = await nadar(ctx, rota.celulas, ver);
			if (!chegou || !rota.cavar) {
				await corpo.teclas({ pular: true });
				await ctx.respirar(200);
				continue;
			}
			ctx.registrar(`sem ar: abro o teto em ${texto(rota.cavar)} para respirar`);
			// Boiando, cavar leva cinco vezes mais: com o chão por perto, ele cava de pé.
			const sob = [2, 3].map((d) => ver(mais(rota.celulas.at(-1)!, 0, -d, 0)));
			if (sob.some(temBloco)) {
				await corpo.teclas({ agachar: true });
				await esperarAte(ctx, 2_500, async () => (await corpo.estado()).noChao);
				await corpo.teclas({});
			} else {
				await corpo.teclas({ pular: true });
			}
			await quebrar(ctx, rota.cavar);
			await corpo.teclas({ pular: true });
			await ctx.respirar(400);
		}
		return false;
	} finally {
		await corpo.teclas({});
	}
}

/** Degrau para sair da água por um lado: o piso, na altura da superfície, e o que tirar acima dele. */
export interface Degrau { sobre: Pos; piso: Pos; cavar: Pos[] }

/** `sobre`: a célula de ar logo acima da água em que ele boia. */
export function degrauParaSair(ver: (p: Pos) => Bloco | undefined, sobre: Pos): Degrau | undefined {
	const tira = (b: Bloco | undefined) => b !== undefined && b.carregado && !molhado(b) && b.id !== "lava" && (passa(b) || (b.dureza >= 0 && b.dureza <= 5 && !DE_ALGUEM.test(b.id)));
	const cima = mais(sobre, 0, 1, 0);
	let comTocha: Degrau | undefined;
	for (const [x, , z] of LADOS) {
		const pe = mais(sobre, x, 0, z);
		const piso = mais(pe, 0, -1, 0);
		const abrir = [cima, pe, mais(pe, 0, 1, 0)];
		if (!temBloco(ver(piso)) && !(molhado(ver(piso)) && temBloco(ver(pe)))) continue;
		if (!abrir.every((p) => tira(ver(p)))) continue;
		// Água ou lava ao lado entraria pelo buraco; a de baixo não sobe.
		const vizinhos = abrir.flatMap((p) => [...LADOS.map(([a, , c]) => mais(p, a, 0, c)), mais(p, 0, 1, 0)]);
		if (vizinhos.some((p) => molhado(ver(p)) || ver(p)?.id === "lava")) continue;
		const degrau = { sobre, piso, cavar: abrir.filter((p) => !passa(ver(p))) };
		// Tirar o bloco dela a derrubaria: havendo outro lado, sai por ele.
		if (!degrau.cavar.some((p) => eTochaDePe(ver(mais(p, 0, 1, 0))))) return degrau;
		comTocha ??= degrau;
	}
	return comTocha;
}

/**
 * De dentro de uma caverna alagada: o navegador não cava encostado na água e não acha saída. Abre ele mesmo um
 * degrau seco na beira da bolha de ar e sobe nele; dali o caminho é cavado como em qualquer lugar.
 */
export async function sairDaAgua(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	if (!(await corpo.estado()).naAgua || !(await tomarFolego(ctx))) return false;
	try {
		for (let vez = 0; vez < 2; vez++) {
			await corpo.teclas({ pular: true });
			await ctx.respirar(400);
			const e = await corpo.estado();
			const ver = await verEmVolta(ctx, e);
			const rota = rotaDoAr(ver, celula(olhar(e, ver)));
			if (!rota) return false;
			if (rota.cavar) {
				await nadar(ctx, rota.celulas, ver);
				await corpo.teclas({ pular: true });
				if (!(await quebrar(ctx, rota.cavar))) return false;
				continue;
			}
			let sobre = rota.celulas.at(-1)!;
			while (passa(ver(mais(sobre, 0, -1, 0))) && !molhado(ver(mais(sobre, 0, -1, 0)))) sobre = mais(sobre, 0, -1, 0);
			const d = degrauParaSair(ver, sobre);
			if (!d) return false;
			ctx.registrar(`abro um degrau em ${texto(mais(d.piso, 0, 1, 0))} para sair da água`);
			const meio = centro(sobre);
			const boiar = async () => {
				await esperarAte(ctx, 1_500, async () => {
					const lado = noPlano(await corpo.estado(), meio);
					if (lado > NO_MEIO) await corpo.olhar(meio);
					await corpo.teclas({ frente: lado > NO_MEIO, pular: true });
					return lado <= NO_MEIO;
				});
			};
			await boiar();
			if (!temBloco(ver(d.piso))) {
				const itens = await tenho(ctx);
				const bloco = BLOCOS_COMUNS.find((b) => (itens.get(b) ?? 0) > 0);
				if (!bloco || !(await colocar(ctx, d.piso, bloco))) return false;
			}
			for (const p of d.cavar) {
				await boiar();
				if (!(await quebrar(ctx, p))) return false;
			}
			await corpo.olhar(centro(mais(d.piso, 0, 2, 0)));
			await corpo.teclas({ frente: true, pular: true });
			if (await esperarAte(ctx, 4_000, async () => { const a = await corpo.estado(); return !a.naAgua && a.noChao; })) return true;
		}
		return false;
	} finally {
		await corpo.teclas({});
	}
}
