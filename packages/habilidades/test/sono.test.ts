import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Pos } from "@golem/corpo";
import { dormirNaCama } from "../src/sobreviver.ts";
import { impedeDeDormir } from "../src/sono.ts";
import { MundoFalso } from "./mundo-falso.ts";

const ARMADURA = ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots", undefined];
const bicho = (tipo: string, x: number, y: number, z: number) => ({ uuid: tipo, tipo, especie: "hostile", x, y, z, distancia: Math.hypot(x, z), vida: 20 });

test("a regra da cama é uma caixa em volta da cabeceira: vale na diagonal, para o da caverna que encosta e para o enderman calmo", () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), cabeceira = { x: 0, y: 64, z: 0 };
	const impede = (tipo: string, x: number, y: number, z: number) => impedeDeDormir(ctx, bicho(tipo, x, y, z) as never, cabeceira);
	assert.ok(impede("creeper", 8.2, 64, 8.2), "11 blocos, na diagonal");
	assert.ok(!impede("creeper", 9.2, 64, 0.5), "9 blocos, de lado");
	assert.ok(impede("zombie", 3, 57.5, 3) && !impede("zombie", 3, 56.9, 3) && !impede("zombie", 3, 69, 3), "embaixo e em cima");
	assert.ok(impede("enderman", 5, 64, 0) && !impede("zombified_piglin", 5, 64, 0) && !impede("slime", 5, 64, 0) && !impede("polar_bear", 5, 64, 0));
});

/** O Golem ao lado da cama, com um monstro que o jogo conta. `alcanca`: há caminho até ele. `ocupadas`: em quantas camas há colega. */
async function noite({ alcanca = true, armadura = true, tipo = "zombie", outra = undefined as Pos | undefined, ocupadas = 1 } = {}) {
	mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
	try {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 1.5 }), ctx = m.contexto(), cama = { x: 1, y: 64, z: 1 }, monstro = bicho(tipo, 8.8, 64, 8.0);
		m.itens.set("iron_sword", 1);
		const camas = [cama, { x: 3, y: 64, z: 1 }, ...(outra ? [outra] : [])];
		for (const [i, c] of camas.entries()) for (const [parte, z] of [["foot", c.z], ["head", c.z - 1]] as const) m.mundo.set(`${c.x},64,${z}`, `white_bed[facing=north,occupied=${i === 1 && ocupadas > 0},part=${parte}]`);
		let deitado: Pos | undefined, vivo = true, hora = 14_000, golpes = 0;
		const usou: string[] = [], antes = ctx.corpo.estado.bind(ctx.corpo);
		Object.assign(ctx.corpo, {
			estado: async () => ({ ...await antes(), ...(deitado ? { x: deitado.x + 0.5, y: 64.5625, z: deitado.z + 0.5 } : {}) }),
			varrer: async () => ({ pontos: camas.map((c) => ({ ...c, id: "white_bed" })), limitado: false }),
			usarEm: async (p: Pos) => {
				usou.push(`${p.x},${p.z}`);
				if (hora < 12_000) return;
				const cab = { x: p.x + 0.5, z: p.z - 0.5 };
				if (!vivo || Math.max(Math.abs(monstro.x - cab.x), Math.abs(monstro.z - cab.z)) >= 8.3) deitado = p;
			},
			vestido: async () => (armadura ? ARMADURA : []),
			entidades: async () => (vivo ? [{ ...monstro, distancia: Math.hypot(monstro.x - m.eu.x, monstro.z - m.eu.z) }] : []),
			ir: async (p: Pos, o: { alcance: number }) => {
				if (Math.hypot(p.x - monstro.x, p.z - monstro.z) < 1 && !alcanca) return false;
				m.eu = { x: p.x - Math.min(1, o.alcance), y: 64, z: p.z };
				return true;
			},
			atacar: async () => { if (++golpes >= 3) vivo = false; return true; },
			olhar: async () => {},
			hora: async () => hora,
		});
		Object.assign(ctx, { equipe: { nome: "G1", colegas: () => [{ nome: "G2", x: 3, y: 64, z: 1, dimensao: "overworld", quando: Date.now() }], alheias: () => new Map(), pegar: () => true, soltar: () => {}, terras: [] }, comandos: { tp: false }, respirar: async (ms = 100) => {
			mock.timers.tick(Math.max(ms, 500));
			if (deitado && Date.now() > 1_000_000 + 60_000) { deitado = undefined; hora = 5; }
			return false;
		} });
		ctx.memoria.guardar("cama", cama);
		const dormiu = await dormirNaCama(ctx);
		return { dormiu, golpes, usou, segundos: (Date.now() - 1_000_000) / 1000, diario: ctx.diario.join("\n") };
	} finally {
		mock.timers.reset();
	}
}

test("monstro na diagonal da cama: quem tem arma e armadura vai lá, mata e dorme", async () => {
	const r = await noite();
	assert.equal(r.dormiu, true, r.diario);
	assert.equal(r.golpes, 3);
	assert.match(r.diario, /vou matá-lo/);
});

test("sem caminho até ele, dorme em outra cama livre e volta a marcar a sua; com colega por deitar, não toma a dele", async () => {
	const outra = { x: -6, y: 64, z: 1 };
	const r = await noite({ alcanca: false, outra });
	assert.equal(r.dormiu, true, r.diario);
	assert.ok(r.usou.includes("-6,1") && r.usou.at(-1) === "1,1", r.usou.join(" "));
	const n = await noite({ alcanca: false, outra, ocupadas: 0 });
	assert.ok(!n.usou.includes("-6,1"), n.diario);
});

test("sem armadura ou com enderman calmo, não sai para brigar: espera um minuto antes de desistir, e diz por quê", async () => {
	for (const o of [{ armadura: false }, { tipo: "enderman" }]) {
		const r = await noite(o);
		assert.deepEqual([r.dormiu, r.golpes], [false, 0], r.diario);
		assert.ok(r.segundos >= 55, `${r.segundos} s`);
		assert.match(r.diario, /não deitou: .* por perto/);
		assert.doesNotMatch(r.diario, /nenhum monstro/);
	}
});
