/**
 * Prova da fase 6: uma vila com 6 casas, praça, ruas, luz e plantação, pedida pelo terminal ao chefe,
 * com uma mudança de plano no meio. Os programas são os de verdade, um por Golem e o do chefe, todos no mesmo
 * mundo. Quem confere bloco por bloco é o servidor.
 *
 *   npm run prova:vila                              três Golems
 *   npm run prova:vila -- --golems 1                um só, para comparar o tempo
 *   npm run prova:vila -- --derrubar                desliga o Golem2 no meio de uma casa; a vila tem que terminar
 *   npm run prova:vila -- --dado                    material dado pelo console, sem monstros nem noite
 *   npm run prova:vila -- --dado --semente plano    o mesmo, em terreno plano
 *   npm run prova:vila -- --vaga 8 --dado --sem-mudanca --casas 2 --frase "faz uma vila com 2 casas pequenas e uma mina"
 *                                                   um Golem, em outra vaga; com mina, ele ainda cava um turno e se confere onde
 *
 * `--dado` é só para acertar a divisão do trabalho mais depressa: não vale como prova. A comparação de tempo é
 * entre a última rodada com um e a última com três, na mesma semente, com as mesmas opções.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { type Lote, materiais, seAtrapalham, type Vila } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { ate, EQUIPE, MundoDeTeste, TESTE, uuidOffline, VAGA_DA_EQUIPE } from "./jogo-de-teste.ts";
import { minaNoMundo } from "./conferir-mina.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: {
	golems: { type: "string", default: "3" }, casas: { type: "string", default: "6" }, semente: { type: "string", default: "321" }, horas: { type: "string", default: "8" },
	dado: { type: "boolean", default: false }, derrubar: { type: "boolean", default: false }, "sem-mudanca": { type: "boolean", default: false }, continuar: { type: "boolean", default: false }, frase: { type: "string" },
	vaga: { type: "string", default: String(VAGA_DA_EQUIPE) },
} });
const vaga = Number(values.vaga);
if (vaga < VAGA_DA_EQUIPE) values.golems = "1";
const quantos = Number(values.golems);
if (![1, 2, 3].includes(quantos)) throw new Error("--golems aceita de 1 a 3");
if (values.derrubar && quantos === 1) throw new Error("--derrubar precisa de pelo menos dois Golems");
const nomes: readonly string[] = vaga < VAGA_DA_EQUIPE ? ["Golem"] : EQUIPE.slice(0, quantos);
const plano = values.semente === "plano";
const frase = values.frase ?? `faz uma vila com ${values.casas} casas pequenas`;
const MINIMO = 0.98;
/** O lugar do mundo novo pode não servir para uma vila. Em quantos se tenta. */
const LUGARES = 5;

const daqui = vaga === VAGA_DA_EQUIPE ? "vila" : `vila-vaga-${vaga}`;
const pasta = join(TESTE, daqui);
const arquivoDoResultado = (n: number) => join(pasta, `resultado-${n}.json`);
const pastaDe = (quem: string) => join(pasta, quem.toLowerCase());
const portaDoChefe = join(pastaDe("chefe"), "porta.json");
await mkdir(pasta, { recursive: true });
/** Quantos minutos a vila já tinha quando a prova parou. */
const arquivoDoTempo = join(pasta, "tempo.json");
const jaLevou = values.continuar ? JSON.parse(await readFile(arquivoDoTempo, "utf8")) as { minutos: number; trocada?: number } : undefined;
if (!values.continuar) for (const quem of [...nomes, ...EQUIPE, "chefe", "equipe"]) await rm(pastaDe(quem), { recursive: true, force: true, maxRetries: 5 });

let falhas = 0;
function conferir(nome: string, ok: boolean, detalhe = ""): void {
	if (!ok) falhas++;
	const linha = `${ok ? "✔" : "✖"} ${nome}${detalhe ? `: ${detalhe}` : ""}`;
	console.log(linha);
	m.anotar(linha);
}

