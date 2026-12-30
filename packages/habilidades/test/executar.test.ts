import assert from "node:assert/strict";
import { test } from "node:test";
import type { Passo } from "@golem/planejador";
import { executarPasso } from "../src/index.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("dentro do rio ele vai para a margem antes de trabalhar; em terra firme começa na hora", async () => {
	const vai = async (naAgua: boolean, passo: Passo) => {
		const m = new MundoFalso({ x: 0.5, y: 62, z: 0.5 }, () => 55);
		for (let x = 6; x < 12; x++) for (let z = -3; z < 4; z++) m.mundo.set(`${x},62,${z}`, "grass_block");
		const ditos: string[] = [];
		const ctx = Object.assign(m.contexto(), { registrar: (t: string) => { ditos.push(t); } });
		const { estado } = ctx.corpo;
		const margem = [...m.mundo.keys()].map((k) => { const [x, y, z] = k.split(",").map(Number) as [number, number, number]; return { x, y, z, id: "grass_block", exposto: true }; });
		Object.assign(ctx.corpo, { varrer: async () => ({ achados: margem, pedacos: [] }), estado: async () => { const e = await estado(); return { ...e, naAgua: naAgua && e.x < 5, noChao: !naAgua || e.x >= 5 }; } });
		await executarPasso(ctx, passo).catch(() => undefined);
		return ditos.some((d) => d.includes("indo para o seco"));
	};
	const mesa = { tipo: "fabricar", vezes: 1, escolha: ["oak_planks"], receita: { id: "x", onde: "mesa", resultado: "stick", quantidade: 4, largura: 1, grade: [["oak_planks"]], cabeNoInventario: true } } as unknown as Passo;
	const pedra = { tipo: "coletar", item: "cobblestone", quantidade: 1, blocos: ["stone"] } as unknown as Passo;
	assert.deepEqual([await vai(true, mesa), await vai(true, pedra), await vai(false, mesa)], [true, true, false]);
});
