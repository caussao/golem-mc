import { type Caixa2, metadePrincipal, type Obra, outraMetade, type Rumo } from "@golem/construcao";
import type { Bloco, Pilha, Pos } from "@golem/corpo";
import { COMIDAS, type Pedido, Planejador, SemPlano } from "@golem/planejador";
import { centro, chave, type Contexto, contar, distancia, esperarAte, Falha, Interrompida, mais, noPlano, olhos, pes, texto } from "./contexto.ts";
import type { ElosDaEquipe } from "./equipe.ts";
import { aliviar } from "./estoque.ts";
import { executarPasso } from "./executar.ts";
import { buscarFornada, colocar, fundir, marcarMeu } from "./fabricar.ts";
import { fornadas, mesmaFornalha } from "./fornadas.ts";
import { guardarNoBau, meusBaus } from "./guardar.ts";
import { abrirEspaco, arrumarBarra, BARRA, BLOCOS_COMUNS, segurar, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, conhecerVeio, quebrar, temBloco, vizinhos } from "./minerar.ts";
import { aguardarTrajeto, DE_ALGUEM, irPara } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { estacoes, intocavel } from "./protegidas.ts";
import { abrigar, eNoite, recuperar } from "./sobreviver.ts";
import { armadurado } from "./vestir.ts";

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
	/** De onde saem os ramais e o comprimento do da esquerda e do da direita. Por fazer é negativo: -1 sem começar, -4 com três blocos abertos. */
	nos: [onde: number, esquerda: number, direita: number][];
	/** Como se guardava antes o ramal deixado pela metade. */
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
	/** O serviço em que ele parou: volta a ele se ninguém o pegou. */
	minha?: string;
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
	const m = o.mina ??= doZero(rumo ? letraDe(rumo) : bocaDa(o).rumo);
	for (const g of m.galerias) {
		const no = g.nos.find((n) => n.includes(-1));
		if (g.meio && no) no[no.indexOf(-1)] = porFazer(g.meio);
		delete g.meio;
	}
	return m;
}
const galeriaNova = (y: number): Galeria => ({ y, ate: COMPRIMENTO, letras: "", plano: "", nos: [], luz: -LUZ_NO_CORREDOR });
const doZero = (rumo: string): Andamento => ({ rumo, escada: "", plano: "", luz: 3 - LUZ_NA_ESCADA, barrados: 0, tochas: [], galerias: [galeriaNova(FERRO), galeriaNova(DIAMANTE)] });

const porFazer = (abertos: number) => -abertos - 1;
/** Quantos blocos deste ramal já estão abertos. */
const abertosEm = (n: number) => (n < 0 ? -n - 1 : n);
const acabou = (g: Galeria) => g.fim === true && g.nos.every(([, e, d]) => e >= 0 && d >= 0);
/** Os ramais por fazer de um corredor, na ordem em que ele os abre. */
const ramaisPorFazer = (g: Galeria) => g.nos.flatMap((no) => ([1, 2] as const).filter((lado) => no[lado] < 0).map((lado) => ({ no, lado })));
const nomeDoRamal = (i: number, onde: number, lado: number) => `r${i}:${onde}:${lado}`;

/** Mais corredor em cada andar, para uma mina que já ficou pronta. */
export function alongarMina(o: Mina, blocos = COMPRIMENTO): void {
	for (const g of comecarMina(o).galerias) {
		g.ate += blocos;
		delete g.fim;
	}
}

/** Os dois corredores já têm o comprimento combinado. */
export const minaAcabada = (o: Mina): boolean => o.mina !== undefined && o.mina.galerias.every(acabou);

/** Quanto já se cavou, para contar a uma pessoa. */
export function descreverMina(o: Mina): string {
	const { escada, galerias } = comecarMina(o);
	const desceu = [...escada].filter(desce).length;
	if (desceu === 0) return "A escada ainda não começou a descer.";
	const corredores = galerias.filter((g) => g.letras).map((g) => `um corredor de ${g.letras.length} blocos na altura ${g.y}`);
	return `A escada desce ${desceu} blocos${corredores.length > 0 ? `, com ${corredores.join(" e ")}` : ""}.`;
}

interface No { p: Pos; pai: No | undefined; alto: number }
/** O que os túneis precisam saber da casa. Vai junto no recado aos outros. */
interface Base { topo: Pos; piso: number; meio: Pos; atras: number; subsolo?: Caixa2[] }
function baseDe(o: Mina): Base {
	const { x, z } = o.projeto!.tamanho;
	return { topo: bocaDa(o).topo, piso: o.origem!.y, meio: mais(o.origem!, (x - 1) / 2, 0, (z - 1) / 2), atras: Math.max(x, z) / 2, ...(o.subsolo ? { subsolo: o.subsolo } : {}) };
}

