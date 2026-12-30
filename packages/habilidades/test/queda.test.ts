import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bloco, Estado, Pos } from "@golem/corpo";
import type { Contexto } from "../src/contexto.ts";
import { subirCavando } from "../src/galeria.ts";
import { aguardarTrajeto } from "../src/mover.ts";
import { Freio, picoDe } from "../src/queda.ts";
import { Reflexos } from "../src/sobreviver.ts";

/**
 * O corpo com a física do jogo, tique a tique, e um navegador que corre para +z sem olhar onde pisa.
 * `chao(z)` é a altura dos pés em cada fileira.
 */
function encosta(chao: (z: number) => number, { vida = 20, inimigo = undefined as undefined | { tipo: string; z: number }, caminho = true, daqui = -5.5, passo = (_z: number): string => "fall" } = {}) {
	const e = { x: 0.5, y: chao(Math.floor(daqui)), z: daqui, vy: 0, vz: 0, noChao: true };
	let nav = !inimigo;
	let teclas = { frente: false, agachar: false, pular: false };
	let rumo = 1;
	let pico = e.y;
	let resto = 0;
	const quedas: number[] = [];
	const embaixo = (z: number) => Math.max(chao(Math.floor(z - 0.3)), chao(Math.floor(z + 0.3)));
	let tiques = 0;
	/** O jogo só levanta o corpo no tique seguinte ao de soltar a tecla. */
	let agachado = false;
	const tique = () => {
		tiques++;
		agachado = teclas.agachar;
		if (teclas.pular && e.noChao) Object.assign(e, { vy: 0.42, noChao: false });
		const frente = nav ? 1 : teclas.frente ? rumo : 0;
		e.vz += frente * (e.noChao ? 0.127 : 0.0255) * (teclas.agachar ? 0.3 : 1);
		let z = e.z + e.vz;
		if (embaixo(z) > e.y + 0.01) { z = e.z; e.vz = 0; }
		if (teclas.agachar && e.noChao && embaixo(z) < e.y - 0.6) { z = e.z; e.vz = 0; }
		e.z = z;
		const y = e.y + e.vy;
		const topo = embaixo(e.z);
		if (y <= topo) {
			if (!e.noChao) quedas.push(pico - topo);
			Object.assign(e, { y: topo, vy: 0, noChao: true });
			pico = topo;
		} else {
			Object.assign(e, { y, noChao: false });
			pico = Math.max(pico, y);
		}
		e.vy = (e.vy - 0.08) * 0.98;
		e.vz *= e.noChao ? 0.546 : 0.91;
		if (e.z > 12) nav = false;
	};
	const corpo = {
		estado: async () => ({ x: e.x, y: e.y, z: e.z, vida, vidaMaxima: 20, fome: 20, ar: 300, dimensao: "overworld", noChao: e.noChao, naAgua: false }) as Estado,
		inventario: async () => (inimigo?.tipo === "skeleton" ? [{ espaco: 0, item: "iron_sword", quantidade: 1 }] : []), selecionar: async () => {},
		navegacao: async () => ({ ativa: nav, estado: nav ? "" : "reached", restante: 9, distancia: 12 - e.z, movimento: passo(e.z) }),
		parar: async () => { nav = false; }, fechar: async () => {}, vestido: async () => [], atacar: async () => false,
		ir: async () => nav = caminho,
		entidades: async () => (inimigo && tiques < 80 ? [{ ...inimigo, uuid: "m", especie: "hostile", x: 0.5, y: e.y, distancia: Math.abs(inimigo.z - e.z), vida: 20 }] : []),
		olhar: async (p: Pos) => { rumo = (p.z - e.z) / Math.hypot(p.x - e.x, p.z - e.z); },
		teclas: async (t: Partial<typeof teclas>) => { teclas = { frente: t.frente ?? false, agachar: t.agachar ?? false, pular: t.pular ?? false }; },
		blocos: async (ps: readonly Pos[]) => ps.map((p) => {
			const cheio = p.y < chao(p.z);
			return { ...p, carregado: true, id: cheio ? "stone" : "air", estado: "", ar: !cheio, altura: cheio ? 1 : 0, dureza: 1 } satisfies Bloco;
		}),
	};
	const ctx = { corpo, jogo: { receitasDe: () => [] }, memoria: { guardado: () => undefined, todos: () => [] }, registrar: () => {}, respirar: async (ms = 100) => {
		// Fora do papel, cada pedido ao jogo também leva um quadro.
		for (resto += ms + 30; resto >= 50; resto -= 50) tique();
		return false;
	} } as unknown as Contexto;
	return { ctx, e, quedas, agachado: () => agachado, andar: () => { nav = e.z < 12; }, parar: () => { nav = false; }, tiques: () => tiques };
}

test("descendo a encosta, não junta duas quedas em uma", async () => {
	// Medido em (150 26 -33) da semente 4242: o degrau do meio tem um bloco de largura, e correndo ele passava por cima.
	for (const chao of [(z: number) => (z < 0 ? 66 : z < 1 ? 63 : 60), (z: number) => 80 - 2 * Math.max(0, Math.min(9, z + 1))]) {
		const m = encosta(chao);
		const freio = new Freio();
		for (let i = 0; i < 12 && m.e.z < 11; i++) {
			await aguardarTrajeto(m.ctx, 30, { freio });
			assert.equal(m.agachado(), false, "agachado ele não abre um baú");
			await freio.preparar(m.ctx);
			m.andar();
			// O pedido de caminho e a primeira leitura levam uns tiques, e nesse meio-tempo ele já corre.
			await m.ctx.respirar(100);
		}
		assert.ok(m.e.z > 11, "chegou ao pé do morro");
		assert.ok(Math.max(...m.quedas) <= 3.1, `caiu ${m.quedas.join(", ")}`);
	}
});

