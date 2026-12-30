import type { Bloco, Estado, Pos } from "@golem/corpo";
import type { Perdas } from "./bravos.ts";
import { hostil } from "./bravos.ts";
import { centro, chave, type Contexto, contar, distancia, esperarAte, Falha, mais, Morreu, noPlano, pes, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { faltaAr } from "./folego.ts";
import { BLOCOS_COMUNS, melhorArma } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { alturaEm, centralizar, DE_ALGUEM, esquecerBecos, irPara } from "./mover.ts";
import { fazerFechado, madeiraAntesDoChao, nichosPara, proximaPeca, reservaDoServico } from "./oficina.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { noRefugio } from "./refugio.ts";
import { armadurado } from "./vestir.ts";
import { abrigar, acertarRelogio, comer, dormirNaCama, eNoite, faltaClarear, naMira, estaFechado, viraTampa } from "./sobreviver.ts";

const LADOS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const VOLTA = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
/** Sem o bloco de baixo, vem tudo o que está em cima. */
const CAI = /^(?:red_)?sand$|gravel$|concrete_powder$/;
/** Copa de árvore não esconde ninguém. */
const FOLHAGEM = /_(?:leaves|log|stem|wart_block)$/;
const MINERIOS = ["coal_ore", "deepslate_coal_ore", "iron_ore", "deepslate_iron_ore"];

/** Daqui para o lado, a volta ao serviço custaria mais que o que ele acha. */
const RAIO = 24;
/** Com a noite inteira pela frente dá para ir e voltar cavando: uns vinte passos por minuto, e a volta de dia é por cima. */
const PASSOS_POR_MINUTO = 10;
const RAIO_DA_NOITE = 72;
export const raioDaNoite = (falta: number | undefined): number => Math.max(RAIO, Math.min(RAIO_DA_NOITE, ((falta ?? 0) / 60_000 - 1) * PASSOS_POR_MINUTO));
/** Com tanta pedra, ou com a mochila quase cheia, cava devagar: só para não ficar parado. */
const PEDRA_QUE_BASTA = 640;
const MOCHILA_CHEIA = 34;
/** A vigia estranha quem passa 100 s sem sair do lugar nem mexer na mochila. */
const DEVAGAR_MS = 20_000;
/** Com vida para cavar, isto sem abrir nem andar uma célula é estar parado: o lugar não serve, e ele o larga. */
const TRAVADO_MS = 20_000;
/** De quanto em quanto diz o que faz lá embaixo: quem olha de fora só vê alguém sumido no chão. */
const CONTAR_MS = 50_000;
/** Mais fundo que isto, um túnel fechado não atrapalha a obra que ainda vem em cima. */
const FUNDO_DO_LOTE = 6;
/** Furos na parede da célula nova que valem uma tampa. Mais que isto é a beira de um barranco. */
const FUROS_A_TAPAR = 3;
/** Longe assim dele o jogo cria monstro no escuro: o túnel que ficou para trás é tapado antes disso. */
const TAPAR_A_CADA = 10;
/** Abaixo da terra já há pedra, e carvão e ferro ao alcance do raio-X. */
const FUNDO = 14;
/** O ferro comum começa em 56 e fica farto daqui para baixo; a lava só aparece bem mais fundo. */
const ONDE_HA_FERRO = 32;
/** Com menos noite que isto, descer e voltar toma o tempo de cavar. */
const NOITE_PARA_DESCER_MS = 4 * 60_000;
const TETO_MS = 11 * 60_000;

/** O vão em que ele está fechado: toda célula aberta, e nada além delas. */
interface Vao {
	dimensao: string;
	abertas: Map<string, Pos>;
	casa: Pos;
	rumo: number;
	alvo?: Pos | undefined;
	teimou: number;
	semCaminho: Set<string>;
	visitas: Map<string, number>;
	/** Passos desde que tapou o túnel atrás dele. */
	passos: number;
	/** Antes disto não cava de novo. */
	proximo: number;
	/** Quando abriu ou andou uma célula pela última vez. */
	rendeu: number;
	/** Nada ali serve para cavar: desde quando ele sabe. */
	travado?: number | undefined;
	/** Células que nem com tampa se abriram. */
	naoTapa: Set<string>;
	/** O que tinha quando contou pela última vez o que faz ali, e quando foi. */
	contou?: { quando: number; tinha: ReadonlyMap<string, number> };
}
const vaos = new WeakMap<object, Vao>();
const fechados = new WeakSet<object>();
/** Está fechado no chão de propósito: ficar horas ali não é estar preso, e tirá-lo dali à força é o que mata. */
export const esperandoFechado = (ctx: Pick<Contexto, "corpo">): boolean => fechados.has(ctx.corpo) && vaos.get(ctx.corpo)?.travado === undefined;
/** Com esta vida ou menos ele não cava: um golpe a mais é o último. */
const VIDA_PARA_CAVAR = 8;
/** Uma sobra de túnel, e não uma caverna. */
const VAO_PEQUENO = 24;

async function solidos(ctx: Contexto, ps: readonly Pos[]): Promise<boolean> {
	for (let i = 0; i < ps.length; i += 400) if (!(await ctx.corpo.blocos(ps.slice(i, i + 400))).every(temBloco)) return false;
	return true;
}

const casca = (abertas: ReadonlyMap<string, Pos>, de: Iterable<Pos> = abertas.values()): Pos[] => {
	const fora = new Map<string, Pos>();
	for (const c of de) for (const [x, y, z] of VOLTA) {
		const v = mais(c, x, y, z);
		if (!abertas.has(chave(v))) fora.set(chave(v), v);
	}
	return [...fora.values()];
};

/** As células dadas e as vazias ligadas a elas, se são poucas e o resto da volta é sólido. */
async function completar(ctx: Contexto, de: ReadonlyMap<string, Pos>): Promise<Map<string, Pos> | undefined> {
	const todas = new Map(de);
	let borda = casca(todas);
	while (borda.length > 0) {
		const furos: Bloco[] = [];
		for (let i = 0; i < borda.length; i += 400) furos.push(...(await ctx.corpo.blocos(borda.slice(i, i + 400))).filter((b) => !temBloco(b)));
		if (furos.length === 0) return todas;
		if (todas.size + furos.length > de.size + VAO_PEQUENO || furos.some((b) => !b.carregado || b.altura > 0 || /water|lava|fire/.test(b.id))) return undefined;
		const novas = furos.map((b) => ({ x: b.x, y: b.y, z: b.z }));
		for (const c of novas) todas.set(chave(c), c);
		borda = casca(todas, novas);
	}
	return todas;
}

/** O vão em volta dele, se está mesmo fechado: o de antes, ou a célula em que acabou de se enterrar. */
async function vaoFechado(ctx: Contexto): Promise<Vao | undefined> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	const v = vaos.get(ctx.corpo);
	const daqui = new Map([p, mais(p, 0, 1, 0)].map((c) => [chave(c), c]));
	// Uma ordem nova no meio de um golpe deixa aberta uma célula que ele não anotou: se atrás dela tudo é sólido, segue fechado.
	if (v && v.dimensao === e.dimensao && v.abertas.has(chave(p))) {
		const todas = await completar(ctx, v.abertas);
		if (todas) v.abertas = todas;
		if (todas) return v;
	}
	const abertas = await completar(ctx, daqui);
	if (!abertas) return undefined;
	const novo: Vao = { dimensao: e.dimensao, abertas, casa: p, rumo: -1, teimou: 0, semCaminho: new Set(), visitas: new Map(), passos: 0, proximo: 0, rendeu: Date.now(), naoTapa: new Set() };
	vaos.set(ctx.corpo, novo);
	return novo;
}