/** Tudo o que já está aberto, e como se anda por ali. */
class Tuneis {
	/** O nome desta mina nas reservas e nos recados: a mesma para todos. */
	readonly nome: string;
	readonly topo: No;
	readonly nos: No[] = [];
	readonly abertas = new Set<string>();
	/** Onde outro Golem cava agora ou vai cavar em seguida: ali não se põe pedra nem se abre caminho. */
	readonly outras = new Set<string>();
	/** O que cada um dos outros está fazendo. */
	readonly ocupadas = new Map<string, string>();
	/** O corredor que só não anda por causa de um ramal que outro ainda abre. */
	readonly paradas = new Set<Galeria>();
	/** O que ele reservou. */
	servico: string | undefined;
	/** Onde se pisa: minério ali fica, senão a volta teria um buraco. */
	readonly pisos = new Set<string>();
	/** O passo que está sendo aberto: ali não vai pedra. */
	abrindo = new Set<string>();
	/** Do topo ao pé da escada, a ponta de cada corredor e o corredor todo. */
	degraus: No[] = [];
	readonly pontas = new Map<Galeria, No>();
	readonly corredores = new Map<Galeria, No[]>();
	/** A ponta de cada ramal deixado pela metade. */
	readonly ramais = new Map<string, No>();
	/** Onde já se viu que não há passagem. */
	readonly becos = new Set<string>();
	#pontasDosBecos: Pos[] = [];
	/** Tirou um veio: as paredes e as tochas daqui precisam de uma olhada. */
	mexeu = false;
	/** O piso da casa. Do que há acima dele cuida a obra. */
	readonly piso: number;
	readonly base: Base;
	readonly dimensao: string;
	readonly m: Andamento;
	readonly #porLugar = new Map<string, No>();

	constructor(base: Base, dimensao: string, m: Andamento) {
		this.base = base;
		this.piso = base.piso;
		this.dimensao = dimensao;
		this.m = m;
		this.nome = `mina:${dimensao}:${chave(base.topo)}`;
		this.topo = { p: base.topo, pai: undefined, alto: ALTO_DO_CORREDOR };
		this.nos.push(this.topo);
		this.#porLugar.set(chave(base.topo), this.topo);
		this.refazer();
	}
	get pe(): No { return this.degraus.at(-1)!; }

	/** Relê o andamento. Um túnel nunca some: o que ele já conhecia continua valendo. */
	refazer(): void {
		const { m } = this;
		for (const x of [this.pontas, this.corredores, this.ramais, this.becos]) x.clear();
		this.#pontasDosBecos = [];
		const degraus = this.degraus = [this.topo];
		for (const l of m.escada) degraus.push(this.abrir(seguir(this.pe.p, l), this.pe, ALTO_DA_ESCADA));
		for (const beco of m.becos ?? []) this.fechar(beco, degraus);
		for (const [i, g] of m.galerias.entries()) {
			if (g.saida === undefined) continue;
			const corredor = [degraus[g.saida]!];
			for (const l of g.letras) corredor.push(this.abrir(seguir(corredor.at(-1)!.p, l), corredor.at(-1), ALTO_DO_CORREDOR));
			this.pontas.set(g, corredor.at(-1)!);
			this.corredores.set(g, corredor);
			for (const no of g.nos) for (const lado of [1, 2] as const) {
				let ponta = corredor[no[0]]!;
				for (let k = 0; k < abertosEm(no[lado]); k++) ponta = this.abrir(seguir(ponta.p, virar(m.rumo, lado === 1 ? -1 : 1)), ponta, ALTO_DO_CORREDOR);
				if (no[lado] < -1) this.ramais.set(nomeDoRamal(i, no[0], lado), ponta);
			}
		}
	}

