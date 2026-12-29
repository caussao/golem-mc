/**
 * Uma API da Claude de mentira, neste PC: responde a `POST /v1/messages` no formato da de verdade,
 * com o que estiver no roteiro. Serve para provar quedas da API e para rodar as provas sem gastar.
 *
 * Ela não entende nada: cada frase recebe a resposta escrita à mão para ela.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Ajustes, Ordem } from "@golem/cerebro";
import { completar, type Planta, plantaDoEstilo } from "@golem/construcao";

export interface Chamada {
	quando: number;
	/** `revisao` é a que ele faz sozinho; as outras vêm da frase de um dono. `visita`: o Arquiteto olhando as imagens. */
	tipo: "triagem" | "ordens" | "revisao" | "projeto" | "visita";
	frase?: string;
	noRoteiro: boolean;
	resposta: number;
}

type Pedido = Record<string, any>;
const CREDENCIAL = "de-mentira";
const NADA_A_MUDAR: Ajustes = { pesos: [], metas: [], motivo: "Nada precisa mudar." };

export class IADeMentira {
	/** Só as que chegaram: com a API desligada, a conexão é recusada e nada aparece aqui. */
	readonly chamadas: Chamada[] = [];
	/** Uma frase marcada com `complexa` passa primeiro pela triagem, como aconteceria com a de verdade. */
	readonly roteiro: Map<string, Ordem[] | { complexa: Ordem[] }>;
	revisao: Ajustes = NADA_A_MUDAR;
	/** O que o Arquiteto desenha. Sem nada aqui, uma cabana pequena no material pedido. */
	planta: Planta | undefined;
	/** Quanto demora para responder. */
	atraso = 300;
	/** Com um número, responde sempre esse erro HTTP. */
	erro: number | undefined;
	#servidor: Server | undefined;
	#porta = 0;

	constructor(roteiro: Record<string, Ordem[] | { complexa: Ordem[] }> = {}) {
		this.roteiro = new Map(Object.entries(roteiro));
	}

