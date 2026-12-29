import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ordem } from "@golem/cerebro";
import type { PedidoDeObra } from "@golem/construcao";
import type { Jogo } from "@golem/planejador";
import type { Contexto } from "../src/frases-de-obra.ts";
import { lerOrdem } from "../src/ordens.ts";

const itens = new Set(["oak_planks", "oak_log", "iron_ingot", "iron_pickaxe", "stick", "torch", "white_bed"]);
const jogo = { conhece: (i: string) => itens.has(i) } as unknown as Jogo;
const ctx: Contexto = { lugar: (n) => ["mina velha", "praia"].includes(n) };
const construir = (pedido: PedidoDeObra, onde?: string): Ordem[] => [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido, ...(onde ? { onde } : {}) } }];
const reparar = (nome?: string): Ordem[] => [{ tipo: "trabalho", tarefa: { tipo: "reparar", ...(nome ? { nome } : {}) } }];

const CONSTRUIR: readonly (readonly [string, PedidoDeObra, string?])[] = [
	["faz uma casa", {}],
	["Faz uma casa de carvalho aqui", { madeira: "oak" }],
	["Golem, constrói uma cabana pequena, por favor", { estilo: "cabana", tamanho: "pequena" }],
	["quero uma casa de pedra de dois andares", { estilo: "pedra", andares: 2 }],
	["eu quero uma casa de 3 andares", { andares: 3 }],
	["faz uma casa moderna grande", { estilo: "moderna", tamanho: "grande" }],
	["faz uma casa grande moderna", { estilo: "moderna", tamanho: "grande" }],
	["me faz uma torre de pedra", { estilo: "torre", parede: "cobblestone" }],
	["constrói uma casa medieval média", { estilo: "campo", tamanho: "media" }],
	["constrói uma casa de campo média", { estilo: "campo", tamanho: "media" }],
	["faz uma casa no deserto", { estilo: "deserto" }],
	["faz uma casa de arenito", { estilo: "deserto" }],
	["faz uma casa na mina velha", {}, "mina velha"],
	["constrói uma cabana de abeto na praia", { estilo: "cabana", madeira: "spruce" }, "praia"],
	["faz uma casa perto do rio", { lugar: "agua" }],
	["constrói uma cabana pequena na beira do lago", { estilo: "cabana", tamanho: "pequena", lugar: "agua" }],
	["quero uma casa de frente pro mar", { lugar: "agua" }],
	["faz uma casa em cima do morro", { lugar: "alto" }],
	["ergue uma torre no topo da montanha", { estilo: "torre", lugar: "alto" }],
	["faz uma casa perto da mina velha", {}, "mina velha"],
	["faz uma casa de madeira de carvalho escuro", { madeira: "dark_oak" }],
	["faz uma casa de madeira", { parede: "planks" }],
	["faz uma casa de tijolos", { parede: "bricks" }],
	["faz uma casa de tijolos de pedra", { parede: "stone_bricks" }],
	["faz uma cabana de troncos", { estilo: "cabana", parede: "log" }],
	["faz pra mim uma casinha aqui perto", { tamanho: "pequena" }],
	["me faz um sobrado de bétula", { andares: 2, madeira: "birch" }],
	["ergue um chalé", { estilo: "rustico", modelo: "chale" }],
	["faz uma casa rústica", { estilo: "rustico" }],
	["faz uma casa em estilo rústico bem grande", { estilo: "rustico", tamanho: "grande" }],
	["faz uma cabana rústica", { estilo: "rustico", modelo: "lenhador" }],
	["constrói a cabana do lenhador", { estilo: "rustico", modelo: "lenhador" }],
	["faz uma casa rústica de pedra", { estilo: "rustico", modelo: "pastor" }],
	["faz uma casa do pastor na mina velha", { estilo: "rustico", modelo: "pastor" }, "mina velha"],
	["quero uma casa de fazenda de pinheiro", { estilo: "rustico", modelo: "fazenda", madeira: "spruce" }],
	["faz um celeiro", { estilo: "rustico", modelo: "celeiro" }],
	["constrói uma estalagem na beira do lago", { estilo: "rustico", modelo: "estalagem", lugar: "agua" }],
	["faz uma taverna aqui", { estilo: "rustico", modelo: "estalagem" }],
	["faz uma casa rústica de dois andares", { estilo: "rustico", modelo: "estalagem" }],
	["queria uma mansão moderna", { tamanho: "grande", estilo: "moderna" }],
	["levanta uma torre bem grande", { estilo: "torre", tamanho: "grande" }],
	["constrói outra casa aqui", {}],
	["quero que construa uma casa", {}],
	["constrói a planta Casa do Lago aqui", { arquivo: "Casa do Lago" }],
	["faz o arquivo celeiro.schem", { arquivo: "celeiro" }],
];
const REPARAR: readonly (readonly [string, string?])[] = [
	["conserta a casa", "casa"], ["arruma a cabana", "cabana"], ["repara a torre de pedra", "torre de pedra"], ["termina a cabana de carvalho 2", "cabana de carvalho 2"],
	["continua a obra"], ["conserta minha casa", "casa"], ["arruma o sobrado", "sobrado"],
];
/** Aqui quem decide é a IA, ou outra ordem que já existia. */
const NAO_CONSTROI = [
	"faz uma casa de cachorro", "faz uma casa na árvore", "faz uma casa dentro do rio", "faz uma casa na caverna", "faz uma casa perto da vila", "faz duas casas", "faz 2 casas",
	"faz um castelo", "faz um muro", "faz uma vila", "faz uma casa de 5 andares", "faz uma casa de diamante", "faz uma casa pequena grande", "faz uma casa com piscina", "faz uma casa igual à do João",
	"não faz uma casa", "como faz uma casa?", "você sabe fazer uma casa?", "quem fez uma casa aqui?", "faz uma casa quando tiver madeira", "faz a casa", "casa", "uma casa", "quero ir pra casa",
	"arruma uma casa", "arruma a cama", "conserta a picareta", "conserta a cerca", "termina o serviço", "arruma a casa do João que o creeper explodiu", "destrói a casa", "aumenta a casa",
	"faz um celeiro de tijolos", "faz uma casa moderna rústica", "faz um chalé de 3 andares", "faz uma torre de babel", "faz uma torre até o céu",
];