/** Está fechado no chão, parado ou abrindo o próprio túnel: para quem olha de fora, isto não é estar preso. */
export async function fechadoNoChao(ctx: Contexto, e: Estado): Promise<boolean> {
	const v = vaos.get(ctx.corpo);
	return (v !== undefined && v.dimensao === e.dimensao && v.abertas.has(chave(pes(e)))) || estaFechado(ctx);
}

/**
 * Nem obra, nem terreno da vila: um buraco ali seria trabalho para os outros. O lote vai do fundo do mundo ao céu, e a vila é
 * toda feita deles: bem abaixo do chão ele cava, senão passaria a noite parado entre um lote e outro. `boca`: onde se fechou.
 */
function deObra(ctx: Contexto, dimensao: string, boca?: Pos): (p: Pos) => boolean {
	const obras = protegidas(ctx, dimensao), lotes = (ctx.equipe?.terras ?? []).filter((c) => c.dimensao === dimensao);
	const fundo = (p: Pos) => {
		const chao = Math.min(alturaEm(dimensao, p) ?? Infinity, boca ? boca.y + POCO : Infinity);
		return Number.isFinite(chao) && p.y < chao - FUNDO_DO_LOTE;
	};
	return (p) => obras.some((c) => dentroDe(c, p, 1)) || (!fundo(p) && lotes.some((c) => dentroDe(c, p, 1)));
}
/** O poço em que ele se enterra. */
const POCO = 3;

/**
 * Cava o que falta para o corpo ir para a célula ao lado, na mesma altura, um acima ou um abaixo. Só se tudo em volta for sólido;
 * com `tampa`, também onde faltam uns poucos blocos da parede, que ele põe assim que abre.
 */
async function passo(ctx: Contexto, v: Vao, rumo: number, dy: -1 | 0 | 1, naMao: boolean, tampa?: string): Promise<number> {
	const { corpo } = ctx;
	const de = pes(await corpo.estado());
	const [x, z] = LADOS[rumo]!;
	const c = mais(de, x, dy, z);
	const passagem = [c, mais(c, 0, 1, 0), ...(dy < 0 ? [mais(c, 0, 2, 0)] : dy > 0 ? [mais(de, 0, 2, 0)] : [])];
	const cavar = passagem.filter((p) => !v.abertas.has(chave(p)));
	if (cavar.length === 0) return 0;
	const depois = new Map([...v.abertas, ...cavar.map((p) => [chave(p), p] as const)]);
	const obra = deObra(ctx, v.dimensao, v.casa);
	if (cavar.some(obra) || (tampa && v.naoTapa.has(chave(c)))) return 0;
	const volta = casca(depois, cavar);
	const [alvos, paredes] = await Promise.all([corpo.blocos(cavar, true), corpo.blocos(volta, true)]);
	if (!alvos.every((b) => temBloco(b) && vale(b, naMao) && !DE_ALGUEM.test(b.id))) return 0;
	const furos = paredes.filter((b) => !temBloco(b));
	if (furos.length > 0 && !(tampa && furos.length <= FUROS_A_TAPAR && furos.every((b) => b.carregado && b.altura === 0 && !/water|lava|fire/.test(b.id)))) return 0;
	if (paredes.some((b) => CAI.test(b.id) && cavar.some((p) => p.x === b.x && p.z === b.z && p.y < b.y))) return 0;
	// De cima para baixo: o que está sobre a cabeça não cai nele.
	for (const p of cavar.toSorted((a, b) => b.y - a.y)) {
		if (!(await quebrar(ctx, p))) return 0;
		v.abertas.set(chave(p), p);
	}
	for (const f of furos) {
		if (await colocar(ctx, { x: f.x, y: f.y, z: f.z }, tampa!)) continue;
		// Não tapou: devolve o que abriu, e ali não tenta mais.
		v.naoTapa.add(chave(c));
		for (const p of cavar) if (await colocar(ctx, p, tampa!)) v.abertas.delete(chave(p));
		return 0;
	}
	let tirados = cavar.length;
	for (const b of paredes) {
		// O minério do chão fica: tirá-lo abriria um buraco sob os pés.
		if (!b.id.endsWith("_ore") || !vale(b, false) || b.y < c.y || obra(b)) continue;
		const com = new Map([...v.abertas, [chave(b), b] as const]);
		if (!(await solidos(ctx, casca(com, [b]))) || !(await quebrar(ctx, b))) continue;
		v.abertas.set(chave(b), { x: b.x, y: b.y, z: b.z });
		tirados++;
	}
	return await andar(ctx, v, c) ? tirados : 0;
}

