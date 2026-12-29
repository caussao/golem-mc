import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Pastas } from "../src/configuracao.ts";

export const RAIZ = join(import.meta.dirname, "../../..");

/** Pastas só deste teste. A chave também: a da pessoa nunca é tocada. */
export function pastas(t: TestContext): Pastas & { chave: string } {
	const p = mkdtempSync(join(tmpdir(), "golem-programa-"));
	t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 5 }));
	return { raiz: RAIZ, dados: join(p, "dados"), casa: join(p, "casa"), chave: join(p, "chave.txt") };
}
