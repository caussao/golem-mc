import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { arquivoDeUso, lerConfigIA, lerUso, type SemIA } from "../src/index.ts";
import { ambienteDoPlano } from "../src/plano.ts";
import { criar, fala, pasta, revisao } from "./falso.ts";

/** Um programa que anota como foi chamado e responde o combinado, como `claude -p`. */
function claudeFalso(linha: object | string, espera = 0) {
	const p = pasta();
	const visto = join(p, "visto.json");
	const programa = join(p, "claude.mjs");
	writeFileSync(programa, `import { writeFileSync, readFileSync } from "node:fs";
const entrada = readFileSync(0, "utf8"), a = process.argv.slice(2);
writeFileSync(${JSON.stringify(visto)}, JSON.stringify({ a, entrada, sistema: readFileSync(a[a.indexOf("--system-prompt-file") + 1], "utf8"), chave: process.env.ANTHROPIC_API_KEY ?? null }));
setTimeout(() => console.log('{"type":"system"}\\n' + ${JSON.stringify(typeof linha === "string" ? linha : JSON.stringify(linha))}), ${espera});`);
	return { programa: [process.execPath, programa], visto: () => JSON.parse(readFileSync(visto, "utf8")) as { a: string[]; entrada: string; sistema: string; chave: string | null } };
}
const plano = (resto: object = {}) => lerConfigIA({ plano: true, ...resto });
const certo = (valor: unknown) => ({ type: "result", subtype: "success", is_error: false, stop_reason: "tool_use", structured_output: valor, usage: { input_tokens: 1000, output_tokens: 200 } });
const VEM = { complexa: false, ordens: [{ tipo: "vem" }] };

test("plano: pergunta ao Claude Code sem ferramentas e sem a chave da API", async () => {
	const f = claudeFalso(certo(VEM));
	const c = criar("", { config: plano(), programa: f.programa });
	assert.deepEqual(await c.entender(fala("chega mais")), [{ tipo: "vem" }]);
	const { a, entrada, sistema, chave } = f.visto();
	const de = (o: string) => a[a.indexOf(o) + 1];
	assert.deepEqual([de("--model"), de("--effort"), de("--tools"), de("--setting-sources"), chave], ["claude-sonnet-5-6", "low", "", "", null]);
	assert.equal(JSON.parse(de("--json-schema")!).type, "object");
	assert.match(entrada, /chega mais/);
	assert.match(sistema, /Golem/);
	assert.ok(c.gasto().total > 0);
});

test("cada chamada fica anotada com tempo, tokens e resposta, também a que falha", async () => {
	const arquivoDeGasto = join(pasta(), "gasto.json");
	await criar("", { config: plano(), programa: claudeFalso(certo(VEM)).programa, arquivoDeGasto }).entender(fala("chega mais"));
	await assert.rejects(criar("", { config: plano(), programa: claudeFalso("nada").programa, arquivoDeGasto }).rever(revisao));
	const [a, b] = lerUso(arquivoDeUso(arquivoDeGasto));
	assert.deepEqual([a!.papel, a!.entrada, a!.saida, a!.fim, a!.pergunta], ["triagem", 1000, 200, "ok", "chega mais"]);
	assert.match(a!.resposta, /vem/);
	assert.ok(a!.ms > 0 && a!.valor > 0);
	assert.match(b!.fim, /fora-do-ar/);
	assert.deepEqual(lerUso(arquivoDeUso(arquivoDeGasto), Date.now() + 1000), []);
});

test("plano: limite, falta de login e falta do programa viram o motivo certo e não contam como gasto", async () => {
	const casos = [
		[claudeFalso({ type: "result", is_error: true, api_error_status: 429, result: "limit" }).programa, "fora-do-ar", /429/],
		[claudeFalso({ type: "result", is_error: true, result: "Not logged in · Please run /login" }).programa, "sem-acesso", /401 sem_login/],
		[claudeFalso("nada").programa, "fora-do-ar", /500/],
		[["programa-que-nao-existe-aqui"], "sem-acesso", /nao_instalado/],
	] as const;
	for (const [programa, motivo, detalhe] of casos) {
		const c = criar("", { config: plano(), programa });
		await assert.rejects(c.rever(revisao), (e: SemIA) => e.motivo === motivo && detalhe.test(e.message));
		assert.equal(c.gasto().total, 0);
	}
});

test("plano: a segunda frase usa um programa que já estava aberto", async () => {
	const f = claudeFalso(certo(VEM));
	const c = criar("", { config: plano(), programa: f.programa });
	for (const frase of ["primeira", "segunda", "terceira"]) {
		assert.deepEqual(await c.entender(fala(frase)), [{ tipo: "vem" }]);
		assert.match(f.visto().entrada, new RegExp(frase));
	}
});

test("plano: o prazo encerra o programa", async () => {
	const c = criar("", { config: plano({ prazos: { triagem: 1 } }), programa: claudeFalso(certo(VEM), 20_000).programa });
	const comeco = performance.now();
	await assert.rejects(c.entender(fala("vem")), (e: SemIA) => e.motivo === "prazo");
	assert.ok(performance.now() - comeco < 5000);
});

test("plano: o ambiente vai limpo, e não dá para usar junto com outro serviço", () => {
	assert.deepEqual(ambienteDoPlano({ ANTHROPIC_API_KEY: "a", ANTHROPIC_BASE_URL: "b", CLAUDECODE: "1", CLAUDE_CONFIG_DIR: "c", PATH: "p" }), { CLAUDE_CONFIG_DIR: "c", PATH: "p" });
	assert.throws(() => lerConfigIA({ plano: true, servico: {} }), /não os dois/);
	assert.throws(() => lerConfigIA({ plano: "sim" }), /"ia\.plano"/);
});
