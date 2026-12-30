import type { Caixa2, Obra, Rumo } from "@golem/construcao";
import type { Bloco, Pilha, Pos } from "@golem/corpo";
import { COMIDAS, type Pedido, Planejador, SemPlano } from "@golem/planejador";
import { centro, chave, type Contexto, contar, distancia, esperarAte, Falha, Interrompida, mais, noPlano, olhos, pes, texto } from "./contexto.ts";
import { executarPasso } from "./executar.ts";
import { buscarFornada, colocar, fundir, marcarMeu } from "./fabricar.ts";
import { fornadas, mesmaFornalha } from "./fornadas.ts";
import { guardarNoBau, meusBaus } from "./guardar.ts";
import { abrirEspaco, arrumarBarra, BARRA, BLOCOS_COMUNS, segurar, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, conhecerVeio, quebrar, temBloco, vizinhos } from "./minerar.ts";
import { aguardarTrajeto, DE_ALGUEM, irPara } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { estacoes, intocavel } from "./protegidas.ts";
import { abrigar, recuperar } from "./sobreviver.ts";

/**
 * A mina da vila: uma escada em caracol que desce de dentro da casa da boca e, em cada altura boa, um corredor
 * com ramais. Tudo fica embaixo do lote e do que vem atrás dele. Os caminhos se guardam como letras, uma por passo:
 * `n`, `s`, `l` e `o` dizem o rumo, e a maiúscula desce um bloco.
 */

/** Um corredor e o que já se fez dele. */
export interface Galeria {
	y: number;
	/** Comprimento em que fica pronta. */
	ate: number;
	/** Em que degrau da escada ela começa. Ausente, a escada ainda não chegou lá. */
	saida?: number;
	letras: string;
	/** O trecho já decidido e ainda por cavar. */
	plano: string;
	/** De onde saem os ramais e o comprimento do da esquerda e do da direita; -1, por fazer. */
	nos: [onde: number, esquerda: number, direita: number][];
	/** Quanto já se abriu do ramal que está por fazer. */
	meio?: number;
	/** Onde está a última tocha. */
	luz: number;
	fim?: true;
}
export interface Andamento {
	/** Para onde os corredores crescem. */
	rumo: string;
	escada: string;
	plano: string;
	luz: number;
	galerias: Galeria[];
	barrados: number;
	/** Onde há tocha: um veio atrás da parede pode derrubar alguma. */
	tochas: Pos[];
	/** Escadas que não deram em nada, do topo até a ponta: ele voltou uns degraus e seguiu por outro lado. */
	becos?: string[];
	/** Embaixo é tudo lava, água ou rocha-mãe: a escada parou aqui. */
	fundo?: true;
	adotada?: true;
	/** Os baús da casa encheram. */
	cheia?: true;
}
/** `subsolo`: numa vila, onde ela pode cavar sem passar embaixo do que é dos outros. */
export type Mina = Obra & { mina?: Andamento; subsolo?: Caixa2[] };

/** Onde o ferro e o diamante mais aparecem. Mais fundo que isto vem a rocha-mãe. */
const FERRO = 16;
const DIAMANTE = -54;
const COMPRIMENTO = 24;
const ALTO_DA_ESCADA = 3;
const ALTO_DO_CORREDOR = 2;
/** O lado do caracol: em uma volta desce 16 blocos, e cabe embaixo da casa. */
const LANCE = 4;
/** Entre um ramal e o próximo ficam dois blocos: dali se vê toda a rocha do meio. */
const ENTRE_RAMAIS = 3;
const RAMAL = 8;
/** A luz da tocha anda 13 blocos. Na escada, cada degrau conta dois, e a ponta também não pode ficar escura. */
const LUZ_NA_ESCADA = 6;
const LUZ_NO_CORREDOR = 6;
/** Quanto os túneis se afastam para os lados do meio da casa. */
const LARGURA = 16;
const RESERVA = 12;
/** Barrado, quantos blocos ele sobe para tentar outro lado, a mais a cada vez, e quantas vezes. */
const RECUO = 8;
const RECUOS = 5;
/** A que distância, para os lados, um beco deixa de valer. */
const LONGE_DO_BECO = 16;
const VIDA_BAIXA = 8;
const TRECHO_ANDADO = 10;
const NA_FORNALHA = 16;
const PERTO_DO_VEIO = 14;
const LIQUIDO = /^(water|lava|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;
const CAI = /^(gravel|sand|red_sand|suspicious_\w+|\w+_concrete_powder)$/;
const MINERIO = /_ore$/;
const FICA = /_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots|bed|planks)$|^(torch|stick|crafting_table|bucket|water_bucket|shield)$/;
const FERRO_OU_MELHOR = /^(iron|diamond|netherite)_pickaxe$/;
const FICAM = new Map([["cobblestone", 64], ["coal", 24], ["charcoal", 24]]);
/** O que se funde, do mais útil ao menos. */
const CRUS = [["raw_iron", "iron_ingot"], ["raw_gold", "gold_ingot"], ["raw_copper", "copper_ingot"]] as const;

const LADO: Readonly<Record<string, readonly [x: number, z: number, rumo: Rumo]>> = { n: [0, -1, "north"], l: [1, 0, "east"], s: [0, 1, "south"], o: [-1, 0, "west"] };
const GIRO = "nlso";
const letraDe = (r: Rumo) => [...GIRO].find((l) => LADO[l]![2] === r)!;
const virar = (letra: string, v: number) => GIRO[(GIRO.indexOf(letra.toLowerCase()) + v + 4) % 4]!;
const desce = (letra: string) => letra !== letra.toLowerCase();
const seguir = (p: Pos, letra: string): Pos => { const [x, z] = LADO[letra.toLowerCase()]!; return mais(p, x, desce(letra) ? -1 : 0, z); };
const celulasDe = (p: Pos, alto: number) => Array.from({ length: alto }, (_, i) => mais(p, 0, alto - 1 - i, 0));
/** O piso primeiro, o teto por último: cada um serve de apoio ao seguinte. */
const voltaDe = (celulas: readonly Pos[]) => {
	const minhas = new Set(celulas.map(chave));
	return [...new Map(celulas.flatMap(vizinhos).filter((v) => !minhas.has(chave(v))).map((v) => [chave(v), v])).values()].sort((a, b) => a.y - b.y);
};

