import type { Bloco, Corpo, Estado, Pos } from "@golem/corpo";
import assert from "node:assert/strict";
import { test } from "node:test";
import { degrauParaSair, faltaAr, rotaDoAr, sairDaAgua, tomarFolego } from "../src/folego.ts";
import { abrigar, Reflexos } from "../src/sobreviver.ts";
import { Falha } from "../src/contexto.ts";
import { MundoFalso } from "./mundo-falso.ts";

const bloco = (w: MundoFalso, p: Pos): Bloco => {
	const id = w.estado(p).split("[")[0]!;
	return { ...p, carregado: true, id, estado: id, ar: id === "air", altura: /^(air|water)$/.test(id) ? 0 : 1, dureza: 1 };
};
/** Enche de `que` a caixa entre dois cantos. */
const encher = (w: MundoFalso, a: number[], b: number[], que: string) => {
	for (let x = a[0]!; x <= b[0]!; x++) for (let y = a[1]!; y <= b[1]!; y++) for (let z = a[2]!; z <= b[2]!; z++) w.mundo.set(`${x},${y},${z}`, que);
};
const rota = (w: MundoFalso, de: Pos) => rotaDoAr((p) => bloco(w, p), de);

/** O mundo de papel, com água de verdade: ele afunda, nada na direção que olha e gasta o ar. */
function mergulhado(w: MundoFalso, ar: number) {
	const ctx = w.contexto();
	const s = { ar, vida: 20, menor: ar };
	let t: Parameters<Corpo["teclas"]>[0] = {};
	const agua = (p: Pos) => bloco(w, { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }).id === "water";
	const livre = (p: Pos, alturas: number[]) => alturas.every((h) => [-0.29, 0.29].every((x) => [-0.29, 0.29].every((z) =>
		bloco(w, { x: Math.floor(p.x + x), y: Math.floor(p.y + h), z: Math.floor(p.z + z) }).altura === 0)));
	// Sem lugar para ficar em pé, ele deita na água, com os olhos perto dos pés.
	const cabe = (p: Pos) => livre(p, [0.05, 0.55]);
	const cabeca = () => ({ ...w.eu, y: w.eu.y + (livre(w.eu, [0.05, 0.9, 1.75]) ? 1.62 : 0.4) });
	const estado = ctx.corpo.estado;
	ctx.corpo.estado = async () => ({ ...(await estado()), ar: s.ar, vida: s.vida, naAgua: agua(w.eu) || agua(cabeca()), noChao: !cabe({ ...w.eu, y: w.eu.y - 0.1 }) }) as Estado;
	ctx.corpo.teclas = async (n) => { t = n; };
	// Tirar o bloco não o derruba: ele boia.
	ctx.corpo.quebrar = async (p) => void w.mundo.set(`${p.x},${p.y},${p.z}`, "air");
	ctx.respirar = async () => {
		const mover = (p: Pos) => { if (cabe(p)) w.eu = p; };
		if (t.frente && t.pular && agua(w.eu) && !cabe({ ...w.eu, x: w.eu.x + Math.sign(Math.round(w.mira.x - w.eu.x)) * 0.12, z: w.eu.z + Math.sign(Math.round(w.mira.z - w.eu.z)) * 0.12 })) {
			// Encostado na beira, o jogo dá um impulso para fora da água.
			mover({ ...w.eu, y: w.eu.y + 0.5 });
		}
		if (t.frente) {
			const a = Math.atan2(w.mira.z - w.eu.z, w.mira.x - w.eu.x);
			mover({ ...w.eu, x: w.eu.x + Math.cos(a) * 0.12, z: w.eu.z + Math.sin(a) * 0.12 });
		}
		mover({ ...w.eu, y: w.eu.y + (t.pular && agua({ ...w.eu, y: w.eu.y + 0.4 }) ? 0.12 : -0.05) });
		if (agua(cabeca())) s.ar -= 1; else s.ar = Math.min(300, s.ar + 5);
		s.menor = Math.min(s.menor, s.ar);
		if (s.ar < -20) s.vida = 0;
		return false;
	};
	return { ctx, s };
}

test("no fundo de um lago aberto, o ar está para cima", () => {
	const w = new MundoFalso({ x: 0.5, y: 55, z: 0.5 });
	encher(w, [-8, 55, -8], [8, 62, 8], "water");
	encher(w, [-8, 63, -8], [8, 63, 8], "air");
	const r = rota(w, { x: 0, y: 56, z: 0 })!;
	assert.equal(r.cavar, undefined);
	assert.deepEqual(r.celulas.at(-1), { x: 0, y: 63, z: 0 });
});

test("em uma caverna alagada: nada até o bolsão perto; sem ele, abre o teto onde não há água ao lado", () => {
	const caverna = () => {
		const w = new MundoFalso({ x: 0.5, y: 47, z: 0.5 });
		encher(w, [-4, 47, -4], [4, 49, 4], "water");
		return w;
	};
	const com = caverna();
	com.mundo.set("1,50,1", "air");
	assert.deepEqual([rota(com, { x: 0, y: 48, z: 0 })!.cavar, rota(com, { x: 0, y: 48, z: 0 })!.celulas.at(-1)], [undefined, { x: 1, y: 50, z: 1 }]);
	assert.deepEqual(rota(caverna(), { x: 0, y: 48, z: 0 })!.cavar, { x: 0, y: 50, z: 0 });
	const molhada = caverna();
	molhada.mundo.set("1,50,0", "water").set("1,51,0", "stone");
	const r = rota(molhada, { x: 0, y: 48, z: 0 })!;
	assert.ok(r.cavar && Math.hypot(r.cavar.x - 1, r.cavar.z) > 1, JSON.stringify(r));
});

