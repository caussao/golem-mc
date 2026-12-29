import { readFileSync } from "node:fs";
import type { Servico } from "./config.ts";

/** A chave fica em um arquivo só dela, fora do projeto. Lida a cada cliente novo: trocar a chave não exige reabrir. */
export function lerChave(servico: Servico): string {
	const chave = readFileSync(servico.arquivoDaChave, "utf8").trim();
	if (!chave) throw new Error("arquivo da chave vazio");
	return chave;
}

interface Pedido {
	model: string;
	max_tokens: number;
	system: { text: string }[];
	messages: { role: string; content: string | Parte[] }[];
	output_config: { format: { schema: unknown } };
}
type Parte = { type: "text"; text: string } | { type: "image"; source: { media_type: string; data: string } };
interface Resposta {
	id?: string;
	choices?: { finish_reason?: string; message?: { content?: string | null } }[];
	usage?: { prompt_tokens?: number; completion_tokens?: number };
}

const PAROU: Readonly<Record<string, string>> = { stop: "end_turn", length: "max_tokens", content_filter: "refusal" };

/**
 * Um `fetch` que leva o pedido a um serviço no formato `/chat/completions` (DeepSeek e outros) e traz a resposta
 * no formato da Claude. Assim os tetos, os prazos e as novas tentativas são os mesmos para qualquer serviço.
 */
export function fetchCompativel(servico: Servico, chave: string): typeof fetch {
	return async (_, opcoes) => {
		const p = JSON.parse(opcoes?.body as string) as Pedido;
		// Nem todo serviço obriga a resposta a seguir um esquema: ele vai escrito no texto, e quem confere é `CerebroClaude`.
		const sistema = `${p.system.map((s) => s.text).join("\n\n")}\n\nResponda só com um objeto JSON, sem mais nada, que siga este JSON Schema:\n${JSON.stringify(p.output_config.format.schema)}`;
		const r = await fetch(`${servico.endereco}/chat/completions`, {
			method: "POST",
			// Cabeçalhos feitos do zero: nada da conta da Claude pode ir para outro serviço.
			headers: { "content-type": "application/json", authorization: `Bearer ${chave}` },
			body: JSON.stringify({
				model: p.model, max_tokens: p.max_tokens, response_format: { type: "json_object" },
				messages: [{ role: "system", content: sistema }, ...p.messages.map((m) => ({ role: m.role, content: conteudo(m.content) }))],
			}),
			redirect: "error",
			...(opcoes?.signal ? { signal: opcoes.signal } : {}),
		});
		const texto = await r.text();
		const cabecalhos = new Headers({ "content-type": "application/json" });
		const espera = r.headers.get("retry-after");
		if (espera !== null) cabecalhos.set("retry-after", espera);
		return new Response(r.ok ? resposta(texto, p.model) : falha(texto), { status: r.status, headers: cabecalhos });
	};
}

const conteudo = (c: string | Parte[]) => typeof c === "string" ? c : c.map((x) => x.type === "text" ? { type: "text", text: x.text }
	: { type: "image_url", image_url: { url: `data:${x.source.media_type};base64,${x.source.data}` } });

function resposta(texto: string, modelo: string): string {
	let r: Resposta;
	try {
		r = JSON.parse(texto);
	} catch {
		return texto;
	}
	const escolha = r.choices?.[0];
	const parou = escolha?.finish_reason ?? "";
	return JSON.stringify({
		id: r.id ?? "", type: "message", role: "assistant", model: modelo, stop_sequence: null, stop_reason: PAROU[parou] ?? parou,
		content: [{ type: "text", text: semCerca(escolha?.message?.content ?? "") }],
		// Sem a conta de tokens, `CerebroClaude` deixa valendo o pior caso.
		usage: { input_tokens: r.usage?.prompt_tokens, output_tokens: r.usage?.completion_tokens },
	});
}

/** Alguns modelos põem o JSON em um bloco de código. */
const semCerca = (t: string) => /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(t)?.[1] ?? t;

function falha(texto: string): string {
	let e: { code?: unknown; type?: unknown; message?: unknown } = {};
	try {
		e = JSON.parse(texto).error ?? {};
	} catch { /* Página de erro de um servidor no caminho. */ }
	return JSON.stringify({ type: "error", error: { type: String(e.code ?? e.type ?? "api_error"), message: String(e.message ?? "") } });
}