/** Onde se pisa antes do primeiro degrau, e para que lado ele desce: a boca é a falha no piso da casa. */
function bocaDa(o: Obra): { topo: Pos; rumo: string; giro: number } {
	const { blocos, vazios, entrada, tamanho } = o.projeto!;
	const rumo = letraDe(entrada.rumo);
	const [dx, dz] = LADO[rumo]!;
	const piso = new Set(blocos.filter((b) => b.y === 0).map(chave));
	const longe = (p: Pos) => (p.x - entrada.x) * dx + (p.z - entrada.z) * dz;
	const [boca] = vazios.filter((v) => v.y === 1 && longe(v) >= 2 && !piso.has(chave({ ...v, y: 0 }))).sort((a, b) => longe(a) - longe(b));
	if (!boca) throw new Falha("esta casa não tem boca de mina");
	const [lx, lz] = LADO[virar(rumo, 1)]!;
	const giro = ((tamanho.x - 1) / 2 - boca.x) * lx + ((tamanho.z - 1) / 2 - boca.z) * lz >= 0 ? 1 : -1;
	return { topo: mais(o.origem!, boca.x - dx, 1, boca.z - dz), rumo, giro };
}

/** `rumo`: para onde os corredores crescem. Sem ele, para os fundos da casa. */
export function comecarMina(o: Mina, rumo?: Rumo): Andamento {
	const galeria = (y: number): Galeria => ({ y, ate: COMPRIMENTO, letras: "", plano: "", nos: [], luz: -LUZ_NO_CORREDOR });
	return o.mina ??= { rumo: rumo ? letraDe(rumo) : bocaDa(o).rumo, escada: "", plano: "", luz: 3 - LUZ_NA_ESCADA, barrados: 0, tochas: [], galerias: [galeria(FERRO), galeria(DIAMANTE)] };
}

/** Mais corredor em cada andar, para uma mina que já ficou pronta. */
export function alongarMina(o: Mina, blocos = COMPRIMENTO): void {
	for (const g of comecarMina(o).galerias) {
		g.ate += blocos;
		delete g.fim;
	}
}

/** Os dois corredores já têm o comprimento combinado. */
export const minaAcabada = (o: Mina): boolean => o.mina !== undefined && o.mina.galerias.every((g) => g.fim);

/** Quanto já se cavou, para contar a uma pessoa. */
export function descreverMina(o: Mina): string {
	const { escada, galerias } = comecarMina(o);
	const desceu = [...escada].filter(desce).length;
	if (desceu === 0) return "A escada ainda não começou a descer.";
	const corredores = galerias.filter((g) => g.letras).map((g) => `um corredor de ${g.letras.length} blocos na altura ${g.y}`);
	return `A escada desce ${desceu} blocos${corredores.length > 0 ? `, com ${corredores.join(" e ")}` : ""}.`;
}

interface No { p: Pos; pai: No | undefined; alto: number }

/** Tudo o que já está aberto, e como se anda por ali. */
class Tuneis {
	readonly topo: No;
	readonly nos: No[];
	readonly abertas = new Set<string>();
	/** Onde se pisa: minério ali fica, senão a volta teria um buraco. */
	readonly pisos = new Set<string>();
	/** O passo que está sendo aberto: ali não vai pedra. */
	abrindo = new Set<string>();
	/** O pé da escada e a ponta de cada corredor. */
	pe: No;
	readonly pontas = new Map<Galeria, No>();
	/** A ponta do ramal deixado pela metade. */
	readonly ramais = new Map<Galeria, No>();
	/** Onde já se viu que não há passagem. */
	readonly becos = new Set<string>();
	readonly #pontasDosBecos: Pos[] = [];
	/** Tirou um veio: as paredes e as tochas daqui precisam de uma olhada. */
	mexeu = false;
	/** O piso da casa. Do que há acima dele cuida a obra. */
	readonly piso: number;
	readonly #lote: { meio: Pos; rumo: string; atras: number };
	readonly #subsolo: readonly Caixa2[] | undefined;

	constructor(o: Mina, m: Andamento) {
		const { topo } = bocaDa(o);
		this.topo = this.pe = { p: topo, pai: undefined, alto: ALTO_DO_CORREDOR };
		this.nos = [this.topo];
		this.piso = o.origem!.y;
		const { x, z } = o.projeto!.tamanho;
		this.#lote = { meio: mais(o.origem!, (x - 1) / 2, 0, (z - 1) / 2), rumo: m.rumo, atras: Math.max(x, z) / 2 };
		this.#subsolo = o.subsolo;
		const degraus = [this.topo];
		for (const l of m.escada) degraus.push(this.pe = this.abrir(seguir(this.pe.p, l), this.pe, ALTO_DA_ESCADA));
		for (const beco of m.becos ?? []) this.fechar(beco, degraus);
		for (const g of m.galerias) {
			if (g.saida === undefined) continue;
			const corredor = [degraus[g.saida]!];
			for (const l of g.letras) corredor.push(this.abrir(seguir(corredor.at(-1)!.p, l), corredor.at(-1), ALTO_DO_CORREDOR));
			this.pontas.set(g, corredor.at(-1)!);
			for (const [onde, ...lados] of g.nos) for (const [i, n] of lados.entries()) {
				const parado = n < 0 && lados.indexOf(-1) === i ? g.meio ?? 0 : 0;
				let no = corredor[onde]!;
				for (let k = 0; k < Math.max(n, parado); k++) no = this.abrir(seguir(no.p, virar(m.rumo, i === 0 ? -1 : 1)), no, ALTO_DO_CORREDOR);
				if (parado > 0) this.ramais.set(g, no);
			}
		}
	}