/** Vai para uma célula vizinha do próprio vão. */
async function andar(ctx: Contexto, v: Vao, c: Pos): Promise<boolean> {
	const { corpo } = ctx;
	await corpo.ir({ ...centro(c), y: c.y }, { alcance: 0.4, cavar: false, empilhar: false, segundos: 4 });
	const chegou = async () => { const e = await corpo.estado(); return noPlano(e, centro(c)) < 0.45 && Math.abs(e.y - c.y) < 0.6; };
	if (!(await esperarAte(ctx, 2_500, chegou))) await centralizar(ctx, c);
	const e = await corpo.estado();
	if (e.vida <= 0) throw new Morreu("morri no túnel");
	return v.abertas.has(chave(pes(e)));
}

/** Beco sem saída: volta pelo próprio túnel, para onde passou menos, e tenta de lá. */
async function voltar(ctx: Contexto, v: Vao, visitas: Map<string, number>): Promise<boolean> {
	const p = pes(await ctx.corpo.estado());
	visitas.set(chave(p), (visitas.get(chave(p)) ?? 0) + 1);
	const vizinhas = [0, 1, -1].flatMap((y) => LADOS.map(([x, z]) => mais(p, x, y, z)))
		.filter((c) => v.abertas.has(chave(c)) && v.abertas.has(chave(mais(c, 0, 1, 0))) && !v.abertas.has(chave(mais(c, 0, -1, 0))) && (c.y <= p.y || v.abertas.has(chave(mais(p, 0, 2, 0)))) && (c.y >= p.y || v.abertas.has(chave(mais(c, 0, 2, 0)))));
	const vai = vizinhas.sort((a, b) => (visitas.get(chave(a)) ?? 0) - (visitas.get(chave(b)) ?? 0))[0];
	return vai !== undefined && andar(ctx, v, vai);
}

/** Terra sai com a mão; pedra na mão leva sete segundos e não rende: só quando não há outra saída. */
const vale = (b: Bloco, naMao: boolean) => b.dureza >= 0 && (b.dureza < 1 || (b.dureza <= 4.5 && b.soltaItem === true) || (naMao && b.dureza <= 2));

/** Células livres ao lado dos pés, com chão, para a bancada e as fornalhas. Basta uma. */
async function nicho(ctx: Contexto, v: Vao, quantos: number): Promise<boolean> {
	const p = pes(await ctx.corpo.estado());
	await centralizar(ctx, p);
	const lados = LADOS.map(([x, z]) => mais(p, x, 0, z));
	let livres = lados.filter((c) => v.abertas.has(chave(c)) && !v.abertas.has(chave(mais(c, 0, -1, 0)))).length;
	const obra = deObra(ctx, v.dimensao, v.casa);
	const vistos = (await ctx.corpo.blocos(lados, true)).filter((b) => temBloco(b) && vale(b, true) && !DE_ALGUEM.test(b.id) && !CAI.test(b.id) && !obra(b));
	for (const b of vistos.sort((a, c) => Number(c.soltaItem === true) - Number(a.soltaItem === true) || a.dureza - c.dureza)) {
		if (livres >= quantos) break;
		const c = { x: b.x, y: b.y, z: b.z };
		const com = new Map([...v.abertas, [chave(c), c] as const]);
		const volta = await ctx.corpo.blocos(casca(com, [c]));
		if (!volta.every((x) => temBloco(x) && !(CAI.test(x.id) && x.y > c.y)) || !(await quebrar(ctx, c))) continue;
		v.abertas.set(chave(c), c);
		livres++;
	}
	return livres > 0;
}

/** Desce no lugar, quando nenhum lado serve. */
async function descer(ctx: Contexto, v: Vao, naMao: boolean): Promise<number> {
	const p = pes(await ctx.corpo.estado());
	const chao = mais(p, 0, -1, 0);
	if (v.abertas.has(chave(chao)) || deObra(ctx, v.dimensao, v.casa)(chao)) return 0;
	const [b] = await ctx.corpo.blocos([chao], true);
	const depois = new Map([...v.abertas, [chave(chao), chao] as const]);
	if (!temBloco(b) || !vale(b!, naMao) || !(await solidos(ctx, casca(depois, [chao]))) || !(await quebrar(ctx, chao))) return 0;
	v.abertas.set(chave(chao), chao);
	await esperarAte(ctx, 1_500, async () => pes(await ctx.corpo.estado()).y < p.y);
	return 1;
}

/** Fecha o túnel logo atrás dele e esquece o que ficou do outro lado. */
async function taparAtras(ctx: Contexto, v: Vao): Promise<void> {
	const p = pes(await ctx.corpo.estado());
	// Encostado na célula de trás, o jogo recusa o bloco.
	await centralizar(ctx, p);
	const itens = contar(await ctx.corpo.inventario());
	const material = BLOCOS_COMUNS.find((b) => (itens.get(b) ?? 0) >= 8);
	if (!material) return;
	const perto = new Map([p, mais(p, 0, 1, 0)].map((c) => [chave(c), c]));
	const atras = casca(perto).filter((c) => v.abertas.has(chave(c)));
	for (const c of atras) if (!(await colocar(ctx, c, material))) return;
	if (await solidos(ctx, casca(perto))) v.abertas = perto;
}

