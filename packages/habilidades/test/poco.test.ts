import assert from "node:assert/strict";
import { test } from "node:test";
import { irPara } from "../src/mover.ts";
import { sairDoPoco } from "../src/poco.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Um poço de um por um, com paredes de `grossa` blocos dentro de uma obra dele; as teclas o levam à célula para onde olha. */
function poco({ grossa = 1, bloco = "stone_bricks", dono = false, extra = {} as Record<string, string> } = {}) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto();
	for (let x = -grossa; x <= grossa; x++) for (let z = -grossa; z <= grossa; z++) for (let y = 64; y <= 67; y++) if (x !== 0 || z !== 0) m.mundo.set(`${x},${y},${z}`, bloco);
	for (const [k, v] of Object.entries(extra)) m.mundo.set(k, v);
	ctx.memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: -5, y: 62, z: -5 }, max: { x: 5, y: 70, z: 5 }, ...(dono ? { dono: "ana" } : {}) }]);
	const teclas = ctx.corpo.teclas.bind(ctx.corpo), quebrar = ctx.corpo.quebrar.bind(ctx.corpo), quebrados: string[] = [];
	Object.assign(ctx.corpo, {
		teclas: async (t: { frente?: boolean }) => {
			const la = { x: Math.floor(m.mira.x), y: 64, z: Math.floor(m.mira.z) };
			if (t.frente && Math.hypot(la.x + 0.5 - m.eu.x, la.z + 0.5 - m.eu.z) < 1.1 && [0, 1].every((y) => m.estado({ ...la, y: 64 + y }) === "air")) m.eu = { x: la.x + 0.5, y: 64, z: la.z + 0.5 };
			return teclas(t);
		},
		quebrar: async (p: { x: number; y: number; z: number }) => { quebrados.push(`${p.x},${p.y},${p.z}`); return quebrar(p); },
	});
	return { m, ctx, quebrados };
}

test("fechado pelos quatro lados numa obra dele: abre a parede do lado do destino, primeiro em cima, sai e a repõe", async () => {
	for (const grossa of [1, 2]) {
		const { m, ctx, quebrados } = poco({ grossa });
		assert.equal(await sairDoPoco(ctx, { x: 8, y: 64, z: 0 }), true);
		assert.deepEqual(quebrados.slice(0, 2), ["1,65,0", "1,64,0"]);
		assert.equal(Math.floor(m.eu.x), grossa + 1, ctx.diario.join("\n"));
		for (let x = 1; x <= grossa; x++) for (const y of [64, 65]) assert.equal(m.estado({ x, y, z: 0 }), "stone_bricks");
	}
});

test("não abre ao lado de lava ou água, nem porta ou vidro, nem obra de um dono; e quem tem por onde sair não quebra nada", async () => {
	const lava = poco({ grossa: 2, extra: { "2,66,0": "lava" } });
	assert.equal(await sairDoPoco(lava.ctx, { x: 8, y: 64, z: 0 }), true);
	assert.ok(!lava.quebrados.some((k) => k.startsWith("1,") || k.startsWith("2,")), lava.quebrados.join(" "));
	for (const caso of [{ dono: true }, { bloco: "glass" }, { extra: { "1,64,0": "air", "1,65,0": "air" } }]) {
		const c = poco(caso);
		assert.equal(await sairDoPoco(c.ctx, { x: 8, y: 64, z: 0 }), false, JSON.stringify(caso));
		assert.deepEqual(c.quebrados, []);
	}
});

test("a caminho de algum lugar, ele sai do poço sozinho", async () => {
	const { m, ctx } = poco(), ir = ctx.corpo.ir.bind(ctx.corpo);
	Object.assign(ctx.corpo, { ir: async (...a: Parameters<typeof ir>) => (Math.abs(m.eu.x) < 1 && Math.abs(m.eu.z) < 1 ? false : ir(...a)) });
	await irPara(ctx, { x: 8.5, y: 64, z: 0.5 }, { alcance: 1.5, prazo: 20 });
	assert.match(ctx.diario.join("\n"), /abro a parede/);
});
