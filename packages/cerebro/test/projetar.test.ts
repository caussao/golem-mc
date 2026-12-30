import assert from "node:assert/strict";
import { test } from "node:test";
import { completar, desenhar, gerar, paraPng, type Planta, plantaDoEstilo, type Projeto, validar } from "@golem/construcao";
import { type Oficina, type PedidoDeProjeto, SemIA } from "../src/index.ts";
import { criar, erro, fala, fluxo, mudo, certo, servidor } from "./falso.ts";

const planta = (nome: string): Planta => ({ nome, estilo: "cabana", paleta: { parede: "oak_planks" }, elementos: [] });
const projeto = (nome: string, estado = "oak_planks"): Projeto => ({ nome, estilo: "cabana", tamanho: { x: 1, y: 1, z: 1 }, blocos: [{ x: 0, y: 0, z: 0, estado }], vazios: [], entrada: { x: 0, y: 0, z: 0, rumo: "south" } });
/** Uma planta com "ruim" no nome não passa na conferência; "impossivel" nem gera blocos; "tnt" pede o que não pode. */
const oficina: Oficina = {
	gerar: (p) => { if (p.nome === "impossivel") throw new Error("paredes: faltou a altura"); return projeto(p.nome, p.nome === "tnt" ? "tnt" : "oak_planks"); },
	validar: (p) => (p.nome.includes("ruim") ? ["não há porta"] : []),
	desenhar: () => ({ largura: 56, altura: 28, pixels: new Uint8Array(56 * 28 * 4) }),
	paraPng,
};
const jogo = { conhece: () => true };
const pedido: PedidoDeProjeto = { de: "Ana", frase: "faz uma cabana com varanda", pedido: { estilo: "cabana" }, madeiraDaRegiao: "spruce", preferencias: ["Ana gosta de janelas grandes"] };
const textoDe = (c: unknown) => (typeof c === "string" ? c : (c as { text?: string }[]).map((b) => b.text ?? "").join("\n"));

test("projetar: desenha em fluxo, mostra três imagens e aceita a versão melhorada", async (t) => {
	const s = await servidor(t, fluxo(planta("primeira")), fluxo({ boa: false, planta: planta("melhor") }));
	const c = criar(s.baseURL, { jogo, oficina });
	assert.deepEqual(await c.projetar(pedido), planta("melhor"));
	const [um, dois] = s.pedidos.map((p) => p.corpo);
	assert.deepEqual([um!.model, um!.output_config.effort, um!.stream], ["claude-opus-5-6", "medium", true]);
	for (const campo of ["thinking", "tool_choice", "temperature"]) assert.ok(!(campo in um!), campo);
	for (const dado of ["com varanda", "spruce", "janelas grandes"]) assert.ok(textoDe(um!.messages[0]!.content).includes(dado), dado);
	const blocos = dois!.messages[0]!.content as unknown as { type: string }[];
	assert.deepEqual(blocos.map((b) => b.type), ["text", "image", "text", "image", "text", "image", "text"]);
	assert.equal(dois!.messages.length, 1, "nenhum pensamento volta");
	assert.equal(c.gasto().chamadas, 2);
	assert.ok(Math.abs(c.gasto().total - 2 * (1000 * 4 + 200 * 20) / 1e6) < 1e-9);
});

test("projetar: problemas voltam para correção, até duas vezes", async (t) => {
	const s = await servidor(t, fluxo(planta("impossivel")), fluxo(planta("tnt")), fluxo(planta("certa")), fluxo({ boa: true }));
	assert.deepEqual(await criar(s.baseURL, { jogo, oficina }).projetar(pedido), planta("certa"));
	assert.match(textoDe(s.pedidos[1]!.corpo.messages[0]!.content), /faltou a altura/);
	assert.match(textoDe(s.pedidos[2]!.corpo.messages[0]!.content), /não pode usar: tnt/);

	const teimosa = await servidor(t, fluxo(planta("ruim")));
	await assert.rejects(criar(teimosa.baseURL, { jogo, oficina }).projetar(pedido), (e) => e instanceof SemIA && e.motivo === "resposta-invalida");
	assert.equal(teimosa.pedidos.length, 3);
});