/** Para onde fica o minério mais perto que dá para alcançar por dentro. */
async function minerioPerto(ctx: Contexto, v: Vao, e: Estado, pular: ReadonlySet<string>): Promise<Pos | undefined> {
	const obra = deObra(ctx, v.dimensao, v.casa);
	const vistos = (await ctx.corpo.varrer(2, MINERIOS, 300)).achados
		.filter((b) => noPlano(b, v.casa) <= raioDaNoite(faltaClarear(ctx)) && Math.abs(b.y - e.y) <= 24 && b.y < (alturaEm(v.dimensao, b) ?? e.y + 6) - 4 && !b.exposto && !pular.has(chave(b)) && !obra(b));
	const custo = (b: Pos) => noPlano(b, e) + Math.abs(b.y - e.y) * 1.5;
	return vistos.sort((a, b) => custo(a) - custo(b))[0];
}

export interface ComoTrabalhar {
	perdas?: Perdas;
	/** É só uma rodada de muitas: não conta no diário o que rendeu. */
	calado?: boolean;
	/** Cava para longe daqui, com qualquer vida: lá em cima há quem o mate de longe. */
	fugirDe?: Pos;
	/** Sem ter para onde cavar, devolve o corpo a quem chamou, que procura outro lugar. */
	largar?: boolean;
	/** Já pode sair? Perguntado a cada passo. */
	pode: (e: Estado, calmoHa: number, armado: boolean) => boolean;
}

/**
 * Fechado debaixo da terra, trabalha até poder sair: desce até a pedra, vai atrás do carvão e do ferro que o raio-X mostra e
 * junta o que cava no caminho. Cada célula só é aberta depois de conferir que tudo em volta dela é sólido, então o túnel
 * nunca dá para a superfície, para uma caverna nem para a água. Devolve `false` se não está fechado.
 */
export async function trabalharFechado(ctx: Contexto, como: ComoTrabalhar): Promise<boolean> {
	const v = await vaoFechado(ctx);
	if (!v) return false;
	fechados.add(ctx.corpo);
	try {
		return await trabalharNoVao(ctx, v, como);
	} finally {
		fechados.delete(ctx.corpo);
	}
}

