import assert from "node:assert/strict";
import { test } from "node:test";
import { type Lote, materiais } from "@golem/construcao";
import type { OndeHa } from "@golem/planejador";
import { farmsProntas, juntarLugares, materiasQueFaltam, outraMadeira, planoDeFontes, soLonge, trazerJunto, viagemDeMateria } from "../src/origens.ts";
import { comVila } from "./mentira.ts";

const obra = (id: number, itens: [string, number][], mais: object = {}) => ({ id, tipo: "casa", nome: `casa ${id}`, estado: "livre", projeto: { blocos: itens.flatMap(([estado, n]) => Array.from({ length: n }, (_, x) => ({ x, y: 0, z: 0, estado }))) }, ...mais }) as unknown as Lote;
const lugar = (item: string, chave: string, longe: number): OndeHa => ({ item, chave, x: longe, z: 0, longe });

test("a areia de todas as casas vira uma viagem só, descontado o vidro que já há", () => {
	const casas = [obra(1, [["glass_pane", 16], ["white_bed[facing=north,part=foot]", 1]]), obra(2, [["glass", 20]]), obra(3, [["glass_pane", 16]])];
	assert.deepEqual(materiasQueFaltam(casas, {}), { sand: 32, white_wool: 3 });
	assert.deepEqual(materiasQueFaltam(casas, { glass_pane: 32, sand: 5, white_bed: 1 }), { sand: 15 });
	assert.deepEqual(materiasQueFaltam(casas, {}, (l) => (l.id === 2 ? 0 : 1)), { sand: 12, white_wool: 3 }, "do que já subiu não falta nada");
	assert.deepEqual(viagemDeMateria({ sand: 32, white_wool: 60 }), { item: "sand", quantidade: 32 }, "a lã é de quem busca cama");
	assert.equal(viagemDeMateria({ sand: 6 }), undefined);
});

test("só quem vai longe leva a lista do que mais trazer", () => {
	const falta = { clay_ball: 9, white_wool: 24 };
	assert.deepEqual(trazerJunto("sand", false, falta), { tambem: [{ item: "clay_ball", quantidade: 9 }] });
	assert.deepEqual(trazerJunto("oak_log", false, falta), {});
	assert.deepEqual(trazerJunto("oak_log", true, falta), { tambem: [{ item: "white_wool", quantidade: 24 }] });
});

test("o plano diz de onde vem cada coisa; outra madeira perto ganha de atravessar o mundo", () => {
	const lugares = juntarLugares([[lugar("sand", "desert", 900)], undefined, [lugar("sand", "river", 120), lugar("oak_log", "forest", 700), lugar("spruce_log", "spruce_log", 60)]]);
	assert.equal(lugares.find((l) => l.item === "sand")?.chave, "river", "de dois que contam, o mais perto");
	const sabe = { baus: { oak_log: 5 }, farms: farmsProntas([obra(1, [], { tipo: "cercado", estado: "pronto", pedido: { campo: "cercado", bicho: "sheep" } }), obra(2, [], { tipo: "bosque" })]), lugares };
	assert.deepEqual(sabe.farms, ["sheep"], "o bosque ainda não está de pé");
	assert.deepEqual(planoDeFontes({ sand: 40, white_wool: 12, clay_ball: 6, oak_log: 300 }, sabe), [
		"faltam 300 oak_log: não há por perto; serve spruce_log", "faltam 40 sand: river a 120 blocos", "faltam 12 white_wool: as ovelhas da vila dão", "faltam 6 clay_ball: viagem: ninguém conhece river, swamp, mangrove_swamp",
	]);
	assert.equal(outraMadeira("oak_log", sabe), "spruce");
	assert.equal(outraMadeira("oak_log", { ...sabe, farms: ["bosque"] }), undefined, "o bosque dá");
	assert.equal(soLonge("oak_log", lugares), true);
	assert.equal(soLonge("sand", lugares), false);
	assert.equal(soLonge("clay_ball", lugares), false, "ninguém sabe: primeiro se procura perto");
});

test("com um já na madeira, outro vai uma vez pela areia da vila toda; e a IA vê de onde vem cada coisa", async () => {
	const m = await comVila(["G1", "G2", "G3", "G4", "G5", "G6"], "faz uma vila com 8 casas");
	const vidro = m.chefe.vila!.lotes.flatMap((l) => [...materiais(l.projeto?.blocos ?? [])]).filter(([i]) => /^glass/.test(i)).reduce((s, [, n]) => s + n, 0);
	assert.ok(vidro > 30, `a vila do teste gasta vidro: ${vidro}`);
	const { origem: o, projeto: p } = m.chefe.vila!.lotes.find((l) => l.dormitorio)!;
	for (const x of m.golems) x.tem = { camaNaMao: false, semFerro: [], cama: { x: o!.x + (p!.tamanho.x >> 1), y: o!.y + 1, z: o!.z + (p!.tamanho.z >> 1) } };
	// As primeiras obras saíram antes de alguém ter cama: daqui em diante metade ergue e metade busca.
	for (const g of m.golems) g.acabar();
	await m.passar(m.chefe);
	let vezes = 0, juntos = 0;
	const diz: string[] = [];
	for (let i = 0; i < 40; i++) {
		diz.push(m.golems.map((g) => g.atual?.texto ?? "nada").join(" / "));
		const naAreia = m.golems.filter((g) => g.atual?.tipo === "juntar" && g.atual.item === "sand");
		juntos = Math.max(juntos, naAreia.length);
		for (const g of m.golems) {
			if (g.atual?.tipo === "juntar") for (const x of m.golems) x.estoque = { ...x.estoque, [g.atual.item]: (x.estoque[g.atual.item] ?? 0) + g.atual.quantidade };
			if (naAreia.includes(g)) { vezes++; assert.ok((g.atual as { quantidade: number }).quantidade >= 12); }
			if (g.atual && g.atual.tipo !== "erguer") g.acabar();
		}
		await m.passar(m.chefe);
	}
	assert.equal(juntos, 1, `um só por vez\n${diz.join("\n")}`);
	assert.ok(vezes >= 1 && vezes <= 2, `foi ${vezes} vezes`);
});
