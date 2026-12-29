import Anthropic from "@anthropic-ai/sdk";
import { type Acertar, Caixa } from "./caixa.ts";
import { type Conhecido, conferirAjustes, conferirOrdens } from "./conferir.ts";
import type { ConfigIA, Esforco, Papel } from "./config.ts";
import { type Ajustes, type Cerebro, type Gasto, type Ordem, type PedidoDeFala, type PedidoDeRevisao, SemIA } from "./contrato.ts";
import { ESQUEMA_AJUSTES, ESQUEMA_ORDENS, ESQUEMA_TRIAGEM, segue } from "./esquemas.ts";
import { custo, piorCaso } from "./precos.ts";
import { dadosDaFala, dadosDaRevisao, SISTEMA_ORDENS, SISTEMA_REVISAO, SISTEMA_TRIAGEM } from "./prompts.ts";

/** Inclui o que o modelo pensa antes de responder, por isso a folga. */
const maximoDeSaida = (papel: Papel, esforco: Esforco) => (papel === "triagem" ? 2000 : 4000) * (esforco === "low" ? 1 : 4);
/** Espera depois da segunda falha seguida. Dobra a cada nova falha, até o máximo. */
const PRIMEIRA_ESPERA = 15_000;
const MAIOR_ESPERA = 5 * 60_000;

export interface OpcoesDoCerebro {
	config: ConfigIA;
	jogo: Conhecido;
	arquivoDeGasto: string;
	registrar?: (texto: string) => void;
	/** Outro servidor no lugar da API, para os testes. */
	baseURL?: string;
	agora?: () => number;
}

interface Pergunta {
	papel: Papel;
	sistema: string;
	esquema: Record<string, unknown>;
	dados: string;
	vidaPropria?: boolean;
}

export class CerebroClaude implements Cerebro {
	readonly #config: ConfigIA;
	readonly #jogo: Conhecido;
	readonly #caixa: Caixa;
	readonly #registrar: (texto: string) => void;
	readonly #baseURL: string | undefined;
	readonly #agora: () => number;
	#cliente: Anthropic | undefined;
	#falhas = 0;
	#esperarAte = 0;

	constructor({ config, jogo, arquivoDeGasto, registrar = () => {}, baseURL, agora = Date.now }: OpcoesDoCerebro) {
		this.#config = config;
		this.#jogo = jogo;
		this.#registrar = registrar;
		this.#baseURL = baseURL;
		this.#agora = agora;
		this.#caixa = new Caixa({ arquivo: arquivoDeGasto, tetos: config.tetos, agora, registrar });
	}

