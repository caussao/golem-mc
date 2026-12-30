import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { Gerente, OpcoesGerente } from "../src/gerente.ts";
import { CorpoContado, type Momento, Ociosidade, type Veredito } from "../src/ocioso.ts";
import { cerebroFalso, comGerente, donos, mundoVazio } from "./mundo.ts";

const MIN = 60_000;
const P = (x: number, z: number): Pos => ({ x, y: 70, z });
const momento = (m: Partial<Momento>): Momento => ({ agora: 0, onde: P(0, 0), servico: "1", nome: "cuidar: cercado de galinhas", itens: new Map([["wheat_seeds", 10]]), feito: "0,0", mexeu: "0,20", ...m });

/** O que o Golem da vila 210 fez em 30/12: a hora, para que ponta ia (galinha ou cercado) e a que distância dela o colega estava. */
const VILA_210 = `15:48:19 G 21|15:48:25 C 32|15:48:33 G 18|15:48:43 C 31|15:48:52 G 84|15:49:15 C 25|15:49:22 G 24|15:49:29 C 39|15:49:42 G 20|15:49:49 C 89|15:50:15 G 55|15:50:31 C 90|15:51:08 G 72|15:51:31 C 2|15:51:32 G 16|15:51:39 C 15|15:51:54 G 56|15:52:09 C 24|15:52:18 G 22`
	.split("|").map((l) => { const [h, qual, d] = l.split(" "), [hh, mm, ss] = h!.split(":").map(Number); return { quando: (hh! * 3600 + mm! * 60 + ss!) * 1000, ate: qual === "G" ? P(-89, 29) : P(34, -211), d: Number(d) }; });

/** Cai a \`d\` blocos da ponta, do lado de fora, e anda até ela no tempo que tem. */
function reviver(o: Ociosidade, muda: Partial<Momento> | ((vez: number) => Partial<Momento>) = {}): { v: Veredito; quando: number }[] {
	const achou: { v: Veredito; quando: number }[] = [];
	for (const [i, t] of VILA_210.entries()) {
		const fim = VILA_210[i + 1]?.quando ?? t.quando + 10_000;
		for (let agora = t.quando; agora < fim; agora += 5_000) {
			const falta = Math.max(0, t.d - ((agora - t.quando) / 1000) * 4);
			const v = o.ver(momento({ agora, onde: P(t.ate.x - falta, t.ate.z), ...(typeof muda === "function" ? muda(i) : muda) }));
			if (v) achou.push({ v, quando: agora });
		}
	}
	return achou;
}

test("de /tp em /tp entre a galinha e o cercado, sem trazer nada: larga na terceira volta, e de novo chama a IA", () => {
	const achou = reviver(new Ociosidade());
	assert.deepEqual(achou.map((a) => a.v.que).slice(0, 2), ["larga", "ia"]);
	assert.ok(achou[0]!.quando - VILA_210[0]!.quando < 2 * 60_000, `só depois de ${(achou[0]!.quando - VILA_210[0]!.quando) / 1000} s`);
	assert.match(achou[0]!.v.motivo, /^3 idas e voltas entre \(.*\) e \(.*\) sem nada mudar$/);
	assert.equal(achou[0]!.v.viaja, true);
});

test("viagem que rende não é acusada: a mochila muda, o bicho entra no cercado, ou ele foge e vai dormir", () => {
	// Leva cinquenta pedras e volta sem elas.
	assert.deepEqual(reviver(new Ociosidade(), (i) => ({ itens: new Map([["cobblestone", i % 2 ? 0 : 50]]) })), []);
	assert.deepEqual(reviver(new Ociosidade(), (i) => ({ feito: `0,${Math.floor(i / 4)}` })), []);
	assert.deepEqual(reviver(new Ociosidade(), { semViagem: true }), []);
	// Comer no caminho e pôr dois blocos para subir não é avançar.
	assert.equal(reviver(new Ociosidade(), (i) => ({ itens: new Map([["bread", 20 - i], ["cobblestone", 40 - (i % 3)]]) }))[0]?.v.que, "larga");
});

/** De uma ponta à outra, sem parar: `minutos` por perna. */
function pernas(minutos: number, muda: (perna: number) => Partial<Momento>, quantas = 30): Veredito[] {
	const o = new Ociosidade(), achou: Veredito[] = [];
	for (let agora = 0; agora < quantas * minutos * MIN; agora += 5_000) {
		const perna = Math.floor(agora / (minutos * MIN)), ida = (agora % (minutos * MIN)) / (minutos * MIN);
		const v = o.ver(momento({ agora, onde: P(100 * (perna % 2 ? 1 - ida : ida), 0), ...muda(perna) }));
		if (v) achou.push(v);
	}
	return achou;
}

