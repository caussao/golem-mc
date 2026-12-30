/**
 * Pontos salvos: um ensaio guardado inteiro (mundo, memória de cada Golem, quadro e chefe), para recomeçar dali em qualquer vaga.
 *
 *   node ferramentas/pontos.ts --de 205 --nome vila-777                       o ensaio da vaga 205, parado ou andando
 *   node ferramentas/pontos.ts --de run/teste/base-205-antes --nome vila-777  uma pasta guardada à mão: o `world` e o `ensaio-<vaga>`
 *
 * Fica em run/teste/pontos/<nome>. As posições valem em qualquer vaga, porque o mundo é o mesmo. Mudam ao reabrir: o caminho
 * da porta de cada Golem, que é o nome dele para o chefe; o nome do mundo, que cada jogo embaralha com a chave dele; e as horas,
 * que andam junto com o tempo em que o ponto ficou guardado, para o que era recente continuar recente.
 */
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { prepararMundo, TESTE } from "./jogo-de-teste.ts";

export const PONTOS = join(TESTE, "pontos");
export interface Ponto { nome: string; semente: string; golems: string[]; salvo: number; de: string }
export const pastaDoGolem = (nome: string) => nome.toLowerCase();

/** Copia um banco mesmo com alguém gravando nele: o que está só no diário do SQLite vai junto. */
async function copiarBanco(de: string, para: string): Promise<void> {
	await mkdir(dirname(para), { recursive: true });
	await rm(para, { force: true });
	const db = new DatabaseSync(de, { timeout: 10_000 });
	try {
		db.prepare("VACUUM INTO ?").run(para);
	} finally {
		db.close();
	}
}

const mudou = async (arquivo: string) => (await stat(arquivo).catch(() => undefined))?.mtimeMs ?? 0;
/** A cópia do mundo. Com o servidor ligado, espera ele gravar e confere que nada mudou no meio. */
async function copiarMundo(de: string, para: string, andando: boolean): Promise<void> {
	const regioes = async () => Math.max(0, ...await Promise.all((await readdir(de, { recursive: true })).filter((f) => f.endsWith(".mca")).map((f) => mudou(join(de, f)))));
	for (let vez = 0; vez < 4; vez++) {
		if (andando) {
			// O ensaio manda gravar a cada cinco minutos.
			const antes = await mudou(join(de, "level.dat"));
			console.log("esperando o servidor gravar o mundo…");
			for (const fim = Date.now() + 7 * 60_000; Date.now() < fim && await mudou(join(de, "level.dat")) === antes; ) await esperar(500);
			await esperar(4_000);
		}
		const antes = await regioes();
		await rm(para, { recursive: true, force: true });
		// O servidor ligado não deixa ninguém ler a trava dele.
		await cp(de, para, { recursive: true, filter: (f) => basename(f) !== "session.lock" });
		if (await regioes() === antes) return;
	}
	throw new Error("o mundo não parou de mudar durante a cópia; tente de novo");
}

