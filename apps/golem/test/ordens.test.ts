import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ordem, Tarefa } from "@golem/cerebro";
import type { Jogo } from "@golem/planejador";
import { lerFala, lerOrdem, pedeJogador, pedeTp } from "../src/ordens.ts";

const itens = new Set([
	"torch", "iron_ingot", "raw_iron", "gold_ingot", "coal", "cobblestone", "stone", "dirt", "egg", "arrow", "bread", "cooked_beef", "oak_log", "spruce_log", "spruce_planks", "birch_log",
	"red_bed", "white_bed", "sand", "chest", "shield", "diamond",
	...["wooden", "stone", "iron", "diamond"].flatMap((m) => ["pickaxe", "axe", "sword", "helmet", "chestplate", "leggings", "boots"].map((p) => `${m}_${p}`)),
]);
const jogo = { conhece: (i: string) => itens.has(i) } as unknown as Jogo;

const t = (tarefa: Tarefa): Ordem => ({ tipo: "trabalho", tarefa });
const obter = (item: string, quantidade: number, entregar = false, modo: "ter" | "fazer" = "fazer") => t({ tipo: "obter", modo, item, quantidade, entregar });
const manter = (item: string, quantidade: number): Ordem => ({ tipo: "manter", item, quantidade });
const onde = (procurar: string): Ordem => ({ tipo: "onde", procurar });

