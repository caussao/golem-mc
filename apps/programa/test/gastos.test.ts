import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Chamada } from "@golem/cerebro";
import { arquivosDeUso, desdeQuando, gastos, resumir } from "../src/gastos.ts";
import { pastas } from "./ajuda.ts";

const chamada = (o: Partial<Chamada> = {}): Chamada => ({
	quando: Date.now(), papel: "triagem", modelo: "claude-sonnet-5-6", ms: 1000, entrada: 100, cache: 40, saida: 10, pensou: 2, valor: 0.01, fim: "ok", pergunta: "oi", resposta: "olá", ...o,
});

test("soma por papel e modelo, e a falha não entra no tempo", () => {
	const r = resumir([
		chamada({ ms: 1000, quando: 1 }), chamada({ ms: 9000, quando: 3 }), chamada({ ms: 2000, quando: 2 }), chamada({ ms: 60_000, fim: "prazo", valor: 0, quando: 4 }),
		chamada({ papel: "arquiteto", modelo: "claude-opus-5-6", ms: 200_000, valor: 0.5, quando: 5 }),
	]);
	assert.deepEqual(r.linhas.map((l) => [l.papel, l.chamadas, l.falhas, l.mediana, l.pior]), [["arquiteto", 1, 0, 200_000, 200_000], ["triagem", 4, 1, 2000, 9000]]);
	assert.deepEqual([r.linhas[1]!.entrada, r.linhas[1]!.cache, r.linhas[1]!.saida, r.linhas[1]!.pensou], [400, 160, 40, 8]);
	assert.equal(r.total.chamadas, 5);
	assert.ok(Math.abs(r.total.valor - 0.53) < 1e-9);
	assert.deepEqual(r.ultimas.map((c) => c.quando), [5, 4, 3, 2, 1]);
});

test("sem chamadas, tudo é zero", () => {
	const r = resumir([]);
	assert.deepEqual([r.linhas, r.ultimas, r.total.chamadas, r.total.mediana, r.total.pior], [[], [], 0, 0, 0]);
});

test("hoje começa à meia-noite, e a semana tem 7 dias", () => {
	const agora = new Date(2026, 11, 29, 15, 30).getTime();
	assert.equal(desdeQuando("hoje", agora), new Date(2026, 11, 29).getTime());
	assert.equal(agora - desdeQuando("semana", agora), 7 * 86_400_000);
	assert.equal(desdeQuando("tudo", agora), 0);
});

test("o Golem e os testes ficam separados, e a IA de mentira fica de fora", (t) => {
	const { dados } = pastas(t);
	const raiz = join(dados, "..");
	const provas = join(raiz, "run", "teste", "vida");
	mkdirSync(dados, { recursive: true });
	mkdirSync(provas, { recursive: true });
	const linha = (pergunta: string, quando = Date.now()) => `${JSON.stringify(chamada({ pergunta, quando }))}\n`;
	writeFileSync(join(dados, "gasto-uso.jsonl"), `${linha("velha", 1000)}estragada\n${linha("do golem")}`);
	writeFileSync(join(provas, "gasto-5-uso.jsonl"), linha("da prova"));
	writeFileSync(join(provas, "gasto-mentira-uso.jsonl"), linha("de mentira"));
	const de = (quem: "golem" | "testes", periodo: "hoje" | "tudo") => gastos(quem, periodo, { dados, raiz }).ultimas.map((c) => c.pergunta);
	assert.deepEqual([de("golem", "hoje"), de("golem", "tudo"), de("testes", "tudo")], [["do golem"], ["do golem", "velha"], ["da prova"]]);
	assert.deepEqual(arquivosDeUso("testes", { dados, raiz: join(raiz, "nada") }), []);
});

test("os ensaios da vila contam, o chefe e cada Golem em separado, e a cópia guardada não conta de novo", (t) => {
	const { dados } = pastas(t);
	const raiz = join(dados, ".."), teste = join(raiz, "run", "teste");
	const por = (pasta: string, ...cs: Chamada[]) => { mkdirSync(join(teste, pasta), { recursive: true }); writeFileSync(join(teste, pasta, "gasto-uso.jsonl"), cs.map((c) => `${JSON.stringify(c)}\n`).join("")); };
	const [a, b, c, d] = [1, 2, 3, 4].map((i) => chamada({ ms: i * 1000 })) as [Chamada, Chamada, Chamada, Chamada];
	por("ensaio-210/chefe", a, b);
	por("ensaio-210/golem2", c);
	por("base-abc/ensaio-210/chefe", a, b);
	por("base-abc-200/chefe", d);
	por("servidor210/chefe", chamada({ ms: 9 }));
	const g = gastos("testes", "tudo", { dados, raiz });
	assert.deepEqual([g.total.chamadas, g.quem.map((q) => [q.papel, q.chamadas])], [4, [["Chefe", 3], ["Golem2", 1]]]);
});