test("vaivém que é o próprio serviço não é acusado: entrega de poucos blocos comuns, bosque, lavoura e ronda espaçada", () => {
	const pedra = (n: number) => ({ itens: new Map([["cobblestone", n]]) });
	// Dez pedras por viagem, menos do que ele gasta subindo: o que prova a entrega é ter mexido no baú.
	assert.deepEqual(pernas(0.5, (p) => ({ ...pedra(p % 2 ? 0 : 10), trocas: p * 2 })), []);
	assert.equal(pernas(0.5, (p) => pedra(p % 2 ? 0 : 10))[0]?.que, "larga", "sem abrir baú nenhum, são só os blocos do caminho");
	// Lavoura de cenoura: colhe e replanta, e na mochila só muda comida.
	assert.deepEqual(pernas(0.5, (p) => ({ itens: new Map([["carrot", 20 + p]]), blocos: p * 8, mexeu: `${p * 8},20` })), []);
	// Bosque: planta a muda aqui, derruba ali.
	assert.deepEqual(pernas(0.5, (p) => ({ itens: new Map([["oak_sapling", 30 - (p >> 1)]]), blocos: p, mexeu: `${p},20` })), []);
	// Uma volta a cada seis minutos: vai olhar os dois lados e ainda não há o que colher.
	assert.deepEqual(pernas(3, () => ({})), []);
	assert.equal(pernas(1, () => ({}))[0]?.que, "larga", "sem intervalo, é andar em círculos");
});

test("quem espera o colega para o mutirão não é acusado: nem parado, nem andando em volta", () => {
	assert.deepEqual(pernas(0.5, () => ({ semViagem: true })), []);
	const o = new Ociosidade(), ditos: Veredito[] = [];
	for (let s = 0; s < 900; s += 5) { const v = o.ver(momento({ agora: s * 1000, semViagem: true, espera: "um colega vem me encontrar" })); if (v) ditos.push(v); }
	assert.deepEqual(ditos, [{ que: "espera", motivo: "um colega vem me encontrar" }]);
});

test("mexer em janela conta como troca, abra ele o baú ou a fornalha", async () => {
	const c = new CorpoContado(mundoVazio().corpo);
	await c.clicar(3, "mover");
	await c.clicar(4, "pegar", 1);
	assert.deepEqual([c.trocas, c.mexidos], [2, 0]);
});

test("imóvel: o que espera é dito uma vez; sem motivo, larga em um minuto, e na segunda vez chama a IA", () => {
	const o = new Ociosidade(), ver = (s: number, m: Partial<Momento> = {}) => o.ver(momento({ agora: s * 1000, ...m }));
	const ditos: Veredito[] = [];
	for (let s = 0; s <= 170; s += 5) { const v = ver(s, { espera: `iron_ingot sai da fornalha em ${170 - s} s` }); if (v) ditos.push(v); }
	assert.deepEqual(ditos.map((v) => v.que), ["espera"]);
	assert.match(ditos[0]!.motivo, /110 s/);
	// A fornalha acabou e ele não saiu do lugar.
	assert.equal(ver(175)?.que, "larga");
	for (let s = 180; s < 235; s += 5) assert.equal(ver(s, { itens: new Map() }), undefined);
	assert.equal(ver(240, { itens: new Map() })?.que, "ia");
	// Quebrar e pôr blocos no lugar é trabalho.
	const q = new Ociosidade();
	for (let s = 0; s < 300; s += 5) assert.equal(q.ver(momento({ agora: s * 1000, mexeu: `${s},20` })), undefined);
});

test("bater sempre no mesmo bloco, que não sai, não conta como mexer", async () => {
	const c = new CorpoContado(mundoVazio().corpo);
	for (let i = 0; i < 10; i++) await c.quebrar(P(1, 1));
	assert.equal(c.mexidos, 1);
	await c.quebrar(P(1, 2));
	assert.equal(c.mexidos, 2);
});