test("projetar: depois que há uma planta que serve, nada na revisão a derruba", async (t) => {
	for (const [nome, resposta] of Object.entries({
		"versão pior": fluxo({ boa: false, planta: planta("ruim") }), "sem planta": fluxo({ boa: false }), recusa: fluxo({}, { stop_reason: "refusal" }),
		"formato quebrado": fluxo({}, { stop_reason: "schema_enforcement_failed" }), "erro da API": erro(400, "invalid_request_error"),
	})) {
		const s = await servidor(t, fluxo(planta("boa")), resposta);
		assert.deepEqual(await criar(s.baseURL, { jogo, oficina }).projetar(pedido), planta("boa"), nome);
	}
	const s = await servidor(t, fluxo(planta("boa")));
	const quebrada: Oficina = { ...oficina, desenhar: () => { throw new Error("sem tinta"); } };
	assert.deepEqual(await criar(s.baseURL, { jogo, oficina: quebrada }).projetar(pedido), planta("boa"));
	assert.equal(s.pedidos.length, 1);
});

test("projetar: conexão cortada no meio é queda, e conta o pior caso", async (t) => {
	const s = await servidor(t, fluxo(planta("x"), { corta: true }));
	const c = criar(s.baseURL, { jogo, oficina });
	await assert.rejects(c.projetar(pedido), (e) => e instanceof SemIA && e.motivo === "fora-do-ar");
	assert.ok(c.gasto().total > 0.4, String(c.gasto().total));
});

test("projetar: prazo estourado não cala a IA que lê as frases; cancelar corta na hora", async (t) => {
	const s = await servidor(t, mudo, certo({ complexa: false, ordens: [{ tipo: "vem" }] }));
	const c = criar(s.baseURL, { jogo, oficina, config: { prazos: { triagem: 15, estrategista: 60, arquiteto: 0.2 } } });
	await assert.rejects(c.projetar(pedido), (e) => e instanceof SemIA && e.motivo === "prazo");
	assert.deepEqual(await c.entender(fala("oi")), [{ tipo: "vem" }]);

	const s2 = await servidor(t, mudo);
	const corte = new AbortController();
	const p = criar(s2.baseURL, { jogo, oficina }).projetar(pedido, corte.signal);
	setTimeout(() => corte.abort(), 100);
	await assert.rejects(p, SemIA);
});

test("projetar: um projeto com correções cabe no teto padrão de uma hora", async (t) => {
	const s = await servidor(t, fluxo(planta("ruim")), fluxo(planta("ruim")), fluxo(planta("certa")), fluxo({ boa: true }));
	assert.deepEqual(await criar(s.baseURL, { jogo, oficina, config: { tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 } } }).projetar(pedido), planta("certa"));
	assert.equal(s.pedidos.length, 4);
});

test("projetar: com a oficina de verdade, a planta de estilo passa inteira", async (t) => {
	const real = plantaDoEstilo(completar({ estilo: "cabana", tamanho: "pequena" }));
	const problemas = validar(gerar(real));
	const s = await servidor(t, fluxo(real), fluxo({ boa: true }));
	const p = criar(s.baseURL, { jogo }).projetar(pedido);
	if (problemas.length > 0) return assert.rejects(p, SemIA);
	assert.deepEqual(await p, JSON.parse(JSON.stringify(real)));
	assert.ok(paraPng(desenhar(gerar(real), "planta")).length > 100);
});

test("projetar: mudar uma obra manda como ela é, com imagens se for desenhada bloco a bloco", async (t) => {
	const s = await servidor(t, fluxo(planta("mudada")), fluxo({ boa: true }));
	await criar(s.baseURL, { jogo, oficina }).projetar({ ...pedido, frase: "põe uma chaminé", atual: { planta: planta("antiga") } });
	assert.match(textoDe(s.pedidos[0]!.corpo.messages[0]!.content), /planta_atual.*antiga/s);

	const recebidos: unknown[] = [];
	const cheia: Oficina = { ...oficina, gerar: (p, sobre) => { recebidos.push(sobre); return projeto(p.nome, "tnt"); }, validar: () => ["defeito antigo"], problemasNovos: () => [] };
	const outra = await servidor(t, fluxo(planta("asas")), fluxo({ boa: true }));
	// O dinamite já estava lá: só o que a mudança trouxe é conferido.
	const pronta = projeto("dragão", "tnt");
	assert.deepEqual(await criar(outra.baseURL, { jogo, oficina: cheia }).projetar({ ...pedido, frase: "asas azuis", livre: true, atual: { pronta } }), planta("asas"));
	assert.deepEqual(recebidos[0], { base: pronta, livre: true });
	const blocos = outra.pedidos[0]!.corpo.messages[0]!.content as unknown as { type: string }[];
	assert.equal(blocos.filter((b) => b.type === "image").length, 3);
	assert.match(textoDe(blocos), /obra_pronta.*dragão.*camadas/s);
});
