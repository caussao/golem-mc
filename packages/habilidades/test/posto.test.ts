import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Quadro, VIDA_DA_RESERVA } from "@golem/memoria";
import { Elos } from "../src/equipe.ts";
import { Acordo } from "../src/posto.ts";

/** Um quadro de verdade, com o relógio na mão. */
function equipe(...nomes: string[]) {
	const pasta = mkdtempSync(join(tmpdir(), "posto-")), relogio = { agora: 1_000 };
	const quadros = nomes.map((n) => new Quadro(join(pasta, "quadro.db"), n, () => relogio.agora));
	return { relogio, quadros, acordos: quadros.map((q) => new Acordo(new Elos(q))), fechar: () => { for (const q of quadros) q.fechar(); rmSync(pasta, { recursive: true, force: true }); } };
}
const LA = { x: 600.4, y: 70, z: -20.9 };

test("só um vem: o de menor prejuízo; para os outros o chamado some", () => {
	const m = equipe("A", "B", "C", "D"), [a, b, c, d] = m.acordos as [Acordo, Acordo, Acordo, Acordo];
	try {
		a.chamar("A-1", LA, "mochila", "oak_log");
		assert.deepEqual(b.chamados(), [{ id: "A-1", de: "A", x: 600, y: 70, z: -21, motivo: "mochila", item: "oak_log" }]);
		b.oferecer("A-1", 30);
		c.oferecer("A-1", 12);
		d.oferecer("A-2", 1);
		assert.deepEqual(a.ofertas("A-1"), [{ de: "C", custo: 12 }, { de: "B", custo: 30 }]);
		a.escolher("A-1", "C");
		assert.equal(c.recado("A-1"), "vem");
		assert.equal(b.recado("A-1"), undefined);
		assert.deepEqual(b.chamados(), []);
		// Uma oferta que chega atrasada não faz vir mais um.
		d.oferecer("A-1", 0);
		assert.equal(d.recado("A-1"), undefined);
	} finally { m.fechar(); }
});

test("do chamado à despedida: cada lado lê o que o outro disse, e no fim não sobra reserva", () => {
	const m = equipe("A", "B", "X"), [a, b] = m.acordos as [Acordo, Acordo];
	const sobra = () => [...m.quadros[2]!.alheias().keys()].filter((k) => k.startsWith("posto:"));
	try {
		a.chamar("A-1", LA, "ferramenta");
		b.oferecer("A-1", 5);
		a.escolher("A-1", "B");
		assert.equal(a.guardando("A-1", "B"), undefined, "ainda não chegou");
		b.guardar("A-1", 0);
		b.guardar("A-1", 9);
		assert.equal(a.guardando("A-1", "B"), 9);
		assert.equal(sobra().filter((k) => k.includes("guarda")).length, 1, "a conta velha sai do quadro");
		a.responder("A-1", "B", "fica");
		assert.equal(b.recado("A-1"), "fica");
		a.responder("A-1", "B", "vai");
		assert.equal(b.recado("A-1"), "vai");
		b.levar("A-1", 14);
		assert.equal(a.guardando("A-1", "B"), undefined);
		assert.equal(a.levou("A-1", "B"), 14);
		assert.ok(sobra().length > 0);
		a.sair();
		b.sair();
		assert.deepEqual(sobra(), []);
	} finally { m.fechar(); }
});

test("quem cai some do combinado para o outro, e quem está vivo continua nele", () => {
	const m = equipe("A", "B"), [a, b] = m.acordos as [Acordo, Acordo], [qa] = m.quadros as [Quadro, Quadro];
	try {
		a.chamar("A-1", LA, "mochila");
		a.escolher("A-1", "B");
		b.guardar("A-1", 3);
		// B caiu: só A renova.
		for (let i = 0; i < 4; i++) {
			m.relogio.agora += VIDA_DA_RESERVA / 3;
			qa.renovar();
		}
		assert.equal(a.guardando("A-1", "B"), undefined);
		assert.equal(b.recado("A-1"), "vem");
		// Agora é A quem cai.
		m.relogio.agora += VIDA_DA_RESERVA + 1;
		assert.equal(b.recado("A-1"), undefined);
	} finally { m.fechar(); }
});
