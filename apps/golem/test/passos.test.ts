import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Pos } from "@golem/corpo";
import { CorpoContado } from "../src/ocioso.ts";
import { alarmesDe, emMovimento, lerPassos, Passos, temposEntre } from "../src/passos.ts";
import { comGerente, mundoVazio } from "./mundo.ts";

const novo = () => join(mkdtempSync(join(tmpdir(), "golem-passos-")), "passos.jsonl");
const T0 = new Date(2026, 11, 30, 14, 0, 0).getTime();

/** Uma olhada a cada 5 s, como o Gerente faz. */
async function viver(p: Passos, de: number, segundos: number, onde: (s: number) => Pos, gestos: (s: number) => number = () => 0, espera?: string): Promise<void> {
	for (let s = de; s < de + segundos; s += 5) await p.olhar(T0 + s * 1000, onde(s), gestos(s), async () => espera);
}

test("quem só anda conta como andando; quem para, trabalha ou espera, cada um na sua conta", async () => {
	const arquivo = novo(), p = new Passos(arquivo);
	await viver(p, 0, 120, (s) => ({ x: s * 4, y: 64, z: 0 }));
	await viver(p, 120, 120, () => ({ x: 476, y: 64, z: 0 }));
	await viver(p, 240, 60, () => ({ x: 476, y: 64, z: 0 }), (s) => s - 240);
	await viver(p, 300, 65, () => ({ x: 476, y: 64, z: 0 }), () => 55, "bread sai da fornalha em 40 s");
	const t = temposEntre(lerPassos(arquivo), T0, T0 + 360_000);
	assert.deepEqual([t.andando, t.parado, t.paradoLongo, t.trabalhando, t.esperando].map((x) => Math.round(x / 10)), [12, 12, 12, 6, 6], JSON.stringify(t));
	assert.ok(Math.abs(t.andou - 476) < 1);
	assert.deepEqual([...t.motivos.keys()], ["bread sai da fornalha em N s"]);
	const em = (de: number, ate: number) => emMovimento(temposEntre(lerPassos(arquivo), T0 + de * 1000, T0 + ate * 1000));
	assert.deepEqual([em(0, 100), em(130, 230), em(250, 290), em(5_000, 5_100)], [true, false, true, undefined]);
});

test("quem dá uma volta e chega ao mesmo lugar andou; quem vai de /tp não", async () => {
	const arquivo = novo(), p = new Passos(arquivo);
	// A cada olhada numa ponta: de dez em dez segundos ele está sempre no mesmo lugar.
	await viver(p, 0, 60, (s) => ({ x: s % 10 ? 20 : 0, y: 64, z: 0 }));
	assert.equal(temposEntre(lerPassos(arquivo), T0, T0 + 50_000).andando, 50);
	const outro = novo(), q = new Passos(outro);
	await viver(q, 0, 60, (s) => ({ x: s < 30 ? 0 : 300, y: 64, z: 0 }));
	const t = temposEntre(lerPassos(outro), T0, T0 + 50_000);
	assert.deepEqual([t.andou, t.andando, t.parado], [0, 0, 50]);
});

test("o arquivo não passa do tamanho, um buraco na gravação não vira tempo parado, e disco com erro não derruba", async () => {
	const arquivo = novo(), p = new Passos(arquivo, 2_000);
	await viver(p, 0, 2_000, () => ({ x: 0, y: 64, z: 0 }));
	assert.ok(statSync(arquivo).size <= 2_000 && statSync(`${arquivo}.1`).size <= 2_000);
	const b = novo(), q = new Passos(b);
	await viver(q, 0, 30, () => ({ x: 0, y: 64, z: 0 }));
	await viver(q, 600, 30, () => ({ x: 0, y: 64, z: 0 }));
	const t = temposEntre(lerPassos(b), T0, T0 + 620_000);
	assert.deepEqual([t.parado, t.semRegistro], [40, 580]);
	await new Passos(join(tmpdir(), "pasta-que-nao-existe", "x.jsonl")).olhar(T0, { x: 0, y: 0, z: 0 }, 0, async () => undefined);
});

test("alarmesDe: os do próprio Golem, os da ronda e os do chefe que tira o serviço sem dizer de quem", () => {
	const l = [
		"  10.0  [chefe] 14:00:00  Golem2 fica com: cuidar: bosque (já deu tempo de crescer)",
		" 300.0  [Golem3] 14:05:00  parado há tempo em (1 2 3): 63 s sem sair do lugar nem mudar nada, fazendo: casa 3 (vida 20)",
		" 400.0  [chefe] 14:06:40  de volta para a fila: cuidar: bosque (estava parado no bosque há 4 minutos, e a mina dá a pedra)",
		" 500.0  [chefe] 14:08:20  ronda: Golem está preso no bosque há 8 minutos com 195 troncos, enquanto as casas esperam.",
		" 510.0  [Golem] 14:08:30  espero em (1 2 3): o dia clarear",
	];
	assert.deepEqual(alarmesDe(l, T0 + 600_000).map((a) => [a.golem, a.de, a.dura, (a.quando - T0) / 1000]), [["Golem3", "ele", 63, 300], ["Golem2", "chefe", 240, 400], ["Golem", "chefe", 480, 500]]);
});

test("CorpoContado: golpes e usos contam só para medir, e insistir na mesma cama conta uma vez", async () => {
	const c = new CorpoContado(mundoVazio().corpo);
	for (let i = 0; i < 5; i++) await c.usarEm({ x: 1, y: 64, z: 1 }).catch(() => undefined);
	await c.atacar("x").catch(() => undefined);
	assert.deepEqual([c.usos, c.mexidos], [2, 0]);
});

test("o Gerente grava os passos quando mandam, e diz por que está quieto", async (t) => {
	const arquivo = novo(), real = Date.now;
	let salto = 0;
	t.mock.method(Date, "now", () => real() + salto);
	try {
		await comGerente("ajudante", 0, async () => { for (let i = 0; i < 12; i++) { salto += 5_000; await dormir(200); } }, { passos: arquivo });
	} finally {
		t.mock.restoreAll();
	}
	const ps = lerPassos(arquivo);
	assert.ok(ps.length >= 4, readFileSync(arquivo, "utf8"));
	assert.equal(ps.at(-1)!.espera, "sem serviço");
});
