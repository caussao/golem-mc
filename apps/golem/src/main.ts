/**
 * Programa principal do Golem.
 *
 *   npm start                        usa o último modo
 *   npm start -- --modo ajudante     só trabalha quando alguém pede
 *   npm start -- --modo autonomo     vida própria quando não há pedidos
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CorpoMcpFabric, Ponte } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "./fila.ts";
import { Gerente } from "./gerente.ts";
import type { Modo } from "./ordens.ts";

const RAIZ = join(import.meta.dirname, "../../..");
const { values } = parseArgs({ options: { modo: { type: "string" }, config: { type: "string", default: join(RAIZ, "data", "golem.json") } } });

interface Config { ponte: string; golem: string; donos: Dono[]; jogo?: string }

function falhar(motivo: string): never {
	console.error(motivo);
	process.exit(2);
}

if (values.modo !== undefined && values.modo !== "autonomo" && values.modo !== "ajudante") falhar("--modo aceita autonomo ou ajudante");
if (!existsSync(values.config)) falhar(`Crie ${values.config}. O formato está em docs/INSTALACAO.md.`);
const config = JSON.parse(await readFile(values.config, "utf8")) as Config;
if (!config.ponte || !config.golem || !Array.isArray(config.donos) || config.donos.length === 0) falhar(`${values.config} precisa de "ponte", "golem" e pelo menos um dono`);
if (config.donos.some((d) => !d.nome || !/^[0-9a-f-]{36}$/i.test(d.uuid))) falhar("cada dono precisa de nome e uuid");

const ponte = await Ponte.daConfiguracao(resolve(RAIZ, config.ponte));
await ponte.conferir(config.golem);
const corpo = new CorpoMcpFabric(ponte);
const jogo = await Jogo.doJar(resolve(RAIZ, config.jogo ?? "run/servidor/versions/26.4.1/server-26.4.1.jar"));
const memoria = new Memoria(join(RAIZ, "data", "mundos", `${await corpo.mundo()}.db`));
const gerente = new Gerente({
	corpo, memoria, jogo, donos: config.donos,
	...(values.modo ? { modo: values.modo as Modo } : {}),
	registrar: (t) => console.log(`${new Date().toLocaleTimeString("pt-BR")}  ${t}`),
});
process.once("SIGINT", () => gerente.encerrar());
console.log(`${config.golem} no modo ${gerente.modo}. Ctrl+C encerra; a fila e a memória ficam salvas.`);
await gerente.rodar();
memoria.fechar();
