import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Jogo } from "@golem/planejador";
import { acharBicho, acharItem, acharLugarComum, nomeEmPortugues } from "../src/nomes.ts";

const so = (...ids: string[]) => ({ conhece: (i: string) => ids.includes(i) }) as unknown as Jogo;

const NOMES = {
	ferro: "iron_ingot", "picareta de ferro": "iron_pickaxe", madeira: "oak_log", pedra: "cobblestone", tochas: "torch", "carne assada": "cooked_beef",
	cama: "white_bed", baú: "chest", escudo: "shield", balde: "bucket", "Pás de Diamante": "diamond_shovel", "machado de madeira": "wooden_axe", "calça de couro": "leather_leggings",
	"botas de ouro": "golden_boots", "minério de ferro": "iron_ore", "ferro bruto": "raw_iron", "lápis-lazúli": "lapis_lazuli", "carvão vegetal": "charcoal",
	"tábuas de abeto": "spruce_planks", "madeira de carvalho escuro": "dark_oak_log", "porta de madeira": "oak_door", "porta de ferro": "iron_door", "barco": "oak_boat", "escada": "ladder", "escadas de carvalho": "oak_stairs",
	"lã azul clara": "light_blue_wool", "vidro preto": "black_stained_glass", "painéis de vidro": "glass_pane", "muro de pedra": "cobblestone_wall", "tijolos de pedra": "stone_bricks",
	pães: "bread", maçã: "apple", "frango assado": "cooked_chicken", "batatas assadas": "baked_potato", "farinha de osso": "bone_meal", "minecraft:torch": "torch", "iron ingots": "iron_ingot",
};

test("acha o item pelo nome em português, do jeito que se fala", { skip: !existsSync(jarDoJogo()) && "sem o jogo baixado" }, async () => {
	const jogo = await Jogo.doJar(jarDoJogo());
	for (const [nome, id] of Object.entries(NOMES)) assert.equal(acharItem(nome, jogo), id, nome);
	assert.equal(acharItem("casa", jogo), undefined);
	assert.equal(acharItem("picareta", jogo), undefined, "falta o material");
	assert.equal(acharItem("escada de madeira", jogo), undefined, "pode ser a de mão ou o bloco");
});

test("só devolve o que o jogo conhece", () => {
	assert.equal(acharItem("tocha", so("torch")), "torch");
	assert.equal(acharItem("tocha", so("iron_ingot")), undefined);
	assert.equal(acharItem("pedra", so("stone")), "stone");
});

test("bichos e lugares", () => {
	assert.equal(acharBicho("vacas"), "cow");
	assert.equal(acharBicho("aranha das cavernas"), "cave_spider");
	assert.equal(acharBicho("joão"), undefined);
	// As chaves são as que `observar` grava.
	assert.equal(acharLugarComum("vila"), "vila");
	assert.equal(acharLugarComum("village"), "vila");
	assert.equal(acharLugarComum("o ferro"), "iron_ore");
	assert.equal(acharLugarComum("casa"), "base");
	assert.equal(acharLugarComum("Pântano"), "swamp");
	assert.equal(acharLugarComum("floresta de bétulas"), "birch_forest");
	assert.equal(acharLugarComum("portal do Nether"), "portal_do_nether");
	assert.equal(acharLugarComum("mina velha"), undefined);
});

test("responde em português, com plural; sem tradução, o id com espaços", () => {
	const casos: [string, number | undefined, string][] = [
		["iron_ingot", 6, "barras de ferro"], ["iron_ingot", 1, "barra de ferro"], ["iron_ingot", undefined, "barra de ferro"], ["bread", 2, "pães"], ["red_wool", 3, "lãs vermelhas"], ["orange_wool", 3, "lãs laranja"],
		["iron_boots", 2, "botas de ferro"], ["hopper", 2, "funis"], ["cow", 3, "vacas"], ["iron_ore", undefined, "minério de ferro"], ["deepslate_iron_ore", undefined, "minério de ferro"],
		["village", undefined, "vila"], ["vila", undefined, "vila"], ["mina velha", undefined, "mina velha"], ["heavy_core", 2, "heavy core"],
	];
	for (const [id, n, nome] of casos) assert.equal(nomeEmPortugues(id, n), nome);
});

test("o nome que ele diz é um nome que ele entende", () => {
	for (const id of ["iron_ingot", "stone_brick_stairs", "light_gray_bed", "cooked_mutton", "oak_chest_boat", "golden_helmet", "spruce_trapdoor", "torch"]) {
		assert.equal(acharItem(nomeEmPortugues(id, 2), so(id)), id);
	}
});

function jarDoJogo(): string {
	return join(import.meta.dirname, "../../../run/servidor/versions/26.4.1/server-26.4.1.jar");
}
