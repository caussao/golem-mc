import assert from "node:assert/strict";
import { test } from "node:test";
import { gerar, validar } from "../src/index.ts";
import { envelhecer, EXEMPLOS_RUSTICOS } from "../src/rustico.ts";

for (const [nome, fazer] of Object.entries(EXEMPLOS_RUSTICOS)) {
	test(`o exemplo rústico "${nome}" pode ser erguido e habitado, e sai sempre igual`, () => {
		const projeto = envelhecer(gerar(fazer()));
		assert.deepEqual(validar(projeto), []);
		assert.deepEqual(envelhecer(gerar(fazer())), projeto);
	});
}
