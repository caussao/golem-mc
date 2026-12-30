/**
 * Prova da noite com monstro perto da cama, no jogo de verdade: o chefe e dois Golems no dormitório do projeto. Sem IA: tudo aqui é regra.
 *
 *   node ferramentas/prova-noite.ts --vaga 312 [--so diagonal,parado,preso,insiste,levanta]
 *
 * O creeper fica na diagonal da cama do primeiro, a uns 11 blocos: o jogo recusa a cama, e um círculo de nove blocos não o vê.
 * `diagonal`: os dois já estão dentro, de armadura, e ele anda assim que alguém sai para matá-lo. `parado`: ele não sai do lugar, e os dois o
 * veem ao chegar. `preso`: sem caminho até ele, com outra cama livre. `insiste`: sem creeper; há pedra em cima da cama do primeiro, que é
 * recusada sem monstro à vista, até o chefe mandar tentar de novo: o outro espera na cama. `levanta`: sem armadura nem outra cama, a noite não
 * passa; aos três minutos o outro levanta com o primeiro ao lado, e as duas camas têm de continuar com os donos.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { planejarVila, raioDaVila, type Relevo } from "@golem/construcao";
import { CorpoMcpFabric, Ponte, type Pos } from "@golem/corpo";
import { Elos } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Chefe } from "../apps/chefe/src/chefe.ts";
import { lugaresDeDormir } from "../apps/chefe/src/preparo.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "312" }, so: { type: "string", default: "diagonal,parado,preso,insiste,levanta" } } });
const nomes = ["Golem", "Golem2"], ana = { nome: "Ana", uuid: uuidOffline("Ana") };
const pasta = join(TESTE, `noite${values.vaga}`), quadro = join(pasta, "quadro.db");
await rm(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: nomes, semente: "401", jogadores: [], donos: [], diario: `noite-${values.vaga}` });
const linha = (t: string) => { console.log(`${new Date().toLocaleTimeString()} ${t}`); m.anotar(t); };
let falhas = 0, saiu = false;
const conferir = (ok: boolean, t: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${t}`); };
const hora = async () => Number((await m.perguntar("time query day", /day is at (\d+)|time is (\d+)|(\d+) tick/i)).slice(1).find(Boolean)) % 24_000;
const deitado = async (n: string) => /following/.test((await m.perguntar(`data get entity ${n} sleeping_pos`, new RegExp(`${n} has the following|Found no elements matching sleeping_pos`)))[0]);
const haCreeper = async () => !/No entity/.test((await m.perguntar("data get entity @e[tag=provado,limit=1] Pos", /has the following entity data: (.+)|No entity was found/))[0]);

const gerentes = new Map<string, Gerente>(), memorias = new Map<string, Memoria>();
try {
	await esperar(4_000);
	m.comando("gamerule players_sleeping_percentage 100", "gamerule spawn_mobs false", "kill @e[type=!player]", "difficulty normal", "time set 1000", "weather clear", ...nomes.map((n) => `clear ${n}`));
	await esperar(8_000);
	for (const n of nomes) {
		const memoria = new Memoria(":memory:"), ponte = await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"));
		const g = new Gerente({ corpo: new CorpoMcpFabric(ponte), memoria, jogo, donos: [ana], modo: "ajudante", nome: n, elos: new Elos(new Quadro(quadro, n)), registrar: (t) => { saiu ||= /não deixa dormir/.test(t); m.anotar(`[${n}] ${t}`); if (/cama|dorm|creeper|noite|matei/.test(t)) console.log(`      [${n}] ${t}`); } });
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
	const vila = planejarVila({ centro, dimensao: "overworld", madeira, casas: [{ estilo: "cabana" }, { estilo: "campo" }], dormitorio: true }, relevo);
	const l = vila.lotes.find((x) => x.dormitorio)!, o = l.origem!, t = l.projeto!.tamanho;
	Object.assign(l, { estado: "pronto", volta: true });
	const camas = lugaresDeDormir(vila), [minha, dele] = [camas[0]!, camas[1]!], outra = camas.at(-1)!, F = 14;
	// O terreno em volta fica plano: o que se mede é a noite, e não o caminho.
	m.comando(`forceload add ${o.x - F} ${o.z - F} ${o.x + t.x + F} ${o.z + t.z + F}`);
	await esperar(2_000);
	const caixa = (y0: number, y1: number, b: string) => { for (let y = y0; y <= y1; y++) m.comando(`fill ${o.x - F} ${y} ${o.z - F} ${o.x + t.x + F} ${y} ${o.z + t.z + F} ${b}`); };
	caixa(o.y, o.y + t.y + 4, "air");
	caixa(o.y - 6, o.y - 1, "dirt");
	m.comando(...[...l.projeto!.blocos].sort((a, b) => a.y - b.y || Number(/torch|door|bed/.test(a.estado)) - Number(/torch|door|bed/.test(b.estado))).map((b) => `setblock ${o.x + b.x} ${o.y + b.y} ${o.z + b.z} ${b.estado}`));
	// Só a cama do primeiro fica na caixa do creeper: as cabeceiras dão para o norte.
	const cab = (c: Pos) => ({ x: c.x + 0.5, y: c.y, z: c.z - 0.5 }), naCaixa = (c: Pos, q: Pos) => Math.max(Math.abs(cab(c).x - q.x), Math.abs(cab(c).z - q.z)) < 8.3;
	const fora = (q: Pos) => q.x < o.x - 1 || q.x > o.x + t.x + 1 || q.z < o.z - 1 || q.z > o.z + t.z + 1;
	const onde = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => ({ x: cab(minha).x + 8 * x!, y: o.y, z: cab(minha).z + 8 * z! })).find((q) => fora(q) && naCaixa(minha, q) && !naCaixa(dele, q) && !naCaixa(outra, q));
	if (!onde) throw new Error(`nenhuma diagonal serve: camas ${JSON.stringify(camas)}`);
	linha(`dormitório ${t.x}×${t.z} em ${o.x} ${o.y} ${o.z}; creeper em ${onde.x} ${onde.y} ${onde.z}, a ${Math.hypot(onde.x - cab(minha).x, onde.z - cab(minha).z).toFixed(1)} blocos da cabeceira`);
	const doChefe = new Memoria(":memory:");
	doChefe.guardar("vila", vila);
	doChefe.guardar("relevo", relevo);
	const contatos = nomes.map((n) => { const g = gerentes.get(n)!; return { id: n, retrato: () => g.equipe.retrato(), entregar: async (x: Parameters<typeof g.equipe.receber>[0]) => g.equipe.receber(structuredClone(x)), soltar: async (c: string) => g.equipe.soltar(c), pedir: async () => "" }; });

	for (const cena of values.so.split(",")) {
		const vestidos = cena !== "levanta", armar = [minha, dele, ...(cena === "preso" ? [outra] : [])], q = { x: Math.floor(onde.x), z: Math.floor(onde.z) };
		m.comando("time set 9000", "kill @e[tag=provado]", ...camas.flatMap((c) => [`setblock ${c.x} ${c.y} ${c.z} air`, `setblock ${c.x} ${c.y} ${c.z - 1} air`]), "kill @e[type=item]",
			...armar.flatMap((c) => [`setblock ${c.x} ${c.y} ${c.z} white_bed[facing=north,part=foot]`, `setblock ${c.x} ${c.y} ${c.z - 1} white_bed[facing=north,part=head]`]),
			`fill ${q.x - 1} ${o.y} ${q.z - 1} ${q.x + 1} ${o.y + 3} ${q.z + 1} ${cena === "diagonal" || cena === "parado" ? "air" : "bedrock"}`, `fill ${q.x} ${o.y} ${q.z} ${q.x} ${o.y + 2} ${q.z} air`,
			...nomes.flatMap((n) => [`clear ${n}`, `effect give ${n} instant_health 1 5`, `effect give ${n} saturation 5 10`, `give ${n} cooked_beef 12`, `give ${n} stone_pickaxe`,
				...(vestidos ? [`give ${n} iron_sword`, ...[["head", "helmet"], ["chest", "chestplate"], ["legs", "leggings"], ["feet", "boots"]].map(([onde, peca]) => `item replace entity ${n} armor.${onde} with iron_${peca}`)] : [])]));
		for (const [i, n] of nomes.entries()) {
			memorias.get(n)!.guardar("cama", { ...[minha, dele][i]! });
			m.comando(cena === "parado" ? `tp ${n} ${o.x + Math.floor(t.x / 2) + 0.5 + i} ${o.y} ${o.z + t.z + 6}.5` : `tp ${n} ${[minha, dele][i]!.x + 0.5} ${minha.y} ${[minha, dele][i]!.z + 1.5}`, `spawnpoint ${n} ${o.x + Math.floor(t.x / 2)} ${o.y} ${o.z + t.z + 5}`);
		}
		const tampa = (b: string) => m.comando(`fill ${minha.x} ${minha.y + 1} ${minha.z - 1} ${minha.x} ${minha.y + 1} ${minha.z} ${b}`);
		tampa(cena === "insiste" ? "stone" : "air");
		if (cena === "insiste") m.comando("time set 13000"); else m.comando(`summon creeper ${onde.x} ${o.y} ${onde.z} {PersistenceRequired:1b,Tags:["provado"],attributes:[{id:"minecraft:movement_speed",base:0.0d}]}`, "time set 13000");
		doChefe.guardar("chefe", { fase: "erguendo", vila: "prova", parado: false, entregas: [], feitas: 0, obras: {}, comecou: Date.now() });
		await ate(60, async () => (await Promise.all(contatos.map((c) => c.retrato()))).every((r) => r.hora?.noite), 500);
		const inicio = Date.now(), s = () => Math.round((Date.now() - inicio) / 1000), deitaram = new Map<string, number>();
		let h = await hora(), sumiu = 0, saiuDaCama = false, desfez = false, insistiu = 0, solto = cena !== "diagonal";
		saiu = false;
		linha(`— ${cena}: hora ${h}, creeper ${await haCreeper() ? "no lugar" : "sumiu"}`);
		const chefe = new Chefe({ contatos, donos: [ana], memoria: doChefe, registrar: (x) => { desfez ||= /a noite não passou/.test(x); if (/tenta de novo/.test(x)) insistiu ||= s(); linha(`  [chefe] ${x}`); } });
		while (s() < (cena === "levanta" ? 215 : 240) && h > 12_000) {
			await chefe.passo();
			for (const n of nomes) {
				const d = await deitado(n);
				if (d && !deitaram.has(n)) { deitaram.set(n, s()); linha(`  ${n} deitou, ${s()} s`); }
				h = await hora();
				if (!d && h > 12_000 && n === "Golem2" && deitaram.has(n)) saiuDaCama = true;
			}
			if (!solto && saiu) { solto = true; m.comando("attribute @e[tag=provado,limit=1] minecraft:movement_speed base set 0.25"); linha(`  alguém saiu: o creeper anda, ${s()} s`); }
			if (cena === "insiste" && !sumiu && insistiu > 0 && s() > insistiu + 4) { sumiu = s(); tampa("air"); linha(`  tiro a pedra de cima da cama, ${s()} s`); }
			await esperar(1_000);
		}
		const vivo = await haCreeper();
		if (cena === "levanta") {
			const quantas = async (n: string) => Number((await m.perguntar(`clear ${n} white_bed 0`, new RegExp(`Found (\\d+) matching.*${n}|No items were found on player ${n}`)))[1] ?? 0);
			const mochilas = await Promise.all(nomes.map(quantas)), lembra = nomes.map((n) => memorias.get(n)!.guardado<Pos | null>("cama"));
			const armadas = (await m.corpo.blocos([minha, dele])).map((b) => b.id);
			conferir(armadas.every((b, i) => b.endsWith("_bed") || lembra[i] === null), `levanta: no lugar das camas há ${armadas.join(" e ")}; nas mochilas ${mochilas.join(" e ")}; cada um lembra ${lembra.map((c) => (c ? `${c.x} ${c.z}` : "nenhuma")).join(" e ")}`);
			for (const c of contatos) for (const e of (await c.retrato()).entregas) await c.soltar(e.chave);
			continue;
		}
		conferir(h < 12_000 && deitaram.size === 2, `${cena}: ${h < 12_000 ? "a noite passou" : "a noite NÃO passou"} em ${s()} s; deitaram ${[...deitaram].map(([n, d]) => `${n} aos ${d} s`).join(" e ")}; creeper ${vivo ? "vivo" : "morto"}`);
		conferir(!saiuDaCama && !desfez, `${cena}: quem já estava na cama ${saiuDaCama || desfez ? "foi tirado dela" : "ficou nela"}`);
		if (cena === "diagonal" || cena === "parado") conferir(!vivo, `${cena}: o Golem matou o creeper`);
		if (cena === "insiste") conferir(insistiu > 0 && (deitaram.get("Golem") ?? 0) > insistiu, `insiste: o chefe mandou tentar de novo aos ${insistiu} s, e ele deitou aos ${deitaram.get("Golem")} s`);
		for (const c of contatos) for (const e of (await c.retrato()).entregas) await c.soltar(e.chave);
		await esperar(3_000);
	}
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
linha(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
