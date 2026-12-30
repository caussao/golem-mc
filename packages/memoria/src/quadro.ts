import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { Mapa } from "./mapa.ts";
import type { Lugar, Memoria, Tipo } from "./memoria.ts";

/** Quanto uma reserva dura sem que o dono dê sinal de vida. */
export const VIDA_DA_RESERVA = 45_000;
/** Uma posição mais velha que isto já não diz onde ele está. */
const POSICAO_VALE = 20_000;
export interface Colega { nome: string; dimensao: string; x: number; y: number; z: number }
/** O que vale para todos. Fornada, cama e o que alguém batizou são de cada um. */
const COMUNS: readonly Tipo[] = ["recurso", "bioma", "estrutura", "estacao", "mob", "perigo", "bau"];
const POR_VEZ = 500;

export type LugarComum = Omit<Lugar, "id"> & { celula: string };

const ESPERA = 5000;
/** A troca para WAL não respeita o `timeout`: com quatro Golems abrindo juntos um quadro novo, um deles caía com "database is locked". */
function emWal(db: DatabaseSync): void {
	const ate = Date.now() + ESPERA;
	for (;;) {
		try {
			return db.exec("PRAGMA journal_mode = WAL");
		} catch (e) {
			if (!/locked|busy/i.test((e as Error).message) || Date.now() > ate) throw e;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + Math.random() * 40);
		}
	}
}

/**
 * O quadro comum da equipe: um arquivo por mundo, aberto por todos os Golems do computador ao mesmo tempo.
 * Guarda quem está mexendo em quê e o que cada um viu. Quem cai para de renovar, e as reservas vencem sozinhas.
 */
export class Quadro {
	readonly nome: string;
	/** O terreno e os bichos que a equipe já viu, pedaço por pedaço. */
	readonly mapa: Mapa;
	readonly #db: DatabaseSync;
	readonly #agora: () => number;
	readonly #vida: number;
	readonly #comandos = new Map<string, StatementSync>();

