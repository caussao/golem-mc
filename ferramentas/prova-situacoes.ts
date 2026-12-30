/**
 * Situações forçadas em um mundo plano: fome, creeper, cerco com pouca vida, `para`, fornalha em
 * segundo plano com dois donos, morte no meio do trabalho, sono e prisão de obsidiana.
 *
 *   npm run prova:situacoes
 *   npm run prova:situacoes -- --so cama,fome
 *
 * O console do servidor cria as situações. As ordens entram como falas de donos já reconhecidas;
 * a leitura do chat de verdade é conferida na prova da fase 0.
 */
import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CorpoMcpFabric, type Fala } from "@golem/corpo";
import { acertarRelogio, colocar, distancia, PuloInutil, dormirNaCama, estaFechado, guardarNoBau, itensDoBau, mais, meusBaus, pes, porBau, tenho, tirarDoBau } from "@golem/habilidades";
import { marcar, Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { abrirClientes, anotarVaga, desligar, esperarNoMundo, fechar, prepararCliente, prepararMundo, TESTE } from "./jogo-de-teste.ts";
import { ligar, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { so: { type: "string" }, vaga: { type: "string", default: "9" } } });
/** Com vagas diferentes, dá para dividir os casos em dois jogos ao mesmo tempo. */
const VAGA = Number(values.vaga);
const DIARIO = `situacoes-${VAGA}.log`;
const ANA = { nome: "Ana", uuid: "00000000-0000-3000-8000-00000000000a" };
const BETO = { nome: "Beto", uuid: "00000000-0000-3000-8000-00000000000b" };

