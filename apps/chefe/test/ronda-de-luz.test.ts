import assert from "node:assert/strict";
import { test } from "node:test";
import { areaDaVila } from "@golem/construcao";
import { lerTarefa } from "../../golem/src/equipe.ts";
import { comTudo, type GolemDeMentira } from "./mentira.ts";

const MIN = 60_000;
const hora = (gs: readonly GolemDeMentira[], noite: boolean, falta = 8 * MIN) => { for (const g of gs) g.mais = { ...g.mais, hora: { noite, falta } }; };
/** Uma vila pronta e clara. */
async function clara() {
	const m = await comTudo(["G1", "G2"], () => true);
	hora(m.golems, false);
	const rondas = () => m.golems.flatMap((g) => g.historico.flatMap((t) => (t.tipo === "iluminar" && /^conferir/.test(t.texto) ? [{ g, t }] : [])));
	const luzes = () => m.golems.flatMap((g) => g.historico).filter((t) => t.tipo === "iluminar" && !/^conferir/.test(t.texto)).length;
	/** Passa o tempo, com cada um acabando o que recebe. */
	const viver = async (ms: number) => {
		for (const fim = m.relogio.agora + ms; m.relogio.agora < fim;) {
			await m.passar(m.outro, 15_000);
			for (const g of m.golems) if (g.atual) m.acabar(g);
		}
	};
	await viver(5 * MIN);
	assert.ok(luzes() > 0, "primeiro se clareia");
	const partes = new Set(m.golems.flatMap((g) => g.historico).flatMap((t) => (t.tipo === "iluminar" ? [t.luz.chave] : []))).size;
	return { m, rondas, luzes, viver, partes };
}

test("vila clara: cada pedaço é conferido uma vez por dia do jogo, de dia e um por vez, sem dizer que a vila está escura", async () => {
	const { m, rondas, luzes, viver, partes } = await clara();
	const antes = luzes(), ditos = m.ditos.length;
	assert.equal(rondas().length, 0, "acabou de ser clareada");
	hora(m.golems, true, 0);
	await viver(21 * MIN);
	assert.equal(rondas().length, 0, "de noite não");
	hora(m.golems, false);
	await viver(5 * MIN);
	assert.equal(rondas().length, partes, "cada pedaço, uma vez");
	for (const { t } of rondas()) assert.deepEqual(lerTarefa(structuredClone(t)), t, "a porta aceita");
	await viver(10 * MIN);
	assert.equal(rondas().length, partes, "e só no dia seguinte de novo");
	await viver(12 * MIN);
	assert.equal(rondas().length, 2 * partes);
	assert.equal(luzes(), antes, "a vila não voltou a ser dada por escura");
	assert.ok(!m.ditos.slice(ditos).some((d) => /iluminada|clareou/.test(d)), m.ditos.slice(ditos).join(" | "));
});

test("morte ou explosão dentro da vila: alguém confere aquele pedaço na hora, uma vez; no fundo da mina ou longe, não", async () => {
	for (const de of ["mortes", "explosoes"] as const) {
		const { m, rondas, viver } = await clara(), vila = m.memoria.guardado<any>("vila"), a = areaDaVila(vila, 16);
		const onde = { x: a.x + 20, y: vila.centro.y, z: a.z + 20 };
		const caso = (p: typeof onde) => { m.golems[0]!.mais = { ...m.golems[0]!.mais, [de]: [{ quando: m.relogio.agora, como: "perto de zumbi", onde: p }] }; };
		caso({ ...onde, y: 12 });
		await viver(2 * MIN);
		caso({ ...onde, x: a.x - 200 });
		await viver(2 * MIN);
		assert.equal(rondas().length, 0);
		caso(onde);
		await viver(2 * MIN);
		assert.equal(rondas().length, 1, de);
		const { area } = (rondas()[0]!.t as any).luz;
		assert.ok(onde.x >= area.x && onde.x < area.x + area.largura && onde.z >= area.z && onde.z < area.z + area.fundo, "no pedaço em que foi");
		await viver(4 * MIN);
		assert.equal(rondas().length, 1, "uma vez por acontecimento");
	}
});

test("a ronda que falha fica para o dia seguinte, sem mandar outro atrás", async () => {
	const { m, rondas, viver } = await clara();
	for (let i = 0; i < 200 && rondas().length === 0; i++) {
		await m.passar(m.outro, 15_000);
		for (const g of m.golems) if (g.atual?.tipo === "iluminar") g.acabar("não enxergo o lugar"); else if (g.atual) m.acabar(g);
	}
	const partes = rondas().length;
	assert.ok(partes >= 1);
	const chave = (rondas()[0]!.t as any).luz.chave;
	await viver(10 * MIN);
	assert.equal(rondas().filter(({ t }) => (t as any).luz.chave === chave).length, 1);
});
