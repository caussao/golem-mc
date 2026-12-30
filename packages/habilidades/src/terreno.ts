import { type Caixa2, type ColunaDoRelevo, colunaEm, girar, type Lugar, type Obra, type Projeto, type Relevo, terraEmVolta } from "@golem/construcao";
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

/** O poste que a luz da vila arma: duas cercas e a tocha. */
const ALTO_DO_POSTE = 2;

export type Coluna = ColunaDoRelevo;
export type Mapa = Relevo;
export type Terreno = Required<Pick<Obra, "projeto" | "origem" | "alicerce" | "chao">> & Pick<Obra, "volta">;

export function lerColuna(blocos: readonly Bloco[]): Coluna {
	let arvore = 0;
	// De cima para baixo. Se já começa dentro do morro, o topo dele fica fora do que foi lido.
	const [topo] = blocos;
	if (topo?.carregado && !topo.ar && topo.altura > 0.2 && !VEGETAL.test(topo.id)) return { y: topo.y + 64, ruim: true, arvore };
	for (const [i, b] of blocos.entries()) {
		if (b.carregado && b.id.endsWith("_fence") && blocos[i - 1]?.id === "torch") {
			const chao = blocos.slice(i, i + ALTO_DO_POSTE + 1).find((c) => !c.id.endsWith("_fence"));
			if (chao?.carregado && !chao.ar && chao.altura === 1 && !DE_ALGUEM.test(chao.id)) return { y: chao.y, ruim: true, arvore, poste: true };
		}
		if (!b.carregado) return { y: b.y, ruim: true, arvore };
		if (/^(water|lava)$/.test(b.id) || b.id.endsWith("ice")) return { y: b.y, ruim: true, arvore, ...(b.id === "water" ? { agua: true } : {}) };
		if (VEGETAL.test(b.id)) {
			arvore++;
			continue;
		}
		if (b.ar || b.altura <= 0.2) continue;
		return { y: b.y, ruim: DE_ALGUEM.test(b.id) || b.dureza < 0 || b.altura > 1, arvore };
	}
	return { y: blocos.at(-1)?.y ?? 0, ruim: true, arvore };
}

/** O que torna um lugar melhor ou pior para esta obra, além do trabalho que dá. `undefined`: ali não serve. */
export type Gosto = (lote: { x: number; z: number; largura: number; fundo: number; base: number }, porta: { x: number; z: number }) => number | undefined;

/** Menor que isto é poça. */
const AGUA_QUE_CONTA = 20;
/** Da parede até a água, no máximo, e o quanto o piso pode ficar acima dela. */
const ATE_A_AGUA = 5;
const ACIMA_DA_AGUA = 4;

/** Na beira de um lago, rio ou mar, com a porta para o lado dele. `undefined`: não há água que conte neste mapa. */
export function naBeira(mapa: Mapa): Gosto | undefined {
	const { largura } = mapa;
	const lados = (i: number) => [i % largura > 0 ? i - 1 : -1, i % largura < largura - 1 ? i + 1 : -1, i - largura, i + largura].filter((j) => j >= 0 && j < mapa.colunas.length);
	const ate = new Map<number, { d: number; y: number }>();
	const vistos = new Set<number>();
	for (const [i, c] of mapa.colunas.entries()) {
		if (!c.agua || vistos.has(i)) continue;
		const corpo = [i];
		vistos.add(i);
		for (const j of corpo) for (const l of lados(j)) if (mapa.colunas[l]!.agua && !vistos.has(l)) {
			vistos.add(l);
			corpo.push(l);
		}
		if (corpo.length >= AGUA_QUE_CONTA) for (const j of corpo) ate.set(j, { d: 0, y: mapa.colunas[j]!.y });
	}
	if (ate.size === 0) return undefined;
	// Um `Map` percorrido enquanto cresce é a própria fila: sai a distância até a água mais próxima.
	for (const [i, { d, y }] of ate) if (d < 24) for (const l of lados(i)) if (!ate.has(l)) ate.set(l, { d: d + 1, y });
	const em = (x: number, z: number) => ate.get((z - mapa.z) * largura + x - mapa.x);
	return (lote, porta) => {
		let perto: { d: number; y: number } | undefined;
		for (let z = -1; z <= lote.fundo; z++) for (let x = -1; x <= lote.largura; x++) {
			if (x >= 0 && z >= 0 && x < lote.largura && z < lote.fundo) continue;
			const a = em(lote.x + x, lote.z + z);
			if (a && a.d < (perto?.d ?? Infinity)) perto = a;
		}
		if (!perto || perto.d > ATE_A_AGUA || Math.abs(lote.base - perto.y) > ACIMA_DA_AGUA) return undefined;
		return perto.d * 2 + Math.abs(lote.base - perto.y) * 2 + (em(porta.x, porta.z)?.d ?? 24) * 0.6;
	};
}

