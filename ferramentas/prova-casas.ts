/**
 * Prova da fase 3: cinco casas de estilos diferentes, cada uma pedida em uma frase, com 98% dos
 * blocos corretos e sem ajuda. Mundo normal de sobrevivência, com noite e monstros, começando sem
 * nada. Quem confere bloco por bloco é o servidor, não o Golem.
 *
 *   npm run prova:casas                                      as cinco, até 4 mundos ao mesmo tempo
 *   npm run prova:casas -- --so pedra,torre                  só algumas
 *   npm run prova:casas -- --casa pedra --vaga 1 --dado      uma, com o material dado pelo console
 *   npm run prova:casas -- --casa lago --frase "faz uma casa redonda" --config-ia run/ia-plano.json
 *
 * Com `--config-ia`, o campo "ia" do data/golem.json, quem entende a frase e desenha é a IA de verdade, e GASTA.
 * `--dado` é só para acertar a construção mais depressa: não vale como prova.
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import { materiais, type Obra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "../apps/golem/src/fila.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

/** Uma frase para cada, e um mundo que tem por perto o que ela pede. */
const CASAS: Readonly<Record<string, { frase: string; semente: string }>> = {
	cabana: { frase: "faz uma cabana pequena aqui", semente: "321" },
	pedra: { frase: "constrói uma casa pequena de pedra", semente: "401" },
	campo: { frase: "quero uma casa de campo pequena", semente: "77" },
	torre: { frase: "ergue uma torre pequena pra mim", semente: "5" },
	moderna: { frase: "faz uma casa moderna pequena", semente: "323" },
	deserto: { frase: "constrói uma casa de arenito pequena", semente: "12" },
};
const OFICIAIS = ["cabana", "pedra", "campo", "torre", "moderna"];
const MINIMO = 0.98;

const { values } = parseArgs({ options: {
	casa: { type: "string" }, frase: { type: "string" }, semente: { type: "string" }, vaga: { type: "string", default: "1" },
	so: { type: "string" }, jogos: { type: "string", default: "4" }, dado: { type: "boolean", default: false }, horas: { type: "string", default: "4" },
	"config-ia": { type: "string" },
} });

interface Resultado { casa: string; passou: boolean; detalhe: string; minutos: number }
const pasta = join(TESTE, "casas");
await mkdir(pasta, { recursive: true });
const arquivoDe = (casa: string) => join(pasta, `${casa}.json`);

if (values.casa) await umaCasa(values.casa, Number(values.vaga));
else await todas();

async function todas(): Promise<void> {
	const casas = values.so?.split(",") ?? OFICIAIS;
	const fila = [...casas];
	const resultados: Resultado[] = [];
	await Promise.all(Array.from({ length: Math.min(4, Number(values.jogos), casas.length) }, async (_, i) => {
		// Um atrás do outro: vários mundos nascendo juntos ocupam o processador inteiro.
		await esperar(i * 15_000);
		for (let casa; (casa = fila.shift()); ) {
			await rm(arquivoDe(casa), { force: true });
			const p = spawn(process.execPath, [import.meta.filename, "--casa", casa, "--vaga", String(i + 1), "--horas", values.horas, ...(values.dado ? ["--dado"] : []), ...(values["config-ia"] ? ["--config-ia", values["config-ia"]] : [])], { stdio: ["ignore", "pipe", "inherit"] });
			createInterface({ input: p.stdout! }).on("line", (l) => console.log(`[${casa}] ${l}`));
			await new Promise((ok) => p.once("exit", ok));
			resultados.push(await readFile(arquivoDe(casa), "utf8").then((t) => JSON.parse(t) as Resultado, () => ({ casa: casa!, passou: false, detalhe: "não terminou", minutos: 0 })));
		}
	}));
	const certas = resultados.filter((r) => r.passou).length;
	console.log(`\n${values.dado ? "MATERIAL DADO: não vale como prova\n" : ""}Casas: ${certas} de ${casas.length}`);
	for (const r of resultados) console.log(`${r.passou ? "✔" : "✖"} ${r.casa}: ${r.detalhe}, em ${r.minutos} min`);
	process.exitCode = certas === casas.length ? 0 : 1;
}

