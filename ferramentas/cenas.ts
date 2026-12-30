/**
 * Cenas curtas no jogo de verdade: cada uma começa no ponto que interessa, com o chefe, os Golems e a IA de verdade, e acaba
 * assim que o resultado sai. As cenas ficam em `cenas-da-vila.ts`; os pontos de partida, em run/teste/pontos (`pontos.ts`).
 *
 *   node ferramentas/cenas.ts                                   mostra as cenas e os pontos que há
 *   node ferramentas/cenas.ts --cenas noite,casa --paralelo 2 --retrato run/ensaio/8cfc588 --vagas 265,270,275
 *   … --cenas todas --vezes 2      todas as da vila, duas vezes cada uma
 *   … --sem-ia                     sem a IA (não vale como prova)
 *   … --guardar <nome>             salva o fim da cena como um ponto novo (uma cena só)
 *   node ferramentas/cenas.ts --comparar run/teste/cenas/a.json,run/teste/cenas/b.json
 *   node ferramentas/cenas.ts --fechar --vagas 265              fecha o que tiver ficado aberto nestas vagas
 *
 * Sem `--retrato`, vale o código desta pasta. Só abre outro jogo com memória e lugar para mais um; até lá, espera a vez.
 * Resultado em run/teste/cenas/<data>.json, e o diário de cada uma em run/teste/diarios.
 */
import { type ChildProcess, execFileSync, fork, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CENAS, type CenaDeProva, type CenaDoPalco, DE_SEMPRE, type Fim, type Medidas } from "./cenas-da-vila.ts";
import { TESTE } from "./jogo-de-teste.ts";
import { lerIA, Palco } from "./palco.ts";
import { PONTOS, salvarPonto } from "./pontos.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: {
	cenas: { type: "string" }, paralelo: { type: "string", default: "1" }, retrato: { type: "string", default: RAIZ }, vagas: { type: "string", default: "265,270,275" }, vezes: { type: "string", default: "1" },
	"sem-ia": { type: "boolean", default: false }, "config-ia": { type: "string" }, guardar: { type: "string" }, comparar: { type: "string" }, fechar: { type: "boolean", default: false },
	/** Uso interno: roda uma cena neste processo e manda o resultado a quem o abriu. */
	uma: { type: "string" }, vaga: { type: "string" },
} });
const RESULTADOS = join(TESTE, "cenas");
/** Servidor e quatro jogos. */
const JAVAS_POR_CENA = 5;
const MAX_JAVAS = 28;
const GIGAS_LIVRES = 13;
/** Quanto a montagem e o fechamento podem levar além do prazo da cena. */
const FOLGA_S = 600;

interface Resultado { cena: string; vaga: number; passou: boolean; /** Em segundos: a cena, e tudo, com abrir e fechar. */ tempo: number; total: number; medidas: Medidas; porque?: string; linha?: string; diario: string }

/** Com a hora: a segunda vez da mesma cena não apaga a primeira. */
const nomeDoDiario = (cena: string, vaga: number) => `cena-${cena}-${vaga}-${new Date().toTimeString().slice(0, 5).replace(":", "")}`;

// --- uma cena ----------------------------------------------------------------------