test("caminho perdido na descida, que manda andar para o vazio: para na beira e pede outro", async () => {
	// Visto em (145 30 -40) da semente 4242: o passo seguinte era plano, e embaixo havia 16 blocos de ar.
	const m = encosta((z) => (z < -4 ? 66 : z < 0 ? 64 : 48), { passo: (z) => (z < -2 ? "fall" : "walk") });
	assert.equal(await aguardarTrajeto(m.ctx, 30), "freio");
	assert.deepEqual([m.quedas, m.e.y], [[2], 64]);
	assert.ok(m.e.z < 0.1, `parou na quina: ${m.e.z}`);
});

test("o caminho insiste em descer um paredão: não pula nem na quinta vez, e conta cada uma", async () => {
	const m = encosta((z) => (z < -4 ? 66 : z < 0 ? 64 : 48)), freio = new Freio();
	for (let vez = 0; vez < 5; vez++) {
		await aguardarTrajeto(m.ctx, 10, { freio });
		assert.ok(m.e.y === 64 && m.quedas.every((q) => q <= 2), `na vez ${vez + 1} caiu ${m.quedas.join(", ")}`);
		await freio.preparar(m.ctx);
		await m.ctx.corpo.ir({ x: 0.5, y: 48, z: 9 });
	}
	assert.ok(freio.abismos >= 3, `contou ${freio.abismos}`);
});

test("em cima da torre que ele empilhou, o caminho novo não o leva correndo para fora dela", async () => {
	const m = encosta((z) => (z >= -1 && z < 0 ? 75 : 63), { daqui: -0.5 }), freio = new Freio();
	m.parar();
	await freio.ver(m.ctx, await m.ctx.corpo.estado(), "pillar");
	await freio.preparar(m.ctx);
	await m.ctx.corpo.ir({ x: 0.5, y: 63, z: 9 });
	// O que o jogo demora até a primeira leitura.
	await m.ctx.respirar(300);
	await aguardarTrajeto(m.ctx, 10, { freio });
	assert.ok(m.e.y === 75, `caiu para ${m.e.y}`);
});

test("subindo em escada com um vão depois do degrau, não passa reto por cima dele", async () => {
	// Medido em (47 44 -189) da semente 2026: 13 blocos.
	for (const daqui of [-0.7, -0.5, -0.35]) {
		const m = encosta((z) => (z < 0 ? 44 : z < 1 ? 45 : 31), { daqui, caminho: false });
		m.parar();
		await subirCavando(m.ctx, 1, { x: 0.5, y: 60, z: 30 });
		for (let i = 0; i < 20; i++) await m.ctx.respirar(100);
		assert.ok(m.e.y === 45 && m.quedas.every((q) => q <= 1), `de ${daqui}: y ${m.e.y}, z ${m.e.z.toFixed(2)}, quedas ${m.quedas.join(", ")}`);
	}
});

test("a queda que não machuca segue sem parar", async () => {
	for (const chao of [(z: number) => 70 - Math.max(0, Math.min(6, Math.floor(z / 2))), (z: number) => (z < 0 ? 66 : 63)]) {
		const m = encosta(chao);
		assert.equal(await aguardarTrajeto(m.ctx, 30), "reached");
		assert.ok(m.tiques() < 90, `levou ${m.tiques()} tiques`);
	}
});

test("lutando ou fugindo, não corre para fora da beira", async () => {
	const abismo = (z: number) => (z < 0 ? 66 : 50);
	const casos = [
		{ inimigo: { tipo: "skeleton", z: 7 }, daqui: -1.5 }, // Do outro lado do vão.
		{ inimigo: { tipo: "creeper", z: -4 }, daqui: -1.5, caminho: false }, // Sem caminho, é na corrida.
		{ inimigo: { tipo: "creeper", z: -11 }, daqui: -8.5, caminho: false }, // A beira está depois do que ele olhou ao partir.
		{ inimigo: { tipo: "creeper", z: -8 }, daqui: -5.5, caminho: false },
	];
	for (const caso of casos) {
		const m = encosta(abismo, caso);
		assert.equal(await new Reflexos(m.ctx).agir(), true);
		for (let i = 0; i < 20; i++) await m.ctx.respirar(50);
		// Cada pulo da corrida também acaba em 1,25 de descida.
		assert.ok(m.e.y === 66 && m.quedas.every((q) => q < 1.3), `${caso.inimigo.tipo} de ${caso.daqui}: y ${m.e.y}, z ${m.e.z.toFixed(2)}`);
	}
	const m = encosta((z) => (z < 0 ? 66 : z < 1 ? 63 : 60), { inimigo: { tipo: "creeper", z: -9 }, vida: 9 });
	await new Reflexos(m.ctx).agir();
	for (let i = 0; i < 20; i++) await m.ctx.respirar(50);
	assert.ok(m.quedas.length > 0 && Math.max(...m.quedas) <= 3.1, `caiu ${m.quedas.join(", ")}`);
});

test("acha de onde a queda começou por duas leituras no ar", () => {
	// Do pé em 26: 25,54 e, três tiques depois, 24,41.
	assert.ok(Math.abs(picoDe(25.54, 24.41, 3) - 26) < 0.1);
	assert.ok(Math.abs(picoDe(28.92, 28.54, 2) - 29) < 0.1);
});
