/**
 * Prova do mutirão da cama, no jogo de verdade, em sobrevivência e com monstros: o chefe de verdade e quatro Golems.
 *
 *   node ferramentas/prova-mutirao.ts --vaga 310 --semente 401 [--noites 2] [--cedo] [--creeper] [--baus]
 *
 * Dormitório de pé, quatro camas num baú da praça, ninguém com cama armada e todos espalhados quando escurece. O chefe só liga
 * depois que eles já se fecharam no chão; com --cedo, liga uns dois minutos e meio antes de escurecer. Vale se a noite passar com os quatro na cama e ninguém morrer. A regra é a de uma partida: um acordado segura a noite.
 * Com --baus, o dormitório já está cheio deles, como numa vila de alguns dias.
 * Com --creeper, um deles aparece do lado de fora da parede assim que o primeiro Golem chega: com ele ali, o jogo não deixa ninguém dormir.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { lugaresDoEstoque, planejarVila, raioDaVila, vagasDeBau, type Relevo } from "@golem/construcao";
import { CorpoMcpFabric, Ponte, type Pos } from "@golem/corpo";
import { Elos } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Chefe } from "../apps/chefe/src/chefe.ts";
import { lugaresDeDormir } from "../apps/chefe/src/preparo.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "310" }, semente: { type: "string", default: "401" }, noites: { type: "string", default: "2" }, cedo: { type: "boolean", default: false }, baus: { type: "boolean", default: false }, creeper: { type: "boolean", default: false } } });
const nomes = ["Golem", "Golem2", "Golem3", "Golem4"], ana = { nome: "Ana", uuid: uuidOffline("Ana") };
const pasta = join(TESTE, `mutirao${values.vaga}`), quadro = join(pasta, "quadro.db");
await rm(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: nomes, semente: values.semente, jogadores: [], donos: [], diario: `mutirao-${values.vaga}` });
const linha = (t: string) => { console.log(t); m.anotar(t); };
let falhas = 0;
const conferir = (oque: string, ok: boolean, detalhe: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${oque}: ${detalhe}`); };
const hora = async () => Number((await m.perguntar("time query day", /day is at (\d+)|time is (\d+)|(\d+) tick/i)).slice(1).find(Boolean)) % 24_000;
const mortes = async (n: string) => Number((await m.perguntar(`scoreboard players get ${n} mortes`, new RegExp(`${n} has (\\d+) \\[|Can't get value`)))[1] ?? 0);
const deitado = async (n: string) => /following/.test((await m.perguntar(`data get entity ${n} sleeping_pos`, new RegExp(`${n} has the following|Found no elements matching sleeping_pos`)))[0]);
const levar = (n: string, x: number, z: number) => m.comando(`execute positioned ${x} ~ ${z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~1 ~`);

const gerentes = new Map<string, Gerente>(), memorias = new Map<string, Memoria>();
try {
	await esperar(4_000);
	m.comando("gamerule players_sleeping_percentage 100", "difficulty normal", "scoreboard objectives add mortes deathCount", ...nomes.flatMap((n) => [`scoreboard players set ${n} mortes 0`, `clear ${n}`]), "time set 0", "weather clear");
	await esperar(8_000);
	for (const n of nomes) {
		const memoria = new Memoria(":memory:"), ponte = await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"));
		const g = new Gerente({ corpo: new CorpoMcpFabric(ponte), memoria, jogo, donos: [ana], modo: "ajudante", nome: n, elos: new Elos(new Quadro(quadro, n)), registrar: (t) => m.anotar(`[${n}] ${t}`) });
		memorias.set(n, memoria);
		gerentes.set(n, g);
		g.rodar().catch((x: unknown) => linha(`✖ ${n} parou: ${(x as Error).message}`));
	}
	const p = await m.posicao("Golem"), centro = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }, g1 = gerentes.get("Golem")!;
	g1.equipe.receber({ chave: "olhar", tipo: "olhar", texto: "olhar o terreno", centro, raio: raioDaVila(6) });
	const olhou = async () => (await g1.equipe.retrato()).entregas.find((x) => x.chave === "olhar");
	await ate(150, async () => (await olhou())?.estado !== "fazendo", 500);
	const { relevo, madeira = "oak" } = (await olhou()) as { relevo: Relevo; madeira?: string };
	g1.equipe.soltar("olhar");
	const vila = planejarVila({ centro, dimensao: "overworld", madeira, casas: [{ estilo: "cabana" }, { estilo: "campo" }, { estilo: "pedra" }], dormitorio: true }, relevo);
	const l = vila.lotes.find((x) => x.dormitorio)!, o = l.origem!, t = l.projeto!.tamanho;
	// O que se mede é a noite: o dormitório sai pronto pelo console, como o plano o desenhou.
	m.comando(`forceload add ${o.x} ${o.z} ${o.x + t.x} ${o.z + t.z}`, `fill ${o.x - 1} ${o.y} ${o.z - 1} ${o.x + t.x} ${o.y + t.y + 3} ${o.z + t.z} air`, `fill ${o.x - 1} ${o.y - 2} ${o.z - 1} ${o.x + t.x} ${o.y - 1} ${o.z + t.z} dirt`,
		...[...l.projeto!.blocos].sort((a, b) => a.y - b.y || Number(/torch|door|bed/.test(a.estado)) - Number(/torch|door|bed/.test(b.estado))).map((b) => `setblock ${o.x + b.x} ${o.y + b.y} ${o.z + b.z} ${b.estado}`));
	if (values.baus) m.comando(...vagasDeBau(l.projeto!, nomes.length).map((b) => `setblock ${o.x + b.x} ${o.y + b.y} ${o.z + b.z} chest`));
	Object.assign(l, { estado: "pronto", volta: true });
	const camas = lugaresDeDormir(vila), bau = lugaresDoEstoque(vila, relevo).sort((a, b) => Math.hypot(b.x - o.x, b.z - o.z) - Math.hypot(a.x - o.x, a.z - o.z))[0]!;
	linha(`dormitório em ${o.x} ${o.y} ${o.z}, com ${camas.length} lugares; baú das camas em ${bau.x} ${bau.y} ${bau.z}, a ${Math.round(Math.hypot(bau.x - o.x, bau.z - o.z))} blocos`);
	const doChefe = new Memoria(":memory:");
	doChefe.guardar("vila", vila);
	doChefe.guardar("relevo", relevo);
	doChefe.guardar("chefe", { fase: "erguendo", vila: "prova", parado: false, entregas: [], feitas: 0, obras: {}, comecou: Date.now() });
	const contatos = nomes.map((n) => { const g = gerentes.get(n)!; return { id: n, retrato: () => g.equipe.retrato(), entregar: async (x: Parameters<typeof g.equipe.receber>[0]) => g.equipe.receber(structuredClone(x)), soltar: async (c: string) => g.equipe.soltar(c), pedir: async () => "" }; });

	for (let vez = 1; vez <= Number(values.noites); vez++) {
		m.comando("time set 9000", "kill @e[type=item]", ...camas.flatMap((c: Pos) => [`setblock ${c.x} ${c.y} ${c.z} air`, `setblock ${c.x} ${c.y} ${c.z - 1} air`]),
			`setblock ${bau.x} ${bau.y - 1} ${bau.z} dirt`, `setblock ${bau.x} ${bau.y + 1} ${bau.z} air`, `setblock ${bau.x} ${bau.y} ${bau.z} chest`, ...[0, 1, 2, 3].map((i) => `item replace block ${bau.x} ${bau.y} ${bau.z} container.${i} with white_bed`),
			...nomes.flatMap((n) => [`clear ${n}`, `effect give ${n} instant_health 1 5`, ...["stone_pickaxe", "stone_axe", "stone_shovel", "stone_sword", "cooked_beef 12", "cobblestone 32", "torch 8"].map((i) => `give ${n} ${i}`)]));
		for (const memoria of memorias.values()) {
			memoria.guardar("cama", null);
			memoria.guardar("meus", [`${bau.x},${bau.y},${bau.z}`]);
			memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, dados: { itens: { white_bed: 4 } } });
		}
		// Um a uns quarenta blocos do baú, os outros longe, cada um para um lado.
		for (const [i, [x, z]] of ([[40, 0], [-90, 0], [0, 120], [0, -150]] as const).entries()) levar(nomes[(i + vez - 1) % 4]!, bau.x + x, bau.z + z);
		await esperar(5_000);
		m.comando(`time set ${values.cedo ? 9_400 : 13_000}`);
		// A hora eles leem de tempos em tempos, e então cada um cava o seu buraco.
		await ate(100, async () => (await Promise.all(contatos.map((c) => c.retrato()))).every((r) => (values.cedo ? r.hora && r.hora.falta < 2.5 * 60_000 : r.hora?.noite && r.fechado)), 1_000);
		const antes = await Promise.all(nomes.map(mortes)), inicio = Date.now(), s = () => Math.round((Date.now() - inicio) / 1000);
		linha(`noite ${vez}: hora ${await hora()}, ${(await Promise.all(contatos.map(async (c) => { const r = await c.retrato(); return `${r.nome} a ${Math.round(Math.hypot(r.onde!.x - o.x, r.onde!.z - o.z))} blocos${r.fechado ? ", fechado" : ""}`; }))).join("; ")}`);
		const chefe = new Chefe({ contatos, donos: [ana], memoria: doChefe, registrar: (x) => linha(`  [chefe] ${x}`) });
		const deitaram = new Map<string, number>();
		let h = await hora(), passou = false, escureceu = !values.cedo, posto = !values.creeper, preso = values.creeper;
		if (values.creeper) m.comando("kill @e[tag=provado]");
		while (s() < (values.cedo ? 450 : 300) && !passou) {
			await chefe.passo();
			for (const n of nomes) if (!deitaram.has(n) && await deitado(n)) { deitaram.set(n, s()); linha(`  ${n} deitou, ${s()} s, hora ${await hora()}`); }
			if (!posto && (await Promise.all(nomes.map((n) => m.posicao(n)))).some((q) => q.x > o.x && q.x < o.x + t.x && q.z > o.z && q.z < o.z + t.z)) {
				posto = true;
				// No nível do piso, com espaço em volta: num barranco ele ficaria alto demais para atrapalhar.
				const [cx, cz] = [o.x + t.x + 2, o.z + Math.floor(t.z / 2)];
				m.comando(`fill ${cx - 1} ${o.y} ${cz - 2} ${cx + 2} ${o.y} ${cz + 2} dirt`, `fill ${cx - 1} ${o.y + 1} ${cz - 2} ${cx + 2} ${o.y + 4} ${cz + 2} air`, `summon creeper ${cx + 0.5} ${o.y + 1} ${cz + 0.5} {PersistenceRequired:1b,Tags:["provado"],attributes:[{id:"minecraft:movement_speed",base:0.0d}]}`);
				await esperar(300);
				linha(`  creeper do lado de fora, ${s()} s, ${(await m.perguntar("data get entity @e[tag=provado,limit=1] Pos", /has the following entity data: (.+)|No entity was found/))[0].slice(-60)}`);
			}
			// Solto, ele passeia para longe antes de atrapalhar: só anda quando alguém, já com um colega deitado, sai pela porta.
			if (posto && preso && deitaram.size > 0 && (await Promise.all(nomes.map((n) => m.posicao(n)))).some((q) => Math.hypot(q.x - o.x, q.z - o.z) < 16 && (q.z < o.z + 1 || q.z > o.z + t.z - 1 || q.x < o.x || q.x > o.x + t.x))) {
				preso = false;
				m.comando("attribute @e[tag=provado,limit=1] minecraft:movement_speed base set 0.25");
				linha(`  alguém saiu: o creeper anda, ${s()} s`);
			}
			h = await hora();
			escureceu ||= h > 12_500;
			passou = escureceu && h < 12_000;
			await esperar(1_000);
		}
		const depois = await Promise.all(nomes.map(mortes));
		conferir(`noite ${vez}: passa com os quatro na cama`, passou && deitaram.size === 4, `${deitaram.size} deitaram; hora ${h} depois de ${s()} s`);
		conferir(`noite ${vez}: ninguém morre`, depois.every((n, i) => n === antes[i]), `mortes ${depois.join(" ")}`);
		for (const c of contatos) for (const e of (await c.retrato()).entregas) await c.soltar(e.chave);
		doChefe.guardar("chefe", { ...doChefe.guardado<object>("chefe"), entregas: [], guardadas: {}, dormitorio: undefined });
	}
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
linha(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
