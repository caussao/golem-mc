/**
 * As habilidades que atendem a um jogador, no mundo plano e com um segundo jogador de verdade:
 * entregar, seguir, ir longe, procurar, caçar, guardar e dormir.
 *
 *   node ferramentas/prova-habilidades.ts
 *   node ferramentas/prova-habilidades.ts --so exata,seguir --vezes 3
 */
import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CorpoMcpFabric, type Pos } from "@golem/corpo";
import {
	cacarBichos, chegarPerto, contar, ContextoVivo, distancia, dormirAgora, entregar, Falha, guardarNoBau, guardarTudo, Interrompida, irAoLugar, itensDoBau, mais, meusBaus, noPlano, pes, porBau, procurar, Reflexos, seguir,
} from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { abrirClientes, anotarVaga, desligar, esperarNoMundo, fechar, prepararCliente, prepararMundo, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { ligar, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { so: { type: "string" }, vaga: { type: "string", default: "8" }, vezes: { type: "string", default: "1" } } });
const VAGA = Number(values.vaga);
const DIARIO = `habilidades-${VAGA}.log`;
const DONO = { nome: "Dono", uuid: uuidOffline("Dono") };
/** O cliente `Dono` só sabe entrar nesta porta. */
const PORTA_DO_DONO = 25590;
const CHAO = -60;
/** Casos sem o segundo jogador: sozinhos, dispensam o segundo jogo. */
const SOZINHO = ["sumiu", "lugar", "procurar", "cacar", "guardar"];
const comDono = !values.so || values.so.split(",").some((c) => !SOZINHO.includes(c));