test("serviço da equipe parado por um minuto volta ao chefe com o motivo; o mesmo serviço de novo, a IA assume, e sabe a hora", async (t) => {
	const diario: string[] = [], problemas: string[] = [];
	let salto = 0;
	const real = Date.now;
	t.mock.method(Date, "now", () => real() + salto);
	const { cerebro } = cerebroFalso(async () => [], undefined, undefined, async (p) => { problemas.push(p.problema); return { ideia: "largar", gestos: [], depois: "desisto", codigo: "" }; });
	try {
		await comGerente("ajudante", 0, async (_, g) => {
			const ate = async (oque: string, pronto: () => boolean | Promise<boolean>) => { for (let i = 0; i < 100 && !(await pronto()); i++) { salto += 5_000; await dormir(150); } assert.ok(await pronto(), `${oque}\n${diario.join("\n")}`); };
			const mandar = (chave: string) => g.equipe.receber({ chave, texto: "cuidar: plantação", tipo: "erguer", obra: { chave: `v1/${chave}`, nome: "casa 3", dimensao: "overworld", origem: { x: 10, y: 64, z: 10 }, alicerce: [], chao: { x: 9, z: 9, largura: 1, alturas: [64] }, limpo: true, projeto: { nome: "casinha", estilo: "vila", tamanho: { x: 1, y: 2, z: 1 }, blocos: [{ x: 0, y: 0, z: 0, estado: "cobblestone" }], vazios: [], entrada: { x: 0, y: 1, z: 0, rumo: "south" } } } });
			const como = async (chave: string) => (await g.equipe.retrato()).entregas.find((e) => e.chave === chave);
			mandar("a");
			await ate("devolver", async () => (await como("a"))?.estado === "falhou");
			assert.match((await como("a"))!.motivo!, /sem sair do lugar nem mudar nada/);
			assert.deepEqual(problemas, [], "da primeira vez outro pode conseguir");
			mandar("b");
			await ate("a IA", () => problemas.length > 0);
			assert.match(problemas[0]!, /sem sair do lugar.*fazendo: cuidar: plantação.*\(é (?:dia|noite)/);
			await ate("devolver de novo", async () => (await como("b"))?.estado === "falhou");
		}, { registrar: (l) => void diario.push(l), cerebro, semProgresso: 60 * 60_000, obras: { avancarObra: async (ctx) => { for (;;) await ctx.respirar(50); } } });
	} finally {
		t.mock.restoreAll();
	}
});

/** O Gerente inteiro com o relógio aos saltos de 5 s, até passarem `minutos`. */
async function deixar(t: TestContext, minutos: number, comecar: (g: Gerente) => Promise<void> | void, extras: Partial<OpcoesGerente> = {}): Promise<string[]> {
	const diario: string[] = [], real = Date.now;
	let salto = 0;
	t.mock.method(Date, "now", () => real() + salto);
	try {
		await comGerente("ajudante", 0, async (_, g) => {
			await comecar(g);
			for (let i = 0; i < minutos * 12; i++) { salto += 5_000; await dormir(150); }
		}, { registrar: (l) => void diario.push(l), semProgresso: 60 * MIN, ...extras });
	} finally {
		t.mock.restoreAll();
	}
	return diario;
}
const ACUSOU = /parado há tempo|andando em círculos/;

test("fila só com obra à espera da aprovação do dono: diz o que espera e não larga nada", async (t) => {
	const projeto = { nome: "torre", estilo: "cabana", tamanho: { x: 25, y: 3, z: 3 }, vazios: [], entrada: { x: 1, y: 0, z: 0, rumo: "north" as const }, blocos: [{ x: 0, y: 0, z: 0, estado: "oak_planks" }] };
	const obras: OpcoesGerente["obras"] = {
		plantaDoEstilo: () => ({ nome: "torre", estilo: "cabana", paleta: {}, elementos: [] }), gerar: () => projeto, validar: () => [],
		escolherTerreno: async (_, p, perto) => ({ projeto: p, origem: { x: perto.x + 5, y: perto.y, z: perto.z }, alicerce: [], chao: { x: 0, z: 0, largura: 1, alturas: [64] } }),
		avancarObra: async () => assert.fail("não foi aprovada"),
	};
	let fase: string | undefined;
	const diario = await deixar(t, 3, async (g) => {
		await g.pedir(donos[0]!, "faz uma torre média");
		for (let i = 0; i < 100 && (fase = (await g.retrato()).obras[0]?.fase) !== "esperando-ok"; i++) await dormir(50);
	}, { obras });
	assert.equal(fase, "esperando-ok");
	assert.ok(!diario.some((l) => ACUSOU.test(l)), diario.join("\n"));
	assert.equal(diario.filter((l) => l.startsWith("espero em")).length, 1, diario.join("\n"));
});

test("mutirão: ao lado da cama que o chefe indicou, espera a noite e os colegas; longe dela, sem conseguir chegar, é acusado", async (t) => {
	for (const x of [1, 9]) {
		const m = mundoVazio(), cama = { x, y: 64, z: 0 }, memoria = new Memoria(":memory:");
		// Faltam quase três minutos para escurecer: ele vai para o lado da cama e espera.
		memoria.guardar("amanheceu", Date.now() - 9_300 * 50);
		Object.assign(m.fixos, { hora: 9_300 });
		// Chão liso com a cama em cima.
		const corpo = new Proxy(m.corpo, { get: (c, nome: string) => (nome !== "blocos" ? Reflect.get(c, nome) : async (ps: readonly Pos[]) => ps.map((p) => {
			const id = p.y < 64 ? "stone" : p.y === 64 && p.z === 0 && (p.x === x || p.x === x + 1) ? "white_bed" : "air";
			return { x: p.x, y: p.y, z: p.z, carregado: true, id, estado: id === "white_bed" ? `white_bed[facing=west,part=${p.x === x ? "head" : "foot"}]` : id, ar: id === "air", altura: id === "air" ? 0 : id === "stone" ? 1 : 0.5625, dureza: 1 };
		})) });
		const diario = await deixar(t, 3, (g) => void g.equipe.receber({ chave: "v/d1", tipo: "dormir", texto: "dormir no dormitório", lugar: { cama, armar: [] } }), { corpo, memoria });
		memoria.fechar();
		assert.equal(diario.some((l) => ACUSOU.test(l)), x === 9, diario.join("\n"));
		if (x === 1) assert.ok(diario.some((l) => /^espero em .*na cama/.test(l)), diario.join("\n"));
	}
});
