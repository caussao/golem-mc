/** O que o assistente (`npm run instalar`) e o diagnóstico (`npm run conferir`) têm em comum. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ambienteDoPlano, lerChave, PROGRAMA, type Servico } from "@golem/cerebro";
import { lerZip } from "../../packages/planejador/src/zip.ts";

export const RAIZ = join(import.meta.dirname, "..", "..");

/** As versões saem dos mesmos arquivos que compilam os mods, para não haver duas listas. */
const propriedades = new Map(readFileSync(join(RAIZ, "mods", "gradle.properties"), "utf8").split(/\r?\n/).filter((l) => l.includes("="))
	.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()] as const));
export const MINECRAFT = propriedades.get("minecraft_version")!;
export const LOADER = propriedades.get("loader_version")!;
const FABRIC_API = propriedades.get("fabric_api_version")!;
export const JAVA = 25;
export const PORTA = 25610;
/** A que o MCPFabric usa sozinho, e que costuma ser a do jogo do dono. */
export const PORTA_DO_DONO = 25599;

const MAVEN = `https://maven.fabricmc.net/net/fabricmc/fabric-api/fabric-api/${FABRIC_API}/fabric-api-${FABRIC_API}.jar`;

export interface Peca {
	id: string;
	nome: string;
	versao: string;
	arquivo: string;
	/** Onde baixar. Sem isto, é compilado aqui. */
	url?: string;
	/** Página para quem prefere baixar à mão. */
	pagina?: string;
	sha512?: string;
	/** Endereço em que a fonte publica o hash. */
	sha256Url?: string;
}

const versaoDoMod = (pasta: string) => {
	const texto = (arquivo: string) => readFileSync(join(RAIZ, "mods", pasta, arquivo), "utf8");
	return /^version = '([^']+)'/m.exec(texto("build.gradle"))![1]!;
};
export const FABRIC: Peca = {
	id: "fabric-api", nome: "Fabric API", versao: FABRIC_API, arquivo: `fabric-api-${FABRIC_API}.jar`,
	url: MAVEN, sha256Url: `${MAVEN}.sha256`, pagina: "https://modrinth.com/mod/fabric-api",
};
/** O mesmo arquivo de ferramentas/jogo-de-teste.ts; um teste confere que os dois não se separam. */
export const MCPFABRIC: Peca = {
	id: "mcpfabric", nome: "MCPFabric", versao: "1.2.0+26.4.1", arquivo: "mcpfabric-1.2.0+26.4.1.jar",
	url: "https://cdn.modrinth.com/data/eA63YgUh/versions/d1FCB0ot/mcpfabric-1.2.0%2B26.4.1.jar", pagina: "https://modrinth.com/mod/mcpfabric",
	sha512: "b882a3c3b0a638a48278a9500d84837d4bfc322ed9820777363cbc863d08c0d5edb3ca7e0c9c7125576c6958e586121511ce50812df4e1c6e1eb393c0c68c906",
};
const versaoDoCliente = versaoDoMod("cliente-dev");
export const CLIENTE: Peca = { id: "golem-cliente", nome: "golem-cliente", versao: versaoDoCliente, arquivo: `golem-cliente-${versaoDoCliente}.jar` };

export const hash = (dados: Buffer, tipo: "sha256" | "sha512" = "sha512") => createHash(tipo).update(dados).digest("hex");

/** Quem é o mod dentro de um .jar. `undefined` se não for um mod do Fabric, ou se estiver estragado. */
export function lerMod(dados: Buffer): { id: string; versao: string } | undefined {
	try {
		const m = JSON.parse(lerZip(dados, (n) => n === "fabric.mod.json").get("fabric.mod.json")!.toString("utf8")) as { id?: unknown; version?: unknown };
		return typeof m.id === "string" ? { id: m.id, versao: String(m.version) } : undefined;
	} catch {
		return undefined;
	}
}

export type Objeto = Record<string, unknown>;
export const eObjeto = (v: unknown): v is Objeto => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Lê um JSON. O erro nunca leva o texto do arquivo: o do próprio Node mostra um pedaço dele, que pode ser o token.
 */
export function lerJson(arquivo: string): { valor?: unknown; estado: "ok" | "falta" | "estragado" } {
	let texto: string;
	try {
		texto = readFileSync(arquivo, "utf8");
	} catch (e) {
		return { estado: (e as NodeJS.ErrnoException).code === "ENOENT" ? "falta" : "estragado" };
	}
	try {
		return { estado: "ok", valor: JSON.parse(texto.replace(/^\uFEFF/, "")) };
	} catch {
		return { estado: "estragado" };
	}
}

/** Compara `1.2.10` com `1.2.9` pelos números. */
export function versaoServe(tem: string, minima: string): boolean {
	const [a, b] = [tem, minima].map((v) => (v.split("+")[0]!.match(/\d+/g) ?? []).map(Number));
	for (let i = 0; i < Math.max(a!.length, b!.length); i++) {
		const d = (a![i] ?? 0) - (b![i] ?? 0);
		if (d !== 0) return d > 0;
	}
	return true;
}

