import assert from "node:assert/strict";
import { test } from "node:test";
import { completar, ESTILOS, gerar, plantaDoEstilo, type Tamanho } from "@golem/construcao";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Cada estilo deste tamanho, erguido bloco a bloco em terreno torto. */
export function provarEstilos(tamanho: Tamanho): void {
	for (const estilo of ESTILOS) test(`${estilo} ${tamanho}: todos os blocos no lugar, sem andaime e sem ficar preso`, async () => {
		const m = new MundoFalso({ x: 0.5, y: 65, z: 0.5 }, (x, z) => 63 + Math.round(Math.sin(x / 7) * 0.9 + Math.cos(z / 8) * 0.8));
		const { r, obra, ctx } = await erguer(m, gerar(plantaDoEstilo(completar({ estilo, tamanho }, "oak"))), 300);
		const resumo = `${ctx.diario.slice(-6).join("\n")}\n${m.recusas.slice(0, 6).join("\n")}\n${obra.certos}/${obra.total}`;
		assert.equal(r, "pronto", resumo);
		assert.equal(obra.certos, obra.total, resumo);
		assert.equal(m.soltou, 0, resumo);
	});
}
