import assert from "node:assert/strict";
import { test } from "node:test";
import { irPara } from "../src/mover.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("travado num colega à porta: espera a vez em vez de dar o caminho por perdido; sem colega, desiste como antes", async () => {
	for (const comColega of [true, false]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), ir = ctx.corpo.ir.bind(ctx.corpo);
		let livre = false, esperas = 0;
		const respirar = ctx.respirar.bind(ctx);
		Object.assign(ctx, { respirar: async (ms = 0) => { if (ms >= 300 && ++esperas >= 3) livre = true; return respirar(0); } });
		Object.assign(ctx.corpo, {
			ir: async (...a: Parameters<typeof ir>) => (comColega && livre ? ir(...a) : false),
			entidades: async (_: number, especies: readonly string[] = []) => (comColega && especies.includes("player") ? [{ uuid: "b", tipo: "player", especie: "player", distancia: 1, x: 1.4, y: 64, z: 0.5 }] : []),
		});
		const foi = await irPara(ctx, { x: 8.5, y: 64, z: 0.5 }, { alcance: 1, prazo: comColega ? 30 : 2, cavar: false }).then(() => true, () => false);
		assert.equal(foi, comColega, ctx.diario.join("\n"));
		assert.equal(ctx.diario.filter((l) => /há um colega no caminho/.test(l)).length, comColega ? 1 : 0);
	}
});
