import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Classe, FONTES, Jogo, NIVEIS, type Passo, Planejador, type Receita, SemPlano, type Situacao } from "../src/index.ts";

const tabuas = ["oak_planks", "birch_planks"];
const mesa = (resultado: string, quantidade: number, linhas: string[], chave: Record<string, string[]>): Receita => {
	const largura = Math.max(...linhas.map((l) => l.length));
	return {
		id: resultado, onde: "mesa", resultado, quantidade, largura,
		grade: linhas.flatMap((l) => [...l.padEnd(largura)].map((c) => chave[c] ?? null)),
		cabeNoInventario: largura <= 2 && linhas.length <= 2,
	};
};
const fornalha = (resultado: string, de: string): Receita =>
	({ id: resultado, onde: "fornalha", resultado, quantidade: 1, largura: 1, grade: [[de]], cabeNoInventario: false });
const picareta = (material: string, itens: string[]) => mesa(`${material}_pickaxe`, 1, ["XXX", " / ", " / "], { X: itens, "/": ["stick"] });

const mini = new Jogo([
	mesa("oak_planks", 4, ["L"], { L: ["oak_log"] }),
	mesa("birch_planks", 4, ["L"], { L: ["birch_log"] }),
	mesa("stick", 4, ["P", "P"], { P: tabuas }),
	mesa("crafting_table", 1, ["PP", "PP"], { P: tabuas }),
	mesa("furnace", 1, ["CCC", "C C", "CCC"], { C: ["cobblestone"] }),
	picareta("wooden", tabuas), picareta("stone", ["cobblestone"]), picareta("iron", ["iron_ingot"]),
	fornalha("iron_ingot", "raw_iron"),
	mesa("bread", 1, ["WWW"], { W: ["wheat"] }),
	mesa("iron_block", 1, ["III", "III", "III"], { I: ["iron_ingot"] }),
	mesa("iron_ingot", 9, ["B"], { B: ["iron_block"] }),
], new Map<string, Classe>([["stone", "pickaxe"], ["cobblestone", "pickaxe"], ["iron_ore", "pickaxe"], ["deepslate_iron_ore", "pickaxe"]]),
new Map(NIVEIS.map((n) => [n, new Set(n === "wooden" ? ["iron_ore", "deepslate_iron_ore"] : [])] as const)));

const situacao = (inventario: Record<string, number>, resto: Partial<Situacao> = {}): Situacao =>
	({ inventario: new Map(Object.entries(inventario)), ...resto });

/** Executa o plano no papel. Falha se um passo usar algo que não existe naquele momento. */
function simular(passos: Passo[], s: Situacao): Map<string, number> {
	const inv = new Map(s.inventario);
	const soma = (i: string, n: number) => {
		const novo = (inv.get(i) ?? 0) + n;
		assert.ok(novo >= 0, `faltou ${i}: ${novo}`);
		inv.set(i, novo);
	};
	for (const p of passos) {
		if (p.tipo === "fabricar") {
			assert.ok(!p.mesa || s.estacoes?.mesa || inv.get("crafting_table"), `${p.receita.id} sem bancada`);
			for (const i of p.escolha) if (i) soma(i, -p.vezes);
			soma(p.receita.resultado, p.vezes * p.receita.quantidade);
		} else if (p.tipo === "fundir") {
			assert.ok(s.estacoes?.fornalha || inv.get("furnace"), "sem fornalha");
			soma(p.entrada, -p.vezes);
			soma(p.combustivel, -p.quantidadeCombustivel);
			soma(p.receita.resultado, p.vezes);
		} else {
			if (p.tipo === "coletar" && p.ferramentas) assert.ok(p.ferramentas.some((f) => inv.get(f)), `${p.item} sem ferramenta`);
			soma(p.item, p.quantidade);
		}
	}
	return inv;
}

test("do zero até a picareta de ferro, com cada passo possível", () => {
	const s = situacao({});
	const passos = new Planejador(mini).planejar({ tipo: "ter", item: "iron_pickaxe", quantidade: 1 }, s);
	assert.equal(simular(passos, s).get("iron_pickaxe"), 1);
	assert.equal(passos.filter((p) => p.tipo === "coletar" && p.item.endsWith("_log")).length, 1, "uma viagem só para madeira");
});