/** Um morro tem de passar disto acima de onde se pediu; a obra fica até tanto abaixo do topo dele. */
const MORRO = 7;
const DO_TOPO = 5;
export function noTopo(mapa: Mapa, perto: Pos): Gosto | undefined {
	const topo = Math.max(...mapa.colunas.filter((c) => !c.ruim).map((c) => c.y));
	if (topo - perto.y < MORRO) return undefined;
	return ({ base }) => (topo - base > DO_TOPO || base - perto.y < MORRO - 1 ? undefined : (topo - base) * 3);
}

/** Escolhe a posição e a rotação que dão menos trabalho, com a frente para quem pediu. `undefined`: não cabe em lugar nenhum. */
export function escolher(mapa: Mapa, projeto: Projeto, perto: Pos, proibido: (x: number, z: number) => boolean = () => false, gosto?: Gosto): Terreno | undefined {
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
			const nota = gosto?.({ x: ox, z: oz, largura: X, fundo: Z, base }, porta);
			if (gosto && nota === undefined) continue;
			// Nem em cima de quem pediu nem longe: uns 3 a 10 blocos.
			const dx = Math.max(ox - perto.x, 0, perto.x - ox - X);
			const dz = Math.max(oz - perto.z, 0, perto.z - oz - Z);
			const d = Math.hypot(dx, dz);
			// Com lugar pedido, a distância e o lado de quem pediu contam pouco.
			custo += (d < 2 ? 25 : Math.max(0, d - 8) * (gosto ? 0.1 : 0.8)) + (nota ?? 0);
			custo += Math.hypot(porta.x + 0.5 - perto.x, porta.z + 0.5 - perto.z) * (gosto ? 0 : 0.4);
			if (!melhor || custo < melhor.custo) melhor = { custo, projeto: p, origem: { x: ox, y: base, z: oz } };
		}
	}
	if (!melhor) return undefined;
	const { projeto: p, origem } = melhor;
	const alicerce: Pos[] = [];
	for (const b of p.blocos) if (b.y === 0) for (let y = origem.y - 1; y > em(origem.x + b.x, origem.z + b.z)!.y; y--) alicerce.push({ x: b.x, y: y - origem.y, z: b.z });
	const { volta, aterro } = terraEmVolta(p, origem, (x, z) => {
		const c = em(x, z);
		return !c || c.ruim || proibido(x, z) ? undefined : c.y;
	});
	const cheio = new Map<string, number>();
	for (const a of aterro) cheio.set(`${origem.x + a.x},${origem.z + a.z}`, origem.y + a.y);
	const chao = { x: origem.x - MARGEM, z: origem.z - MARGEM, largura: p.tamanho.x + 2 * MARGEM, alturas: [] as number[] };
	for (let z = chao.z; z < chao.z + p.tamanho.z + 2 * MARGEM; z++) for (let x = chao.x; x < chao.x + chao.largura; x++) chao.alturas.push(cheio.get(`${x},${z}`) ?? em(x, z)?.y ?? origem.y + 64);
	return { projeto: p, origem, alicerce: [...alicerce, ...aterro], chao, volta };
}

/** Quantas vezes se espera pelo pedaço do mapa que ainda não chegou, e quanto de cada vez. */
const RELEITURAS = 8;
const ESPERA_DO_MAPA = 1_500;
/** Quanto mais se procura o chão, para baixo ou para cima, na coluna em que ele não apareceu. */
const ALEM = 24;

/**
 * O chão em volta de `c`, coluna a coluna. Sem `acima` e `abaixo`, procura o chão também mais longe: de cima de uma
 * árvore ou do fundo de um vale, só a altura de quem olha deixaria a vizinhança inteira de fora.
 */
