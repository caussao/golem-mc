import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { comGerente, donos } from "./mundo.ts";

const ana = donos[0]!;

test("onde a morte pode custar o inventário, cava antes; se já viu que não custa, usa o /kill", async (t) => {
	for (const perde of [undefined, false]) {
		const diario: string[] = [];
		let salto = 0;
		const real = Date.now;
		t.mock.method(Date, "now", () => real() + salto);
		await comGerente("autonomo", 0, async (m, g) => {
			if (perde !== undefined) g.ctx.memoria.guardar("perde-tudo-ao-morrer", perde);
			m.trocar.varrer = () => new Promise((ok) => setTimeout(() => ok({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }), 40));
			for (let i = 0; i < 240 && !diario.some((l) => l.startsWith("sem outra saída")); i++) {
				salto += 6_000;
				await dormir(250);
			}
		}, { registrar: (l) => void diario.push(l), comandos: { kill: true, tp: true, incerto: true } });
		t.mock.restoreAll();
		assert.equal(diario.find((l) => l.startsWith("sem outra saída")), perde === false ? "sem outra saída: /kill" : "sem outra saída: cavando uma escada para cima");
	}
});

test("longe de casa volta com /kill, mas só onde a morte não custa os itens e com a cama lá", async () => {
	const casos = [
		{ perde: false, cama: 500, usa: true }, { perde: undefined, cama: 500, usa: false }, { perde: true, cama: 500, usa: false },
		{ perde: false, cama: 60, usa: false }, { perde: false, cama: undefined, usa: false },
	];
	await Promise.all(casos.map(async ({ perde, cama, usa }) => {
		const mundo = await comGerente("ajudante", 0, async (m, g) => {
			if (perde !== undefined) g.ctx.memoria.guardar("perde-tudo-ao-morrer", perde);
			if (cama !== undefined) g.ctx.memoria.guardar("cama", { x: cama, y: 64, z: 0 });
			g.ctx.memoria.guardar("base", { x: cama ?? 500, y: 64, z: 1, dimensao: "overworld" });
			await g.pedir(ana, "volta pra base");
			for (let i = 0; i < 20 && !m.ditos.includes("/kill"); i++) await dormir(100);
		}, { comandos: { kill: true, tp: true, incerto: true } });
		assert.equal(mundo.ditos.includes("/kill"), usa, JSON.stringify({ perde, cama }));
	}));
});

test("quem assume fica com o corpo só para si; ao devolver, ou sumir, ele volta ao que fazia", async () => {
	await comGerente("ajudante", 0, async (m, g) => {
		await g.pedir(donos[0]!, "me segue");
		await dormir(300);
		await g.assumir(true);
		assert.equal((await g.retrato()).assumido, true);
		assert.equal((await g.equipe.retrato()).livre, false);
		m.fixos.entidades = [{ uuid: "z", tipo: "zombie", especie: "hostile", distancia: 2, x: 2, y: 64, z: 0.5, vida: 20 }];
		m.acoes.length = 0;
		await dormir(1_200);
		assert.deepEqual(m.acoes, [], "nem os reflexos mexem no corpo");
		m.fixos.entidades = [];
		await g.assumir(false);
		await dormir(600);
		assert.equal((await g.retrato()).assumido, undefined);
		assert.match(g.atividade, /^seguindo/);
	});
});

test("para com isso e faz outra coisa: a nova passa na frente e ele não fica parado", async () => {
	await comGerente("ajudante", 0, async (_m, g) => {
		await g.pedir(ana, "vai dormir");
		await g.pedir(ana, "para e guarda tudo no baú");
		const r = await g.retrato();
		assert.equal(r.pausado, false);
		assert.match(r.fila[0]?.texto ?? "", /guardar/);
		await g.pedir(ana, "para");
		assert.equal((await g.retrato()).pausado, true);
	});
});
