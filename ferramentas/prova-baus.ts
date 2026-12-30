/**
 * Prova dos baús da equipe, no jogo: dois Golems, cada um com a sua memória, ligados só pelo quadro da equipe.
 *
 *   node ferramentas/prova-baus.ts --vaga 4 --so misturado,procura,cheio,mesmo,bagunca,coleta,longe
 *
 * `mudanca`: um dormitório de baús simples cheios e o armazém de baús duplos recém-pronto a cem blocos dali.
 * O mundo é plano e o console dá os itens e põe os baús. O que se mede sai do servidor (`data get`), nunca da memória deles.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { type Corpo, CorpoMcpFabric, type Pos } from "@golem/corpo";
import { abastecer, abrirEspaco, aliviar, arrumarBaus, avisarServico, bagunca, coletar, ContextoVivo, Elos, irPara, itensDoBau, guardarTudo, maxPilha, meusBaus, pausarParaGuardar, proteger, Reflexos, tipoDoItem, tirarDoBau } from "@golem/habilidades";
import { bausDoProjeto, completar, deslocarBau, gerar, type LugarDeBau, plantaDoEstilo, projetoDoDormitorio, vagasDeBau } from "@golem/construcao";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { esperarNoMundo, fechar, MundoDeTeste, prepararCliente, semGradle, TESTE } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "4" }, ponte: { type: "string", default: "25644" }, so: { type: "string", default: "misturado,procura,cheio,mesmo,bagunca,coleta,longe" },
} });
const vaga = Number(values.vaga);
const NOMES = ["Golem", "Golem2"] as const;
/** O chão do mundo plano: o primeiro bloco livre. */
const Y = 61;
const PLANO = JSON.stringify({ biome: "minecraft:plains", layers: [["bedrock", 1], ["stone", 120], ["dirt", 3], ["grass_block", 1]].map(([block, height]) => ({ block: `minecraft:${block}`, height })) });
const k = (p: Pos) => `${p.x},${p.y},${p.z}`;
const no = (p: Pos) => `${p.x} ${p.y} ${p.z}`;
type Itens = Record<string, number>;
const somar = (...cs: Itens[]) => {
	const r: Itens = {};
	for (const c of cs) for (const [i, n] of Object.entries(c)) r[i] = (r[i] ?? 0) + n;
	return r;
};
/** O que mudou de uma conta para a outra. */
const diferenca = (a: Itens, b: Itens) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((i) => (a[i] ?? 0) !== (b[i] ?? 0)).map((i) => `${i} ${a[i] ?? 0}→${b[i] ?? 0}`);

