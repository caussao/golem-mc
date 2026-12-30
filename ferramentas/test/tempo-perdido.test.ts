import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("tempo-perdido: diz a parte de cada coisa por Golem e aponta o alarme que caiu sobre quem andava", () => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-tempo-")), t0 = Math.floor(Date.now() / 1000) * 1000 - 600_000;
	const hora = (s: number) => new Date(t0 + s * 1000).toTimeString().slice(0, 8), linha = (s: number, quem: string, l: string) => `${String(s).padStart(6)}.0  [${quem}] ${hora(s)}  ${l}`;
	const alarme = "parado há tempo em (1 2 3): 60 s sem sair do lugar nem mudar nada, fazendo: casa 3";
	const passos = (como: (s: number) => object) => Array.from({ length: 41 }, (_, i) => JSON.stringify({ quando: t0 + i * 10_000, x: 0, y: 64, z: 0, andou: 0, gestos: 0, ...como(i * 10) })).join("\n");
	for (const [g, como] of [["golem", (s: number) => (s <= 200 ? { andou: 40 } : {})], ["golem2", (s: number) => (s <= 300 ? { gestos: 3 } : { espera: "o dia clarear" })]] as const) {
		mkdirSync(join(pasta, g));
		writeFileSync(join(pasta, g, "passos.jsonl"), passos(como));
	}
	const diario = join(pasta, "ensaio-999.log");
	writeFileSync(diario, [linha(0, "Golem", "a"), linha(0, "Golem2", "a"), linha(150, "Golem", alarme), linha(300, "Golem", alarme), linha(400, "Golem", "b"), linha(400, "Golem2", "b")].join("\n"));
	const saida = execFileSync(process.execPath, [join(import.meta.dirname, "..", "tempo-perdido.ts"), diario, "--passos", pasta], { encoding: "utf8" });
	assert.match(saida, /^Golem +50% +50% +50% +0% +0% +1, 0, 2 \(dele 2, do chefe 0\)$/m, saida);
	assert.match(saida, /^Golem2 +0% +0% +0% +75% +25% +0, 0, 0/m);
	assert.match(saida, new RegExp(`errado às ${hora(150)}, dele`));
	assert.match(saida, /esperou 100 s: o dia clarear/);
});