test("exemplo do plano: 10 pedregulhos e 4 gravetos", () => {
	const s = situacao({ cobblestone: 10, stick: 4 }, { estacoes: { mesa: true } });
	const planejador = new Planejador(mini);
	const receita = mini.receitasDe("stone_pickaxe")[0]!;
	assert.equal(planejador.maximoPossivel(receita, s.inventario), 2);

	const comReserva = planejador.planejar({ tipo: "ter", item: "stone_pickaxe", quantidade: 1 }, s, { reserva: new Map([["stone_pickaxe", 1]]) });
	const depois = simular(comReserva, s);
	assert.equal(depois.get("stone_pickaxe"), 2);
	assert.equal(depois.get("cobblestone"), 4);

	const semReserva = planejador.planejar({ tipo: "ter", item: "stone_pickaxe", quantidade: 1 }, s);
	assert.equal(simular(semReserva, s).get("stone_pickaxe"), 1);
});

test("`ter` não refaz o que já existe; `fazer` faz novos", () => {
	const s = situacao({ stone_pickaxe: 1, cobblestone: 9, stick: 6 }, { estacoes: { mesa: true } });
	const planejador = new Planejador(mini);
	assert.deepEqual(planejador.planejar({ tipo: "ter", item: "stone_pickaxe", quantidade: 1 }, s), []);
	assert.equal(simular(planejador.planejar({ tipo: "fazer", item: "stone_pickaxe", quantidade: 3 }, s), s).get("stone_pickaxe"), 4);
});

test("pega do baú perto em vez de minerar, e ignora o baú longe demais", () => {
	const bau = (custo: number) => situacao({}, { baus: [{ id: "b1", itens: new Map([["iron_pickaxe", 1]]), custo }] });
	const passos = new Planejador(mini).planejar({ tipo: "ter", item: "iron_pickaxe", quantidade: 1 }, bau(20));
	assert.deepEqual(passos, [{ tipo: "bau", bau: "b1", item: "iron_pickaxe", quantidade: 1 }]);
});

test("muita pedra por juntar: refaz a picareta de pedra com a que já tem, em vez de seguir com a de madeira", () => {
	const casa = (tem: Record<string, number>, quantidade: number) => {
		const s = situacao({ stick: 4, oak_planks: 20, ...tem }, { estacoes: { mesa: true } });
		const passos = new Planejador(mini).planejarVarios([{ tipo: "ter", item: "cobblestone", quantidade }], s);
		const fim = simular(passos, s);
		assert.ok(fim.get("cobblestone")! >= quantidade, "repõe as que gastou");
		return fim;
	};
	assert.equal(casa({ cobblestone: 140 }, 254).get("stone_pickaxe"), 1);
	assert.equal(casa({ cobblestone: 140 }, 254).get("wooden_pickaxe"), undefined);
	assert.equal(casa({ cobblestone: 140, wooden_pickaxe: 1 }, 254).get("stone_pickaxe"), 1);
	assert.equal(casa({ cobblestone: 140, stone_pickaxe: 1 }, 254).get("stone_pickaxe"), 1, "a que tem basta");
	assert.equal(casa({ cobblestone: 140, wooden_pickaxe: 1 }, 146).get("stone_pickaxe"), undefined, "por tão pouco não compensa");
	assert.equal(casa({}, 60).get("wooden_pickaxe"), 1, "sem pedra nenhuma, começa pela de madeira");
});

test("não gasta o que está guardado", () => {
	const s = situacao({ cobblestone: 5, stick: 2, wooden_pickaxe: 1 }, { estacoes: { mesa: true } });
	const passos = new Planejador(mini).planejar({ tipo: "ter", item: "stone_pickaxe", quantidade: 1 }, s, { guardar: new Map([["cobblestone", 5]]) });
	assert.ok(simular(passos, s).get("cobblestone")! >= 5);
	assert.ok(passos.some((p) => p.tipo === "coletar" && p.item === "cobblestone"));
});

