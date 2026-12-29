/**
 * Conversa com o Golem pelo terminal, sem abrir o jogo. Ele precisa estar ligado neste computador.
 *
 *   npm run conversar                          abre a conversa
 *   npm run conversar -- "pega 6 ferros"       manda uma frase, mostra a resposta e sai
 *   npm run conversar -- --como Beto           fala como outro dono
 *   npm run conversar -- --voz                 lê as respostas em voz alta
 */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { clearScreenDown, createInterface, cursorTo, moveCursor } from "node:readline";
import { setTimeout } from "node:timers/promises";
import { parseArgs, styleText } from "node:util";
import type { Aviso, Retrato } from "./central.ts";
import type { ArquivoDaPorta } from "./porta.ts";
import { Voz } from "./voz.ts";

const AJUDA = `Escreva o que você quer, como no chat do jogo: "pega 6 ferros", "vem", "para", "fila".
  /painel   mostra o endereço do painel e abre no navegador
  /diario   liga ou desliga o diário do que ele está fazendo
  /voz      liga ou desliga as respostas em voz alta (para ditar, use Win+H)
  /sair     sai da conversa; o Golem continua`;
const DESLIGADO = `O Golem está desligado. Para ligar, abra outro terminal nesta pasta e rode:
  npm start
Depois volte aqui e rode npm run conversar de novo.`;

/** `semContato`: o Golem não está lá. Os outros erros são recusas dele, com o motivo. */
class Erro extends Error {
	readonly semContato: boolean;
	constructor(motivo: string, semContato = false) {
		super(motivo);
		this.semContato = semContato;
	}
}

const lerArgumentos = () => parseArgs({
	allowPositionals: true,
	options: {
		como: { type: "string" },
		arquivo: { type: "string", default: join(import.meta.dirname, "../../..", "data", "porta.json") },
		/** Para quem usa o computador de longe: `/painel` só mostra o endereço. */
		"sem-abrir": { type: "boolean", default: false },
		voz: { type: "boolean", default: false },
	},
});
let argumentos: ReturnType<typeof lerArgumentos>;
try {
	argumentos = lerArgumentos();
} catch {
	console.error('Não entendi. Use: npm run conversar -- --como Beto "pega 6 ferros"');
	process.exit(1);
}
const { values, positionals } = argumentos;

/** O arquivo é lido a cada chamada: se o Golem religar, endereço e token são outros. */
async function chamar(rota: string, opcoes: RequestInit = {}): Promise<Response> {
	const porta = await lerPorta();
	const r = await fetch(porta.endereco + rota, { ...opcoes, headers: { ...opcoes.headers as Record<string, string>, authorization: `Bearer ${porta.token}` } })
		.catch((e: unknown) => { throw new Erro((e as Error).message, true); });
	if (r.ok) return r;
	const { erro } = await r.json().catch(() => ({})) as { erro?: string };
	// 401: outro programa ocupou a porta de um Golem que caiu, ou ele acabou de religar.
	throw new Erro(erro ?? `erro ${r.status}`, r.status === 401);
}

async function lerPorta(): Promise<ArquivoDaPorta> {
	try {
		return JSON.parse(await readFile(values.arquivo, "utf8")) as ArquivoDaPorta;
	} catch {
		throw new Erro("sem arquivo da porta", true);
	}
}

const verRetrato = async () => await (await chamar("/retrato", { signal: AbortSignal.timeout(20_000) })).json() as Retrato;

async function pedir(frase: string): Promise<string> {
	const corpo = JSON.stringify({ frase, ...(values.como === undefined ? {} : { dono: values.como }) });
	const r = await chamar("/pedir", { method: "POST", headers: { "content-type": "application/json" }, body: corpo });
	return (await r.json() as { resposta: string }).resposta;
}

/** Nomes e falas vêm do jogo: sem isto, um caractere de controle poderia mexer no terminal. */
const limpo = (s: string) => s.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
const cor = (formato: Parameters<typeof styleText>[0], s: string) => styleText(formato, s, { stream: process.stdout });

