import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Caixa, SemIA } from "../src/index.ts";
import { custo, piorCaso } from "../src/precos.ts";
import { certo, criar, fala, mudo, pasta, revisao, servidor } from "./falso.ts";

const HORA = 3_600_000;
const tetos = { hora: 1, dia: 3, vidaPropriaDia: 1.5 };
const perto = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} devia ser ${b}`);
const teto = (qual: RegExp) => (e: unknown) => e instanceof SemIA && e.motivo === "teto" && qual.test(e.message);

test("preços: cache, saída e a virada dos 100 mil tokens do Haiku", () => {
	const uso = (input_tokens: number, output_tokens = 0, cache_creation_input_tokens = 0, cache_read_input_tokens = 0) => ({ input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens });
	perto(custo("claude-opus-5-6", uso(1e6, 1e6)), 24);
	perto(custo("claude-opus-5-6", uso(0, 0, 1e6, 1e6)), 8.2);
	perto(custo("claude-haiku-5-5", uso(100_000, 1e6)), 0.01 + 0.5);
	perto(custo("claude-haiku-5-5", uso(100_001, 1e6)), 0.0500005 + 2.5);
	perto(custo("claude-haiku-5-5", uso(1, 0, 50_000, 50_000)), (0.5 + 50_000 + 2500) / 1e6);
	assert.throws(() => custo("outro", uso(1)), /preço do modelo "outro"/);
	assert.ok(piorCaso("claude-opus-5-6", "x".repeat(4000), 4000) > custo("claude-opus-5-6", uso(4000, 4000)));
});

test("pior caso: imagem custa pelos pixels, e não pelo tamanho do arquivo", () => {
	const png = (largura: number, altura: number) => {
		const b = Buffer.alloc(300_000);
		b.write("\x89PNG", "latin1");
		b.writeUInt32BE(largura, 16);
		b.writeUInt32BE(altura, 20);
		return { type: "image", source: { type: "base64", media_type: "image/png", data: b.toString("base64") } };
	};
	const so = (...imagens: object[]) => piorCaso("claude-opus-5-6", { imagens }, 0);
	const semImagem = so();
	const tokens = (x: number) => (x - semImagem) / 8e-6;
	assert.ok(Math.abs(tokens(so(png(280, 560))) - 200) < 20, `${tokens(so(png(280, 560)))}`);
	assert.ok(Math.abs(tokens(so(png(8000, 8000))) - 4784) < 20, "a API reduz a imagem grande");
	assert.ok(Math.abs(tokens(so({ type: "image", source: { type: "base64", media_type: "image/png", data: "bm90" } })) - 4784) < 20, "sem cabeçalho, conta o máximo");
});

test("tetos por hora, por dia e da vida própria, com a virada de cada um", () => {
	let agora = 1e12;
	const c = new Caixa({ arquivo: join(pasta(), "gasto.json"), tetos, agora: () => agora });
	c.reservar(1, true);
	assert.throws(() => c.reservar(0.01, false), teto(/por hora/));
	agora += HORA - 1;
	assert.throws(() => c.reservar(0.01, false), teto(/por hora/));
	agora += 1;
	assert.throws(() => c.reservar(0.6, true), teto(/vida própria/));
	c.reservar(0.5, true);
	c.reservar(0.5, false);
	agora += HORA;
	c.reservar(1, false);
	agora += HORA;
	assert.throws(() => c.reservar(0.01, false), teto(/por dia$/));
	agora += 21 * HORA;
	c.reservar(1, true);
	const g = c.gasto();
	perto(g.hora, 1);
	perto(g.dia, 3);
	perto(g.vidaPropriaDia, 1.5);
	perto(g.total, 4);
	assert.equal(g.chamadas, 5);
});

test("a reserva vale na hora e vira o valor certo depois", () => {
	const c = new Caixa({ arquivo: join(pasta(), "gasto.json"), tetos });
	const a = c.reservar(0.6, false);
	assert.throws(() => c.reservar(0.6, false), teto(/por hora/), "duas chamadas juntas não passam do teto");
	a(0.1);
	const b = c.reservar(0.6, false);
	b(0);
	perto(c.gasto().total, 0.1);
	assert.equal(c.gasto().chamadas, 1);
});

test("o gasto sobrevive a reinício, inclusive no meio de uma chamada", () => {
	const dir = pasta();
	const arquivo = join(dir, "sub", "gasto.json");
	const a = new Caixa({ arquivo, tetos });
	a.reservar(0.5, true)(0.2);
	a.reservar(0.4, false);
	const b = new Caixa({ arquivo, tetos }).gasto();
	perto(b.hora, 0.6);
	perto(b.vidaPropriaDia, 0.2);
	assert.equal(b.chamadas, 2);
	assert.deepEqual(readdirSync(join(dir, "sub")), ["gasto.json"], "sem arquivo pela metade");
});

test("arquivo estragado para a IA por 24 horas, mesmo reiniciando, e não inventa gasto no total", () => {
	const arquivo = join(pasta(), "gasto.json");
	writeFileSync(arquivo, '{"antigo":1,"lanc');
	let agora = 1e12;
	const avisos: string[] = [];
	const abrir = () => new Caixa({ arquivo, tetos, agora: () => agora, registrar: (x) => avisos.push(x) });
	assert.throws(() => abrir().reservar(0.01, false), teto(/teto/));
	agora += 23 * HORA;
	assert.throws(() => abrir().reservar(0.01, false), teto(/teto/));
	perto(abrir().gasto().total, 0);
	assert.equal(avisos.length, 1);
	agora += HORA;
	abrir().reservar(0.01, false);
});

test("cérebro: teto da vida própria para a revisão, mas não para os donos", async (t) => {
	const s = await servidor(t, certo({ complexa: false, ordens: [{ tipo: "vem" }] }));
	const c = criar(s.baseURL, { config: { tetos: { hora: 1, dia: 5, vidaPropriaDia: 0.01 } } });
	await assert.rejects(c.rever(revisao), teto(/vida própria/));
	assert.equal(s.pedidos.length, 0, "recusa antes de chamar");
	assert.deepEqual(await c.entender(fala("vem")), [{ tipo: "vem" }]);
	perto(c.gasto().vidaPropriaDia, 0);
	await assert.rejects(criar(s.baseURL, { config: { tetos: { hora: 0, dia: 5, vidaPropriaDia: 2 } } }).entender(fala("vem")), teto(/por hora/));
});

test("cérebro: cobra os tokens de verdade e lembra depois de reiniciar", async (t) => {
	const nada = { pesos: [], metas: [], motivo: "Tudo bem." };
	const s = await servidor(t, certo(nada, { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 2000 }), mudo);
	const arquivoDeGasto = join(pasta(), "gasto.json");
	await criar(s.baseURL, { arquivoDeGasto }).rever(revisao);
	const c = criar(s.baseURL, { arquivoDeGasto });
	const valor = (1000 * 4 + 2000 * 0.2 + 500 * 20) / 1e6;
	perto(c.gasto().vidaPropriaDia, valor);
	perto(c.gasto().hora, valor);
	assert.equal(c.gasto().chamadas, 1);
});