await mkdir(join(TESTE, "diarios"), { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const diario = createWriteStream(join(TESTE, "diarios", DIARIO));
const inicio = Date.now();
const registrar = (t: string) => { diario.write(`${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}  ${t}\n`); };
const atalho = createServer((de) => {
	const para = connect(25600 + VAGA, "127.0.0.1");
	de.pipe(para).pipe(de);
	de.on("error", () => para.destroy());
	para.on("error", () => de.destroy());
});
const passou = new Map<string, number>();
const total = new Map<string, number>();
let servidor: ChildProcess | undefined;
let clientes: ChildProcess | undefined;
let erro: unknown;
try {
	if (comDono) await new Promise<void>((ok, nao) => atalho.once("error", nao).listen(PORTA_DO_DONO, "127.0.0.1", ok));
	const pasta = await prepararMundo(VAGA, "1", { "level-type": "minecraft\\:flat", "generate-structures": "false" });
	// O intervalo de verdade entre um /tp e outro.
	await writeFile(join(pasta, "config", "golem-guard.json"), JSON.stringify({ golems: [uuidOffline("Golem")], killCooldownSeconds: 0, tpCooldownSeconds: 10 }));
	const saidas: string[] = [];
	servidor = await ligar(pasta, (l) => {
		saidas.push(l);
		if (/Unknown|Incorrect|HERE|NEGADO|PERMITIDO|error/i.test(l)) registrar(`servidor: ${l}`);
	});
	const console_ = (...cs: string[]) => { for (const c of cs) servidor!.stdin!.write(`${c}\n`); };
	const perguntar = async (comando: string, resposta: RegExp) => {
		const de = saidas.length;
		console_(comando);
		for (let i = 0; i < 30; i++) {
			await esperar(100);
			const achou = saidas.slice(de).map((l) => resposta.exec(l)).find(Boolean);
			if (achou) return achou[1] ?? "sim";
		}
		return undefined;
	};
	const ponteGolem = await prepararCliente(join(TESTE, `mundo${VAGA}`), 25620 + VAGA, 8);
	const ponteDono = comDono ? await prepararCliente(join(TESTE, "dono"), 25611, 8) : ponteGolem;
	clientes = abrirClientes([`Mundo${VAGA}`, ...(comDono ? ["Dono"] : [])]);
	await Promise.all([esperarNoMundo(ponteGolem, "Golem", clientes), comDono && esperarNoMundo(ponteDono, "Dono", clientes)]);
	console_("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]");
	await esperar(3_000);

	const corpo = new CorpoMcpFabric(ponteGolem);
	const dono = new CorpoMcpFabric(ponteDono);
	let memoria = new Memoria(":memory:");
	let ctx!: ContextoVivo;
	let o: Pos;
	const retrato = setInterval(() => void Promise.all([corpo.estado(), dono.estado(), corpo.navegacao()]).then(([e, d, n]) =>
		diario.write(`        · golem ${e.x.toFixed(1)} ${e.y.toFixed(1)} ${e.z.toFixed(1)}, andando ${n.ativa}; dono a ${distancia(e, d).toFixed(1)}\n`)).catch(() => {}), 2_000);
	await anotarVaga(VAGA, "habilidades", DIARIO);

	let casos = 0;
	/** Terreno e memória novos a cada caso. O Dono fica a `longe` blocos do Golem. */
	const comecar = async (longe: number, ...itens: string[]) => {
		const x = ++casos * 300;
		console_("kill @e[type=!player]", "clear Golem", "clear Dono", "effect clear Golem", "time set day", `tp Golem ${x}.5 ${CHAO} 0.5`, `tp Dono ${x + longe}.5 ${CHAO} 0.5`);
		await esperar(2_500);
		console_("effect give Golem minecraft:instant_health 1 10", "effect give Golem minecraft:saturation 1 20", ...itens.map((i) => `give Golem minecraft:${i}`));
		await esperar(1_200);
		memoria.fechar();
		memoria = new Memoria(":memory:");
		ctx = new ContextoVivo({ corpo, memoria, jogo, registrar });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		o = pes(await corpo.estado());
	};
	let atual = "";
	const conferir = (nome: string, ok: boolean, detalhe = "") => {
		const c = `${atual}: ${nome}`;
		total.set(c, (total.get(c) ?? 0) + 1);
		passou.set(c, (passou.get(c) ?? 0) + (ok ? 1 : 0));
		registrar(`== ${c}: ${ok ? "passou" : "FALHOU"} ${detalhe}`);
		console.log(`${ok ? "✔" : "✖"} ${c}${detalhe ? ` (${detalhe})` : ""}`);
	};
	const tem = async (c: CorpoMcpFabric, item: string) => contar(await c.inventario()).get(item) ?? 0;
	const segundos = (de: number) => `${((Date.now() - de) / 1000).toFixed(1)} s`;
	const motivo = async (p: Promise<unknown>) => p.then(() => undefined, (e) => { if (e instanceof Falha) return e.message; throw e; });
	/** Manda parar e diz quantos ms a habilidade levou para soltar o corpo. */
	const parar = async (p: Promise<unknown>) => {
		const fim = p.then(() => "terminou", (e) => (e instanceof Interrompida ? "parou" : `${e}`));
		const pediu = Date.now();
		ctx.interromper("parado");
		const como = await fim;
		const ms = Date.now() - pediu;
		ctx.liberar();
		return { como, ms };
	};
	const conferirEntrega = async (item: string, foi: number, quero: number, fica: number, de: number) => {
		await esperar(1_000);
		const [la, aqui] = [await tem(dono, item), await tem(corpo, item)];
		conferir("quantidade exata nas mãos do outro jogador", foi === quero && la === quero && aqui === fica, `disse ${foi}, chegou ${la} de ${quero}, ficou com ${aqui}; ${segundos(de)}`);
	};

	const situacoes: Record<string, () => Promise<void>> = {
		exata: async () => {
			await comecar(12, "iron_ingot 64");
			const de = Date.now();
			await conferirEntrega("iron_ingot", await entregar(ctx, DONO, "iron_ingot", 37), 37, 27, de);
		},
		pilhas: async () => {
			await comecar(12, "iron_ingot 192");
			const de = Date.now();
			await conferirEntrega("iron_ingot", await entregar(ctx, DONO, "iron_ingot", 150), 150, 42, de);
		},
		bau: async () => {
			await comecar(30, "chest 1", "iron_ingot 45");
			await porBau(ctx, mais(o, -3, 0, 0));
			await guardarNoBau(ctx, mais(o, -3, 0, 0), new Map([["iron_ingot", 5]]), () => false);
			const de = Date.now();
			const foi = await entregar(ctx, DONO, "iron_ingot", 30);
			await conferirEntrega("iron_ingot", foi, 30, 0, de);
			const [b] = meusBaus(ctx, "overworld");
			conferir("o baú ficou com o resto", b !== undefined && itensDoBau(b).get("iron_ingot") === 15);
		},
		longe: async () => {
			await comecar(150);
			const de = Date.now();
			await chegarPerto(ctx, DONO);
			conferir("usa /tp para quem está longe", distancia(await corpo.estado(), await dono.estado()) <= 4, segundos(de));
		},
		seguir: async () => {
			await comecar(5);
			// Um muro com uma passagem de um bloco: ele precisa contornar sem cavar.
			const muro = [mais(o, 20, 0, -12), mais(o, 20, 2, 12)] as const;
			console_(`fill ${muro[0].x} ${muro[0].y} ${muro[0].z} ${muro[1].x} ${muro[1].y} ${muro[1].z} minecraft:dirt`, `fill ${o.x + 20} ${o.y} ${o.z + 4} ${o.x + 20} ${o.y + 1} ${o.z + 4} minecraft:air`);
			await esperar(800);
			let caiu: unknown;
			const seguindo = seguir(ctx, DONO);
			seguindo.catch((e) => { caiu = e; });
			const medidas: number[] = [];
			const medir = async (ms: number, ate?: (d: number) => boolean) => {
				for (const fim = Date.now() + ms; Date.now() < fim; await esperar(150)) {
					const d = distancia(await corpo.estado(), await dono.estado());
					medidas.push(d);
					if (ate?.(d)) return true;
				}
				return false;
			};
			for (const p of [mais(o, 15, 0, 4), mais(o, 30, 0, 4), mais(o, 30, 0, -20)]) {
				await dono.ir(p, { alcance: 0.6, cavar: false, empilhar: false, correr: false });
				while ((await dono.navegacao()).ativa) await medir(300);
			}
			const andando = medidas.splice(0);
			await medir(3_000);
			const parado = await dono.estado();
			medidas.length = 0;
			await medir(4_000);
			const empurrou = distancia(parado, await dono.estado());
			const parados = medidas.splice(0);
			conferir("acompanha quem anda", Math.max(...andando) < 12 && caiu === undefined, `no máximo a ${Math.max(...andando).toFixed(1)} blocos`);
			conferir("fica de 2 a 4 blocos, sem empurrar", Math.min(...parados) >= 1.5 && Math.max(...parados) <= 4.2 && empurrou < 0.1, `de ${Math.min(...parados).toFixed(1)} a ${Math.max(...parados).toFixed(1)}; empurrou ${empurrou.toFixed(2)}`);
			const blocos = await perguntar(`execute positioned ${o.x} ${o.y} ${o.z} if blocks ${muro[0].x} ${muro[0].y} ${muro[0].z} ${muro[1].x} ${muro[1].y} ${muro[1].z} ${muro[0].x} ${muro[0].y} ${muro[0].z} masked`, /count: (\d+)/i);
			conferir("não mexe no muro", blocos === "73", `${blocos} de 73 blocos`);
			let de = Date.now();
			console_(`tp Dono ${o.x}.5 ${CHAO} ${o.z + 260}.5`);
			await esperar(1_500);
			const primeiro = await medir(20_000, (d) => d < 5);
			const levou = segundos(de);
			await esperar(1_000);
			de = Date.now();
			console_(`tp Dono ${o.x}.5 ${CHAO} ${o.z - 260}.5`);
			await esperar(1_500);
			const segundo = await medir(25_000, (d) => d < 5);
			conferir("vai atrás de quem se teleporta, duas vezes seguidas", primeiro && segundo, `${levou} e ${segundos(de)}, com 10 s de intervalo no servidor`);
			await dono.ir(mais(pes(await dono.estado()), 40, 0, 0), { cavar: false, empilhar: false });
			await esperar(2_000);
			const { como, ms } = await parar(seguindo);
			// O corpo ainda desliza um pouco depois de soltar a tecla.
			await esperar(400);
			const onde = await corpo.estado();
			await esperar(2_000);
			const andou = distancia(onde, await corpo.estado());
			conferir("para em até 1 s", como === "parou" && ms + 400 <= 1_000 && andou < 0.1, `${ms} ms, ${como}; depois andou ${andou.toFixed(2)}`);
		},
		sumiu: async () => {
			await comecar(5);
			const de = Date.now();
			const m = await motivo(seguir(ctx, { nome: "Fulano", uuid: uuidOffline("Fulano") }));
			conferir("desiste de quem não está no servidor", m?.includes("saído do servidor") ?? false, `${m}; ${segundos(de)}`);
		},
		lugar: async () => {
			await comecar(5);
			console_(`fill ${o.x - 20} ${o.y} ${o.z + 80} ${o.x + 20} ${o.y + 4} ${o.z + 81} minecraft:stone`, `fill ${o.x - 15} ${o.y - 1} ${o.z + 120} ${o.x + 15} ${o.y - 1} ${o.z + 140} minecraft:water`);
			await esperar(800);
			const alvo = mais(o, 20, 0, 200);
			const de = Date.now();
			const m = await motivo(irAoLugar(ctx, { ...alvo, dimensao: "overworld" }));
			const falta = distancia(await corpo.estado(), alvo);
			conferir("chega a 200 blocos, com muro e lago no caminho", m === undefined && falta <= 4, `${segundos(de)}, a ${falta.toFixed(1)} blocos${m ? `: ${m}` : ""}`);
			conferir("lembra do que viu no caminho", memoria.todos("bioma", "overworld").some((l) => l.z > o.z + 180));
			const n = await motivo(irAoLugar(ctx, { ...alvo, dimensao: "the_nether" }));
			conferir("explica que é outra dimensão", n?.includes("Nether") ?? false, n);
		},
		procurar: async () => {
			await comecar(5);
			// Um quadrado de minérios logo além do que se vê do meio: qualquer direção serve, mas é preciso andar.
			const lado = [-125, -60, 0, 60, 125];
			for (const [dx, dz] of lado.flatMap((n) => [[n, -125], [n, 125], [-125, n], [125, n]] as const)) {
				const [x, z] = [o.x + dx, o.z + dz];
				console_(`forceload add ${x} ${z}`, `setblock ${x} ${CHAO} ${z} minecraft:iron_ore`, `forceload remove ${x} ${z}`);
			}
			await esperar(1_500);
			let de = Date.now();
			let achou: Pos | undefined;
			const m = await motivo(procurar(ctx, ["iron_ore", "deepslate_iron_ore"], "recurso").then((l) => { achou = l; }));
			conferir("explora até achar", m === undefined && achou !== undefined && noPlano(achou, o) >= 124 && noPlano(await corpo.estado(), o) > 16, `${segundos(de)}${m ? `: ${m}` : ""}`);
			de = Date.now();
			const n = await motivo(procurar(ctx, ["diamond_ore"], "recurso", 2));
			conferir("não achou: diz quanto andou", /andei uns \d{2,} blocos/.test(n ?? ""), `${n}; ${segundos(de)}`);
		},
		cacar: async () => {
			await comecar(5, "iron_sword 1");
			const vaca = (x: number, z: number, dados: string) => console_(`summon minecraft:cow ${o.x + x}.5 ${CHAO} ${o.z + z}.5 {${dados}}`);
			console_(`fill ${o.x - 14} ${CHAO} ${o.z - 3} ${o.x - 8} ${CHAO} ${o.z + 3} minecraft:oak_fence outline`, `fill ${o.x - 13} ${CHAO} ${o.z - 2} ${o.x - 9} ${CHAO} ${o.z + 2} minecraft:air`);
			vaca(0, 5, 'Tags:["mimosa"],CustomName:"Mimosa"');
			vaca(-11, 0, 'Tags:["presa"]');
			// Encostada na Mimosa: a espada acertaria as duas.
			vaca(1, 6, 'Tags:["solta"]');
			vaca(0, 16, 'Tags:["solta"]');
			vaca(3, 18, 'Tags:["solta"]');
			await esperar(1_500);
			const de = Date.now();
			const n = await cacarBichos(ctx, "cow", 2);
			await esperar(1_200);
			const vida = (tag: string) => perguntar(`execute as @e[type=minecraft:cow,tag=${tag}] run data get entity @s Health`, /entity data: ([\d.]+)f/);
			const [mimosa, presa] = [await vida("mimosa"), await vida("presa")];
			const soltas = (await corpo.entidades(64, ["passive"])).filter((x) => x.tipo === "cow").length - (mimosa ? 1 : 0) - (presa ? 1 : 0);
			conferir("mata 2 e poupa a que tem nome e a do cercado", n === 2 && soltas === 1 && mimosa === "10.0" && presa === "10.0", `matou ${n}, trouxe ${await tem(corpo, "beef")} beef, sobraram ${soltas} soltas, Mimosa com vida ${mimosa}, a do cercado com ${presa}; ${segundos(de)}`);
			const m = await motivo(cacarBichos(ctx, "wolf", 1));
			conferir("recusa bicho que pode ter dono", m?.includes("dono") ?? false, m);
		},
		guardar: async () => {
			await comecar(5, "oak_log 5", "iron_ingot 20", "cobblestone 64", "stone_pickaxe 1", "bread 4");
			const de = Date.now();
			const m = await motivo(guardarTudo(ctx));
			await esperar(500);
			const [b] = meusBaus(ctx, "overworld");
			const no = b ? itensDoBau(b) : new Map<string, number>();
			const comigo = contar(await corpo.inventario());
			conferir("sem baú, faz um e guarda", m === undefined && no.get("iron_ingot") === 20 && no.get("cobblestone") === 32 && comigo.get("cobblestone") === 32 && comigo.get("stone_pickaxe") === 1 && comigo.get("bread") === 4 && !comigo.has("iron_ingot"),
				`${segundos(de)}; no baú: ${[...no].map(([i, q]) => `${q} ${i}`).join(", ")}; com ele: ${[...comigo].map(([i, q]) => `${q} ${i}`).join(", ")}${m ? `; ${m}` : ""}`);
			console_("give Golem minecraft:gold_ingot 7");
			await esperar(800);
			await guardarTudo(ctx);
			conferir("na segunda vez usa o mesmo baú", meusBaus(ctx, "overworld").length === 1 && itensDoBau(meusBaus(ctx, "overworld")[0]!).get("gold_ingot") === 7);
		},
		dormir: async () => {
			// Longe o bastante para não apanhar a cama no lugar dele.
			await comecar(15, "white_bed 1");
			const dia = await motivo(dormirAgora(ctx));
			conferir("de dia, explica e recolhe a cama", dia !== undefined && await tem(corpo, "white_bed") === 1, dia);
			console_("time set 14000", "gamerule players_sleeping_percentage 100");
			await esperar(1_000);
			const acordado = await motivo(dormirAgora(ctx));
			const antes = await corpo.estado();
			await corpo.ir(mais(pes(antes), 0, 0, 6), { cavar: false });
			await esperar(2_500);
			conferir("com o outro acordado, explica e sai da cama", acordado !== undefined && noPlano(antes, await corpo.estado()) > 3 && await tem(corpo, "white_bed") === 1, acordado);
			console_("gamerule players_sleeping_percentage 50", "gamerule advance_time true", "time set 14000");
			await esperar(1_000);
			const noite = await motivo(dormirAgora(ctx));
			conferir("de noite, dorme até amanhecer", noite === undefined && await tem(corpo, "white_bed") === 1, noite);
			console_("gamerule advance_time false");
		},
		parar: async () => {
			await comecar(5, "iron_ingot 64");
			console_(`summon minecraft:cow ${o.x}.5 ${CHAO} ${o.z + 25}.5`);
			await esperar(800);
			const fulano = { nome: "Fulano", uuid: uuidOffline("Fulano") };
			const tentar: [string, number, () => Promise<unknown>][] = [
				["entregando", 1_500, () => entregar(ctx, DONO, "iron_ingot", 21)], ["esperando o /tp", 3_000, () => chegarPerto(ctx, fulano)],
				["caçando", 2_000, () => cacarBichos(ctx, "cow", 1)], ["procurando", 4_000, () => procurar(ctx, ["diamond_ore"], "recurso")],
				["viajando", 5_000, () => irAoLugar(ctx, { ...mais(o, 0, 0, -200), dimensao: "overworld" })],
			];
			const tempos: string[] = [];
			let ok = true;
			for (const [nome, ms, fazer] of tentar) {
				const p = fazer();
				p.catch(() => {});
				await esperar(ms);
				const r = await parar(p);
				await corpo.parar();
				// Uma entrega que já começou termina dizendo quanto saiu.
				ok &&= (r.como === "parou" || (nome === "entregando" && r.como === "terminou")) && r.ms <= 1_000;
				tempos.push(`${nome} ${r.ms} ms${r.como === "parou" ? "" : ` (${r.como})`}`);
			}
			conferir("toda habilidade para em até 1 s", ok, tempos.join(", "));
		},
	};
	const nomes = values.so?.split(",") ?? Object.keys(situacoes);
	for (let vez = 0; vez < Number(values.vezes); vez++) {
		for (const nome of nomes) {
			if (!situacoes[nome]) throw new Error(`situação desconhecida: ${nome}`);
			atual = nome;
			registrar(`-- ${nome}, vez ${vez + 1}`);
			try {
				await situacoes[nome]();
			} catch (e) {
				registrar(String((e as Error).stack));
				conferir("terminou sem erro", false, (e as Error).message);
			}
		}
	}
	clearInterval(retrato);
	memoria.fechar();
} catch (e) {
	erro = e;
	console.error("FALHOU:", (e as Error).message);
} finally {
	diario.end();
	if (clientes) fechar(clientes);
	await desligar(servidor);
	atalho.close();
}
console.log();
for (const [c, n] of total) console.log(`${passou.get(c)}/${n}  ${c}`);
process.exitCode = !erro && [...total].every(([c, n]) => passou.get(c) === n) ? 0 : 1;
process.exit();
