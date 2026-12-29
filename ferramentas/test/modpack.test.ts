import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { MODPACK, porModpack, tirarModpack } from "../modpack.ts";

function pastas(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "modpack-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const jogo = join(base, "jogo"), guardados = join(base, "guardados");
	mkdirSync(join(jogo, "mods"), { recursive: true });
	writeFileSync(join(jogo, "mods", "mcpfabric.jar"), "do Golem");
	return { jogo, guardados, mods: () => readdirSync(join(jogo, "mods")).sort() };
}

test("a lista é do Minecraft do Golem, do Modrinth e sem o que atrapalha um jogo escondido", () => {
	assert.equal(MODPACK.minecraft, "26.4.1");
	for (const m of MODPACK.mods) {
		assert.match(m.url, /^https:\/\/cdn\.modrinth\.com\//);
		assert.match(m.sha512, /^[0-9a-f]{128}$/);
		assert.match(m.arquivo, /^[\w.+-]+\.jar$/);
		assert.doesNotMatch(m.arquivo, /crashassistant|controlify|cape-provider|dynamic-fps/i);
	}
	for (const nome of ["sodium-fabric", "iris-fabric", "lithium-fabric", "ImmediatelyFast"]) assert.ok(MODPACK.mods.some((m) => m.arquivo.startsWith(nome)), nome);
});

test("põe o que falta, recusa arquivo trocado e tira sem tocar no resto", async (t) => {
	const { jogo, guardados, mods } = pastas(t);
	const certos = new Map(MODPACK.mods.map((m) => [m.url, Buffer.from(m.arquivo)]));
	const antes = MODPACK.mods.map((m) => m.sha512);
	t.after(() => MODPACK.mods.forEach((m, i) => { m.sha512 = antes[i]!; }));
	for (const m of MODPACK.mods) m.sha512 = createHash("sha512").update(certos.get(m.url)!).digest("hex");
	let pedidos = 0;
	t.mock.method(globalThis, "fetch", async (url: string) => { pedidos++; return new Response(new Uint8Array(certos.get(url)!)); });
	mkdirSync(join(jogo, "config"));
	const sodium = join(jogo, "config", "sodium-options.json"), iris = join(jogo, "config", "iris.properties");
	writeFileSync(sodium, '{"performance":{"chunk_builder_threads":0}}');
	writeFileSync(iris, "da pessoa");
	await porModpack(jogo, guardados);
	assert.equal(JSON.parse(readFileSync(sodium, "utf8")).performance.chunk_builder_threads, 1);
	assert.equal(readFileSync(iris, "utf8"), "da pessoa");
	assert.equal(mods().length, MODPACK.mods.length + 1);
	await tirarModpack(jogo);
	assert.deepEqual(mods(), ["mcpfabric.jar"]);
	// O segundo jogo usa o que já foi baixado.
	await porModpack(jogo, guardados);
	assert.equal(pedidos, MODPACK.mods.length);

	await tirarModpack(jogo);
	rmSync(guardados, { recursive: true });
	certos.set(MODPACK.mods[0]!.url, Buffer.from("outra coisa"));
	await assert.rejects(porModpack(jogo, guardados), /corrompido/);
});
