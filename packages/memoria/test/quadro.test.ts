import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Memoria, Quadro, VIDA_DA_RESERVA } from "../src/memoria.ts";

function comDois(fazer: (a: Quadro, b: Quadro, relogio: { agora: number }) => void): void {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	const relogio = { agora: 1_000_000 };
	const quadros = ["Ana", "Beto"].map((n) => new Quadro(join(pasta, "equipe", "mundo.db"), n, () => relogio.agora));
	try {
		fazer(quadros[0]!, quadros[1]!, relogio);
	} finally {
		for (const q of quadros) q.fechar();
		rmSync(pasta, { recursive: true, force: true });
	}
}

test("reserva: um só de cada vez, renovada por quem vive e vencida por quem caiu", () => comDois((a, b, relogio) => {
	assert.equal(a.pegar("obra:1"), true);
	assert.equal(a.pegar("obra:1"), true, "a minha eu pego de novo");
	assert.equal(b.pegar("obra:1"), false);
	assert.deepEqual([...b.alheias()], [["obra:1", "Ana"]]);
	assert.equal(a.alheias().size, 0);
	relogio.agora += VIDA_DA_RESERVA - 1;
	a.renovar();
	relogio.agora += VIDA_DA_RESERVA - 1;
	assert.equal(b.pegar("obra:1"), false, "Ana está viva");
	relogio.agora += 2;
	a.renovar();
	assert.equal(b.pegar("obra:1"), true, "Ana caiu, e não vale renovar depois de vencida");
	assert.equal(a.pegar("obra:1"), false);
}));

test("soltar: só as minhas, e só as daquele tipo", () => comDois((a, b) => {
	a.pegar("area:1");
	a.pegar("area:2");
	a.pegar("obra:1");
	b.pegar("area:3");
	a.soltar("area:");
	assert.equal(b.alheias().size, 3, "o nome tem de ser inteiro: 1,64,1 não solta 1,64,10");
	a.soltarTodas("area:");
	assert.deepEqual([...b.alheias().keys()], ["obra:1"]);
	assert.deepEqual([...a.alheias().keys()], ["area:3"]);
}));

test("o que um viu, o outro fica sabendo; a notícia velha não apaga a nova nem fica indo e voltando", () => comDois((a, b, relogio) => {
	const [ma, mb] = [new Memoria(":memory:", () => relogio.agora), new Memoria(":memory:", () => relogio.agora)];
	const ferro = { tipo: "recurso", chave: "iron_ore", dimensao: "overworld", x: 10, y: 20, z: 30, celula: "0,1,1", quantidade: 5 } as const;
	const trocar = () => [a.trocar(ma, new Set(["1,64,1"])), b.trocar(mb, new Set())];
	ma.lembrar(ferro);
	ma.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 1, y: 64, z: 1, dados: { itens: { dirt: 3 } } });
	ma.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 9, y: 64, z: 9 });
	ma.lembrar({ tipo: "marcado", chave: "mina", dimensao: "overworld", x: 5, y: 64, z: 5 });
	assert.deepEqual(trocar()[1], ["1,64,1"], "só o baú da equipe");
	assert.equal(mb.todos("recurso")[0]?.quantidade, 5);
	assert.equal(mb.todos("marcado").length, 0);
	assert.deepEqual(mb.todos("bau").map((l) => l.dados), [{ itens: { dirt: 3 } }]);

	relogio.agora += 1000;
	mb.esgotar(mb.todos("recurso")[0]!.id);
	trocar();
	trocar();
	assert.equal(ma.todos("recurso")[0]?.esgotado, true);
	assert.equal(mb.todos("recurso")[0]?.esgotado, true);
	relogio.agora += 1000;
	ma.lembrar({ ...ferro, quantidade: 2 });
	trocar();
	trocar();
	assert.deepEqual([ma, mb].map((m) => m.todos("recurso")[0]).map((l) => [l?.quantidade, l?.esgotado]), [[2, false], [2, false]]);
	assert.deepEqual(trocar(), [[], []], "sem novidade, nada muda");
	for (const m of [ma, mb]) m.fechar();
}));

