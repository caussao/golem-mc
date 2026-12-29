import { type ChildProcess, fork } from "node:child_process";
import { copyFileSync, cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, type WriteStream } from "node:fs";
import { createServer } from "node:net";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import type { Aviso, Retrato } from "../../golem/src/central.ts";
import { chamarPorta, SemContato } from "../../golem/src/cliente.ts";
import type { ArquivoDaPorta } from "../../golem/src/porta.ts";
import { type ErroDaPonte, Ponte } from "@golem/corpo";
import { prepararCliente, TESTE, uuidOffline } from "../../../ferramentas/jogo-de-teste.ts";
import { porModpack, tirarModpack } from "../../../ferramentas/modpack.ts";
import { JAR_DO_SERVIDOR, JAVA, acharJava, lugaresDoJava } from "../../../ferramentas/instalacao/pecas.ts";
import { preparar, SERVIDOR_REAL } from "../../../ferramentas/servidor.ts";
import {
	type Escolhas, escreverConfig, escreverEquipe, lerEscolhas, type Lugar, MAX_GOLEMS, type Modo, nomesDosGolems, pastaDoChefe, pastaDoGolem, pastaDoJogo, type Pastas, quemFez, salvarEscolhas,
} from "./configuracao.ts";
import { Conversa, type Mensagem } from "./conversa.ts";
import { semEconomia } from "./economia.ts";
import type { Recado } from "./guarda.ts";
import { prepararJogoParaLan, recusado, temGuard, trazerMemoria, uuidDoDono } from "./lan.ts";

export type Estado = "desligado" | "ligando" | "ligado" | "fora" | "erro";
export interface Luz { estado: Estado; texto: string }
/** O número é o do Golem: `jogo0` e `golem0` são do primeiro. */
export type Peca = "mundo" | "chefe" | `jogo${number}` | `golem${number}`;
const numeroDe = (p: Peca) => Number(/\d+$/.exec(p)?.[0] ?? 0);
const APAGADA: Luz = { estado: "desligado", texto: "" };
/** Para quem é um pedido que não é para um Golem só. */
export const TODOS = "Todos", CHEFE = "Chefe";

export interface UmGolem { nome: string; jogo: Luz; golem: Luz; retrato: Retrato | undefined }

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

/** Um erro que já vem em palavras de quem não programa. */
class Explicado extends Error {}

export async function portaLivre(primeira: number): Promise<number> {
	const livre = (p: number) => new Promise<boolean>((ok) => {
		const s = createServer().once("error", () => ok(false));
		s.listen(p, "127.0.0.1", () => s.close(() => ok(true)));
	});
	for (let p = primeira; p < primeira + 20; p++) if (await livre(p)) return p;
	throw new Error(`nenhuma porta livre de ${primeira} a ${primeira + 19}`);
}

const temEula = (arquivo: string) => existsSync(arquivo) && /^eula=true\s*$/m.test(readFileSync(arquivo, "utf8"));

/** O que um deles disse ou fez. */
export type AvisoDe = (Aviso & { de: string }) | Mensagem;

/** O mundo deste computador, o jogo do Golem e o Golem: liga, vigia e desliga. O mundo nunca é apagado. */
export class Casa {
	readonly pastas: Pastas;
	readonly #luzes = new Map<Peca, Luz>();
	readonly #processos: Partial<Record<Peca, ChildProcess>> = {};
	/** Os que este programa mandou fechar: não são um problema. */
	readonly #fechando = new WeakSet<ChildProcess>();
	readonly #jogadores = new Set<string>();
	readonly #ouvintes = new Set<(a: AvisoDe) => void>();
	readonly conversa: Conversa;
	#ligando: Promise<void> | undefined;
	#desligando: Promise<void> | undefined;
	#porta = PORTA_DO_MUNDO;
	readonly #retratos = new Map<number, { quando: number; valor: Promise<Retrato | undefined> }>();
	readonly #pontes = new Map<number, Ponte>();
	/** Quando cada Golem assumido foi avisado de que a pessoa continua no controle. */
	readonly #renovado = new Map<string, number>();
	#lugar: Lugar | undefined;
	#vigiando = false;
	#java: string | undefined;
	#log: WriteStream | undefined;
	readonly #ultimas = new Map<Peca, string[]>();

