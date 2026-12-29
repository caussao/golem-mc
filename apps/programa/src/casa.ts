import { type ChildProcess, fork } from "node:child_process";
import { copyFileSync, cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, type WriteStream } from "node:fs";
import { createServer } from "node:net";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import type { Aviso, Retrato } from "../../golem/src/central.ts";
import { chamarPorta } from "../../golem/src/cliente.ts";
import type { ArquivoDaPorta } from "../../golem/src/porta.ts";
import { Ponte } from "@golem/corpo";
import { prepararCliente, TESTE, uuidOffline } from "../../../ferramentas/jogo-de-teste.ts";
import { JAR_DO_SERVIDOR, JAVA, acharJava, lugaresDoJava } from "../../../ferramentas/instalacao/pecas.ts";
import { preparar, SERVIDOR_REAL } from "../../../ferramentas/servidor.ts";
import { type Escolhas, escreverConfig, GOLEM, lerEscolhas, type Modo, type Pastas, quemFez, salvarEscolhas } from "./configuracao.ts";
import { semEconomia } from "./economia.ts";
import type { Recado } from "./guarda.ts";

export type Estado = "desligado" | "ligando" | "ligado" | "fora" | "erro";
export interface Luz { estado: Estado; texto: string }
export type Peca = "mundo" | "jogo" | "golem";

const PORTA_DO_MUNDO = 25565;
const PORTA_DA_PONTE = 25585;
/** Com o computador ocupado, já levou 3 minutos. Na primeira vez ainda baixa o jogo. */
const PRAZO_DO_JOGO = 10 * 60_000;
const PRAZO_DO_GOLEM = 120_000;
const FRASES: readonly (readonly [RegExp, string])[] = [
	[/ENOENT.*java|spawn .*java/i, "Não achei o Java 25 para abrir o jogo."],
	[/session\.lock|already locked/i, "Este mundo já está aberto em outro programa. Feche o outro e tente de novo."],
	[/FAILED TO BIND/i, "Outro programa ocupou a porta do mundo. Tente ligar de novo."],
	[/fechou antes de entrar/i, "O jogo do Golem fechou antes de entrar no mundo. Tente ligar de novo; na primeira vez ele baixa arquivos e precisa de internet."],
	[/não entrou no mundo a tempo/i, "O jogo do Golem demorou demais para entrar. O computador pode estar ocupado; tente de novo."],
	[/fetch failed|ENOTFOUND|HTTP \d+/i, "Não consegui baixar o que faltava. Confira a internet e tente de novo."],
	[/golem-guard não compilado/i, "Falta compilar uma peça do Golem. Em um terminal, na pasta mods do projeto, rode: ./gradlew :golem-guard:build"],
	[/ENOSPC/i, "O disco está cheio."],
	[/A ponte|ECONNREFUSED|MCPFabric/i, "O jogo do Golem não está respondendo. Ele precisa estar aberto e dentro do mundo."],
];
/** O erro em palavras de quem não programa, com o original quando não se sabe o que é. */
export const explicar = (erro: string) => FRASES.find(([r]) => r.test(erro))?.[1] ?? `Deu errado: ${erro.trim().split("\n")[0]!.slice(0, 200)}`;

export async function portaLivre(primeira: number): Promise<number> {
	const livre = (p: number) => new Promise<boolean>((ok) => {
		const s = createServer().once("error", () => ok(false));
		s.listen(p, "127.0.0.1", () => s.close(() => ok(true)));
	});
	for (let p = primeira; p < primeira + 20; p++) if (await livre(p)) return p;
	throw new Error(`nenhuma porta livre de ${primeira} a ${primeira + 19}`);
}

const temEula = (arquivo: string) => existsSync(arquivo) && /^eula=true\s*$/m.test(readFileSync(arquivo, "utf8"));

