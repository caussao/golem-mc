/**
 * Ensaio geral: um chefe e quatro Golems, do zero, com a IA de verdade, em sobrevivência e sem ajuda nenhuma do console.
 * O servidor mede, sem os Golems saberem, os erros que já se viu numa partida: escuro com monstro na vila, armadura que não
 * sai, viagem longa, item largado, mochila cheia, gente parada, serviço que vai e volta, cama no mato, baú bagunçado.
 *
 *   node ferramentas/ensaio-vila.ts --vaga 200 --semente 401 --horas 5 --config-ia run/ia-plano.json
 *   … --religar 90           desliga e religa os programas aos 90 minutos; ninguém pode perder o que fazia
 *   … --frase "…"            o que o dono pede
 *   … --continuar            o mundo e as memórias do ensaio anterior desta vaga, com o código de agora; ninguém pede nada de novo
 *
 * Vagas de 200 em diante, de cinco em cinco. Resultado em run/teste/ensaio-<vaga>/resultado.json, atualizado a cada cinco minutos.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { areaDaVila, bausDoProjeto, type Vila } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { conferirNoServidor } from "./conferir-vila.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "200" }, golems: { type: "string", default: "4" }, semente: { type: "string", default: "401" }, horas: { type: "string", default: "5" },
	frase: { type: "string", default: "faz uma vila completa com 8 casas, com tudo que precisa para viver bem: armazém, plantação, bosque, animais e mina" },
	"config-ia": { type: "string" }, religar: { type: "string" }, continuar: { type: "boolean", default: false },
} });
const vaga = Number(values.vaga);
const nomes = Array.from({ length: Number(values.golems) }, (_, i) => (i === 0 ? "Golem" : `Golem${i + 1}`));
const ia = values["config-ia"] ? JSON.parse(await readFile(values["config-ia"], "utf8")) as object : undefined;
// O chefe conhece cada Golem pelo caminho da porta dele: por um atalho, a vila retomada teria outros quatro.
const pasta = join(existsSync(TESTE) ? realpathSync(TESTE) : TESTE, `ensaio-${vaga}`);
const pastaDe = (quem: string) => join(pasta, quem.toLowerCase());
const portaDoChefe = join(pastaDe("chefe"), "porta.json");
await mkdir(pasta, { recursive: true });
if (!values.continuar) for (const quem of [...nomes, "chefe", "equipe"]) await rm(pastaDe(quem), { recursive: true, force: true, maxRetries: 5 });

interface Entrega { chave: string; golem: string; tipo: string; texto: string }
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
const doChefe = () => ler<{ fase: string; entregas: Entrega[] }>("chefe");
const daVila = () => ler<Vila>("vila");

const m = await MundoDeTeste.abrir({ vaga, golems: nomes, semente: values.semente, diario: `ensaio-${vaga}`, jogadores: ["Ana"], donos: ["Ana"], continuar: values.continuar });
// Outra prova pode ter posto outro mundo nesta vaga: a vila que eles lembram ficaria no fundo do mar.
const [marcaDoMundo, marcaDaqui] = [join(TESTE, `servidor${vaga}`, "world", "ensaio.txt"), join(pasta, "mundo.txt")];
if (!values.continuar) for (const f of [marcaDoMundo, marcaDaqui]) await writeFile(f, String(Date.now()).slice(0, 10));
else if (await readFile(marcaDoMundo, "utf8").catch(() => "sem marca") !== await readFile(marcaDaqui, "utf8").catch(() => "sem marca")) {
	await m.fechar();
	throw new Error(`o mundo da vaga ${vaga} não é mais o deste ensaio: comece de novo, sem --continuar`);
}
const inicio = Date.now();
const minuto = () => Math.round((Date.now() - inicio) / 6000) / 10;
const programas = new Map<string, ChildProcess>();
/** O que cada um disse que fazia por último, e quando. */
const falou = new Map<string, { texto: string; quando: number }>();
const contas = { colheitas: 0, cuidados: 0, mortes: {} as Record<string, number>, devolvidas: {} as Record<string, number>, recusas: 0, emCirculos: 0, erros: 0 };
const mais = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
function ouvir(quem: string, l: string): void {
	m.anotar(`[${quem}] ${l}`);
	falou.set(quem, { texto: l.replace(/^\S+\s+/, ""), quando: Date.now() });
	if (quem === "chefe") {
		const volta = /de volta para a fila: (.+?) \((.*)\)/.exec(l);
		if (volta) mais(contas.devolvidas, volta[1]!);
		if (/colheu e plantou/.test(l)) contas.colheitas++;
		if (/ cuidou | fez um turno/.test(l)) contas.cuidados++;
		return;
	}
	if (/morri em/.test(l)) mais(contas.mortes, quem);
	if (/é noite, e/.test(l)) contas.recusas++;
	if (/andando em círculos/.test(l)) contas.emCirculos++;
}
async function abrir(quem: string, args: string[], pronto: RegExp): Promise<void> {
	const p = spawn(process.execPath, args, { cwd: RAIZ, stdio: ["ignore", "pipe", "pipe"] });
	programas.set(quem, p);
	createInterface({ input: p.stderr! }).on("line", (l) => { contas.erros++; m.anotar(`[${quem}] ERRO ${l}`); });
	await new Promise<void>((ok, falha) => {
		p.once("exit", (c) => { if (programas.get(quem) === p) anotarCaso("programa fechou", `${quem}, código ${c}`); falha(new Error(`${quem} fechou sozinho (código ${c})`)); });
		createInterface({ input: p.stdout! }).on("line", (l) => { ouvir(quem, l); if (pronto.test(l)) ok(); });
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
const conversar = async (...args: string[]) => {
	const r = await new Promise<string>((ok) => {
		execFile(process.execPath, [join(RAIZ, "apps/golem/src/conversar.ts"), "--arquivo", portaDoChefe, ...args], { timeout: 330_000 }, (_e, fora, erro) => ok(stripVTControlCharacters(fora + erro).trim()));
	});
	m.anotar(`terminal: ${args.join(" ")} → ${r}`);
	return r;
};
const ligarTodos = async () => {
	for (const n of nomes) await abrir(n, [join(RAIZ, "apps/golem/src/main.ts"), "--config", join(pastaDe(n), "config.json"), "--modo", "ajudante"], /no modo/);
	await abrir("chefe", [join(RAIZ, "apps/chefe/src/main.ts"), "--config", join(pastaDe("chefe"), "config.json")], /Chefe ligado/);
};

/** Os erros que interessam, com hora, para ler depois. */
const casos: { minuto: number; tipo: string; que: string }[] = [];
function anotarCaso(tipo: string, que: string): void {
	casos.push({ minuto: minuto(), tipo, que });
	m.anotar(`CASO ${tipo}: ${que}`);
}
const placar = async (nome: string) => Number((await m.perguntar(`scoreboard players get ${nome} ensaio`, new RegExp(`${nome} has (-?\\d+) \\[`)))[1]);
const MONSTROS = ["zombie", "skeleton", "creeper", "spider", "witch", "enderman", "zombie_villager", "husk", "stray", "drowned", "slime"];
const ARMADURA = ["helmet", "chestplate", "leggings", "boots"];
const VELHO = 2400;

interface Medida { minuto: number; obras: string; monstros: number; largados: number; comArmadura: number; cheios: number; parados: string[]; longe: Record<string, number> }
const medidas: Medida[] = [];
const primeira: Record<string, number> = {};
const antes = new Map<string, { p: Pos; desde: number; avisado: boolean }>();
const viagem = new Map<string, { max: number; texto: string }>();
const tempo: Record<string, Record<string, number>> = {};

async function medir(): Promise<void> {
	const [estado, vila] = [doChefe(), daVila()];
	const longe: Record<string, number> = {}, parados: string[] = [];
	let comArmadura = 0, cheios = 0;
	for (const n of nomes) {
		const p = await m.posicao(n);
		const dele = estado?.entregas.find((e) => e.golem.toLowerCase().includes(pastaDe(n).toLowerCase() + "\\") || e.golem.toLowerCase().includes(pastaDe(n).toLowerCase() + "/"));
		mais(tempo[n] ??= {}, dele ? dele.tipo : "nada");
		const a = antes.get(n);
		if (a && Math.hypot(p.x - a.p.x, p.y - a.p.y, p.z - a.p.z) < 1.5) {
			const parado = (Date.now() - a.desde) / 1000;
			// Quieto e calado: nem bancada, nem baú, nem fornalha. Perto da cama, de noite, é sono.
			if (parado > 60 && Date.now() - (falou.get(n)?.quando ?? 0) > 60_000) {
				parados.push(n);
				if (!a.avisado) { a.avisado = true; anotarCaso("parado", `${n} há ${Math.round(parado)} s em ${dele?.texto ?? "nada"}; última fala: ${falou.get(n)?.texto ?? "nenhuma"}`); }
			}
		} else antes.set(n, { p, desde: Date.now(), avisado: false });
		if (vila) {
			const d = longe[n] = Math.round(Math.hypot(p.x - vila.centro.x, p.z - vila.centro.z));
			const v = viagem.get(n);
			if (d > 200) viagem.set(n, d > (v?.max ?? 0) ? { max: d, texto: `${dele?.texto ?? "nada"}: ${falou.get(n)?.texto ?? ""}` } : v!);
			else if (v) { viagem.delete(n); if (v.max > 250) anotarCaso("viagem longa", `${n} foi a ${v.max} blocos da vila para ${v.texto}`); }
		}
		const veste = (await m.perguntar(`data get entity ${n} equipment`, new RegExp(`${n} has the following entity data: (\\{.*)|Found no elements matching equipment`)))[1] ?? "";
		if (ARMADURA.every((q) => new RegExp(`(?:iron|diamond|netherite)_${q}`).test(veste))) comArmadura++;
		m.comando(`execute store result score ${n} ensaio run data get entity ${n} Inventory`);
		if (await placar(n) >= 35) cheios++;
	}
	let monstros = 0, largados = 0;
	if (vila) {
		const b = areaDaVila(vila, 0);
		const caixa = `x=${b.x},y=${vila.centro.y - 6},z=${b.z},dx=${b.largura},dy=24,dz=${b.fundo}`;
		m.comando("scoreboard players set monstros ensaio 0", ...MONSTROS.map((t) => `execute as @e[type=${t},${caixa}] run scoreboard players add monstros ensaio 1`),
			"execute as @e[type=item] store result score @s idade run data get entity @s Age", "scoreboard players set largados ensaio 0",
			`execute as @e[type=item,${caixa},scores={idade=${VELHO}..}] run scoreboard players add largados ensaio 1`);
		monstros = await placar("monstros");
		largados = await placar("largados");
	}
	const comProjeto = vila?.lotes.filter((l) => l.projeto) ?? [];
	const prontos = comProjeto.filter((l) => l.estado === "pronto");
	for (const l of prontos) primeira[`${l.nome} ${l.id}`] ??= minuto();
	if (comArmadura === nomes.length) primeira["armadura para todos"] ??= minuto();
	medidas.push({ minuto: minuto(), obras: `${prontos.length}/${comProjeto.length}`, monstros, largados, comArmadura, cheios, parados, longe });
}

const FAMILIAS: [string, RegExp][] = [
	["comida", /bread|beef|porkchop|mutton|chicken|rabbit|potato|carrot|apple|cod|salmon|melon_slice|berries/], ["plantio", /seeds|sapling|wheat|bone_meal|propagule|sugar_cane/],
	["ferramenta", /_(?:pickaxe|axe|shovel|hoe|sword|helmet|chestplate|leggings|boots)$|shield|bow$|arrow|bucket|shears/], ["metal", /ingot|nugget|raw_|coal|diamond|redstone|lapis|emerald|quartz|_ore$/],
	["madeira", /log|planks|wood|stick|_(?:stairs|slab|fence|fence_gate|door|trapdoor)$|crafting_table|chest|ladder|sign/], ["pedra", /stone|cobble|andesite|diorite|granite|deepslate|tuff|brick|furnace/],
	["terra", /dirt|sand|gravel|clay|grass_block|glass/], ["bicho", /leather|feather|wool|bone|string|gunpowder|rotten|egg|spider|pearl|_bed$/],
];
const familia = (i: string) => FAMILIAS.find(([, r]) => r.test(i))?.[0] ?? "outros";
/** Quantas famílias há em cada baú, e em quantos baús está espalhado cada item. */
async function conferirBaus(v: Vila) {
	const onde = v.lotes.filter((l) => l.projeto && l.origem && l.estado === "pronto").flatMap((l) => bausDoProjeto(l.projeto!).map((b) => ({ x: l.origem!.x + b.x, y: l.origem!.y + b.y, z: l.origem!.z + b.z })));
	const baus: { em: string; familias: string[]; itens: string[] }[] = [];
	for (const p of onde) {
		const r = await m.perguntar(`data get block ${p.x} ${p.y} ${p.z} Items`, /has the following block data: (\[.*)|Found no elements|is not a block entity/).catch(() => undefined);
		const itens = [...new Set([...(r?.[1] ?? "").matchAll(/id: "minecraft:(\w+)"/g)].map((x) => x[1]!))];
		if (itens.length > 0) baus.push({ em: `${p.x} ${p.y} ${p.z}`, familias: [...new Set(itens.map(familia))], itens });
	}
	const espalhado = new Map<string, number>();
	for (const b of baus) for (const i of b.itens) espalhado.set(i, (espalhado.get(i) ?? 0) + 1);
	return { comCoisas: baus.length, de: onde.length, misturados: baus.filter((b) => b.familias.length > 2).length, espalhados: [...espalhado].filter(([, n]) => n > 2).map(([i, n]) => `${i} em ${n}`), baus: baus.map((b) => `${b.em}: ${b.familias.join(", ")}`) };
}
/** Onde cada um renasce, e se há teto em cima. */
async function conferirCamas() {
	const camas: string[] = [];
	for (const n of nomes) {
		const r = await m.perguntar(`data get entity ${n} respawn`, new RegExp(`${n} has the following entity data: (.*)|Found no elements matching respawn`)).catch(() => undefined);
		const p = /pos: \[I; (-?\d+), (-?\d+), (-?\d+)\]/.exec(r?.[1] ?? "")?.slice(1).map(Number);
		if (!p) { camas.push(`${n}: sem cama`); continue; }
		m.comando("scoreboard players set teto ensaio 0", ...Array.from({ length: 9 }, (_, i) => `execute unless block ${p[0]} ${p[1]! + 2 + i} ${p[2]} #air run scoreboard players add teto ensaio 1`));
		camas.push(`${n}: ${await placar("teto") > 0 ? "dentro" : "AO AR LIVRE"} em ${p.join(" ")}`);
	}
	return camas;
}
async function relatar(fim = false) {
	const vila = daVila();
	const media = (f: (x: Medida) => number, xs = medidas) => (xs.length ? Math.round(10 * xs.reduce((s, x) => s + f(x), 0) / xs.length) / 10 : 0);
	const r = {
		semente: values.semente, frase: values.frase, minutos: minuto(), fase: doChefe()?.fase, obras: medidas.at(-1)?.obras, quando: primeira,
		mortes: contas.mortes, armadura: `${medidas.at(-1)?.comArmadura ?? 0} de ${nomes.length}`, colheitas: contas.colheitas, cuidados: contas.cuidados,
		monstrosNaVila: { media: media((x) => x.monstros), pior: Math.max(0, ...medidas.map((x) => x.monstros)), ultimaMeiaHora: media((x) => x.monstros, medidas.filter((x) => x.minuto > minuto() - 30)) },
		itensLargados: { media: media((x) => x.largados), agora: medidas.at(-1)?.largados }, mochilaCheia: `${Math.round(100 * media((x) => x.cheios) / nomes.length)}%`, tempo,
		devolvidas: contas.devolvidas, recusasDaNoite: contas.recusas, emCirculos: contas.emCirculos, erros: contas.erros,
		baus: vila ? await conferirBaus(vila) : undefined, camas: await conferirCamas(), casos,
		...(fim && vila ? { blocos: await conferirNoServidor(m, vila) } : {}),
	};
	await writeFile(join(pasta, "resultado.json"), JSON.stringify(r, undefined, "\t"));
	const { casos: _c, blocos: _b, tempo: _t, quando: _q, frase: _f, baus, ...curto } = r as typeof r & { blocos?: unknown };
	console.log(JSON.stringify({ ...curto, baus: baus && `${baus.misturados} misturados de ${baus.comCoisas}`, casos: casos.length }));
}

/** Os quatro juntos, no campo mais perto do centro do mundo. */
async function comecar(): Promise<void> {
	const r = await m.perguntar("execute positioned 0 64 0 run locate biome minecraft:plains", /nearest .* at \[(-?\d+), (?:~|-?\d+), (-?\d+)\]/);
	const [x, z] = [Number(r[1]), Number(r[2])];
	m.comando(`forceload add ${x} ${z}`);
	await esperar(6_000);
	m.comando(...["tp " + nomes[0] + " ~ ~ ~", "setworldspawn ~ ~ ~"].map((c) => `execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run ${c}`), "forceload remove all");
	await esperar(8_000);
	m.comando(...nomes.slice(1).map((n) => `tp ${n} ${nomes[0]}`), `tp Ana ${nomes[0]}`);
}

try {
	const donos = [{ nome: "Ana", uuid: uuidOffline("Ana") }];
	m.comando(...(values.continuar ? [] : ["clear @a"]), "gamemode spectator Ana", "gamerule keep_inventory true",
		// Como no mundo de quem joga: a noite só passa com todos na cama.
		"gamerule players_sleeping_percentage 100", "scoreboard objectives add ensaio dummy", "scoreboard objectives add idade dummy");
	// As fotos do fim deixaram o primeiro no ar, de espectador.
	if (values.continuar) m.comando(`tp ${nomes[0]} ${nomes[1] ?? nomes[0]}`, `gamemode survival ${nomes[0]}`);
	else await comecar();
	await esperar(3_000);
	for (const n of nomes) {
		await mkdir(pastaDe(n), { recursive: true });
		await writeFile(join(pastaDe(n), "config.json"), JSON.stringify({ ponte: join(m.pastas.get(n)!, "config", "mcpfabric.config.json"), golem: n, donos, guard: true, passos: true, pasta: pastaDe(n), porta: 0, equipe: pastaDe("equipe"), chefe: portaDoChefe, semente: values.semente, ...(ia ? { ia } : {}) }));
	}
	await mkdir(pastaDe("chefe"), { recursive: true });
	await writeFile(join(pastaDe("chefe"), "config.json"), JSON.stringify({ donos, golems: nomes.map((n) => join(pastaDe(n), "porta.json")), pasta: pastaDe("chefe"), porta: 0, ...(ia ? { ia } : {}) }));
	await ligarTodos();
	await ate(60, async () => ((await conversar("equipe")).match(/Golem\d?: (?!desligado)/g)?.length ?? 0) === nomes.length, 3_000);
	// Com a máquina cheia, abrir tudo gasta metade do dia: assim todo ensaio começa ao amanhecer, e dá para comparar um com o outro.
	if (!values.continuar) {
		m.comando("time set day");
		console.log(await conversar(values.frase));
	}
	let relatou = Date.now(), religou = false;
	await ate(Number(values.horas) * 3600, async () => {
		await medir().catch((e: unknown) => m.anotar(`medida falhou: ${(e as Error).message}`));
		if (values.religar && !religou && minuto() >= Number(values.religar)) {
			religou = true;
			const tinha = doChefe()?.entregas.map((e) => e.texto) ?? [];
			for (const quem of [...programas.keys()]) await fechar(quem);
			await esperar(20_000);
			await ligarTodos();
			await esperar(60_000);
			anotarCaso("religou", `antes: ${tinha.join("; ")} | depois: ${(doChefe()?.entregas ?? []).map((e) => e.texto).join("; ")}`);
		}
		if (Date.now() - relatou > 5 * 60_000) {
			relatou = Date.now();
			m.comando("save-all");
			await relatar().catch((e: unknown) => m.anotar(`relatório falhou: ${(e as Error).message}`));
		}
		return existsSync(join(pasta, "parar"));
	}, 15_000);
	for (const quem of [...programas.keys()]) await fechar(quem);
	await relatar(true);
	const v = daVila();
	if (v) {
		m.comando("time set noon", "weather clear", `gamemode spectator ${nomes[0]}`);
		for (const [i, [dx, dz]] of [[-45, -45], [45, 45], [0, 1]].entries()) {
			m.comando(`tp ${nomes[0]} ${v.centro.x + dx!} ${v.centro.y + (i === 2 ? 75 : 35)} ${v.centro.z + dz!} facing ${v.centro.x} ${v.centro.y} ${v.centro.z}`);
			await esperar(7_000);
			await writeFile(join(pasta, `foto-${i + 1}.png`), await m.foto());
		}
	}
} catch (e) {
	m.anotar(`ERRO ${(e as Error).stack}`);
	console.log(`ERRO ${(e as Error).message}`);
	process.exitCode = 1;
} finally {
	await rm(join(pasta, "parar"), { force: true });
	for (const quem of [...programas.keys()]) await fechar(quem);
	await m.fechar();
}
process.exit();