await mkdir(join(TESTE, "diarios"), { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const diario = createWriteStream(join(TESTE, "diarios", DIARIO));
const linhas: string[] = [];
const inicio = Date.now();
const registrar = (t: string) => {
	linhas.push(t);
	diario.write(`${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}  ${t}\n`);
};
let servidor: ChildProcess | undefined;
let clientes: ChildProcess | undefined;
let falhas = 0;
let relogio = -1;
try {
	servidor = await ligar(await prepararMundo(VAGA, "1", { "level-type": "minecraft\\:flat" }), (l) => {
		if (/Unknown|Incorrect|day is at|HERE|error/i.test(l)) registrar(`servidor: ${l}`);
		const hora = /day is at (\d+)/i.exec(l);
		if (hora) relogio = Number(hora[1]) % 24_000;
	});
	const console_ = (...cs: string[]) => { for (const c of cs) servidor!.stdin!.write(`${c}\n`); };
	const ponte = await prepararCliente(join(TESTE, `mundo${VAGA}`), 25620 + VAGA, 8);
	clientes = abrirClientes([`Mundo${VAGA}`]);
	await esperarNoMundo(ponte, "Golem", clientes);
	console_("gamerule spawn_mobs false", "time set midnight", "kill @e[type=!player]");
	await esperar(3_000);

	const corpo = new CorpoMcpFabric(ponte);
	const falas: Fala[] = [];
	const ditos: string[] = [];
	corpo.ouvir = async () => falas.splice(0);
	const falar = corpo.falar.bind(corpo);
	corpo.falar = async (t) => { ditos.push(t); registrar(`disse: ${t}`); await falar(t); };
	const dizer = (de: string, texto: string) => falas.push({ de, texto, sistema: false });
	const memoria = new Memoria(":memory:");
	const gerente = new Gerente({ corpo, memoria, jogo, donos: [ANA, BETO], modo: "ajudante", registrar });
	const rodando = gerente.rodar();
	// Um retrato a cada 5 s só no diário: mostra o que ele fazia quando nada foi dito.
	const retrato = setInterval(() => void Promise.all([corpo.estado(), corpo.entidades(16, ["hostile"]), corpo.navegacao()]).then(([e, m, n]) =>
		diario.write(`        · vida ${e.vida.toFixed(0)}, fome ${e.fome}, em ${e.x.toFixed(1)} ${e.y.toFixed(1)} ${e.z.toFixed(1)}, andando ${n.ativa}; ${m.map((x) => `${x.tipo} a ${x.distancia.toFixed(1)} (y ${x.y.toFixed(1)}, vida ${x.vida})`).join(", ")}\n`)).catch(() => {}), 5_000);
	const ate = async (s: number, pronto: () => Promise<boolean> | boolean) => {
		for (const fim = Date.now() + s * 1000; Date.now() < fim; await esperar(150)) if (await pronto()) return true;
		return false;
	};
	const conferir = (nome: string, ok: boolean, detalhe = "") => {
		if (!ok) falhas++;
		registrar(`== ${nome}: ${ok ? "passou" : "FALHOU"} ${detalhe}`);
		console.log(`${ok ? "✔" : "✖"} ${nome}${detalhe ? ` (${detalhe})` : ""}`);
	};
	const limpar = async () => {
		console_("kill @e[type=!player]", "clear Golem", "effect clear Golem", "effect give Golem minecraft:instant_health 1 10", "effect give Golem minecraft:saturation 1 20");
		await esperar(1_500);
	};

	await anotarVaga(VAGA, "situações", DIARIO);
	let casos = 0;
	const comecar = async (...itens: string[]) => {
		dizer("Ana", "para");
		dizer("Ana", "cancela");
		dizer("Beto", "cancela");
		await esperar(900);
		console_("time set midnight");
		// Cada caso em um terreno intacto: o abrigo ou o buraco de um mudaria o resultado do seguinte.
		console_(`tp Golem ${++casos * 80} -60 0`);
		await limpar();
		for (const i of itens) console_(`give Golem minecraft:${i}`);
		dizer("Ana", "continua");
		await esperar(1_200);
		mortes = gerente.mortes;
		falado = ditos.length;
	};
	let mortes = 0;
	let falado = 0;
	const morreu = () => gerente.mortes - mortes;
	const vida = async () => `vida ${(await corpo.estado()).vida.toFixed(0)}`;
	const novos = () => ditos.slice(falado);
	const comFome = async () => {
		console_("effect give Golem minecraft:hunger 30 255");
		const teve = await ate(15, async () => (await corpo.estado()).fome <= 13);
		console_("effect clear Golem");
		return teve;
	};

	/** De noite e sem armadura ele não sai para longe: quem prova a procura precisa do sol. */
	const deDia = async () => {
		console_("time set 1000");
		await esperar(1_200);
		await acertarRelogio(gerente.ctx, true);
	};
	/** Um baú vazio ao lado e o pedido do chefe. Diz se ficou pronto, em quanto tempo e, se não, por quê. */
	const juntarComida = async (quantidade: number, segundos: number) => {
		const p = pes(await corpo.estado());
		const bau = { x: p.x - 3, y: p.y, z: p.z };
		console_(`setblock ${bau.x} ${bau.y} ${bau.z} minecraft:chest`);
		await esperar(800);
		const chaveDoPedido = `comida${Date.now()}`;
		const inicio = Date.now();
		gerente.equipe.receber({ chave: chaveDoPedido, texto: `juntar ${quantidade} comidas`, tipo: "juntar", item: "comida", quantidade, baus: [bau] });
		const entrega = async () => (await gerente.equipe.retrato()).entregas.find((x) => x.chave === chaveDoPedido);
		const acabou = await ate(segundos, async () => (await entrega())?.estado !== "fazendo");
		const e = await entrega();
		gerente.equipe.soltar(chaveDoPedido);
		return { acabou, pronto: e?.estado === "pronto", como: `${e?.estado ?? "sumiu"} em ${((Date.now() - inicio) / 1000).toFixed(0)} s${e && "motivo" in e && e.motivo ? ` (${e.motivo})` : ""}` };
	};

	const situacoes: Record<string, () => Promise<void>> = {
		parado: async () => {
			await comecar();
			const antes = await corpo.estado();
			await esperar(15_000);
			conferir("ajudante sem pedidos fica parado", distancia(antes, await corpo.estado()) < 0.5);
		},
		fome: async () => {
			await comecar("bread 5");
			const teve = await comFome();
			conferir("come quando tem fome", teve && await ate(20, async () => (await corpo.estado()).fome >= 17), `fome ${(await corpo.estado()).fome}`);
		},
		carne: async () => {
			await comecar("beef 3");
			await comFome();
			await esperar(4_000);
			const guardou = (await tenho(gerente.ctx)).get("beef") === 3;
			console_("give Golem minecraft:cooked_beef 2");
			// Come assim que voltar a tentar; a última tentativa sem comida boa vale por 15 s.
			const comeu = await ate(25, async () => (await tenho(gerente.ctx)).get("cooked_beef") === 1);
			conferir("prefere a carne assada e guarda a crua", guardou && comeu && (await tenho(gerente.ctx)).get("beef") === 3);
		},
		creeper: async () => {
			await comecar();
			console_("execute at Golem run summon minecraft:creeper ~4 ~ ~");
			await esperar(9_000);
			conferir("sobrevive a um creeper", morreu() === 0, await vida());
		},
		creepervindo: async () => {
			// Sem armadura e trabalhando: ele precisa sair antes que o creeper acenda.
			await comecar("iron_shovel 1");
			dizer("Ana", "pega 40 dirt");
			await esperar(3_000);
			let menor = 20;
			for (let i = 0; i < 3; i++) {
				console_("execute at Golem run summon minecraft:creeper ~9 ~ ~2");
				for (const fim = Date.now() + 9_000; Date.now() < fim; await esperar(200)) menor = Math.min(menor, (await corpo.estado()).vida);
				console_("kill @e[type=creeper]");
			}
			const terminou = await ate(60, () => novos().some((d) => d.startsWith("Ana, pronto")));
			conferir("três creepers chegam no meio do trabalho e ele termina vivo", terminou && morreu() === 0, `menor vida ${menor.toFixed(0)}, mortes ${morreu()}`);
		},
		zumbis: async () => {
			await comecar("iron_sword 1");
			console_("execute at Golem run summon minecraft:zombie ~5 ~ ~", "execute at Golem run summon minecraft:zombie ~-5 ~ ~");
			await esperar(1_000);
			const venceu = await ate(30, async () => (await corpo.entidades(30, ["hostile"])).length === 0);
			conferir("vence dois zumbis", venceu && morreu() === 0, await vida());
		},
		cerco: async () => {
			await comecar("cobblestone 32", "bread 5");
			console_("damage Golem 14");
			await esperar(300);
			console_(...[5, -5].map((x) => `execute at Golem run summon minecraft:zombie ~${x} ~ ~3`), "execute at Golem run summon minecraft:zombie ~ ~ ~-5");
			const fechou = await ate(60, () => estaFechado(gerente.ctx));
			const curou = await ate(60, async () => (await corpo.estado()).vida >= 14);
			conferir("com pouca vida, foge, se fecha e se recupera", fechou && curou && morreu() === 0, `fechou ${fechou ? "sim" : "não"}, ${await vida()}, mortes ${morreu()}`);
		},
		semcura: async () => {
			// Ferido, sem comida e cercado: a vida não volta, então esperar no abrigo não adianta.
			await comecar("cobblestone 32", "iron_sword 1");
			await comFome();
			console_("damage Golem 12");
			await esperar(500);
			console_("execute at Golem run summon minecraft:spider ~4 ~ ~", "execute at Golem run summon minecraft:skeleton ~-9 ~ ~");
			await esperar(1_500);
			dizer("Ana", "pega 6 dirt");
			const terminou = await ate(120, () => novos().some((d) => d.startsWith("Ana, pronto")));
			conferir("ferido e sem comida, não fica escondido para sempre", terminou && morreu() <= 1, `${await vida()}, mortes ${morreu()}`);
		},
		fornalha: async () => {
			await comecar("stone_pickaxe 1", "furnace 1", "raw_iron 6", "coal 1");
			linhas.length = 0;
			dizer("Ana", "pega 6 iron ingot");
			await ate(15, () => linhas.some((l) => l.startsWith("deixei 6")));
			dizer("Beto", "pega 6 dirt");
			const prontos = () => novos().filter((d) => d.includes("pronto")).map((d) => d.split(",")[0]);
			await ate(120, () => prontos().length === 2);
			conferir("adianta outro pedido enquanto a fornalha funde", prontos().join() === "Beto,Ana", prontos().join(" → "));
		},
		mesmofogo: async () => {
			await comecar("stone_pickaxe 1", "furnace 1", "raw_iron 2", "coal 4", "cobblestone 16", "crafting_table 1");
			linhas.length = 0;
			dizer("Ana", "pega 2 iron ingot");
			await ate(15, () => linhas.some((l) => l.startsWith("deixei 2")));
			console_("give Golem minecraft:raw_iron 1");
			await esperar(800);
			dizer("Beto", "pega 1 iron ingot");
			const juntou = await ate(15, () => linhas.some((l) => l.startsWith("juntei 1")));
			const terminou = await ate(90, () => novos().filter((d) => d.includes("pronto")).length === 2);
			conferir("poucos itens: tudo na mesma fornalha", juntou && terminou && !linhas.some((l) => l === "fiz 1 furnace"), linhas.filter((l) => /no fogo/.test(l)).join("; "));
		},
		espera: async () => {
			await comecar("stone_pickaxe 1", "furnace 1", "raw_iron 6", "coal 1");
			console_("time set day");
			const o = pes(await corpo.estado());
			// Carvão, uma árvore e, longe demais, mais carvão: a fornalha pararia se ele fosse até lá.
			console_(`fill ${o.x + 6} ${o.y} ${o.z + 3} ${o.x + 7} ${o.y + 1} ${o.z + 3} minecraft:coal_ore`, `fill ${o.x - 7} ${o.y} ${o.z} ${o.x - 7} ${o.y + 3} ${o.z} minecraft:oak_log`,
				`fill ${o.x + 34} ${o.y} ${o.z} ${o.x + 36} ${o.y + 1} ${o.z} minecraft:coal_ore`);
			await esperar(1_500);
			linhas.length = 0;
			let longe = 0;
			dizer("Ana", "pega 6 iron ingot");
			const terminou = await ate(120, async () => {
				longe = Math.max(longe, distancia(o, await corpo.estado()));
				return novos().some((d) => d.startsWith("Ana, pronto"));
			});
			const tem = await tenho(gerente.ctx);
			conferir("com um pedido só, junta coisas úteis enquanto a fornalha esquenta", terminou && (tem.get("coal") ?? 0) >= 4 && (tem.get("oak_log") ?? 0) >= 4 && longe < 25,
				`trouxe ${tem.get("coal") ?? 0} carvões e ${tem.get("oak_log") ?? 0} troncos, no máximo a ${longe.toFixed(0)} blocos`);
		},
		duasfornalhas: async () => {
			await comecar("stone_pickaxe 1", "furnace 1", "raw_iron 32", "coal 8", "cobblestone 16", "crafting_table 1");
			linhas.length = 0;
			const comeco = Date.now();
			dizer("Ana", "pega 32 iron ingot");
			const terminou = await ate(280, () => novos().some((d) => d.startsWith("Ana, pronto")));
			const fogos = linhas.filter((l) => /^deixei 16 raw_iron no fogo/.test(l));
			conferir("muitos itens: divide em duas fornalhas", terminou && fogos.length === 2, `${fogos.length} fornalhas, ${((Date.now() - comeco) / 1000).toFixed(0)} s; uma só levaria 320`);
		},
		caminho: async () => {
			await comecar("iron_pickaxe 1", "iron_axe 1", "raw_iron 40");
			const o = pes(await corpo.estado());
			// Uma esmeralda, um ferro de que ele não precisa e uma vaca, ao lado do caminho até a madeira.
			console_(`setblock ${o.x + 14} ${o.y} ${o.z + 4} minecraft:emerald_ore`, `setblock ${o.x + 14} ${o.y} ${o.z - 4} minecraft:iron_ore`, `setblock ${o.x + 40} ${o.y} ${o.z} minecraft:oak_log`,
				`summon minecraft:cow ${o.x + 26} ${o.y} ${o.z + 4} {NoAI:1b}`, `summon minecraft:cow ${o.x + 26} ${o.y} ${o.z - 4} {NoAI:1b,CustomName:"Mimosa"}`);
			await esperar(1_500);
			linhas.length = 0;
			const comeco = Date.now();
			dizer("Ana", "pega 1 oak log");
			const terminou = await ate(120, () => novos().some((d) => d.startsWith("Ana, pronto")));
			const tem = await tenho(gerente.ctx);
			const [ferro] = await corpo.blocos([{ x: o.x + 14, y: o.y, z: o.z - 4 }]);
			const olhou = Date.now();
			for (let i = 0; i < 20; i++) await corpo.varrer(1, ["iron_ore", "deepslate_iron_ore", "emerald_ore", "diamond_ore", "coal_ore"], 200);
			registrar(`olhar os minérios em volta custa ${((Date.now() - olhou) / 20).toFixed(0)} ms`);
			const vacas = (await corpo.entidades(48, ["passive"])).filter((x) => x.tipo === "cow").length;
			conferir("pega a esmeralda e a vaca no caminho; deixa o ferro que sobra e a vaca com nome", terminou && tem.get("emerald") === 1 && (tem.get("beef") ?? 0) > 0 && ferro!.id === "iron_ore" && vacas === 1,
				`esmeralda ${tem.get("emerald") ?? 0}, carne ${tem.get("beef") ?? 0}, ferro no lugar ${ferro!.id === "iron_ore" ? "sim" : "não"}, vacas de pé ${vacas}, ${((Date.now() - comeco) / 1000).toFixed(0)} s`);
		},
		para: async () => {
			await comecar();
			dizer("Ana", "pega 40 dirt");
			await esperar(6_000);
			const pediu = Date.now();
			dizer("Beto", "para");
			await ate(5, () => gerente.pausado && gerente.atividade === "parado");
			const demora = Date.now() - pediu;
			const antes = await corpo.estado();
			await esperar(3_000);
			conferir("para na hora e avisa o outro dono", distancia(antes, await corpo.estado()) < 0.5 && demora < 1_000 && ditos.at(-1)!.includes("Ana, seu pedido"), `${demora} ms`);
		},
		morte: async () => {
			await comecar();
			dizer("Ana", "pega 12 dirt");
			await esperar(5_000);
			console_("kill Golem");
			const terminou = await ate(90, () => novos().some((d) => d.startsWith("Ana, pronto")));
			conferir("morre no meio do trabalho e termina", terminou && morreu() === 1, `mortes ${morreu()}`);
		},
		cama: async () => {
			await comecar("white_bed 1");
			dizer("Ana", "para");
			await ate(5, () => gerente.atividade === "parado");
			const q = pes(await corpo.estado());
			console_(`fill ${q.x - 1} ${q.y - 1} ${q.z - 1} ${q.x + 4} ${q.y - 1} ${q.z + 1} minecraft:stone`, `fill ${q.x - 1} ${q.y} ${q.z - 1} ${q.x + 4} ${q.y + 2} ${q.z + 1} minecraft:air`, "time set 14000");
			await esperar(1_500);
			const pos = await colocar(gerente.ctx, { ...q, x: q.x + 2 }, "white_bed", "white_bed[facing=east]");
			const dormiu = pos && await dormirNaCama(gerente.ctx).catch((e) => { registrar(`cama: ${(e as Error).stack}`); return false; });
			await esperar(1_000);
			console_("time query day");
			await ate(3, () => relogio >= 0);
			conferir("põe a cama e dorme até amanhecer", dormiu && relogio >= 0 && relogio < 2_000, pos ? `hora ${relogio}` : "não pôs");
			console_("tp Golem ~60 ~ ~");
			await esperar(1_500);
			console_("kill Golem");
			await ate(20, async () => morreu() > 0 && (await corpo.estado()).vida > 0);
			await esperar(1_000);
			const longe = distancia(q, await corpo.estado());
			conferir("renasce ao lado da cama", longe < 6, `a ${longe.toFixed(1)} blocos`);
		},
		bau: async () => {
			await comecar("chest 1", "iron_ingot 20", "stone_pickaxe 1");
			dizer("Ana", "para");
			await ate(5, () => gerente.atividade === "parado");
			const { ctx } = gerente;
			const onde = mais(pes(await corpo.estado()), 2, 0, 0);
			console_(`setblock ${onde.x} ${onde.y - 1} ${onde.z} minecraft:stone`, `setblock ${onde.x} ${onde.y} ${onde.z} minecraft:air`);
			await esperar(800);
			await porBau(ctx, onde);
			await guardarNoBau(ctx, onde, new Map([["iron_ingot", 5]]), (i) => i !== "iron_ingot");
			const guardou = (await tenho(ctx)).get("iron_ingot") === 5;
			const lembra = meusBaus(ctx, "overworld").some((b) => itensDoBau(b).get("iron_ingot") === 15);
			await tirarDoBau(ctx, onde, "iron_ingot", 7);
			conferir("guarda e tira a quantidade certa do baú", guardou && lembra && (await tenho(ctx)).get("iron_ingot") === 12, `guardou ${guardou}, lembra ${lembra}, ficou com ${(await tenho(ctx)).get("iron_ingot")}`);
		},
		tunel: async () => {
			// Corredor de 1 bloco com a fornalha acesa ao lado: a bancada não pode tomar o lugar dela.
			await comecar("furnace 1", "raw_iron 2", "coal 1", "oak_planks 16", "stick 4", "stone_pickaxe 1", "cobblestone 8");
			dizer("Ana", "para");
			await ate(5, () => gerente.atividade === "parado");
			const o = pes(await corpo.estado());
			console_(`fill ${o.x - 3} ${o.y - 1} ${o.z - 3} ${o.x + 3} ${o.y + 3} ${o.z + 3} minecraft:stone`, `fill ${o.x} ${o.y} ${o.z} ${o.x + 1} ${o.y + 1} ${o.z} minecraft:air`, `tp Golem ${o.x}.5 ${o.y} ${o.z}.5`);
			await esperar(1_500);
			dizer("Ana", "pega 2 iron ingot");
			dizer("Ana", "pega 1 stone axe");
			dizer("Ana", "continua");
			await ate(100, () => novos().filter((d) => d.startsWith("Ana, pronto")).length === 2);
			const tem = await tenho(gerente.ctx);
			conferir("no túnel, não quebra a fornalha em uso", tem.get("iron_ingot") === 2 && tem.get("stone_axe") === 1 && !linhas.some((l) => l.includes("fornalha não está mais lá")), `ferro ${tem.get("iron_ingot") ?? 0}`);
		},
		reserva: async () => {
			// A picareta quebra no meio do trabalho e a outra está na mochila.
			await comecar("stone_pickaxe[damage=128] 1", "sand 576", "stone_pickaxe 1");
			dizer("Ana", "para");
			await ate(5, () => gerente.atividade === "parado");
			const o = pes(await corpo.estado());
			console_(`fill ${o.x + 2} ${o.y} ${o.z - 2} ${o.x + 6} ${o.y + 2} ${o.z + 2} minecraft:stone`);
			await esperar(800);
			dizer("Ana", "pega 12 cobblestone");
			dizer("Ana", "continua");
			const comecou = Date.now();
			await ate(60, () => novos().some((d) => d.startsWith("Ana, pronto")));
			const picaretas = (await corpo.inventario()).filter((p) => p.item === "stone_pickaxe");
			conferir("troca a picareta quebrada pela da mochila", ((await tenho(gerente.ctx)).get("cobblestone") ?? 0) >= 12 && picaretas.length === 1, `${Math.round((Date.now() - comecou) / 1000)} s, picaretas ${picaretas.map((p) => `desgaste ${p.desgaste}`).join()}`);
		},
		terra: async () => {
			await comecar("stone_pickaxe 1");
			// Tira do caminho a pedra que outros casos deixaram: ela gastaria a picareta com razão.
			const o = pes(await corpo.estado());
			console_(`fill ${o.x - 14} ${o.y} ${o.z - 14} ${o.x + 14} ${o.y + 6} ${o.z + 14} minecraft:air`, `fill ${o.x - 14} ${o.y - 2} ${o.z - 14} ${o.x + 14} ${o.y - 1} ${o.z + 14} minecraft:dirt`);
			await esperar(800);
			dizer("Ana", "pega 10 dirt");
			const terminou = await ate(60, () => novos().some((d) => d.startsWith("Ana, pronto")));
			const picareta = (await corpo.inventario()).find((p) => p.item === "stone_pickaxe");
			conferir("cava terra sem gastar a picareta", terminou && picareta?.desgaste === 0, `desgaste ${picareta?.desgaste}`);
		},
		veio: async () => {
			await comecar("stone_pickaxe 1");
			const o = pes(await corpo.estado());
			// Cinco grudados, um deles só pela quina, e um sozinho mais longe, que não é do veio.
			const grudados = [[4, 0, 0], [5, 0, 0], [6, 0, 0], [6, 1, 0], [7, 2, 1]] as const;
			console_(`fill ${o.x - 10} ${o.y} ${o.z - 10} ${o.x + 10} ${o.y + 6} ${o.z + 10} minecraft:air`,
				...grudados.map(([x, y, z]) => `setblock ${o.x + x} ${o.y + y} ${o.z + z} minecraft:iron_ore`), `setblock ${o.x - 8} ${o.y} ${o.z} minecraft:iron_ore`);
			await esperar(800);
			dizer("Ana", "pega 2 raw_iron");
			const terminou = await ate(90, () => novos().some((d) => d.startsWith("Ana, pronto")));
			const pegou = (await tenho(gerente.ctx)).get("raw_iron") ?? 0;
			const ficou = (await corpo.blocos(grudados.map(([x, y, z]) => mais(o, x, y, z)))).filter((b) => b.id === "iron_ore").length;
			const caidos = (await corpo.entidades(20, ["item"])).filter((i) => i.item?.id === "raw_iron");
			conferir("pede 2 ferros e leva o veio inteiro, sem ir atrás de outro", terminou && pegou === 5, `${pegou} de 5; ${ficou} na parede; caídos: ${caidos.map((c) => `${(c.x - o.x).toFixed(1)},${(c.y - o.y).toFixed(1)},${(c.z - o.z).toFixed(1)}`).join(" ") || "nenhum"}`);
		},
		neve: async () => {
			// Para o navegador, neve alta é um bloco inteiro: ele planeja um pulo de 1 onde faltam quase 2.
			await comecar();
			const o = pes(await corpo.estado());
			for (let i = 0; i < 4; i++) {
				const x = o.x + 4 + i * 2;
				const y = o.y + i * 2;
				console_(`fill ${x} ${o.y} ${o.z - 9} ${x + 12} ${y + 1} ${o.z + 9} minecraft:dirt`,
					`fill ${x} ${y} ${o.z - 9} ${x} ${y + 1} ${o.z + 9} minecraft:air`, `fill ${x} ${y} ${o.z - 9} ${x} ${y} ${o.z + 9} minecraft:snow[layers=4]`);
			}
			console_(`setblock ${o.x + 15} ${o.y + 8} ${o.z} minecraft:oak_log`);
			await esperar(1_000);
			const antes = Date.now();
			dizer("Ana", "pega 1 oak log");
			const terminou = await ate(90, () => novos().some((d) => d.startsWith("Ana, pronto")));
			conferir("sobe um morro de neve sem ficar pulando no lugar", terminou, `${((Date.now() - antes) / 1000).toFixed(0)} s`);
		},
		encosta: async () => {
			// Um morro de pedra com degraus de 1 e 2 blocos e buracos, sem picareta: escorregar faz parte.
			await comecar();
			const o = pes(await corpo.estado());
			const alturas: string[] = [];
			for (let x = 0; x < 9; x++) for (let z = -5; z <= 5; z++) {
				const h = Math.max(1, x + ((x * 7 + z * 13 + x * z * 5) % 3 + 3) % 3);
				alturas.push(`fill ${o.x + 3 + x} ${o.y} ${o.z + z} ${o.x + 3 + x} ${o.y + h - 1} ${o.z + z} minecraft:stone`);
			}
			console_(...alturas, `fill ${o.x + 12} ${o.y} ${o.z - 5} ${o.x + 14} ${o.y + 9} ${o.z + 5} minecraft:stone`, `setblock ${o.x + 13} ${o.y + 10} ${o.z} minecraft:oak_log`);
			await esperar(1_500);
			const inicio = Date.now();
			let pior = 0;
			const pulo = new PuloInutil();
			dizer("Ana", "pega 1 oak log");
			const terminou = await ate(120, async () => {
				pior = Math.max(pior, pulo.ver(await corpo.estado()));
				return novos().some((d) => d.startsWith("Ana, pronto"));
			});
			conferir("sobe uma encosta irregular sem ficar pulando no lugar", terminou && pior < 3_000, `${((Date.now() - inicio) / 1000).toFixed(0)} s; no máximo ${(pior / 1000).toFixed(1)} s pulando parado`);
		},
		afogado: async () => {
			// Uma caverna cheia d'água até o teto, sem saída: só abrindo o teto ele respira.
			await comecar("stone_pickaxe 1", "dirt 16");
			const o = pes(await corpo.estado());
			console_(`fill ${o.x - 7} ${o.y} ${o.z - 7} ${o.x + 7} ${o.y + 7} ${o.z + 7} minecraft:stone`, `fill ${o.x - 5} ${o.y + 1} ${o.z - 5} ${o.x + 5} ${o.y + 3} ${o.z + 5} minecraft:water`,
				`setblock ${o.x + 16} ${o.y} ${o.z} minecraft:oak_log`, `tp Golem ${o.x} ${o.y + 1} ${o.z}`);
			await esperar(1_000);
			linhas.length = 0;
			let menor = 300;
			dizer("Ana", "pega 1 oak log");
			const saiu = await ate(150, async () => {
				menor = Math.min(menor, (await corpo.estado()).ar);
				return morreu() > 0 || novos().some((d) => d.startsWith("Ana, pronto"));
			});
			conferir("em uma caverna alagada, abre onde respirar e sai", saiu && morreu() === 0, `mortes ${morreu()}, ar no mínimo ${menor}, ${linhas.filter((l) => l.startsWith("sem ar")).length} bolhas`);
		},
		aranhanagua: async () => {
			// Pouca vida, no meio de um lago fundo e com uma aranha: era aqui que ele insistia no abrigo até se afogar.
			await comecar("dirt 32", "bread 3");
			const o = pes(await corpo.estado());
			console_(`fill ${o.x - 12} ${o.y} ${o.z - 12} ${o.x + 12} ${o.y + 6} ${o.z + 12} minecraft:stone`, `fill ${o.x - 10} ${o.y + 1} ${o.z - 10} ${o.x + 10} ${o.y + 6} ${o.z + 10} minecraft:water`,
				`tp Golem ${o.x} ${o.y + 5} ${o.z}`, `summon minecraft:spider ${o.x + 2} ${o.y + 6} ${o.z} {PersistenceRequired:1b,attributes:[{id:"minecraft:attack_damage",base:0.0}]}`);
			linhas.length = 0;
			await esperar(1_000);
			console_("damage Golem 15");
			let menor = 300;
			await ate(60, async () => { menor = Math.min(menor, (await corpo.estado()).ar); return false; });
			conferir("fugindo de uma aranha na água, não se afoga", morreu() === 0 && menor > 0 && linhas.some((l) => l.startsWith("recuando")),
				`mortes ${morreu()}, ar no mínimo ${menor}, ${linhas.filter((l) => l.startsWith("não deu para pôr")).length} blocos recusados, ${await vida()}`);
		},
		// Comida sem bicho nenhum por perto, pedida como o chefe pede.
		hortadavila: async () => {
			await comecar("crafting_table 1", "cobblestone 16");
			const o = pes(await corpo.estado());
			console_(`fill ${o.x + 24} ${o.y - 1} ${o.z} ${o.x + 35} ${o.y - 1} ${o.z + 1} minecraft:farmland[moisture=7]`, `fill ${o.x + 24} ${o.y - 1} ${o.z + 2} ${o.x + 35} ${o.y - 1} ${o.z + 2} minecraft:water`,
				`fill ${o.x + 24} ${o.y} ${o.z} ${o.x + 35} ${o.y} ${o.z + 1} minecraft:wheat[age=7]`, `summon minecraft:villager ${o.x + 30} ${o.y} ${o.z + 6} {NoAI:1b}`);
			const r = await juntarComida(4, 150);
			const pes_ = await corpo.blocos(Array.from({ length: 24 }, (_, i) => ({ x: o.x + 24 + i % 12, y: o.y, z: o.z + Math.floor(i / 12) })));
			conferir("sem bichos, junta comida da horta da vila e planta de novo", r.pronto && pes_.filter((b) => b.id === "wheat").length >= 20, `${r.como}; ${pes_.filter((b) => b.id === "wheat").length} de 24 pés no lugar`);
		},
		hortadejogador: async () => {
			await comecar("crafting_table 1");
			await deDia();
			const o = pes(await corpo.estado());
			console_(`fill ${o.x + 14} ${o.y - 1} ${o.z} ${o.x + 25} ${o.y - 1} ${o.z} minecraft:farmland[moisture=7]`, `fill ${o.x + 14} ${o.y} ${o.z} ${o.x + 25} ${o.y} ${o.z} minecraft:wheat[age=7]`);
			const r = await juntarComida(4, 200);
			const pes_ = await corpo.blocos(Array.from({ length: 12 }, (_, i) => ({ x: o.x + 14 + i, y: o.y, z: o.z })));
			const inteira = pes_.filter((b) => !b.carregado || (b.id === "wheat" && b.estado.includes("age=7"))).length;
			conferir("a horta sem aldeão fica como estava, e ele diz por que não juntou", !r.pronto && r.acabou && inteira === 12, `${r.como}; ${inteira} de 12 pés intactos`);
		},
		bagas: async () => {
			await comecar("crafting_table 1");
			const o = pes(await corpo.estado());
			console_(...Array.from({ length: 8 }, (_, i) => `setblock ${o.x + 18 + (i % 4) * 2} ${o.y} ${o.z + (i >> 2) * 3} minecraft:sweet_berry_bush[age=3]`));
			const r = await juntarComida(8, 120);
			const ha = await corpo.blocos(Array.from({ length: 8 }, (_, i) => ({ x: o.x + 18 + (i % 4) * 2, y: o.y, z: o.z + (i >> 2) * 3 })));
			conferir("sem bichos nem horta, junta bagas sem acabar com os arbustos", r.pronto && ha.every((b) => b.id === "sweet_berry_bush") && morreu() === 0, `${r.como}; ${ha.filter((b) => b.id === "sweet_berry_bush").length} de 8 arbustos; ${await vida()}`);
		},
		semear: async () => {
			// Nada para comer em lugar nenhum: diz isso e deixa uma horta. Depois que ela cresce, o mesmo pedido dá certo.
			await comecar("crafting_table 1", "wooden_hoe 1");
			await deDia();
			const o = pes(await corpo.estado());
			console_(`fill ${o.x - 24} ${o.y} ${o.z - 24} ${o.x + 24} ${o.y} ${o.z + 24} minecraft:short_grass replace minecraft:air`, `fill ${o.x + 6} ${o.y - 1} ${o.z} ${o.x + 8} ${o.y - 1} ${o.z + 1} minecraft:water`);
			const r = await juntarComida(2, 420);
			const horta = memoria.guardado<{ celulas: { x: number; y: number; z: number }[] } | null>("horta");
			console_("gamerule random_tick_speed 1500", `tp Golem ${o.x} ${o.y} ${o.z}`);
			await esperar(20_000);
			console_("gamerule random_tick_speed 3");
			const depois = await juntarComida(1, 120);
			conferir("sem nada, diz por quê e semeia; crescida, a horta dá comida", !r.pronto && r.acabou && /não achei comida/.test(r.como) && (horta?.celulas.length ?? 0) >= 3 && depois.pronto, `antes: ${r.como}; ${horta?.celulas.length ?? 0} pés; depois: ${depois.como}`);
			memoria.guardar("horta", null);
		},
		autonomocomfome: async () => {
			// Por conta própria, com fome e sem bicho nenhum: come da horta da vila em vez de andar procurando.
			await comecar("crafting_table 1", "stone_pickaxe 1", "stone_sword 1", "stone_axe 1", "stone_shovel 1");
			await deDia();
			const o = pes(await corpo.estado());
			console_(`fill ${o.x + 30} ${o.y - 1} ${o.z} ${o.x + 41} ${o.y - 1} ${o.z} minecraft:farmland[moisture=7]`, `fill ${o.x + 30} ${o.y} ${o.z} ${o.x + 41} ${o.y} ${o.z} minecraft:wheat[age=7]`,
				`summon minecraft:villager ${o.x + 35} ${o.y} ${o.z + 5} {NoAI:1b}`);
			await comFome();
			const antes = (await corpo.estado()).fome;
			const inicio = Date.now();
			dizer("Ana", "modo autônomo");
			// Uma refeição de verdade. Ele não come até encher: o pão que não cabe na fome fica para depois.
			let menor = antes;
			const comeu = await ate(180, async () => {
				const { fome } = await corpo.estado();
				menor = Math.min(menor, fome);
				return fome >= menor + 4;
			});
			const agora = await corpo.estado();
			dizer("Ana", "modo ajudante");
			conferir("autônomo, com fome e sem bichos, come da horta da vila", comeu && morreu() === 0, `fome ${antes} → ${menor} → ${agora.fome} em ${((Date.now() - inicio) / 1000).toFixed(0)} s, a ${distancia(o, agora).toFixed(0)} blocos de onde estava`);
		},
		// Quase sem vida: a viagem espera a cura.
		fracoviaja: async () => {
			await comecar("bread 6", "cobblestone 32");
			await comFome();
			dizer("Ana", "para");
			await esperar(600);
			console_("damage Golem 15");
			await esperar(400);
			const o = await corpo.estado();
			marcar(memoria, "Torre", { x: Math.floor(o.x) + 90, y: Math.floor(o.y), z: Math.floor(o.z), dimensao: "overworld" }, "Ana");
			// Longe o bastante para não o verem ainda; quem sai fraco passa por eles fraco.
			console_(...[-6, -2, 2, 6].map((z) => `summon minecraft:zombie ${o.x + 45} ${o.y} ${o.z + z} {PersistenceRequired:1b}`), `summon minecraft:skeleton ${o.x + 52} ${o.y} ${o.z} {PersistenceRequired:1b}`);
			const inicio = Date.now();
			dizer("Ana", "continua");
			dizer("Ana", "vai pra Torre");
			let saiuCom: number | undefined;
			let saiuEm = 0;
			let menor = 20;
			linhas.length = 0;
			const chegou = await ate(150, async () => {
				const e = await corpo.estado();
				if (saiuCom !== undefined) menor = Math.min(menor, e.vida);
				if (saiuCom === undefined && distancia(e, o) > 10) [saiuCom, saiuEm] = [e.vida, Date.now() - inicio];
				return novos().some((d) => d.startsWith("Ana, pronto")) || morreu() > 0;
			});
			conferir("com 5 de vida e pão, se recupera antes de viajar", chegou && morreu() === 0 && (saiuCom ?? 0) >= 12, `saiu com ${saiuCom?.toFixed(0)} de vida aos ${(saiuEm / 1000).toFixed(0)} s, no mínimo ${menor.toFixed(0)}, fugiu ${linhas.filter((l) => l.startsWith("recuando")).length} vezes, ${chegou ? "chegou" : "não chegou"} em ${((Date.now() - inicio) / 1000).toFixed(0)} s, mortes ${morreu()}`);
		},
		fracosemcomida: async () => {
			// Sem ter o que comer, busca o que há perto; sem nada perto, faz o serviço em vez de esperar para sempre.
			for (const bagas of [true, false]) {
				await comecar("cobblestone 32");
				await deDia();
				await comFome();
				dizer("Ana", "para");
				await esperar(600);
				console_("damage Golem 15");
				await esperar(400);
				const o = pes(await corpo.estado());
				if (bagas) console_(...Array.from({ length: 10 }, (_, i) => `setblock ${o.x + 15 + (i % 5) * 2} ${o.y} ${o.z + (i >> 1) % 2 * 3} minecraft:sweet_berry_bush[age=3]`));
				await esperar(500);
				const { fome } = await corpo.estado();
				const inicio = Date.now();
				dizer("Ana", "continua");
				dizer("Ana", "pega 6 dirt");
				let maior = 0;
				const terminou = await ate(240, async () => { maior = Math.max(maior, (await corpo.estado()).fome); return novos().some((d) => d.startsWith("Ana, pronto")); });
				conferir(`com 5 de vida e fome, ${bagas ? "come as bagas de perto e " : "sem nada por perto, "}termina o serviço`, terminou && morreu() === 0 && (!bagas || maior > fome), `${((Date.now() - inicio) / 1000).toFixed(0)} s, fome ${fome} → ${maior}, ${await vida()}, mortes ${morreu()}`);
			}
		},
		perdas: async () => {
			await comecar();
			dizer("Ana", "para");
			await esperar(800);
			const o = pes(await corpo.estado());
			const linha = () => linhas.filter((l) => l.startsWith("perdi "));
			const provar = async (nome: string, quer: RegExp, ...cs: string[]) => {
				await limpar();
				console_(`tp Golem ${o.x}.5 ${o.y} ${o.z}.5`);
				await esperar(2_500);
				linhas.length = 0;
				const antes = gerente.mortes;
				console_(...cs);
				const veio = await ate(45, () => linha().length > 0);
				conferir(`diário: ${nome}`, veio && quer.test(linha()[0]!) && linha().length <= 2, linha().join(" | ") || "nenhuma linha");
				if (/fogo|cacto/.test(nome)) conferir(`${nome}: sai de perto antes de morrer`, (await corpo.estado()).vida >= 8 && gerente.mortes === antes, await vida());
				console_("kill @e[type=!player]", `fill ${o.x - 3} ${o.y} ${o.z - 3} ${o.x + 3} ${o.y + 3} ${o.z + 3} minecraft:air`);
			};
			await provar("queda", /queda de \d+ blocos$/, `tp Golem ${o.x}.5 ${o.y + 9} ${o.z}.5`);
			await provar("zumbi", /zombie/, ...["~1.2 ~ ~", "~-1.2 ~ ~", "~ ~ ~1.2"].map((p) => `execute at Golem run summon minecraft:zombie ${p} {attributes:[{id:"minecraft:max_health",base:60}],Health:60f}`));
			await provar("fogo", /fogo/, `setblock ${o.x} ${o.y} ${o.z} minecraft:fire`);
			await provar("cacto", /cacto/, `setblock ${o.x + 1} ${o.y - 1} ${o.z} minecraft:sand`, `setblock ${o.x + 1} ${o.y} ${o.z} minecraft:cactus`, `tp Golem ${o.x}.72 ${o.y} ${o.z}.5`);
			await provar("fome", /fome/, "effect give Golem minecraft:hunger 40 255");
			await limpar();
		},
		prisao: async () => {
			await comecar();
			const o = pes(await corpo.estado());
			console_(`fill ${o.x - 2} ${o.y - 1} ${o.z - 2} ${o.x + 2} ${o.y + 3} ${o.z + 2} minecraft:bedrock hollow`, `setblock ${o.x + 12} ${o.y} ${o.z} minecraft:oak_log`,
				`spawnpoint Golem ${o.x + 8} ${o.y} ${o.z}`);
			await esperar(1_000);
			dizer("Ana", "pega 1 oak log");
			const saiu = await ate(280, () => novos().some((d) => d.startsWith("Ana, pronto")));
			conferir("preso em rocha indestrutível, usa /kill só no fim", saiu && morreu() === 1 && novos().includes("/kill"), `mortes ${morreu()}`);
		},
	};
	// Repetir um nome em --so repete o caso: serve para achar falhas que só aparecem às vezes.
	for (const nome of values.so?.split(",") ?? Object.keys(situacoes)) {
		if (!situacoes[nome]) throw new Error(`situação desconhecida: ${nome}`);
		await situacoes[nome]();
	}

	clearInterval(retrato);
	gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	falhas++;
	console.error("FALHOU:", (e as Error).message);
} finally {
	diario.end();
	if (clientes) fechar(clientes);
	await desligar(servidor);
}
process.exitCode = falhas === 0 ? 0 : 1;