	constructor(pastas: Pastas) {
		this.pastas = pastas;
		this.conversa = new Conversa(join(pastas.dados, "conversa.jsonl"));
	}

	get escolhas(): Escolhas { return lerEscolhas(this.pastas.dados); }
	/** `true` se há algo aberto por este programa, ou a caminho. */
	get ocupada(): boolean { return !!(this.#ligando || this.#desligando || Object.keys(this.#processos).length > 0); }
	/** Quem configurou o Golem à mão cuida do servidor e do jogo dele. */
	get propria(): boolean { return quemFez(this.pastas.dados, this.escolhas) !== "pessoa"; }
	get #servidor(): string { return join(this.pastas.casa, "servidor"); }
	/** Quem escreveu o arquivo à mão cuida de um Golem só por aqui. */
	get nomes(): string[] { return nomesDosGolems(this.propria ? this.escolhas.golems : 1); }
	/** O mundo em que os Golems jogam. */
	get endereco(): string { return this.escolhas.lan?.endereco ?? `127.0.0.1:${this.#porta}`; }
	/** O arquivo da porta de um Golem, ou do chefe. */
	portaDe(nome: string): string {
		if (nome === CHEFE) return join(pastaDoChefe(this.pastas.dados), "porta.json");
		const i = this.nomes.indexOf(nome);
		if (i < 0) throw new Error("não conheço esse Golem");
		return join(pastaDoGolem(this.pastas.dados, i), "porta.json");
	}
	#luz(p: Peca): Luz { return this.#luzes.get(p) ?? APAGADA; }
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

	/** Uma pessoa joga por um deles, ou devolve o controle. O Golem larga o corpo antes de o jogo aceitar o teclado dela. */
	async assumir(nome: string, sim: boolean): Promise<void> {
		const { i, ponte } = this.#ponteDe(nome);
		const avisar = () => chamarPorta(this.portaDe(nome), "POST /assumir", { sim }).catch((e: unknown) => {
			// Com o jogo aberto e o Golem desligado, não há com quem disputar o corpo.
			if (!(e instanceof SemContato) || this.#processos[`golem${i}`]) throw e;
		});
		if (!sim) {
			await ponte.chamar("golem.controle", { acao: "soltar" }).catch(() => undefined);
			await avisar();
			return;
		}
		await avisar();
		this.#renovado.set(nome, Date.now());
		try {
			await ponte.chamar("golem.controle", { acao: "assumir" });
		} catch (e) {
			await chamarPorta(this.portaDe(nome), "POST /assumir", { sim: false }).catch(() => undefined);
			throw (e as ErroDaPonte).codigo === "unknown_method" ? new Error("o jogo dele foi aberto antes desta novidade: desligue e ligue de novo") : e;
		}
	}

	/** O teclado e o mouse de quem assumiu, na ordem em que chegaram. */
	async usar(nome: string, e: unknown[]): Promise<unknown> {
		const { ponte } = this.#ponteDe(nome);
		const r = await ponte.chamar<{ ligado: boolean; tela: boolean }>("golem.controle", { acao: "usar", e });
		if (r.ligado && Date.now() - (this.#renovado.get(nome) ?? 0) > 2_000) {
			this.#renovado.set(nome, Date.now());
			void chamarPorta(this.portaDe(nome), "POST /assumir", { sim: true }).catch(() => undefined);
		}
		return r;
	}

	#ponteDe(nome: string): { i: number; ponte: Ponte } {
		const i = this.nomes.indexOf(nome);
		const ponte = this.#pontes.get(i);
		if (!ponte || !this.#processos[`jogo${i}`]) throw new Error("o jogo dele não está aberto por este programa");
		return { i, ponte };
	}

	avisos(ouvinte: (a: AvisoDe) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => this.#ouvintes.delete(ouvinte);
	}

	retrato(i = 0): Promise<Retrato | undefined> {
		// Várias janelas perguntam ao mesmo tempo, e cada retrato custa uma consulta ao jogo.
		const antes = this.#retratos.get(i);
		if (antes && Date.now() - antes.quando <= 1000) return antes.valor;
		const valor = chamarPorta<Retrato>(join(pastaDoGolem(this.pastas.dados, i), "porta.json"), "GET /retrato", undefined, 5000).catch(() => undefined);
		this.#retratos.set(i, { quando: Date.now(), valor });
		return valor;
	}

	async estado() {
		const e = this.escolhas;
		const golems = await Promise.all(this.nomes.map(async (nome, i): Promise<UmGolem> => {
			// O que outro programa deixou aberto só interessa no primeiro: os outros são só daqui.
			const retrato = i === 0 || this.#processos[`golem${i}`] ? await this.retrato(i) : undefined;
			const golem = { ...this.#luz(`golem${i}`) };
			if (retrato && !this.#processos[`golem${i}`]) Object.assign(golem, { estado: "fora", texto: "Ligado por fora deste programa. Para desligar, feche a janela em que ele foi aberto." });
			else if (retrato && golem.estado === "ligado") golem.texto = retrato.pausado ? "Parado. O trabalho está guardado." : retrato.atividade;
			return { nome, jogo: this.#luz(`jogo${i}`), golem, retrato };
		}));
		const [r] = golems.map((g) => g.retrato);
		// "modo autônomo" também pode vir pelo chat do jogo.
		if (golems.length === 1 && r && this.#processos.golem0 && r.modo !== e.modo) salvarEscolhas(this.pastas.dados, { ...e, modo: r.modo });
		return {
			mundo: this.#luz("mundo"), golems, ...(golems.length > 1 ? { chefe: this.#luz("chefe") } : {}),
			propria: this.propria, mudando: this.#desligando ? "desligando" : this.#ligando ? "ligando" : undefined, lan: e.lan,
			endereco: `127.0.0.1${this.#porta === PORTA_DO_MUNDO ? "" : `:${this.#porta}`}`, jogadores: [...this.#jogadores], modo: (golems.length === 1 ? r?.modo : undefined) ?? e.modo,
		};
	}

	ligar(): Promise<void> {
		if (this.#desligando) throw new Error("ainda estou desligando; espere um pouco");
		return this.#ligando ??= this.#ligar().finally(() => { this.#ligando = undefined; });
	}

	async #ligar(): Promise<void> {
		if (!this.propria) {
			if ((await this.estado()).golems[0]!.golem.estado !== "fora") await this.#passo("golem0", "O Golem está acordando.", () => this.#abrirGolem(0));
			return;
		}
		const e = this.escolhas;
		const { dono } = e;
		if (dono === undefined) throw new Error("falta o seu nome no Minecraft");
		if (e.lan) {
			await this.#largarFechados();
			this.#luzes.set("mundo", { estado: "fora", texto: `“${e.lan.nome}”, na rede. Quem cuida dele é quem o abriu.` });
		} else {
			// Sem o mundo, os jogos ficaram na tela de "conexão perdida": abre outros.
			if (!this.#processos.mundo) for (const [i] of this.nomes.entries()) for (const p of [`golem${i}`, `jogo${i}`] as const) await this.#fechar(p);
			if (!await this.#passo("mundo", "Abrindo o mundo. Na primeira vez ele ainda vai ser criado.", () => this.#abrirMundo(dono))) return;
		}
		const um = async (i: number) => {
			const jogo = await this.#passo(`jogo${i}`, "Abrindo o jogo dele. Leva 1 ou 2 minutos.", () => this.#abrirJogo(i, this.endereco));
			if (!jogo) return false;
			if (i === 0) {
				this.#lugar = e.lan ? await this.#conhecerLugar(dono) : undefined;
				const novas = escreverConfig(this.pastas, { ...this.escolhas, dono }, undefined, this.#lugar);
				escreverEquipe(this.pastas, { ...novas, dono }, undefined, this.#lugar);
			}
			return true;
		};
		const acordar = async (i: number) => {
			if (i === 0 && (await this.estado()).golems[0]!.golem.estado === "fora") return;
			const { lan } = e;
			const ponte = this.#pontes.get(i);
			await this.#passo(`golem${i}`, "Está acordando.", async () => {
				// A porta muda a cada vez que abrem o mundo, e a memória dele tem o nome do endereço.
				if (lan && ponte) await trazerMemoria(ponte, pastaDoGolem(this.pastas.dados, i), lan.nome);
				return this.#abrirGolem(i);
			});
		};
		// O primeiro vai na frente: na primeira vez é ele que prepara o jogo para os outros.
		if (!await um(0)) return;
		await Promise.all([acordar(0), ...this.nomes.slice(1).map(async (_, k) => { if (await um(k + 1)) await acordar(k + 1); })]);
		if (e.lan) void this.#vigiarLan();
		if (this.nomes.length > 1) await this.#passo("chefe", "Quem divide o trabalho entre eles está acordando.", () => this.#abrirChefe());
	}

	/** Muda quantos jogam juntos, com tudo aberto ou não. */
	mudarQuantos(quantos: number): Promise<void> {
		if (!Number.isInteger(quantos) || quantos < 1 || quantos > MAX_GOLEMS) throw new Error(`dá para ter de 1 a ${MAX_GOLEMS} Golems`);
		if (!this.propria) throw new Error("o seu data/golem.json foi escrito à mão: por aqui dá para ligar só ele");
		if (this.#ligando || this.#desligando) throw new Error("espere terminar de ligar ou desligar");
		const antes = this.nomes.length;
		if (quantos === antes) return Promise.resolve();
		salvarEscolhas(this.pastas.dados, { ...this.escolhas, golems: quantos });
		if (!this.#processos.jogo0) return Promise.resolve();
		return this.#ligando = (async () => {
			// O chefe e a pasta comum só entram na configuração de quem religa.
			await this.#fechar("chefe");
			for (let i = quantos; i < antes; i++) for (const p of [`golem${i}`, `jogo${i}`] as const) await this.#fechar(p);
			if (antes === 1 || quantos === 1) await this.#fechar("golem0");
			await this.#ligar();
		})().finally(() => { this.#ligando = undefined; });
	}

	/**
	 * Muda quem manda neles. No mundo de um amigo dá para trocar com tudo aberto: só os Golems e o chefe religam, sem
	 * sair do jogo, e cada um volta ao que fazia. No mundo da casa, é o servidor que confere quem é o dono.
	 */
	mudarDonos(dono: string, amigos: readonly string[]): Promise<void> {
		const e = this.escolhas;
		const igual = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && a.every((x, i) => x === b[i]);
		if (e.dono === dono && igual(e.amigos, amigos)) return Promise.resolve();
		const aberto = Object.keys(this.#processos).length > 0;
		if (this.#ligando || this.#desligando) throw new Error("espere terminar de ligar ou desligar");
		if (aberto && !e.lan) throw new Error("desligue tudo antes de trocar o nome: é o mundo que confere quem é o dono");
		const { amigos: _, ...resto } = e;
		salvarEscolhas(this.pastas.dados, { ...resto, dono, ...(amigos.length > 0 ? { amigos: [...amigos] } : {}) });
		if (!aberto) return Promise.resolve();
		return this.#ligando = (async () => {
			await this.#fechar("chefe");
			await Promise.all(this.nomes.map((_, i) => this.#fechar(`golem${i}`)));
			await this.#ligar();
		})().finally(() => { this.#ligando = undefined; });
	}

	async #passo(peca: Peca, texto: string, abrir: () => Promise<string>): Promise<boolean> {
		if (this.#processos[peca]) return true;
		if (this.#desligando) return false;
		this.#luzes.set(peca, { estado: "ligando", texto });
		try {
			this.#luzes.set(peca, { estado: "ligado", texto: await abrir() });
			return true;
		} catch (e) {
			this.#anotar(peca, (e as Error).stack ?? String(e));
			await this.#fechar(peca);
			this.#luzes.set(peca, this.#desligando ? APAGADA : { estado: "erro", texto: e instanceof Explicado ? e.message : explicar((e as Error).message) });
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
		writeFileSync(join(pasta, "config", "golem-guard.json"), JSON.stringify({ golems: nomesDosGolems(MAX_GOLEMS).map(uuidOffline), owners: [dono, ...(this.escolhas.amigos ?? [])].map(uuidOffline), killCooldownSeconds: 0, tpCooldownSeconds: 0 }));
		const propriedades = join(pasta, "server.properties");
		// O endereço é o que segura os outros de fora: sem conferir contas, este mundo não pode ficar aberto à rede.
		writeFileSync(propriedades, readFileSync(propriedades, "utf8").replace(/^server-port=.*$/m, `server-port=${this.#porta}`).replace(/^server-ip=.*$/m, "server-ip=127.0.0.1"));
		this.#jogadores.clear();
		await this.#guardar("mundo", ["servidor", pasta], (linha) => {
			const [, nome, fez] = /\]: (?:System chat: )?(\w{1,16}) (joined|left) the game/.exec(linha) ?? [];
			if (!nome || nomesDosGolems(MAX_GOLEMS).includes(nome)) return;
			if (fez === "joined") this.#jogadores.add(nome);
			else this.#jogadores.delete(nome);
		});
		return "Aberto e salvando sozinho.";
	}

	/** O que se descobre de um mundo de outra pessoa depois de entrar nele. */
	async #conhecerLugar(dono: string): Promise<Lugar> {
		const ponte = this.#pontes.get(0)!;
		// Longe do Golem não dá para saber o UUID; aí vale o nome, que é o que o chat traz.
		const [guard, uuid] = await Promise.all([temGuard(ponte).catch(() => false), uuidDoDono(ponte, dono).catch(() => undefined)]);
		return { guard, ...(uuid ? { uuidDoDono: uuid } : {}), ...(this.jar ? { jar: this.jar } : {}) };
	}

	/** Fecha os Golems que o mundo da rede deixou de fora, e diz por quê. */
	async #largarFechados(): Promise<void> {
		await Promise.all(this.nomes.map(async (_, i) => {
			const ponte = this.#pontes.get(i);
			const motivo = ponte && this.#processos[`jogo${i}`] && await recusado(ponte, pastaDoJogo(this.pastas.casa, i));
			if (!motivo) return;
			await this.#fechar(`golem${i}`);
			await this.#fechar(`jogo${i}`);
			this.#luzes.set(`jogo${i}`, { estado: "erro", texto: motivo.frase });
		}));
	}

	/** O mundo é de outra pessoa: pode fechar a qualquer hora. */
	async #vigiarLan(): Promise<void> {
		if (this.#vigiando) return;
		this.#vigiando = true;
		while (Object.keys(this.#processos).some((p) => p.startsWith("jogo"))) {
			await esperar(5_000);
			if (!this.#ligando && !this.#desligando) await this.#largarFechados().catch(() => undefined);
		}
		this.#vigiando = false;
	}

	async #abrirJogo(i: number, endereco: string): Promise<string> {
		const peca: Peca = `jogo${i}`;
		const pasta = pastaDoJogo(this.pastas.casa, i);
		const nome = this.nomes[i]!;
		if (this.java) process.env.JAVA_HOME = this.java;
		const configuracao = join(pasta, "config", "mcpfabric.config.json");
		const antes = existsSync(configuracao) ? readFileSync(configuracao, "utf8") : undefined;
		// Cada um procura a partir de um lugar seu: abrindo juntos, dois achariam livre a mesma porta.
		const porta = await portaLivre(PORTA_DA_PONTE + i * 20);
		let ponte = await prepararCliente(pasta, porta, 8);
		// Pela metade ele derruba o jogo: sem internet na primeira vez, abre sem nada dele.
		const comModpack = this.escolhas.modpack && await porModpack(pasta).then(() => true, (e) => { console.error(e); return false; });
		if (!comModpack) await tirarModpack(pasta);
		if (antes) {
			// O nome que o Golem dá ao mundo sai deste segredo: com outro, ele esqueceria tudo o que aprendeu aqui.
			writeFileSync(configuracao, JSON.stringify({ ...JSON.parse(antes) as object, port: porta }));
			ponte = await Ponte.daConfiguracao(configuracao);
		}
		this.#pontes.set(i, ponte);
		const naRede = this.escolhas.lan !== undefined;
		if (naRede) await prepararJogoParaLan(pasta);
		await this.#guardar(peca, ["jogo", pasta, endereco, nome], undefined, {
			ORG_GRADLE_PROJECT_casaEndereco: endereco, ORG_GRADLE_PROJECT_casaNome: nome,
			ORG_GRADLE_PROJECT_casaPasta: relative(join(this.pastas.raiz, "mods", "cliente-dev"), pasta).replaceAll("\\", "/"),
		});
		const p = this.#processos[peca];
		for (const fim = Date.now() + PRAZO_DO_JOGO; ; await esperar(1000)) {
			if (!p || p.exitCode !== null) throw new Error("o jogo fechou antes de entrar no mundo");
			if ((await ponte.chamar<{ player: string }>("session.info").catch(() => undefined))?.player === nome) break;
			const nao = naRede && await recusado(ponte, pasta);
			if (nao) throw new Explicado(nao.frase);
			if (Date.now() > fim) throw new Error("o jogo não entrou no mundo a tempo");
		}
		return this.escolhas.esconder ? "Dentro do mundo. Veja na aba Câmeras." : "Dentro do mundo. É uma janela pequena: pode minimizar, mas não feche.";
	}

	async #abrirGolem(i: number): Promise<string> {
		const { raiz, dados } = this.pastas;
		const nome = this.nomes[i]!;
		await this.#abrirPrograma(`golem${i}`, join(raiz, "apps", "golem", "src", "main.ts"), ["--config", join(pastaDoGolem(dados, i), "golem.json"), "--modo", this.escolhas.modo], async () => {
			this.#retratos.delete(i);
			return await this.retrato(i) !== undefined;
		});
		void this.#acompanhar(`golem${i}`, nome);
		return "Pronto para trabalhar.";
	}

	async #abrirChefe(): Promise<string> {
		await this.#abrirPrograma("chefe", join(this.pastas.raiz, "apps", "chefe", "src", "main.ts"), ["--config", join(pastaDoChefe(this.pastas.dados), "chefe.json")],
			() => chamarPorta(this.portaDe(CHEFE), "GET /retrato", undefined, 5000).then(() => true, () => false));
		void this.#acompanhar("chefe", CHEFE);
		return "Divide o trabalho entre eles. Peça uma vila, por exemplo.";
	}

	async #abrirPrograma(peca: Peca, programa: string, args: string[], pronto: () => Promise<boolean>): Promise<void> {
		const ultimas: string[] = [];
		this.#ultimas.set(peca, ultimas);
		const p = this.#abrir(peca, programa, args);
		for (const fim = Date.now() + PRAZO_DO_GOLEM; Date.now() < fim; await esperar(500)) {
			if (p.exitCode !== null) throw new Error(ultimas.find((l) => /^\w*Error: /.test(l))?.replace(/^\w*Error: /, "") ?? ultimas[0] ?? "ele fechou sozinho");
			if (await pronto()) return;
		}
		throw new Error("o Golem não respondeu em 2 minutos");
	}

	/** Abre a guarda e espera o "pronto" dela. */
	#guardar(peca: Peca, args: string[], linha?: (l: string) => void, ambiente?: Record<string, string>): Promise<void> {
		const p = this.#abrir(peca, join(import.meta.dirname, "guarda.ts"), args, ambiente);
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

	#abrir(peca: Peca, programa: string, args: string[], ambiente?: Record<string, string>): ChildProcess {
		// O Windows mata os filhos junto com o pai, a não ser os soltos: estes ainda precisam salvar o mundo.
		const p = fork(programa, args, { cwd: this.pastas.raiz, env: { ...process.env, ...ambiente }, execArgv: [], detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true } as Parameters<typeof fork>[2]);
		this.#processos[peca] = p;
		const cerebro = peca === "chefe" || peca.startsWith("golem");
		if (cerebro) semEconomia(p.pid);
		for (const saida of [p.stdout!, p.stderr!]) createInterface({ input: saida }).on("line", (l) => {
			this.#anotar(peca, l);
			const ultimas = this.#ultimas.get(peca);
			if (cerebro && saida === p.stderr && ultimas && ultimas.length < 40) ultimas.push(l);
		});
		p.on("error", (e) => this.#anotar(peca, e.message));
		p.once("exit", () => {
			if (this.#processos[peca] === p) delete this.#processos[peca];
			if (peca === "mundo") this.#jogadores.clear();
			if (this.#fechando.has(p) || this.#luz(peca).estado !== "ligado") return;
			const nome = peca === "mundo" ? "O mundo" : peca === "chefe" ? "O chefe" : peca.startsWith("jogo") ? "O jogo dele" : "Ele";
			this.#luzes.set(peca, { estado: "erro", texto: `${nome} fechou sozinho. Aperte “Ligar tudo” para abrir de novo.` });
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
		if (peca.startsWith("golem")) this.#retratos.delete(numeroDe(peca));
		this.#luzes.set(peca, APAGADA);
	}

	desligar(): Promise<void> {
		return this.#desligando ??= (async () => {
			const abertas = (comeco: string) => (Object.keys(this.#processos) as Peca[]).filter((p) => p.startsWith(comeco));
			for (const grupo of ["chefe", "golem", "jogo", "mundo"]) await Promise.all(abertas(grupo).map((peca) => {
				this.#luzes.set(peca, { estado: "ligando", texto: peca === "mundo" ? "Salvando o mundo…" : "Fechando…" });
				return this.#fechar(peca);
			}));
			this.#luzes.clear();
			await this.#ligando?.catch(() => undefined);
			this.#jogadores.clear();
		})().finally(() => { this.#desligando = undefined; });
	}

	/** Para valer uma configuração nova. O mundo e os jogos seguem abertos. */
	async religarGolem(): Promise<void> {
		if (!this.#processos.golem0) throw new Error("o Golem não foi ligado por este programa");
		await Promise.all([this.#fechar("chefe"), ...this.nomes.map((_, i) => this.#fechar(`golem${i}`))]);
		await this.ligar();
	}

	/** As falas e o diário de cada um, enquanto ele estiver aberto. */
	async #acompanhar(peca: Peca, de: string): Promise<void> {
		const p = this.#processos[peca];
		let ultimo = "";
		while (p && this.#processos[peca] === p) {
			try {
				const { endereco, token } = JSON.parse(readFileSync(this.portaDe(de), "utf8")) as ArquivoDaPorta;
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
						this.#contar({ ...JSON.parse(dados) as Aviso, de });
					}
				}
			} catch { /* Caiu; tenta de novo enquanto ele estiver aberto. */ }
			await esperar(1000);
		}
	}

	#contar(m: AvisoDe): void {
		if (m.tipo !== "diario") this.conversa.anotar(m as Mensagem);
		for (const o of this.#ouvintes) o(m);
	}

	/** Um pedido escrito na janela: a pergunta e as respostas entram na conversa. */
	async conversar(frase: string, para: string): Promise<{ de: string; resposta: string }[]> {
		this.#contar({ quando: Date.now(), tipo: "meu", texto: frase, de: para });
		try {
			const respostas = await this.pedir(frase, para);
			for (const { de, resposta } of respostas) this.#contar({ quando: Date.now(), tipo: "fala", texto: resposta, de });
			return respostas;
		} catch (e) {
			this.#contar({ quando: Date.now(), tipo: "erro", texto: (e as Error).message, de: para });
			throw e;
		}
	}

	/** Um pedido para um deles, para todos ou para o chefe. */
	async pedir(frase: string, para?: string): Promise<{ de: string; resposta: string }[]> {
		const quem = para === undefined || para === TODOS ? this.nomes : [para];
		const um = async (de: string) => ({ de, resposta: (await chamarPorta<{ resposta: string }>(this.portaDe(de), "POST /pedir", { frase }, 60_000)).resposta });
		if (quem.length === 1) return [await um(quem[0]!)];
		// Quem está desligado não impede os outros de ouvir.
		return Promise.all(quem.map((de) => um(de).catch((e) => ({ de, resposta: `não ouviu: ${(e as Error).message}` }))));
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
	if (await casa.retrato()) await casa.pedir(`modo ${modo}`);
}
