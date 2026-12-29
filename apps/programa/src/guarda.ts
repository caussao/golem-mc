/**
 * Cuida do servidor ou do jogo do Golem em um processo à parte. Se o programa cair, o canal com ele se
 * solta e este aqui ainda salva o mundo e fecha tudo, em vez de deixar um servidor perdido.
 *
 *   node guarda.ts servidor <pasta>      node guarda.ts jogo <pasta> <endereço do mundo> <nome do Golem>
 */
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { semGradle } from "../../../ferramentas/jogo-de-teste.ts";
import { ligar, RAIZ } from "../../../ferramentas/servidor.ts";
import { semEconomia } from "./economia.ts";

export type Recado = { pronto: true } | { linha: string } | { erro: string };

/** Salvar um mundo grande demora. Só depois disto ele é encerrado à força. */
const PRAZO_PARA_SALVAR = 120_000;

/** Como `abrirClientes` das provas, mas sem mostrar janelas pretas. O Gradle só entra na primeira vez, ou se algo mudou. */
function abrirJogo(pasta: string, endereco: string, nome: string): ChildProcess {
	const [pronto] = semGradle(["Casa"], { pasta, endereco, nome }) ?? [];
	if (pronto) {
		// O javaw não abre um terminal. Esconder o java pelo Node esconderia também a janela do jogo.
		return spawn(pronto.java.replace(/java\.exe$/, "javaw.exe"), pronto.opcoes, { cwd: pasta, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, SDL_WINDOW_ACTIVATE_WHEN_SHOWN: "0" } });
	}
	const mods = join(RAIZ, "mods");
	const opcoes = [":cliente-dev:runClienteCasa", "--console=plain", "-q"];
	if (process.platform !== "win32") return spawn("./gradlew", opcoes, { cwd: mods, stdio: ["ignore", "ignore", "inherit"] });
	return spawn("cmd.exe", ["/d", "/s", "/c", `""${join(mods, "gradlew.bat")}" ${opcoes.join(" ")}"`], { cwd: mods, stdio: ["ignore", "ignore", "inherit"], windowsVerbatimArguments: true, windowsHide: true });
}

/** Encerrar o gradlew cancela a tarefa, e o Gradle fecha o jogo que abriu. */
const fecharJogo = (p: ChildProcess) => new Promise<void>((ok) => {
	if (process.platform !== "win32") return void (p.kill(), ok());
	const t = spawn("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
	t.once("error", () => ok());
	t.once("exit", () => ok());
});

const avisar = (r: Recado) => { if (process.connected) process.send!(r, () => undefined); };
const soltou = new Promise<void>((ok) => process.once("disconnect", ok));
// Se o programa caiu, ninguém mais lê o que se escreve aqui.
for (const s of [process.stdout, process.stderr]) s.on("error", () => undefined);
// Ctrl+C no terminal chega a todos: quem decide a hora de fechar é o programa.
process.on("SIGINT", () => undefined);

const [oque, pasta, endereco, nome] = process.argv.slice(2);
try {
	const p: ChildProcess = oque === "servidor" ? await ligar(pasta!, (linha) => avisar({ linha }), semEconomia) : abrirJogo(pasta!, endereco!, nome!);
	const saiu = new Promise<void>((ok) => p.once("exit", () => ok()));
	if (oque === "jogo") semEconomia(p.pid);
	avisar({ pronto: true });
	await Promise.race([soltou, saiu]);
	if (p.exitCode === null) {
		if (oque === "servidor") {
			p.stdin!.write("stop\n");
			await Promise.race([saiu, esperar(PRAZO_PARA_SALVAR)]);
			if (p.exitCode === null) p.kill();
		} else await fecharJogo(p);
	}
	process.exit(0);
} catch (e) {
	avisar({ erro: (e as Error).message });
	// Dá tempo de o recado sair.
	await esperar(200);
	process.exit(1);
}