const ENTENDE: readonly (readonly [string, ...Ordem[]])[] = [
	["Para!", { tipo: "para" }],
	["para tudo agora", { tipo: "para" }],
	["Para! Para!", { tipo: "para" }],
	["continua", { tipo: "continua" }],
	["volta a trabalhar", { tipo: "continua" }],
	["golem, vem cá por favor", { tipo: "vem" }],
	["volta aqui", { tipo: "vem" }],
	["me segue", { tipo: "segue" }],
	["segue eu", { tipo: "segue" }],
	["vem comigo", { tipo: "segue" }],
	["o que você está fazendo?", { tipo: "status" }],
	["tá fazendo o quê?", { tipo: "status" }],
	["cadê você?", { tipo: "status" }],
	["qual é a fila?", { tipo: "fila" }],
	["cancela", { tipo: "cancela" }],
	["cancela #3", { tipo: "cancela", id: 3 }],
	["cancela o pedido 12", { tipo: "cancela", id: 12 }],
	["modo autônomo", { tipo: "modo", modo: "autonomo" }],
	["fica no modo ajudante", { tipo: "modo", modo: "ajudante" }],

	["pega 6 ferros", obter("iron_ingot", 6)],
	["pegue seis barras de ferro", obter("iron_ingot", 6)],
	["pega 3 iron ingot", obter("iron_ingot", 3)],
	["me traz 6 ferros", obter("iron_ingot", 6, true)],
	["me dá 6 ferros", obter("iron_ingot", 6, true)],
	["pega 6 ferros pra mim", obter("iron_ingot", 6, true)],
	["você pode me trazer 6 ferros?", obter("iron_ingot", 6, true)],
	["preciso de dois pães", obter("bread", 2, true)],
	["tenha 1 picareta de ferro", obter("iron_pickaxe", 1, false, "ter")],
	["faz 3 tochas", obter("torch", 3)],
	["faz uma cama vermelha", obter("red_bed", 1)],
	["me faz uma espada de pedra", obter("stone_sword", 1, true)],
	["vai buscar 10 pedras", obter("cobblestone", 10)],
	["pega um pack de terra", obter("dirt", 64)],
	["pega 2 packs de madeira", obter("oak_log", 128)],
	["corta 5 madeiras", obter("oak_log", 5)],
	["pega 10 de areia", obter("sand", 10)],
	["pega 10 areias", obter("sand", 10)],
	["me traz 5 de carvão", obter("coal", 5, true)],
	["pega 20 de madeira", obter("oak_log", 20)],
	["pega meia dúzia de ovos", obter("egg", 6)],
	["pega uma dúzia de flechas", obter("arrow", 12)],
	["pega vinte carvões", obter("coal", 20)],
	["pega 10 tábuas de abeto", obter("spruce_planks", 10)],
	["me faz uma armadura de ferro", ...["helmet", "chestplate", "leggings", "boots"].map((p) => obter(`iron_${p}`, 1, true))],

	["me entrega o ferro", t({ tipo: "entregar", item: "iron_ingot" })],
	["me dá o ferro", t({ tipo: "entregar", item: "iron_ingot" })],
	["me entrega 3 ferros", t({ tipo: "entregar", item: "iron_ingot", quantidade: 3 })],
	["vai pra mina velha", t({ tipo: "ir", lugar: "mina velha" })],
	["vai pra Casa do João", t({ tipo: "ir", lugar: "Casa do João" })],
	["volta pra base", t({ tipo: "ir", lugar: "base" })],
	["vai até a vila mais próxima", t({ tipo: "ir", lugar: "vila" })],
	["mata 3 vacas", t({ tipo: "cacar", bicho: "cow", quantidade: 3 })],
	["mata o zumbi", t({ tipo: "cacar", bicho: "zombie", quantidade: 1 })],
	["explora por aí", t({ tipo: "explorar" })],
	["procura uma vila", t({ tipo: "explorar", procurar: "vila" })],
	["procura diamante", t({ tipo: "explorar", procurar: "diamond_ore" })],
	["guarda as coisas no baú", t({ tipo: "guardar" })],
	["vai dormir", t({ tipo: "dormir" })],

	["mantém 32 tochas", manter("torch", 32)],
	["tenha sempre pelo menos 16 carvões", manter("coal", 16)],
	["não precisa mais manter tochas", manter("torch", 0)],
	["onde tem ferro?", onde("iron_ore")],
	["cadê a vila?", onde("vila")],
	["onde é a vila?", onde("vila")],
	["onde tem madeira?", onde("log")],
	["onde é que tem ferro?", onde("iron_ore")],
	["onde fica a mina velha?", onde("mina velha")],
	["cadê a picareta de ferro?", onde("iron_pickaxe")],
	["lembra daqui como mina velha", { tipo: "marcar", nome: "mina velha" }],
	["marca esse lugar como Torre do Zé", { tipo: "marcar", nome: "Torre do Zé" }],
	["esquece a mina velha", { tipo: "esquecer", nome: "mina velha" }],
	["prefiro abeto", { tipo: "preferir", texto: "prefiro abeto" }],
	["lembra que eu gosto de abeto", { tipo: "preferir", texto: "gosto de abeto" }],
	["lembra que eu não gosto de bétula", { tipo: "preferir", texto: "não gosto de bétula" }],

	["Para! Vem aqui.", { tipo: "para" }, { tipo: "vem" }],
	["para e pega 6 ferros", { tipo: "para" }, obter("iron_ingot", 6)],
	["pega 6 ferros e volta aqui", t({ tipo: "obter", modo: "fazer", item: "iron_ingot", quantidade: 6, entregar: false }), { tipo: "vem" }],
	["pega 6 ferros e 3 madeiras", obter("iron_ingot", 6), obter("oak_log", 3)],
	["pega 6 ferros, 3 madeiras e 2 tochas pra mim", obter("iron_ingot", 6, true), obter("oak_log", 3, true), obter("torch", 2, true)],
	["pega 6 ferros e me traz", obter("iron_ingot", 6, true)],
	["mantém 32 tochas e 10 carvões", manter("torch", 32), manter("coal", 10)],
	["mata 3 vacas, guarda tudo no baú e depois vai dormir", t({ tipo: "cacar", bicho: "cow", quantidade: 3 }), t({ tipo: "guardar" }), t({ tipo: "dormir" })],
];

