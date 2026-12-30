import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { type Azulejo, type BiomaDoJogo, LADO, PASSO, PASSO_DA_ALTURA } from "./cache.ts";

/** Quem calcula. Nas provas de unidade é um de mentira; no jogo, o gerador do próprio Minecraft. */
export interface Gerador {
	/** Os números de bioma dos azulejos dele são posições nesta lista. */
	biomas(): Promise<readonly BiomaDoJogo[]>;
	calcular(quais: readonly { dimensao: string; tx: number; tz: number }[]): Promise<Azulejo[]>;
	fechar(): void;
}

const FONTE = join(import.meta.dirname, "..", "java");
const MEMORIA = "192m", PRAZO_MS = 180_000;

/** O jar do servidor oficial e as bibliotecas que o instalador dele deixou ao lado: `<servidor>/versions/26.4.1/x.jar` e `<servidor>/libraries`. */
export function caminhosDoJogo(jar: string): string[] | undefined {
	const bibliotecas = join(dirname(jar), "..", "..", "libraries");
	if (!existsSync(jar) || !existsSync(bibliotecas)) return undefined;
	return [jar, ...readdirSync(bibliotecas, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".jar")).map((f) => join(f.parentPath, f.name))];
}

/** Um Java completo, da versão que o jogo pede: é ele que compila o nosso arquivo ao abrir. */
export async function acharJavaDoAtlas(): Promise<string | undefined> {
	const { acharJava, JAVA, lugaresDoJava } = await import("../../../ferramentas/instalacao/pecas.ts");
	const casa = acharJava(lugaresDoJava()).find((j) => j.completo && j.versao >= JAVA)?.casa;
	return casa && join(casa, "bin", process.platform === "win32" ? "java.exe" : "java");
}

/**
 * As classes do servidor oficial que a pessoa já baixou, chamadas por um arquivo nosso. Abre no primeiro pedido, não
 * mostra janela, não abre rede nem mundo, e fecha sozinho se este programa cair: a entrada dele acaba.
 */
export class GeradorDoJogo implements Gerador {
	readonly #abrir: () => ChildProcess;
	#java: ChildProcess | undefined;
	#linhas: AsyncIterator<string> | undefined;
	#biomas: Promise<readonly BiomaDoJogo[]> | undefined;
	#erro = "";

	constructor(o: { java: string; caminhos: readonly string[]; seed: bigint; pasta: string }) {
		// Dois núcleos bastam. Com prioridade baixa, num computador cheio de jogos abertos, ele não andava: 60 s sem uma resposta.
		this.#abrir = () => spawn(o.java, [
			`-Xmx${MEMORIA}`, "-XX:+UseSerialGC", "-XX:ActiveProcessorCount=2", "-Djava.awt.headless=true", "--sun-misc-unsafe-memory-access=allow",
			`-Dlog4j2.configurationFile=${join(FONTE, "registro.xml")}`, "-cp", o.caminhos.join(delimiter), join(FONTE, "Atlas.java"), String(o.seed),
		], { cwd: o.pasta, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
	}

	get pid(): number | undefined { return this.#java?.pid; }

	biomas(): Promise<readonly BiomaDoJogo[]> {
		return this.#biomas ??= this.#ligar();
	}

	async #ligar(): Promise<readonly BiomaDoJogo[]> {
		const p = this.#java = this.#abrir();
		p.on("error", (e) => { this.#erro = e.message; });
		p.stdin!.on("error", () => { /* ele caiu: quem espera a resposta fica sabendo */ });
		p.stderr!.on("data", (d: Buffer) => { this.#erro = (this.#erro + d.toString()).slice(-2000); });
		this.#linhas = createInterface({ input: p.stdout! })[Symbol.asyncIterator]();
		return (await this.#responder<{ biomas: BiomaDoJogo[] }>()).biomas;
	}

	async #responder<T>(): Promise<T> {
		let relogio: NodeJS.Timeout | undefined;
		const prazo = new Promise<never>((_, falha) => { relogio = setTimeout(() => falha(new Error(`o cálculo do mapa passou de ${PRAZO_MS / 1000} s`)), PRAZO_MS); });
		try {
			const l = await Promise.race([this.#linhas!.next(), prazo]);
			if (l.done) throw new Error(`o cálculo do mapa fechou antes da resposta: ${this.#erro.trim().split("\n").find((x) => /error|exception/i.test(x)) ?? (this.#erro.trim().slice(0, 300) || "sem motivo")}`);
			return JSON.parse(l.value) as T;
		} finally {
			clearTimeout(relogio);
		}
	}

	async calcular(quais: readonly { dimensao: string; tx: number; tz: number }[]): Promise<Azulejo[]> {
		await this.biomas();
		this.#java!.stdin!.write(quais.map((q) => `${q.dimensao} ${q.tx * LADO} ${q.tz * LADO} ${PASSO} ${LADO} ${PASSO_DA_ALTURA}\n`).join(""));
		const prontos: Azulejo[] = [];
		for (const q of quais) {
			const r = await this.#responder<{ biomas: string; alturas: string; vilas: [number, number, number][] }>();
			const a = Buffer.from(r.alturas, "base64");
			prontos.push({ ...q, biomas: new Uint8Array(Buffer.from(r.biomas, "base64")), alturas: Int16Array.from({ length: a.length / 2 }, (_, i) => a.readInt16BE(i * 2)), vilas: r.vilas });
		}
		return prontos;
	}

	fechar(): void {
		const p = this.#java;
		this.#java = this.#linhas = this.#biomas = undefined;
		if (!p || p.exitCode !== null) return;
		p.stdin!.end();
		// Ele acaba sozinho quando a entrada fecha; se estiver no meio de uma conta, não há por que esperar.
		p.kill();
	}
}