	/** Não há bloco ali, e devia haver: não é túnel de ninguém. */
	furada(p: Pos, b: Bloco | undefined): boolean {
		return p.y <= this.piso && !this.abertas.has(chave(p)) && !this.outras.has(chave(p)) && !this.abrindo.has(chave(p)) && !temBloco(b);
	}
	/** Ele vai cavar para cá. Quem parou antes dele pode ter deixado este passo pela metade: não é furo. */
	rumarPara(de: No, letra: string, alto: number): void {
		this.abrindo = new Set(celulasDe(seguir(de.p, letra), alto).map(chave));
	}
	/** Continua aberto, e dali se volta, mas a escada não passa mais por lá. */
	fechar(beco: string, escada: readonly No[]): void {
		let no = this.topo;
		for (const [i, l] of [...beco].entries()) {
			const p = seguir(no.p, l);
			no = this.abrir(p, no, ALTO_DA_ESCADA);
			if (escada[i + 1] !== no) this.becos.add(chave(p));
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
		const ja = this.#porLugar.get(chave(p));
		if (ja) return ja;
		const no = { p, pai, alto };
		this.#porLugar.set(chave(p), no);
		this.nos.push(no);
		return no;
	}
	/** Com quem está cada serviço, e por onde cada um vai passar. */
	ocupar(alheias: Iterable<readonly [chave: string, quem: string]>, deles: readonly Andamento[]): void {
		const { m } = this;
		this.outras.clear();
		this.ocupadas.clear();
		const marcar = (p: Pos, letras: string, alto: number) => {
			for (const l of letras) for (const c of celulasDe(p = seguir(p, l), alto)) this.outras.add(chave(c));
		};
		for (const [c, quem] of alheias) {
			if (!c.startsWith(`${this.nome}/`)) continue;
			const servico = c.slice(this.nome.length + 1);
			this.ocupadas.set(servico, quem);
			const [, tipo, i, onde, lado] = /^([rg])(\d+)(?::(\d+):(\d))?$/.exec(servico) ?? [];
			const g = m.galerias[Number(i)];
			if (servico === "escada") for (const x of deles) if (x.escada === m.escada) marcar(this.pe.p, x.plano, ALTO_DA_ESCADA);
			if (!g) continue;
			const corredor = this.corredores.get(g);
			if (tipo === "g") for (const x of deles) if (corredor && x.galerias[Number(i)]?.letras === g.letras) marcar(corredor.at(-1)!.p, x.galerias[Number(i)]!.plano, ALTO_DO_CORREDOR);
			const no = corredor?.[Number(onde)];
			if (tipo === "r" && no) marcar(no.p, virar(m.rumo, lado === "1" ? -1 : 1).repeat(RAMAL), ALTO_DO_CORREDOR);
		}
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
		const { subsolo, meio, atras } = this.base;
		if (subsolo) return subsolo.some((c) => p.x >= c.x && p.x < c.x + c.largura && p.z >= c.z && p.z < c.z + c.fundo);
		const { rumo } = this.m;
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
			if (!this.noLote(p) || celulas.some((c) => this.outras.has(chave(c)))) return undefined;
			for (const c of celulas) {
				if (c.y > this.piso) continue;
				const b = ver(c);
				if (!b?.carregado || LIQUIDO.test(b.id) || proibido(c) || b.altura > 0 && (b.dureza < 0 || b.dureza > 10 || DE_ALGUEM.test(b.id))) return undefined;
			}
			for (const v of voltaDe(celulas)) {
				if (v.y > this.piso) continue;
				const b = ver(v);
				if (!b?.carregado || LIQUIDO.test(b.id)) return undefined;
				const minha = this.abertas.has(chave(v)) || this.outras.has(chave(v));
				if (minha && ![antes, de].some((q) => q.x === v.x && q.z === v.z && Math.abs(q.y - v.y) <= ALTO_DA_ESCADA)) return undefined;
				if (!minha && !temBloco(b)) furos++;
			}
		}
		return furos;
	}
}

/** Como cada um conta aos outros o que cavou: um lugar por Golem, que só ele escreve. O nome não é palavra que alguém procure. */
const RECADO = "mina:tuneis";
type Elo = ElosDaEquipe & { readonly nome?: string; pulsar?(ctx: Pick<Contexto, "memoria">, intervalo?: number): void };
interface Recado { base: Base; m: Andamento }
const recadosEm = (ctx: Pick<Contexto, "memoria">, perto: Pos & { dimensao: string }, raio: number): Recado[] =>
	ctx.memoria.buscar({ tipo: "recurso", chaves: [RECADO], perto, raio, limite: 40 }).map((l) => JSON.parse(String(l.dados.mina)) as Recado);

/** Junta ao andamento o que outro contou. O que já foi cavado só cresce, então a ordem das notícias não importa. `true`: era novidade. */
function juntar(m: Andamento, x: Andamento): boolean {
	const antes = JSON.stringify(m);
	// Quem voltou de mais um beco está adiante, mesmo com a escada mais curta.
	const adiante = (x.becos?.length ?? 0) - (m.becos?.length ?? 0) || x.escada.length - m.escada.length;
	if (adiante > 0) {
		Object.assign(m, { rumo: x.rumo, escada: x.escada, plano: x.plano, luz: x.luz, barrados: 0 });
		if (x.becos) m.becos = [...x.becos];
	}
	if (x.fundo && adiante >= 0) m.fundo = true;
	for (const [i, dele] of x.galerias.entries()) {
		const g = m.galerias[i] ??= galeriaNova(dele.y);
		if (dele.saida !== undefined) g.saida ??= dele.saida;
		if (dele.letras.length > g.letras.length) Object.assign(g, { letras: dele.letras, plano: dele.plano, luz: dele.luz });
		if (dele.ate > g.ate) {
			g.ate = dele.ate;
			delete g.fim;
		}
		if (dele.fim && dele.ate === g.ate) g.fim = true;
		for (const no of dele.nos) {
			const meu = g.nos.find(([onde]) => onde === no[0]);
			if (!meu) g.nos.push([...no]);
			else for (const lado of [1, 2] as const) if (no[lado] >= 0 ? no[lado] > meu[lado] : meu[lado] < 0 && no[lado] < meu[lado]) meu[lado] = no[lado];
		}
		g.nos.sort((a, b) => a[0] - b[0]);
	}
	const ja = new Set(m.tochas.map(chave));
	m.tochas.push(...x.tochas.filter((p) => !ja.has(chave(p))));
	return JSON.stringify(m) !== antes;
}

