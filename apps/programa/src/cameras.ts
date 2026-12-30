import { type ChildProcess, spawn } from "node:child_process";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface Camera {
	id: string;
	/** `Mundo7`, `Dono` ou, nos jogos do programa, o nome do Golem. */
	nome: string;
	casa: boolean;
	/** O mundo em que ele está, nos jogos do programa: dois programas abertos têm Golems com o mesmo nome. */
	endereco?: string;
	titulo: string;
	linha: string;
}

/** Só a primeira resposta demora: com o computador ocupado, o ajudante leva uns 6 s para abrir. */
const PRAZO_MS = 20_000;
/** Um ajudante que cai logo ao abrir não é aberto de novo a cada pedido. */
const DESCANSO_MS = 10_000;

/** O PowerShell não abre solto, sem um console. Este Node abre, e dá a ele um console escondido. */
const ABRIDOR = `require("node:child_process").spawn("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", process.argv[1]], { stdio: "inherit", windowsHide: true }).on("exit", (c) => process.exit(c ?? 1)).on("error", () => process.exit(1))`;

const PORTA_DOS_TESTES = 25600;

/** Quem joga, pela linha de comando do jogo. `undefined`: não é um jogo deste projeto. */
export function lerComando(comando: string): { nome: string; casa: boolean; endereco?: string } | undefined {
	const cliente = /argFiles[\\/]runCliente(Mundo\d+|Golem|Dono|Casa)\b/.exec(comando)?.[1];
	if (!cliente) return undefined;
	if (cliente !== "Casa") return { nome: cliente, casa: false };
	const endereco = /\s--quickPlayMultiplayer\s+"?([\w.:]+)/.exec(comando)?.[1];
	const nome = /\s--username\s+"?(\w+)/.exec(comando)?.[1] ?? "Golem";
	// Os ensaios abrem o mesmo jogo do programa, com os mesmos nomes. O mundo deles fica sempre neste computador, na porta 25600 + vaga.
	const vaga = Number(/^127\.0\.0\.1:(\d+)$/.exec(endereco ?? "")?.[1]) - PORTA_DOS_TESTES;
	if (vaga > 0 && vaga < 400) return { nome: `Vaga${vaga} ${nome}`, casa: false };
	return { nome, casa: true, ...(endereco ? { endereco } : {}) };
}

/** A última linha de um diário. As provas terminam com o resultado em JSON. */
export function ultimaLinha(fim: string): string {
	const l = fim.trimEnd().split("\n").at(-1)!.trim();
	return l.startsWith("{") ? (l.includes('"passou":true') ? "terminou: PASSOU" : "terminou: não passou") : l;
}

/** Os últimos bytes de um diário, mesmo com a prova escrevendo nele. */
async function fimDe(caminho: string, bytes: number): Promise<string> {
	const arquivo = await open(caminho);
	try {
		const { size } = await arquivo.stat();
		const { buffer, bytesRead } = await arquivo.read(Buffer.alloc(bytes), 0, bytes, Math.max(0, size - bytes));
		return buffer.toString("utf8", 0, bytesRead);
	} finally {
		await arquivo.close();
	}
}

/** O que a prova desta vaga diz que está fazendo. Lê só o fim do diário, mesmo com a prova escrevendo nele. */
export async function legenda(diarios: string, nome: string): Promise<{ titulo: string; linha: string }> {
	const [, ensaio, golem] = /^Vaga(\d+) (\w+)$/.exec(nome) ?? [];
	if (ensaio) {
		const fim = await fimDe(join(diarios, `ensaio-${ensaio}.log`), 40_000).catch(() => "");
		const dele = fim.split("\n").findLast((l) => l.includes(`[${golem}]`)) ?? "";
		return { titulo: `Vila ${ensaio} · ${golem}`, linha: dele.replace(/^.*?\]\s+(?:\d\d:\d\d:\d\d\s+)?/, "").trim() };
	}
	const vaga = /^Mundo(\d+)$/.exec(nome)?.[1];
	if (!vaga) return { titulo: nome, linha: "" };
	try {
		const { titulo, diario } = JSON.parse(await readFile(join(diarios, `vaga-${vaga}.json`), "utf8")) as { titulo: string; diario: string };
		const fim = await fimDe(join(diarios, diario), 600).catch(() => undefined);
		return { titulo, linha: fim === undefined ? "" : ultimaLinha(fim) };
	} catch {
		return { titulo: nome, linha: "" };
	}
}

/** A imagem ao vivo dos jogos abertos por este projeto. O Minecraft da própria pessoa nunca aparece. */
export class Cameras {
	readonly #diarios: string;
	readonly #pedidos = new Map<number, (dados: Buffer | undefined) => void>();
	/** Várias janelas do programa podem querer a mesma foto ao mesmo tempo. */
	readonly #fotos = new Map<string, Promise<Buffer | undefined>>();
	#lista: Promise<Camera[]> | undefined;
	#ajudante: ChildProcess | undefined;
	#proximo = 1;
	#caiu = 0;
	#esconder = false;
	#fechado = false;
	#icone: string | undefined;

	constructor({ raiz }: { raiz: string }) {
		this.#diarios = join(raiz, "run", "teste", "diarios");
	}

	listar(): Promise<Camera[]> {
		return this.#lista ??= this.#listar().finally(() => { this.#lista = undefined; });
	}

