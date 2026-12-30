/** O estoque da equipe com janelas de verdade: espaços, cursor e pilhas que não passam de 64. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Janela, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { TIPOS_DE_BAU, bagunca, foraDoLugar, verBaus, type TipoDeBau, tipoDoItem } from "../src/baus.ts";
import { Falha } from "../src/contexto.ts";
import { abastecer, aliviar, arrumarBaus, avisarServico, ingredientesDe, pausarParaGuardar } from "../src/estoque.ts";
import { abrirEspaco, maxPilha } from "../src/inventario.ts";
import { contarCamas } from "../src/camas.ts";
import { Oportunidades } from "../src/oportunidade.ts";
import { itensDoBau, meusBaus, porBau, tirarDoBau } from "../src/guardar.ts";
import { guardarTudo } from "../src/passeios.ts";
import { type LugarDeBau, metadePrincipal, outraMetade, projetoDoDormitorio, vagasDeBau } from "@golem/construcao";
import { MundoFalso, porBauNoMundo, tirarBauDoMundo } from "./mundo-falso.ts";

type Monte = { item: string; quantidade: number } | undefined;
const k = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const total = (ms: readonly Monte[]) => {
	const r: Record<string, number> = {};
	for (const m of ms) if (m) r[m.item] = (r[m.item] ?? 0) + m.quantidade;
	return r;
};
const PRACA: readonly Pos[] = [-3, -1, 1, 3, 5, 7, 9, 11].map((x) => ({ x, y: 64, z: 6 }));
const pilhas = (item: string, n: number): Monte[] => Array.from({ length: Math.ceil(n / maxPilha(item)) }, (_, i) => ({ item, quantidade: Math.min(maxPilha(item), n - i * maxPilha(item)) }));

/** Dois com o mesmo `mundo` e os mesmos `baus` são dois Golems na mesma vila. */
function cena(baus = new Map<string, Monte[]>(), mundo?: Map<string, string>, eu: Pos = { x: 2.5, y: 64, z: 0.5 }) {
	const w = new MundoFalso(eu, () => 63, mundo);
	const memoria = new Memoria(":memory:");
	const ctx = { ...w.contexto(), memoria, jogo: { classeDe: () => undefined, receitasDe: () => [] } as never };
	const mochila: Monte[] = Array.from({ length: 36 }, () => undefined);
	let aberto: Monte[] | undefined;
	let mao: Monte;
	let naMao = 0;
	const caidos: (Pos & { uuid: string; item: { id: string; quantidade: number } })[] = [];
	const por = (onde: Pos, conteudo: Monte[] = []) => {
		w.mundo.set(k(onde), "chest");
		baus.set(k(onde), Array.from({ length: 27 }, (_, i) => conteudo[i] && { ...conteudo[i] }));
	};
	/** Do duplo, o que há dentro fica guardado na metade principal, com 54 espaços. */
	const dono = (p: Pos): Pos => { const o = outraMetade(p, w.estado(p)); return o ? metadePrincipal(p, o) : p; };
	const porVirado = (onde: Pos, estado: string, conteudo: Monte[] = []): boolean => {
		if (!porBauNoMundo(w.mundo, onde, estado)) return false;
		const outra = outraMetade(onde, w.estado(onde)), d = dono(onde);
		const juntos = [...(outra ? baus.get(k(outra)) ?? [] : []), ...conteudo].filter(Boolean);
		if (outra) baus.delete(k(outra));
		baus.set(k(d), Array.from({ length: outra ? 54 : 27 }, (_, i) => juntos[i] && { ...juntos[i] }));
		return true;
	};
	const dar = (...ms: Monte[]) => { for (const m of ms) mochila[mochila.findIndex((x) => !x)] = m && { ...m }; };
	/** Na janela: primeiro o baú, depois a mochila e a barra. */
	const lugar = (s: number): [Monte[], number] => {
		const n = aberto?.length ?? 0;
		return s < n ? [aberto!, s] : [mochila, s - n < 27 ? s - n + 9 : s - n - 27];
	};
	const inventario = async () => mochila.flatMap((m, espaco) => (m ? [{ espaco, ...m }] : []));
	const janela = async () => ({ aberta: aberto !== undefined, tipo: "generic_9x3", tamanho: aberto?.length ?? 0, itens: (aberto ?? []).flatMap((m, espaco) => (m ? [{ espaco, ...m }] : [])) }) as Janela;
	const ir = ctx.corpo.ir;
	Object.assign(ctx.corpo, {
		inventario, janela, vestido: async () => [],
		abrir: async (p: Pos) => { aberto = baus.get(k(dono(p))); },
		fechar: async () => { if (mao) dar(mao); mao = undefined; aberto = undefined; },
		clicar: async (s: number, modo: string, botao = 0) => {
			const [l, i] = lugar(s);
			if (modo === "mover") {
				const m = l[i];
				if (!m) return janela();
				const para = l === mochila ? aberto! : mochila;
				for (const x of para) if (x?.item === m.item && x.quantidade < maxPilha(m.item)) { const n = Math.min(m.quantidade, maxPilha(m.item) - x.quantidade); x.quantidade += n; m.quantidade -= n; }
				const vago = para.findIndex((x) => !x);
				if (m.quantidade > 0 && vago >= 0) { para[vago] = { ...m }; m.quantidade = 0; }
				if (m.quantidade === 0) l[i] = undefined;
			} else if (mao && (!l[i] || l[i].item === mao.item)) {
				const n = Math.min(botao === 1 ? 1 : mao.quantidade, maxPilha(mao.item) - (l[i]?.quantidade ?? 0));
				l[i] = { item: mao.item, quantidade: (l[i]?.quantidade ?? 0) + n };
				mao = mao.quantidade > n ? { ...mao, quantidade: mao.quantidade - n } : undefined;
			} else [mao, l[i]] = [l[i], mao];
			return janela();
		},
		selecionar: async (s: number) => { naMao = s; },
		trocar: async (a: number, b: number) => { [mochila[a], mochila[b]] = [mochila[b], mochila[a]]; },
		largar: async (s: number) => { mochila[s] = undefined; },
		teclas: async (t: { frente?: boolean }) => { if (t.frente) w.eu = { x: Math.floor(w.mira.x) + 0.5, y: w.eu.y, z: Math.floor(w.mira.z) + 0.5 }; },
		colocar: async (p: Pos, estado: string) => {
			const m = mochila[naMao];
			if (m?.item !== estado.split("[")[0] || w.estado(p) !== "air" || (estado.startsWith("chest[") && !porVirado(p, estado))) return { aceito: false, motivo: "" };
			if (--m!.quantidade === 0) mochila[naMao] = undefined;
			if (estado.startsWith("chest[")) return { aceito: true, motivo: "" };
			if (estado === "chest") por(p);
			else w.mundo.set(k(p), estado);
			return { aceito: true, motivo: "" };
		},
		ir: async (p: Pos, o: object) => {
			const r = await ir(p, o);
			for (const c of [...caidos]) {
				if (Math.hypot(c.x - w.eu.x, c.z - w.eu.z) > 1.5 || mochila.every(Boolean)) continue;
				caidos.splice(caidos.indexOf(c), 1);
				dar({ item: c.item.id, quantidade: c.item.quantidade });
			}
			return r;
		},
		entidades: async (raio: number) => caidos.map((c) => ({ ...c, tipo: "item", especie: "item", distancia: Math.hypot(c.x - w.eu.x, c.z - w.eu.z) })).filter((c) => c.distancia <= raio),
	});
	/** Que tipos há em cada baú, no mundo e não na memória. */
	const tipos = () => [...baus.values()].map((b) => [...new Set(b.flatMap((m) => (m ? [tipoDoItem(m.item)] : [])))]);
	const tudo = () => total([...mochila, ...[...baus.values()].flat(), mao, ...caidos.map((c) => ({ item: c.item.id, quantidade: c.item.quantidade }))]);
	return { w, ctx, memoria, mochila, baus, caidos, por, porVirado, dono, dar, tipos, tudo };
}
const MISTURA: Monte[] = [
	...pilhas("oak_log", 100), ...pilhas("cobblestone", 200), ...pilhas("sand", 70), ...pilhas("iron_ingot", 20), ...pilhas("bread", 40), ...pilhas("wheat_seeds", 30), ...pilhas("bone", 9),
	...pilhas("dirt", 64), ...pilhas("oak_planks", 90), ...pilhas("stone_axe", 4),
];
/** As pilhas do mesmo item estão juntas, e no máximo uma pela metade. */
const emOrdem = (b: readonly Monte[]) => {
	const f = b.filter((m) => m !== undefined);
	return b.slice(0, f.length).every(Boolean) && new Set(f.map((m) => m.item)).size === f.filter((m, i) => m.item !== f[i - 1]?.item).length
		&& [...new Set(f.map((m) => m.item))].every((i) => f.filter((m) => m.item === i && m.quantidade < maxPilha(i)).length < 2);
};