	/** Continua aberto, e dali se volta, mas a escada não passa mais por lá. */
	fechar(beco: string, escada: readonly No[]): void {
		let no = this.topo;
		for (const [i, l] of [...beco].entries()) {
			const p = seguir(no.p, l);
			const ja = this.nos.find((n) => chave(n.p) === chave(p));
			no = ja ?? this.abrir(p, no, ALTO_DA_ESCADA);
			if (ja === undefined || escada[i + 1] !== ja) this.becos.add(chave(p));
		}
		this.#pontasDosBecos.push(no.p);
	}
	/** Quanto este ponto já se afastou dos becos que ainda estão abaixo dele, até `LONGE_DO_BECO`. */
	folga(p: Pos): number {
		return Math.min(LONGE_DO_BECO, ...this.#pontasDosBecos.filter((b) => b.y <= p.y).map((b) => noPlano(b, p)));
	}
	abrir(p: Pos, pai: No | undefined, alto: number): No {
		for (const c of celulasDe(p, alto)) this.abertas.add(chave(c));
		this.pisos.add(chave(mais(p, 0, -1, 0)));
		const no = { p, pai, alto };
		this.nos.push(no);
		return no;
	}
	/** O ponto do túnel em que ele está. */
	em(e: Pos, raio = 2.5): No | undefined {
		const perto = (n: No) => distancia(mais(n.p, 0.5, 0, 0.5), e);
		const no = this.nos.reduce((a, b) => (perto(b) < perto(a) ? b : a));
		return perto(no) < raio ? no : undefined;
	}
	rota(de: No, ate: No): No[] {
		const subida = [de];
		for (let n = de.pai; n; n = n.pai) subida.push(n);
		const descida: No[] = [];
		let n: No | undefined = ate;
		while (n && !subida.includes(n)) {
			descida.unshift(n);
			n = n.pai;
		}
		return [...subida.slice(0, n ? subida.indexOf(n) + 1 : undefined), ...descida];
	}
	/** Embaixo do lote ou além dele, para o rumo em que a mina cresce. */
	noLote(p: Pos): boolean {
		if (this.#subsolo) return this.#subsolo.some((c) => p.x >= c.x && p.x < c.x + c.largura && p.z >= c.z && p.z < c.z + c.fundo);
		const { meio, rumo, atras } = this.#lote;
		const [[fx, fz], [lx, lz]] = [LADO[rumo]!, LADO[virar(rumo, 1)]!];
		const [x, z] = [p.x - meio.x, p.z - meio.z];
		return x * fx + z * fz >= -atras && Math.abs(x * lx + z * lz) <= LARGURA;
	}
	/**
	 * Dá para cavar por estas letras? Devolve quantos buracos seria preciso tapar. Não dá por líquido, pelo que é
	 * dos outros, nem encostando em outro pedaço da mina.
	 */
	custo(de: Pos, letras: string, alto: number, ver: (p: Pos) => Bloco | undefined, proibido: (p: Pos) => boolean): number | undefined {
		let furos = 0;
		let p = de;
		for (const l of letras) {
			const antes = p;
			p = seguir(p, l);
			if (this.becos.has(chave(p))) return undefined;
			const celulas = celulasDe(p, alto);
			if (celulas.every((c) => this.abertas.has(chave(c)))) continue;
			if (!this.noLote(p)) return undefined;
			for (const c of celulas) {
				if (c.y > this.piso) continue;
				const b = ver(c);
				if (!b?.carregado || LIQUIDO.test(b.id) || proibido(c) || b.altura > 0 && (b.dureza < 0 || b.dureza > 10 || DE_ALGUEM.test(b.id))) return undefined;
			}
			for (const v of voltaDe(celulas)) {
				if (v.y > this.piso) continue;
				const b = ver(v);
				if (!b?.carregado || LIQUIDO.test(b.id)) return undefined;
				const minha = this.abertas.has(chave(v));
				if (minha && ![antes, de].some((q) => q.x === v.x && q.z === v.z && Math.abs(q.y - v.y) <= ALTO_DA_ESCADA)) return undefined;
				if (!minha && !temBloco(b)) furos++;
			}
		}
		return furos;
	}
}

/** Lê estas células de uma vez só, em partes: a ponte recusa listas muito grandes. */
async function ler(ctx: Contexto, celulas: Iterable<Pos>): Promise<(p: Pos) => Bloco | undefined> {
	const lista = [...new Map([...celulas].map((p) => [chave(p), p])).values()];
	const partes = Array.from({ length: Math.ceil(lista.length / 200) }, (_, i) => ctx.corpo.blocos(lista.slice(i * 200, (i + 1) * 200)));
	const vistos = new Map((await Promise.all(partes)).flat().map((b) => [chave(b), b]));
	return (p) => vistos.get(chave(p));
}
const emVoltaDe = (de: Pos, letras: string, alto: number): Pos[] => {
	const r: Pos[] = [];
	for (let p = de, i = 0; i < letras.length; i++) {
		p = seguir(p, letras[i]!);
		const celulas = celulasDe(p, alto);
		r.push(...celulas, ...voltaDe(celulas));
	}
	return r;
};

const usos = (p: Pilha) => (p.resistencia === undefined ? 100 : p.resistencia - (p.desgaste ?? 0));
const picaretas = (pilhas: readonly Pilha[], boa = /_pickaxe$/) => pilhas.filter((p) => boa.test(p.item));
const pedras = (tem: ReadonlyMap<string, number>) => BLOCOS_COMUNS.reduce((s, i) => s + (tem.get(i) ?? 0), 0);

const estaEm = async (ctx: Contexto, p: Pos) => {
	const e = await ctx.corpo.estado();
	return chave(pes(e)) === chave(p) && e.noChao;
};

/** Rocha se cava com pedra: a picareta de ferro fica na mochila, para o minério que só sai com ela. */
async function trocarPicareta(ctx: Contexto, boa: boolean): Promise<boolean> {
	const pilhas = await ctx.corpo.inventario();
	const melhores = picaretas(pilhas, FERRO_OU_MELHOR);
	const [quero] = boa ? melhores : picaretas(pilhas, /^stone_pickaxe$/).sort((a, b) => a.espaco - b.espaco);
	if (!quero) return false;
	if (quero.espaco >= 9) await ctx.corpo.trocar(melhores.find((p) => p.espaco < 9)?.espaco ?? BARRA.picareta, quero.espaco);
	else if (!boa) {
		const sobra = melhores.find((p) => p.espaco < 9);
		if (!sobra) return true;
		const ocupados = new Set(pilhas.map((p) => p.espaco));
		await ctx.corpo.trocar(sobra.espaco, Array.from({ length: 27 }, (_, i) => i + 9).find((i) => !ocupados.has(i)) ?? 35);
	} else return true;
	await ctx.respirar(60);
	return true;
}

/** Um passo até a célula ao lado, já aberta. Com as teclas é mais rápido; se algo atrapalhou, o navegador resolve. */
async function andar(ctx: Contexto, para: Pos): Promise<boolean> {
	const { corpo } = ctx;
	const meio = centro(para);
	const e = await corpo.estado();
	if (distancia(e, { ...meio, y: para.y }) < 2.2 && para.y <= pes(e).y) {
		await corpo.olhar({ ...meio, y: e.y + 1.6 });
		await corpo.teclas({ frente: true });
		try {
			await esperarAte(ctx, 1500, async () => noPlano(await corpo.estado(), meio) < 0.25);
		} finally {
			await corpo.teclas({});
		}
		if (await esperarAte(ctx, 800, () => estaEm(ctx, para))) return true;
	}
	if (await corpo.ir({ ...meio, y: para.y }, { alcance: 0.6, cavar: false, empilhar: false, segundos: 10 })) await aguardarTrajeto(ctx, 10);
	return estaEm(ctx, para);
}

/** Tira o que caiu no túnel, como cascalho, e repõe o piso que falte. Fica no ponto vizinho. */
async function desobstruir(ctx: Contexto, t: Tuneis, no: No, motivo: Bloco | undefined): Promise<void> {
	ctx.registrar(`o túnel em ${texto(no.p)} ${motivo && motivo.altura > 0 ? "fechou" : "furou"}${motivo ? `, com ${motivo.id} em ${texto(motivo)}` : ""}: conserto`);
	for (let vez = 0, livre = 0; vez < 24 && livre < 2; vez++) {
		const fechada = (await ctx.corpo.blocos(celulasDe(no.p, no.alto))).find((b) => b.y <= t.piso && b.altura > 0);
		if (fechada) await quebrar(ctx, fechada);
		else livre++;
		// O que está em cima leva um instante para cair.
		if (!fechada || CAI.test(fechada.id)) await ctx.respirar(400);
	}
	// Por onde o cascalho caiu pode ter ficado um vão, com o que houver do outro lado.
	await tapar(ctx, t, voltaDe(celulasDe(no.p, no.alto)));
	// A fonte de água que entrou só sai com um bloco no lugar dela.
	for (const b of await ctx.corpo.blocos(celulasDe(no.p, no.alto))) {
		if (b.y > t.piso || b.estado !== "water[level=0]") continue;
		const tem = await tenho(ctx);
		const material = BLOCOS_COMUNS.find((i) => (tem.get(i) ?? 0) > 0);
		if (material && await colocar(ctx, b, material)) await quebrar(ctx, (await ctx.corpo.blocos([b]))[0]!);
	}
}

/** Areia ou cascalho neste teto, com água ou lava por cima: tirar um traz o resto. */
async function seguraLiquido(ctx: Contexto, t: Tuneis, teto: Pos): Promise<boolean> {
	const coluna = Array.from({ length: 24 }, (_, i) => mais(teto, 0, i, 0)).filter((p) => p.y <= t.piso);
	const ver = await ler(ctx, coluna.flatMap((p) => [p, ...vizinhos(p)]));
	for (const p of coluna) {
		if (!CAI.test(ver(p)?.id ?? "")) return LIQUIDO.test(ver(p)?.id ?? "");
		if (vizinhos(p).some((v) => LIQUIDO.test(ver(v)?.id ?? ""))) return true;
	}
	return false;
}

/** Anda pelos túneis até este ponto. De fora da mina, entra pela casa. */
async function irAte(ctx: Contexto, t: Tuneis, no: No): Promise<void> {
	if (await estaEm(ctx, no.p)) return;
	const e = await ctx.corpo.estado();
	let de = t.em(e);
	// Fora do mapa, mas lá embaixo: volta ao túnel mais perto. Ir até a casa abriria um atalho por todas as paredes.
	const vizinho = de || e.y >= t.piso - 1 ? undefined : t.em(e, PERTO_DO_VEIO);
	if (vizinho) {
		await irPara(ctx, centro(vizinho.p), { alcance: 0.6, prazo: 60 });
		t.mexeu = true;
		de = vizinho;
	}
	if (!de) {
		await irPara(ctx, centro(t.topo.p), { alcance: 1, prazo: 180 });
		de = t.topo;
	}
	const rota = t.rota(de, no);
	const ver = await ler(ctx, rota.flatMap((n) => [...celulasDe(n.p, n.alto), ...voltaDe(celulasDe(n.p, n.alto))]));
	const furo = (n: No) => voltaDe(celulasDe(n.p, n.alto)).find((v) => v.y <= t.piso && !t.abertas.has(chave(v)) && !temBloco(ver(v)));
	const dentro = (n: No) => celulasDe(n.p, n.alto).find((c) => c.y <= t.piso && (ver(c)?.altura ?? 0) > 0);
	for (let i = 1, ultimo = 0; i < rota.length; i++) {
		const ruim = rota[i] === t.topo ? undefined : dentro(rota[i]!) ?? furo(rota[i]!);
		if (!ruim && (i - ultimo < TRECHO_ANDADO || i === rota.length - 1)) continue;
		ultimo = ruim ? i - 1 : i;
		if (ultimo > 0 || !ruim) await irPara(ctx, centro(rota[ultimo]!.p), { alcance: ruim ? 0.6 : 1.2, prazo: 40, cavar: false });
		if (ruim) await desobstruir(ctx, t, rota[i]!, ver(ruim));
	}
	if (!(await estaEm(ctx, no.p))) await irPara(ctx, centro(no.p), { alcance: 0.6, prazo: 40, cavar: false });
	if (!(await estaEm(ctx, no.p))) await andar(ctx, no.p);
}

/** Um bloco só se põe encostado em outro. No meio do vazio, os que é preciso pôr antes, a partir da rocha mais próxima. */
async function apoiosPara(ctx: Contexto, t: Tuneis, p: Pos): Promise<Pos[]> {
	if ((await ctx.corpo.blocos(vizinhos(p))).some(temBloco)) return [];
	const caixa: Pos[] = [];
	for (let x = -4; x <= 4; x++) for (let y = -4; y <= 4; y++) for (let z = -4; z <= 4; z++) caixa.push(mais(p, x, y, z));
	const ver = await ler(ctx, caixa);
	const veio = new Map<string, Pos | undefined>([[chave(p), undefined]]);
	const fila = [p];
	for (const c of fila) {
		if (c !== p && vizinhos(c).some((v) => temBloco(ver(v)))) {
			const r: Pos[] = [];
			for (let q: Pos | undefined = c; q && q !== p; q = veio.get(chave(q))) r.push(q);
			return r;
		}
		for (const v of vizinhos(c)) {
			if (veio.has(chave(v)) || !ver(v) || t.abertas.has(chave(v)) || t.abrindo.has(chave(v)) || v.y > t.piso) continue;
			veio.set(chave(v), c);
			fila.push(v);
		}
	}
	return [];
}

/** Fecha com pedra o que ficou aberto em volta. `false`: sobrou água, lava ou um vão no piso. */
async function tapar(ctx: Contexto, t: Tuneis, celulas: readonly Pos[]): Promise<boolean> {
	const buracos = async () => (await ctx.corpo.blocos(celulas)).filter((b) => b.y <= t.piso && !t.abertas.has(chave(b)) && !temBloco(b));
	let faltam = await buracos();
	for (let vez = 0; vez < 2 && faltam.length > 0; vez++) {
		for (const b of faltam) {
			const tem = await tenho(ctx);
			const material = BLOCOS_COMUNS.find((i) => (tem.get(i) ?? 0) > 0);
			if (!material) break;
			for (const p of await apoiosPara(ctx, t, b)) await colocar(ctx, p, material);
			await colocar(ctx, b, material);
		}
		faltam = await buracos();
	}
	const baixo = Math.min(...celulas.map((c) => c.y));
	if (faltam.length > 0) ctx.registrar(`não consegui tapar ${faltam.length} em volta de ${texto(celulas[0]!)}, como ${faltam[0]!.id} em ${texto(faltam[0]!)}`);
	return !faltam.some((b) => LIQUIDO.test(b.id) || b.y === baixo);
}

/** Tira o veio até o fim e volta para `de`. O que tem líquido encostado, ou pede picareta melhor, fica. */
async function colherVeio(ctx: Contexto, t: Tuneis, inicio: Bloco, de: Pos): Promise<boolean> {
	const raso = inicio.id.replace("deepslate_", "");
	const veio = new Map<string, Pos>();
	await conhecerVeio(ctx, inicio, [raso, `deepslate_${raso}`], veio);
	let levou = 0;
	while (veio.size > 0) {
		const e = await ctx.corpo.estado();
		const [alvo] = [...veio.values()].sort((a, b) => distancia(olhos(e), centro(a)) - distancia(olhos(e), centro(b)));
		veio.delete(chave(alvo!));
		const [[visto], volta] = await Promise.all([ctx.corpo.blocos([alvo!], true), ctx.corpo.blocos(vizinhos(alvo!))]);
		const b = visto?.soltaItem === false && await trocarPicareta(ctx, true) ? (await ctx.corpo.blocos([alvo!], true))[0] : visto;
		if (!b || !MINERIO.test(b.id) || b.soltaItem === false || t.pisos.has(chave(b)) || b.y > t.piso || !t.noLote(b) || volta.some((v) => LIQUIDO.test(v.id)) || distancia(de, b) > 14) continue;
		if (distancia(olhos(e), centro(b)) > ALCANCE) {
			if (!(await ctx.corpo.ir(centro(b), { alcance: 2.5, cavar: true, empilhar: false, segundos: 20 }))) continue;
			await aguardarTrajeto(ctx, 20);
		}
		if (await quebrar(ctx, b)) levou++;
	}
	if (levou === 0) return false;
	ctx.registrar(`tirei ${levou} de ${raso} em ${texto(inicio)}`);
	await ctx.respirar(300);
	await apanhar(ctx, undefined, 5);
	// O veio pode tê-lo levado a um poço: dali se sai cavando e empilhando.
	if (!(await estaEm(ctx, de))) await irPara(ctx, centro(de), { alcance: 0.6, prazo: 60, cavar: true, empilhar: true });
	return true;
}

/** Abre a célula ao lado, leva o minério que aparece nas paredes, fecha os vãos e anda até ela. */
async function passo(ctx: Contexto, t: Tuneis, de: No, letra: string, alto: number): Promise<No | undefined> {
	const para = seguir(de.p, letra);
	const celulas = celulasDe(para, alto);
	const volta = voltaDe(celulas);
	const { dimensao } = await ctx.corpo.estado();
	const proibido = (p: Pos) => intocavel(ctx, dimensao, p);
	const novas = () => celulas.filter((c) => c.y <= t.piso && !t.abertas.has(chave(c)));
	let limpo = false;
	// O que já tinha aberto volta a ser parede.
	const desistir = async () => void await tapar(ctx, t, novas());
	for (let vez = 0, esperas = 0; vez < 40 && !limpo; vez++) {
		const ver = await ler(ctx, [...celulas, ...volta]);
		if (t.custo(de.p, letra, alto, ver, proibido) === undefined) {
			ctx.registrar(`não cavo em ${texto(para)}: há ${[...celulas, ...volta].map((c) => ver(c)?.id).find((id) => id && LIQUIDO.test(id)) ?? "algo no caminho"}`);
			return desistir();
		}
		const solto = CAI.test(ver(mais(celulas[0]!, 0, 1, 0))?.id ?? "") ? mais(celulas[0]!, 0, 1, 0) : celulas.find((c) => c.y <= t.piso && CAI.test(ver(c)?.id ?? ""));
		if (solto && await seguraLiquido(ctx, t, solto)) {
			ctx.registrar(`não cavo em ${texto(para)}: o que cairia segura água ou lava`);
			return desistir();
		}
		const fechada = celulas.map(ver).find((b) => b && b.y <= t.piso && b.altura > 0);
		if (fechada) {
			await trocarPicareta(ctx, false);
			if (!(await quebrar(ctx, fechada))) return desistir();
			esperas = 0;
			continue;
		}
		const teto = ver(mais(celulas[0]!, 0, 1, 0));
		if (!teto || teto.y > t.piso || !CAI.test(teto.id) || t.abertas.has(chave(teto))) limpo = true;
		// O cascalho de cima leva um instante para cair. Preso, cairia mais tarde e fecharia o túnel: sai agora.
		else if (++esperas <= 2) await ctx.respirar(400);
		else if (!(await quebrar(ctx, teto))) limpo = true;
	}
	if (!limpo) return desistir();
	const colhidos = new Set<string>();
	for (;;) {
		const minerio = (await ctx.corpo.blocos(volta)).find((b) => MINERIO.test(b.id) && b.y <= t.piso && !colhidos.has(chave(b)));
		if (!minerio) break;
		colhidos.add(chave(minerio));
		if (await colherVeio(ctx, t, minerio, de.p)) t.mexeu = true;
	}
	const minhas = t.abrindo = new Set(celulas.map(chave));
	if (!(await tapar(ctx, t, [...volta, ...voltaDe(celulasDe(de.p, alto)).filter((v) => !minhas.has(chave(v)))]))) {
		return desistir();
	}
	const no = t.abrir(para, de, alto);
	if (await andar(ctx, para)) return no;
	await irAte(ctx, t, no);
	return no;
}

/** Tocha na parede, na altura dos olhos. */
async function acender(ctx: Contexto, m: Andamento, p: Pos, letra: string): Promise<boolean> {
	const onde = mais(p, 0, 1, 0);
	if (!m.tochas.some((x) => chave(x) === chave(p))) m.tochas.push(p);
	for (const v of [1, -1]) {
		const [x, z] = LADO[virar(letra, v)]!;
		const [parede, aqui] = await ctx.corpo.blocos([mais(onde, x, 0, z), onde]);
		if (aqui?.id.endsWith("torch")) return true;
		if (!temBloco(parede)) continue;
		await segurar(ctx, "torch");
		await ctx.corpo.colocar(onde, `wall_torch[facing=${LADO[virar(letra, -v)]![2]}]`);
		if (await esperarAte(ctx, 800, async () => (await ctx.corpo.blocos([onde]))[0]?.id === "wall_torch")) return true;
	}
	return colocar(ctx, p, "torch");
}

/** Atrás de um veio ele abre a rocha por fora dos túneis: fecha o que ficou furado por perto e acende o que caiu. */
async function remendar(ctx: Contexto, m: Andamento, t: Tuneis): Promise<void> {
	const e = await ctx.corpo.estado();
	const aqui = t.em(e);
	if (!aqui) return;
	const perto = t.nos.filter((n) => n !== t.topo && distancia(n.p, e) <= PERTO_DO_VEIO);
	const ver = await ler(ctx, perto.flatMap((n) => [...celulasDe(n.p, n.alto), ...voltaDe(celulasDe(n.p, n.alto))]));
	const tochas = new Set(m.tochas.map(chave));
	for (const n of perto) {
		const volta = voltaDe(celulasDe(n.p, n.alto));
		const furos = volta.filter((v) => v.y <= t.piso && !t.abertas.has(chave(v)) && !temBloco(ver(v)));
		const apagada = tochas.has(chave(n.p)) && !celulasDe(n.p, n.alto).some((c) => ver(c)?.id.endsWith("torch"));
		if (furos.length === 0 && !apagada) continue;
		await irAte(ctx, t, n);
		if (furos.length > 0) await tapar(ctx, t, volta);
		const [x, z] = [n.p.x - n.pai!.p.x, n.p.z - n.pai!.p.z];
		if (apagada) await acender(ctx, m, n.p, [...GIRO].find((l) => LADO[l]![0] === x && LADO[l]![1] === z)!);
	}
	t.mexeu = false;
	await irAte(ctx, t, aqui);
}

/** O próximo lance da escada. O normal é o caracol; onde ele não passa, procura o melhor desvio. */
async function lance(ctx: Contexto, o: Mina, m: Andamento, t: Tuneis, alvo: number): Promise<string | undefined> {
	const { rumo, giro } = bocaDa(o);
	const de = t.pe.p;
	// O primeiro sai da boca até o canto da casa.
	if (m.escada === "") return rumo.toUpperCase().repeat(LANCE + 1);
	const { dimensao } = await ctx.corpo.estado();
	const proibido = (p: Pos) => intocavel(ctx, dimensao, p);
	const cortar = (letras: string) => {
		let y = de.y;
		return [...letras].filter((l) => !desce(l) || y-- > alvo).join("");
	};
	let normal = "";
	for (let i = 0, l = m.escada.at(-1)!; i < 4; i++) normal += (l = virar(l, giro)).toUpperCase().repeat(LANCE);
	normal = cortar(normal);
	// O caracol desce no mesmo lugar: perto de um beco, daria nele outra vez.
	const furos = t.folga(de) < LONGE_DO_BECO ? undefined : t.custo(de, normal, ALTO_DA_ESCADA, await ler(ctx, emVoltaDe(de, normal, ALTO_DA_ESCADA)), proibido);
	if (furos !== undefined && furos <= 6) return normal.slice(0, LANCE);

	const longe = 3 * LANCE + 1;
	const caixa: Pos[] = [];
	for (let x = -longe; x <= longe; x++) for (let z = -longe; z <= longe; z++) for (let y = -longe; y <= ALTO_DA_ESCADA; y++) caixa.push(mais(de, x, y, z));
	const ver = await ler(ctx, caixa);
	let melhor: { letras: string; nota: number } | undefined;
	const procurar = (p: Pos, ultimo: string, letras: string, nota: number) => {
		// Cada bloco descido vale mais que qualquer desvio, e um beco só serve se não houver outra saída.
		const n = nota - letras.length * 10 - t.folga(p) * 8;
		if (letras && (!melhor || n < melhor.nota)) melhor = { letras, nota: n };
		if (letras.length >= 3 * LANCE || p.y <= alvo) return;
		for (const [v, extra] of [[giro, 0], [0, 3], [-giro, 3]] as const) for (const plano of [0, 20]) {
			const letra = virar(ultimo, v);
			const l = (plano ? letra : letra.toUpperCase()).repeat(plano ? LANCE : Math.min(LANCE, p.y - alvo));
			const c = t.custo(p, l, ALTO_DA_ESCADA, ver, proibido);
			if (c !== undefined) procurar([...l].reduce(seguir, p), letra, letras + l, nota + c + extra + plano);
		}
	};
	procurar(de, m.escada.at(-1)!, "", 0);
	if (melhor) ctx.registrar(`a escada desvia em ${texto(de)}: ${melhor.letras}`);
	return melhor?.letras.slice(0, LANCE);
}

/** O próximo trecho do corredor: reto; barrado, passa para o lado e continua. */
async function trecho(ctx: Contexto, m: Andamento, t: Tuneis, de: Pos): Promise<string | undefined> {
	const reto = m.rumo.repeat(ENTRE_RAMAIS);
	const opcoes = [reto, ...[2, 3, 5].flatMap((n) => [-1, 1].map((v) => virar(m.rumo, v).repeat(n) + reto))];
	const { dimensao } = await ctx.corpo.estado();
	const ver = await ler(ctx, opcoes.flatMap((l) => emVoltaDe(de, l, ALTO_DO_CORREDOR)));
	return opcoes.find((l) => t.custo(de, l, ALTO_DO_CORREDOR, ver, (p) => intocavel(ctx, dimensao, p)) !== undefined);
}

/** Um degrau, um passo de corredor ou um ramal inteiro. */
async function umPouco(ctx: Contexto, o: Mina, m: Andamento, t: Tuneis, g: Galeria): Promise<void> {
	if (g.saida === undefined) return descer(ctx, o, m, t, g);
	const ponta = t.pontas.get(g) ?? t.pe;
	const no = g.nos.at(-1);
	const lado = no ? no.indexOf(-1) : -1;
	if (no && lado > 0) {
		const letra = virar(m.rumo, lado === 1 ? -1 : 1);
		let aqui: No | undefined = t.ramais.get(g) ?? ponta;
		await irAte(ctx, t, aqui);
		for (g.meio ??= 0; g.meio < RAMAL; g.meio++) {
			if (await aperto(ctx)) return;
			aqui = await passo(ctx, t, aqui, letra, ALTO_DO_CORREDOR);
			if (!aqui) break;
			t.ramais.set(g, aqui);
		}
		no[lado] = g.meio;
		delete g.meio;
		t.ramais.delete(g);
		return irAte(ctx, t, ponta);
	}
	if (!g.plano) {
		g.plano = (g.letras.length < g.ate && g.nos.length * ENTRE_RAMAIS < g.ate ? await trecho(ctx, m, t, ponta.p) : undefined) ?? "";
		if (!g.plano) {
			g.fim = true;
			ctx.registrar(`o corredor da altura ${ponta.p.y} ficou com ${g.letras.length} blocos e ${g.nos.length * 2} ramais`);
			return;
		}
	}
	await irAte(ctx, t, ponta);
	const letra = g.plano[0]!;
	const foi = await passo(ctx, t, ponta, letra, ALTO_DO_CORREDOR);
	if (!foi) {
		// O próximo plano parte do que se vê agora. Sem saída três vezes, acaba aqui.
		g.plano = "";
		if (++m.barrados >= 3) g.fim = true;
		return;
	}
	m.barrados = 0;
	t.pontas.set(g, foi);
	g.letras += letra;
	g.plano = g.plano.slice(1);
	if (g.plano || !g.letras.endsWith(m.rumo.repeat(ENTRE_RAMAIS))) return;
	const n = g.letras.length;
	// No passo antes do ramal: ali a parede não vai ser aberta.
	if (n - 1 - g.luz >= LUZ_NO_CORREDOR && await acender(ctx, m, foi.pai!.p, letra)) g.luz = n - 1;
	g.nos.push([n, -1, -1]);
}

async function descer(ctx: Contexto, o: Mina, m: Andamento, t: Tuneis, g: Galeria): Promise<void> {
	if (t.pe.p.y <= g.y || m.fundo) {
		// Bem acima do minério, só vale a pena se a mina não tiver outro corredor.
		if (t.pe.p.y > g.y + 20 && m.galerias.some((x) => x.saida !== undefined)) g.fim = true;
		else g.saida = m.escada.length;
		return;
	}
	await irAte(ctx, t, t.pe);
	m.plano ||= await lance(ctx, o, m, t, g.y) ?? "";
	const letra = m.plano[0];
	const foi = letra && await passo(ctx, t, t.pe, letra, ALTO_DA_ESCADA);
	if (!letra || !foi) {
		m.plano = "";
		if (++m.barrados < 4) return;
		m.barrados = 0;
		const usados = Math.max(LANCE + 1, ...m.galerias.map((x) => x.saida ?? 0));
		const degraus = [t.pe];
		while (degraus[0]!.pai) degraus.unshift(degraus[0]!.pai);
		const vezes = m.becos?.length ?? 0;
		const fica = Math.max(usados, degraus.findLastIndex((n) => n.p.y >= t.pe.p.y + RECUO * (vezes + 1)));
		if (vezes < RECUOS && fica < m.escada.length) {
			(m.becos ??= []).push(m.escada);
			m.escada = m.escada.slice(0, fica);
			m.luz = Math.min(m.luz, fica);
			t.pe = degraus[fica]!;
			t.fechar(m.becos.at(-1)!, degraus.slice(0, fica + 1));
			ctx.registrar(`sem passagem em ${texto(degraus.at(-1)!.p)}: volto a ${texto(t.pe.p)} e desço por outro lado`);
			return;
		}
		m.fundo = true;
		ctx.registrar(`a escada não passa de ${texto(t.pe.p)}`);
		return;
	}
	m.barrados = 0;
	t.pe = foi;
	m.escada += letra;
	m.plano = m.plano.slice(1);
	// No canto e no patamar, a parede do lado ainda vai ser aberta, e a tocha cairia.
	if (m.escada.length - m.luz >= LUZ_NA_ESCADA && foi.p.y > g.y && m.plano[0]?.toLowerCase() === letra.toLowerCase() && await acender(ctx, m, foi.p, letra)) m.luz = m.escada.length;
}

/** Faz com o que está na mochila, se der. */
async function fazer(ctx: Contexto, item: string, quantidade: number): Promise<void> {
	const planejador = new Planejador(ctx.jogo);
	for (let i = 0; i < 6; i++) {
		const inventario = await tenho(ctx);
		const e = await ctx.corpo.estado();
		const mesa = estacoes(ctx, e.dimensao).some((l) => l.chave === "crafting_table" && distancia(l, e) < 4);
		try {
			const passos = planejador.planejar({ tipo: "ter", item, quantidade }, { inventario, estacoes: { mesa } });
			if (passos.length === 0 || passos.some((p) => p.tipo !== "fabricar")) return;
			await executarPasso(ctx, passos[0]!);
		} catch (x) {
			if (!(x instanceof SemPlano || x instanceof Falha)) throw x;
			ctx.registrar(`não fiz ${item} aqui embaixo: ${x.message}`);
			return;
		}
	}
}

/** Por que não dá para continuar cavando, ou `undefined`. */
async function aperto(ctx: Contexto): Promise<string | undefined> {
	const pilhas = await ctx.corpo.inventario();
	const tem = contar(pilhas);
	if (pilhas.length >= 34) return "a mochila encheu";
	if (picaretas(pilhas).reduce((s, p) => s + usos(p), 0) < RESERVA) return "a picareta está no fim";
	return (tem.get("torch") ?? 0) < 1 ? "acabaram as tochas" : undefined;
}

/** O que ele leva da boca para baixo: lá há pedra de sobra, mas nenhuma madeira. */
function provisoes(pilhas: readonly Pilha[], fundo: boolean): Pedido[] {
	const tem = contar(pilhas);
	const n = (item: string) => tem.get(item) ?? 0;
	const pedidos: Pedido[] = [];
	// A que está no fim não conta.
	const boas = (qual: RegExp) => picaretas(pilhas, qual).reduce((s, p) => s + (usos(p) >= RESERVA * 3 ? p.quantidade : 0), 0);
	const faltam = 2 - boas(/^stone_pickaxe$/);
	if (faltam > 0) pedidos.push({ tipo: "ter", item: "stone_pickaxe", quantidade: n("stone_pickaxe") + faltam });
	// Ouro, redstone e diamante só saem com ferro ou melhor.
	if (fundo && boas(FERRO_OU_MELHOR) === 0) pedidos.push({ tipo: "ter", item: "iron_pickaxe", quantidade: n("iron_pickaxe") + 1 });
	for (const [item, quantidade] of [["torch", 16], ["stick", 8], ["crafting_table", 1]] as const) if (n(item) < quantidade) pedidos.push({ tipo: "ter", item, quantidade });
	return pedidos;
}

const daCasa = (o: Obra, id: string): Pos[] => o.projeto!.blocos.filter((b) => b.estado.split("[")[0] === id).map((b) => mais(o.origem!, b.x, b.y, b.z));

/** Os baús da casa passam a ser dele: só nos seus ele mexe. */
async function adotar(ctx: Contexto, o: Mina, m: Andamento): Promise<void> {
	if (m.adotada) return;
	const lembrados = new Set(meusBaus(ctx, o.dimensao).map(chave));
	for (const b of await ctx.corpo.blocos(daCasa(o, "chest"))) {
		if (b.id !== "chest") return;
		const onde = { x: b.x, y: b.y, z: b.z };
		if (lembrados.has(chave(onde))) continue;
		marcarMeu(ctx, onde, true);
		ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: o.dimensao, ...onde, dados: { itens: {} } });
	}
	m.adotada = true;
}