interface EstadoDoChefe { fase: string; entregas: { chave: string; golem: string; tipo: string; texto: string; lote?: number }[]; obras: Record<string, { certos: number; total: number }> }
/** O que o chefe gravou, lido do arquivo dele sem mexer em nada. */
function ler<T>(chave: string): T | undefined {
	const arquivo = join(pastaDe("chefe"), "chefe.db");
	if (!existsSync(arquivo)) return undefined;
	const db = new DatabaseSync(arquivo, { readOnly: true, timeout: 2000 });
	try {
		const l = db.prepare("SELECT valor FROM estado WHERE chave = ?").get(chave);
		return l && (JSON.parse(String(l.valor)) as T | null) || undefined;
	} finally {
		db.close();
	}
}
const doChefe = () => ler<EstadoDoChefe>("chefe");
const daVila = () => ler<Vila>("vila");
const quemE = (arquivo: string) => nomes.find((n) => arquivo.toLowerCase().includes(`${pastaDe(n)}`.toLowerCase())) ?? arquivo;

const conversar = async (...args: string[]) => {
	const r = await new Promise<string>((ok) => {
		execFile(process.execPath, [join(RAIZ, "apps/golem/src/conversar.ts"), "--arquivo", portaDoChefe, ...args], { timeout: 90_000 }, (_e, fora, erro) => ok(stripVTControlCharacters(fora + erro).trim()));
	});
	m.anotar(`terminal: ${args.join(" ")} → ${r}`);
	return r;
};

const programas = new Map<string, ChildProcess>();
/** Abre um programa e espera a linha que diz que está pronto. */
async function abrir(quem: string, args: string[], pronto: RegExp): Promise<void> {
	const p = spawn(process.execPath, args, { cwd: RAIZ, stdio: ["ignore", "pipe", "pipe"] });
	programas.set(quem, p);
	createInterface({ input: p.stderr! }).on("line", (l) => m.anotar(`[${quem}] ERRO ${l}`));
	await new Promise<void>((ok, falha) => {
		p.once("exit", (c) => falha(new Error(`${quem} fechou sozinho (código ${c})`)));
		createInterface({ input: p.stdout! }).on("line", (l) => { m.anotar(`[${quem}] ${l}`); if (pronto.test(l)) ok(); });
	});
}
async function fechar(quem: string): Promise<void> {
	const p = programas.get(quem);
	programas.delete(quem);
	if (!p || p.exitCode !== null) return;
	const fim = new Promise((ok) => p.once("exit", ok));
	p.kill();
	await fim;
}

