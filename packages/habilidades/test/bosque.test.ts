import assert from "node:assert/strict";
import { test } from "node:test";
import { projetoDoCampo } from "@golem/construcao";
import { type Campo, cercado, cercaDe, chave, cuidarDoBosque, mais, pesDoBosque } from "../src/index.ts";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

async function fazerBosque() {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, projetoDoCampo({ campo: "bosque", tamanho: "media", madeira: "birch" }));
	assert.equal(r, "pronto", ctx.diario.join("\n"));
	const campo = obra as Campo;
	const pedidos: string[] = [];
	const cuidar = async (comecar: boolean) => {
		for (let i = 0; i < 6; i++) {
			const fim = await cuidarDoBosque(ctx, campo, { salvar: () => {}, avancar: async (ps) => {
				for (const p of ps) if (p.tipo === "ter" && (m.itens.get(p.item) ?? 0) < p.quantidade) {
					pedidos.push(`${p.quantidade} ${p.item}`);
					m.dar([[p.item, p.quantidade - (m.itens.get(p.item) ?? 0)]]);
					return "andou";
				}
				return "pronto";
			} }, comecar);
			if (fim === "pronto") return;
		}
		assert.fail(ctx.diario.join("\n"));
	};
	return { m, campo, ctx, cuidar, pedidos };
}

test("cerca, põe luz e planta uma muda em cada lugar, da madeira da cerca", async () => {
	const { m, campo, cuidar, pedidos } = await fazerBosque();
	await cuidar(true);
	const pes = pesDoBosque(campo);
	assert.equal(pes.length, 9);
	for (const p of pes) assert.equal(m.estado(p), "birch_sapling");
	assert.deepEqual(pedidos, ["9 birch_sapling"]);
	assert.equal(cercado(cercaDe(campo), m.eu), false, "saiu");
	assert.ok(campo.proxima! > Date.now());
});

test("corta só a árvore que cresceu, inteira, e replanta no lugar dela", async () => {
	const { m, campo, cuidar } = await fazerBosque();
	await cuidar(true);
	const [a, b, c] = pesDoBosque(campo) as [ReturnType<typeof mais>, ReturnType<typeof mais>, ReturnType<typeof mais>];
	for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(a, 0, y, 0)), "birch_log[axis=y]");
	m.dar([["birch_sapling", 1]]);
	await cuidar(false);
	assert.equal(m.itens.get("birch_log"), 5);
	assert.equal(m.estado(a), "birch_sapling");
	assert.equal(m.estado(b), "birch_sapling");
	assert.equal(m.estado(c), "birch_sapling");
});