/** Nenhuma receita: a cama não sai. */
const jogoSemReceitas = { classeDe: () => undefined, receitasDe: () => [], receitas: [] } as never;
test("lã repartida: ele deixa as duas dele; com três no baú, pega as três e a madeira para a cama, e não dando certo devolve a lã", async () => {
	const c = cena();
	const bau = PRACA[2]!, reservas = new Set<string>();
	c.por(bau, [{ item: "white_wool", quantidade: 1 }, { item: "oak_log", quantidade: 5 }]);
	c.dar({ item: "white_wool", quantidade: 2 });
	Object.assign(c.ctx, { jogo: jogoSemReceitas, equipe: { nome: "Ana", terras: [], colegas: () => [{ nome: "Bia", x: 0, y: 64, z: 0, dimensao: "overworld" }], pegar: (x: string) => { reservas.add(x); return true; }, soltar: (x: string) => void reservas.delete(x), soltarTodas: () => {}, alheias: () => new Map() } });
	Object.assign(c.ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
	c.memoria.guardar("meus", [k(bau)]);
	c.memoria.guardar("estoque da equipe", [bau]);
	c.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, dados: { itens: { white_wool: 1, oak_log: 5 } } });
	c.memoria.guardar("amanheceu", Date.now() - 8 * 60_000);
	contarCamas(c.ctx, new Map([["white_wool", 2]]));
	const o = new Oportunidades(c.ctx, { pode: () => true });
	assert.equal(await o.ver(), true);
	await o.pegar();
	assert.match(c.ctx.diario.join("\n"), /junto a white_wool da equipe/);
	assert.deepEqual([total([...c.baus.values()].flat()).white_wool, total(c.mochila).white_wool], [3, undefined], c.ctx.diario.join("\n"));
	assert.equal(c.tudo().oak_log, 5);
	assert.equal(reservas.size, 0);
	c.memoria.fechar();
});

