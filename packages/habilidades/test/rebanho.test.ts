import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entidade } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { Cerca } from "../src/cercas.ts";
import type { Contexto } from "../src/contexto.ts";
import { trazer } from "../src/rebanho.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("só há uma galinha, já no cercado: ele vai buscar outra longe, e não acha a mesma sem parar", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const memoria = new Memoria(":memory:");
	const ditos: string[] = [];
	const ctx: Contexto = { ...w.contexto(), memoria, registrar: (t: string) => void ditos.push(t) };
	const cerca: Cerca = { dimensao: "overworld", min: { x: 4, y: 63, z: -4 }, max: { x: 12, y: 66, z: 4 }, porteira: { x: 4, y: 64, z: 0 }, fora: { x: 3, y: 64, z: 0 }, dentro: { x: 5, y: 64, z: 0 } };
	memoria.guardar("cercas", [cerca]);
	ctx.corpo.entidades = async () => [{ uuid: "g1", tipo: "chicken", x: 8.5, y: 64, z: 0.5, distancia: 8 } as Entidade];
	ctx.corpo.varrer = async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) as never;
	for (const x of [8, 14, 90]) memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", x, y: 64, z: 0 });
	await trazer(ctx, cerca, "chicken").catch((x) => ditos.push(`parou: ${(x as Error).stack}`));
	assert.equal(ditos.find((d) => d.startsWith("achei")), "achei chicken em (90 64 0)", ditos.join("\n"));
	memoria.fechar();
});

test("galinha que não dá para trazer: na vez seguinte ele tenta outra, em vez da mesma para sempre", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.dar([["wheat_seeds", 20]]);
	const memoria = new Memoria(":memory:");
	const ditos: string[] = [];
	const ctx: Contexto = { ...w.contexto(), memoria, registrar: (t: string) => void ditos.push(t) };
	const cerca: Cerca = { dimensao: "overworld", min: { x: 30, y: 63, z: -4 }, max: { x: 38, y: 66, z: 4 }, porteira: { x: 30, y: 64, z: 0 }, fora: { x: 29, y: 64, z: 0 }, dentro: { x: 31, y: 64, z: 0 } };
	memoria.guardar("cercas", [cerca]);
	ctx.corpo.entidades = async () => [{ uuid: "g1", tipo: "chicken", x: 1.5, y: 64, z: 0.5, distancia: 1 }, { uuid: "g2", tipo: "chicken", x: 1.5, y: 64, z: 3.5, distancia: 3 }] as Entidade[];
	ctx.corpo.ir = async () => false;
	for (let i = 0; i < 2; i++) await trazer(ctx, cerca, "chicken");
	assert.deepEqual(ditos.filter((d) => d.startsWith("atraindo")), ["atraindo chicken de (1 64 0)", "atraindo chicken de (1 64 3)"]);
	memoria.fechar();
});
