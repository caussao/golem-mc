import Anthropic from "@anthropic-ai/sdk";
import { desenhar, ESQUEMA_PLANTA, gerar, paraPng, type Planta, problemasNovos, type Projeto, validar, type Vista } from "@golem/construcao";
import { type Acertar, Caixa } from "./caixa.ts";
import { fetchCompativel, lerChave } from "./compativel.ts";
import { fetchDoPlano } from "./plano.ts";
import { blocosProibidos, type Conhecido, conferirAjustes, conferirChefe, conferirOrdens, conferirRonda, conferirSocorro } from "./conferir.ts";
import type { ConfigIA, Esforco, Papel } from "./config.ts";
import { type Ajustes, type Cerebro, type Gasto, type Ordem, type OrdemAoChefe, type PedidoAoChefe, type PedidoDeFala, type PedidoDeProjeto, type PedidoDeRevisao, type PedidoDeSocorro, type QuadroDaEquipe, type Ronda, SemIA, type Socorro } from "./contrato.ts";
import { ESQUEMA_AJUSTES, ESQUEMA_CHEFE, ESQUEMA_ORDENS, ESQUEMA_RONDA, ESQUEMA_SOCORRO, ESQUEMA_TRIAGEM, esquemaDaVisita, segue } from "./esquemas.ts";
import { custo, piorCaso } from "./precos.ts";
import { anotarUso, arquivoDeUso } from "./uso.ts";
import { type Apontamento, comProva, comTrecho, type Conferido, ESQUEMA_FISCAL, ESQUEMA_VIGIA, type PedidoDeFiscal, type PedidoDeVigia, SISTEMA_FISCAL, SISTEMA_VIGIA, trechoDe } from "./vigia.ts";
import { dadosDaCorrecao, dadosDaFala, dadosDaRevisao, dadosDaRonda, dadosDaVisita, dadosDoChefe, dadosDoProjeto, dadosDoSocorro, SISTEMA_ARQUITETO, SISTEMA_CHEFE, SISTEMA_ORDENS, SISTEMA_REVISAO, SISTEMA_RONDA, SISTEMA_SOCORRO, SISTEMA_TRIAGEM } from "./prompts.ts";

/** Inclui o que o modelo pensa antes de responder, por isso a folga. */
const maximoDeSaida = (papel: Papel, esforco: Esforco) =>
	// Perto do que cabe em 300 s. Mais do que isso reservaria a hora inteira do teto em uma chamada só.
	papel === "arquiteto" ? 24_000 : (papel === "triagem" ? 2000 : 4000) * (esforco === "low" ? 1 : 4);
/** O Haiku pensa de 5 a 9 mil tokens sobre um diário, mesmo em esforço baixo: com 2000, toda olhada falhava (30/12/2026). */
const MAXIMO_DO_VIGIA = 16_000;
/** Espera depois da segunda falha seguida. Dobra a cada nova falha, até o máximo. */
const PRIMEIRA_ESPERA = 15_000;
const MAIOR_ESPERA = 5 * 60_000;
/** Quantas vezes o Arquiteto pode consertar uma planta que não passou na conferência. */
const MAX_CORRECOES = 2;
/** Até que parte do teto da hora o chefe pode gastar sozinho. */
const PARTE_DA_RONDA = 0.6;
const VISTAS: readonly (readonly [Vista, string])[] = [["nordeste", "Vista do canto nordeste:"], ["sudoeste", "Vista do canto sudoeste:"], ["planta", "Planta baixa, com o norte em cima:"]];

/** O que transforma e confere uma planta. Trocável nos testes. */
export interface Oficina {
	gerar(p: Planta, sobre?: { base?: Projeto; livre?: boolean }): Projeto;
	validar(p: Projeto): string[];
	problemasNovos?(p: Projeto, antes: Projeto): string[];
	desenhar(p: Projeto, v: Vista): Parameters<typeof paraPng>[0];
	paraPng(i: Parameters<typeof paraPng>[0]): Buffer;
}

export interface OpcoesDoCerebro {
	config: ConfigIA;
	jogo: Conhecido;
	arquivoDeGasto: string;
	registrar?: (texto: string) => void;
	/** Outro servidor no lugar da API, para os testes. */
	baseURL?: string;
	/** Outro programa no lugar do Claude Code, para os testes. */
	programa?: readonly string[];
	agora?: () => number;
	oficina?: Oficina;
}

