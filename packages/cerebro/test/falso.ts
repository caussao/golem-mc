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