async function trabalharNoVao(ctx: Contexto, v: Vao, { perdas, calado, fugirDe, largar, pode }: ComoTrabalhar): Promise<boolean> {
	const { corpo } = ctx;
	let quieto = false;
	let oficina = 0;
	await acertarRelogio(ctx, true);
	const inicio = Date.now();
	const antes = contar(await corpo.inventario());
	let maior = 0;
	let perigo = Date.now();
	let procurar = 0;
	// Em rodadas curtas, a conta passa de uma para a outra.
	if (!v.contou || Date.now() - v.contou.quando > CONTAR_MS * 2) v.contou = { quando: Date.now(), tinha: antes };
	// O tempo em que ele esteve fazendo outra coisa não conta como parado aqui.
	v.rendeu = Date.now();
	v.travado = undefined;
	while (Date.now() - inicio < TETO_MS) {
		const e = await corpo.estado();
		await perdas?.ver(ctx, e);
		if (e.vida <= 0) throw new Morreu("morri fechado");
		// Algo o machuca ali dentro, alguém entrou ou falta ar: os outros reflexos cuidam.
		if (e.vida < maior - 1 || await faltaAr(ctx, e)) return true;
		maior = Math.max(maior, e.vida);
		const deles = (await corpo.entidades(16, ["hostile"])).filter((x) => hostil(corpo, x) && Math.abs(x.y - e.y) < 10);
		if (deles.some((x) => noPlano(x, e) < 1.1 && Math.abs(x.y - e.y) < 1.5)) return true;
		if (deles.length > 0) perigo = Date.now();
		await acertarRelogio(ctx);
		const pilhas = await corpo.inventario();
		if (pode(e, Date.now() - perigo, melhorArma(pilhas) !== undefined)) break;
		if (Date.now() - v.contou.quando >= CONTAR_MS) {
			const tem = contar(pilhas), veio = ganhos(v.contou.tinha, tem);
			v.contou = { quando: Date.now(), tinha: tem };
			ctx.registrar(`fechado no chão em ${texto(e)}: ${veio ? `mais ${veio}` : e.vida <= VIDA_PARA_CAVAR ? `quieto, com ${Math.round(e.vida)} de vida` : pilhas.length >= MOCHILA_CHEIA ? "mochila cheia, cavo devagar" : "nada de novo"}`);
		}
		// Antes de comer: a carne crua que ele engoliria agora enche três vezes mais assada.
		const reserva = reservaDoServico(ctx);
		const peca = Date.now() > oficina && pilhas.length < MOCHILA_CHEIA ? proximaPeca(contar(pilhas), {
			fome: e.fome, vestido: await corpo.vestido(), ultima: (faltaClarear(ctx) ?? Infinity) < 3 * 60_000, ...(reserva ? { reserva } : {}),
		}) : undefined;
		if (peca) {
			oficina = Date.now() + 60_000;
			if (await nicho(ctx, v, nichosPara(peca, contar(pilhas))) && await fazerFechado(ctx, peca)) oficina = 0;
			// O que ficou de pé no nicho é parede.
			const cheias = (await corpo.blocos([...v.abertas.values()].filter((c) => distancia(c, pes(e)) < 4))).filter(temBloco);
			for (const c of cheias) v.abertas.delete(chave(c));
			if (!(await solidos(ctx, casca(v.abertas)))) return true;
			await ctx.respirar(60);
			continue;
		}
		if (e.fome < 18 && pilhas.length > 0) await comer(ctx);
		if (e.vida <= VIDA_PARA_CAVAR && !fugirDe) {
			// O túnel escuro atrás dele também cria bicho: fica só com a célula em que cabe.
			if (!quieto) await taparAtras(ctx, v);
			quieto = true;
			await ctx.respirar(1000);
			continue;
		}
		quieto = false;
		if (Date.now() < v.proximo) {
			await ctx.respirar(1000);
			continue;
		}
		const p = pes(e);
		if (v.alvo && distancia(centro(v.alvo), e) < 1.8) v.alvo = undefined;
		if (!v.alvo && !fugirDe && Date.now() > procurar) {
			v.alvo = await minerioPerto(ctx, v, e, v.semCaminho);
			procurar = Date.now() + 10_000;
			v.teimou = 0;
		}
		const alvo = fugirDe ? undefined : v.alvo;
		const superficie = alturaEm(v.dimensao, p) ?? v.casa.y + 3;
		const desce = !fugirDe && (faltaClarear(ctx) ?? 0) > NOITE_PARA_DESCER_MS && pilhas.some((x) => /^(?:stone|copper|iron|diamond|netherite)_pickaxe$/.test(x.item)) && !(await armadurado(ctx));
		const fundo = desce ? Math.min(superficie - FUNDO, ONDE_HA_FERRO) : superficie - FUNDO;
		const dy = alvo ? Math.sign(alvo.y - p.y) as -1 | 0 | 1 : p.y > fundo ? -1 : 0;
		const raio = raioDaNoite(faltaClarear(ctx));
		const longe = (i: number) => {
			const c = mais(p, LADOS[i]![0] * 6, 0, LADOS[i]![1] * 6);
			if (fugirDe) return noPlano(fugirDe, c) + (i === v.rumo ? 3 : 0);
			return alvo ? -noPlano(mais(p, LADOS[i]![0], 0, LADOS[i]![1]), alvo) : (i === v.rumo ? 6 : 0) + Math.min(12, ...deles.map((d) => noPlano(d, c))) - Math.max(0, noPlano(c, v.casa) - raio) * 4;
		};
		const ordem = [0, 1, 2, 3].toSorted((a, b) => longe(b) - longe(a));
		let fez = 0;
		for (const altura of dy === 0 ? [0, -1, 1] as const : [dy, 0, -dy as -1 | 1] as const) for (const i of ordem) {
			fez ||= await passo(ctx, v, i, altura, false);
			if (fez) { v.rumo = i; break; }
		}
		// Abaixo de zero vem a lava, e a subida já custa a manhã.
		if (p.y > 0) fez ||= await descer(ctx, v, false);
		const tem = contar(pilhas);
		// Do lado de um barranco ou de uma caverna, a pedra boa fica atrás de uma parede furada: cava e tapa. Com alguém lá fora, não.
		const tampa = fez || fugirDe || deles.length > 0 ? undefined : BLOCOS_COMUNS.find((b) => (tem.get(b) ?? 0) > FUROS_A_TAPAR * 2);
		if (tampa) for (const altura of dy > 0 ? [1, 0, -1] as const : [-1, 0, 1] as const) for (const i of ordem) {
			if (!fez && (fez = await passo(ctx, v, i, altura, false, tampa)) > 0) v.rumo = i;
		}
		// Só pedra em volta e nada na mão: devagar, mas sem ficar parado.
		if (!fez) for (const i of ordem) if ((fez ||= await passo(ctx, v, i, 0, true)) > 0) break;
		const andou = !fez && await voltar(ctx, v, v.visitas);
		if (fez) {
			v.rendeu = Date.now();
			v.travado = undefined;
		} else if (v.travado === undefined && !fugirDe && Date.now() - v.rendeu >= TRAVADO_MS) {
			// Andar de um lado para o outro no próprio túnel não é trabalho.
			v.travado = Date.now();
			ctx.registrar(`fechado em ${texto(e)} e não há para onde cavar: ${await oQueImpede(ctx, v, p)}`);
			if (largar) return true;
		}
		if (alvo && (v.teimou += fez ? 1 : 6) > 40) {
			v.semCaminho.add(chave(alvo));
			v.alvo = undefined;
		}
		if (fez && ++v.passos >= TAPAR_A_CADA) {
			v.passos = 0;
			v.visitas.clear();
			await taparAtras(ctx, v);
		} else if (fez && v.passos === TAPAR_A_CADA / 2 && (tem.get("torch") ?? 0) >= 4 && v.abertas.has(chave(p)) && pes(await corpo.estado()).y === p.y) {
			await colocar(ctx, p, "torch");
		}
		// Já voltou pelo túnel inteiro mais de uma vez: ali não há mais por onde.
		v.proximo = andou ? Date.now() + ((v.visitas.get(chave(p)) ?? 0) > 2 ? 5_000 : 300) : !fez ? Date.now() + TRAVADO_MS / 4 : (!alvo && (tem.get("cobblestone") ?? 0) >= PEDRA_QUE_BASTA) || pilhas.length >= MOCHILA_CHEIA ? Date.now() + DEVAGAR_MS : 0;
		await ctx.respirar(60);
	}
	esquecerBecos(ctx);
	if (calado) return true;
	ctx.registrar(`saio de onde me fechei depois de ${Math.round((Date.now() - inicio) / 1000)} s, com ${ganhos(antes, contar(await corpo.inventario())) || "nada de novo"}`);
	return true;
}
const ganhos = (antes: ReadonlyMap<string, number>, agora: ReadonlyMap<string, number>): string =>
	[...agora].map(([i, n]) => [i, n - (antes.get(i) ?? 0)] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([i, n]) => `${n} ${i}`).join(", ");

/** O que há em volta dele, para o diário: sem isto, de fora só se vê alguém parado. */
async function oQueImpede(ctx: Contexto, v: Vao, p: Pos): Promise<string> {
	const obra = deObra(ctx, v.dimensao, v.casa);
	const volta = (await ctx.corpo.blocos([mais(p, 0, 2, 0), mais(p, 0, -1, 0), ...LADOS.flatMap(([x, z]) => [mais(p, x, 0, z), mais(p, x, 1, z)])], true)).filter((b) => !v.abertas.has(chave(b)));
	const conta = new Map<string, number>();
	for (const b of volta) {
		const que = obra(b) ? "terreno ou obra da vila" : /water|lava/.test(b.id) ? b.id : !temBloco(b) ? "vão aberto" : !vale(b, true) ? `${b.id} que não sai com o que tenho` : "pedra com um vão ou uma obra atrás";
		conta.set(que, (conta.get(que) ?? 0) + 1);
	}
	return [...conta].sort((a, b) => b[1] - a[1]).map(([q, n]) => `${n} ${q}`).join(", ");
}

