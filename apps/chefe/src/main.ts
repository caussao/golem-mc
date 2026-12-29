/**
 * O chefe da equipe: planeja a vila e divide o trabalho entre os Golems. Não tem conta no jogo.
 *
 *   npm run chefe                                    liga e já conversa neste terminal
 *   npm run conversar -- --arquivo data/chefe/porta.json    conversa de outro terminal
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "../../golem/src/fila.ts";
import { abrirPorta } from "../../golem/src/porta.ts";
import { travar } from "../../golem/src/trava.ts";
import { Chefe } from "./chefe.ts";
import { pelaPorta } from "./contato.ts";

const RAIZ = join(import.meta.dirname, "../../..");
const VOLTA_MS = 2000;
const PORTA = 25670;
const { values } = parseArgs({ options: { config: { type: "string", default: join(RAIZ, "data", "chefe.json") }, "sem-ia": { type: "boolean", default: false } } });

interface Config {
	donos: Dono[];
	/** O arquivo da porta de cada Golem, como `data/golem1/porta.json`. */
	golems: string[];
	pasta?: string;
	porta?: number;
	jogo?: string;
	ia?: unknown;
}

function falhar(motivo: string): never {
	console.error(motivo);
	process.exit(2);
}

if (!existsSync(values.config)) falhar(`Crie ${values.config}. O formato está em docs/INSTALACAO.md.`);
const config = JSON.parse(await readFile(values.config, "utf8")) as Config;
if (!Array.isArray(config.donos) || config.donos.length === 0 || config.donos.some((d) => !d.nome || !/^[0-9a-f-]{36}$/i.test(d.uuid))) falhar(`${values.config} precisa de pelo menos um dono, com nome e uuid`);
if (!Array.isArray(config.golems) || config.golems.length === 0 || config.golems.some((g) => typeof g !== "string")) falhar(`${values.config} precisa de "golems": o arquivo da porta de cada um`);

const PASTA = resolve(RAIZ, config.pasta ?? "data/chefe");
const destravar = travar(join(PASTA, "chefe.trava"));
if (!destravar) falhar("Já há um chefe aberto nesta pasta. Feche o outro antes de abrir este.");
const registrar = (t: string) => console.log(`${new Date().toLocaleTimeString("pt-BR")}  ${t}`);
const memoria = new Memoria(join(PASTA, "chefe.db"));
const ia = lerConfigIA(config.ia);
const comIA = config.ia !== undefined && ia.ligada && !values["sem-ia"];
const chefe = new Chefe({
	contatos: config.golems.map((g) => pelaPorta(resolve(RAIZ, g))), donos: config.donos, memoria, registrar,
	...(comIA ? { cerebro: new CerebroClaude({ config: ia, jogo: await Jogo.doJar(resolve(RAIZ, config.jogo ?? "run/servidor/versions/26.4.1/server-26.4.1.jar")), arquivoDeGasto: join(PASTA, "gasto.json"), registrar }) } : {}),
});
const arquivoDaPorta = join(PASTA, "porta.json");
const porta = await abrirPorta(chefe, { arquivo: arquivoDaPorta, porta: config.porta ?? PORTA });

const fim = Promise.withResolvers<void>();
process.once("SIGINT", () => fim.resolve());
// Aberto pelo programa, é assim que ele pede para encerrar; e, se o programa cair, o chefe não fica sozinho.
if (process.connected) process.once("disconnect", () => fim.resolve());
console.log(`Chefe ligado, com ${config.golems.length} Golem(s) na lista. Escreva "ajuda" para ver o que pedir; Ctrl+C encerra, e o plano fica salvo.`);
console.log(comIA ? `IA ligada para ler os pedidos e escolher as construções: até US$ ${ia.tetos.hora} por hora e US$ ${ia.tetos.dia} por dia.` : "IA desligada: ele entende as frases da ajuda.");

/** Quem escreve aqui é o dono principal. */
const leitor = createInterface({ input: process.stdin });
leitor.on("line", (linha) => {
	if (!linha.trim()) return;
	chefe.pedir(config.donos[0]!, linha.trim()).then((r) => console.log(`chefe> ${r}`), (e: unknown) => console.error(`problema: ${(e as Error).message}`));
});

const volta = async () => {
	await chefe.passo().catch((e: unknown) => registrar(`problema: ${(e as Error).message}`));
	relogio = setTimeout(volta, VOLTA_MS);
};
let relogio = setTimeout(volta, 0);
await fim.promise;
clearTimeout(relogio);
leitor.close();
await porta.fechar();
await chefe.encerrar();
memoria.fechar();
destravar();
process.exit();
