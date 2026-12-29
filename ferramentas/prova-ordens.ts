/**
 * Prova da fase 2: 20 ordens variadas pelo chat, `para` em até 1 segundo, queda no meio do trabalho
 * e a API fora do ar. Tudo em mundos normais, e cada resultado é conferido no jogo, nunca pelo que o
 * Golem responde.
 *
 *   npm run prova:ordens                              tudo, em 4 mundos ao mesmo tempo (vagas 1 a 4)
 *   npm run prova:ordens -- --grupo servico --vaga 1  só um grupo: servico, mundo, controle ou sem-ia
 *   npm run prova:ordens -- --grupo mundo --so onde,cama
 *   npm run prova:ordens -- --grupo controle --so para:seguindo,para:caçando
 *   npm run prova:ordens -- --ia real                 GASTA: usa a credencial da Claude deste computador
 *
 * Com a IA de mentira, que é o padrão, as frases livres só provam que o pedido vai e volta. Quem prova
 * que ele entende o que ouve é a de verdade.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA, type Ordem } from "@golem/cerebro";
import type { Pos } from "@golem/corpo";
import { distancia, mais, noPlano, pes, tenho } from "@golem/habilidades";
import { marcados, Memoria, preferencias } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "../apps/golem/src/fila.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { IADeMentira } from "./ia-de-mentira.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const GRUPOS = ["servico", "mundo", "controle", "sem-ia"] as const;
type Grupo = (typeof GRUPOS)[number];
/** Quantas das 20 ordens cada grupo faz. Um grupo que nem terminou conta como falha de todas. */
const ORDENS: Readonly<Record<Grupo, number>> = { servico: 10, mundo: 10, controle: 0, "sem-ia": 0 };
const MINIMO = 17;

const { values } = parseArgs({ options: {
	grupo: { type: "string" }, vaga: { type: "string", default: "1" }, so: { type: "string" }, semente: { type: "string", default: "321" },
	ia: { type: "string", default: "mentira" },
	/** Arquivo com o que iria no campo "ia" do data/golem.json: outro serviço no lugar da Claude. */
	"config-ia": { type: "string" },
	/** Quanto a API fica fora do ar. O plano pede 10; menos serve só para testar a prova. */
	minutos: { type: "string", default: "10" },
} });
if (values.ia !== "mentira" && values.ia !== "real") throw new Error("--ia aceita mentira ou real");
if (values.grupo !== undefined && !GRUPOS.includes(values.grupo as Grupo)) throw new Error(`--grupo aceita ${GRUPOS.join(", ")}`);
if (values.so && !values.grupo) throw new Error("--so precisa de --grupo");
const REAL = values.ia === "real";
/** O mesmo que vai em `ia` no `data/golem.json`, para provar com outro serviço no lugar da Claude. */
const IA_REAL = values["config-ia"] ? JSON.parse(await readFile(values["config-ia"], "utf8")) : {};
const AVISO = REAL ? "IA DE VERDADE" : "IA DE MENTIRA: as frases livres não provam que ele entende";

interface Resultado { nome: string; tipo: "ordem" | "livre" | "outro"; passou: boolean; detalhe: string; segundos: number }
const arquivoDe = (g: string, vaga: number) => join(TESTE, "diarios", `ordens-${g}-${vaga}.json`);

if (values.grupo) await rodarGrupo(values.grupo as Grupo, Number(values.vaga));
else await rodarTudo();

async function rodarTudo(): Promise<void> {
	console.log(`${AVISO}\n`);
	await Promise.all(GRUPOS.map(async (g, i) => {
		await rm(arquivoDe(g, i + 1), { force: true });
		// Um atrás do outro: quatro mundos nascendo juntos ocupam o processador inteiro.
		await esperar(i * 15_000);
		const p = spawn(process.execPath, [import.meta.filename, "--grupo", g, "--vaga", String(i + 1), "--ia", values.ia, "--minutos", values.minutos, "--semente", values.semente, ...(values["config-ia"] ? ["--config-ia", values["config-ia"]] : [])], { stdio: ["ignore", "pipe", "inherit"] });
		createInterface({ input: p.stdout! }).on("line", (l) => console.log(`[${g}] ${l}`));
		await new Promise((ok) => p.once("exit", ok));
	}));

	const todos: Resultado[] = [];
	const incompletos: string[] = [];
	for (const [i, g] of GRUPOS.entries()) {
		const arquivo = arquivoDe(g, i + 1);
		const r = existsSync(arquivo) ? (JSON.parse(await readFile(arquivo, "utf8")) as { terminou: boolean; resultados: Resultado[] }) : undefined;
		if (!r?.terminou) incompletos.push(g);
		todos.push(...(r?.resultados ?? []));
	}
	const total = Object.values(ORDENS).reduce((a, b) => a + b);
	const certas = (tipo: Resultado["tipo"]) => todos.filter((r) => r.tipo === tipo && r.passou).length;
	const de = (tipo: Resultado["tipo"]) => todos.filter((r) => r.tipo === tipo).length;
	const ordens = certas("ordem") + certas("livre");
	console.log(`\n${AVISO}`);
	console.log(`Ordens: ${ordens} de ${total} (mínimo ${MINIMO}). Comandos: ${certas("ordem")} de ${de("ordem")}; frases livres: ${certas("livre")} de ${de("livre")}.`);
	console.log(`Para, queda e sem IA: ${certas("outro")} de ${de("outro")}.`);
	for (const r of todos.filter((x) => !x.passou)) console.log(`✖ ${r.nome}: ${r.detalhe}`);
	if (incompletos.length > 0) console.log(`Não terminaram: ${incompletos.join(", ")}`);
	process.exitCode = ordens >= MINIMO && certas("outro") === de("outro") && incompletos.length === 0 ? 0 : 1;
}