const JAR = join(import.meta.dirname, "../../../run/servidor/versions/26.4.1/server-26.4.1.jar");

test("usa a madeira que está mais perto", () => {
	const s = situacao({}, { distancia: (f) => (f.item === "birch_log" ? 5 : 300) });
	const passos = new Planejador(mini).planejar({ tipo: "ter", item: "wooden_pickaxe", quantidade: 1 }, s);
	assert.ok(passos.some((p) => p.tipo === "coletar" && p.item === "birch_log"));
	assert.ok(!passos.some((p) => p.tipo === "coletar" && p.item === "oak_log"));
});

test("três tábuas de bétula na mão ou no baú não o mandam buscar bétula longe, com carvalho ao lado", { skip: !existsSync(JAR) && "sem o jar do Minecraft" }, async () => {
	const jogo = await Jogo.doJar(JAR);
	const perto = (f: { item: string }) => (f.item === "birch_log" ? 62 : f.item === "oak_log" ? 10 : f.item === "coal" ? 200 : 300);
	const tem = { raw_iron: 12, furnace: 1, crafting_table: 1, wooden_pickaxe: 1 };
	const noBau = situacao(tem, { distancia: perto, baus: [{ id: "1,64,1", itens: new Map([["birch_planks", 3]]), custo: 10 }] });
	for (const s of [situacao({ ...tem, birch_planks: 3 }, { distancia: perto }), noBau]) for (const [item, quantidade] of [["iron_ingot", 12], ["barrel", 1], ["chest", 1]] as const) {
		const passos = new Planejador(jogo).planejar({ tipo: "ter", item, quantidade }, s);
		assert.ok(!passos.some((p) => p.tipo === "coletar" && p.item === "birch_log"), `${item}: ${JSON.stringify(passos)}`);
		assert.ok((simular(passos, s).get(item) ?? 0) >= quantidade);
	}
});

test("avisa quando não há como conseguir", () => {
	assert.throws(() => new Planejador(mini).planejar({ tipo: "ter", item: "bedrock", quantidade: 1 }, situacao({})), SemPlano);
});

test("com os dados reais do jogo: todo plano é executável, e o da picareta de ferro sai em menos de 50 ms", { skip: !existsSync(JAR) && "sem o jar do Minecraft" }, async () => {
	const jogo = await Jogo.doJar(JAR);
	const planejador = new Planejador(jogo);
	const inicio = process.cpuUsage();
	planejador.planejar({ tipo: "ter", item: "iron_pickaxe", quantidade: 1 }, situacao({}));
	// Tempo de processador, e não de relógio: o computador pode estar ocupado com outra coisa.
	const ms = process.cpuUsage(inicio).user / 1000;
	assert.ok(ms < 50, `${ms} ms`);

	let possiveis = 0;
	for (const item of new Set(jogo.receitas.map((r) => r.resultado))) {
		for (const s of [situacao({}), situacao({ oak_log: 3, cobblestone: 7, raw_iron: 2, coal: 1, stick: 1 })]) {
			let passos: Passo[];
			try {
				passos = planejador.planejar({ tipo: "ter", item, quantidade: 3 }, s);
			} catch (e) {
				if (e instanceof SemPlano) continue;
				throw e;
			}
			possiveis++;
			try {
				assert.ok(simular(passos, s).get(item)! >= 3);
			} catch (e) {
				throw new Error(`plano inválido para ${item}: ${(e as Error).message}`);
			}
		}
	}
	assert.ok(possiveis > 700, `só ${possiveis} planos possíveis`);
});