/** Fica sabendo do que os outros cavaram e de onde estão cavando. */
function escutar(ctx: Contexto, t: Tuneis): void {
	const equipe: Elo | undefined = ctx.equipe;
	if (!equipe) return;
	// As reservas primeiro: quem solta uma já contou até onde foi.
	const alheias = [...equipe.alheias()];
	equipe.pulsar?.(ctx, 0);
	const deles = recadosEm(ctx, { ...t.topo.p, dimensao: t.dimensao }, 1).map((r) => r.m);
	if (deles.map((x) => juntar(t.m, x)).some(Boolean)) t.refazer();
	t.ocupar(alheias, deles);
}

/** Conta aos outros até onde a mina foi. Também serve a quem está sozinho: na espera da fornalha, diz o que é parede dela. */
function avisar(ctx: Contexto, t: Tuneis): void {
	const equipe: Elo | undefined = ctx.equipe;
	const { minha: _, cheia: __, adotada: ___, ...m } = t.m;
	ctx.memoria.lembrar({
		tipo: "recurso", chave: RECADO, dimensao: t.dimensao, ...t.topo.p, celula: `${chave(t.topo.p)} ${equipe?.nome ?? ""}`,
		dados: { mina: JSON.stringify({ base: t.base, m } satisfies Recado) },
	});
	equipe?.pulsar?.(ctx, 0);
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
	escutar(ctx, t);
	const ver = await ler(ctx, rota.flatMap((n) => [...celulasDe(n.p, n.alto), ...voltaDe(celulasDe(n.p, n.alto))]));
	const furo = (n: No) => voltaDe(celulasDe(n.p, n.alto)).find((v) => t.furada(v, ver(v)));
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
			if (veio.has(chave(v)) || !ver(v) || t.abertas.has(chave(v)) || t.outras.has(chave(v)) || t.abrindo.has(chave(v)) || v.y > t.piso) continue;
			veio.set(chave(v), c);
			fila.push(v);
		}
	}
	return [];
}