async function umaCasa(casa: string, vaga: number): Promise<void> {
	const { frase, semente } = { frase: values.frase ?? CASAS[casa]?.frase, semente: values.semente ?? CASAS[casa]?.semente ?? "321" };
	if (!frase) throw new Error(`--casa aceita ${Object.keys(CASAS).join(", ")}, ou qualquer nome com --frase`);
	const comeco = Date.now();
	const minutos = () => Math.round((Date.now() - comeco) / 60_000);
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const ana: Dono = { nome: "Ana", uuid: uuidOffline("Ana") };
	const m = await MundoDeTeste.abrir({ vaga, semente, diario: `casa-${casa}`, jogadores: ["Ana"], donos: ["Ana"] });
	let passou = false;
	let detalhe = "não terminou";
	try {
		await esperar(5_000);
		m.comando("clear Golem", "execute at Golem positioned ~4 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
		if (values.dado) m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]");
		// O placar só conta o que acontece depois de criado.
		await m.placar("Golem", "deathCount").catch(() => 0);
		await esperar(2_000);
		const memoria = new Memoria(":memory:");
		const registrar = (t: string) => m.anotar(t);
		const ia = values["config-ia"] ? JSON.parse(await readFile(values["config-ia"], "utf8")) as object : undefined;
		const cerebro = ia && new CerebroClaude({ config: lerConfigIA({ ...ia, tetos: { hora: 5, dia: 10 } }), jogo, arquivoDeGasto: join(pasta, `gasto-${casa}.json`), registrar });
		const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [ana], modo: "ajudante", registrar, ...(cerebro ? { cerebro } : {}) });
		let recusou = "";
		gerente.avisos((a) => {
			if (a.tipo !== "fala") return;
			m.anotar(`disse: ${a.texto}`);
			if (/desisti|não consegui|não entendi/i.test(a.texto)) recusou = a.texto;
			if (/pode construir/.test(a.texto)) dizer("pode construir");
		});
		const dizer = (f: string) => { m.anotar(`Ana: ${f}`); m.jogador("Ana").falar(`@golem ${f}`); };
		const obra = (): Obra | undefined => {
			const id = memoria.guardado<{ ids: number[] }>("obras")?.ids[0];
			return id === undefined ? undefined : { ...memoria.guardado<Obra>(`obra:${id}`)!, ...(memoria.guardado<Partial<Obra>>(`obra:${id}:desenho`) ?? {}) };
		};
		const rodando = gerente.rodar();
		// Ao começar, ele joga fora o que já estava no chat: um pedido feito nesse instante se perderia.
		await esperar(3_000);
		dizer(frase);
		if (values.dado && await ate(60, () => obra()?.origem !== undefined)) {
			for (const item of ["iron_pickaxe", "iron_axe", "iron_shovel", "iron_sword", "cooked_beef 16", "dirt 64"]) m.comando(`give Golem ${item}`);
			for (const [item, n] of materiais(obra()!.projeto!.blocos)) m.comando(`give Golem ${item} ${n}`);
		}
		let dito = -1;
		await ate(Number(values.horas) * 3600, () => {
			const o = obra();
			const p = o?.total ? Math.floor(10 * (o.certos ?? 0) / o.total) : 0;
			if (p !== dito && o?.total) console.log(`${p * 10}% em ${minutos()} min`);
			dito = p;
			return o?.fase === "pronta" || recusou !== "";
		}, 2_000);
		const o = obra();
		await gerente.encerrar();
		await rodando;
		const mortes = await m.placar("Golem", "deathCount").catch(() => 0);
		if (recusou) detalhe = `ele disse: ${recusou}`;
		else if (!o?.projeto || !o.origem) detalhe = "não chegou a escolher o terreno";
		else {
			const c = await conferirNoServidor(m, o);
			passou = o.fase === "pronta" && c.certos >= c.total * MINIMO && c.sobram === 0;
			detalhe = `${c.certos} de ${c.total} blocos (${(100 * c.certos / c.total).toFixed(1)}%), ${c.sobram} lugares tapados, ${mortes} mortes`;
			await fotografar(m, o, casa).catch((e) => m.anotar(`sem foto: ${(e as Error).message}`));
		}
		memoria.fechar();
	} catch (e) {
		detalhe = (e as Error).message;
		m.anotar(`ERRO ${(e as Error).stack}`);
	} finally {
		await m.fechar();
	}
	await writeFile(arquivoDe(casa), JSON.stringify({ casa, passou, detalhe, minutos: minutos() } satisfies Resultado));
	console.log(`${passou ? "✔" : "✖"} ${detalhe}, em ${minutos()} min`);
	process.exit(passou ? 0 : 1);
}

/** O servidor compara cada célula e conta num placar, que o Golem não tem como influenciar. */
async function conferirNoServidor(m: MundoDeTeste, o: Obra): Promise<{ total: number; certos: number; sobram: number }> {
	const la = (p: Pos) => `${o.origem!.x + p.x} ${o.origem!.y + p.y} ${o.origem!.z + p.z}`;
	const { blocos, vazios } = o.projeto!;
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set certos prova 0", "scoreboard players set livres prova 0");
	for (const b of blocos) m.comando(`execute if block ${la(b)} ${b.estado} run scoreboard players add certos prova 1`);
	for (const v of vazios) m.comando(`execute if block ${la(v)} #air run scoreboard players add livres prova 1`);
	await esperar(3_000);
	const conta = async (nome: string) => Number((await m.perguntar(`scoreboard players get ${nome} prova`, new RegExp(`${nome} has (\\d+) \\[`)))[1]);
	return { total: blocos.length, certos: await conta("certos"), sobram: vazios.length - await conta("livres") };
}

/** Duas fotos de dentro do jogo, de cantos opostos. */
async function fotografar(m: MundoDeTeste, o: Obra, casa: string): Promise<void> {
	const { tamanho } = o.projeto!;
	const meio = { x: o.origem!.x + tamanho.x / 2, y: o.origem!.y + tamanho.y / 2, z: o.origem!.z + tamanho.z / 2 };
	const longe = Math.max(tamanho.x, tamanho.z, tamanho.y) * 0.75 + 4;
	m.comando("time set noon", "weather clear", "gamemode spectator Golem");
	for (const [i, s] of [-1, 1].entries()) {
		m.comando(`tp Golem ${meio.x + s * longe} ${meio.y + longe * 0.6} ${meio.z + s * longe} facing ${meio.x} ${meio.y} ${meio.z}`);
		await esperar(4_000);
		await writeFile(join(pasta, `${casa}-${i + 1}.png`), await m.foto());
	}
}
