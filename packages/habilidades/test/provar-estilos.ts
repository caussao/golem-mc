import assert from "node:assert/strict";
import { test } from "node:test";
import { acabar, completar, ESTILOS, gerar, MODELOS, type PedidoDeObra, plantaDoEstilo, type Tamanho, TODO_LUXO } from "@golem/construcao";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Cada estilo deste tamanho, erguido bloco a bloco em terreno torto. */
export function provarEstilos(tamanho: Tamanho): void {
	const casas: (readonly [string, PedidoDeObra])[] = [
		...ESTILOS.filter((e) => e !== "rustico").map((estilo) => [`${estilo} ${tamanho}`, { estilo, tamanho }] as const),
		...MODELOS.filter((modelo) => completar({ modelo }).tamanho === tamanho).map((modelo) => [`rústico, ${modelo}`, { modelo }] as const),
	];
	for (const [nome, pedido] of casas) test(`${nome}: todos os blocos no lugar, sem andaime e sem ficar preso`, async () => {
		const m = new MundoFalso({ x: 0.5, y: 65, z: 0.5 }, (x, z) => 63 + Math.round(Math.sin(x / 7) * 0.9 + Math.cos(z / 8) * 0.8));
		const { r, obra, ctx } = await erguer(m, acabar(gerar(plantaDoEstilo(completar(pedido, "oak"), ["oak", "spruce"])), TODO_LUXO), 300);
		const resumo = `${ctx.diario.slice(-6).join("\n")}\n${m.recusas.slice(0, 6).join("\n")}\n${obra.certos}/${obra.total}`;
		assert.equal(r, "pronto", resumo);
		assert.equal(obra.certos, obra.total, resumo);
		assert.equal(m.soltou, 0, resumo);
	});
}
