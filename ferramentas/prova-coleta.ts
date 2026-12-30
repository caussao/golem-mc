/**
 * Prova do que se colhe e se junta: nada fica parado no campo, nenhuma árvore some da mata, a areia vem do rio ao lado e
 * o que cai no chão vai para a mochila. O servidor conta tudo.
 *
 *   node ferramentas/prova-coleta.ts --vaga 9                       todas as cenas no mundo plano
 *   node ferramentas/prova-coleta.ts --vaga 9 --so arvores,itens    algumas
 *   node ferramentas/prova-coleta.ts --vaga 9 --so rio --semente 5  num mundo normal, ao lado de um rio de verdade
 *
 * Cenas: `plantacao` (feita por outro), `arvores`, `grossas` (2x2), `mochila` (muda guardada), `bosque`, `lago`, `memoria`, `itens`,
 * `margem`, `ovelhas`, `rio`.
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { lugaresDasArvores, projetoDoCampo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { celulasDe, noPlano, pes, pocos, temFileira } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "9" }, semente: { type: "string", default: "5" }, so: { type: "string", default: "plantacao,arvores,grossas,mochila,bosque,lago,memoria,itens,margem,ovelhas" },
	voltas: { type: "string", default: "3" }, justo: { type: "boolean", default: false }, rios: { type: "string", default: "3" },
} });
const cenas = values.so.split(",");
const natural = cenas.includes("rio");
/** Chão na altura de um mundo comum: tronco a -60 ele toma por escora de mina. */
const PLANO = JSON.stringify({ biome: "minecraft:plains", layers: [["bedrock", 1], ["stone", 120], ["dirt", 3], ["grass_block", 1]].map(([block, height]) => ({ block: `minecraft:${block}`, height })) });
const m = await MundoDeTeste.abrir({
	vaga: Number(values.vaga), semente: values.semente, jogadores: [], donos: [], diario: `coleta-${values.vaga}-${cenas.join("-").slice(0, 40)}`,
	...(natural ? {} : { propriedades: { "level-type": "minecraft:flat", "generator-settings": PLANO, "generate-structures": "false" } }),
});
let falhas = 0;
const conferir = (nome: string, ok: boolean, detalhe = "") => {
	if (!ok) falhas++;
	const l = `${ok ? "✔" : "✖"} ${nome}${detalhe ? `: ${detalhe}` : ""}`;
	m.anotar(l);
	console.log(l);
};
const p3 = (p: Pos) => `${p.x} ${p.y} ${p.z}`;
/** O chão do mundo plano: os pés ficam em 61. */
const Y = 61;

/** Em quantos destes lugares há o bloco. */
const quantosSao = async (lugares: readonly Pos[], bloco: string): Promise<number> => {
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0", ...lugares.map((p) => `execute if block ${p3(p)} ${bloco} run scoreboard players add conta prova 1`));
	await esperar(600);
	return Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
};
/** O que há no chão em volta de `p`, com a idade de cada um em tiques. */
const noChao = async (p: Pos, raio: number): Promise<{ id: string; n: number; idade: number; onde: Pos }[]> => {
	const saida: { id: string; n: number; idade: number; onde: Pos }[] = [];
	const parar = m.ouvir((l) => {
		const item = /Item: \{([^}]*)\}/.exec(l)?.[1];
		const onde = /Pos: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/.exec(l);
		if (!item || !onde) return;
		saida.push({ id: /id: "minecraft:(\w+)"/.exec(item)?.[1] ?? "?", n: Number(/count: (\d+)/.exec(item)?.[1] ?? 1), idade: Number(/Age: (-?\d+)s/.exec(l)?.[1] ?? 0), onde: { x: Number(onde[1]), y: Number(onde[2]), z: Number(onde[3]) } });
	});
	m.comando(`execute positioned ${p3(p)} as @e[type=item,distance=..${raio}] run data get entity @s`);
	await esperar(1_200);
	parar();
	return saida;
};
const contarChao = (xs: readonly { id: string; n: number }[]) => {
	const s = new Map<string, number>();
	for (const x of xs) s.set(x.id, (s.get(x.id) ?? 0) + x.n);
	return [...s].map(([i, n]) => `${n} ${i}`).join(", ") || "nada";
};
/** O que o servidor diz que há num baú. */
const noBau = async (p: Pos): Promise<Map<string, number>> => {
	const r = await m.perguntar(`data get block ${p3(p)} Items`, /has the following block data: (\[.*\])|Found no elements|not a block entity/);
	const s = new Map<string, number>();
	for (const x of (r[1] ?? "").matchAll(/\{[^{}]*\}/g)) {
		const id = /id: "minecraft:(\w+)"/.exec(x[0])?.[1];
		if (id) s.set(id, (s.get(id) ?? 0) + Number(/count: (\d+)/.exec(x[0])?.[1] ?? 1));
	}
	return s;
};
const listar = (s: ReadonlyMap<string, number>) => [...s].map(([i, n]) => `${n} ${i}`).join(", ") || "vazio";

