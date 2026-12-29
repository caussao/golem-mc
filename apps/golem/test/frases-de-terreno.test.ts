import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ordem } from "@golem/cerebro";
import type { PedidoDeObra } from "@golem/construcao";
import type { Jogo } from "@golem/planejador";
import { lerOrdem } from "../src/ordens.ts";

const jogo = { conhece: (i: string) => ["torch", "oak_log"].includes(i) } as unknown as Jogo;
const obra = (pedido: PedidoDeObra, onde?: string): Ordem => ({ tipo: "trabalho", tarefa: { tipo: "construir", pedido, ...(onde ? { onde } : {}) } });
const luz: PedidoDeObra = { terreno: "luz" };
const plano: PedidoDeObra = { terreno: "plano" };

test("iluminar", () => {
	for (const [frase, ...ordens] of [
		["ilumina aqui", obra(luz)], ["Ilumina tudo aqui em volta, por favor", obra(luz)],
		["ilumina em volta da casa", obra(luz, "casa")], ["ilumina a vila", obra(luz, "vila")], ["ilumina a cabana", obra(luz, "cabana")],
		["bota tochas aqui", obra(luz)], ["coloca tochas em volta da casa", obra(luz, "casa")], ["enche isso de tocha", obra(luz)],
		["ilumina 40 por 60 aqui", obra({ ...luz, largura: 40, fundo: 60 })], ["ilumina num raio de 20 blocos", obra({ ...luz, largura: 40, fundo: 40 })],
		["ilumina aqui pra não nascer mob", obra(luz)], ["ilumina a vila para que não nasçam monstros", obra(luz, "vila")],
		["faz uma casa e ilumina em volta", obra({}), obra(luz)],
	] as [string, ...Ordem[]][]) assert.deepEqual(lerOrdem(frase, jogo), ordens, frase);
});

test("aplainar, sozinho e com a casa logo depois", () => {
	for (const [frase, ...ordens] of [
		["aplaina o terreno aqui", obra(plano)], ["nivela aqui", obra(plano)], ["planifica esse terreno", obra(plano)], ["deixa o chão plano aqui", obra(plano)],
		["aplaina 20 por 30 aqui", obra({ ...plano, largura: 20, fundo: 30 })], ["aplaina uma área de 24 blocos", obra({ ...plano, largura: 24, fundo: 24 })],
		["aplaina o terreno pra fazer uma cabana", obra(plano), obra({ estilo: "cabana" })],
		["aplaina aqui e faz um chalé", obra(plano), obra({ estilo: "rustico", modelo: "chale" })],
		["faz um chalé aqui e aplaina o terreno", obra(plano), obra({ estilo: "rustico", modelo: "chale" })],
		["faz uma casa de pedra com o terreno plano", obra(plano), obra({ estilo: "pedra" })],
	] as [string, ...Ordem[]][]) assert.deepEqual(lerOrdem(frase, jogo), ordens, frase);
});

test("o que tem algo a mais fica para a IA", () => {
	for (const f of ["aplaina 300 por 300", "aplaina o telhado", "ilumina o caminho até a mina", "não ilumina aqui", "enche o baú de pedra"]) assert.equal(lerOrdem(f, jogo), undefined, f);
});