const comeco = { pedido: 0 };
const minutos = () => Math.round((Date.now() - comeco.pedido) / 6000) / 10;
const m = await MundoDeTeste.abrir({
	vaga, golems: nomes, semente: values.semente, continuar: values.continuar, diario: `${daqui}-${quantos}`, jogadores: ["Ana"], donos: ["Ana"],
	...(plano ? { propriedades: { "level-type": "minecraft\\:flat", "generate-structures": "false" } } : {}),
});
try {
	const donos = [{ nome: "Ana", uuid: uuidOffline("Ana") }];
	if (!values.continuar) m.comando("clear @a");
	m.comando("gamemode spectator Ana");
	if (values.dado) m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]");
	for (const n of nomes) await m.placar(n, "deathCount").catch(() => 0);
	/** Todos juntos, na planície mais perto de um ponto a `longe` blocos do começo do mundo. */
	const levar = async (longe: number) => {
		if (!plano) {
			const r = await m.perguntar(`execute positioned ${longe} 64 0 run locate biome minecraft:plains`, /nearest .* at \[(-?\d+), (?:~|-?\d+), (-?\d+)\]/);
			const [x, z] = [Number(r[1]), Number(r[2])];
			// Só com o terreno carregado o servidor sabe a altura do chão.
			m.comando(`forceload add ${x} ${z}`);
			await esperar(6_000);
			m.comando(`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${nomes[0]} ~ ~ ~`,
				// Quem morrer renasce perto da vila, como quem dorme em uma cama ali.
				`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run setworldspawn ~ ~ ~`, "forceload remove all");
			await esperar(8_000);
		}
		m.comando(...nomes.slice(1).map((n) => `tp ${n} ${nomes[0]}`), `tp Ana ${nomes[0]}`);
		await esperar(3_000);
	};
	if (!values.continuar) await levar(0);

	for (const n of nomes) {
		await mkdir(pastaDe(n), { recursive: true });
		await writeFile(join(pastaDe(n), "config.json"), JSON.stringify({ ponte: join(m.pastas.get(n)!, "config", "mcpfabric.config.json"), golem: n, donos, guard: true, pasta: pastaDe(n), porta: 0, equipe: pastaDe("equipe"), chefe: portaDoChefe }));
	}
	await mkdir(pastaDe("chefe"), { recursive: true });
	await writeFile(join(pastaDe("chefe"), "config.json"), JSON.stringify({ donos, golems: nomes.map((n) => join(pastaDe(n), "porta.json")), pasta: pastaDe("chefe"), porta: 0 }));
	const ligar = (n: string) => abrir(n, [join(RAIZ, "apps/golem/src/main.ts"), "--config", join(pastaDe(n), "config.json"), "--modo", "ajudante", "--sem-ia"], /no modo/);
	for (const n of nomes) await ligar(n);
	await abrir("chefe", [join(RAIZ, "apps/chefe/src/main.ts"), "--config", join(pastaDe("chefe"), "config.json"), "--sem-ia"], /Chefe ligado/);
	const equipe = async () => (await conversar("equipe")).match(/Golem\d?: (?!desligado)/g)?.length ?? 0;
	conferir("o chefe acha toda a equipe, sem conta no jogo", await ate(30, async () => await equipe() === quantos, 2_000));

	let vila: Vila | undefined = values.continuar ? daVila() : undefined;
	if (jaLevou) comeco.pedido = Date.now() - jaLevou.minutos * 60_000;
	for (let i = 0; i < LUGARES && !vila; i++) {
		if (i > 0) await levar(i * 700);
		comeco.pedido = Date.now();
		const resposta = await conversar(frase);
		if (i === 0) conferir("o pedido pelo terminal é aceito", /vou fazer uma vila/.test(resposta), resposta);
		await ate(300, () => ["erguendo", "sem-vila"].includes(doChefe()?.fase ?? ""), 1_000);
		vila = daVila();
	}
	if (!vila) throw new Error(`nenhum de ${LUGARES} lugares serviu para a vila; tente outra semente`);
	// O armazém é do chefe: ele o põe sem ninguém pedir.
	const casas = vila.lotes.filter((l) => l.tipo === "casa" && l.pedido?.modelo !== "armazem");
	conferir("o plano tem as casas, a praça, as ruas e a plantação", casas.length === Number(values.casas) && ["rua", "praca", "plantacao"].every((t) => vila!.lotes.some((l) => l.tipo === t)), await conversar("plano"));

	const vistas = new Set<string>();
	let disputas = 0;
	let gravou = 0;
	let dito = "";
	let trocada: number | undefined = jaLevou?.trocada;
	let largada: { lote: number; por: string } | undefined;
	let retomada = "";
	const daMina = ["stone_pickaxe 3", "torch 64", "stick 32", "crafting_table", "coal 16"];
	const daHorta = ["stone_hoe", "water_bucket", "wheat_seeds 32", "oak_slab 4"];
	const ferramentas = ["iron_pickaxe", "iron_axe", "iron_shovel", "iron_sword", "cooked_beef 16", "dirt 64",
		// Folga: ele começa pelas próprias ferramentas de pedra, e no mundo plano não há de onde repor.
		"cobblestone 64", "oak_log 16"];
	const terminou = await ate(Number(values.horas) * 3600, async () => {
		const [estado, agora] = [doChefe(), daVila()];
		if (!estado || !agora) return false;
		const lote = (id: number) => agora.lotes.find((l) => l.id === id);
		const emObra = estado.entregas.flatMap((e) => (e.lote === undefined ? [] : lote(e.lote) ?? []));
		// Dois na mesma obra, ou em obras coladas.
		if (emObra.some((a, i) => emObra.some((b, j) => i < j && (a.id === b.id || seAtrapalham(a, b))))) disputas++;
		for (const e of estado.entregas) {
			if (vistas.has(e.chave)) continue;
			vistas.add(e.chave);
			const quem = quemE(e.golem);
			if (largada && e.lote === largada.lote && quem !== largada.por) retomada = quem;
			const l = e.lote === undefined ? undefined : lote(e.lote);
			// O que o chefe manda juntar antes das obras também é material dado.
			if (values.dado && e.lote === undefined) m.comando(...["white_bed 1", "white_bed 1", "iron_ingot 24", "bread 32", "iron_pickaxe", "iron_axe"].map((f) => `give ${quem} ${f}`));
			if (!values.dado || !l?.projeto) continue;
			m.comando(`clear ${quem}`, ...[...ferramentas, ...(l.tipo === "plantacao" ? daHorta.map((i) => i.replace("oak", l.pedido?.madeira ?? "oak")) : l.tipo === "mina" ? daMina : [])].map((f) => `give ${quem} ${f}`), ...[...materiais(l.projeto.blocos)].map(([item, n]) => `give ${quem} ${item} ${n}`));
		}
		if (Date.now() - gravou > 30_000) {
			gravou = Date.now();
			// Sem isto, parar a prova perderia até cinco minutos do mundo.
			m.comando("save-all");
			await writeFile(arquivoDoTempo, JSON.stringify({ minutos: minutos(), trocada }));
		}
		const prontos = agora.lotes.filter((l) => l.estado === "pronto");
		const resumo = `${prontos.length} de ${agora.lotes.filter((l) => l.projeto).length}`;
		if (resumo !== dito) console.log(`${resumo} obras em ${minutos()} min`);
		dito = resumo;

		if (!values["sem-mudanca"] && trocada === undefined && prontos.some((l) => l.tipo === "casa")) {
			const livre = agora.lotes.findLast((l) => l.tipo === "casa" && l.estado === "livre");
			if (livre) {
				trocada = livre.id;
				const antes = JSON.stringify(prontos.map((l) => [l.id, l.origem]));
				const r = await conversar(`troca a casa ${livre.id} por uma torre pequena`);
				const depois = daVila()!;
				conferir("muda o plano no meio, sem mexer no que está pronto", /trocado/.test(r) && antes === JSON.stringify(prontos.map((l) => [l.id, depois.lotes.find((x) => x.id === l.id)?.origem])), r);
			}
		}
		if (values.derrubar && !largada) {
			const dele = estado.entregas.find((e) => quemE(e.golem) === "Golem2" && e.lote !== undefined && lote(e.lote)?.tipo === "casa");
			const o = dele && estado.obras[dele.lote!];
			if (o && o.total > 0 && o.certos / o.total > 0.3 && o.certos / o.total < 0.9) {
				largada = { lote: dele.lote!, por: "Golem2" };
				await fechar("Golem2");
				// O corpo dele não pode ficar parado dentro da obra.
				m.comando("kick Golem2");
				console.log(`Golem2 desligado com a casa ${dele.lote} em ${Math.floor(100 * o.certos / o.total)}%, aos ${minutos()} min`);
			}
		}
		return estado.fase === "pronta";
	}, 1_000);
	const levou = minutos();
	conferir("a vila termina", terminou, `${dito} obras em ${levou} min`);
	conferir("nunca houve dois na mesma obra nem em obras coladas", disputas === 0, disputas > 0 ? `${disputas} vezes` : "");
	if (values.derrubar) conferir("a casa de quem caiu foi terminada por outro", retomada !== "", largada ? `casa ${largada.lote}, por ${retomada || "ninguém"}` : "não houve casa pela metade para derrubar");
	const comMina = terminou ? daVila()!.lotes.filter((l) => l.tipo === "mina") : [];
	if (comMina.length > 0) await cavarNaVila(comMina[0]!);
	const comCercado = terminou && values.dado ? daVila()!.lotes.filter((l) => l.tipo === "cercado") : [];
	if (comCercado.length > 0) await criarNaVila(comCercado[0]!);
	conferir("responde pelo terminal no fim", /pronta/.test(await conversar("status")) || !terminou);
	for (const quem of [...programas.keys()]) await fechar(quem);

	const pronta = daVila()!;
	const c = await conferirNoServidor(pronta);
	for (const l of c.lotes) {
		const bom = l.certos >= l.total * MINIMO && l.tapados === 0;
		conferir(l.nome, bom, `${l.certos} de ${l.total} blocos (${(100 * l.certos / l.total).toFixed(1)}%)${l.tapados > 0 ? `, ${l.tapados} lugares tapados` : ""}`);
	}
	conferir("praça e ruas têm luz acesa", c.luzes > 0 && c.acesas >= c.luzes * MINIMO, `${c.acesas} de ${c.luzes}`);
	if (trocada !== undefined) conferir("a casa trocada virou torre", pronta.lotes.find((l) => l.id === trocada)?.pedido?.estilo === "torre");
	if (pronta.lotes.some((l) => l.tipo === "plantacao")) conferir("a plantação está arada e semeada", c.arados >= 10 && c.pes >= 8, `${c.arados} blocos arados, ${c.pes} pés de trigo`);
	const mortes = await Promise.all(nomes.map(async (n) => `${n} ${await m.placar(n, "deathCount").catch(() => "?")}`));
	console.log(`  mortes: ${mortes.join(", ")}`);
	await fotografar(pronta).catch((e: unknown) => m.anotar(`sem foto: ${(e as Error).message}`));

	const opcoes = { semente: values.semente, dado: values.dado, frase };
	if (terminou) await writeFile(arquivoDoResultado(quantos), JSON.stringify({ ...opcoes, derrubar: values.derrubar, minutos: levou }));
	const [um, tres] = await Promise.all([1, 3].map((n) => readFile(arquivoDoResultado(n), "utf8").then((t) => JSON.parse(t) as typeof opcoes & { minutos: number }, () => undefined)));
	if (terminou && um && tres && (["semente", "dado", "frase"] as const).every((k) => um[k] === tres[k])) {
		conferir("três levam até metade do tempo de um", tres.minutos <= um.minutos / 2, `${tres.minutos} min contra ${um.minutos} min`);
	} else console.log("  tempo: para comparar, rode com --golems 1 e com --golems 3, com as mesmas opções.");
} catch (e) {
	m.anotar(`ERRO ${(e as Error).stack}`);
	conferir("a prova terminou", false, (e as Error).message);
} finally {
	for (const quem of [...programas.keys()]) await fechar(quem);
	await m.fechar();
}
if (values.dado) console.log("MATERIAL DADO: não vale como prova.");
console.log(falhas === 0 ? "Vila completa." : `${falhas} falha(s). Diário: run/teste/diarios/${daqui}-${quantos}.log`);
process.exit(falhas === 0 ? 0 : 1);