/** Está à vista do que anda na superfície: sem uns blocos de chão por cima, e fora de qualquer casa. */
/** A cama dele a esta distância, debaixo de um teto: é o dormitório, seja quem for que o construiu. */
const CAMA_AO_PE = 6;
export async function emCasa(ctx: Contexto, e: Estado): Promise<boolean> {
	const cama = ctx.memoria.guardado<Pos | null>("cama");
	if (!cama || distancia(centro(cama), e) > CAMA_AO_PE) return false;
	const p = pes(e);
	return (await ctx.corpo.blocos(Array.from({ length: 6 }, (_, i) => mais(p, 0, i + 2, 0)))).some((b) => temBloco(b) && !FOLHAGEM.test(b.id));
}

/** Encostado na parede do lado de fora ele não é perigo: só conta quem está à vista. */
export async function entrouAlguem(ctx: Contexto, e: Estado): Promise<boolean> {
	for (const x of await ctx.corpo.entidades(6, ["hostile"])) if (hostil(ctx.corpo, x) && await naMira(ctx, x, e)) return true;
	return false;
}

/** Entre uma tentativa de deitar e outra. */
const DEITAR_DE_NOVO_MS = 20_000;
/** Já está no dormitório: ali não cava nem tapa nada. Deita, que com todos na cama a noite acaba; sem dar, espera. */
async function passarANoiteEmCasa(ctx: Contexto, perdas: Perdas | undefined, pode: () => boolean): Promise<boolean> {
	const { corpo } = ctx;
	const inicio = Date.now();
	let deitar = 0;
	let maior = 0;
	fechados.add(corpo);
	try {
		ctx.registrar("é noite e estou no dormitório: fico aqui até clarear");
		while (!pode() && Date.now() - inicio < TETO_MS) {
			const e = await corpo.estado();
			await perdas?.ver(ctx, e);
			if (e.vida <= 0) throw new Morreu("morri no dormitório");
			// Algo o acertou, ou entrou alguém: os outros reflexos cuidam.
			if (e.vida < maior - 1 || await faltaAr(ctx, e) || await entrouAlguem(ctx, e)) return true;
			maior = Math.max(maior, e.vida);
			await acertarRelogio(ctx);
			if (e.fome < 18) await comer(ctx);
			if (Date.now() > deitar) {
				if (await dormirNaCama(ctx)) return true;
				deitar = Date.now() + DEITAR_DE_NOVO_MS;
			}
			await ctx.respirar(1000);
		}
	} finally {
		fechados.delete(corpo);
	}
	return true;
}

async function exposto(ctx: Contexto, e: Estado): Promise<boolean> {
	if (e.y < (alturaEm(e.dimensao, e) ?? -Infinity) - 10) return false;
	const p = pes(e);
	const acima = (await ctx.corpo.blocos(Array.from({ length: 10 }, (_, i) => mais(p, 0, i + 2, 0)))).filter((b) => temBloco(b) && !FOLHAGEM.test(b.id)).length;
	if (acima >= 3) return false;
	return acima === 0 || !protegidas(ctx, e.dimensao).some((c) => dentroDe(c, e));
}

/** Parar, cavar três blocos e pôr a tampa leva uns cinco segundos; um zumbi anda dois blocos e meio em cada um, e cai no poço atrás dele. */
export const FOLGA_PARA_CAVAR = 15;
/** Onde a tampa tem em que se apoiar bastam dois blocos: vale andar um pouco até lá. */
const PRECO_DO_FUNDO = 3;
/**
 * O chão mais perto em que dá para se enterrar: três blocos que saem com o que ele tem, e tudo firme em volta. Longe, olha uma
 * coluna a cada duas ou três: ler tudo levaria segundos. Com `seguir`, só onde dá para continuar cavando depois de fechado.
 */
