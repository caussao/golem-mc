import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Impede dois Golems na mesma pasta: eles dividiriam a memória, e cada um contaria só a sua parte do gasto com a IA.
 * O sistema solta a trava sozinho quando o programa fecha, também se ele cair. Devolve `undefined` se já há outro.
 */
export function travar(arquivo: string): (() => void) | undefined {
	mkdirSync(dirname(arquivo), { recursive: true });
	const db = new DatabaseSync(arquivo);
	try {
		db.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE");
	} catch (e) {
		db.close();
		if ((e as { errcode?: number }).errcode === 5) return undefined;
		throw e;
	}
	return () => db.close();
}
