/**
 * Prova do cercado no jogo: traz bichos soltos pelo morro até o cercado da vila e diz onde cada um está a cada meio segundo.
 * O cercado é o da vila 210 (semente 2026), no mesmo lugar e com a porteira para oeste; a galinha de longe sai de onde saiu
 * a que nunca entrou, 37 blocos acima dele.
 *
 *   node ferramentas/prova-cercado.ts --vaga 345                          galinha, vaca, ovelha
 *   node ferramentas/prova-cercado.ts --vaga 345 --cenas galinha,ovos     só essas
 *   … --codigo run/ensaio/b0ac131                                         com o código de um retrato, para comparar
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "345" }, cenas: { type: "string", default: "galinha,vaca,ovelha" }, codigo: { type: "string", default: "." }, prazo: { type: "string", default: "600" } } });
const codigo = resolve(RAIZ, values.codigo), pacote = (f: string) => import(pathToFileURL(join(codigo, f)).href);
const { girar, projetoDoCampo } = await pacote("packages/construcao/src/index.ts") as typeof import("@golem/construcao");
const { Memoria, Quadro } = await pacote("packages/memoria/src/memoria.ts") as typeof import("@golem/memoria");
const { Elos } = await pacote("packages/habilidades/src/index.ts") as typeof import("@golem/habilidades");
const { Gerente } = await pacote("apps/golem/src/gerente.ts") as typeof import("../apps/golem/src/gerente.ts");
const { Jogo } = await pacote("packages/planejador/src/index.ts") as typeof import("@golem/planejador");

const vaga = Number(values.vaga), nomeDoCodigo = values.codigo === "." ? "agora" : values.codigo.replace(/.*[\\/]/, "");
const DIARIO = `cercado-${vaga}-${nomeDoCodigo}-${values.cenas.replaceAll(",", "-")}`;
const ORIGEM = { x: 35, y: 71, z: -217 }, PORTA = { x: 34, y: 72, z: -214 };
/** O morro de onde veio a galinha que não entrou, e um canto do plano. */
const LONGE = { x: 12, z: -35 }, PERTO = { x: 34, z: -184 };
const m = await MundoDeTeste.abrir({ vaga, semente: "2026", jogadores: [], donos: [], diario: DIARIO });
const comeco = Date.now(), linhas: string[] = [];
let falhas = 0;
const dizer = (t: string) => { m.anotar(t); console.log(t); };
const conferir = (nome: string, ok: boolean, detalhe = "") => { if (!ok) falhas++; dizer(`${ok ? "✔" : "✖"} ${nome}${detalhe ? `: ${detalhe}` : ""} (${((Date.now() - comeco) / 60_000).toFixed(1)} min)`); };
const no = (p: { x: number; z: number }, fazer: string) => `execute positioned ${p.x}.5 0 ${p.z}.5 positioned over motion_blocking_no_leaves run ${fazer}`;
const contar = async (...cs: string[]): Promise<number> => {
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0", ...cs.map((c) => `${c} run scoreboard players add conta prova 1`));
	await esperar(400);
	return Number((await m.perguntar("scoreboard players get conta prova", /conta has (-?\d+) \[/))[1]);
};
const dentroDe = (bicho: string) => `@e[type=${bicho},x=${ORIGEM.x + 1},y=${ORIGEM.y + 1},z=${ORIGEM.z + 1},dx=5,dy=2,dz=5]`;

/** `sumidos`: onde ele lembra de bicho que já não está lá. */
interface Cena { bicho: string; bichos: Record<string, { x: number; z: number }>; sumidos?: { x: number; z: number }[]; mochila: [string, number][]; baus?: [string, number][]; /** Um colega conduz o `perto` até o cercado, que ainda não tem um casal, e ele caça comida. */ caca?: true; /** Numa caverna fechada, com dois zumbis: a mais perto, e a que não se busca. */ gruta?: { x: number; y: number; z: number }; /** Longe demais para trazer: o certo é largar logo. */ larga?: true }
const CENAS: Record<string, Cena> = {
	galinha: { bicho: "chicken", bichos: { perto: PERTO, longe: LONGE }, mochila: [["wheat_seeds", 24]] },
	vaca: { bicho: "cow", bichos: { perto: PERTO, longe: LONGE }, mochila: [["wheat", 24]] },
	ovelha: { bicho: "sheep", bichos: { perto: PERTO, longe: LONGE }, mochila: [["wheat", 24]] },
	// Dois lugares vazios mais perto do cercado que as vacas de verdade.
	sumidas: { bicho: "cow", bichos: { uma: LONGE, outra: { x: LONGE.x + 3, z: LONGE.z } }, sumidos: [{ x: -40, z: -80 }, { x: 70, z: -60 }], mochila: [["wheat", 24]] },
	caca: { bicho: "chicken", bichos: { perto: { x: 24, z: -200 }, vizinha: { x: 20, z: -230 }, uma: { x: 34, z: -120 }, outra: { x: 38, z: -120 } }, mochila: [], caca: true },
	gruta: { bicho: "chicken", bichos: { uma: { x: 34, z: -120 }, outra: { x: 38, z: -120 } }, gruta: { x: 60, y: 38, z: -165 }, mochila: [["wheat_seeds", 24]] },
	distante: { bicho: "cow", bichos: { longe: { x: 35, z: 60 } }, mochila: [["wheat", 24]], larga: true },
	// Duas longe e uma dúzia de ovos: eles vêm primeiro.
	ovos: { bicho: "chicken", bichos: { longe: LONGE }, mochila: [["wheat_seeds", 24], ["egg", 3]], baus: [["egg", 16], ["egg", 16]] },
};

async function rodar(nome: string, c: Cena, jogo: InstanceType<typeof Jogo>): Promise<void> {
	dizer(`==== ${nome}, código ${nomeDoCodigo}`);
	const pasta = join(TESTE, `cercado-${vaga}`, `${Date.now()}`);
	mkdirSync(pasta, { recursive: true });
	const projeto = girar(projetoDoCampo({ campo: "cercado", bicho: c.bicho, tamanho: "pequena", madeira: "oak" }), 3), t = projeto.tamanho;
	const no3 = (p: Pos) => `${ORIGEM.x + p.x} ${ORIGEM.y + p.y} ${ORIGEM.z + p.z}`;
	m.comando(`kill @e[type=!player,type=!item_frame]`, "gamemode survival Golem", "clear Golem", "effect give Golem instant_health 1 5", `tp Golem ${PORTA.x - 8}.5 ${PORTA.y + 1} ${PORTA.z}.5`, "forceload remove all", `forceload add ${ORIGEM.x - 16} ${ORIGEM.z - 16} ${ORIGEM.x + 16} ${ORIGEM.z + 16}`, ...Object.values(c.bichos).map((p) => `forceload add ${p.x} ${p.z}`));
	await esperar(6_000);
	m.comando(`fill ${ORIGEM.x - 6} ${ORIGEM.y} ${ORIGEM.z - 3} ${ORIGEM.x + 10} ${ORIGEM.y} ${ORIGEM.z + 10} grass_block`, `fill ${ORIGEM.x - 6} ${ORIGEM.y + 1} ${ORIGEM.z - 3} ${ORIGEM.x + 10} ${ORIGEM.y + 7} ${ORIGEM.z + 10} air`, ...projeto.blocos.filter((b) => b.y > 0).map((b) => `setblock ${no3(b)} ${b.estado}`));
	// Fora da cerca, e pondo de novo, as cercas se ligam umas às outras.
	const bau = { x: ORIGEM.x - 5, y: ORIGEM.y + 1, z: ORIGEM.z + 9 };
	m.comando(`setblock ${bau.x} ${bau.y} ${bau.z} chest`, ...(c.baus ?? []).map(([i, n], k) => `item replace block ${bau.x} ${bau.y} ${bau.z} container.${k} with ${i} ${n}`));
	m.comando(...["iron_axe", "iron_pickaxe", "iron_shovel", "iron_sword", ...(c.caca ? ["furnace", "coal 8"] : ["cooked_beef 16"]), "cobblestone 32", ...c.mochila.map(([i, n]) => `${i} ${n}`)].map((x) => `give Golem ${x}`));
	for (const [quem, p] of Object.entries(c.bichos)) m.comando(no(p, `summon ${c.bicho} ~ ~ ~ {PersistenceRequired:1b,Tags:["alvo","${quem}"]${c.bicho === "sheep" ? ",Color:0b" : ""}}`));
	const g = c.gruta;
	if (g) {
		m.comando(`forceload add ${g.x - 8} ${g.z - 8} ${g.x + 8} ${g.z + 8}`);
		await esperar(3_000);
		m.comando(`fill ${g.x - 5} ${g.y - 1} ${g.z - 5} ${g.x + 5} ${g.y + 4} ${g.z + 5} stone`, `fill ${g.x - 4} ${g.y} ${g.z - 4} ${g.x + 4} ${g.y + 2} ${g.z + 4} air`, `summon ${c.bicho} ${g.x} ${g.y} ${g.z} {PersistenceRequired:1b,Tags:["alvo","presa"]}`,
			...[-3, 3].map((d) => `summon zombie ${g.x + d} ${g.y} ${g.z + 3} {PersistenceRequired:1b,Tags:["alvo"]}`));
	}
	await esperar(1_500);
	const onde = async (sel: string) => { const r = await m.perguntar(`data get entity ${sel} Pos`, /has the following entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]|No entity was found/); return r[1] ? { x: Number(r[1]), y: Number(r[2]), z: Number(r[3]) } : undefined; };
	const saida = new Map<string, Pos>();
	for (const quem of Object.keys(c.bichos)) { const p = await onde(`@e[tag=${quem},limit=1]`); if (p) saida.set(quem, p); }
	dizer(`soltos: ${[...saida].map(([q, p]) => `${q} em ${p.x.toFixed(0)} ${p.y.toFixed(0)} ${p.z.toFixed(0)}`).join("; ")}`);

	const memoria = new Memoria(":memory:"), quadro = new Quadro(join(pasta, "quadro.db"), "Golem"), diario: string[] = [];
	memoria.guardar("base", { x: PORTA.x - 8, y: PORTA.y, z: PORTA.z, dimensao: "overworld" });
	memoria.guardar("estoque da equipe", [bau]);
	memoria.guardar("meus", [`${bau.x},${bau.y},${bau.z}`]);
	if (c.baus) memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, origem: "visto", dados: { itens: Object.fromEntries(c.baus.map(([i]) => [i, c.baus!.filter(([k]) => k === i).reduce((s, [, n]) => s + n, 0)])) } });
	for (const p of saida.values()) memoria.lembrar({ tipo: "mob", chave: c.bicho, dimensao: "overworld", ...p });
	if (g) memoria.lembrar({ tipo: "mob", chave: c.bicho, dimensao: "overworld", ...g });
	for (const p of c.sumidos ?? []) memoria.lembrar({ tipo: "mob", chave: c.bicho, dimensao: "overworld", ...p, y: 75 });
	const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, elos: new Elos(quadro), donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (x) => { diario.push(x); m.anotar(x); } });
	const rodando = gerente.rodar();
	const vidaPerdida = await m.placar("Golem", "minecraft.custom:minecraft.damage_taken");
	const caixa = { dimensao: "overworld", min: ORIGEM, max: { x: ORIGEM.x + t.x - 1, y: ORIGEM.y + t.y - 1, z: ORIGEM.z + t.z - 1 } };
	const obra = { chave: `prova/${nome}`, nome: `cercado de ${nome}`, dimensao: "overworld", projeto, origem: ORIGEM, alicerce: [], chao: { x: ORIGEM.x, z: ORIGEM.z, largura: t.x, alturas: Array.from({ length: t.x * t.z }, () => ORIGEM.y) }, campo: "cercado", bicho: c.bicho };
	const desde = Date.now(), s = () => (Date.now() - desde) / 1000;
	const colega = c.caca ? new Quadro(join(pasta, "quadro.db"), "Golem2") : undefined;
	if (colega) {
		const [, ...n] = await m.perguntar("data get entity @e[tag=perto,limit=1] UUID", /\[I; (-?\d+), (-?\d+), (-?\d+), (-?\d+)\]/);
		const uuid = n.map((x) => (Number(x) >>> 0).toString(16).padStart(8, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
		for (const k of [`bicho:${uuid}`, `cria:${c.bicho}:overworld:${PORTA.x},${PORTA.z}`]) colega.pegar(k);
	}
	const renova = setInterval(() => colega?.renovar(), 5_000);
	const tarefa = c.caca ? { tipo: "juntar", texto: "juntar 2 comida", item: "comida", quantidade: 2, baus: [bau] } : undefined;
	gerente.equipe.receber({ tipo: "cuidar", texto: `cuidar: ${obra.nome}`, chave: "prova", obra, vila: { obras: [caixa], terras: [{ ...caixa, min: { ...caixa.min, y: -64 }, max: { ...caixa.max, y: 320 } }], baus: [bau] }, ...tarefa } as unknown as TarefaDeEquipe);
	let atraiu: number | undefined;
	const rastro: object[] = [], entrou: Record<string, number> = {}, saiu: Record<string, number> = {};
	const dentro = (p: Pos) => p.x > ORIGEM.x + 1 && p.x < ORIGEM.x + t.x - 1 && p.z > ORIGEM.z + 1 && p.z < ORIGEM.z + t.z - 1 && p.y > ORIGEM.y;
	let acabou = false;
	const olhar = (async () => {
		for (; !acabou; await esperar(300)) {
			const passo: Record<string, unknown> = { s: Number(s().toFixed(1)) };
			for (const quem of Object.keys(c.bichos)) {
				const p = await onde(`@e[tag=${quem},limit=1]`).catch(() => undefined);
				passo[quem] = p ? [p.x, p.y, p.z].map((v) => Number(v.toFixed(1))) : "não há";
				if (p && dentro(p)) entrou[quem] ??= Math.round(s());
				else if (entrou[quem] !== undefined) saiu[quem] ??= Math.round(s());
			}
			const e = await m.corpo.estado().catch(() => undefined);
			if (e) passo.golem = [e.x, e.y, e.z].map((v) => Number(v.toFixed(1)));
			if (atraiu === undefined && diario.some((l) => l.startsWith("atraindo"))) atraiu = Math.round(s());
			rastro.push(passo);
		}
	})();
	const entrega = async () => (await gerente.equipe.retrato()).entregas.find((x) => x.chave === "prova");
	await ate(Number(values.prazo), async () => (await entrega())?.estado !== "fazendo", 500);
	const e = await entrega(), levou = Math.round(s());
	await esperar(1_500);
	acabou = true;
	clearInterval(renova);
	colega?.fechar();
	const vivos = [];
	for (const quem of Object.keys(c.bichos)) if (await onde(`@e[tag=${quem},limit=1]`)) vivos.push(quem);
	await olhar;
	writeFileSync(join(TESTE, "diarios", `${DIARIO}-${nome}.jsonl`), rastro.map((r) => JSON.stringify(r)).join("\n"));
	const n = await contar(`execute as ${dentroDe(c.bicho)}`), fechada = await contar(`execute if block ${ORIGEM.x} ${ORIGEM.y + 1} ${ORIGEM.z + 3} oak_fence_gate[open=false]`) === 1;
	const queda = diario.flatMap((l) => [...l.matchAll(/queda de (\d+)/g)].map((x) => Number(x[1])));
	const medidas = { cena: nome, codigo: nomeDoCodigo, fim: e?.estado ?? "sumiu", motivo: e?.motivo, s: levou, vivos, "até o primeiro": atraiu, dentro: n, entrou, saiu, "zero no cercado": diario.filter((l) => new RegExp(`^0 ${c.bicho} no cercado`).test(l)).length, "vida perdida": (await m.placar("Golem", "minecraft.custom:minecraft.damage_taken") - vidaPerdida) / 10, quedas: queda, porteira: fechada ? "fechada" : "ABERTA", ovos: await m.quantos("Golem", "egg") };
	linhas.push(JSON.stringify(medidas));
	dizer(`MEDIDAS ${JSON.stringify(medidas)}`);
	if (c.caca) conferir(`${nome}: poupou a conduzida e a vizinha do cercado, e achou comida em outro lugar`, vivos.includes("perto") && vivos.includes("vizinha") && vivos.length < 4, `vivos: ${vivos.join(", ")}`);
	else if (c.larga) conferir(`${nome}: larga logo a que está longe demais, com o motivo para o chefe`, e?.estado === "falhou" && /ao alcance do cercado/.test(e.motivo ?? ""), `${e?.estado} em ${levou} s: ${e?.motivo}`);
	else conferir(`${nome}: um casal lá dentro`, e?.estado === "pronto" && n >= 2 && fechada, `${e?.estado} em ${levou} s, ${n} dentro`);
	gerente.equipe.soltar("prova");
	await gerente.encerrar();
	await rodando;
	memoria.fechar();
	quadro.fechar();
}

try {
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule keep_inventory true", "time set 1000", "effect give Golem saturation infinite 5 true");
	for (const nome of values.cenas.split(",")) await rodar(nome, CENAS[nome] ?? (() => { throw new Error(`não há a cena ${nome}`); })(), jogo);
} catch (e) {
	falhas++;
	dizer(`ERRO ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
console.log(linhas.join("\n"));
process.exit(falhas === 0 ? 0 : 1);