export interface JavaAchado { casa: string; versao: number; completo: boolean }

function javasDoPath(ambiente: NodeJS.ProcessEnv): string[] {
	return (ambiente.PATH ?? ambiente.Path ?? "").split(delimiter).filter(Boolean).flatMap((p) => {
		const java = ["java.exe", "java"].map((n) => join(p, n)).find((a) => existsSync(a));
		try {
			return java ? [dirname(dirname(realpathSync(java)))] : [];
		} catch {
			return [];
		}
	});
}

/** O que `npm run servidor` abriria. */
export const javaPadrao = (ambiente: NodeJS.ProcessEnv = process.env): string | undefined => ambiente.JAVA_HOME || javasDoPath(ambiente)[0];

/** Lugares em que os instaladores mais comuns deixam o Java. */
export function lugaresDoJava(ambiente: NodeJS.ProcessEnv = process.env): string[] {
	const filhos = (pasta: string, dentro = "") => {
		try {
			return readdirSync(pasta).map((f) => join(pasta, f, dentro));
		} catch {
			return [];
		}
	};
	const programas = [ambiente.ProgramFiles, ambiente.LOCALAPPDATA && join(ambiente.LOCALAPPDATA, "Programs")].filter((p): p is string => !!p);
	return [
		...(ambiente.JAVA_HOME ? [ambiente.JAVA_HOME] : []), ...javasDoPath(ambiente),
		...programas.flatMap((p) => ["Eclipse Adoptium", "Java", "Microsoft", "Zulu", "BellSoft", "Amazon Corretto"].flatMap((f) => filhos(join(p, f)))),
		...(process.platform === "win32" ? [] : [...filhos("/usr/lib/jvm"), ...filhos("/Library/Java/JavaVirtualMachines", join("Contents", "Home"))]),
	];
}

/** Lê o arquivo `release` de cada pasta, sem executar nada. O da versão certa e completo vem primeiro. */
export function acharJava(lugares: readonly string[]): JavaAchado[] {
	const achados = new Map<string, JavaAchado>();
	for (const casa of lugares) {
		if (achados.has(casa)) continue;
		try {
			const versao = /^JAVA_VERSION="?(?:1\.)?(\d+)/m.exec(readFileSync(join(casa, "release"), "utf8"));
			if (versao) achados.set(casa, { casa, versao: Number(versao[1]), completo: ["javac.exe", "javac"].some((n) => existsSync(join(casa, "bin", n))) });
		} catch { /* não é uma pasta de Java */ }
	}
	const nota = (j: JavaAchado) => (j.versao === JAVA ? 2 : 0) + (j.completo ? 1 : 0);
	return [...achados.values()].sort((a, b) => nota(b) - nota(a));
}

export function pastaDoLauncher(ambiente: NodeJS.ProcessEnv = process.env): string {
	if (process.platform === "win32") return join(ambiente.APPDATA ?? join(homedir(), "AppData", "Roaming"), ".minecraft");
	return process.platform === "darwin" ? join(homedir(), "Library", "Application Support", "minecraft") : join(homedir(), ".minecraft");
}

/** Versões do Fabric Loader instaladas para o Minecraft certo, no launcher oficial (e parecidos) ou no Prism. */
export function acharLoader(pasta: string, launcher: string): string[] {
	const achadas = new Set<string>();
	for (const p of [launcher, pasta]) {
		if (!existsSync(join(p, "versions"))) continue;
		for (const f of readdirSync(join(p, "versions"))) {
			if (f.startsWith("fabric-loader-") && f.endsWith(`-${MINECRAFT}`)) achadas.add(f.slice("fabric-loader-".length, -MINECRAFT.length - 1));
		}
	}
	const { valor } = lerJson(join(dirname(pasta), "mmc-pack.json"));
	const partes = eObjeto(valor) && Array.isArray(valor.components) ? valor.components.filter(eObjeto) : [];
	const versao = (uid: string) => partes.find((c) => c.uid === uid)?.version;
	if (versao("net.minecraft") === MINECRAFT && typeof versao("net.fabricmc.fabric-loader") === "string") achadas.add(String(versao("net.fabricmc.fabric-loader")));
	return [...achadas];
}

export const servidorEm = (raiz: string, ...partes: string[]) => join(raiz, "run", "servidor", ...partes);
export const JAR_DO_SERVIDOR = ["versions", MINECRAFT, `server-${MINECRAFT}.jar`];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Aceita com ou sem traços e devolve na forma completa. */
export function lerUuid(texto: unknown): string | undefined {
	const t = String(texto).trim().toLowerCase().replace(/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/, "$1-$2-$3-$4-$5");
	return UUID.test(t) ? t : undefined;
}

