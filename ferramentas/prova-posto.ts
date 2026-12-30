/**
 * Prova do posto (o "checkpoint" dos jogadores), no jogo de verdade, em sobrevivência e com monstros.
 *
 *   node ferramentas/prova-posto.ts --vaga 300 --semente 77 [--cenas troca,ataque,morte,ninguem,a-pe] [--longe 700]
 *
 * Casa com duas camas e baús prontos pelo console. Um Golem junta madeira numa floresta longe, com a mochila quase cheia; o outro
 * tira pedra perto de casa. Dali em diante ninguém mexe: quem está longe precisa chamar, ir em casa, guardar e voltar, e o outro
 * segurar o lugar e retomar a pedra. `ataque`: três zumbis do deserto caem em cima de quem segura o lugar. `morte`: ele morre lá.
 * `comida`: a mochila está leve, e o que falta é comida. `noite`: anoitece com muito por fazer, e um passa a noite na cama.
 * `ninguem`: o de casa está parado por um dono. `a-pe`: a mesma volta andando, para comparar.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CorpoMcpFabric, Ponte, type Pos } from "@golem/corpo";
import { ContextoVivo, Elos, irPara } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "300" }, semente: { type: "string", default: "77" }, longe: { type: "string", default: "700" }, cenas: { type: "string", default: "troca,ataque,morte,ninguem,a-pe" } } });
const A = "Golem", B = "Golem2", nomes = [A, B], ana = { nome: "Ana", uuid: uuidOffline("Ana") };
const pasta = join(TESTE, `posto${values.vaga}`);
await rm(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: nomes, semente: values.semente, jogadores: [], donos: [], diario: `posto-${values.vaga}` });
const linha = (t: string) => { console.log(t); m.anotar(t); };
let falhas = 0;
const conferir = (oque: string, ok: boolean, detalhe: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${oque}: ${detalhe}`); };
const levar = (n: string, x: number, z: number) => m.comando(`execute positioned ${x} ~ ${z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~1 ~`);
const noPlano = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.z - b.z);

/** Vinte e quatro pilhas que ninguém acha juntando madeira ou pedra: é por elas que se confere se algo se perdeu. */
const TRALHA = ["flint", "clay_ball", "bone", "string", "feather", "leather", "gunpowder", "brick", "paper", "sugar", "ink_sac", "slime_ball"];
interface Vivo { g: Gerente; memoria: Memoria; ditos: { quando: number; texto: string }[]; quadro: Quadro }