/** Fecha com pedra o que ficou aberto em volta. `false`: sobrou água, lava ou um vão no piso. */
async function tapar(ctx: Contexto, t: Tuneis, celulas: readonly Pos[]): Promise<boolean> {
	const buracos = async () => {
		escutar(ctx, t);
		return (await ctx.corpo.blocos(celulas)).filter((b) => t.furada(b, b));
	};
	let faltam = await buracos();
	for (let vez = 0; vez < 2 && faltam.length > 0; vez++) {
		for (const b of faltam) {
			const tem = await tenho(ctx);
			const material = BLOCOS_COMUNS.find((i) => (tem.get(i) ?? 0) > 0);
			if (!material) break;
			for (const p of await apoiosPara(ctx, t, b)) await colocar(ctx, p, material);
			// Teia, líquen e veia de sculk não têm corpo, mas ocupam o lugar da pedra.
			if (!(await colocar(ctx, b, material)) && !b.ar && !LIQUIDO.test(b.id) && await quebrar(ctx, b)) await colocar(ctx, b, material);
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
	const reserva = `${t.nome}/veio:`;
	while (veio.size > 0) {
		const e = await ctx.corpo.estado();
		const [alvo] = [...veio.values()].sort((a, b) => distancia(olhos(e), centro(a)) - distancia(olhos(e), centro(b)));
		veio.delete(chave(alvo!));
		const [[visto], volta] = await Promise.all([ctx.corpo.blocos([alvo!], true), ctx.corpo.blocos(vizinhos(alvo!))]);
		const b = visto?.soltaItem === false && await trocarPicareta(ctx, true) ? (await ctx.corpo.blocos([alvo!], true))[0] : visto;
		if (!b || !MINERIO.test(b.id) || b.soltaItem === false || t.pisos.has(chave(b)) || b.y > t.piso || !t.noLote(b) || volta.some((v) => LIQUIDO.test(v.id)) || distancia(de, b) > 14 || t.outras.has(chave(b)) || t.outras.has(chave(mais(b, 0, 1, 0)))) continue;
		// Um colega pode estar tirando o mesmo veio pelo outro lado: o que está com ele fica para ele.
		if (ctx.equipe && !ctx.equipe.pegar(`${reserva}${b.x >> 2},${b.y >> 2},${b.z >> 2}`)) continue;
		if (distancia(olhos(e), centro(b)) > ALCANCE) {
			if (!(await ctx.corpo.ir(centro(b), { alcance: 2.5, cavar: true, empilhar: false, segundos: 20 }))) continue;
			await aguardarTrajeto(ctx, 20);
		}
		if (await quebrar(ctx, b)) levou++;
	}
	ctx.equipe?.soltarTodas(reserva);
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
	const novas = () => celulas.filter((c) => c.y <= t.piso && !t.abertas.has(chave(c)) && !t.outras.has(chave(c)));
	let limpo = false;
	// O que já tinha aberto volta a ser parede.
	const desistir = async () => {
		t.abrindo = new Set();
		await tapar(ctx, t, novas());
		return undefined;
	};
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
	escutar(ctx, t);
	// Do ramal em que outro está, cuida ele.
	const perto = t.nos.filter((n) => n !== t.topo && distancia(n.p, e) <= PERTO_DO_VEIO && !t.outras.has(chave(n.p)));
	const ver = await ler(ctx, perto.flatMap((n) => [...celulasDe(n.p, n.alto), ...voltaDe(celulasDe(n.p, n.alto))]));
	const tochas = new Set(m.tochas.map(chave));
	for (const n of perto) {
		const volta = voltaDe(celulasDe(n.p, n.alto));
		const furos = volta.filter((v) => t.furada(v, ver(v)));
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

interface Servico { chave: string; g: Galeria; ramal?: { no: Galeria["nos"][number]; lado: 1 | 2 } }

/** Quem está cavando neste corredor e nos ramais dele, sem contar a si mesmo. */
const quemCava = (t: Tuneis, g: Galeria, so = /^[rg]/) =>
	new Set([...t.ocupadas].filter(([s]) => so.test(s) && Number(/^[rg](\d+)/.exec(s)?.[1]) === t.m.galerias.indexOf(g)).map(([, quem]) => quem));

/**
 * Escolhe o que cavar e reserva: um ramal, a ponta de um corredor ou a escada, nesta ordem. Ninguém mais mexe ali.
 * `espera`: logo aparece mais, porque só há um no corredor. `nada`: o que falta está todo com os outros.
 */
function escolher(ctx: Contexto, t: Tuneis, paciente: boolean): Servico | "espera" | "nada" {
	const { equipe } = ctx;
	const { m } = t;
	for (let vez = 0; ; vez++) {
		escutar(ctx, t);
		const lista: Servico[] = [];
		let espera = false;
		for (const [i, g] of m.galerias.entries()) {
			if (g.saida === undefined) {
				if (g.fim) continue;
				lista.push({ chave: "escada", g });
				break;
			}
			const daqui: Servico[] = ramaisPorFazer(g).map((ramal) => ({ chave: nomeDoRamal(i, ramal.no[0], ramal.lado), g, ramal }));
			if (!g.fim && !(t.paradas.has(g) && quemCava(t, g, /^r/).size > 0)) daqui.push({ chave: `g${i}`, g });
			const livres = daqui.filter((s) => !t.ocupadas.has(s.chave));
			lista.push(...livres);
			if (g.fim) continue;
			// Dois por corredor não se atrapalham. O terceiro desce, quando já se vê para que lado este vai.
			if (livres.length === 0 && paciente && quemCava(t, g).size < 2) espera = true;
			if (espera || g.letras.length < 2 * ENTRE_RAMAIS) break;
		}
		const parei = lista.findIndex((s) => s.chave === m.minha && (s.ramal || m.galerias.some((g) => quemCava(t, g).size > 0)));
		if (parei > 0) lista.unshift(...lista.splice(parei, 1));
		const s = lista.find((x) => !equipe || equipe.pegar(`${t.nome}/${x.chave}`));
		if (!s) {
			largar(ctx, t);
			return espera ? "espera" : "nada";
		}
		if (s.chave !== t.servico) {
			largar(ctx, t);
			t.servico = m.minha = s.chave;
			// Entre olhar e reservar, outro pode ter acabado isto mesmo.
			escutar(ctx, t);
			if (vez < 8 && (s.ramal ? s.ramal.no[s.ramal.lado] >= 0 : s.g.fim || (s.chave === "escada") !== (s.g.saida === undefined))) continue;
		}
		return s;
	}
}
function largar(ctx: Contexto, t: Tuneis): void {
	if (t.servico) ctx.equipe?.soltar(`${t.nome}/${t.servico}`);
	t.servico = undefined;
}

/** O passo não deu certo porque ele já não está ali: morreu, ou alguém o levou. A rocha não tem culpa. */
const levaram = async (ctx: Contexto, de: No) => distancia(await ctx.corpo.estado(), de.p) > PERTO_DO_VEIO;

/** Um degrau, um passo de corredor ou um ramal inteiro. */
async function umPouco(ctx: Contexto, o: Mina, t: Tuneis, { chave: servico, g, ramal }: Servico): Promise<void> {
	const { m } = t;
	if (g.saida === undefined) return descer(ctx, o, m, t, g);
	const ponta = t.pontas.get(g)!;
	if (ramal) {
		const { no, lado } = ramal;
		const letra = virar(m.rumo, lado === 1 ? -1 : 1);
		const entrada = t.corredores.get(g)![no[0]]!;
		let aqui = t.ramais.get(servico) ?? entrada;
		if (abertosEm(no[lado]) < RAMAL) t.rumarPara(aqui, letra, ALTO_DO_CORREDOR);
		await irAte(ctx, t, aqui);
		while (abertosEm(no[lado]) < RAMAL) {
			if (await aperto(ctx)) return;
			const foi = await passo(ctx, t, aqui, letra, ALTO_DO_CORREDOR);
			if (!foi && await levaram(ctx, aqui)) return;
			if (!foi) break;
			aqui = foi;
			no[lado] = porFazer(abertosEm(no[lado]) + 1);
			t.ramais.set(servico, aqui);
			avisar(ctx, t);
		}
		no[lado] = abertosEm(no[lado]);
		t.ramais.delete(servico);
		avisar(ctx, t);
		return irAte(ctx, t, entrada);
	}
	if (!g.plano) {
		g.plano = (g.letras.length < g.ate && g.nos.length * ENTRE_RAMAIS < g.ate ? await trecho(ctx, m, t, ponta.p) : undefined) ?? "";
		if (!g.plano && g.letras.length < g.ate && quemCava(t, g, /^r/).size > 0) return void t.paradas.add(g);
		if (!g.plano) {
			g.fim = true;
			ctx.registrar(`o corredor da altura ${ponta.p.y} ficou com ${g.letras.length} blocos e ${g.nos.length * 2} ramais`);
		}
		avisar(ctx, t);
		if (g.fim) return;
	}
	const letra = g.plano[0]!;
	t.rumarPara(ponta, letra, ALTO_DO_CORREDOR);
	await irAte(ctx, t, ponta);
	const foi = await passo(ctx, t, ponta, letra, ALTO_DO_CORREDOR);
	if (!foi && await levaram(ctx, ponta)) return;
	if (!foi) {
		// O próximo plano parte do que se vê agora. Sem saída três vezes, acaba aqui.
		g.plano = "";
		if (++m.barrados >= 3) g.fim = true;
		return avisar(ctx, t);
	}
	m.barrados = 0;
	t.pontas.set(g, foi);
	t.corredores.get(g)!.push(foi);
	g.letras += letra;
	g.plano = g.plano.slice(1);
	if (!g.plano && g.letras.endsWith(m.rumo.repeat(ENTRE_RAMAIS))) {
		const n = g.letras.length;
		// No passo antes do ramal: ali a parede não vai ser aberta.
		if (n - 1 - g.luz >= LUZ_NO_CORREDOR && await acender(ctx, m, foi.pai!.p, letra)) g.luz = n - 1;
		g.nos.push([n, -1, -1]);
	}
	avisar(ctx, t);
}

async function descer(ctx: Contexto, o: Mina, m: Andamento, t: Tuneis, g: Galeria): Promise<void> {
	if (t.pe.p.y <= g.y || m.fundo) {
		// Bem acima do minério, só vale a pena se a mina não tiver outro corredor.
		if (t.pe.p.y > g.y + 20 && m.galerias.some((x) => x.saida !== undefined)) g.fim = true;
		else g.saida = m.escada.length;
		t.refazer();
		return avisar(ctx, t);
	}
	await irAte(ctx, t, t.pe);
	if (!m.plano) {
		m.plano = await lance(ctx, o, m, t, g.y) ?? "";
		avisar(ctx, t);
	}
	const letra = m.plano[0];
	const foi = letra && await passo(ctx, t, t.pe, letra, ALTO_DA_ESCADA);
	if (!foi && await levaram(ctx, t.pe)) return;
	if (!letra || !foi) {
		m.plano = "";
		if (++m.barrados < 4) return;
		m.barrados = 0;
		const usados = Math.max(LANCE + 1, ...m.galerias.map((x) => x.saida ?? 0));
		const { degraus } = t;
		const vezes = m.becos?.length ?? 0;
		const fica = Math.max(usados, degraus.findLastIndex((n) => n.p.y >= t.pe.p.y + RECUO * (vezes + 1)));
		if (vezes < RECUOS && fica < m.escada.length) {
			(m.becos ??= []).push(m.escada);
			m.escada = m.escada.slice(0, fica);
			m.luz = Math.min(m.luz, fica);
			t.refazer();
			avisar(ctx, t);
			ctx.registrar(`sem passagem em ${texto(degraus.at(-1)!.p)}: volto a ${texto(t.pe.p)} e desço por outro lado`);
			return;
		}
		m.fundo = true;
		avisar(ctx, t);
		ctx.registrar(`a escada não passa de ${texto(t.pe.p)}`);
		return;
	}
	m.barrados = 0;
	t.degraus.push(foi);
	m.escada += letra;
	m.plano = m.plano.slice(1);
	// No canto e no patamar, a parede do lado ainda vai ser aberta, e a tocha cairia.
	if (m.escada.length - m.luz >= LUZ_NA_ESCADA && foi.p.y > g.y && m.plano[0]?.toLowerCase() === letra.toLowerCase() && await acender(ctx, m, foi.p, letra)) m.luz = m.escada.length;
	avisar(ctx, t);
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
		const onde = { x: b.x, y: b.y, z: b.z }, outra = outraMetade(onde, b.estado);
		// Do duplo, só uma das metades conta.
		if (lembrados.has(chave(onde)) || (outra && chave(metadePrincipal(onde, outra)) !== chave(onde))) continue;
		marcarMeu(ctx, onde, true);
		ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: o.dimensao, ...onde, dados: { itens: {}, ...(outra ? { outra } : {}) } });
	}
	m.adotada = true;
}

/** Onde o app guarda o lugar dos baús comuns da vila. */
const ESTOQUE = "estoque da equipe";
/** O que ele trouxe serve a todos: vai para os baús da vila, se dá para sair. `leva`: o que é dele. */
async function levarAoEstoque(ctx: Contexto, leva: (item: string) => boolean): Promise<void> {
	const estoque = ctx.memoria.guardado<Pos[]>(ESTOQUE) ?? [];
	if (!ctx.equipe || estoque.length === 0 || (eNoite(ctx) && !(await armadurado(ctx)))) return;
	try {
		await aliviar(ctx, estoque, leva, 1);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`o estoque da vila fica para depois: ${x.message}`);
	}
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
	if (await sobra()) await levarAoEstoque(ctx, sempre);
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
	const t = new Tuneis(baseDe(o), o.dimensao, m);
	escutar(ctx, t);
	await irAte(ctx, t, t.topo);
	if (await descarregar(ctx, o, m)) delete m.cheia;
	else m.cheia = true;
	meios.salvar();
}