/** Três galinhas soltas por perto: o Golem as leva para o cercado da vila e cria. */
async function criarNaVila(l: Lote): Promise<void> {
	const quem = nomes.length === 1 ? nomes[0]! : (await conversar("equipe")).match(/Golem\d?/)![0];
	const { x, y, z, largura, fundo } = { ...l.area, y: l.y };
	const dentro = async () => {
		m.comando("scoreboard objectives add prova dummy", `execute store result score bichos prova if entity @e[type=chicken,x=${x},y=${y - 1},z=${z},dx=${largura - 1},dy=4,dz=${fundo - 1}]`);
		await esperar(500);
		return Number((await m.perguntar("scoreboard players get bichos prova", /bichos has (-?\d+) \[/))[1]);
	};
	const antes = await dentro();
	m.comando(`give ${quem} wheat_seeds 32`, ...[[-8, 3], [largura + 6, 4], [3, -9]].map(([dx, dz]) => `execute positioned ${x + dx!} ${y} ${z + dz!} positioned over motion_blocking_no_leaves run summon chicken ~ ~ ~`));
	const ditos: string[] = [];
	const parar = m.ouvir((linha) => { if (linha.includes(quem)) ditos.push(linha); });
	m.anotar("Ana: cuida das galinhas");
	m.jogador("Ana").falar(`@${quem} cuida das galinhas`);
	const acabou = () => ditos.find((d) => /pronto: cuida|não consegui|desisti|ainda não tenho/.test(d));
	await ate(20 * 60, () => acabou() !== undefined, 2_000);
	parar();
	const fim = acabou() ?? "não terminou no prazo";
	conferir("depois de pronto, um Golem cuida do cercado", /pronto: /.test(fim), fim);
	const ficaram = await dentro();
	conferir("há bichos dentro do cercado da vila", ficaram >= 2, `${antes} antes, ${ficaram} depois`);
}

/** Um turno na mina da vila. O mundo gravado diz se ele cavou embaixo de alguém. */
async function cavarNaVila(l: Lote): Promise<void> {
	const quem = nomes.length === 1 ? nomes[0]! : (await conversar("equipe")).match(/Golem\d?/)![0];
	if (values.dado) m.comando(...["stone_pickaxe 3", "iron_pickaxe", "torch 64", "stick 32", "crafting_table", "cooked_beef 16"].map((i) => `give ${quem} ${i}`));
	const ditos: string[] = [];
	const parar = m.ouvir((linha) => { if (linha.includes(quem)) ditos.push(linha); });
	m.anotar("Ana: trabalha na mina");
	m.jogador("Ana").falar(`@${quem} trabalha na mina`);
	const parou = await ate(40 * 60, () => ditos.some((d) => /pronto: trabalha|não consegui|desisti/.test(d)), 2_000);
	parar();
	const fim = ditos.find((d) => /pronto: trabalha|não consegui|desisti/.test(d)) ?? "não terminou no prazo";
	conferir("depois de pronta, um Golem trabalha na mina", parou && /pronto: /.test(fim), fim);
	m.comando("save-all flush");
	await esperar(8_000);
	const x = minaNoMundo(abrirMundo(join(TESTE, `servidor${vaga}`, "world")), l as Required<Lote>);
	const dentro = (c: { x: number; z: number; largura: number; fundo: number }, p: Pos) => p.x >= c.x && p.x < c.x + c.largura && p.z >= c.z && p.z < c.z + c.fundo;
	const outros = daVila()!.lotes.filter((o) => o.id !== l.id);
	const embaixo = x.abertas.filter((p) => outros.some((o) => dentro(o.area, p)));
	const fora = x.abertas.filter((p) => !l.subsolo!.some((c) => dentro(c, p)));
	conferir("a mina desceu", x.fundo < l.y - 10, `${x.abertas.length} células abertas, de y ${l.y} a y ${x.fundo}, ${x.tochas} tochas`);
	conferir("nada cavado embaixo de casa, rua, praça ou plantação", embaixo.length === 0, `${embaixo.length} células`);
	conferir("tudo dentro do subsolo do lote da mina", fora.length === 0, `${fora.length} células fora`);
	conferir("sem escuro, água nem lava", x.escuras.length + x.molhadas.length === 0, `${x.escuras.length} escuras, ${x.molhadas.length} molhadas`);
}

interface Conferido { nome: string; total: number; certos: number; tapados: number }
/** O servidor compara cada célula e conta em placares, que os Golems não têm como influenciar. */
async function conferirNoServidor(v: Vila): Promise<{ lotes: Conferido[]; luzes: number; acesas: number; arados: number; pes: number }> {
	const lotes = v.lotes.filter((l): l is Lote & Required<Pick<Lote, "projeto" | "origem">> => l.projeto !== undefined && l.origem !== undefined);
	const la = (l: { origem: Pos }, p: Pos) => `${l.origem.x + p.x} ${l.origem.y + p.y} ${l.origem.z + p.z}`;
	const xs = lotes.flatMap((l) => [l.origem.x, l.origem.x + l.projeto.tamanho.x]);
	const zs = lotes.flatMap((l) => [l.origem.z, l.origem.z + l.projeto.tamanho.z]);
	// Longe dos jogadores, o servidor não carrega o terreno e nenhum bloco confere.
	m.comando(`forceload add ${Math.min(...xs)} ${Math.min(...zs)} ${Math.max(...xs)} ${Math.max(...zs)}`, "scoreboard objectives add prova dummy", ...["luz", "arados", "pes"].map((n) => `scoreboard players set ${n} prova 0`));
	await esperar(5_000);
	let luzes = 0;
	for (const l of lotes) {
		m.comando(`scoreboard players set certos${l.id} prova 0`, `scoreboard players set livres${l.id} prova 0`);
		const horta = l.tipo === "plantacao" || l.tipo === "bosque" || l.tipo === "cercado";
		for (const b of l.projeto.blocos) {
			// Na plantação a terra vira grama, chão arado ou poço, e a porteira muda de frente quando alguém passa.
			const valem = !horta ? [b.estado] : b.estado === "dirt" ? ["dirt", "grass_block", "farmland", "water", `${l.pedido?.madeira ?? v.madeira}_slab[waterlogged=true]`] : [b.estado.replace(/\[.*/, "")];
			for (const e of valem) m.comando(`execute if block ${la(l, b)} ${e} run scoreboard players add certos${l.id} prova 1`);
			if (l.tipo === "plantacao" && b.y === 0) m.comando(`execute if block ${la(l, b)} farmland run scoreboard players add arados prova 1`);
			if (l.tipo === "casa" || horta || !/torch|lantern/.test(b.estado)) continue;
			luzes++;
			m.comando(`execute if block ${la(l, b)} ${b.estado} run scoreboard players add luz prova 1`);
		}
		for (const p of l.projeto.vazios) {
			m.comando(`execute if block ${la(l, p)} #air run scoreboard players add livres${l.id} prova 1`);
			if (l.tipo === "bosque") for (const e of ["#saplings", "#logs", "#leaves"]) m.comando(`execute if block ${la(l, p)} ${e} run scoreboard players add livres${l.id} prova 1`);
			if (l.tipo === "plantacao") m.comando(...[`livres${l.id}`, "pes"].map((n) => `execute if block ${la(l, p)} wheat run scoreboard players add ${n} prova 1`));
		}
		await esperar(500);
	}
	await esperar(3_000);
	const conta = async (nome: string) => Number((await m.perguntar(`scoreboard players get ${nome} prova`, new RegExp(`${nome} has (\\d+) \\[`)))[1]);
	const feitos: Conferido[] = [];
	for (const l of lotes) feitos.push({ nome: l.nome, total: l.projeto.blocos.length, certos: await conta(`certos${l.id}`), tapados: l.projeto.vazios.length - await conta(`livres${l.id}`) });
	return { lotes: feitos, luzes, acesas: await conta("luz"), arados: await conta("arados"), pes: await conta("pes") };
}

/** Duas fotos do alto, de cantos opostos. */
async function fotografar(v: Vila): Promise<void> {
	const { x, y, z } = v.centro;
	m.comando("time set noon", "weather clear", `gamemode spectator ${nomes[0]}`);
	for (const [i, s] of [-1, 1].entries()) {
		m.comando(`tp ${nomes[0]} ${x + s * 32} ${y + 28} ${z + s * 32} facing ${x} ${y} ${z}`);
		await esperar(5_000);
		await writeFile(join(pasta, `vila-${quantos}-${i + 1}.png`), await m.foto());
	}
}
