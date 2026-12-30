import { aplainar, type BlocoDoProjeto, type Caixa2, Cena, escurosEm, obraDeLuz, planejarLuz } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { MARGEM } from "./canteiro.ts";
import { centro, type Contexto, Falha, noPlano, texto } from "./contexto.ts";
import { acharCovas, type Chao, eDaCova, naoEChao } from "./covas.ts";
import { irPara } from "./mover.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { pontosDificeis } from "./semcaminho.ts";
import { lerRelevo, type Terreno } from "./terreno.ts";

/** A luz de fora entra até aqui, e a de dentro sai: conta-se o que está um pouco além da área. */
const FOLGA_DA_LUZ = 8;
/** De quantas em quantas colunas se sonda a altura do lugar, e até onde se olha para cima e para baixo. */
const SONDA = 4;
const CEU = 40;
const FUNDO = 20;
/** O que cabe em cima do ponto mais alto, e o chão que fica embaixo do mais baixo. */
const SOBRA_ACIMA = 6;
const SOBRA_ABAIXO = 4;

const meioDe = (a: Caixa2, y: number): Pos => ({ x: a.x + Math.floor(a.largura / 2), y, z: a.z + Math.floor(a.fundo / 2) });

/** Do meio da área se enxerga tudo. */
async function irAoMeio(ctx: Contexto, area: Caixa2, y: number): Promise<void> {
	const e = await ctx.corpo.estado();
	const meio = centro(meioDe(area, y));
	if (noPlano(e, meio) <= 24) return;
	try {
		await irPara(ctx, meio, { alcance: 12, prazo: 120 + noPlano(e, meio) });
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		// O meio pode cair num barranco ou num telhado: se daqui já se vê a área toda, basta.
		const [x1, z1] = [area.x + area.largura - 1, area.z + area.fundo - 1];
		const cantos = await ctx.corpo.blocos([[area.x, area.z], [x1, area.z], [area.x, z1], [x1, z1]].map(([cx, cz]) => ({ x: cx!, y, z: cz! })));
		if (cantos.some((b) => !b.carregado)) throw x;
		ctx.registrar(`meço daqui mesmo: ${x.message}`);
	}
}

async function ler(ctx: Contexto, celulas: Iterable<Pos>, anotar: (b: Awaited<ReturnType<Contexto["corpo"]["blocos"]>>[number]) => void): Promise<void> {
	let parte: Pos[] = [];
	const enviar = async () => {
		for (const b of await ctx.corpo.blocos(parte)) anotar(b);
		parte = [];
		await ctx.respirar(0);
	};
	for (const p of celulas) if (parte.push(p) === 500) await enviar();
	if (parte.length > 0) await enviar();
}

function* caixa(min: Pos, tam: Pos, passo = 1): Generator<Pos> {
	for (let z = 0; z < tam.z; z += passo) for (let x = 0; x < tam.x; x += passo) for (let y = tam.y - 1; y >= 0; y--) yield { x: min.x + x, y: min.y + y, z: min.z + z };
}

interface TochaDificil extends Pos { dimensao: string; quando: number }
const DIFICEIS = "tochas-dificeis";
/** Depois disso vale tentar de novo: o terreno muda, e às vezes o que impedia era um monstro. */
const ESQUECE_MS = 2 * 60 * 60_000;
/** Ao lado de um lugar a que não se chega, também não se chega. */
const AO_LADO = 2;
const dificeisDe = (ctx: Pick<Contexto, "memoria">) => (ctx.memoria.guardado<TochaDificil[]>(DIFICEIS) ?? []).filter((t) => Date.now() - t.quando < ESQUECE_MS);

/** Não conseguiu pôr tocha nestes lugares: na próxima medição ele escolhe outros. */
export function lembrarTochasDificeis(ctx: Pick<Contexto, "memoria">, dimensao: string, onde: readonly Pos[]): void {
	if (onde.length === 0) return;
	const quando = Date.now();
	ctx.memoria.guardar(DIFICEIS, [...dificeisDe(ctx), ...onde.map(({ x, y, z }) => ({ x, y, z, dimensao, quando }))].slice(-300));
}

export type AreaPreparada = Terreno & { recado: string };
export interface LuzPreparada {
	/** Ausente quando já está tudo claro, ou quando não há onde pôr mais nenhuma tocha. */
	obra?: Terreno;
	tochas: number;
	/** Pontos em que monstro nasceria agora, e os que nenhuma tocha resolve. */
	escuros: number;
	semJeito: number;
}

