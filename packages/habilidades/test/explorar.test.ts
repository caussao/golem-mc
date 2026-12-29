import assert from "node:assert/strict";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import type { Contexto } from "../src/contexto.ts";
import { explorar, matasDe } from "../src/explorar.ts";

test("atrás de madeira, procura primeiro na mata certa que ainda não visitou", async () => {
	assert.deepEqual(matasDe(["cherry_log"]), ["cherry_grove"]);
	assert.deepEqual(matasDe(["stone"]), []);
	const memoria = new Memoria(":memory:");
	const ditos: string[] = [];
	let e = { x: 0.5, y: 64, z: 0.5, dimensao: "overworld", noChao: true, vida: 20 };
	const ctx = {
		memoria, registrar: (t: string) => ditos.push(t), respirar: async () => false, comandos: {}, areas: [],
		corpo: new Proxy({}, { get: (_, nome) => async () => {
			if (nome === "estado") return e;
			// Chega na hora: o que se confere é o rumo escolhido.
			throw new Error(`parei em ${String(nome)}`);
		} }),
	} as unknown as Contexto;
	memoria.lembrar({ tipo: "bioma", chave: "cherry_grove", dimensao: "overworld", x: 120, y: 70, z: 24 });
	memoria.lembrar({ tipo: "bioma", chave: "plains", dimensao: "overworld", x: 60, y: 70, z: 24 });
	await explorar(ctx, matasDe(["cherry_log"])).catch(() => undefined);
	assert.match(ditos[0]!, /^procurando em cherry_grove, em \(120 70 24\)/);
	// Da segunda vez esse pedaço já conta como visitado.
	await explorar(ctx, matasDe(["cherry_log"])).catch(() => undefined);
	assert.match(ditos[1]!, /^explorando/);
	memoria.fechar();
});
