import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Peças das portas locais: a do Golem e a do programa de abrir. */
export class Recusa extends Error {
	readonly codigo: number;
	constructor(codigo: number, motivo: string) {
		super(motivo);
		this.codigo = codigo;
	}
}

const resumo = (s: string) => createHash("sha256").update(s).digest();

/** O segredo de quem pode falar com a porta, e como conferir se um pedido o trouxe. */
export function criarToken(): { token: string; conferir(req: IncomingMessage): void } {
	const token = randomBytes(32).toString("base64url");
	const esperado = resumo(`Bearer ${token}`);
	return { token, conferir: (req) => { if (!timingSafeEqual(resumo(req.headers.authorization ?? ""), esperado)) throw new Recusa(401, "token ausente ou errado"); } };
}

/** Qualquer site aberto no navegador consegue mandar pedidos para 127.0.0.1: só passa o que saiu da própria página. */
export function conferirOrigem(req: IncomingMessage, res: ServerResponse, endereco: string): void {
	res.setHeader("cache-control", "no-store");
	res.setHeader("x-content-type-options", "nosniff");
	res.setHeader("referrer-policy", "no-referrer");
	res.setHeader("cross-origin-resource-policy", "same-origin");
	if (`http://${req.headers.host}` !== endereco) throw new Recusa(403, "endereço recusado");
	if (req.headers.origin !== undefined && req.headers.origin !== endereco) throw new Recusa(403, "origem recusada");
}

export interface Pagina { html: string; politica: string }

export function mandarPagina(res: ServerResponse, p: Pagina): void {
	res.setHeader("content-security-policy", p.politica);
	res.setHeader("cross-origin-opener-policy", "same-origin");
	res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(p.html);
}

export async function escutar(servidor: Server, porta: number): Promise<number> {
	const tentar = (p: number) => new Promise<number>((ok, falhou) => {
		servidor.once("error", falhou);
		servidor.listen(p, "127.0.0.1", () => {
			servidor.off("error", falhou);
			ok((servidor.address() as AddressInfo).port);
		});
	});
	try {
		return await tentar(porta);
	} catch (e) {
		// O Windows reserva faixas de portas e responde EACCES nelas.
		if (!["EADDRINUSE", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
		return tentar(0);
	}
}

/** O navegador só roda o script e o estilo que estão no arquivo, reconhecidos pelo resumo de cada um. */
export async function lerPagina(arquivo: string): Promise<Pagina> {
	// O navegador troca CRLF por LF antes de calcular o resumo.
	const html = (await readFile(arquivo, "utf8")).replaceAll("\r\n", "\n");
	const permitir = (marca: string) => [...html.matchAll(new RegExp(`<${marca}>(.*?)</${marca}>`, "gs"))].map((m) => `'sha256-${resumo(m[1]!).toString("base64")}'`).join(" ");
	return {
		html,
		politica: [
			"default-src 'none'", `script-src ${permitir("script")}`, `style-src ${permitir("style")}`, "connect-src 'self'", "img-src data: blob:",
			"base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "require-trusted-types-for 'script'",
		].join("; "),
	};
}

export async function lerCorpo(req: IncomingMessage, maximo: number): Promise<unknown> {
	if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] ?? "")) throw new Recusa(415, "o pedido precisa ser application/json");
	const partes: Buffer[] = [];
	let tamanho = 0;
	for await (const parte of req as AsyncIterable<Buffer>) {
		tamanho += parte.length;
		if (tamanho <= maximo) partes.push(parte);
	}
	if (tamanho > maximo) throw new Recusa(413, "pedido grande demais");
	try {
		return JSON.parse(Buffer.concat(partes).toString("utf8"));
	} catch {
		throw new Recusa(400, "o pedido não é um JSON válido");
	}
}

export function json(res: ServerResponse, codigo: number, corpo: unknown): void {
	res.writeHead(codigo, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(corpo));
}