/** Na casa: tira do fogo o que ficou pronto, põe outro tanto e guarda o resto. `false`: os baús encheram. */
async function descarregar(ctx: Contexto, o: Mina, m: Andamento): Promise<boolean> {
	await adotar(ctx, o, m);
	for (const onde of daCasa(o, "furnace")) {
		const minha = () => fornadas(ctx).find((f) => f.dimensao === o.dimensao && mesmaFornalha(f.onde, onde));
		try {
			const pronta = minha();
			if (pronta && pronta.faltaMs <= 0) await buscarFornada(ctx, pronta);
			const inventario = await tenho(ctx);
			const cru = CRUS.find(([c]) => (inventario.get(c) ?? 0) > 0);
			if (minha() || !cru) continue;
			const quantidade = (inventario.get(cru[1]) ?? 0) + Math.min(NA_FORNALHA, inventario.get(cru[0])!);
			const [p] = new Planejador(ctx.jogo).planejar({ tipo: "ter", item: cru[1], quantidade }, { inventario, estacoes: { fornalha: true, mesa: true } });
			if (p?.tipo === "fundir") await fundir(ctx, p);
		} catch (x) {
			if (!(x instanceof SemPlano || x instanceof Falha)) throw x;
			ctx.registrar(`a fornalha da mina fica para depois: ${x.message}`);
		}
	}
	const sempre = (item: string) => FICA.test(item) || item in COMIDAS;
	const sobra = async () => [...await tenho(ctx)].some(([item, n]) => !sempre(item) && n > (FICAM.get(item) ?? 0));
	for (const bau of daCasa(o, "chest")) if (await sobra()) await guardarNoBau(ctx, bau, FICAM, sempre);
	return (await ctx.corpo.inventario()).length < 30;
}

