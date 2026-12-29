import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
	acharLugar, anotarDito, aprender, ultimosDitos, confianca, despreferir, esquecerMarcado, licoes, marcados, marcar, Memoria, preferencias, preferir,
} from "../src/memoria.ts";

const aqui = { x: 0, y: 64, z: 0, dimensao: "overworld" };
const em = (x: number, dimensao = "overworld") => ({ x, y: 64, z: 0, dimensao });
function nova() {
	const relogio = { agora: 1_000_000_000_000 };
	return { relogio, m: new Memoria(":memory:", () => relogio.agora) };
}
async function comPasta(fazer: (pasta: string) => void | Promise<void>): Promise<void> {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	try {
		await fazer(pasta);
	} finally {
		rmSync(pasta, { recursive: true });
	}
}

test("marca, muda e esquece um lugar, sem ligar para acento e maiúscula", () => {
	const { m } = nova();
	marcar(m, "Mina do Zé", em(10), "Ana");
	marcar(m, "mina do ze", em(50), "Bia");
	assert.equal(marcados(m).length, 1);
	assert.equal(marcados(m)[0]!.x, 50);
	assert.deepEqual(marcados(m)[0]!.dados, { nome: "mina do ze", quem: "Bia" });
	marcar(m, "Mina do Zé", em(7, "the_nether"), "Ana");
	assert.deepEqual(marcados(m).map((l) => [l.dimensao, l.x]), [["the_nether", 7]]);
	assert.equal(marcados(m, "overworld").length, 0);
	assert.equal(esquecerMarcado(m, "mina"), 0);
	assert.equal(esquecerMarcado(m, "MINA DO ZÉ"), 1);
	assert.equal(marcados(m).length, 0);
});

test("lugar marcado não perde confiança", () => {
	const c = (vistoUltimo: number) => confianca({ tipo: "marcado", origem: "contado", vistoUltimo }, 1e13);
	assert.equal(c(0), c(1e13));
});

test("acha pelo nome do dono antes do resto, e ignora o que esgotou", () => {
	const { m } = nova();
	m.lembrar({ tipo: "estrutura", chave: "vila", ...em(5) });
	m.lembrar({ tipo: "recurso", chave: "deepslate_iron_ore", ...em(30) });
	m.lembrar({ tipo: "recurso", chave: "iron_ore", ...em(3) });
	m.esgotar(m.buscar({ tipo: "recurso", chaves: ["iron_ore"], perto: aqui })[0]!.id);
	m.lembrar({ tipo: "bau", chave: "chest", ...em(8), dados: { itens: { iron_ingot: 4 } } });
	m.lembrar({ tipo: "bau", chave: "barrel", ...em(2), dados: { itens: { dirt: 4 } } });
	const achar = (termo: string) => acharLugar(m, termo, aqui).map((a) => [a.tipo, a.x]);
	assert.deepEqual(achar("village"), [["estrutura", 5]]);
	assert.deepEqual(achar("vila"), [["estrutura", 5]]);
	assert.deepEqual(achar("iron_ore"), [["recurso", 30], ["bau", 8]]);
	assert.deepEqual(achar("iron_ingot"), [["recurso", 30], ["bau", 8]]);
	assert.deepEqual(acharLugar(m, "iron_ore", aqui, 1).map((a) => a.x), [30]);
	marcar(m, "Vila", em(900), "Ana");
	assert.deepEqual(achar("village"), [["marcado", 900], ["estrutura", 5]]);
	assert.deepEqual(acharLugar(m, "vila", em(0, "the_nether")), []);
	assert.deepEqual(achar("mina velha"), []);
	marcar(m, "mina velha", em(70), "Ana");
	assert.deepEqual(achar("Mina Velha"), [["marcado", 70]]);
	assert.deepEqual(achar("mina"), [["marcado", 70]], "só existe uma mina");
});

test("a base é a dele, a não ser que um dono tenha dado esse nome a outro lugar", () => {
	const { m } = nova();
	assert.deepEqual(acharLugar(m, "base", aqui), []);
	m.guardar("base", em(20));
	assert.deepEqual(acharLugar(m, "base", aqui).map((a) => [a.chave, a.distancia]), [["base", 20]]);
	marcar(m, "casa", em(99), "Ana");
	assert.deepEqual(acharLugar(m, "base", aqui).map((a) => a.x), [99, 20]);
});

test("floresta e madeira valem para qualquer uma", () => {
	const { m } = nova();
	m.lembrar({ tipo: "bioma", chave: "dark_forest", ...em(40) });
	m.lembrar({ tipo: "recurso", chave: "spruce_log", ...em(12) });
	assert.equal(acharLugar(m, "forest", aqui)[0]?.x, 40);
	assert.equal(acharLugar(m, "log", aqui)[0]?.x, 12);
	assert.equal(acharLugar(m, "oak_log", aqui).length, 0);
});

test("preferências: sem repetir, só as últimas, e dá para apagar", () => {
	const { m } = nova();
	preferir(m, "prefiro abeto", "Ana");
	preferir(m, "gosto de janelas grandes", "Bia");
	preferir(m, "Prefiro abeto", "Ana");
	assert.deepEqual(preferencias(m), ["Bia: gosto de janelas grandes", "Ana: Prefiro abeto"]);
	assert.equal(despreferir(m, "prefiro ABETO"), 1);
	assert.equal(despreferir(m, "Bia: gosto de janelas grandes"), 1);
	assert.equal(despreferir(m, "outra"), 0);
	for (let i = 0; i < 30; i++) preferir(m, `gosto ${i}`, "Ana");
	assert.equal(preferencias(m).length, 20);
	assert.equal(preferencias(m).at(-1), "Ana: gosto 29");
});