function linhaDeEstado(r: Retrato): string {
	const c = r.corpo;
	return limpo([
		r.nome, r.modo === "autonomo" ? "modo autônomo" : "modo ajudante", r.pausado ? "parado" : r.atividade,
		c ? `vida ${Math.ceil(c.vida)}, fome ${Math.ceil(c.fome)}` : "o jogo não respondeu",
		...(c ? [`em ${Math.floor(c.x)} ${Math.floor(c.y)} ${Math.floor(c.z)}`] : []),
		...(r.percepcao === "justo" ? ["sem raio-X"] : []),
		r.fila.length === 0 ? "fila vazia" : r.fila.length === 1 ? "1 pedido na fila" : `${r.fila.length} pedidos na fila`,
	].join(" · "));
}

async function umaFrase(frase: string): Promise<void> {
	try {
		console.log(limpo(await pedir(frase)));
	} catch (e) {
		console.error(e instanceof Erro && e.semContato ? DESLIGADO : `Não deu: ${limpo((e as Error).message)}.`);
		process.exitCode = 1;
	}
}

async function conversar(): Promise<void> {
	let nome = "Golem";
	const apresentar = async () => {
		const r = await verRetrato();
		nome = limpo(r.nome) || nome;
		return r;
	};
	try {
		const r = await apresentar();
		if (values.como !== undefined && !r.donos.some((d) => d.toLowerCase() === values.como!.toLowerCase())) {
			console.error(`"${values.como}" não está na lista de donos. Quem está: ${limpo(r.donos.join(", "))}.`);
			process.exitCode = 1;
			return;
		}
		console.log(cor("bold", linhaDeEstado(r)));
	} catch (e) {
		if (e instanceof Erro && e.semContato) {
			console.error(DESLIGADO);
			process.exitCode = 1;
			return;
		}
		console.log(`O estado não veio agora: ${limpo((e as Error).message)}.`);
	}
	console.log(cor("dim", "/painel  /diario  /voz  /sair  /ajuda"));

	const naTela = process.stdin.isTTY && process.stdout.isTTY;
	const leitor = createInterface({ input: process.stdin, output: process.stdout, terminal: naTela, prompt: cor("green", "você> ") });
	const fim = new AbortController();
	const pendentes = new Set<Promise<void>>();
	let diario = false;

	/** Escreve acima do que está sendo digitado e devolve a digitação como estava. */
	const mostrar = (texto: string) => {
		if (!naTela || fim.signal.aborted) return void console.log(texto);
		moveCursor(process.stdout, 0, -leitor.getCursorPos().rows);
		cursorTo(process.stdout, 0);
		clearScreenDown(process.stdout);
		process.stdout.write(`${texto}\n`);
		// O `readline` sobe `prevRows` linhas antes de redesenhar, e aqui já é uma linha nova.
		Object.assign(leitor, { prevRows: 0 });
		leitor.prompt(true);
	};
	const voz = new Voz((motivo) => mostrar(motivo));
	if (values.voz) voz.ligar();
	const falou = (t: string) => {
		mostrar(`${cor("yellow", `${nome}>`)} ${limpo(t)}`);
		voz.falar(limpo(t));
	};

	const mandar = async (frase: string) => {
		try {
			falou(await pedir(frase));
		} catch (e) {
			mostrar(e instanceof Erro && e.semContato ? "Estou sem contato com o Golem. Esse pedido não chegou; mande de novo quando ele voltar." : `Não deu: ${limpo((e as Error).message)}.`);
		}
	};

	leitor.on("line", (linha) => {
		const frase = linha.trim();
		if (frase === "/sair") return leitor.close();
		if (frase === "/diario") {
			diario = !diario;
			mostrar(cor("dim", diario ? "Diário ligado." : "Diário desligado."));
		} else if (frase === "/voz") {
			if (voz.ligada) voz.desligar();
			else voz.ligar();
			mostrar(cor("dim", voz.ligada ? "Voz ligada. Para falar em vez de escrever, aperte Win+H." : "Voz desligada."));
		} else if (frase === "/painel") {
			lerPorta().then(({ endereco, token }) => {
				const url = `${endereco}/#${token}`;
				mostrar(`Painel: ${url}\n${cor("dim", "Este endereço dá controle do Golem. Não compartilhe.")}`);
				if (!values["sem-abrir"]) abrirNoNavegador(url);
			}, () => mostrar("Estou sem contato com o Golem. O painel volta junto com ele."));
		} else if (frase.startsWith("/")) {
			mostrar(AJUDA);
		} else if (frase) {
			const p = mandar(frase).finally(() => pendentes.delete(p));
			pendentes.add(p);
		}
		if (naTela) leitor.prompt();
	});
	leitor.on("close", async () => {
		// Frases vindas de outro programa (`echo status | npm run conversar`): espera as respostas.
		if (!naTela) await Promise.all(pendentes);
		else console.log();
		voz.desligar();
		fim.abort();
		// Sair não espera resposta: o pedido já está com o Golem.
		if (naTela) process.exit();
		process.stdin.destroy();
	});
	if (naTela) leitor.prompt();

	await acompanhar(fim.signal, {
		aviso: (a) => {
			if (a.tipo === "fala") falou(a.texto);
			else if (diario) mostrar(cor("dim", `${new Date(a.quando).toLocaleTimeString("pt-BR")}  ${limpo(a.texto)}`));
		},
		caiu: () => mostrar(cor("red", "Perdi o contato com o Golem. Vou tentando de novo.")),
		voltou: () => {
			apresentar().then((r) => mostrar(`Voltou. ${cor("bold", linhaDeEstado(r))}`), () => mostrar("Voltou."));
		},
	});
}