test("lã repartida e nenhum baú na praça: ele faz o baú e deixa a lã nele", async () => {
	const c = cena(), bau = PRACA[2]!;
	c.dar({ item: "white_wool", quantidade: 2 }, { item: "oak_planks", quantidade: 8 });
	const { registrar } = c.ctx;
	// A bancada tem o seu teste: aqui o baú sai assim que ele resolve fazê-lo.
	c.ctx.registrar = (x: string) => { registrar(x); if (/faço um/.test(x)) c.dar({ item: "chest", quantidade: 1 }); };
	Object.assign(c.ctx, { jogo: jogoSemReceitas, equipe: { nome: "Ana", terras: [], colegas: () => [{ nome: "Bia", x: 0, y: 64, z: 0, dimensao: "overworld" }], pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map() } });
	Object.assign(c.ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
	c.memoria.guardar("estoque da equipe", [bau]);
	c.memoria.guardar("amanheceu", Date.now() - 8 * 60_000);
	contarCamas(c.ctx, new Map([["white_wool", 2]]));
	const naCelula = c.memoria.naCelula.bind(c.memoria);
	c.memoria.naCelula = ((d: string, tipo: "recurso", nome: string) => (nome === "Bia" ? [{ chave: "camas-da-equipe", dados: { conta: JSON.stringify({ camas: 0, las: { white_wool: 1 } }) } }] : naCelula(d, tipo, nome))) as typeof c.memoria.naCelula;
	const o = new Oportunidades(c.ctx, { pode: () => true });
	assert.equal(await o.ver(), true);
	await o.pegar();
	assert.equal(total([...c.baus.values()].flat()).white_wool, 2, c.ctx.diario.join("\n"));
	c.memoria.fechar();
});

test("lã na mão, nenhum baú, nem madeira nem árvore à vista: não sai pelo mundo atrás de madeira", async () => {
	const c = cena(), bau = PRACA[2]!;
	c.dar({ item: "white_wool", quantidade: 2 });
	Object.assign(c.ctx, { jogo: jogoSemReceitas, equipe: { nome: "Ana", terras: [], colegas: () => [{ nome: "Bia", x: 0, y: 64, z: 0, dimensao: "overworld" }], pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map() } });
	Object.assign(c.ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
	c.memoria.guardar("estoque da equipe", [bau]);
	c.memoria.guardar("amanheceu", Date.now() - 8 * 60_000);
	contarCamas(c.ctx, new Map([["white_wool", 2]]));
	const naCelula = c.memoria.naCelula.bind(c.memoria);
	c.memoria.naCelula = ((d: string, tipo: "recurso", nome: string) => (nome === "Bia" ? [{ chave: "camas-da-equipe", dados: { conta: JSON.stringify({ camas: 0, las: { white_wool: 1 } }) } }] : naCelula(d, tipo, nome))) as typeof c.memoria.naCelula;
	const o = new Oportunidades(c.ctx, { pode: () => true });
	assert.equal(await o.ver(), true);
	await o.pegar();
	assert.match(c.ctx.diario.join("\n"), /nem árvore por perto/);
	assert.equal(total(c.mochila).white_wool, 2);
	c.memoria.fechar();
});

test("cada item tem um tipo de baú, e o tipo certo", () => {
	const certos: Record<string, TipoDeBau> = {
		oak_log: "madeiras", stick: "madeiras", oak_sapling: "sementes e mudas", oak_leaves: "sementes e mudas", cobblestone: "pedras", red_sandstone: "pedras", sand: "terra e areia", dirt: "terra e areia",
		clay_ball: "terra e areia", raw_iron: "minérios e metais", coal: "minérios e metais", iron_ingot: "minérios e metais", deepslate_iron_ore: "minérios e metais", iron_pickaxe: "ferramentas e armaduras",
		stone_axe: "ferramentas e armaduras", water_bucket: "ferramentas e armaduras", beef: "comida", bread: "comida", wheat: "comida", wheat_seeds: "sementes e mudas", bone: "restos de bichos",
		white_wool: "restos de bichos", rotten_flesh: "restos de bichos", white_bed: "diversos", torch: "diversos", furnace: "pedras", cobbled_deepslate: "pedras",
	};
	for (const [item, tipo] of Object.entries(certos)) assert.equal(tipoDoItem(item), tipo, item);
	assert.equal(TIPOS_DE_BAU.length, 9);
});

test("mochila misturada: cada baú fica com um tipo só, em ordem, e nada se perde", async () => {
	const c = cena();
	for (const p of PRACA) c.por(p);
	c.dar(...MISTURA);
	const antes = c.tudo();
	await aliviar(c.ctx, PRACA, () => false, 1);
	assert.ok(c.tipos().every((t) => t.length <= 1), JSON.stringify(c.tipos()));
	assert.equal(new Set(c.tipos().flat()).size, 8);
	assert.ok([...c.baus.values()].every(emOrdem), JSON.stringify([...c.baus]));
	assert.deepEqual(c.tudo(), antes);
	// Das quatro iguais, duas de uso; e o que ele sempre leva.
	assert.deepEqual([total(c.mochila).stone_axe, total(c.mochila).cobblestone, total(c.mochila).oak_log], [2, 32, undefined]);
	c.memoria.fechar();
});

test("entrega para a equipe vai ao baú do tipo, mesmo que outro esteja antes na fila; cheio, abre outro ao lado", async () => {
	const c = cena();
	c.por(PRACA[0]!, pilhas("bread", 100));
	c.por(PRACA[1]!, [...pilhas("oak_log", 26 * 64), { item: "oak_log", quantidade: 60 }]);
	c.por(PRACA[2]!, pilhas("dirt", 64));
	c.por(PRACA[3]!);
	c.dar(...pilhas("oak_log", 80));
	assert.equal(await abastecer(c.ctx, "oak_log", 80, PRACA.slice(0, 4)), "pronto");
	assert.deepEqual(c.tipos(), [["comida"], ["madeiras"], ["terra e areia"], ["madeiras"]]);
	assert.deepEqual([total(c.baus.get(k(PRACA[1]!))!).oak_log, total(c.baus.get(k(PRACA[3]!))!).oak_log], [27 * 64, 26 * 64 + 60 + 80 - 27 * 64]);
	c.memoria.fechar();
});

test("nenhum baú abre: desiste depois de três, em vez de esperar um por um a fila toda", async () => {
	const c = cena();
	for (const p of PRACA) c.por(p);
	c.dar(...pilhas("cobblestone", 64));
	let vezes = 0;
	c.ctx.corpo.abrir = async () => { vezes++; throw new Falha("não abriu"); };
	await assert.rejects(abastecer(c.ctx, "cobblestone", 64, PRACA), /não há lugar/);
	assert.ok(vezes <= 9, `tentou ${vezes} vezes`);
});

test("sem baú do tipo: pede um se há madeira para ele; sem madeira, usa o que está de pé em vez de largar no chão", async () => {
	const c = cena();
	c.por(PRACA[0]!, pilhas("bread", 64));
	c.dar(...pilhas("cobblestone", 128), ...pilhas("oak_planks", 10));
	assert.equal(await abastecer(c.ctx, "cobblestone", 128, PRACA.slice(0, 2)), "falta-bau");
	c.dar({ item: "chest", quantidade: 1 });
	assert.equal(await abastecer(c.ctx, "cobblestone", 128, PRACA.slice(0, 2)), "pronto");
	assert.equal(c.w.estado(PRACA[1]!), "chest");
	assert.equal(total(c.baus.get(k(PRACA[1]!))!).cobblestone, 128);
	const semMadeira = cena();
	semMadeira.por(PRACA[0]!, pilhas("bread", 64));
	semMadeira.dar(...pilhas("cobblestone", 128));
	assert.equal(await abastecer(semMadeira.ctx, "cobblestone", 128, PRACA.slice(0, 2)), "pronto");
	assert.equal(total(semMadeira.baus.get(k(PRACA[0]!))!).cobblestone, 128);
	for (const x of [c, semMadeira]) x.memoria.fechar();
});

test("baús bagunçados: arruma tudo, junta as pilhas e recolhe o que está no chão em volta", async () => {
	const c = cena();
	const bagunca3 = [0, 1, 2].map((n) => MISTURA.map((m, i) => (i % 3 === n ? m : undefined)));
	PRACA.forEach((p, i) => c.por(p, [...(bagunca3[i] ?? []), ...(bagunca3[(i + 1) % 3] ?? [])]));
	c.caidos.push(...[0, 1, 2].map((i) => ({ x: 1.5 + i * 3, y: 64, z: 4.5, uuid: `c${i}`, item: { id: ["feather", "cobblestone", "oak_log"][i]!, quantidade: 5 } })));
	const antes = c.tudo();
	for (let i = 0, r = "andou"; r !== "pronto"; i++) {
		assert.ok(i < 10, c.ctx.diario.join("\n"));
		r = await arrumarBaus(c.ctx, PRACA);
	}
	assert.ok(c.tipos().every((t) => t.length <= 1), `${JSON.stringify(c.tipos())}\n${c.ctx.diario.join("\n")}`);
	assert.ok([...c.baus.values()].every(emOrdem));
	assert.deepEqual(c.caidos, []);
	assert.deepEqual(c.tudo(), antes);
	assert.equal(bagunca(c.ctx, PRACA), 0);
	// Arrumado, uma segunda volta não mexe em nada.
	const fotografia = JSON.stringify([...c.baus]);
	assert.equal(await arrumarBaus(c.ctx, PRACA), "pronto");
	assert.equal(JSON.stringify([...c.baus]), fotografia);
	c.memoria.fechar();
});

test("o que outro pôs há um segundo vale mais que a memória: ele abre, vê que é de outro tipo e procura outro baú", async () => {
	const a = cena();
	for (const p of PRACA) a.por(p);
	const b = cena(a.baus, a.w.mundo);
	a.dar(...pilhas("oak_log", 64));
	b.dar(...pilhas("cobblestone", 128));
	await abastecer(a.ctx, "oak_log", 64, PRACA);
	// A memória do segundo ainda diz que todos estão vazios.
	await abastecer(b.ctx, "cobblestone", 128, PRACA);
	assert.ok(a.tipos().every((t) => t.length <= 1), JSON.stringify(a.tipos()));
	for (const x of [a, b]) x.memoria.fechar();
});

test("coisas iguais em dois baús do mesmo tipo: o que chega vai para junto delas, e a arrumação junta o resto", async () => {
	const c = cena();
	const [a, b] = PRACA as [Pos, Pos];
	c.por(a, [...pilhas("cobblestone", 64), ...pilhas("oak_planks", 5)]);
	c.por(b, [...pilhas("oak_planks", 40), ...pilhas("oak_log", 30)]);
	for (const p of PRACA.slice(2)) c.por(p);
	for (let i = 0; i < 10 && await arrumarBaus(c.ctx, PRACA) !== "pronto"; i++);
	// Um segundo baú de madeiras, com umas tábuas que alguém deixou lá.
	const outro = PRACA.at(-1)!, tabuas = () => [...c.baus.values()].filter((x) => x.some((m) => m?.item === "oak_planks")).length;
	c.por(outro, pilhas("oak_planks", 6));
	c.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...outro, dados: { itens: { oak_planks: 6 }, livres: 26, emOrdem: true, tipo: "madeiras" } });
	assert.equal(tabuas(), 2);
	c.dar(...pilhas("oak_planks", 20));
	await abastecer(c.ctx, "oak_planks", 20, PRACA);
	assert.equal(total(c.baus.get(k(outro))!).oak_planks, 6, "o que chega vai para onde há mais");
	for (let i = 0; i < 10 && await arrumarBaus(c.ctx, PRACA) !== "pronto"; i++);
	assert.equal(tabuas(), 1, JSON.stringify([...c.baus].map(([p, x]) => [p, total(x)])));
	assert.equal(c.tudo().oak_planks, 71);
	c.memoria.fechar();
});

