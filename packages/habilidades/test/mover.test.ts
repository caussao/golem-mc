import assert from "node:assert/strict";
import { test } from "node:test";
import { SemSaida } from "../src/contexto.ts";
import { desvio, irPara, lembrarSuperficie, pontosDePassagem, soltarNaEscada } from "../src/mover.ts";
import { proteger } from "../src/protegidas.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("desce o morro pela encosta, e só cava quando o destino está enterrado", () => {
	// Uma encosta: 110 de altura no começo, um bloco a menos a cada bloco andado.
	for (let cx = -4; cx < 8; cx++) for (let cz = -4; cz < 4; cz++) lembrarSuperficie("encosta", cx, cz, Math.max(57, 110 - Math.max(0, cx * 16 + 8)));
	const e = { x: 8, y: 102, z: 8, dimensao: "encosta" };
	const praia = pontosDePassagem(e, { x: 72, y: 57, z: 8 }, 2.6, 0);
	assert.ok(praia.length > 0);
	for (const { p } of praia.slice(0, 5)) assert.ok(p.y >= 57 && Math.abs(p.y - Math.max(57, 110 - Math.max(0, Math.floor(p.x / 16) * 16 + 8))) <= 1, JSON.stringify(p));
	const veio = pontosDePassagem(e, { x: 28, y: 40, z: 8 }, 2.6, 0);
	assert.ok(veio[0]!.p.y < 102 && veio[0]!.alcance === 2.5);
});

test("de mina para mina, à noite o contorno continua embaixo da terra; de dia pode ser por cima", () => {
	for (let cx = -4; cx < 8; cx++) for (let cz = -4; cz < 8; cz++) lembrarSuperficie("minas", cx, cz, 64);
	const e = { x: 19, y: 51, z: 25, dimensao: "minas" };
	const altos = (porBaixo: boolean) => pontosDePassagem(e, { x: 14, y: 45, z: 42 }, 2, 2, porBaixo).filter(({ p }) => p.y > 55).length;
	assert.ok(altos(false) > 0);
	assert.equal(altos(true), 0);
	assert.deepEqual([false, true].map((b) => desvio(e, { x: 54, y: 45, z: 42 }, 1, b)[2]!.y), [64, 51]);
});

test("contorno que para no meio ainda tenta o destino dali", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, () => -100);
	const ctx = w.contexto();
	const longe = { x: 100, y: 64, z: 0 };
	ctx.corpo.ir = async () => false;
	await assert.rejects(irPara(ctx, longe, { cavar: false }), SemSaida);
	// Agora ele consegue recuar e abrir para o lado; ali fica preso até a terceira parte do contorno falhar.
	let pulos = 0;
	ctx.corpo.teclas = async (q) => { if (q.pular) pulos++; };
	ctx.corpo.ir = async (p) => {
		if (w.eu.x < 0 && w.eu.z > 36 && pulos < 6) return false;
		w.eu = { ...p };
		return true;
	};
	await irPara(ctx, longe, { cavar: false });
	assert.equal(pulos, 6);
	assert.ok(Math.hypot(w.eu.x - 100, w.eu.z) < 4, JSON.stringify(w.eu));
});

test("caminho que falhou: a tentativa seguinte contorna, por um lado e depois pelo outro, e depois de cinco desiste na hora", async () => {
	// Sem chão em volta, ele não tem por onde se desencalhar com as mãos, e a falha sai rápido.
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, () => -100);
	const ctx = w.contexto();
	const { diario } = ctx;
	const pedidos: { x: number; z: number }[] = [];
	ctx.corpo.ir = async (p) => { pedidos.push(p); return false; };
	const longe = { x: 100, y: 64, z: 0 };
	const falha = () => irPara(ctx, longe, { cavar: false }).then(() => assert.fail("chegou"), (e: Error) => { assert.ok(e instanceof SemSaida); return e.message; });
	const contornos: number[] = [];
	for (let vez = 0; vez < 5; vez++) {
		w.eu = { x: 0.5, y: 64, z: 0.5 };
		assert.match(await falha(), /sem caminho/);
		contornos.push(diario.filter((l) => l.includes("contorno por")).length);
	}
	assert.deepEqual(contornos, [0, 1, 2, 3, 4]);
	const lados = [1, 2].map((v) => Math.sign(desvio({ x: 0.5, y: 64, z: 0.5, dimensao: "overworld" }, longe, v)[1]!.z));
	assert.deepEqual(lados, [1, -1]);
	const [recuo, lado, frente] = desvio({ x: 0.5, y: 64, z: 0.5, dimensao: "overworld" }, longe, 1);
	assert.ok(recuo!.x < 0 && lado!.x < 0 && Math.abs(lado!.z) > 40 && frente!.x > 20, "recua antes de abrir para o lado");
	pedidos.length = 0;
	assert.match(await falha(), /já tentei 5 caminhos/);
	assert.equal(pedidos.length, 0, "a sexta vez nem sai do lugar");
	// Outro destino, ou de outro lugar, é outro caminho.
	await irPara(ctx, { x: 60, y: 64, z: 0 }, { cavar: false }).catch(() => undefined);
	assert.ok(pedidos.length > 0);
	pedidos.length = 0;
	w.eu = { x: 100.5, y: 64, z: 90.5 };
	await falha();
	assert.ok(pedidos.length > 0);
});

