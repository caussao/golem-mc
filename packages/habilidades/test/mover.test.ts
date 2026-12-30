import assert from "node:assert/strict";
import { test } from "node:test";
import { semChegada } from "../src/chegada.ts";
import { noPlano, pes, SemDescida, SemSaida, serve } from "../src/contexto.ts";
import { semDescerEm } from "../src/minerar.ts";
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
	// Cada vez que se desencalha, ele olha a coluna de cada um dos quatro lados.
	let lados = 0;
	const { blocos } = ctx.corpo;
	ctx.corpo.blocos = async (l, ...r) => { if (l.length === 6) lados++; return blocos(l, ...r); };
	ctx.corpo.ir = async (p) => {
		if (w.eu.x < 0 && w.eu.z > 36 && lados < 6 * 4) return false;
		w.eu = { ...p };
		return true;
	};
	await irPara(ctx, longe, { cavar: false });
	assert.equal(lados, 6 * 4);
	assert.ok(Math.hypot(w.eu.x - 100, w.eu.z) < 4, JSON.stringify(w.eu));
});

test("no alto de uma coluna de terra, com o vazio dos quatro lados, desce por ela em vez de pular", async () => {
	const w = new MundoFalso({ x: 0.5, y: 84, z: 0.5 });
	for (let y = 64; y < 84; y++) w.mundo.set(`0,${y},0`, "dirt");
	const ctx = w.contexto();
	let pulos = 0;
	ctx.corpo.teclas = async (q) => { if (q.pular) pulos++; };
	ctx.corpo.ir = async () => { if (w.eu.y <= 66) throw new Error("desceu"); return false; };
	await assert.rejects(irPara(ctx, { x: 100, y: 84, z: 0 }, { cavar: false }), /desceu/);
	assert.ok(w.eu.y <= 66, `ficou em ${w.eu.y}`);
	assert.ok(ctx.diario.some((l) => l.startsWith("no alto de uma coluna")), ctx.diario.join("\n"));
	assert.equal(pulos, 0);
});

test("caminho que falhou: a tentativa seguinte contorna, por um lado e depois pelo outro, e depois de três desiste na hora", async () => {
	// Sem chão em volta, ele não tem por onde se desencalhar com as mãos, e a falha sai rápido.
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, () => -100);
	const ctx = w.contexto();
	const { diario } = ctx;
	const pedidos: { x: number; z: number }[] = [];
	ctx.corpo.ir = async (p) => { pedidos.push(p); return false; };
	const longe = { x: 100, y: 64, z: 0 };
	const falha = () => irPara(ctx, longe, { cavar: false }).then(() => assert.fail("chegou"), (e: Error) => { assert.ok(e instanceof SemSaida); return e.message; });
	const contornos: number[] = [];
	for (let vez = 0; vez < 3; vez++) {
		w.eu = { x: 0.5, y: 64, z: 0.5 };
		assert.match(await falha(), /sem caminho/);
		contornos.push(diario.filter((l) => l.includes("contorno por")).length);
	}
	assert.deepEqual(contornos, [0, 1, 2]);
	const lados = [1, 2].map((v) => Math.sign(desvio({ x: 0.5, y: 64, z: 0.5, dimensao: "overworld" }, longe, v)[1]!.z));
	assert.deepEqual(lados, [1, -1]);
	const [recuo, lado, frente] = desvio({ x: 0.5, y: 64, z: 0.5, dimensao: "overworld" }, longe, 1);
	assert.ok(recuo!.x < 0 && lado!.x < 0 && Math.abs(lado!.z) > 40 && frente!.x > 20, "recua antes de abrir para o lado");
	pedidos.length = 0;
	assert.match(await falha(), /já tentei 3 caminhos/);
	assert.equal(pedidos.length, 0, "a quarta vez nem sai do lugar");
	// Outro destino, ou de outro lugar, é outro caminho.
	await irPara(ctx, { x: 60, y: 64, z: 0 }, { cavar: false }).catch(() => undefined);
	assert.ok(pedidos.length > 0);
	pedidos.length = 0;
	w.eu = { x: 100.5, y: 64, z: 90.5 };
	await falha();
	assert.ok(pedidos.length > 0);
});