test("duas toras num baú longe não pagam a viagem; a pilha cheia de coisas, sim", () => {
	const c = cena();
	const longe = { x: 90, y: 64, z: 6 }, lugares = [PRACA[0]!, PRACA[1]!, longe];
	for (const p of lugares) c.por(p);
	const lembrar = (p: Pos, tipo: TipoDeBau, itens: Record<string, number>) => c.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...p, dados: { itens, livres: 20, emOrdem: true, tipo } });
	lembrar(PRACA[0]!, "madeiras", { oak_log: 30 });
	lembrar(PRACA[1]!, "pedras", { cobblestone: 30 });
	lembrar(longe, "pedras", { cobblestone: 64, oak_log: 2 });
	assert.equal(foraDoLugar(verBaus(c.ctx, "overworld", lugares)).length, 0);
	lembrar(longe, "pedras", { cobblestone: 64, oak_log: 200 });
	assert.equal(foraDoLugar(verBaus(c.ctx, "overworld", lugares)).length, 1);
	c.memoria.fechar();
});

test("o armazém fica pronto: o que chega vai para os baús dele, que vêm antes na lista", async () => {
	const c = cena();
	const praca = PRACA.slice(0, 2);
	const armazem = [30, 32].map((x) => ({ x, y: 64, z: 6 }));
	c.por(praca[0]!);
	c.dar(...pilhas("oak_log", 64));
	await abastecer(c.ctx, "oak_log", 64, praca);
	for (const p of armazem) c.por(p);
	c.dar(...pilhas("oak_log", 128));
	await abastecer(c.ctx, "oak_log", 128, [...armazem, ...praca]);
	assert.deepEqual([praca[0]!, armazem[0]!].map((p) => total(c.baus.get(k(p))!).oak_log), [64, 128]);
	c.memoria.fechar();
});

