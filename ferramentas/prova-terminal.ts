/**
 * Prova do terminal e do painel com o programa de verdade e o corpo no jogo: tudo é pedido por
 * `npm run conversar`, sem ninguém falar no chat, e conferido no servidor.
 *
 *   npm run prova:terminal                 vaga 7
 *   npm run prova:terminal -- --vaga 6
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs, stripVTControlCharacters } from "node:util";
import type { Retrato } from "../apps/golem/src/central.ts";
import type { ArquivoDaPorta } from "../apps/golem/src/porta.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "7" } } });
const vaga = Number(values.vaga);
const NOMES = ["Ana", "Beto"];
let falhas = 0;
function conferir(nome: string, ok: boolean, detalhe = ""): void {
	if (!ok) falhas++;
	console.log(`${ok ? "✔" : "✖"} ${nome}${ok || !detalhe ? "" : `: ${detalhe}`}`);
}
const main = (config: string) => spawn(process.execPath, [join(RAIZ, "apps/golem/src/main.ts"), "--config", config, "--modo", "ajudante", "--sem-ia"], { stdio: ["ignore", "pipe", "pipe"] });
const saida = (p: ChildProcess) => new Promise<number | null>((ok) => p.once("exit", ok));
const conversar = (...args: string[]) => new Promise<string>((ok) => {
	execFile(process.execPath, [join(RAIZ, "apps/golem/src/conversar.ts"), ...args], { timeout: 20_000 }, (_e, fora, erro) => ok(stripVTControlCharacters(fora + erro).trim()));
});

const m = await MundoDeTeste.abrir({ vaga, semente: "9042", diario: `terminal-${vaga}`, jogadores: ["Ana"], donos: NOMES });
let programa: ChildProcess | undefined;
try {
	const config = join(TESTE, `golem-${vaga}.json`);
	await writeFile(config, JSON.stringify({ ponte: join(m.pastaDoCliente, "config", "mcpfabric.config.json"), golem: "Golem", donos: NOMES.map((nome) => ({ nome, uuid: uuidOffline(nome) })) }));
	m.comando("time set day", "difficulty peaceful", "clear Golem", "give Golem oak_log 4");
	conferir("com ele desligado, o terminal explica como ligar", /desligado/i.test(await conversar("status")));

	programa = main(config);
	await new Promise<void>((ok, falha) => {
		programa!.once("exit", (c) => falha(new Error(`o programa fechou sozinho (código ${c})`)));
		createInterface({ input: programa!.stderr! }).on("line", (l) => m.anotar(`programa: ${l}`));
		createInterface({ input: programa!.stdout! }).on("line", (l) => { m.anotar(`programa: ${l}`); if (/no modo/.test(l)) ok(); });
	});
	const dizer = async (...args: string[]) => { const r = await conversar(...args); m.anotar(`terminal: ${args.join(" ")} → ${r}`); return r; };

	const outro = main(config);
	conferir("um segundo Golem na mesma pasta se recusa a abrir", await saida(outro) === 2);

	const status = await dizer("status");
	conferir("status mostra a vida e o modo", /Vida 20/.test(status) && /ajudante/.test(status), status);
	const pedido = await dizer("faz 8 tábuas de carvalho");
	conferir("aceita um pedido", /anotei/.test(pedido), pedido);
	conferir("e o cumpre no jogo", await ate(40, async () => await m.quantos("Golem", "oak_planks") >= 8), `${await m.quantos("Golem", "oak_planks")} tábuas`);
	const beto = await dizer("--como", "Beto", "para");
	conferir("fala como outro dono", /parei/.test(beto), beto);

	const { endereco, token } = JSON.parse(await readFile(join(RAIZ, "data", "porta.json"), "utf8")) as ArquivoDaPorta;
	const pagina = await fetch(endereco);
	conferir("o painel abre", pagina.ok && /<html/i.test(await pagina.text()));
	conferir("sem a senha, o painel não mostra nada", (await fetch(`${endereco}/retrato`)).status === 401);
	const retrato = await (await fetch(`${endereco}/retrato`, { headers: { authorization: `Bearer ${token}` } })).json() as Retrato;
	conferir("com ela, mostra o corpo, a mochila e que está parado", retrato.pausado && retrato.corpo?.vida === 20 && (retrato.inventario["oak_planks"] ?? 0) >= 8, JSON.stringify(retrato).slice(0, 300));
	await dizer("continua");
	await esperar(500);
	conferir("continua vale", !(await (await fetch(`${endereco}/retrato`, { headers: { authorization: `Bearer ${token}` } })).json() as Retrato).pausado);
} catch (e) {
	conferir("a prova terminou", false, (e as Error).message);
} finally {
	if (programa && programa.exitCode === null) { const fim = saida(programa); programa.kill(); await fim; }
	await m.fechar();
}
console.log(falhas === 0 ? "Terminal e painel funcionando." : `${falhas} falha(s). Diário: run/teste/diarios/terminal-${vaga}.log`);
process.exitCode = falhas === 0 ? 0 : 1;