/** Deixa-o em condição de cavar: cura, espaço, ferramenta e luz. Se preciso, sobe para buscar. */
async function preparar(ctx: Contexto, o: Mina, m: Andamento, t: Tuneis, meios: MeiosDaObra, g: Galeria): Promise<"pronto" | "andou" | "esperando"> {
	const e = await ctx.corpo.estado();
	const no = t.em(e);
	const fundo = g.y < 0;
	if (no && no !== t.topo) {
		if (e.vida <= VIDA_BAIXA) {
			await abrigar(ctx);
			if (!(await recuperar(ctx))) throw new Falha("estou com pouca vida e sem comida para continuar na mina");
		}
		await abrirEspaco(ctx, 3);
		if (!picaretas(await ctx.corpo.inventario()).some((p) => p.espaco < 9)) await arrumarBarra(ctx);
		const pilhas = await ctx.corpo.inventario();
		if (picaretas(pilhas).reduce((s, p) => s + usos(p), 0) < RESERVA * 2) await fazer(ctx, "stone_pickaxe", (contar(pilhas).get("stone_pickaxe") ?? 0) + 1);
		if ((contar(pilhas).get("torch") ?? 0) < 2) await fazer(ctx, "torch", 8);
		const semFerro = fundo && no.p.y <= FERRO && picaretas(pilhas, FERRO_OU_MELHOR).length === 0;
		const motivo = await aperto(ctx) ?? (semFerro ? "preciso de picareta de ferro para ir mais fundo" : undefined);
		if (!motivo) return "pronto";
		ctx.registrar(`${motivo}: subo para a boca da mina`);
		await irAte(ctx, t, t.topo);
		if (await descarregar(ctx, o, m)) delete m.cheia;
		else m.cheia = true;
	}
	if (m.cheia) {
		if (!(await descarregar(ctx, o, m))) {
			ctx.registrar("os baús da mina estão cheios");
			return "esperando";
		}
		delete m.cheia;
	}
	const pedidos = provisoes(await ctx.corpo.inventario(), fundo);
	return pedidos.length > 0 ? meios.avancar(pedidos) : "pronto";
}