	async entender(p: PedidoDeFala, sinal?: AbortSignal): Promise<Ordem[]> {
		const dados = dadosDaFala(p);
		let r = await this.#perguntar<{ complexa?: boolean; ordens: Ordem[] }>({ papel: "triagem", sistema: SISTEMA_TRIAGEM, esquema: ESQUEMA_TRIAGEM, dados }, sinal);
		if (r.complexa) r = await this.#perguntar({ papel: "estrategista", sistema: SISTEMA_ORDENS, esquema: ESQUEMA_ORDENS, dados }, sinal);
		return conferirOrdens(r.ordens, p.frase, this.#jogo);
	}

	async rever(p: PedidoDeRevisao, sinal?: AbortSignal): Promise<Ajustes> {
		const r = await this.#perguntar<Ajustes>({ papel: "estrategista", sistema: SISTEMA_REVISAO, esquema: ESQUEMA_AJUSTES, dados: dadosDaRevisao(p), vidaPropria: true }, sinal);
		return conferirAjustes(r, p, this.#jogo);
	}

	gasto(): Gasto {
		return this.#caixa.gasto();
	}

	async #perguntar<T>({ papel, sistema, esquema, dados, vidaPropria = false }: Pergunta, sinal?: AbortSignal): Promise<T> {
		if (!this.#config.ligada) throw new SemIA("desligada");
		if (sinal?.aborted) throw new SemIA("prazo", "cancelada");
		if (this.#agora() < this.#esperarAte) throw new SemIA("fora-do-ar", "esperando para tentar de novo");

		const modelo = this.#config.modelos[papel];
		const corpo = {
			model: modelo,
			max_tokens: maximoDeSaida(papel, this.#config.esforco[papel]),
			// As revisões vêm a cada 10 minutos: o cache de 5 minutos venceria antes.
			system: [{ type: "text", text: sistema, cache_control: { type: "ephemeral", ttl: "1h" } }],
			messages: [{ role: "user", content: dados }],
			output_config: { effort: this.#config.esforco[papel], format: { type: "json_schema", schema: esquema } },
		} satisfies Anthropic.MessageCreateParamsNonStreaming;
		const reservar = () => this.#caixa.reservar(piorCaso(modelo, corpo, corpo.max_tokens), vidaPropria);
		let acertar = reservar();

		const comeco = performance.now();
		const contar = (fim: string) => this.#registrar(`IA (${papel}): ${fim}, ${((performance.now() - comeco) / 1000).toFixed(1)} s`);
		let resposta: Anthropic.Message;
		try {
			resposta = await this.#chamar(corpo, this.#config.prazos[papel] * 1000, (valor) => acertar(valor), () => { acertar = reservar(); }, sinal);
		} catch (erro) {
			const s = erro as SemIA;
			contar(`${s.motivo} (${s.message})`);
			throw s;
		}
		// Sem a conta de tokens, fica valendo o pior caso reservado.
		if (Number.isFinite(resposta?.usage?.input_tokens) && Number.isFinite(resposta.usage.output_tokens)) {
			const valor = custo(modelo, resposta.usage);
			acertar(valor);
			contar(`US$ ${valor.toFixed(4)}`);
		}
		return ler<T>(resposta, esquema);
	}

	/**
	 * Uma chamada à API. Só rejeita com `SemIA`; quando a API não cobrou, desfaz a reserva. O SDK tenta de
	 * novo sozinho: se a tentativa anterior pode ter sido cobrada, `reservarOutra` separa dinheiro para a nova.
	 */
	async #chamar(corpo: Anthropic.MessageCreateParamsNonStreaming, prazo: number, acertar: Acertar, reservarOutra: () => void, sinal?: AbortSignal): Promise<Anthropic.Message> {
		const relogio = AbortSignal.timeout(prazo);
		/** Última resposta HTTP. Vazia enquanto uma tentativa está no ar. */
		let ultima: Response | undefined;
		/** A tentativa saiu e não teve resposta: a API pode ter recebido e cobrado. */
		let perdida = false;
		let semTeto: SemIA | undefined;
		try {
			// Criado aqui porque uma credencial malfeita pode falhar já na criação.
			this.#cliente ??= new Anthropic({ ...(this.#baseURL ? { baseURL: this.#baseURL } : {}), maxRetries: 1, logLevel: "off" });
			const resposta = await this.#cliente.messages.create(corpo, {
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
			});
			this.#falhas = 0;
			return resposta;
		} catch (erro) {
			const cancelada = sinal?.aborted === true;
			const recusou = ultima !== undefined && !ultima.ok;
			// Cortada no meio, a API pode cobrar mesmo assim: fica valendo o pior caso.
			if (!perdida) acertar(0);
			if (semTeto) throw semTeto;
			if (cancelada) throw new SemIA("prazo", "cancelada");
			const s = recusou && relogio.aborted ? new SemIA("fora-do-ar", `a API respondeu ${ultima!.status}`) : relogio.aborted ? new SemIA("prazo", `passou de ${prazo / 1000} s`) : traduzir(erro);
			this.#anotarFalha(s, ultima);
			throw s;
		}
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
		if ([408, 409, 429].includes(erro.status) || erro.status >= 500) return new SemIA("fora-do-ar", detalhe);
		return new SemIA("resposta-invalida", `${detalhe}: ${erro.apiMessage?.slice(0, 200) ?? ""}`);
	}
	if (erro instanceof SyntaxError) return new SemIA("resposta-invalida", "a resposta não é JSON");
	return new SemIA("sem-acesso", "credencial ausente ou inválida");
}

function ler<T>(resposta: Anthropic.Message, esquema: Record<string, unknown>): T {
	if (resposta?.stop_reason === "refusal") throw new SemIA("recusada", resposta.stop_details?.category ?? "");
	if (resposta?.stop_reason !== "end_turn") throw new SemIA("resposta-invalida", `parou por ${resposta?.stop_reason}`);
	const texto = resposta.content?.findLast((b) => b.type === "text")?.text ?? "";
	let valor: unknown;
	try {
		valor = JSON.parse(texto);
	} catch {
		throw new SemIA("resposta-invalida", "a resposta não é JSON");
	}
	if (!segue(esquema, valor)) throw new SemIA("resposta-invalida", "fora do formato combinado");
	return valor as T;
}