async function rodarNoPalco(nome: string, cena: CenaDoPalco, vaga: number): Promise<Resultado> {
	const inicio = Date.now(), diario = nomeDoDiario(nome, vaga);
	const total = () => Math.round((Date.now() - inicio) / 1000);
	let p: Palco | undefined, fim: Fim = { porque: "não começou" }, medidas: Medidas = {}, tempo = 0;
	// Quem abriu esta cena caiu, ou mandou parar: fecha o jogo em vez de deixá-lo sozinho.
	process.once("disconnect", () => { setTimeout(() => process.exit(1), 60_000).unref(); (p?.fechar() ?? Promise.resolve()).finally(() => process.exit(1)); });
	try {
		p = await Palco.abrir({ ponto: cena.ponto, vaga, retrato: resolve(values.retrato), diario, golems: cena.golems });
		const palco = p;
		process.send?.({ aberto: true });
		await cena.montar(palco);
		await palco.comecar(cena.hora, values["sem-ia"] ? undefined : await lerIA(values["config-ia"]));
		let seguidas = 0, quando = 0;
		for (fim = { porque: `passou do prazo de ${cena.prazo} s` }; palco.s < cena.prazo; await esperar(700)) {
			if (palco.caiu) { fim = { porque: palco.caiu }; break; }
			try {
				await palco.olharOnde();
				const saiu = await cena.olhar(palco);
				if (saiu) { fim = saiu; break; }
				if (palco.s - quando > 5) {
					quando = palco.s;
					const morreu = await palco.mortes();
					if (morreu.length > 0) { fim = { porque: `morreu: ${morreu.join(", ")}`, linha: palco.culpa(/morri em/, /perdi \d+ de vida/) }; break; }
				}
				seguidas = 0;
			} catch (e) {
				// O servidor engasga ao gravar, e o banco pode estar ocupado: uma vez não quer dizer nada.
				palco.m.anotar(`medida falhou: ${(e as Error).message}`);
				if (++seguidas >= 5) throw e;
			}
		}
		tempo = palco.s;
		const visto = await cena.medir?.(palco);
		medidas = { ...visto?.medidas, ...(palco.atalhos.size > 0 ? { "voltas por /kill": Object.fromEntries(palco.atalhos) } : {}), "US$ de IA": palco.gastoComIA() };
		if (!fim.porque && visto?.fim) fim = visto.fim;
		const morreu = await palco.mortes();
		if (!fim.porque && morreu.length > 0) fim = { porque: `morreu: ${morreu.join(", ")}`, linha: palco.culpa(/morri em/) };
		if (fim.porque) fim.linha ??= palco.culpa(...cena.culpa ?? [], /ERRO/, /\[chefe\] /);
		if (values.guardar) {
			palco.m.comando("save-all flush");
			await esperar(8_000);
		}
	} catch (e) {
		fim = { porque: `a cena não rodou: ${(e as Error).message}` };
		console.error((e as Error).stack);
	}
	p?.m.anotar(`FIM ${fim.porque ?? "passou"} ${JSON.stringify(medidas)}`);
	await p?.fechar();
	if (values.guardar && p) await salvarPonto(String(vaga), values.guardar);
	return { cena: nome, vaga, passou: fim.porque === undefined, tempo, total: total(), medidas, ...(fim.porque ? { porque: fim.porque } : {}), ...(fim.linha ? { linha: fim.linha } : {}), diario: `run/teste/diarios/${diario}.log` };
}

// --- várias ------------------------------------------------------------------------

