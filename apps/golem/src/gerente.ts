import type { Atlas } from "@golem/atlas";
import { type Cerebro, type Ordem, type PedidoDeRevisao, SemIA, type Situacao as SituacaoIA, type Tarefa } from "@golem/cerebro";
import { type Corpo, CorpoJusto, ErroDaPonte, type Estado, type Fala, type Percepcao, type Pos, type Vista as BlocoVisto } from "@golem/corpo";
import {
	abrirCanto, sairDoPoco, rearmarCama, acertarRelogio, alturaEm, aproveitarEspera, atalhoPeloColega, avisarServico, cacaDeDia, camaNaMao, E_NOITE, SoDeDia, armadurado, buscarFornada, CABE_EM_UMA, chegarPerto, type Comandos, type Contexto, ContextoVivo, contar, descrever, distancia, type Elos, eNoite, escurecendo, esperaODia, esperarAbrigado, esperarAte, esquecerBecos, esquecerRuins, estacoes, executarPasso, Falha, fornadas, horaDeVoltar, indefesoNoEscuro, ingredientesDe, Oportunidades, Interrompida, irPara, lugaresPlanos, meusBaus, Morreu,
	dentroDe, desprotegerArea, esperandoFechado, protegidas, mesmaFornalha, noPlano, observar, PARADO, passarTempo, passoArriscado, passoDaNoite, pausarParaGuardar, PERTO_NO_ESCURO, pontosDeComida, primeiroPossivel, protegerArea, QUASE_CHEIA, recuperarItensPresos, reservarParaServico, Reflexos, seguir, SemPicareta, SemSaida, serve, distanciaDaFonte, subirCavando, tenho, terrenoAte, texto, vagasNoFogo, verJogador, vestir,
} from "@golem/habilidades";
import { itemDe, type PedidoDeObra, type Relevo, type Vista } from "@golem/construcao";
import { anotarDito, aprender, despreferir, esquecerMarcado, licoes, marcados, marcar, type Memoria, preferencias, preferir, radical, ultimosDitos } from "@golem/memoria";
import { type Jogo, Planejador, type Passo, type Pedido, type Politica, SemPlano, type Situacao } from "@golem/planejador";
import type { Aviso, Central, Retrato, RetratoDaObra } from "./central.ts";
import { recadoAoChefe } from "./cliente.ts";
import { anotar, contarODia, novosMarcos } from "./diario.ts";
import { ESTOQUE_DA_EQUIPE, type PortaDaEquipe, SABE, servicoDaNoite, TarefasDaEquipe } from "./equipe.ts";
import { type Andamento, type Dono, Fila, type Trabalho, type Via } from "./fila.ts";
import type { Contexto as ContextoDaFrase } from "./frases-de-obra.ts";
import { CorpoLimitado } from "./limites.ts";
import { acharDestino, dizerOnde, lugaresParaIA } from "./lugares.ts";
import { ABRIGAR_SE, desvioAte, comidaGuardada, comidaParaObra, precisaComerJa, refeicaoAMao, ESPERAR_O_DIA, FOME_NO_FIM, faltaParaMeta, type Necessidade, necessidades } from "./necessidades.ts";
import { nomeEmPortugues } from "./nomes.ts";
import { faltaJuntar, type Ferramentas, madeiraDaRegiao, ObraInviavel, Obras, porcento } from "./obras.ts";
import { lerOrdem, pedeJogador, pedeTp, type Modo } from "./ordens.ts";
import { Plantas } from "./plantas.ts";
import { Posto } from "./posto.ts";
import { Progresso, SemProgresso } from "./progresso.ts";
import { metas, porMeta, projeto, Revisor } from "./revisor.ts";
import { Pronto } from "./socorro.ts";
import { CorpoContado, Ociosidade, type Veredito } from "./ocioso.ts";
import { Passos } from "./passos.ts";
import { semFerro } from "./comum.ts";
import { acabarPorDentro, deitadoEm, faltaClarear, faltaParaNoite, itensLivres, prometidos } from "@golem/habilidades";
import { comACorDaFrase } from "./cores.ts";
import { type Avanco, descreverTarefa, fazerTarefa } from "./tarefas.ts";

const POLITICA: Politica = { reserva: new Map([["stone_pickaxe", 1], ["torch", 8]]) };
const LEVA_DE_EQUIPE = 48;
/** Pedra e terra existem em todo lugar; não vale a pena registrar cada uma. */
const COMUM = new Set(["cobblestone", "dirt"]);
const MAX_FALHAS = 6;
/** A que distância uma bancada ou fornalha ainda serve para o próximo passo. */
const PERTO_DA_ESTACAO = 20;
/** Fornalha que fica livre neste tempo dispensa fazer outra. */
const FOGO_LOGO_MS = 45_000;
/** Mais longe que isto da fornalha que ele pôs no campo, ele espera: além de 64 blocos o fogo para, e haveria a volta. */
const LONGE_DO_FOGO = 40;
/** O que o leva embora sem passar pelo planejador. */
const VOLTA_PARA_CASA = /^(?:voltar antes da noite|dormir)$/;
/** Andando, isto leva uns 25 segundos; morrer e renascer na cama, uns 5. */
const LONGE_DE_CASA = 100;
/** Quem joga por ele avisa a cada 2 segundos que continua ali. */
const ASSUMIDO_MS = 8_000;
const LEVA_LONGE = /^(?:comida|guardar|pôr a cama|curiosidade)$/;
/** A areia costuma ficar longe, e toda casa tem janela: uma viagem rende para as próximas. */
const loteDaObra = (item: string) => (item === "sand" ? 24 : 1);

/** Depois de ter ferramentas, comida e base; antes de encher o estoque e passear. */
const NOTA_PROJETO = 40;
/** Quanto trazer por viagem de materiais que sempre voltam a faltar. */
const lote = (item: string) => (item.endsWith("_log") ? 6 : item === "coal" ? 8 : item === "cobblestone" ? 16 : 1);

/** O chat do jogo corta em 256 caracteres. */
const LINHA = 240;
const AJUDA = "Tente: vem, me segue, para, continua, status, fila, cancela, pega 6 ferros, me traz 3 tochas, onde tem ferro?, vai pra base, faz uma cabana aqui, faz uma plantação, cria vacas, faz uma mina, trabalha na mina.";
const DEMOROU: Readonly<Record<SemIA["motivo"], string>> = {
	desligada: "minha IA está desligada", "sem-acesso": "minha IA está sem acesso", teto: "minha IA chegou ao limite de gasto",
	prazo: "a IA demorou demais", "fora-do-ar": "a IA está fora do ar", recusada: "a IA não quis responder isso", "resposta-invalida": "não entendi a resposta da IA",
};

/** Ordens que mandam no corpo ou no modo. Só a última dita vale, mesmo que a IA termine de ler outra depois. */
const PEDE_TP = /\/?\btp\b|\bteleport/i;
const COMANDO: Partial<Record<Ordem["tipo"], "corpo" | "modo" | "percepcao">> = { percepcao: "percepcao", para: "corpo", vem: "corpo", segue: "corpo", continua: "corpo", modo: "modo" };
/** Quantas vezes ele pode morrer, ou esbarrar no mesmo erro, antes de desistir de um pedido. */
const MAX_TROPECOS = 4;
/** Uma obra leva até uma hora: tropeça mais, e a conta zera quando ela avança. */
const MAX_NA_OBRA = 12;
/** A noite do jogo dura sete minutos, mais o entardecer. */
const NOITE_INTEIRA = 10 * 60_000;
const IDA_E_VOLTA_DA_CACA = 200;
/** Quem o cerca explica que ele não se mexa por este tempo; depois disso, ficar ali também não resolve. */
const CERCADO_MS = 3 * 60_000;
/** Depois de fugir, os lugares por onde passou não dizem nada do serviço. */
const FUGA_MS = 30_000;
const ESPERANDO_PEDIDO = "esperando um pedido";
/** Para sair de um aperto por conta própria. */
const SAIR_MS = 3 * 60_000;
/** Escuro, no máximo isto para acabar de fechar o dormitório. */
const PARA_FECHAR = 45_000;
/** Quanto esperar antes de tentar de novo uma vontade que falhou. Dobra a cada falha seguida. */
const ESPERA_MS = 45_000;
const ESPERA_MAXIMA_MS = 15 * 60_000;
/** Quantas obras cabem no painel. */
const OBRAS_NO_PAINEL = 8;

/** Não diz nada sobre a tarefa: foi interrompida, ou o jogo está fora do ar. */
const passageiro = (e: unknown) => e instanceof Interrompida || (e instanceof ErroDaPonte && e.codigo === "inacessivel");
/** O que se viu na última morte deste mundo: se renasceu sem nada. */
const PERDE_TUDO = "perde-tudo-ao-morrer";
/** Para a IA: de noite, esperar pode ser o certo. */
const horaDoJogo = (ctx: Contexto): string => {
	const minutos = (ms: number | undefined) => (ms === undefined ? "" : `, faltam ${Math.max(1, Math.round(ms / 60_000))} min`);
	return eNoite(ctx) === true ? `é noite${minutos(faltaClarear(ctx))} para clarear` : `é dia${minutos(faltaParaNoite(ctx))} para a noite`;
};
const motivoDe = (e: unknown) => (e instanceof Morreu ? "morri no caminho" : (e as Error).message);

export interface OpcoesGerente {
	corpo: Corpo;
	memoria: Memoria;
	jogo: Jogo;
	donos: readonly Dono[];
	modo?: Modo;
	registrar?: (texto: string) => void;
	/** Sem ele, só valem as frases que o código entende. */
	cerebro?: Cerebro;
	nome?: string;
	/** Entre uma revisão da IA e outra, em ms. */
	intervaloRevisao?: number;
	/** Pasta com os arquivos `.schem` que os donos podem pedir pelo nome. */
	plantas?: string;
	/** Onde ficam os relatórios de cada vez que a IA o tirou de um aperto. */
	socorros?: string;
	/** Arquivo em que ele anota por onde andou, de dez em dez segundos. Para os jogos de teste. */
	passos?: string;
	/** Pasta das construções pedidas no programa. */
	construcoes?: string;
	/** Com raio-X ou só o que ele vê. Dito aqui, vale mais do que a última ordem do dono. */
	percepcao?: Percepcao;
	/** A do arquivo de configuração. A ordem do dono vale até alguém mudar o arquivo. */
	percepcaoPadrao?: Percepcao;
	/** O que este servidor deixa ele usar. Sem isto, os dois. */
	comandos?: Comandos;
	/** Avisa de cada bloco que ele passa a ver no modo justo. Para as provas. */
	aoVer?: (v: BlocoVisto) => void;
	/** Quanto um serviço da equipe pode girar sem mudar nada, em ms. */
	semProgresso?: number;
	/** Troca partes de como se constrói. Para os testes. */
	obras?: Partial<Ferramentas>;
	/** A ligação com os outros Golems do mesmo mundo. */
	elos?: Elos | undefined;
	/** Onde cada bioma deve estar, pela semente do mundo. */
	atlas?: Atlas | undefined;
	/** Leva ao chefe da equipe o que um dono pediu a ele por aqui. */
	chefe?: ((dono: Dono, frase: string) => Promise<string>) | undefined;
}

/**
 * Decide o que fazer agora: ordem dos donos primeiro, depois a vida própria. A IA só traduz frases
 * livres e dá opinião nas revisões; as duas coisas correm ao lado, e ele nunca para para esperar.
 */
/** "Golem was blown up by Creeper": a causa, e nela quem foi. */
export const CAUSA = /^\S+ ((?:was|fell|drowned|burned|went up|tried|hit|died|starved|suffocated|froze|walked|withered|discovered|blew|left the confines) ?.*)$/;
export const AUTOR = / by (?:an? )?([A-Z][\w ]*?)(?: (?:using|whil[es]t|while) .*)?$/;

export class Gerente implements Central {
	readonly ctx: ContextoVivo;
	readonly #visao: CorpoJusto;
	readonly #percepcaoPadrao: Percepcao;
	readonly fila: Fila;
	readonly #obras: Obras;
	readonly #tarefas: TarefasDaEquipe;
	readonly #elos: Elos | undefined;
	readonly #posto: Posto;
	readonly #chefe: OpcoesGerente["chefe"];
	readonly #plantas: Plantas;
	readonly donos: readonly Dono[];
	readonly #nome: string;
	readonly #cerebro: Cerebro | undefined;
	readonly #revisor: Revisor | undefined;
	/** A IA que assume o corpo quando o código não se vira. */
	readonly #pronto: Pronto | undefined;
	readonly #ouvintes = new Set<(a: Aviso) => void>();
	readonly #recentes: string[] = [];
	/** Frases que a IA ainda está lendo. */
	readonly #pensando = new Map<AbortController, Dono>();
	/** Conta as frases pela ordem em que chegaram. */
	#frases = 0;
	/** A frase mais nova que mandou no corpo, no modo ou cancelou os pedidos de alguém. */
	readonly #ultima = new Map<string, number>();
	/** O pedido em execução. Nem sempre é o primeiro da fila: esse pode estar esperando a fornalha. */
	#fazendo: number | undefined;
	#morto = false;
	#ondeMorreu: (Pos & { dimensao: string }) | undefined;
	/** O último pedido para o qual ele conferiu se está longe do lugar do trabalho. */
	#conferido: number | undefined;
	readonly #planejador: Planejador;
	#modo: Modo;
	#pausado: boolean;
	#encerrar = false;
	#chamados: Dono[] = [];
	#seguindo: Dono | undefined;
	/** Quem mandou ir até outro jogador, pelo UUID deste: é a ele que se responde. */
	readonly #aPedidoDe = new Map<string, { dono: Dono; via: Via }>();
	/** Quem pediu `/tp` com todas as letras: nada de ir andando se der. */
	readonly #comTp = new Set<string>();
	readonly #limites: CorpoLimitado;
	#cavouEm = 0;
	/** Tinha algo na mochila da última vez que foi visto vivo. */
	#comItens = false;
	#tinhaAoMorrer = false;
	/** Morreu porque quis, para renascer na cama: não é perigo nem lição. */
	#deProposito = false;

	/** Até quando uma pessoa joga por ele, pela janela do programa. */
	#assumidoAte = 0;
	/** Já largou o que fazia: o corpo é só de quem assumiu. */
	#entregue = false;

	#atividade = "começando";
	/** O que está indo buscar no mundo agora. */
	#busca: string | undefined;
	/** O último passo parou na pedra por falta de picareta: ela vem antes do resto. */
	#faltaPicareta = false;
	#adiar = new Map<string, number>();
	readonly #teimosia = new Map<string, number>();
	/** A vontade que está sendo atendida, para a vigia saber do que desistir. */
	#vontade: string | undefined;
	/** Onde ele estava no último alarme, e quantos já soaram ali. */
	#marco = { x: 0, y: 0, z: 0, alarmes: 0 };
	readonly #ocio = new Ociosidade();
	readonly #contado: CorpoContado;
	readonly #passos: Passos | undefined;
	/** O que a vigia achou, para quem vai tirá-lo dali. */
	#ocioso: (Veredito & { servico: number | undefined }) | undefined;
	#cercadoDesde: number | undefined;
	#saindoAte = 0;
	#fugiu = 0;
	#bichos = new Map<number, number>();
	#vigiei = 0;
	#destravar = false;
	readonly #repondo = new Set<string>();
	/** Desde quando ele espera ferido, à noite, ao lado de uma obra. */
	#noiteDaObra: number | undefined;
	#preso = { x: 0, y: 0, z: 0, falhas: 0 };
	#ultimoKill = 0;
	#mortes = 0;
	#ultimoAviso: { texto: string; quando: number } | undefined;
	#visto: Estado | undefined;
	#vistoEm = 0;
	#faltouTerreno = 0;
	#relogio = Date.now();
	/** Parado diante da fornalha, sem mais nada a fazer. Um pedido novo o tira dali. */
	#plantado = false;

