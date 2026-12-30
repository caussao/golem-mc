/** O armazém fica de pé: o que se guardou no dormitório muda para lá, por ordem do chefe. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Vila } from "@golem/construcao";
import { lerTarefa, type TarefaDeEquipe } from "../../golem/src/equipe.ts";
import { comTudo } from "./mentira.ts";

const MIN = 60_000;
type Arrumar = Extract<TarefaDeEquipe, { tipo: "arrumar" }>;
const eArmazem = (l: Vila["lotes"][number]) => l.pedido?.modelo === "armazem";
const mudancas = (m: Awaited<ReturnType<typeof comTudo>>) => m.golems.flatMap((g) => g.historico.filter((t): t is Arrumar => t.tipo === "arrumar" && /para o armazém/.test(t.texto)));

/** Vila com o armazém de pé e quase tudo por fazer. */
async function comArmazem(prontos: (l: any) => boolean = () => false) {
	const m = await comTudo(["G1", "G2", "G3"], (l) => eArmazem(l) || prontos(l));
	for (const g of m.golems) g.arruma = true;
	const estado = m.memoria.guardado<any>("chefe");
	m.memoria.guardar("chefe", { ...estado, arrumou: m.relogio.agora });
	return m;
}

test("armazém pronto: um só leva as coisas do dormitório, uma vez, e o chefe diz com clareza", async () => {
	for (const tudo of [false, true]) {
		const m = await comArmazem(() => tudo), c = m.novo();
		await m.passar(c);
		assert.equal(mudancas(m).length, 1, m.golems.map((g) => g.atual?.texto).join("; "));
		const [t] = mudancas(m), la = t!.baus.filter((b) => b.armazem);
		assert.equal(t!.texto, "levar as coisas do dormitório para o armazém");
		assert.ok(la.length === 14 && t!.baus.indexOf(la[0]!) === 0 && la.every((b) => b.outra && b.frente), "os duplos do armazém vêm primeiro, cada um uma vez");
		assert.ok(t!.baus.length > 14, "e os do dormitório vão na lista, para ele os esvaziar");
		// Nem a outra metade nem a marca se perdem na porta.
		assert.deepEqual((lerTarefa(JSON.parse(JSON.stringify(t))) as Arrumar).baus, t!.baus);
		await m.passar(c);
		m.golems.find((g) => g.atual === t)!.acabar();
		for (let i = 0; i < 60; i++) {
			await m.passar(c, MIN);
			for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar();
		}
		assert.equal(mudancas(m).length, 1, "feita, não se repete");
		// Religado, ele se lembra.
		const outro = m.novo();
		for (let i = 0; i < 5; i++) await m.passar(outro, MIN);
		assert.equal(mudancas(m).length, 1);
	}
});

test("mudança que falha: outro tenta mais tarde, e na terceira ele desiste", async () => {
	const m = await comArmazem(), c = m.novo();
	const quando: number[] = [];
	for (let i = 0; i < 240; i++) {
		await m.passar(c, MIN);
		for (const g of m.golems) {
			if (g.atual?.tipo === "arrumar" && /para o armazém/.test(g.atual.texto)) { quando.push(m.relogio.agora); g.acabar("o baú não abriu"); }
			else if (g.atual && g.atual.tipo !== "erguer") g.acabar();
		}
	}
	assert.equal(quando.length, 3);
	assert.ok(quando.every((q, i) => i === 0 || q - quando[i - 1]! >= 10 * MIN), quando.join());
});

test("sem armazém, de noite ou sem nada guardado, ninguém começa a mudança", async () => {
	const casos: Record<string, (m: Awaited<ReturnType<typeof comArmazem>>) => void> = {
		"sem armazém": (m) => { const v = m.memoria.guardado<any>("vila"); v.lotes.find(eArmazem).estado = "livre"; m.memoria.guardar("vila", v); },
		"de noite": (m) => { for (const g of m.golems) g.mais = { hora: { noite: true, falta: 5 * MIN } } as never; },
		"nada guardado": (m) => { for (const g of m.golems) g.estoque = {}; },
	};
	for (const [nome, mexer] of Object.entries(casos)) {
		const m = await comArmazem();
		mexer(m);
		const c = m.novo();
		await m.passar(c);
		await m.passar(c);
		assert.equal(mudancas(m).length, 0, nome);
	}
});

test("falta cama: quem fica livre vai primeiro atrás de lã, e a mudança só sobra para outro", async () => {
	const m = await comArmazem();
	delete m.bau.white_bed;
	for (const g of m.golems) { const { cama: _, ...tem } = g.tem!; g.tem = tem; }
	for (const g of m.golems.slice(1)) g.ligado = false;
	const c = m.novo();
	for (let i = 0; i < 3; i++) await m.passar(c);
	const [so] = m.golems;
	assert.ok(so!.atual?.tipo === "juntar" && so!.atual.item === "white_bed", so!.atual?.texto);
	for (const g of m.golems.slice(1)) g.ligado = true;
	for (let i = 0; i < 3; i++) await m.passar(c);
	assert.ok(mudancas(m).length <= 1 && !so!.historico.some((t) => t.tipo === "arrumar"));
});