test("base embaixo da própria plantação: sai de cima dela antes de cavar a descida", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.dar([["iron_pickaxe", 1], ["cobblestone", 64]]);
	const ctx = w.contexto();
	proteger(ctx, { dimensao: "overworld", min: { x: -5, y: 63, z: -5 }, max: { x: 5, y: 67, z: 5 } });
	const ir = ctx.corpo.ir;
	// O navegador não acha como cavar até lá embaixo.
	ctx.corpo.ir = async (p, o) => (p.y < 63 ? false : ir(p, { ...o, cavar: false }));
	ctx.corpo.teclas = async (q) => { if (q.frente) w.eu = { x: w.eu.x + Math.sign(w.mira.x - w.eu.x), y: w.eu.y, z: w.eu.z }; };
	// Escolhida a escada, basta: cavá-la até o fim é outro teste.
	ctx.corpo.quebrar = async () => { throw new SemSaida("basta"); };
	await irPara(ctx, { x: 2, y: 50, z: 3 }, { prazo: 8 }).catch(() => undefined);
	const desceu = ctx.diario.find((l) => l.startsWith("desço cavando"));
	assert.ok(desceu, ctx.diario.join("\n"));
	const [x, , z] = desceu.match(/-?\d+/g)!.map(Number) as [number, number, number];
	assert.ok(Math.abs(x) > 8 || Math.abs(z) > 8, desceu);
	assert.ok(!ctx.diario.some((l) => l.includes("área protegida")), ctx.diario.join("\n"));
});

test("parado na borda de cima de uma escada de mão, vai agachado até a beira e cai nos degraus", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.7 }, () => 60);
	const ctx = w.contexto();
	assert.equal(await soltarNaEscada(ctx), false, "sem escada embaixo não mexe");
	w.mundo.set("0,63,0", "ladder[facing=north]");
	// Agachado, ninguém passa da borda; de pé, cada empurrão anda um pouco.
	ctx.corpo.teclas = async (q) => {
		if (!q.frente) return;
		w.eu.z = q.agachar ? 0.52 : w.eu.z - 0.15;
		if (w.eu.z < 0.51) w.eu.y = 63.4;
	};
	assert.equal(await soltarNaEscada(ctx), true);
	assert.ok(w.eu.z > 0.2, "não atravessou o vão");
});

test("no degrau ao lado do lugar, dá o passo que falta em vez de sair para contornar", async () => {
	// Visto na base de (-3 52 -75), semente 4242: para o navegador ele já tinha chegado, e o contorno o levava à superfície, 11 blocos acima.
	const w = new MundoFalso({ x: 1.3, y: 65, z: 0.5 }, (x) => (x === 1 ? 64 : 63));
	const ctx = w.contexto();
	const pedidos: { x: number; y: number; z: number }[] = [];
	ctx.corpo.ir = async (p) => {
		pedidos.push(p);
		if (pedidos.length > 5) throw new SemSaida("em círculos");
		return true;
	};
	let mira = { x: 0, y: 0, z: 0 };
	ctx.corpo.olhar = async (p) => { mira = p; };
	ctx.corpo.teclas = async (q) => { if (q.frente) w.eu = { x: mira.x, y: 64, z: mira.z }; };
	await irPara(ctx, { x: 0.5, y: 64, z: 0.5 }, { alcance: 0.6 });
	assert.deepEqual([w.eu, pedidos], [{ x: 0.5, y: 64, z: 0.5 }, []]);
});