test("travou vindo do norte e agora vem do leste: é outro caminho, e ele vai direto", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: -30.5 });
	const ctx = w.contexto(), { ir } = ctx.corpo;
	const destino = { x: 0, y: 64, z: 0 };
	ctx.corpo.ir = async (p, o) => { if (w.eu.z < -20) throw new SemSaida("travou"); return ir.call(ctx.corpo, p, o); };
	await assert.rejects(irPara(ctx, destino, { cavar: false }), SemSaida);
	w.eu = { x: 45.5, y: 64, z: 0.5 };
	await irPara(ctx, destino, { cavar: false });
	assert.ok(!ctx.diario.some((l) => l.includes("contorno por")), ctx.diario.join("; "));
});

test("travou no túnel e agora está na praça, a dez blocos do baú: vai direto, sem a volta de cem blocos", async () => {
	const w = new MundoFalso({ x: 40.5, y: 40, z: 0.5 }, () => -100);
	const ctx = w.contexto();
	const { ir } = ctx.corpo;
	const bau = { x: 0, y: 64, z: 0 };
	ctx.corpo.ir = async () => false;
	await assert.rejects(irPara(ctx, bau, { cavar: false }), SemSaida);
	const vezes = () => ctx.diario.filter((l) => l.includes("contorno por")).length;
	// De volta ao túnel, o beco vale.
	await assert.rejects(irPara(ctx, bau, { cavar: false }), SemSaida);
	assert.equal(vezes(), 1);
	const pedidos: { x: number }[] = [];
	ctx.corpo.ir = async (p) => { pedidos.push(p); return false; };
	w.eu = { x: 10.5, y: 64, z: 0.5 };
	await irPara(ctx, bau, { cavar: false }).catch(() => undefined);
	assert.equal(vezes(), 1);
	assert.ok(pedidos.length > 0);
	ctx.corpo.ir = ir;
});

test("minério embaixo de uma gruta: na segunda vez que não há chão para a escada, larga, e os vizinhos dele ficam para depois", async () => {
	const w = new MundoFalso({ x: 0.5, y: 50, z: 0.5 }, () => 49);
	for (let x = -40; x <= 40; x++) for (let z = -40; z <= 40; z++) for (let y = 34; y <= 48; y++) w.mundo.set(`${x},${y},${z}`, "air");
	const ctx = w.contexto();
	let pedidos = 0;
	// O navegador anda para lá e para cá em cima da gruta e nunca acha a descida.
	ctx.corpo.ir = async (p) => { pedidos++; return p.y >= 49 && pedidos % 2 === 0; };
	const x = await irPara(ctx, { x: 4, y: 32, z: 4 }).then(() => undefined, (e: Error) => e);
	assert.ok(x instanceof SemDescida, String(x));
	assert.equal(ctx.diario.filter((l) => l.includes("oco ou molhado")).length, 2, ctx.diario.join("\n"));
	semDescerEm(ctx, w.eu);
	assert.equal(serve(ctx, { chave: "sem descida", x: 14, z: 4 }), false);
	assert.equal(serve(ctx, { chave: "sem descida", x: 60, z: 4 }), true);
});

test("de pé no caminho de terra, a célula dos pés é a de cima dele", () => {
	assert.deepEqual(pes({ x: 416.5, y: 74.9375, z: -339.5 }), { x: 416, y: 75, z: -340 });
	assert.deepEqual(pes({ x: 0.5, y: 74.5, z: 0.5 }), { x: 0, y: 74, z: 0 });
});

test("o contorno sai do prazo de quem pediu, em vez de somar três minutos a ele", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, () => -100);
	const ctx = w.contexto();
	ctx.corpo.ir = async () => false;
	const longe = { x: 100, y: 64, z: 0 };
	await assert.rejects(irPara(ctx, longe, { cavar: false, prazo: 90 }), SemSaida);
	// Agora os pontos do contorno dão certo, devagar; o destino, não.
	ctx.corpo.ir = async (p) => {
		t.mock.timers.tick(10_000);
		if (noPlano(p, longe) < 3) return false;
		const f = Math.min(1, 10 / (noPlano(p, w.eu) || 1));
		w.eu = { x: w.eu.x + (p.x - w.eu.x) * f, y: 64, z: w.eu.z + (p.z - w.eu.z) * f };
		return true;
	};
	const de = Date.now();
	await assert.rejects(irPara(ctx, longe, { cavar: false, prazo: 90 }), SemSaida);
	assert.ok(Date.now() - de <= 130_000, `levou ${(Date.now() - de) / 1000} s`);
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