try {
	await esperar(4_000);
	m.comando("gamerule keep_inventory true", "gamerule players_sleeping_percentage 100", "difficulty normal", "weather clear", "time set 1000");
	const p = await m.posicao(A), casa = { x: Math.floor(p.x), z: Math.floor(p.z), y: 0 };
	// Um pátio plano no nível do chão, com as camas e os baús debaixo de um telhado.
	const alto = Math.floor(p.y);
	casa.y = alto;
	const { x, y, z } = casa;
	m.comando(`fill ${x - 8} ${y} ${z - 6} ${x + 8} ${y + 8} ${z + 6} air`, `fill ${x - 8} ${y - 1} ${z - 6} ${x + 8} ${y - 1} ${z + 6} stone`, `fill ${x - 6} ${y + 4} ${z - 4} ${x + 6} ${y + 4} ${z} oak_planks`,
		...[-6, 6].flatMap((dx) => [-4, 0].map((dz) => `fill ${x + dx} ${y} ${z + dz} ${x + dx} ${y + 3} ${z + dz} oak_log`)), `setblock ${x} ${y} ${z - 1} torch`, `fill ${x + 30} ${y - 4} ${z - 6} ${x + 42} ${y + 3} ${z + 6} stone`);
	const baus: Pos[] = [-5, -3, -1, 1, 3, 5].map((dx) => ({ x: x + dx, y, z: z - 3 }));
	const camas = new Map(nomes.map((n, i): [string, Pos] => [n, { x: x - 2 + i * 4, y, z: z + 3 }]));
	for (const c of camas.values()) m.comando(`setblock ${c.x} ${c.y} ${c.z} white_bed[facing=north,part=foot]`, `setblock ${c.x} ${c.y} ${c.z - 1} white_bed[facing=north,part=head]`);
	const [, fx, fz] = (await m.perguntar(`execute positioned ${x + Number(values.longe)} 70 ${z} run locate biome minecraft:forest`, /minecraft:forest.*? is at \[(-?\d+), [^,]+, (-?\d+)\]|Could not find/)) as unknown as [string, string, string];
	const mata = { x: Number(fx), y: 0, z: Number(fz) };
	linha(`casa em ${x} ${y} ${z}; floresta em ${mata.x} ${mata.z}, a ${Math.round(noPlano(mata, casa))} blocos`);
	if (!(noPlano(mata, casa) > 300)) throw new Error("a floresta está perto demais: troque a semente ou --longe");
	m.comando(`forceload add ${mata.x - 40} ${mata.z - 40} ${mata.x + 40} ${mata.z + 40}`, `forceload add ${x - 16} ${z - 16} ${x + 16} ${z + 16}`);
	await esperar(6_000);

	const pontes = new Map<string, Ponte>();
	for (const n of nomes) pontes.set(n, await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json")));
	/** O que há nos baús, lido do servidor. */
	const nosBaus = async (): Promise<Map<string, number>> => {
		const soma = new Map<string, number>();
		for (const b of baus) {
			const [tudo] = await m.perguntar(`data get block ${b.x} ${b.y} ${b.z} Items`, new RegExp(`${b.x}, ${b.y}, ${b.z} has the following block data: .*|Found no elements matching Items`));
			for (const i of tudo.matchAll(/\{[^{}]*?(?:count: (\d+)[^{}]*?id: "minecraft:(\w+)"|id: "minecraft:(\w+)"[^{}]*?count: (\d+))/g)) { const q = (i[2] ?? i[3])!; soma.set(q, (soma.get(q) ?? 0) + Number(i[1] ?? i[4])); }
		}
		return soma;
	};

	/** Os dois com o serviço na mão, um longe e pesado, o outro perto de casa. */
	const montar = async (cena: string): Promise<Map<string, Vivo>> => {
		m.comando("time set 1000", "weather clear", "kill @e[type=item]", "kill @e[type=husk]", ...baus.flatMap((b) => [`setblock ${b.x} ${b.y} ${b.z} air`, `setblock ${b.x} ${b.y} ${b.z} chest`]),
			`item replace block ${baus[0]!.x} ${y} ${baus[0]!.z} container.0 with iron_pickaxe`, `item replace block ${baus[0]!.x} ${y} ${baus[0]!.z} container.1 with torch 32`, `item replace block ${baus[0]!.x} ${y} ${baus[0]!.z} container.2 with cooked_beef 20`);
		const vivos = new Map<string, Vivo>();
		for (const [i, n] of nomes.entries()) {
			const cama = camas.get(n)!, memoria = new Memoria(":memory:"), quadro = new Quadro(join(pasta, `${cena}.db`), n), ditos: Vivo["ditos"] = [];
			memoria.guardar("cama", cama);
			memoria.guardar("estoque da equipe", baus);
			memoria.guardar("meus", baus.map((b) => `${b.x},${b.y},${b.z}`));
			for (const b of baus) memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...b, dados: { itens: b === baus[0] ? { iron_pickaxe: 1, torch: 32, cooked_beef: 20 } : {} } });
			m.comando(`spawnpoint ${n} ${cama.x + 1} ${cama.y} ${cama.z}`, `clear ${n}`, `effect give ${n} instant_health 1 5`, `effect give ${n} saturation 1 10`, `tp ${n} ${x + i * 2} ${y} ${z + 1}`,
				...["stone_pickaxe", "stone_axe", "stone_sword", "cooked_beef 8", "cobblestone 32"].map((i) => `give ${n} ${i}`));
			const g = new Gerente({ corpo: new CorpoMcpFabric(pontes.get(n)!), memoria, jogo, donos: [ana], modo: "ajudante", nome: n, elos: new Elos(quadro), registrar: (t) => { ditos.push({ quando: Date.now(), texto: t }); m.anotar(`[${n}] ${t}`); } });
			vivos.set(n, { g, memoria, ditos, quadro });
		}
		await esperar(2_000);
		for (const [n, v] of vivos) {
			v.g.rodar().catch((x: unknown) => linha(`✖ ${n} parou: ${(x as Error).message}`));
			v.g.equipe.receber({ chave: `${cena}-${n}`, tipo: "juntar", texto: n === A ? "juntar madeira" : "juntar pedra", item: n === A ? "oak_log" : "cobblestone", quantidade: n === A ? 160 : 400, baus });
		}
		// A tarefa começa em casa, como as que o chefe entrega; o que se mede é o meio dela, já na floresta.
		await ate(20, () => /madeira/.test(vivos.get(A)!.g.atividade) && /pedra/.test(vivos.get(B)!.g.atividade), 100);
		await esperar(1_500);
		if (cena !== "comida" && cena !== "noite") m.comando(...TRALHA.flatMap((i) => [`give ${A} ${i} 64`, `give ${A} ${i} 64`]), `give ${A} oak_log 40`);
		levar(A, mata.x, mata.z);
		if (cena === "comida") m.comando(`clear ${A} cooked_beef`, `effect give ${A} hunger 8 255`);
		// Dois minutos antes de escurecer.
		if (cena === "noite") m.comando("time set 10300");
		// Só depois de ele se ver lá: senão mira de novo a árvore perto de casa.
		await ate(10, async () => noPlano(await vivos.get(A)!.g.ctx.corpo.estado(), mata) < 60, 50);
		vivos.get(A)!.g.ctx.interromper("a cena começa na floresta");
		return vivos;
	};
	const desmontar = async (vivos: Map<string, Vivo>) => { for (const v of vivos.values()) v.g.encerrar(); await esperar(4_000); for (const v of vivos.values()) { v.quadro.fechar(); } };
	const quando = (v: Vivo, r: RegExp) => v.ditos.find((d) => r.test(d.texto));
	const nada = async (v: Vivo) => [...v.quadro.alheias().keys()].filter((k) => k.startsWith("posto:"));
	const passos = async (v: Vivo) => (await v.g.equipe.retrato()).entregas[0]?.passos ?? -1;
	const tralhaDe = async () => {
		const bau = await nosBaus(), linhas: string[] = [];
		let soma = 0, noBau = 0;
		for (const i of TRALHA) {
			const na = await m.quantos(A, i);
			soma += na + (bau.get(i) ?? 0);
			noBau += bau.get(i) ?? 0;
			// A mais, é do que ele caçou por ali.
			if (na + (bau.get(i) ?? 0) < 128) linhas.push(`${i} ${na}+${bau.get(i) ?? 0}`);
		}
		return { soma, noBau, linhas, bau };
	};

	const cenas = values.cenas.split(",");
	for (const cena of cenas.filter((c) => c !== "a-pe")) {
		linha(`--- ${cena}`);
		const vivos = await montar(cena), a = vivos.get(A)!, b = vivos.get(B)!;
		if (cena === "ninguem") await b.g.pedir(ana, "para");
		const chamou = await ate(60, () => quando(a, /chamo um colega|não há colega lá/) !== undefined, 100);
		const t0 = quando(a, /chamo um colega/)?.quando ?? Date.now(), s = (t = Date.now()) => `${((t - t0) / 1000).toFixed(1)} s`;
		conferir(`${cena}: percebe sozinho e chama`, chamou, quando(a, /chamo um colega/)?.texto ?? "não chamou");
		if (cena === "ninguem") {
			await ate(15, () => quando(a, /ninguém livre/) !== undefined, 100);
			const desistiu = quando(a, /ninguém livre/), madeira = await m.quantos(A, "oak_log"), p0 = await passos(a);
			conferir("ninguem: desiste em segundos", desistiu !== undefined, desistiu ? `${s(desistiu.quando)} depois` : "não");
			await ate(90, async () => await m.quantos(A, "oak_log") > madeira || await passos(a) > p0, 1_000);
			const depois = await m.quantos(A, "oak_log");
			conferir("ninguem: segue o serviço", depois > madeira && noPlano(await m.posicao(A), casa) > 300, `madeira ${madeira} → ${depois}, a ${Math.round(noPlano(await m.posicao(A), casa))} blocos de casa, ${s()}`);
			conferir("ninguem: nada reservado", (await nada(b)).length + (await nada(a)).length === 0, "quadro limpo");
			await desmontar(vivos);
			continue;
		}
		const deOnde = noPlano(await m.posicao(A), casa);
		conferir(`${cena}: estava longe quando chamou`, deOnde > 300, `${Math.round(deOnde)} blocos de casa`);
		const saiu = await ate(60, () => quando(a, /segura o meu lugar.*\/kill/) !== undefined, 50);
		const longeAoMorrer = Number(/a (\d+) blocos da cama/.exec(quando(a, /segura o meu lugar.*\/kill/)?.texto ?? "")?.[1] ?? 0);
		conferir(`${cena}: o colega vem, e só então ele vai`, saiu && longeAoMorrer > 300, `/kill a ${longeAoMorrer} blocos da cama; ${quando(a, /está a .* de mim/)?.texto ?? "não veio"}`);
		if (cena === "ataque" || cena === "morte") {
			const q = await m.posicao(B);
			if (cena === "ataque") m.comando(...[[5, 0], [-5, 1], [0, 5]].map(([dx, dz]) => `execute positioned ${q.x + dx!} ${q.y} ${q.z + dz!} positioned over motion_blocking_no_leaves run summon husk ~ ~ ~ {PersistenceRequired:1b}`));
			else m.comando(`damage ${B} 100 generic`);
			linha(`  ${cena === "ataque" ? "três zumbis do deserto em volta de" : "morre"} ${B}, ${s()}`);
		}
		const acabou = await ate(cena === "noite" ? 900 : 240, () => quando(a, /de volta ao serviço em|largou o lugar|não consegui voltar|sigo sem isso|o serviço de lá acabou/) !== undefined, 50);
		const fim = quando(a, /de volta ao serviço em|largou o lugar|não consegui voltar|sigo sem isso|o serviço de lá acabou/);
		const voltou = /de volta ao serviço/.test(fim?.texto ?? "");
		if (voltou) conferir(`${cena}: de volta ao serviço`, noPlano(await m.posicao(A), mata) < 80, `${s(fim!.quando)} desde o chamado (${s(quando(a, /segura o meu lugar.*\/kill/)!.quando)} até o /kill); ${fim!.texto}`);
		else conferir(`${cena}: ${cena === "troca" ? "de volta ao serviço" : "percebe que o colega se foi e segue"}`, acabou && cena !== "troca", fim?.texto ?? "nada em 4 minutos");
		// O colega retoma a pedra.
		if (/fica mais um pouco/.test(fim?.texto ?? "")) {
			const foi = await ate(210, () => quando(a, /levou \d+ para casa|voltou para casa|já se foi/) !== undefined, 500);
			conferir(`${cena}: ajuda por um tempo e vai embora`, foi, `${quando(a, /levou \d+ para casa|voltou para casa|já se foi/)?.texto ?? "não foi"}; ${s()}`);
		}
		const pedra = await m.quantos(B, "cobblestone");
		await ate(120, async () => (await b.g.equipe.retrato()).posto === undefined && await m.quantos(B, "cobblestone") > pedra, 1_000);
		const rb = await b.g.equipe.retrato(), pb = await m.posicao(B);
		conferir(`${cena}: ${B} retoma a tarefa que tinha`, rb.posto === undefined && rb.entregas[0]?.chave === `${cena}-${B}` && rb.entregas[0].estado !== "falhou" && await m.quantos(B, "cobblestone") > pedra && noPlano(pb, casa) < 200, `${rb.atividade}; pedra ${pedra} → ${await m.quantos(B, "cobblestone")}; a ${Math.round(noPlano(pb, casa))} blocos de casa, ${s()}`);
		await ate(20, async () => (await nada(b)).length + (await nada(a)).length === 0, 500);
		const { soma, noBau, linhas, bau } = await tralhaDe();
		if (cena === "comida") conferir("comida: trouxe comida de casa", await m.quantos(A, "cooked_beef") > 0 || (await a.g.ctx.corpo.estado()).fome > 12, `${await m.quantos(A, "cooked_beef")} bifes, fome ${(await a.g.ctx.corpo.estado()).fome}`);
		if (cena === "noite" || cena === "comida") linha(`  nos baús: ${bau.get("oak_log") ?? 0} toras`);
		else conferir(`${cena}: nada se perdeu`, linhas.length === 0, `${soma} de ${TRALHA.length * 128}; ${noBau} nos baús, com ${bau.get("oak_log") ?? 0} toras${linhas.length ? `; diferenças: ${linhas.join(", ")}` : ""}`);
		conferir(`${cena}: nada reservado no fim`, (await nada(b)).length + (await nada(a)).length === 0, [...await nada(a), ...await nada(b)].join() || "quadro limpo");
		const madeira = await m.quantos(A, "oak_log");
		const rendeu = await ate(90, async () => await m.quantos(A, "oak_log") > madeira, 1_000);
		conferir(`${cena}: ${A} segue juntando`, rendeu, `madeira ${madeira} → ${await m.quantos(A, "oak_log")}; ${a.g.atividade}; tarefa ${(await a.g.equipe.retrato()).entregas[0]?.estado}`);
		await desmontar(vivos);
	}
	if (cenas.includes("a-pe")) {
		linha("--- a pé");
		m.comando("time set 1000", `effect give ${A} instant_health 1 5`, `effect give ${A} saturation 1 10`);
		levar(A, mata.x, mata.z);
		await esperar(5_000);
		const ctx = new ContextoVivo({ corpo: new CorpoMcpFabric(pontes.get(A)!), memoria: new Memoria(":memory:"), jogo, registrar: (t) => m.anotar(`[a pé] ${t}`), comandos: { kill: false, tp: false } });
		await ctx.corpo.ouvir();
		const de = await ctx.corpo.estado(), t = Date.now(), erro = await irPara(ctx, { x, y, z: z + 1 }, { alcance: 6, prazo: 480 }).then(() => undefined, (e: Error) => e.message);
		const d = Math.round((Date.now() - t) / 1000);
		linha(`a pé, só a volta para casa: ${d} s para ${Math.round(noPlano(de, casa) - noPlano(await ctx.corpo.estado(), casa))} de ${Math.round(noPlano(de, casa))} blocos${erro ? ` (${erro})` : ""}; ida e volta, uns ${d * 2} s`);
	}
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
linha(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
