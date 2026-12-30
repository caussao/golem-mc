import assert from "node:assert/strict";
import { test } from "node:test";
import { biomasDe, CERTEZAS, cargaDaViagem, deOnde, materiaDe, type OndeHa } from "../src/index.ts";

const ha = (item: string, chave: string, longe: number): OndeHa => ({ item, chave, x: longe, z: 0, longe });
const nada = { baus: {}, farms: [], lugares: [] };

test("de onde vem: da resposta mais barata para a mais cara", () => {
	const lugares = [ha("oak_log", "oak_log", 80), ha("oak_log", "forest", 900)];
	assert.deepEqual(deOnde("oak_log", { baus: { oak_log: 64 }, farms: ["bosque"], lugares, precisa: 32 }), { como: "baus" });
	assert.deepEqual(deOnde("oak_log", { baus: { oak_log: 3 }, farms: ["bosque"], lugares, precisa: 32 }), { como: "farm", farm: "bosque" });
	assert.deepEqual(deOnde("oak_log", { baus: {}, farms: [], lugares }), { como: "perto", onde: lugares[0] });
	assert.deepEqual(deOnde("oak_log", { ...nada, lugares: [lugares[1]!, ha("spruce_log", "taiga", 120)] }), { como: "trocar", por: "spruce_log" }, "outra madeira aqui perto ganha da mesma a novecentos blocos");
	assert.deepEqual(deOnde("oak_log", { ...nada, lugares: [lugares[1]!] }), { como: "viagem", biomas: biomasDe("oak_log"), onde: lugares[1] });
	assert.equal(deOnde("white_wool", { ...nada, farms: ["cow"] }).como, "viagem", "vaca não dá lã");
	assert.deepEqual(deOnde("white_wool", { ...nada, farms: ["cow", "sheep"] }), { como: "farm", farm: "sheep" });
	assert.equal(deOnde("white_wool", { ...nada, baus: { string: 12 }, precisa: 3 }).como, "fabricar");
});

test("areia se procura em rio, praia ou deserto; minério, em qualquer lugar", () => {
	for (const b of ["river", "beach", "desert"]) assert.ok(biomasDe("sand").includes(b));
	assert.ok(biomasDe("clay_ball").includes("river"), "vale o bloco de onde o item sai");
	assert.ok(biomasDe("white_wool").includes("plains"));
	assert.deepEqual(biomasDe("raw_iron"), []);
	for (const bicho of ["sheep", "cow", "pig", "chicken"]) {
		assert.ok(!biomasDe(bicho).includes("snowy_plains"), `${bicho} não nasce na planície nevada`);
		assert.ok(!biomasDe(bicho).includes("meadow") && biomasDe(bicho).includes("birch_forest"));
	}
	assert.deepEqual(Object.keys(CERTEZAS).filter((b) => b !== "sheep" && "meadow" in CERTEZAS[b]!), ["oak_log"], "no prado, dos bichos, só a ovelha, e pouca");
	assert.ok(!biomasDe("oak_log").includes("plains"), "uma árvore solta não é mata");
	assert.deepEqual(biomasDe("bell"), [], "vila não é bioma");
	assert.deepEqual(materiaDe("glass_pane"), ["sand", 0.375]);
	assert.deepEqual(materiaDe("red_bed"), ["white_wool", 3]);
});

test("quem viaja traz o que aquele bioma dá e a vila vai gastar, e só isso", () => {
	assert.deepEqual(cargaDaViagem("sand", { sand: 40, clay_ball: 9.2, white_wool: 12, raw_iron: 30 }), [{ item: "clay_ball", quantidade: 10 }]);
	assert.deepEqual(cargaDaViagem("acacia_log", { white_wool: 200 }), [{ item: "white_wool", quantidade: 64 }], "na savana pastam ovelhas");
	assert.deepEqual(cargaDaViagem("raw_iron", { sand: 40 }), []);
});
