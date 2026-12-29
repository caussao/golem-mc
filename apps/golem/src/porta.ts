import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import type { Vista } from "@golem/construcao";
import type { Aviso, Central, Retrato } from "./central.ts";
import { lerTarefa, TarefaRecusada } from "./equipe.ts";

const PORTA = 25680;
const MAX_CORPO = 4096;
/** Uma obra inteira, bloco a bloco. Só a rota da equipe aceita, e só depois de conferido o token. */
const MAX_TAREFA = 4 * 1024 * 1024;
/** Quantos avisos de cada tipo ficam guardados: o diário, que fala muito, não empurra a conversa para fora. */
const HISTORICO = 50;
const MAX_OUVINTES = 20;
/** Quem deixa acumular mais que isto sem ler é desligado. Ao voltar, recebe o que perdeu. */
const MAX_ATRASO = 256 * 1024;
const BATIDA_MS = 15_000;
const PRAZO_DO_RETRATO_MS = 15_000;

/** O que fica em `data/porta.json` enquanto o Golem está ligado. */
export interface ArquivoDaPorta { endereco: string; token: string }

const PREVIA = /^GET \/obras\/(\d{1,9})\/(nordeste|sudeste|sudoeste|noroeste|planta)\.png$/;

class Recusa extends Error {
	readonly codigo: number;
	constructor(codigo: number, motivo: string) {
		super(motivo);
		this.codigo = codigo;
	}
}

const resumo = (s: string) => createHash("sha256").update(s).digest();

/**
 * Porta local do terminal e do painel. Só este computador chega nela, mas isso não basta: qualquer
 * site aberto no navegador consegue mandar pedidos para 127.0.0.1. Por isso o token, e a conferência
 * de `Host` (contra domínios que apontam para cá) e de `Origin`.
 */
export async function abrirPorta(central: Central, opcoes: { arquivo: string; porta?: number }): Promise<{ endereco: string; fechar(): Promise<void> }> {
	const token = randomBytes(32).toString("base64url");
	const esperado = resumo(`Bearer ${token}`);
	const painel = await lerPainel();
	const ouvintes = new Set<ServerResponse>();
	const historico: { id: number; aviso: Aviso }[] = [];
	let proximo = 1;
	let endereco = "";
	let foto: Promise<Retrato> | undefined;

	const servidor = createServer({ requestTimeout: 10_000, headersTimeout: 5000, connectionsCheckingInterval: 5000 }, (req, res) => {
		atender(req, res).catch((e: unknown) => {
			if (res.headersSent) return res.destroy();
			res.setHeader("connection", "close");
			json(res, e instanceof Recusa ? e.codigo : 500, { erro: (e as Error).message });
		});
	});
	servidor.maxConnections = 100;

	async function atender(req: IncomingMessage, res: ServerResponse): Promise<void> {
		res.setHeader("cache-control", "no-store");
		res.setHeader("x-content-type-options", "nosniff");
		res.setHeader("referrer-policy", "no-referrer");
		res.setHeader("cross-origin-resource-policy", "same-origin");
		if (`http://${req.headers.host}` !== endereco) throw new Recusa(403, "endereço recusado");
		if (req.headers.origin !== undefined && req.headers.origin !== endereco) throw new Recusa(403, "origem recusada");

		const rota = `${req.method} ${req.url}`;
		if (rota === "GET /") {
			res.setHeader("content-security-policy", painel.politica);
			res.setHeader("cross-origin-opener-policy", "same-origin");
			res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(painel.html);
			return;
		}
		if (!timingSafeEqual(resumo(req.headers.authorization ?? ""), esperado)) throw new Recusa(401, "token ausente ou errado");
		const previa = PREVIA.exec(rota);
		if (previa) {
			const png = central.previa(Number(previa[1]), previa[2] as Vista);
			if (!png) throw new Recusa(404, "essa obra ainda não tem projeto");
			res.writeHead(200, { "content-type": "image/png", "content-length": png.length }).end(png);
			return;
		}
		switch (rota) {
			case "GET /retrato":
				// Vários painéis abertos dividem a mesma consulta ao jogo.
				return json(res, 200, await fotografar());
			case "GET /avisos":
				return ouvir(req, res);
			case "POST /pedir": {
				const { dono, frase } = conferirPedido(central, await lerCorpo(req));
				// Vazia quando o programa fecha enquanto a IA ainda lia a frase.
				const resposta = await central.pedir(dono, frase) || "deixei esse pedido de lado.";
				// Quem perguntar daqui em diante já vê o efeito do pedido.
				foto = undefined;
				return json(res, 200, { resposta });
			}
			case "GET /equipe":
				return json(res, 200, await comPrazo(daEquipe(central).retrato()));
			case "POST /equipe": {
				const equipe = daEquipe(central);
				const { tarefa, soltar } = (await lerCorpo(req, MAX_TAREFA) ?? {}) as { tarefa?: unknown; soltar?: unknown };
				if (typeof soltar === "string") equipe.soltar(soltar);
				if (tarefa !== undefined) {
					try {
						equipe.receber(lerTarefa(tarefa));
					} catch (e) {
						if (e instanceof TarefaRecusada) throw new Recusa(400, e.message);
						throw e;
					}
				}
				if (typeof soltar !== "string" && tarefa === undefined) throw new Recusa(400, "falta a tarefa");
				foto = undefined;
				return json(res, 200, {});
			}
			default:
				throw new Recusa(404, "não existe");
		}
	}

	function fotografar(): Promise<Retrato> {
		if (foto) return foto;
		const nova = comPrazo(central.retrato()).finally(() => { if (foto === nova) foto = undefined; });
		return foto = nova;
	}

	function ouvir(req: IncomingMessage, res: ServerResponse): void {
		if (ouvintes.size >= MAX_OUVINTES) throw new Recusa(503, "há painéis demais abertos");
		const visto = Number(req.headers["last-event-id"]) || 0;
		res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
		ouvintes.add(res);
		res.on("close", () => ouvintes.delete(res));
		const perdidos = historico.filter((h) => h.id > visto).map((h) => evento(h.id, h.aviso)).join("");
		// `pronto` separa o que já passou do que está acontecendo.
		res.write(`${perdidos}event: pronto\ndata: {}\n\n`);
	}

	const pararDeOuvir = central.avisos((aviso) => {
		const id = proximo++;
		historico.push({ id, aviso });
		const doTipo = historico.filter((h) => h.aviso.tipo === aviso.tipo);
		if (doTipo.length > HISTORICO) historico.splice(historico.indexOf(doTipo[0]!), 1);
		const texto = evento(id, aviso);
		for (const res of ouvintes) {
			if (res.writableLength > MAX_ATRASO) res.destroy();
			else res.write(texto);
		}
	});
	const batida = setInterval(() => {
		// Ainda há bytes parados da batida anterior: do outro lado não tem mais ninguém lendo.
		for (const res of ouvintes) {
			if (res.writableLength > 0) res.destroy();
			else res.write(": oi\n\n");
		}
	}, BATIDA_MS);

	const desligar = async () => {
		clearInterval(batida);
		pararDeOuvir();
		await new Promise<void>((ok) => {
			servidor.close(() => ok());
			servidor.closeAllConnections();
		});
	};
	try {
		endereco = `http://127.0.0.1:${await escutar(servidor, opcoes.porta ?? PORTA)}`;
		await mkdir(dirname(opcoes.arquivo), { recursive: true });
		// Apagar antes: num arquivo que já existe, `mode` não valeria.
		await rm(opcoes.arquivo, { force: true });
		await writeFile(opcoes.arquivo, JSON.stringify({ endereco, token } satisfies ArquivoDaPorta), { mode: 0o600 });
	} catch (e) {
		await desligar();
		throw e;
	}

	let fechando: Promise<void> | undefined;
	return {
		endereco,
		fechar: () => fechando ??= (async () => {
			await desligar();
			// Outro Golem pode ter ligado depois e escrito o endereço dele.
			const atual = await readFile(opcoes.arquivo, "utf8").catch(() => "");
			if (atual.includes(token)) await rm(opcoes.arquivo, { force: true });
		})(),
	};
}

