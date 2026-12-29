import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Ordem } from "@golem/cerebro";
import type { PedidoDeObra } from "@golem/construcao";
import type { Jogo } from "@golem/planejador";
import type { Ferramentas } from "../src/obras.ts";
import { lerOrdem } from "../src/ordens.ts";
import { comGerente, donos } from "./mundo.ts";

const jogo = { conhece: () => false } as unknown as Jogo;
const [ana] = donos as [typeof donos[0]];
const fazer = (pedido: PedidoDeObra): Ordem[] => [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido } }];
const cuidar = (de: "plantacao" | "cercado"): Ordem[] => [{ tipo: "trabalho", tarefa: { tipo: "cuidar", de } }];

test("plantar, criar e cuidar em português comum", () => {
	const casos: [string, Ordem[]][] = [
		["faz uma plantação", fazer({ campo: "plantacao" })],
		["faz uma plantação de trigo aqui", fazer({ campo: "plantacao" })],
		["quero uma horta pequena", fazer({ campo: "plantacao", tamanho: "pequena" })],
		["constrói uma fazenda grande de trigo aqui perto", fazer({ campo: "plantacao", tamanho: "grande" })],
		["planta trigo", fazer({ campo: "plantacao" })],
		["cria vacas", fazer({ campo: "cercado", bicho: "cow" })],
		["cria umas ovelhas pra mim", fazer({ campo: "cercado", bicho: "sheep" })],
		["faz um cercado", fazer({ campo: "cercado" })],
		["faz um cercado pequeno pra galinhas", fazer({ campo: "cercado", tamanho: "pequena", bicho: "chicken" })],
		["faz um galinheiro", fazer({ campo: "cercado", bicho: "chicken" })],
		["colhe o trigo", cuidar("plantacao")],
		["cuida da plantação", cuidar("plantacao")],
		["replanta a horta", cuidar("plantacao")],
		["alimenta as vacas", cuidar("cercado")],
		["cuida dos bichos", cuidar("cercado")],
	];
	for (const [frase, ordem] of casos) assert.deepEqual(lerOrdem(frase, jogo), ordem, frase);
	// O que ele não sabe fazer fica para a IA responder.
	for (const f of ["faz uma plantação de cenoura", "cria lobos", "faz um cercado pros aldeões", "alimenta a Ana", "cuida da casa"]) assert.equal(lerOrdem(f, jogo), undefined, f);
	assert.deepEqual(lerOrdem("conserta a plantação", jogo), [{ tipo: "trabalho", tarefa: { tipo: "reparar", nome: "plantação" } }]);
});

test("ergue a cerca uma vez, planta, e depois só cuida", async () => {
	const chamadas: string[] = [];
	const obras: Partial<Ferramentas> = {
		escolherTerreno: async (_, p, perto) => ({ projeto: p, origem: { x: perto.x + 5, y: perto.y, z: perto.z }, alicerce: [], chao: { x: 0, z: 0, largura: 1, alturas: [64] } }),
		avancarObra: async (ctx, obra) => { chamadas.push("obra"); await ctx.respirar(20); obra.total = obra.certos = 165; return "pronto"; },
		cuidarDaLavoura: async (ctx, _o, _m, comecar) => {
			await ctx.respirar(20);
			chamadas.push(comecar ? "plantar" : "cuidar");
			return chamadas.filter((c) => c === "plantar").length < 3 ? "andou" : "pronto";
		},
	};
	await comGerente("ajudante", 0, async (_, g) => {
		assert.match(await g.pedir(ana, "colhe o trigo"), /anotei/);
		const ate = async (pronto: () => boolean) => { for (let i = 0; i < 200 && !pronto(); i++) await dormir(30); };
		await ate(() => g.fila.itens.length === 0);
		assert.deepEqual(chamadas, [], "sem plantação não há o que colher");
		await g.pedir(ana, "faz uma plantação");
		await ate(() => g.fila.itens.length === 0);
		assert.deepEqual(chamadas, ["obra", "plantar", "plantar", "plantar"]);
		assert.equal((await g.retrato()).obras[0]!.fase, "pronta");
		await g.pedir(ana, "cuida da horta");
		await ate(() => g.fila.itens.length === 0);
		assert.equal(chamadas.at(-1), "cuidar");
		assert.equal(chamadas.length, 5);
	}, { obras });
});
