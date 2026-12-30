import assert from "node:assert/strict";
import { test } from "node:test";
import { atravessarCercas, type Cerca, cercado, lembrarCerca, passarPorteira } from "../src/index.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("o navegador para no vão da porteira: ele dá o resto do passo em vez de desistir", async () => {
	for (const [porteira, lado] of [[4, 1], [12, -1]] as const) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		for (let x = 4; x <= 12; x++) for (let z = -4; z <= 4; z++) if (x === 4 || x === 12 || z === -4 || z === 4) m.mundo.set(`${x},64,${z}`, "oak_fence");
		m.mundo.set(`${porteira},64,0`, "oak_fence_gate[open=true]");
		const cerca: Cerca = { dimensao: "overworld", min: { x: 4, y: 63, z: -4 }, max: { x: 12, y: 66, z: 4 }, porteira: { x: porteira, y: 64, z: 0 }, fora: { x: porteira - lado, y: 64, z: 0 }, dentro: { x: porteira + lado, y: 64, z: 0 } };
		m.eu = { x: porteira - lado + 0.5, y: 64, z: 0.5 };
		const base = m.contexto();
		let andando = false;
		const ctx = { ...base, respirar: async () => { if (andando) m.eu = { ...m.eu, x: m.eu.x + Math.sign(m.mira.x - m.eu.x) * 0.2 }; return false; } };
		const { ir } = ctx.corpo;
		// Chega a 0,7 do meio da célula, que é onde o jogo costuma parar.
		ctx.corpo.ir = async (p, o) => { const foi = await ir(p, o); if (foi) m.eu = { ...m.eu, x: Math.floor(p.x) + 0.5 - lado * 0.7 }; return foi; };
		ctx.corpo.teclas = async (t) => { andando = t.frente === true; };
		await passarPorteira(ctx, cerca, "entrar");
		assert.equal(cercado(cerca, m.eu), true, JSON.stringify(m.eu));
	}
});

test("terreno só cavado, ainda sem cerca: ele sai andando, sem procurar a porteira que não existe", async () => {
	const m = new MundoFalso({ x: 8.5, y: 64, z: 0.5 }), ctx = m.contexto();
	lembrarCerca(ctx, { dimensao: "overworld", min: { x: 4, y: 63, z: -4 }, max: { x: 12, y: 66, z: 4 }, porteira: { x: 4, y: 64, z: 0 }, fora: { x: 3, y: 64, z: 0 }, dentro: { x: 5, y: 64, z: 0 } });
	// Do lado de fora de onde ela vai ficar, um barranco.
	for (let y = 64; y < 67; y++) m.mundo.set(`3,${y},0`, "dirt");
	assert.equal(await atravessarCercas(ctx, await ctx.corpo.estado(), { x: 30, y: 64, z: 0 }), false);
	m.mundo.set("4,64,0", "oak_fence_gate[open=false]");
	m.mundo.delete("3,64,0"); m.mundo.delete("3,65,0"); m.mundo.delete("3,66,0");
	assert.equal(await atravessarCercas(ctx, await ctx.corpo.estado(), { x: 30, y: 64, z: 0 }), true, "com ela de pé, é por ela que se sai");
});