test("com o jogo de verdade, nunca desiste do que dá para conseguir, seja qual for a distância das fontes", { skip: !existsSync(JAR) }, async () => {
	const jogo = await Jogo.doJar(JAR);
	const planejador = new Planejador(jogo);
	// Sorteio com semente fixa: as mesmas situações em toda execução.
	let s = 7;
	const sorte = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
	const coisas = ["oak_log", "oak_planks", "stick", "cobblestone", "coal", "raw_iron", "iron_ingot", "copper_ingot", "raw_copper"];
	for (let k = 0; k < 400; k++) {
		const longe = new Map(FONTES.map((f) => [f, sorte() < 0.4 ? undefined : sorte() * (sorte() < 0.3 ? 5 : 300)]));
		const inventario: Record<string, number> = {};
		for (const i of coisas) if (sorte() < 0.2) inventario[i] = 1 + Math.floor(sorte() * 5);
		const s1 = situacao(inventario, { distancia: (f) => longe.get(f) });
		for (const item of ["crafting_table", "stone_pickaxe", "furnace", "torch", "chest", "iron_pickaxe", "iron_axe", "iron_sword", "white_bed", "bucket"]) {
			const passos = planejador.planejar({ tipo: "ter", item, quantidade: 1 }, s1);
			assert.ok((simular(passos, s1).get(item) ?? 0) >= 1, item);
		}
	}
});

test("vários itens num plano só: uma viagem de madeira, e o separado para um não vira ingrediente do outro", () => {
	const s = situacao({ oak_planks: 10, crafting_table: 1 });
	const pedidos = [{ tipo: "ter", item: "oak_planks", quantidade: 20 }, { tipo: "ter", item: "stick", quantidade: 8 }] as const;
	const passos = new Planejador(mini).planejarVarios(pedidos, s);
	assert.equal(passos.filter((p) => p.tipo === "coletar").length, 1);
	const inv = simular(passos, s);
	assert.ok(inv.get("oak_planks")! >= 20 && inv.get("stick")! >= 8, JSON.stringify([...inv]));
	assert.deepEqual(new Planejador(mini).planejarVarios(pedidos, { inventario: inv }), []);
});

test("tábuas para muitas peças saem numa fornada só, até onde os troncos da mão dão", () => {
	const planejador = new Planejador(mini);
	const pedidos = [["crafting_table", 1], ["stick", 8], ["wooden_pickaxe", 2], ["oak_planks", 30]].map(([item, quantidade]) => ({ tipo: "ter" as const, item: item as string, quantidade: quantidade as number }));
	const fornadas = (passos: Passo[]) => passos.filter((p) => p.tipo === "fabricar" && p.receita.resultado === "oak_planks").map((p) => (p as Extract<Passo, { tipo: "fabricar" }>).vezes);
	for (const troncos of [64, 14, 5, 0]) {
		const s = situacao({ oak_log: troncos }), passos = planejador.planejarVarios(pedidos, s), fim = simular(passos, s);
		for (const p of pedidos) assert.ok((fim.get(p.item) ?? 0) >= p.quantidade, `${p.item} com ${troncos} troncos`);
		assert.ok(fornadas(passos).length <= (troncos >= 14 ? 1 : 2), `${troncos} troncos: ${fornadas(passos)}`);
	}
	// Quem pede uma bancada de enfeite faz as duas de uma vez.
	const duas = planejador.planejarVarios(pedidos, situacao({ oak_log: 64 })).filter((p) => p.tipo === "fabricar" && p.receita.resultado === "crafting_table");
	assert.equal(duas.length, 1);
});

/** Como o gerente: faz só o primeiro passo e planeja de novo. */
function passoAPasso(planejador: Planejador, pedidos: readonly { tipo: "ter"; item: string; quantidade: number }[], inventario: Record<string, number>): string[] {
	let s = situacao(inventario);
	const feitos: string[] = [];
	for (let i = 0; i < 80; i++) {
		const [p] = planejador.planejarVarios(pedidos, s);
		if (!p) return feitos;
		feitos.push(p.tipo === "fabricar" ? `${p.vezes * p.receita.quantidade} ${p.receita.resultado}` : p.tipo);
		s = situacao(Object.fromEntries(simular([p], s)));
	}
	return assert.fail(`não termina: ${feitos.slice(0, 12).join(", ")}`);
}
const ter = (item: string, quantidade: number) => ({ tipo: "ter" as const, item, quantidade });