interface Escuta { aviso(a: Aviso): void; caiu(): void; voltou(): void }

/** Ouve os avisos até `sinal`. Na primeira conexão pula o que já passou; ao voltar, mostra o que perdeu. */
async function acompanhar(sinal: AbortSignal, escuta: Escuta): Promise<void> {
	let ultimo = "";
	let token = "";
	let primeira = true;
	let fora = false;
	while (!sinal.aborted) {
		try {
			// A contagem recomeça quando o Golem religa.
			const atual = (await lerPorta()).token;
			if (atual !== token) ultimo = "";
			token = atual;
			const r = await chamar("/avisos", { signal: sinal, headers: ultimo ? { "last-event-id": ultimo } : {} });
			if (fora) escuta.voltou();
			fora = false;
			for await (const e of eventos(r.body!)) {
				if (e.event === "pronto") primeira = false;
				else if (e.data && e.id) {
					ultimo = e.id;
					if (!primeira) escuta.aviso(JSON.parse(e.data) as Aviso);
				}
			}
		} catch { /* caiu; tenta de novo abaixo */ }
		if (sinal.aborted) return;
		if (!fora) escuta.caiu();
		fora = true;
		await setTimeout(2000, undefined, { signal: sinal }).catch(() => undefined);
	}
}

async function* eventos(corpo: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, string>> {
	let resto = "";
	const leitura = new TextDecoder();
	for await (const parte of corpo) {
		const blocos = (resto + leitura.decode(parte, { stream: true })).split("\n\n");
		resto = blocos.pop()!;
		for (const b of blocos) yield Object.fromEntries(b.split("\n").map((l) => l.split(/: (.*)/s, 2) as [string, string]));
	}
}

function abrirNoNavegador(url: string): void {
	const [programa, ...antes] = process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : process.platform === "darwin" ? ["open"] : ["xdg-open"];
	const p = spawn(programa!, [...antes, url], { stdio: "ignore", detached: true });
	// Sem navegador, o endereço já está na tela.
	p.on("error", () => undefined);
	p.unref();
}

const frase = positionals.join(" ").trim();
await (frase ? umaFrase(frase) : conversar());
