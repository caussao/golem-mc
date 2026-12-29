import assert from "node:assert/strict";
import { test } from "node:test";
import { lerFrase, lerFrases, falaDeVila } from "../src/frases.ts";

const vila = (extras: object = {}) => ({ tipo: "vila", pedido: { casas: 6, modelo: {}, plantacao: true, ...extras } });

test("pedidos de vila", () => {
	for (const [frase, ordem] of [
		["faz uma vila", vila()],
		["Faça uma vila com 6 casas!", vila()],
		["quero uma vila com quatro casas de abeto", vila({ casas: 4, modelo: { madeira: "spruce" } })],
		["chefe, construam uma vila com 3 casas grandes de pedra", vila({ casas: 3, modelo: { tamanho: "grande", estilo: "pedra" } })],
		["faz uma vila com 6 construções em 120, -340", vila({ onde: { x: 120, z: -340 } })],
		["faz uma vila de 5 cabanas em -10 70 20 sem plantação", vila({ casas: 5, modelo: { estilo: "cabana" }, onde: { x: -10, y: 70, z: 20 }, plantacao: false })],
		["faz uma vila com 6 casas sem bosque nem armazém", vila({ uteis: false })], ["faz uma vila com 6 casas e um bosque", vila()],
		["faz uma vila com 2 casas perto do Golem2", vila({ casas: 2, perto: "golem2" })],
		["faz uma vila com 6 casas, praça, ruas, luz e plantação aqui", vila()],
		["cria uma aldeia com 6 casas modernas", vila({ modelo: { estilo: "moderna" } })],
	] as const) assert.deepEqual(lerFrase(frase), ordem, frase);
});

test("a mina na vila: vem, sai ou se pede à parte", () => {
	for (const [frase, extras] of [
		["faz uma vila sem mina", { mina: false }], ["faz uma vila com 6 casas sem a mineradora", { mina: false }], ["faz uma vila com uma mina", { mina: true }],
		["faz uma vila com 6 casas, um bosque e uma mina", { mina: true }], ["faz uma vila sem bosque", { uteis: false }], ["faz uma vila sem bosque nem mina", { uteis: false }],
		["faz uma vila sem mina nem bosque", { uteis: false, mina: false }], ["faz uma vila sem bosque e com mina", { uteis: false, mina: true }],
	] as const) assert.deepEqual(lerFrase(frase), vila(extras), frase);
	for (const [frase, vezes] of [["faz uma mina", 1], ["mais uma mina", 1], ["mais duas minas", 2], ["coloca uma mineradora na vila", 1]] as const) assert.deepEqual(lerFrase(frase), { tipo: "acrescentar", pedido: { campo: "mina" }, vezes }, frase);
});

test("mudanças no plano e perguntas", () => {
	for (const [frase, ordem] of [
		["status", { tipo: "status" }], ["Como está a vila?", { tipo: "status" }], ["vila", { tipo: "status" }], ["equipe", { tipo: "equipe" }], ["mostra o plano", { tipo: "plano" }],
		["para", { tipo: "para" }], ["continua", { tipo: "continua" }], ["cancela a vila", { tipo: "cancela" }], ["ajuda", { tipo: "ajuda" }],
		["troca a casa 3 por uma torre", { tipo: "trocar", id: 3, pedido: { estilo: "torre" } }],
		["troque a 2 por uma cabana grande de carvalho escuro", { tipo: "trocar", id: 2, pedido: { estilo: "cabana", tamanho: "grande", madeira: "dark_oak" } }],
		["tira a casa 4", { tipo: "tirar", id: 4 }], ["remove o lote 5", { tipo: "tirar", id: 5 }],
		["mais uma cabana", { tipo: "acrescentar", pedido: { estilo: "cabana" }, vezes: 1 }],
		["acrescenta duas torres de pedra", { tipo: "acrescentar", pedido: { estilo: "torre", parede: "cobblestone" }, vezes: 2 }],
		["faz um bosque", { tipo: "acrescentar", pedido: { campo: "bosque" }, vezes: 1 }], ["mais um armazém", { tipo: "acrescentar", pedido: { estilo: "rustico", modelo: "armazem" }, vezes: 1 }],
		["mais duas plantações", { tipo: "acrescentar", pedido: { campo: "plantacao" }, vezes: 2 }], ["faz uma plantação de madeira na vila", { tipo: "acrescentar", pedido: { campo: "bosque" }, vezes: 1 }],
		["muda o estilo para pedra", { tipo: "estilo", pedido: { estilo: "pedra" } }],
		["muda o estilo da vila para moderna", { tipo: "estilo", pedido: { estilo: "moderna" } }],
		["muda a madeira para bétula", { tipo: "estilo", pedido: { madeira: "birch" } }],
		["ilumina a vila", { tipo: "iluminar" }], ["ilumina tudo", { tipo: "iluminar" }], ["mais luz na vila", { tipo: "iluminar" }],
		["@Golem2 pega 6 ferros", { tipo: "recado", golem: "Golem2", frase: "pega 6 ferros" }],
	] as const) assert.deepEqual(lerFrase(frase), ordem, frase);
});

test("o que ele não entende não vira outra coisa", () => {
	for (const f of ["", "pega 6 ferros", "troca a casa 3 por um dragão", "faz uma vila de chocolate", "faz uma casa", "tira"]) assert.equal(lerFrase(f), undefined, f);
});

test("uma frase com várias ordens vale inteira, ou não vale", () => {
	const tipos = (f: string) => lerFrases(f)?.map((o) => o.tipo);
	assert.deepEqual(lerFrases("pare todos eles, vamos fazer uma vila"), [{ tipo: "para" }, vila()]);
	for (const [f, t] of [
		["Parem tudo e façam uma vila com 4 casas", ["para", "vila"]], ["para! faz uma vila com 6 casas, praça, ruas e plantação", ["para", "vila"]],
		["beleza, então cancela a vila e depois faz uma vila com 2 casas", ["cancela", "vila"]], ["mais uma cabana e ilumina a vila", ["acrescentar", "iluminar"]],
		["para todos os golems", ["para"]], ["faz uma vila com 6 casas e um bosque", ["vila"]],
	] as const) assert.deepEqual(tipos(f), t, f);
	for (const f of ["não para, faz uma vila", "quando chover, faz uma vila", "para e pega 6 ferros", "", ", e"]) assert.equal(lerFrases(f), undefined, f);
	assert.ok(falaDeVila("quando chover, faz uma vila"));
	assert.ok(!falaDeVila("descansa um pouco"));
});
