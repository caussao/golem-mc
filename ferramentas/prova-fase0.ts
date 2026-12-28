/**
 * Roda a prova da fase 0 sozinha: servidor descartável em 127.0.0.1 e dois clientes de
 * desenvolvimento do Fabric, "Golem" e "Dono". Não usa contas nem toca no servidor de verdade.
 *
 *   npm run prova:fase0
 */
import { type ChildProcess, spawn, spawnSync, type StdioOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { Ponte } from "@golem/corpo";
import { provar } from "../apps/golem/src/sonda.ts";
import { ligar, preparar, RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const TESTE = join(RAIZ, "run", "teste");
const SERVIDOR = join(TESTE, "servidor");
const MCPFABRIC = {
	arquivo: "mcpfabric-1.2.0+26.4.1.jar",
	url: "https://cdn.modrinth.com/data/eA63YgUh/versions/d1FCB0ot/mcpfabric-1.2.0%2B26.4.1.jar",
	sha512: "b882a3c3b0a638a48278a9500d84837d4bfc322ed9820777363cbc863d08c0d5edb3ca7e0c9c7125576c6958e586121511ce50812df4e1c6e1eb393c0c68c906",
};

/** O UUID que um servidor sem autenticação dá a um nome. */
function uuidOffline(nome: string): string {
	const h = createHash("md5").update(`OfflinePlayer:${nome}`).digest();
	h[6] = (h[6]! & 0x0f) | 0x30;
	h[8] = (h[8]! & 0x3f) | 0x80;
	return h.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

async function prepararCliente(nome: string, porta: number): Promise<Ponte> {
	const pasta = join(TESTE, nome.toLowerCase());
	await mkdir(join(pasta, "mods"), { recursive: true });
	await mkdir(join(pasta, "config"), { recursive: true });
	const jar = join(pasta, "mods", MCPFABRIC.arquivo);
	if (!existsSync(jar)) {
		const dados = Buffer.from(await (await fetch(MCPFABRIC.url)).arrayBuffer());
		if (createHash("sha512").update(dados).digest("hex") !== MCPFABRIC.sha512) throw new Error("MCPFabric corrompido");
		await writeFile(jar, dados);
	}
	const token = createHash("sha256").update(`${nome}${Math.random()}${Date.now()}`).digest("hex");
	await writeFile(join(pasta, "config", "mcpfabric.config.json"), JSON.stringify({
		port: porta,
		token,
		// Sem isto, este cliente tomaria o lugar do jogo do dono na descoberta do MCPFabric.
		writeDiscoveryFile: false,
		enableWorldWrite: false,
	}));
	await writeFile(join(pasta, "options.txt"), [
		"onboardAccessibility:false", "skipMultiplayerWarning:true", "joinedFirstServer:true", "tutorialStep:none",
		"pauseOnLostFocus:false", "narrator:0", "renderDistance:6", "simulationDistance:5", "maxFps:30", "soundCategory_master:0.0",
	].join("\n"));
	return new Ponte(`http://127.0.0.1:${porta}`, token);
}

function abrirClientes(): ChildProcess {
	const tarefas = [":cliente-dev:runClienteGolem", ":cliente-dev:runClienteDono"];
	const opcoes = [...tarefas, "--console=plain", "-q"];
	const mods = join(RAIZ, "mods");
	const saida: StdioOptions = ["ignore", "ignore", "inherit"];
	if (process.platform !== "win32") return spawn("./gradlew", opcoes, { cwd: mods, stdio: saida });
	// .bat só abre pelo cmd; as aspas externas são exigidas pelo /s.
	return spawn("cmd.exe", ["/d", "/s", "/c", `""${join(mods, "gradlew.bat")}" ${opcoes.join(" ")}"`], {
		cwd: mods, stdio: saida, windowsVerbatimArguments: true,
	});
}

function fechar(p: ChildProcess): void {
	if (p.exitCode !== null || p.pid === undefined) return;
	// Encerrar o gradlew cancela a tarefa, e o Gradle fecha o jogo que ele abriu.
	if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" });
	else p.kill();
}

async function esperarNoMundo(ponte: Ponte, nome: string): Promise<void> {
	for (const limite = Date.now() + 240_000; Date.now() < limite; await esperar(1_000)) {
		if (clientes?.exitCode != null) throw new Error("os clientes fecharam antes de entrar no servidor");
		const s = await ponte.chamar<{ player: string }>("session.info").catch(() => undefined);
		if (s?.player === nome) return;
	}
	throw new Error(`${nome} não entrou no servidor em 4 minutos; veja run/teste/${nome.toLowerCase()}/logs/latest.log`);
}

const guard: string[] = [];
let clientes: ChildProcess | undefined;
let servidor: ChildProcess | undefined;
try {
	await rm(join(SERVIDOR, "world"), { recursive: true, force: true });
	await preparar({
		pasta: SERVIDOR,
		golems: [uuidOffline("Golem")],
		propriedades: {
			...SERVIDOR_REAL.propriedades,
			"online-mode": "false",
			"white-list": "false",
			"enforce-whitelist": "false",
			"server-port": "25590",
			"level-type": "minecraft\\:flat",
			difficulty: "peaceful",
		},
	});
	const eula = join(SERVIDOR_REAL.pasta, "eula.txt");
	if (existsSync(eula)) await copyFile(eula, join(SERVIDOR, "eula.txt"));
	const golem = await prepararCliente("Golem", 25610);
	const dono = await prepararCliente("Dono", 25611);

	servidor = await ligar(SERVIDOR, (linha) => { if (/NEGADO|PERMITIDO/.test(linha)) guard.push(linha); });
	console.log("servidor de teste pronto; abrindo os dois clientes");
	clientes = abrirClientes();
	await Promise.all([esperarNoMundo(golem, "Golem"), esperarNoMundo(dono, "Dono")]);
	const console_ = (c: string) => servidor!.stdin!.write(`${c}\n`);
	console_("give Golem minecraft:dirt 5");
	console_("tp Dono 15.5 -60 0.5");
	console_("tp Golem 0.5 -60 0.5");
	await esperar(3_000);

	await provar({
		ponte: golem,
		golem: "Golem",
		dono: "Dono",
		donoUuid: uuidOffline("Dono"),
		prazoChatMs: 15_000,
		registrar: (l) => console.log(l),
		aoPedir: async (pedido) => {
			if (pedido === "tp") {
				console_("tp Golem 200.5 -60 0.5");
				await esperar(3_000);
			}
			await dono.chamar("chat.send", { message: `@golem ${pedido}` });
		},
	});
	console.log(`\nNo servidor: ${guard.filter((l) => l.includes("PERMITIDO")).length} permitidos, ${guard.filter((l) => l.includes("NEGADO")).length} negados`);
	console.log("Fase 0 aprovada com clientes de desenvolvimento.");
} catch (erro) {
	console.error("\nFALHOU:", erro instanceof Error ? erro.message : erro);
	for (const l of guard) console.error(l);
	process.exitCode = 1;
} finally {
	if (clientes) fechar(clientes);
	if (servidor && servidor.exitCode === null) {
		const saiu = new Promise((ok) => servidor!.once("exit", ok));
		servidor.stdin!.write("stop\n");
		await Promise.race([saiu, esperar(30_000, undefined, { ref: false })]);
		if (servidor.exitCode === null) servidor.kill();
	}
}
