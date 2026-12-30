import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Interrompida } from "../src/contexto.ts";
import { dormirNaCama } from "../src/sobreviver.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Um Golem ao lado da cama, à noite. `depois(s)`: o que o jogo faz a cada segundo que passa com ele deitado. */
async function deitar(depois: (s: number, jogo: { vida: number; deitado: boolean; hora: number }) => void, emEquipe = true, monstroAte = 0, quebraEm = 0) {
	mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
	try {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), cama = { x: 1, y: 64, z: 0 };
		const passou = () => (Date.now() - comeco) / 1000;
		m.mundo.set("1,64,0", "white_bed[facing=north,occupied=true,part=foot]");
		m.mundo.set("1,64,-1", "white_bed[facing=north,occupied=true,part=head]");
		const jogo = { vida: 20, deitado: false, hora: 14_000 }, comeco = Date.now();
		let usou = 0;
		const antes = ctx.corpo.estado.bind(ctx.corpo);
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await antes(), ...(jogo.deitado ? { x: 1.5, y: 64.5625, z: 0.5 } : {}), vida: jogo.vida }),
			varrer: async () => ({ pontos: [{ ...cama, id: "white_bed" }], limitado: false }),
			// Com monstro perto o jogo recusa.
			usarEm: async () => { usou++; jogo.deitado = passou() >= monstroAte; },
			entidades: async () => passou() < monstroAte ? [{ id: "z", tipo: "zombie", x: 6.5, y: 64, z: 0.5, vida: 20 }] : [],
			olhar: async () => {},
			// Fechar a tela da cama não levanta ninguém no jogo de verdade; perder a cama, sim, e ela vem para a mochila.
			renascer: async () => {},
			quebrar: async () => {
				// No jogo a ordem volta na hora, e a cama só sai depois.
				if (quebraEm > 0) { setTimeout(() => { jogo.deitado = false; m.mundo.set("1,64,0", "air"); }, quebraEm); return; }
				jogo.deitado = false;
				for (const c of ["1,64,0", "1,64,-1"]) m.mundo.set(c, "air");
				m.itens.set("white_bed", 1);
			},
			hora: async () => jogo.hora,
		});
		Object.assign(ctx, { ...(emEquipe ? { equipe: {} } : {}), respirar: async (ms = 100) => {
			mock.timers.tick(Math.max(ms, 500));
			if (jogo.deitado) depois((Date.now() - comeco) / 1000, jogo);
			return false;
		} });
		ctx.memoria.guardar("amanheceu", null);
		ctx.memoria.guardar("cama", cama);
		const dormiu = await dormirNaCama(ctx);
		return { dormiu, jogo, usou, camas: ["1,64,0", "1,64,-1"].map((c) => m.mundo.get(c)), minha: ctx.memoria.guardado("cama"), segundos: passou(), amanheceu: ctx.memoria.guardado<number | null>("amanheceu"), diario: ctx.diario };
	} finally {
		mock.timers.reset();
	}
}

test("em equipe espera na cama por quem demora, e a hora que vale é a do jogo", async () => {
	const r = await deitar((s, jogo) => { if (s >= 90) Object.assign(jogo, { deitado: false, hora: 5 }); });
	assert.equal(r.dormiu, true, r.diario.join("\n"));
	assert.ok(r.segundos >= 90 && r.segundos < 95 && r.amanheceu! > 1_080_000);
	assert.equal(r.usou, 1);
});

test("se a noite não passa, ele se levanta em vez de ficar deitado", async () => {
	const equipe = await deitar(() => {}), sozinho = await deitar(() => {}, false);
	for (const [r, ate] of [[equipe, 185], [sozinho, 35]] as const) {
		assert.deepEqual([r.dormiu, r.jogo.deitado, r.amanheceu], [false, false, null]);
		assert.ok(r.segundos <= ate, `${r.segundos} s`);
		// Armada de novo como estava, e ele não se deita nela outra vez.
		assert.deepEqual(r.camas, ["white_bed[facing=north]", "white_bed[facing=north]"], r.diario.join("\n"));
		assert.deepEqual([r.usou, r.minha], [1, { x: 1, y: 64, z: 0 }]);
	}
});

test("quem apanha na cama levanta na hora e não acha que amanheceu, tenha o jogo o acordado ou não", async () => {
	for (const acorda of [false, true]) {
		const r = await deitar((s, jogo) => { if (s >= 10) Object.assign(jogo, { vida: 16, deitado: acorda ? false : jogo.deitado }); });
		assert.deepEqual([r.dormiu, r.jogo.deitado, r.amanheceu], [false, false, null], r.diario.join("\n"));
		assert.ok(r.segundos < 14, `${r.segundos} s`);
	}
});

