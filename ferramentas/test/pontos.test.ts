import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { trazerParaHoje } from "../pontos.ts";

test("trazer um ponto para hoje adianta as horas, sem mexer nas casas decimais de uma coordenada", () => {
	const pasta = mkdtempSync(join(tmpdir(), "pontos-")), arquivo = join(pasta, "quadro.db");
	let db = new DatabaseSync(arquivo);
	db.exec("CREATE TABLE lugar (corpo TEXT, ultimo INTEGER); CREATE TABLE pedaco (visto INTEGER, bichos INTEGER)");
	db.prepare("INSERT INTO lugar VALUES (?, ?)").run('{"x":508.1603209948078,"visto":1798600000000}', 1_798_600_000_000);
	db.exec("INSERT INTO pedaco VALUES (1798600000, 0)");
	db.close();
	trazerParaHoje(arquivo, 60_000.255, pasta);
	db = new DatabaseSync(arquivo);
	try {
		const l = db.prepare("SELECT corpo, ultimo FROM lugar").get()!;
		assert.deepEqual(JSON.parse(String(l.corpo)), { x: 508.1603209948078, visto: 1_798_600_060_000 });
		assert.equal(l.ultimo, 1_798_600_060_000);
		assert.deepEqual({ ...db.prepare("SELECT visto, bichos FROM pedaco").get() }, { visto: 1_798_600_060, bichos: 0 }, "o mapa conta em segundos, e zero é nunca");
	} finally {
		db.close();
		rmSync(pasta, { recursive: true, force: true });
	}
});