	/** Também religa, sempre na mesma porta. */
	async ligar(): Promise<this> {
		if (this.#servidor) return this;
		const s = createServer((req, res) => void this.#atender(req, res).catch(() => res.destroy()));
		await new Promise<void>((ok, falha) => s.once("error", falha).listen(this.#porta, "127.0.0.1", ok));
		this.#porta = (s.address() as AddressInfo).port;
		this.#servidor = s;
		return this;
	}

	/** Corta as conversas no meio e passa a recusar conexões. */
	async desligar(): Promise<void> {
		const s = this.#servidor;
		this.#servidor = undefined;
		if (!s) return;
		s.closeAllConnections();
		await new Promise((ok) => s.close(ok));
	}

	get url(): string { return `http://127.0.0.1:${this.#porta}`; }

	/** Deixa este processo só com a credencial dela: o SDK não encontra nenhuma de verdade para mandar para cá. */
	isolar(): void {
		for (const v of Object.keys(process.env)) if (v.startsWith("ANTHROPIC_")) delete process.env[v];
		process.env.ANTHROPIC_API_KEY = CREDENCIAL;
	}

	async #atender(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const partes: Buffer[] = [];
		for await (const p of req) partes.push(p as Buffer);
		const falhar = (codigo: number, tipo: string, message: string) => json(res, codigo, { type: "error", error: { type: tipo, message }, request_id: "req_mentira" });

		if (req.method !== "POST" || req.url?.split("?")[0] !== "/v1/messages") return falhar(404, "not_found_error", "só existe POST /v1/messages");
		if (req.headers.authorization !== `Bearer ${CREDENCIAL}` && req.headers["x-api-key"] !== CREDENCIAL) return falhar(401, "authentication_error", "a IA de mentira só aceita a credencial dela");
		if (!req.headers["anthropic-version"]) return falhar(400, "invalid_request_error", "falta anthropic-version");
		const pedido = JSON.parse(Buffer.concat(partes).toString("utf8")) as Pedido;
		const campos = pedido.output_config?.format?.schema?.properties;
		if (!pedido.model || !pedido.max_tokens || !Array.isArray(pedido.messages) || !campos) return falhar(400, "invalid_request_error", "pedido incompleto");

		const tipo: Chamada["tipo"] = "pesos" in campos ? "revisao" : "elementos" in campos ? "projeto" : "boa" in campos ? "visita" : "complexa" in campos ? "triagem" : "ordens";
		const dados = lerDados(pedido);
		const frase = tipo === "revisao" ? undefined : dados.frase;
		const combinado = frase === undefined ? undefined : this.roteiro.get(frase) ?? lerConstrucao(frase);
		this.chamadas.push({ quando: Date.now(), tipo, ...(frase === undefined ? {} : { frase }), noRoteiro: !["triagem", "ordens"].includes(tipo) || combinado !== undefined, resposta: this.erro ?? 200 });

		await new Promise((ok) => setTimeout(ok, this.atraso));
		if (this.erro) return falhar(this.erro, this.erro === 529 ? "overloaded_error" : "api_error", "fora do ar de propósito");

		const ordens = Array.isArray(combinado) ? combinado : combinado?.complexa ?? [{ tipo: "responder", texto: "Não entendi." } satisfies Ordem];
		const conteudo = tipo === "revisao" ? this.revisao
			: tipo === "projeto" ? this.planta ?? plantaDoEstilo(completar({ estilo: "cabana", tamanho: "pequena", madeira: dados.pedido?.madeira ?? dados.madeira_da_regiao }))
			: tipo === "visita" ? { boa: true }
			: tipo === "ordens" ? { ordens }
			: combinado && !Array.isArray(combinado) ? { complexa: true, ordens: [] } : { complexa: false, ordens };
		const texto = JSON.stringify(conteudo);
		const mensagem = {
			id: `msg_mentira_${this.chamadas.length}`, type: "message", role: "assistant", model: pedido.model,
			content: [{ type: "text", text: texto, citations: null }], stop_reason: "end_turn", stop_sequence: null,
			usage: { input_tokens: Math.ceil(JSON.stringify(pedido, (nome, v) => (nome === "data" ? "" : v)).length / 4), output_tokens: Math.ceil(texto.length / 4), cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
		};
		if (pedido.stream) fluir(res, mensagem);
		else json(res, 200, mensagem);
	}
}

/** O que o dono disse vai dentro do JSON que o cérebro monta. */
function lerDados(pedido: Pedido): Pedido {
	const conteudo = pedido.messages.at(-1)?.content;
	const texto: string = typeof conteudo === "string" ? conteudo : (conteudo ?? []).map((b: Pedido) => b.text ?? "").join("\n");
	const json = /<dados>\s*([\s\S]*?)\s*<\/dados>/.exec(texto)?.[1] ?? "{}";
	return JSON.parse(json) as Pedido;
}

/** Frase de obra que o código do Golem não leu sozinho. */
function lerConstrucao(frase: string): Ordem[] | undefined {
	const [, obra] = /\b(?:fa[zç]a?|fazer|constr\w+|ergu\w+|quer\w+|levant\w+|mont\w+)\b.*\b(casa|cabana|torre)\b/i.exec(frase) ?? [];
	const estilo = obra?.toLowerCase();
	return estilo === undefined ? undefined : [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido: estilo === "casa" ? {} : { estilo: estilo as "cabana" | "torre" } } }];
}

/** A mesma resposta em pedaços, como a API manda com `stream`. */
function fluir(res: ServerResponse, { content: [bloco], stop_reason, stop_sequence, usage, ...resto }: Pedido): void {
	const enviar = (type: string, corpo: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...corpo })}\n\n`);
	res.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_mentira" });
	enviar("message_start", { message: { ...resto, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
	enviar("content_block_start", { index: 0, content_block: { ...bloco, text: "" } });
	for (let i = 0; i < bloco.text.length; i += 500) enviar("content_block_delta", { index: 0, delta: { type: "text_delta", text: bloco.text.slice(i, i + 500) } });
	enviar("content_block_stop", { index: 0 });
	enviar("message_delta", { delta: { stop_reason, stop_sequence }, usage: { output_tokens: usage.output_tokens } });
	enviar("message_stop", {});
	res.end();
}

function json(res: ServerResponse, codigo: number, corpo: unknown): void {
	res.writeHead(codigo, { "content-type": "application/json", "request-id": "req_mentira" });
	res.end(JSON.stringify(corpo));
}