const tudoDe = (p: Pick<PedidoDeVigia, "diario" | "contas" | "estado">) => [...p.diario, ...p.contas, ...p.estado];

interface Pergunta {
	papel: Papel;
	sistema: string;
	esquema: Record<string, unknown>;
	dados: string | Anthropic.ContentBlockParam[];
	vidaPropria?: boolean;
	/** Do que se trata, em poucas palavras, para a lista de chamadas. */
	assunto: string;
	/** Outro máximo de saída no lugar do de sempre do papel. */
	maximo?: number;
	/** Confere o formato no lugar de `segue`, que só entende os esquemas deste pacote. */
	serve?: (v: unknown) => boolean;
}

export class CerebroClaude implements Cerebro {
	readonly #config: ConfigIA;
	readonly #jogo: Conhecido;
	readonly #caixa: Caixa;
	readonly #uso: string;
	readonly #registrar: (texto: string) => void;
	readonly #baseURL: string | undefined;
	readonly #programa: readonly string[] | undefined;
	readonly #agora: () => number;
	readonly #oficina: Oficina;
	#cliente: Anthropic | undefined;
	#falhas = 0;
	#esperarAte = 0;

	constructor({ config, jogo, arquivoDeGasto, registrar = () => {}, baseURL, programa, agora = Date.now, oficina = { gerar, validar, problemasNovos, desenhar, paraPng } }: OpcoesDoCerebro) {
		this.#config = config;
		this.#jogo = jogo;
		this.#registrar = registrar;
		this.#baseURL = baseURL;
		this.#programa = programa;
		this.#agora = agora;
		this.#oficina = oficina;
		this.#uso = arquivoDeUso(arquivoDeGasto);
		this.#caixa = new Caixa({ arquivo: arquivoDeGasto, tetos: config.tetos, agora, registrar });
	}

