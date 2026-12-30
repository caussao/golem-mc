/**
 * Programa principal do Golem.
 *
 *   npm start                        usa o último modo
 *   npm start -- --modo ajudante     só trabalha quando alguém pede
 *   npm start -- --modo autonomo     vida própria quando não há pedidos
 *   npm start -- --percepcao justo   só vale o que ele vê; `total` liga o raio-X
 *   npm start -- --perfil nome       usa este perfil de data/perfis.json, e não o do mundo
 *   npm start -- --sem-ia            só as frases que o código entende; não gasta nada
 *   npm start -- --config data/golem2.json   outro Golem, com a pasta dele
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { abrirAtlas, AtlasTardio, seedDoMundo } from "@golem/atlas";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import { CorpoMcpFabric, type Percepcao, Ponte } from "@golem/corpo";
import { Elos, protegerDoPerfil } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { chamarPorta } from "./cliente.ts";
import type { Dono } from "./fila.ts";
import { Gerente } from "./gerente.ts";
import { CorpoSemGuard } from "./limites.ts";
import type { Modo } from "./ordens.ts";
import { acharPerfil, comandosDe, lerPercepcaoDoArquivo, lerPerfis, lerSemente, type Perfil } from "./perfis.ts";
import { abrirPorta } from "./porta.ts";
import { travar } from "./trava.ts";

const RAIZ = join(import.meta.dirname, "../../..");
const comPrograma = process.connected === true;
const { values } = parseArgs({ options: {
	modo: { type: "string" }, percepcao: { type: "string" }, perfil: { type: "string" },
	config: { type: "string", default: join(RAIZ, "data", "golem.json") }, perfis: { type: "string", default: join(RAIZ, "data", "perfis.json") },
	"sem-ia": { type: "boolean", default: false },
} });

interface Config {
	ponte: string; golem: string; donos: Dono[]; jogo?: string; guard?: boolean; percepcao?: Percepcao; ia?: unknown;
	/** Onde este Golem guarda memória, trava e porta. Cada um precisa da sua. */
	pasta?: string;
	porta?: number;
	/** Pasta comum dos Golems que jogam no mesmo mundo: reservas, o que cada um viu e o estoque. */
	equipe?: string;
	/** Com outros Golems no mundo: `@golem` é com o primeiro, e este só atende pelo próprio nome ou por `@golems`. */
	soPeloNome?: boolean;
	/** A semente do mundo, se a pessoa souber. Entre aspas: um número deste tamanho perde casas. */
	semente?: string;
	/** Pasta do mundo, quando ele é deste computador: a semente sai de lá. */
	mundo?: string;
	/** `false`: não usa a semente, mesmo sabendo qual é. */
	atlas?: boolean;
	/** Anota por onde anda, em `passos.jsonl`, ao lado da memória. Só os testes ligam. */
	passos?: boolean;
	/** Arquivo da porta do chefe, para levar a ele o que os donos pedirem pelo chat. */
	chefe?: string;
}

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
	if (config.semente !== undefined) config.semente = lerSemente(config.semente, "semente");
	if (existsSync(values.perfis)) perfis = lerPerfis(await readFile(values.perfis, "utf8"));
	else if (values.perfil !== undefined) falhar(`Crie ${values.perfis}. O modelo é docs/perfis.exemplo.json.`);
	if (values.perfil !== undefined) acharPerfil(perfis, "", values.perfil);
} catch (e) {
	falhar((e as Error).message);
}

const PASTA = resolve(RAIZ, config.pasta ?? "data");
const destravar = travar(join(PASTA, "golem.trava"));
if (!destravar) falhar("Já há um Golem aberto nesta pasta. Feche o outro antes de abrir este.");

