import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { conferirOrigem, criarToken, escutar, json, lerCorpo, lerPagina, mandarPagina, Recusa } from "../../golem/src/local.ts";
import type { AvisoDe } from "./casa.ts";

const MAX_CORPO = 8192;
const MAX_JANELAS = 10;
const HISTORICO = 300;
const BATIDA_MS = 15_000;
interface Evento { id: number; e: string }

/** O que cada rota faz. Recebe o corpo do pedido (ou os parâmetros do endereço) e devolve o que a tela mostra. Um `Buffer` é uma foto, em JPEG ou PNG. */
export type Acoes = Record<`${"GET" | "POST"} /${string}`, (corpo: Record<string, unknown>) => unknown>;

export interface Tela {
	endereco: string;
	token: string;
	janelas(): number;
	avisar(a: AvisoDe): void;
	fechar(): Promise<void>;
}

/** A porta da janela do programa. As mesmas defesas da porta do Golem: token, `Host`, `Origin` e página sem nada de fora. */
export async function abrirTela(acoes: Acoes, porta: number, antes: readonly AvisoDe[] = []): Promise<Tela> {
	const { token, conferir } = criarToken();
	const pagina = await lerPagina(join(import.meta.dirname, "tela.html"));
	const janelas = new Set<ServerResponse>();
	// O diário fala muito: não pode empurrar a conversa para fora.
	const historico = { conversa: [] as Evento[], diario: [] as Evento[] };
	let proximo = 1;
	const guardar = (a: AvisoDe): string => {
		const id = proximo++, e = `id: ${id}\ndata: ${JSON.stringify(a)}\n\n`;
		const l = historico[a.tipo === "diario" ? "diario" : "conversa"];
		l.push({ id, e });
		if (l.length > HISTORICO) l.shift();
		return e;
	};
	for (const a of antes) guardar(a);
	let endereco = "";

	async function atender(req: IncomingMessage, res: ServerResponse): Promise<void> {
		conferirOrigem(req, res, endereco);
		const url = new URL(req.url ?? "/", endereco);
		const rota = `${req.method} ${url.pathname}`;
		if (rota === "GET /") return mandarPagina(res, pagina);
		conferir(req);
		if (rota === "GET /avisos") return ouvir(req, res);
		const acao = Object.hasOwn(acoes, rota) ? acoes[rota as keyof Acoes] : undefined;
		if (!acao) throw new Recusa(404, "não existe");
		const corpo = req.method === "POST" ? await lerCorpo(req, MAX_CORPO) : Object.fromEntries(url.searchParams);
		if (typeof corpo !== "object" || corpo === null || Array.isArray(corpo)) throw new Recusa(400, "o pedido precisa ser um objeto");
		try {
			const r = await acao(corpo as Record<string, unknown>) ?? {};
			if (Buffer.isBuffer(r)) res.writeHead(200, { "content-type": r[0] === 0x89 ? "image/png" : "image/jpeg", "content-length": r.length }).end(r);
			else json(res, 200, r);
		} catch (e) {
			// São erros já escritos para a pessoa, como "o endereço precisa ser https".
			throw new Recusa(400, (e as Error).message);
		}
	}

	/** Cada janela aberta segura uma destas conexões: é assim que o programa sabe que ainda há alguém olhando. */
	function ouvir(req: IncomingMessage, res: ServerResponse): void {
		if (janelas.size >= MAX_JANELAS) throw new Recusa(503, "há janelas demais abertas");
		const desde = Number(req.headers["last-event-id"]) || 0;
		res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
		res.write(`: oi\n\n${[...historico.conversa, ...historico.diario].filter((x) => x.id > desde).sort((a, b) => a.id - b.id).map((x) => x.e).join("")}`);
		janelas.add(res);
		res.once("close", () => janelas.delete(res));
	}

	const servidor = createServer((req, res) => {
		atender(req, res).catch((e: unknown) => {
			if (res.headersSent) return void res.destroy();
			json(res, e instanceof Recusa ? e.codigo : 500, { erro: e instanceof Recusa ? e.message : "deu um erro no programa" });
		});
	});
	servidor.maxConnections = 60;
	const batida = setInterval(() => { for (const j of janelas) j.write(": batida\n\n"); }, BATIDA_MS);
	batida.unref();
	endereco = `http://127.0.0.1:${await escutar(servidor, porta)}`;

	return {
		endereco, token, janelas: () => janelas.size,
		avisar(a) {
			const e = guardar(a);
			for (const j of janelas) j.write(e);
		},
		fechar: () => new Promise((ok) => {
			clearInterval(batida);
			servidor.close(() => ok());
			servidor.closeAllConnections();
		}),
	};
}