/** Sobe até a casa e guarda o que trouxe. */
export async function voltarDaMina(ctx: Contexto, o: Mina, meios: Pick<MeiosDaObra, "salvar">): Promise<void> {
	const m = comecarMina(o);
	const t = new Tuneis(o, m);
	await irAte(ctx, t, t.topo);
	if (await descarregar(ctx, o, m)) delete m.cheia;
	else m.cheia = true;
	meios.salvar();
}

/**
 * Um pouco de serviço na mina de uma casa já erguida: desce a escada até a altura do ferro, abre o corredor dela e
 * depois faz o mesmo na dos diamantes. Devolve `pronto` quando os dois corredores têm o comprimento combinado.
 */
export async function trabalharNaMina(ctx: Contexto, o: Mina, meios: MeiosDaObra, minutos = 4): Promise<"pronto" | "andou" | "esperando"> {
	if (!o.projeto || !o.origem) throw new Falha("a mina ainda não tem casa");
	const m = comecarMina(o);
	const t = new Tuneis(o, m);
	const fim = Date.now() + minutos * 60_000;
	try {
		for (;;) {
			const g = m.galerias.find((x) => !x.fim);
			if (!g) {
				const no = t.em(await ctx.corpo.estado());
				const noFogo = () => fornadas(ctx).filter((f) => f.dimensao === o.dimensao && daCasa(o, "furnace").some((p) => mesmaFornalha(f.onde, p)));
				if ((no && no !== t.topo) || noFogo().some((f) => f.faltaMs <= 0)) {
					await irAte(ctx, t, t.topo);
					await descarregar(ctx, o, m);
				}
				// A última fornada ainda vai para o baú: só acaba depois dela.
				return noFogo().some((f) => f.faltaMs > 0) ? "esperando" : "pronto";
			}
			const r = await preparar(ctx, o, m, t, meios, g);
			if (r !== "pronto") return r;
			await umPouco(ctx, o, m, t, g);
			if (t.mexeu) await remendar(ctx, m, t);
			meios.salvar();
			if (Date.now() >= fim) return "andou";
		}
	} catch (x) {
		if (x instanceof Interrompida) ctx.registrar(`paro a mina por agora: ${x.message}`);
		throw x;
	} finally {
		meios.salvar();
	}
}