test("deitado antes da ordem, sai por um lado livre: não arma a cama em volta de si, e quem já está preso nela sai", async () => {
	const { levantar } = await import("../src/toca.ts"), { irPara } = await import("../src/mover.ts");
	for (const caso of ["deitado", "preso", "cercado"] as const) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: -0.5 }), ctx = m.contexto(), eu = { x: 0.5, y: caso === "preso" ? 64 : 64.5625, z: -0.5 };
		const arma = () => { m.mundo.set("0,64,0", "white_bed[facing=north,part=foot]"); m.mundo.set("0,64,-1", "white_bed[facing=north,part=head]"); };
		arma();
		// Parede em toda a volta, menos ao lado do pé; no terceiro, nem ali.
		for (const [x, z] of [[-1, -1], [1, -1], [0, -2], [-1, 0], [0, 1], ...(caso === "cercado" ? [[1, 0]] : [])]) for (const y of [64, 65]) m.mundo.set(`${x},${y},${z}`, "oak_planks");
		ctx.memoria.guardar("cama", { x: 0, y: 64, z: 0 });
		const estado = ctx.corpo.estado.bind(ctx.corpo), colocar = ctx.corpo.colocar.bind(ctx.corpo), andou: string[] = [];
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await estado(), ...eu }),
			quebrar: async () => { for (const c of ["0,64,0", "0,64,-1"]) m.mundo.set(c, "air"); m.itens.set("white_bed", 1); eu.y = 64; },
			varrer: async () => ({ pontos: [{ x: 0, y: 64, z: 0, id: "white_bed" }, { x: 0, y: 64, z: -1, id: "white_bed" }], limitado: false }),
			teclas: async (t: { frente?: boolean }) => {
				const c = [Math.floor(m.mira.x), 64, Math.floor(m.mira.z)];
				if (t.frente && !m.mundo.get(c.join())?.includes("planks")) { eu.x = c[0]! + 0.5; eu.z = c[2]! + 0.5; andou.push(c.join()); }
			},
			ir: async () => false,
			colocar: async (...a: Parameters<typeof colocar>) => { const r = await colocar(...a); if (m.mundo.get("0,64,0")?.includes("_bed")) arma(); return r; },
		});
		if (caso === "preso") await irPara(ctx, { x: 4.5, y: 64, z: 0.5 }, { alcance: 1, prazo: 3 }).catch(() => undefined);
		else await levantar(ctx, { x: 0, y: 64, z: 0 }, { ...eu });
		const dentro = eu.x < 1 && eu.x > 0, diario = `${caso}: ${andou.join(" ")}\n${ctx.diario.join("\n")}`;
		assert.equal(dentro, caso === "cercado", diario);
		assert.equal(m.mundo.get("0,64,0")?.includes("_bed") ?? false, caso !== "cercado", diario);
		assert.equal(ctx.memoria.guardado("cama") === null, caso === "cercado", diario);
	}
});

test("ordem que chega com ele deitado o levanta antes de seguir adiante", async () => {
	const jogos: { deitado: boolean }[] = [];
	await assert.rejects(deitar((s, jogo) => {
		jogos[0] = jogo;
		if (s >= 10) throw new Interrompida("o chefe desistiu da noite");
	}, true, 0, 600), Interrompida);
	assert.equal(jogos[0]!.deitado, false, "a ordem seguinte cancelaria a quebra da cama");
});

test("com monstro perto da cama, espera ele ir embora em vez de desistir da noite", async () => {
	const some = await deitar((s, jogo) => { if (s >= 40) Object.assign(jogo, { deitado: false, hora: 5 }); }, true, 20), fica = await deitar(() => {}, true, 1e9);
	assert.equal(some.dormiu, true, some.diario.join("\n"));
	assert.deepEqual([fica.dormiu, fica.jogo.deitado], [false, false]);
	assert.ok(fica.segundos < 90, `${fica.segundos} s`);
});

test("armou a cama de noite: o clique que marca onde ele renasce o deita, e ele se levanta", async () => {
	const { porCama } = await import("../src/toca.ts");
	const armar = async (noite: boolean) => {
		const m = new MundoFalso({ x: 1.5, y: 64, z: 0.5 }), ctx = m.contexto(), { estado, quebrar } = ctx.corpo;
		m.itens.set("white_bed", 1);
		let deitado = false, usou = 0;
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await estado(), ...(deitado ? { x: 0.5, y: 64.5625, z: 0.5 } : {}) }),
			usarEm: async () => { usou++; deitado = noite; },
			quebrar: async (p: { x: number; y: number; z: number }) => { if (deitado) { deitado = false; m.mundo.set("0,64,-1", "air"); } await quebrar(p); },
		});
		await porCama(ctx, { x: 1, y: 64, z: 0 });
		return { deitado, usou, cama: m.mundo.get("0,64,0"), minha: ctx.memoria.guardado("cama") };
	};
	for (const noite of [false, true]) assert.deepEqual(await armar(noite), { deitado: false, usou: 1, cama: "white_bed[facing=north]", minha: { x: 0, y: 64, z: 0 } }, noite ? "de noite" : "de dia");
});
