import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { socorros } from "../src/socorros.ts";
import { pastas } from "./ajuda.ts";

function cenario(t: TestContext) {
	const p = pastas(t), onde = { dados: p.dados, raiz: join(dirname(p.dados), "raiz") };
	const por = (arquivo: string, ...linhas: (object | string)[]) => { mkdirSync(dirname(arquivo), { recursive: true }); for (const l of linhas) appendFileSync(arquivo, `${typeof l === "string" ? l : JSON.stringify(l)}\n`); };
	return { onde, por, teste: join(onde.raiz, "run", "teste") };
}
const relatorio = (o: object = {}) => ({
	quando: "2026-12-30T12:00:00.000Z", golem: "Golem2", causa: "buraco", problema: "caí num buraco em (1 2 3)", servico: "pegar areia", onde: { x: 1, y: 2, z: 3 }, desfecho: "resolveu", segundos: 40, codigo: "tapar o buraco",
	rodadas: [{ ideia: "Vou subir.", gestos: [{ gesto: { tipo: "andar", x: 5, y: 6, z: 7 }, deu: "ok" }, { gesto: { tipo: "esperar", segundos: 2 }, deu: "não: cansou" }] }], ...o,
});

test("sem nada, as duas listas vêm vazias", (t) => {
	const { onde } = cenario(t);
	assert.deepEqual(socorros("golem", onde), { socorros: [], erros: [] });
	assert.deepEqual(socorros("testes", onde), { socorros: [], erros: [] });
});

test("cada socorro diz o que prendia, o que a IA fez e a regra; linha pela metade não atrapalha", (t) => {
	const { onde, por } = cenario(t);
	por(join(onde.dados, "socorros.jsonl"), relatorio({ golem: "Golem" }), relatorio({ golem: "Golem", quando: "2026-12-30T13:00:00.000Z", desfecho: "desistiu" }), '{"quando":"2026-12');
	const { socorros: l } = socorros("golem", onde);
	assert.deepEqual(l.map((s) => [s.desfecho, s.vezes, s.regra]), [["desistiu", 2, "tapar o buraco"], ["resolveu", 2, "tapar o buraco"]]);
	assert.deepEqual(l[0]!.passos, [{ ideia: "Vou subir.", gestos: [{ texto: "andou até (5 6 7)", deu: true }, { texto: "esperou 2 s", deu: false, motivo: "cansou" }] }]);
});

test("o teste e a cópia guardada dele contam um socorro só", (t) => {
	const { onde, por, teste } = cenario(t);
	for (const p of ["ensaio-210", "base-abc-210"]) por(join(teste, p, "golem2", "socorros.jsonl"), relatorio());
	assert.deepEqual(socorros("testes", onde).socorros.map((s) => s.mundo).length, 1);
	assert.equal(socorros("golem", onde).socorros.length, 0);
});

test("do vigia, só o que foi confirmado", (t) => {
	const { onde, por, teste } = cenario(t);
	const erro = { quando: "2026-12-30T12:00:00.000Z", vaga: 210, golem: "Golem", erro: "andou em círculos", causa: "sem rota", regra: "desistir", prova: "x", gravidade: 2 };
	por(join(teste, "vigia", "apontamentos.jsonl"), { ...erro, procede: true }, { ...erro, erro: "alarme falso", procede: false }, { ...erro, erro: "sem conferir" }, "{");
	assert.deepEqual(socorros("testes", onde).erros.map((e) => [e.erro, e.gravidade]), [["andou em círculos", 2]]);
	assert.deepEqual(socorros("golem", onde).erros, []);
});