test("frases de obra viram o pedido certo sem IA", () => {
	for (const [frase, pedido, onde] of CONSTRUIR) assert.deepEqual(lerOrdem(frase, jogo, ctx), construir(pedido, onde), frase);
	for (const [frase, nome] of REPARAR) assert.deepEqual(lerOrdem(frase, jogo, ctx), reparar(nome), frase);
});

test("na dúvida, a obra não sai do código", () => {
	for (const frase of NAO_CONSTROI) {
		const ordens = lerOrdem(frase, jogo, ctx) ?? [];
		assert.ok(!ordens.some((o) => o.tipo === "aprovar" || (o.tipo === "trabalho" && ["construir", "reparar"].includes(o.tarefa.tipo))), `${frase}: ${JSON.stringify(ordens)}`);
	}
	assert.equal(lerOrdem("faz uma casa na mina velha", jogo), undefined, "sem saber os lugares marcados, a IA lê");
});

test("as frases parecidas continuam valendo o que valiam", () => {
	const de = (frase: string) => lerOrdem(frase, jogo, ctx);
	assert.deepEqual(de("faz 6 tábuas de carvalho"), [{ tipo: "trabalho", tarefa: { tipo: "obter", modo: "fazer", item: "oak_planks", quantidade: 6, entregar: false } }]);
	assert.deepEqual(de("vai pra casa"), [{ tipo: "trabalho", tarefa: { tipo: "ir", lugar: "casa" } }]);
	assert.deepEqual(de("vai pra cabana"), [{ tipo: "trabalho", tarefa: { tipo: "ir", lugar: "cabana" } }]);
	assert.deepEqual(de("onde fica a casa?"), [{ tipo: "onde", procurar: "casa" }]);
	assert.deepEqual(de("onde fica a cabana?"), [{ tipo: "onde", procurar: "cabana" }]);
	assert.deepEqual(de("marca aqui como casa"), [{ tipo: "marcar", nome: "casa" }]);
	assert.deepEqual(de("continua"), [{ tipo: "continua" }]);
});

test("construir junto com outra ordem mantém a sequência", () => {
	assert.deepEqual(lerOrdem("pega 6 ferros e faz uma cabana", jogo, ctx)?.map((o) => o.tipo === "trabalho" && o.tarefa.tipo), ["obter", "construir"]);
});

test("ok só aprova quando há obra esperando a palavra daquele dono", () => {
	const minha: Contexto = { espera: "minha" };
	const deOutro: Contexto = { espera: "de-outro" };
	for (const f of ["ok", "Ok!", "sim", "pode", "pode sim", "ta bom", "tá bom, pode"]) {
		assert.deepEqual(lerOrdem(f, jogo, minha), [{ tipo: "aprovar" }], f);
		assert.notEqual(lerOrdem(f, jogo, deOutro)?.[0]?.tipo, "aprovar", `${f}: a obra é de outro`);
		assert.deepEqual(lerOrdem(f, jogo, {}), lerOrdem(f, jogo), f);
		assert.notEqual(lerOrdem(f, jogo)?.[0]?.tipo, "aprovar", `${f}: não há obra`);
	}
	for (const f of ["pode construir", "ok, pode construir!", "aprovado", "pode começar", "pode construir a casa", "gostei, aprovado", "manda ver"]) {
		assert.deepEqual(lerOrdem(f, jogo, minha), [{ tipo: "aprovar" }], f);
		assert.deepEqual(lerOrdem(f, jogo, deOutro), [{ tipo: "aprovar" }], f);
		assert.notEqual(lerOrdem(f, jogo)?.[0]?.tipo, "aprovar", f);
	}
	for (const f of ["aprova 3", "aprova #3", "pode construir #3", "aprova o pedido 3"]) assert.deepEqual(lerOrdem(f, jogo), [{ tipo: "aprovar", id: 3 }], f);
	for (const f of ["pode construir?", "não", "não pode", "ainda não", "pode pegar 6 ferros", "ok, mas troca a porta", "pode parar", "pode construir amanhã", "sim, mas menor", "não aprovo", "aprova não"]) {
		assert.notEqual(lerOrdem(f, jogo, minha)?.[0]?.tipo, "aprovar", f);
	}
	assert.deepEqual(lerOrdem("ok, continua", jogo, minha), [{ tipo: "continua" }]);
});
