import assert from "node:assert/strict";
import { test } from "node:test";
import { estoqueDaEquipe } from "../src/preparo.ts";

test("de cada baú vale a visita mais nova: a cama que já saiu não conta, e o que outro acabou de pôr conta", () => {
	const velho = { onde: "0,64,0", visto: 10, itens: { black_bed: 1, bread: 3 } };
	const a = { estoque: {}, baus: [{ onde: "0,64,0", visto: 20, itens: { bread: 3 } }, { onde: "1,64,0", visto: 5, itens: { oak_log: 2 } }] };
	const b = { estoque: {}, baus: [velho, { onde: "1,64,0", visto: 21, itens: { oak_log: 20 } }, { onde: "9,64,0", visto: 4, itens: { cobblestone: 7 } }] };
	const c = { estoque: {}, baus: [{ onde: "9,64,0", visto: 30, itens: {} }] };
	assert.deepEqual(estoqueDaEquipe([a, b, c]), { bread: 3, oak_log: 20 });
});
test("Golem que ainda manda só a soma: fica a maior", () => {
	assert.deepEqual(estoqueDaEquipe([{ estoque: { bread: 2 } }, { estoque: { bread: 5, coal: 1 } }]), { bread: 5, coal: 1 });
});
