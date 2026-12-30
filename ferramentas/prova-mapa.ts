/**
 * Prova do mapa da equipe, no jogo: um Golem abate ovelhas a leste e passa por areia ao sul; o outro, que estava do lado
 * contrário, recebe a ordem de lã e depois a de areia. Conta quantos blocos ele anda até ter cada uma.
 *
 *   node ferramentas/prova-mapa.ts --vaga 330                                       o código desta pasta
 *   node ferramentas/prova-mapa.ts --vaga 330 --codigo run/ensaio/8479ceb           o de antes, no mesmo mundo
 *
 * As ovelhas e a areia de nascença num quadrado de 700 blocos saem na montagem, para só haver as da cena. Depois da ordem, o console só mede.
 */
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "330" }, semente: { type: "string", default: "401" }, codigo: { type: "string", default: RAIZ }, em: { type: "string" }, minutos: { type: "string", default: "10" }, so: { type: "string", default: "la,areia" }, nome: { type: "string", default: "novo" } } });
const pacote = (f: string) => import(pathToFileURL(join(resolve(values.codigo), f)).href);
const { Gerente } = await pacote("apps/golem/src/gerente.ts") as typeof import("../apps/golem/src/gerente.ts");
const { Elos } = await pacote("packages/habilidades/src/index.ts") as typeof import("@golem/habilidades");
const { Memoria, Quadro } = await pacote("packages/memoria/src/memoria.ts") as typeof import("@golem/memoria");
const { Jogo } = await pacote("packages/planejador/src/index.ts") as typeof import("@golem/planejador");
const { CorpoMcpFabric, Ponte } = await pacote("packages/corpo/src/index.ts") as typeof import("@golem/corpo");

