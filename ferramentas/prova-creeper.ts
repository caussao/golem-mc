/**
 * Prova do creeper no caminho, no jogo de verdade: sem armadura, de um ponto a outro de uma mata e de volta, com um creeper na rota.
 *
 *   node ferramentas/prova-creeper.ts --vaga 7 [--semente 777 --em 403,28] [--vezes 2] [--rotas 3 --desde 2] [--mao stone_sword,nada] [--casos frente,lado,destino,atras,dois,noite]
 *
 * Com `--reflexos antigo.ts`, cada caso roda duas vezes seguidas, com os reflexos daquele arquivo e com os de agora: é o antes e o depois no mesmo chão.
 * Primeiro mede a viagem sem ninguém. Depois, em cada rota, põe o creeper em cada lugar e conta mortes, vida perdida e tempo a mais.
 * "noite" é outra coisa: escureceu, ele quer se enterrar, e há um creeper a dez blocos. Vale se ele acabar fechado e vivo.
 * O diário traz os dois a cada 250 ms: é por ele que se vê como o Golem morreu.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import { ContextoVivo, Falha, Interrompida, irPara, Morreu, noPlano, Reflexos, texto } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "7" }, semente: { type: "string", default: "777" }, em: { type: "string", default: "403,28" }, vezes: { type: "string", default: "2" }, rotas: { type: "string", default: "3" }, desde: { type: "string", default: "1" },
	mao: { type: "string", default: "stone_sword,nada" }, casos: { type: "string", default: "frente,lado,destino,atras" }, nome: { type: "string", default: "creeper" },
	reflexos: { type: "string", default: "" },
} });
const LONGE = 40;
const PARAR = join(TESTE, "diarios", `parar-${values.vaga}`);
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: `${values.nome}-${values.vaga}`, jogadores: [], donos: [] });
const dizer = (t: string) => { m.anotar(t); console.log(t); };
const mediana = (ns: readonly number[]) => ns.toSorted((a, b) => a - b)[Math.floor(ns.length / 2)] ?? 0;
interface Vez { caso: string; versao: string; mao: string; morreu: boolean; perdeu: number; amais: number; matou: boolean; explodiu: boolean; chegou: boolean }
const vezes: Vez[] = [];
try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	// Sem estrago no terreno: a explosão de uma vez mudaria o caminho da seguinte. No corpo dele ela dói igual.
	m.comando("weather clear", "difficulty normal", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule mob_griefing false",
		"gamerule keep_inventory true", "gamerule immediate_respawn true", "kill @e[type=!player]");
	await esperar(3_000);
	const chao = async (x: number, z: number): Promise<Pos> => {
		m.comando("kill @e[tag=sonda]", `execute positioned ${x}.5 0 ${z}.5 positioned over motion_blocking_no_leaves run summon marker ~ ~ ~ {Tags:["sonda"]}`);
		const r = await m.perguntar("data get entity @e[tag=sonda,limit=1] Pos", /entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/);
		return { x: Number(r[1]), y: Number(r[2]), z: Number(r[3]) };
	};
	const [mx, mz] = values.em.split(",").map(Number) as [number, number];
	m.comando(`forceload add ${mx - 48} ${mz - 48} ${mx + 48} ${mz + 48}`, "effect give Golem slow_falling 20", `tp Golem ${mx}.5 200 ${mz}.5`);
	await esperar(9_000);

	const versoes = new Map([["agora", Reflexos]]);
	if (values.reflexos) versoes.set("antes", ((await import(pathToFileURL(resolve(values.reflexos)).href)) as { Reflexos: typeof Reflexos }).Reflexos);
	let ctx!: ContextoVivo;
	const novo = (versao = "agora", noite = false) => {
		ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => { m.anotar(`  ${t}`); if (noite && t.startsWith("fechado em")) ctx.interromper("já se fechou"); } });
		ctx.usarReflexo(new (versoes.get(versao)!)(ctx, noite ? { noiteNaTerra: () => true } : {}).agir);
	};
	const preparar = async (onde: Pos, mao: string, versao?: string, noite = false) => {
		await corpo.renascer().catch(() => undefined);
		m.comando(`time set ${noite ? "midnight" : "day"}`, "kill @e[type=!player]", "clear Golem", "effect clear Golem", `tp Golem ${onde.x} ${onde.y} ${onde.z}`, "effect give Golem instant_health 1 10", "effect give Golem saturation 1 20", "give Golem cobblestone 32", ...(mao === "nada" ? [] : [`give Golem ${mao}`]), ...(noite && mao !== "nada" ? ["give Golem stone_pickaxe"] : []));
		await esperar(2_500);
		novo(versao, noite);
	};
	/** Vive até se fechar no chão. O trabalho lá embaixo não acaba antes do sol. */
	const anoitecer = async (): Promise<string> => {
		try {
			for (const fim = Date.now() + 60_000; Date.now() < fim;) await ctx.respirar(100);
			return "não se fechou em um minuto";
		} catch (x) {
			if (x instanceof Interrompida) return "";
			throw x;
		}
	};
	/** O serviço: vai, passa uns segundos lá, como quem abre um baú, e volta. */
	const servico = async (a: Pos, b: Pos): Promise<string> => {
		for (const p of [b, a]) {
			await irPara(ctx, p, { alcance: 2, prazo: 90 });
			for (let i = 0; i < 20; i++) await ctx.respirar(100);
		}
		return "";
	};

	let buracos = 0;
	const a = await chao(mx, mz), rotas: { b: Pos; s: number }[] = [];
	for (let i = 0; i < 8 && rotas.length < Number(values.rotas); i++) {
		const g = (i * 3 % 8) * Math.PI / 4, b = await chao(Math.round(mx + Math.cos(g) * LONGE), Math.round(mz + Math.sin(g) * LONGE));
		await preparar(a, "nada");
		let molhado = 0;
		for (let d = 0; d <= LONGE; d += 4) {
			const p = await chao(Math.round(a.x + Math.cos(g) * d - 0.5), Math.round(a.z + Math.sin(g) * d - 0.5));
			if ((await corpo.blocos([{ ...p, y: p.y - 1 }]))[0]?.id === "water") molhado++;
		}
		const t = Date.now(), ruim = Math.abs(b.y - a.y) > 14 ? "alto demais" : molhado > 0 ? "tem água" : await servico(a, b).catch((x: unknown) => { if (x instanceof Falha || x instanceof Morreu) return (x as Error).message; throw x; });
		const s = (Date.now() - t) / 1000;
		dizer(`rota ${texto(a)} → ${texto(b)}: ${ruim || `${s.toFixed(1)} s`}`);
		if (!ruim && s < 50) rotas.push({ b, s });
	}

	for (let vez = 0; vez < Number(values.vezes); vez++) for (const [r, { b, s }] of rotas.entries()) for (const mao of values.mao.split(",")) for (const caso of values.casos.split(",")) for (const versao of versoes.keys()) {
		if (r + 1 < Number(values.desde)) continue;
		// Para parar no meio e fechar o jogo direito: crie este arquivo.
		if (existsSync(PARAR)) break;
		const noite = caso === "noite", rumo = Math.atan2(b.z - a.z, b.x - a.x);
		// Cada buraco num chão ainda inteiro, fora das rotas.
		const daqui = noite ? await chao(Math.round(a.x + Math.cos(rumo + 0.5) * (14 + 6 * buracos)), Math.round(a.z + Math.sin(rumo + 0.5) * (14 + 6 * buracos++))) : a;
		await preparar(daqui, mao, versao, noite);
		const por = async (frente: number, lado: number) => {
			const p = await chao(Math.round(daqui.x + Math.cos(rumo) * frente - Math.sin(rumo) * lado - 0.5), Math.round(daqui.z + Math.sin(rumo) * frente + Math.cos(rumo) * lado - 0.5));
			m.comando(`summon creeper ${p.x} ${p.y} ${p.z} {PersistenceRequired:1b,Tags:["provado"]}`);
		};
		const lado = (vez + r) % 2 === 0 ? 1 : -1;
		dizer(`--- vez ${vez + 1}, rota ${r + 1}, ${mao}, ${caso}, ${versao}`);
		if (caso === "frente" || caso === "dois") await por(20, 0);
		if (caso === "lado") await por(18, 7 * lado);
		if (caso === "destino" || caso === "dois") await por(LONGE - 3, 6 * lado);
		if (noite) await por(-7, 7 * lado);
		await esperar(400);
		const mortos = () => m.placar("Golem", "minecraft.killed:minecraft.creeper"), antes = await mortos(), t = Date.now();
		let vida = 20, perdeu = 0, vistos = 0, menor = Infinity;
		const olho = setInterval(() => void Promise.all([corpo.estado(), corpo.entidades(32, ["hostile"]), corpo.navegacao()]).then(([e, deles, n]) => {
			if (e.vida < vida) perdeu += vida - e.vida;
			vida = e.vida;
			const c = deles.filter((x) => x.tipo === "creeper");
			vistos = Math.max(vistos, c.length);
			if (c[0]) menor = Math.min(menor, c[0].distancia);
			m.anotar(`    · ${((Date.now() - t) / 1000).toFixed(2)} vida ${e.vida.toFixed(0)} em ${e.x.toFixed(1)} ${e.y.toFixed(1)} ${e.z.toFixed(1)}${e.noChao ? "" : " no ar"} ${n.ativa ? n.movimento : "-"}; ${c.map((x) => `creeper ${x.distancia.toFixed(1)} em ${x.x.toFixed(1)} ${x.y.toFixed(1)} ${x.z.toFixed(1)} (${x.vida})`).join(", ")}`);
		}).catch(() => {}), 250);
		// Quem vem de trás aparece com ele já andando.
		if (caso === "atras") setTimeout(() => m.comando(`execute at Golem positioned ~${(-Math.cos(rumo) * 9).toFixed(1)} ~ ~${(-Math.sin(rumo) * 9).toFixed(1)} positioned over motion_blocking_no_leaves run summon creeper ~ ~ ~ {PersistenceRequired:1b,Tags:["provado"]}`), 2_500);
		const fim = await Promise.race([(noite ? anoitecer() : servico(a, b)).catch((x: unknown) => { if (x instanceof Falha || x instanceof Morreu) return (x as Error).message; throw x; }), esperar(120_000, "passou de dois minutos")]);
		if (fim.startsWith("passou")) { ctx.interromper("fim da vez"); await esperar(1_500); }
		clearInterval(olho);
		await esperar(300);
		// Às vezes ele já renasceu quando se confere: vale também o que a viagem disse.
		const morreu = vida <= 0 || /morri/i.test(fim) || (await corpo.estado()).vida <= 0;
		if (morreu) perdeu = Math.max(perdeu, 20);
		const restam = Number((await m.perguntar("execute if entity @e[tag=provado]", /count: (\d+)|Test failed/i))[1] ?? 0), matou = await mortos() - antes, explodiu = vistos - matou - restam > 0;
		const x: Vez = { caso, versao, mao, morreu, perdeu, amais: (Date.now() - t - 300) / 1000 - (noite ? 0 : s), explodiu, matou: matou > 0, chegou: fim === "" };
		vezes.push(x);
		dizer(`${morreu ? "✖ morreu" : fim ? "✖ não terminou" : "✔ vivo"}, perdeu ${perdeu.toFixed(0)}, ${x.amais.toFixed(0)} s a mais, menor distância ${menor.toFixed(1)}, ${x.matou ? "creeper morto" : explodiu ? "creeper explodiu" : "creeper ficou"}${fim ? `; ${fim}` : ""}`);
	}
	const resumo = (nome: string, v: readonly Vez[]) => v.length > 0 && dizer(`${nome}: ${v.length} vezes, ${v.filter((x) => x.morreu).length} mortes, ${v.filter((x) => x.explodiu).length} explosões, ${v.filter((x) => x.matou).length} creepers mortos, ${v.filter((x) => !x.chegou && !x.morreu).length} sem terminar; vida perdida em média ${(v.reduce((s, x) => s + x.perdeu, 0) / v.length).toFixed(1)}; tempo a mais dos vivos: mediana ${mediana(v.filter((x) => !x.morreu).map((x) => x.amais)).toFixed(0)} s, pior ${Math.max(0, ...v.filter((x) => !x.morreu).map((x) => x.amais)).toFixed(0)} s`);
	for (const versao of versoes.keys()) {
		const v = vezes.filter((x) => x.versao === versao);
		for (const caso of values.casos.split(",")) resumo(`${versao}, ${caso}`, v.filter((x) => x.caso === caso));
		for (const mao of values.mao.split(",")) resumo(`TOTAL ${versao}, ${mao}`, v.filter((x) => x.mao === mao));
		resumo(`TOTAL ${versao}`, v);
	}
} catch (x) {
	dizer(`✖ ${(x as Error).stack}`);
	process.exitCode = 1;
} finally {
	await m.fechar();
}
process.exit();
