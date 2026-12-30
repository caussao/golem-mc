import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import type { Vista } from "@golem/construcao";
import type { Aviso, Central, Retrato } from "./central.ts";
import { lerBaus, lerTarefa, TarefaRecusada } from "./equipe.ts";
import { conferirOrigem, criarToken, escutar, json, lerCorpo, lerPagina, mandarPagina, Recusa } from "./local.ts";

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

/**
 * Porta local do terminal e do painel. Só este computador chega nela, mas isso não basta: qualquer
 * site aberto no navegador consegue mandar pedidos para 127.0.0.1. Por isso o token, e a conferência
 * de `Host` (contra domínios que apontam para cá) e de `Origin`.
 */
export async function abrirPorta(central: Central, opcoes: { arquivo: string; porta?: number }): Promise<{ endereco: string; fechar(): Promise<void> }> {
	const { token, conferir } = criarToken();
	const painel = await lerPagina(join(import.meta.dirname, "painel.html"));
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
		conferirOrigem(req, res, endereco);

		const rota = `${req.method} ${req.url}`;
		if (rota === "GET /") return mandarPagina(res, painel);
		conferir(req);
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
				const { dono, frase } = conferirPedido(central, await lerCorpo(req, MAX_CORPO));
				// Vazia quando o programa fecha enquanto a IA ainda lia a frase.
				const resposta = await central.pedir(dono, frase) || "deixei esse pedido de lado.";
				// Quem perguntar daqui em diante já vê o efeito do pedido.
				foto = undefined;
				return json(res, 200, { resposta });
			}
			case "POST /assumir": {
				const { sim } = (await lerCorpo(req, MAX_CORPO) ?? {}) as { sim?: unknown };
				if (!central.assumir) throw new Recusa(404, "não tenho corpo");
				if (typeof sim !== "boolean") throw new Recusa(400, "falta dizer se assume ou devolve");
				await comPrazo(central.assumir(sim));
				foto = undefined;
				return json(res, 200, {});
			}
			case "GET /equipe":
				return json(res, 200, await comPrazo(daEquipe(central).retrato()));
			case "POST /equipe": {
				const equipe = daEquipe(central);
				const { tarefa, soltar, baus } = (await lerCorpo(req, MAX_TAREFA) ?? {}) as { tarefa?: unknown; soltar?: unknown; baus?: unknown };
				if (typeof soltar === "string") equipe.soltar(soltar);
				if (tarefa !== undefined || baus !== undefined) {
					try {
						if (baus !== undefined) equipe.mudarBaus(lerBaus(baus));
						if (tarefa !== undefined) equipe.receber(lerTarefa(tarefa));
					} catch (e) {
						if (e instanceof TarefaRecusada) throw new Recusa(400, e.message);
						throw e;
					}
				}
				if (typeof soltar !== "string" && tarefa === undefined && baus === undefined) throw new Recusa(400, "falta a tarefa");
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

function daEquipe(central: Central): NonNullable<Central["equipe"]> {
	if (!central.equipe) throw new Recusa(404, "não aceito tarefas de equipe");
	return central.equipe;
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