test("com duas madeiras na mão, as tábuas da bancada não vão para a obra e voltam a faltar", () => {
	const misto = new Jogo([...mini.receitas.filter((r) => r.resultado !== "oak_planks"), mesa("oak_planks", 4, ["L"], { L: ["oak_log", "stripped_oak_log", "oak_wood"] }), mesa("oak_wood", 3, ["LL", "LL"], { L: ["oak_log"] })], new Map([["stone", "pickaxe"], ["cobblestone", "pickaxe"]] as [string, Classe][]), new Map());
	const feitos = passoAPasso(new Planejador(misto), [ter("wooden_pickaxe", 1), ter("oak_planks", 72)], { stripped_oak_log: 16 });
	assert.ok(feitos.filter((x) => x.endsWith("oak_planks")).length <= 2, feitos.join(", "));
	assert.ok(!feitos.some((x) => x.endsWith("oak_wood")), "tábua se faz do tronco, não da madeira de seis lados");
});

test("a bancada e a fornalha pedidas pela obra servem para trabalhar: não saem duas de cada", () => {
	const feitos = passoAPasso(new Planejador(mini), [ter("crafting_table", 1), ter("furnace", 1), ter("wooden_pickaxe", 1), ter("iron_ingot", 2)], { oak_log: 20, cobblestone: 40, raw_iron: 2, coal: 2, stone_pickaxe: 1 });
	assert.deepEqual(feitos.filter((x) => /crafting_table|furnace/.test(x)), ["1 crafting_table", "1 furnace"], feitos.join(", "));
});

test("fornalha acesa com o mesmo item: pouca coisa entra nela; muita pede outra", () => {
	const p = new Planejador(mini);
	const tem = { raw_iron: 12, coal: 4, cobblestone: 16, crafting_table: 1 };
	const quantas = (quantidade: number, vagas: number) => p.planejar({ tipo: "ter", item: "iron_ingot", quantidade }, situacao(tem, { noFogo: new Map([["iron_ingot", vagas]]) })).map((x) => x.tipo);
	assert.deepEqual(quantas(1, 14), ["fundir"]);
	assert.deepEqual(quantas(12, 4), ["fabricar", "fundir"]);
});

test("com trigo na mão ou no baú faz pão, mesmo sem saber onde achar trigo", () => {
	const p = new Planejador(mini);
	const pao = { tipo: "ter", item: "bread", quantidade: 3 } as const;
	const mesaPronta = { estacoes: { mesa: true, fornalha: false } };
	assert.deepEqual(p.planejar(pao, situacao({ wheat: 9 }, mesaPronta)).map((x) => x.tipo), ["fabricar"]);
	const baus = [{ id: "1,2,3", itens: new Map([["wheat", 9]]), custo: 5 }];
	assert.deepEqual(p.planejar(pao, situacao({}, { ...mesaPronta, baus })).map((x) => x.tipo), ["bau", "fabricar"]);
	assert.throws(() => p.planejar(pao, situacao({ wheat: 8 }, mesaPronta)), SemPlano);
});

test("cama pronta não se repinta: com uma marrom na mão, a branca sai de três lãs", () => {
	const j = new Jogo([
		...mini.receitas,
		mesa("white_bed", 1, ["WWW", "PPP"], { W: ["white_wool"], P: tabuas }),
		{ id: "pintar", onde: "mesa", resultado: "white_bed", quantidade: 1, largura: 2, grade: [["white_dye"], ["brown_bed"]], cabeNoInventario: true },
		{ id: "clarear", onde: "mesa", resultado: "white_wool", quantidade: 1, largura: 2, grade: [["white_dye"], ["brown_wool"]], cabeNoInventario: true },
		{ id: "tinta", onde: "mesa", resultado: "white_dye", quantidade: 3, largura: 1, grade: [["bone"]], cabeNoInventario: true },
	], new Map(), new Map(NIVEIS.map((n) => [n, new Set<string>()] as const)));
	const passos = new Planejador(j).planejar({ tipo: "ter", item: "white_bed", quantidade: 1 }, situacao({ brown_bed: 1, brown_wool: 2, white_wool: 1, oak_planks: 8, crafting_table: 1 }));
	assert.ok(!JSON.stringify(passos).includes("bone"), JSON.stringify(passos));
	assert.ok(JSON.stringify(passos).includes("white_wool"));
});

