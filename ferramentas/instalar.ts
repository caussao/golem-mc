/**
 * Assistente de instalação.
 *
 *   npm run instalar                       pergunta o que precisar
 *   npm run instalar -- --ia               volta a oferecer a IA
 *   npm run instalar -- --pasta <pasta do jogo do Golem>
 *
 * Para testar sem tocar no computador: --raiz, --launcher e --java apontam para outras pastas.
 */
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { lerConfigIA } from "@golem/cerebro";
import { instalar } from "./instalacao/assistente.ts";
import { acessoIA, javaPadrao, lugaresDoJava, pastaDoLauncher, RAIZ } from "./instalacao/pecas.ts";

const { values } = parseArgs({
	options: { pasta: { type: "string" }, ia: { type: "boolean", default: false }, raiz: { type: "string", default: RAIZ }, launcher: { type: "string" }, java: { type: "string" } },
});
const raiz = resolve(values.raiz);

function compilar(casaDoJava: string): Promise<void> {
	const mods = join(raiz, "mods");
	const tarefas = [":cliente-dev:assemble", ":golem-guard:assemble", "--console=plain"];
	const opcoes = { cwd: mods, stdio: ["ignore", "inherit", "inherit"] as ("ignore" | "inherit")[], env: { ...process.env, JAVA_HOME: casaDoJava } };
	// .bat só abre pelo cmd; as aspas externas são exigidas pelo /s.
	const p = process.platform === "win32"
		? spawn("cmd.exe", ["/d", "/s", "/c", `""${join(mods, "gradlew.bat")}" ${tarefas.join(" ")}"`], { ...opcoes, windowsVerbatimArguments: true })
		: spawn("sh", ["./gradlew", ...tarefas], opcoes);
	return new Promise((ok, falha) => {
		p.once("error", falha);
		p.once("exit", (codigo) => (codigo === 0 ? ok() : falha(new Error("a compilação falhou; o motivo está logo acima"))));
	});
}

async function baixar(url: string): Promise<Buffer> {
	const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
	if (!r.ok) throw new Error(`a página respondeu ${r.status}`);
	return Buffer.from(await r.arrayBuffer());
}

const terminal = createInterface({ input: process.stdin, output: process.stdout });
let fechou = false;
const saiu = new Promise<never>((_, falha) => terminal.once("close", () => {
	fechou = true;
	falha(new Error("saiu antes do fim"));
}));
saiu.catch(() => {});
try {
	await instalar({
		raiz, baixar, compilar, ia: values.ia, launcher: resolve(values.launcher ?? pastaDoLauncher()), lugaresDoJava: values.java ? [resolve(values.java)] : lugaresDoJava(),
		...(values.pasta === undefined ? {} : { pasta: values.pasta }),
		acessoIA: () => acessoIA(Object.values(lerConfigIA({}).modelos)),
		...(javaPadrao() === undefined ? {} : { javaPadrao: javaPadrao()! }),
		conversa: { dizer: (t) => console.log(t), ler: (p) => Promise.race([terminal.question(p), saiu]) },
	});
} catch (e) {
	if (!fechou) throw e;
	console.log("\n\nParei aqui. O que você já confirmou ficou feito; rode de novo quando quiser: npm run instalar");
} finally {
	terminal.close();
}