export async function ondeCavar(ctx: Contexto, e: Estado, raio: number, temBlocos = true, serve: (c: Pos) => boolean = () => true, seguir = false): Promise<Pos | undefined> {
	const p = pes(e);
	const obra = deObra(ctx, e.dimensao);
	const vistos = new Map<string, Bloco>();
	const ler = async (ps: readonly Pos[]) => {
		const faltam = ps.filter((c) => !vistos.has(chave(c)));
		const partes = await Promise.all(Array.from({ length: Math.ceil(faltam.length / 500) }, (_, i) => ctx.corpo.blocos(faltam.slice(i * 500, i * 500 + 500), true)));
		for (const x of partes.flat()) vistos.set(chave(x), x);
	};
	const ver = (c: Pos) => vistos.get(chave(c));
	const vazio = (c: Pos) => { const x = ver(c); return x !== undefined && x.carregado && x.altura === 0 && !/water|lava|fire/.test(x.id); };
	const passo = raio > 12 ? 3 : raio > 4 ? 2 : 1;
	// Do alto de uma árvore ou de um morro, o chão bom pode estar bem abaixo.
	const [cima, baixo] = raio > 4 ? [6, 18] : [2, 3];
	const colunas: Pos[] = [];
	for (let x = -raio; x <= raio; x += passo) for (let z = -raio; z <= raio; z += passo) if (Math.hypot(x, z) <= raio) colunas.push(mais(p, x, 0, z));
	await ler(colunas.flatMap((c) => Array.from({ length: cima + baixo + 2 }, (_, i) => mais(c, 0, i - baixo - 1, 0))));
	const custo = (c: Pos) => Math.hypot(c.x - p.x, c.z - p.z) + Math.abs(c.y - p.y) * 1.5;
	// Boiando, o que há de seco mais abaixo é caverna debaixo do fundo do mar.
	const fundo = e.naAgua ? p.y - 1 : -Infinity;
	const pisos = colunas.flatMap((c) => Array.from({ length: cima + baixo }, (_, i) => mais(c, 0, cima - 1 - i, 0)))
		.filter((c) => c.y >= fundo && vazio(c) && vazio(mais(c, 0, 1, 0)) && temBloco(ver(mais(c, 0, -1, 0))) && !FOLHAGEM.test(ver(mais(c, 0, -1, 0))!.id) && serve(c))
		.sort((x, y) => custo(x) - custo(y)).slice(0, 80);
	for (let i = 0; i < pisos.length; i += 20) {
		const lados = (q: Pos) => LADOS.map(([x, z]) => mais(q, x, 0, z));
		await ler(pisos.slice(i, i + 20).flatMap((c) => [0, -1, -2, -3, -4].flatMap((h) => [mais(c, 0, h, 0), ...lados(mais(c, 0, h, 0))])));
		const vez = pisos.slice(i, i + 20).map((c) => {
			const rasa = lados(c).some((q) => ver(q)?.altura === 1);
			return { c, rasa, custo: custo(c) + (rasa ? 0 : PRECO_DO_FUNDO), poco: (rasa ? [-1, -2] : [-1, -2, -3]).map((h) => mais(c, 0, h, 0)) };
		}).sort((x, y) => x.custo - y.custo);
		// No poço raso, dos lados há só o céu por cima: com água logo abaixo ele não sai do lugar até clarear.
		const beco = (c: Pos) => ![mais(c, 0, -3, 0), mais(c, 0, -4, 0), ...lados(mais(c, 0, -3, 0))].every((q) => temBloco(ver(q)));
		const bom = vez.find(({ c, rasa, poco }) => !(seguir && rasa && beco(c)) && !lados(c).some((q) => /lava|fire/.test(ver(q)?.id ?? "")) && temBloco(ver(mais(c, 0, -poco.length - 1, 0))) && !poco.some(obra) && (temBlocos || poco.some((q) => viraTampa(ver(q))))
			&& poco.every((q) => { const x = ver(q); return temBloco(x) && vale(x!, false) && x!.dureza <= 2 && !DE_ALGUEM.test(x!.id) && LADOS.every(([sx, sz]) => temBloco(ver(mais(q, sx, 0, sz)))); }));
		if (bom) return bom.c;
	}
	return undefined;
}

/** Baús a estes passos não são viagem. */
const ENTREGA_AO_LADO = 12;
const RODADA_MS = 45_000;

/**
 * De noite e sem a armadura inteira, subir com o que juntou até um baú a céu aberto é o que mais mata: a entrega espera o sol.
 * Com armadura, só vai quem está inteiro.
 */
export async function entregaEsperaODia(ctx: Contexto, baus: readonly Pos[]): Promise<boolean> {
	return baus.length > 0 && servicoEsperaODia(ctx, baus);
}

/** O mesmo para qualquer serviço da equipe na superfície. `onde`: os lugares a que ele vai, se são sabidos. */
export async function servicoEsperaODia(ctx: Contexto, onde: readonly Pos[] = []): Promise<boolean> {
	if (!ctx.equipe) return false;
	await acertarRelogio(ctx);
	if (eNoite(ctx) !== true) return false;
	const e = await ctx.corpo.estado();
	if (e.dimensao !== "overworld" || Math.min(Infinity, ...onde.map((b) => distancia(b, e))) <= ENTREGA_AO_LADO) return false;
	return !(await armadurado(ctx)) || e.vida < e.vidaMaxima - 4;
}

/** Uma rodada de trabalho fechado, onde quer que ele esteja. `false`: ali não dá para se fechar. */
export async function renderDeNoite(ctx: Contexto, ms = RODADA_MS): Promise<boolean> {
	const fim = Date.now() + ms;
	const pode = () => eNoite(ctx) !== true || Date.now() >= fim;
	if (await emCasa(ctx, await ctx.corpo.estado())) return passarANoiteEmCasa(ctx, undefined, pode);
	if (await trabalharFechado(ctx, { calado: true, pode })) return true;
	const onde = await acharOnde(ctx, await ctx.corpo.estado(), [4, 12], undefined, true);
	if (!onde || !(await enterrarSe(ctx, onde))) return false;
	return trabalharFechado(ctx, { calado: true, pode });
}

async function acharOnde(ctx: Contexto, e: Estado, raios: readonly number[], serve?: (c: Pos) => boolean, seguir = false): Promise<Pos | undefined> {
	const itens = contar(await ctx.corpo.inventario());
	const temBlocos = BLOCOS_COMUNS.some((b) => (itens.get(b) ?? 0) > 0);
	const nao = recusados.get(ctx.corpo);
	for (const raio of raios) {
		const onde = await ondeCavar(ctx, e, raio, temBlocos, (c) => (nao?.get(chave(c)) ?? 0) < Date.now() && (serve?.(c) ?? true), seguir);
		if (onde) return onde;
	}
	return seguir ? acharOnde(ctx, e, raios, serve) : undefined;
}

