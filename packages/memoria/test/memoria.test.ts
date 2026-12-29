import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { confianca, Memoria } from "../src/memoria.ts";

const MIN = 60_000;
const aqui = { x: 0, y: 64, z: 0, dimensao: "overworld" };
function nova() {
	const relogio = { agora: 1_000_000_000_000 };
	return { relogio, m: new Memoria(":memory:", () => relogio.agora) };
}
const ferro = (x: number, extra = {}) => ({ tipo: "recurso" as const, chave: "iron_ore", dimensao: "overworld", x, y: 64, z: 0, ...extra });

test("lembra depois de fechar e abrir de novo", () => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	try {
		const arquivo = join(pasta, "mundo", "m.db");
		const a = new Memoria(arquivo);
		a.lembrar(ferro(10, { quantidade: 7, dados: { blocos: [[10, 64, 0]] } }));
		a.guardar("modo", "ajudante");
		a.fechar();
		const b = new Memoria(arquivo);
		const [l] = b.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui });
		assert.equal(l?.quantidade, 7);
		assert.deepEqual(l?.dados, { blocos: [[10, 64, 0]] });
		assert.equal(b.guardado("modo"), "ajudante");
		b.fechar();
	} finally {
		rmSync(pasta, { recursive: true });
	}
});

test("exemplo do plano: o recente a 40 ganha do antigo e perigoso a 30", () => {
	const { m, relogio } = nova();
	m.lembrar(ferro(-30));
	relogio.agora += 5 * 24 * 60 * MIN;
	m.lembrar({ tipo: "perigo", chave: "spawner", dimensao: "overworld", x: -32, y: 60, z: 0 });
	m.lembrar(ferro(40));
	relogio.agora += 10 * MIN;
	const achados = m.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui });
	assert.deepEqual(achados.map((a) => a.x), [40, -30]);
});

test("esgotado some da busca e volta se for visto de novo", () => {
	const { m } = nova();
	m.lembrar(ferro(5));
	m.lembrar(ferro(50));
	const busca = () => m.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui }).map((a) => a.x);
	m.esgotar(m.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui })[0]!.id);
	assert.deepEqual(busca(), [50]);
	m.lembrar(ferro(5));
	assert.deepEqual(busca(), [5, 50]);
});

test("ver o mesmo lugar atualiza em vez de duplicar, e junta os dados", () => {
	const { m } = nova();
	m.lembrar({ ...ferro(3), tipo: "bau", chave: "chest", dados: { dono: "Ana" } });
	m.lembrar({ ...ferro(3), tipo: "bau", chave: "chest", dados: { itens: { coal: 4 } } });
	assert.equal(m.contar("bau"), 1);
	assert.deepEqual(m.todos("bau", "overworld")[0]!.dados, { dono: "Ana", itens: { coal: 4 } });
});

test("o visto não vira raio-X, e o raio-X vira visto", () => {
	const { m } = nova();
	m.lembrar(ferro(1, { origem: "visto" }));
	m.lembrar(ferro(1, { origem: "raio-x" }));
	m.lembrar(ferro(2, { origem: "raio-x" }));
	m.lembrar(ferro(2, { origem: "visto" }));
	assert.deepEqual(m.todos("recurso", "overworld").map((l) => l.origem), ["visto", "visto"]);
});

test("os blocos vistos não se misturam com os do raio-X, até o veio acabar", () => {
	const { m } = nova();
	const veio = (origem: "visto" | "raio-x", x: number) => m.lembrar(ferro(1, { x, origem, celula: "0,0", quantidade: x, dados: { blocos: [[x, 64, 0]] } }));
	veio("visto", 1);
	veio("raio-x", 9);
	const unico = () => m.todos("recurso", "overworld")[0]!;
	assert.deepEqual([unico().x, unico().quantidade, unico().dados, unico().origem], [1, 1, { blocos: [[1, 64, 0]] }, "visto"]);
	m.esgotar(unico().id);
	veio("raio-x", 9);
	assert.deepEqual([unico().x, unico().origem], [9, "raio-x"]);
});

test("no modo justo o que veio do raio-X não aparece nem entra", () => {
	const { m } = nova();
	m.lembrar(ferro(1, { origem: "raio-x" }));
	m.lembrar(ferro(40, { origem: "visto" }));
	m.lembrar({ tipo: "perigo", chave: "spawner", dimensao: "overworld", x: 0, y: 64, z: 0, origem: "raio-x" });
	const xs = () => m.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui }).map((l) => l.x);
	assert.deepEqual(xs().sort(), [1, 40]);
	assert.ok(m.perigoEm(aqui) > 0);
	m.soVisto = true;
	m.lembrar(ferro(80, { origem: "raio-x" }));
	assert.deepEqual(xs(), [40]);
	assert.equal(m.perigoEm(aqui), 0);
	assert.deepEqual([m.todos("recurso", "overworld").length, m.naCelula("overworld", "recurso", "0,0").length], [1, 0]);
	m.soVisto = false;
	assert.equal(xs().length, 2);
});

test("a confiança cai conforme o tipo", () => {
	const em = (tipo: "bioma" | "bau" | "mob", horas: number) => confianca({ tipo, origem: "visto", vistoUltimo: 0 }, horas * 60 * MIN);
	assert.equal(em("bioma", 1000), 1);
	assert.equal(em("bau", 6), 0.5);
	assert.ok(em("mob", 3) < 0.02);
});

test("não mistura dimensões", () => {
	const { m } = nova();
	m.lembrar({ ...ferro(1), dimensao: "the_nether" });
	assert.equal(m.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui }).length, 0);
});

test("um lote com erro não grava pela metade", () => {
	const { m } = nova();
	assert.throws(() => m.emLote(() => { m.lembrar(ferro(1)); throw new Error("x"); }));
	assert.equal(m.contar(), 0);
});

test("busca em menos de 10 ms com 100 mil registros", () => {
	const { m } = nova();
	const chaves = ["iron_ore", "coal_ore", "oak_log", "diamond_ore", "sand"];
	let s = 7;
	const sorteio = () => (s = (s * 48271) % 2147483647) / 2147483647;
	m.emLote(() => {
		for (let i = 0; i < 100_000; i++) {
			m.lembrar({ tipo: i % 20 ? "recurso" : "perigo", chave: chaves[i % 5]!, dimensao: "overworld", x: Math.round((sorteio() - 0.5) * 8000), y: Math.round(sorteio() * 100), z: Math.round((sorteio() - 0.5) * 8000) });
		}
	});
	assert.ok(m.contar() > 99_000);
	const tempos: number[] = [];
	for (let i = 0; i < 200; i++) {
		const perto = { x: (sorteio() - 0.5) * 8000, y: 64, z: (sorteio() - 0.5) * 8000, dimensao: "overworld" };
		const t = performance.now();
		const r = m.buscar({ tipo: "recurso", chaves: i % 2 ? ["iron_ore"] : ["iron_ore", "coal_ore"], perto });
		tempos.push(performance.now() - t);
		assert.equal(r.length, 5);
	}
	const p95 = tempos.sort((a, b) => a - b)[190]!;
	assert.ok(p95 < 10, `p95 de ${p95.toFixed(1)} ms`);
	console.log(`p95 da busca com 100 mil registros: ${p95.toFixed(2)} ms`);
});
