/** Peças das provas no jogo: clientes de desenvolvimento e servidores descartáveis, só neste PC. */
import { type ChildProcess, spawn, spawnSync, type StdioOptions } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { Ponte } from "@golem/corpo";
import { preparar, RAIZ, SERVIDOR_REAL } from "./servidor.ts";

export const TESTE = join(RAIZ, "run", "teste");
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
	await writeFile(join(pasta, "config", "mcpfabric.config.json"), JSON.stringify({
		port: porta,
		token,
		// Sem isto, este cliente tomaria o lugar do jogo do dono na descoberta do MCPFabric.
		writeDiscoveryFile: false,
		enableWorldWrite: false,
	}));
	await writeFile(join(pasta, "options.txt"), [
		"onboardAccessibility:false", "skipMultiplayerWarning:true", "joinedFirstServer:true", "tutorialStep:none",
		"pauseOnLostFocus:false", "narrator:0", `renderDistance:${visao}`, "simulationDistance:5", "maxFps:60", "soundCategory_master:0.0",
	].join("\n"));
	return new Ponte(`http://127.0.0.1:${porta}`, token);
}

/** Abre os clientes pelo nome da tarefa em mods/cliente-dev: `Golem`, `Dono`, `Mundo1`… */
export function abrirClientes(nomes: readonly string[]): ChildProcess {
	const opcoes = [...nomes.map((n) => `:cliente-dev:runCliente${n}`), "--continue", `--max-workers=${nomes.length + 2}`, "--console=plain", "-q"];
	const mods = join(RAIZ, "mods");
	const saida: StdioOptions = ["ignore", "ignore", "inherit"];
	if (process.platform !== "win32") return spawn("./gradlew", opcoes, { cwd: mods, stdio: saida });
	// .bat só abre pelo cmd; as aspas externas são exigidas pelo /s.
	return spawn("cmd.exe", ["/d", "/s", "/c", `""${join(mods, "gradlew.bat")}" ${opcoes.join(" ")}"`], {
		cwd: mods, stdio: saida, windowsVerbatimArguments: true,
	});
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
	for (const limite = Date.now() + 240_000; Date.now() < limite; await esperar(1_000)) {
		if (clientes?.exitCode != null) throw new Error("os clientes fecharam antes de entrar no servidor");
		const s = await ponte.chamar<{ player: string }>("session.info").catch(() => undefined);
		if (s?.player === nome) return;
	}
	throw new Error(`${nome} não entrou no servidor em 4 minutos; veja logs/latest.log na pasta do cliente em run/teste`);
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
export async function prepararMundo(vaga: number, semente: string, extras: Record<string, string> = {}): Promise<string> {
	const pasta = join(TESTE, `servidor${vaga}`);
	const modelo = join(TESTE, "servidor");
	if (!existsSync(pasta) && existsSync(join(modelo, "versions"))) {
		// Poupa baixar o jogo de novo para cada vaga.
		await mkdir(pasta, { recursive: true });
		for (const p of ["versions", "libraries", ".fabric"]) if (existsSync(join(modelo, p))) await cp(join(modelo, p), join(pasta, p), { recursive: true });
	}
	for (const p of ["world", "server.properties"]) await rm(join(pasta, p), { recursive: true, force: true });
	await preparar({
		pasta, golems: [uuidOffline("Golem")],
		propriedades: {
			...SERVIDOR_REAL.propriedades, "online-mode": "false", "white-list": "false", "enforce-whitelist": "false",
			"server-port": String(25600 + vaga), "level-seed": semente, "view-distance": "8", "simulation-distance": "6", ...extras,
		},
	});
	const eula = join(SERVIDOR_REAL.pasta, "eula.txt");
	if (existsSync(eula)) await copyFile(eula, join(pasta, "eula.txt"));
	return pasta;
}