/** Quanto ele espera lá embaixo que apareça um ramal, antes de ir fazer outra coisa. */
const PACIENCIA_MS = 45_000;
/** Espera dentro de um ramal pronto: o corredor é de quem trabalha. */
async function darPassagem(ctx: Contexto, t: Tuneis, no: No): Promise<void> {
	const corredores = new Set([...t.corredores.values()].flat().map((n) => chave(n.p)));
	if (!corredores.has(chave(no.p))) return;
	const [canto] = t.nos.filter((n) => n.pai?.pai && !t.degraus.includes(n) && !corredores.has(chave(n.p)) && !corredores.has(chave(n.pai.p)) && corredores.has(chave(n.pai.pai.p)) && !t.outras.has(chave(n.p)))
		.sort((a, b) => distancia(a.p, no.p) - distancia(b.p, no.p));
	if (canto && distancia(canto.p, no.p) <= PERTO_DO_VEIO) await irAte(ctx, t, canto);
}

/**
 * Um pouco de serviço na mina de uma casa já erguida: desce a escada até a altura do ferro, abre o corredor dela e
 * depois faz o mesmo na dos diamantes. Devolve `pronto` quando os dois corredores têm o comprimento combinado.
 */
export async function trabalharNaMina(ctx: Contexto, o: Mina, meios: MeiosDaObra, minutos = 4): Promise<"pronto" | "andou" | "esperando"> {
	if (!o.projeto || !o.origem) throw new Falha("a mina ainda não tem casa");
	const m = comecarMina(o);
	const t = new Tuneis(baseDe(o), o.dimensao, m);
	const fim = Date.now() + minutos * 60_000;
	const sobe = async () => {
		await irAte(ctx, t, t.topo);
		await descarregar(ctx, o, m);
	};
	let paciencia = PACIENCIA_MS;
	try {
		for (;;) {
			escutar(ctx, t);
			const no = t.em(await ctx.corpo.estado());
			if (m.galerias.every(acabou)) {
				const noFogo = () => fornadas(ctx).filter((f) => f.dimensao === o.dimensao && daCasa(o, "furnace").some((p) => mesmaFornalha(f.onde, p)));
				if ((no && no !== t.topo) || noFogo().some((f) => f.faltaMs <= 0)) await sobe();
				// A última fornada ainda vai para o baú: só acaba depois dela.
				return noFogo().some((f) => f.faltaMs > 0) ? "esperando" : "pronto";
			}
			const s = escolher(ctx, t, paciencia > 0);
			if (s === "espera" && no && no !== t.topo) {
				if (paciencia === PACIENCIA_MS) await darPassagem(ctx, t, no);
				const antes = Date.now();
				await ctx.respirar(1500);
				paciencia -= Date.now() - antes;
				continue;
			}
			if (typeof s === "string") {
				if (no && no !== t.topo) {
					ctx.registrar("o que falta cavar na mina está com os outros: subo");
					await sobe();
				}
				return "esperando";
			}
			const r = await preparar(ctx, o, m, t, meios, s.g);
			if (r !== "pronto") return r;
			await umPouco(ctx, o, t, s);
			if (t.mexeu) await remendar(ctx, m, t);
			meios.salvar();
			if (Date.now() >= fim) return "andou";
		}
	} catch (x) {
		if (x instanceof Interrompida) ctx.registrar(`paro a mina por agora: ${x.message}`);
		throw x;
	} finally {
		avisar(ctx, t);
		ctx.equipe?.soltarTodas(`${t.nome}/`);
		meios.salvar();
	}
}