const abertas = new Map<number, ChildProcess>();
/** Encerra o processo com tudo o que ele abriu. */
const matar = (p: ChildProcess) => { if (p.pid !== undefined && p.exitCode === null) spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" }); };
const portasDe = (vaga: number) => [25_600 + vaga, ...[0, 1, 2, 3].map((i) => 25_620 + vaga + i)];
const pwsh = (comando: string) => execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", comando], { encoding: "utf8", windowsHide: true }).trim();
/** Os processos java que escutam nas portas destas vagas. */
const donosDas = (vagas: readonly number[]): number[] => pwsh(`$p = ${vagas.flatMap(portasDe).join(",")}; Get-NetTCPConnection -State Listen -EA 0 | ? { $p -contains $_.LocalPort } | % OwningProcess | sort -Unique | ? { (Get-Process -Id $_ -EA 0).Name -eq 'java' }`).split(/\s+/).filter(Boolean).map(Number);
function fecharVagas(vagas: readonly number[]): number {
	const pids = donosDas(vagas);
	for (const pid of pids) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
	return pids.length;
}
function maquina(): { javas: number; gigas: number } {
	const [javas, gigas] = pwsh("@(Get-Process java -EA 0).Count; [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB).ToString()").split(/\s+/).map(Number);
	return { javas: javas!, gigas: gigas! };
}

/** Um de cada vez: quem está abrindo ainda não aparece na conta. */
let abrindo: Promise<unknown> = Promise.resolve();
function aVez<T>(fazer: (abriu: () => void) => Promise<T>): Promise<T> {
	const { promise, resolve: abriu } = Promise.withResolvers<void>();
	const r = abrindo.then(async () => {
		for (let avisou = false; ; await esperar(4_000)) {
			const { javas, gigas } = maquina();
			if (javas + JAVAS_POR_CENA <= MAX_JAVAS && gigas >= GIGAS_LIVRES) break;
			if (!avisou) console.log(`esperando a máquina: ${javas} processos java, ${gigas} GB livres`);
			avisou = true;
		}
		return fazer(abriu).finally(abriu);
	});
	abrindo = Promise.race([promise, r.then(() => undefined, () => undefined)]);
	return r;
}

async function rodar(nome: string, vaga: number): Promise<Resultado> {
	const cena = CENAS[nome]!, deProva = typeof cena === "function" ? undefined : cena, inicio = Date.now(), total = () => Math.round((Date.now() - inicio) / 1000);
	const ruim = (porque: string): Resultado => ({ cena: nome, vaga, passou: false, tempo: total(), total: total(), medidas: {}, porque, diario: "run/teste/diarios" });
	if (donosDas([vaga]).length > 0) return ruim(`a vaga ${vaga} está em uso`);
	return aVez(async (abriu) => {
		console.log(`${nome} começou na vaga ${vaga}`);
		const prazo = AbortSignal.timeout(((deProva ?? (cena as () => CenaDoPalco)()).prazo + FOLGA_S) * 1000);
		try {
			return deProva ? await rodarProva(nome, deProva, vaga, abriu, prazo) : await new Promise<Resultado>((ok) => {
				const passar = ["sem-ia", "guardar", "config-ia", "retrato"].flatMap((k) => { const v = values[k as "retrato"] as string | boolean | undefined; return v === undefined || v === false ? [] : v === true ? [`--${k}`] : [`--${k}`, v]; });
				const p = fork(import.meta.filename, ["--uma", nome, "--vaga", String(vaga), ...passar], { cwd: RAIZ, stdio: ["ignore", "inherit", "inherit", "ipc"] });
				abertas.set(vaga, p);
				let r: Resultado | undefined;
				p.on("message", (x: { aberto?: true; resultado?: Resultado }) => { if (x.aberto) abriu(); r = x.resultado ?? r; });
				prazo.addEventListener("abort", () => { r ??= ruim("travou: passou do prazo e não fechou"); matar(p); });
				p.once("exit", (c) => ok(r ?? ruim(`a cena fechou sozinha (código ${c})`)));
			});
		} finally {
			abertas.delete(vaga);
			fecharVagas([vaga]);
		}
	});
}

/** Um `prova-*.ts`, do retrato quando ele o tem, e senão desta pasta. */
async function rodarProva(nome: string, { prova, args = [] }: CenaDeProva, vaga: number, abriu: () => void, prazo: AbortSignal): Promise<Resultado> {
	const casa = [resolve(values.retrato), RAIZ].find((r) => existsSync(join(r, "ferramentas", prova)));
	const inicio = Date.now(), tempo = () => Math.round((Date.now() - inicio) / 1000), falhas: string[] = [];
	const diario = `run/teste/diarios/${nomeDoDiario(nome, vaga)}.log`, linhas: string[] = [];
	if (!casa) return { cena: nome, vaga, passou: false, tempo: 0, total: 0, medidas: {}, porque: `não existe ferramentas/${prova}`, diario };
	let medidas: Medidas = casa === RAIZ && resolve(values.retrato) !== RAIZ ? { código: "desta pasta, e não do retrato" } : {};
	const p = spawn(process.execPath, [join(casa, "ferramentas", prova), "--vaga", String(vaga), ...args], { cwd: casa, stdio: ["ignore", "pipe", "pipe"] });
	abertas.set(vaga, p);
	setTimeout(abriu, 90_000).unref();
	for (const saida of [p.stdout!, p.stderr!]) createInterface({ input: saida }).on("line", (l) => {
		linhas.push(l);
		if (l.includes("✖")) falhas.push(l.trim());
		if (l.startsWith("MEDIDAS ")) medidas = { ...medidas, ...JSON.parse(l.slice(8)) as Medidas };
	});
	const codigo = await new Promise<number | null>((ok) => { p.once("close", ok); prazo.addEventListener("abort", () => { falhas.push("travou: passou do prazo"); matar(p); }); });
	await writeFile(join(RAIZ, diario), linhas.join("\n"));
	const passou = codigo === 0 && falhas.length === 0;
	return { cena: nome, vaga, passou, tempo: tempo(), total: tempo(), medidas, ...(passou ? {} : { porque: falhas[0] ?? `saiu com o código ${codigo}: ${linhas.at(-1) ?? ""}` }), diario };
}

const emTexto = (v: unknown): string => (typeof v === "object" && v !== null ? Object.entries(v).map(([k, x]) => `${k} ${emTexto(x)}`).join(", ") : String(v ?? "—"));
function mostrar(rs: readonly Resultado[]): void {
	console.log(`\n${"cena".padEnd(12)}${"".padEnd(8)}${"cena".padStart(7)}${"tudo".padStart(7)}  medidas`);
	for (const r of rs) {
		console.log(`${r.cena.padEnd(12)}${(r.passou ? "passou" : "FALHOU").padEnd(8)}${`${Math.round(r.tempo)} s`.padStart(7)}${`${r.total} s`.padStart(7)}  ${Object.entries(r.medidas).map(([k, v]) => `${k}: ${emTexto(v)}`).join("; ")}`);
		if (!r.passou) console.log(`${"".padEnd(12)}por quê: ${r.porque}\n${r.linha ? `${"".padEnd(12)}diário: ${r.linha}\n` : ""}${"".padEnd(12)}${r.diario}`);
	}
	console.log(`${rs.filter((r) => r.passou).length} de ${rs.length} passaram`);
}

interface Rodada { quando: string; retrato: string; ia: boolean; cenas: Resultado[] }
async function comparar(arquivos: string[]): Promise<void> {
	const rodadas = await Promise.all(arquivos.map(async (a) => JSON.parse(await readFile(a, "utf8")) as Rodada));
	const nomes = [...new Set(rodadas.flatMap((r) => r.cenas.map((c) => c.cena)))];
	console.log(`${"cena".padEnd(12)}${rodadas.map((r) => r.retrato.padStart(26)).join("")}`);
	for (const n of nomes) console.log(n.padEnd(12) + rodadas.map((r) => {
		const cs = r.cenas.filter((c) => c.cena === n);
		const boas = cs.filter((c) => c.passou);
		return (cs.length === 0 ? "—" : `${boas.length} de ${cs.length}${boas.length > 0 ? `, ${Math.round(boas.reduce((s, c) => s + c.tempo, 0) / boas.length)} s` : ""}`).padStart(26);
	}).join(""));
}

if (values.uma) {
	const cena = CENAS[values.uma];
	if (typeof cena !== "function") throw new Error(`${values.uma} não é uma cena do palco`);
	const resultado = await rodarNoPalco(values.uma, cena(), Number(values.vaga));
	if (process.send) await new Promise((ok) => process.send!({ resultado }, ok));
	else mostrar([resultado]);
	process.exit(resultado.passou ? 0 : 1);
}
if (values.comparar) {
	await comparar(values.comparar.split(","));
	process.exit();
}
const vagas = values.vagas.split(",").map(Number);
if (values.fechar) {
	console.log(`${fecharVagas(vagas)} processos fechados`);
	process.exit();
}
if (!values.cenas) {
	for (const [n, c] of Object.entries(CENAS)) { const x = typeof c === "function" ? c() : c; console.log(`${n.padEnd(12)}${x.oque}${"prova" in x && !existsSync(join(RAIZ, "ferramentas", x.prova)) ? ` (falta ferramentas/${x.prova})` : ""}`); }
	console.log(`pontos salvos: ${existsSync(PONTOS) ? readdirSync(PONTOS).join(", ") : "nenhum"}`);
	process.exit();
}
const pedidas = values.cenas === "todas" ? DE_SEMPRE : values.cenas.split(",");
const semNome = pedidas.filter((n) => !Object.hasOwn(CENAS, n));
if (semNome.length > 0) throw new Error(`não há a cena ${semNome.join(", ")}`);
const fila = Array.from({ length: Number(values.vezes) }, () => pedidas).flat();
if (values.guardar && fila.length > 1) throw new Error("--guardar vale para uma cena só");

const fecharTudo = () => { for (const [vaga, p] of abertas) { matar(p); fecharVagas([vaga]); } abertas.clear(); };
process.on("exit", fecharTudo);
for (const sinal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"] as const) process.on(sinal, () => process.exit(1));

const rodada: Rodada = { quando: new Date().toISOString(), retrato: resolve(values.retrato) === RAIZ ? "desta pasta" : basename(resolve(values.retrato)), ia: !values["sem-ia"], cenas: [] };
await mkdir(RESULTADOS, { recursive: true });
const arquivo = join(RESULTADOS, `${rodada.quando.slice(0, 19).replaceAll(":", "-")}.json`);
await Promise.all(vagas.slice(0, Number(values.paralelo)).map(async (vaga) => {
	for (let nome; (nome = fila.shift()) !== undefined; ) {
		const r = await rodar(nome, vaga);
		rodada.cenas.push(r);
		console.log(`${nome}: ${r.passou ? "passou" : `FALHOU, ${r.porque}`} em ${Math.round(r.tempo)} s`);
		await writeFile(arquivo, JSON.stringify(rodada, undefined, "\t"));
	}
}));
mostrar(rodada.cenas);
console.log(`Resultado em ${arquivo}`);
process.exit(rodada.cenas.every((r) => r.passou) ? 0 : 1);
