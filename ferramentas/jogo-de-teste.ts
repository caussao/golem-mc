/** Peças das provas no jogo: clientes de desenvolvimento e servidores descartáveis, só neste PC. */
import { type ChildProcess, spawn, spawnSync, type StdioOptions } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync, readdirSync, statSync, type WriteStream } from "node:fs";
import { readdir, readFile, copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { CorpoMcpFabric, Ponte } from "@golem/corpo";
import { ligar, preparar, RAIZ, SERVIDOR_REAL } from "./servidor.ts";

export const TESTE = join(RAIZ, "run", "teste");
/** Tamanho da janela de cada jogo. A galeria de construções pede uma maior, para as fotos. */
const TELA = /^(\d+)x(\d+)$/.exec(process.env.GOLEM_TELA ?? "")?.slice(1).map(Number) ?? [640, 360];
const MCPFABRIC = {
	arquivo: "mcpfabric-1.2.0+26.4.1.jar",
	url: "https://cdn.modrinth.com/data/eA63YgUh/versions/d1FCB0ot/mcpfabric-1.2.0%2B26.4.1.jar",
	sha512: "b882a3c3b0a638a48278a9500d84837d4bfc322ed9820777363cbc863d08c0d5edb3ca7e0c9c7125576c6958e586121511ce50812df4e1c6e1eb393c0c68c906",
};

/** O UUID que um servidor sem autenticação dá a um nome. */
export function uuidOffline(nome: string): string {
	const h = createHash("md5").update(`OfflinePlayer:${nome}`).digest();
	h[6] = (h[6]! & 0x0f) | 0x30;
	h[8] = (h[8]! & 0x3f) | 0x80;
	return h.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/**
 * Gráficos leves: ninguém joga nesta janela, só assiste. Medido em três pares de jogos simultâneos: andando, 20% menos
 * processador e 81% menos placa de vídeo. `maxFps` em 30 poupa mais metade: o mod atende os pedidos do Golem entre um
 * quadro e outro. Menos de 20 não serve: o jogo juntaria dois tiques num quadro só.
 */
const GRAFICOS_LEVES = [
	"enableVsync:false", 'renderClouds:"false"', "particles:2", "entityShadows:false", "ao:false", "mipmapLevels:0", "biomeBlendRadius:0",
	"chunkSectionFadeInTime:0.0", "menuBackgroundBlurriness:0",
];

export async function prepararCliente(pasta: string, porta: number, visao = 6): Promise<Ponte> {
	await mkdir(join(pasta, "mods"), { recursive: true });
	await mkdir(join(pasta, "config"), { recursive: true });
	const jar = join(pasta, "mods", MCPFABRIC.arquivo);
	if (!existsSync(jar)) {
		const dados = Buffer.from(await (await fetch(MCPFABRIC.url)).arrayBuffer());
		if (createHash("sha512").update(dados).digest("hex") !== MCPFABRIC.sha512) throw new Error("MCPFabric corrompido");
		await writeFile(jar, dados);
	}
	const token = createHash("sha256").update(randomBytes(32)).digest("hex");
	const arquivo = join(pasta, "config", "mcpfabric.config.json");
	// Com outra chave o mesmo mundo ganha outro nome, e quem continua um ensaio não acha a memória dele.
	const { worldIdKey } = JSON.parse(await readFile(arquivo, "utf8").catch(() => "{}")) as { worldIdKey?: string };
	await writeFile(arquivo, JSON.stringify({
		port: porta,
		token,
		...(worldIdKey ? { worldIdKey } : {}),
		// Sem isto, este cliente tomaria o lugar do jogo do dono na descoberta do MCPFabric.
		writeDiscoveryFile: false,
		enableWorldWrite: false,
	}));
	await writeFile(join(pasta, "options.txt"), [
		"onboardAccessibility:false", "skipMultiplayerWarning:true", "joinedFirstServer:true", "tutorialStep:none",
		"pauseOnLostFocus:false", "narrator:0", `renderDistance:${visao}`, "simulationDistance:5", "maxFps:30", "soundCategory_master:0.0",
		...GRAFICOS_LEVES,
	].join("\n"));
	return new Ponte(`http://127.0.0.1:${porta}`, token);
}

/** Nome do jogador e porta de cada cliente, como em mods/cliente-dev/build.gradle. */
function quemE(nome: string): [string, number] {
	const n = Number(/^Mundo(\d+)$/.exec(nome)?.[1] ?? 0);
	return n === 0 ? [nome, 25590] : n <= 9 ? ["Golem", 25600 + n] : [`Golem${n - 9}`, 25610];
}

/** O arquivo mais novo de uma pasta, em ms. Zero se ela não existe. */
function maisNovo(pasta: string): number {
	if (!existsSync(pasta)) return 0;
	return Math.max(0, ...readdirSync(pasta, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => statSync(join(f.parentPath, f.name)).mtimeMs));
}

/** O que o Gradle já deixou pronto. `undefined`: algo falta ou mudou, e ele precisa rodar de novo. */
export function semGradle(nomes: readonly string[], casa?: { endereco: string; pasta: string; nome: string }): { java: string; opcoes: string[]; pasta: string }[] | undefined {
	const mods = join(RAIZ, "mods");
	const daqui = join(mods, "cliente-dev");
	const java = join(process.env.JAVA_HOME ?? "", "bin", process.platform === "win32" ? "java.exe" : "java");
	const config = join(mods, ".gradle/loom-cache/projects/cliente-dev/launch.cfg");
	const argumentos = nomes.map((n) => join(daqui, "build/loom-cache/argFiles", `runCliente${n}`));
	if (!process.env.JAVA_HOME || ![java, config, ...argumentos].every((f) => existsSync(f))) return undefined;
	if (maisNovo(join(daqui, "src")) > Math.max(maisNovo(join(daqui, "build/classes")), maisNovo(join(daqui, "build/resources"))) || statSync(join(mods, "gradle.properties")).mtimeMs > Math.min(...argumentos.map((a) => statSync(a).mtimeMs))) return undefined;
	return nomes.map((nome, i) => {
		const [jogador, porta] = quemE(nome);
		const pasta = casa?.pasta ?? join(TESTE, nome.toLowerCase());
		return { java, pasta, opcoes: [`-Dfabric.dli.config=${config}`, "-Dfabric.dli.env=client", "-Dfabric.dli.main=net.fabricmc.loader.impl.launch.knot.KnotClient", `@${argumentos[i]}`,
			"-XX:StackShadowPages=32", "--sun-misc-unsafe-memory-access=allow", "--enable-native-access=ALL-UNNAMED", "-Xmx2G", "-Dfile.encoding=UTF-8", "net.fabricmc.devlaunchinjector.Main",
			"--username", casa?.nome ?? jogador, "--width", String(TELA[0]), "--height", String(TELA[1]), "--quickPlayMultiplayer", casa?.endereco ?? `127.0.0.1:${porta}`] };
	});
}

/** Abre os clientes pelo nome da tarefa em mods/cliente-dev: `Golem`, `Dono`, `Mundo1`… */
export function abrirClientes(nomes: readonly string[]): ChildProcess {
	// Um Gradle por jogo leva mais de um minuto só para começar; depois da primeira vez, não faz falta.
	const prontos = semGradle(nomes);
	if (prontos) return spawn(process.execPath, [join(RAIZ, "ferramentas/clientes.cjs"), JSON.stringify(prontos)], { cwd: RAIZ, stdio: ["ignore", "ignore", "inherit"] });
	const opcoes = [...nomes.map((n) => `:cliente-dev:runCliente${n}`), "--continue", `--max-workers=${nomes.length + 2}`, "--console=plain", "-q"];
	const mods = join(RAIZ, "mods");
	const saida: StdioOptions = ["ignore", "ignore", "inherit"];
	if (process.platform !== "win32") return spawn("./gradlew", opcoes, { cwd: mods, stdio: saida });
	// .bat só abre pelo cmd; as aspas externas são exigidas pelo /s.
	return spawn("cmd.exe", ["/d", "/s", "/c", `""${join(mods, "gradlew.bat")}" ${opcoes.join(" ")}"`], {
		cwd: mods, stdio: saida, windowsVerbatimArguments: true,
	});
}

/** Uma equipe de qualquer tamanho no servidor da vaga. Usa o que o Gradle preparou para o programa. */
function abrirEquipe(jogos: readonly (readonly [nome: string, pasta: string])[], vaga: number): ChildProcess {
	const prontos = jogos.flatMap(([nome, pasta]) => semGradle(["Casa"], { nome, pasta, endereco: `127.0.0.1:${25600 + vaga}` }) ?? []);
	if (prontos.length < jogos.length) throw new Error("abra o programa uma vez antes, para o Gradle preparar o jogo, e defina JAVA_HOME");
	return spawn(process.execPath, [join(RAIZ, "ferramentas/clientes.cjs"), JSON.stringify(prontos)], { cwd: RAIZ, stdio: ["ignore", "ignore", "inherit"] });
}

/** Diz ao painel de câmeras o que cada jogo está mostrando e onde está o diário. */
export async function anotarVaga(vaga: number, titulo: string, diario: string): Promise<void> {
	await writeFile(join(TESTE, "diarios", `vaga-${vaga}.json`), JSON.stringify({ titulo, diario }));
}

export function fechar(p: ChildProcess): void {
	if (p.exitCode !== null || p.pid === undefined) return;
	// Encerrar o gradlew cancela a tarefa, e o Gradle fecha o jogo que ele abriu.
	if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" });
	else p.kill();
}

export async function esperarNoMundo(ponte: Ponte, nome: string, clientes?: ChildProcess): Promise<void> {
	for (const limite = Date.now() + 600_000; Date.now() < limite; await esperar(1_000)) {
		if (clientes?.exitCode != null) throw new Error("os clientes fecharam antes de entrar no servidor");
		const s = await ponte.chamar<{ player: string }>("session.info").catch(() => undefined);
		if (s?.player === nome) return;
	}
	throw new Error(`${nome} não entrou no servidor em 10 minutos; veja logs/latest.log na pasta do cliente em run/teste`);
}

/** Salva e desliga; se não responder em 30 s, encerra. */
export async function desligar(servidor: ChildProcess | undefined): Promise<void> {
	if (!servidor || servidor.exitCode !== null) return;
	const saiu = new Promise((ok) => servidor.once("exit", ok));
	servidor.stdin!.write("stop\n");
	await Promise.race([saiu, esperar(30_000, undefined, { ref: false })]);
	if (servidor.exitCode === null) servidor.kill();
}

/** Um servidor descartável com mundo novo. A vaga N usa a porta 25600+N, a do cliente `MundoN`. */
export async function prepararMundo(vaga: number, semente: string, extras: Record<string, string> = {}, golems: readonly string[] = ["Golem"], continuar = false): Promise<string> {
	const pasta = join(TESTE, `servidor${vaga}`);
	const modelo = join(TESTE, "servidor");
	if (!existsSync(pasta) && existsSync(join(modelo, "versions"))) {
		// Poupa baixar o jogo de novo para cada vaga.
		await mkdir(pasta, { recursive: true });
		for (const p of ["versions", "libraries", ".fabric"]) if (existsSync(join(modelo, p))) await cp(join(modelo, p), join(pasta, p), { recursive: true });
	}
	for (const p of continuar ? ["server.properties"] : ["world", "server.properties"]) await rm(join(pasta, p), { recursive: true, force: true });
	await preparar({
		pasta, golems: golems.map(uuidOffline),
		propriedades: {
			...SERVIDOR_REAL.propriedades, "online-mode": "false", "white-list": "false", "enforce-whitelist": "false",
			"server-port": String(25600 + vaga), "level-seed": semente, "view-distance": "8", "simulation-distance": "6", ...extras,
		},
	});
	const eula = join(SERVIDOR_REAL.pasta, "eula.txt");
	if (existsSync(eula)) await copyFile(eula, join(pasta, "eula.txt"));
	return pasta;
}

const varint = (n: number) => {
	const b: number[] = [];
	for (n >>>= 0; n > 127; n >>>= 7) b.push((n & 127) | 128);
	return Buffer.from([...b, n]);
};
/** Lê um varint; `undefined` se os bytes ainda não chegaram todos. */
function lerVarint(b: Buffer, em = 0): { valor: number; fim: number } | undefined {
	for (let i = 0, valor = 0; i < 5 && em + i < b.length; i++) {
		valor |= (b[em + i]! & 127) << (7 * i);
		if (b[em + i]! < 128) return { valor, fim: em + i + 1 };
	}
	return undefined;
}
const frase = (s: string) => Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)]);

