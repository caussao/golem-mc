import assert from "node:assert/strict";
import { test } from "node:test";
import { paraOuvir } from "../src/voz.ts";

test("em voz alta, coordenada e endereço viram palavras e texto longo é cortado", () => {
	assert.equal(paraOuvir("Ana, achei ferro em (12 -64 300)."), "Ana, achei ferro em um lugar marcado.");
	assert.equal(paraOuvir("veja http://127.0.0.1:1234/#abc"), "veja um endereço");
	const longa = paraOuvir(`Na fila: ${"pegar 6 ferros, ".repeat(40)}`);
	assert.ok(longa.length < 270 && longa.endsWith("e mais, na tela."));
});