test("um azar isolado não vira lição; o que se repete vira", () => {
	const { m } = nova();
	aprender(m, "morte:creeper", "creeper mata");
	aprender(m, "queda", "cuidado com altura");
	assert.deepEqual(licoes(m), []);
	aprender(m, "morte:creeper", "creeper já me matou mais de uma vez");
	assert.deepEqual(licoes(m), ["creeper já me matou mais de uma vez"]);
	for (let i = 0; i < 150; i++) aprender(m, `azar ${i}`, "x");
	assert.deepEqual(licoes(m), ["creeper já me matou mais de uma vez"], "a confirmada não sai por excesso de azares");
});

test("cópia de segurança abre sozinha, e só ficam as 3 últimas", () => comPasta(async (pasta) => {
	const relogio = { agora: 1_000_000_000_000 };
	const m = new Memoria(join(pasta, "m.db"), () => relogio.agora);
	const destino = join(pasta, "copias", "m.db");
	let ultima = "";
	for (let i = 0; i < 5; i++) {
		marcar(m, `lugar ${i}`, em(i), "Ana");
		relogio.agora += 60_000;
		ultima = await m.copiar(destino);
	}
	m.fechar();
	assert.equal(readdirSync(join(pasta, "copias")).length, 3);
	const copia = new Memoria(ultima);
	assert.equal(marcados(copia).length, 5);
	copia.fechar();
}));

test("banco da fase 1 abre sem perder nada", () => comPasta((pasta) => {
	const arquivo = join(pasta, "velho.db");
	const velho = new DatabaseSync(arquivo);
	velho.exec(`
		CREATE TABLE lugar (
			id INTEGER PRIMARY KEY,
			tipo TEXT NOT NULL, chave TEXT NOT NULL, dimensao TEXT NOT NULL, celula TEXT NOT NULL,
			x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
			faixa INTEGER GENERATED ALWAYS AS (CAST(floor(x / 128) AS INTEGER)) STORED,
			quantidade INTEGER NOT NULL, origem TEXT NOT NULL, dados TEXT NOT NULL,
			primeiro INTEGER NOT NULL, ultimo INTEGER NOT NULL, esgotado INTEGER NOT NULL DEFAULT 0,
			UNIQUE (dimensao, tipo, chave, celula)
		);
		CREATE TABLE estado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
		INSERT INTO lugar (tipo, chave, dimensao, celula, x, y, z, quantidade, origem, dados, primeiro, ultimo)
			VALUES ('estrutura', 'vila', 'overworld', '1,1', 100, 70, 0, 1, 'visto', '{}', 1, 2);
		INSERT INTO estado VALUES ('base', '{"x":1,"y":2,"z":3,"dimensao":"overworld"}');
	`);
	velho.close();
	const m = new Memoria(arquivo);
	marcar(m, "mina", em(5), "Ana");
	assert.equal(m.contar(), 2);
	assert.equal(acharLugar(m, "village", aqui)[0]?.x, 100);
	assert.equal(acharLugar(m, "base", aqui)[0]?.x, 1);
	m.fechar();
}));

test("achar lugar em menos de 10 ms com 100 mil registros", () => {
	const { m } = nova();
	const tipos = [["recurso", "iron_ore"], ["recurso", "oak_log"], ["bioma", "plains"], ["mob", "cow"], ["perigo", "zombie"], ["recurso", "coal_ore"]] as const;
	let s = 7;
	const sorteio = () => (s = (s * 48271) % 2147483647) / 2147483647;
	m.emLote(() => {
		for (let i = 0; i < 100_000; i++) {
			const [tipo, chave] = tipos[i % tipos.length]!;
			m.lembrar({ tipo, chave, dimensao: "overworld", x: Math.round((sorteio() - 0.5) * 8000), y: 64, z: Math.round((sorteio() - 0.5) * 8000) });
		}
		for (let i = 0; i < 200; i++) m.lembrar({ tipo: "bau", chave: "chest", ...em(i), dados: { itens: { dirt: 1 } } });
		for (let i = 0; i < 50; i++) marcar(m, `lugar ${i}`, em(i), "Ana");
	});
	for (const termo of ["iron_ore", "log", "cow", "forest", "lugar 7", "não existe", "base"]) {
		const tempos: number[] = [];
		for (let i = 0; i < 60; i++) {
			const t = performance.now();
			acharLugar(m, termo, em((sorteio() - 0.5) * 8000));
			tempos.push(performance.now() - t);
		}
		const p95 = tempos.sort((a, b) => a - b)[57]!;
		console.log(`p95 de "${termo}": ${p95.toFixed(2)} ms`);
		assert.ok(p95 < 10, `p95 de ${p95.toFixed(1)} ms para ${termo}`);
	}
});

test("a conversa guarda as últimas, com quem disse e há quanto tempo", () => {
	const m = new Memoria(":memory:");
	const agora = 10_000_000_000;
	assert.deepEqual(ultimosDitos(m), []);
	for (let i = 0; i < 60; i++) anotarDito(m, `frase ${i}`, "Ana", agora - 3 * 3_600_000);
	anotarDito(m, "faço sim", "", agora - 5 * 60_000);
	anotarDito(m, "  ", "Ana", agora);
	assert.deepEqual(ultimosDitos(m, 2, agora), ["há 3 h, Ana: frase 59", "há 5 min, você: faço sim"]);
	assert.equal(ultimosDitos(m, 100, agora).length, 40);
	m.fechar();
});