test("mochila quase cheia no meio de uma coleta: guarda, fica com o que o serviço usa e volta aonde estava", async () => {
	const c = cena(undefined, undefined, { x: 40.5, y: 64, z: 0.5 });
	for (const p of PRACA) c.por(p);
	c.dar(...pilhas("birch_log", 64 * 5), ...pilhas("granite", 64 * 12), ...pilhas("string", 64 * 6), ...pilhas("dirt", 64 * 7), { item: "iron_axe", quantidade: 1 });
	c.caidos.push({ x: 41.5, y: 64, z: 1.5, uuid: "x", item: { id: "birch_log", quantidade: 3 } });
	const servico = { lugares: PRACA, leva: (i: string) => i === "birch_log", voltar: true };
	assert.equal(await pausarParaGuardar(c.ctx, servico), "guardou");
	assert.equal(total(c.mochila).birch_log, 323, "a madeira do serviço, com a que tinha ficado no chão");
	assert.deepEqual([total(c.mochila).granite, total(c.mochila).string, total(c.mochila).iron_axe], [undefined, undefined, 1]);
	assert.ok(Math.hypot(c.w.eu.x - 40.5, c.w.eu.z - 0.5) <= 4, JSON.stringify(c.w.eu));
	assert.ok(c.tipos().every((t) => t.length <= 1));
	// Por poucas pilhas, ou cheia só do que ele veio buscar, não vale a viagem.
	c.dar(...pilhas("birch_log", 64 * 22), ...pilhas("granite", 64 * 2));
	const onde = { ...c.w.eu };
	assert.equal(await pausarParaGuardar(c.ctx, servico), "nada");
	assert.deepEqual(c.w.eu, onde);
	c.memoria.fechar();
});

