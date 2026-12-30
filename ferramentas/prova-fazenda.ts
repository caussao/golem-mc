/**
 * Prova da fase 4: plantação e cercado, pedidos em uma frase, num mundo normal de sobrevivência.
 *
 *   node ferramentas/prova-fazenda.ts --vaga 1 --dado          rápida: material dado e plantas crescendo depressa
 *   node ferramentas/prova-fazenda.ts --vaga 1 --dias 10       a de verdade: sem nada, com monstros, por 10 dias do jogo
 *
 * A de verdade pede a plantação e depois o deixa no modo autônomo: ele precisa mantê-la sozinho e ter
 * comida sobrando no fim. Com `--continuar`, segue de onde a última parou. `--so` faz só uma parte da rápida:
 * `plantacao`, `cercado`, `bosque` ou `armazem`.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { bausDoProjeto, deslocarBau, type Obra } from "@golem/construcao";
import { type Campo, lavouraDe, pesDoBosque, pontosDeComida, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "../apps/golem/src/fila.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "1" }, semente: { type: "string", default: "77" }, dado: { type: "boolean", default: false }, so: { type: "string", default: "plantacao,cercado" },
	dias: { type: "string", default: "10" }, bicho: { type: "string", default: "vacas" }, continuar: { type: "boolean", default: false }, tamanho: { type: "string", default: "" },
} });
const partes = values.so.split(",");
const comeco = Date.now();
const minutos = () => ((Date.now() - comeco) / 60_000).toFixed(1);
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const ana: Dono = { nome: "Ana", uuid: uuidOffline("Ana") };
const diario = values.dado ? `fazenda-${values.vaga}` : "fazenda";
const pastaDela = join(TESTE, "fazenda");
await mkdir(pastaDela, { recursive: true });
/** A memória do Golem e os minutos já passados, para poder continuar. */
const [arquivoDaMemoria, arquivoDoTempo] = [join(pastaDela, "golem.db"), join(pastaDela, "tempo.json")];
const jaPassou = values.continuar ? (JSON.parse(await readFile(arquivoDoTempo, "utf8")) as { minutos: number }).minutos : 0;
if (!values.continuar && !values.dado) for (const fim of ["", "-wal", "-shm"]) await rm(arquivoDaMemoria + fim, { force: true });
const m = await MundoDeTeste.abrir({ continuar: values.continuar, vaga: Number(values.vaga), semente: values.semente, diario, jogadores: ["Ana"], donos: ["Ana"] });
let ruins = 0;
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t} (${minutos()} min)`; m.anotar(l); console.log(l); };

try {
	await esperar(5_000);
	if (!values.continuar) m.comando("clear Golem");
	m.comando("execute at Golem positioned ~4 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
	if (values.dado) m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]");
	await m.placar("Golem", "deathCount").catch(() => 0);
	await esperar(2_000);
	const memoria = new Memoria(values.dado ? ":memory:" : arquivoDaMemoria);
	const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [ana], modo: "ajudante", registrar: (t) => m.anotar(t) });
	const falas: string[] = [];
	gerente.avisos((a) => { if (a.tipo === "fala") { m.anotar(`disse: ${a.texto}`); falas.push(a.texto); } });
	const rodando = gerente.rodar();
	const pedir = async (frase: string, prazo: number): Promise<string> => {
		const desde = falas.length;
		m.anotar(`Ana: ${frase}`);
		m.jogador("Ana").falar(`@golem ${frase}`);
		const fim = () => falas.slice(desde).find((f) => /pronto: |não consegui|desisti|não entend/.test(f));
		await ate(prazo, () => fim() !== undefined, 500);
		return fim() ?? "não terminou no prazo";
	};
	const obra = (campo: string): Campo | undefined => (memoria.guardado<{ ids: number[] }>("obras")?.ids ?? [])
		.map((id) => ({ ...memoria.guardado<Obra>(`obra:${id}`)!, ...(memoria.guardado<Partial<Obra>>(`obra:${id}:desenho`) ?? {}) })).find((o) => o.pedido.campo === campo);
	/** Quem conta é o servidor. */
	const contarNo = async (o: Obra, dy: number, bloco: string): Promise<number> => {
		const l = lavouraDe(o);
		m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0");
		for (let z = 0; z < l.fundo; z++) for (let x = 0; x < l.largura; x++) m.comando(`execute if block ${l.min.x + x} ${l.min.y + dy} ${l.min.z + z} ${bloco} run scoreboard players add conta prova 1`);
		await esperar(1_500);
		return Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
	};
	/** Em quantos destes lugares há o bloco. */
	const quantosSao = async (lugares: readonly { x: number; y: number; z: number }[], bloco: string): Promise<number> => {
		m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0", ...lugares.map((p) => `execute if block ${p.x} ${p.y} ${p.z} ${bloco} run scoreboard players add conta prova 1`));
		await esperar(1_000);
		return Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
	};
	const bichosNo = async (o: Obra, tipo: string): Promise<number> => {
		const l = lavouraDe(o);
		m.comando("scoreboard objectives add prova dummy", "scoreboard players set bichos prova 0",
			`execute as @e[type=${tipo},x=${l.min.x},y=${l.min.y},z=${l.min.z},dx=${l.largura - 1},dy=3,dz=${l.fundo - 1}] run scoreboard players add bichos prova 1`);
		await esperar(800);
		return Number((await m.perguntar("scoreboard players get bichos prova", /bichos has (\d+) \[/))[1]);
	};
	const foto = async (o: Obra, nome: string) => {
		const l = lavouraDe(o);
		const meio = { x: l.min.x + l.largura / 2, z: l.min.z + l.fundo / 2 };
		const eu = await m.posicao("Golem");
		m.comando("gamemode spectator Golem", `tp Golem ${meio.x + 9} ${l.min.y + 10} ${meio.z - 11} facing ${meio.x} ${l.min.y} ${meio.z}`);
		await esperar(4_000);
		await writeFile(join(TESTE, "fazenda", `${nome}.png`), await m.foto());
		m.comando(`tp Golem ${eu.x} ${eu.y} ${eu.z}`, "gamemode survival Golem");
		await esperar(1_000);
	};

	if (values.dado) {
		for (const i of ["iron_pickaxe", "iron_axe", "iron_shovel", "iron_sword", "cooked_beef 32", "oak_log 64", "cobblestone 32", "coal 8", "iron_ingot 6", "dirt 64", "carrot 4", "potato 4"]) m.comando(`give Golem ${i}`);
		// A mata desta semente é de abeto e bétula: aqui se prova a construção, não a coleta.
		if (partes.includes("armazem")) for (const i of ["spruce_planks 512", "spruce_log 64", "birch_log 128", "cobblestone 128", "stone 64", "andesite 64", "glass_pane 16", "torch 32", "chest 28"]) m.comando(`give Golem ${i}`);
		if (partes.includes("plantacao")) {
			const r = await pedir(`faz uma plantação ${values.tamanho} aqui`, 900);
			linha(/pronto/.test(r), r);
			const o = obra("plantacao");
			if (o?.origem) {
				const l = lavouraDe(o);
				linha(await contarNo(o, 0, "farmland") >= l.largura * l.fundo - 4, `terra arada: ${await contarNo(o, 0, "farmland")} de ${l.largura * l.fundo}`);
				linha(await contarNo(o, 0, "#wooden_slabs[waterlogged=true]") >= 1, "água no poço, com tampa");
				linha(await contarNo(o, 1, "wheat") >= 8, `pés de trigo: ${await contarNo(o, 1, "wheat")}`);
				for (let i = 1; i <= 2; i++) {
					m.comando("gamerule random_tick_speed 2000");
					await ate(60, async () => await contarNo(o, 1, "wheat[age=7]") >= await contarNo(o, 1, "wheat"), 1_000);
					m.comando("gamerule random_tick_speed 3");
					if (i === 1) await foto(o, "madura").catch((e) => m.anotar(`sem foto: ${(e as Error).message}`));
					const antes = await m.quantos("Golem", "wheat");
					const c = await pedir("colhe o trigo", 240);
					linha(/pronto/.test(c) && await m.quantos("Golem", "wheat") > antes, `colheita ${i}: trigo ${antes} → ${await m.quantos("Golem", "wheat")}, replantou ${await contarNo(o, 1, "wheat")}`);
					const [cenouras, batatas] = [await contarNo(o, 1, "carrots"), await contarNo(o, 1, "potatoes")];
					linha(cenouras >= 4 * i && batatas >= 4 * i, `entre as fileiras de trigo: ${cenouras} cenouras e ${batatas} batatas`);
				}
			}
		}
		if (partes.includes("cercado")) {
			const tipo = { vacas: "cow", ovelhas: "sheep", galinhas: "chicken", porcos: "pig" }[values.bicho] ?? "cow";
			m.comando(`give Golem ${tipo === "chicken" ? "wheat_seeds" : tipo === "pig" ? "carrot" : "wheat"} 16`, "give Golem oak_log 32");
			for (const [dx, dz] of [[18, 6], [-14, 10], [8, -20]]) m.comando(`execute at Golem positioned ~${dx} ~ ~${dz} positioned over motion_blocking_no_leaves run summon ${tipo} ~ ~ ~`);
			const r = await pedir(`cria ${values.bicho}`, 900);
			linha(/pronto/.test(r), r);
			const o = obra("cercado");
			if (o?.origem) {
				linha(await bichosNo(o, tipo) >= 2, `${await bichosNo(o, tipo)} bichos dentro do cercado`);
				linha(await ate(60, async () => await bichosNo(o, tipo) >= 3, 2_000), `nasceu filhote: ${await bichosNo(o, tipo)} no cercado`);
				await foto(o, "cercado").catch((e) => m.anotar(`sem foto: ${(e as Error).message}`));
			}
		}
		if (partes.includes("bosque")) {
			const r = await pedir(`faz um bosque ${values.tamanho || "pequeno"} aqui`, 1200);
			linha(/pronto/.test(r), r);
			const o = obra("bosque");
			if (o?.origem) {
				const pes = pesDoBosque(o);
				linha(await quantosSao(pes, "#saplings") === pes.length, `mudas plantadas, tiradas das folhas: ${await quantosSao(pes, "#saplings")} de ${pes.length}`);
				for (let i = 1; i <= 2; i++) {
					m.comando("gamerule random_tick_speed 1200");
					await ate(60, async () => await quantosSao(pes, "#logs") >= pes.length, 1_000).catch(() => false);
					m.comando("gamerule random_tick_speed 3");
					const cresceram = await quantosSao(pes, "#logs");
					if (i === 1) await foto(o, "bosque").catch((e) => m.anotar(`sem foto: ${(e as Error).message}`));
					const toras = async () => { let n = 0; for (const x of ["oak", "birch", "spruce", "jungle", "acacia", "cherry"]) n += await m.quantos("Golem", `${x}_log`); return n; };
					const antes = await toras();
					const c = await pedir("corta o bosque", 600);
					linha(/pronto/.test(c) && cresceram > 0 && await quantosSao(pes, "#logs") === 0, `corte ${i}: ${cresceram} árvores, toras ${antes} → ${await toras()}, em pé ${await quantosSao(pes, "#logs")}`);
					linha(await quantosSao(pes, "#saplings") >= pes.length - 1, `replantou ${await quantosSao(pes, "#saplings")} de ${pes.length}`);
				}
			}
		}
		if (partes.includes("armazem")) {
			const r = await pedir("faz um armazém aqui", 1800);
			linha(/pronto/.test(r), r);
			const o = (memoria.guardado<{ ids: number[] }>("obras")?.ids ?? []).map((id) => ({ ...memoria.guardado<Obra>(`obra:${id}`)!, ...(memoria.guardado<Partial<Obra>>(`obra:${id}:desenho`) ?? {}) })).find((x) => x.pedido.modelo === "armazem");
			if (o?.origem && o.projeto) {
				const { origem } = o;
				const baus = bausDoProjeto(o.projeto).map((b) => deslocarBau(b, origem)), metades = baus.flatMap((b) => [b, ...(b.outra ? [b.outra] : [])]);
				const [esquerdas, direitas] = [await quantosSao(metades, "chest[type=left]"), await quantosSao(metades, "chest[type=right]")];
				linha(baus.length === 14 && esquerdas === 14 && direitas === 14, `baús duplos: ${baus.length} no projeto; no mundo, ${esquerdas} metades esquerdas e ${direitas} direitas`);
				const lembra = memoria.todos("bau", "overworld").filter((l) => !l.esgotado && metades.some((p) => p.x === l.x && p.y === l.y && p.z === l.z));
				linha(lembra.length === 14, `na memória dele, ${lembra.length} baús do armazém`);
				// De mochila cheia, o que se dá cai no chão.
				m.comando("clear Golem", "give Golem redstone 200", "give Golem lapis_lazuli 100", "give Golem flint 70");
				await esperar(1_000);
				const g = await pedir("guarda as coisas no baú", 240);
				let dentro = 0;
				m.comando("scoreboard players set conta prova 0");
				// Cada metade do duplo só conta o que está do seu lado.
				for (const b of metades) m.comando(`execute if items block ${b.x} ${b.y} ${b.z} container.* redstone run scoreboard players add conta prova 1`);
				await esperar(1_000);
				dentro = Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
				linha(/pronto/.test(g) && dentro > 0 && await m.quantos("Golem", "redstone") === 0, `guardou no armazém: ${dentro} baús com redstone`);
				const { entrada, tamanho } = o.projeto, meio = { x: origem.x + tamanho.x / 2, y: origem.y + 1.9, z: origem.z + tamanho.z / 2 }, porta = { x: origem.x + entrada.x + 0.5, z: origem.z + entrada.z + 0.5 };
				const longe = Math.hypot(meio.x - porta.x, meio.z - porta.z), rumo = { x: (meio.x - porta.x) / longe, z: (meio.z - porta.z) / longe };
				m.comando("gamemode spectator Golem", `tp Golem ${porta.x + rumo.x * 2.4} ${origem.y + 1.6} ${porta.z + rumo.z * 2.4} facing ${meio.x + rumo.x * 4} ${meio.y} ${meio.z + rumo.z * 4}`);
				await esperar(12_000);
				await writeFile(join(TESTE, "fazenda", "armazem-por-dentro.png"), await m.foto());
			}
		}
	} else {
		const dias = Number(values.dias);
		if (!values.continuar) {
			const r = await pedir("faz uma plantação aqui", 3 * 3600);
			linha(/pronto/.test(r), r);
		}
		m.anotar("Ana: modo autônomo");
		m.jogador("Ana").falar("@golem modo autônomo");
		const inicio = Date.now() - jaPassou * 60_000;
		const comidaDe = async () => pontosDeComida(await tenho({ corpo: m.corpo } as never));
		let fomeZero = 0;
		await ate((dias * 20 - jaPassou) * 60, async () => {
			await writeFile(arquivoDoTempo, JSON.stringify({ minutos: Math.round((Date.now() - inicio) / 60_000) }));
			const o = obra("plantacao")!;
			const e = await m.corpo.estado();
			if (e.fome === 0) fomeZero++;
			console.log(`dia ${((Date.now() - inicio) / 1_200_000).toFixed(1)}: trigo plantado ${await contarNo(o, 1, "wheat")}, comida na mochila ${await comidaDe()}, pães ${await m.quantos("Golem", "bread")}, fome ${e.fome}, vida ${e.vida}`);
			return false;
		}, 120_000).catch((e) => m.anotar(`medição: ${(e as Error).message}`));
		const o = obra("plantacao")!;
		const pes = await contarNo(o, 1, "wheat");
		linha(pes >= 10, `depois de ${dias} dias, ${pes} pés de trigo na terra e ${await contarNo(o, 0, "farmland")} blocos arados`);
		linha(await comidaDe() >= 20, `comida sobrando: ${await comidaDe()} pontos, ${await m.quantos("Golem", "bread")} pães`);
		linha(fomeZero === 0, `medições com fome zerada: ${fomeZero}`);
		console.log(`mortes: ${await m.placar("Golem", "deathCount").catch(() => 0)}`);
		await foto(o, "depois-de-10-dias").catch((e) => m.anotar(`sem foto: ${(e as Error).message}`));
	}
	await gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	ruins++;
	console.log(`ERRO ${(e as Error).message}`);
	m.anotar(`ERRO ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
process.exit(ruins > 0 ? 1 : 0);
