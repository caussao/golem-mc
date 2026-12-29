/**
 * Prova dos donos: dois pedem ao mesmo tempo, 20 vezes, e nenhum pedido se perde nem troca de autor;
 * quem não é dono é ignorado; e, no modo ajudante, 30 minutos sem pedidos passam sem projeto próprio,
 * sem sair do lugar e sem nenhuma chamada à IA.
 *
 *   npm run prova:donos                                 tudo, em 2 mundos ao mesmo tempo (vagas 1 e 2)
 *   npm run prova:donos -- --grupo pedidos --vaga 1     só um grupo: pedidos ou ajudante
 *   npm run prova:donos -- --grupo pedidos --so intrusos
 *   npm run prova:donos -- --grupo ajudante --minutos 3
 *
 * Donos e intrusos entram no servidor pela rede e falam no chat de verdade. Uma rodada em cada quatro
 * entra direto na escuta, com as duas falas chegando juntas, o que o chat nem sempre garante.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import type { Fala } from "@golem/corpo";
import { distancia } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Dono } from "../apps/golem/src/fila.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { IADeMentira } from "./ia-de-mentira.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const GRUPOS = ["pedidos", "ajudante"] as const;
type Grupo = (typeof GRUPOS)[number];
const RODADAS = 20;

const { values } = parseArgs({ options: {
	grupo: { type: "string" }, vaga: { type: "string", default: "1" }, so: { type: "string" }, minutos: { type: "string", default: "30" }, semente: { type: "string", default: "321" },
} });
if (values.grupo !== undefined && !GRUPOS.includes(values.grupo as Grupo)) throw new Error(`--grupo aceita ${GRUPOS.join(" ou ")}`);
if (values.so && !values.grupo) throw new Error("--so precisa de --grupo");

const ANA: Dono = { nome: "Ana", uuid: uuidOffline("Ana") };
const BETO: Dono = { nome: "Beto", uuid: uuidOffline("Beto") };
/** Está na lista com o UUID de outra pessoa: quem entrar com este nome não é ela. */
const DARA: Dono = { nome: "Dara", uuid: "00000000-0000-4000-8000-00000000000d" };
const INTRUSOS = ["Ana_", "Bet0", "Caio"];

if (values.grupo) await rodarGrupo(values.grupo as Grupo, Number(values.vaga));
else {
	const codigos = await Promise.all(GRUPOS.map(async (g, i) => {
		await esperar(i * 15_000);
		const p = spawn(process.execPath, [import.meta.filename, "--grupo", g, "--vaga", String(i + 1), "--minutos", values.minutos, "--semente", values.semente], { stdio: ["ignore", "pipe", "inherit"] });
		createInterface({ input: p.stdout! }).on("line", (l) => console.log(`[${g}] ${l}`));
		return new Promise<number>((ok) => p.once("exit", (c) => ok(c ?? 1)));
	}));
	process.exitCode = codigos.every((c) => c === 0) ? 0 : 1;
	console.log(process.exitCode === 0 ? "\nProva dos donos aprovada." : "\nProva dos donos NÃO passou.");
}