/** Vai até lá e se fecha no chão. `false` se alguém o acertou ou chegou perto demais antes disso. */
async function enterrarSe(ctx: Contexto, onde: Pos, perdas?: Perdas): Promise<boolean> {
	const e = await ctx.corpo.estado();
	if (noPlano(centro(onde), e) > 0.6) {
		// Se não chegar no tempo de uma caminhada direta, há algo no meio: ali parado ele é o alvo.
		const prazo = 1_500 + distancia(centro(onde), e) * 400;
		if (!(await ctx.corpo.ir({ ...centro(onde), y: onde.y }, { alcance: 0.4, cavar: false, empilhar: false, segundos: 12 }))) return naoServiu(ctx, onde);
		await esperarAte(ctx, prazo, async () => {
			const [n, agora] = await Promise.all([ctx.corpo.navegacao(), ctx.corpo.estado()]);
			await perdas?.ver(ctx, agora);
			return !n.ativa || agora.vida < e.vida - 1 || (noPlano(centro(onde), agora) < 0.6 && Math.abs(agora.y - onde.y) < 0.6);
		});
		await ctx.corpo.parar();
		const agora = await ctx.corpo.estado();
		if (agora.vida <= 0) throw new Morreu("morri procurando onde me enterrar");
		if (agora.vida < e.vida - 1) return false;
		if (noPlano(centro(onde), agora) > 1 || Math.abs(agora.y - onde.y) > 1) return naoServiu(ctx, onde);
	}
	// No meio do poço, com um zumbi caindo junto, não há saída: ainda dá para correr.
	const colados = (await ctx.corpo.entidades(FOLGA_PARA_CAVAR - 2, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 6);
	if (colados.length > 0) return false;
	try {
		await abrigar(ctx);
	} catch (x) {
		naoServiu(ctx, onde);
		throw x;
	}
	return true;
}
/** Lugares a que não chegou ou que não fecharam: por um minuto, outro. */
const recusados = new WeakMap<object, Map<string, number>>();
function naoServiu(ctx: Contexto, onde: Pos): false {
	const m = recusados.get(ctx.corpo) ?? new Map<string, number>();
	recusados.set(ctx.corpo, m.set(chave(onde), Date.now() + 60_000));
	return false;
}

/** Longe assim, o chão já é outro. */
const OUTRO_CHAO = 8;
/** Entre uma mudança de buraco e outra. */
const MUDAR_DE_NOVO_MS = 60_000;
const mudou = new WeakMap<object, number>();
/** Onde se fechou não há por onde cavar: com calma em volta, sai e se fecha em outro chão. Senão espera ali, e a vigia sabe que é à toa. */
async function outroLugar(ctx: Contexto, perdas: Perdas | undefined, clareou: () => boolean): Promise<boolean> {
	const e = await ctx.corpo.estado(), daqui = pes(e);
	const bravos = (await ctx.corpo.entidades(24, ["hostile"])).some((x) => hostil(ctx.corpo, x) && x.y > e.y - 4);
	if (!bravos && e.vida > VIDA_PARA_CAVAR && Date.now() - (mudou.get(ctx.corpo) ?? -Infinity) > MUDAR_DE_NOVO_MS) {
		mudou.set(ctx.corpo, Date.now());
		const onde = await acharOnde(ctx, { ...e, y: (alturaEm(e.dimensao, e) ?? e.y + POCO) + 1 }, [16, 24], (c) => noPlano(c, daqui) >= OUTRO_CHAO, true);
		if (onde) {
			ctx.registrar(`vou me fechar em outro chão, em ${texto(onde)}`);
			try {
				await irPara(ctx, centro(onde), { alcance: 1.5, prazo: 30 });
				if (await enterrarSe(ctx, onde, perdas)) return trabalharFechado(ctx, { ...(perdas ? { perdas } : {}), pode: clareou });
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				ctx.registrar(x.message);
			}
			return true;
		}
	}
	return trabalharFechado(ctx, { ...(perdas ? { perdas } : {}), pode: clareou });
}

/**
 * Escureceu e ele está ao relento sem a armadura inteira: entra no chão ali mesmo e trabalha fechado até clarear. Devolve
 * `false` se não era o caso, ou se não achou onde.
 */
export async function noiteAdentro(ctx: Contexto, e: Estado, { perdas, aVista = false, longeDe }: { perdas?: Perdas; aVista?: boolean; longeDe?: Pos | undefined } = {}): Promise<boolean> {
	if (e.dimensao !== "overworld") return false;
	const clareou = () => eNoite(ctx) !== true;
	const trabalhar = async (): Promise<boolean> => {
		const fez = await trabalharFechado(ctx, { ...(perdas ? { perdas } : {}), largar: true, pode: clareou });
		return fez && !clareou() && vaos.get(ctx.corpo)?.travado !== undefined ? outroLugar(ctx, perdas, clareou) : fez;
	};
	if (!aVista && await emCasa(ctx, e)) return passarANoiteEmCasa(ctx, perdas, clareou);
	if (await vaoFechado(ctx)) return trabalhar();
	if (!(await exposto(ctx, e))) {
		// Debaixo da terra, mas a caminho da superfície: com pouca vida, chegar lá em cima agora é morrer.
		if (aVista || e.vida > VIDA_PARA_CAVAR || protegidas(ctx, e.dimensao).some((c) => dentroDe(c, e, 2))) return false;
		ctx.registrar("é noite, estou ferido e já estou debaixo da terra: fecho-me aqui até clarear");
		await ctx.corpo.parar();
		await ctx.corpo.fechar();
		await abrigar(ctx);
		return trabalhar();
	}
	// Com eles à vista, só um chão a que ele chegue bem antes deles.
	const deles = aVista ? (await ctx.corpo.entidades(24, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 10) : [];
	if (!aVista) {
		// Perto da vila, a casa que já fecha serve melhor que um buraco: enterrar-se é para quem está longe.
		if (await noRefugio(ctx, e, { perdas, pode: clareou, marcar: (dentro) => void (dentro ? fechados.add(ctx.corpo) : fechados.delete(ctx.corpo)) }) === "ficou") return true;
		await madeiraAntesDoChao(ctx, await ctx.corpo.estado());
		e = await ctx.corpo.estado();
	}
	const onde = await acharOnde(ctx, e, aVista ? [4, 12] : [4, 12, 24], (c) => !(longeDe && noPlano(longeDe, c) < 4) && deles.every((x) => noPlano(x, c) - noPlano(e, c) / 2 >= FOLGA_PARA_CAVAR), !aVista);
	if (!onde && aVista) return false;
	ctx.registrar(onde ? "escureceu e estou sem armadura: entro no chão e trabalho fechado até clarear" : "escureceu, estou sem armadura e não vejo chão em que dê para me enterrar por perto");
	if (!onde) return false;
	await ctx.corpo.parar();
	await ctx.corpo.fechar();
	if (!(await enterrarSe(ctx, onde, perdas))) return false;
	ctx.registrar(`fechado em ${texto(await ctx.corpo.estado())}`);
	return trabalhar();
}
