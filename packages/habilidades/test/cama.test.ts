import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Interrompida } from "../src/contexto.ts";
import { dormirNaCama } from "../src/sobreviver.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Um Golem ao lado da cama, à noite. `depois(s)`: o que o jogo faz a cada segundo que passa com ele deitado. */
async function deitar(depois: (s: number, jogo: { vida: number; deitado: boolean; hora: number }) => void, emEquipe = true) {
	mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
	try {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), cama = { x: 1, y: 64, z: 0 };
		const jogo = { vida: 20, deitado: false, hora: 14_000 }, comeco = Date.now();
		let fechou = 0;
		const antes = ctx.corpo.estado.bind(ctx.corpo);
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await antes(), ...(jogo.deitado ? { x: 1.5, y: 64.5625, z: 0.5 } : {}), vida: jogo.vida }),
			varrer: async () => ({ pontos: [{ ...cama, id: "white_bed" }], limitado: false }),
			usarEm: async () => { jogo.deitado = true; },
			olhar: async () => {},
			renascer: async () => { fechou++; jogo.deitado = false; },
			hora: async () => jogo.hora,
		});
		Object.assign(ctx, { ...(emEquipe ? { equipe: {} } : {}), respirar: async (ms = 100) => {
			mock.timers.tick(Math.max(ms, 500));
			if (jogo.deitado) depois((Date.now() - comeco) / 1000, jogo);
			return false;
		} });
		ctx.memoria.guardar("amanheceu", null);
		const dormiu = await dormirNaCama(ctx);
		return { dormiu, jogo, fechou, segundos: (Date.now() - comeco) / 1000, amanheceu: ctx.memoria.guardado<number | null>("amanheceu"), diario: ctx.diario };
	} finally {
		mock.timers.reset();
	}
}

test("em equipe espera na cama por quem demora, e a hora que vale é a do jogo", async () => {
	const r = await deitar((s, jogo) => { if (s >= 90) Object.assign(jogo, { deitado: false, hora: 5 }); });
	assert.equal(r.dormiu, true, r.diario.join("\n"));
	assert.ok(r.segundos >= 90 && r.segundos < 95 && r.amanheceu! > 1_080_000);
	assert.equal(r.fechou, 0);
});

test("se a noite não passa, ele se levanta em vez de ficar deitado", async () => {
	const equipe = await deitar(() => {}), sozinho = await deitar(() => {}, false);
	for (const [r, ate] of [[equipe, 185], [sozinho, 35]] as const) {
		assert.deepEqual([r.dormiu, r.jogo.deitado, r.amanheceu], [false, false, null]);
		assert.ok(r.segundos <= ate, `${r.segundos} s`);
	}
});

test("quem apanha na cama levanta na hora e não acha que amanheceu, tenha o jogo o acordado ou não", async () => {
	for (const acorda of [false, true]) {
		const r = await deitar((s, jogo) => { if (s >= 10) Object.assign(jogo, { vida: 16, deitado: acorda ? false : jogo.deitado }); });
		assert.deepEqual([r.dormiu, r.jogo.deitado, r.amanheceu], [false, false, null], r.diario.join("\n"));
		assert.ok(r.segundos < 14, `${r.segundos} s`);
	}
});

test("ordem que chega com ele deitado o levanta antes de seguir adiante", async () => {
	const jogos: { deitado: boolean }[] = [];
	await assert.rejects(deitar((s, jogo) => {
		jogos[0] = jogo;
		if (s >= 10) throw new Interrompida("o chefe desistiu da noite");
	}), Interrompida);
	assert.equal(jogos[0]!.deitado, false);
});
