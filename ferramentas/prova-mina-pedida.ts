/**
 * Prova da mina pedida em uma frase, num mundo normal: a casa, um turno cavando e, se der, um segundo com a mina aumentada.
 *
 *   node ferramentas/prova-mina-pedida.ts --vaga 7 --dado     material e ferramentas dados, sem monstros nem noite
 *   node ferramentas/prova-mina-pedida.ts --vaga 9            a de verdade: começa sem nada, com monstros
 *   ... --continuar --frases "trabalha na mina"         o mundo e a memória da última vez
 *
 * Quem confere é o servidor: os blocos da casa, o mundo gravado e o que há nos baús.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Obra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import type { Mina } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "../apps/golem/src/fila.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { minaNoMundo } from "./conferir-mina.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "7" }, semente: { type: "string", default: "77" }, dado: { type: "boolean", default: false }, horas: { type: "string", default: "4" }, continuar: { type: "boolean", default: false },
	frases: { type: "string", default: "faz uma mina aqui;trabalha na mina;aumenta a mina" },
} });
const vaga = Number(values.vaga);
const comeco = Date.now();
const minutos = () => ((Date.now() - comeco) / 60_000).toFixed(1);
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const ana: Dono = { nome: "Ana", uuid: uuidOffline("Ana") };
const pasta = join(TESTE, "mina", `pedida-${vaga}`);
await mkdir(pasta, { recursive: true });
const arquivo = join(pasta, "golem.db");
if (!values.continuar) for (const fim of ["", "-wal", "-shm"]) await rm(arquivo + fim, { force: true });
const m = await MundoDeTeste.abrir({ vaga, semente: values.semente, continuar: values.continuar, diario: `mina-pedida-${vaga}`, jogadores: ["Ana"], donos: ["Ana"] });
let ruins = 0;
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t} (${minutos()} min)`; m.anotar(l); console.log(l); };

try {
	await esperar(5_000);
	if (!values.continuar) m.comando("clear Golem");
	m.comando("execute at Golem positioned ~4 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
	if (values.dado && !values.continuar) {
		m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]");
		for (const i of ["stone_pickaxe 3", "iron_pickaxe", "iron_axe", "iron_shovel", "iron_sword", "cooked_beef 32", "torch 64", "oak_log 64", "oak_log 64", "birch_log 64", "spruce_log 64", "cobblestone 64", "cobblestone 64", "cobblestone 64", "dirt 64", "chest 4", "furnace 2", "coal 32"]) m.comando(`give Golem ${i}`);
	}
	await m.placar("Golem", "deathCount").catch(() => 0);
	await esperar(2_000);
	const memoria = new Memoria(arquivo);
	const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [ana], modo: "ajudante", registrar: (t) => m.anotar(t) });
	const falas: string[] = [];
	gerente.avisos((a) => { if (a.tipo === "fala") { m.anotar(`disse: ${a.texto}`); falas.push(a.texto); } });
	const rodando = gerente.rodar();
	const pedir = async (frase: string): Promise<string> => {
		const desde = falas.length;
		m.anotar(`Ana: ${frase}`);
		m.jogador("Ana").falar(`@golem ${frase}`);
		const fim = () => falas.slice(desde).find((f) => /pronto: |não consegui|desisti|não entend/.test(f));
		await ate(Number(values.horas) * 3600, () => fim() !== undefined, 500);
		return fim() ?? "não terminou no prazo";
	};
	const obra = (): Mina | undefined => (memoria.guardado<{ ids: number[] }>("obras")?.ids ?? [])
		.map((id) => ({ ...memoria.guardado<Obra>(`obra:${id}`)!, ...(memoria.guardado<Partial<Obra>>(`obra:${id}:desenho`) ?? {}) })).find((o) => o.pedido.campo === "mina");
	const conta = async () => Number((await m.perguntar("scoreboard players get conta prova", /conta has (-?\d+) \[/))[1]);
	const casaDePe = async (o: Mina) => {
		m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0", ...o.projeto!.blocos.map((b) => `execute if block ${o.origem!.x + b.x} ${o.origem!.y + b.y} ${o.origem!.z + b.z} ${b.estado} run scoreboard players add conta prova 1`));
		await esperar(1_500);
		return conta();
	};
	const nosBaus = async (o: Mina) => {
		const itens = new Map<string, number>();
		for (const b of o.projeto!.blocos.filter((b) => /^(chest|furnace)\b/.test(b.estado))) {
			const r = await m.perguntar(`data get block ${o.origem!.x + b.x} ${o.origem!.y + b.y} ${o.origem!.z + b.z} Items`, /block data: (.*)|Found no elements matching/).catch(() => undefined);
			for (const [, bloco] of (r?.[1] ?? "").matchAll(/\{([^{}]*)\}/g)) {
				const item = /id: "minecraft:(\w+)"/.exec(bloco!)?.[1];
				if (item) itens.set(item, (itens.get(item) ?? 0) + Number(/count: (\d+)/.exec(bloco!)?.[1] ?? 1));
			}
		}
		return itens;
	};
	const olho = setInterval(() => void m.corpo.estado().then((x) => { const a = obra()?.mina; m.anotar(`· em ${Math.floor(x.x)} ${Math.floor(x.y)} ${Math.floor(x.z)}, vida ${x.vida}, fome ${x.fome}; escada ${a?.escada.length ?? 0}, corredores ${a?.galerias.map((g) => `${g.letras.length}/${g.ate}`).join(" e ") ?? "-"}`); }).catch(() => {}), 20_000);
	let cavado = 0;
	for (const frase of values.frases.split(";")) {
		const antes = Date.now();
		const r = await pedir(frase);
		linha(/pronto: /.test(r), `"${frase}" em ${((Date.now() - antes) / 60_000).toFixed(1)} min: ${r}`);
		const o = obra();
		if (!o?.origem || !/pronto: /.test(r)) break;
		if (/^faz/.test(frase)) {
			const [ha, total] = [await casaDePe(o), o.projeto!.blocos.length];
			linha(ha >= total * 0.98, `casa da mina: ${ha} de ${total} blocos no lugar, em ${o.origem.x} ${o.origem.y} ${o.origem.z}`);
			linha(o.mina !== undefined, "o andamento da mina ficou guardado");
			continue;
		}
		const eu = await m.corpo.estado();
		linha(eu.y >= o.origem.y, `terminou o turno na casa: ${Math.floor(eu.x)} ${Math.floor(eu.y)} ${Math.floor(eu.z)}`);
		m.comando("save-all flush");
		await esperar(6_000);
		const x = minaNoMundo(abrirMundo(join(TESTE, `servidor${vaga}`, "world")), o as Required<Mina>);
		linha(x.abertas.length > cavado, `${x.abertas.length} células abertas até y ${x.fundo}, com ${x.tochas} tochas; escada de ${o.mina!.escada.length}, corredores ${o.mina!.galerias.map((g) => `${g.letras.length} de ${g.ate} em y ${g.y}`).join(", ")}`);
		cavado = x.abertas.length;
		linha(x.escuras.length === 0, `sem luz: ${x.escuras.length}`);
		linha(x.molhadas.length === 0, `com água ou lava: ${x.molhadas.length}`);
		if (x.escuras.length + x.molhadas.length > 0) console.log(`  as primeiras: ${[...x.escuras.slice(0, 4), ...x.molhadas.slice(0, 4)].map((p) => `${p.x} ${p.y} ${p.z}`).join(", ")}; a escada: ${JSON.stringify(o.mina)}`);
		const itens = await nosBaus(o);
		linha(itens.size > 0, `nos baús e na fornalha: ${[...itens].map(([item, n]) => `${n} ${item}`).join(", ") || "nada"}`);
		if (/aumenta/.test(frase)) linha(o.mina!.galerias.every((g) => g.ate >= 48), "os corredores ficaram com mais por cavar");
	}
	clearInterval(olho);
	linha(true, `mortes: ${await m.placar("Golem", "deathCount").catch(() => 0)}`);
	const o = obra();
	if (o?.origem) {
		const { x: X, z: Z } = o.projeto!.tamanho;
		const meio: Pos = { x: o.origem.x + X / 2, y: o.origem.y + 4, z: o.origem.z + Z / 2 };
		await gerente.encerrar();
		m.comando("time set noon", "gamemode spectator Golem", `tp Golem ${meio.x - 11} ${meio.y + 5} ${o.origem.z - 9} facing ${meio.x} ${meio.y} ${meio.z}`);
		await esperar(4_000);
		await writeFile(join(pasta, "fora.png"), await m.foto()).catch((e: unknown) => m.anotar(`sem foto: ${(e as Error).message}`));
	} else await gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	ruins++;
	console.log(`✖ ${(e as Error).stack}`);
	m.anotar(`✖ ${(e as Error).message}`);
} finally {
	await m.fechar();
}
if (values.dado) console.log("MATERIAL DADO: não vale como prova de sobrevivência.");
process.exit(ruins === 0 ? 0 : 1);
