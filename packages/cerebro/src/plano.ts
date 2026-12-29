import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** O Claude Code instalado neste computador, com o login de quem roda o Golem. */
export const PROGRAMA = "claude";

interface Pedido {
	model: string;
	max_tokens: number;
	system: { text: string }[];
	messages: { role: string; content: unknown }[];
	output_config: { effort: string; format: { schema: unknown } };
}
interface Fim {
	type: string;
	subtype?: string;
	is_error?: boolean;
	api_error_status?: number | null;
	stop_reason?: string | null;
	result?: string;
	structured_output?: unknown;
	usage?: object;
}

/** Sem as chaves da API, que passariam na frente do plano, e sem o que sobra de um Claude Code que abriu este programa. */
export function ambienteDoPlano(ambiente: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const FICA = new Set(["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_GIT_BASH_PATH"]);
	return Object.fromEntries(Object.entries(ambiente).filter(([v]) => FICA.has(v) || !/^(ANTHROPIC|CLAUDE)/.test(v)));
}

/**
 * Um `fetch` que faz a pergunta ao Claude Code (`claude -p`) e devolve a resposta no formato da API. O consumo sai
 * do plano. Vai sem ferramentas, sem MCP e sem as configurações da pessoa: ele só lê o texto e responde.
 */
export function fetchDoPlano(programa: readonly string[] = [PROGRAMA]): typeof fetch {
	// Uma pasta vazia: nenhum CLAUDE.md de projeto entra na conversa.
	const pasta = join(tmpdir(), "golem-ia");
	return async (_, opcoes) => {
		const p = JSON.parse(opcoes?.body as string) as Pedido;
		mkdirSync(join(pasta, "vazia"), { recursive: true });
		// Em arquivo porque a linha de comando do Windows tem tamanho máximo.
		const sistema = p.system.map((s) => s.text).join("\n\n");
		const arquivo = join(pasta, `${createHash("sha256").update(sistema).digest("hex").slice(0, 16)}.txt`);
		if (!existsSync(arquivo)) writeFileSync(arquivo, sistema);
		const argumentos = [
			"-p", "--model", p.model, "--effort", p.output_config.effort, "--system-prompt-file", arquivo, "--json-schema", JSON.stringify(p.output_config.format.schema),
			"--tools", "", "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
			"--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		];
		const entrada = p.messages.map((m) => `${JSON.stringify({ type: "user", message: m })}\n`).join("");
		let saida: string;
		try {
			saida = await rodar([...programa, ...argumentos], entrada, { ...ambienteDoPlano(), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(p.max_tokens) }, join(pasta, "vazia"), opcoes?.signal ?? undefined);
		} catch (erro) {
			if ((erro as NodeJS.ErrnoException).code === "ENOENT") return falha(401, "claude_code_nao_instalado", "");
			throw erro;
		}
		return resposta(saida, p.model);
	};
}

function rodar([programa, ...argumentos]: string[], entrada: string, env: NodeJS.ProcessEnv, cwd: string, signal?: AbortSignal): Promise<string> {
	return new Promise((ok, erro) => {
		const f = spawn(programa!, argumentos, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], ...(signal ? { signal } : {}) });
		let saida = "";
		f.stdout.setEncoding("utf8").on("data", (d: string) => { saida += d; });
		f.once("error", erro);
		f.once("close", () => ok(saida));
		// Se ele fechar antes de ler tudo, quem conta o motivo é a saída.
		f.stdin.on("error", () => {});
		f.stdin.end(entrada);
	});
}

function resposta(saida: string, modelo: string): Response {
	let fim: Fim | undefined;
	for (const linha of saida.split("\n")) {
		if (!linha.startsWith("{")) continue;
		try {
			const l = JSON.parse(linha) as Fim;
			if (l.type === "result") fim = l;
		} catch { /* Linha cortada no meio. */ }
	}
	if (!fim) return falha(500, "sem_resposta", "");
	const semFormato = fim.subtype === "error_max_structured_output_retries";
	if (fim.is_error && !semFormato) {
		const texto = fim.result ?? "";
		const status = fim.api_error_status ?? (/log ?in|authenticat|credential/i.test(texto) ? 401 : /limit/i.test(texto) ? 429 : 500);
		return falha(status, status === 429 ? "limite_do_plano" : status === 401 ? "sem_login" : "erro_do_claude_code", texto);
	}
	const texto = fim.structured_output === undefined ? fim.result ?? "" : JSON.stringify(fim.structured_output);
	return Response.json({
		id: "", type: "message", role: "assistant", model: modelo, stop_sequence: null, usage: fim.usage,
		// Com formato combinado, o Claude Code responde por uma ferramenta: para quem perguntou, a resposta terminou.
		stop_reason: fim.stop_reason === "refusal" || fim.stop_reason === "max_tokens" ? fim.stop_reason : "end_turn", content: [{ type: "text", text: semFormato ? "" : texto }],
	});
}

/** O Claude Code já tentou de novo sozinho: repetir aqui só gastaria o plano. */
const falha = (status: number, type: string, message: string) => Response.json({ type: "error", error: { type, message } }, {
	status, headers: { "x-should-retry": "false", ...(status === 429 ? { "retry-after": "300" } : {}) },
});