	constructor(arquivo: string, nome: string, agora: () => number = Date.now, vida = VIDA_DA_RESERVA) {
		mkdirSync(dirname(arquivo), { recursive: true });
		this.nome = nome;
		this.#agora = agora;
		this.#vida = vida;
		// Outro processo pode estar gravando: espera a vez dele.
		this.#db = new DatabaseSync(arquivo, { timeout: ESPERA });
		emWal(this.#db);
		this.#db.exec(`
			PRAGMA synchronous = NORMAL;
			CREATE TABLE IF NOT EXISTS reserva (chave TEXT PRIMARY KEY, de TEXT NOT NULL, ate INTEGER NOT NULL) WITHOUT ROWID;
			CREATE TABLE IF NOT EXISTS lugar (
				seq INTEGER PRIMARY KEY AUTOINCREMENT, de TEXT NOT NULL,
				tipo TEXT NOT NULL, chave TEXT NOT NULL, dimensao TEXT NOT NULL, celula TEXT NOT NULL, ultimo INTEGER NOT NULL, corpo TEXT NOT NULL,
				UNIQUE (dimensao, tipo, chave, celula)
			);
			CREATE TABLE IF NOT EXISTS golem (nome TEXT PRIMARY KEY, dimensao TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL, quando INTEGER NOT NULL) WITHOUT ROWID;
			CREATE TABLE IF NOT EXISTS caixa (texto TEXT PRIMARY KEY, seq INTEGER NOT NULL) WITHOUT ROWID;
		`);
		this.mapa = new Mapa(this.#db, nome, agora);
	}

	fechar(): void {
		this.#db.close();
	}

	#sql(texto: string): StatementSync {
		let c = this.#comandos.get(texto);
		if (!c) this.#comandos.set(texto, (c = this.#db.prepare(texto)));
		return c;
	}

	/** Um comando só: dois Golems pedindo juntos nunca ficam os dois com a mesma coisa. */
	pegar(chave: string): boolean {
		const agora = this.#agora();
		return Number(this.#sql(`
			INSERT INTO reserva VALUES (?, ?, ?)
			ON CONFLICT (chave) DO UPDATE SET de = excluded.de, ate = excluded.ate WHERE de = excluded.de OR ate < ?
		`).run(chave, this.nome, agora + this.#vida, agora).changes) > 0;
	}

	/** Solta a minha com este nome. */
	soltar(chave: string): void {
		this.#sql("DELETE FROM reserva WHERE de = ? AND chave = ?").run(this.nome, chave);
	}

	/** Solta todas as minhas que começam assim. */
	soltarTodas(inicio: string): void {
		this.#sql("DELETE FROM reserva WHERE de = ? AND substr(chave, 1, ?) = ?").run(this.nome, inicio.length, inicio);
	}

	/** Sinal de vida: estica tudo o que é meu e ainda não venceu. */
	renovar(): void {
		const agora = this.#agora();
		this.#sql("UPDATE reserva SET ate = ? WHERE de = ? AND ate >= ?").run(agora + this.#vida, this.nome, agora);
	}

	/** Conta aos outros onde estou. */
	estou({ dimensao, x, y, z }: Omit<Colega, "nome">): void {
		this.#sql("INSERT OR REPLACE INTO golem VALUES (?, ?, ?, ?, ?, ?)").run(this.nome, dimensao, x, y, z, this.#agora());
	}

	/** Onde estão os outros que deram sinal há pouco. */
	colegas(): Colega[] {
		return this.#sql("SELECT nome, dimensao, x, y, z FROM golem WHERE nome <> ? AND quando >= ?").all(this.nome, this.#agora() - POSICAO_VALE)
			.map((l) => ({ nome: String(l.nome), dimensao: String(l.dimensao), x: Number(l.x), y: Number(l.y), z: Number(l.z) }));
	}

	/** Com quem está cada coisa que é de outro. */
	alheias(): Map<string, string> {
		return new Map(this.#sql("SELECT chave, de FROM reserva WHERE de <> ? AND ate >= ?").all(this.nome, this.#agora()).map((l) => [String(l.chave), String(l.de)]));
	}

	/**
	 * As construções que ninguém da equipe pode atravessar cavando, e as áreas em que um dono pediu para não mexer.
	 * `retiradas`: as que um dono liberou. Quem ainda as tinha não as traz de volta.
	 */
	caixas(novas: readonly unknown[]): { valem: unknown[]; retiradas: string[] } {
		for (const c of novas) this.#sql("INSERT OR IGNORE INTO caixa VALUES (?, ?)").run(JSON.stringify(c), this.#agora());
		const todas = this.#sql("SELECT texto, seq FROM caixa").all().map((l) => ({ texto: String(l.texto), vale: Number(l.seq) >= 0 }));
		return { valem: todas.filter((c) => c.vale).map((c) => JSON.parse(c.texto) as unknown), retiradas: todas.filter((c) => !c.vale).map((c) => c.texto) };
	}

	/** A palavra de um dono sobre estas caixas: valem ou não valem mais, não importa o que havia antes. */
	decidir(caixas: readonly unknown[], valem: boolean): void {
		for (const c of caixas) this.#sql("INSERT OR REPLACE INTO caixa VALUES (?, ?)").run(JSON.stringify(c), valem ? this.#agora() : -1);
	}

	/**
	 * Troca o que cada um viu desde a última vez. Vale a notícia mais nova; a mesma notícia de volta não muda nada.
	 * `meus`: os baús da equipe que este Golem conhece. Devolve os que ele passou a conhecer.
	 */
	trocar(memoria: Memoria, meus: ReadonlySet<string>): string[] {
		const marca = memoria.guardado<{ enviado: number; lido: number }>("quadro") ?? { enviado: 0, lido: 0 };
		const baus: string[] = [];
		const novas = memoria.mudaram(marca.enviado, COMUNS, POR_VEZ);
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			for (const l of novas) {
				if (l.tipo === "bau" && !l.esgotado && !meus.has(l.celula)) continue;
				this.#sql(`
					INSERT INTO lugar (de, tipo, chave, dimensao, celula, ultimo, corpo) SELECT ?, ?, ?, ?, ?, ?, ?
					WHERE NOT EXISTS (SELECT 1 FROM lugar WHERE dimensao = ? AND tipo = ? AND chave = ? AND celula = ? AND ultimo >= ?)
					ON CONFLICT (dimensao, tipo, chave, celula) DO UPDATE SET
						seq = (SELECT seq FROM sqlite_sequence WHERE name = 'lugar') + 1, de = excluded.de, ultimo = excluded.ultimo, corpo = excluded.corpo
				`).run(this.nome, l.tipo, l.chave, l.dimensao, l.celula, l.vistoUltimo, JSON.stringify(l), l.dimensao, l.tipo, l.chave, l.celula, l.vistoUltimo);
				// Trocar o número à mão não avança o contador da tabela.
				this.#sql("UPDATE sqlite_sequence SET seq = (SELECT max(seq) FROM lugar) WHERE name = 'lugar'").run();
			}
			this.#db.exec("COMMIT");
		} catch (e) {
			this.#db.exec("ROLLBACK");
			throw e;
		}
		const deles = this.#sql("SELECT seq, de, corpo FROM lugar WHERE seq > ? ORDER BY seq LIMIT ?").all(marca.lido, POR_VEZ);
		memoria.emLote(() => {
			for (const linha of deles) {
				marca.lido = Number(linha.seq);
				if (linha.de === this.nome) continue;
				let l: LugarComum;
				try {
					l = JSON.parse(String(linha.corpo));
				} catch {
					// Uma linha estragada faria este Golem parar de ouvir os outros para sempre.
					continue;
				}
				memoria.receber(l);
				if (l.tipo === "bau" && !l.esgotado) baus.push(l.celula);
			}
			marca.enviado = novas.at(-1)?.vistoUltimo ?? marca.enviado;
			memoria.guardar("quadro", marca);
		});
		return baus;
	}
}