test("mochila cheia longe da vila: põe um baú ali mesmo; sem madeira, só o lixo sai", async () => {
	const cheia = [...pilhas("granite", 64 * 10), ...pilhas("raw_gold", 64 * 6), ...pilhas("leather", 64 * 9), ...pilhas("rotten_flesh", 64 * 6)];
	const longe = { x: 400.5, y: 64, z: 0.5 };
	const c = cena(undefined, undefined, longe);
	c.dar(...cheia, ...pilhas("oak_log", 128), { item: "chest", quantidade: 1 });
	const antes = c.tudo();
	assert.equal(await pausarParaGuardar(c.ctx, { lugares: PRACA, leva: (i) => i === "oak_log", voltar: true }), "guardou");
	assert.equal(c.baus.size, 1);
	assert.ok(c.mochila.filter(Boolean).length < 12, String(c.mochila.filter(Boolean).length));
	assert.deepEqual({ ...c.tudo(), chest: 1 }, antes, "nada foi jogado fora");
	const sem = cena(undefined, undefined, longe);
	sem.dar(...cheia, ...pilhas("leather", 64 * 3));
	assert.equal(await pausarParaGuardar(sem.ctx, { lugares: PRACA, leva: () => false, voltar: true }), "nada");
	await abrirEspaco(sem.ctx, 3);
	const fica = total(sem.mochila);
	assert.deepEqual([fica.leather, fica.raw_gold], [64 * 12, 64 * 6], "o que presta fica");
	assert.ok((fica.rotten_flesh ?? 0) < 64 * 6);
	for (const x of [c, sem]) x.memoria.fechar();
});

test("mochila que enche no meio da coleta, com baú perto: guarda em vez de jogar fora", async () => {
	const c = cena();
	for (const p of PRACA) c.por(p);
	c.dar(...pilhas("bone", 64 * 5), ...pilhas("string", 64 * 9), ...pilhas("granite", 64 * 9), ...pilhas("oak_log", 64 * 11));
	const antes = c.tudo();
	avisarServico(c.ctx, { lugares: PRACA, leva: () => false, voltar: true });
	await abrirEspaco(c.ctx, 4, ["oak_log"]);
	assert.deepEqual(c.tudo(), antes, "nada foi para o chão");
	assert.equal(total(c.mochila).oak_log, 64 * 11);
	assert.ok(c.mochila.filter(Boolean).length <= 12);
	c.memoria.fechar();
});

test("quem joga sozinho também separa: dois baús, cada um com o que mais tem", async () => {
	const c = cena();
	c.por(PRACA[0]!, pilhas("cobblestone", 64 * 3));
	c.por(PRACA[1]!, pilhas("oak_log", 64 * 3));
	c.memoria.guardar("meus", PRACA.slice(0, 2).map(k));
	for (const p of PRACA.slice(0, 2)) c.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...p, dados: { itens: total(c.baus.get(k(p))!) } });
	c.dar(...pilhas("oak_log", 100), ...pilhas("cobblestone", 100));
	await guardarTudo(c.ctx, () => 0);
	assert.deepEqual(c.tipos(), [["pedras"], ["madeiras"]]);
	c.memoria.fechar();
});

test("os ingredientes do que ele foi fazer contam até a matéria-prima", () => {
	const receitas: Record<string, string[][]> = { iron_pickaxe: [["iron_ingot"], ["stick"]], stick: [["oak_planks", "birch_planks"]], oak_planks: [["oak_log"]], iron_ingot: [["raw_iron"]] };
	const jogo = { receitasDe: (i: string) => (receitas[i] ? [{ grade: receitas[i] }] : []) } as never;
	assert.deepEqual([...ingredientesDe(jogo, "iron_pickaxe")].sort(), ["birch_planks", "iron_ingot", "oak_log", "oak_planks", "raw_iron", "stick"]);
});

test("baú no mato: com lugar debaixo de um teto, ele leva tudo para lá, tira o baú dali e a equipe fica sabendo", async () => {
	for (const [caso, cheias] of [["cabe na mochila", 6], ["não cabe", 27]] as const) {
		const c = cena();
		const mato = PRACA.slice(0, 2), casa = [30, 32, 34].map((x) => ({ x, y: 64, z: 6 }));
		for (const p of casa) for (const x of [-1, 0, 1]) c.w.mundo.set(k({ x: p.x + x, y: 67, z: p.z }), "oak_planks");
		// Copa não é teto.
		c.w.mundo.set(k({ ...mato[0]!, y: 67 }), "oak_leaves");
		c.por(mato[0]!, pilhas("oak_log", 64 * cheias));
		c.por(mato[1]!, pilhas("bread", 64 * 2));
		for (let i = 0; i < 30; i++) c.mochila[i] = caso === "não cabe" && i < 12 ? { item: "stone_axe", quantidade: 1 } : undefined;
		if (caso === "não cabe") c.dar({ item: "chest", quantidade: 1 });
		const antes = c.tudo(), quebrar = c.ctx.corpo.quebrar.bind(c.ctx.corpo);
		Object.assign(c.ctx.corpo, { quebrar: async (p: Pos) => {
			if (c.baus.has(k(p))) { assert.ok(c.baus.get(k(p))!.every((m) => !m), "quebrou um baú com coisas dentro"); c.baus.delete(k(p)); c.dar({ item: "chest", quantidade: 1 }); }
			await quebrar(p);
			return true;
		} });
		for (let i = 0, r = "andou"; r !== "pronto"; i++) {
			assert.ok(i < 12, `${caso}: ${r}\n${c.ctx.diario.join("\n")}`);
			r = await arrumarBaus(c.ctx, [...casa, ...mato]);
		}
		assert.ok(mato.every((p) => !c.baus.has(k(p))), `${caso}\n${c.ctx.diario.join("\n")}`);
		assert.deepEqual(casa.map((p) => Object.keys(total(c.baus.get(k(p)) ?? []))).flat().filter((i) => i !== "stone_axe" && i !== "chest").sort(), ["bread", "oak_log"], caso);
		const semBaus = ({ chest: _, ...r }: Record<string, number>) => r;
		assert.deepEqual(semBaus(c.tudo()), semBaus(antes), caso);
		// Na memória: os dois do mato saíram, os da casa ficaram, com teto.
		const lembra = c.memoria.todos("bau", "overworld");
		assert.deepEqual(lembra.filter((l) => l.esgotado).map((l) => l.x).sort(), mato.map((p) => p.x).sort(), caso);
		assert.ok(lembra.filter((l) => !l.esgotado).every((l) => l.dados.relento === false && l.x >= 30), JSON.stringify(lembra));
		c.memoria.fechar();
	}
});