const ponte = await Ponte.daConfiguracao(resolve(RAIZ, config.ponte));
await ponte.conferir(config.golem);
const jogador = new CorpoMcpFabric(ponte, [...(config.soPeloNome ? [] : ["golem"]), config.golem, "golems", "todos"]);
const mundo = await jogador.mundo();
const perfil = acharPerfil(perfis, mundo, values.perfil);
const guard = perfil?.guard ?? config.guard === true;
const corpo = guard ? jogador : new CorpoSemGuard(jogador);
const donos = perfil?.donos ?? config.donos;
const percepcaoPadrao = perfil?.percepcao ?? config.percepcao;
const jar = resolve(RAIZ, config.jogo ?? "run/servidor/versions/26.4.1/server-26.4.1.jar");
const jogo = await Jogo.doJar(jar);
const arquivoDaMemoria = join(PASTA, "mundos", `${mundo}.db`);
const memoria = new Memoria(arquivoDaMemoria);
await memoria.copiar(arquivoDaMemoria).catch((e) => console.error(`Não consegui fazer a cópia de segurança da memória: ${(e as Error).message}`));
protegerDoPerfil(memoria, perfil?.areas ?? []);
const registrar = (t: string) => console.log(`${new Date().toLocaleTimeString("pt-BR")}  ${t}`);
const ia = lerConfigIA(config.ia);
// Só com "ia" no arquivo: uma chave esquecida no ambiente não pode começar a gastar sozinha.
const comIA = config.ia !== undefined && ia.ligada && !values["sem-ia"];
// O nome do mundo não serve de nome aqui: cada jogo o embaralha com uma chave própria, e o mesmo mundo tem um nome para cada Golem.
const quadro = config.equipe === undefined ? undefined : new Quadro(join(resolve(RAIZ, config.equipe), "quadro.db"), config.golem);
const portaDoChefe = config.chefe === undefined ? undefined : resolve(RAIZ, config.chefe);
// A pasta é de todos os Golems do computador: o que um calcula serve aos outros.
const semente = { escrita: perfil?.semente ?? config.semente, mundo: config.mundo === undefined ? undefined : resolve(RAIZ, config.mundo) };
const comAtlas = (perfil?.atlas ?? config.atlas) !== false && (semente.escrita !== undefined || semente.mundo !== undefined);
const atlas = !comAtlas ? undefined : new AtlasTardio(() => {
	const seed = seedDoMundo(semente);
	return seed === undefined ? undefined : abrirAtlas({ seed, pasta: join(RAIZ, "data", "atlas"), jar, registrar }).then((a) => {
		// Já vai calculando em volta: na primeira busca o mapa está pronto.
		if (a) void corpo.estado().then((e) => a.esperar(e, 2000)).catch(() => undefined);
		return a;
	});
});
// A primeira pergunta abre o mapa, se a semente já está à mão.
atlas?.biomaEm(0, 0);
const gerente = new Gerente({
	corpo, memoria, jogo, donos, comandos: comandosDe(guard, perfil), nome: config.golem, registrar, socorros: join(PASTA, "socorros.jsonl"), ...(config.passos ? { passos: join(PASTA, "passos.jsonl") } : {}), plantas: join(RAIZ, "data", "plantas"), construcoes: join(RAIZ, "construcoes", "minhas"),
	...(values.modo ? { modo: values.modo as Modo } : {}),
	...(values.percepcao ? { percepcao: values.percepcao as Percepcao } : {}), ...(percepcaoPadrao ? { percepcaoPadrao } : {}),
	...(comIA ? { cerebro: new CerebroClaude({ config: ia, jogo, arquivoDeGasto: join(PASTA, "gasto.json"), registrar }) } : {}),
	...(quadro ? { elos: new Elos(quadro) } : {}), ...(atlas ? { atlas } : {}),
	...(portaDoChefe ? { chefe: async (dono, frase) => (await chamarPorta<{ resposta: string }>(portaDoChefe, "POST /pedir", { dono: dono.nome, frase }, 60_000)).resposta } : {}),
});
const arquivoDaPorta = join(PASTA, "porta.json");
const porta = await abrirPorta(gerente, { arquivo: arquivoDaPorta, ...(config.porta === undefined ? {} : { porta: config.porta }) });
process.once("SIGINT", () => gerente.encerrar());
if (comPrograma) {
	// No Windows não dá para mandar um SIGINT: o programa que abriu este Golem o encerra soltando o canal.
	process.once("disconnect", () => gerente.encerrar());
	process.channel?.unref();
	if (!process.connected) gerente.encerrar();
}
console.log(`${config.golem} no modo ${gerente.modo}, ${gerente.percepcao === "justo" ? "sem raio-X" : "com raio-X"}. Ctrl+C encerra; a fila e a memória ficam salvas.\nPara conversar sem abrir o jogo: npm run conversar${config.pasta === undefined ? "" : ` -- --arquivo "${arquivoDaPorta}"`}`);
console.log(`Mundo: ${mundo}. ${perfil ? `Perfil: ${perfil.nome ?? mundo}, ${perfil.areas?.length ?? 0} áreas protegidas.` : "Sem perfil: vale o golem.json. Para criar um, use este nome em data/perfis.json."}`);
if (quadro) console.log("Em equipe: divide reservas, memória e estoque com os outros Golems deste mundo.");
console.log(comIA ? `IA ligada: até US$ ${ia.tetos.hora} por hora e US$ ${ia.tetos.dia} por dia.` : "IA desligada: ele entende só as frases mais comuns. Para ligar, veja docs/INSTALACAO.md.");
try {
	await gerente.rodar();
} finally {
	await porta.fechar();
	atlas?.fechar();
	memoria.fechar();
	quadro?.fechar();
	destravar();
}
