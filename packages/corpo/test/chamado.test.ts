import assert from "node:assert/strict";
import { test } from "node:test";
import { lerChamado } from "../src/chamado.ts";

const chat = (text: string, extra: Record<string, unknown> = {}) =>
	lerChamado({ id: 1, type: "chat", data: { text, sender: "Ana", kind: "chat", ...extra } });

test("lê o pedido com ou sem o nome na frente", () => {
	const esperado = { de: "Ana", pedido: "faz uma casa aqui" };
	for (const t of ["<Ana> @golem faz uma casa aqui", "@golem faz uma casa aqui", "<[Azul] Ana> @Golem, faz uma casa aqui", "<Ana> @GOLEM: faz uma casa aqui "]) {
		assert.deepEqual(chat(t), esperado, t);
	}
});

test("só vale no começo da frase e com um pedido", () => {
	for (const t of ["<Ana> vi o @golem vem ali", "<Ana> golem vem", "<Ana> @golem", "<Ana> @golems vem", "<Ana> @golemvem"]) {
		assert.equal(chat(t), undefined, t);
	}
});

test("ninguém fala em nome de outro", () => {
	assert.equal(chat("<Ana> <Beto> @golem vem"), undefined);
	assert.equal(chat("<Beto> @golem vem"), undefined);
	assert.equal(chat("<Ana> @golem vem", { sender: undefined }), undefined);
});

test("ignora sussurros, mensagens do servidor e o próprio Golem", () => {
	assert.equal(chat("@golem vem", { kind: "whisper_in" }), undefined);
	assert.equal(chat("@golem vem", { self: true }), undefined);
	assert.equal(lerChamado({ id: 1, type: "system_message", data: { text: "@golem vem", sender: "Ana", kind: "chat" } }), undefined);
});