test("lã: com quatro linhas na mão, faz dela em vez de ir atrás de ovelha", () => {
	const jogo = new Jogo([mesa("white_wool", 1, ["SS", "SS"], { S: ["string"] })], new Map(), new Map());
	const passos = new Planejador(jogo).planejar({ tipo: "ter", item: "white_wool", quantidade: 2 }, situacao({ string: 8 }));
	assert.deepEqual(passos.map((p) => p.tipo), ["fabricar"]);
	assert.deepEqual(new Planejador(jogo).planejar({ tipo: "ter", item: "white_wool", quantidade: 2 }, situacao({})).map((p) => p.tipo), ["cacar"]);
});

test("sem lembrar de árvore nenhuma, procura uma comum, e não bambu, para enxada, graveto ou baú", { skip: !existsSync(JAR) && "sem o jar do Minecraft" }, async () => {
	const jogo = await Jogo.doJar(JAR), planejar = (item: string, quantidade: number, tem = {}) => new Planejador(jogo).planejar({ tipo: "ter", item, quantidade }, situacao(tem, { distancia: () => undefined }));
	for (const [item, tem] of [["wooden_hoe", {}], ["stone_hoe", { cobblestone: 8, crafting_table: 1 }], ["stick", {}], ["chest", { crafting_table: 1 }], ["torch", { coal: 3 }]] as const) {
		const passos = planejar(item, 1, tem);
		assert.ok(passos.some((p) => p.tipo === "coletar" && /_log$/.test(p.item)), item);
		assert.ok(!passos.some((p) => p.tipo === "coletar" && /bamboo|jungle|mangrove|cherry/.test(p.item)), item);
	}
	assert.ok(planejar("bamboo", 3).some((p) => p.tipo === "coletar" && p.item === "bamboo"));
});

test("carne para assar, sem carvão: um tronco vira tábua; não vai atrás de bambu nem faz carvão vegetal", { skip: !existsSync(JAR) && "sem o jar do Minecraft" }, async () => {
	const jogo = await Jogo.doJar(JAR);
	for (const oak of [20, 80, 300]) for (const n of [4, 14]) {
		const s = situacao({ mutton: n, furnace: 1, crafting_table: 1, stone_pickaxe: 1 }, { distancia: (f) => (f.item === "oak_log" ? oak : undefined) });
		const passos = new Planejador(jogo).planejar({ tipo: "ter", item: "cooked_mutton", quantidade: n }, s);
		const colhe = passos.flatMap((p) => (p.tipo === "coletar" ? [`${p.item} ${p.quantidade}`] : []));
		assert.deepEqual(colhe, [`oak_log ${n === 4 ? 1 : 3}`], JSON.stringify(passos.map((p) => p.tipo)));
		assert.ok(!passos.some((p) => p.tipo === "fabricar" && /bamboo|_wood$/.test(p.receita.resultado)));
	}
});

test("fardo de feno na mochila vira trigo e pão, mesmo sem ninguém saber onde há trigo no mundo", () => {
	const p = new Planejador(new Jogo([mesa("bread", 1, ["WWW"], { W: ["wheat"] }), mesa("wheat", 9, ["H"], { H: ["hay_block"] })], new Map(), new Map()));
	const mesaPronta = { estacoes: { mesa: true, fornalha: false } };
	const pede = (itens: Record<string, number>) => p.planejar({ tipo: "ter", item: "bread", quantidade: 3 }, situacao(itens, mesaPronta)).map((x) => x.tipo === "fabricar" && `${x.vezes} ${x.receita.resultado}`);
	assert.deepEqual(pede({ hay_block: 1 }), ["1 wheat", "3 bread"]);
	assert.deepEqual(pede({ hay_block: 1, wheat: 2 }), ["1 wheat", "3 bread"]);
	assert.throws(() => p.planejar({ tipo: "ter", item: "bread", quantidade: 4 }, situacao({ hay_block: 1 }, mesaPronta)), SemPlano);
});
