import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compilar, icone, rosto } from "../atalho.ts";

test("o ícone traz cada tamanho no lugar que o índice diz", () => {
	const lados = [16, 32, 256];
	const i = icone(lados);
	assert.deepEqual([i.readUInt16LE(0), i.readUInt16LE(2), i.readUInt16LE(4)], [0, 1, 3]);
	let fim = 6 + 16 * lados.length;
	for (const [n, lado] of lados.entries()) {
		const e = 6 + 16 * n;
		assert.equal(i[e], lado % 256);
		assert.equal(i.readUInt32LE(e + 12), fim);
		if (lado < 256) assert.deepEqual([i.readUInt32LE(fim), i.readInt32LE(fim + 4), i.readInt32LE(fim + 8)], [40, lado, lado * 2]);
		else assert.equal(i.toString("latin1", fim + 1, fim + 4), "PNG");
		fim += i.readUInt32LE(e + 8);
	}
	assert.equal(i.length, fim);
	// Olhos de papoula.
	assert.deepEqual([...rosto(8).pixels.subarray((3 * 8 + 1) * 4, (3 * 8 + 1) * 4 + 4)], [0xb3, 0x37, 0x2b, 255]);
});

test("um Golem.exe de outra pessoa não é trocado; o daqui, sim", { skip: process.platform !== "win32" }, (t) => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-exe-"));
	t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));
	const exe = join(pasta, "Golem.exe");
	writeFileSync(exe, "outro");
	assert.throws(() => compilar(exe), /outro programa/);
	assert.equal(readFileSync(exe, "utf8"), "outro");
	rmSync(exe);
	compilar(exe);
	compilar(exe);
	assert.equal(readFileSync(exe).toString("latin1", 0, 2), "MZ");
});