/** Olha a área como ela está, com casas, árvores e luzes, e escolhe onde pôr tochas para nenhum monstro nascer nela. `canteiros`: onde ainda vai subir obra, e nada se põe. */
export async function prepararLuz(ctx: Contexto, area: Caixa2, y: number, poste?: string, canteiros: readonly Caixa2[] = []): Promise<LuzPreparada> {
	await irAoMeio(ctx, area, y);
	const { dimensao } = await ctx.corpo.estado();
	const base = { x: area.x - FOLGA_DA_LUZ, z: area.z - FOLGA_DA_LUZ };
	const lado = { x: area.largura + 2 * FOLGA_DA_LUZ, z: area.fundo + 2 * FOLGA_DA_LUZ };
	const tops = new Map<string, number>();
	await ler(ctx, caixa({ ...base, y: y - FUNDO }, { ...lado, y: CEU + FUNDO }, SONDA), (b) => {
		const k = `${b.x},${b.z}`;
		if (b.carregado && !b.ar && b.y > (tops.get(k) ?? -Infinity)) tops.set(k, b.y);
	});
	if (tops.size === 0) throw new Falha("não enxergo o lugar que é para iluminar");
	const min = { ...base, y: Math.min(...tops.values()) - SOBRA_ABAIXO };
	// Um telhado pode subir mais entre duas colunas sondadas.
	const tam = { ...lado, y: Math.max(...tops.values()) + SOBRA_ACIMA - min.y + 1 };
	const cena = new Cena(min, tam);
	const topo = new Map<number, number>();
	const chaos = new Map<string, Chao>();
	await ler(ctx, caixa(min, tam), (b) => {
		if (!b.carregado) return;
		cena.por(b, b.estado);
		const coluna = `${b.x},${b.z}`;
		if (!chaos.has(coluna)) {
			if (!naoEChao(b.id)) chaos.set(coluna, { y: b.y, id: b.id });
			// Um poço sem fundo à vista.
			else if (b.y === min.y) chaos.set(coluna, { y: b.y - 1, id: "stone" });
		}
		const k = (b.z - min.z) * tam.x + b.x - min.x;
		if (!b.ar && b.altura > 0.2 && !topo.has(k)) topo.set(k, b.y);
	});
	const caixas = protegidas(ctx, dimensao);
	const alheias = caixas.filter((c) => c.dono);
	const minhas = caixas.filter((c) => !c.dono);
	const noCanteiro = (p: Pos) => canteiros.some((c) => p.x >= c.x && p.x < c.x + c.largura && p.z >= c.z && p.z < c.z + c.fundo);
	const fora = (p: Pos) => noCanteiro(p) || alheias.some((c) => dentroDe(c, p)) && !minhas.some((c) => dentroDe(c, p));
	const dificeis = [...dificeisDe(ctx).filter((t) => t.dimensao === dimensao), ...pontosDificeis(ctx, { ...meioDe(area, y), dimensao })];
	const evitar = (p: Pos) => dificeis.some((t) => Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y), Math.abs(t.z - p.z)) <= AO_LADO);
	// Buraco escuro se fecha: uma tocha lá no fundo deixaria a boca aberta para quem passa.
	const daVila = [...caixas, ...(ctx.equipe?.terras ?? []).filter((c) => c.dimensao === dimensao)];
	const tampas: BlocoDoProjeto[] = [];
	let nasCovas = 0;
	const chaoEm = (x: number, z: number) => chaos.get(`${x},${z}`);
	const covas = acharCovas(area, chaoEm).filter((c) => !c.tampas.some((t) => fora(t) || daVila.some((d) => dentroDe(d, t, 1))));
	if (covas.length > 0) {
		const escuros = escurosEm(cena, { area, fora });
		const gente = await ctx.corpo.entidades(48, ["player"]);
		for (const c of covas) {
			const dela = escuros.filter((p) => eDaCova(c, p, chaoEm));
			if ((dela.length === 0 && !c.colunas.some((p) => p.y < min.y)) || gente.some((g) => eDaCova(c, { x: Math.floor(g.x), y: Math.floor(g.y), z: Math.floor(g.z) }, chaoEm))) continue;
			nasCovas += dela.length;
			for (const { x, y: alto, z, id } of c.tampas) {
				cena.por({ x, y: alto, z }, id);
				tampas.push({ x, y: alto, z, estado: id });
				topo.set((z - min.z) * tam.x + x - min.x, alto);
			}
		}
	}
	const plano = planejarLuz(cena, { area, fora, poste, evitar });
	const conta = { tochas: plano.tochas, escuros: plano.escuros.length + nasCovas, semJeito: plano.semJeito.length };
	ctx.registrar(`luz: ${conta.escuros} pontos escuros em ${area.largura}×${area.fundo}; ${conta.tochas} tochas${conta.semJeito ? `, e ${conta.semJeito} pontos sem jeito` : ""}${tampas.length ? `; ${tampas.length} blocos para fechar covas, a primeira em ${texto(tampas[0]!)}` : ""}`);
	if (plano.blocos.length + tampas.length === 0) return conta;
	const { projeto, origem } = obraDeLuz([...tampas, ...plano.blocos]);
	const chao = { x: origem.x - MARGEM, z: origem.z - MARGEM, largura: projeto.tamanho.x + 2 * MARGEM, alturas: [] as number[] };
	for (let z = 0; z < projeto.tamanho.z + 2 * MARGEM; z++) for (let x = 0; x < chao.largura; x++) {
		const [dx, dz] = [chao.x + x - min.x, chao.z + z - min.z];
		chao.alturas.push((dx >= 0 && dz >= 0 && dx < tam.x && dz < tam.z ? topo.get(dz * tam.x + dx) : undefined) ?? min.y + 512);
	}
	return { ...conta, obra: { projeto, origem, alicerce: [], chao } };
}