const m = await MundoDeTeste.abrir({ vaga, semente: "1", jogadores: [], donos: [], diario: `baus-${vaga}`, propriedades: { "level-type": "minecraft:flat", "generator-settings": PLANO, "generate-structures": "false" } });
let ruins = 0;
const comeco = Date.now();
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t}`; m.anotar(l); console.log(l); };
const PASTA = join(TESTE, `baus-${vaga}`);
let segundo: ChildProcess | undefined;
const quadros: Quadro[] = [];
const relogios: NodeJS.Timeout[] = [];

interface Pilha { espaco: number; item: string; quantidade: number }
/** Tira o que um item gasto ou com nome traz dentro (`components: {...}`), até sobrar uma chave por pilha. */
const semDentro = (nbt: string): string => { const r = nbt.replace(/components: \{(?:[^{}]|\{[^{}]*\})*\}/g, ""); return r === nbt ? r : semDentro(r); };
const lerPilhas = (nbt: string): Pilha[] => [...semDentro(nbt).matchAll(/\{[^{}]*\}/g)].flatMap(([t]) => {
	const [id, n, s] = [/id: "minecraft:(\w+)"/.exec(t), /count: (\d+)/.exec(t), /Slot: (\d+)b/.exec(t)];
	return id && s ? [{ espaco: Number(s[1]), item: id[1]!, quantidade: Number(n?.[1] ?? 1) }] : [];
});
const contar = (ps: readonly Pilha[]) => somar(...ps.map((p) => ({ [p.item]: p.quantidade })));
const doBau = async (p: Pos) => lerPilhas((await m.perguntar(`data get block ${no(p)} Items`, /has the following block data: (.*)|Found no elements matching|is not a block entity/))[1] ?? "");
const daMochila = async (i: number) => lerPilhas((await m.perguntar(`data get entity ${NOMES[i]} Inventory`, new RegExp(`${NOMES[i]} has the following entity data: (.*)`)))[1] ?? "");
async function caidos(): Promise<number> {
	return Number((await m.perguntar("execute if entity @e[type=item]", /Test passed, count: (\d+)|Test failed/))[1] ?? 0);
}
const tiposDe = (ps: readonly Pilha[]) => [...new Set(ps.map((p) => tipoDoItem(p.item)))];
/** Pilhas do mesmo item juntas, sem buraco, e no máximo uma pela metade. */
const emOrdem = (ps: readonly Pilha[]) => {
	const itens = [...ps].sort((a, b) => a.espaco - b.espaco);
	const quais = [...new Set(itens.map((p) => p.item))];
	return itens.every((p, i) => p.espaco === i) && itens.filter((p, i) => p.item !== itens[i - 1]?.item).length === quais.length
		&& quais.every((q) => itens.filter((p) => p.item === q && p.quantidade < maxPilha(q)).length < 2);
};
const resumo = (ps: readonly Pilha[]) => (ps.length === 0 ? "vazio" : `${tiposDe(ps).join(" + ")}: ${Object.entries(contar(ps)).map(([i, n]) => `${n} ${i}`).join(", ")}`);

/** Muitos itens de sete tipos. */
const MISTURA: Itens = { oak_log: 100, birch_planks: 90, cobblestone: 200, granite: 130, sand: 70, dirt: 128, iron_ingot: 20, raw_copper: 80, bread: 60, wheat_seeds: 30, oak_sapling: 12, bone: 9, string: 20, rotten_flesh: 33 };
const PRACA: Pos[] = [0, 2, 4, 6, 8, 10, 12, 14].map((x) => ({ x, y: Y, z: 0 }));

try {
	await rm(join(PASTA, "quadro.db"), { force: true });
	const ponte2 = await prepararCliente(join(PASTA, "jogo"), Number(values.ponte));
	const [jogo2] = semGradle(["Casa"], { pasta: join(PASTA, "jogo"), nome: NOMES[1], endereco: `127.0.0.1:${25600 + vaga}` }) ?? [];
	if (!jogo2) throw new Error("abra o programa uma vez antes, para o Gradle preparar o jogo");
	segundo = spawn(jogo2.java.replace(/java\.exe$/, "javaw.exe"), jogo2.opcoes, { cwd: jogo2.pasta, stdio: "ignore", env: { ...process.env, SDL_WINDOW_ACTIVATE_WHEN_SHOWN: "0" } });
	await esperarNoMundo(ponte2, NOMES[1], segundo);
	const corpos: Corpo[] = [m.corpo, new CorpoMcpFabric(ponte2)];
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule keep_inventory true", "time set day", "weather clear", "forceload add -32 -32 47 47");
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));

	/** Cada cena começa do zero: mochilas e baús novos, memórias novas, e só o quadro entre os dois. */
	async function cena(baus: readonly Pos[], lugares: readonly Pos[] = PRACA): Promise<ContextoVivo[]> {
		for (const r of relogios.splice(0)) clearInterval(r);
		for (const q of quadros.splice(0)) q.fechar();
		await rm(join(PASTA, "quadro.db"), { force: true });
		m.comando(`fill -20 ${Y} -20 40 ${Y + 6} 20 air`, `fill -20 ${Y - 1} -20 40 ${Y - 1} 20 grass_block`, "kill @e[type=item]", ...NOMES.flatMap((n, i) => [`clear ${n}`, `effect give ${n} saturation 5 5 true`, `tp ${n} ${3 + i * 6} ${Y} 6`]));
		await esperar(1_500);
		for (const p of baus) m.comando(`setblock ${no(p)} chest`);
		await esperar(1_500);
		return corpos.map((corpo, i) => {
			const q = new Quadro(join(PASTA, "quadro.db"), NOMES[i]!);
			quadros.push(q);
			const equipe = new Elos(q);
			const ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => m.anotar(`[${i + 1}] ${t}`), equipe });
			ctx.usarReflexo(new Reflexos(ctx).agir);
			ctx.memoria.guardar("estoque da equipe", lugares);
			ctx.memoria.guardar("meus", baus.map(k));
			relogios.push(setInterval(() => equipe.pulsar(ctx), 1_000));
			return ctx;
		});
	}
	const dar = async (i: number, itens: Itens) => {
		for (const [item, n] of Object.entries(itens)) m.comando(`give ${NOMES[i]} ${item} ${n}`);
		await esperar(1_500);
	};
	const encherBau = (p: Pos, pilhas: readonly (readonly [string, number])[]) => m.comando(...pilhas.map(([item, n], s) => `item replace block ${no(p)} container.${s} with ${item} ${n}`));
	const tudo = async (baus: readonly Pos[]) => somar(...(await Promise.all([...baus.map(doBau), daMochila(0), daMochila(1)])).map(contar));
	/** Confere os baús no servidor. */
	async function olharBaus(lugares: readonly Pos[], nome: string): Promise<Pilha[][]> {
		const cada: Pilha[][] = [];
		for (const p of lugares) cada.push(await doBau(p));
		const cheios = cada.filter((b) => b.length > 0);
		linha(cheios.every((b) => tiposDe(b).length === 1), `${nome}: ${cheios.length} baús com coisa, ${cheios.filter((b) => tiposDe(b).length === 1).length} com um tipo só`);
		linha(cheios.every(emOrdem), `${nome}: ${cheios.filter(emOrdem).length} de ${cheios.length} com as pilhas juntas e em ordem`);
		cada.forEach((b, i) => { if (b.length > 0) console.log(`    ${k(lugares[i]!)} ${resumo(b)}`); });
		return cada;
	}
	const conservou = async (antes: Itens, lugares: readonly Pos[], nome: string) => {
		const mudou = diferenca(antes, await tudo(lugares));
		linha(mudou.length === 0 && await caidos() === 0, `${nome}: ${Object.values(antes).reduce((s, n) => s + n, 0)} itens antes, sumiram ou apareceram: ${mudou.join(", ") || "nenhum"}; no chão: ${await caidos()}`);
	};

	const cenas: Record<string, () => Promise<void>> = {
		/** O armazém ficou pronto longe do dormitório: vai tudo para ele, um tipo por baú duplo, e o outro Golem sabe sem ir lá. */
		async mudanca() {
			const casa = projetoDoDormitorio("oak"), sala = gerar(plantaDoEstilo(completar({ modelo: "armazem", madeira: "spruce" })));
			const o = { x: 14, y: Y - 1, z: -12 }, la = { x: 114, y: Y - 1, z: -12 }, chest = (e: string) => e.startsWith("chest");
			// Como nas vilas de antes: baús simples, um a um.
			const simples: LugarDeBau[] = [...bausDoProjeto(casa), ...vagasDeBau(casa, 4)].map(({ x, y, z }) => deslocarBau({ x, y, z }, o));
			const armazem = bausDoProjeto(sala).map((b): LugarDeBau => ({ ...deslocarBau(b, la), armazem: true })), lugares = [...armazem, ...simples];
			const [um, dois] = await cena([], lugares) as [ContextoVivo, ContextoVivo];
			m.comando("forceload add 96 -32 143 31", `fill 90 ${Y} -20 140 ${Y + 9} 20 air`, `fill 90 ${Y - 1} -20 140 ${Y - 1} 20 grass_block`);
			await esperar(2_000);
			for (const [p, de] of [[casa, o], [sala, la]] as const) for (const b of [...p.blocos].sort((a, c) => Number(/torch|_door/.test(a.estado)) - Number(/torch|_door/.test(c.estado)))) {
				if (p === casa && chest(b.estado)) continue;
				m.comando(`setblock ${no(deslocarBau(b, de))} ${b.estado}${/_door/.test(b.estado) ? " strict" : ""}`);
			}
			for (const p of simples) m.comando(`setblock ${no(p)} chest`);
			for (const c of [um, dois]) {
				c.memoria.guardar("meus", simples.map(k));
				// Como o chefe manda junto com cada tarefa: ninguém cava atalho por dentro das obras.
				for (const [p, de] of [[casa, o], [sala, la]] as const) proteger(c, { dimensao: "overworld", min: { x: de.x, y: de.y, z: de.z }, max: { x: de.x + p.tamanho.x - 1, y: de.y + p.tamanho.y - 1, z: de.z + p.tamanho.z - 1 } });
			}
			await esperar(2_000);
			const itens = Object.entries({ ...MISTURA, leather: 64, stone_axe: 1 });
			simples.forEach((p, b) => encherBau(p, Array.from({ length: 16 }, (_, s) => { const [i, n] = itens[(b * 5 + s * 3) % itens.length]!; return [i, Math.max(1, Math.min(maxPilha(i), (n * (s + 3)) % 65))] as const; })));
			m.comando(`item replace block ${no(simples[0]!)} container.20 with white_bed`, `tp Golem 16 ${Y} -2`, `tp Golem2 10 ${Y} 6`);
			await dar(0, { iron_axe: 1, bread: 10 });
			await esperar(2_000);
			/** O duplo inteiro: a metade `right` guarda os primeiros 27 espaços. */
			const inteiro = async (p: LugarDeBau): Promise<Pilha[]> => {
				const [aqui, ali] = [await doBau(p), await doBau(p.outra!)];
				const direita = /Test passed/.test((await m.perguntar(`execute if block ${no(p)} chest[type=right]`, /Test passed|Test failed/))[0]);
				const [a, b] = direita ? [aqui, ali] : [ali, aqui];
				return [...a, ...b.map((x) => ({ ...x, espaco: x.espaco + 27 }))];
			};
			const soma = async () => somar(...(await Promise.all([...armazem.map(inteiro), ...simples.map(doBau), daMochila(0), daMochila(1)])).map(contar));
			const antes = await soma(), pilhas = (await Promise.all(simples.map(doBau))).reduce((s, b) => s + b.length, 0), t = Date.now();
			let r = "andou", idas = 0, estava = false;
			const conta = setInterval(() => void um.corpo.estado().then((e) => { const agora = e.x > 90; if (agora && !estava) idas++; estava = agora; }, () => undefined), 1_000);
			for (let i = 0; i < 6 && r !== "pronto"; i++) r = await arrumarBaus(um, lugares);
			clearInterval(conta);
			linha(r === "pronto", `mudança: ${r} em ${Math.round((Date.now() - t) / 1000)} s, ${idas} idas de ${la.x - o.x} blocos para ${pilhas} pilhas em ${simples.length} baús simples`);
			const cada = await Promise.all(armazem.map(inteiro)), cheios = cada.filter((b) => b.length > 0), sobrou = await Promise.all(simples.map(doBau));
			cada.forEach((b, i) => { if (b.length > 0) console.log(`    ${k(armazem[i]!)} ${resumo(b)}`); });
			linha(cheios.every((b) => tiposDe(b).length === 1) && new Set(cheios.flatMap(tiposDe)).size === cheios.length, `mudança: ${cheios.length} duplos com coisa, cada um com um tipo, e nenhum tipo em dois`);
			linha(cheios.every(emOrdem), `mudança: ${cheios.filter(emOrdem).length} de ${cheios.length} em ordem`);
			linha(sobrou.flat().every((x) => x.item === "white_bed"), `mudança: no dormitório ficou ${resumo(sobrou.flat())}`);
			const depois = await soma(), mudou = diferenca(antes, depois);
			linha(mudou.length === 0 && await caidos() === 0, `mudança: ${Object.values(antes).reduce((s, n) => s + n, 0)} itens antes; sumiram ou apareceram: ${mudou.join(", ") || "nenhum"}; no chão: ${await caidos()}`);
			const paredes = await Promise.all(([[casa, o], [sala, la]] as const).flatMap(([p, de]) => p.blocos.filter((b) => !/chest|_door|_slab|_stairs|_fence|trapdoor|grass|dirt/.test(b.estado)).map(async (b) => /passed/.test((await m.perguntar(`execute if block ${no(deslocarBau(b, de))} ${b.estado}`, /Test passed|Test failed/))[0]))));
			linha(paredes.every(Boolean), `mudança: ${paredes.filter((x) => !x).length} blocos faltando nas duas casas, de ${paredes.length} conferidos`);
			await esperar(9_000);
			const nosBaus = somar(...cada.map(contar), ...sobrou.map(contar));
			for (const [i, c] of [um, dois].entries()) {
				const lembra = meusBaus(c, "overworld"), conta2 = somar(...lembra.map((l) => Object.fromEntries(itensDoBau(l)))), errado = diferenca(nosBaus, conta2);
				linha(errado.length === 0, `mudança: ${i === 0 ? "quem levou" : "o outro, sem ir lá,"} conta ${Object.values(conta2).reduce((s, n) => s + n, 0)} itens no estoque; o servidor, ${Object.values(nosBaus).reduce((s, n) => s + n, 0)}${errado.length > 0 ? `: ${errado.join(", ")}` : ""}`);
			}
			const outra = await arrumarBaus(um, lugares);
			linha(outra === "pronto" && diferenca(depois, await soma()).length === 0, `mudança: chamado de novo, ${outra}, sem mexer em nada`);
			// "guarda as coisas no baú", pedido por um jogador ao lado do armazém.
			await dar(0, { redstone: 200, lapis_lazuli: 100, flint: 70 });
			await guardarTudo(um);
			const novos = (await Promise.all(armazem.map(inteiro))).map((b) => b.filter((x) => /redstone|lapis|flint/.test(x.item))).filter((b) => b.length > 0);
			const noBau = contar(novos.flat());
			linha(noBau.redstone === 200 && noBau.lapis_lazuli === 100 && noBau.flint === 70, `mudança: a pedido, guardou nos duplos ${resumo(novos.flat())}, em ${novos.length} baús`);
			await mkdir(PASTA, { recursive: true });
			m.comando("gamemode spectator Golem", `tp Golem ${la.x + sala.entrada.x + 0.5} ${Y + 0.6} ${la.z + 2.4} facing ${la.x + sala.entrada.x + 0.5} ${Y + 0.9} ${la.z + 10}`);
			await esperar(12_000);
			await writeFile(join(PASTA, "armazem-por-dentro.png"), await m.foto());
			m.comando("gamemode survival Golem");
		},
		/** Três baús debaixo de uma árvore, ao lado de um dormitório de verdade: vão para dentro dele, e o outro Golem sabe sem ir lá. */
		async mato() {
			const casa = projetoDoDormitorio("oak"), o = { x: 14, y: Y - 1, z: -12 }, mundo = (b: Pos): Pos => ({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z });
			const teto = [...bausDoProjeto(casa), ...vagasDeBau(casa, 4)].map(mundo), mato = [0, 2, 4].map((x) => ({ x, y: Y, z: 6 })), todos = [...teto, ...mato];
			const [um, dois] = await cena([...teto.slice(0, 2), ...mato], todos) as [ContextoVivo, ContextoVivo];
			m.comando(...casa.blocos.map((b) => `setblock ${no(mundo(b))} ${b.estado}`), `fill -1 ${Y + 4} 5 5 ${Y + 4} 7 oak_leaves[persistent=true]`);
			encherBau(mato[0]!, [["brown_mushroom", 3], ["cooked_beef", 4], ["cooked_porkchop", 4], ["bread", 40]]);
			encherBau(mato[1]!, [...Array.from({ length: 8 }, () => ["dirt", 64] as const), ["iron_ingot", 18], ["coal", 64], ["coal", 49], ["stone_sword", 1]]);
			encherBau(mato[2]!, [["oak_log", 64], ["oak_log", 12], ["birch_log", 16], ["oak_planks", 3], ["stick", 4]]);
			await dar(0, { stone_axe: 1, oak_log: 8 });
			await esperar(2_000);
			const antes = await tudo(todos), t = Date.now();
			let r = "andou";
			for (let i = 0; i < 6 && r !== "pronto"; i++) {
				r = await arrumarBaus(um, todos);
				if (r === "falta-bau") { m.comando(`give ${NOMES[0]} chest`); await esperar(1_000); }
			}
			linha(r === "pronto", `mato: ${r} em ${Math.round((Date.now() - t) / 1000)} s`);
			const blocos = await um.corpo.blocos(mato);
			linha(blocos.every((b) => b.ar), `mato: ${blocos.filter((b) => b.id === "chest").length} baús ainda debaixo da árvore`);
			await olharBaus(teto, "mato, dentro do dormitório");
			const semBau = ({ chest: _, ...resto }: Itens): Itens => resto;
			const mudou = diferenca(semBau(antes), semBau(await tudo(teto)));
			linha(mudou.length === 0 && await caidos() === 0, `mato: sumiram ou apareceram: ${mudou.join(", ") || "nada"}`);
			await esperar(9_000);
			const sabe = meusBaus(dois, "overworld"), fora = sabe.filter((l) => mato.some((p) => k(p) === k(l)));
			linha(fora.length === 0 && sabe.some((l) => itensDoBau(l).has("iron_ingot")), `mato: o outro lembra de ${fora.length} baús que saíram, e acha o ferro em ${sabe.filter((l) => itensDoBau(l).has("iron_ingot")).map(k).join(" e ") || "lugar nenhum"}`);
		},
		/** Os dois chegam juntos, com a mochila cheia de tudo, a oito baús vazios. */
		async misturado() {
			const ctxs = await cena(PRACA);
			for (const i of [0, 1]) await dar(i, { ...MISTURA, stone_axe: 4 });
			const antes = await tudo(PRACA);
			const t = Date.now();
			const rs = await Promise.all(ctxs.map((c) => aliviar(c, PRACA, () => false)));
			linha(rs.every((r) => r === "pronto"), `misturado: ${rs.join(" e ")} em ${Math.round((Date.now() - t) / 1000)} s`);
			await olharBaus(PRACA, "misturado");
			await conservou(antes, PRACA, "misturado");
			for (const i of [0, 1]) console.log(`    ficou com ${NOMES[i]}: ${resumo(await daMochila(i))}`);
		},
		/** Só o primeiro guardou. O outro, que nunca abriu um baú, sabe pelo quadro em qual está cada coisa. */
		async procura() {
			const [um, dois] = await cena(PRACA);
			await dar(0, MISTURA);
			await aliviar(um!, PRACA, () => false, 1);
			await esperar(9_000);
			let certos = 0;
			const quero: Itens = { sand: 30, iron_ingot: 12, wheat_seeds: 25, oak_log: 50, bone: 4 };
			for (const [item, n] of Object.entries(quero)) {
				const onde = meusBaus(dois!, "overworld").filter((l) => (itensDoBau(l).get(item) ?? 0) >= n);
				if (onde.length !== 1) continue;
				const antes = contar(await doBau(onde[0]!))[item] ?? 0;
				await tirarDoBau(dois!, onde[0]!, item, n);
				if (antes - (contar(await doBau(onde[0]!))[item] ?? 0) === n) certos++;
			}
			const tem = contar(await daMochila(1));
			linha(certos === 5 && Object.entries(quero).every(([i, n]) => tem[i] === n), `procura: ${certos} de 5 itens achados no primeiro baú aberto, sem nunca ter visto os baús; tem ${Object.entries(tem).map(([i, n]) => `${n} ${i}`).join(", ")}`);
		},
		/** O baú das madeiras não tem mais espaço: a sobra vai para um novo, e só ela. */
		async cheio() {
			const [ctx] = await cena(PRACA.slice(0, 3));
			const [bau, pao] = PRACA;
			encherBau(bau!, [...Array.from({ length: 26 }, () => ["oak_log", 64] as const), ["oak_log", 40]]);
			encherBau(pao!, [["bread", 30]]);
			encherBau(PRACA[2]!, [["cobblestone", 64]]);
			await dar(0, { oak_log: 150, chest: 2 });
			const antes = await tudo(PRACA);
			const r = await abastecer(ctx!, "oak_log", 150, PRACA);
			const cada = await olharBaus(PRACA, "cheio");
			linha(r === "pronto" && contar(cada[0]!).oak_log === 27 * 64 && cada.slice(3).some((b) => contar(b).oak_log === 126), `cheio: ${r}; o primeiro com ${contar(cada[0]!).oak_log} troncos, a sobra em outro com ${cada.slice(3).map((b) => contar(b).oak_log ?? 0).join("/")}`);
			delete antes.chest;
			const depois = await tudo(PRACA);
			delete depois.chest;
			linha(diferenca(antes, depois).length === 0, `cheio: sumiram ou apareceram: ${diferenca(antes, depois).join(", ") || "nenhum"}`);
		},
		/** Seis entregas de cada um, ao mesmo tempo, que cabem todas no mesmo baú. */
		async mesmo() {
			const ctxs = await cena(PRACA.slice(0, 1), PRACA.slice(0, 1));
			const rs = await Promise.allSettled(ctxs.map(async (c, i) => {
				for (let n = 0; n < 6; n++) {
					const item = n % 2 ? "andesite" : "cobblestone";
					await dar(i, { [item]: 40 });
					await abastecer(c, item, 40, PRACA.slice(0, 1));
				}
			}));
			linha(rs.every((r) => r.status === "fulfilled"), `mesmo baú, 12 entregas: ${rs.map((r) => (r.status === "fulfilled" ? "todas" : (r.reason as Error).message)).join(" e ")}`);
			const [b] = await olharBaus(PRACA.slice(0, 1), "mesmo baú");
			const c = contar(b!);
			linha(c.cobblestone === 240 && c.andesite === 240, `mesmo baú: ${c.cobblestone} pedregulhos e ${c.andesite} andesitos dos dois`);
			await conservou({ cobblestone: 240, andesite: 240 }, PRACA.slice(0, 1), "mesmo baú");
		},
		/** Baús de antes: tudo em todos, mais coisas no chão. Os dois recebem a tarefa ao mesmo tempo. */
		async bagunca() {
			const ctxs = await cena(PRACA);
			const itens = Object.entries({ ...MISTURA, iron_pickaxe: 1, leather_boots: 1, bucket: 1 });
			PRACA.forEach((p, b) => encherBau(p, Array.from({ length: 18 }, (_, s) => { const [i, n] = itens[(b * 5 + s * 3) % itens.length]!; return [i, Math.max(1, Math.min(maxPilha(i), (n * (s + 3)) % 64))] as const; })));
			const chao: Itens = { feather: 7, cobblestone: 21, oak_log: 9 };
			Object.entries(chao).forEach(([i, n], j) => m.comando(`summon item ${1 + j * 6}.5 ${Y} 2.5 {Item:{id:"minecraft:${i}",count:${n}}}`));
			await esperar(2_000);
			const antes = somar(await tudo(PRACA), chao);
			let misturados = 0;
			for (const p of PRACA) if (tiposDe(await doBau(p)).length > 1) misturados++;
			const t = Date.now();
			const vezes = [0, 0];
			await Promise.all(ctxs.map(async (c, i) => { for (let r = "andou"; r === "andou" && vezes[i]! < 8; vezes[i]!++) { r = await arrumarBaus(c, PRACA); m.anotar(`[${i + 1}] arrumar: ${r}`); } }));
			linha(true, `bagunça: ${misturados} baús misturados no começo; ${vezes.join(" e ")} chamadas, ${Math.round((Date.now() - t) / 1000)} s`);
			await olharBaus(PRACA, "bagunça");
			await conservou(antes, PRACA, "bagunça");
			linha(ctxs.every((c) => bagunca(c, PRACA) === 0), `bagunça: pilhas fora do lugar, na conta de cada um: ${ctxs.map((c) => bagunca(c, PRACA)).join(" e ")}`);
		},
		/** Cortando madeira a 40 blocos dos baús, a mochila enche no meio. */
		async coleta() {
			const [ctx] = await cena(PRACA);
			for (let t = 0; t < 10; t++) m.comando(`fill ${-28 - (t % 5) * 3} ${Y} ${4 + Math.floor(t / 5) * 4} ${-28 - (t % 5) * 3} ${Y + 4} ${4 + Math.floor(t / 5) * 4} birch_log`);
			m.comando(`tp Golem -26 ${Y} 6`);
			const pesos: Itens = { iron_axe: 1, granite: 384, string: 400, leather: 300, sand: 250, bread: 20, feather: 200 };
			await dar(0, pesos);
			const pilhas = (await daMochila(0)).length;
			const servico = { lugares: PRACA, leva: (i: string) => i === "birch_log", voltar: true };
			avisarServico(ctx!, servico);
			// No meio da coleta entra mais coisa do que cabe com folga.
			let encheu = 0;
			const vigia = setInterval(() => void m.quantos("Golem", "birch_log").then((n) => { if (n >= 10 && !encheu) { encheu = n; m.comando("give Golem raw_copper 320", "give Golem clay_ball 100"); } }, () => undefined), 700);
			/** Quantos troncos ele levava quando o primeiro item chegou a um baú. */
			let naIda = -1;
			const espia = setInterval(() => { if (encheu && naIda < 0) void Promise.all([Promise.all(PRACA.map(doBau)), m.quantos("Golem", "birch_log")]).then(([b, n]) => { if (naIda < 0 && b.some((x) => x.length > 0)) naIda = n; }, () => undefined); }, 1_500);
			await coletar(ctx!, "birch_log", 40, ["birch_log"]).finally(() => { clearInterval(vigia); clearInterval(espia); });
			const fim = contar(await daMochila(0));
			const e = await m.posicao("Golem");
			linha((fim.birch_log ?? 0) >= 40, `coleta: ${pilhas} pilhas na saída, encheu com ${encheu} troncos, foi aos baús com ${naIda} e voltou, acabou com ${fim.birch_log} de 40 e ${(await daMochila(0)).length} pilhas; está a ${Math.round(Math.hypot(e.x + 34, e.z - 6))} blocos das árvores`);
			linha((fim.iron_axe ?? 0) === 1 && (fim.bread ?? 0) >= 1, `coleta: ficou com o machado (${fim.iron_axe}) e ${fim.bread} pães`);
			await olharBaus(PRACA, "coleta");
			const mudou = diferenca(somar(pesos, { raw_copper: 320, clay_ball: 100 }), await tudo(PRACA)).filter((d) => !d.startsWith("birch_log"));
			linha(encheu > 0 && mudou.length === 0 && await caidos() === 0, `coleta: do que ele levava, sumiu: ${mudou.join(", ") || "nada"}; no chão: ${await caidos()}`);
		},
		/** A 300 blocos da vila: com madeira, um baú ali mesmo; sem madeira, só o lixo sai. */
		async longe() {
			const [ctx] = await cena(PRACA);
			m.comando("forceload add 296 -8 312 8", `tp Golem 304 ${Y} 0`);
			await esperar(6_000);
			const pesos: Itens = { iron_pickaxe: 1, granite: 640, raw_gold: 384, leather: 576, rotten_flesh: 384, oak_log: 64 };
			await dar(0, pesos);
			const pilhas = (await daMochila(0)).length;
			const r = await pausarParaGuardar(ctx!, { lugares: PRACA, leva: () => false, voltar: true });
			const e = await m.posicao("Golem");
			const novos = ctx!.memoria.todos("bau", "overworld").filter((l) => l.x > 250);
			const baus = novos.map((l) => ({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) }));
			const guardado = somar(...(await Promise.all(baus.map(doBau))).map(contar));
			const depois = (await daMochila(0)).length;
			linha(r === "guardou" && baus.length > 0 && depois < pilhas - 10 && Math.hypot(e.x - 304, e.z) < 12, `longe: ${r}; de ${pilhas} para ${depois} pilhas, em ${baus.length} baú a ${Math.round(Math.hypot(e.x - 304, e.z))} blocos de onde estava`);
			const sumiu = diferenca(pesos, somar(guardado, contar(await daMochila(0)))).filter((d) => !/^(oak_|chest|crafting_table|stick)/.test(d));
			linha(sumiu.length === 0 && await caidos() === 0, `longe: fora a madeira do baú, sumiu: ${sumiu.join(", ") || "nada"}; no chão: ${await caidos()}`);
			m.comando("clear Golem", `tp Golem 304 ${Y} 200`);
			await esperar(5_000);
			await dar(0, { iron_pickaxe: 1, raw_gold: 640, leather: 960, rotten_flesh: 320, granite: 256 });
			const cheia = contar(await daMochila(0));
			await abrirEspaco(ctx!, 4);
			const ficou = contar(await daMochila(0));
			linha(ficou.raw_gold === cheia.raw_gold && ficou.leather === cheia.leather && ficou.iron_pickaxe === 1, `longe, sem madeira: largou só ${diferenca(cheia, ficou).join(", ")}; ficou com ${(await daMochila(0)).length} pilhas`);
			await irPara(ctx!, { x: 304, y: Y, z: 190 }, { alcance: 3 });
		},
	};
	for (const nome of values.so.split(",")) {
		m.anotar(`==== ${nome}`);
		try { await cenas[nome]!(); } catch (x) { linha(false, `${nome}: ${(x as Error).stack}`); }
	}
} catch (x) {
	ruins++;
	console.log(`✖ ${(x as Error).stack}`);
	m.anotar(`✖ ${(x as Error).message}`);
} finally {
	for (const r of relogios) clearInterval(r);
	if (segundo) fechar(segundo);
	await m.fechar();
	for (const q of quadros) q.fechar();
	console.log(`${((Date.now() - comeco) / 60_000).toFixed(1)} min ao todo`);
}
process.exit(ruins === 0 ? 0 : 1);