test("não abre teto com lava em cima", () => {
	const w = new MundoFalso({ x: 0.5, y: 47, z: 0.5 });
	encher(w, [0, 47, 0], [1, 48, 0], "water");
	w.mundo.set("0,50,0", "lava");
	assert.deepEqual(rota(w, { x: 0, y: 48, z: 0 })!.cavar, { x: 1, y: 49, z: 0 });
});

test("sem ar em uma caverna sem saída, abre uma bolha e respira", async () => {
	// Fora do meio da célula: o corpo tem 0,6 de largura e esbarraria na beira do buraco.
	const w = new MundoFalso({ x: 0.4, y: 47, z: 0.72 });
	encher(w, [-9, 47, -9], [9, 49, 9], "water");
	const { ctx, s } = mergulhado(w, 190);
	assert.equal(await faltaAr(ctx), true, "com teto em cima ele vai antes");
	assert.equal(await tomarFolego(ctx), true);
	assert.ok(s.ar >= 280 && s.menor > 0, JSON.stringify(s));
	assert.ok(ctx.diario.some((l) => l.startsWith("sem ar: abro o teto")));
});

test("de uma caverna alagada sem saída, sobe por um degrau seco", async () => {
	const w = new MundoFalso({ x: 0.5, y: 47, z: 0.5 });
	encher(w, [-9, 47, -9], [9, 49, 9], "water");
	w.dar([["dirt", 16]]);
	const { ctx, s } = mergulhado(w, 190);
	assert.equal(await sairDaAgua(ctx), true, ctx.diario.join("\n"));
	assert.equal(Math.floor(w.eu.y + 0.01), 50);
	assert.ok(s.menor > 0, JSON.stringify(s));
});

test("o degrau não é aberto ao lado de mais água", () => {
	const w = new MundoFalso({ x: 0.5, y: 47, z: 0.5 });
	encher(w, [-9, 47, -9], [9, 49, 9], "water");
	encher(w, [0, 50, 0], [0, 50, 0], "air");
	encher(w, [2, 50, -3], [2, 52, 3], "water");
	const ver = (p: Pos) => bloco(w, p);
	assert.deepEqual(degrauParaSair(ver, { x: 0, y: 50, z: 0 })!.piso, { x: -1, y: 49, z: 0 });
	encher(w, [-3, 51, -3], [3, 51, 3], "water");
	assert.equal(degrauParaSair(ver, { x: 0, y: 50, z: 0 }), undefined);
});

test("em água aberta espera mais para subir, e sobe", async () => {
	const w = new MundoFalso({ x: 0.5, y: 56, z: 0.5 }, () => 55);
	encher(w, [-9, 56, -9], [9, 62, 9], "water");
	const { ctx, s } = mergulhado(w, 190);
	assert.equal(await faltaAr(ctx), false);
	s.ar = 110;
	assert.equal(await faltaAr(ctx), true);
	assert.equal(await tomarFolego(ctx), true);
	assert.ok(s.menor > 0, JSON.stringify(s));
});

test("boiando, não tenta fechar abrigo; sem lugar que aceite bloco, desiste na primeira volta", async () => {
	const lago = new MundoFalso({ x: 0.5, y: 58, z: 0.5 }, () => 55);
	encher(lago, [-9, 56, -9], [9, 62, 9], "water");
	lago.dar([["dirt", 30]]);
	const { ctx } = mergulhado(lago, 300);
	await assert.rejects(abrigar(ctx), Falha);
	assert.equal(lago.postos + lago.recusas.length, 0);

	const seco = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	seco.dar([["dirt", 30]]);
	const c = seco.contexto();
	let pedidos = 0;
	c.corpo.colocar = async () => { pedidos++; return { aceito: false, motivo: "CANNOT_PLACE" }; };
	// O chão não se cava: resta erguer paredes.
	const blocos = c.corpo.blocos;
	c.corpo.blocos = async (ps, f) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 50 }));
	await assert.rejects(abrigar(c), Falha);
	assert.ok(pedidos > 0 && pedidos <= 15, String(pedidos));
});

test("fugindo de um monstro com pouca vida, o ar vem antes do abrigo", async () => {
	const w = new MundoFalso({ x: 0.5, y: 57, z: 0.5 }, () => 55);
	encher(w, [-9, 56, -9], [9, 62, 9], "water");
	w.dar([["dirt", 30]]);
	const { ctx, s } = mergulhado(w, 200);
	s.vida = 6;
	const aranha = { uuid: "a", tipo: "spider", especie: "hostile", distancia: 4, x: 4, y: 58, z: 0, vida: 16 };
	ctx.corpo.entidades = async (_, especies) => (especies?.includes("hostile") ? [aranha] : []) as never;
	// Cada arrancada gasta uns segundos de ar.
	ctx.corpo.ir = async () => { s.ar -= 50; return true; };
	const reflexos = new Reflexos(ctx);
	for (let i = 0; i < 4; i++) await reflexos.agir();
	assert.ok(s.vida > 0 && s.menor > 0, JSON.stringify(s));
	assert.equal(w.recusas.length, 0);
});
