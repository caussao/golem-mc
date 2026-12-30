import assert from "node:assert/strict";
import { test } from "node:test";
import { areaDaVila, type ColunaDoRelevo } from "@golem/construcao";
import { ana, comTudo, montar } from "./mentira.ts";

/** Pede dez casas em terrenos todos assim, contados do meio. Devolve o plano e quantos se olharam. */
async function planejado(mudar: (c: ColunaDoRelevo, x: number, z: number) => void) {
	const m = montar(["G1"]);
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 10 casas");
	for (let i = 0; i < 40 && m.chefe.fase === "olhando"; i++) {
		await m.passar(m.chefe);
		const t = [...m.golems[0]!.tarefas.values()].find((x) => x.entrega.estado === "fazendo");
		if (t?.tarefa.tipo !== "olhar") continue;
		m.golems[0]!.acabar();
		const { largura, colunas } = t.entrega.relevo!, meio = (largura - 1) / 2;
		for (const [k, c] of colunas.entries()) mudar(c, k % largura - meio, Math.floor(k / largura) - meio);
	}
	assert.equal(m.chefe.fase, "erguendo");
	return { vila: m.memoria.guardado<any>("vila"), relevo: m.memoria.guardado<any>("relevo"), olhou: m.golems[0]!.historico.filter((t) => t.tipo === "olhar").length };
}
const ilha = (c: ColunaDoRelevo, x: number, z: number) => { if (Math.max(Math.abs(x), Math.abs(z)) > 48) c.ruim = c.agua = true; };
const casas = (vila: any) => vila.lotes.filter((l: any) => l.tipo === "casa" && !l.dormitorio && l.pedido?.modelo !== "armazem");

test("onde a rua reta não basta, a vila sai em cruz e ninguém procura outro terreno", async () => {
	const { vila, olhou } = await planejado(ilha);
	assert.equal(olhou, 1);
	assert.ok(vila.travessa);
	assert.equal(casas(vila).length, 10);
});

test("as dez só caberiam subindo a encosta: ficam oito no plano, sem olhar outro terreno", async () => {
	// Um vale entre duas águas: de um lado a ladeira sobe, do outro desce.
	const { vila, olhou } = await planejado((c, x, z) => {
		if (Math.abs(x) > 46) c.ruim = c.agua = true;
		c.y += Math.sign(z) * Math.max(0, Math.floor((Math.abs(z) - 22) * 0.4));
	});
	const ys = casas(vila).map((l: any) => l.y);
	assert.deepEqual([olhou, ys.length], [1, 8]);
	assert.ok(Math.max(...ys) - Math.min(...ys) <= 20, ys.join());
});

test("a vila em cruz se clareia em pedaços que se enxergam, nos dois sentidos", async () => {
	const { vila, relevo } = await planejado(ilha), m = await comTudo(["G1", "G2", "G3"], () => true);
	for (const l of vila.lotes) l.estado = "pronto";
	m.memoria.guardar("vila", vila);
	m.memoria.guardar("relevo", relevo);
	const luzes = new Map<string, { x: number; z: number; largura: number; fundo: number }>(), chefe = m.novo();
	for (let i = 0; i < 60; i++) {
		await m.passar(chefe);
		for (const g of m.golems) if (g.atual) { if (g.atual.tipo === "iluminar") luzes.set(g.atual.luz.chave, g.atual.luz.area); g.acabar(); }
	}
	const a = areaDaVila(vila, 16), pedacos = [...luzes.values()];
	assert.ok(a.largura > 96 && a.fundo > 96, `é larga nos dois sentidos: ${a.largura}×${a.fundo}`);
	assert.ok(pedacos.every((p) => p.largura <= 96 && p.fundo <= 96), JSON.stringify(pedacos));
	assert.equal(pedacos.reduce((s, p) => s + p.largura * p.fundo, 0), a.largura * a.fundo, "cobrem a vila toda, sem repetir");
});
