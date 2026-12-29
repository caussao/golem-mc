import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { Memoria } from "@golem/memoria";
import type { Jogo } from "@golem/planejador";
import { anotar, contarODia, novosMarcos } from "../src/diario.ts";
import { lerOrdem } from "../src/ordens.ts";
import { comGerente, donos } from "./mundo.ts";

const jogo = { conhece: () => false } as unknown as Jogo;
const ana = donos[0]!;

test("conta o que fez, sem repetir, e só das últimas horas", () => {
	const m = new Memoria(":memory:");
	const agora = 100 * 3_600_000;
	assert.match(contarODia(m, agora), /ainda não fiz nada/);
	anotar(m, "obra", "torre", agora - 30 * 3_600_000);
	anotar(m, "obra", "plantação", agora - 3 * 3_600_000);
	for (let i = 0; i < 3; i++) anotar(m, "pedido", "pega 6 ferros (Ana)", agora - 3_600_000);
	anotar(m, "morte", "perto de zumbi", agora - 60_000);
	assert.equal(contarODia(m, agora), "nas últimas 3 horas: Construí: plantação. Atendi: pega 6 ferros (Ana). Morri uma vez (perto de zumbi).");
	assert.deepEqual(novosMarcos(m, ["iron_pickaxe", "dirt", "white_bed"]), ["iron_pickaxe", "white_bed"]);
	assert.deepEqual(novosMarcos(m, ["iron_pickaxe", "shield"]), ["shield"]);
	m.fechar();
});

test("frases do diário e das áreas protegidas", () => {
	for (const f of ["diário", "o que você fez hoje?", "o que vc fez enquanto eu dormia", "como foi seu dia?", "conta o que você fez", "novidades?", "me conta como foi o seu dia"]) {
		assert.deepEqual(lerOrdem(f, jogo), [{ tipo: "diario" }], f);
	}
	assert.deepEqual(lerOrdem("o que você tá fazendo?", jogo), [{ tipo: "status" }]);
	assert.deepEqual(lerOrdem("protege aqui", jogo), [{ tipo: "proteger" }]);
	assert.deepEqual(lerOrdem("proteja essa área em 30 blocos", jogo), [{ tipo: "proteger", raio: 30 }]);
	assert.deepEqual(lerOrdem("protege a minha casa", jogo) ?? "IA", "IA");
	assert.deepEqual(lerOrdem("desprotege aqui", jogo), [{ tipo: "desproteger" }]);
	assert.equal(lerOrdem("protege aqui em 900 blocos", jogo), undefined);
});

test("protege onde está quem falou, e desprotege", async () => {
	await comGerente("ajudante", 0, async (mundo, g, memoria) => {
		mundo.trocar.entidades = () => [{ uuid: ana.uuid, tipo: "player", nome: "Ana", x: 40, y: 70, z: -8, distancia: 40 }];
		assert.match(await g.pedir(ana, "protege aqui"), /não mexo em nada a até 16 blocos de \(40 70 -8\)/);
		const [c] = memoria.guardado<{ dono: string; min: { x: number } }[]>("protegidas")!;
		assert.deepEqual([c!.dono, c!.min.x], ["Ana", 24]);
		assert.match(await g.pedir(ana, "desprotege aqui"), /liberada/);
		assert.match(await g.pedir(ana, "desprotege aqui"), /não há área/);
	});
});

test("parado com algo a fazer, a vigia o tira do lugar; no modo ajudante sem pedidos, não", async (t) => {
	for (const modo of ["autonomo", "ajudante"] as const) {
		const diario: string[] = [];
		let salto = 0;
		const real = Date.now;
		t.mock.method(Date, "now", () => real() + salto);
		await comGerente(modo, 0, async (mundo) => {
			// Uma busca que nunca acaba.
			mundo.trocar.varrer = () => new Promise((ok) => setTimeout(() => ok({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }), 40));
			for (let i = 0; i < 6; i++) {
				salto += 30_000;
				await dormir(250);
			}
		}, { registrar: (l) => diario.push(l) });
		t.mock.restoreAll();
		assert.equal(diario.some((l) => l.startsWith("parado há")), modo === "autonomo", `${modo}\n${diario.join("\n")}`);
	}
});