/** O mundo deste computador, o jogo do Golem e o Golem: liga, vigia e desliga. O mundo nunca é apagado. */
export class Casa {
	readonly pastas: Pastas;
	readonly #luzes: Record<Peca, Luz> = { mundo: { estado: "desligado", texto: "" }, jogo: { estado: "desligado", texto: "" }, golem: { estado: "desligado", texto: "" } };
	readonly #processos: Partial<Record<Peca, ChildProcess>> = {};
	/** Os que este programa mandou fechar: não são um problema. */
	readonly #fechando = new WeakSet<ChildProcess>();
	readonly #jogadores = new Set<string>();
	readonly #ouvintes = new Set<(a: Aviso) => void>();
	#ligando: Promise<void> | undefined;
	#desligando: Promise<void> | undefined;
	#porta = PORTA_DO_MUNDO;
	#retrato: { quando: number; valor: Promise<Retrato | undefined> } | undefined;
	#java: string | undefined;
	#log: WriteStream | undefined;
	#ultimasDoGolem: string[] = [];

	constructor(pastas: Pastas) {
		this.pastas = pastas;
	}

	get escolhas(): Escolhas { return lerEscolhas(this.pastas.dados); }
	/** `true` se há algo aberto por este programa, ou a caminho. */
	get ocupada(): boolean { return !!(this.#ligando || this.#desligando || Object.keys(this.#processos).length > 0); }
	/** Quem configurou o Golem à mão cuida do servidor e do jogo dele. */
	get propria(): boolean { return quemFez(this.pastas.dados, this.escolhas) !== "pessoa"; }
	get #servidor(): string { return join(this.pastas.casa, "servidor"); }
	get #cliente(): string { return join(this.pastas.casa, "jogo"); }
	get arquivoDaPorta(): string { return join(this.pastas.dados, "porta.json"); }
	/** O jar com os itens do jogo, de qualquer servidor já baixado. */
	get jar(): string | undefined {
		return [this.#servidor, SERVIDOR_REAL.pasta, join(TESTE, "servidor")].map((p) => join(p, ...JAR_DO_SERVIDOR)).find((a) => existsSync(a));
	}

	get eula(): boolean { return temEula(join(this.#servidor, "eula.txt")) || temEula(join(SERVIDOR_REAL.pasta, "eula.txt")); }
	/** Só depois de a pessoa dizer na tela que leu e aceita. */
	aceitarEula(): void {
		mkdirSync(this.#servidor, { recursive: true });
		writeFileSync(join(this.#servidor, "eula.txt"), "eula=true\n");
	}
	get java(): string | undefined {
		return this.#java ??= acharJava(lugaresDoJava()).find((j) => j.completo && j.versao === JAVA)?.casa;
	}

	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => this.#ouvintes.delete(ouvinte);
	}

	retrato(): Promise<Retrato | undefined> {
		// Várias janelas perguntam ao mesmo tempo, e cada retrato custa uma consulta ao jogo.
		if (!this.#retrato || Date.now() - this.#retrato.quando > 1000) {
			this.#retrato = { quando: Date.now(), valor: chamarPorta<Retrato>(this.arquivoDaPorta, "GET /retrato", undefined, 5000).catch(() => undefined) };
		}
		return this.#retrato.valor;
	}

	async estado() {
		const r = await this.retrato();
		const luzes = structuredClone(this.#luzes);
		const { golem } = luzes;
		if (r && !this.#processos.golem) Object.assign(golem, { estado: "fora", texto: "Ligado por fora deste programa. Para desligar, feche a janela em que ele foi aberto." });
		else if (r && golem.estado === "ligado") golem.texto = r.pausado ? "Parado. O trabalho está guardado." : r.atividade;
		// "modo autônomo" também pode vir pelo chat do jogo.
		const e = this.escolhas;
		if (r && this.#processos.golem && r.modo !== e.modo) salvarEscolhas(this.pastas.dados, { ...e, modo: r.modo });
		return {
			luzes, retrato: r, propria: this.propria, mudando: this.#desligando ? "desligando" : this.#ligando ? "ligando" : undefined,
			endereco: `127.0.0.1${this.#porta === PORTA_DO_MUNDO ? "" : `:${this.#porta}`}`, jogadores: [...this.#jogadores], modo: r?.modo ?? e.modo,
		};
	}

	ligar(): Promise<void> {
		if (this.#desligando) throw new Error("ainda estou desligando; espere um pouco");
		return this.#ligando ??= this.#ligar().finally(() => { this.#ligando = undefined; });
	}

	async #ligar(): Promise<void> {
		if (this.propria) {
			const e = this.escolhas;
			const { dono } = e;
			if (dono === undefined) throw new Error("falta o seu nome no Minecraft");
			// Sem o mundo, o jogo do Golem ficou na tela de "conexão perdida": abre outro.
			if (!this.#processos.mundo) {
				await this.#fechar("golem");
				await this.#fechar("jogo");
			}
			if (!await this.#passo("mundo", "Abrindo o mundo. Na primeira vez ele ainda vai ser criado.", () => this.#abrirMundo(dono))) return;
			if (!await this.#passo("jogo", "Abrindo o jogo do Golem. Leva 1 ou 2 minutos.", () => this.#abrirJogo())) return;
			escreverConfig(this.pastas, { ...this.escolhas, dono });
		}
		if ((await this.estado()).luzes.golem.estado === "fora") return;
		await this.#passo("golem", "O Golem está acordando.", () => this.#abrirGolem());
	}

	async #passo(peca: Peca, texto: string, abrir: () => Promise<string>): Promise<boolean> {
		if (this.#processos[peca]) return true;
		if (this.#desligando) return false;
		this.#luzes[peca] = { estado: "ligando", texto };
		try {
			this.#luzes[peca] = { estado: "ligado", texto: await abrir() };
			return true;
		} catch (e) {
			this.#anotar(peca, (e as Error).stack ?? String(e));
			await this.#fechar(peca);
			this.#luzes[peca] = this.#desligando ? { estado: "desligado", texto: "" } : { estado: "erro", texto: explicar((e as Error).message) };
			return false;
		}
	}

	async #abrirMundo(dono: string): Promise<string> {
		const { java } = this;
		if (!java) throw new Error("spawn java ENOENT");
		process.env.JAVA_HOME = java;
		if (!this.eula) throw new Error("falta aceitar o contrato do Minecraft (EULA)");
		const pasta = this.#servidor;
		mkdirSync(pasta, { recursive: true });
		const modelo = [SERVIDOR_REAL.pasta, join(TESTE, "servidor")].find((p) => existsSync(join(p, ...JAR_DO_SERVIDOR)));
		// Poupa baixar o jogo de novo.
		if (modelo) for (const p of ["versions", "libraries", ".fabric"]) if (!existsSync(join(pasta, p)) && existsSync(join(modelo, p))) cpSync(join(modelo, p), join(pasta, p), { recursive: true });
		if (!temEula(join(pasta, "eula.txt"))) copyFileSync(join(SERVIDOR_REAL.pasta, "eula.txt"), join(pasta, "eula.txt"));
		this.#porta = await portaLivre(PORTA_DO_MUNDO);
		await preparar({ pasta, propriedades: {
			...SERVIDOR_REAL.propriedades, "online-mode": "false", "white-list": "false", "enforce-whitelist": "false",
			"view-distance": "10", "simulation-distance": "8", motd: "Mundo do Golem", "server-port": String(this.#porta),
		} });
		writeFileSync(join(pasta, "config", "golem-guard.json"), JSON.stringify({ golems: [uuidOffline(GOLEM)], owners: [uuidOffline(dono)], killCooldownSeconds: 0, tpCooldownSeconds: 0 }));
		const propriedades = join(pasta, "server.properties");
		// O endereço é o que segura os outros de fora: sem conferir contas, este mundo não pode ficar aberto à rede.
		writeFileSync(propriedades, readFileSync(propriedades, "utf8").replace(/^server-port=.*$/m, `server-port=${this.#porta}`).replace(/^server-ip=.*$/m, "server-ip=127.0.0.1"));
		this.#jogadores.clear();
		await this.#guardar("mundo", ["servidor", pasta], (linha) => {
			const [, nome, fez] = /\]: (?:System chat: )?(\w{1,16}) (joined|left) the game/.exec(linha) ?? [];
			if (!nome || nome === GOLEM) return;
			if (fez === "joined") this.#jogadores.add(nome);
			else this.#jogadores.delete(nome);
		});
		return "Aberto e salvando sozinho.";
	}

	async #abrirJogo(): Promise<string> {
		const configuracao = join(this.#cliente, "config", "mcpfabric.config.json");
		const antes = existsSync(configuracao) ? readFileSync(configuracao, "utf8") : undefined;
		const porta = await portaLivre(PORTA_DA_PONTE);
		let ponte = await prepararCliente(this.#cliente, porta, 8);
		if (antes) {
			// O nome que o Golem dá ao mundo sai deste segredo: com outro, ele esqueceria tudo o que aprendeu aqui.
			writeFileSync(configuracao, JSON.stringify({ ...JSON.parse(antes) as object, port: porta }));
			ponte = await Ponte.daConfiguracao(configuracao);
		}
		Object.assign(process.env, {
			ORG_GRADLE_PROJECT_casaPorta: String(this.#porta),
			ORG_GRADLE_PROJECT_casaPasta: relative(join(this.pastas.raiz, "mods", "cliente-dev"), this.#cliente).replaceAll("\\", "/"),
		});
		await this.#guardar("jogo", ["jogo", this.#cliente, String(this.#porta)]);
		const p = this.#processos.jogo;
		for (const fim = Date.now() + PRAZO_DO_JOGO; ; await esperar(1000)) {
			if (!p || p.exitCode !== null) throw new Error("o jogo fechou antes de entrar no mundo");
			if ((await ponte.chamar<{ player: string }>("session.info").catch(() => undefined))?.player === GOLEM) break;
			if (Date.now() > fim) throw new Error("o jogo não entrou no mundo a tempo");
		}
		return "Dentro do mundo. É a janela pequena: pode minimizar, mas não feche.";
	}

	async #abrirGolem(): Promise<string> {
		const { raiz, dados } = this.pastas;
		this.#ultimasDoGolem = [];
		const p = this.#abrir("golem", join(raiz, "apps", "golem", "src", "main.ts"), ["--config", join(dados, "golem.json"), "--modo", this.escolhas.modo]);
		for (const fim = Date.now() + PRAZO_DO_GOLEM; Date.now() < fim; await esperar(500)) {
			if (p.exitCode !== null) throw new Error(this.#ultimasDoGolem.find((l) => /^\w*Error: /.test(l))?.replace(/^\w*Error: /, "") ?? this.#ultimasDoGolem[0] ?? "o Golem fechou sozinho");
			this.#retrato = undefined;
			if (await this.retrato()) {
				void this.#acompanhar(p);
				return "Pronto para trabalhar.";
			}
		}
		throw new Error("o Golem não respondeu em 2 minutos");
	}

	/** Abre a guarda e espera o "pronto" dela. */
	#guardar(peca: Peca, args: string[], linha?: (l: string) => void): Promise<void> {
		const p = this.#abrir(peca, join(import.meta.dirname, "guarda.ts"), args);
		return new Promise((ok, falha) => {
			p.once("exit", () => falha(new Error("fechou antes de ficar pronto")));
			p.on("message", (r: Recado) => {
				if ("pronto" in r) ok();
				else if ("erro" in r) falha(new Error(r.erro));
				else {
					this.#anotar(peca, r.linha);
					linha?.(r.linha);
				}
			});
		});
	}

	#abrir(peca: Peca, programa: string, args: string[]): ChildProcess {
		// O Windows mata os filhos junto com o pai, a não ser os soltos: estes ainda precisam salvar o mundo.
		const p = fork(programa, args, { cwd: this.pastas.raiz, execArgv: [], detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true } as Parameters<typeof fork>[2]);
		this.#processos[peca] = p;
		if (peca === "golem") semEconomia(p.pid);
		for (const saida of [p.stdout!, p.stderr!]) createInterface({ input: saida }).on("line", (l) => {
			this.#anotar(peca, l);
			if (peca === "golem" && saida === p.stderr && this.#ultimasDoGolem.length < 40) this.#ultimasDoGolem.push(l);
		});
		p.on("error", (e) => this.#anotar(peca, e.message));
		p.once("exit", () => {
			delete this.#processos[peca];
			if (peca === "mundo") this.#jogadores.clear();
			if (this.#fechando.has(p) || this.#luzes[peca].estado !== "ligado") return;
			const nome = { mundo: "O mundo", jogo: "O jogo do Golem", golem: "O Golem" }[peca];
			this.#luzes[peca] = { estado: "erro", texto: `${nome} fechou sozinho. Aperte “Ligar tudo” para abrir de novo.` };
		});
		return p;
	}

	/** Fecha uma peça com jeito: o Golem guarda a fila, o servidor salva o mundo. Só o que este programa abriu. */
	async #fechar(peca: Peca): Promise<void> {
		const p = this.#processos[peca];
		if (p && p.exitCode === null) {
			const saiu = new Promise<void>((ok) => p.once("exit", () => ok()));
			this.#fechando.add(p);
			if (p.connected) p.disconnect();
			// A guarda do mundo tem o prazo dela para salvar; as outras não têm o que esperar.
			await Promise.race([saiu, esperar(peca === "mundo" ? 150_000 : 20_000, undefined, { ref: false })]);
			if (p.exitCode === null) p.kill();
		}
		delete this.#processos[peca];
		// O retrato guardado é de antes: diria que ainda há um Golem ligado.
		this.#retrato = undefined;
		this.#luzes[peca] = { estado: "desligado", texto: "" };
	}

	desligar(): Promise<void> {
		return this.#desligando ??= (async () => {
			for (const peca of ["golem", "jogo", "mundo"] as const) {
				if (this.#processos[peca]) this.#luzes[peca] = { estado: "ligando", texto: peca === "mundo" ? "Salvando o mundo…" : "Fechando…" };
				await this.#fechar(peca);
			}
			await this.#ligando?.catch(() => undefined);
			this.#jogadores.clear();
		})().finally(() => { this.#desligando = undefined; });
	}

	/** Para valer uma configuração nova. O mundo e o jogo seguem abertos. */
	async religarGolem(): Promise<void> {
		if (!this.#processos.golem) throw new Error("o Golem não foi ligado por este programa");
		await this.#fechar("golem");
		await this.ligar();
	}

	/** As falas e o diário do Golem, enquanto ele estiver aberto. */
	async #acompanhar(p: ChildProcess): Promise<void> {
		let ultimo = "";
		while (this.#processos.golem === p) {
			try {
				const { endereco, token } = JSON.parse(readFileSync(this.arquivoDaPorta, "utf8")) as ArquivoDaPorta;
				const r = await fetch(`${endereco}/avisos`, { headers: { authorization: `Bearer ${token}`, ...(ultimo ? { "last-event-id": ultimo } : {}) } });
				let resto = "";
				for await (const parte of r.body!.pipeThrough(new TextDecoderStream())) {
					const blocos = (resto + parte).split("\n\n");
					resto = blocos.pop()!;
					for (const b of blocos) {
						const id = /^id: (.*)$/m.exec(b)?.[1];
						const dados = /^data: (.*)$/m.exec(b)?.[1];
						if (!id || !dados) continue;
						ultimo = id;
						for (const o of this.#ouvintes) o(JSON.parse(dados) as Aviso);
					}
				}
			} catch { /* Caiu; tenta de novo enquanto ele estiver aberto. */ }
			await esperar(1000);
		}
	}

	/** O que cada peça disse, para quem for investigar um problema. */
	#anotar(peca: Peca, texto: string): void {
		if (!this.#log) {
			mkdirSync(this.pastas.dados, { recursive: true });
			this.#log = createWriteStream(join(this.pastas.dados, "programa.log"));
		}
		this.#log.write(`${new Date().toLocaleTimeString("pt-BR")} ${peca}: ${texto}\n`);
	}
}

/** O modo escolhido na tela: vale já, e também da próxima vez. */
export async function mudarModo(casa: Casa, modo: Modo): Promise<void> {
	salvarEscolhas(casa.pastas.dados, { ...casa.escolhas, modo });
	if (await casa.retrato()) await chamarPorta(casa.arquivoDaPorta, "POST /pedir", { frase: `modo ${modo}` });
}
