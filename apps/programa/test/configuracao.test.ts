import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { lerConfigIA } from "@golem/cerebro";
import { type Escolhas, escreverConfig, escreverEquipe, iaDoGolem, lerEscolhas, lerIA, montarConfig, nomeValido, quemFez } from "../src/configuracao.ts";
import { pastas, RAIZ } from "./ajuda.ts";

const servico = { endereco: "https://exemplo.com/v1", modelo: "um-modelo", preco: { entrada: 1, saida: 2 } };
const ana = (ia: Escolhas["ia"] = { escolha: "desligada" }) => ({ dono: "Ana", modo: "ajudante" as const, golems: 1, esconder: true, modpack: true, ia });

test("nomes que o jogo aceita", () => {
	for (const n of ["Ana", "caussao", "a_1", "x".repeat(16)]) assert.ok(nomeValido(n), n);
	for (const n of ["", "ab", "Ana Maria", "x".repeat(17), "golem", "ção", "../x", 3, undefined]) assert.ok(!nomeValido(n), String(n));
});

test("a configuração aponta para o mundo da casa e dá o dono certo", (t) => {
	const p = pastas(t);
	const c = montarConfig(p, ana(), p.chave) as { ponte: string; jogo: string; pasta: string; golem: string; guard: boolean; donos: object[]; ia: unknown };
	assert.equal(resolve(RAIZ, c.ponte), join(p.casa, "jogo", "config", "mcpfabric.config.json"));
	assert.equal(resolve(RAIZ, c.pasta), p.dados);
	assert.ok(resolve(RAIZ, c.jogo).startsWith(join(p.casa, "servidor", "versions")));
	assert.deepEqual([c.golem, c.guard, c.donos.map((d) => (d as { nome: string }).nome)], ["Golem", true, ["Ana"]]);
	assert.match((c.donos[0] as { uuid: string }).uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.equal(lerConfigIA(c.ia).ligada, false);
});

test("vários Golems têm pasta e nome próprios, e o mesmo quadro e chefe", (t) => {
	const p = pastas(t);
	const e = { ...ana(), golems: 3 };
	const de = (i: number) => montarConfig(p, e, p.chave, i) as Record<string, unknown>;
	const todos = [0, 1, 2].map(de);
	assert.deepEqual(todos.map((c) => c.golem), ["Golem", "Golem2", "Golem3"]);
	assert.deepEqual(todos.map((c) => c.soPeloNome), [undefined, true, true]);
	for (const campo of ["pasta", "ponte"]) assert.equal(new Set(todos.map((c) => c[campo])).size, 3, campo);
	for (const campo of ["equipe", "chefe"]) assert.equal(new Set(todos.map((c) => c[campo])).size, 1, campo);
	assert.equal((montarConfig(p, ana(), p.chave) as Record<string, unknown>).equipe, undefined);
	assert.notEqual(de(0).equipe, (montarConfig(p, { ...e, lan: { nome: "Ilha", endereco: "1.1.1.1:1" } }, p.chave) as Record<string, unknown>).equipe);
	escreverEquipe(p, e, p.chave);
	const chefe = JSON.parse(readFileSync(join(p.dados, "chefe", "chefe.json"), "utf8")) as { golems: string[] };
	assert.deepEqual(chefe.golems.map((g) => resolve(RAIZ, g)), [p.dados, join(p.dados, "golem2"), join(p.dados, "golem3")].map((x) => join(x, "porta.json")));
	assert.ok(existsSync(join(p.dados, "golem3", "golem.json")));
});

test("cada escolha de IA vira uma configuração que o Golem aceita", () => {
	const plano = iaDoGolem({ escolha: "plano", servico, modelos: { triagem: "claude-haiku-5-5" }, esforco: { arquiteto: "medium" }, prazos: { triagem: 20 }, tetos: { dia: 9 } }).config;
	assert.deepEqual([plano.plano, plano.servico, plano.modelos.triagem, plano.esforco.arquiteto, plano.prazos.triagem, plano.tetos.dia], [true, undefined, "claude-haiku-5-5", "medium", 20, 9]);
	const outro = iaDoGolem({ escolha: "servico", servico, modelos: { triagem: "claude-haiku-5-5" } }, "C:/x/chave.txt").config;
	assert.deepEqual([outro.plano, outro.modelos.triagem, outro.servico?.arquivoDaChave], [undefined, "um-modelo", "C:/x/chave.txt"]);
	assert.equal(iaDoGolem({ escolha: "desligada", servico }).config.ligada, false);
});

test("a IA que a tela manda é conferida antes de ir para o disco", () => {
	const ruim = (o: unknown, motivo: RegExp) => assert.throws(() => lerIA(o), motivo);
	ruim(undefined, /escolha/);
	ruim({ escolha: "gratis" }, /escolha/);
	ruim({ escolha: "servico" }, /endereço/);
	ruim({ escolha: "servico", servico: { ...servico, endereco: "http://exemplo.com" } }, /https/);
	ruim({ escolha: "servico", servico: { ...servico, preco: {} } }, /preco/);
	ruim({ escolha: "plano", modelos: { triagem: "gpt" } }, /modelos/);
	ruim({ escolha: "plano", esforco: { triagem: "muito" } }, /esforco/);
	ruim({ escolha: "plano", prazos: { triagem: 9999 } }, /prazos/);
	ruim({ escolha: "plano", tetos: { hora: -1 } }, /tetos/);
	ruim({ escolha: "plano", tetos: { hora: null } }, /tetos/);
	const lida = lerIA({ escolha: "servico", servico: { ...servico, chave: "segredo", arquivoDaChave: "C:/outro" }, chave: "segredo" });
	assert.deepEqual(lida, { escolha: "servico", servico });
});

test("só mexe no golem.json que ele mesmo escreveu", (t) => {
	const p = pastas(t);
	assert.equal(quemFez(p.dados, ana()), "ninguem");
	const e = escreverConfig(p, ana(), p.chave);
	assert.equal(quemFez(p.dados, e), "programa");
	assert.equal(lerEscolhas(p.dados).marca, e.marca);
	const outra = escreverConfig(p, { ...e, dono: "Beto" }, p.chave);
	const arquivo = join(p.dados, "golem.json");
	assert.match(readFileSync(arquivo, "utf8"), /Beto/);
	writeFileSync(arquivo, `${readFileSync(arquivo, "utf8")} `);
	const aMao = readFileSync(arquivo, "utf8");
	assert.equal(quemFez(p.dados, outra), "pessoa");
	assert.throws(() => escreverConfig(p, { ...outra, dono: "Beto" }, p.chave), /à mão/);
	assert.equal(readFileSync(arquivo, "utf8"), aMao);
	assert.ok(!existsSync(`${arquivo}.novo`));
});

test("um programa.json ausente ou estragado vira o padrão", (t) => {
	const { dados } = pastas(t);
	assert.equal(lerEscolhas(dados).modo, "ajudante");
	mkdirSync(dados, { recursive: true });
	writeFileSync(join(dados, "programa.json"), "{");
	assert.deepEqual([lerEscolhas(dados).ia.escolha, lerEscolhas(dados).dono], ["desligada", undefined]);
});