export async function lerRelevo(ctx: Contexto, c: Pos, raio: number, acima?: number, abaixo?: number): Promise<Relevo> {
	const mapa: Relevo = { x: c.x - raio, z: c.z - raio, largura: raio * 2 + 1, fundo: raio * 2 + 1, colunas: [] };
	const cima = acima ?? ACIMA, baixo = abaixo ?? ABAIXO;
	const ler = async (quais: readonly number[], de: number, ate: number, fazer: (i: number, blocos: readonly Bloco[]) => void) => {
		const altura = de - ate + 1, porVez = Math.max(1, Math.floor(500 / altura));
		const coluna = (i: number) => Array.from({ length: altura }, (_, k) => ({ x: mapa.x + i % mapa.largura, y: c.y + de - k, z: mapa.z + Math.floor(i / mapa.largura) }));
		for (let k = 0; k < quais.length; k += porVez) {
			const estas = quais.slice(k, k + porVez), lidos = await ctx.corpo.blocos(estas.flatMap(coluna));
			for (const [n, i] of estas.entries()) fazer(i, lidos.slice(n * altura, (n + 1) * altura));
			await ctx.respirar(0);
		}
	};
	const noAlto: number[] = [], noFundo: number[] = [];
	let faltam = Array.from({ length: mapa.largura * mapa.fundo }, (_, i) => i);
	for (let vez = 0; ; vez++) {
		const semMapa: number[] = [];
		await ler(faltam, cima, -baixo, (i, blocos) => {
			const [topo, ultimo] = [blocos[0]!, blocos.at(-1)!], lida = mapa.colunas[i] = lerColuna(blocos);
			if (!topo.carregado) semMapa.push(i);
			else if (lida.y > topo.y) noAlto.push(i);
			else if (ultimo.carregado && lida.ruim && lida.y === ultimo.y && (VEGETAL.test(ultimo.id) || (ultimo.altura <= 0.2 && !/^(water|lava)$/.test(ultimo.id)))) noFundo.push(i);
		});
		// Quem acabou de chegar ainda não recebeu o mapa todo, e o pedaço que falta passaria por terreno ruim. O que não vem mais está longe demais.
		if (semMapa.length === 0 || vez === RELEITURAS || (vez > 1 && semMapa.length === faltam.length)) break;
		faltam = semMapa;
		await ctx.respirar(ESPERA_DO_MAPA);
	}
	if (acima === undefined) await ler(noAlto, cima + ALEM, cima, (i, blocos) => { mapa.colunas[i] = lerColuna(blocos); });
	if (abaixo === undefined) await ler(noFundo, -baixo, -baixo - ALEM, (i, blocos) => {
		const lida = lerColuna(blocos), jaContada = VEGETAL.test(blocos[0]!.id) ? 1 : 0;
		mapa.colunas[i] = { ...lida, arvore: lida.arvore + mapa.colunas[i]!.arvore - jaContada };
	});
	return mapa;
}

/** Acima disto, areia, argila, cana e quase todo bicho ficam lá embaixo, e cada viagem sobe e desce a montanha. */
export const PLANALTO = 85;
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
		if (desnivel <= 8) lugares.push({ p, nota: desnivel * 12 + longe + Math.max(0, y - PLANALTO) * 2 });
	}
	const saida: Pos[] = [];
	for (const { p } of lugares.sort((a, b) => a.nota - b.nota)) if (saida.length < quantos && saida.every((s) => noPlano(s, p) >= 32)) saida.push(p);
	return saida;
}

const SEM_CHAO = /ocean|river|beach|shore|swamp|peaks|slopes|windswept|badlands|cave|deep_dark/;
/** Terra firme que alguém da equipe já viu, a mais perto primeiro e a cercada de mar por último. Sem isto, com um lago em volta, o próximo terreno é um chute. */
export function terraFirme(ctx: Pick<Contexto, "memoria">, dimensao: string, c: Pos, ate: number, quantos: number): Pos[] {
	const saida: Pos[] = [];
	const todos = ctx.memoria.todos("bioma", dimensao).filter((l) => noPlano(l, c) <= ate + 64);
	const vistos = todos.filter((l) => !SEM_CHAO.test(l.chave) && l.y > MAR && noPlano(l, c) <= ate)
		.map((l) => ({ x: l.x, y: l.y, z: l.z, nota: noPlano(l, c) + 25 * todos.filter((o) => SEM_CHAO.test(o.chave) && noPlano(o, l) <= 64).length })).sort((a, b) => a.nota - b.nota);
	for (const { x, y, z } of vistos) if (saida.length < quantos && saida.every((s) => noPlano(s, { x, y, z }) >= 40)) saida.push({ x, y, z });
	return saida;
}

/** Até onde se procura o lugar pedido: é o que a varredura enxerga de uma vez. */
const RAIO_DO_LUGAR = 7;
const TENTATIVAS = 5;

