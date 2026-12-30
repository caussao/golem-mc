import { basename, dirname } from "node:path";
import { type Cerebro, type OrdemAoChefe, SemIA } from "@golem/cerebro";
import {
	acrescentar, alongarRua, areaDaVila, bausDoProjeto, type Caixa2, type CampoDaVila, chaoDoLote, deFrente, descreverVila, desenhar, type Lote, loteDe, lugaresDoEstoque, mudarEstilo, paraPng, type PedidoDeObra, planejarVila, raioDaVila, type Relevo,
	juntarRelevos, lugaresDasCamas, pontasDaRua, RAIO_DA_PONTA, seAtrapalham, tirar, trocar, type Vila, VilaInviavel, type Vista, voltaDoLote,
} from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { type Caixa, E_NOITE } from "@golem/habilidades";
import { anotarDito, type Memoria, ultimosDitos } from "@golem/memoria";
import type { Aviso, Central, Retrato, RetratoDaObra } from "../../golem/src/central.ts";
import type { EntregaDoGolem, RetratoDaEquipe, TarefaDeEquipe } from "../../golem/src/equipe.ts";
import type { Dono } from "../../golem/src/fila.ts";
import type { Contato } from "./contato.ts";
import { AJUDA, CASAS_PADRAO, falaDeVila, lerFrases, MAX_CASAS, semDuvida, type OrdemDoChefe, type PedidoDaVila } from "./frases.ts";
import { COMIDA } from "../../golem/src/comum.ts";
import { nomeEmPortugues } from "../../golem/src/nomes.ts";
import { oQueJuntar } from "./materiais.ts";
import { CAMA, type Falta, ferroDe, LINGOTE, maximoErguendo, type Onde, oQuePreparar, paraEquipar } from "./preparo.ts";

/** Os prazos, em ms. Os testes encurtam. */
export interface Prazos {
	/** Sem resposta por tanto tempo, ele caiu. Maior que a vida de uma reserva: quando a obra muda de mãos, a dele já venceu. */
	caiu: number;
	/** Responde, mas nenhum passo deu certo. */
	travou: number;
	/** Uma entrega que ele diz não conhecer: pode ainda estar chegando. */
	chegada: number;
	/** Quanto quem falhou numa tarefa fica sem ela. Dobra a cada falha da mesma tarefa. */
	castigo: number;
}
/** Até insistir na luz que ninguém conseguiu terminar. */
const LUZ_DE_NOVO = 30 * 60_000;
const PRAZOS: Prazos = { caiu: 60_000, travou: 15 * 60_000, chegada: 10_000, castigo: 60_000 };
const MAX_CASTIGO = 20 * 60_000;

type Fase = "sem-vila" | "olhando" | "erguendo" | "pronta";
/** Uma tarefa nas mãos de um Golem. */
interface Entrega {
	chave: string;
	golem: string;
	tipo: "olhar" | "erguer" | "juntar" | "iluminar" | "equipar" | "cuidar";
	texto: string;
	lote?: number;
	item?: string;
	quantidade?: number;
	/** Só em `iluminar`: que pedaço da vila. */
	parte?: number;
	/** Só em `equipar`: o que do estoque já tem dono. */
	itens?: string[];
	cama?: boolean;
	/** Só em `erguer`: quem pegou sabe da terra a tirar em volta. */
	volta?: true;
	quando: number;
	passos: number;
	/** Quando `passos` mudou pela última vez. */
	mudou: number;
}
type ObraEmCurso = NonNullable<EntregaDoGolem["obra"]>;

interface Estado {
	fase: Fase;
	/** Muda a cada vila: a obra 3 desta não é a obra 3 da outra. */
	vila: string;
	pedido?: PedidoDaVila;
	parado: boolean;
	entregas: Entrega[];
	/** Quantas entregas já foram feitas. */
	feitas: number;
	/** Por lote, o que o último que mexeu nele contou. */
	obras: Record<number, ObraEmCurso>;
	/** Falta clarear a vila. Fica para o fim: só com tudo de pé se vê onde sobra sombra. */
	escura?: boolean;
	/** Ninguém conseguiu clarear o resto: quando mandar tentar de novo. */
	luzDeNovo?: number;
	/** A rodada de luz em curso: os pedaços que faltam, e quantas obras estavam prontas quando ela começou. */
	luz?: { faltam: number[]; prontos: number };
	/** Por campo pronto, quando alguém cuidou dele pela última vez. */
	cuidados?: Record<number, number>;
	comecou?: number;
	terminou?: number;
	/** Os meios de terreno já olhados para esta vila, e o próximo a olhar. */
	olhados?: Pos[];
	proximo?: Pos;
	/** O que os donos pediram para a equipe juntar, e quanto ainda falta. */
	pedidos?: Falta[];
	/** Os lotes que um dono quer antes dos outros. */
	primeiro?: number[];
	/** Quem o chefe mandou parar, para "continua" valer para eles também. */
	mandados?: string[];
	/** Onde a equipe desta vila dorme. */
	dormitorio?: { vila: string; camas: Pos[] };
	/** A vila em que não coube um armazém. */
	semArmazem?: string;
	/** A vila em que já se conferiu se falta mina, bosque ou armazém. */
	uteisVistos?: string;
	/** A obra de quem parou para se equipar. O material dela está na mochila dele, então ela o espera até esta hora. */
	guardadas?: Record<string, { lote: number; ate: number }>;
	/** O que não coube na rua: alguém vai olhar o terreno da ponta, para ela continuar. */
	crescer?: { pedidos: { pedido: PedidoDeObra; vezes: number }[]; ponta: Pos; vistas: string[] };
}
/** Sem lugar para tudo, que parte do pedido tentar, e o menor que ainda é uma vila. */
const PARTES = [1, 0.85, 0.75, 0.5, 0.35];
/** Daqui para cima, o raio de sempre não mostra chão para todos nem em terreno liso: olha até onde um Golem enxerga. */
const VILA_GRANDE = 14;
const RAIO_MAXIMO = 96;
const MENOR_VILA = 3;
/** Quantos terrenos olhar antes de desistir da vila. */
const TERRENOS = 8;
/** De quem está mais longe que isto da vila, o chefe não espera a caminhada: chama com /tp. */
const LONGE = 200;
const CHAMAR_DE_NOVO = 3 * 60_000;
/** Menos terra do que isto em volta de uma casa pronta não vale a viagem. */
const POUCA_TERRA = 8;
/** O chefe não vê o relógio do jogo: pergunta de novo de tempos em tempos se já dá para caçar. */
const ATE_CLAREAR = 2 * 60_000;
/** A noite do jogo dura isto. */
const NOITE = 9 * 60_000;
/** Entre uma busca e outra da mesma coisa para a equipe. */
const BUSCAR_DE_NOVO = 10 * 60_000;
/** O ferro da armadura de todos vem em várias viagens. O que cada um já veste se vê na hora, então basta esperar o baú aparecer. */
const MAIS_FERRO = 90_000;
/** O trigo leva mais ou menos isto para amadurecer. */
const CUIDAR_DE_NOVO = 20 * 60_000;
/** Os campos que pedem gente de tempos em tempos. */
const DE_CUIDAR: ReadonlySet<string> = new Set(["plantacao", "cercado"]);
/** A mina espera por quem não tem mais nada a fazer: um turno lá leva vinte minutos. */
const DE_SOBRA: ReadonlySet<string> = new Set(["mina"]);
/** De longe ele não enxerga o chão: a vila comprida se clareia em pedaços. */
const PEDACO_DE_LUZ = 96;
/** Tantas obras novas já fazem sombra que chegue para outra rodada de tochas. */
const SOMBRA_NOVA = 4;
/** De quanto em quanto tempo ele conta aos donos como está tudo. */
const RESUMO = 10 * 60_000;
/** O mesmo aviso, sobre o mesmo Golem, não se repete antes disto. */
const REPETIR_AVISO = 10 * 60_000;
/** Quantas vezes ele conta, nesse tempo, quem foi fazer o quê. O resto está no resumo; sala de baús, luz e colheita ele sempre conta. */
const AVISOS = 3;
const SEMPRE_CONTA: ReadonlySet<Entrega["tipo"]> = new Set(["iluminar", "cuidar"]);
/** Mochila quase cheia. */
const PILHAS_DEMAIS = 32;
/** Sem lugar plano conhecido, vai a esta distância em cada direção. */
const PASSO_DA_BUSCA = 110;
const VAZIO: Estado = { fase: "sem-vila", vila: "", parado: false, entregas: [], feitas: 0, obras: {} };
/** Os jeitos de casa quando ninguém escolhe um, para a vila não ficar toda igual. */
const VARIEDADE = ["campo", "cabana", "pedra"] as const;
const RUSTICAS = ["lenhador", "pastor", "fazenda", "chale"] as const;
/** Numa vila deste tamanho para cima, o plano já traz madeira e onde guardar. As menores os têm a pedido. */
const CASAS_PARA_UTEIS = 4;
const UTEIS: readonly PedidoDeObra[] = [{ campo: "bosque" }, { modelo: "armazem" }];
/** Sem ninguém dizer o bicho, galinhas: só pedem sementes. Vazio, ninguém cuidaria dele. */
const CERCADO: PedidoDeObra = { campo: "cercado", bicho: "chicken" };
const uteisDe = ({ casas, uteis, mina, cercado }: PedidoDaVila): PedidoDeObra[] => {
	const vem = uteis !== false && casas >= CASAS_PARA_UTEIS;
	return [...(cercado ? [CERCADO] : []), ...(vem ? UTEIS : []), ...(mina ?? vem ? [{ campo: "mina" } as const] : [])];
};
/** Até onde da vila um poste de luz ainda é dela. */
const ONDE_HA_POSTE = 32;
/** Quanto a obra espera por quem foi se equipar. */
const GUARDADA = 8 * 60_000;
/** Por uma pá ou um machado ninguém larga a obra: isso ele pega quando ela acabar. */
const valeLargar = (e: { itens: string[]; cama: boolean } | undefined) => e !== undefined && (e.cama || e.itens.some((i) => !/_(?:shovel|axe|hoe)$/.test(i)));
const eArmazem = (l: Lote) => l.pedido?.modelo === "armazem";
const MADEIRA = "oak";

export interface OpcoesDoChefe {
	contatos: readonly Contato[];
	donos: readonly Dono[];
	memoria: Memoria;
	registrar?: (texto: string) => void;
	/** Só lê as frases que o código não entendeu. Sem ele, tudo funciona do mesmo jeito. */
	cerebro?: Cerebro;
	prazos?: Partial<Prazos>;
	/** `false`: só ergue, sem mandar buscar cama, ferro e comida antes. */
	preparar?: boolean;
	agora?: () => number;
}

/**
 * O chefe da equipe. Não tem conta no jogo: planeja a vila, entrega uma tarefa a cada Golem livre, acompanha pela
 * porta local deles e passa adiante a de quem caiu ou travou. Tudo o que decide fica em disco antes de valer.
 */
