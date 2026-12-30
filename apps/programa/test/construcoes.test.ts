import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as esperar } from "node:timers/promises";
import { lerConfigIA, type PedidoDeProjeto, SemIA } from "@golem/cerebro";
import type { Planta } from "@golem/construcao";
import { comFolga, Construcoes } from "../src/construcoes.ts";
import { pastas, RAIZ } from "./ajuda.ts";

const muro = (nome: string, altura = 3): Planta => ({ nome, estilo: "rustico", paleta: {}, elementos: [{ tipo: "bloco", x: 0, y: 0, z: 0, bloco: "stone_bricks", largura: 7, altura }] } as unknown as Planta);

function abrir(t: TestContext, projetar: (p: PedidoDeProjeto, sinal?: AbortSignal) => Promise<Planta>, ligada = true) {
	const { dados } = pastas(t), pasta = join(dados, "construcoes");
	const o = new Construcoes({ pasta, dados, ia: () => lerConfigIA({ ligada }), jar: () => undefined, cerebro: { projetar } });
	const acabar = async () => { for (let i = 0; i < 400 && !o.listar().trabalho?.fim; i++) await esperar(10); return o.listar().trabalho!; };
	return { o, pasta, acabar };
}

test("criar uma nova: entra em Minhas, com desenho, e um Golem já pode erguer", async (t) => {
	const { o, acabar } = abrir(t, async (p) => { assert.ok(p.livre && !p.atual); return muro("muro da vila"); });
	o.pedir("  um muro  ");
	assert.throws(() => o.pedir("outra"), /espere terminar/);
	const feito = await acabar();
	assert.equal(feito.pronta, "minhas/muro-da-vila");
	const [m] = o.listar().minhas;
	assert.equal(m?.nome, "Muro da vila");
	const d = o.abrir(m.id);
	assert.deepEqual([d.tamanho, d.frase, d.impede, d.desfaz], [{ x: 7, y: 3, z: 1 }, "construir a planta Muro da vila", undefined, false]);
	assert.deepEqual(d.pedidos.map((p) => p.frase), ["um muro"]);
	for (const v of d.vistas) assert.equal(o.foto(m.id, v.id)[0], 0x89);
	// O mesmo nome outra vez não apaga a primeira.
	o.pedir("um muro");
	assert.equal((await acabar()).pronta, "minhas/muro-da-vila-2");
});

test("mudar uma pronta vira cópia; mudar a cópia guarda a anterior, e dá para desfazer", async (t) => {
	const recebidos: PedidoDeProjeto[] = [];
	const { o, acabar } = abrir(t, async (p) => { recebidos.push(p); return muro("chalé", 2 + recebidos.length); });
	o.pedir("telhado de pedra", "chale");
	const { pronta } = await acabar();
	assert.equal(pronta, "minhas/chale-mudado");
	assert.ok(recebidos[0]!.atual && "planta" in recebidos[0]!.atual);
	assert.equal(o.abrir("chale").tamanho.y, 13);
	o.pedir("mais alto", pronta);
	assert.equal((await acabar()).pronta, pronta);
	assert.deepEqual([o.abrir(pronta!).tamanho.y, o.abrir(pronta!).pedidos.length, o.abrir(pronta!).desfaz], [4, 2, true]);
	o.desfazer(pronta!);
	assert.deepEqual([o.abrir(pronta!).tamanho.y, o.abrir(pronta!).pedidos.length, o.abrir(pronta!).desfaz], [3, 1, false]);
	assert.throws(() => o.desfazer(pronta!), /não há mudança/);
});

test("uma desenhada bloco a bloco recebe a mudança por cima e continua inteira", async (t) => {
	const { o, acabar } = abrir(t, async (p) => { assert.ok(p.atual && "pronta" in p.atual); return muro("dormitório"); });
	const antes = o.abrir("dormitorio");
	o.pedir("um muro na frente", "dormitorio");
	const { pronta } = await acabar();
	const depois = o.abrir(pronta!);
	assert.deepEqual(depois.tamanho, antes.tamanho);
	assert.ok(depois.materiais.some((m) => /tijolo/.test(m.nome)) && depois.materiais.length >= antes.materiais.length);
});

test("se a IA falha, é cancelada ou está desligada, nada muda e a pessoa fica sabendo", async (t) => {
	const { o, acabar } = abrir(t, async () => { throw new SemIA("teto", "teto de US$ 0.5 por hora"); });
	o.pedir("um muro");
	assert.match((await acabar()).motivo!, /limite de US\$ 0,5 por hora.*aba IA.*Nada mudou/);
	assert.equal(o.listar().minhas.length, 0);

	const lenta = abrir(t, (_, sinal) => new Promise((_ok, falhou) => sinal!.addEventListener("abort", () => falhou(new Error("cancelada")))));
	lenta.o.pedir("um muro");
	lenta.o.cancelar();
	assert.match((await lenta.acabar()).motivo!, /cancelou/);

	assert.throws(() => abrir(t, async () => muro("x"), false).o.pedir("um muro"), /aba IA/);
	assert.throws(() => o.pedir(" "), /escreva/);
	assert.throws(() => o.pedir("a".repeat(601)), /comprido/);
});

test("no plano, o limite de uma hora não corta o desenho no meio; o que a pessoa escolheu vale", () => {
	const c = comFolga(lerConfigIA({ plano: true }));
	assert.deepEqual([c.tetos, c.prazos.arquiteto], [{ hora: 500, dia: 500, vidaPropriaDia: 500 }, 600]);
	for (const c of [lerConfigIA({}), lerConfigIA({ plano: true, tetos: { hora: 0.5 }, prazos: { arquiteto: 120 } })]) assert.deepEqual(comFolga(c), c);
});

test("apagar tira da lista e guarda os arquivos; nome de fora nunca vira caminho", async (t) => {
	const { o, pasta, acabar } = abrir(t, async () => muro("../../fora"));
	o.pedir("um muro");
	const { pronta } = await acabar();
	assert.equal(pronta, "minhas/fora");
	for (const id of ["minhas/..", "minhas/../..", "minhas/nada", "../casas", "casas/chale", "constructor"]) {
		assert.throws(() => o.abrir(id), /não existe/, id);
		assert.throws(() => o.apagar(id), /não existe/, id);
	}
	assert.throws(() => o.foto("chale", "../../segredo"), /não existe/);
	o.apagar(pronta!);
	assert.equal(o.listar().minhas.length, 0);
	assert.equal(readdirSync(join(pasta, "minhas", ".apagadas")).length, 1);
});

test("as prontas têm foto no projeto", (t) => {
	const { dados } = pastas(t);
	const o = new Construcoes({ pasta: join(RAIZ, "construcoes"), dados, ia: () => lerConfigIA({ ligada: false }), jar: () => undefined });
	const prontas = o.listar().grupos.flatMap((g) => g.itens.map((i) => ({ ...i, grupo: g.id })));
	assert.equal(prontas.length, 24);
	for (const c of prontas) assert.ok(existsSync(join(RAIZ, "construcoes", c.grupo, c.id, `${c.vista}.jpg`)), c.id);
});