	#fechando: { obra: number | undefined; ate: number } | undefined;

	constructor(o: OpcoesGerente) {
		const registrar = (t: string) => {
			this.#ultimoTexto = t;
			o.registrar?.(t);
			if (this.#recentes.push(t) > 30) this.#recentes.shift();
			this.#avisar("diario", t);
		};
		this.#visao = new CorpoJusto(o.corpo, o.aoVer ? { aoVer: o.aoVer } : {});
		const comandos = o.comandos ?? { kill: true, tp: true };
		this.#semProgresso = o.semProgresso ?? 5 * 60_000;
		this.#limites = new CorpoLimitado(this.#visao, { memoria: o.memoria, comandos, recusei: registrar });
		this.#contado = new CorpoContado(this.#limites);
		this.#passos = o.passos === undefined ? undefined : new Passos(o.passos);
		this.ctx = new ContextoVivo({ corpo: this.#contado, memoria: o.memoria, jogo: o.jogo, registrar, comandos, equipe: o.elos, atlas: o.atlas });
		this.#percepcaoPadrao = o.percepcaoPadrao ?? "total";
		const dita = o.memoria.guardado<{ valor: Percepcao; padrao: Percepcao }>("percepcao");
		this.#perceber(o.percepcao ?? (dita?.padrao === this.#percepcaoPadrao ? dita.valor : this.#percepcaoPadrao));
		// Fechado à noite ele faz peças para si, mas não com o que o serviço de agora está juntando.
		reservarParaServico(this.ctx, () => {
			const t = this.fila.itens.find((x) => x.id === this.#fazendo)?.tarefa;
			return new Map(t?.tipo === "abastecer" || t?.tipo === "obter" ? [[t.item, t.quantidade]] : []);
		});
		acabarPorDentro(this.ctx, (dimensao) => this.#obras.lista.filter((o) => o.dimensao === dimensao && o.projeto && o.origem)
			.flatMap((o) => o.projeto!.blocos.map((b) => ({ x: o.origem!.x + b.x, y: o.origem!.y + b.y, z: o.origem!.z + b.z, estado: b.estado, item: itemDe(b.estado).item }))));
		const reflexos = new Reflexos(this.ctx, {
			recomecar: (de) => this.#recomecarNaCama(de, "quase morto, com fome e com quem atira por perto"),
			paraCama: async (destino) => {
				const cama = this.#camaDeVolta();
				return cama !== undefined && noPlano(cama, destino) < 16 && this.#recomecarNaCama(await this.ctx.corpo.estado(), "é noite, e há monstro entre mim e a cama", 16);
			},
			// Em equipe o serviço espera o sol. Quem segue alguém, dorme ou está nas mãos de um dono decide por si.
			noiteNaTerra: () => {
				if (!this.#elos || this.#seguindo || this.#assumido || this.#pausado || this.#plantado) return false;
				const t = servicoDaNoite(this.fila.itens, this.#fazendo);
				const obra = this.fila.itens.find((x) => x.id === this.#fazendo);
				if (obra && eNoite(this.ctx) === true && this.#obras.quaseAbrigo(obra)) {
					// Faltavam dez segundos para o teto fechar, e ele se enterrou ao lado.
					if (this.#fechando?.obra !== obra.obra) {
						this.#fechando = { obra: obra.obra, ate: Date.now() + PARA_FECHAR };
						registrar("escureceu, e falta pouco para o dormitório fechar: termino");
					}
					if (Date.now() < this.#fechando!.ate) return false;
				}
				// No mutirão a noite dos quatro depende de ele chegar: não se enterra no caminho, e muito ferido devolve a tarefa ao chefe.
				if (t?.tipo === "dormir" && t.lugar) return t.lugar;
				return t?.tipo === "dormir" || /^dormir(?: aqui)?$/.test(this.#atividade) ? "cama" : true;
			},
		});
		this.ctx.usarReflexo(async () => {
			const antes = reflexos.recuos;
			const mexeu = await reflexos.agir();
			if (reflexos.recuos > antes) this.#fugiu = Date.now();
			// Quem fugiu no escuro está em outro lugar e com pouca vida: retomar a mesma coleta é voltar aos monstros.
			if (reflexos.recuos > antes && this.#vontade !== undefined && await indefesoNoEscuro(this.ctx)) {
				this.ctx.registrar(`fugi no escuro: largo "${this.#vontade}" e penso de novo`);
				this.ctx.interromper("fugiu no escuro");
			}
			// Voltar ao mesmo alvo seria voltar ao bando: o plano é refeito, e o que está perto dele já não serve.
			if (reflexos.largar !== undefined) {
				const motivo = reflexos.largar;
				reflexos.largar = undefined;
				if (this.#fazendo !== undefined || this.#vontade !== undefined) this.ctx.interromper(motivo);
			}
			return mexeu;
		});
		this.ctx.oportunidades = new Oportunidades(this.ctx, {
			pode: () => this.#podeDesviar(),
			// Quem tem criação ou plantação não precisa caçar o que passa.
			carneQueChega: async () => {
				const e = await this.ctx.corpo.estado();
				return this.#obras.campo("cercado", e) || this.#obras.campo("plantacao", e) ? 4 : 16;
			},
		});
		this.fila = new Fila(o.memoria);
		this.donos = o.donos;
		this.#plantas = new Plantas(o.plantas, o.construcoes);
		this.#obras = new Obras({
			ctx: this.ctx, ferramentas: o.obras, cerebro: o.cerebro, principal: o.donos[0], plantas: this.#plantas,
			// Só tira do lugar quem está à toa ou cuidando da própria vida.
			acordar: () => {
				if (this.#fazendo === undefined && !this.#pausado && this.#chamados.length === 0 && !this.#seguindo) this.ctx.interromper("projeto pronto");
			},
		});
		this.#elos = o.elos;
		this.#chefe = o.chefe;
		this.#tarefas = new TarefasDaEquipe({ ctx: this.ctx, fila: this.fila, obras: this.#obras, dono: o.donos[0]!, elos: o.elos });
		this.#posto = new Posto({
			ctx: this.ctx, elos: o.elos, trabalho: () => this.#emMaos(), servico: (t) => this.#servicoDe(t), camaDeVolta: () => this.#camaDeVolta(), paraCasa: (porque) => this.#morrerParaCasa(porque),
			ocupado: () => this.#chamados.length > 0 || this.#seguindo !== undefined || this.#pausado || this.#assumido || this.#encerrar,
			obra: (t, aqui) => { const x = this.#obras.achar(t.obra); return x?.origem && noPlano(x.origem, aqui) < 48 ? (x.total ?? x.projeto?.blocos.length ?? 0) - (x.certos ?? 0) : undefined; },
			interromper: (motivo) => this.ctx.interromper(motivo), atividade: (texto) => { this.#atividade = texto; }, salvar: () => this.fila.salvar(),
		});
		this.#nome = o.nome ?? "Golem";
		this.#cerebro = o.cerebro;
		this.#pronto = o.cerebro && new Pronto({
			ctx: this.ctx, cerebro: o.cerebro, nome: o.nome ?? "Golem", arquivo: o.socorros, situacao: () => this.#paraIA(), recentes: () => this.#recentes, hora: () => horaDoJogo(this.ctx),
			paraCama: async () => this.#recomecarNaCama(await o.corpo.estado(), "a IA me mandou recomeçar", 3),
		});
		this.#revisor = o.cerebro && new Revisor({ cerebro: o.cerebro, memoria: o.memoria, registrar, ...(o.intervaloRevisao ? { intervalo: o.intervaloRevisao } : {}) });
		this.#planejador = new Planejador(o.jogo);
		this.#modo = o.modo ?? o.memoria.guardado<Modo>("modo") ?? "autonomo";
		this.#pausado = o.memoria.guardado<boolean>("pausado") ?? false;
		o.memoria.guardar("modo", this.#modo);
	}

	get modo(): Modo { return this.#modo; }
	get percepcao(): Percepcao { return this.#visao.percepcao; }
	get pausado(): boolean { return this.#pausado; }
	get atividade(): string { return this.#atividade; }
	get mortes(): number { return this.#mortes; }

	/** Troca o que ele percebe. O que já viu com os próprios olhos continua valendo sem raio-X. */
	#perceber(p: Percepcao): void {
		const { memoria } = this.ctx;
		memoria.guardar("percepcao", { valor: p, padrao: this.#percepcaoPadrao });
		memoria.soVisto = p === "justo";
		this.#visao.percepcao = p;
		// Olha em volta de novo já, com os olhos de agora.
		this.#visto = undefined;
		if (p === "total") return;
		for (const d of ["overworld", "the_nether", "the_end"]) {
			this.#visao.conhecer(d, memoria.todos("recurso", d).flatMap((l) => ((l.dados.blocos ?? []) as [number, number, number][]).map(([x, y, z]) => ({ x, y, z, id: l.chave }))));
			for (const tipo of ["bau", "estacao"] as const) this.#visao.conhecer(d, memoria.todos(tipo, d).map((l) => ({ x: l.x, y: l.y, z: l.z, id: l.chave })));
		}
	}

	/**
	 * Entrega o corpo a quem quer jogar por ele, ou o pega de volta. O que ele fazia fica guardado. Vale por pouco tempo
	 * e precisa ser renovado: se a janela fechar, ele volta sozinho ao trabalho.
	 */
	async assumir(sim: boolean): Promise<void> {
		const antes = this.#assumido;
		this.#assumidoAte = sim ? Date.now() + ASSUMIDO_MS : 0;
		if (!sim || antes) return;
		this.ctx.registrar("alguém assumiu o controle");
		this.ctx.interromper("alguém assumiu o controle");
		for (const fim = Date.now() + 6_000; !this.#entregue; await new Promise((ok) => setTimeout(ok, 50))) {
			if (Date.now() < fim) continue;
			this.#assumidoAte = 0;
			throw new Error("ele não conseguiu largar o que fazia; tente de novo");
		}
	}
	get #assumido(): boolean { return Date.now() < this.#assumidoAte; }

	/** Mãos fora do corpo, sem nem os reflexos. Só cuida de renascer. */
	async #entregarCorpo(): Promise<void> {
		this.#atividade = "com você no controle";
		this.#entregue = true;
		try {
			while (this.#assumido && !this.#encerrar) {
				await new Promise((ok) => setTimeout(ok, 200));
				if ((await this.ctx.corpo.estado()).vida <= 0) throw new Morreu("morri");
			}
			this.ctx.registrar("o controle voltou para mim");
		} finally {
			this.#entregue = false;
		}
	}

	encerrar(): void {
		this.#encerrar = true;
		this.#esquecerFrases();
		this.#revisor?.desistir();
		this.#pronto?.encerrar();
		this.#obras.desistir();
		this.ctx.interromper("encerrando");
	}

	async rodar(): Promise<void> {
		await this.ctx.corpo.ouvir();
		this.#obras.retomar(this.fila.itens);
		const escuta = this.#escutar();
		try {
			await recuperarItensPresos(this.ctx).catch((e) => this.ctx.registrar(`não consegui conferir o cursor: ${(e as Error).message}`));
			while (!this.#encerrar) await this.#ciclo();
		} finally {
			this.#encerrar = true;
			await escuta;
			await this.ctx.corpo.parar().catch(() => undefined);
		}
	}

	/** Corre ao lado da tarefa: é o que faz `para` valer na hora e a memória crescer pelo caminho. */
	async #escutar(): Promise<void> {
		let observando: Promise<void> | undefined;
		while (!this.#encerrar) {
			try {
				for (const f of await this.ctx.corpo.ouvir()) {
					if (f.sistema) this.#lerRecusa(f.texto);
					if (f.sistema && f.texto.startsWith(`${this.#nome} `) && CAUSA.test(f.texto)) this.#ultimoAviso = { texto: f.texto, quando: Date.now() };
					const dono = this.#quem(f);
					if (dono) this.#atenderNoChat(dono, f.texto);
				}
				this.#obras.avisarProjetos(this.fila.itens, (t, texto) => this.#dizer(t.autor, texto, t.via));
				await this.#vigiar();
				this.#posto.olhar();
				this.#revisor?.talvez((motivo) => this.#paraRevisar(motivo), () => this.#livre());
			} catch (e) {
				this.ctx.registrar(`escuta: ${(e as Error).message}`);
			}
			// Olhar o mapa em volta demora, e um `para` não pode esperar por isso.
			observando ??= this.#observarSeAndou()
				.catch((e) => this.ctx.registrar(`observação: ${(e as Error).message}`))
				.then(() => new Promise<void>((ok) => setTimeout(ok, 400)))
				.finally(() => { observando = undefined; });
			await new Promise((ok) => setTimeout(ok, 150));
		}
		await observando;
	}

	async #observarSeAndou(): Promise<void> {
		// Antes de qualquer pergunta ao jogo: as reservas de quem está vivo não podem vencer.
		this.#elos?.pulsar(this.ctx);
		const e = await this.ctx.corpo.estado();
		if (e.vida > 0) this.#elos?.estou(e);
		const agora = Date.now();
		passarTempo(this.ctx, e, agora - this.#relogio);
		this.#relogio = agora;
		const parado = this.#visto?.dimensao === e.dimensao && noPlano(this.#visto, e) < (this.percepcao === "justo" ? 10 : 24);
		if (this.#visto?.dimensao === e.dimensao && ((parado && !this.#faltouTerreno) || Date.now() - this.#vistoEm < 5000)) return;
		this.#visto = e;
		this.#vistoEm = Date.now();
		// Logo depois de um /tp o terreno ainda está chegando: sem sair do lugar, ele olha de novo, algumas vezes.
		const vez = parado ? this.#faltouTerreno : 0;
		this.#faltouTerreno = terrenoAte(await observar(this.ctx, 5), e) < 64 && vez < 4 ? vez + 1 : 0;
	}

	/** Tem o que fazer e está parado? Muda de assunto, sai do lugar e, em último caso, usa o /kill. */
	async #vigiar(): Promise<void> {
		const agora = Date.now();
		if (agora - this.#vigiei < 5_000) return;
		this.#vigiei = agora;
		const { corpo, memoria, registrar } = this.ctx;
		const [e, tem] = await Promise.all([corpo.estado(), tenho(this.ctx)]);
		for (const item of novosMarcos(memoria, tem.keys())) anotar(memoria, "conquista", nomeEmPortugues(item, 1));
		if (e.vida > 0 && !this.#morto) this.#comItens = tem.size > 0;
		await this.#passos?.olhar(agora, e, this.#contado.mexidos + this.#contado.trocas + this.#contado.usos, () => this.#quietoPor(e));
		if (distancia(e, this.#marco) > 6) this.#marco = { x: e.x, y: e.y, z: e.z, alarmes: 0 };
		// Quem está saindo do aperto tenta quatro lados: interrompê-lo a cada minuto seria recomeçar sempre do primeiro.
		if (this.#destravar || agora < this.#saindoAte) return this.#ocio.zerar();
		// Fechado de propósito ele conta o que faz de lá; o resto é tempo que não é de serviço nenhum.
		if (this.#morto || this.#emSocorro || esperandoFechado(this.ctx) || this.#assumido || this.#pausado || this.#seguindo !== undefined || (this.#modo === "ajudante" && this.fila.itens.length === 0 && this.#chamados.length === 0)) {
			this.#ocio.zerar();
			this.#marco.alarmes = 0;
			return;
		}
		const t = this.#servico();
		const nome = t?.texto ?? this.#vontade ?? this.#atividade;
		const v = this.#ocio.ver({
			agora, onde: e, servico: t ? `${t.id}` : "vida", nome, itens: tem, feito: `${this.#obras.achar(t?.obra)?.certos ?? 0},${await this.#bichosNoCercado(t, e)}`, mexeu: `${this.#contado.mexidos},${Math.round(e.vida)}`, trocas: this.#contado.trocas, blocos: this.#contado.mexidos,
			espera: await this.#oQueEspera(e, t, agora), semViagem: t?.tarefa.tipo === "dormir" || this.#posto.ocupa || this.#posto.esperando || this.#deProposito || agora - this.#fugiu < FUGA_MS,
		});
		if (!v) return;
		if (v.que === "espera") return registrar(`espero em ${texto(e)}: ${v.motivo}`);
		this.#marco.alarmes++;
		const [n, j] = await Promise.all([corpo.navegacao(), corpo.janela()]);
		registrar(`${v.viaja ? "andando em círculos" : "parado há tempo"} em ${texto(e)}: ${v.motivo}, fazendo: ${this.#atividade} (vida ${Math.round(e.vida)}, navegador ${n.estado} ${n.movimento}, janela ${j.tipo || "nenhuma"}; por último: ${this.#ultimoTexto.slice(0, 100)})`);
		anotar(memoria, "preso", this.#atividade);
		if (this.#vontade) this.#adiar.set(this.#vontade, agora + 5 * 60_000);
		this.#ocioso = { ...v, servico: t?.id };
		this.#destravar = true;
		this.ctx.interromper(PARADO);
	}

	#servico(): Trabalho | undefined {
		return this.fila.itens.find((x) => x.id === this.#fazendo) ?? this.fila.itens.find((x) => x.id === this.#ultimoServico);
	}

	/** Por que ele está quieto, quando há motivo. Sem um destes, ficar parado é defeito. */
	async #oQueEspera(e: Estado, t: Trabalho | undefined, agora: number): Promise<string | undefined> {
		if (!this.#ocio.quieto(agora)) return undefined;
		const motivo = await this.#motivoDeEsperar(e, t);
		if (motivo !== undefined) return motivo;
		const [bravo] = await this.ctx.corpo.entidades(10, ["hostile"]);
		this.#cercadoDesde = bravo ? this.#cercadoDesde ?? agora : undefined;
		return bravo && agora - this.#cercadoDesde! < CERCADO_MS ? `${bravo.tipo} por perto` : undefined;
	}

	/** Para a medição: o que ele espera, e também quando está quieto por ordem ou por não ter serviço. */
	async #quietoPor(e: Estado): Promise<string | undefined> {
		if (this.#morto) return "morto";
		if (this.#emSocorro) return "a IA o tira de um aperto";
		if (esperandoFechado(this.ctx)) return "fechado até o dia clarear";
		if (this.#assumido || this.#pausado || this.#seguindo !== undefined) return "nas mãos do dono";
		if (this.#modo === "ajudante" && this.fila.itens.length === 0 && this.#chamados.length === 0) return "sem serviço";
		return this.#motivoDeEsperar(e, this.#servico());
	}

	async #motivoDeEsperar(e: Estado, t: Trabalho | undefined): Promise<string | undefined> {
		// Nenhum pedido da fila tem o que fazer agora: falta o projeto, a aprovação, a mina render. Quem parou foi o serviço, e não ele.
		if (this.#atividade === ESPERANDO_PEDIDO) return "os pedidos da fila ainda não dão para seguir";
		// Longe da cama não é sono: encalhou no caminho.
		if (this.#atividade === "dormir" || (t?.tarefa.tipo === "dormir" && await this.#naCama(e, t.tarefa.lugar?.cama))) return "na cama, até todos deitarem ou amanhecer";
		if (this.#posto.ocupa) return "guardo o lugar até o colega voltar";
		if (this.#posto.esperando) return "um colega vem me encontrar";
		const [fogo] = fornadas(this.ctx).filter((f) => f.faltaMs > 0 && f.dimensao === e.dimensao && distancia(f.onde, e) < 6).sort((a, b) => a.faltaMs - b.faltaMs);
		if (fogo) return `${fogo.item} sai da fornalha em ${Math.ceil(fogo.faltaMs / 1000)} s`;
		if (this.#plantado) return "a fornalha terminar";
		if (this.#atividade === ESPERAR_O_DIA || this.#atividade === ABRIGAR_SE || esperaODia(this.ctx)) return "o dia clarear";
		return e.vida < e.vidaMaxima && e.fome >= 18 ? "recuperar a vida" : undefined;
	}

	/** Ao lado da sua, ou deitado em qualquer uma: com um creeper perto da dele, dorme na de um colega. De pé no canto do dormitório, encalhou. */
	async #naCama(e: Estado, daVez: Pos | undefined): Promise<boolean> {
		if ([this.ctx.memoria.guardado<Pos | null>("cama"), daVez].some((c) => c != null && distancia(e, c) < 4)) return true;
		const p = { x: Math.floor(e.x) - 1, y: Math.floor(e.y), z: Math.floor(e.z) - 1 };
		const camas = (await this.ctx.corpo.blocos(Array.from({ length: 9 }, (_, i) => ({ x: p.x + i % 3, y: p.y, z: p.z + Math.floor(i / 3) })))).filter((b) => b.id.endsWith("_bed"));
		for (const c of camas) if (await deitadoEm(this.ctx, c)) return true;
		return false;
	}

	/** Bicho que entrou no cercado é serviço feito, e não aparece na mochila. De longe, vale a última conta. */
	async #bichosNoCercado(t: Trabalho | undefined, e: Estado): Promise<number> {
		if (t?.tarefa.tipo !== "cuidar" || t.tarefa.de !== "cercado") return 0;
		const c = this.#obras.campo("cercado", { ...e, ...t.tarefa.onde });
		if (c?.origem && c.projeto && noPlano(c.origem, e) < 32) {
			const { x, z } = c.origem, { x: X, z: Z } = c.projeto.tamanho;
			this.#bichos.set(c.id, (await this.ctx.corpo.entidades(48, ["passive"])).filter((b) => b.x >= x && b.x <= x + X && b.z >= z && b.z <= z + Z).length);
		}
		return this.#bichos.get(c?.id ?? -1) ?? 0;
	}

	/** Depois do alarme da vigia: anda para longe dali; se nem isso der, recomeça. */
	async #sairDaqui(): Promise<void> {
		const { ctx } = this;
		this.#destravar = false;
		const e = await ctx.corpo.estado(), ocioso = this.#ocioso;
		this.#ocioso = undefined;
		const fazia = this.#atividade, dela = this.fila.itens.find((x) => x.id === ocioso?.servico && x.equipe !== undefined);
		this.#atividade = "saindo de onde fiquei preso";
		const viajava = ocioso?.viaja === true;
		// Da primeira vez devolve: outro pode conseguir, e o chefe sabe o porquê. Repetiu, a IA olha.
		if (dela && ocioso!.que === "larga") {
			await this.#devolver(dela, ocioso!.motivo);
			if (!viajava) await abrirCanto(ctx) || await sairDoPoco(ctx);
			return;
		}
		if (!viajava && (await abrirCanto(ctx) || await sairDoPoco(ctx))) return;
		if (this.#pronto?.falhou(`${ocioso?.motivo ?? "parado sem sair do lugar"}, fazendo: ${fazia}`, { ja: true })) return await this.#pedirSocorro();
		// Sem IA, insistir seria o terceiro igual.
		if (dela) await this.#devolver(dela, ocioso!.motivo);
		if (viajava) return;
		for (const [dx, dz] of [[14, 6], [-14, -6], [6, -14], [-6, 14]] as const) {
			await irPara(ctx, { x: e.x + dx, y: e.y + 3, z: e.z + dz }, { alcance: 5, prazo: 12 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
			if (noPlano(await ctx.corpo.estado(), e) > 5) return;
		}
		if (this.#marco.alarmes >= 2) await this.#recomecar();
	}

	/** A IA assume. Se ela diz que o serviço não dá, ele volta para quem pediu. */
	async #pedirSocorro(): Promise<void> {
		const t = this.fila.itens.find((x) => x.id === this.#ultimoServico);
		this.#atividade = "a IA está me tirando de um aperto";
		this.#emSocorro = true;
		const desfecho = await this.#pronto!.atender(t ? this.#textoDaFila(t) : this.#ultimoTexto).finally(() => { this.#emSocorro = false; });
		if (desfecho !== "desistiu" || t?.equipe === undefined || !this.fila.itens.includes(t)) return;
		await this.#devolver(t, "nem com a ajuda da IA eu passei dali");
	}

	/** O serviço volta para o chefe, com o porquê. */
	async #devolver(t: Trabalho, motivo: string): Promise<void> {
		this.fila.sair(t.id);
		this.#tarefas.terminou(t, motivo);
		await this.#dizer(t.autor, `não consegui: ${t.texto}. Motivo: ${motivo}. ${this.#obras.parar(t.obra)}`.trim(), t.via);
	}
	#ultimoServico = 0;
	#emSocorro = false;

	/** O último recurso, com um intervalo mínimo entre um uso e outro. */
	async #recomecar(): Promise<boolean> {
		const { comandos, memoria } = this.ctx;
		// Onde morrer pode custar o inventário, o comando fica para quando nem cavar resolver.
		const caro = comandos?.incerto && memoria.guardado<boolean>(PERDE_TUDO) !== false && Date.now() - this.#cavouEm > 5 * 60_000;
		if (!comandos?.kill || caro) {
			// A saída é a de qualquer jogador: abrir uma escada até sair.
			this.#marco.alarmes = 0;
			this.#cavouEm = Date.now();
			this.ctx.registrar("sem outra saída: cavando uma escada para cima");
			if (await subirCavando(this.ctx) || !comandos?.kill) return true;
		}
		if (Date.now() - this.#ultimoKill < 300_000) return false;
		this.#ultimoKill = Date.now();
		this.#marco.alarmes = 0;
		this.ctx.registrar("sem outra saída: /kill");
		// O que ele não alcançava estava fora do buraco em que ficou preso. O mais antigo fica: pode ser onde ele morreu.
		esquecerBecos(this.ctx);
		esquecerRuins(this.ctx, 10 * 60_000);
		await this.ctx.corpo.falar("/kill");
		await esperarAte(this.ctx, 3000, async () => false);
		return true;
	}

	/**
	 * Longe de casa, `/kill` nele mesmo leva de volta à cama em segundos, como fazem os jogadores. Só onde a morte não
	 * custa o inventário. Se deu certo, quem chamou recebe `Morreu` e recomeça já em casa; se não, segue andando.
	 */
	async #atalhoParaCasa(destino: Pos | null | undefined, desde = LONGE_DE_CASA): Promise<void> {
		const cama = this.#camaDeVolta();
		if (!destino || !cama) return;
		const e = await this.ctx.corpo.estado();
		if (e.dimensao !== "overworld" || noPlano(cama, destino) > 48 || noPlano(cama, e) < desde) return;
		await this.#morrerParaCasa("volto para casa pelo atalho");
	}

	/** A cama em que ele renasce, se dá para usar o `/kill` agora e a morte não custa os itens. */
	#camaDeVolta(): Pos | undefined {
		const { comandos, memoria } = this.ctx, cama = memoria.guardado<Pos | null>("cama");
		if (!cama || !comandos?.kill || (comandos.incerto && memoria.guardado<boolean>(PERDE_TUDO) !== false)) return undefined;
		return Date.now() - this.#ultimoKill < 300_000 || memoria.guardado("renasce-fora") === texto(cama) ? undefined : cama;
	}

	/** Se deu certo, sai daqui por `Morreu`. */
	async #morrerParaCasa(porque: string): Promise<boolean> {
		const { corpo, registrar } = this.ctx, cama = this.#camaDeVolta();
		if (!cama) return false;
		const longe = Math.round(noPlano(cama, await corpo.estado()));
		this.#ultimoKill = Date.now();
		this.#deProposito = true;
		registrar(`${porque}: /kill, a ${longe} blocos da cama`);
		await corpo.falar("/kill");
		await esperarAte(this.ctx, 3_000, async () => false);
		this.#deProposito = false;
		return false;
	}

	/** Quase morto, sem comida e caçado: `/kill` nele mesmo devolve a vida e a fome na cama. Só onde a morte não custa os itens. */
	async #recomecarNaCama(de: Pos, porque: string, longe = 60): Promise<boolean> {
		const { comandos, corpo, memoria, registrar } = this.ctx;
		const cama = memoria.guardado<Pos | null>("cama");
		if (!cama || noPlano(cama, de) < longe || !comandos?.kill || (comandos.incerto && memoria.guardado<boolean>(PERDE_TUDO) !== false)) return false;
		if (Date.now() - this.#ultimoKill < 300_000 || memoria.guardado("renasce-fora") === texto(cama)) return false;
		this.#ultimoKill = Date.now();
		this.#deProposito = true;
		registrar(`${porque}: /kill, e recomeço na cama em ${texto(cama)}`);
		await corpo.fechar();
		await corpo.falar("/kill");
		for (const fim = Date.now() + 3_000; Date.now() < fim; await new Promise((ok) => setTimeout(ok, 100))) {
			if (((await corpo.estado().catch(() => undefined))?.vida ?? 1) <= 0) return true;
		}
		this.#deProposito = false;
		return false;
	}

	/** O que um dono mandou proteger ou liberar vale para todos os Golems deste mundo. */
	#avisarEquipe<T>(mudar: () => T): T {
		return this.#elos ? this.#elos.decidir(this.ctx, mudar) : mudar();
	}

	/** O `/golem` traz o UUID conferido pelo servidor; no chat só há o nome. */
	#quem(f: Fala): Dono | undefined {
		if (f.sistema) return undefined;
		return this.donos.find((d) => (f.uuid ? d.uuid.toLowerCase() === f.uuid.toLowerCase() : d.nome === f.de));
	}

	/** Não espera: a IA pode demorar, e `para` precisa ser ouvido enquanto isso. */
	#atenderNoChat(dono: Dono, frase: string): void {
		void this.#atender(dono, frase, "chat")
			.then((r) => (r ? this.#dizer(dono, r, "chat") : undefined))
			.catch((e) => this.ctx.registrar(`resposta: ${(e as Error).message}`));
	}

	/** Pelo terminal ou pelo painel. */
	pedir(dono: Dono, frase: string): Promise<string> {
		return this.#atender(dono, frase, "terminal");
	}

	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => void this.#ouvintes.delete(ouvinte);
	}

	#avisar(tipo: Aviso["tipo"], texto: string): void {
		for (const o of this.#ouvintes) o({ quando: Date.now(), tipo, texto });
	}

	/** O terminal vê tudo; no chat só sai o que foi pedido no chat. */
	async #dizer(dono: Dono, texto: string, via: Via): Promise<void> {
		// Na janela só há uma pessoa, que pode nem ser o dono deste mundo: sem nome.
		const frase = via === "terminal" ? texto : `${dono.nome}, ${texto}`;
		this.#avisar("fala", frase);
		anotarDito(this.ctx.memoria, texto);
		if (via === "terminal") return;
		for (let resto = frase, i = 0; resto && i < 4; i++) {
			const corte = resto.length <= LINHA ? resto.length : Math.max(resto.lastIndexOf(" ", LINHA), LINHA / 2);
			// Uma linha que começasse com "/" seria um comando do jogo.
			await this.ctx.corpo.falar((i > 0 ? "… " : "") + resto.slice(0, corte));
			resto = resto.slice(corte).trimStart();
		}
	}

	async retrato(): Promise<Retrato> {
		const e = await this.ctx.corpo.estado().catch(() => undefined);
		const itens = e ? await this.ctx.corpo.inventario().catch(() => []) : [];
		return {
			nome: this.#nome, modo: this.#modo, pausado: this.#pausado, ...(this.#assumido ? { assumido: true } : {}), percepcao: this.percepcao, atividade: this.#atividade, mortes: this.#mortes,
			...(e ? { corpo: { vida: e.vida, fome: e.fome, dimensao: e.dimensao, x: e.x, y: e.y, z: e.z } } : {}),
			inventario: Object.fromEntries(contar(itens)),
			fila: this.fila.itens.map((t) => ({ id: t.id, autor: t.autor.nome, texto: t.texto, atual: t.id === this.#emMaos()?.id })),
			metas: Object.fromEntries(Object.entries(metas(this.ctx.memoria)).map(([i, m]) => [i, m.quantidade])),
			obras: this.#retratoDasObras(contar(itens)),
			...(this.#cerebro ? { gasto: this.#cerebro.gasto() } : {}),
			donos: this.donos.map((d) => d.nome),
		};
	}

	/** O que o chefe da equipe vê e pede. */
	readonly #progresso = new Progresso();
	readonly #semProgresso: number;
	#ultimoTexto = "";

	readonly equipe: PortaDaEquipe = {
		retrato: async () => {
			const e = await this.ctx.corpo.estado().catch(() => undefined);
			const itens = e && await tenho(this.ctx).catch(() => undefined);
			const vestido = itens && await this.ctx.corpo.vestido().catch(() => undefined);
			const cama = this.ctx.memoria.guardado<Pos | null>("cama");
			return {
				nome: this.#nome, sabe: SABE, pausado: this.#pausado, atividade: this.#pausado ? "parado" : this.#atividade, ...(this.#busca ? { busca: this.#busca } : {}),
				...(this.#posto.retrato() ? { posto: this.#posto.retrato()! } : {}),
				livre: e !== undefined && !this.#posto.ocupa && !this.#assumido && !this.#pausado && !this.#encerrar && this.#chamados.length === 0 && !this.#seguindo && this.fila.itens.every((t) => this.#obras.espera(t)),
				...(e ? { onde: { x: Math.floor(e.x), y: Math.floor(e.y), z: Math.floor(e.z), dimensao: e.dimensao } } : {}),
				...(e ? await this.#tarefas.sinais(e).catch(() => ({})) : {}),
				entregas: this.#tarefas.entregas(), estoque: e ? this.#tarefas.estoque(e.dimensao) : {}, ...(e ? { baus: this.#tarefas.bausVistos(e.dimensao) } : {}), ...(itens && vestido ? { tem: { ...(cama ? { cama } : {}), camaNaMao: camaNaMao(itens) !== undefined, semFerro: semFerro(itens, vestido), pilhas: (await this.ctx.corpo.inventario()).length, relento: meusBaus(this.ctx, e!.dimensao).filter((l) => l.dados.relento === true).length } } : {}),
			};
		},
		receber: (t) => {
			this.#tarefas.receber(t);
			if (this.#fazendo === undefined && this.#chamados.length === 0 && !this.#seguindo) this.ctx.interromper("tarefa da equipe");
		},
		mudarBaus: (baus) => this.#tarefas.mudarBaus(baus),
		soltar: (chave) => {
			if (this.#tarefas.soltar(chave)?.id === this.#fazendo && this.#fazendo !== undefined) this.ctx.interromper("o chefe pediu de volta");
		},
	};

	previa(obra: number, vista: Vista): Buffer | undefined {
		return this.#obras.previa(obra, vista);
	}

	#retratoDasObras(tem: ReadonlyMap<string, number>): RetratoDaObra[] {
		const pedido = (o: { id: number }) => this.fila.itens.find((t) => t.obra === o.id)?.id;
		return this.#obras.lista.sort((a, b) => Number(pedido(b) !== undefined) - Number(pedido(a) !== undefined)).slice(0, OBRAS_NO_PAINEL).map((o) => {
			const id = pedido(o);
			const p = o.comecou === undefined ? undefined : porcento(o);
			const faltam = faltaJuntar(o, tem);
			return {
				id: o.id, nome: o.nome, dono: o.nomeDoDono, fase: this.#obras.fase(o, id !== undefined),
				...(id === undefined ? {} : { pedido: id }), ...(p === undefined ? {} : { porcento: p }), ...(faltam ? { faltam } : {}),
				...(o.projeto ? { previa: this.#obras.versao(o.projeto) } : {}),
			};
		});
	}

	/** O pedido em execução ou, entre um e outro, o próximo. O que espera projeto ou aprovação não conta. */
	#emMaos(): Trabalho | undefined {
		return this.fila.itens.find((t) => t.id === this.#fazendo) ?? this.fila.itens.find((t) => !this.#obras.espera(t));
	}

	/** Os pedidos de obra que `dono` pode aprovar agora. */
	#paraAprovar(dono: Dono): Trabalho[] {
		return this.fila.itens.filter((t) => {
			const o = this.#obras.achar(t.obra);
			return o?.fase === "esperando-ok" && this.#obras.pode(dono, o);
		});
	}

	#contextoDaFrase(dono: Dono): ContextoDaFrase {
		const esperam = this.#paraAprovar(dono);
		const { memoria } = this.ctx;
		return {
			espera: esperam.some((t) => this.#obras.achar(t.obra)!.dono === dono.uuid) ? "minha" : esperam.length > 0 ? "de-outro" : undefined,
			lugar: (nome) => marcados(memoria).some((l) => radical(l.chave) === radical(nome)) || (radical(nome) === "base" && Boolean(memoria.guardado("base"))),
		};
	}

	/** A fila em texto, com a fase das obras: é o que a pessoa e a IA leem. */
	#textoDaFila(t: Trabalho): string {
		const o = this.#obras.achar(t.obra);
		return o ? `${t.texto} [${this.#obras.descrever(o, true)}]` : t.texto;
	}

	/** Atende e guarda a conversa. No chat, a resposta passa por `#dizer`, que a anota. */
	async #atender(dono: Dono, frase: string, via: Via): Promise<string> {
		const { memoria } = this.ctx;
		const conversa = ultimosDitos(memoria);
		anotarDito(memoria, frase, dono.nome);
		const r = await this.#responder(dono, frase, via, conversa);
		if (via === "terminal") anotarDito(memoria, r);
		return r;
	}

	async #responder(dono: Dono, frase: string, via: Via, conversa: readonly string[]): Promise<string> {
		const chegada = ++this.#frases;
		const quando = Date.now();
		const mudouDeIdeia = (sobre: string) => (this.#ultima.get(sobre) ?? 0) > chegada;
		const cancelou = () => mudouDeIdeia(`cancela ${dono.uuid}`);
		const recado = this.#chefe && recadoAoChefe(frase);
		if (recado) {
			this.ctx.registrar(`${dono.nome} pediu ao chefe: ${recado}`);
			return this.#chefe!(dono, recado).catch((e) => `o chefe da equipe não respondeu: ${(e as Error).message}.`);
		}
		const tp = pedeTp(frase, dono.nome);
		const outro = tp ? undefined : pedeJogador(frase);
		let ordens: Ordem[] | undefined = tp ? [{ tipo: "vem" }] : outro && (PEDE_TP.test(frase) || await this.#jogadorPorNome(outro.quem)) ? [outro] : lerOrdem(frase, this.ctx.jogo, this.#contextoDaFrase(dono));
		this.ctx.registrar(`${via === "terminal" && dono === this.donos[0] ? "você" : dono.nome} pediu: ${frase}${ordens ? ` → ${ordens.map((o) => o.tipo).join(", ")}` : ""}`);
		let daIA = false;
		if (!ordens) {
			if (!this.#cerebro) return `ainda não entendo isso. ${AJUDA}`;
			const parar = new AbortController();
			this.#pensando.set(parar, dono);
			try {
				ordens = await this.#cerebro.entender({ de: dono.nome, frase, conversa, situacao: await this.#paraIA() }, parar.signal);
			} catch (e) {
				if (parar.signal.aborted) return cancelou() ? `deixei de lado: ${frase}.` : "";
				if (!(e instanceof SemIA)) throw e;
				this.ctx.registrar(`sem IA (${e.motivo}): ${e.message}`);
				return `não entendi, e ${DEMOROU[e.motivo]}. ${AJUDA}`;
			} finally {
				this.#pensando.delete(parar);
			}
			if (parar.signal.aborted) return cancelou() ? `deixei de lado: ${frase}.` : "";
			daIA = true;
			// Aprovar uma obra é só dos donos, com as palavras deles.
			ordens = ordens.filter((o) => o.tipo !== "aprovar" && o.tipo !== "desproteger" && o.tipo !== "percepcao");
			this.ctx.registrar(`a IA entendeu: ${ordens.map((o) => (o.tipo === "trabalho" ? descreverTarefa(o.tarefa) : o.tipo)).join("; ")}`);
		}
		const respostas: string[] = [];
		let trabalhou = false;
		let parou = false;
		for (const lida of ordens) {
			let o = lida;
			// O que vale na hora sairia antes do trabalho pedido na mesma frase.
			if (trabalhou && (o.tipo === "vem" || o.tipo === "segue") && !o.quem) o = { tipo: "trabalho", tarefa: { tipo: "vir", ...(o.tipo === "segue" ? { seguir: true } : {}) } };
			else if (trabalhou && ["para", "continua", "marcar", "cancela", "vem", "segue"].includes(o.tipo)) {
				respostas.push(`"${o.tipo}" você me pede quando eu terminar.`);
				continue;
			}
			// Enquanto a IA lia ou ele cumpria o começo da frase, alguém pode ter dito outra coisa.
			const manda = COMANDO[o.tipo];
			if (manda && mudouDeIdeia(manda)) {
				respostas.push(`"${o.tipo}" ficou para trás: recebi outra ordem depois.`);
				continue;
			}
			if (manda) this.#ultima.set(manda, chegada);
			if (o.tipo === "cancela" && o.id === undefined) this.#ultima.set(`cancela ${dono.uuid}`, chegada);
			if (o.tipo === "trabalho" && cancelou()) {
				respostas.push(`deixei de lado: ${descreverTarefa(o.tarefa)}.`);
				continue;
			}
			// "Para com isso e faz uma casa": larga o que era dele e começa por aqui. O pedido de outra pessoa não perde a vez.
			const troca = o.tipo === "trabalho" && parou;
			if (troca) this.#pausar(false);
			parou = o.tipo === "para" && (this.#emMaos()?.autor.uuid ?? dono.uuid) === dono.uuid;
			trabalhou ||= o.tipo === "trabalho";
			const descrita = daIA || ordens.length > 1;
			const r = await this.#cumprir(dono, o, o.tipo === "trabalho" && descrita ? descreverTarefa(o.tarefa) : frase, via, quando, frase, troca);
			if (r) respostas.push(r);
		}
		return respostas.join(" ") || "certo.";
	}

	#esquecerFrases(de?: Dono): void {
		for (const [c, dono] of this.#pensando) if (!de || dono.uuid === de.uuid) c.abort();
	}

	async #cumprir(dono: Dono, ordem: Ordem, nome: string, via: Via, quando: number, frase: string, naFrente = false): Promise<string> {
		const { memoria, corpo, jogo } = this.ctx;
		switch (ordem.tipo) {
			case "para": {
				this.#chamados = [];
				this.#seguindo = undefined;
				this.#pausar(true);
				await corpo.parar();
				const { autor: outro, via: por } = this.#emMaos() ?? {};
				if (outro && outro.uuid !== dono.uuid) {
					if (via === "terminal") void this.#dizer(outro, `${dono.nome} me mandou parar. Seu pedido ficou guardado.`, por!).catch(() => undefined);
					else return `parei. ${outro.nome}, seu pedido ficou guardado.`;
				}
				return "parei.";
			}
			case "continua":
				this.#pausar(false);
				return "continuando.";
			case "vem": {
				const comTp = PEDE_TP.test(frase);
				const tp = comTp && this.ctx.comandos?.tp !== false;
				const alvo = await this.#alvoDe(ordem.quem, dono, via, tp);
				if (!alvo) return `não vejo ninguém chamado ${ordem.quem} por perto.`;
				if (tp) this.#comTp.add(alvo.uuid);
				if (!this.#chamados.some((d) => d.uuid === alvo.uuid)) this.#chamados.push(alvo);
				this.#seguindo = undefined;
				if (this.#chamados.length > 1) return `já vou, depois de atender ${this.#chamados[0]!.nome}.`;
				this.ctx.interromper("chamado");
				return comTp && !tp ? "neste mundo eu não posso usar /tp: vou andando." : "indo.";
			}
			case "segue": {
				const alvo = await this.#alvoDe(ordem.quem, dono, via);
				if (!alvo) return `não vejo ninguém chamado ${ordem.quem} por perto.`;
				this.#seguindo = alvo;
				this.ctx.interromper("seguir");
				return alvo !== dono ? `vou com ${alvo.nome}. Diga "para" quando quiser que eu fique.` : "vou com você. Diga \"para\" quando quiser que eu fique.";
			}
			case "status": {
				const e = await corpo.estado();
				const obras = this.#obras.lista.map((o) => [o, this.fila.itens.some((t) => t.obra === o.id)] as const).filter(([o, naFila]) => naFila || this.#obras.fase(o, naFila) === "parada");
				const dasObras = obras.length === 0 ? "" : ` Obras: ${obras.slice(0, 3).map(([o, naFila]) => this.#obras.descrever(o, naFila)).join("; ")}.`;
				return `${this.#pausado ? "parado" : this.#atividade}.${dasObras} Vida ${Math.ceil(e.vida)}, fome ${e.fome}, em ${texto(e)}, modo ${this.#modo === "autonomo" ? "autônomo" : "ajudante"}, ${this.percepcao === "justo" ? "sem raio-X (modo justo)" : "com raio-X"}.`;
			}
			case "fila":
				return this.fila.itens.length === 0 ? "a fila está vazia." : this.fila.itens.map((t) => `#${t.id} ${this.#textoDaFila(t)} (${t.autor.nome})`).join("; ");
			case "diario":
				return contarODia(memoria);
			case "cancela": {
				if (ordem.id === undefined) this.#esquecerFrases(dono);
				const atual = this.#fazendo;
				const saiu = this.fila.cancelar(dono, this.donos[0], ordem.id);
				if (saiu.some((t) => t.id === atual)) this.ctx.interromper("cancelado");
				const ficou = saiu.map((t) => this.#obras.parar(t.obra)).filter(Boolean);
				return saiu.length === 0 ? "não achei um pedido seu para cancelar." : [`cancelei ${saiu.map((t) => `#${t.id}`).join(", ")}.`, ...ficou].join(" ");
			}
			case "aprovar": {
				const minhas = this.#paraAprovar(dono);
				let t = ordem.id === undefined ? undefined : this.fila.itens.find((x) => x.id === ordem.id);
				if (ordem.id === undefined) {
					const suas = minhas.filter((x) => x.autor.uuid === dono.uuid);
					const escolha = suas.length > 0 ? suas : minhas;
					if (escolha.length === 0) return "não há obra esperando a sua aprovação.";
					if (escolha.length > 1) return `há mais de uma obra esperando. Diga ${escolha.map((x) => `"aprova ${x.id}" (${this.#obras.achar(x.obra)!.nome})`).join(" ou ")}.`;
					t = escolha[0];
				}
				const o = this.#obras.achar(t?.obra);
				if (!t || !o) return `o pedido #${ordem.id} não é uma obra.`;
				if (!this.#obras.pode(dono, o)) return `essa obra é de ${o.nomeDoDono}: a aprovação tem de vir de ${o.nomeDoDono} ou de ${this.donos[0]!.nome}.`;
				if (o.fase === "projetando") return "o projeto ainda não está pronto. Aviso quando estiver.";
				if (o.fase !== "esperando-ok") return "essa obra já foi aprovada.";
				this.#obras.aprovar(o);
				if (this.#fazendo === undefined) this.ctx.interromper("obra aprovada");
				const ocupado = this.#emMaos();
				return this.#pausado ? `aprovada: ${o.nome}. Estou parado; diga "continua" para eu começar.`
					: ocupado && ocupado.id !== t.id ? `aprovada: ${o.nome}. Começo depois do pedido de ${ocupado.autor.nome}.` : `aprovada: ${o.nome}. Começando.`;
			}
			case "modo":
				this.#modo = ordem.modo;
				memoria.guardar("modo", this.#modo);
				if (ordem.modo === "ajudante") this.#revisor?.desistir();
				if (this.#fazendo === undefined) this.ctx.interromper("mudou de modo");
				return ordem.modo === "ajudante" ? "modo ajudante: fico por perto esperando pedidos." : "modo autônomo: sem pedidos, cuido da minha vida.";
			case "percepcao": {
				if (dono.uuid !== this.donos[0]?.uuid) return `só ${this.donos[0]?.nome} pode ligar ou desligar o raio-X.`;
				const mudou = this.percepcao !== ordem.percepcao;
				this.#perceber(ordem.percepcao);
				// O que ele estava indo buscar pode ter sido escolhido com os outros olhos.
				if (mudou && !this.#pausado) this.ctx.interromper("mudou a percepção");
				return ordem.percepcao === "justo" ? "modo justo: daqui em diante só vale o que eu vejo." : "raio-X ligado: enxergo através das paredes.";
			}
			case "trabalho": {
				const tarefa = comACorDaFrase(ordem.tarefa, frase);
				const obra = tarefa.tipo === "construir" || tarefa.tipo === "reparar" ? await this.#prepararObra(dono, tarefa, frase) : undefined;
				if (typeof obra === "string") return obra;
				const ocupado = this.fila.itens.find((t) => t.id === this.#fazendo);
				const novo = this.fila.entrar(dono, nome, tarefa, via, quando, this.#fazendo);
				if (naFrente) this.fila.naFrente(novo.id);
				if (obra) {
					novo.obra = obra();
					this.fila.salvar();
				}
				// O que espera projeto ou aprovação não segura ninguém.
				const antes = this.fila.itens.slice(0, this.fila.itens.indexOf(novo)).filter((t) => !this.#obras.espera(t));
				const lugar = antes.length;
				const seguia = this.#seguindo;
				this.#seguindo = undefined;
				if (!ocupado || this.#plantado || seguia) this.ctx.interromper("pedido novo");
				if (this.#pausado) return `anotei: ${nome}. Estou parado; diga "continua" para eu começar.`;
				if (tarefa.tipo === "construir" && !tarefa.pedido.terreno) return `anotei: ${nome}. Já estou fazendo o projeto${lugar === 0 ? "" : `; antes da obra, termino o que está na frente (${lugar})`}.`;
				return lugar === 0 ? `anotei: ${nome}. Começando.` : `anotei: ${nome}. É o ${lugar + 1}º da fila; agora estou no pedido de ${(ocupado ?? antes[0]!).autor.nome}.`;
			}
			case "manter": {
				if (!jogo.conhece(ordem.item)) return `não conheço ${ordem.item}.`;
				porMeta(memoria, ordem.item, ordem.quantidade, "dono");
				return ordem.quantidade > 0 ? `vou manter ${ordem.quantidade} ${nomeEmPortugues(ordem.item, ordem.quantidade)}.` : `não vou mais manter ${nomeEmPortugues(ordem.item)}.`;
			}
			case "onde":
				return dizerOnde(this.ctx, ordem.procurar, await corpo.estado());
			case "marcar": {
				// "Aqui" é onde está quem falou, se der para ver; senão, onde ele mesmo está.
				const { autor, onde } = await this.#ondeEsta(dono);
				marcar(memoria, ordem.nome, onde, dono.nome);
				return `marquei "${ordem.nome}" em ${texto(onde)}${autor ? "" : ", onde eu estou"}.`;
			}
			case "esquecer":
				return esquecerMarcado(memoria, ordem.nome) + despreferir(memoria, ordem.nome) > 0 ? `esqueci "${ordem.nome}".` : `não lembro de nada chamado "${ordem.nome}".`;
			case "preferir":
				preferir(memoria, ordem.texto, dono.nome);
				return "vou lembrar disso.";
			case "proteger": {
				const { onde } = await this.#ondeEsta(dono);
				const raio = ordem.raio ?? 16;
				this.#avisarEquipe(() => protegerArea(this.ctx, onde.dimensao, onde, raio, dono.nome));
				return `combinado: não mexo em nada a até ${raio} blocos de ${texto(onde)}. Para liberar, diga "desprotege aqui".`;
			}
			case "desproteger": {
				const { onde } = await this.#ondeEsta(dono);
				const liberou = this.#avisarEquipe(() => desprotegerArea(this.ctx, onde.dimensao, onde)) > 0;
				const doArquivo = protegidas(this.ctx, onde.dimensao).find((c) => c.dono && dentroDe(c, onde));
				if (doArquivo) return `aqui é "${doArquivo.dono}", do arquivo de perfis: só muda por lá.`;
				return liberou ? "área liberada." : "não há área protegida aqui.";
			}
			case "falar":
				// Com "/" na frente seria um comando do jogo; com "@", uma ordem para outro Golem.
				if (/^\s*[/@]/.test(ordem.texto)) return "no chat eu só escrevo mensagens: comandos, não.";
				await corpo.falar(ordem.texto.replace(/[\p{C}§]+/gu, " ").trim().slice(0, LINHA));
				return "falei no chat.";
			case "responder":
				return ordem.texto;
		}
	}

	/** Onde está quem falou; se não der para ver, onde ele mesmo está. */
	async #ondeEsta(dono: Dono) {
		const { corpo } = this.ctx;
		const e = await corpo.estado();
		const autor = await verJogador(corpo, dono, 96);
		const { x, y, z } = autor ?? e;
		return { autor, onde: { dimensao: e.dimensao, x, y, z } };
	}

	/** Um texto diz por que não dá. A função registra a obra e devolve o número dela: só vale chamar com o pedido já na fila. */
	async #prepararObra(dono: Dono, tarefa: Extract<Tarefa, { tipo: "construir" | "reparar" }>, frase: string): Promise<string | (() => number)> {
		const { onde } = await this.#ondeEsta(dono);
		if (tarefa.tipo === "construir") {
			const { arquivo } = tarefa.pedido;
			if (arquivo !== undefined && !await this.#plantas.achar(arquivo)) return this.#plantas.faltando(arquivo);
			const lugar = tarefa.onde === undefined ? onde : acharDestino(this.ctx, tarefa.onde, await this.ctx.corpo.estado());
			return lugar ? () => this.#obras.criar(dono, tarefa.pedido, frase, lugar).id : `não sei onde fica ${tarefa.onde}. Vá até lá e diga "marca aqui como ${tarefa.onde}".`;
		}
		const o = this.#obras.procurar(tarefa.nome, dono, onde);
		if (!o) return `não lembro de ter feito ${tarefa.nome ?? "nenhuma obra"}.`;
		if (!this.#obras.pode(dono, o)) return `a obra (${o.nome}) é de ${o.nomeDoDono}: só ${o.nomeDoDono} ou ${this.donos[0]!.nome} pode pedir isso.`;
		const pedido = this.fila.itens.find((t) => t.obra === o.id);
		return pedido ? `essa obra já está na fila: #${pedido.id}.` : () => o.id;
	}

	/** Sem pedidos e no modo autônomo: a única hora em que a IA pode opinar sobre a vida dele. */
	#livre(): boolean {
		return !this.#encerrar && !this.#pausado && this.#modo === "autonomo" && this.fila.itens.every((t) => this.#obras.espera(t));
	}

	async #paraIA(): Promise<SituacaoIA> {
		const { ctx } = this;
		const e = await ctx.corpo.estado();
		const porPerto: Record<string, number> = {};
		for (const v of await ctx.corpo.entidades(24, ["passive", "hostile"]).catch(() => [])) porPerto[v.tipo] = (porPerto[v.tipo] ?? 0) + 1;
		return {
			porPerto, modo: this.#modo, atividade: this.#pausado ? "parado" : this.#atividade, vida: Math.ceil(e.vida), fome: e.fome, dimensao: e.dimensao,
			posicao: { x: Math.floor(e.x), y: Math.floor(e.y), z: Math.floor(e.z) },
			inventario: Object.fromEntries(await tenho(ctx)), vestido: (await ctx.corpo.vestido().catch((): undefined[] => [])).flatMap((v) => (v ? [v] : [])),
			fila: this.fila.itens.map((t) => ({ id: t.id, autor: t.autor.nome, texto: this.#textoDaFila(t) })),
			lugares: lugaresParaIA(ctx, e), preferencias: preferencias(ctx.memoria),
		};
	}

	async #paraRevisar(motivo: PedidoDeRevisao["motivo"]): Promise<PedidoDeRevisao> {
		const { ctx } = this;
		return {
			motivo, situacao: await this.#paraIA(),
			necessidades: (await necessidades(ctx, await ctx.corpo.estado())).map((n) => ({ nome: n.nome, nota: Math.round(n.nota) })),
			metas: Object.fromEntries(Object.entries(metas(ctx.memoria)).map(([i, m]) => [i, m.quantidade])),
			recentes: this.#recentes.slice(-20), licoes: licoes(ctx.memoria),
		};
	}

	#pausar(sim: boolean): void {
		this.#pausado = sim;
		this.ctx.memoria.guardar("pausado", sim);
		if (sim) this.ctx.interromper("parado");
	}

	/** Quem chamou, ou mandou ir a um lugar, não espera por um desvio. */
	#podeDesviar(): boolean {
		if (this.#chamados.length > 0 || this.#seguindo || this.#pausado || this.#morto || this.#posto.ocupa) return false;
		if (this.#fazendo === undefined) return this.#modo === "autonomo";
		return /^(?:obter|cacar|explorar|abastecer|equipar)$/.test(this.fila.itens.find((t) => t.id === this.#fazendo)?.tarefa.tipo ?? "");
	}

	async #ciclo(): Promise<void> {
		const { ctx } = this;
		ctx.liberar();
		if (this.#encerrar) return;
		if (this.#morto) return this.#voltarAVida();
		try {
			if (this.#assumido) return await this.#entregarCorpo();
			if (this.#chamados[0]) return await this.#irAteDono(this.#chamados[0]);
			if (this.#seguindo) return await this.#acompanhar(this.#seguindo);
			if (this.#pausado) {
				this.#atividade = "parado";
				await ctx.respirar(400);
				return;
			}
			this.#pronto?.conferir();
			if (this.#pronto?.espera) return await this.#pedirSocorro();
			if (this.#destravar) {
				this.#saindoAte = Date.now() + SAIR_MS;
				return await this.#sairDaqui().finally(() => { this.#saindoAte = 0; });
			}
			if (await this.#posto.vez()) return;
			// Uma que ficou longe e espera o dia não segura a de casa.
			// Mandado dormir, só a que está ali ao lado: por uma no fundo da mina, os outros três esperaram na cama a noite inteira.
			const aDormir = this.fila.itens.some((x) => x.equipe !== undefined && x.tarefa.tipo === "dormir"), aqui = await ctx.corpo.estado();
			const prontas = fornadas(ctx).filter((f) => f.faltaMs <= 0 && !(aDormir && distancia(f.onde, aqui) > PERTO_DA_ESTACAO));
			const naMina = prontas.length > 0 && this.#obras.cavando(await ctx.corpo.estado());
			for (const f of naMina ? [] : prontas) {
				if ((this.#adiar.get(`fornada ${texto(f.onde)}`) ?? 0) < Date.now() && !(await this.#esperaClarear(f))) return await this.#buscar(f);
			}
			// Pedido parado na fornalha dá a vez ao próximo.
			const vistos = new Set<number>();
			// Relê a fila a cada volta: um pedido pode sair, ou chegar, enquanto ele olha o anterior.
			for (let t; (t = this.fila.itens.find((x) => !vistos.has(x.id)));) {
				vistos.add(t.id);
				if (this.#obras.espera(t)) continue;
				await this.#posto.talvezChamar(t);
				if (!this.#posto.esperando && await this.#esvaziar(t)) return;
				if (await this.#trabalhar(t) !== "esperando") return;
			}
			await acertarRelogio(ctx);
			await vestir(ctx);
			if (await this.#manter()) return;
			if (this.#modo === "ajudante") {
				const [fogo] = fornadas(ctx);
				if (fogo) return await this.#esperarFogo();
				this.#atividade = ESPERANDO_PEDIDO;
				await ctx.respirar(400);
				return;
			}
			await this.#viver();
		} catch (e) {
			await this.#tratar(e);
		}
	}

	/** Na vida própria, a fornalha que ficou longe espera o dia. Quem fez um pedido não espera. */
	async #esperaClarear(f: ReturnType<typeof fornadas>[number]): Promise<boolean> {
		if (this.#modo !== "autonomo" || this.fila.itens.length > 0) return false;
		return noPlano(f.onde, await this.ctx.corpo.estado()) > PERTO_NO_ESCURO && await indefesoNoEscuro(this.ctx);
	}

	async #tratar(e: unknown): Promise<void> {
		const { corpo, registrar } = this.ctx;
		if (e instanceof Morreu) return this.#renascer();
		// Fechar a janela devolve ao inventário o que estava na mão ou na grade.
		await corpo.parar().catch(() => undefined);
		await corpo.pararDeQuebrar().catch(() => undefined);
		await corpo.fechar().catch(() => undefined);
		if (e instanceof Interrompida) return this.ctx.liberar();
		registrar(`problema: ${(e as Error).message}`);
		// Erro da ponte costuma ser passageiro, como a troca de tela depois de uma morte.
		await new Promise((ok) => setTimeout(ok, 1000));
	}

	/** O jogo diz de que ele morreu: o creeper que explodiu já não está por perto para ser visto. */
	async #causaDaMorte(): Promise<string | undefined> {
		await new Promise((ok) => setTimeout(ok, 500));
		const a = this.#ultimoAviso;
		return a && Date.now() - a.quando < 5_000 ? CAUSA.exec(a.texto)?.[1] : undefined;
	}

	async #renascer(): Promise<void> {
		const { corpo, memoria, registrar } = this.ctx;
		this.#morto = true;
		this.#tinhaAoMorrer = this.#comItens;
		if (this.#deProposito) return;
		const paraCasa = this.#posto.morri();
		this.#mortes++;
		const e = (await corpo.estado().catch(() => undefined)) ?? this.#visto;
		if (!e) return;
		// O serviço de quem segurava o lugar é em casa, onde ele renasce: não há por que voltar até lá.
		this.#ondeMorreu = paraCasa ? undefined : { x: e.x, y: e.y, z: e.z, dimensao: e.dimensao };
		const vistos = await corpo.entidades(12, ["hostile"]).catch(() => []);
		const causa = await this.#causaDaMorte();
		const autor = causa && AUTOR.exec(causa)?.[1]?.toLowerCase().replaceAll(" ", "_");
		const culpados = autor ? [{ tipo: autor }] : vistos;
		anotar(memoria, "morte", culpados[0] ? `perto de ${nomeEmPortugues(culpados[0].tipo, 1)}` : "sozinho");
		registrar(`morri em ${texto(e)}, perto de: ${culpados.map((c) => c.tipo).join(", ") || "ninguém"}${causa ? ` (${causa})` : ""}`);
		const onde = { dimensao: e.dimensao, x: e.x, y: e.y, z: e.z, dados: { perto: culpados.map((c) => c.tipo) } };
		memoria.lembrar({ ...onde, tipo: "acontecimento", chave: "morte", celula: `${Date.now()}` });
		memoria.lembrar({ ...onde, tipo: "perigo", chave: "morte" });
		aprender(memoria, `morte:${culpados[0]?.tipo ?? "outra"}`, culpados[0] ? `${culpados[0].tipo} já me matou mais de uma vez` : "já morri mais de uma vez sem inimigo por perto: queda, fogo ou falta de ar");
		this.#revisor?.adiantar("morte");
	}

	/** Uma tentativa por ciclo, pelo tempo que precisar: a ponte pode falhar enquanto o jogo troca de tela. */
	async #voltarAVida(): Promise<void> {
		const { corpo } = this.ctx;
		this.#atividade = "renascendo";
		await new Promise((ok) => setTimeout(ok, 1000));
		await corpo.renascer().catch(() => undefined);
		const e = await corpo.estado().catch(() => undefined);
		if (!e || e.vida <= 0) return;
		this.#morto = false;
		if (this.#tinhaAoMorrer) {
			// O inventário e a posição novos demoram um instante a chegar.
			const ficaram = await esperarAte(this.ctx, 3_000, async () => (await corpo.inventario()).length > 0);
			this.ctx.memoria.guardar(PERDE_TUDO, !ficaram);
			this.ctx.registrar(ficaram ? "renasci com os meus itens" : "renasci sem nada: neste mundo a morte custa os itens");
		}
		if (!this.#deProposito) {
			// Sem cama por perto, ele renasce no começo do mundo: volta pelo colega que estiver mais perto de onde morreu.
			const morreu = this.#ondeMorreu;
			this.#ondeMorreu = undefined;
			if (morreu?.dimensao === (await corpo.estado()).dimensao) await atalhoPeloColega(this.ctx, morreu!).catch((x: unknown) => { if (passageiro(x)) throw x; });
			return;
		}
		this.#deProposito = false;
		const cama = this.ctx.memoria.guardado<Pos | null>("cama");
		if (cama && !(await esperarAte(this.ctx, 3_000, async () => noPlano(await corpo.estado(), cama) < 16))) {
			this.ctx.registrar("não renasci na minha cama: não uso mais este atalho");
			this.ctx.memoria.guardar("renasce-fora", texto(cama));
		}
	}

	/** Para quem não pode usar um comando, o servidor diz que não o conhece: não adianta insistir. */
	#lerRecusa(texto: string): void {
		const { comandos } = this.ctx;
		const { ultimo } = this.#limites;
		if (!comandos || !ultimo || Date.now() - ultimo.quando > 5_000 || !comandos[ultimo.qual] || !/^Unknown or incomplete command/.test(texto)) return;
		comandos[ultimo.qual] = false;
		this.ctx.registrar(`este mundo recusou /${ultimo.qual}`);
		if (ultimo.qual === "tp") {
			const [quem] = this.#chamados;
			const pedido = quem && this.#aPedidoDe.get(quem.uuid);
			if (quem) void this.#dizer(pedido?.dono ?? quem, "este mundo não me deixa usar /tp, então vou andando. Quem abriu o mundo é que pode liberar os comandos.", pedido?.via ?? "terminal").catch(() => undefined);
		}
	}

	/** Quem está à vista com este nome, ou com um que comece assim. */
	async #jogadorPorNome(nome: string): Promise<Dono | undefined> {
		const n = nome.toLowerCase();
		const eu = this.#nome.toLowerCase();
		const vistos = (await this.ctx.corpo.nomesAVista(128).catch(() => [])).filter((p) => p.tipo === "player" && p.nome.toLowerCase() !== eu);
		const achados = vistos.filter((p) => p.nome.toLowerCase() === n);
		const comeco = achados.length > 0 ? achados : vistos.filter((p) => p.nome.toLowerCase().startsWith(n));
		return comeco.length === 1 ? { nome: comeco[0]!.nome, uuid: comeco[0]!.uuid } : undefined;
	}

	/** Com `/tp` basta o nome: a pessoa, ou o outro Golem, pode estar do outro lado do mundo. */
	async #alvoDe(quem: string | undefined, dono: Dono, via: Via, tp = false): Promise<Dono | undefined> {
		if (!quem || dono.nome.toLowerCase().startsWith(quem.toLowerCase())) return dono;
		const n = quem.toLowerCase();
		const longe = () => this.donos.find((d) => d.nome.toLowerCase().startsWith(n)) ?? (tp && /^\w{3,16}$/.test(quem) ? { nome: quem, uuid: `nome:${n}` } : undefined);
		const alvo = await this.#jogadorPorNome(quem) ?? longe();
		if (alvo) this.#aPedidoDe.set(alvo.uuid, { dono, via });
		return alvo;
	}

	/** Não deu para chegar: diz a quem pediu, que pode não ser a pessoa procurada. */
	async #naoCheguei(alvo: Dono, dizer: (quem: string) => string): Promise<void> {
		const pedido = this.#aPedidoDe.get(alvo.uuid);
		this.#aPedidoDe.delete(alvo.uuid);
		await this.#dizer(pedido?.dono ?? alvo, dizer(pedido ? alvo.nome : "você"), pedido?.via ?? "chat");
	}

	async #irAteDono(dono: Dono): Promise<void> {
		this.#atividade = `indo até ${dono.nome}`;
		try {
			await chegarPerto(this.ctx, dono, 3, this.#comTp.has(dono.uuid));
		} catch (e) {
			if (passageiro(e)) throw e;
			// Morrer de novo no mesmo caminho não ajuda ninguém: quem chamou decide se insiste.
			this.#chamados = this.#chamados.filter((d) => d.uuid !== dono.uuid);
			await this.#naoCheguei(dono, (quem) => `não consegui chegar até ${quem}: ${motivoDe(e)}.`);
			if (!(e instanceof Falha)) throw e;
		}
		this.#comTp.delete(dono.uuid);
		this.#chamados = this.#chamados.filter((d) => d.uuid !== dono.uuid);
		// Quem chama quer o Golem ali; os trabalhos continuam depois de um instante.
		await this.ctx.respirar(3000);
	}

	async #acompanhar(dono: Dono): Promise<void> {
		this.#atividade = `seguindo ${dono.nome}`;
		try {
			await seguir(this.ctx, dono);
		} catch (e) {
			if (passageiro(e)) throw e;
			this.#seguindo = undefined;
			await this.#naoCheguei(dono, () => `parei de seguir: ${motivoDe(e)}.`);
			if (!(e instanceof Falha)) throw e;
		}
		this.#seguindo = undefined;
	}

	/** Metas de estoque que um dono pediu. Valem nos dois modos. */
	async #manter(): Promise<boolean> {
		const tem = await tenho(this.ctx);
		for (const [item, m] of Object.entries(metas(this.ctx.memoria))) {
			const nome = `manter ${m.quantidade} ${item}`;
			if (m.de !== "dono" || !(this.#repondo.has(item) ? (tem.get(item) ?? 0) < m.quantidade : faltaParaMeta(tem.get(item) ?? 0, m.quantidade)) || (this.#adiar.get(nome) ?? 0) > Date.now()) {
				this.#repondo.delete(item);
				continue;
			}
			// Começou a repor: vai até o fim, e não só até sair da faixa de alerta.
			this.#repondo.add(item);
			try {
				if (await this.#avancar({ tipo: "ter", item, quantidade: m.quantidade }, nome) === "andou") return true;
			} catch (e) {
				if (passageiro(e)) throw e;
				this.#adiar.set(nome, Date.now() + 120_000);
				if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
				await this.#registrarFalha(e);
				return true;
			}
		}
		return false;
	}

	/** Com algo no fogo e nada mais a fazer, junta por perto o que sempre falta; só fica parado quando não há nada. */
	async #esperarFogo(): Promise<void> {
		const campo = this.#fogoDeCampo(await this.ctx.corpo.estado());
		const fogos = [...fornadas(this.ctx)].sort((a, b) => Number(campo !== undefined && mesmaFornalha(b.onde, campo.onde)) - Number(campo !== undefined && mesmaFornalha(a.onde, campo.onde)) || a.faltaMs - b.faltaMs);
		let fogo = fogos.shift();
		while (fogo && await this.#esperaClarear(fogo)) fogo = fogos.shift();
		if (!fogo) return void await this.ctx.respirar(400);
		this.#atividade = `aproveitando enquanto ${fogo.item} fica pronto`;
		if (!(await aproveitarEspera(this.ctx, fogo, this.#adiar))) await this.#buscar(fogo);
	}

	async #buscar(f: ReturnType<typeof fornadas>[number]): Promise<void> {
		this.#atividade = `buscando ${f.item} na fornalha`;
		this.#plantado = f.faltaMs > 0;
		try {
			await buscarFornada(this.ctx, f);
		} catch (e) {
			if (passageiro(e)) throw e;
			this.#adiar.set(`fornada ${texto(f.onde)}`, Date.now() + 60_000);
			if (!(e instanceof Falha)) throw e;
			await this.#registrarFalha(e);
		} finally {
			this.#plantado = false;
		}
	}

	/** Os baús da equipe, e o que este serviço usa e não vai para eles. */
	#servicoDe(t: Trabalho) {
		const { ctx } = this;
		const daObra = new Set(this.#obras.achar(t.obra)?.projeto?.blocos.map((b) => itemDe(b.estado).item));
		const { tarefa } = t;
		const item = "item" in tarefa ? tarefa.item : undefined;
		const daReceita = new Set((item ? [item] : tarefa.tipo === "equipar" ? [...tarefa.itens, "white_bed"] : []).flatMap((i) => [...ingredientesDe(ctx.jogo, i)]));
		// Do vidro da obra que ficou no baú um colega fazia as janelas dele, e a areia era buscada outra vez.
		const comVidro = [...daObra].some((i) => i.includes("glass"));
		const leva = (i: string) => daObra.has(i) || (comVidro && /^(?:glass|(?:red_)?sand)$/.test(i)) || (daObra.size > 0 && /_(?:log|planks)$|^(?:cobblestone|stone|stick)$/.test(i)) || item === i
			|| (tarefa.tipo === "abastecer" && tarefa.item === "white_bed" && /_(?:wool|bed)$/.test(i)) || (tarefa.tipo === "abastecer" && tarefa.tambem?.some((x) => x.item === i)) || (tarefa.tipo === "cuidar" && /seed|wheat|_hoe$|bucket|^(?:shears|carrot|potato|beetroot)$/.test(i))
			|| (daReceita.has(i) && 64);
		return { lugares: ctx.memoria.guardado<Pos[]>(ESTOQUE_DA_EQUIPE) ?? [], leva, voltar: /^(?:obter|abastecer|cacar|explorar)$/.test(tarefa.tipo), aoIr: () => { this.#atividade = "guardando nos baús"; } };
	}

	/** Mochila quase cheia: guarda o que não é deste serviço e volta aonde estava. Devolve `true` se usou a vez. */
	async #esvaziar(t: Trabalho): Promise<boolean> {
		const { ctx } = this, servico = this.#servicoDe(t);
		avisarServico(ctx, servico);
		if ((this.#adiar.get("esvaziar") ?? 0) > Date.now()) return false;
		// Se nem isto dá para ler, quem conta o erro é o serviço.
		if ((await ctx.corpo.inventario().catch(() => [])).length < QUASE_CHEIA) return false;
		try {
			const r = await pausarParaGuardar(ctx, servico);
			if (r === "nada") return false;
			// Se não couber mais nada, ou não der para chegar, o serviço não pode ficar parado por isso.
			this.#adiar.set("esvaziar", Date.now() + 180_000);
			if (r === "falta-bau" && await this.#avancar({ tipo: "ter", item: "chest", quantidade: 1 }, "um baú para a equipe") !== "esperando") this.#adiar.delete("esvaziar");
		} catch (x) {
			if (!(x instanceof Falha || x instanceof SemPlano)) throw x;
			this.#adiar.set("esvaziar", Date.now() + 180_000);
			ctx.registrar(`não esvaziei a mochila: ${x.message}`);
		}
		return true;
	}

	/** Um serviço da equipe que só gira volta para o chefe, com o motivo: outro pode conseguir, e este Golem serve para outra coisa. */
	async #conferirProgresso(t: Trabalho, r: Avanco, certos: number): Promise<void> {
		if (t.equipe === undefined || r !== "andou" || t.tarefa.tipo === "dormir") return this.#progresso.zerar();
		const parado = this.#progresso.parado(`${t.id}`, await tenho(this.ctx), certos, await this.ctx.corpo.estado(), Date.now());
		if (parado < this.#semProgresso) return;
		this.#progresso.zerar();
		throw new SemProgresso(`${Math.round(parado / 60_000)} minutos sem mudar nada; o último: ${this.#ultimoTexto}`);
	}

	async #trabalhar(t: Trabalho): Promise<Avanco> {
		const { ctx } = this;
		const nome = `${t.texto} (${t.autor.nome})`;
		this.#atividade = nome;
		this.#fazendo = this.#ultimoServico = t.id;
		const obra = this.#obras.achar(t.obra);
		const certos = obra?.certos ?? 0;
		let contou = "";
		/** Bicho a mais no cercado é avanço: trazer cada um leva minutos, e a mochila não muda. */
		let criados = 0;
		try {
			if (this.#conferido !== t.id) {
				this.#conferido = t.id;
				await rearmarCama(ctx);
				await abrirCanto(ctx);
				// Começar a juntar material do outro lado do mundo só aumentaria o caminho de volta.
				const la = obra?.dimensao === (await ctx.corpo.estado()).dimensao ? obra.origem : t.tarefa.tipo === "abastecer" ? t.tarefa.baus[0] : t.tarefa.tipo === "equipar" ? t.tarefa.camas[0] : undefined;
				if (la && !this.#posto.esperando) await atalhoPeloColega(ctx, la);
			}
			if ((this.#obras.erguendo(t) || await precisaComerJa(ctx) || (t.equipe !== undefined && t.tarefa.tipo !== "dormir" && await refeicaoAMao(ctx))) && await this.#comerNaObra(nome, this.#obras.abrigando(t))) return "andou";
			if (t.tarefa.tipo === "ir") await this.#atalhoParaCasa(acharDestino(ctx, t.tarefa.lugar, await ctx.corpo.estado()));
		} catch (e) {
			this.#fazendo = undefined;
			throw e;
		}
		try {
			const r = await fazerTarefa(ctx, t, t.autor, {
				avancar: (p) => this.#avancar(p, nome), salvar: () => this.fila.salvar(), paraCasa: (destino, desde) => this.#atalhoParaCasa(destino, desde),
				obra: () => this.#obras.avancar(t, { avancar: (ps) => this.#darPasso(ps, nome, loteDaObra) }),
				cuidar: async (de, onde) => {
					const campo = this.#obras.campo(de, { ...await ctx.corpo.estado(), ...onde });
					if (!campo) throw new Falha(de === "plantacao" ? "ainda não tenho plantação. Peça \"faz uma plantação\"" : de === "mina" ? "ainda não tenho mina. Peça \"faz uma mina\"" : de === "bosque" ? "ainda não tenho bosque. Peça \"faz um bosque\"" : "ainda não tenho cercado com bichos. Peça \"cria vacas\"");
					const meios = { avancar: (ps: readonly Pedido[]) => this.#darPasso(ps, nome, loteDaObra) };
					if (de !== "mina") {
						const r = await this.#obras.cuidar(campo, meios);
						criados = Object.keys(campo.bichos ?? {}).length;
						return r;
					}
					const r = await this.#obras.minerar(t, campo, meios);
					if (r === "pronto") contou = ` ${this.#obras.contarMina(campo)}`;
					return r;
				},
				...(t.equipe === undefined ? {} : { juntar: (p: Pedido) => this.#darPasso([p], nome, undefined, false), guardarRelevo: async (x: Relevo) => {
					const e = await ctx.corpo.estado();
					// Perto da praça, que fica no meio do terreno, e não de onde ele parou de olhar.
					const praca = { x: x.x + x.largura / 2, y: e.y, z: x.z + x.fundo / 2 };
					this.#tarefas.guardarRelevo(t, x, await madeiraDaRegiao(ctx, praca, e.dimensao), e.dimensao);
				} }),
			});
			await this.#conferirProgresso(t, r, (obra?.certos ?? 0) + criados);
			if (r === "esperando") return r;
			this.#tarefas.andou(t);
			if (obra && t.mortes && (obra.certos ?? 0) > certos) {
				delete t.mortes;
				this.fila.salvar();
			}
			if (r === "pronto") {
				// Cancelado no último instante: quem cancelou já teve a resposta.
				if (!this.fila.itens.includes(t)) return r;
				this.fila.sair(t.id);
				anotar(ctx.memoria, obra ? "obra" : "pedido", obra ? obra.nome : `${t.texto} (${t.autor.nome})`);
				const como = obra ? ` ${this.#obras.concluir(obra)}` : contou;
				this.#tarefas.terminou(t);
				await this.#dizer(t.autor, `pronto: ${t.texto}.${como}`, t.via);
				if (t.tarefa.tipo === "vir" && t.tarefa.seguir) this.#seguindo = t.autor;
			} else if (t.falhas > 0 || t.erros) {
				t.falhas = 0;
				delete t.erros;
				this.fila.salvar();
			}
			this.#preso.falhas = 0;
			return r;
		} catch (e) {
			if (passageiro(e)) throw e;
			const naObra = this.#obras.erguendo(t);
			const desistir = async (texto: string) => {
				this.fila.sair(t.id);
				this.#tarefas.terminou(t, motivoDe(e));
				await this.#dizer(t.autor, `${texto} ${this.#obras.parar(t.obra)}`.trim(), t.via);
			};
			if (!(e instanceof Falha || e instanceof SemPlano)) {
				if (e instanceof Morreu) t.mortes = (t.mortes ?? 0) + 1;
				else t.erros = (t.erros ?? 0) + 1;
				this.fila.salvar();
				if (Math.max(t.mortes ?? 0, t.erros ?? 0) >= (naObra ? MAX_NA_OBRA : MAX_TROPECOS)) {
					const motivo = e instanceof Morreu ? `já morri ${t.mortes} vezes tentando` : (e as Error).message;
					await desistir(`desisti: ${t.texto}. Motivo: ${motivo}.`).catch(() => undefined);
				}
				throw e;
			}
			t.falhas++;
			this.fila.salvar();
			// Girar sem sair do lugar, ou a mesma falha pela terceira vez: antes de desistir, a IA tenta.
			const chamar = !(e instanceof SemPlano || e instanceof SoDeDia || e instanceof ObraInviavel)
				&& this.#pronto?.falhou(e.message, { ja: e instanceof SemProgresso }) === true;
			await this.#registrarFalha(e, chamar);
			if (chamar) return "andou";
			// Só o que se consegue tentando de novo merece insistência.
			const limite = naObra ? MAX_NA_OBRA : t.tarefa.tipo === "obter" ? MAX_FALHAS : 2;
			if (e instanceof ObraInviavel || e instanceof SoDeDia || e instanceof SemProgresso || (e instanceof SemPlano && !naObra) || t.falhas >= limite) await desistir(`não consegui: ${t.texto}. Motivo: ${e.message}.`);
			return "andou";
		} finally {
			this.#fazendo = undefined;
		}
	}

	/** Devolve `true` se usou a vez com comida. Não achar comida não é falha da obra: ele continua e tenta de novo depois. */
	async #comerNaObra(nome: string, abrigo = false): Promise<boolean> {
		const { ctx } = this;
		const chave = "comida na obra";
		if ((this.#adiar.get(chave) ?? 0) > Date.now()) return false;
		const e = await ctx.corpo.estado();
		const itens = await tenho(ctx);
		const noite = eNoite(ctx) === true;
		if (!noite) this.#noiteDaObra = undefined;
		// Uma noite que não acaba, como a de um mundo com o relógio parado, não pode segurar o pedido do dono.
		const escuro = Date.now() - (this.#noiteDaObra ?? Date.now()) < NOITE_INTEIRA && !(await armadurado(ctx)) && (escurecendo(ctx) || horaDeVoltar(ctx, IDA_E_VOLTA_DA_CACA));
		const noFogo = new Map(fornadas(ctx).filter((f) => f.dimensao === e.dimensao && noPlano(f.onde, e) < 64).map((f) => [f.item, f.quantidade]));
		const fazer = comidaParaObra(itens, e, { escuro, noite, noFogo, abrigo: abrigo && !noite, guardada: comidaGuardada(ctx, e, itens, escuro) });
		if (!fazer) return false;
		if (noite) this.#noiteDaObra ??= Date.now();
		this.#atividade = "acao" in fazer && fazer.acao === esperarAbrigado ? ABRIGAR_SE : `${nome}: buscando comida`;
		try {
			if ("pedido" in fazer) return await this.#avancar(fazer.pedido, `${nome}, comida`) === "andou";
			await fazer.acao(ctx);
			return true;
		} catch (e) {
			if (passageiro(e)) throw e;
			this.#adiar.set(chave, Date.now() + 180_000);
			if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
			await this.#registrarFalha(e);
			return true;
		}
	}

	/** O próximo pedaço do projeto que a IA propôs. Passo que não dá certo é pulado. */
	async #tocarProjeto(): Promise<Avanco> {
		const { memoria, registrar } = this.ctx;
		const p = projeto(memoria)!;
		const passo: Andamento = p.passos[0]!;
		// Só o que se junta passa por #darPasso, que escolhe o que dá para fazer no escuro.
		if (/^(?:ir|cacar|explorar|guardar|cuidar)$/.test(passo.tarefa.tipo) && (this.#fogoDeCampo(await this.ctx.corpo.estado()) || await indefesoNoEscuro(this.ctx))) return "esperando";
		const salvar = () => memoria.guardar("projeto", p.passos.length > 0 ? p : null);
		const pular = () => {
			p.passos.shift();
			salvar();
			if (p.passos.length > 0) return;
			registrar(`projeto terminado: ${p.nome}`);
			anotar(memoria, "projeto", p.nome);
			this.#revisor?.adiantar("terminou");
		};
		try {
			const r = await fazerTarefa(this.ctx, passo, undefined, { avancar: (x) => this.#avancar(x, `projeto ${p.nome}`), salvar });
			if (r === "pronto") pular();
			return r;
		} catch (e) {
			if (e instanceof SemPlano || (!passageiro(e) && ++passo.falhas >= 3)) {
				registrar(`projeto ${p.nome}: pulei "${descreverTarefa(passo.tarefa)}"`);
				pular();
			} else salvar();
			throw e;
		}
	}

	async #viver(): Promise<void> {
		const { ctx } = this;
		const agora = Date.now();
		await this.#conferirCama();
		const e = await ctx.corpo.estado();
		const lista = await necessidades(ctx, e);
		const campo = this.#fogoDeCampo(e);
		const passaFome = e.fome <= FOME_NO_FIM && campo !== undefined && pontosDeComida(new Map([[campo.item, 1]])) === 0;
		const meu = projeto(ctx.memoria);
		if (meu) lista.splice(lista.findIndex((n) => n.nota < NOTA_PROJETO), 0, { nome: `projeto ${meu.nome}`, nota: NOTA_PROJETO, fazer: { obra: () => this.#tocarProjeto() } });
		lista.push(...await this.#vontadesDeCampo());
		lista.sort((a, b) => b.nota - a.nota);
		const livres = lista.filter((x) => (this.#adiar.get(x.nome) ?? 0) < agora);
		// Tudo falhou há pouco: tentar de novo sem respirar prenderia o programa, e nem os reflexos agiriam.
		if (livres.length === 0) await ctx.respirar(400);
		for (const n of livres.length > 0 ? livres : lista.slice(0, 1)) {
			const [fogo] = fornadas(ctx);
			// Passear não vale a pena com algo no fogo: longe dali a fornalha para.
			if (fogo && n.nome === "curiosidade") return this.#esperarFogo();
			// Ir embora com a carne no fogo é perder a carne, a fornalha e a caçada: são poucos segundos de espera.
			if (campo && ((LEVA_LONGE.test(n.nome) && !(n.nome === "comida" && passaFome)) || ("obra" in n.fazer && !n.nome.startsWith("projeto ")))) continue;
			this.#atividade = this.#vontade = n.nome;
			try {
				if ("pedido" in n.fazer) {
					if (await this.#avancar(n.fazer.pedido, n.nome) === "esperando") continue;
				} else if ("obra" in n.fazer) {
					if (await n.fazer.obra() === "esperando") continue;
				} else {
					ctx.registrar(`vontade: ${n.nome}`);
					if (VOLTA_PARA_CASA.test(n.nome)) await this.#atalhoParaCasa(ctx.memoria.guardado<Pos | null>("base"));
					await n.fazer.acao(ctx);
				}
				this.#preso.falhas = 0;
				this.#teimosia.delete(n.nome);
			} catch (e) {
				if (passageiro(e)) throw e;
				// Muda de assunto por um tempo em vez de insistir no que não está dando certo.
				const vezes = (this.#teimosia.get(n.nome) ?? 0) + 1;
				this.#teimosia.set(n.nome, vezes);
				this.#adiar.set(n.nome, Date.now() + Math.min(ESPERA_MAXIMA_MS, ESPERA_MS * 2 ** (vezes - 1)));
				if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
				await this.#registrarFalha(e);
			} finally {
				this.#vontade = undefined;
			}
			return;
		}
		if (fornadas(ctx).length > 0) await this.#esperarFogo();
		else await ctx.respirar(400);
	}

	/** A cama pode ter sumido, por uma explosão ou por alguém: sem ela ele não dorme nem renasce em casa. */
	async #conferirCama(): Promise<void> {
		const { corpo, memoria, registrar } = this.ctx;
		const cama = memoria.guardado<Pos | null>("cama");
		if (!cama || noPlano(cama, await corpo.estado()) > 24) return;
		const [b] = await corpo.blocos([cama]);
		if (!b?.carregado || b.id.endsWith("_bed")) return;
		registrar(`a cama de ${texto(cama)} sumiu`);
		memoria.guardar("cama", null);
	}

	/** Cuidar do que já plantou e, quando a vida está em ordem, plantar e criar bichos perto da base. */
	async #vontadesDeCampo(): Promise<Necessidade[]> {
		const { ctx } = this;
		const e = await ctx.corpo.estado();
		const meios = (nome: string) => ({ avancar: (ps: readonly Pedido[]) => this.#darPasso(ps, nome, loteDaObra) });
		// Com fome e sem comida, o trigo de casa vem antes de sair atrás de bicho.
		const colherJa = e.fome < 15 && pontosDeComida(await tenho(ctx)) < 8;
		const lista: Necessidade[] = this.#obras.paraCuidar(e).map((o) => {
			const nome = `cuidar: ${o.nome}`;
			return { nome, nota: o.pedido.campo === "plantacao" ? (colherJa ? 76 : 49) : 34, fazer: { obra: () => this.#obras.cuidar(o, meios(nome)) } };
		});
		const base = ctx.memoria.guardado<{ x: number; y: number; z: number; dimensao: string } | null>("base");
		if (!base || base.dimensao !== e.dimensao || eNoite(ctx) === true || noPlano(base, e) > 300) return lista;
		const itens = await tenho(ctx);
		const fazer = (pedido: PedidoDeObra, nome: string, nota: number) => {
			lista.push({ nome, nota, fazer: { obra: async () => {
				const o = this.#obras.propria(pedido, base);
				const r = await this.#comLugar(o, () => this.#obras.avancar({ obra: o.id }, meios(nome)));
				if (r === "pronto") {
					this.#obras.concluir(o);
					anotar(ctx.memoria, "obra", o.nome);
				}
				return r;
			} } });
		};
		const [lavoura] = this.#obras.lista.filter((o) => o.pedido.campo === "plantacao" && o.dimensao === e.dimensao);
		const comFerro = [...itens.keys()].some((i) => /^(iron|diamond)_pickaxe$/.test(i));
		if (comFerro && (!lavoura || (lavoura.dono === "golem" && lavoura.terminou === undefined))) fazer({ campo: "plantacao", tamanho: "media" }, "plantação", 44);
		// Uma casa de verdade, quando já não falta o básico. Pequena: as maiores ele só faz se um dono pedir.
		const casa = this.#obras.lista.find((o) => o.dono === "golem" && !o.pedido.campo && o.dimensao === e.dimensao);
		if (comFerro && lavoura?.terminou !== undefined && casa?.terminou === undefined) fazer({ tamanho: "pequena" }, "casa própria", 42);
		const curral = this.#obras.lista.find((o) => o.pedido.campo === "cercado" && o.dimensao === e.dimensao);
		if (lavoura?.terminou !== undefined && (!curral || (curral.dono === "golem" && curral.terminou === undefined)) && ((itens.get("wheat") ?? 0) >= 6 || curral)) {
			const [visto] = ctx.memoria.buscar({ tipo: "mob", chaves: ["cow", "sheep"], perto: { ...base }, limite: 1 });
			const bicho = curral?.pedido.bicho ?? visto?.chave;
			if (bicho) fazer({ campo: "cercado", bicho, tamanho: "pequena" }, "cercado", 33);
		}
		return lista;
	}

	/** Obra própria não tem lugar marcado: se não coube em volta da base, tenta os lugares planos que ele conhece. */
	async #comLugar(o: ReturnType<Obras["propria"]>, avancar: () => Promise<Avanco>): Promise<Avanco> {
		if (o.origem || !o.projeto) return avancar();
		const { ctx } = this;
		const lugares = [o.perto, ...lugaresPlanos(o.dimensao, o.perto)].filter((p) => (this.#adiar.get(`terreno ${texto(p)}`) ?? 0) < Date.now());
		let falha = new Falha("não conheço por perto um lugar plano para a obra");
		for (const p of lugares.slice(0, 3)) {
			// De longe, o jogo dele nem carregou aquele chão.
			if (noPlano(await ctx.corpo.estado(), p) > 40) {
				try {
					await irPara(ctx, { ...p, y: alturaEm(o.dimensao, p) ?? p.y }, { alcance: 14, prazo: 150 });
				} catch (e) {
					if (!(e instanceof Falha)) throw e;
					this.#adiar.set(`terreno ${texto(p)}`, Date.now() + 600_000);
					falha = e;
					continue;
				}
			}
			const antes = o.perto;
			o.perto = p;
			try {
				return await avancar();
			} catch (e) {
				o.perto = antes;
				if (!(e instanceof Falha) || o.origem) throw e;
				this.#adiar.set(`terreno ${texto(p)}`, Date.now() + 1_800_000);
				ctx.registrar(e.message);
				falha = e;
			}
		}
		throw falha;
	}

	/** Traz um pouco a mais do que sempre volta a faltar; o item pedido vem na quantidade exata. */
	#avancar(pedido: Pedido, nome: string): Promise<Avanco> {
		return this.#darPasso([pedido], nome, (item) => (item === pedido.item ? 1 : lote(item)));
	}

	/** Executa o próximo passo possível rumo a todos os pedidos, contando com o que já está no fogo. */
	async #darPasso(pedidos: readonly Pedido[], nome: string, minimo: (item: string) => number = () => 1, comBaus = true): Promise<Avanco> {
		const { baus, ...resto } = await this.situacao();
		const s: Situacao = comBaus && baus ? { ...resto, baus } : resto;
		const tem = s.inventario;
		if (pedidos.every((p) => p.tipo === "ter" && (tem.get(p.item) ?? 0) >= p.quantidade)) return "pronto";
		const fogo = fornadas(this.ctx);
		const contando = new Map(tem);
		for (const f of fogo) contando.set(f.item, (contando.get(f.item) ?? 0) + f.quantidade);
		const agora = { ...s, inventario: contando };
		if ([...tem.keys()].some((i) => i.endsWith("_pickaxe"))) this.#faltaPicareta = false;
		if (this.#faltaPicareta) pedidos = [{ tipo: "ter", item: "wooden_pickaxe", quantidade: 1 }, ...pedidos];
		const passos = pedidos.length === 1 ? this.#planejador.planejar(pedidos[0]!, agora, POLITICA) : this.#planejador.planejarVarios(pedidos, agora, POLITICA);
		const aqui = fogo.length > 0 ? await this.ctx.corpo.estado() : undefined;
		const possiveis = aqui ? passos.filter((p) => primeiroPossivel([p], tem) && !this.#melhorEsperar(p, passos, s, aqui)) : passos;
		// No que faz por conta própria, o que é arriscado espera o dia; com a fome no fim, não.
		const e = this.#vontade !== undefined && await indefesoNoEscuro(this.ctx) ? await this.ctx.corpo.estado() : undefined;
		const seguros = e && e.fome > FOME_NO_FIM ? possiveis.filter((p) => !passoArriscado(this.ctx, p, e) && primeiroPossivel([p], tem)) : possiveis;
		const passo = eNoite(this.ctx) && !(await armadurado(this.ctx)) ? passoDaNoite(seguros, tem) : seguros[0];
		if (!passo) return fogo.length > 0 || possiveis.length > 0 ? "esperando" : "pronto";
		// Na equipe sempre há outra coisa a fazer até o sol nascer.
		const emEquipe = this.fila.itens.find((t) => t.id === this.#fazendo)?.equipe !== undefined;
		if (emEquipe && await cacaDeDia(this.ctx, passo, FOME_NO_FIM)) throw new SoDeDia(E_NOITE);
		this.#atividade = `${nome}: ${descrever(passo)}`;
		this.ctx.registrar(`${nome}: ${descrever(passo)}${passos.length > 1 ? ` (mais ${passos.length - 1} passos)` : ""}`);
		// Só um passo por vez: o mundo muda, e planejar de novo custa cerca de 1 ms.
		// Na equipe, em levas: entre uma e outra ele vê o que um colega já deixou nos baús.
		const viagem = passo.tipo === "coletar" ? { ...passo, basta: passo.quantidade, quantidade: Math.min(Math.max(passo.quantidade, minimo(passo.item)), emEquipe ? LEVA_DE_EQUIPE : Infinity) } : passo;
		if (await this.ctx.oportunidades?.ver()) {
			await this.ctx.oportunidades?.pegar();
			// O que pegou conta: o passo foi calculado antes, e o pedido pode já estar cumprido.
			return "andou";
		}
		if (viagem.tipo === "coletar") this.#busca = viagem.item;
		try {
			await executarPasso(this.ctx, viagem);
		} catch (x) {
			// Uma vez só: se nem a madeira ele alcança sem ela, o serviço volta com o motivo.
			if (!(x instanceof SemPicareta) || this.#faltaPicareta) throw x;
			this.#faltaPicareta = true;
			this.ctx.registrar(`${x.message}. Faço uma antes de continuar`);
		} finally {
			this.#busca = undefined;
		}
		return "andou";
	}

	/** A fornalha vai ficar livre logo, ou o passo leva para longe dela, onde ela pararia. */
	#melhorEsperar(p: Passo, passos: readonly Passo[], s: Situacao, e: Estado): boolean {
		const { ctx } = this;
		const campo = this.#fogoDeCampo(e);
		if (campo && this.#levaLonge(p, campo)) return true;
		// Pouca coisa não justifica fazer outra fornalha, mesmo que a acesa demore.
		if (p.tipo === "fabricar" && p.receita.resultado === "furnace") {
			const fundir = passos.filter((x) => x.tipo === "fundir");
			const acesas = fornadas(ctx).filter((f) => f.faltaMs > 0 && f.dimensao === e.dimensao && distancia(f.onde, e) < LONGE_DO_FOGO);
			return acesas.length > 0 && fundir.length > 0 && fundir.reduce((n, x) => n + x.vezes, 0) <= CABE_EM_UMA && !acesas.some((f) => fundir.some((x) => x.receita.resultado === f.item));
		}
		// Sem fornalha na mão nem livre, o que falta fundir espera junto com a fornalha que não se fez.
		if (p.tipo === "fundir" && !s.inventario.get("furnace") && passos.some((x) => x.tipo === "fabricar" && x.receita.resultado === "furnace" && this.#melhorEsperar(x, passos, s, e))) return true;
		const [logo] = this.#fogoLogo(e);
		if (!logo) return false;
		if (p.tipo === "fundir") return !this.#estacaoLivre("furnace", e) && !s.inventario.get("furnace") && (s.noFogo?.get(p.receita.resultado) ?? 0) < p.vezes;
		if (p.tipo !== "coletar") return false;
		const [l] = ctx.memoria.buscar({ tipo: "recurso", chaves: p.blocos, perto: e, limite: 1 });
		return l !== undefined && noPlano(l, logo.onde) > 60;
	}

	/** A fornalha acesa que ele pôs fora de casa e da qual ainda está perto. A da base espera: para lá ele volta de todo jeito. */
	#fogoDeCampo(e: Pos & { dimensao: string }): ReturnType<typeof fornadas>[number] | undefined {
		const base = this.ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
		const emCasa = (p: Pos) => base?.dimensao === e.dimensao && noPlano(base, p) <= LONGE_DO_FOGO;
		return fornadas(this.ctx).filter((f) => f.pus && f.faltaMs > 0 && f.dimensao === e.dimensao && noPlano(f.onde, e) < 64 && !emCasa(f.onde)).sort((a, b) => a.faltaMs - b.faltaMs)[0];
	}

	#levaLonge(p: Passo, fogo: Pick<ReturnType<typeof fornadas>[number], "onde" | "dimensao"> & { faltaMs?: number }): boolean {
		if (p.tipo === "bau") {
			const [x, y, z] = p.bau.split(",").map(Number) as [number, number, number];
			return noPlano({ x, y, z }, fogo.onde) > LONGE_DO_FOGO;
		}
		if ((p.tipo !== "coletar" && p.tipo !== "cacar") || COMUM.has(p.item)) return false;
		const [l] = this.ctx.memoria.buscar({ tipo: p.tipo === "cacar" ? "mob" : "recurso", chaves: p.tipo === "cacar" ? p.mobs : p.blocos, perto: { ...fogo.onde, dimensao: fogo.dimensao }, limite: 1, aceitar: (x) => serve(this.ctx, x) });
		// Sem saber onde há, ele sairia explorando.
		return l ? noPlano(l, fogo.onde) > LONGE_DO_FOGO : this.#vontade !== undefined || (fogo.faltaMs ?? Infinity) <= FOGO_LOGO_MS;
	}

	/** As fornadas aqui perto que ficam prontas em instantes. */
	readonly #fogoLogo = (e: Pos & { dimensao: string }) =>
		fornadas(this.ctx).filter((f) => f.faltaMs > 0 && f.faltaMs <= FOGO_LOGO_MS && f.dimensao === e.dimensao && distancia(f.onde, e) < PERTO_DA_ESTACAO);

	readonly #estacaoLivre = (tipo: string, e: Pos & { dimensao: string }) =>
		estacoes(this.ctx, e.dimensao).some((l) => l.chave === tipo && distancia(l, e) < PERTO_DA_ESTACAO && !fornadas(this.ctx).some((f) => mesmaFornalha(f.onde, l)));

	async situacao(): Promise<Situacao> {
		const { ctx } = this;
		const e = await ctx.corpo.estado();
		const t = this.fila.itens.find((x) => x.id === this.#fazendo), obra = t && this.#obras.erguendo(t) ? this.#obras.achar(t.obra) : undefined;
		const canteiro = obra?.dimensao === e.dimensao ? obra.origem : undefined, deles = prometidos(ctx, e.dimensao);
		return {
			inventario: await tenho(ctx),
			// Uma que já vai ficar livre conta: fazer outra custa mais que a espera.
			estacoes: { mesa: this.#estacaoLivre("crafting_table", e), fornalha: this.#estacaoLivre("furnace", e) || this.#fogoLogo(e).length > 0 },
			noFogo: new Map(fornadas(ctx).map((f) => [f.item, vagasNoFogo(f, e)])),
			baus: meusBaus(ctx, e.dimensao).map((l) => ({ id: `${l.x},${l.y},${l.z}`, itens: itensLivres(l, deles), custo: 4 + desvioAte(l, e, canteiro) / 3 })),
			distancia: distanciaDaFonte(ctx, e),
		};
	}

	/** Conta as falhas no mesmo lugar e, se for o caso, aplica as saídas em ordem: subir e, por último, `/kill`. */
	async #registrarFalha(erro: Error, comSocorro = false): Promise<void> {
		const { ctx } = this;
		ctx.registrar(`falhou: ${erro.message}`);
		// O mesmo problema em outro lugar é a mesma lição.
		const licao = erro.message.replace(/\s*\(-?\d+ -?\d+ -?\d+\)/g, "").replace(/\d+/g, "N");
		aprender(ctx.memoria, licao, licao);
		await ctx.corpo.fechar();
		// "Ainda é de dia" ou "não sei onde fica" não dizem nada sobre o lugar.
		if (!(erro instanceof SemSaida) || comSocorro) return;
		await observar(ctx, 4);
		const e = await ctx.corpo.estado();
		if (distancia(e, this.#preso) > 6) this.#preso = { x: e.x, y: e.y, z: e.z, falhas: 0 };
		this.#preso.falhas++;
		if (this.#preso.falhas < 2) return;
		this.#revisor?.adiantar("falhou");
		ctx.registrar("parece que estou preso; tentando sair");
		ctx.memoria.lembrar({ tipo: "caminho", chave: "preso", dimensao: e.dimensao, x: e.x, y: e.y, z: e.z });
		// A céu aberto, subir é empilhar uma torre e cair dela: primeiro tenta sair andando.
		const coluna = await ctx.corpo.blocos(Array.from({ length: 12 }, (_, i) => ({ x: Math.floor(e.x), y: Math.floor(e.y) + 2 + i, z: Math.floor(e.z) })));
		if (!coluna.some((b) => b.altura > 0)) {
			for (const [dx, dz] of [[14, 6], [-14, -6], [6, -14], [-6, 14]] as const) {
				if (distancia(await ctx.corpo.estado(), e) > 4) break;
				await irPara(ctx, { x: e.x + dx, y: e.y, z: e.z + dz }, { alcance: 5, prazo: 12, empilhar: false }).catch((x) => { if (!(x instanceof Falha)) throw x; });
			}
		}
		if (distancia(await ctx.corpo.estado(), e) <= 4) await irPara(ctx, { x: e.x + 6, y: e.y + 12, z: e.z + 6 }, { alcance: 6, prazo: 60 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		// Se saiu do lugar, não estava preso: o motivo da falha era outro.
		if (distancia(await ctx.corpo.estado(), e) > 4) this.#preso.falhas = 0;
		else if (this.#preso.falhas >= 4 && await this.#recomecar()) this.#preso.falhas = 0;
	}
}

export type { Contexto };