	async entender(p: PedidoDeFala, sinal?: AbortSignal): Promise<Ordem[]> {
		const dados = dadosDaFala(p);
		let r = await this.#perguntar<{ complexa?: boolean; ordens: Ordem[] }>({ papel: "triagem", sistema: SISTEMA_TRIAGEM, esquema: ESQUEMA_TRIAGEM, dados, assunto: p.frase }, sinal);
		if (r.complexa) r = await this.#perguntar({ papel: "estrategista", sistema: SISTEMA_ORDENS, esquema: ESQUEMA_ORDENS, dados, assunto: p.frase }, sinal);
		return conferirOrdens(r.ordens, p.frase, this.#jogo);
	}

	async mandar(p: PedidoAoChefe, sinal?: AbortSignal): Promise<OrdemAoChefe[]> {
		const r = await this.#perguntar<{ ordens: OrdemAoChefe[] }>({ papel: "triagem", sistema: SISTEMA_CHEFE, esquema: ESQUEMA_CHEFE, dados: dadosDoChefe(p), assunto: p.frase }, sinal);
		return conferirChefe(r.ordens, p.golems.map((g) => g.nome), p.frase, this.#jogo);
	}

	async conduzir(q: QuadroDaEquipe, sinal?: AbortSignal): Promise<Ronda> {
		const { hora, tetos } = this.#caixa.gasto();
		// O resto da hora é para o que os donos disserem.
		if (hora > tetos.hora * PARTE_DA_RONDA) throw new SemIA("teto", "guardo o que resta desta hora para os donos");
		const r = await this.#perguntar<Ronda>({ papel: "estrategista", sistema: SISTEMA_RONDA, esquema: ESQUEMA_RONDA, dados: dadosDaRonda(q), vidaPropria: true, assunto: `ronda (${q.motivo})` }, sinal);
		return conferirRonda(r, q, this.#jogo);
	}

	async rever(p: PedidoDeRevisao, sinal?: AbortSignal): Promise<Ajustes> {
		const r = await this.#perguntar<Ajustes>({ papel: "estrategista", sistema: SISTEMA_REVISAO, esquema: ESQUEMA_AJUSTES, dados: dadosDaRevisao(p), vidaPropria: true, assunto: `revisão (${p.motivo})` }, sinal);
		return conferirAjustes(r, p, this.#jogo);
	}

	/** Para os testes: olha o diário de uma vila e aponta o que parece erro. Sai do modelo da triagem. */
	async vigiar(p: PedidoDeVigia, sinal?: AbortSignal): Promise<{ erros: Apontamento[]; notas: string }> {
		const r = await this.#perguntar<{ erros: Apontamento[]; notas: string }>({ papel: "triagem", sistema: SISTEMA_VIGIA, esquema: ESQUEMA_VIGIA, dados: JSON.stringify(p), vidaPropria: true, assunto: `vigia: ${p.vila}`, maximo: MAXIMO_DO_VIGIA }, sinal);
		return { erros: comProva(r.erros, tudoDe(p)).slice(0, 6).map((e) => ({ ...e, golem: e.golem.replace(/[[\]]/g, "") })), notas: r.notas.slice(0, 700) };
	}

	/** Confere os apontamentos com um modelo mais cuidadoso, o do estrategista. Os que ele mesmo achou vêm no fim. */
	async conferirVigia(p: PedidoDeFiscal, apontamentos: readonly Apontamento[], sinal?: AbortSignal): Promise<Conferido[]> {
		const lista = apontamentos.map(({ conhecido: _, ...a }) => a);
		const r = await this.#perguntar<{ conferidos: Pick<Conferido, "procede" | "chave" | "causa" | "regra">[]; faltou: Omit<Conferido, "procede">[] }>(
			{ papel: "estrategista", sistema: SISTEMA_FISCAL, esquema: ESQUEMA_FISCAL, dados: JSON.stringify({ ...p, apontamentos: lista }), vidaPropria: true, assunto: `fiscal: ${p.vila}`, maximo: MAXIMO_DO_VIGIA }, sinal);
		return [
			...lista.flatMap((a, i) => (r.conferidos[i] ? [comTrecho({ ...a, ...r.conferidos[i] }, trechoDe(a, p, p.auditoria?.[i]))] : [])),
			...comProva(r.faltou, tudoDe(p)).slice(0, 3).map((f) => comTrecho({ ...f, procede: true }, trechoDe(f, p))),
		];
	}

	async socorrer(p: PedidoDeSocorro, sinal?: AbortSignal): Promise<Socorro> {
		const r = await this.#perguntar<Socorro>({ papel: "estrategista", sistema: SISTEMA_SOCORRO, esquema: ESQUEMA_SOCORRO, dados: dadosDoSocorro(p), vidaPropria: true, assunto: `socorro: ${p.problema}` }, sinal);
		return conferirSocorro(r, p, this.#jogo);
	}

	/**
	 * Cada chamada é independente e leva a planta anterior: assim nenhum bloco de pensamento precisa voltar.
	 * Depois que há uma planta que serve, nada mais faz o pedido falhar.
	 */
	async projetar(p: PedidoDeProjeto, sinal?: AbortSignal): Promise<Planta> {
		const relogio = AbortSignal.timeout(this.#config.prazos.arquiteto * 2000);
		const ate = sinal ? AbortSignal.any([sinal, relogio]) : relogio;
		const desenhista = { papel: "arquiteto", sistema: SISTEMA_ARQUITETO, assunto: p.frase } as const;
		let planta: Planta;
		let projeto: Projeto | undefined;
		let problemas: string[] = [];
		for (let i = 0; ; i++) {
			const texto = i === 0 ? dadosDoProjeto(p) : dadosDaCorrecao(p, planta!, problemas);
			const dados = p.atual && "pronta" in p.atual && this.#config.servico?.imagens !== false ? [...this.#imagens(p.atual.pronta), { type: "text" as const, text: texto }] : texto;
			planta = await this.#perguntar<Planta>({ ...desenhista, esquema: ESQUEMA_PLANTA, dados, serve: ePlanta }, ate);
			({ projeto, problemas } = this.#conferirPlanta(planta, p));
			if (projeto) break;
			this.#registrar(`IA (arquiteto): a planta tem ${problemas.length} ${problemas.length === 1 ? "problema" : "problemas"}: ${problemas.slice(0, 3).join("; ")}`);
			if (i === MAX_CORRECOES) throw new SemIA("resposta-invalida", "a planta continuou com problemas");
		}
		if (this.#config.servico?.imagens === false) return planta;
		try {
			const imagens = this.#imagens(projeto);
			const visita = await this.#perguntar<{ boa: boolean; planta?: Planta }>({
				...desenhista, esquema: esquemaDaVisita(ESQUEMA_PLANTA), dados: [...imagens, { type: "text", text: dadosDaVisita(p, planta) }], serve: eVisita,
			}, ate);
			if (visita.boa || !visita.planta) return planta;
			const nova = this.#conferirPlanta(visita.planta, p);
			if (nova.projeto) return visita.planta;
			this.#registrar(`IA (arquiteto): a versão revista não serve (${nova.problemas[0]}); fica a anterior`);
		} catch (erro) {
			if (sinal?.aborted) throw erro;
			this.#registrar(`IA (arquiteto): sem a revisão das imagens (${(erro as Error).message}); fica a planta que já servia`);
		}
		return planta;
	}

	#imagens(projeto: Projeto): Anthropic.ContentBlockParam[] {
		return VISTAS.flatMap(([vista, titulo]): Anthropic.ContentBlockParam[] => [
			{ type: "text", text: titulo },
			{ type: "image", source: { type: "base64", media_type: "image/png", data: this.#oficina.paraPng(this.#oficina.desenhar(projeto, vista)).toString("base64") } },
		]);
	}

	#conferirPlanta(planta: Planta, { frase, atual, livre }: PedidoDeProjeto): { projeto?: Projeto; problemas: string[] } {
		const base = atual && "pronta" in atual ? atual.pronta : undefined;
		try {
			const projeto = this.#oficina.gerar(planta, { ...(base ? { base } : {}), ...(livre ? { livre } : {}) });
			// Do que já estava na obra a pessoa gostou: só se confere o que mudou.
			const havia = new Set(base?.blocos.map((b) => b.estado));
			const problemas = [
				...(base && this.#oficina.problemasNovos ? this.#oficina.problemasNovos(projeto, base) : this.#oficina.validar(projeto)),
				...blocosProibidos(base ? { ...projeto, blocos: projeto.blocos.filter((b) => !havia.has(b.estado)) } : projeto, frase, this.#jogo),
			];
			return problemas.length > 0 ? { problemas } : { projeto, problemas };
		} catch (erro) {
			return { problemas: [(erro as Error).message] };
		}
	}

	gasto(): Gasto {
		return this.#caixa.gasto();
	}

	async #perguntar<T>({ papel, sistema, esquema, dados, vidaPropria = false, assunto, maximo, serve = (v) => segue(esquema, v) }: Pergunta, sinal?: AbortSignal): Promise<T> {
		if (!this.#config.ligada) throw new SemIA("desligada");
		if (sinal?.aborted) throw new SemIA("prazo", "cancelada");
		if (this.#agora() < this.#esperarAte) throw new SemIA("fora-do-ar", "esperando para tentar de novo");

		const modelo = this.#config.modelos[papel];
		const preco = this.#config.servico?.preco;
		const corpo = {
			model: modelo,
			max_tokens: maximo ?? maximoDeSaida(papel, this.#config.esforco[papel]),
			// As revisões vêm a cada 10 minutos: o cache de 5 minutos venceria antes.
			system: [{ type: "text", text: sistema, cache_control: { type: "ephemeral", ttl: "1h" } }],
			messages: [{ role: "user", content: dados }],
			output_config: { effort: this.#config.esforco[papel], format: { type: "json_schema", schema: esquema } },
		} satisfies Anthropic.MessageCreateParamsNonStreaming;
		const reservar = () => this.#caixa.reservar(piorCaso(modelo, corpo, corpo.max_tokens, preco), vidaPropria);
		let acertar = reservar();

		const comeco = performance.now();
		const contar = (fim: string) => this.#registrar(`IA (${papel}): ${fim}, ${((performance.now() - comeco) / 1000).toFixed(1)} s`);
		let resposta: Anthropic.Message;
		let valor = 0;
		const anotar = (fim: string, dito = "") => {
			const u = resposta?.usage;
			const cache = u?.cache_read_input_tokens ?? 0;
			anotarUso(this.#uso, {
				quando: Date.now(), papel, modelo, ms: Math.round(performance.now() - comeco), entrada: (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + cache, cache,
				saida: u?.output_tokens ?? 0, pensou: u?.output_tokens_details?.thinking_tokens ?? 0, valor, fim, pergunta: assunto.slice(0, 300), resposta: dito.slice(0, 600),
			});
		};
		try {
			resposta = await this.#chamar(papel, corpo, this.#config.prazos[papel] * 1000, (valor) => acertar(valor), () => { acertar = reservar(); }, sinal);
		} catch (erro) {
			const s = erro as SemIA;
			contar(`${s.motivo} (${s.message})`);
			anotar(`${s.motivo}: ${s.message}`);
			throw s;
		}
		// Sem a conta de tokens, fica valendo o pior caso reservado.
		if (Number.isFinite(resposta?.usage?.input_tokens) && Number.isFinite(resposta.usage.output_tokens)) {
			valor = custo(modelo, resposta.usage, preco);
			acertar(valor);
			contar(`US$ ${valor.toFixed(4)}`);
		}
		try {
			const lido = ler<T>(resposta, serve);
			anotar("ok", JSON.stringify(lido));
			return lido;
		} catch (erro) {
			anotar(`${(erro as SemIA).motivo}: ${(erro as SemIA).message}`, resposta?.content?.findLast((b) => b.type === "text")?.text);
			throw erro;
		}
	}

	/**
	 * Uma chamada à API. Só rejeita com `SemIA`; quando a API não cobrou, desfaz a reserva. O SDK tenta de
	 * novo sozinho: se a tentativa anterior pode ter sido cobrada, `reservarOutra` separa dinheiro para a nova.
	 */
	async #chamar(papel: Papel, corpo: Anthropic.MessageCreateParamsNonStreaming, prazo: number, acertar: Acertar, reservarOutra: () => void, sinal?: AbortSignal): Promise<Anthropic.Message> {
		const relogio = AbortSignal.timeout(prazo);
		/** Última resposta HTTP. Vazia enquanto uma tentativa está no ar. */
		let ultima: Response | undefined;
		/** A tentativa saiu e não teve resposta: a API pode ter recebido e cobrado. */
		let perdida = false;
		let semTeto: SemIA | undefined;
		try {
			// Criado aqui porque uma credencial malfeita pode falhar já na criação.
			this.#cliente ??= new Anthropic({ ...this.#ligacao(), maxRetries: 1, logLevel: "off" });
			const opcoes: Anthropic.RequestOptions = {
				signal: sinal ? AbortSignal.any([relogio, sinal]) : relogio,
				// Quem corta é o relógio acima, que vale para as duas tentativas somadas.
				timeout: prazo * 2,
				middleware: [async (pedido, seguir) => {
					if (perdida) {
						try {
							reservarOutra();
						} catch (erro) {
							throw semTeto = erro as SemIA;
						}
					}
					ultima = undefined;
					perdida = true;
					try {
						ultima = await seguir(pedido);
						perdida = !ultima.ok ? false : perdida;
						return ultima;
					} catch (erro) {
						perdida = !semLigacao(erro);
						throw erro;
					}
				}],
			};
			// Um desenho leva minutos: sem o fluxo, uma conexão tanto tempo calada cairia no caminho.
			const resposta = await (papel === "arquiteto" && !this.#config.servico && !this.#config.plano ? this.#cliente.messages.stream(corpo, opcoes).finalMessage() : this.#cliente.messages.create(corpo, opcoes));
			this.#falhas = 0;
			return resposta;
		} catch (erro) {
			const cancelada = sinal?.aborted === true;
			const recusou = ultima !== undefined && !ultima.ok;
			// Cortada no meio, a API pode cobrar mesmo assim: fica valendo o pior caso.
			if (!perdida) acertar(0);
			if (semTeto) throw semTeto;
			if (cancelada) throw new SemIA("prazo", "cancelada");
			const s = recusou && relogio.aborted ? new SemIA("fora-do-ar", `a API respondeu ${ultima!.status}`) : relogio.aborted ? new SemIA("prazo", `passou de ${prazo / 1000} s`)
				: ultima?.ok && !(erro instanceof SyntaxError) ? new SemIA("fora-do-ar", "a resposta foi cortada no meio") : traduzir(erro);
			// Desenho demorado não quer dizer API fora do ar: as frases dos donos não podem esperar por causa dele.
			if (papel !== "arquiteto" || s.motivo !== "prazo") this.#anotarFalha(s, ultima);
			throw s;
		}
	}

	#ligacao(): { baseURL?: string; apiKey?: string; fetch?: typeof fetch } {
		const { servico, plano } = this.#config;
		// A chave é só para o SDK não reclamar: quem tem o login é o Claude Code.
		if (plano) return { apiKey: "plano", fetch: fetchDoPlano(this.#programa) };
		if (!servico) return this.#baseURL ? { baseURL: this.#baseURL } : {};
		const chave = lerChave(servico);
		return { baseURL: servico.endereco, apiKey: chave, fetch: fetchCompativel(servico, chave) };
	}

	#anotarFalha(s: SemIA, ultima: Response | undefined): void {
		// Um cliente novo na próxima vez percebe uma credencial criada com o programa aberto.
		if (s.motivo === "sem-acesso") this.#cliente = undefined;
		if (s.motivo !== "fora-do-ar" && s.motivo !== "prazo") {
			this.#falhas = 0;
			return;
		}
		this.#falhas++;
		const crescente = this.#falhas < 2 ? 0 : Math.min(MAIOR_ESPERA, PRIMEIRA_ESPERA * 2 ** (this.#falhas - 2));
		const pedida = Number(ultima?.headers.get("retry-after") ?? 0) * 1000;
		this.#esperarAte = this.#agora() + Math.max(crescente, Number.isFinite(pedida) ? pedida : 0);
	}
}

/**
 * O detalhe vai para o registro. Mensagens de erros que não vêm da API ficam de fora:
 * a de um cabeçalho inválido, por exemplo, traz a chave inteira.
 */
const NEM_LIGOU = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
/** A conexão nem abriu: o pedido não saiu daqui. */
function semLigacao(erro: unknown): boolean {
	for (let e = erro as { code?: string; cause?: unknown; errors?: unknown[] } | undefined; e; e = (e.cause ?? e.errors?.[0]) as typeof e) {
		if (e.code && NEM_LIGOU.has(e.code)) return true;
	}
	return false;
}

function traduzir(erro: unknown): SemIA {
	if (erro instanceof Anthropic.APIConnectionError) return new SemIA("fora-do-ar", "sem conexão com a API");
	if (erro instanceof Anthropic.APIError && erro.status !== undefined) {
		const detalhe = `a API respondeu ${erro.status}${erro.type ? ` ${erro.type}` : ""}`;
		// 402 é falta de crédito; 404, modelo que a conta não pode usar.
		if ([401, 402, 403, 404].includes(erro.status)) return new SemIA("sem-acesso", detalhe);
		if ([408, 409, 429].includes(erro.status) || erro.status >= 500) return new SemIA("fora-do-ar", erro.apiMessage ? `${detalhe}: ${erro.apiMessage.slice(0, 160)}` : detalhe);
		return new SemIA("resposta-invalida", `${detalhe}: ${erro.apiMessage?.slice(0, 200) ?? ""}`);
	}
	if (erro instanceof SyntaxError) return new SemIA("resposta-invalida", "a resposta não é JSON");
	return new SemIA("sem-acesso", "credencial ausente ou inválida");
}

const eObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Só a forma geral: o que há em cada elemento `gerar` confere, com um motivo que a IA entende. */
const ePlanta = (v: unknown): boolean => eObjeto(v) && typeof v.nome === "string" && typeof v.estilo === "string" && typeof v.paleta === "object" && v.paleta !== null && Array.isArray(v.elementos);
const eVisita = (v: unknown): boolean => eObjeto(v) && typeof v.boa === "boolean" && (v.planta === undefined || ePlanta(v.planta));

function ler<T>(resposta: Anthropic.Message, serve: (v: unknown) => boolean): T {
	if (resposta?.stop_reason === "refusal") throw new SemIA("recusada", resposta.stop_details?.category ?? "");
	if (resposta?.stop_reason !== "end_turn") throw new SemIA("resposta-invalida", `parou por ${resposta?.stop_reason}`);
	const texto = resposta.content?.findLast((b) => b.type === "text")?.text ?? "";
	let valor: unknown;
	try {
		valor = JSON.parse(texto);
	} catch {
		throw new SemIA("resposta-invalida", "a resposta não é JSON");
	}
	if (!serve(valor)) throw new SemIA("resposta-invalida", "fora do formato combinado");
	return valor as T;
}
