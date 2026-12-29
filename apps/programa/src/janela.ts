import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EDGE = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter((p) => p !== undefined).map((p) => join(p, "Microsoft", "Edge", "Application", "msedge.exe"));

/** Abre a tela como a janela de um programa. O perfil é só dela: nada do navegador da pessoa entra nem sai. */
export function abrirJanela(url: string, perfil: string): void {
	const edge = process.platform === "win32" ? EDGE.find((p) => existsSync(p)) : undefined;
	const [programa, ...args] = edge ? [edge, `--app=${url}`, `--user-data-dir=${perfil}`, "--window-size=1240,860", "--no-first-run", "--no-default-browser-check", "--disable-sync"]
		: process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : [process.platform === "darwin" ? "open" : "xdg-open", url];
	const p: ChildProcess = spawn(programa!, args, { stdio: "ignore", detached: true });
	p.on("error", () => console.error(`Abra no navegador: ${url}`));
	p.unref();
}
