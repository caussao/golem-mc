import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Bichos } from "./alvos.ts";

/** Lado de um azulejo, e a distância entre dois pontos de bioma e de altura dentro dele, em blocos. Uma altura custa trinta biomas: por isso são poucas. */
export const LADO = 512, PASSO = 16, PASSO_DA_ALTURA = 32;
export const POR_LADO = LADO / PASSO;
/** Um pedaço quadrado do mundo. `tx` e `tz` contam azulejos: o bloco do canto é `tx * LADO`. */
export interface Azulejo {
	dimensao: string; tx: number; tz: number;
	/** Um número de bioma por ponto, linha a linha (z cresce por fora). */
	biomas: Uint8Array;
	/** O primeiro bloco livre sobre o chão. Vazio onde não há (Nether, Fim). */
	alturas: Int16Array;
	vilas: readonly (readonly [x: number, z: number, y: number])[];
}
/** A altura calculada mais perto deste ponto do azulejo. */
export function alturaEm(a: Azulejo, x: number, z: number): number | undefined {
	const n = Math.sqrt(a.alturas.length), passo = LADO / n;
	const casa = (v: number, t: number) => Math.min(n - 1, Math.max(0, Math.round((v - t * LADO) / passo)));
	return n === 0 ? undefined : a.alturas[casa(z, a.tz) * n + casa(x, a.tx)];
}
export interface BiomaDoJogo { nome: string; bichos: Record<string, number> }

const ESPERA = 5000;
/** Quem calcula renova isto a cada lote; se cair, outro assume depois deste tempo. */
const VEZ_MS = 60_000;

/** Os azulejos já calculados de um mundo, num arquivo só, aberto por todos os Golems do computador. */
export class Cache {
	readonly #db: DatabaseSync;
	readonly #eu = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

	constructor(arquivo: string) {
		if (arquivo !== ":memory:") mkdirSync(dirname(arquivo), { recursive: true });
		this.#db = new DatabaseSync(arquivo, { timeout: ESPERA });
		this.#insistir("PRAGMA journal_mode = WAL");
		this.#insistir(`
			PRAGMA synchronous = NORMAL;
			CREATE TABLE IF NOT EXISTS bioma (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, bichos TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS azulejo (dimensao TEXT NOT NULL, tx INTEGER NOT NULL, tz INTEGER NOT NULL, biomas BLOB NOT NULL, alturas BLOB NOT NULL, vilas TEXT NOT NULL, PRIMARY KEY (dimensao, tx, tz)) WITHOUT ROWID;
			CREATE TABLE IF NOT EXISTS vez (id INTEGER PRIMARY KEY CHECK (id = 1), de TEXT NOT NULL, ate INTEGER NOT NULL);
		`);
	}

	/** A troca para WAL não respeita o `timeout`: com vários abrindo juntos um arquivo novo, um cairia com "database is locked". */
	#insistir(sql: string): void {
		for (const ate = Date.now() + ESPERA; ; ) {
			try {
				return this.#db.exec(sql);
			} catch (e) {
				if (!/locked|busy/i.test((e as Error).message) || Date.now() > ate) throw e;
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + Math.random() * 40);
			}
		}
	}

	/** Só um processo calcula por vez. Quem já tem a vez a renova. */
	pegarVez(agora = Date.now()): boolean {
		return Number(this.#db.prepare(`INSERT INTO vez VALUES (1, ?, ?)
			ON CONFLICT (id) DO UPDATE SET de = excluded.de, ate = excluded.ate WHERE de = excluded.de OR ate < ?`).run(this.#eu, agora + VEZ_MS, agora).changes) > 0;
	}
	soltarVez(): void {
		this.#db.prepare("DELETE FROM vez WHERE de = ?").run(this.#eu);
	}

	/** O jogo lista os biomas numa ordem que muda a cada vez: o número que vale é o daqui. */
	guardarBiomas(lista: readonly BiomaDoJogo[]): void {
		const c = this.#db.prepare("INSERT INTO bioma (nome, bichos) VALUES (?, ?) ON CONFLICT (nome) DO NOTHING");
		for (const b of [...lista].sort((a, z) => (a.nome < z.nome ? -1 : 1))) c.run(b.nome, JSON.stringify(b.bichos));
	}
	biomas(): { nomes: Map<number, string>; bichos: Bichos } {
		const linhas = this.#db.prepare("SELECT id, nome, bichos FROM bioma").all() as { id: number; nome: string; bichos: string }[];
		return { nomes: new Map(linhas.map((l) => [l.id, l.nome])), bichos: new Map(linhas.map((l) => [l.nome, JSON.parse(l.bichos) as Record<string, number>])) };
	}

	guardar(azulejos: readonly Azulejo[]): void {
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			const c = this.#db.prepare("INSERT OR REPLACE INTO azulejo VALUES (?, ?, ?, ?, ?, ?)");
			for (const a of azulejos) c.run(a.dimensao, a.tx, a.tz, a.biomas, new Uint8Array(a.alturas.buffer, a.alturas.byteOffset, a.alturas.byteLength), JSON.stringify(a.vilas));
			this.#db.exec("COMMIT");
		} catch (e) {
			this.#db.exec("ROLLBACK");
			throw e;
		}
	}

	/** Os que já existem neste retângulo de azulejos, com os cantos incluídos. */
	ler(dimensao: string, de: { tx: number; tz: number }, ate: { tx: number; tz: number }): Azulejo[] {
		const linhas = this.#db.prepare("SELECT tx, tz, biomas, alturas, vilas FROM azulejo WHERE dimensao = ? AND tx BETWEEN ? AND ? AND tz BETWEEN ? AND ?").all(dimensao, de.tx, ate.tx, de.tz, ate.tz) as { tx: number; tz: number; biomas: Uint8Array; alturas: Uint8Array; vilas: string }[];
		// A cópia alinha os bytes: um Int16Array não começa em endereço ímpar.
		return linhas.map((l) => ({ dimensao, tx: l.tx, tz: l.tz, biomas: l.biomas, alturas: new Int16Array(l.alturas.slice().buffer), vilas: JSON.parse(l.vilas) as [number, number, number][] }));
	}

	fechar(): void {
		this.soltarVez();
		this.#db.close();
	}
}