const pasta = join(TESTE, `mapa${values.vaga}`), nomes = ["Golem", "Golem2"] as const;
await rm(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: nomes, semente: values.semente, jogadores: [], donos: [], diario: `mapa-${values.semente}-${values.nome}` });
const linha = (t: string) => { console.log(t); m.anotar(t); };
const segundos = (desde: number) => Math.round((Date.now() - desde) / 1000);
let falhas = 0;
const conferir = (oque: string, ok: boolean, detalhe: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${oque}: ${detalhe}`); };
const ovelhas = async () => {
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set n prova 0", "execute as @e[type=sheep] run scoreboard players add n prova 1");
	await esperar(300);
	return Number((await m.perguntar("scoreboard players get n prova", /n has (\d+) \[/))[1]);
};
const porEm = async (quem: string, x: number, z: number) => {
	// Onde o mapa ainda não carregou, o teleporte falha calado.
	m.comando(`forceload add ${x} ${z}`);
	const chegou = await ate(60, async () => {
		m.comando(`execute positioned ${x} 64 ${z} positioned over motion_blocking_no_leaves run tp ${quem} ~ ~ ~`);
		await esperar(1_000);
		const q = await m.posicao(quem);
		return Math.hypot(q.x - x, q.z - z) < 8 && q.y > 40;
	}, 1_000);
	m.comando(`forceload remove ${x} ${z}`);
	if (!chegou) throw new Error(`${quem} não chegou a ${x} ${z}`);
};

try {
	await esperar(3_000);
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "time set 1000", "weather clear", "gamerule keep_inventory true");
	const p = await m.posicao("Golem"), [hx, hz] = (values.em?.split(",").map(Number) ?? [Math.floor(p.x), Math.floor(p.z)]) as [number, number];
	const CANTO = 352, LADO = 176;
	for (let x = hx - CANTO; x < hx + CANTO; x += LADO) for (let z = hz - CANTO; z < hz + CANTO; z += LADO) m.comando(`forceload add ${x} ${z} ${x + LADO - 1} ${z + LADO - 1}`);
	linha(`casa em ${hx} ${hz}; carregando ${(2 * CANTO) ** 2 / 256} pedaços`);
	// Só responde depois de gerar o que se pediu.
	if (!await ate(240, async () => /passed/i.test((await m.perguntar(`execute if loaded ${hx + CANTO - 20} 64 ${hz + CANTO - 20} if loaded ${hx - CANTO + 20} 64 ${hz - CANTO + 20} if loaded ${hx + 230} 64 ${hz}`, /Test (passed|failed)/i))[0]!), 2_000)) throw new Error("o terreno não carregou");
	await esperar(10_000);
	linha(`ovelhas de nascença, retiradas: ${await ovelhas()}`);
	m.comando("kill @e[type=sheep]");
	await esperar(1_500);
	// A lã que elas soltaram também não é da cena.
	m.comando("kill @e[type=item]");
	for (let x = hx - CANTO; x < hx + CANTO; x += 32) {
		for (let z = hz - CANTO; z < hz + CANTO; z += 32) for (const y of [16, 48]) m.comando(`fill ${x} ${y} ${z} ${x + 31} ${y + 31} ${z + 31} dirt replace sand`);
		await esperar(400);
	}
	await m.perguntar("time query day", /day is at|time is|tick/i).catch(() => undefined);
	const rebanho = { x: hx + 230, z: hz }, areia = { x: hx + 60, z: hz + 200 };
	for (let i = 0; i < 8; i++) m.comando(`execute positioned ${rebanho.x + (i % 4) * 2} 64 ${rebanho.z + (i >> 2) * 2} positioned over motion_blocking_no_leaves run summon sheep ~ ~ ~ {Color:0b,PersistenceRequired:1b}`);
	for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) m.comando(`execute positioned ${areia.x + x} 64 ${areia.z + z} positioned over motion_blocking_no_leaves run fill ~ ~-2 ~ ~ ~-1 ~ sand`);
	m.comando(`execute positioned ${hx} 64 ${hz} positioned over motion_blocking_no_leaves run setblock ~ ~ ~ chest`, `execute positioned ${hx} 64 ${hz} positioned over motion_blocking_no_leaves run summon marker ~ ~-1 ~ {Tags:["bau"]}`);
	await esperar(1_500);
	const by = Math.floor(Number((await m.perguntar("data get entity @e[tag=bau,limit=1] Pos", /\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/))[2]));
	const bau = { x: hx, y: by, z: hz };
	await porEm("Golem", rebanho.x - 60, rebanho.z);
	await porEm("Golem2", hx - 100, hz);
	for (const n of nomes) m.comando(`clear ${n}`, ...["stone_sword", "stone_shovel", "stone_axe", "stone_pickaxe", "cooked_beef 32", "cobblestone 32"].map((i) => `give ${n} ${i}`), `effect give ${n} saturation 1 10`);
	m.comando("forceload remove all");
	await esperar(6_000);

	type Vivo = { g: InstanceType<typeof Gerente>; q: InstanceType<typeof Quadro> };
	let vezes = 0;
	const ligar = async (n: string): Promise<Vivo> => {
		const ponte = await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json")), memoria = new Memoria(join(pasta, `${n}.db`)), q = new Quadro(join(pasta, "quadro.db"), n);
		memoria.guardar("meus", [`${bau.x},${bau.y},${bau.z}`]);
		memoria.guardar("estoque da equipe", [bau]);
		const g = new Gerente({ corpo: new CorpoMcpFabric(ponte), memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", nome: n, elos: new Elos(q), registrar: (t: string) => m.anotar(`[${n}] ${t}`) });
		g.rodar().catch((x: unknown) => linha(`✖ ${n} parou: ${(x as Error).message}`));
		return { g, q };
	};
	/** Dá a ordem e conta, pelo servidor, quanto ele anda até ter o que se pediu. */
	const pedir = async (n: string, v: Vivo, item: string, quantidade: number, conta: string, pronto?: () => Promise<boolean>) => {
		const chave = `prova${++vezes}`, desde = Date.now(), limite = desde + Number(values.minutos) * 60_000;
		v.g.equipe.receber({ tipo: "juntar", texto: `juntar ${quantidade} ${item}`, item, quantidade, baus: [bau], chave } as unknown as TarefaDeEquipe);
		let antes = await m.posicao(n), andou = 0, tem = 0, longe = 0;
		const de = antes;
		while (Date.now() < limite) {
			await esperar(700);
			const q = await m.posicao(n).catch(() => antes), passo = Math.hypot(q.x - antes.x, q.z - antes.z);
			// Mais que isto em um segundo é /tp.
			if (passo < 25) andou += passo;
			antes = q;
			longe = Math.max(longe, Math.hypot(q.x - de.x, q.z - de.z));
			tem = await m.quantos(n, conta).catch(() => tem);
			if (pronto ? await pronto() : tem >= quantidade) break;
			const e = (await v.g.equipe.retrato()).entregas.find((x) => x.chave === chave);
			if (e && e.estado !== "fazendo") { m.anotar(`entrega: ${JSON.stringify(e)}`); if (e.estado !== "pronto") break; }
		}
		v.g.equipe.soltar(chave);
		return { tem, andou: Math.round(andou), s: segundos(desde), longe: Math.round(longe), onde: antes };
	};

	const um = await ligar("Golem");
	const r1 = await pedir("Golem", um, "white_wool", 3, "#wool", async () => await ovelhas() <= 5);
	conferir("o primeiro abateu ovelhas a leste", await ovelhas() <= 5, `${await ovelhas()} de 8 ficaram, em ${r1.s} s`);
	await esperar(5_000);
	await porEm("Golem", areia.x + 30, areia.z);
	await esperar(12_000);
	// A primeira cena punha a areia no mar, e ela afundava: agora se confere que está em terra.
	if (values.so.includes("areia")) await m.perguntar(`execute positioned ${areia.x} 64 ${areia.z} positioned over motion_blocking_no_leaves if block ~ ~-1 ~ sand`, /Test passed/);
	await porEm("Golem", hx, hz + 6);
	um.g.encerrar();
	// Longe dos olhos: o sinal dele vence, e ninguém vai de /tp até ele.
	await esperar(25_000);
	{
		// O que custa medir um pedaço novo: as mesmas leituras que `observar` faz a mais.
		const corpo = new CorpoMcpFabric(await Ponte.daConfiguracao(join(m.pastas.get("Golem2")!, "config", "mcpfabric.config.json"))), e = await corpo.estado(), ts: [string, number][] = [];
		const vez = async (n: string, fazer: () => Promise<unknown>) => { const t = performance.now(); await fazer(); ts.push([n, Math.round(performance.now() - t)]); };
		for (let i = 0; i < 3; i++) {
			await vez("varrer", () => corpo.varrer(5));
			await vez("varrer areia", () => corpo.varrer(5, ["sand", "red_sand"], 200));
			await vez("1000 blocos", () => Promise.all(Array.from({ length: 5 }, (_, k) => corpo.blocos(Array.from({ length: 200 }, (_, j) => ({ x: Math.floor(e.x) - 60 + k * 20 + (j % 20), y: 62, z: Math.floor(e.z) + Math.floor(j / 20) }))))));
			await vez("bichos a 96", () => corpo.entidades(96, ["passive", "hostile"]));
		}
		linha(`tempo em ms: ${ts.map(([n, t]) => `${n} ${t}`).join(", ")}`);
	}
	const dois = await ligar("Golem2");
	await esperar(8_000);
	if (values.so.includes("la")) {
		const r = await pedir("Golem2", dois, "white_wool", 3, "#wool");
		conferir("lã, em linha reta a 330 blocos", r.tem >= 3, `${r.tem} lãs, andou ${r.andou} blocos em ${r.s} s, até ${r.longe} de onde saiu`);
	}
	if (values.so.includes("areia")) {
		await porEm("Golem2", hx - 100, hz);
		await esperar(6_000);
		const r = await pedir("Golem2", dois, "sand", 16, "sand");
		conferir(`areia, em linha reta a ${Math.round(Math.hypot(areia.x - hx + 100, areia.z - hz))} blocos`, r.tem >= 16, `${r.tem} areias, andou ${r.andou} blocos em ${r.s} s, até ${r.longe} de onde saiu; pegou em ${Math.round(r.onde.x - hx)} ${Math.round(r.onde.z - hz)} a partir de casa`);
	}
	dois.g.encerrar();
	await esperar(2_000);
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
process.exit(falhas > 0 ? 1 : 0);