/** Um poço de 3 por 3 e 20 de fundo, dentro do que não se cava. O navegador anda aonde dá, mas até o fundo não acha caminho. */
function poco() {
	const w = new MundoFalso({ x: 20.5, y: 64, z: 0.5 }, (x, z) => (Math.abs(x) <= 1 && Math.abs(z) <= 1 ? 43 : 63));
	const ctx = w.contexto();
	proteger(ctx, { dimensao: "overworld", min: { x: -14, y: 20, z: -14 }, max: { x: 14, y: 70, z: 14 } });
	const { ir } = ctx.corpo;
	const pedidos: number[] = [];
	ctx.corpo.ir = async (p, o) => {
		pedidos.push(p.y);
		return p.y >= 62 && ir({ ...p, y: 64 }, { ...o, cavar: false });
	};
	return { w, ctx, pedidos };
}

test("fundo de um poço que não se cava: desiste logo, e a tentativa seguinte nem sai do lugar", async (t) => {
	// Cada consulta ao navegador gasta um segundo do relógio, como no jogo.
	let agora = 1_000_000;
	t.mock.method(Date, "now", () => agora);
	const { w, ctx, pedidos } = poco();
	const { ir } = ctx.corpo;
	ctx.corpo.ir = async (p, o) => { agora += 1_000; return ir(p, o); };
	ctx.respirar = async (ms = 0) => { agora += ms; return false; };
	const tempos: number[] = [];
	for (let vez = 0; vez < 3; vez++) {
		w.eu = { x: 20.5, y: 64, z: 0.5 };
		const antes = agora;
		await assert.rejects(irPara(ctx, { x: 0.5, y: 44.5, z: 0.5 }, { alcance: 3 }), SemSaida);
		tempos.push((agora - antes) / 1000);
	}
	assert.ok(tempos[0]! < 20, `a primeira levou ${tempos[0]} s`);
	const foram = pedidos.length;
	w.eu = { x: 21.5, y: 64, z: 2.5 };
	await assert.rejects(irPara(ctx, { x: 0.5, y: 44.5, z: 0.5 }, { alcance: 3 }), SemSaida);
	assert.equal(pedidos.length, foram, "a repetição não anda");
	assert.ok(tempos[1]! < 3 && tempos[2]! < 3, tempos.join(", "));
});

test("só é fechado o lugar de onde não se sai: escada de mão, rampa, ou poder cavar já bastam", async () => {
	const como = { alcance: 3, cavar: true, empilhar: true };
	const [de, fundo] = [{ x: 20.5, y: 64, z: 0.5 }, { x: 0.5, y: 44.5, z: 0.5 }];
	const obras = [{ dimensao: "overworld", min: { x: -14, y: 20, z: -14 }, max: { x: 14, y: 70, z: 14 } }];
	assert.equal(await semChegada(poco().ctx, de, fundo, como, obras), true);
	assert.equal(await semChegada(poco().ctx, de, fundo, como, []), false, "cavando se chega");
	assert.equal(await semChegada(poco().ctx, de, fundo, { ...como, cavar: false }, []), true);
	const escada = poco();
	for (let y = 44; y <= 63; y++) escada.w.mundo.set(`1,${y},0`, "ladder[facing=west]");
	assert.equal(await semChegada(escada.ctx, de, fundo, como, obras), false, "com escada");
	const rampa = new MundoFalso(de, (x, z) => (Math.abs(z) <= 1 && x >= -1 && x < 20 ? Math.min(63, 43 + Math.max(0, x)) : 63));
	assert.equal(await semChegada(rampa.contexto(), de, fundo, como, obras), false, "pela rampa");
	// Sem saber como é o mundo ali, não se afirma nada.
	const longe = poco();
	const { blocos } = longe.ctx.corpo;
	longe.ctx.corpo.blocos = async (ps) => (await blocos(ps)).map((b) => ({ ...b, carregado: false }));
	assert.equal(await semChegada(longe.ctx, de, fundo, como, obras), false);
});