/** Uma mina da equipe vista por quem só quer juntar algo por perto. */
export type MinaPerto = Tuneis;
/** Até onde os túneis podem ir, a partir da boca. */
const ALCANCE_DA_MINA = 120;
/** Mais fundo que isto embaixo do piso, chegar a um bloco seria cavar por dentro dela. */
const RASO = 3;

/** As minas que ele conhece por aqui, com o que todos já cavaram nelas. */
export function minasPerto(ctx: Contexto, e: Pos & { dimensao: string }): MinaPerto[] {
	const minas = new Map<string, Recado>();
	for (const r of recadosEm(ctx, e, ALCANCE_DA_MINA)) {
		const ja = minas.get(chave(r.base.topo));
		if (ja) juntar(ja.m, r.m);
		else minas.set(chave(r.base.topo), r);
	}
	return [...minas.values()].map(({ base, m }) => new Tuneis(base, e.dimensao, m));
}
/** Ele está nos túneis, ou num buraco que saiu deles. */
export const estaNaMina = (t: MinaPerto, e: Pos): boolean => e.y < t.piso && t.em(e, PERTO_DO_VEIO) !== undefined;
/** Tirar este bloco furaria um túnel, ou levaria a cavar por dentro da mina para chegar nele. */
export function estragaMina(t: MinaPerto, b: Pos & { exposto: boolean }): boolean {
	if (noPlano(b, t.topo.p) <= ALCANCE_DA_MINA / 2 && (!b.exposto || b.y < t.piso - RASO)) return true;
	for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (t.abertas.has(chave(mais(b, x, y, z)))) return true;
	return false;
}

