import assert from "node:assert/strict";
import { test } from "node:test";
import { projetoDoDormitorio, vagasDeBau, vagasDeCama } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { porBau } from "../src/guardar.ts";
import { cabeMovel, vaoDaPorta } from "../src/movel.ts";
import { colocarCama } from "../src/toca.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** Uma sala fechada, com o chão em 63, a porta ao sul em (0, 64, 3) e `teto` blocos de altura. */
function sala(teto = 2) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = 64; y <= 64 + teto; y++) if (Math.abs(x) === 3 || Math.abs(z) === 3 || y === 64 + teto) m.mundo.set(`${x},${y},${z}`, "oak_planks");
	m.mundo.set("0,64,3", "oak_door[facing=north,half=lower,open=false]").set("0,65,3", "oak_door[facing=north,half=upper,open=false]");
	return m;
}

test("nenhum móvel em frente nem atrás da porta, nos pés e na cabeça; ao lado dela pode", async () => {
	const ctx = sala().contexto();
	for (const z of [2, 4]) for (const y of [64, 65]) assert.equal(await cabeMovel(ctx, [{ x: 0, y, z }]), false, `0 ${y} ${z}`);
	for (const p of [{ x: 1, y: 64, z: 2 }, { x: 2, y: 64, z: 4 }]) assert.equal(await cabeMovel(ctx, [p]), true);
	assert.equal(vaoDaPorta({ x: 0, y: 64, z: 3, estado: "oak_door[facing=north]" }).length, 4);
	// A cama atravessada: só a cabeceira fica diante da porta.
	assert.equal(await cabeMovel(ctx, [{ x: 1, y: 64, z: 2 }, { x: 0, y: 64, z: 2 }]), false);
});

test("nem onde deixe um vão sem saída entre a cama, o baú e a parede", async () => {
	const m = sala(), ctx = m.contexto();
	// O vão é a quina (2, 2): a cama fecha o norte dela, e um baú em (1, 2) fecharia o oeste.
	m.mundo.set("2,64,1", "white_bed[facing=north,part=foot]").set("2,64,0", "white_bed[facing=north,part=head]");
	assert.equal(await cabeMovel(ctx, [{ x: 1, y: 64, z: 2 }]), false);
	assert.equal(await cabeMovel(ctx, [{ x: 2, y: 64, z: 2 }]), true, "na própria quina não sobra vão nenhum");
	assert.equal(await cabeMovel(ctx, [{ x: -2, y: 64, z: -2 }]), true);
});

test("baú e cama obedecem: o baú é recusado, e a cama vai para o lugar seguinte", async () => {
	const m = sala(), ctx = m.contexto();
	m.dar([["chest", 2], ["white_bed", 1]]);
	await assert.rejects(porBau(ctx, { x: 0, y: 64, z: 2 }), /tamparia a porta/);
	assert.equal(m.estado({ x: 0, y: 64, z: 2 }), "air");
	await colocarCama(ctx, [{ x: 0, y: 64, z: 2 }, { x: -2, y: 64, z: -1 }]);
	assert.deepEqual(ctx.memoria.guardado("cama"), { x: -2, y: 64, z: -1 });
});

test("ao ar livre um móvel não tranca ninguém", async () => {
	const ctx = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }).contexto();
	assert.equal(await cabeMovel(ctx, [{ x: 1, y: 64, z: 0 }]), true);
});

test("os lugares que o projeto do dormitório já escolheu passam todos, na ordem em que se enchem", async () => {
	const p = projetoDoDormitorio("oak"), m = new MundoFalso({ x: 40.5, y: 64, z: 0.5 }), ctx = m.contexto();
	const la = (b: Pos): Pos => ({ x: b.x, y: b.y + 63, z: b.z });
	const por = (b: Pos, estado: string) => { const q = la(b); m.mundo.set(`${q.x},${q.y},${q.z}`, estado); };
	for (const v of p.vazios) por(v, "air");
	for (const b of p.blocos) por(b, b.estado);
	const vagas = vagasDeBau(p, 4), camas = vagasDeCama(p).slice(0, 4);
	assert.ok(vagas.length > 0 && camas.length === 4);
	for (const c of camas) {
		assert.equal(await cabeMovel(ctx, [la(c), la({ ...c, z: c.z - 1 })]), true, `cama ${JSON.stringify(c)}`);
		por(c, "white_bed[facing=north,part=foot]");
		por({ ...c, z: c.z - 1 }, "white_bed[facing=north,part=head]");
	}
	for (const b of vagas) for (const parte of [b, ...(b.outra ? [b.outra] : [])]) {
		assert.equal(await cabeMovel(ctx, [la(parte)]), true, `baú ${JSON.stringify(parte)}`);
		por(parte, "chest[facing=north]");
	}
});
