/** Pastas temporárias e respostas ensaiadas para testar a instalação sem tocar no computador. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { crc32 } from "node:zlib";
import type { Opcoes } from "../instalacao/assistente.ts";
import { CLIENTE, FABRIC, hash, LOADER, MCPFABRIC, MINECRAFT, type Peca } from "../instalacao/pecas.ts";

export const GOLEM = { nome: "Barro", uuid: "00000000-0000-4000-8000-000000000001" };
export const ANA = { nome: "Ana", uuid: "00000000-0000-4000-8000-000000000002" };

/** Um .jar mínimo, sem compressão, com o fabric.mod.json dado. */
export function jar(id: string, version: string, recheio = ""): Buffer {
	const nome = Buffer.from("fabric.mod.json");
	const dados = Buffer.from(JSON.stringify({ schemaVersion: 1, id, version, recheio }));
	const comum = Buffer.alloc(26);
	comum.writeUInt16LE(20, 0);
	comum.writeUInt32LE(crc32(dados), 10);
	comum.writeUInt32LE(dados.length, 14);
	comum.writeUInt32LE(dados.length, 18);
	comum.writeUInt16LE(nome.length, 22);
	const local = Buffer.concat([Buffer.from("PK\x03\x04"), comum, nome, dados]);
	const central = Buffer.concat([Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), comum, Buffer.alloc(14), nome]);
	const fim = Buffer.alloc(22);
	fim.write("PK\x05\x06", "latin1");
	fim.writeUInt16LE(1, 8);
	fim.writeUInt16LE(1, 10);
	fim.writeUInt32LE(central.length, 12);
	fim.writeUInt32LE(local.length, 16);
	return Buffer.concat([local, central, fim]);
}

export function escrever(arquivo: string, dados: string | Buffer | object): void {
	mkdirSync(dirname(arquivo), { recursive: true });
	writeFileSync(arquivo, typeof dados === "string" || Buffer.isBuffer(dados) ? dados : JSON.stringify(dados));
}
export const lerObjeto = (arquivo: string) => JSON.parse(readFileSync(arquivo, "utf8")) as Record<string, any>;

/** Todos os arquivos de uma pasta, com o conteúdo: serve para provar que nada mudou. */
export function retrato(pasta: string): Record<string, string> {
	return Object.fromEntries((readdirSync(pasta, { recursive: true }) as string[]).map((f) => join(pasta, f)).filter((f) => statSync(f).isFile()).sort()
		.map((f) => [f, hash(readFileSync(f))]));
}

/** O MCPFabric de verdade é conferido pelo hash; nos testes, vale o hash deste aqui. */
export const MCP_DE_TESTE = jar(MCPFABRIC.id, MCPFABRIC.versao);
const doTeste = (p: Peca) => (p === MCPFABRIC ? MCP_DE_TESTE : jar(p.id, p.versao));

export class Bancada {
	readonly pasta = mkdtempSync(join(tmpdir(), "golem-instalar-"));
	readonly raiz = join(this.pasta, "projeto");
	readonly launcher = join(this.pasta, "launcher");
	readonly jogo = join(this.pasta, "jogo do golem");
	readonly java = join(this.pasta, "java");
	readonly baixados: string[] = [];
	compilou = 0;
	tela = "";
	/** As perguntas que apareceram na última vez. */
	perguntas: string[] = [];

	constructor(t: TestContext) {
		t.after(() => {
			rmSync(this.pasta, { recursive: true, force: true });
			Object.assign(MCPFABRIC, { sha512: original });
		});
		const original = MCPFABRIC.sha512;
		Object.assign(MCPFABRIC, { sha512: hash(MCP_DE_TESTE) });
		mkdirSync(this.raiz);
		this.porJava(25);
		this.porLoader(LOADER);
	}

	porJava(versao: number, completo = true): void {
		rmSync(this.java, { recursive: true, force: true });
		escrever(join(this.java, "release"), `IMPLEMENTOR="X"\nJAVA_VERSION="${versao}.0.5.1"\n`);
		if (completo) escrever(join(this.java, "bin", "javac"), "");
	}
	porLoader(...versoes: string[]): void {
		rmSync(this.launcher, { recursive: true, force: true });
		mkdirSync(join(this.launcher, "versions"), { recursive: true });
		for (const v of versoes) mkdirSync(join(this.launcher, "versions", `fabric-loader-${v}-${MINECRAFT}`));
	}
	/** As contas que o servidor aprende com `whitelist add`. */
	porContas(): void {
		escrever(join(this.raiz, "run", "servidor", "whitelist.json"), [GOLEM, ANA].map((c) => ({ uuid: c.uuid, name: c.nome })));
	}

	/**
	 * `respostas` casa um pedaço da pergunta com o que digitar. Pergunta sem resposta ensaiada é erro: assim o teste
	 * também garante que o assistente não pergunta mais do que devia.
	 */
	opcoes(respostas: readonly (readonly [RegExp, string])[], mais: Partial<Opcoes> = {}): Opcoes {
		this.tela = "";
		this.perguntas = [];
		return {
			raiz: this.raiz, launcher: this.launcher, lugaresDoJava: [this.java], javaPadrao: this.java,
			conversa: {
				dizer: (t) => { this.tela += `${t}\n`; },
				ler: async (p) => {
					this.perguntas.push(p);
					this.tela += `${p}\n`;
					const r = respostas.find(([quando]) => quando.test(p));
					if (!r) throw new Error(`pergunta inesperada: ${p}`);
					return r[1];
				},
			},
			baixar: async (url) => {
				this.baixados.push(url);
				const daqui = [FABRIC, MCPFABRIC].find((p) => url === p.url || url === p.sha256Url)!;
				return url === daqui.sha256Url ? Buffer.from(`${hash(doTeste(daqui), "sha256")}\n`) : doTeste(daqui);
			},
			compilar: async () => {
				this.compilou++;
				escrever(join(this.raiz, "mods", "cliente-dev", "build", "libs", CLIENTE.arquivo), doTeste(CLIENTE));
				escrever(join(this.raiz, "mods", "golem-guard", "build", "libs", "golem-guard-0.1.0.jar"), jar("golem-guard", "0.1.0"));
			},
			acessoIA: async () => { throw new Error("não era para perguntar à API"); },
			...mais,
		};
	}
}