async function escutar(servidor: Server, porta: number): Promise<number> {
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
async function lerPainel(): Promise<{ html: string; politica: string }> {
	// O navegador troca CRLF por LF antes de calcular o resumo.
	const html = (await readFile(join(import.meta.dirname, "painel.html"), "utf8")).replaceAll("\r\n", "\n");
	const permitir = (marca: string) => [...html.matchAll(new RegExp(`<${marca}>(.*?)</${marca}>`, "gs"))].map((m) => `'sha256-${resumo(m[1]!).toString("base64")}'`).join(" ");
	return {
		html,
		politica: [
			"default-src 'none'", `script-src ${permitir("script")}`, `style-src ${permitir("style")}`, "connect-src 'self'", "img-src data: blob:",
			"base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "require-trusted-types-for 'script'",
		].join("; "),
	};
}

function daEquipe(central: Central): NonNullable<Central["equipe"]> {
	if (!central.equipe) throw new Recusa(404, "não aceito tarefas de equipe");
	return central.equipe;
}

async function lerCorpo(req: IncomingMessage, maximo = MAX_CORPO): Promise<unknown> {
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

function conferirPedido(central: Central, corpo: unknown) {
	const { frase, dono: nome } = (typeof corpo === "object" && corpo !== null ? corpo : {}) as { frase?: unknown; dono?: unknown };
	const limpa = typeof frase === "string" ? frase.replace(/[\p{Cc}\s]+/gu, " ").trim() : "";
	if (!limpa) throw new Recusa(400, "falta a frase");
	const dono = nome === undefined ? central.donos[0] : central.donos.find((d) => typeof nome === "string" && d.nome.toLowerCase() === nome.toLowerCase());
	if (!dono) throw new Recusa(403, "esse nome não está na lista de donos");
	return { dono, frase: limpa };
}

function comPrazo<T>(promessa: Promise<T>): Promise<T> {
	const prazo = Promise.withResolvers<never>();
	const relogio = setTimeout(() => prazo.reject(new Recusa(504, "o Golem demorou a responder")), PRAZO_DO_RETRATO_MS);
	return Promise.race([promessa, prazo.promise]).finally(() => clearTimeout(relogio));
}

const evento = (id: number, aviso: Aviso) => `id: ${id}\ndata: ${JSON.stringify(aviso)}\n\n`;

function json(res: ServerResponse, codigo: number, corpo: unknown): void {
	res.writeHead(codigo, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(corpo));
}