/** Um armazém de baús duplos em `x`, virados para o norte, e os do dormitório, simples e longe dali. */
const duplosEm = (x: number, quantos: number): LugarDeBau[] => Array.from({ length: quantos }, (_, i) => ({ x: x + i * 3, y: 64, z: 6, outra: { x: x + i * 3 + 1, y: 64, z: 6 }, frente: "north" as const, armazem: true as const }));
const comDuplos = (c: ReturnType<typeof cena>, armazem: readonly LugarDeBau[]) => { for (const p of armazem) { c.porVirado(p, "chest[facing=north]"); c.porVirado(p.outra!, "chest[facing=north]"); } };
const ateOFim = async (c: ReturnType<typeof cena>, lugares: readonly LugarDeBau[]) => {
	for (let i = 0, r = "andou"; r !== "pronto"; i++) {
		assert.ok(i < 12, `${r}\n${c.ctx.diario.join("\n")}`);
		r = await arrumarBaus(c.ctx, lugares);
	}
};

test("o armazém ficou pronto: o que estava no dormitório vai todo para ele, um tipo por baú, em poucas viagens, e a cama fica", async () => {
	const c = cena();
	const casa = PRACA.slice(0, 5), armazem = duplosEm(100, 9), lugares = [...armazem, ...casa];
	comDuplos(c, armazem);
	for (const p of casa) for (const x of [-1, 0, 1]) c.w.mundo.set(k({ x: p.x + x, y: 67, z: p.z }), "oak_planks");
	casa.forEach((p, i) => c.por(p, [...MISTURA.filter((_, n) => n % 5 === i), ...pilhas(["oak_log", "cobblestone", "dirt", "bread", "bone"][i]!, 64 * 12), ...(i === 2 ? [{ item: "white_bed", quantidade: 1 }] : [])]));
	const antes = c.tudo();
	let idas = 0, la = false;
	const ir = c.ctx.corpo.ir;
	c.ctx.corpo.ir = async (p, o) => { const r = await ir(p, o); const agora = c.w.eu.x > 60; if (agora && !la) idas++; la = agora; return r; };
	await ateOFim(c, lugares);
	const diario = c.ctx.diario.join("\n");
	assert.deepEqual(casa.map((p) => total(c.baus.get(k(p))!)), [{}, {}, { white_bed: 1 }, {}, {}], diario);
	const cheios = armazem.map((p) => [...new Set(c.baus.get(k(p))!.flatMap((m) => (m ? [tipoDoItem(m.item)] : [])))]);
	assert.ok(cheios.every((x) => x.length <= 1), `${JSON.stringify(cheios)}\n${diario}`);
	assert.equal(new Set(cheios.flat()).size, cheios.flat().length, "cada tipo num duplo só");
	assert.ok([...c.baus.values()].every(emOrdem));
	assert.deepEqual(c.tudo(), antes);
	assert.ok(idas <= 4, `${idas} idas para 72 pilhas\n${diario}`);
	// Na memória: os antigos vazios e sem tipo, e o estoque contado uma vez só.
	const lembra = meusBaus(c.ctx, "overworld");
	for (const p of casa) { const l = lembra.find((x) => k(x) === k(p))!; assert.deepEqual([[...itensDoBau(l)].filter(([i]) => i !== "white_bed"), l.dados.tipo], [[], undefined], k(p)); }
	assert.ok(lembra.filter((l) => l.x >= 100).every((l) => armazem.some((p) => k(p) === k(l))), "só uma metade de cada duplo");
	const soma: Record<string, number> = {};
	for (const l of lembra) for (const [i, n] of itensDoBau(l)) soma[i] = (soma[i] ?? 0) + n;
	assert.deepEqual(soma, total([...c.baus.values()].flat()));
	// Uma segunda volta não mexe em nada.
	const foto = JSON.stringify([...c.baus]);
	assert.equal(await arrumarBaus(c.ctx, lugares), "pronto");
	assert.equal(JSON.stringify([...c.baus]), foto);
	assert.equal(foraDoLugar(verBaus(c.ctx, "overworld", lugares)).length, 0);
	c.memoria.fechar();
});