/** Com menos pedra que isto ele não teria com que fechar o buraco de um veio. */
const PEDRA_PARA_FECHAR = 8;
/** De dentro da mina, leva só o minério que se vê das paredes, fecha o que abriu e volta aonde estava. `false`: não havia, ou faltava pedra. */
export async function colherAVista(ctx: Contexto, t: MinaPerto, blocos: readonly string[]): Promise<boolean> {
	if (pedras(await tenho(ctx)) < PEDRA_PARA_FECHAR) return false;
	escutar(ctx, t);
	const e = await ctx.corpo.estado();
	const aqui = t.em(e, PERTO_DO_VEIO)!;
	const perto = t.nos.filter((n) => n !== t.topo && distancia(n.p, e) <= PERTO_DO_VEIO && !t.outras.has(chave(n.p)));
	const ver = await ler(ctx, perto.flatMap((n) => voltaDe(celulasDe(n.p, n.alto))));
	const achados = perto.flatMap((n) => voltaDe(celulasDe(n.p, n.alto)).map((v) => ({ n, b: ver(v) })))
		.filter((x): x is { n: No; b: Bloco } => x.b !== undefined && blocos.includes(x.b.id) && !t.pisos.has(chave(x.b)));
	let levou = false;
	for (const { n, b } of achados.sort((x, y) => distancia(x.n.p, e) - distancia(y.n.p, e))) {
		if (levou && (await ctx.corpo.blocos([b]))[0]?.id !== b.id) continue;
		await irAte(ctx, t, n);
		if (await colherVeio(ctx, t, b, n.p)) levou = true;
	}
	if (levou) await remendar(ctx, t.m, t);
	await irAte(ctx, t, aqui);
	return levou;
}