/** Contas que o servidor deste projeto já conhece: nome em minúsculas → nome certo e UUID. */
export function contasDoServidor(raiz: string): Map<string, { nome: string; uuid: string }> {
	const contas = new Map<string, { nome: string; uuid: string }>();
	for (const arquivo of ["usercache.json", "whitelist.json"]) {
		const { valor } = lerJson(servidorEm(raiz, arquivo));
		for (const c of Array.isArray(valor) ? valor.filter(eObjeto) : []) {
			const uuid = lerUuid(c.uuid);
			if (uuid && typeof c.name === "string") contas.set(c.name.toLowerCase(), { nome: c.name, uuid });
		}
	}
	return contas;
}

export type Acesso = { ok: true } | { ok: false; motivo: "sem-credencial" | "recusada" | "modelo" | "sem-conexao"; detalhe: string };

/**
 * Pergunta à API só se os modelos existem para esta conta. Não gera texto, então não gasta nada; por isso também
 * não descobre se há crédito. O detalhe só traz erros da própria API: os outros podem carregar a chave.
 */
export async function acessoIA(modelos: readonly string[], { servico, plano, ...opcoes }: { baseURL?: string; apiKey?: string; servico?: Servico; plano?: true } = {}): Promise<Acesso> {
	if (plano) return acessoPlano();
	if (servico) return acessoServico(modelos, servico);
	try {
		const cliente = new Anthropic({ ...opcoes, maxRetries: 0, timeout: 10_000, logLevel: "off" });
		for (const modelo of new Set(modelos)) {
			try {
				await cliente.models.retrieve(modelo);
			} catch (e) {
				if (e instanceof Anthropic.NotFoundError) return { ok: false, motivo: "modelo", detalhe: `esta conta não tem o modelo ${modelo}` };
				throw e;
			}
		}
		return { ok: true };
	} catch (e) {
		if (e instanceof Anthropic.APIConnectionError) return { ok: false, motivo: "sem-conexao", detalhe: "sem conexão com a API" };
		if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { ok: false, motivo: "recusada", detalhe: `a API recusou a credencial (${e.status})` };
		if (e instanceof Anthropic.APIError && e.status !== undefined) return { ok: false, motivo: "sem-conexao", detalhe: `a API respondeu ${e.status}` };
		return { ok: false, motivo: "sem-credencial", detalhe: "nenhuma credencial neste computador" };
	}
}

/** Pergunta ao Claude Code se há login. Não gasta. */
function acessoPlano(): Promise<Acesso> {
	return new Promise((ok) => execFile(PROGRAMA, ["auth", "status"], { env: ambienteDoPlano(), timeout: 20_000, windowsHide: true }, (erro, saida) => {
		if (erro && (erro as NodeJS.ErrnoException).code === "ENOENT") return ok({ ok: false, motivo: "sem-credencial", detalhe: "o Claude Code não está instalado" });
		let login = false;
		try {
			const s = JSON.parse(saida) as { loggedIn?: boolean; authMethod?: string };
			login = s.loggedIn === true;
		} catch { /* Versão antiga ou sem login. */ }
		ok(login ? { ok: true } : { ok: false, motivo: "sem-credencial", detalhe: "o Claude Code está sem login" });
	}));
}

/** O mesmo, em um serviço no formato da OpenAI. Só lê a lista de modelos: não gasta. */
async function acessoServico(modelos: readonly string[], servico: Servico): Promise<Acesso> {
	let chave: string;
	try {
		chave = lerChave(servico);
	} catch {
		return { ok: false, motivo: "sem-credencial", detalhe: `não consegui ler a chave em ${servico.arquivoDaChave}` };
	}
	try {
		const r = await fetch(`${servico.endereco}/models`, { headers: { authorization: `Bearer ${chave}` }, redirect: "error", signal: AbortSignal.timeout(10_000) });
		const corpo = await r.json().catch(() => undefined) as { data?: { id: string }[]; error?: { code?: string } } | undefined;
		const codigo = corpo?.error?.code ? ` ${corpo.error.code}` : "";
		if ([401, 402, 403].includes(r.status)) return { ok: false, motivo: "recusada", detalhe: `o serviço recusou a conta (${r.status}${codigo})` };
		if (!r.ok) return { ok: false, motivo: "sem-conexao", detalhe: `o serviço respondeu ${r.status}${codigo}` };
		const falta = Array.isArray(corpo?.data) ? modelos.find((m) => !corpo.data!.some((d) => d.id === m)) : undefined;
		return falta === undefined ? { ok: true } : { ok: false, motivo: "modelo", detalhe: `o serviço não tem o modelo ${falta}` };
	} catch {
		return { ok: false, motivo: "sem-conexao", detalhe: "sem conexão com o serviço" };
	}
}

export const COMO_LIGAR_IA = [
	"A IA é paga por uso, em uma conta do Claude Console (https://platform.claude.com), separada da assinatura do claude.ai.",
	"1. Crie a conta e ponha crédito nela.",
	"2. Em um terminal, entre com: ant auth login   (como instalar o ant: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)",
	"   Quem já usa uma chave pode, em vez disso, definir ANTHROPIC_API_KEY no sistema. Nunca escreva a chave aqui nem no chat do jogo.",
];