const NAO_ENTENDE = [
	// O contrário do que parece
	"não pega ferro", "nunca pega 3 ferros", "para de seguir", "para de me seguir", "não me segue", "não para", "para de cavar aí", "pega 6 ferros sem morrer",
	// Falta dizer quanto, qual ou onde
	"pega ferro", "pega madeira", "pega o ferro", "faz umas tochas", "faz uma picareta", "pega 2 de ferro", "pega duas de areia", "pega 10 da areia", "mata as vacas", "mantém tochas", "vai pra lá", "vai pra frente", "lembra daqui", "esquece isso", "volta",
	// Quantidade que não dá para levar a sério
	"pega 0 ferros", "pega 9999 ferros", "pega 1.000 ferros", "pega 1,5 ferros", "pega 50% do ferro", "pega -5 ferros",
	// Tem mais coisa na frase
	"pega 6 ferros do baú do João", "entrega o ferro pro João", "vai pra mina pegar ferro", "faz uma casa dentro do rio", "quando tiver 6 ferros vem aqui", "pega 6 ferros ou 3 ouros", "mata 3 vacas menos a minha", "quem pegou meus 6 ferros?", "como faz 3 tochas?",
	// Uma parte que não deu para entender derruba a frase
	"pega 6 ferros e faz um castelo", "vem aqui e conta uma piada",
	// Sairiam fora de ordem
	"vai pra vila e lembra daqui como vila nova",
	// Pode ser de alguém
	"mata o João", "mata o aldeão", "mata 1 gato",
	"esquece o ferro", "guarda 3 ferros no baú", "oi", "tudo bem?", "gosto de você", "prefiro que você fique longe", "/kill", "",
];

test("frases comuns viram as ordens certas", () => {
	assert.ok(ENTENDE.length >= 60);
	for (const [frase, ...ordens] of ENTENDE) assert.deepEqual(lerOrdem(frase, jogo), ordens, frase);
});

test("na dúvida não chuta", () => {
	assert.ok(NAO_ENTENDE.length >= 20);
	for (const frase of NAO_ENTENDE) assert.equal(lerOrdem(frase, jogo), undefined, frase);
});

test("item que não existe neste jogo não vira trabalho", () => {
	assert.equal(lerOrdem("pega 3 lãs", jogo), undefined);
});

test("quem recebe a ordem pode mudá-la sem estragar a próxima", () => {
	const [a] = lerOrdem("vai dormir", jogo)!;
	(a as { tipo: string }).tipo = "para";
	assert.deepEqual(lerOrdem("vai dormir", jogo), [t({ tipo: "dormir" })]);
});

test("pedir tp para si é um vem; para outra pessoa, não", () => {
	for (const f of ["da tp no beto", "dá um /tp em mim", "tp aqui", "Dá tp pra mim!", "tp no Beto_Construtor"]) assert.ok(pedeTp(f, "Beto_Construtor"), f);
	for (const f of ["da tp na Ana", "tp 0 200 0", "tp", "da tp no meu amigo", "tp no eden e pega ferro"]) assert.ok(!pedeTp(f, "Beto_Construtor"), f);
});

test("fala no chat as palavras de quem pediu", () => {
	for (const [f, texto] of [
		['manda no chat um "vai para casa beto"', "vai para casa beto"], ["fala no chat: Bom dia, gente!", "Bom dia, gente!"], ['diz "oi" no chat do jogo', "oi"],
		["manda uma mensagem no chat do jogo: cheguei", "cheguei"], ["escreve no chat que a casa ficou pronta", "a casa ficou pronta"],
	] as const) assert.equal(lerFala(f), texto, f);
	for (const f of ["manda uma mensagem no chat do jogo", "no chat do jogo", "me fala onde tem ferro", "manda ferro pra mim"]) assert.equal(lerFala(f), undefined, f);
});

test("ir até outro jogador, ou segui-lo, pelo nome", () => {
	for (const f of ["vai até o Beto", "dá um tp no Beto", "vai pra perto do beto"]) assert.deepEqual(pedeJogador(f), { tipo: "vem", quem: f.endsWith("beto") ? "beto" : "Beto" }, f);
	assert.deepEqual(pedeJogador("segue o Beto"), { tipo: "segue", quem: "Beto" });
	for (const f of ["vai dormir", "segue", "vai pegar ferro", "vai até a casa velha"]) assert.equal(pedeJogador(f), undefined, f);
});
