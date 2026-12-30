import assert from "node:assert/strict";
import { test } from "node:test";
import { deFrente, type Lote, seAtrapalham } from "@golem/construcao";
import { comTudo } from "./mentira.ts";

test("o trecho de rua com as casas dos dois lados prontas vai antes da próxima casa; o que ainda tem casa por fazer espera", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l: Lote) => l.nome === "armazém" || (deFrente(l) && l.id !== 6));
	await m.outro.passo();
	const lotes = m.memoria.guardado<{ lotes: Lote[] }>("vila")!.lotes, falta = lotes.find((l) => l.id === 6)!;
	assert.equal(falta.estado === "pronto", false);
	const feitas = m.golems.flatMap((g) => (g.atual?.tipo === "erguer" ? [g.atual.texto] : []));
	const vias = lotes.filter((l) => l.tipo === "rua" || l.tipo === "praca"), coladas = vias.filter((l) => seAtrapalham(l, falta));
	assert.ok(coladas.length > 0 && coladas.length < vias.length);
	const [primeira] = feitas;
	assert.ok(vias.some((l) => !coladas.includes(l) && primeira!.includes(l.nome)), feitas.join(" | "));
	assert.ok(!feitas.some((f) => coladas.some((l) => f === l.nome)), feitas.join(" | "));
});