test("mudança interrompida, com baú que não abre e armazém pequeno: não perde nada, não repete sem fim", async () => {
	const c = cena();
	const casa = PRACA.slice(0, 4), armazem = duplosEm(60, 2), lugares = [...armazem, ...casa];
	comDuplos(c, armazem);
	casa.forEach((p, i) => c.por(p, pilhas(["oak_log", "cobblestone", "bread", "iron_ingot"][i]!, 64 * 10)));
	const antes = c.tudo(), abrir = c.ctx.corpo.abrir;
	c.ctx.corpo.abrir = async (p) => { if (k(p) !== k(casa[3]!)) await abrir(p); };
	await ateOFim(c, lugares);
	assert.deepEqual(c.tudo(), antes);
	assert.equal(armazem.filter((p) => total(c.baus.get(k(p))!)).length, 2);
	assert.equal(total(c.baus.get(k(casa[3]!))!).iron_ingot, 640, "o que não abre fica como está");
	const foto = JSON.stringify([...c.baus]);
	await ateOFim(c, lugares);
	assert.equal(JSON.stringify([...c.baus]), foto);
	c.memoria.fechar();
});

test("baú simples que enche cresce: ele põe outro ao lado, os dois viram um só, e a outra metade nunca é um baú à parte", async () => {
	const c = cena();
	const lugar: LugarDeBau = { x: 0, y: 64, z: 6, outra: { x: 1, y: 64, z: 6 }, frente: "north" }, outro: LugarDeBau = { x: 5, y: 64, z: 6 };
	c.dar(...pilhas("cobblestone", 64 * 20), { item: "chest", quantidade: 1 });
	assert.equal(await abastecer(c.ctx, "cobblestone", 64 * 20, [lugar, outro]), "pronto");
	assert.match(c.w.estado(lugar), /facing=north,type=single/);
	c.dar(...pilhas("cobblestone", 64 * 20), { item: "chest", quantidade: 2 });
	assert.equal(await abastecer(c.ctx, "cobblestone", 64 * 20, [lugar, outro]), "pronto");
	assert.deepEqual([outraMetade(lugar, c.w.estado(lugar)), c.w.estado(outro)], [lugar.outra, "air"], c.ctx.diario.join("\n"));
	assert.equal(total(c.baus.get(k(lugar))!).cobblestone, 64 * 40);
	const lembra = meusBaus(c.ctx, "overworld");
	assert.deepEqual(lembra.map((l) => [l.x, l.dados.outra]), [[0, lugar.outra]]);
	// Perguntado pela outra metade, é o mesmo baú.
	const [visto, ...resto] = verBaus(c.ctx, "overworld", [{ ...lugar.outra! }, lugar], await c.ctx.corpo.blocos([lugar, lugar.outra!]));
	assert.deepEqual([visto!.onde, visto!.outra, resto.length, visto!.livres], [{ x: 0, y: 64, z: 6 }, lugar.outra, 0, 54 - c.baus.get(k(lugar))!.filter(Boolean).length]);
	await tirarDoBau(c.ctx, lugar.outra!, "cobblestone", 64);
	assert.equal(meusBaus(c.ctx, "overworld").length, 1);
	// Alguém quebra a metade principal: o que sobrou ainda é dele.
	tirarBauDoMundo(c.w.mundo, lugar);
	c.baus.set(k(lugar.outra!), c.baus.get(k(lugar))!.slice(0, 27));
	c.baus.delete(k(lugar));
	await tirarDoBau(c.ctx, lugar, "cobblestone", 64);
	assert.deepEqual(meusBaus(c.ctx, "overworld").map((l) => [l.x, l.dados.outra, l.dados.livres]), [[1, undefined, 2]]);
	c.memoria.fechar();
});

test("baú posto ao lado de um simples virado para outro lado não se junta, e os dois continuam valendo", async () => {
	const c = cena();
	c.w.mundo.set("0,64,6", "chest[facing=south,type=single]");
	c.baus.set("0,64,6", Array.from({ length: 27 }, () => ({ item: "cobblestone", quantidade: 64 })));
	c.dar(...pilhas("cobblestone", 128), { item: "chest", quantidade: 2 });
	const lugares: LugarDeBau[] = [{ x: 0, y: 64, z: 6, outra: { x: 1, y: 64, z: 6 }, frente: "north" }, { x: 5, y: 64, z: 6 }];
	assert.equal(await abastecer(c.ctx, "cobblestone", 128, lugares), "pronto");
	assert.equal(total(c.baus.get("5,64,6")!).cobblestone, 128, c.ctx.diario.join("\n"));
	await assert.rejects(porBau(c.ctx, { x: 1, y: 64, z: 6 }, "pedras", { frente: "north", par: { x: 0, y: 64, z: 6 } }), /não consegui/, "metade sem par não é posta");
	c.memoria.fechar();
});

test("no dormitório novo as vagas viram duplos, e o de cima do duplo do projeto se junta também", async () => {
	const p = projetoDoDormitorio("oak"), [vaga] = vagasDeBau(p, 4);
	assert.ok(vaga!.outra && vaga!.y === 2);
	const c = cena();
	const o = { x: 0, y: 63, z: 4 }, soma = (q: Pos) => ({ x: q.x + o.x, y: q.y + o.y, z: q.z + o.z }), la: LugarDeBau = { ...vaga!, ...soma(vaga!), outra: soma(vaga!.outra!) };
	c.dar({ item: "chest", quantidade: 2 });
	assert.deepEqual(await porBau(c.ctx, la, "pedras", { frente: la.frente! }), soma(vaga!));
	const ficou = await porBau(c.ctx, la.outra!, "pedras", { frente: la.frente!, par: la });
	assert.deepEqual(ficou, soma(vaga!), "vale a metade principal");
	assert.deepEqual(meusBaus(c.ctx, "overworld").map((l) => [k(l), l.dados.livres]), [[k(soma(vaga!)), 54]]);
	c.memoria.fechar();
});