const TERROSO = /^(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium|farmland|dirt_path|mud|moss_block)$/;
/** O morro mais alto e o buraco mais fundo, a partir de onde pediram. */
const MORRO = 26;
const BURACO = 12;
const RAMPA = 6;
const MAIOR_OBRA = 6000;
/** Parte da área que pode ficar como está, por ter água ou coisa de alguém. */
const PODE_FICAR = 0.1;

/** Mede o terreno e escolhe a altura em que ele fica plano com menos trabalho. */
export async function prepararPlano(ctx: Contexto, area: Caixa2, y: number): Promise<AreaPreparada> {
	await irAoMeio(ctx, area, y);
	const { dimensao } = await ctx.corpo.estado();
	const folga = 2;
	if (protegidas(ctx, dimensao).some((c) => c.min.x <= area.x + area.largura + folga && c.max.x >= area.x - folga && c.min.z <= area.z + area.fundo + folga && c.max.z >= area.z - folga)) {
		throw new Falha("ali já há uma construção ou uma área protegida, e eu cavaria por baixo dela");
	}
	const relevo = await lerRelevo(ctx, meioDe(area, Math.floor(y)), Math.ceil(Math.max(area.largura, area.fundo) / 2) + RAMPA + MARGEM + 1, MORRO, BURACO);
	const tops: Pos[] = [];
	for (let z = area.z; z < area.z + area.fundo; z++) for (let x = area.x; x < area.x + area.largura; x++) {
		const c = relevo.colunas[(z - relevo.z) * relevo.largura + x - relevo.x]!;
		if (!c.ruim) tops.push({ x, y: c.y, z });
	}
	if (tops.length < area.largura * area.fundo * (1 - PODE_FICAR)) throw new Falha("ali tem água, lava, coisa de alguém ou um morro alto demais para eu aplainar");
	const soma = new Map<string, number>();
	await ler(ctx, tops, (b) => {
		const tipo = TERROSO.test(b.id) ? "dirt" : /^(red_)?sand$/.test(b.id) ? b.id : "";
		soma.set(tipo, (soma.get(tipo) ?? 0) + 1);
	});
	const solo = [...soma].sort((a, b) => b[1] - a[1])[0]![0];
	const { projeto, origem, alicerce, y: altura, corte, aterro, ficam } = aplainar(`terreno plano de ${area.largura} por ${area.fundo}`, area, relevo, solo || undefined);
	if (corte + aterro > MAIOR_OBRA) throw new Falha(`daria ${corte + aterro} blocos para tirar e pôr, e eu vou só até ${MAIOR_OBRA}. Peça uma área menor`);
	const chao = { x: origem.x - MARGEM, z: origem.z - MARGEM, largura: projeto.tamanho.x + 2 * MARGEM, alturas: [] as number[] };
	for (let z = 0; z < projeto.tamanho.z + 2 * MARGEM; z++) for (let x = 0; x < chao.largura; x++) {
		const c = relevo.colunas[(chao.z + z - relevo.z) * relevo.largura + chao.x + x - relevo.x];
		chao.alturas.push(c && !c.ruim ? c.y : altura + 512);
	}
	ctx.registrar(`terreno plano em y ${altura}: ${corte} blocos a tirar, ${aterro} a pôr, ${ficam} colunas ficam como estão`);
	const recado = corte + aterro === 0 ? "o terreno já é plano ali." : `vou deixar ${area.largura} por ${area.fundo} na altura ${altura}: tirar ${corte} blocos e pôr ${aterro}.${ficam ? ` ${ficam} colunas com água ou coisa de alguém ficam como estão.` : ""}`;
	return { projeto, origem, alicerce, chao, recado };
}
