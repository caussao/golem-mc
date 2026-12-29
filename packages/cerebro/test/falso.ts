/** Um servidor local que imita `/v1/messages`, para testar sem rede e sem gastar. */
import { mkdtempSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { CerebroClaude, type ConfigIA, lerConfigIA, type OpcoesDoCerebro, type PedidoDeFala, type PedidoDeRevisao, type Situacao } from "../src/index.ts";

export const pasta = () => mkdtempSync(join(tmpdir(), "golem-cerebro-"));

for (const v of Object.keys(process.env)) if (v.startsWith("ANTHROPIC_")) delete process.env[v];
export const CHAVE = "chave-de-mentira";
process.env.ANTHROPIC_API_KEY = CHAVE;
/** Sem isto, o SDK acharia um login de verdade no computador de quem roda os testes. */
process.env.ANTHROPIC_CONFIG_DIR = pasta();

export interface Pedido {
	cabecalhos: IncomingHttpHeaders;
	corpo: {
		model: string; max_tokens: number;
		system: { text: string; cache_control?: unknown }[];
		messages: { role: string; content: string }[];
		stream?: boolean;
		output_config: { effort: string; format: { type: string; schema: Record<string, unknown> } };
	};
}
type Uso = { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
export type Resposta = (r: ServerResponse) => void;

export const USO: Uso = { input_tokens: 1000, output_tokens: 200 };
const json = (r: ServerResponse, status: number, corpo: unknown, cabecalhos: Record<string, string> = {}) =>
	r.writeHead(status, { "content-type": "application/json", ...cabecalhos }).end(JSON.stringify(corpo));
export const mensagem = (texto: string, stop_reason = "end_turn", usage: Uso = USO): Resposta => (r) => json(r, 200, {
	id: "msg_1", type: "message", role: "assistant", model: "x", stop_reason, stop_sequence: null, usage,
	content: [{ type: "thinking", thinking: "", signature: "x" }, ...(texto ? [{ type: "text", text: texto }] : [])],
});
export const certo = (valor: unknown, usage?: Uso) => mensagem(JSON.stringify(valor), "end_turn", usage);
/** A resposta em pedaços, como a API manda com `stream`. `corta`: a conexão cai no meio. */
export const fluxo = (valor: unknown, { stop_reason = "end_turn", usage = USO, corta = false } = {}): Resposta => (r) => {
	const enviar = (type: string, corpo: object) => r.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...corpo })}\n\n`);
	r.writeHead(200, { "content-type": "text/event-stream" });
	enviar("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
	enviar("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
	enviar("content_block_stop", { index: 0 });
	if (corta) return void setTimeout(() => r.socket?.destroy(), 30);
	enviar("content_block_start", { index: 1, content_block: { type: "text", text: "" } });
	const texto = JSON.stringify(valor);
	for (let i = 0; i < texto.length; i += 50) enviar("content_block_delta", { index: 1, delta: { type: "text_delta", text: texto.slice(i, i + 50) } });
	enviar("content_block_stop", { index: 1 });
	enviar("message_delta", { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
	enviar("message_stop", {});
	r.end();
};
export const erro = (status: number, type: string, cabecalhos?: Record<string, string>): Resposta => (r) =>
	json(r, status, { type: "error", error: { type, message: "não deu" } }, cabecalhos);
/** Nunca responde. */
export const mudo: Resposta = () => {};
export const derruba: Resposta = (r) => { r.socket?.destroy(); };

/** Responde na ordem dada; a última resposta se repete. */
export async function servidor(t: TestContext, ...respostas: Resposta[]) {
	const pedidos: Pedido[] = [];
	const s = createServer((req, res) => {
		let corpo = "";
		req.on("data", (d) => { corpo += d; }).on("end", () => {
			pedidos.push({ cabecalhos: req.headers, corpo: JSON.parse(corpo) });
			respostas[Math.min(pedidos.length, respostas.length) - 1]!(res);
		});
	});
	await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
	t.after(() => { s.closeAllConnections(); s.close(); });
	return { baseURL: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, pedidos };
}

const ITENS = new Set(["iron_ingot", "iron_pickaxe", "cobblestone", "oak_log", "torch", "tnt", "flint_and_steel", "cooked_beef"]);
export const jogo = { conhece: (i: string) => ITENS.has(i) };

export const criar = (baseURL: string, resto: Partial<Omit<OpcoesDoCerebro, "config">> & { config?: Partial<ConfigIA> } = {}) =>
	new CerebroClaude({ jogo, arquivoDeGasto: join(pasta(), "gasto.json"), baseURL, ...resto, config: { ...lerConfigIA(undefined), ...resto.config } });

export const situacao: Situacao = {
	modo: "autonomo", atividade: "minerando", vida: 20, fome: 18, dimensao: "overworld", posicao: { x: 1, y: 64, z: 2 },
	inventario: { cobblestone: 12 }, fila: [], lugares: ["base a 20 blocos"], preferencias: [],
};
export const fala = (frase: string): PedidoDeFala => ({ de: "Ana", frase, situacao });
export const revisao: PedidoDeRevisao = {
	motivo: "periodica", situacao, necessidades: [{ nome: "comida", nota: 45 }, { nome: "ferro", nota: 28 }], metas: {}, recentes: ["pegou 12 pedras"], licoes: [],
};
