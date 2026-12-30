import assert from "node:assert/strict";
import { test } from "node:test";
import { Jogo } from "@golem/planejador";
import { irPara } from "../src/mover.ts";
import { MundoFalso } from "./mundo-falso.ts";
import { naOficina } from "./oficina-falsa.ts";

/** Uma sala de 5 por 5 com a porta a leste, em (3, 64, 0). */
function sala(naFrente: string) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto();
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (const y of [64, 65]) if (Math.abs(x) === 3 || Math.abs(z) === 3) m.mundo.set(`${x},${y},${z}`, "oak_planks");
	m.mundo.set("3,64,0", "oak_door[facing=west,half=lower,open=false]").set("3,65,0", "oak_door[facing=west,half=upper,open=false]").set("4,64,0", naFrente);
	const ir = ctx.corpo.ir.bind(ctx.corpo), usou: string[] = [];
	Object.assign(ctx.corpo, {
		ir: async (...a: Parameters<typeof ir>) => (a[0].x > 3 && m.mundo.get("4,64,0") !== "air" ? false : ir(...a)),
		usarEm: async (p: { x: number; z: number }) => { usou.push(`${p.x},${p.z}`); },
	});
	return { m, ctx, usou };
}

test("fornalha largada na frente da porta: quem está trancado a tira e sai; a parede da obra ele não toca", async () => {
	const com = sala("furnace[facing=west]");
	await irPara(com.ctx, { x: 20.5, y: 64, z: 0.5 }, { alcance: 2, prazo: 20 });
	assert.equal(com.m.mundo.get("4,64,0"), "air", com.ctx.diario.join("\n"));
	assert.deepEqual(com.usou, ["3,0"], "abre a porta antes");
	assert.match(com.ctx.diario.join("\n"), /furnace na frente da porta/);
	const bau = sala("chest[facing=west]");
	await irPara(bau.ctx, { x: 20.5, y: 64, z: 0.5 }, { alcance: 2, prazo: 2 }).catch(() => undefined);
	assert.doesNotMatch(bau.ctx.diario.join("\n"), /na frente da porta/);
});

test("bancada nunca é posta encostada numa porta", async () => {
	const { fabricar } = await import("../src/fabricar.ts");
	const r = { id: "stone_pickaxe", onde: "mesa" as const, resultado: "stone_pickaxe", quantidade: 1, largura: 3, grade: [["cobblestone"], ["cobblestone"], ["cobblestone"], null, ["stick"], null, null, ["stick"], null], cabeNoInventario: false };
	const jogo = new Jogo([r], new Map(), new Map());
	let onde = "";
	await naOficina(jogo, { cobblestone: 3, stick: 2, crafting_table: 1 }, async (ctx) => {
		const e = await ctx.corpo.estado(), [x, y, z] = [Math.floor(e.x), Math.floor(e.y), Math.floor(e.z)], blocos = ctx.corpo.blocos.bind(ctx.corpo), colocar = ctx.corpo.colocar.bind(ctx.corpo);
		Object.assign(ctx.memoria, { todos: () => [] });
		ctx.corpo.varrer = async () => ({ dimensao: "overworld", raio: 2, pedacos: [], pontos: [], achados: [] });
		// A leste dele, a porta fica dois passos adiante: a primeira célula que ele escolheria é a da frente dela.
		ctx.corpo.blocos = async (...a) => (await blocos(...a)).map((b) => (b.x === x + 2 && b.y === y && b.z === z ? { ...b, id: "oak_door", ar: false } : b));
		ctx.corpo.colocar = async (...a) => { onde ||= `${a[0].x - x},${a[0].z - z}`; return colocar(...a); };
		await fabricar(ctx, { tipo: "fabricar", receita: r, vezes: 1, mesa: true, escolha: r.grade.map((g) => g?.[0] ?? null) } as never);
		return true;
	});
	assert.notEqual(onde, "");
	assert.notEqual(onde, "1,0");
});
