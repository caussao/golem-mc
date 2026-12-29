import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { travar } from "../src/trava.ts";

test("só um Golem por pasta", () => {
	const arquivo = join(mkdtempSync(join(tmpdir(), "golem-trava-")), "data", "golem.trava");
	const soltar = travar(arquivo);
	assert.ok(soltar);
	assert.equal(travar(arquivo), undefined);
	soltar();
	const outra = travar(arquivo);
	assert.ok(outra);
	outra();
});