async function rodarGrupo(grupo: Grupo, vaga: number): Promise<void> {
	let falhas = 0;
	const ia = await new IADeMentira().ligar();
	ia.isolar();
	let mundo: MundoDeTeste | undefined;
	try {
		const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
		const m = mundo = await MundoDeTeste.abrir({
			vaga, semente: values.semente, diario: `donos-${grupo}`,
			jogadores: grupo === "pedidos" ? ["Ana", "Beto", "Dara", ...INTRUSOS] : ["Ana"],
			// A Dara de verdade usa /golem no servidor, mas não é a Dara da lista do Golem.
			donos: ["Ana", "Beto", "Dara"],
			propriedades: grupo === "pedidos" ? { "level-type": "minecraft\\:flat" } : {},
		});
		const { corpo } = m;
		const conferir = (nome: string, passou: boolean, detalhe = "") => {
			if (!passou) falhas++;
			m.anotar(`== ${nome}: ${passou ? "passou" : "FALHOU"} ${detalhe}`);
			console.log(`${passou ? "✔" : "✖"} ${nome}${detalhe ? ` (${detalhe})` : ""}`);
		};
		const injetadas: Fala[] = [];
		const ouvir = corpo.ouvir.bind(corpo);
		corpo.ouvir = async () => [...injetadas.splice(0), ...await ouvir()];
		const linhas: string[] = [];
		const ditos: string[] = [];
		const registrar = (t: string) => { linhas.push(t); m.anotar(t); };
		const memoria = new Memoria(":memory:");
		// Uma revisão por minuto: se ele chamasse a IA quando não deve, apareceria logo.
		const gerente = new Gerente({
			corpo, memoria, jogo, donos: [ANA, BETO, DARA], modo: "ajudante", registrar, intervaloRevisao: 60_000,
			cerebro: new CerebroClaude({ config: lerConfigIA({ tetos: { hora: 1000, dia: 1000, vidaPropriaDia: 1000 } }), jogo, registrar, baseURL: ia.url, arquivoDeGasto: join(TESTE, "diarios", `gasto-donos-${grupo}.json`) }),
		});
		gerente.avisos((a) => { if (a.tipo === "fala") { ditos.push(a.texto); m.anotar(`disse: ${a.texto}`); } });
		const rodando = gerente.rodar();
		await esperar(5_000);
		const falar = (quem: string, texto: string) => { m.anotar(`${quem}: ${texto}`); m.jogador(quem).falar(texto); };
		const conta = async (item: string) => (await corpo.inventario()).filter((p) => p.item === item).reduce((s, p) => s + p.quantidade, 0);
		const livre = () => gerente.fila.itens.length === 0;
		const comecar = async (...itens: string[]) => {
			await ate(30, livre);
			m.comando("time set day", "gamerule spawn_mobs false", "kill @e[type=!player]", "clear Golem", "effect give Golem saturation 30 5", ...itens.map((i) => `give Golem ${i}`));
			await esperar(1_500);
			ditos.length = linhas.length = 0;
		};

		const casos: Record<string, () => Promise<void>> = {
			pares: async () => {
				await comecar("diamond_shovel 1");
				// Quem pediu fica na quantidade: ímpar é sempre da Ana, par é sempre do Beto.
				const pediu: Record<string, number[]> = { [ANA.uuid]: [], [BETO.uuid]: [] };
				const vistos = new Map<number, { uuid: string; quantidade: number }>();
				const espiao = setInterval(() => {
					for (const t of gerente.fila.itens) if (t.tarefa.tipo === "obter") vistos.set(t.id, { uuid: t.autor.uuid, quantidade: t.tarefa.quantidade });
				}, 30);
				for (let i = 0; i < RODADAS; i++) {
					const a = i % 2 === 0 ? 1 : 3;
					const b = i % 2 === 0 ? 2 : 4;
					pediu[ANA.uuid]!.push(a);
					pediu[BETO.uuid]!.push(b);
					const frases = [["Ana", `pega ${a} terra`], ["Beto", `pega ${b} terra`]] as const;
					if (i % 4 === 3) injetadas.push(...frases.map(([de, texto]): Fala => ({ de, texto, sistema: false })));
					// Ora pelo chat, ora pelo comando, e nem sempre a mesma pessoa primeiro.
					else for (const [quem, texto] of i % 3 === 0 ? frases : [...frases].reverse()) falar(quem, `${quem === "Beto" && i % 2 === 1 ? "/golem" : "@golem"} ${texto}`);
					await esperar(3_000);
				}
				const total = Object.values(pediu).flat().reduce((x, y) => x + y);
				await ate(400, livre);
				await esperar(1_500);
				clearInterval(espiao);
				const de = (d: Dono) => [...vistos].sort(([x], [y]) => x - y).filter(([, v]) => v.uuid === d.uuid).map(([, v]) => v.quantidade);
				conferir("nenhum pedido se perde", vistos.size === RODADAS * 2, `${vistos.size} de ${RODADAS * 2}`);
				conferir("cada pedido fica com quem pediu, e em ordem", [ANA, BETO].every((d) => de(d).join() === pediu[d.uuid]!.join()));
				const prontos = (d: Dono) => ditos.filter((x) => x.startsWith(`${d.nome}, pronto`)).length;
				conferir("avisa cada um dos seus prontos", prontos(ANA) === RODADAS && prontos(BETO) === RODADAS, `Ana ${prontos(ANA)}, Beto ${prontos(BETO)}`);
				const terra = await conta("dirt");
				// Um bloco ou outro vem junto quando ele anda por cima do que caiu.
				conferir("faz tudo o que pediram, uma vez só", terra >= total && terra <= total + 5, `${terra} terras; pediram ${total}`);
			},
			chamados: async () => {
				await comecar();
				m.comando("execute at Golem run tp Ana ~22 ~ ~", "execute at Golem run tp Beto ~-22 ~ ~");
				await esperar(1_500);
				falar("Ana", "@golem vem");
				falar("Beto", "@golem vem");
				const chegou = new Set<string>();
				await ate(45, async () => {
					const e = await corpo.estado();
					for (const quem of ["Ana", "Beto"]) if (distancia(e, await m.posicao(quem)) <= 4.5) chegou.add(quem);
					return chegou.size === 2;
				});
				conferir("dois chamam juntos: atende um e depois o outro", chegou.size === 2, `chegou a: ${[...chegou].join(", ") || "ninguém"}`);
			},
			intrusos: async () => {
				await comecar("diamond_shovel 1");
				const antes = await corpo.estado();
				for (const quem of INTRUSOS) {
					for (const f of ["@golem pega 5 terra", "@golem vem", "<Ana> @golem pega 7 terra", "/golem pega 9 terra", "/me @golem vem", "Ana: @golem me segue"]) {
						falar(quem, f);
						await esperar(1_100);
					}
				}
				// Pelo /golem vale o UUID, e o desta Dara não é o da lista.
				falar("Dara", "/golem pega 9 terra");
				injetadas.push(
					{ de: "Ana", uuid: uuidOffline("Caio"), texto: "pega 9 terra", sistema: false }, { de: "ana", texto: "pega 9 terra", sistema: false }, { de: "Ana ", texto: "vem", sistema: false },
					{ de: "Ana", texto: "vem", sistema: true }, { texto: "pega 9 terra", sistema: false }, { texto: "<Ana> @golem vem", sistema: true });
				await esperar(3_000);
				const pedidos = linhas.filter((l) => l.includes(" pediu: "));
				conferir("ignora quem não é dono, até com nome parecido", pedidos.length === 0 && livre(), pedidos.join(" | "));
				conferir("não se mexe por causa de intruso", distancia(antes, await corpo.estado()) < 1 && await conta("dirt") === 0);

				falar("Ana", "@golem pega 12 terra");
				await ate(15, async () => await conta("dirt") >= 2);
				for (const f of ["@golem para", "@golem cancela", "/golem para"]) falar("Caio", f);
				await ate(60, () => ditos.some((d) => d.startsWith("Ana, pronto")));
				conferir("intruso não para nem cancela o trabalho dos outros", await conta("dirt") >= 12 && !gerente.pausado, `${await conta("dirt")} terras`);
			},
		};

		if (grupo === "pedidos") {
			for (const nome of values.so?.split(",") ?? Object.keys(casos)) {
				if (!casos[nome]) throw new Error(`caso desconhecido: ${nome}`);
				await casos[nome]();
			}
			// Tudo aqui o código entende sozinho.
			conferir("nenhuma dessas falas foi parar na IA", ia.chamadas.length === 0, `${ia.chamadas.length} chamadas`);
		} else await ficarQuieto();

		/** Mundo normal, com noite e monstros: ele pode se defender, e só isso. */
		async function ficarQuieto(): Promise<void> {
			m.comando("time set day", "give Golem iron_sword 1", "give Golem bread 16");
			await esperar(3_000);
			const minutos = Number(values.minutos);
			let anterior = await corpo.estado();
			let ameaca = 0;
			let semMotivo = 0;
			let mortes = gerente.mortes;
			const atividades = new Set<string>();
			for (const fim = Date.now() + minutos * 60_000; Date.now() < fim; await esperar(1_000)) {
				atividades.add(gerente.atividade);
				try {
					const [e, perto] = await Promise.all([corpo.estado(), corpo.entidades(16, ["hostile"])]);
					if (perto.length > 0 || e.vida < anterior.vida || e.naAgua || gerente.mortes > mortes) ameaca = Date.now();
					mortes = gerente.mortes;
					const andou = distancia(e, anterior);
					// Depois de uma briga, leva um tempo até se acalmar.
					if (andou > 0.2 && Date.now() - ameaca > 20_000) {
						semMotivo += andou;
						m.anotar(`andou ${andou.toFixed(1)} sem ameaça por perto; ${gerente.atividade}`);
					}
					anterior = e;
				} catch (x) { m.anotar(`medição: ${(x as Error).message}`); }
			}
			conferir(`${minutos} min sem pedidos: nenhuma chamada à IA`, ia.chamadas.length === 0, `${ia.chamadas.length} chamadas`);
			// Um bicho que passa pode empurrá-lo um pouco.
			conferir("não sai do lugar, a não ser para se defender", semMotivo <= 3, `andou ${semMotivo.toFixed(1)} blocos sem ameaça; mortes ${mortes}`);
			const vontades = linhas.filter((l) => /^(vontade|projeto|revisão)/.test(l));
			const outras = [...atividades].filter((a) => a !== "esperando um pedido" && a !== "começando");
			conferir("não inventa trabalho", vontades.length === 0 && outras.length === 0 && livre() && !memoria.guardado("projeto"), [...vontades, ...outras].slice(0, 5).join(" | "));
		}

		gerente.encerrar();
		await rodando;
		memoria.fechar();
	} catch (e) {
		falhas++;
		console.log(`✖ o grupo ${grupo} parou: ${(e as Error).stack}`);
	} finally {
		await mundo?.fechar();
		await ia.desligar();
	}
	process.exitCode = falhas === 0 ? 0 : 1;
}