test("passar ao lado de um baú não traz de volta o que um colega já tirou dele", () => comDois((a, b, relogio) => {
	const [ma, mb] = [new Memoria(":memory:", () => relogio.agora), new Memoria(":memory:", () => relogio.agora)];
	const bau = { tipo: "bau", chave: "chest", dimensao: "overworld", x: 1, y: 64, z: 1 } as const;
	const meus = new Set(["1,64,1"]);
	const trocar = () => { a.trocar(ma, meus); b.trocar(mb, meus); a.trocar(ma, meus); };
	ma.lembrar({ ...bau, dados: { itens: { cherry_planks: 2 } } });
	trocar();
	relogio.agora += 1000;
	// Beto abre e leva as tábuas; logo depois Ana só passa por perto.
	mb.esquecer(mb.todos("bau")[0]!.id);
	mb.lembrar({ ...bau, dados: { itens: {} } });
	relogio.agora += 1000;
	ma.lembrar(bau);
	trocar();
	assert.deepEqual([ma, mb].map((m) => m.todos("bau")[0]?.dados), [{ itens: {} }, { itens: {} }]);
	for (const m of [ma, mb]) m.fechar();
}));

test("baú que saiu do lugar: os outros ficam sabendo sem ir lá, e quem põe outro ali começa do zero", () => comDois((a, b, relogio) => {
	const [ma, mb] = [new Memoria(":memory:", () => relogio.agora), new Memoria(":memory:", () => relogio.agora)];
	const bau = { tipo: "bau", chave: "chest", dimensao: "overworld", x: 1, y: 64, z: 1 } as const, meus = new Set(["1,64,1"]);
	ma.lembrar({ ...bau, dados: { itens: { bread: 9 }, relento: true } });
	a.trocar(ma, meus);
	assert.deepEqual(b.trocar(mb, new Set()), ["1,64,1"]);
	relogio.agora += 1000;
	// Ana o leva embora: já nem é mais dela.
	ma.esquecer(ma.todos("bau")[0]!.id);
	ma.lembrar({ ...bau, dados: { itens: {} } });
	ma.esgotar(ma.todos("bau")[0]!.id);
	a.trocar(ma, new Set());
	assert.deepEqual(b.trocar(mb, meus), [], "não é um baú novo para ele");
	assert.deepEqual(mb.todos("bau").map((l) => [l.esgotado, l.dados]), [[true, { itens: {} }]]);
	relogio.agora += 1000;
	mb.lembrar({ ...bau, dados: { itens: { coal: 1 } } });
	b.trocar(mb, meus);
	assert.deepEqual(a.trocar(ma, new Set()), ["1,64,1"]);
	assert.deepEqual(ma.todos("bau").map((l) => [l.esgotado, l.dados.itens]), [[false, { coal: 1 }]]);
	for (const m of [ma, mb]) m.fechar();
}));

test("milhares de lembranças passam aos poucos, sem faltar nenhuma", () => comDois((a, b, relogio) => {
	const [ma, mb] = [new Memoria(":memory:", () => relogio.agora), new Memoria(":memory:", () => relogio.agora)];
	for (let i = 0; i < 1300; i++) {
		if (i % 90 === 0) relogio.agora++;
		ma.lembrar({ tipo: "recurso", chave: "coal_ore", dimensao: "overworld", x: i * 16, y: 40, z: 0 });
	}
	for (let i = 0; i < 6; i++) {
		a.trocar(ma, new Set());
		b.trocar(mb, new Set());
	}
	assert.equal(mb.contar("recurso"), 1300);
	for (const m of [ma, mb]) m.fechar();
}));

test("caixas das construções valem para todos", () => comDois((a, b) => {
	const casa = { dimensao: "overworld", min: { x: 0, y: 0, z: 0 }, max: { x: 5, y: 5, z: 5 } };
	a.caixas([casa]);
	assert.deepEqual(b.caixas([]), { valem: [casa], retiradas: [] });
	// Um dono liberou: quem ainda a tinha não a traz de volta, até alguém pedir de novo.
	a.decidir([casa], false);
	assert.deepEqual(b.caixas([casa]), { valem: [], retiradas: [JSON.stringify(casa)] });
	b.decidir([casa], true);
	assert.deepEqual(a.caixas([]), { valem: [casa], retiradas: [] });
}));

test("cada um sabe onde estão os outros, enquanto derem sinal", () => comDois((a, b, relogio) => {
	assert.deepEqual(a.colegas(), []);
	b.estou({ dimensao: "overworld", x: -3550.5, y: 90, z: 580.5 });
	a.estou({ dimensao: "overworld", x: 0, y: 64, z: 0 });
	assert.deepEqual(a.colegas(), [{ nome: "Beto", dimensao: "overworld", x: -3550.5, y: 90, z: 580.5 }]);
	relogio.agora += 21_000;
	assert.deepEqual(a.colegas(), [], "quem sumiu pode estar em qualquer lugar");
}));