export class Chefe implements Central {
	readonly donos: readonly Dono[];
	readonly #contatos: readonly Contato[];
	readonly #memoria: Memoria;
	readonly #registrar: (texto: string) => void;
	readonly #cerebro: Cerebro | undefined;
	readonly #prazos: Prazos;
	readonly #comPreparo: boolean;
	/** Quando cada item chegou ao estoque pela última vez. */
	readonly #chegou = new Map<string, number>();
	readonly #agora: () => number;
	readonly #ouvintes = new Set<(a: Aviso) => void>();
	readonly #estado: Estado;
	#vila: Vila | undefined;
	#relevo: Relevo | undefined;
	/** O último retrato de cada um, e quando veio. */
	readonly #vistos = new Map<string, { retrato: RetratoDaEquipe; quando: number }>();
	/** Quem já foi dado por caído, para avisar uma vez só. */
	readonly #caidos = new Set<string>();
	/** Quem falhou em quê, e até quando fica sem aquilo. */
	readonly #castigos = new Map<string, number>();
	readonly #falhas = new Map<string, number>();
	/** O que ninguém foi buscar por ser noite, e até quando não vale tirar alguém de uma obra por isso. */
	readonly #noite = new Map<string, number>();
	/** A melhor vila menor vista enquanto se procura terreno para a inteira. */
	#menor: { vila: Vila; cabem: number; relevo: Relevo } | undefined;
	/** Quem já foi chamado para a vila com /tp, e até quando não se chama de novo. */
	readonly #trazidos = new Map<string, number>();
	/** Quem respondeu nesta volta. */
	readonly #presentes = new Set<string>();
	readonly #inicio: number;
	#resumiu: number;
	#ultimoResumo = "";
	/** O que já foi dito, e quando. */
	readonly #ditos = new Map<string, number>();
	#passando: Promise<void> | undefined;
	#encerrado = false;