async function rodarGrupo(grupo: Grupo, vaga: number): Promise<void> {
	const DONOS: Dono[] = ["Ana", "Beto"].map((nome) => ({ nome, uuid: uuidOffline(nome) }));
	const resultados: Resultado[] = [];
	const real = REAL && grupo !== "sem-ia";
	const ia = new IADeMentira();
	// Com a IA de verdade, a de mentira nem liga: nenhuma resposta pronta pode entrar por engano.
	if (!real) await ia.ligar();
	// Neste grupo a API precisa cair e voltar na hora certa, e isso só a de mentira faz.
	if (!real) ia.isolar();
	let mundo: MundoDeTeste | undefined;
	let terminou = false;
	try {
		const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
		const m = mundo = await MundoDeTeste.abrir({ vaga, semente: values.semente, diario: `ordens-${grupo}-${vaga}`, jogadores: ["Ana", "Beto"], donos: ["Ana", "Beto"] });
		m.anotar(AVISO);
		await esperar(5_000);

		const { corpo } = m;
		const ana = m.jogador("Ana");
		const dizer = (frase: string, quem = ana) => { m.anotar(`${quem.nome}: ${frase}`); quem.falar(`@golem ${frase}`); };
		const conferir = (tipo: Resultado["tipo"], nome: string, passou: boolean, detalhe = "", inicio = Date.now()) => {
			resultados.push({ nome, tipo, passou, detalhe, segundos: Math.round((Date.now() - inicio) / 1000) });
			m.anotar(`== ${nome}: ${passou ? "passou" : "FALHOU"} ${detalhe}`);
			console.log(`${passou ? "✔" : "✖"} ${nome}${detalhe ? ` (${detalhe})` : ""}`);
		};
		const escolhidos = values.so?.split(",");
		const vale = (nome: string) => !escolhidos || escolhidos.includes(nome);
		const golem = () => corpo.estado();
		const conta = async (item: string) => (await corpo.inventario()).filter((p) => p.item === item || (item.startsWith("_") && p.item.endsWith(item))).reduce((s, p) => s + p.quantidade, 0);
		const longeDe = async (nome: string) => distancia(await golem(), await m.posicao(nome));

		/** Leva o Golem para um chão firme ainda não mexido, com a dona ao lado, e devolve onde ficou. */
		const praca = await golem();
		let lugares = 0;
		async function lugarNovo(): Promise<Pos> {
			for (let i = 0; i < 12; i++) {
				// Em espiral: nunca longe demais e sem repetir terreno.
				const volta = ++lugares * 1.3;
				const x = Math.round(praca.x + Math.cos(volta) * lugares * 14);
				const z = Math.round(praca.z + Math.sin(volta) * lugares * 14);
				const r = await m.perguntar(`spreadplayers ${x} ${z} 0 12 false Golem`, /Spread 1 |Could not spread/);
				if (!r[0].startsWith("Spread")) continue;
				await porPerto("Ana", 5);
				await esperar(2_500);
				return pes(await golem());
			}
			throw new Error("não achei terreno firme");
		}
		/** Ana dá uns passos até o que jogaram para ela, como qualquer pessoa faria. */
		async function apanhar(): Promise<void> {
			m.comando("execute at Ana run tp Ana @e[type=item,distance=..5,sort=nearest,limit=1]");
			await esperar(400);
		}
		/** Põe um jogador na superfície, a tantos blocos do Golem. */
		async function porPerto(nome: string, dx: number, dz = 0): Promise<void> {
			m.comando(`execute at Golem positioned ~${dx} ~ ~${dz} positioned over motion_blocking_no_leaves run tp ${nome} ~ ~ ~`);
			await esperar(600);
		}

		/** Um monte ao lado dele, para o caso não depender do que há naquele terreno. */
		const monte = (bloco: string) => (p: Pos): void => m.comando(`fill ${p.x + 3} ${p.y} ${p.z - 3} ${p.x + 8} ${p.y + 3} ${p.z + 3} ${bloco}`);

		/** Quando o programa mandou o corpo agir pela última vez, e se ele ainda está quebrando um bloco. */
		const corpoAgiu = { em: 0, quebrando: false };
		if (grupo === "servico" || grupo === "mundo") await fazerOrdens(grupo);
		else if (grupo === "controle") {
			if (!escolhidos || escolhidos.some((s) => s.startsWith("para"))) await provarPara();
			if (vale("queda")) await provarQueda();
		} else await provarSemIA();
		terminou = true;

		/** Um Golem pronto neste mundo, no modo ajudante a não ser que o caso peça outro. */
		function criarGolem(modo: "ajudante" | "autonomo" = "ajudante", intervaloRevisao?: number) {
			const memoria = new Memoria(":memory:");
			const ditos: string[] = [];
			const registrar = (t: string) => m.anotar(t);
			const cerebro = new CerebroClaude({
				config: lerConfigIA(real ? { ...IA_REAL, tetos: { hora: 0.5, dia: 2 } } : { tetos: { hora: 1000, dia: 1000, vidaPropriaDia: 1000 } }),
				jogo, registrar, arquivoDeGasto: join(TESTE, "diarios", `gasto-${values.ia}-${grupo}.json`), ...(real ? {} : { baseURL: ia.url }),
			});
			const gerente = new Gerente({ corpo, memoria, jogo, donos: DONOS, modo, cerebro, registrar, ...(intervaloRevisao ? { intervaloRevisao } : {}) });
			gerente.avisos((a) => { if (a.tipo === "fala") { ditos.push(a.texto); m.anotar(`disse: ${a.texto}`); } });
			const rodando = gerente.rodar();
			return { memoria, gerente, cerebro, ditos, fechar: async () => { gerente.encerrar(); await rodando; memoria.fechar(); } };
		}

		async function fazerOrdens(qual: "servico" | "mundo"): Promise<void> {
			const g = criarGolem();
			const { gerente, memoria, ditos } = g;
			const fila = () => gerente.fila.itens.length;
			interface Caso {
				frase: string;
				/** Só nas frases livres: o que a IA de mentira responde. */
				ia?: Ordem[] | { complexa: Ordem[] };
				itens?: string[];
				/** Continua no lugar do caso anterior. */
				aqui?: boolean;
				preparar?: (p: Pos) => Promise<void> | void;
				/** Depois da frase, antes de conferir. */
				durante?: () => Promise<void>;
				prazo?: number;
				certo: () => Promise<boolean> | boolean;
				/** O que mostrar quando falha. */
				ficou: () => Promise<string> | string;
			}
			const trabalho = (item: string, quantidade: number, modo: "ter" | "fazer" = "fazer"): Ordem => ({ tipo: "trabalho", tarefa: { tipo: "obter", modo, item, quantidade, entregar: true } });
			const comAna = async (...itens: string[]) => {
				await apanhar();
				return (await Promise.all(itens.map((i) => m.quantos("Ana", i)))).reduce((a, b) => a + b);
			};
			let antes = 0;
			let ponto: Pos = { x: 0, y: 0, z: 0 };
			const MESA = ["crafting_table 1"];

			const servico: Record<string, Caso> = {
				vem: {
					frase: "vem", preparar: () => porPerto("Ana", 28, 10),
					certo: async () => await longeDe("Ana") <= 5, ficou: async () => `a ${(await longeDe("Ana")).toFixed(1)} blocos`,
				},
				segue: {
					frase: "me segue",
					durante: async () => {
						for (let i = 0; i < 10; i++) {
							m.comando("execute at Ana positioned ~3 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
							await esperar(1_000);
						}
					},
					prazo: 15, certo: async () => await longeDe("Ana") <= 5, ficou: async () => `a ${(await longeDe("Ana")).toFixed(1)} blocos depois de ela andar 30`,
				},
				troncos: {
					frase: "pega 3 troncos de carvalho", preparar: () => plantar(8), certo: async () => await conta("oak_log") >= 3, ficou: async () => `${await conta("oak_log")} troncos`,
				},
				picareta: {
					frase: "faz uma picareta de pedra", itens: [...MESA, "cobblestone 8", "stick 6"],
					// Pela política de estoque, pode fazer mais uma, de reserva.
					certo: async () => [1, 2].includes(await conta("stone_pickaxe")), ficou: async () => `${await conta("stone_pickaxe")} picaretas`,
				},
				baus: {
					// Já tem 3: "tenha 5" completa o que falta, em vez de fazer mais 5.
					frase: "tenha 5 baús", itens: [...MESA, "chest 3", "oak_planks 64"],
					certo: async () => await conta("chest") === 5, ficou: async () => `${await conta("chest")} baús em vez de 5`,
				},
				traz: {
					frase: "me traz 5 pedregulhos", itens: ["stone_pickaxe 1"], preparar: async (p) => { monte("stone")(p); await porPerto("Ana", -12); },
					certo: async () => await comAna("cobblestone") === 5, ficou: async () => `Ana recebeu ${await comAna("cobblestone")}`,
				},
				fome: {
					frase: "tô com fome, dá um jeito nisso", itens: ["bread 8"],
					ia: [{ tipo: "trabalho", tarefa: { tipo: "entregar", item: "bread", quantidade: 4 } }],
					certo: async () => await comAna("bread", "cooked_beef", "apple") > 0, ficou: () => "Ana não recebeu comida",
				},
				machado: {
					frase: "meu machado quebrou, arranja outro pra mim", itens: [...MESA, "cobblestone 8", "stick 6", "oak_planks 8"], ia: [trabalho("stone_axe", 1)],
					certo: async () => await comAna("#axes") > 0, ficou: () => "Ana ficou sem machado",
				},
				preferencia: {
					frase: "olha, eu gosto bem mais de abeto do que de carvalho, não esquece disso", ia: [{ tipo: "preferir", texto: "gosta mais de abeto do que de carvalho" }],
					certo: () => preferencias(memoria).some((p) => /abeto|spruce/i.test(p)), ficou: () => `preferências: ${preferencias(memoria).join("; ") || "nenhuma"}`,
				},
				larga: {
					frase: "deixa pra lá aquilo que eu te pedi, mudei de ideia", ia: [{ tipo: "cancela" }],
					preparar: async (p) => {
						monte("dirt")(p);
						dizer("pega 60 terras");
						await ate(20, async () => await conta("dirt") > 0);
						m.anotar(`na fila: ${fila()}`);
					},
					durante: async () => {
						await ate(20, () => fila() === 0);
						antes = await conta("dirt");
						await esperar(5_000);
					},
					certo: async () => ditos.some((d) => d.includes("anotei")) && fila() === 0 && await conta("dirt") - antes <= 1,
					ficou: async () => `${fila()} pedidos na fila; cavou mais ${await conta("dirt") - antes}`,
				},
			};

			const marcado = (nome: string) => marcados(memoria).find((l) => l.chave.includes(nome));
			const mundo: Record<string, Caso> = {
				lembra: {
					frase: "lembra daqui como mina velha",
					preparar: async () => { await porPerto("Ana", 12); ponto = await m.posicao("Ana"); },
					certo: () => { const l = marcado("mina velha"); return l !== undefined && distancia(l, ponto) < 4; },
					ficou: () => (marcado("mina velha") ? "marcou longe de quem falou" : "não marcou"),
				},
				vai: {
					frase: "vai pra mina velha", aqui: true,
					preparar: async () => {
						m.comando(`execute at Golem positioned ~-35 ~ ~8 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~`);
						await esperar(2_500);
					},
					certo: async () => distancia(await golem(), ponto) <= 5, ficou: async () => `a ${distancia(await golem(), ponto).toFixed(1)} blocos do lugar`,
				},
				refugio: {
					frase: "esse cantinho aqui vai se chamar refúgio, anota aí", ia: [{ tipo: "marcar", nome: "refúgio" }],
					preparar: async () => { await porPerto("Ana", 10); ponto = await m.posicao("Ana"); },
					certo: () => { const l = marcado("refugio"); return l !== undefined && distancia(l, ponto) < 4; },
					ficou: () => (marcado("refugio") ? "marcou longe de quem falou" : "não marcou"),
				},
				onde: {
					frase: "onde tem ferro?",
					preparar: async (p) => {
						m.comando(`setblock ${p.x + 3} ${p.y + 2} ${p.z} iron_ore`);
						// Ele só sabe do que já viu: anda um pouco para olhar em volta.
						await ate(20, () => memoria.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: { ...p, dimensao: "overworld" }, limite: 1, raio: 48 }).length > 0);
						antes = ditos.length;
					},
					prazo: 20,
					certo: async () => (await apontado()).endsWith("iron_ore"),
					ficou: async () => `no lugar que ele disse há ${await apontado()}: ${ditos.slice(antes).join(" ")}`,
				},
				guarda: {
					frase: "guarda as coisas no baú", itens: ["chest 1", "diorite 64", "granite 64", "stone_pickaxe 1"],
					certo: async () => await conta("diorite") === 0 && await conta("stone_pickaxe") === 1 && await noBau("diorite") === 64,
					ficou: async () => `ficou com ${await conta("diorite")} dioritos; no baú há ${await noBau("diorite")}`,
				},
				depoissegue: {
					frase: "pega 3 terras e depois me segue", itens: ["iron_shovel 1"], prazo: 60,
					ia: [{ tipo: "trabalho", tarefa: { tipo: "obter", modo: "fazer", item: "dirt", quantidade: 3, entregar: false } }, { tipo: "segue" }],
					// Só vale seguir se já tem a terra: quem segue antes de pegar trocou a ordem.
					certo: async () => {
						if (await conta("dirt") < 3 || await longeDe("Ana") > 6) return false;
						await porPerto("Ana", 14);
						return ate(15, async () => await longeDe("Ana") <= 5);
					},
					ficou: async () => `com ${await conta("dirt")} terras, a ${(await longeDe("Ana")).toFixed(1)} blocos dela`,
				},
				guardamenos: {
					frase: "guarda tudo aí no baú, menos o granito", itens: ["chest 1", "diorite 64", "granite 64", "stone_pickaxe 1"],
					ia: [{ tipo: "trabalho", tarefa: { tipo: "guardar", menos: ["granite"] } }],
					// O caso anterior pode ter deixado diorito no mesmo baú.
					preparar: async () => { antes = await noBau("diorite"); },
					certo: async () => await conta("diorite") === 0 && await conta("granite") === 64 && await noBau("diorite") === antes + 64,
					ficou: async () => `ficou com ${await conta("diorite")} dioritos e ${await conta("granite")} granitos; no baú há ${await noBau("diorite")}`,
				},
				dorme: {
					frase: "dorme", itens: ["white_bed 1"], prazo: 90,
					// Monstro perto da cama impede de dormir, e aqui a prova é outra.
					preparar: async () => { m.comando("difficulty peaceful", "time set 14000"); await esperar(1_000); },
					certo: async () => Number((await m.perguntar("time query day", /day is at (\d+)/i))[1]) % 24_000 < 3_000, ficou: () => "a noite não passou",
				},
				mantem: {
					frase: "mantém 6 tochas", itens: ["coal 6", "stick 8"],
					certo: async () => (await gerente.retrato()).metas.torch === 6 && await conta("torch") >= 6,
					ficou: async () => `meta ${(await gerente.retrato()).metas.torch ?? "nenhuma"}, ${await conta("torch")} tochas`,
				},
				mina: {
					frase: "preciso me preparar pra descer na mina", itens: [...MESA, "cobblestone 12", "stick 12", "coal 6", "bread 6"], prazo: 150,
					ia: { complexa: [trabalho("stone_pickaxe", 1), trabalho("torch", 8), { tipo: "trabalho", tarefa: { tipo: "entregar", item: "bread", quantidade: 4 } }] },
					certo: async () => await comAna("#pickaxes") > 0 && await comAna("torch") > 0,
					ficou: async () => `Ana tem ${await comAna("#pickaxes")} picaretas, ${await comAna("torch")} tochas`,
				},
				churrasco: {
					frase: "aqueles bichos ali dariam um belo churrasco", itens: ["iron_sword 1", "furnace 1", "coal 4"], prazo: 150, ia: [{ tipo: "trabalho", tarefa: { tipo: "cacar", bicho: "pig", quantidade: 2 } }],
					preparar: async () => {
						m.comando(...[7, 8, 9].map((x) => `execute at Golem positioned ~${x} ~ ~3 positioned over motion_blocking_no_leaves run summon pig ~ ~ ~`));
						antes = await m.placar("Golem", "minecraft.killed:minecraft.pig");
						await esperar(1_000);
					},
					// Um porco só já pode dar três carnes. O que vale é a carne assada na mão de quem pediu.
					certo: async () => await m.placar("Golem", "minecraft.killed:minecraft.pig") > antes && await comAna("cooked_porkchop") > 0,
					ficou: async () => `caçou ${await m.placar("Golem", "minecraft.killed:minecraft.pig") - antes} porcos, e Ana ficou com ${await comAna("cooked_porkchop")} carnes assadas`,
				},
				cama: {
					frase: "vai escurecer e eu não tenho onde deitar", itens: [...MESA, "white_wool 3", "oak_planks 3"], ia: [trabalho("white_bed", 1)],
					certo: async () => await comAna("#beds") > 0, ficou: () => "Ana ficou sem cama",
				},
			};
			/** O bloco que está mesmo no lugar da última resposta. */
			async function apontado(): Promise<string> {
				const r = /(-?\d+)[ ,]+(-?\d+)[ ,]+(-?\d+)/.exec(ditos.slice(antes).join(" "));
				if (!r) return "nada";
				return (await corpo.blocos([{ x: Number(r[1]), y: Number(r[2]), z: Number(r[3]) }]))[0]!.id;
			}
			async function noBau(item: string): Promise<number> {
				const baus = (await corpo.varrer(2)).pontos.filter((p) => p.recipiente);
				let n = 0;
				for (const b of baus) {
					const r = await m.perguntar(`data get block ${b.x} ${b.y} ${b.z} Items`, /block data: (.*)|Found no elements|not a block entity/);
					for (const x of (r[1] ?? "").matchAll(/\{[^{}]*\}/g)) if (x[0].includes(`"minecraft:${item}"`)) n += Number(/count: (\d+)/.exec(x[0])?.[1] ?? 1);
				}
				return n;
			}

			const casos = qual === "servico" ? servico : mundo;
			for (const c of Object.values(casos)) if (c.ia) ia.roteiro.set(c.frase, c.ia);
			for (const [nome, c] of Object.entries(casos)) {
				if (!vale(nome)) continue;
				const inicio = Date.now();
				const tipo = c.ia ? "livre" : "ordem";
				try {
					dizer("para");
					dizer("cancela");
					await ate(5, () => gerente.pausado && fila() === 0);
					for (const item of Object.keys((await gerente.retrato()).metas)) dizer(`mantém 0 ${item}`);
					m.comando("time set day", "weather clear", "difficulty normal", "clear Golem", "clear Ana", "effect give Golem instant_health 1 10", "effect give Golem saturation 1 20");
					if (!c.aqui) await lugarNovo();
					m.comando(...(c.itens ?? []).map((i) => `give Golem ${i}`));
					dizer("continua");
					await ate(5, () => !gerente.pausado);
					await esperar(1_000);
					await c.preparar?.(pes(await golem()));
					const chamadas = ia.chamadas.length;
					const falado = ditos.length;
					dizer(c.frase);
					await c.durante?.();
					// Primeiro o pedido precisa ser entendido; depois, sair da fila. Só então a conta vale.
					let acabou = 0;
					await ate(c.prazo ?? 100, async () => {
						if (fila() === 0 && await c.certo()) return true;
						// Se ele já deu o assunto por encerrado, não adianta esperar o prazo inteiro.
						if (fila() > 0 || !ditos.slice(falado).some((d) => /, (pronto|não consegui)/.test(d))) acabou = 0;
						else acabou ||= Date.now();
						return acabou > 0 && Date.now() - acabou > 10_000;
					});
					await esperar(1_000);
					const passou = await c.certo() && fila() === 0;
					const usouIA = !real && ia.chamadas.length > chamadas;
					if (tipo === "ordem" && usouIA) conferir(tipo, nome, false, "o código não entendeu a frase e perguntou à IA", inicio);
					else conferir(tipo, nome, passou, passou ? "" : `${await c.ficou()}${fila() > 0 ? `; ${fila()} na fila` : ""}`, inicio);
				} catch (e) {
					conferir(tipo, nome, false, `a prova quebrou: ${(e as Error).message}`, inicio);
				}
			}
			await g.fechar();
		}

		/** Carvalhos prontos, para a prova não depender do que nasceu ali. */
		async function plantar(dx: number): Promise<void> {
			for (const [x, z] of [[dx, 0], [dx, 5], [-dx, 0]] as const) {
				m.comando(`execute at Golem positioned ~${x} ~ ~${z} positioned over motion_blocking_no_leaves run fill ~ ~-1 ~ ~ ~-1 ~ dirt`,
					`execute at Golem positioned ~${x} ~ ~${z} positioned over motion_blocking_no_leaves run place feature oak ~ ~ ~`);
			}
			await esperar(1_000);
		}

		function vigiarCorpo(): void {
			for (const nome of ["ir", "atacar", "colocar", "usarEm", "largar", "abrir", "clicar", "quebrar"] as const) {
				const original = corpo[nome].bind(corpo) as (...a: unknown[]) => Promise<unknown>;
				Object.assign(corpo, { [nome]: (...a: unknown[]) => {
					corpoAgiu.em = Date.now();
					if (nome === "quebrar") corpoAgiu.quebrando = true;
					return original(...a);
				} });
			}
			const parar = corpo.pararDeQuebrar.bind(corpo);
			corpo.pararDeQuebrar = async () => { await parar(); corpoAgiu.quebrando = false; };
		}

		async function provarPara(): Promise<void> {
			vigiarCorpo();
			const g = criarGolem();
			const { gerente } = g;
			const andando = async () => (await corpo.navegacao()).ativa;
			const faz = (o: string) => () => gerente.atividade.includes(o);
			const situacoes: { nome: string; itens?: string[]; preparar?: (p: Pos) => Promise<void> | void; frase: string; comecou: () => Promise<boolean> | boolean; junto?: () => void }[] = [
				{ nome: "andando até quem chamou", preparar: () => porPerto("Ana", 40), frase: "vem", comecou: andando },
				{ nome: "andando até um lugar", preparar: async () => { await porPerto("Ana", 40, 15); dizer("lembra daqui como destino"); await esperar(1_500); }, frase: "vai pra destino", comecou: andando },
				{ nome: "cavando terra", preparar: monte("dirt"), frase: "pega 60 terras", comecou: async () => await conta("dirt") >= 2 },
				{
					nome: "minerando pedra", itens: ["stone_pickaxe 1"], frase: "pega 60 pedregulhos", comecou: async () => await conta("cobblestone") >= 2,
					preparar: monte("stone"),
				},
				{ nome: "cortando árvore", preparar: () => plantar(6), frase: "pega 20 troncos de carvalho", comecou: async () => await conta("oak_log") >= 1 },
				{
					nome: "caçando", itens: ["wooden_sword 1"], frase: "caça 5 vacas", comecou: async () => await m.placar("Golem", "minecraft.custom:minecraft.damage_dealt") > 0,
					preparar: () => m.comando(...[8, 9, 10, 11, 12, 13].map((x) => `execute at Golem positioned ~${x} ~ ~ positioned over motion_blocking_no_leaves run summon cow ~ ~ ~`)),
				},
				{
					// Defender-se vale mesmo parado. Por isso o monstro some junto com a ordem.
					nome: "lutando no meio do trabalho", itens: ["wooden_sword 1"], preparar: monte("dirt"), frase: "pega 60 terras",
					comecou: async () => {
						if (await conta("dirt") === 0) return false;
						m.comando("execute at Golem positioned ~5 ~ ~ positioned over motion_blocking_no_leaves run summon zombie ~ ~ ~ {equipment:{head:{id:\"minecraft:stone_button\",count:1}}}");
						const bateu = await m.placar("Golem", "minecraft.custom:minecraft.damage_dealt");
						return ate(12, async () => await m.placar("Golem", "minecraft.custom:minecraft.damage_dealt") > bateu);
					},
					junto: () => m.comando("kill @e[type=zombie]"),
				},
				{ nome: "na fornalha", itens: ["stone_pickaxe 1", "furnace 1", "raw_iron 8", "coal 4"], frase: "pega 8 barras de ferro", comecou: async () => await conta("raw_iron") === 0 },
				{ nome: "seguindo", frase: "me segue", comecou: async () => { await porPerto("Ana", 14); return ate(4, andando); } },
				{ nome: "explorando", frase: "explora por aí", comecou: andando },
			];
			for (const s of situacoes) {
				if (!vale("para") && !vale(`para:${s.nome}`)) continue;
				const inicio = Date.now();
				try {
					dizer("para");
					dizer("cancela");
					await ate(5, () => gerente.pausado && gerente.fila.itens.length === 0);
					m.comando("time set day", "clear Golem", "kill @e[type=!player]", "effect give Golem instant_health 1 10", "effect give Golem saturation 1 20");
					const p = await lugarNovo();
					m.comando(...(s.itens ?? []).map((i) => `give Golem ${i}`));
					dizer("continua");
					await ate(5, () => !gerente.pausado);
					await s.preparar?.(p);
					await esperar(800);
					dizer(s.frase);
					if (!(await ate(45, s.comecou))) {
						conferir("outro", `para ${s.nome}`, false, `não chegou à situação: ${gerente.atividade}`, inicio);
						m.anotar(`ele ${JSON.stringify(await golem())}; indo ${JSON.stringify(await corpo.navegacao())}; perto ${JSON.stringify((await corpo.entidades(24)).slice(0, 8).map((x) => [x.tipo, pes(x), Math.round(x.distancia)]))}`);
						continue;
					}
					// Pega cada situação em um ponto diferente.
					await esperar(Math.random() * 1_200);
					s.junto?.();
					const ms = await medirParada();
					conferir("outro", `para ${s.nome}`, ms.parou <= 1_000 && !ms.continuou && gerente.pausado, `${ms.parou} ms${ms.continuou ? `; depois de 1 s ainda ${ms.continuou}` : ""}`, inicio);
				} catch (e) {
					conferir("outro", `para ${s.nome}`, false, `a prova quebrou: ${(e as Error).message}`, inicio);
				}
			}
			await g.fechar();
		}

		/** Diz `para` no chat e observa o corpo por 4 segundos. O tempo conta desde que a mensagem saiu. */
		async function medirParada(): Promise<{ parou: number; continuou: string }> {
			const dano = () => m.placar("Golem", "minecraft.custom:minecraft.damage_dealt");
			const quebrados = async () => {
				const blocos = ["stone", "cobblestone", "dirt", "grass_block", "oak_log", "sand", "gravel"];
				let n = 0;
				for (const b of blocos) n += await m.placar("Golem", `minecraft.mined:minecraft.${b}`);
				return n;
			};
			await quebrados();
			let anterior = await golem();
			const pediu = Date.now();
			let mexeu = pediu;
			let sinal = "";
			dizer("para");
			const placares = (async () => {
				await esperar(1_000);
				const antes = [await dano(), await quebrados()] as const;
				await esperar(2_200);
				return [await dano() > antes[0] ? "batia" : "", await quebrados() > antes[1] ? "quebrava blocos" : ""].filter(Boolean).join(" e ");
			})();
			while (Date.now() - pediu < 4_000) {
				const [e, n, j, vizinhos] = await Promise.all([golem(), corpo.navegacao(), corpo.janela(), corpo.entidades(1.5)]);
				// Bicho encostado empurra devagar, e isso não é ele andando.
				const empurrado = vizinhos.some((v) => v.especie !== "item") && !n.ativa && distancia(e, anterior) < 0.12;
				const andou = empurrado ? 0 : distancia(e, anterior);
				const sinais = [n.ativa && "navegava", j.aberta && "tela aberta", corpoAgiu.quebrando && "quebrava", andou > 0.03 && `andou ${andou.toFixed(2)} (altura ${(e.y - anterior.y).toFixed(2)}${e.naAgua ? ", na água" : ""})`].filter(Boolean);
				if (sinais.length > 0) {
					mexeu = Date.now();
					sinal = sinais.join(", ");
				}
				anterior = e;
				await esperar(40);
			}
			if (corpoAgiu.em > mexeu) sinal = "recebeu uma ordem do programa";
			const parou = Math.max(mexeu, corpoAgiu.em) - pediu;
			const perto = (await corpo.entidades(3)).map((x) => x.tipo);
			m.anotar(`último sinal de movimento em ${parou} ms: ${sinal || "nenhum"}; perto dele: ${perto.join(", ") || "ninguém"}`);
			return { parou, continuou: await placares };
		}

		/**
		 * O programa de verdade, em outro processo, é morto sem aviso e aberto de novo. O corpo continua
		 * no jogo o tempo todo, como em uma queda real.
		 */
		async function provarQueda(): Promise<void> {
			const beto = m.jogador("Beto");
			const banco = join(RAIZ, "data", "mundos", `${await corpo.mundo()}.db`);
			const porta = join(RAIZ, "data", "porta.json");
			const config = join(TESTE, `golem-${vaga}.json`);
			await writeFile(config, JSON.stringify({ ponte: join(m.pastaDoCliente, "config", "mcpfabric.config.json"), golem: "Golem", donos: DONOS }));
			const limpar = async () => { for (const fim of ["", "-wal", "-shm"]) await rm(banco + fim, { force: true, maxRetries: 10, retryDelay: 200 }); };
			const programa = async (): Promise<ChildProcess> => {
				const p = spawn(process.execPath, [join(RAIZ, "apps/golem/src/main.ts"), "--config", config, "--modo", "ajudante", "--sem-ia"], { stdio: ["ignore", "pipe", "pipe"] });
				const abriu = new Promise<void>((ok, falha) => {
					p.once("exit", (c) => falha(new Error(`o programa fechou sozinho (código ${c})`)));
					createInterface({ input: p.stderr! }).on("line", (l) => m.anotar(`programa: ${l}`));
					createInterface({ input: p.stdout! }).on("line", (l) => { m.anotar(`programa: ${l}`); if (/no modo/.test(l)) ok(); });
				});
				await abriu;
				// Só ouve o que for dito depois de a escuta começar.
				await esperar(1_500);
				return p;
			};
			const matar = async (p: ChildProcess) => {
				if (p.exitCode !== null || p.signalCode !== null) return;
				const saiu = new Promise((ok) => p.once("exit", ok));
				p.kill("SIGKILL");
				await saiu;
			};
			const naFila = (): number => {
				const db = new DatabaseSync(banco, { readOnly: true });
				try {
					const l = db.prepare("SELECT valor FROM estado WHERE chave = 'fila'").get() as { valor: string } | undefined;
					return l ? (JSON.parse(l.valor) as { itens: unknown[] }).itens.length : 0;
				} finally { db.close(); }
			};
			const PA = ["crafting_table 1", "stick 12", "oak_planks 1"];
			const momentos: { nome: string; itens: string[]; preparar?: (p: Pos) => void; frase: string; hora: () => Promise<boolean>; certo: () => Promise<boolean>; ficou: () => Promise<string> }[] = [
				{
					// Terra vem uma a uma. Se recomeçasse do zero, passaria de 14.
					nome: "coletando", itens: PA, preparar: monte("dirt"), frase: "pega 10 terras", hora: async () => await conta("dirt") >= 5,
					certo: async () => { const n = await conta("dirt"); return n >= 10 && n <= 13; }, ficou: async () => `${await conta("dirt")} terras em vez de 10`,
				},
				{
					nome: "fabricando", itens: [...PA, "cobblestone 24"], frase: "faz 4 machados de pedra", hora: async () => await conta("stone_axe") >= 1,
					certo: async () => await conta("stone_axe") === 4, ficou: async () => `${await conta("stone_axe")} machados em vez de 4`,
				},
				{
					nome: "entregando", itens: [...PA, "cobblestone 30"], frase: "me entrega 20 pedregulhos", hora: async () => await conta("cobblestone") < 30,
					certo: async () => (await apanhar(), await m.quantos("Ana", "cobblestone")) === 20 && await conta("cobblestone") === 10,
					ficou: async () => `Ana recebeu ${await m.quantos("Ana", "cobblestone")} em vez de 20; ele ficou com ${await conta("cobblestone")} na mochila, e o servidor conta ${await m.quantos("Golem", "cobblestone")} com o cursor`,
				},
			];
			if (existsSync(porta) && await fetch((JSON.parse(await readFile(porta, "utf8")) as { endereco: string }).endereco).then(() => true, () => false)) {
				throw new Error("feche o Golem antes: a prova da queda usa o programa de verdade");
			}
			for (const q of momentos) {
				const inicio = Date.now();
				let p: ChildProcess | undefined;
				try {
					m.comando("time set day", "clear Golem", "clear Ana", "kill @e[type=!player]", "effect give Golem saturation 1 20");
					const lugar = await lugarNovo();
					q.preparar?.(lugar);
					m.comando(...q.itens.map((i) => `give Golem ${i}`));
					await esperar(800);
					await limpar();
					p = await programa();
					dizer(q.frase);
					await esperar(600);
					// O pedido de outro dono, esperando a vez, também não pode sumir nem ser feito duas vezes.
					dizer("faz uma pá de madeira", beto);
					if (!(await ate(60, q.hora, 40))) throw new Error("não chegou ao momento da queda");
					await matar(p);
					m.anotar("programa morto");
					await esperar(3_000);
					p = await programa();
					const pa = () => conta("wooden_shovel");
					await ate(120, () => naFila() === 0);
					// Um pedido repetido apareceria agora.
					await esperar(4_000);
					const ok = naFila() === 0 && await q.certo() && await pa() === 1;
					conferir("outro", `queda ${q.nome}`, ok, ok ? "" : `${await q.ficou()}; ${await pa()} pás em vez de 1; ${naFila()} na fila`, inicio);
				} catch (e) {
					conferir("outro", `queda ${q.nome}`, false, `a prova quebrou: ${(e as Error).message}`, inicio);
				} finally {
					if (p) await matar(p);
				}
			}
			await limpar();
			// Morto sem aviso, o programa deixa este arquivo para trás.
			await rm(porta, { force: true });
			await rm(config, { force: true });
		}

		async function provarSemIA(): Promise<void> {
			const FRASE = "o que você acha de darmos uma volta?";
			ia.roteiro.set(FRASE, [{ tipo: "responder", texto: "Boa ideia." }]);
			// Uma revisão por minuto, em vez de uma a cada 10, para dar para ver a falta que ela faz.
			const g = criarGolem("autonomo", 60_000);
			const { gerente, ditos } = g;
			const inicio = Date.now();
			const usou = await ate(120, () => ia.chamadas.some((c) => c.tipo === "revisao"));
			conferir("outro", "usa a IA enquanto ela existe", usou, `${ia.chamadas.length} chamadas`, inicio);

			await ia.desligar();
			m.anotar("API desligada");
			const chegaram = ia.chamadas.length;
			const minutos = Number(values.minutos);
			let produtivos = 0;
			let respondeu = false;
			let obedeceu = false;
			for (let i = 1; i <= minutos; i++) {
				const de = { onde: await golem(), itens: JSON.stringify([...await tenho(gerente.ctx)].sort()) };
				const fim = Date.now() + 60_000;
				let andou = 0;
				if (i === 2 || minutos === 1) {
					const antes = ditos.length;
					dizer(FRASE);
					respondeu = await ate(25, () => ditos.length > antes);
				} else if (i === 3) {
					const tinha = await conta("dirt");
					dizer("pega 2 terras");
					obedeceu = await ate(55, async () => await conta("dirt") >= tinha + 2);
				}
				while (Date.now() < fim) {
					andou = Math.max(andou, noPlano(de.onde, await golem().catch(() => de.onde)));
					await esperar(1_000);
				}
				const mudou = JSON.stringify([...await tenho(gerente.ctx)].sort()) !== de.itens;
				if (mudou || andou >= 10) produtivos++;
				m.anotar(`-- minuto ${i} sem IA: ${mudou ? "inventário mudou" : "mesmo inventário"}, andou até ${andou.toFixed(0)} blocos; ${gerente.atividade}; mortes ${gerente.mortes}`);
			}
			conferir("outro", `continua trabalhando ${minutos} min sem a API`, produtivos >= Math.ceil(minutos * 0.9) && ia.chamadas.length === chegaram, `progresso em ${produtivos} de ${minutos} minutos`, inicio);
			conferir("outro", "sem a API, explica que não entendeu a frase livre", respondeu, ditos.at(-1) ?? "");
			if (minutos >= 3) conferir("outro", "sem a API, ainda faz o que o código entende", obedeceu);

			await ia.ligar();
			m.anotar("API de volta");
			const volta = Date.now();
			// Depois de várias falhas ele espera até 5 minutos para tentar de novo.
			const voltou = await ate(390, () => ia.chamadas.length > chegaram);
			conferir("outro", "volta a usar a IA quando ela retorna", voltou, voltou ? `em ${Math.round((Date.now() - volta) / 1000)} s` : "não chamou em 6,5 minutos", volta);
			const antes = ditos.length;
			if (voltou) dizer(FRASE);
			conferir("outro", "com a API de volta, responde à frase livre", voltou && await ate(20, () => ditos.slice(antes).some((d) => d.includes("Boa ideia"))));
			await g.fechar();
		}
	} catch (e) {
		console.log(`✖ o grupo ${grupo} parou: ${(e as Error).stack}`);
	} finally {
		await writeFile(arquivoDe(grupo, vaga), JSON.stringify({ ia: real ? "real" : "mentira", terminou, resultados }, null, "\t"));
		await mundo?.fechar();
		if (!real) await ia.desligar();
	}
	process.exitCode = terminou && resultados.every((r) => r.passou) ? 0 : 1;
}
