import assert from "node:assert/strict";
import { test } from "node:test";
import { irParaACama } from "../src/mutirao.ts";
import { raioDaNoite } from "../src/subsolo.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("o guia arma a cama pelo lado que estiver livre: num deles alguém deixou uma bancada", async () => {
	for (const lado of [undefined, "crafting_table", "white_bed[facing=north,part=foot]"]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		if (lado) m.mundo.set("1,64,0", lado);
		m.dar([["white_bed", 1]]);
		await irParaACama(ctx, { cama, armar: [cama] });
		assert.match(m.estado(cama), /_bed/, lado);
		assert.deepEqual(ctx.memoria.guardado("cama"), cama);
		if (lado) assert.equal(m.estado({ x: 1, y: 64, z: 0 }), lado, "o que é de outro fica");
	}
});

test("a cama que acabou de entrar no baú chega ao quadro uns segundos depois: o guia espera por ela", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
	let respiros = 0;
	const respirar = ctx.respirar.bind(ctx), todos = ctx.memoria.todos.bind(ctx.memoria);
	// A notícia nunca mostra um baú de verdade aqui: basta ver que ele olhou de novo depois dela, e só então disse que falta.
	Object.assign(ctx, { respirar: async (ms?: number) => { respiros++; return respirar(ms); } });
	ctx.memoria.guardar("meus", ["3,64,6"]);
	Object.assign(ctx.memoria, { todos: (tipo: string, dim: string) => tipo === "bau" && respiros >= 3 ? [{ x: 3, y: 64, z: 6, dados: { itens: { black_bed: 1 } } }] : todos(tipo as "bau", dim) });
	await assert.rejects(irParaACama(ctx, { cama, armar: [cama] }), (x: Error) => !/faltam \d+ camas/.test(x.message));
	assert.ok(respiros >= 3);
});

test("quanto mais noite pela frente, mais longe vai o túnel", () => {
	assert.deepEqual([undefined, 60_000, 5 * 60_000, 9 * 60_000].map(raioDaNoite), [24, 24, 40, 72]);
});