	async #listar(): Promise<Camera[]> {
		const dados = await this.#pedir("listar");
		if (!dados?.length) return [];
		const jogos = (JSON.parse(dados.toString("utf8")) as { id: string; comando: string }[]).flatMap(({ id, comando }) => {
			const quem = lerComando(comando);
			return quem ? [{ id, ...quem }] : [];
		});
		const lista = await Promise.all(jogos.map(async (j) => ({ ...j, ...(j.casa ? { titulo: j.nome, linha: "" } : await legenda(this.#diarios, j.nome)) })));
		return lista.sort((a, b) => Number(b.casa) - Number(a.casa) || a.nome.localeCompare(b.nome, "pt-BR", { numeric: true }));
	}

	/** Uma foto de agora, em JPEG. Nada se o jogo fechou, ou se a janela dele está minimizada. */
	async foto(id: string, largura: number): Promise<Buffer | undefined> {
		if (!/^\d{1,19}$/.test(id) || !Number.isFinite(largura)) return undefined;
		const pedido = `foto ${id} ${Math.min(1280, Math.max(160, Math.round(largura)))}`;
		let foto = this.#fotos.get(pedido);
		if (!foto) {
			foto = this.#pedir(pedido).then((d) => (d?.length ? d : undefined)).finally(() => this.#fotos.delete(pedido));
			this.#fotos.set(pedido, foto);
		}
		return foto;
	}

	/** Tira da tela e da barra de tarefas os jogos deste projeto, os de teste também, ou os devolve ao lugar. */
	esconder(sim: boolean): void {
		this.#esconder = sim;
		// Sem ajudante aberto, não há nada escondido para devolver.
		if (sim ? this.#abrir() : this.#ajudante) this.#ajudante!.stdin!.write(`esconder ${sim ? 1 : 0}\n`);
	}

	/** Dá à janela do programa um ícone nítido na barra de tarefas. `perfil` diz qual janela do Edge é a dele. */
	vestir(arquivo: string, perfil: string): void {
		const b64 = (t: string) => Buffer.from(t).toString("base64");
		this.#icone = `icone ${b64(arquivo)} ${b64(perfil)}\n`;
		if (this.#ajudante) this.#ajudante.stdin!.write(this.#icone);
		else this.#abrir();
	}

	async fechar(): Promise<void> {
		this.#fechado = true;
		const p = this.#ajudante;
		if (!p || p.exitCode !== null) return;
		const saiu = new Promise<void>((ok) => p.once("exit", () => ok()));
		p.stdin!.end();
		const prazo = setTimeout(() => p.kill(), 5_000);
		await saiu;
		clearTimeout(prazo);
	}

	/** O comando com o número do pedido, para casar a resposta. */
	#pedir(comando: string): Promise<Buffer | undefined> {
		const p = this.#abrir();
		if (!p) return Promise.resolve(undefined);
		return new Promise((ok) => {
			const n = this.#proximo++;
			const prazo = setTimeout(() => acabar(undefined), PRAZO_MS);
			const acabar = (dados: Buffer | undefined) => {
				clearTimeout(prazo);
				this.#pedidos.delete(n);
				ok(dados);
			};
			this.#pedidos.set(n, acabar);
			const [oque, ...resto] = comando.split(" ");
			p.stdin!.write(`${[oque, n, ...resto].join(" ")}\n`);
		});
	}

	#abrir(): ChildProcess | undefined {
		if (this.#ajudante) return this.#ajudante;
		if (process.platform !== "win32" || this.#fechado || Date.now() - this.#caiu < DESCANSO_MS) return undefined;
		// Solto: se o programa for encerrado à força, ele ainda devolve as janelas antes de sair.
		const p = spawn(process.execPath, ["-e", ABRIDOR, join(import.meta.dirname, "cameras.ps1")], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, detached: true });
		this.#ajudante = p;
		const acabou = () => {
			if (this.#ajudante !== p) return;
			this.#ajudante = undefined;
			this.#caiu = Date.now();
			for (const acabar of [...this.#pedidos.values()]) acabar(undefined);
		};
		p.once("error", acabou);
		p.once("exit", acabou);
		p.stdin.on("error", () => undefined);
		this.#ler(p);
		if (this.#icone) p.stdin.write(this.#icone);
		if (this.#esconder) p.stdin.write("esconder 1\n");
		return p;
	}

	/** Cada resposta é "<pedido> <tamanho>\n" e os bytes; um pedaço lido pode cortar no meio. */
	#ler(p: ChildProcess): void {
		let partes: Buffer[] = [];
		let tem = 0;
		let falta = 0;
		p.stdout!.on("data", (parte: Buffer) => {
			partes.push(parte);
			tem += parte.length;
			if (tem < falta) return;
			let tudo = Buffer.concat(partes, tem);
			falta = 0;
			for (;;) {
				const fim = tudo.indexOf(10);
				if (fim < 0) break;
				const [n, tamanho] = tudo.toString("latin1", 0, fim).split(" ").map(Number) as [number, number];
				if (tudo.length < fim + 1 + tamanho) {
					falta = fim + 1 + tamanho;
					break;
				}
				this.#pedidos.get(n)?.(Buffer.from(tudo.subarray(fim + 1, fim + 1 + tamanho)));
				tudo = tudo.subarray(fim + 1 + tamanho);
			}
			partes = [tudo];
			tem = tudo.length;
		});
	}
}
