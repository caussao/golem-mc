import assert from "node:assert/strict";
import { test } from "node:test";
import { colocarCama, largueiACama, levantar, rearmarCama } from "../src/toca.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Ele arma a cama de noite e o jogo o deita na cabeceira. Com um baú ao lado dela, na diagonal ele não passa. */
async function armarDeNoite(bau: boolean) {
	const m = new MundoFalso({ x: 1.5, y: 64, z: 0.5 }), ctx = m.contexto(), eu = { x: 1.5, y: 64, z: 0.5 };
	m.dar([["white_bed", 1]]);
	if (bau) m.mundo.set("1,64,-1", "chest");
	const antes = ctx.corpo.estado.bind(ctx.corpo), colocar = ctx.corpo.colocar.bind(ctx.corpo), blocos = ctx.corpo.blocos.bind(ctx.corpo);
	let vezes = 0;
	Object.assign(ctx.corpo, {
		estado: async () => ({ ...await antes(), ...eu }),
		ir: async () => true,
		usarEm: async () => { Object.assign(eu, { x: 0.5, y: 64.6875, z: -0.5 }); },
		quebrar: async () => { m.mundo.set("0,64,0", "air"); m.mundo.set("0,64,-1", "air"); m.dar([["white_bed", 1]]); eu.y = 64; },
		colocar: async (...a: Parameters<typeof colocar>) => {
			vezes++;
			// O corpo em cima do lugar da cama: o servidor recusa.
			if (eu.x < 1.3 && eu.z < 1.3) return { aceito: false, motivo: "CANNOT_PLACE" };
			return colocar(...a);
		},
		teclas: async (t: { frente?: boolean }) => {
			if (!t.frente) return;
			const para = { x: m.mira.x, z: m.mira.z }, naDiagonal = Math.abs(para.x - eu.x) > 0.5 && Math.abs(para.z - eu.z) > 0.5;
			if (naDiagonal && (await blocos([{ x: 1, y: 64, z: -1 }]))[0]!.id === "chest") return;
			Object.assign(eu, para);
		},
	});
	const erro = await colocarCama(ctx, [{ x: 0, y: 64, z: 0 }]).then(() => undefined, (x: Error) => x.message);
	return { erro, vezes, cama: ctx.memoria.guardado("cama"), id: (await blocos([{ x: 0, y: 64, z: 0 }]))[0]!.id, diario: ctx.diario.join("\n") };
}

test("ao levantar, um colega colado na cama a apanha: ele deixa de contar com ela, em vez de se deitar na do vizinho", async () => {
	for (const apanhada of [true, false]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: -0.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		m.mundo.set("0,64,0", "white_bed[facing=north,part=foot]");
		m.mundo.set("0,64,-1", "white_bed[facing=north,part=head]");
		ctx.memoria.guardar("cama", cama);
		Object.assign(ctx.corpo, { quebrar: async () => { if (apanhada) { m.mundo.set("0,64,0", "air"); m.mundo.set("0,64,-1", "air"); } } });
		await levantar(ctx, cama, { x: 1.5, y: 64, z: 0.5 });
		assert.deepEqual(ctx.memoria.guardado("cama"), apanhada ? null : cama, ctx.diario.join("; "));
	}
});

test("quem levanta, ou larga a cama por outra ordem, a arma de novo: o jogo diz o estado com `minecraft:`, e a mochila não", async () => {
	for (const como of ["levanta", "larga"]) {
		const m = new MundoFalso({ x: 1.5, y: 64, z: 0.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		m.mundo.set("0,64,0", "white_bed[facing=north,part=foot]");
		m.mundo.set("0,64,-1", "white_bed[facing=north,part=head]");
		ctx.memoria.guardar("cama", cama);
		const blocos = ctx.corpo.blocos.bind(ctx.corpo), quebrar = async () => { m.mundo.set("0,64,0", "air"); m.mundo.set("0,64,-1", "air"); m.dar([["white_bed", 1]]); };
		Object.assign(ctx.corpo, { quebrar, blocos: async (...a: Parameters<typeof blocos>) => (await blocos(...a)).map((b) => (b.estado ? { ...b, estado: `minecraft:${b.estado}` } : b)) });
		if (como === "levanta") await levantar(ctx, cama, { x: 1.5, y: 64, z: 0.5 });
		else {
			largueiACama(ctx, cama, (await ctx.corpo.blocos([cama]))[0]!.estado);
			await quebrar();
			await rearmarCama(ctx);
		}
		assert.match(m.estado(cama), /^white_bed/, `${como}: ${ctx.diario.join("; ")}`);
		assert.deepEqual(ctx.memoria.guardado("cama"), cama, como);
	}
});

test("armada de noite, a cama volta ao lugar mesmo com um baú encostado na cabeceira", async () => {
	for (const bau of [false, true]) {
		const r = await armarDeNoite(bau);
		assert.deepEqual([r.erro, r.vezes, r.cama, r.id], [undefined, 2, { x: 0, y: 64, z: 0 }, "white_bed"], r.diario);
	}
});
