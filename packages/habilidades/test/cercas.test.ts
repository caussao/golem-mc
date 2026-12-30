import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerca, cercado, passarPorteira } from "../src/index.ts";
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
