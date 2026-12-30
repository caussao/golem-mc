import assert from "node:assert/strict";
import { test } from "node:test";
import { simular } from "../../../ferramentas/simular-chefe.ts";

/** Folgas largas: isto pega um chefe que desanda, não um que piorou um pouco. */
for (const [golems, casas] of [[2, 4], [4, 10]] as const) test(`horas de ${golems} Golems numa vila de ${casas} casas, com quedas, mortes e reinícios do chefe`, async () => {
	const r = await simular({ golems, casas, semente: 3, horas: golems < 4 ? 4 : 3 });
	const diz = JSON.stringify(r, null, 1);
	assert.equal(r.doisNoMesmo, 0, diz);
	assert.equal(r.viagensCurtas, 0, diz);
	assert.ok(r.reinicios > 0 && r.quedas > 0, diz);
	// O armazém vem depois do dormitório e das duas primeiras casas.
	assert.ok((r.armazem ?? Infinity) < (golems < 4 ? 200 : 160) && (r.luz ?? Infinity) < 150, diz);
	assert.ok(r.maiorEsperaDoCampo < 45, diz);
	assert.ok(r.paradoNaObra < 15, diz);
	assert.ok(r.vaiEVem < 8, diz);
	assert.ok(r.falasPor10 < 7 && r.silencio < 20, diz);
	assert.ok(r.semArmadura < 40 && r.semCama < 40, diz);
});
