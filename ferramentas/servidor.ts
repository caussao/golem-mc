/**
 * Prepara e liga o servidor do Golem.
 *
 *   npm run servidor              servidor de verdade, em run/servidor
 *
 * O que você digitar no terminal vai para o console do servidor. Ctrl+C salva o mundo e desliga.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

export const RAIZ = join(import.meta.dirname, "..");
const MINECRAFT = "26.4.1";
const LOADER = "0.20.1";
const INSTALADOR = "2.0.1";
const FABRIC_API = "0.170.1+26.4.1";

export interface Opcoes {
	pasta: string;
	propriedades: Record<string, string>;
	golems?: string[];
}

export const SERVIDOR_REAL: Opcoes = {
	pasta: join(RAIZ, "run", "servidor"),
	propriedades: {
		"online-mode": "true",
		"white-list": "true",
		"enforce-whitelist": "true",
		// Só este PC. Para jogar pela rede local, deixe vazio.
		"server-ip": "127.0.0.1",
		"server-port": "25565",
		gamemode: "survival",
		difficulty: "normal",
		// 0: o Golem pode construir perto do ponto inicial sem OP.
		"spawn-protection": "0",
		motd: "Golem",
	},
};

async function baixar(url: string, destino: string, sha256Url?: string): Promise<void> {
	if (existsSync(destino)) return;
	console.log(`Baixando ${url}`);
	const pegar = async (u: string) => {
		const r = await fetch(u);
		if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
		return Buffer.from(await r.arrayBuffer());
	};
	const dados = await pegar(url);
	if (sha256Url) {
		const esperado = (await pegar(sha256Url)).toString("utf8").trim();
		if (createHash("sha256").update(dados).digest("hex") !== esperado) throw new Error(`arquivo corrompido: ${url}`);
	}
	await writeFile(destino, dados);
}

export async function preparar({ pasta, propriedades, golems }: Opcoes): Promise<void> {
	const mods = join(pasta, "mods");
	await mkdir(mods, { recursive: true });
	await mkdir(join(pasta, "config"), { recursive: true });
	const api = `https://maven.fabricmc.net/net/fabricmc/fabric-api/fabric-api/${FABRIC_API}/fabric-api-${FABRIC_API}.jar`;
	await baixar(`https://meta.fabricmc.net/v2/versions/loader/${MINECRAFT}/${LOADER}/${INSTALADOR}/server/jar`, join(pasta, "fabric-server.jar"));
	await baixar(api, join(mods, `fabric-api-${FABRIC_API}.jar`), `${api}.sha256`);

	const libs = join(RAIZ, "mods", "golem-guard", "build", "libs");
	const guard = (existsSync(libs) ? await readdir(libs) : []).find((f) => /^golem-guard-[\d.]+\.jar$/.test(f));
	if (!guard) throw new Error("golem-guard não compilado. Rode, na pasta mods: ./gradlew :golem-guard:build");
	for (const f of await readdir(mods)) if (f.startsWith("golem-guard-")) await rm(join(mods, f));
	await copyFile(join(libs, guard), join(mods, guard));

	const configuracao = join(pasta, "config", "golem-guard.json");
	if (golems) await writeFile(configuracao, JSON.stringify({ golems, killCooldownSeconds: 0, tpCooldownSeconds: 0 }));
	const arquivo = join(pasta, "server.properties");
	if (!existsSync(arquivo)) {
		await writeFile(arquivo, Object.entries(propriedades).map(([k, v]) => `${k}=${v}\n`).join(""));
	}
}

async function eulaAceito(pasta: string): Promise<boolean> {
	const arquivo = join(pasta, "eula.txt");
	return existsSync(arquivo) && /^eula=true\s*$/m.test(await readFile(arquivo, "utf8"));
}

/** Liga o servidor e resolve quando ele estiver pronto, já com as regras do Golem aplicadas. */
export async function ligar(pasta: string, aoReceber: (linha: string) => void, aoAbrir?: (pid: number | undefined) => void): Promise<ChildProcess> {
	if (!(await eulaAceito(pasta))) {
		throw new Error(`Leia https://aka.ms/MinecraftEULA e, se aceitar, crie ${join(pasta, "eula.txt")} com a linha eula=true`);
	}
	const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";
	const servidor = spawn(java, ["-Xms1G", "-Xmx4G", "-jar", "fabric-server.jar", "nogui"], {
		cwd: pasta,
		stdio: ["pipe", "pipe", "inherit"],
		windowsHide: true,
	});
	aoAbrir?.(servidor.pid);
	await new Promise<void>((ok, falha) => {
		servidor.once("error", falha);
		servidor.once("exit", (codigo) => falha(new Error(`o servidor fechou antes de ficar pronto (código ${codigo})`)));
		createInterface({ input: servidor.stdout! }).on("line", (linha) => {
			aoReceber(linha);
			if (/\]: Done \(|\) Done \(/.test(linha)) {
				servidor.stdin!.write("gamerule keep_inventory true\n");
				ok();
			}
		});
	});
	return servidor;
}

if (import.meta.main) {
	await preparar(SERVIDOR_REAL);
	const servidor = await ligar(SERVIDOR_REAL.pasta, (linha) => console.log(linha));
	process.stdin.pipe(servidor.stdin!);
	process.on("SIGINT", () => servidor.stdin!.write("stop\n"));
	servidor.once("exit", (codigo) => process.exit(codigo ?? 1));
}
