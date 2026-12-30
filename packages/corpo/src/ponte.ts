import { readFile } from "node:fs/promises";

/**
 * Cliente HTTP da ponte do MCPFabric.
 *
 * O endereço e o token vêm sempre do arquivo de configuração da instância do Golem, nunca da
 * descoberta automática (~/.mcpfabric): ela aponta para o jogo aberto por último, que pode ser o
 * do dono.
 */
export class Ponte {
	readonly #url: string;
	readonly #token: string;
	readonly #prazoMs: number;

	constructor(url: string, token: string, prazoMs = 10_000) {
		this.#url = url;
		this.#token = token;
		this.#prazoMs = prazoMs;
	}

	/** Lê `config/mcpfabric.config.json` da instância do Golem. */
	static async daConfiguracao(arquivo: string): Promise<Ponte> {
		const c = JSON.parse(await readFile(arquivo, "utf8")) as { port?: unknown; token?: unknown };
		if (typeof c.port !== "number" || typeof c.token !== "string" || !c.token) {
			throw new Error(`${arquivo} não tem "port" e "token"; abra a instância do Golem uma vez para o mod criá-los`);
		}
		return new Ponte(`http://127.0.0.1:${c.port}`, c.token);
	}

	async chamar<T = unknown>(metodo: string, parametros: Record<string, unknown> = {}): Promise<T> {
		let resposta: Response;
		try {
			resposta = await fetch(`${this.#url}/rpc`, {
				method: "POST",
				headers: { "content-type": "application/json", authorization: `Bearer ${this.#token}` },
				body: JSON.stringify({ method: metodo, params: parametros }),
				signal: AbortSignal.timeout(this.#prazoMs),
			});
		} catch (causa) {
			throw new ErroDaPonte("inacessivel", `a ponte em ${this.#url} não respondeu a ${metodo}`, { cause: causa });
		}
		const corpo = (await resposta.json().catch(() => undefined)) as
			| { ok: true; result: T }
			| { ok: false; error?: { code?: string; message?: string } }
			| undefined;
		if (corpo?.ok) return corpo.result;
		throw new ErroDaPonte(corpo?.error?.code ?? `http_${resposta.status}`, corpo?.error?.message ?? `falha em ${metodo}`);
	}

	/**
	 * Confere se do outro lado está mesmo o Golem e se ele não tem poderes que não deveria ter.
	 * Se a porta configurada estiver ocupada, o mod usa outra; sem isto, falaríamos com o jogo errado.
	 */
	async conferir(golem: string): Promise<void> {
		const { groups } = await this.chamar<{ groups: Record<string, boolean> }>("info.capabilities");
		const proibidos = ["world_write", "command", "players_admin", "ui", "supervised", "devtools"].filter((g) => groups[g]);
		if (proibidos.length > 0) throw new Error(`a instância tem recursos proibidos ligados: ${proibidos.join(", ")}`);
		const sessao = await this.chamar<{ player: string; kind: string }>("session.info");
		if (sessao.player !== golem) throw new Error(`a ponte é do jogador ${sessao.player}, não de ${golem}`);
		if (sessao.kind !== "multiplayer") throw new Error("o Golem precisa estar em um servidor");
	}

	/** Eventos novos desde `desde`, do mais antigo para o mais novo. */
	async eventos(desde: number, tipos: string[]): Promise<{ eventos: Evento[]; ultimo: number }> {
		const r = await this.chamar<{ events: Evento[]; lastId: number }>("events.getRecent", {
			sinceId: desde,
			types: tipos,
			limit: 200,
		});
		return { eventos: r.events.filter((e) => e.id > desde).sort((a, b) => a.id - b.id), ultimo: r.lastId };
	}
}

export interface Evento {
	id: number;
	type: string;
	data: Record<string, unknown>;
}

export class ErroDaPonte extends Error {
	readonly codigo: string;
	constructor(codigo: string, mensagem: string, opcoes?: ErrorOptions) {
		super(mensagem, opcoes);
		this.name = "ErroDaPonte";
		this.codigo = codigo;
	}
}
