import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type ConfigIA, lerConfigIA, SemIA } from "../src/index.ts";
import { CHAVE, criar, fala, pasta, type Resposta, revisao, servidor } from "./falso.ts";

const OUTRA_CHAVE = "chave-do-outro-servico";
function config(baseURL: string, resto: object = {}): Partial<ConfigIA> {
	const arquivoDaChave = join(pasta(), "chave.txt");
	writeFileSync(arquivoDaChave, `${OUTRA_CHAVE}\n`);
	return lerConfigIA({ servico: { endereco: `${baseURL}/v1/`, modelo: "deepseek-x", preco: { entrada: 1, saida: 2 }, arquivoDaChave, ...resto } });
}
const json = (status: number, corpo: unknown): Resposta => (r) => { r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(corpo)); };
const escolha = (content: string, finish_reason = "stop") => json(200, { id: "1", choices: [{ finish_reason, message: { role: "assistant", content } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } });
const VEM = JSON.stringify({ complexa: false, ordens: [{ tipo: "vem" }] });

test("outro serviço: o pedido vai no formato dele, com a chave dele e sem nada da Claude", async (t) => {
	const s = await servidor(t, escolha(VEM));
	const c = criar("http://127.0.0.1:1", { config: config(s.baseURL) });
	assert.deepEqual(await c.entender(fala("chega mais")), [{ tipo: "vem" }]);
	const { cabecalhos, corpo } = s.pedidos[0]!;
	assert.equal(cabecalhos.authorization, `Bearer ${OUTRA_CHAVE}`);
	assert.ok(!JSON.stringify(cabecalhos).includes(CHAVE));
	assert.equal(corpo.model, "deepseek-x");
	assert.deepEqual(corpo.messages.map((m) => m.role), ["system", "user"]);
	assert.match(corpo.messages[0]!.content, /JSON Schema:\n\{"type":"object"/);
	assert.match(corpo.messages[1]!.content, /chega mais/);
	assert.ok(Math.abs(c.gasto().total - 0.002) < 1e-9, "1000 × 1 + 500 × 2, por milhão");
});

test("outro serviço: aceita o JSON dentro de um bloco de código e recusa o que foge do formato", async (t) => {
	const s = await servidor(t, escolha(`\`\`\`json\n${VEM}\n\`\`\``), escolha('{"ordens":[{"tipo":"voar"}],"complexa":false}'), escolha(VEM, "length"));
	const c = criar("", { config: config(s.baseURL) });
	assert.deepEqual(await c.entender(fala("vem")), [{ tipo: "vem" }]);
	for (let i = 0; i < 2; i++) await assert.rejects(c.entender(fala("vem")), (e: SemIA) => e.motivo === "resposta-invalida");
});

test("outro serviço: conta suspensa é falta de acesso, diz o porquê e não conta como gasto", async (t) => {
	const s = await servidor(t, json(403, { error: { message: "suspensa", type: "permission_error", code: "account_suspended" } }));
	const c = criar("", { config: config(s.baseURL) });
	await assert.rejects(c.rever(revisao), (e: SemIA) => e.motivo === "sem-acesso" && /403 account_suspended/.test(e.message));
	assert.equal(c.gasto().total, 0);
});

test("outro serviço: sem o arquivo da chave, nem liga para ele", async (t) => {
	const s = await servidor(t, escolha(VEM));
	const c = criar("", { config: config(s.baseURL, { arquivoDaChave: join(pasta(), "nao-existe") }) });
	await assert.rejects(c.entender(fala("vem")), (e: SemIA) => e.motivo === "sem-acesso");
	assert.equal(s.pedidos.length, 0);
});

test("outro serviço: a configuração errada vira um erro claro", () => {
	const certo = { endereco: "https://x.com/v1", modelo: "m", preco: { entrada: 1, saida: 2 } };
	assert.deepEqual(lerConfigIA({ servico: certo, modelos: { arquiteto: "n" } }).modelos, { triagem: "m", estrategista: "m", arquiteto: "n" });
	assert.throws(() => lerConfigIA({ servico: { ...certo, endereco: "http://x.com/v1" } }), /https/);
	assert.throws(() => lerConfigIA({ servico: { ...certo, preco: undefined } }), /"ia\.servico\.preco"/);
	assert.throws(() => lerConfigIA({ servico: { ...certo, chave: "sk" } }), /"ia\.servico\.chave" não existe/);
});
