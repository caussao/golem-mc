/**
 * Programa principal do Golem.
 *
 *   npm start                        usa o último modo
 *   npm start -- --modo ajudante     só trabalha quando alguém pede
 *   npm start -- --modo autonomo     vida própria quando não há pedidos
 *   npm start -- --percepcao justo   só vale o que ele vê; `total` liga o raio-X
 *   npm start -- --perfil nome       usa este perfil de data/perfis.json, e não o do mundo
 *   npm start -- --sem-ia            só as frases que o código entende; não gasta nada
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import { CorpoMcpFabric, type Percepcao, Ponte } from "@golem/corpo";
import { protegerDoPerfil } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "./fila.ts";
import { Gerente } from "./gerente.ts";
import { CorpoSemGuard } from "./limites.ts";
import type { Modo } from "./ordens.ts";
import { acharPerfil, comandosDe, lerPercepcaoDoArquivo, lerPerfis, type Perfil } from "./perfis.ts";
import { abrirPorta } from "./porta.ts";
import { travar } from "./trava.ts";

const RAIZ = join(import.meta.dirname, "../../..");
const { values } = parseArgs({ options: {
	modo: { type: "string" }, percepcao: { type: "string" }, perfil: { type: "string" },
	config: { type: "string", default: join(RAIZ, "data", "golem.json") }, perfis: { type: "string", default: join(RAIZ, "data", "perfis.json") },
	"sem-ia": { type: "boolean", default: false },
} });

interface Config { ponte: string; golem: string; donos: Dono[]; jogo?: string; guard?: boolean; percepcao?: Percepcao; ia?: unknown }

function falhar(motivo: string): never {
	console.error(motivo);
	process.exit(2);
}

if (values.modo !== undefined && values.modo !== "autonomo" && values.modo !== "ajudante") falhar("--modo aceita autonomo ou ajudante");
if (values.percepcao !== undefined && values.percepcao !== "total" && values.percepcao !== "justo") falhar("--percepcao aceita total ou justo");
if (!existsSync(values.config)) falhar(`Crie ${values.config}. O formato está em docs/INSTALACAO.md.`);
const config = JSON.parse(await readFile(values.config, "utf8")) as Config;
if (!config.ponte || !config.golem || !Array.isArray(config.donos) || config.donos.length === 0) falhar(`${values.config} precisa de "ponte", "golem" e pelo menos um dono`);
if (config.donos.some((d) => !d.nome || !/^[0-9a-f-]{36}$/i.test(d.uuid))) falhar("cada dono precisa de nome e uuid");
let perfis = new Map<string, Perfil>();
try {
	if (config.percepcao !== undefined) lerPercepcaoDoArquivo(config.percepcao, "percepcao");
	if (existsSync(values.perfis)) perfis = lerPerfis(await readFile(values.perfis, "utf8"));
	else if (values.perfil !== undefined) falhar(`Crie ${values.perfis}. O modelo é docs/perfis.exemplo.json.`);
	if (values.perfil !== undefined) acharPerfil(perfis, "", values.perfil);
} catch (e) {
	falhar((e as Error).message);
}

const destravar = travar(join(RAIZ, "data", "golem.trava"));
if (!destravar) falhar("Já há um Golem aberto nesta pasta. Feche o outro antes de abrir este.");

const ponte = await Ponte.daConfiguracao(resolve(RAIZ, config.ponte));
await ponte.conferir(config.golem);
const jogador = new CorpoMcpFabric(ponte);
const mundo = await jogador.mundo();
const perfil = acharPerfil(perfis, mundo, values.perfil);
const guard = perfil?.guard ?? config.guard === true;
const corpo = guard ? jogador : new CorpoSemGuard(jogador);
const donos = perfil?.donos ?? config.donos;
const percepcaoPadrao = perfil?.percepcao ?? config.percepcao;
const jogo = await Jogo.doJar(resolve(RAIZ, config.jogo ?? "run/servidor/versions/26.4.1/server-26.4.1.jar"));
const arquivoDaMemoria = join(RAIZ, "data", "mundos", `${mundo}.db`);
const memoria = new Memoria(arquivoDaMemoria);
await memoria.copiar(arquivoDaMemoria).catch((e) => console.error(`Não consegui fazer a cópia de segurança da memória: ${(e as Error).message}`));
protegerDoPerfil(memoria, perfil?.areas ?? []);
const registrar = (t: string) => console.log(`${new Date().toLocaleTimeString("pt-BR")}  ${t}`);
const ia = lerConfigIA(config.ia);
// Só com "ia" no arquivo: uma chave esquecida no ambiente não pode começar a gastar sozinha.
const comIA = config.ia !== undefined && ia.ligada && !values["sem-ia"];
const gerente = new Gerente({
	corpo, memoria, jogo, donos, comandos: comandosDe(guard, perfil), nome: config.golem, registrar, plantas: join(RAIZ, "data", "plantas"),
	...(values.modo ? { modo: values.modo as Modo } : {}),
	...(values.percepcao ? { percepcao: values.percepcao as Percepcao } : {}), ...(percepcaoPadrao ? { percepcaoPadrao } : {}),
	...(comIA ? { cerebro: new CerebroClaude({ config: ia, jogo, arquivoDeGasto: join(RAIZ, "data", "gasto.json"), registrar }) } : {}),
});
const porta = await abrirPorta(gerente, { arquivo: join(RAIZ, "data", "porta.json") });
process.once("SIGINT", () => gerente.encerrar());
console.log(`${config.golem} no modo ${gerente.modo}, ${gerente.percepcao === "justo" ? "sem raio-X" : "com raio-X"}. Ctrl+C encerra; a fila e a memória ficam salvas.\nPara conversar sem abrir o jogo: npm run conversar`);
console.log(`Mundo: ${mundo}. ${perfil ? `Perfil: ${perfil.nome ?? mundo}, ${perfil.areas?.length ?? 0} áreas protegidas.` : "Sem perfil: vale o golem.json. Para criar um, use este nome em data/perfis.json."}`);
console.log(comIA ? `IA ligada: até US$ ${ia.tetos.hora} por hora e US$ ${ia.tetos.dia} por dia.` : "IA desligada: ele entende só as frases mais comuns. Para ligar, veja docs/INSTALACAO.md.");
try {
	await gerente.rodar();
} finally {
	await porta.fechar();
	memoria.fechar();
	destravar();
}
