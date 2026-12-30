import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { backup, DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

import { Mapa } from "./mapa.ts";

export * from "./conversa.ts";
export * from "./mapa.ts";
export { expandir, lugarComum, radical, semAcento } from "./lugares.ts";
export * from "./quadro.ts";

export type Tipo =
	| "recurso" | "bioma" | "estrutura" | "construcao" | "bau" | "estacao" | "mob" | "perigo" | "caminho" | "acontecimento"
	/** Lugar que um dono batizou. */
	| "marcado";
/** De onde veio a lembrança. O modo justo ignora o que veio por raio-X: veja `soVisto`. */
export type Origem = "visto" | "raio-x" | "contado" | "deduzido";

export interface Lugar {
	id: number;
	tipo: Tipo;
	/** O que é: `iron_ore`, `chest`, `plains`, `cow`… */
	chave: string;
	dimensao: string;
	x: number;
	y: number;
	z: number;
	quantidade: number;
	origem: Origem;
	dados: Record<string, unknown>;
	vistoPrimeiro: number;
	vistoUltimo: number;
	esgotado: boolean;
}

export type NovoLugar = Pick<Lugar, "tipo" | "chave" | "dimensao" | "x" | "y" | "z"> & {
	quantidade?: number;
	origem?: Origem;
	dados?: Record<string, unknown>;
	/** Identifica o lugar quando a posição exata pode mudar, como "ferro neste pedaço do mapa". */
	celula?: string;
};

export interface Achado extends Lugar {
	distancia: number;
	confianca: number;
}

const HORA = 3_600_000;
/** Tempo para a confiança cair pela metade. Bioma, por exemplo, não muda. */
const MEIA_VIDA: Readonly<Record<Tipo, number>> = {
	recurso: 72 * HORA,
	bioma: Infinity,
	estrutura: Infinity,
	construcao: 24 * 30 * HORA,
	bau: 6 * HORA,
	estacao: 48 * HORA,
	mob: 0.5 * HORA,
	perigo: 0.25 * HORA,
	caminho: 48 * HORA,
	acontecimento: Infinity,
	marcado: Infinity,
};

/** De 1 (acabou de ver) a quase 0. */
export function confianca(l: Pick<Lugar, "tipo" | "vistoUltimo" | "origem">, agora: number): number {
	const base = l.origem === "contado" ? 0.7 : l.origem === "deduzido" ? 0.5 : 1;
	const vida = MEIA_VIDA[l.tipo];
	return vida === Infinity ? base : base * 0.5 ** (Math.max(0, agora - l.vistoUltimo) / vida);
}

/** Blocos de distância que valem a pena andar a mais para ir a um lugar com o dobro de confiança. */
const PESO_CONFIANCA = 60;
const PESO_PERIGO = 80;
const COPIAS = 3;
/** Condição em que uma lembrança vista não cede a uma de raio-X. */
const FICA = "(origem = 'visto' AND excluded.origem = 'raio-x' AND tipo = 'recurso' AND esgotado = 0)";

type Linha = Record<string, string | number | null>;

/** O mapa do mundo na cabeça do Golem. Um arquivo por mundo. */
export class Memoria {
	/** Modo justo: o que veio por raio-X continua guardado, mas não aparece em busca nenhuma, e nada novo entra assim. */
	soVisto = false;
	readonly #db: DatabaseSync;
	readonly #agora: () => number;
	readonly #comandos = new Map<string, StatementSync>();
	#mapa: Mapa | undefined;

	constructor(arquivo: string, agora: () => number = Date.now) {
		if (arquivo !== ":memory:") mkdirSync(dirname(arquivo), { recursive: true });
		this.#db = new DatabaseSync(arquivo);
		this.#agora = agora;
		this.#db.exec(`
			PRAGMA journal_mode = WAL;
			PRAGMA synchronous = NORMAL;
			CREATE TABLE IF NOT EXISTS lugar (
				id INTEGER PRIMARY KEY,
				tipo TEXT NOT NULL, chave TEXT NOT NULL, dimensao TEXT NOT NULL, celula TEXT NOT NULL,
				x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
				faixa INTEGER GENERATED ALWAYS AS (CAST(floor(x / 128) AS INTEGER)) STORED,
				quantidade INTEGER NOT NULL, origem TEXT NOT NULL, dados TEXT NOT NULL,
				primeiro INTEGER NOT NULL, ultimo INTEGER NOT NULL, esgotado INTEGER NOT NULL DEFAULT 0,
				UNIQUE (dimensao, tipo, chave, celula)
			);
			CREATE INDEX IF NOT EXISTS lugar_posicao ON lugar (dimensao, tipo, chave, esgotado, faixa, z);
			CREATE INDEX IF NOT EXISTS lugar_faixa ON lugar (dimensao, tipo, faixa, z);
			CREATE INDEX IF NOT EXISTS lugar_celula ON lugar (dimensao, tipo, celula);
			CREATE TABLE IF NOT EXISTS estado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
		`);
		// Até a versão 1, minério encostado em qualquer caverna era gravado como visto, sem ele ter olhado.
		if (Number(this.#db.prepare("PRAGMA user_version").get()!.user_version) < 1) {
			this.#db.exec("UPDATE lugar SET origem = 'raio-x' WHERE tipo = 'recurso' AND origem = 'visto' AND chave LIKE '%_ore'; PRAGMA user_version = 1");
		}
	}

	fechar(): void {
		this.#db.close();
	}

	/** O mapa de quem joga sozinho. Em equipe vale o do quadro, que é de todos. */
	get mapa(): Mapa {
		return this.#mapa ??= new Mapa(this.#db, "eu", this.#agora);
	}

	#sql(texto: string): StatementSync {
		let c = this.#comandos.get(texto);
		if (!c) this.#comandos.set(texto, (c = this.#db.prepare(texto)));
		return c;
	}

	/** Grava tudo junto: ou entra inteiro, ou não entra. */
	emLote<T>(fazer: () => T): T {
		this.#db.exec("BEGIN");
		try {
			const r = fazer();
			this.#db.exec("COMMIT");
			return r;
		} catch (e) {
			this.#db.exec("ROLLBACK");
			throw e;
		}
	}

	/** Cria ou atualiza. Ver de novo renova a confiança e desfaz o "esgotado". */
	lembrar(l: NovoLugar): void {
		if (this.soVisto && l.origem === "raio-x") return;
		const agora = this.#agora();
		this.#sql(`
			INSERT INTO lugar (tipo, chave, dimensao, celula, x, y, z, quantidade, origem, dados, primeiro, ultimo)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT (dimensao, tipo, chave, celula) DO UPDATE SET
				-- Ter visto com os próprios olhos vale mais do que o raio-X: os blocos que ele viu não se misturam
				-- com os que só o raio-X mostra. Bicho anda, e veio visto que acabou não conta mais.
				x = CASE WHEN ${FICA} THEN x ELSE excluded.x END, y = CASE WHEN ${FICA} THEN y ELSE excluded.y END,
				z = CASE WHEN ${FICA} THEN z ELSE excluded.z END, quantidade = CASE WHEN ${FICA} THEN quantidade ELSE excluded.quantidade END,
				dados = CASE WHEN ${FICA} THEN dados ELSE json_patch(dados, excluded.dados) END,
				origem = CASE WHEN ${FICA} OR (origem = 'visto' AND (excluded.origem <> 'raio-x' OR tipo NOT IN ('recurso', 'mob', 'perigo'))) THEN 'visto' ELSE excluded.origem END,
				-- Baú visto de passagem não diz o que há dentro: com data nova, o conteúdo velho apagaria o que um colega acabou de ler.
				ultimo = CASE WHEN tipo = 'bau' AND json_extract(excluded.dados, '$.itens') IS NULL THEN ultimo ELSE excluded.ultimo END, esgotado = 0
		`).run(l.tipo, l.chave, l.dimensao, l.celula ?? `${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}`,
			l.x, l.y, l.z, l.quantidade ?? 1, l.origem ?? "visto", JSON.stringify(l.dados ?? {}), agora, agora);
	}

	/** O que mudou desde `depois`, do mais antigo para o mais novo, para contar à equipe. */
	mudaram(depois: number, tipos: readonly Tipo[], limite: number): (Lugar & { celula: string })[] {
		const todas = this.#sql("SELECT * FROM lugar WHERE ultimo > ? AND tipo IN (SELECT value FROM json_each(?)) ORDER BY ultimo LIMIT ?")
			.all(depois, JSON.stringify(tipos), limite).map((l) => ({ ...ler(l as Linha), celula: String(l.celula) }));
		if (todas.length < limite) return todas;
		// O corte pode ter caído no meio de um mesmo instante: ele fica inteiro para a próxima vez.
		const inteiras = todas.filter((l) => l.vistoUltimo < todas.at(-1)!.vistoUltimo);
		return inteiras.length > 0 ? inteiras : todas;
	}

	/** Notícia de outro Golem. Só entra se for mais nova do que o que ele mesmo sabe. */
	receber(l: Omit<Lugar, "id"> & { celula: string }): void {
		this.#sql(`
			INSERT INTO lugar (tipo, chave, dimensao, celula, x, y, z, quantidade, origem, dados, primeiro, ultimo, esgotado)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT (dimensao, tipo, chave, celula) DO UPDATE SET
				x = excluded.x, y = excluded.y, z = excluded.z, quantidade = excluded.quantidade, origem = excluded.origem,
				dados = excluded.dados, ultimo = excluded.ultimo, esgotado = excluded.esgotado
			WHERE excluded.ultimo > ultimo
		`).run(l.tipo, l.chave, l.dimensao, l.celula, l.x, l.y, l.z, l.quantidade, l.origem, JSON.stringify(l.dados), l.vistoPrimeiro, l.vistoUltimo, l.esgotado ? 1 : 0);
	}

	/** O lugar existe, mas não tem mais nada. Continua lembrado para não voltar à toa. */
	esgotar(id: number): void {
		this.#sql("UPDATE lugar SET esgotado = 1, quantidade = 0, ultimo = ? WHERE id = ?").run(this.#agora(), id);
	}

	esquecer(id: number): void {
		this.#sql("DELETE FROM lugar WHERE id = ?").run(id);
	}

	#vale(l: Pick<Lugar, "origem">): boolean {
		return !this.soVisto || l.origem !== "raio-x";
	}

	/** Tudo o que há em uma célula, inclusive o que já acabou. */
	naCelula(dimensao: string, tipo: Tipo, celula: string): Lugar[] {
		return this.#sql("SELECT * FROM lugar WHERE dimensao = ? AND tipo = ? AND celula = ?").all(dimensao, tipo, celula).map((l) => ler(l as Linha)).filter((l) => this.#vale(l));
	}

	/**
	 * Os melhores lugares para ir, pesando distância, confiança e perigo.
	 * "Ferro a 40 blocos visto há 10 minutos" ganha de "ferro a 30 visto há 5 dias ao lado de um gerador de monstros".
	 */
	buscar(q: {
		tipo: Tipo;
		chaves: readonly string[];
		perto: { x: number; y: number; z: number; dimensao: string };
		limite?: number;
		raio?: number;
		aceitar?: (l: Lugar) => boolean;
	}): Achado[] {
		const { perto, limite = 5, raio = Infinity } = q;
		const agora = this.#agora();
		const achados = new Map<number, Achado & { nota: number }>();
		const chaves = q.chaves.filter((c) => this.#sql("SELECT 1 FROM lugar WHERE dimensao = ? AND tipo = ? AND chave = ? AND esgotado = 0 LIMIT 1").get(perto.dimensao, q.tipo, c));
		if (chaves.length === 0) return [];
		// Abre a busca aos poucos. Para quando nada fora da faixa atual poderia ganhar do que já achou.
		for (const faixa of [32, 128, 512, 2048, 1e8]) {
			const f = Math.min(faixa, raio);
			for (const chave of chaves) {
				for (const linha of this.#noQuadrado(perto, f, q.tipo, chave)) {
					if (achados.has(Number(linha.id))) continue;
					const l = ler(linha);
					if (!this.#vale(l) || (q.aceitar && !q.aceitar(l))) continue;
					const distancia = Math.hypot(l.x - perto.x, l.y - perto.y, l.z - perto.z);
					if (distancia > raio) continue;
					const c = confianca(l, agora);
					achados.set(l.id, { ...l, distancia, confianca: c, nota: distancia - PESO_CONFIANCA * Math.log2(Math.max(c, 1e-6)) });
				}
			}
			if (f >= raio) break;
			if ([...achados.values()].filter((a) => a.nota <= f).length >= limite) break;
		}
		const melhores = [...achados.values()].sort((a, b) => a.nota - b.nota).slice(0, limite * 4);
		for (const a of melhores) a.nota += PESO_PERIGO * this.perigoEm(a);
		return melhores.sort((a, b) => a.nota - b.nota).slice(0, limite).map(({ nota: _, ...a }) => a);
	}

	*#noQuadrado(p: { x: number; z: number; dimensao: string }, raio: number, tipo: Tipo, chave: string): Generator<Linha> {
		const filtro = "SELECT * FROM lugar WHERE dimensao = ? AND tipo = ? AND chave = ? AND esgotado = 0";
		if (raio > 4096) {
			yield* this.#sql(filtro).all(p.dimensao, tipo, chave) as Linha[];
			return;
		}
		for (let faixa = Math.floor((p.x - raio) / 128); faixa <= Math.floor((p.x + raio) / 128); faixa++) {
			yield* this.#sql(`${filtro} AND faixa = ? AND z BETWEEN ? AND ?`)
				.all(p.dimensao, tipo, chave, faixa, p.z - raio, p.z + raio) as Linha[];
		}
	}

	/** Soma da confiança dos perigos lembrados a até 16 blocos. */
	perigoEm(p: { x: number; y: number; z: number; dimensao: string }): number {
		const agora = this.#agora();
		return this.#sql(
			"SELECT tipo, origem, ultimo, y FROM lugar WHERE dimensao = ? AND tipo = 'perigo' AND faixa BETWEEN ? AND ? AND x BETWEEN ? AND ? AND z BETWEEN ? AND ?",
		).all(p.dimensao, Math.floor((p.x - 16) / 128), Math.floor((p.x + 16) / 128), p.x - 16, p.x + 16, p.z - 16, p.z + 16).reduce((s, linha) => {
			const l = linha as Linha;
			if (Math.abs(Number(l.y) - p.y) > 16 || !this.#vale({ origem: l.origem as Origem })) return s;
			return s + confianca({ tipo: "perigo", origem: l.origem as Origem, vistoUltimo: Number(l.ultimo) }, agora);
		}, 0);
	}

	contar(tipo?: Tipo): number {
		const l = tipo
			? this.#sql("SELECT count(*) n FROM lugar WHERE tipo = ?").get(tipo)
			: this.#sql("SELECT count(*) n FROM lugar").get();
		return Number(l!.n);
	}

	/** Sem dimensão, olha o banco inteiro: não use em algo que roda o tempo todo. */
	todos(tipo: Tipo, dimensao?: string): Lugar[] {
		const linhas = dimensao === undefined
			? this.#sql("SELECT * FROM lugar WHERE tipo = ?").all(tipo)
			: this.#sql("SELECT * FROM lugar WHERE tipo = ? AND dimensao = ?").all(tipo, dimensao);
		return linhas.map((l) => ler(l as Linha)).filter((l) => this.#vale(l));
	}

	/** Estado do programa que precisa sobreviver a uma queda: fila, modo, base. */
	guardar(chave: string, valor: unknown): void {
		this.#sql("INSERT OR REPLACE INTO estado VALUES (?, ?)").run(chave, JSON.stringify(valor) as SQLInputValue);
	}

	guardado<T>(chave: string): T | undefined {
		const l = this.#sql("SELECT valor FROM estado WHERE chave = ?").get(chave);
		return l && (JSON.parse(String(l.valor)) as T);
	}

	/**
	 * Cópia de segurança em `<arquivo>.<data>`, com o banco em uso. Ficam só as 3 mais novas.
	 * Devolve o caminho da cópia.
	 */
	async copiar(arquivo: string): Promise<string> {
		const pasta = dirname(arquivo);
		mkdirSync(pasta, { recursive: true });
		const copia = `${arquivo}.${new Date(this.#agora()).toISOString().replace(/[:.]/g, "-")}`;
		// Só ganha o nome final quando está inteira.
		await backup(this.#db, `${copia}.parcial`);
		renameSync(`${copia}.parcial`, copia);
		const inicio = `${basename(arquivo)}.`;
		const copias = readdirSync(pasta).filter((n) => n.startsWith(inicio) && /^\d{4}-\d\d-\d\dT[\d-]+Z$/.test(n.slice(inicio.length))).sort();
		for (const velha of copias.slice(0, -COPIAS)) rmSync(join(pasta, velha));
		return copia;
	}
}

function ler(l: Linha): Lugar {
	return {
		id: Number(l.id), tipo: l.tipo as Tipo, chave: String(l.chave), dimensao: String(l.dimensao),
		x: Number(l.x), y: Number(l.y), z: Number(l.z), quantidade: Number(l.quantidade), origem: l.origem as Origem,
		dados: JSON.parse(String(l.dados)) as Record<string, unknown>,
		vistoPrimeiro: Number(l.primeiro), vistoUltimo: Number(l.ultimo), esgotado: l.esgotado === 1,
	};
}