	constructor(o: OpcoesDoChefe) {
		this.donos = o.donos;
		this.#contatos = o.contatos;
		this.#memoria = o.memoria;
		this.#registrar = o.registrar ?? (() => {});
		this.#cerebro = o.cerebro;
		this.#prazos = { ...PRAZOS, ...o.prazos };
		this.#agora = o.agora ?? Date.now;
		this.#comPreparo = o.preparar ?? true;
		this.#inicio = this.#resumiu = this.#agora();
		this.#estado = { ...structuredClone(VAZIO), ...o.memoria.guardado<Estado>("chefe") };
		this.#vila = o.memoria.guardado<Vila | null>("vila") ?? undefined;
		this.#relevo = o.memoria.guardado<Relevo | null>("relevo") ?? undefined;
		// O tempo em que o próprio chefe ficou desligado não conta contra ninguém.
		for (const e of this.#estado.entregas) e.mudou = this.#inicio;
	}

	get fase(): Fase { return this.#estado.fase; }
	get vila(): Vila | undefined { return this.#vila; }
	get entregas(): readonly Readonly<Entrega>[] { return this.#estado.entregas; }

	// --- a volta ------------------------------------------------------------------

	/** Olha a equipe, recolhe o que terminou e entrega o que falta. Chamadas juntas viram uma só. */
	passo(): Promise<void> {
		if (this.#encerrado) return Promise.resolve();
		return this.#passando ??= this.#dar().finally(() => { this.#passando = undefined; });
	}

	/** Não entrega mais nada e espera a volta em curso. Os Golems seguem com o que têm. */
	async encerrar(): Promise<void> {
		this.#encerrado = true;
		await this.#passando?.catch(() => undefined);
	}

	async #dar(): Promise<void> {
		this.#presentes.clear();
		await Promise.all(this.#contatos.map(async (c) => {
			try {
				this.#vistos.set(c.id, { retrato: await c.retrato(), quando: this.#agora() });
				this.#presentes.add(c.id);
				if (this.#caidos.delete(c.id)) this.#falar(`${this.#nome(c.id)} voltou.`);
			} catch { /* o tempo sem resposta decide */ }
		}));
		for (const c of this.#contatos) if (this.#respondeu(c.id)) await this.#recolher(c);
		this.#cobrarSumidos();
		this.#garantirArmazem();
		this.#garantirUteis();
		this.#limparEmVolta();
		this.#conferirFim();
		if (this.#estado.parado) return;
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id);
			if (!r) continue;
			const dele = this.#estado.entregas.find((e) => e.golem === c.id);
			if (!dele && r.livre) await this.#entregarA(c, r);
			else if (dele?.tipo === "juntar" && !(this.#prepara(r) && !this.#deMaterial(dele)) && (this.#cabeMaisUm(r) ? this.#proximoLote(c, r) : this.#proximoLote(c, r, true))) {
				// Abriu uma obra: ela vale mais que o estoque, e o que ele já juntou vai na mochila.
				this.#devolver(dele, "apareceu uma obra", false);
				await c.soltar(dele.chave).catch(() => undefined);
			} else if (dele?.tipo === "erguer" && valeLargar(this.#paraEquipar(c, r))) {
				// A obra espera por ele: com ferro na mão e onde renascer, ela anda mais do que o que ele perde indo buscar.
				(this.#estado.guardadas ??= {})[c.id] = { lote: dele.lote!, ate: this.#agora() + GUARDADA };
				this.#devolver(dele, `${r.nome} vai se equipar`, false);
				await c.soltar(dele.chave).catch(() => undefined);
			}
		}
		await this.#abrirMaos();
		this.#resumir();
	}

	// --- o que ele conta sem ninguém perguntar ---------------------------------------------

	/** Só com a equipe da versão nova: os donos ficam sabendo do que ele viu e do que mandou fazer. */
	#avisar(assunto: string, texto: string, sempre: boolean): void {
		const agora = this.#agora();
		for (const [k, q] of this.#ditos) if (q + REPETIR_AVISO <= agora) this.#ditos.delete(k);
		if (this.#equipados().length === 0 || this.#ditos.has(assunto) || (!sempre && this.#ditos.size >= AVISOS)) return this.#registrar(texto);
		this.#ditos.set(assunto, agora);
		this.#falar(texto);
	}

	/** Por que este serviço, agora. */
	#motivo(t: SemChave): string {
		switch (t.tipo) {
			case "erguer": return t.texto === "armazém" ? "a equipe precisa de uma sala de baús" : "";
			case "iluminar": return "vila escura enche de monstro";
			case "cuidar": return t.obra.campo === "mina" ? "minério nunca sobra" : t.obra.campo === "cercado" ? "faz tempo que ninguém alimenta os bichos" : "já deu tempo de crescer";
			case "equipar": return [...(t.itens.length > 0 ? [`falta a ele: ${t.itens.map((i) => nomeEmPortugues(i)).join(", ")}`] : []), ...(t.camas.length > 0 ? ["a cama vai para junto das outras"] : [])].join("; ");
			case "juntar": {
				const semArmadura = this.#equipados().filter((x) => x.tem?.semFerro.includes("iron_chestplate")).length;
				if (t.item === LINGOTE) return semArmadura > 0 ? `${semArmadura} sem armadura` : "ferramentas da equipe";
				if (t.item === CAMA) return "há quem não tenha cama";
				return t.item === COMIDA ? "o estoque de comida está baixo" : "as obras vão precisar";
			}
			default: return "";
		}
	}

	/** Um retrato curto da vila e do que está errado nela. */
	#resumir(): void {
		const { fase } = this.#estado;
		const equipe = this.#equipados();
		if (equipe.length === 0 || (fase !== "erguendo" && fase !== "pronta") || this.#agora() - this.#resumiu < RESUMO) return;
		this.#resumiu = this.#agora();
		const [prontos, total] = this.#contagem();
		const estoque = this.#estoque();
		const comida = Object.entries(estoque).reduce((s, [i, n]) => s + (/^(?:bread|baked_potato|cooked_\w+)$/.test(i) ? n : 0), 0);
		const quem = (serve: (r: RetratoDaEquipe) => boolean) => equipe.filter(serve).map((r) => r.nome).join(", ");
		const semArmadura = quem((r) => r.tem?.semFerro.includes("iron_chestplate") === true), cheios = quem((r) => (r.tem?.pilhas ?? 0) >= PILHAS_DEMAIS);
		const problemas = [
			...(this.#lotes().some((l) => eArmazem(l) && l.estado !== "pronto") ? ["a sala de baús ainda não está pronta"] : []),
			...(semArmadura ? [`sem armadura: ${semArmadura}`] : []), ...(cheios ? [`mochila cheia: ${cheios}`] : []), ...(this.#estado.luz?.faltam.length ? ["a vila ainda tem partes escuras"] : []),
		];
		const resumo = `resumo: ${prontos} de ${total} obras prontas. ${this.#equipe()} No estoque: ${estoque[LINGOTE] ?? 0} ferros e ${comida} comidas.${problemas.length > 0 ? ` Ainda falta resolver: ${problemas.join("; ")}.` : ""}`;
		// Nada mudou desde o último: repetir só enche a conversa.
		if (resumo === this.#ultimoResumo) return;
		this.#ultimoResumo = resumo;
		this.#falar(resumo);
	}

	// --- luz e campos -----------------------------------------------------------------

	/** A vila em pedaços que dá para enxergar de uma vez, com uma faixa em volta. */
	#pedacosDeLuz(): Caixa2[] {
		const a = areaDaVila(this.#vila!, 16);
		const [aoLongo, atravessado] = a.largura >= a.fundo ? ["largura", "x"] as const : ["fundo", "z"] as const;
		const n = Math.ceil(a[aoLongo] / PEDACO_DE_LUZ), lado = Math.ceil(a[aoLongo] / n);
		return Array.from({ length: n }, (_, i) => ({ ...a, [atravessado]: a[atravessado] + i * lado, [aoLongo]: Math.min(lado, a[aoLongo] - i * lado) }));
	}

	/** O pedaço da vila a clarear agora. Não espera a última casa: até lá, os monstros já mataram a equipe várias vezes. */
	/** `sobrou`: ele não tem mais nada a fazer. Só assim entra um segundo na luz, em outro pedaço. */
	#luzPara(c: Contato, r: RetratoDaEquipe, sobrou = false): { parte: number; tarefa: SemChave } | undefined {
		const s = this.#estado;
		if (!s.escura && (s.luzDeNovo === undefined ? s.luz?.faltam.length : this.#agora() >= s.luzDeNovo)) {
			s.escura = true;
			delete s.luzDeNovo;
		}
		if (!s.escura || !r.sabe.includes("iluminar")) return undefined;
		const casas = this.#lotes().filter((l) => l.tipo === "casa" && l.estado === "pronto").length;
		const [prontos, total] = this.#contagem();
		const armazem = this.#lotes().find(eArmazem);
		// Dois Golems só: antes de tudo, a sala de baús.
		if (this.#equipados().length < 3 && armazem && armazem.estado !== "pronto") return undefined;
		if (!s.luz || (s.luz.faltam.length === 0 && (prontos - s.luz.prontos >= SOMBRA_NOVA || (prontos === total && s.luz.prontos < total)))) {
			if (casas === 0) return undefined;
			s.luz = { faltam: this.#pedacosDeLuz().map((_, i) => i), prontos };
		}
		const emCurso = s.entregas.filter((e) => e.tipo === "iluminar");
		if (emCurso.length > 0 && !sobrou) return undefined;
		const parte = s.luz.faltam.find((p) => !emCurso.some((e) => e.parte === p) && !this.#castigado(c.id, `iluminar ${p}`));
		const area = parte === undefined ? undefined : this.#pedacosDeLuz()[parte];
		if (parte === undefined || !area) return undefined;
		const vila = this.#vila!, partes = this.#pedacosDeLuz().length;
		return { parte, tarefa: {
			tipo: "iluminar", texto: partes > 1 ? `iluminar a vila, parte ${parte + 1} de ${partes}` : "iluminar a vila",
			luz: { chave: `${s.vila}/luz${parte}`, nome: "luz da vila", dimensao: vila.dimensao, area, y: vila.centro.y, poste: vila.madeira }, vila: this.#cercas(),
		} };
	}

	/** O campo pronto que já está há tempo sem ninguém: trigo maduro que ninguém colhe não vira pão. */
	#campoPara(c: Contato, r: RetratoDaEquipe, quais = DE_CUIDAR): { lote: number; tarefa: SemChave } | undefined {
		if (!r.sabe.includes("cuidar")) return undefined;
		const l = this.#lotes().find((x) => quais.has(x.tipo) && x.estado === "pronto" && (this.#estado.cuidados?.[x.id] ?? 0) + CUIDAR_DE_NOVO < this.#agora()
			&& !this.#estado.entregas.some((e) => e.lote === x.id) && !this.#castigado(c.id, `cuidar ${x.id}`));
		if (!l) return undefined;
		const { obra } = this.#obra(l);
		return { lote: l.id, tarefa: { tipo: "cuidar", texto: `cuidar: ${l.nome}`, obra: { ...obra, campo: obra.campo! }, vila: this.#cercas() } };
	}

	/** Todos erguendo e ninguém buscando cama, ferro ou comida: a obra mais no começo espera. */
	async #abrirMaos(): Promise<void> {
		const equipe = this.#equipados();
		if (this.#estado.fase !== "erguendo" || equipe.length < 2 || this.#contatos.some((c) => this.#respondeu(c.id)?.livre)) return;
		const obras = this.#erguendo().filter((e) => this.#respondeu(e.golem));
		const certos = (e: Entrega) => this.#estado.obras[e.lote!]?.certos ?? 0;
		const maximo = maximoErguendo(equipe.length, true);
		const armazem = this.#lotes().find((l) => eArmazem(l) && l.estado !== "pronto");
		if (armazem && !obras.some((e) => e.lote === armazem.id)) {
			for (const e of obras.sort((a, b) => certos(a) - certos(b))) {
				const c = this.#contatos.find((x) => x.id === e.golem)!;
				if (this.#proximoLote(c, this.#respondeu(c.id)!)?.id !== armazem.id) continue;
				this.#devolver(e, "primeiro o armazém", false);
				await c.soltar(e.chave).catch(() => undefined);
				return;
			}
		}
		if (obras.length <= maximo) return;
		for (const e of obras.sort((a, b) => certos(a) - certos(b))) {
			const c = this.#contatos.find((x) => x.id === e.golem)!;
			// A cama que a própria casa pede não conta: sem ele na obra ela deixa de faltar, e a obra voltaria para ele em seguida.
			// E o que só se busca de dia não tira ninguém da obra de noite.
			if (!this.#falta(c, e, true)) continue;
			this.#devolver(e, "primeiro o que falta à equipe", false);
			await c.soltar(e.chave).catch(() => undefined);
			return;
		}
	}

	// --- preparar a equipe ------------------------------------------------------------

	/** Golem de uma versão antiga não sabe se equipar: com ele o chefe só ergue e abastece. */
	#prepara(r: RetratoDaEquipe): boolean { return this.#comPreparo && r.sabe.includes("equipar"); }
	#equipados(): RetratoDaEquipe[] {
		return this.#contatos.flatMap((c) => { const r = this.#respondeu(c.id); return r && !r.pausado && this.#prepara(r) ? [r] : []; });
	}
	#deMaterial(e: Entrega): boolean { return /_log$|^cobblestone$/.test(e.item ?? "") && !this.#estado.pedidos?.some((p) => p.item === e.item); }
	readonly #onde: Onde = {
		perto: (p) => this.#vila !== undefined && Math.hypot(p.x - this.#vila.centro.x, p.z - this.#vila.centro.z) < LONGE,
		junto: (p) => this.#dormitorio().some((c) => Math.hypot(p.x - c.x, p.z - c.z) < 1.5),
	};

	/** Onde a equipe dorme. Decidido uma vez só: se mudasse a cada casa nova, eles passariam o dia mudando a cama. */
	#dormitorio(): Pos[] {
		const { dormitorio, vila } = this.#estado;
		if (dormitorio?.vila === vila) return dormitorio.camas;
		if (!this.#vila || !this.#relevo || this.#estado.fase !== "erguendo") return [];
		const camas = lugaresDasCamas(this.#vila, this.#relevo, this.#contatos.length + 4);
		this.#estado.dormitorio = { vila, camas };
		this.#salvar();
		return camas;
	}

	/** O que toda vila deste tamanho tem e a planta deixou de fora, por falta de lugar ou por ser de antes. Uma vez por vila. */
	#garantirUteis(): void {
		const { fase, pedido, vila, uteisVistos, crescer } = this.#estado;
		if ((fase !== "erguendo" && fase !== "pronta") || !pedido || !this.#vila || !this.#relevo || uteisVistos === vila || crescer || this.#equipados().length === 0) return;
		this.#estado.uteisVistos = vila;
		const novas: Lote[] = [], semLugar: PedidoDeObra[] = [];
		for (const u of uteisDe(pedido)) {
			if (this.#lotes().some((l) => (u.campo ? l.tipo === u.campo : l.pedido?.modelo === u.modelo))) continue;
			try {
				novas.push(acrescentar(this.#vila, this.#relevo, u));
			} catch (x) {
				if (!(x instanceof VilaInviavel)) throw x;
				semLugar.push(u);
			}
		}
		if (novas.length > 0) this.#falar(this.#mudou(`faltava na vila, e pus no plano: ${novas.map((l) => l.nome).join(", ")}.`));
		if (semLugar.length > 0 && this.#crescer(semLugar.map((u) => ({ pedido: u, vezes: 1 }))))
			this.#falar(`falta lugar na rua para ${semLugar.map((u) => (u.modelo ? "o armazém" : u.campo === "mina" ? "a mina" : `o ${u.campo}`)).join(" e ")}: mando olhar o terreno na ponta dela.`);
		this.#salvar();
	}

	/** Vila sem armazém: acha lugar para um, nem que seja no de uma casa que ninguém começou. Sem ele não há onde guardar nada. */
	#garantirArmazem(): void {
		const { fase, pedido, semArmazem, vila, primeiro } = this.#estado;
		if (fase !== "erguendo" || !this.#vila || !this.#relevo || semArmazem === vila || pedido?.uteis === false || this.#equipados().length === 0) return;
		const casas = this.#lotes().filter((l) => l.tipo === "casa");
		if (casas.length < CASAS_PARA_UTEIS || casas.some(eArmazem)) return;
		const armazem: PedidoDeObra = { estilo: "rustico", modelo: "armazem" };
		const { centro } = this.#vila;
		const longe = (l: Lote) => Math.hypot(l.area.x + l.area.largura / 2 - centro.x, l.area.z + l.area.fundo / 2 - centro.z);
		const livres = casas.filter((l) => l.estado === "livre" && !primeiro?.includes(l.id)).sort((a, b) => longe(a) - longe(b));
		const tentar = (faz: () => Lote, frase: string) => {
			try {
				const l = faz();
				this.#falar(`${frase}, com ${bausDoProjeto(l.projeto!).length} baús: a equipe não tinha onde guardar as coisas. Ele vem antes das casas.`);
				return true;
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
				return false;
			}
		};
		if (tentar(() => acrescentar(this.#vila!, this.#relevo!, armazem), "pus um armazém no plano") || livres.some((l) => tentar(() => trocar(this.#vila!, this.#relevo!, l.id, armazem), `a ${l.nome} vira um armazém`))) this.#salvarVila();
		else {
			this.#estado.semArmazem = vila;
			this.#falar("não achei lugar para um armazém nesta vila: as coisas ficam nos baús da praça.");
		}
		this.#salvar();
	}

	/** O que a equipe ainda não tem e ninguém foi buscar, que este Golem possa buscar agora. */
	#falta(c: Contato, sem?: Entrega, agoraMesmo = false): Falta | undefined {
		return this.#tudoQueFalta(sem).find((f) => !this.#castigado(c.id, `juntar ${f.item}`) && !(agoraMesmo && (this.#noite.get(f.item) ?? 0) > this.#agora()));
	}
	/** `sem`: como se esta entrega não existisse. */
	#tudoQueFalta(sem?: Entrega): Falta[] {
		const equipe = this.#equipados();
		if (equipe.length === 0) return [];
		const vindo: Record<string, number> = {};
		for (const e of this.#estado.entregas) if (e.tipo === "juntar") vindo[e.item!] = (vindo[e.item!] ?? 0) + e.quantidade!;
		// Acabou de chegar e o baú não mostra: alguém já usou, ou a notícia não veio. Buscar de novo em seguida não teria fim.
		const agora = this.#agora(), dono = (item: string) => this.#estado.pedidos?.some((p) => p.item === item);
		return oQuePreparar(equipe, this.#estoque(), vindo, this.#onde, this.#estado.pedidos, this.#camasDasCasas(sem)).filter((f) => dono(f.item) || (this.#chegou.get(f.item) ?? -Infinity) + (f.item === LINGOTE ? MAIS_FERRO : BUSCAR_DE_NOVO) < agora);
	}
	#camasDasCasas(sem?: Entrega): number {
		return this.#estado.entregas.filter((e) => e !== sem && e.tipo === "erguer" && loteDe(this.#vila!, e.lote!)?.projeto?.blocos.some((b) => /_bed\b.*part=foot/.test(b.estado))).length;
	}
	/** Todos dividem a memória dos baús, mas a novidade leva uns segundos: vale o retrato de quem sabe mais. */
	#estoque(): Record<string, number> {
		const todos: Record<string, number> = {};
		for (const c of this.#contatos) for (const [i, n] of Object.entries(this.#respondeu(c.id)?.estoque ?? {})) todos[i] = Math.max(todos[i] ?? 0, n);
		return todos;
	}
	#paraEquipar(c: Contato, r: RetratoDaEquipe): { itens: string[]; cama: boolean } | undefined {
		if (!this.#prepara(r) || !this.#vila || !this.#relevo || this.#castigado(c.id, "equipar ")) return undefined;
		const outros = this.#estado.entregas.filter((e) => e.tipo === "equipar" && e.golem !== c.id);
		return paraEquipar(r, this.#estoque(), this.#onde, { camas: outros.filter((e) => e.cama).length, ferro: outros.reduce((s, e) => s + ferroDe(e.itens ?? []), 0) });
	}
	/** Se mais um pode ir para as obras sem deixar a equipe sem quem busque material. */
	#cabeMaisUm(r: RetratoDaEquipe): boolean {
		if (!this.#prepara(r)) return true;
		const preparando = this.#tudoQueFalta().length > 0 || this.#estado.entregas.some((e) => e.tipo === "juntar" && !this.#deMaterial(e));
		return this.#erguendo().length < maximoErguendo(this.#equipados().length, preparando);
	}

	/** As obras com alguém, sem contar quem só limpa em volta de uma casa pronta. */
	#erguendo(): Entrega[] {
		const limpar = new Set(this.#lotes().filter((l) => l.soLimpar).map((l) => l.id));
		return this.#estado.entregas.filter((e) => e.tipo === "erguer" && !limpar.has(e.lote!));
	}

	/** O retrato desta volta. Ausente em quem não respondeu agora. */
	#respondeu(id: string): RetratoDaEquipe | undefined {
		return this.#presentes.has(id) ? this.#vistos.get(id)?.retrato : undefined;
	}

	#nome(id: string): string {
		// Quem nunca respondeu ainda não disse o nome: vale o da pasta dele.
		return this.#vistos.get(id)?.retrato.nome ?? basename(dirname(id));
	}

	async #recolher(c: Contato): Promise<void> {
		const r = this.#respondeu(c.id)!;
		const soltar = (chave: string) => c.soltar(chave).catch((e: unknown) => this.#registrar(`${r.nome} não soltou ${chave}: ${(e as Error).message}`));
		// O que ele ainda tem de antes de cair, e já foi passado a outro.
		for (const d of r.entregas) if (!this.#estado.entregas.some((e) => e.chave === d.chave)) await soltar(d.chave);
		for (const e of this.#estado.entregas.filter((x) => x.golem === c.id)) {
			const d = r.entregas.find((x) => x.chave === e.chave);
			if (!d) {
				if (this.#agora() - e.quando > this.#prazos.chegada) this.#devolver(e, `${r.nome} não ficou com a tarefa`, false);
				continue;
			}
			if (e.lote !== undefined && d.obra) this.#estado.obras[e.lote] = d.obra;
			if (d.passos !== e.passos) {
				e.passos = d.passos;
				e.mudou = this.#agora();
				this.#salvar();
			}
			if (d.estado === "pronto") {
				this.#concluir(e, d, r);
				await soltar(e.chave);
			} else if (d.estado === "falhou") {
				const noite = d.motivo?.includes(E_NOITE) === true;
				this.#devolver(e, `${r.nome}: ${d.motivo ?? "não deu certo"}`, !noite);
				// A noite é a mesma para todos os que não têm armadura: mandar o próximo seria ouvir o mesmo não.
				if (noite && e.item && (this.#noite.get(e.item) ?? 0) < this.#agora()) this.#noite.set(e.item, this.#agora() + NOITE);
				if (noite) for (const o of this.#contatos) if (o === c || this.#respondeu(o.id)?.tem?.semFerro.includes("iron_chestplate")) this.#castigos.set(`${o.id} ${this.#oque(e)}`, this.#agora() + ATE_CLAREAR);
				await soltar(e.chave);
			} else if (r.pausado) {
				// Um dono mandou este Golem parar. Outro pode seguir com a obra.
				this.#devolver(e, `${r.nome} está parado`, false);
				await soltar(e.chave);
			} else if (this.#agora() - e.mudou > this.#prazos.travou) {
				this.#devolver(e, `${r.nome} travou`);
				await soltar(e.chave);
			}
		}
	}

	#cobrarSumidos(): void {
		const agora = this.#agora();
		for (const c of this.#contatos) {
			const visto = this.#vistos.get(c.id)?.quando ?? this.#inicio;
			const dele = this.#estado.entregas.filter((x) => x.golem === c.id);
			// Quem nunca apareceu e não deve nada não faz falta a ninguém.
			if (agora - visto <= this.#prazos.caiu || (dele.length === 0 && !this.#vistos.has(c.id))) continue;
			if (!this.#caidos.has(c.id)) this.#falar(`${this.#nome(c.id)} caiu.${dele.length > 0 ? ` Passo adiante: ${dele.map((e) => e.texto).join(", ")}.` : ""}`);
			this.#caidos.add(c.id);
			for (const e of dele) this.#devolver(e, "o Golem caiu", false);
		}
		// A equipe diminuiu enquanto o chefe estava desligado. As reservas de quem saiu também precisam vencer.
		if (agora - this.#inicio <= this.#prazos.caiu) return;
		for (const e of this.#estado.entregas.filter((x) => !this.#contatos.some((c) => c.id === x.golem))) this.#devolver(e, `${this.#nome(e.golem)} saiu da equipe`, false);
	}

	/** A tarefa volta para a fila. O lote continua começado: quem pegar segue do ponto em que parou. */
	#devolver(e: Entrega, motivo: string, castigar = true): void {
		this.#estado.entregas = this.#estado.entregas.filter((x) => x !== e);
		this.#registrar(`de volta para a fila: ${e.texto} (${motivo})`);
		// Não chegou a esse terreno: o próximo pode ter caminho.
		if (castigar && e.tipo === "olhar" && this.#estado.proximo && this.#outroTerreno({}, this.#estado.proximo)) castigar = false;
		if (castigar) {
			const oque = this.#oque(e);
			const n = (this.#falhas.get(oque) ?? 0) + 1;
			this.#falhas.set(oque, n);
			// Três idas e ninguém chegou a essa ponta: vale tentar a outra.
			if (e.tipo === "olhar" && this.#estado.crescer && n >= 3) {
				this.#falhas.delete(oque);
				this.#cresceu({});
				return;
			}
			this.#castigos.set(`${e.golem} ${oque}`, this.#agora() + Math.min(MAX_CASTIGO, this.#prazos.castigo * 2 ** (n - 1)));
			if (n === 3) this.#falar(`${e.texto} já deu errado três vezes. O último motivo: ${motivo}. Continuo tentando; você também pode trocar ou tirar esse lote se ele ainda não começou.`);
		}
		this.#salvar();
	}
	readonly #oque = (e: Pick<Entrega, "tipo" | "lote" | "item" | "parte">) => `${e.tipo} ${e.lote ?? e.item ?? e.parte ?? ""}`;
	readonly #castigado = (golem: string, oque: string) => (this.#castigos.get(`${golem} ${oque}`) ?? 0) > this.#agora();

	#concluir(e: Entrega, d: EntregaDoGolem, r: RetratoDaEquipe): void {
		this.#estado.entregas = this.#estado.entregas.filter((x) => x !== e);
		this.#falhas.delete(this.#oque(e));
		if (e.tipo === "olhar") {
			if (this.#estado.fase === "olhando") this.#planejar(d, r);
			else this.#cresceu(d);
		} else if (e.tipo === "erguer") {
			const l = this.#vila && loteDe(this.#vila, e.lote!);
			if (l) {
				l.estado = "pronto";
				// Acabou de ser semeado: a primeira colheita ainda demora.
				if (DE_CUIDAR.has(l.tipo) || DE_SOBRA.has(l.tipo)) (this.#estado.cuidados ??= {})[l.id] = this.#agora();
				if (e.volta) l.volta = true;
				delete l.soLimpar;
				this.#salvarVila();
				const [prontos, total] = this.#contagem();
				this.#falar(`pronto: ${l.nome}, por ${r.nome}. ${prontos} de ${total}.`);
			}
		} else if (e.tipo === "iluminar") {
			const { luz } = this.#estado;
			if (e.parte !== undefined && luz) luz.faltam = luz.faltam.filter((p) => p !== e.parte);
			const [prontos, total] = this.#contagem();
			const acabou = e.parte === undefined || !luz || luz.faltam.length === 0;
			// Com obra por fazer ainda vem sombra: a luz volta a ser olhada mais tarde.
			if (acabou && (prontos === total || e.parte === undefined) && (luz?.prontos ?? total) >= prontos) this.#estado.escura = false;
			this.#falar(acabou ? `a vila está iluminada, por ${r.nome}.${this.#estado.escura && prontos === total ? " Teve obra que ficou pronta depois; mando conferir se ela fez sombra." : ""}` : `${r.nome} clareou uma parte da vila. ${luz.faltam.length === 1 ? "Falta mais uma" : `Faltam mais ${luz.faltam.length}`}.`);
		} else if (e.tipo === "cuidar") {
			(this.#estado.cuidados ??= {})[e.lote!] = this.#agora();
			const campo = this.#vila && loteDe(this.#vila, e.lote!);
			this.#falar(`${r.nome} ${campo?.tipo === "mina" ? "fez um turno na mina" : campo?.tipo === "cercado" ? "cuidou dos bichos" : "colheu e plantou de novo"}: ${campo?.nome}.`);
		} else if (e.tipo === "equipar") this.#registrar(`${r.nome} está equipado`);
		else {
			this.#chegou.set(e.item!, this.#agora());
			for (const p of this.#estado.pedidos ?? []) if (p.item === e.item) p.quantidade -= e.quantidade!;
			if (this.#estado.pedidos) this.#estado.pedidos = this.#estado.pedidos.filter((p) => p.quantidade > 0);
			this.#registrar(`${r.nome} trouxe ${e.quantidade} ${e.item} para o estoque`);
		}
		this.#salvar();
	}

	#planejar(d: EntregaDoGolem, r: RetratoDaEquipe): void {
		const { pedido } = this.#estado;
		if (!pedido || !d.relevo) {
			this.#estado.fase = "sem-vila";
			this.#falar("não consegui ver o terreno. Peça a vila de novo.");
			return;
		}
		let { relevo } = d;
		const centro = { x: relevo.x + Math.floor(relevo.largura / 2), y: 0, z: relevo.z + Math.floor(relevo.fundo / 2) };
		const plano = this.#caber(pedido, relevo, { centro, dimensao: r.onde?.dimensao ?? "overworld", madeira: d.madeira });
		const quer = pedido.casas + (pedido.torres ?? 0);
		// Quem disse o lugar quer ali: um pouco menor serve. Sem lugar, só vale quase inteira.
		if (plano.vila && plano.cabem >= quer * (pedido.perto || pedido.onde ? 0.5 : 0.8)) {
			this.#vila = plano.vila;
			if (plano.cabem < quer) this.#falar(`aqui cabem ${plano.cabem} das ${quer} casas e torres. Faço essas primeiro; dá para pedir mais depois.`);
		} else {
			// Aqui não cabe tudo. Se nenhum outro lugar servir, vale o em que coube mais.
			if (plano.vila && plano.cabem > (this.#menor?.cabem ?? 0)) this.#menor = { vila: plano.vila, cabem: plano.cabem, relevo };
			const outro = this.#outroTerreno(d, { ...centro, y: r.onde?.y ?? 64 });
			if (outro) {
				if (this.#estado.olhados!.length === 1) this.#falar("aqui não cabe a vila inteira. Vou procurar um terreno melhor por perto.");
				this.#registrar(`${plano.motivo ?? `cabem só ${plano.cabem} de ${quer}`}; próximo terreno: (${outro.x} ${outro.z})`);
				return;
			}
			const menor = this.#menor;
			this.#menor = undefined;
			if (!menor) {
				this.#estado.fase = "sem-vila";
				this.#falar(`${plano.motivo}${(this.#estado.olhados?.length ?? 0) > 1 ? `, nem em outros ${this.#estado.olhados!.length - 1} lugares em volta` : ""}. Leve um Golem para outro lugar, ou diga as coordenadas.`);
				return;
			}
			this.#vila = menor.vila;
			relevo = menor.relevo;
			this.#falar(`o terreno daqui é apertado: em vez de ${quer} casas e torres, começo com ${menor.cabem}. Dá para pedir mais depois.`);
		}
		this.#menor = undefined;
		this.#relevo = relevo;
		this.#memoria.guardar("relevo", relevo);
		this.#estado.fase = "erguendo";
		this.#estado.escura = true;
		this.#estado.comecou = this.#agora();
		this.#salvarVila();
		const { x, y, z } = this.#vila.centro;
		this.#falar(`plano pronto: ${this.#lotes().filter((l) => l.tipo === "casa").length} casas e torres em volta da praça em (${x} ${y} ${z}), ${this.#contagem()[1]} obras ao todo. Diga "plano" para ver cada lote.`);
	}

	/** Guarda o que não coube e escolhe a ponta da rua que alguém vai olhar. `false`: a rua não tem para onde ir. */
	#crescer(pedidos: { pedido: PedidoDeObra; vezes: number }[]): boolean {
		const { crescer } = this.#estado;
		if (crescer) crescer.pedidos.push(...pedidos);
		else {
			const ponta = pontasDaRua(this.#vila!, this.#relevo!)[0];
			if (!ponta) return false;
			this.#estado.crescer = { pedidos, ponta, vistas: [] };
		}
		this.#salvar();
		return true;
	}

	/** Alguém olhou a ponta da rua, ou não chegou lá: a rua vai até onde der e recebe o que esperava. */
	#cresceu(d: Pick<EntregaDoGolem, "relevo">): void {
		const c = this.#estado.crescer;
		delete this.#estado.crescer;
		if (!c || !this.#vila || !this.#relevo || this.#estado.fase === "sem-vila") return;
		if (d.relevo) {
			this.#relevo = juntarRelevos(this.#relevo, d.relevo, areaDaVila(this.#vila, ONDE_HA_POSTE));
			this.#memoria.guardar("relevo", this.#relevo);
			alongarRua(this.#vila, this.#relevo);
		}
		const novas: Lote[] = [], faltam: typeof c.pedidos = [];
		for (const { pedido, vezes } of c.pedidos) {
			let n = 0;
			try {
				for (; n < vezes; n++) novas.push(acrescentar(this.#vila, this.#relevo, pedido));
			} catch (x) {
				if (!(x instanceof VilaInviavel)) throw x;
				faltam.push({ pedido, vezes: vezes - n });
			}
		}
		const vistas = [...c.vistas, `${c.ponta.x},${c.ponta.z}`];
		const ponta = faltam.length === 0 ? undefined : pontasDaRua(this.#vila, this.#relevo).find((p) => !vistas.includes(`${p.x},${p.z}`));
		if (ponta) this.#estado.crescer = { pedidos: faltam, ponta, vistas };
		const nomes = novas.map((l) => l.nome).join(", ");
		if (nomes) this.#falar(this.#mudou(`a rua cresceu, e coube: ${nomes}.`));
		if (faltam.length > 0 && !ponta) this.#falar("olhei as pontas da rua e não achei terreno para o resto do que você pediu. A vila fica como está.");
		this.#salvarVila();
		this.#salvar();
	}

	/** A maior parte do pedido que cabe neste terreno. As construções vêm da mais importante para a menos. */
	#caber(pedido: PedidoDaVila, relevo: Relevo, { centro, dimensao, madeira }: { centro: Pos; dimensao: string; madeira: string | undefined }): { vila?: Vila; cabem: number; motivo?: string } {
		const { modelo, plantacao } = pedido;
		const simples = casasSimples(pedido);
		let motivo: string | undefined;
		for (const parte of PARTES) for (const todas of pedido.obras ? [pedido.obras, simples] : [simples]) {
			const torres = todas.filter((o) => o.estilo === "torre" && modelo.estilo !== "torre"), casas = todas.filter((o) => !torres.includes(o));
			const n = Math.ceil(casas.length * parte);
			if (parte < 1 && n < MENOR_VILA) continue;
			const estas = [...casas.slice(0, n), ...torres.slice(0, Math.ceil(torres.length * parte))];
			try {
				const vila = planejarVila({ centro, dimensao, madeira: modelo.madeira ?? madeira ?? MADEIRA, ...(modelo.estilo ? { estilo: modelo.estilo } : {}), plantacao, uteis: uteisDe(pedido), casas: estas }, relevo);
				return { vila, cabem: estas.length };
			} catch (x) {
				if (!(x instanceof VilaInviavel)) throw x;
				motivo ??= x.message;
			}
		}
		return { cabem: 0, ...(motivo ? { motivo } : {}) };
	}

	/** O Golem que a pessoa chamou por um nome ou por um número: "golem 1" é o primeiro da lista. */
	#chamado(nome: string): Contato | undefined {
		const n = nome.toLowerCase().replaceAll(" ", "");
		const numero = Number(/^golem(\d{1,2})$/.exec(n)?.[1]);
		return this.#contatos.find((c) => this.#nome(c.id).toLowerCase() === n) ?? this.#contatos[numero - 1];
	}

	/** Onde olhar em seguida. Quem deu coordenadas quer ali. Perto de um Golem, só o que é mesmo perto. */
	#outroTerreno(d: Pick<EntregaDoGolem, "planos">, aqui: Pos): Pos | undefined {
		const s = this.#estado;
		delete s.proximo;
		if (!s.pedido || s.pedido.onde) return undefined;
		const ate = s.pedido.perto ? PASSO_DA_BUSCA : Infinity;
		const olhados = s.olhados ??= [];
		olhados.push(aqui);
		if (olhados.length >= TERRENOS) return undefined;
		const [casa] = olhados;
		const novo = (p: Pos) => Math.hypot(casa!.x - p.x, casa!.z - p.z) <= ate && olhados.every((o) => Math.hypot(o.x - p.x, o.z - p.z) >= 40);
		const emVolta = [1, 2].flatMap((n) => ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const).map(([x, z]) => ({ x: casa!.x + x * n * PASSO_DA_BUSCA, y: casa!.y, z: casa!.z + z * n * PASSO_DA_BUSCA })));
		const p = [...(d.planos ?? []), ...emVolta].find(novo);
		if (p) s.proximo = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
		return s.proximo;
	}

	/** Casa erguida antes de ele saber limpar em volta: volta para a fila, e quem pegar só tira a terra encostada nela. */
	#limparEmVolta(): void {
		if (!this.#vila || !this.#relevo || (this.#estado.fase !== "erguendo" && this.#estado.fase !== "pronta")) return;
		const cheias = this.#lotes().filter((l) => l.tipo === "casa" && l.estado === "pronto" && !l.volta);
		if (cheias.length === 0) return;
		for (const l of cheias) {
			l.volta = true;
			if (voltaDoLote(this.#vila, this.#relevo, l).length < POUCA_TERRA) continue;
			l.estado = "fazendo";
			l.soLimpar = true;
			this.#estado.fase = "erguendo";
			this.#falar(`a ${l.nome} ficou com terra encostada nas paredes: vou mandar limpar em volta.`);
		}
		this.#salvarVila();
		this.#salvar();
	}

	#conferirFim(): void {
		if (this.#estado.fase !== "erguendo" || this.#lotes().some((l) => l.estado !== "pronto")) return;
		if (this.#estado.escura) {
			// Sem ninguém que consiga, a vila não fica esperando para sempre.
			if (Math.max(0, ...[...this.#falhas].filter(([k]) => k.startsWith("iluminar ")).map(([, n]) => n)) < 4) return;
			this.#estado.escura = false;
			this.#estado.luzDeNovo = this.#agora() + LUZ_DE_NOVO;
			this.#falar("não consegui terminar de iluminar a vila. Vou mandar tentar de novo daqui a meia hora.");
		}
		this.#estado.fase = "pronta";
		this.#estado.terminou = this.#agora();
		this.#salvar();
		this.#falar(`a vila está pronta: ${this.#contagem()[1]} obras em ${minutos(this.#estado.terminou - (this.#estado.comecou ?? this.#estado.terminou))}.`);
	}

	/** O que se ergue. */
	#lotes(): Lote[] {
		return this.#vila?.lotes.filter((l) => l.projeto) ?? [];
	}
	#contagem(): [number, number] {
		const todos = this.#lotes();
		return [todos.filter((l) => l.estado === "pronto").length, todos.length];
	}

	// --- entregar -----------------------------------------------------------------

	async #entregarA(c: Contato, r: RetratoDaEquipe): Promise<void> {
		const escolha = this.#escolher(c, r);
		if (!escolha) return;
		const { tarefa, ...resto } = escolha;
		const agora = this.#agora();
		if (tarefa.tipo !== "olhar" && await this.#trazer(c, r)) return;
		// O relógio na chave: se o estado do chefe se perder, ela não repete a de uma entrega antiga.
		const chave = `${agora.toString(36)}.${++this.#estado.feitas}`;
		const e: Entrega = { ...resto, chave, golem: c.id, tipo: tarefa.tipo, texto: tarefa.texto, quando: agora, passos: 0, mudou: agora, ...(tarefa.tipo === "erguer" && tarefa.obra.volta ? { volta: true as const } : {}) };
		// Em disco antes de sair: se o chefe cair agora, ao voltar ele sabe com quem ela está.
		this.#estado.entregas.push(e);
		if (e.tipo === "erguer") delete this.#estado.guardadas?.[c.id];
		const lote = e.lote === undefined ? undefined : loteDe(this.#vila!, e.lote);
		if (lote?.estado === "livre") {
			lote.estado = "fazendo";
			this.#salvarVila();
		}
		this.#salvar();
		const motivo = this.#motivo(tarefa);
		this.#avisar(this.#oque(e), `${r.nome} fica com: ${tarefa.texto}${motivo ? ` (${motivo})` : ""}`, SEMPRE_CONTA.has(e.tipo) || (lote !== undefined && eArmazem(lote)));
		try {
			await c.entregar({ ...tarefa, chave } as TarefaDeEquipe);
		} catch (x) {
			// Pode ter chegado ou não. O próximo retrato dele diz.
			this.#registrar(`entrega para ${r.nome}: ${(x as Error).message}`);
		}
	}

	/** Está longe da vila, e há outro Golem lá: vai até ele com /tp antes de receber trabalho. */
	async #trazer(c: Contato, r: RetratoDaEquipe): Promise<boolean> {
		const vila = this.#vila!;
		const longe = (o: RetratoDaEquipe["onde"]) => (!o || o.dimensao !== vila.dimensao ? Infinity : Math.hypot(o.x - vila.centro.x, o.z - vila.centro.z));
		if (!r.onde || longe(r.onde) < LONGE || this.donos.length === 0 || (this.#trazidos.get(c.id) ?? 0) > this.#agora()) return false;
		const la = this.#contatos.find((o) => o !== c && longe(this.#respondeu(o.id)?.onde) < LONGE);
		if (!la) return false;
		this.#trazidos.set(c.id, this.#agora() + CHAMAR_DE_NOVO);
		this.#registrar(`${r.nome} está longe da vila: vai até ${this.#nome(la.id)}`);
		return c.pedir(this.donos[0]!, `dá tp no ${this.#nome(la.id)}`).then(() => true, () => false);
	}

	/** O lote que espera por este Golem. */
	#guardada(golem: string): number | undefined {
		const g = this.#estado.guardadas?.[golem];
		return g && g.ate > this.#agora() ? g.lote : undefined;
	}

	/** A obra que este Golem pode pegar agora. */
	#proximoLote(c: Contato, r: RetratoDaEquipe, soLimpar = false): Lote | undefined {
		const vila = this.#vila;
		if (this.#estado.fase !== "erguendo" || !vila || !r.sabe.includes("erguer")) return undefined;
		const comAlguem = this.#estado.entregas.flatMap((e) => (e.lote === undefined ? [] : loteDe(vila, e.lote) ?? []));
		const longe = (l: Lote) => (r.onde ? Math.hypot(l.area.x + l.area.largura / 2 - r.onde.x, l.area.z + l.area.fundo / 2 - r.onde.z) : 0);
		// Primeiro o que alguém largou no meio; depois as casas e a plantação; por fim a praça e as ruas, já sem andaime por perto.
		const sua = this.#guardada(c.id);
		const dosOutros = new Set(this.#contatos.flatMap((o) => (o === c || !this.#respondeu(o.id) ? [] : this.#guardada(o.id) ?? [])));
		const vez = (l: Lote) => {
			if (l.id === sua) return -2;
			if (this.#prepara(r) && eArmazem(l)) return -1;
			if (l.estado === "fazendo") return 0;
			const pedido = this.#estado.primeiro?.indexOf(l.id) ?? -1;
			if (pedido >= 0) return 0.1 + pedido / 1000;
			if (!deFrente(l)) return 2;
			// O trigo cresce enquanto o resto sobe, e o armazém guarda o que os outros trazem.
			return !this.#prepara(r) ? 1 : l.tipo === "plantacao" ? 0.5 : 1;
		};
		return this.#lotes().filter((l) => l.estado !== "pronto" && (!soLimpar || l.soLimpar) && !dosOutros.has(l.id) && !comAlguem.some((o) => o.id === l.id || seAtrapalham(l, o)) && !this.#castigado(c.id, `erguer ${l.id}`))
			.sort((a, b) => vez(a) - vez(b) || longe(a) - longe(b) || a.id - b.id)[0];
	}

	/** Os lugares de cama na ordem dele: cada um começa por um, para dois não disputarem o mesmo. */
	#camasPara(c: Contato): Pos[] {
		const lugares = this.#dormitorio();
		const vez = this.#contatos.indexOf(c) % Math.max(1, lugares.length);
		return [...lugares.slice(vez), ...lugares.slice(0, vez)];
	}

	/** O que já há nos baús para ele: ferramentas, armadura e cama. */
	#equiparPara(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const seu = this.#paraEquipar(c, r);
		const camas = seu?.cama ? this.#camasPara(c) : [];
		if (!seu || (seu.itens.length === 0 && camas.length === 0)) return undefined;
		return { itens: seu.itens, cama: camas.length > 0, tarefa: { tipo: "equipar", texto: "me equipar para a vila", itens: seu.itens, camas, vila: this.#cercas() } };
	}
	/** O que falta à equipe e ele pode ir buscar. */
	#juntarPara(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const baus = r.sabe.includes("juntar") ? lugaresDoEstoque(this.#vila!, this.#relevo!) : [];
		const falta = baus.length > 0 ? this.#falta(c) : undefined;
		return falta && { ...falta, tarefa: { tipo: "juntar", texto: textoDeJuntar(falta), ...falta, baus, vila: this.#cercas() } };
	}

	#escolher(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const { fase, pedido, entregas } = this.#estado;
		if (fase === "olhando" && pedido) {
			if (entregas.some((e) => e.tipo === "olhar") || !r.onde || !r.sabe.includes("olhar") || this.#castigado(c.id, "olhar ")) return undefined;
			const perto = pedido.perto === undefined ? undefined : this.#chamado(pedido.perto);
			if (perto && perto !== c && this.#respondeu(perto.id)) return undefined;
			const centro = this.#estado.proximo ?? (pedido.onde ? { x: pedido.onde.x, y: pedido.onde.y ?? r.onde.y, z: pedido.onde.z } : { x: r.onde.x, y: r.onde.y, z: r.onde.z });
			return { tarefa: { tipo: "olhar", texto: "olhar o terreno da vila", centro, raio: pedido.casas + (pedido.torres ?? 0) > VILA_GRANDE ? RAIO_MAXIMO : raioDaVila(pedido.casas + (pedido.torres ?? 0) + 2 + uteisDe(pedido).length, maiorDe(pedido)) } };
		}
		if (!this.#vila || !this.#relevo) return undefined;
		const { crescer } = this.#estado;
		if (crescer && (fase === "erguendo" || fase === "pronta") && r.sabe.includes("olhar") && !entregas.some((e) => e.tipo === "olhar") && !this.#castigado(c.id, "olhar "))
			return { tarefa: { tipo: "olhar", texto: "olhar o terreno no fim da rua", centro: crescer.ponta, raio: RAIO_DA_PONTA } };
		// Vila pronta também tem trigo para colher, e gente que come e gasta ferramenta.
		if (fase === "pronta") return this.#campoPara(c, r) ?? (this.#prepara(r) ? this.#equiparPara(c, r) : undefined) ?? this.#luzPara(c, r, true) ?? (this.#prepara(r) ? this.#juntarPara(c, r) : undefined) ?? this.#campoPara(c, r, DE_SOBRA);
		if (fase !== "erguendo") return undefined;
		const vila = this.#vila;
		const darLote = (l: Lote | undefined) => l && { lote: l.id, tarefa: { ...this.#obra(l), vila: this.#cercas() } };
		const erguer = darLote(this.#proximoLote(c, r));
		if (this.#prepara(r)) {
			const equipar = this.#equiparPara(c, r);
			if (equipar) return equipar;
			if (erguer && erguer.lote === this.#guardada(c.id)) return erguer;
			const falta = this.#juntarPara(c, r);
			// A sala de baús sai na frente do campo e da luz; o resto pode esperar por eles.
			const oArmazem = erguer && eArmazem(loteDe(vila, erguer.lote)!);
			const antes = oArmazem ? undefined : this.#campoPara(c, r) ?? this.#luzPara(c, r);
			if (antes) return antes;
			// O mais urgente sai na frente; depois um já ergue, enquanto os outros buscam o resto.
			const ninguemErgue = this.#erguendo().length === 0, alguemBusca = entregas.some((e) => e.tipo === "juntar");
			const guardar = erguer && alguemBusca && this.#cabeMaisUm(r) && eArmazem(loteDe(vila, erguer.lote)!);
			if (falta && !guardar && !(erguer && ninguemErgue && alguemBusca)) return falta;
		}
		if (erguer && this.#cabeMaisUm(r)) return erguer;
		const limpar = darLote(this.#proximoLote(c, r, true));
		if (limpar) return limpar;
		// Tudo o que falta já tem gente: em vez de olhar um colega clarear a vila, ele clareia outro pedaço.
		const luz = !erguer && this.#prepara(r) ? this.#luzPara(c, r, true) : undefined;
		if (luz) return luz;
		const { escura } = this.#estado;
		if (escura && !this.#prepara(r) && this.#lotes().every((l) => l.estado === "pronto")) {
			if (entregas.some((e) => e.tipo === "iluminar") || !r.sabe.includes("iluminar") || this.#castigado(c.id, "iluminar ")) return undefined;
			return { tarefa: { tipo: "iluminar", texto: "iluminar a vila", luz: { chave: `${this.#estado.vila}/luz`, nome: "luz da vila", dimensao: vila.dimensao, area: areaDaVila(vila), y: vila.centro.y, poste: vila.madeira }, vila: this.#cercas() } };
		}
		// Ninguém mais cabe nas obras agora: abastece quem está nelas.
		const casas = this.#lotes().filter((l) => l.estado === "livre" || (this.#prepara(r) && l.estado === "fazendo" && !l.soLimpar));
		const resta = (l: Lote) => { const o = this.#estado.obras[l.id]; return o?.total ? 1 - o.certos / o.total : 1; };
		const ha = { ...r.estoque };
		for (const e of entregas) if (e.tipo === "juntar") ha[e.item!] = (ha[e.item!] ?? 0) + e.quantidade!;
		const juntar = r.sabe.includes("juntar") ? oQueJuntar(vila, casas, ha, resta) : undefined;
		const baus = juntar ? lugaresDoEstoque(vila, this.#relevo) : [];
		// Nada a buscar: mais um nas obras não tira material de ninguém.
		if (!juntar || baus.length === 0 || this.#castigado(c.id, `juntar ${juntar.item}`)) return erguer ?? this.#campoPara(c, r, DE_SOBRA);
		return { ...juntar, tarefa: { tipo: "juntar", texto: `juntar ${juntar.quantidade} ${nomeEmPortugues(juntar.item, juntar.quantidade)} para a vila`, ...juntar, baus, vila: this.#cercas() } };
	}

	#obra(l: Lote): Extract<SemChave, { tipo: "erguer" }> {
		const antes = this.#estado.obras[l.id];
		return {
			tipo: "erguer", texto: l.nome,
			obra: {
				chave: `${this.#estado.vila}/${l.id}`, nome: l.nome, dimensao: this.#vila!.dimensao, projeto: l.projeto!, origem: l.origem!, alicerce: l.alicerce ?? [], chao: chaoDoLote(this.#vila!, this.#relevo!, l), ...(l.tipo === "casa" ? { volta: voltaDoLote(this.#vila!, this.#relevo!, l) } : {}),
				...(l.tipo !== "casa" && deFrente(l) ? { campo: l.tipo as CampoDaVila } : {}), ...(l.pedido?.campo && l.pedido.bicho ? { bicho: l.pedido.bicho } : {}), ...(l.subsolo ? { subsolo: l.subsolo } : {}), ...(antes?.limpo ? { limpo: true } : {}), ...(antes?.comecou ? { comecou: antes.comecou } : {}),
			},
		};
	}

	/** O que ninguém pode atravessar cavando, e o terreno de onde não se tira material. */
	#cercas(): { obras: Caixa[]; terras: Caixa[]; baus: Pos[] } {
		const { dimensao, lotes } = this.#vila!;
		const obras = lotes.filter((l) => l.projeto && l.estado !== "livre").map((l): Caixa => {
			const { tamanho: t } = l.projeto!;
			return { dimensao, min: l.origem!, max: { x: l.origem!.x + t.x - 1, y: l.origem!.y + t.y - 1, z: l.origem!.z + t.z - 1 } };
		});
		const terras = lotes.map((l): Caixa => ({ dimensao, min: { x: l.area.x, y: -64, z: l.area.z }, max: { x: l.area.x + l.area.largura - 1, y: 320, z: l.area.z + l.area.fundo - 1 } }));
		return { obras, terras, baus: lugaresDoEstoque(this.#vila!, this.#relevo!) };
	}

	// --- o que os donos pedem ----------------------------------------------------------

	async pedir(dono: Dono, frase: string): Promise<string> {
		const conversa = ultimosDitos(this.#memoria);
		anotarDito(this.#memoria, frase, dono.nome);
		const r = await this.#atender(dono, frase, conversa);
		anotarDito(this.#memoria, r);
		return r;
	}

	async #atender(dono: Dono, frase: string, conversa: readonly string[]): Promise<string> {
		let ordens = lerFrases(frase);
		if (this.#cerebro && !(ordens && semDuvida(ordens))) {
			const lidas = await this.#perguntar(dono, frase, conversa);
			// Com a IA fora do ar, vale o que o código entendeu.
			if (typeof lidas !== "string") ordens = lidas;
			else if (!ordens) return lidas;
		}
		if (!ordens) return `não entendi. ${AJUDA}`;
		// "Junta todos no Golem2 e faz uma vila": é lá que ela fica.
		const reunir = ordens.find((o) => o.tipo === "reunir");
		if (reunir) ordens = ordens.map((o) => (o.tipo === "vila" && !o.pedido.perto && !o.pedido.onde ? { ...o, pedido: { ...o.pedido, perto: reunir.golem } } : o));
		this.#registrar(`${dono.nome} pediu: ${frase} → ${ordens.map((o) => o.tipo).join(", ")}`);
		const respostas: string[] = [];
		for (const o of ordens) {
			try {
				respostas.push(await this.#cumprir(dono, o, ordens.slice(ordens.indexOf(o) + 1).some((x) => x.tipo === "vila")));
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
				respostas.push(`não deu: ${e.message}.`);
			}
		}
		void this.passo().catch((e: unknown) => this.#registrar(`problema: ${(e as Error).message}`));
		// Várias ordens que esbarram na mesma coisa são um aviso só.
		return [...new Set(respostas)].join(" ");
	}

	/** A IA só traduz a frase para o que o código já sabe fazer. */
	async #perguntar(dono: Dono, frase: string, conversa: readonly string[]): Promise<OrdemDoChefe[] | string> {
		const { fase, parado } = this.#estado;
		const [prontos, total] = this.#contagem();
		let lidas: OrdemAoChefe[];
		try {
			lidas = await this.#cerebro!.mandar({
				de: dono.nome, frase, conversa,
				vila: { "sem-vila": "não há vila", olhando: "em andamento: ainda olhando o terreno", erguendo: `em andamento: ${prontos} de ${total} obras prontas`, pronta: `pronta, com ${total} obras` }[fase] + (parado ? "; a equipe está parada" : ""),
				lotes: this.#vila && fase !== "sem-vila" ? descreverVila(this.#vila) : [],
				golems: this.#contatos.map((c) => ({ nome: this.#nome(c.id), fazendo: this.#presentes.has(c.id) ? this.#vistos.get(c.id)!.retrato.atividade : "desligado" })), estoque: this.#estoque(),
			});
		} catch (e) {
			if (!(e instanceof SemIA)) throw e;
			return `não entendi, e a IA não ajudou (${e.motivo}). ${AJUDA}`;
		}
		const ordens = lidas.map((o): OrdemDoChefe => {
			if (o.tipo === "acrescentar") return { ...o, vezes: o.vezes ?? 1 };
			if (o.tipo !== "vila") return o;
			const obras = (o.construcoes ?? []).flatMap((c) => Array.from({ length: c.vezes }, () => c.pedido)).slice(0, MAX_CASAS);
			const torres = obras.length > 0 ? obras.filter((x) => x.estilo === "torre").length : o.torres;
			return { tipo: "vila", pedido: {
				casas: obras.length > 0 ? obras.length - torres! : o.casas ?? CASAS_PADRAO, modelo: o.pedido ?? {}, plantacao: o.plantacao !== false, ...(obras.length > 0 ? { obras } : {}), ...(torres ? { torres } : {}), ...(o.cercado ? { cercado: true } : {}),
				...(o.uteis === false ? { uteis: false } : {}), ...(o.perto ? { perto: o.perto } : {}), ...(o.onde ? { onde: o.onde } : {}),
			} };
		});
		return fase === "sem-vila" && falaDeVila(frase) ? juntarEmVila(ordens) : ordens;
	}

	/** O plano em andamento, para mudar. */
	#aberta(): { vila: Vila; relevo: Relevo } {
		if (!this.#vila || !this.#relevo || (this.#estado.fase !== "erguendo" && this.#estado.fase !== "pronta")) throw new VilaInviavel(this.#estado.fase === "olhando" ? "ainda estou fazendo o plano" : "não há vila nenhuma");
		return { vila: this.#vila, relevo: this.#relevo };
	}

	/**
	 * Quem está num pedido que não veio do chefe. Parar guarda o pedido; se a mesma frase já dá outro trabalho a todos,
	 * o pedido sai da fila, senão ele não teria mãos para o novo.
	 */
	async #pararOsOcupados(dono: Dono, largar: boolean): Promise<string> {
		const falas = await Promise.all(this.#contatos.filter((c) => !this.#estado.entregas.some((e) => e.golem === c.id)).map(async (c) => {
			// O retrato da última volta pode ser de antes do pedido dele.
			const r = await c.retrato().catch(() => undefined);
			if (!r || r.livre || r.pausado) return;
			try {
				await c.pedir(dono, "para");
				if (!largar) return void (this.#estado.mandados = [...new Set([...this.#estado.mandados ?? [], c.id])]);
				await c.pedir(dono, "cancela tudo");
				await c.pedir(dono, "continua");
				return ` ${this.#nome(c.id)} deixou de lado: ${r.atividade}.`;
			} catch (e) {
				return ` ${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
			}
		}));
		this.#salvar();
		return falas.filter(Boolean).join("");
	}

	/** `vemVila`: a mesma frase ainda pede uma vila. */
	async #cumprir(dono: Dono, o: OrdemDoChefe, vemVila = false): Promise<string> {
		switch (o.tipo) {
			case "ajuda": return AJUDA;
			case "vila": return this.#comecar(o.pedido);
			case "status": return this.#status();
			case "equipe": return this.#equipe();
			case "plano": {
				const { vila } = this.#aberta();
				return `${descreverVila(vila).join("; ")}.`;
			}
			case "para": {
				this.#estado.parado = true;
				const ocupados = await this.#pararOsOcupados(dono, vemVila);
				await this.#recolherTudo();
				return (vemVila ? "parei o que estavam fazendo." : PAREI) + ocupados;
			}
			case "continua":
				this.#estado.parado = false;
				for (const c of this.#contatos) if (this.#estado.mandados?.includes(c.id)) await c.pedir(dono, "continua").catch(() => undefined);
				delete this.#estado.mandados;
				this.#salvar();
				return this.#estado.fase === "erguendo" || this.#estado.fase === "olhando" ? "continuando." : "pode pedir: não há vila em andamento.";
			case "cancela": {
				if (this.#estado.fase !== "erguendo" && this.#estado.fase !== "olhando") return "não há vila em andamento.";
				await this.#recolherTudo();
				const [prontos, total] = this.#contagem();
				const olhava = this.#estado.fase === "olhando";
				this.#estado.fase = "sem-vila";
				this.#salvar();
				return olhava ? "deixei a vila de lado." : `deixei a vila de lado, com ${prontos} de ${total} obras prontas. O que está de pé fica.`;
			}
			case "trocar": {
				const { vila, relevo } = this.#aberta();
				const nova = trocar(vila, relevo, o.id, o.pedido);
				return this.#mudou(`trocado: o lote ${nova.id} vai ser ${semNumero(nova.nome)}, em (${nova.area.x} ${nova.y} ${nova.area.z}).`);
			}
			case "tirar": {
				const { vila, relevo } = this.#aberta();
				return this.#mudou(`tirei ${tirar(vila, relevo, o.id).nome}.`);
			}
			case "acrescentar": {
				const { vila, relevo } = this.#aberta();
				if (!o.pedido.campo && vila.lotes.filter((l) => l.tipo === "casa").length + o.vezes > MAX_CASAS) return `uma vila vai até ${MAX_CASAS} casas.`;
				const novas: Lote[] = [];
				try {
					for (let i = 0; i < o.vezes; i++) novas.push(acrescentar(vila, relevo, o.pedido.campo === "cercado" ? { ...CERCADO, ...o.pedido } : o.pedido));
				} catch (e) {
					if (!(e instanceof VilaInviavel)) throw e;
					const pedido = o.pedido.campo === "cercado" ? { ...CERCADO, ...o.pedido } : o.pedido;
					if (this.#crescer([{ pedido, vezes: o.vezes - novas.length }])) {
						const espera = "A rua encheu: mando olhar o terreno na ponta dela, para continuar de lá.";
						return novas.length === 0 ? espera : this.#mudou(`acrescentei ${novas.map((l) => l.nome).join(", ")}. ${espera}`);
					}
					if (novas.length === 0) throw e;
				}
				return this.#mudou(`acrescentei ${novas.map((l) => l.nome).join(", ")}${novas.length < o.vezes ? `; as outras ${o.vezes - novas.length} não couberam` : ""}.`);
			}
			case "estilo": {
				const { vila, relevo } = this.#aberta();
				const mudadas = mudarEstilo(vila, relevo, o.pedido);
				return this.#mudou(mudadas.length === 0 ? "todas as casas já começaram; vale para as próximas que você pedir." : `mudei ${mudadas.length === 1 ? "a casa que ainda não tinha começado" : `as ${mudadas.length} casas que ainda não tinham começado`}. O que já está de pé fica como está.`);
			}
			case "iluminar": {
				this.#aberta();
				this.#estado.escura = true;
				delete this.#estado.luz;
				for (const k of [...this.#falhas.keys(), ...this.#castigos.keys()]) if (/(?:^| )iluminar /.test(k)) { this.#falhas.delete(k); this.#castigos.delete(k); }
				const falta = this.#lotes().some((l) => l.estado !== "pronto");
				this.#estado.fase = "erguendo";
				this.#salvar();
				if (this.#equipados().length > 0) return "o próximo que ficar livre vai pôr tocha em todo ponto escuro da vila, sem esperar as obras.";
				return falta ? "a vila vai ser toda iluminada assim que as obras acabarem." : "vou mandar olhar a vila e pôr tocha em todo ponto escuro.";
			}
			case "responder": return o.texto;
			case "preparar": return this.#preparar(dono, o.itens);
			case "primeiro": {
				const { vila } = this.#aberta();
				const lotes = o.lotes.flatMap((id) => { const l = loteDe(vila, id); return l?.projeto && l.estado !== "pronto" ? [l] : []; });
				if (lotes.length === 0) return "esses lotes já estão prontos ou não existem.";
				this.#estado.primeiro = lotes.map((l) => l.id);
				this.#salvar();
				return `primeiro: ${lotes.map((l) => l.nome).join(", ")}.`;
			}
			case "reunir": {
				const alvo = this.#chamado(o.golem);
				if (!alvo || !this.#respondeu(alvo.id)) return alvo ? `${this.#nome(alvo.id)} está desligado.` : `não conheço ${o.golem}. Na equipe: ${this.#contatos.map((c) => this.#nome(c.id)).join(", ") || "ninguém ainda"}.`;
				const nome = this.#nome(alvo.id);
				const outros = this.#contatos.filter((c) => c !== alvo && this.#respondeu(c.id));
				if (outros.length === 0) return `só ${nome} está ligado: não há quem chamar.`;
				const ditos = await Promise.all(outros.map(async (c) => {
					try {
						const r = await c.pedir(dono, `dá tp no ${nome}`);
						return r === "indo." ? "" : ` ${this.#nome(c.id)}: ${r}`;
					} catch (e) {
						return ` ${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
					}
				}));
				return `chamei ${outros.map((c) => this.#nome(c.id)).join(", ")} para junto de ${nome}.${ditos.join("")}`;
			}
			case "recado": {
				if (o.golem === undefined) return (await Promise.all(this.#contatos.filter((x) => this.#respondeu(x.id)).map((x) => this.#cumprir(dono, { ...o, golem: this.#nome(x.id) })))).join(" ") || "nenhum Golem está ligado agora.";
				const c = this.#chamado(o.golem);
				if (!c) return `não conheço ${o.golem}. Na equipe: ${[...this.#vistos.values()].map((v) => v.retrato.nome).join(", ") || "ninguém ainda"}.`;
				try {
					return `${this.#nome(c.id)}: ${await c.pedir(dono, o.frase)}`;
				} catch (e) {
					return `${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
				}
			}
		}
	}

	/** Cada item vira serviço de um Golem só. Com vila, quem ficar livre busca e deixa no baú da praça; sem ela, cada um já recebe o seu. */
	async #preparar(dono: Dono, itens: readonly Falta[]): Promise<string> {
		const lista = itens.map((f) => textoDeJuntar(f).replace(/^juntar | para a equipe$/g, ""));
		if (this.#estado.fase === "erguendo") {
			const outros = (this.#estado.pedidos ?? []).filter((p) => !itens.some((f) => f.item === p.item));
			this.#estado.pedidos = [...outros, ...itens.map((f) => ({ ...f }))];
			this.#salvar();
			return `vou pôr um Golem em cada: ${lista.join("; ")}. Tudo vai para o baú da praça.`;
		}
		const vivos = this.#contatos.filter((c) => this.#respondeu(c.id) && !this.#respondeu(c.id)!.pausado).sort((a, b) => Number(this.#respondeu(b.id)!.livre) - Number(this.#respondeu(a.id)!.livre));
		if (vivos.length === 0) return "nenhum Golem está ligado agora.";
		const ditos = await Promise.all(itens.map(async (f, i) => {
			const c = vivos[i % vivos.length]!;
			const frase = f.item === COMIDA ? `consegue ${f.quantidade} pães` : `consegue ${lista[i]}`;
			return c.pedir(dono, frase).then(() => `${this.#nome(c.id)}: ${lista[i]}`, (e: unknown) => `${this.#nome(c.id)} não respondeu: ${(e as Error).message}`);
		}));
		return `dividi: ${ditos.join("; ")}.`;
	}

	#comecar(pedido: PedidoDaVila): string {
		if (this.#estado.fase === "erguendo" || this.#estado.fase === "olhando") return `já há uma vila em andamento. ${this.#estado.parado ? 'Diga "continua" para seguir com ela, ' : "Mude o plano dela, "}ou "cancela a vila" para fazer outra.`;
		if (pedido.casas + (pedido.torres ?? 0) < 1 || pedido.casas > MAX_CASAS) return `uma vila tem de 1 a ${MAX_CASAS} casas.`;
		this.#vila = undefined;
		this.#relevo = undefined;
		this.#memoria.guardar("relevo", null);
		this.#memoria.guardar("vila", null);
		this.#falhas.clear();
		this.#castigos.clear();
		const { feitas } = this.#estado;
		delete this.#estado.comecou;
		delete this.#estado.terminou;
		delete this.#estado.olhados;
		delete this.#estado.pedidos;
		delete this.#estado.primeiro;
		delete this.#estado.luz;
		delete this.#estado.cuidados;
		delete this.#estado.crescer;
		this.#menor = undefined;
		delete this.#estado.proximo;
		Object.assign(this.#estado, structuredClone(VAZIO), { feitas, fase: "olhando", vila: `v${this.#agora().toString(36)}`, pedido });
		this.#salvar();
		const vivos = this.#contatos.filter((c) => this.#respondeu(c.id)).length;
		const extras = [...(pedido.torres ? [`${pedido.torres} ${pedido.torres === 1 ? "torre" : "torres"}`] : []), ...(pedido.cercado ? ["cercado"] : []), ...(pedido.plantacao && (pedido.torres || pedido.cercado) ? ["plantação"] : [])];
		return `vou fazer uma vila com ${pedido.casas} ${pedido.casas === 1 ? "casa" : "casas"}${extras.map((e) => `, ${e}`).join("")}. ${vivos === 0 ? "Nenhum Golem está ligado agora; começo assim que um aparecer." : "Primeiro um Golem olha o terreno, e eu faço o plano."}`;
	}

	#mudou(resposta: string): string {
		if (this.#estado.fase === "pronta" && this.#lotes().some((l) => l.estado !== "pronto")) {
			this.#estado.fase = "erguendo";
			// O que entra agora faz sombra nova.
			this.#estado.escura = true;
		}
		this.#salvarVila();
		this.#salvar();
		return resposta;
	}

	/** Pede de volta tudo o que está com os Golems. O andamento das obras já está anotado. */
	async #recolherTudo(): Promise<void> {
		const todas = this.#estado.entregas;
		this.#estado.entregas = [];
		this.#salvar();
		// Se alguém não responder agora, a volta seguinte vê que ele tem algo que não é mais dele.
		await Promise.all(todas.map((e) => this.#contatos.find((c) => c.id === e.golem)?.soltar(e.chave).catch(() => undefined)));
	}

	#status(): string {
		const { fase, parado } = this.#estado;
		if (fase === "sem-vila") return `não há vila em andamento. ${this.#equipe()}`;
		if (fase === "olhando") return `fazendo o plano da vila. ${this.#equipe()}`;
		const [prontos, total] = this.#contagem();
		if (fase === "pronta") return `a vila está pronta: ${total} obras.`;
		return `${parado ? "parada: " : ""}${prontos} de ${total} obras prontas. ${this.#equipe()}`;
	}

	#equipe(): string {
		if (this.#contatos.length === 0) return "não há nenhum Golem na equipe.";
		return `${this.#contatos.map((c) => {
			const visto = this.#vistos.get(c.id);
			if (!visto || this.#caidos.has(c.id) || this.#agora() - visto.quando > this.#prazos.caiu) return `${this.#nome(c.id)}: desligado`;
			const e = this.#estado.entregas.find((x) => x.golem === c.id);
			const o = e?.lote === undefined ? undefined : this.#estado.obras[e.lote];
			return `${this.#nome(c.id)}: ${e ? `${e.texto}${o?.total && e?.tipo === "erguer" ? ` (${Math.floor((100 * o.certos) / o.total)}%)` : ""}` : visto.retrato.livre ? "livre" : visto.retrato.atividade}`;
		}).join("; ")}.`;
	}

	// --- para o terminal e o painel ------------------------------------------------------

	async retrato(): Promise<Retrato> {
		const { entregas, fase, parado, obras } = this.#estado;
		const [prontos, total] = this.#contagem();
		return {
			nome: "Chefe", modo: "ajudante", pausado: parado, mortes: 0, metas: {}, donos: this.donos.map((d) => d.nome),
			atividade: { "sem-vila": "esperando um pedido", olhando: "planejando a vila", erguendo: prontos === total ? "iluminando a vila" : `vila: ${prontos} de ${total} obras prontas`, pronta: "a vila está pronta" }[fase],
			inventario: { ...[...this.#vistos.values()].sort((a, b) => b.quando - a.quando)[0]?.retrato.estoque },
			fila: entregas.map((e, i) => ({ id: i + 1, autor: this.#nome(e.golem), texto: e.texto, atual: true })),
			obras: this.#lotes().map((l): RetratoDaObra => {
				const com = entregas.find((e) => e.lote === l.id);
				const o = obras[l.id];
				return {
					id: l.id, nome: l.nome, dono: com ? this.#nome(com.golem) : "", fase: l.estado === "pronto" ? "pronta" : com ? "erguendo" : l.estado === "fazendo" ? "parada" : "projetando",
					...(o?.total ? { porcento: Math.floor((100 * o.certos) / o.total) } : {}), previa: `${l.nome}-${l.projeto!.blocos.length}-${l.area.x}-${l.area.z}`,
				};
			}),
		};
	}

	previa(obra: number, vista: Vista): Buffer | undefined {
		const projeto = this.#vila && loteDe(this.#vila, obra)?.projeto;
		return projeto && paraPng(desenhar(projeto, vista));
	}

	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => void this.#ouvintes.delete(ouvinte);
	}

	#falar(texto: string): void {
		this.#registrar(texto);
		anotarDito(this.#memoria, texto);
		for (const o of this.#ouvintes) o({ quando: Date.now(), tipo: "fala", texto });
	}

	#salvar(): void {
		this.#memoria.guardar("chefe", this.#estado);
	}
	/** O plano é grande: só vai para o disco quando muda. */
	#salvarVila(): void {
		this.#memoria.guardar("vila", this.#vila ?? null);
	}
}

/** A vila sem escolha da IA: um jeito de casa depois do outro, e as torres. */
const casasSimples = ({ casas, torres = 0, modelo }: PedidoDaVila): PedidoDeObra[] => [
	...Array.from({ length: casas }, (_, i): PedidoDeObra => ({ ...modelo, estilo: modelo.estilo ?? VARIEDADE[i % VARIEDADE.length]!, ...(modelo.estilo === "rustico" && !modelo.modelo ? { modelo: RUSTICAS[i % RUSTICAS.length]! } : {}) })),
	...Array.from({ length: torres }, (): PedidoDeObra => ({ ...(modelo.madeira ? { madeira: modelo.madeira } : {}), estilo: "torre" })),
];
/** O tamanho da maior casa: diz quanto terreno olhar. */
function maiorDe({ modelo, obras = [] }: PedidoDaVila): PedidoDeObra["tamanho"] {
	const todas = [modelo, ...obras];
	if (todas.some((o) => o.tamanho === "grande" || o.modelo === "celeiro" || o.modelo === "estalagem")) return "grande";
	return todas.some((o) => o.tamanho === "media" || o.modelo === "fazenda" || o.modelo === "chale") ? "media" : "pequena";
}

/** A IA picou o pedido em obras soltas, e não há vila onde pôr: tudo isso é o pedido de uma. */
function juntarEmVila(ordens: OrdemDoChefe[]): OrdemDoChefe[] {
	const soltas = ordens.flatMap((o) => (o.tipo === "acrescentar" ? [o] : []));
	if (soltas.length === 0) return ordens;
	const soma = (serve: (p: PedidoDeObra) => boolean) => soltas.reduce((n, o) => n + (serve(o.pedido) ? o.vezes : 0), 0);
	const torres = soma((p) => !p.campo && p.estilo === "torre");
	const casas = soma((p) => !p.campo && p.estilo !== "torre" && p.modelo !== "armazem");
	const cercado = soltas.some((o) => o.pedido.campo === "cercado");
	const resto = ordens.filter((o) => o.tipo !== "acrescentar");
	if (resto.some((o) => o.tipo === "vila")) return resto;
	return [...resto, { tipo: "vila", pedido: { casas: Math.min(MAX_CASAS, Math.max(casas, CASAS_PADRAO)), modelo: {}, plantacao: true, ...(torres ? { torres } : {}), ...(cercado ? { cercado } : {}) } }];
}

const textoDeJuntar = ({ item, quantidade: n }: Falta) => `juntar ${n} ${item === CAMA ? (n === 1 ? "cama" : "camas") : nomeEmPortugues(item, n)} para a equipe`;
interface Escolha { tarefa: SemChave; lote?: number; parte?: number; item?: string; quantidade?: number; itens?: string[]; cama?: boolean }
type SemChave = TarefaDeEquipe extends infer T ? (T extends TarefaDeEquipe ? Omit<T, "chave"> : never) : never;
const PAREI = 'parei a equipe. O que está pela metade fica guardado; diga "continua" para seguir.';
const semNumero = (nome: string) => nome.replace(/^casa \d+: /, "");
const minutos = (ms: number) => { const m = Math.round(ms / 60_000); return m === 1 ? "1 minuto" : `${m} minutos`; };