/** Pontos em volta dos quais pode haver o lugar pedido, os mais perto de quem pediu primeiro. */
async function candidatos(ctx: Contexto, lugar: Lugar, perto: Pos): Promise<Pos[]> {
	const v = await ctx.corpo.varrer(RAIO_DO_LUGAR, lugar === "agua" ? ["water"] : [], 500);
	const pontos: { p: Pos; nota: number }[] = [];
	const por = (p: Pos, bonus = 0) => pontos.push({ p, nota: noPlano(p, perto) - bonus });
	for (const c of v.pedacos) {
		const p = { x: c.cx * 16 + 8, z: c.cz * 16 + 8 };
		// A varredura só omite a altura onde a superfície é líquida.
		if (lugar === "agua" && c.y === undefined) por({ ...p, y: MAR });
		if (lugar === "alto" && c.y !== undefined && c.y - perto.y >= MORRO - 2) por({ ...p, y: c.y }, (c.y - perto.y) * 2);
	}
	// Rio estreito passa entre os meios dos pedaços. A água de caverna fica bem abaixo do chão.
	for (const a of v.achados) if (a.id === "water" && a.y >= (alturaEm(v.dimensao, a) ?? MAR) - 8) por(a);
	const saida: Pos[] = [];
	for (const { p } of pontos.sort((a, b) => a.nota - b.nota)) if (saida.length < TENTATIVAS && saida.every((s) => noPlano(s, p) >= 20)) saida.push(p);
	return saida;
}

const NO_LUGAR: Readonly<Record<Lugar, string>> = { agua: "na beira da água", alto: "no alto de um morro" };

/**
 * Acha onde a obra cabe perto de `perto`, já com a frente virada para lá. Lança `Falha` se não houver lugar.
 * `semLugar`: não há por perto o lugar pedido, ou ela não cabe nele, e foi para outro.
 * `plano`: um pedaço que ele aplainou para isto. Se couber, é ali.
 */
export async function escolherTerreno(ctx: Contexto, projeto: Projeto, perto: Pos, lugar?: Lugar, plano?: Caixa2): Promise<Terreno & { semLugar?: true }> {
	const { dimensao } = await ctx.corpo.estado();
	const raio = RAIO + Math.ceil(Math.max(projeto.tamanho.x, projeto.tamanho.z) / 2);
	// A base dele fica debaixo da terra: a obra vai na superfície, em cima dela.
	const topo = alturaEm(dimensao, perto);
	const y = topo !== undefined && perto.y < topo - 6 ? topo : perto.y;
	const outras = protegidas(ctx, dimensao);
	const proibido = (x: number, z: number) => outras.some((o) => x >= o.min.x - 3 && x <= o.max.x + 3 && z >= o.min.z - 3 && z <= o.max.z + 3);
	const daqui = { x: Math.floor(perto.x), y: Math.floor(y), z: Math.floor(perto.z) };
	const mapa = await lerRelevo(ctx, daqui, raio);
	if (plano) {
		const cabe: Gosto = (l) => (l.x >= plano.x - 1 && l.z >= plano.z - 1 && l.x + l.largura <= plano.x + plano.largura + 1 && l.z + l.fundo <= plano.z + plano.fundo + 1
			? Math.hypot(l.x + (l.largura - plano.largura) / 2 - plano.x, l.z + (l.fundo - plano.fundo) / 2 - plano.z) : undefined);
		const achado = escolher(mapa, projeto, perto, proibido, cabe);
		if (achado) {
			ctx.registrar(`terreno para ${projeto.nome} em ${texto(achado.origem)}, no pedaço aplainado`);
			return achado;
		}
	}
	if (lugar) {
		const gostoEm = (m: Mapa) => (lugar === "agua" ? naBeira(m) : noTopo(m, daqui));
		const tentar = (m: Mapa) => {
			const gosto = gostoEm(m);
			return gosto && escolher(m, projeto, daqui, proibido, gosto);
		};
		let achado = tentar(mapa);
		for (const c of achado ? [] : await candidatos(ctx, lugar, daqui)) if ((achado = tentar(await lerRelevo(ctx, { x: Math.floor(c.x), y: c.y, z: Math.floor(c.z) }, raio)))) break;
		if (achado) {
			ctx.registrar(`terreno para ${projeto.nome} em ${texto(achado.origem)}, ${NO_LUGAR[lugar]}`);
			return achado;
		}
		ctx.registrar(`não achei onde pôr ${projeto.nome} ${NO_LUGAR[lugar]}: escolho outro lugar`);
	}
	const terreno = escolher(mapa, projeto, perto, proibido);
	if (!terreno) throw new Falha(`não achei perto de ${texto(perto)} um terreno seco e plano para ${projeto.tamanho.x}×${projeto.tamanho.z} blocos`);
	ctx.registrar(`terreno para ${projeto.nome} em ${texto(terreno.origem)}`);
	return lugar ? { ...terreno, semLugar: true } : terreno;
}