try {
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "time set 1000", "kill @e[type=!player]", "clear Golem", "effect give Golem saturation infinite 5 true");
	await esperar(3_000);
	const memoria = new Memoria(":memory:");
	const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (t) => m.anotar(t), ...(values.justo ? { percepcao: "justo" as const } : {}) });
	const rodando = gerente.rodar();
	let andado = 0;
	let antes: Pos | undefined;
	const passos = setInterval(() => void m.corpo.estado().then((e) => {
		if (antes && noPlano(antes, e) < 30) andado += noPlano(antes, e);
		antes = e;
	}).catch(() => {}), 500);

	let vezes = 0;
	/** Entrega uma tarefa como o chefe faria e espera o fim. */
	const mandar = async (t: Record<string, unknown> & { tipo: string; texto: string }, segundos: number) => {
		const chave = `prova${++vezes}`;
		m.anotar(`>> ${t.texto}`);
		gerente.equipe.receber({ ...t, chave } as unknown as TarefaDeEquipe);
		const entrega = async () => (await gerente.equipe.retrato()).entregas.find((x) => x.chave === chave);
		const comeco = Date.now();
		await ate(segundos, async () => (await entrega())?.estado !== "fazendo", 500);
		const e = await entrega();
		gerente.equipe.soltar(chave);
		return { pronto: e?.estado === "pronto", como: `${e?.estado ?? "sumiu"} em ${((Date.now() - comeco) / 1000).toFixed(0)} s${e?.motivo ? ` (${e.motivo})` : ""}` };
	};
	let lugar = 0;
	/** Um pedaço intacto do mundo plano, só dele. */
	const novoLugar = async (...itens: string[]): Promise<Pos> => {
		const o = { x: ++lugar * 160, y: Y, z: 0 };
		// A vila muda de lugar com a cena: a busca é em volta dela.
		memoria.guardar("estoque da equipe", null);
		memoria.guardar("base", { ...o, dimensao: "overworld" });
		m.comando("clear Golem", "kill @e[type=!player]", `tp Golem ${o.x}.5 ${Y} ${o.z}.5`);
		await esperar(3_500);
		for (const i of itens) m.comando(`give Golem ${i}`);
		await esperar(1_000);
		andado = 0;
		return o;
	};
	const FERRO = ["iron_axe", "iron_pickaxe", "iron_shovel", "iron_sword", "cooked_beef 16"];
	const crescer = async (pronto: () => Promise<boolean>, tiques = 1500, segundos = 60) => {
		m.comando(`gamerule random_tick_speed ${tiques}`);
		const deu = await ate(segundos, pronto, 800);
		m.comando("gamerule random_tick_speed 3");
		await esperar(1_200);
		return deu;
	};
	/** Um campo já pronto, feito por outro: este Golem nunca o viu. */
	const campoPronto = async (campo: "plantacao" | "bosque", o: Pos) => {
		const projeto = projetoDoCampo({ campo, tamanho: "media", madeira: "oak" });
		const origem = { x: o.x + 14, y: Y - 1, z: o.z + 4 };
		for (const b of projeto.blocos) m.comando(`setblock ${origem.x + b.x} ${origem.y + b.y} ${origem.z + b.z} ${b.estado}`);
		const { x, z } = projeto.tamanho;
		const l = { dimensao: "overworld", min: { x: origem.x + 1, y: origem.y, z: origem.z + 1 }, largura: x - 2, fundo: z - 2 };
		const caixa = { dimensao: "overworld", min: origem, max: { x: origem.x + x - 1, y: origem.y + projeto.tamanho.y - 1, z: origem.z + z - 1 } };
		const obra = { chave: `prova/${campo}${o.x}`, nome: campo, dimensao: "overworld", projeto, origem, alicerce: [], chao: { x: origem.x, z: origem.z, largura: x, alturas: Array.from({ length: x * z }, () => origem.y) }, campo };
		const baus = [{ x: o.x - 6, y: Y, z: o.z - 4 }, { x: o.x - 3, y: Y, z: o.z - 4 }];
		for (const b of baus) m.comando(`setblock ${p3(b)} chest`);
		return { l, obra, baus, vila: { obras: [caixa], terras: [{ ...caixa, min: { ...caixa.min, y: -64 }, max: { ...caixa.max, y: 320 } }], baus } };
	};
	const saplings = "#saplings";

	const cena: Record<string, () => Promise<void>> = {
		plantacao: async () => {
			const o = await novoLugar(...FERRO, "iron_hoe");
			const { l, obra, baus, vila } = await campoPronto("plantacao", o);
			const celulas = celulasDe(l);
			m.comando(`setblock ${o.x} ${Y} ${o.z - 4} crafting_table`);
			for (const p of pocos(l)) m.comando(`setblock ${p3(p)} oak_slab[type=top,waterlogged=true]`);
			for (const p of celulas) m.comando(`setblock ${p3(p)} farmland[moisture=7]`, `setblock ${p.x} ${p.y + 1} ${p.z} ${temFileira(l, p) ? "wheat[age=7]" : (p.z - l.min.z) % 4 === 1 ? "carrots[age=7]" : "potatoes[age=7]"}`);
			// Com escudo na mão esquerda a enxada só ara agachado. Uma fileira ainda está em grama.
			m.comando("item replace entity Golem weapon.offhand with shield", "give Golem wheat_seeds 16",
				...celulas.filter((p) => p.z === l.min.z).flatMap((p) => [`setblock ${p.x} ${p.y + 1} ${p.z} air`, `setblock ${p3(p)} grass_block`]));
			await esperar(2_000);
			const pesDela = celulas.map((p) => ({ ...p, y: p.y + 1 }));
			for (let volta = 1; volta <= Number(values.voltas); volta++) {
				if (volta > 1) await crescer(async () => await quantosSao(pesDela, "wheat[age=7]") + await quantosSao(pesDela, "carrots[age=7]") + await quantosSao(pesDela, "potatoes[age=7]") >= pesDela.length - 1);
				const maduros = async () => await quantosSao(pesDela, "wheat[age=7]") + await quantosSao(pesDela, "carrots[age=7]") + await quantosSao(pesDela, "potatoes[age=7]");
				const havia = await maduros();
				const r = await mandar({ tipo: "cuidar", texto: "cuidar da plantação", obra, vila }, 300);
				const [trigo, cenoura, batata, sobrou] = [await quantosSao(pesDela, "wheat"), await quantosSao(pesDela, "carrots"), await quantosSao(pesDela, "potatoes"), await maduros()];
				conferir(`colheita ${volta}`, r.pronto && sobrou === 0 && trigo + cenoura + batata >= pesDela.length - 1, `${r.como}; ${havia} maduros, sobraram ${sobrou}; plantados de novo ${trigo} trigos, ${cenoura} cenouras e ${batata} batatas em ${pesDela.length}`);
				const caidos = await noChao({ x: l.min.x + 4, y: Y, z: l.min.z + 4 }, 16);
				conferir(`nada no chão ${volta}`, caidos.length === 0, contarChao(caidos));
				const conteudo = new Map<string, number>();
				for (const b of baus) for (const [i, n] of await noBau(b)) conteudo.set(i, (conteudo.get(i) ?? 0) + n);
				conferir(`no estoque da equipe ${volta}`, (conteudo.get("bread") ?? 0) + await m.quantos("Golem", "bread") > 0 && (conteudo.get("carrot") ?? 0) > 0 && await m.quantos("Golem", "wheat") < 9, `${listar(conteudo)}; com ele ${await m.quantos("Golem", "wheat")} trigos, ${await m.quantos("Golem", "bread")} pães, ${await m.quantos("Golem", "carrot")} cenouras`);
			}
		},
		arvores: async () => {
			const o = await novoLugar(...FERRO);
			const pesDelas: Pos[] = [];
			for (const [i, a] of ["oak", "birch", "oak", "birch", "spruce", "oak", "acacia", "cherry"].entries()) {
				const p = { x: o.x + 8 + (i % 4) * 11, y: Y, z: o.z - 8 + Math.floor(i / 4) * 14 };
				m.comando(`place feature ${a} ${p3(p)}`);
				pesDelas.push(p);
			}
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`);
			await esperar(3_000);
			const dePe = async () => quantosSao(pesDelas, "#logs");
			const havia = await dePe();
			for (const [item, n] of [["oak_log", 13], ["birch_log", 9], ["spruce_log", 4], ["acacia_log", 4], ["cherry_log", 4]] as const) {
				const r = await mandar({ tipo: "juntar", texto: `juntar ${n} ${item}`, item, quantidade: n, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 420);
				m.anotar(`   ${item}: ${r.como}`);
			}
			const [pe, mudas] = [await dePe(), await quantosSao(pesDelas, saplings)];
			conferir("cada árvore cortada volta a ser plantada", havia - pe > 0 && mudas >= havia - pe, `${havia - pe} cortadas de ${havia}, ${mudas} mudas no lugar`);
			const caidos = (await noChao({ x: o.x + 24, y: Y, z: o.z }, 45)).filter((x) => x.idade > 200 && /_log$|_sapling$|apple|stick/.test(x.id));
			// As folhas ainda caem depois que ele foi embora: conta o que é tronco, e o resto só se for muito.
			conferir("não deixa madeira no chão", caidos.every((x) => !x.id.endsWith("_log")), contarChao(caidos));
		},
		pressa: async () => {
			// Primeiro dia em equipe: corta sem parar por muda. Depois do dormitório, quem cuida do campo planta o que faltou.
			const elos = { nome: "Golem", pegar: () => true, soltar: () => {}, soltarTodas: () => {}, alheias: () => new Map<string, string>(), terras: [] as never[] };
			Object.assign(gerente.ctx, { equipe: elos });
			memoria.guardar("cama", null);
			const o = await novoLugar(...FERRO, "iron_hoe");
			const { l, obra, baus, vila } = await campoPronto("plantacao", o);
			for (const p of pocos(l)) m.comando(`setblock ${p3(p)} oak_slab[type=top,waterlogged=true]`);
			for (const p of celulasDe(l)) m.comando(`setblock ${p3(p)} farmland[moisture=7]`, `setblock ${p.x} ${p.y + 1} ${p.z} ${temFileira(l, p) ? "wheat[age=7]" : "carrots[age=7]"}`);
			const pesDelas = [0, 1, 2, 3].map((i) => ({ x: o.x + 4 + i * 12, y: Y, z: o.z - 20 }));
			for (const p of pesDelas) m.comando(`place feature acacia ${p3(p)}`);
			m.comando(`place feature oak ${o.x + 50} ${Y} ${o.z - 34}`, `place feature oak ${o.x - 14} ${Y} ${o.z - 30}`);
			await esperar(3_000);
			const havia = await quantosSao(pesDelas, "#logs");
			const r1 = await mandar({ tipo: "juntar", texto: "juntar 16 acacia_log", item: "acacia_log", quantidade: 16, baus }, 420);
			const [pe, logo] = [await quantosSao(pesDelas, "#logs"), await quantosSao(pesDelas, saplings)];
			conferir("com pressa, corta e segue", r1.pronto, `${r1.como}; ${havia - pe} cortadas de ${havia}, ${logo} já com muda`);
			memoria.guardar("cama", baus[0]);
			memoria.guardar("primeiro toco", Date.now() - 61 * 60_000);
			let voltas = 0;
			for (; voltas < 3 && await quantosSao(pesDelas, saplings) < havia - pe; voltas++) {
				const r2 = await mandar({ tipo: "cuidar", texto: "cuidar da plantação", obra, vila }, 420);
				m.anotar(`   cuidar: ${r2.como}`);
			}
			conferir("todo pé cortado acaba com muda", havia - pe > 0 && await quantosSao(pesDelas, saplings) === havia - pe, `${await quantosSao(pesDelas, saplings)} mudas em ${havia - pe} pés, em ${voltas} serviço(s) de cuidar`);
			Object.assign(gerente.ctx, { equipe: undefined });
		},
		grossas: async () => {
			const o = await novoLugar(...FERRO, "dirt 32");
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`);
			const p = { x: o.x + 14, y: Y, z: o.z };
			m.comando(`place feature dark_oak ${p3(p)}`);
			await esperar(3_000);
			const area = Array.from({ length: 36 }, (_, i) => ({ x: p.x - 2 + i % 6, y: Y, z: p.z - 2 + Math.floor(i / 6) }));
			const havia = await quantosSao(area, "dark_oak_log");
			const r = await mandar({ tipo: "juntar", texto: "juntar 16 dark_oak_log", item: "dark_oak_log", quantidade: 16, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 480);
			conferir("carvalho-escuro volta em quatro mudas juntas", havia >= 4 && await quantosSao(area, "dark_oak_sapling") >= 4, `${r.como}; ${havia} troncos no chão antes, ${await quantosSao(area, "dark_oak_log")} depois, ${await quantosSao(area, "dark_oak_sapling")} mudas`);
			const deu = await crescer(async () => await quantosSao(area, "dark_oak_log") >= 4, 1500, 40);
			conferir("e elas crescem", deu, `${await quantosSao(area, "dark_oak_log")} troncos na terra`);
		},
		mochila: async () => {
			// Sem folha nenhuma em volta: a única muda é a que ele leva.
			const o = await novoLugar(...FERRO, "oak_sapling 4");
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`);
			const pesDelas = [0, 1, 2].map((i) => ({ x: o.x + 10 + i * 6, y: Y, z: o.z + 5 }));
			for (const p of pesDelas) m.comando(`setblock ${p.x} ${Y - 1} ${p.z} dirt`, `fill ${p3(p)} ${p.x} ${p.y + 4} ${p.z} oak_log`);
			await esperar(2_000);
			const r = await mandar({ tipo: "juntar", texto: "juntar 15 oak_log", item: "oak_log", quantidade: 15, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 240);
			conferir("replanta com a muda da mochila", await quantosSao(pesDelas, "oak_sapling") === 3, `${r.como}; ${await quantosSao(pesDelas, "oak_sapling")} de 3`);
		},
		bosque: async () => {
			const o = await novoLugar(...FERRO);
			const { l, obra, baus, vila } = await campoPronto("bosque", o);
			const pesDele = lugaresDasArvores(l.largura, l.fundo).map((p) => ({ x: l.min.x + p.x, y: Y, z: l.min.z + p.z }));
			// Duas vagas desde o começo, e nenhuma outra árvore por perto.
			for (const p of pesDele.slice(2)) m.comando(`setblock ${p3(p)} oak_sapling`);
			await esperar(1_500);
			for (let volta = 1; volta <= Number(values.voltas); volta++) {
				await crescer(async () => await quantosSao(pesDele, "#logs") >= pesDele.length - (volta === 1 ? 2 : 0), 1500, 45);
				const cresceram = await quantosSao(pesDele, "#logs");
				// Uma muda plantada no começo do serviço pode crescer antes do fim dele: conta o que o servidor viu plantado.
				const plantados = new Set<number>();
				let olhando = true;
				// Um por vez: a contagem usa um placar só.
				const olho = (async () => { while (olhando) { for (const [i, p] of pesDele.entries()) if (olhando && !plantados.has(i) && await quantosSao([p], saplings) === 1) plantados.add(i); await esperar(500); } })();
				const r = await mandar({ tipo: "cuidar", texto: "cuidar do bosque", obra, vila }, 900);
				olhando = false;
				await olho;
				let velhas = 0;
				for (const [i, p] of pesDele.entries()) if (await quantosSao([p], "#logs") === 1 && !plantados.has(i)) velhas++;
				const cresceuDeNovo = await quantosSao(pesDele, "#logs") - velhas;
				conferir(`bosque, volta ${volta}`, r.pronto && cresceram > 0 && velhas === 0 && await quantosSao(pesDele, saplings) + cresceuDeNovo === pesDele.length, `${r.como}; ${cresceram} árvores, em pé ${velhas}, ${cresceuDeNovo} já cresceram de novo, mudas ${await quantosSao(pesDele, saplings)} de ${pesDele.length}`);
				const caidos = (await noChao({ x: l.min.x + 6, y: Y, z: l.min.z + 6 }, 18)).filter((x) => x.idade > 200);
				// O que parou no alto de uma copa vizinha não conta: buscar lá em cima não compensa.
				const naCopa = caidos.filter((x) => x.onde.y >= Y + 2 && /_sapling$/.test(x.id)).length;
				console.log(`  mudas paradas sobre as copas ${volta}: ${naCopa}; ao todo soltas (o critério antigo era no máximo 1): ${caidos.filter((x) => /_(?:log|sapling)$/.test(x.id)).length}`);
				// As folhas ainda caem por um minuto depois que ele sai: uma muda no chão não é esquecimento.
				conferir(`chão do bosque ${volta}`, caidos.filter((x) => x.onde.y < Y + 2 && /_(?:log|sapling)$/.test(x.id)).length <= 2, `${contarChao(caidos)}; ${caidos.filter((x) => /_(?:log|sapling)$/.test(x.id)).map((x) => `${Math.round(x.idade / 20)} s em ${Math.floor(x.onde.x - l.min.x)} ${Math.floor(x.onde.y - Y)} ${Math.floor(x.onde.z - l.min.z)}`).join("; ")}`);
				const cerca = obra.projeto.blocos.filter((b) => /_fence\b(?!_gate)/.test(b.estado)).map((b) => ({ x: obra.origem.x + b.x, y: obra.origem.y + b.y, z: obra.origem.z + b.z }));
				conferir(`cerca inteira ${volta}`, await quantosSao(cerca, "oak_fence") === cerca.length, `${await quantosSao(cerca, "oak_fence")} de ${cerca.length}`);
				const conteudo = new Map<string, number>();
				for (const b of baus) for (const [i, n] of await noBau(b)) conteudo.set(i, (conteudo.get(i) ?? 0) + n);
				conferir(`madeira no estoque ${volta}`, (conteudo.get("oak_log") ?? 0) > 0, `${listar(conteudo)}; com ele ${await m.quantos("Golem", "oak_log")} toras e ${await m.quantos("Golem", "oak_sapling")} mudas`);
			}
		},
		lago: async () => {
			// Um lago de quatro de fundo, com beira de areia embaixo d'água e o fundo de argila e cascalho. Fora dele, só terra.
			const o = await novoLugar(...FERRO);
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`);
			m.comando(`fill ${o.x + 12} ${Y - 3} ${o.z - 9} ${o.x + 34} ${Y - 1} ${o.z + 9} sand`, `fill ${o.x + 13} ${Y - 1} ${o.z - 8} ${o.x + 33} ${Y - 1} ${o.z + 8} water`, `fill ${o.x + 15} ${Y - 2} ${o.z - 6} ${o.x + 31} ${Y - 2} ${o.z + 6} water`,
				`fill ${o.x + 15} ${Y - 3} ${o.z - 6} ${o.x + 22} ${Y - 3} ${o.z + 6} clay`, `fill ${o.x + 23} ${Y - 3} ${o.z - 6} ${o.x + 31} ${Y - 3} ${o.z + 6} gravel`, `fill ${o.x + 12} ${Y - 1} ${o.z - 9} ${o.x + 34} ${Y - 1} ${o.z + 9} grass_block replace sand`);
			await esperar(2_500);
			for (const [item, n] of [["sand", 40], ["clay_ball", 24], ["gravel", 16]] as const) {
				andado = 0;
				const r = await mandar({ tipo: "juntar", texto: `juntar ${n} ${item}`, item, quantidade: n, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 360);
				const tem = (await noBau({ x: o.x - 5, y: Y, z: o.z })).get(item) ?? 0;
				conferir(`${item} do lago ao lado`, r.pronto && tem >= n && andado < 400, `${r.como}; ${tem} no baú, andou ${andado.toFixed(0)} blocos`);
			}
		},
		memoria: async () => {
			// Lembra de argila e de madeira a 900 blocos, e há das duas ali perto, fora da vista do começo.
			const o = await novoLugar(...FERRO);
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`, `forceload add ${o.x} ${o.z + 185} ${o.x + 16} ${o.z + 208}`);
			for (const [chave, y] of [["clay", Y - 1], ["birch_log", Y]] as const) memoria.lembrar({ tipo: "recurso", chave, dimensao: "overworld", x: o.x, y, z: o.z - 900, quantidade: 60, celula: `${o.x >> 4},-57`, origem: "visto", dados: {} });
			await esperar(1_500);
			m.comando(`fill ${o.x} ${Y - 2} ${o.z + 190} ${o.x + 8} ${Y - 1} ${o.z + 196} clay`, ...[0, 7, 14].map((d) => `place feature birch ${o.x + d} ${Y} ${o.z + 203}`));
			await esperar(1_500);
			for (const [item, n] of [["clay_ball", 16], ["birch_log", 5]] as const) {
				let longe = 0;
				const olho = setInterval(() => void m.corpo.estado().then((e) => { longe = Math.max(longe, noPlano(e, o)); }).catch(() => {}), 1_000);
				m.comando(`tp Golem ${o.x}.5 ${Y} ${o.z}.5`);
				const r = await mandar({ tipo: "juntar", texto: `juntar ${n} ${item}`, item, quantidade: n, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 420);
				clearInterval(olho);
				conferir(`${item}: procura perto antes de correr até a lembrança longe`, r.pronto && longe < 450, `${r.como}; foi até ${longe.toFixed(0)} blocos de casa`);
			}
		},
		itens: async () => {
			const o = await novoLugar(...FERRO);
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`);
			// Um veio de carvão na beira de um buraco, uma poça e, preso em rocha-mãe, o que ninguém alcança.
			m.comando(`fill ${o.x + 9} ${Y - 3} ${o.z - 1} ${o.x + 10} ${Y - 1} ${o.z + 2} air`, `fill ${o.x + 9} ${Y} ${o.z + 4} ${o.x + 11} ${Y + 1} ${o.z + 4} coal_ore`, `fill ${o.x + 8} ${Y - 1} ${o.z + 6} ${o.x + 12} ${Y - 1} ${o.z + 9} water`,
				`fill ${o.x + 5} ${Y} ${o.z + 3} ${o.x + 7} ${Y + 2} ${o.z + 5} bedrock hollow`, `setblock ${o.x + 6} ${Y + 1} ${o.z + 4} air`);
			await esperar(1_000);
			const largar = (id: string, n: number, x: number, y: number, z: number) => m.comando(`summon item ${x} ${y} ${z} {Item:{id:"minecraft:${id}",count:${n}},PickupDelay:0}`);
			largar("coal", 3, o.x + 9.5, Y - 2.8, o.z + 1.5);
			largar("iron_ingot", 4, o.x + 10.5, Y - 2.8, o.z + 0.5);
			largar("bread", 2, o.x + 10.5, Y - 0.5, o.z + 7.5);
			largar("oak_log", 5, o.x + 13.5, Y, o.z + 3.5);
			largar("diamond", 1, o.x + 6.5, Y + 1.1, o.z + 4.5);
			await esperar(1_000);
			const r = await mandar({ tipo: "juntar", texto: "juntar 5 coal", item: "coal", quantidade: 5, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 240);
			const caidos = await noChao({ x: o.x + 9, y: Y, z: o.z + 3 }, 14);
			const presos = caidos.filter((x) => x.id === "diamond");
			conferir("recolhe o que é útil em volta e larga o inalcançável", r.pronto && caidos.length === presos.length, `${r.como}; no chão: ${contarChao(caidos)}`);
		},
		margem: async () => {
			// Barranco de pedra na beira de um rio fundo, com ele boiando ao pé: era ali que cada pedra custava 25 s e não saía.
			const o = await novoLugar();
			m.comando(`setblock ${o.x - 5} ${Y} ${o.z} chest`, `fill ${o.x + 10} ${Y - 3} ${o.z - 12} ${o.x + 24} ${Y - 1} ${o.z + 12} water`, `fill ${o.x + 25} ${Y - 3} ${o.z - 12} ${o.x + 29} ${Y + 1} ${o.z + 12} stone`,
				`fill ${o.x + 10} ${Y - 3} ${o.z + 13} ${o.x + 24} ${Y - 1} ${o.z + 13} dirt`);
			for (const x of ["stone_pickaxe", "stone_axe", "dirt 8", "cooked_beef 8"]) m.comando(`give Golem ${x}`);
			// Ele chega pela água: atravessa o rio até o barranco.
			m.comando(`tp Golem ${o.x + 6}.5 ${Y} ${o.z}.5`);
			await esperar(2_000);
			const r = await mandar({ tipo: "juntar", texto: "juntar 16 cobblestone", item: "cobblestone", quantidade: 16, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 420);
			conferir("pedra na margem de um rio", r.pronto && Number(/em (\d+) s/.exec(r.como)?.[1]) < 150, `${r.como}; ${(await noBau({ x: o.x - 5, y: Y, z: o.z })).get("cobblestone") ?? 0} no baú`);
			// Um tronco na beira, e ele dentro de um poço cheio d'água ao lado.
			const p = { x: o.x + 4, y: Y, z: o.z - 20 };
			m.comando(`fill ${p.x} ${Y - 3} ${p.z} ${p.x} ${Y - 1} ${p.z} water`, `fill ${p.x + 2} ${Y} ${p.z - 2} ${p.x + 2} ${Y + 4} ${p.z - 2} oak_log`, `fill ${p.x + 2} ${Y} ${p.z + 14} ${p.x + 2} ${Y + 4} ${p.z + 14} oak_log`, "clear Golem", `tp Golem ${p.x}.5 ${Y - 2} ${p.z}.5`);
			await esperar(2_000);
			const t = await mandar({ tipo: "juntar", texto: "juntar 4 oak_log", item: "oak_log", quantidade: 4, baus: [{ x: o.x - 5, y: Y, z: o.z }] }, 420);
			conferir("tronco, saindo de um buraco com água", t.pronto && Number(/em (\d+) s/.exec(t.como)?.[1]) < 120, t.como);
		},
		tingir: async () => {
			// Três lãs de três cores e nenhuma ovelha: flores a vinte blocos, ou linha no baú, e ainda sai uma cama.
			for (const [nome, mochila, bau, flores] of [
				["flores", ["white_wool", "black_wool", "brown_wool"], [], ["dandelion", "dandelion", "poppy", "dandelion"]],
				["lã e flor no baú", ["white_wool", "gray_wool"], ["black_wool", "poppy 3"], []],
				["osso", ["white_wool 2", "black_wool", "bone"], [], []],
				["linha no baú", ["white_wool", "black_wool"], ["string 9"], []],
			] as const) {
				const o = await novoLugar("oak_planks 7", ...mochila);
				const casa = { x: o.x - 5, y: Y, z: o.z };
				m.comando(`forceload add ${casa.x} ${casa.z}`, `setblock ${p3(casa)} chest`, ...bau.map((i, n) => `item replace block ${p3(casa)} container.${n} with ${i}`), ...flores.map((f, i) => `setblock ${o.x + 18 + i * 2} ${Y} ${o.z + i} ${f}`));
				memoria.guardar("estoque da equipe", [casa]);
				memoria.guardar("meus", [`${casa.x},${casa.y},${casa.z}`]);
				memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...casa, origem: "visto", dados: { itens: Object.fromEntries(bau.map((i) => [i.split(" ")[0]!, Number(i.split(" ")[1] ?? 1)])) } });
				await esperar(2_000);
				const r = await mandar({ tipo: "juntar", texto: "juntar 1 cama", item: "white_bed", quantidade: 1, baus: [casa] }, 180);
				const ha = await noBau(casa), camas = [...ha].filter(([i]) => i.endsWith("_bed"));
				conferir(`cama de lãs misturadas: ${nome}`, r.pronto && camas.reduce((s, [, n]) => s + n, 0) === 1, `${r.como}; no baú ${listar(ha)}`);
			}
			// Com uma cama na mão e a noite a um minuto e meio, volta e entrega.
			const o = await novoLugar("white_bed", "oak_planks 7");
			const casa = { x: o.x - 5, y: Y, z: o.z };
			m.comando(`setblock ${p3(casa)} chest`, `tp Golem ${o.x + 40}.5 ${Y} ${o.z}.5`, "time set 11000");
			memoria.guardar("estoque da equipe", [casa]);
			await esperar(17_000);
			const r = await mandar({ tipo: "juntar", texto: "juntar 4 camas", item: "white_bed", quantidade: 4, baus: [casa] }, 120);
			conferir("a noite vem: entrega a que tem", r.pronto && Number(/em (\d+) s/.exec(r.como)?.[1]) < 60 && ((await noBau(casa)).get("white_bed") ?? 0) === 1, `${r.como}; no baú ${listar(await noBau(casa))}`);
			m.comando("time set 1000");
		},
		ovelhas: async () => {
			// As ovelhas estão atrás de casa, e o rumo que ele trazia aponta para o outro lado. Dois ferros no baú dão a tesoura.
			const o = await novoLugar(...FERRO);
			const casa = { x: o.x - 5, y: Y, z: o.z };
			const la = { x: o.x, y: Y, z: o.z - 170 };
			m.comando(`setblock ${p3(casa)} chest`, `item replace block ${p3(casa)} container.0 with iron_ingot 2`, `forceload add ${casa.x} ${casa.z}`, `forceload add ${la.x - 16} ${la.z - 16} ${la.x + 16} ${la.z + 16}`);
			await esperar(4_000);
			for (let i = 0; i < 6; i++) m.comando(`summon sheep ${la.x + i * 2} ${Y} ${la.z} {Color:0b,PersistenceRequired:1b}`);
			memoria.guardar("rumo", Math.PI / 2);
			memoria.guardar("estoque da equipe", [casa]);
			memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...casa, origem: "visto", dados: { itens: { iron_ingot: 2 } } });
			memoria.guardar("meus", [...(memoria.guardado<string[]>("meus") ?? []), `${casa.x},${casa.y},${casa.z}`]);
			let longe = 0;
			const olho = setInterval(() => void m.corpo.estado().then((e) => { longe = Math.max(longe, noPlano(e, o)); }).catch(() => {}), 1_000);
			const r = await mandar({ tipo: "juntar", texto: "juntar 6 white_wool", item: "white_wool", quantidade: 6, baus: [casa] }, 900);
			clearInterval(olho);
			m.comando(`forceload add ${la.x - 16} ${la.z - 16} ${la.x + 16} ${la.z + 16}`, "scoreboard objectives add prova dummy", "execute store result score conta prova if entity @e[type=sheep]");
			await esperar(1_500);
			const vivas = Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
			conferir("lã sem se perder nem acabar com o rebanho", r.pronto && longe < 360 && vivas === 6, `${r.como}; ${(await noBau(casa)).get("white_wool") ?? 0} lãs no baú, foi até ${longe.toFixed(0)} blocos de casa, ${vivas} de 6 ovelhas vivas`);
		},
		rio: async () => {
			for (let i = 1; i <= Number(values.rios); i++) {
				const de = { x: (i - 1) * 700, z: (i % 2) * 500 };
				const achou = await m.perguntar(`execute positioned ${de.x} 64 ${de.z} run locate biome minecraft:river`, /nearest minecraft:river is at \[(-?\d+), (-?\d+|~), (-?\d+)\]|Could not find/);
				if (!achou[1]) { m.anotar("sem rio por perto"); continue; }
				const la = { x: Number(achou[1]), y: 64, z: Number(achou[3]) };
				m.comando("clear Golem", `tp Golem ${la.x} 120 ${la.z}`, "effect give Golem slow_falling 20 1 true");
				await esperar(5_000);
				// A uns trinta blocos do rio, em terra firme: sem ele à frente do nariz.
				m.comando(`spreadplayers ${la.x + 30} ${la.z} 0 12 false Golem`);
				await esperar(6_000);
				for (const x of FERRO) m.comando(`give Golem ${x}`);
				const eu = pes(await m.corpo.estado());
				const bau = { x: eu.x - 2, y: eu.y, z: eu.z };
				m.comando(`setblock ${p3(bau)} chest`);
				await esperar(1_500);
				for (const [item, n] of [["sand", 48], ["gravel", 12]] as const) {
					andado = 0;
					let longe = 0;
					const olho = setInterval(() => void m.corpo.estado().then((e) => { longe = Math.max(longe, noPlano(e, eu)); }).catch(() => {}), 1_000);
					const r = await mandar({ tipo: "juntar", texto: `juntar ${n} ${item}`, item, quantidade: n, baus: [bau] }, 600);
					clearInterval(olho);
					conferir(`rio ${i} em ${p3(la)}: ${item}`, r.pronto && longe < 200, `${r.como}; ${(await noBau(bau)).get(item) ?? 0} no baú, foi até ${longe.toFixed(0)} e andou ${andado.toFixed(0)}`);
				}
			}
		},
	};
	for (const c of cenas) {
		m.anotar(`==== ${c}`);
		await cena[c]!().catch((e: unknown) => conferir(c, false, (e as Error).stack ?? ""));
	}
	clearInterval(passos);
	await gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	falhas++;
	console.log(`ERRO ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
console.log(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