const SEM_COMPRESSAO = { "network-compression-threshold": "-1" };

/**
 * Um jogador de verdade para o servidor, mas sem jogo aberto: entra pela rede, fala no chat, pega o
 * que jogam para ele e é movido pelo console. Só entra em servidor sem autenticação e sem
 * compressão. Os números abaixo são os da versão 26.4.1 (protocolo 779).
 */
export class JogadorDeRede {
	readonly nome: string;
	readonly uuid: string;
	readonly #rede: Socket;
	#fase: "entrada" | "configuracao" | "jogo" = "entrada";
	#pendente: Buffer = Buffer.alloc(0);
	#onde = [0, 0, 0];
	#motivo: string | undefined;

	private constructor(nome: string, porta: number) {
		this.nome = nome;
		this.uuid = uuidOffline(nome);
		this.#rede = connect(porta, "127.0.0.1");
		this.#rede.on("data", (d: Buffer) => {
			try { this.#receber(d); } catch (e) { this.#cair((e as Error).message); }
		});
		this.#rede.on("error", (e) => this.#cair(e.message));
		this.#rede.on("close", () => this.#cair("o servidor fechou a conexão"));
		const p = Buffer.alloc(2);
		p.writeUInt16BE(porta);
		this.#enviar(0, varint(779), frase("127.0.0.1"), p, varint(2));
		this.#enviar(0, frase(nome), Buffer.from(this.uuid.replaceAll("-", ""), "hex"));
	}

	static async entrar(nome: string, porta: number): Promise<JogadorDeRede> {
		// Logo depois de ligar, o servidor ainda recusa conexões.
		let j = new JogadorDeRede(nome, porta);
		for (const fim = Date.now() + 30_000; j.#fase !== "jogo"; await esperar(100)) {
			if (Date.now() > fim) throw new Error(`${nome} não entrou: ${j.#motivo ?? "sem resposta"}`);
			if (j.#motivo) j = new JogadorDeRede(nome, porta);
		}
		return j;
	}

	/** Por que saiu do servidor, se saiu. */
	get caiu(): string | undefined { return this.#motivo; }

	/** Fala no chat. Com barra na frente, é um comando. */
	falar(texto: string): void {
		if (this.#motivo) throw new Error(`${this.nome} saiu do servidor: ${this.#motivo}`);
		if (texto.startsWith("/")) return this.#enviar(7, frase(texto.slice(1)));
		const hora = Buffer.alloc(8);
		hora.writeBigInt64BE(BigInt(Date.now()));
		// Sem assinatura e sem confirmar mensagens lidas: basta em servidor de teste.
		this.#enviar(9, frase(texto), hora, Buffer.alloc(8 + 1 + 1 + 3 + 1));
	}

	sair(): void { this.#rede.destroy(); }

	#cair(motivo: string): void {
		this.#motivo ??= motivo;
		this.#rede.destroy();
	}

	#enviar(id: number, ...partes: Buffer[]): void {
		const corpo = Buffer.concat([varint(id), ...partes]);
		this.#rede.write(Buffer.concat([varint(corpo.length), corpo]));
	}

	#receber(dados: Buffer): void {
		this.#pendente = Buffer.concat([this.#pendente, dados]);
		for (let t; (t = lerVarint(this.#pendente)) && this.#pendente.length >= t.fim + t.valor; ) {
			const corpo = this.#pendente.subarray(t.fim, t.fim + t.valor);
			this.#pendente = this.#pendente.subarray(t.fim + t.valor);
			const id = lerVarint(corpo)!;
			this.#tratar(id.valor, corpo.subarray(id.fim));
		}
	}

	#tratar(id: number, d: Buffer): void {
		if (this.#fase === "entrada") {
			if (id === 0) this.#cair(d.toString("utf8", 1));
			else if (id === 4) this.#enviar(2, varint(lerVarint(d)!.valor), Buffer.from([0]));
			else if (id === 2) {
				this.#enviar(3);
				this.#fase = "configuracao";
				this.#enviar(0, frase("pt_br"), Buffer.from([2, 0, 1, 0, 1, 0, 1, 2]));
			}
		} else if (this.#fase === "configuracao") {
			if (id === 2) this.#cair(d.toString("utf8"));
			else if (id === 4) this.#enviar(4, d);
			else if (id === 5) this.#enviar(5, d);
			else if (id === 15) this.#enviar(7, varint(0));
			else if (id === 3) {
				this.#enviar(3);
				this.#fase = "jogo";
			}
		} else if (id === 33) this.#cair(d.toString("utf8"));
		else if (id === 46) this.#enviar(28, d);
		else if (id === 63) this.#enviar(45, d);
		else if (id === 12) this.#enviar(11, Buffer.from([0x41, 0x10, 0, 0]));
		else if (id === 74) {
			// Aceita a posição que o servidor deu. Cada eixo pode vir inteiro ou como diferença: quem diz é o número do fim.
			const n = lerVarint(d)!;
			const relativos = d.readInt32BE(d.length - 4);
			const posicao = Buffer.alloc(24);
			this.#onde = this.#onde.map((antes, i) => d.readDoubleBE(n.fim + i * 8) + (relativos & (1 << i) ? antes : 0));
			this.#onde.forEach((v, i) => posicao.writeDoubleBE(v, i * 8));
			this.#enviar(0, d.subarray(0, n.fim), posicao, Buffer.alloc(8));
			this.#enviar(44);
		}
	}
}

/** A vaga em que cabem três Golems no mesmo mundo: os jogos `Mundo10` a `Mundo12` entram no servidor da 10. */
export const VAGA_DA_EQUIPE = 10;
export const EQUIPE = ["Golem1", "Golem2", "Golem3"] as const;
/** Daqui para cima, cada vaga aceita uma equipe de qualquer tamanho. Deixe cinco números entre uma e outra. */
export const VAGAS_DE_ENSAIO = 200;

export interface OpcoesDoMundo {
	vaga: number;
	/** Um jogo para cada. Sem dizer, é um só, chamado `Golem`. Com `VAGA_DA_EQUIPE`, os primeiros de `EQUIPE`. */
	golems?: readonly string[];
	semente: string;
	/** Entram pela rede, em modo criativo: nenhum monstro os incomoda. */
	jogadores: readonly string[];
	/** Quem o servidor deixa usar `/golem`. */
	donos: readonly string[];
	propriedades?: Record<string, string>;
	/** Segue no mundo da última vez, em vez de criar outro. */
	continuar?: boolean;
	/** Como um mundo aberto na LAN: sem o golem-guard. */
	semGuard?: boolean;
	/** Nome do arquivo em `run/teste/diarios`, sem o final. Aparece também no painel de câmeras. */
	diario: string;
}

/** Espera até `pronto` valer. Uma falha passageira da ponte conta como "ainda não". */
export async function ate(segundos: number, pronto: () => Promise<boolean> | boolean, cada = 150): Promise<boolean> {
	for (const fim = Date.now() + segundos * 1000; Date.now() < fim; await esperar(cada)) {
		if (await Promise.resolve().then(pronto).catch(() => false)) return true;
	}
	return false;
}

/** Um servidor com mundo novo, um jogo aberto para cada Golem e os outros jogadores pela rede. */
export class MundoDeTeste {
	readonly vaga: number;
	/** Do jogo do (primeiro) Golem. O programa principal lê a ponte daqui. */
	readonly pastaDoCliente: string;
	/** A de cada Golem. */
	readonly pastas = new Map<string, string>();
	readonly jogadores = new Map<string, JogadorDeRede>();
	corpo!: CorpoMcpFabric;
	#ponte!: Ponte;
	readonly #diario: WriteStream;
	readonly #inicio = Date.now();
	#servidor: ChildProcess | undefined;
	#cliente: ChildProcess | undefined;
	readonly #ouvintes = new Set<(linha: string) => void>();
	/** Uma pergunta por vez: duas parecidas ao mesmo tempo ficariam com a mesma resposta. */
	#perguntas: Promise<unknown> = Promise.resolve();

	private constructor(vaga: number, diario: string) {
		this.vaga = vaga;
		this.pastaDoCliente = join(TESTE, `mundo${vaga}`);
		this.#diario = createWriteStream(join(TESTE, "diarios", `${diario}.log`));
	}

	static async abrir(o: OpcoesDoMundo): Promise<MundoDeTeste> {
		await mkdir(join(TESTE, "diarios"), { recursive: true });
		const m = new MundoDeTeste(o.vaga, o.diario);
		try {
			const golems = o.golems ?? ["Golem"];
			for (const [i, nome] of golems.entries()) {
				await anotarVaga(o.vaga + i, golems.length > 1 ? `${o.diario}: ${nome}` : o.diario, `${o.diario}.log`);
				m.pastas.set(nome, join(TESTE, `mundo${o.vaga + i}`));
			}
			const pasta = await prepararMundo(o.vaga, o.semente, { ...SEM_COMPRESSAO, ...o.propriedades }, golems, o.continuar);
			if (o.semGuard) for (const f of await readdir(join(pasta, "mods"))) if (f.startsWith("golem-guard-")) await rm(join(pasta, "mods", f));
			await writeFile(join(pasta, "config", "golem-guard.json"), JSON.stringify({
				golems: golems.map(uuidOffline), owners: o.donos.map(uuidOffline), killCooldownSeconds: 0, tpCooldownSeconds: 0,
			}));
			m.#servidor = await ligar(pasta, (l) => {
				if (/WARN|ERROR|Unknown|Incorrect|RECUSADO|NEGADO|<--\[HERE\]/.test(l)) m.anotar(`servidor: ${l}`);
				for (const ouvir of m.#ouvintes) ouvir(l);
			});
			const pontes: Ponte[] = [];
			for (const [i, p] of [...m.pastas.values()].entries()) pontes.push(await prepararCliente(p, 25620 + o.vaga + i, 8));
			m.#ponte = pontes[0]!;
			m.corpo = new CorpoMcpFabric(m.#ponte);
			// De Mundo1 a Mundo9 cada cliente tem o seu servidor: uma equipe ali iria cada um para uma porta.
			m.#cliente = o.vaga < VAGAS_DE_ENSAIO && (o.vaga > 9 || golems.length === 1) ? abrirClientes(golems.map((_, i) => `Mundo${o.vaga + i}`)) : abrirEquipe([...m.pastas], o.vaga);
			for (const nome of o.jogadores) m.jogadores.set(nome, await JogadorDeRede.entrar(nome, 25600 + o.vaga));
			m.comando(...o.jogadores.map((n) => `gamemode creative ${n}`), "gamerule players_sleeping_percentage 1");
			for (const [i, nome] of golems.entries()) await esperarNoMundo(pontes[i]!, nome, m.#cliente);
			return m;
		} catch (e) {
			await m.fechar();
			throw e;
		}
	}

	/** Escreve no diário, com os segundos desde o começo. */
	anotar(texto: string): void {
		this.#diario.write(`${((Date.now() - this.#inicio) / 1000).toFixed(1).padStart(6)}  ${texto}\n`);
	}

	/** O que o jogo do Golem mostra agora, em PNG. */
	async foto(): Promise<Buffer> {
		return Buffer.from((await this.#ponte.chamar<{ base64: string }>("vision.screenshot")).base64, "base64");
	}

	jogador(nome: string): JogadorDeRede {
		return this.jogadores.get(nome) ?? (() => { throw new Error(`${nome} não está neste mundo`); })();
	}

	/** No console do servidor. */
	comando(...cs: string[]): void {
		for (const c of cs) this.#servidor!.stdin!.write(`${c}\n`);
	}

	/** Cada linha que o servidor escrever, até chamar o que isto devolve. */
	ouvir(fazer: (linha: string) => void): () => void {
		this.#ouvintes.add(fazer);
		return () => void this.#ouvintes.delete(fazer);
	}

	/** Manda um comando e espera a linha da resposta. */
	perguntar(comando: string, resposta: RegExp): Promise<RegExpExecArray> {
		const vez = this.#perguntas.then(() => this.#perguntar(comando, resposta));
		this.#perguntas = vez.catch(() => undefined);
		return vez;
	}

	#perguntar(comando: string, resposta: RegExp): Promise<RegExpExecArray> {
		return new Promise((ok, falha) => {
			const acabar = () => { clearTimeout(prazo); this.#ouvintes.delete(ouvir); };
			const prazo = setTimeout(() => { acabar(); falha(new Error(`o servidor não respondeu a "${comando}"`)); }, 10_000);
			const ouvir = (linha: string) => {
				const r = resposta.exec(linha);
				if (r) { acabar(); ok(r); }
			};
			this.#ouvintes.add(ouvir);
			this.comando(comando);
		});
	}

	/** Quantos o jogador tem no inventário. Aceita etiqueta, como `#axes`. */
	async quantos(jogador: string, item: string): Promise<number> {
		const id = item.replace(/^(#?)/, "$1minecraft:");
		const r = await this.perguntar(`clear ${jogador} ${id} 0`, new RegExp(`Found (\\d+) matching.*${jogador}|No items were found on player ${jogador}`));
		return Number(r[1] ?? 0);
	}

	async posicao(jogador: string): Promise<{ x: number; y: number; z: number }> {
		const r = await this.perguntar(`data get entity ${jogador} Pos`, new RegExp(`${jogador} has the following entity data: \\[(-?[\\d.]+)d, (-?[\\d.]+)d, (-?[\\d.]+)d\\]`));
		return { x: Number(r[1]), y: Number(r[2]), z: Number(r[3]) };
	}

	/** Conta no placar do servidor, que o programa do Golem não tem como influenciar. */
	async placar(jogador: string, criterio: string): Promise<number> {
		const nome = criterio.replace(/\W/g, "_");
		this.comando(`scoreboard objectives add ${nome} ${criterio}`, `scoreboard players add ${jogador} ${nome} 0`);
		return Number((await this.perguntar(`scoreboard players get ${jogador} ${nome}`, new RegExp(`${jogador} has (-?\\d+) \\[`)))[1]);
	}

	async fechar(): Promise<void> {
		for (const j of this.jogadores.values()) j.sair();
		if (this.#cliente) fechar(this.#cliente);
		await desligar(this.#servidor);
		this.#diario.end();
	}
}
