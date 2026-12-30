import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Entidade } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { Cerca } from "../src/cercas.ts";
import type { Contexto } from "../src/contexto.ts";
import { trazer } from "../src/rebanho.ts";
import { MundoFalso } from "./mundo-falso.ts";

let relogio = Date.now();
mock.method(Date, "now", () => relogio);
/** O relógio anda só quando ele espera. */
const respirar = async (ms = 100) => { relogio += ms; return false; };

test("só há uma galinha, já no cercado: ele vai buscar outra longe, e não acha a mesma sem parar", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const memoria = new Memoria(":memory:");
	const ditos: string[] = [];
	const ctx: Contexto = { ...w.contexto(), memoria, registrar: (t: string) => void ditos.push(t), respirar };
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
	const ctx: Contexto = { ...w.contexto(), memoria, registrar: (t: string) => void ditos.push(t), respirar };
	const cerca: Cerca = { dimensao: "overworld", min: { x: 30, y: 63, z: -4 }, max: { x: 38, y: 66, z: 4 }, porteira: { x: 30, y: 64, z: 0 }, fora: { x: 29, y: 64, z: 0 }, dentro: { x: 31, y: 64, z: 0 } };
	memoria.guardar("cercas", [cerca]);
	ctx.corpo.entidades = async () => [{ uuid: "g1", tipo: "chicken", x: 1.5, y: 64, z: 0.5, distancia: 1 }, { uuid: "g2", tipo: "chicken", x: 1.5, y: 64, z: 3.5, distancia: 3 }] as Entidade[];
	ctx.corpo.ir = async () => false;
	ctx.corpo.varrer = async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) as never;
	await trazer(ctx, cerca, "chicken").catch(() => {});
	assert.deepEqual(ditos.filter((d) => d.startsWith("atraindo")), ["atraindo chicken de (1 64 0)", "atraindo chicken de (1 64 3)"]);
	memoria.fechar();
});

test("galinha a 190 blocos de casa: chegando perto ele já a atrai, em vez de voltar ao cercado e recomeçar", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.dar([["wheat_seeds", 20]]);
	const memoria = new Memoria(":memory:");
	const ditos: string[] = [];
	const ctx: Contexto = { ...w.contexto(), memoria, registrar: (t: string) => void ditos.push(t), respirar };
	const cerca: Cerca = { dimensao: "overworld", min: { x: 4, y: 63, z: -4 }, max: { x: 12, y: 66, z: 4 }, porteira: { x: 4, y: 64, z: 0 }, fora: { x: 3, y: 64, z: 0 }, dentro: { x: 5, y: 64, z: 0 } };
	memoria.guardar("cercas", [cerca]);
	const galinha = { x: 190.5, y: 64, z: 0.5 };
	ctx.corpo.entidades = async () => {
		const e = await w.contexto().corpo.estado(), distancia = Math.hypot(e.x - galinha.x, e.z - galinha.z);
		return distancia < 56 ? [{ uuid: "g1", tipo: "chicken", ...galinha, distancia } as Entidade] : [];
	};
	ctx.corpo.varrer = async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) as never;
	memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", ...galinha });
	const ir = ctx.corpo.ir.bind(ctx.corpo);
	// Dali para casa ela não vem: basta ver que ele tentou, e que não vai de novo atrás da mesma.
	ctx.corpo.ir = async (p, o) => p.x < 150 && (await ctx.corpo.estado()).x > 150 ? false : ir(p, o);
	await trazer(ctx, cerca, "chicken").catch((x) => ditos.push(`parou: ${(x as Error).message}`));
	assert.equal(ditos.filter((d) => d.startsWith("achei")).length, 1, ditos.join("\n"));
	assert.equal(ditos.filter((d) => d.startsWith("atraindo chicken de (190 64 0)")).length, 1, ditos.join("\n"));
	memoria.fechar();
});