/** `de`: o número da vaga de um ensaio, ou uma pasta com `world` e a pasta do ensaio dentro. */
export async function salvarPonto(de: string, nome: string): Promise<Ponto> {
	const daVaga = /^\d+$/.test(de);
	const dentro = daVaga ? undefined : (await readdir(de, { withFileTypes: true })).find((f) => f.isDirectory() && existsSync(join(de, f.name, "chefe", "chefe.db")));
	if (!daVaga && !dentro) throw new Error(`${de} não tem uma pasta de ensaio com o chefe dentro`);
	const pasta = daVaga ? [`ensaio-${de}`, `cena-${de}`].map((p) => join(TESTE, p)).find((p) => existsSync(join(p, "chefe", "chefe.db"))) : join(de, dentro!.name);
	const mundo = daVaga ? join(TESTE, `servidor${de}`, "world") : join(de, "world");
	if (!pasta || !existsSync(mundo)) throw new Error(`não achei o ensaio e o mundo de ${de}`);
	const { golems: portas } = JSON.parse(await readFile(join(pasta, "chefe", "config.json"), "utf8")) as { golems: string[] };
	const golems = await Promise.all(portas.map(async (p) => (JSON.parse(await readFile(join(pasta, basename(dirname(p)), "config.json"), "utf8")) as { golem: string }).golem));
	const andando = daVaga && await fetch(`http://127.0.0.1:${25600 + Number(de)}`, { signal: AbortSignal.timeout(3_000) }).then(() => true, (e: { cause?: { code?: string } }) => e.cause?.code !== "ECONNREFUSED");
	const para = join(PONTOS, nome), novo = `${para}.novo`;
	await rm(novo, { recursive: true, force: true });
	await mkdir(novo, { recursive: true });
	await copiarMundo(mundo, join(novo, "world"), andando);
	const salvo = andando ? Date.now() : Math.max(...await Promise.all(["chefe.db", "chefe.db-wal"].map((f) => mudou(join(pasta, "chefe", f)))));
	await copiarBanco(join(pasta, "chefe", "chefe.db"), join(novo, "chefe.db"));
	await copiarBanco(join(pasta, "equipe", "quadro.db"), join(novo, "quadro.db"));
	for (const g of golems) {
		const mundos = join(pasta, pastaDoGolem(g), "mundos");
		// Cópias de segurança e mundos de outra chave ficam ao lado: vale o que mudou por último.
		const bancos = await Promise.all((await readdir(mundos)).filter((f) => f.endsWith(".db")).map(async (f) => ({ f: join(mundos, f), quando: Math.max(await mudou(join(mundos, f)), await mudou(join(mundos, `${f}-wal`))) })));
		const [melhor] = bancos.sort((a, b) => b.quando - a.quando);
		if (!melhor) throw new Error(`${g} não tem memória em ${mundos}`);
		await copiarBanco(melhor.f, join(novo, `${pastaDoGolem(g)}.db`));
	}
	const resultado = JSON.parse(await readFile(join(pasta, "resultado.json"), "utf8").catch(() => "{}")) as { semente?: string };
	const daPropriedade = daVaga ? /^level-seed=(.*)$/m.exec(await readFile(join(TESTE, `servidor${de}`, "server.properties"), "utf8").catch(() => ""))?.[1] : undefined;
	const ponto: Ponto = { nome, semente: daPropriedade ?? resultado.semente ?? "0", golems, salvo, de: resolve(daVaga ? pasta : de) };
	await writeFile(join(novo, "ponto.json"), JSON.stringify(ponto, undefined, "\t"));
	await rm(para, { recursive: true, force: true });
	await rename(novo, para);
	return ponto;
}

export const lerPonto = async (nome: string): Promise<Ponto> => JSON.parse(await readFile(join(PONTOS, nome, "ponto.json"), "utf8")) as Ponto;

/** Uma data em ms, de 2020 a 2033: nada mais no estado chega perto deste tamanho, fora as casas decimais de uma coordenada (508.1603209948078). */
const DATA = /(?<![\d.])1[6-9]\d{11}(?!\d)/g;
const PORTA = /[A-Za-z]:(?:\\\\|\/)[^"]*?(golem\d?)(?:\\\\|\/)porta\.json/g;
/** Adianta todas as horas do banco e troca o caminho das portas. */
export function trazerParaHoje(arquivo: string, quanto: number, pasta: string): void {
	// A hora de um arquivo tem fração de milissegundo, e as do estado são inteiras.
	const adianta = Math.round(quanto);
	const db = new DatabaseSync(arquivo);
	try {
		db.function("trazer", { deterministic: true }, (t) => String(t).replace(DATA, (n) => String(Number(n) + adianta)).replace(PORTA, (_t, g: string) => JSON.stringify(join(pasta, g, "porta.json")).slice(1, -1)));
		// Já assim: a troca para este modo não espera a vez, e quatro Golems abrindo juntos o quadro se derrubariam.
		db.exec("PRAGMA journal_mode = WAL; BEGIN");
		for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) for (const { name: coluna, type } of db.prepare(`PRAGMA table_info("${name}")`).all()) {
			if (type === "TEXT") db.exec(`UPDATE "${name}" SET "${coluna}" = trazer("${coluna}") WHERE "${coluna}" GLOB '*1[6-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]*' OR "${coluna}" LIKE '%porta.json%'`);
			else db.exec(`UPDATE "${name}" SET "${coluna}" = "${coluna}" + ${adianta} WHERE "${coluna}" BETWEEN 1600000000000 AND 1999999999999`);
		}
		// O mapa da equipe guarda as horas em segundos.
		for (const [tabela, colunas] of [["pedaco", ["visto", "bichos"]], ["bicho", ["visto", "abatido", "vazio"]]] as const) {
			if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabela)) for (const c of colunas) db.exec(`UPDATE "${tabela}" SET "${c}" = "${c}" + ${Math.round(adianta / 1000)} WHERE "${c}" > 0`);
		}
		db.exec("COMMIT");
	} finally {
		db.close();
	}
}

