import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import { Fila } from "../src/fila.ts";

const ana = { nome: "Ana", uuid: "a" };
const beto = { nome: "Beto", uuid: "b" };
const pedido = { tipo: "obter", modo: "fazer", item: "torch", quantidade: 4, entregar: false } as const;

test("a fila guarda autor e ordem, e sobrevive a um reinício", () => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	const arquivo = join(pasta, "m.db");
	try {
		let m = new Memoria(arquivo);
		const f = new Fila(m);
		f.entrar(ana, "pega 4 torch", pedido);
		f.entrar(beto, "pega 4 torch", pedido);
		m.fechar();
		m = new Memoria(arquivo);
		const depois = new Fila(m);
		assert.deepEqual(depois.itens.map((t) => [t.id, t.autor.nome]), [[1, "Ana"], [2, "Beto"]]);
		assert.equal(depois.entrar(ana, "outro", pedido).id, 3);
		m.fechar();
	} finally {
		rmSync(pasta, { recursive: true });
	}
});

test("cada dono cancela só o que pediu; o principal cancela qualquer um pelo número", () => {
	const m = new Memoria(":memory:");
	const f = new Fila(m);
	const a = f.entrar(ana, "x", pedido);
	const b = f.entrar(beto, "y", pedido);
	assert.equal(f.cancelar(beto, ana, a.id).length, 0);
	assert.deepEqual(f.cancelar(ana, ana, b.id).map((t) => t.id), [b.id]);
	assert.deepEqual(f.cancelar(ana, ana).map((t) => t.id), [a.id]);
	m.fechar();
});

test("a fila gravada pela fase 1 continua valendo", () => {
	const m = new Memoria(":memory:");
	m.guardar("fila", { itens: [{ id: 7, autor: ana, texto: "pega 4 torch", pedido: { tipo: "fazer", item: "torch", quantidade: 4 }, criado: 1, meta: 9, falhas: 0 }], proximo: 8 });
	const [t] = new Fila(m).itens;
	assert.deepEqual(t, { id: 7, autor: ana, texto: "pega 4 torch", tarefa: pedido, via: "chat", criado: 1, meta: 9, falhas: 0 });
	m.fechar();
});