/**
 * Põe o ponto na vaga: o mundo no servidor dela e os bancos em `pasta`. A memória de cada Golem fica em `<golem>/memoria.db`
 * até o jogo dele abrir e dizer como o mundo se chama ali; `darNome` a põe no lugar.
 */
export async function porNaVaga(ponto: Ponto, vaga: number, pasta: string): Promise<void> {
	const de = join(PONTOS, ponto.nome), modelo = join(TESTE, "servidor"), novo = join(TESTE, `servidor${vaga}`);
	// Vaga nova: o que `prepararMundo` baixaria já está no servidor modelo.
	if (!existsSync(novo)) for (const f of ["fabric-server.jar", "mods", "versions", "libraries", ".fabric"]) if (existsSync(join(modelo, f))) await cp(join(modelo, f), join(novo, f), { recursive: true });
	const servidor = await prepararMundo(vaga, ponto.semente, {}, ponto.golems, true);
	await rm(join(servidor, "world"), { recursive: true, force: true, maxRetries: 5 });
	await cp(join(de, "world"), join(servidor, "world"), { recursive: true });
	await rm(pasta, { recursive: true, force: true, maxRetries: 5 });
	for (const [banco, lugar] of [["chefe.db", "chefe/chefe.db"], ["quadro.db", "equipe/quadro.db"], ...ponto.golems.map((g) => [`${pastaDoGolem(g)}.db`, `${pastaDoGolem(g)}/memoria.db`])] as [string, string][]) {
		await mkdir(dirname(join(pasta, lugar)), { recursive: true });
		await cp(join(de, banco), join(pasta, lugar));
		trazerParaHoje(join(pasta, lugar), Date.now() - ponto.salvo, pasta);
	}
}
/** Devolve o arquivo da memória, já com o nome que o jogo desta vaga dá ao mundo. */
export async function darNome(pasta: string, golem: string, mundo: string): Promise<string> {
	const arquivo = join(pasta, pastaDoGolem(golem), "mundos", `${mundo}.db`);
	await mkdir(dirname(arquivo), { recursive: true });
	await rename(join(pasta, pastaDoGolem(golem), "memoria.db"), arquivo);
	return arquivo;
}

if (import.meta.main) {
	const { values } = parseArgs({ options: { de: { type: "string" }, nome: { type: "string" } } });
	if (!values.de || !values.nome) {
		const nomes = await readdir(PONTOS).catch(() => []);
		for (const n of nomes.filter((x) => !x.endsWith(".novo"))) { const p = await lerPonto(n); console.log(`${n}: semente ${p.semente}, ${p.golems.length} Golems, salvo em ${new Date(p.salvo).toLocaleString("pt-BR")}`); }
		console.log("Para salvar: --de <vaga ou pasta> --nome <nome>");
	} else {
		const p = await salvarPonto(values.de, values.nome);
		console.log(`${p.nome}: semente ${p.semente}, ${p.golems.join(", ")}, em ${join(PONTOS, p.nome)}`);
	}
}
