import { existsSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";

/**
 * O mapa da equipe, por pedaço de 16 por 16: altura, bloco de cima, bioma e o que há na superfície, por alto. Fica no
 * quadro comum (ou na memória de quem joga sozinho) e se atualiza sempre que alguém passa e olha em volta. Guarda também
 * onde cada espécie foi vista e abatida: bicho manso não some do mundo sozinho, e onde pastou um costumam pastar outros.
 */

/** O que se sabe de um pedaço agora. O que faltar fica como estava. */
export interface PedacoNovo {
	cx: number; cz: number; y?: number | undefined; topo?: string | undefined; bioma?: string | undefined;
	/** Chão, de 1 a 100: a parte do pedaço, por alto. Ausente: desta vez ninguém mediu. */
	chao?: Readonly<Record<string, number>> | undefined;
	/** Blocos de tronco por espécie. Ausente: não dá para dizer que não há. */
	troncos?: Readonly<Record<string, number>> | undefined;
}
export interface PedacoDoMapa {
	cx: number; cz: number; y?: number; topo?: string; bioma?: string; tem: Record<string, number>; visto: number; de: string;
}
/** Um pedaço com a hora em que alguém passou perto o bastante para ver os bichos dali. 0: nunca. */
export type PedacoLido = PedacoDoMapa & { bichos: number };
export interface GrupoDeBichos { especie: string; x: number; y: number; z: number; n: number }
export interface BichoDoMapa {
	especie: string; x: number; y: number; z: number;
	/** O maior rebanho visto ali de uma vez, e quantos devem restar. */
	maior: number; restam: number;
	/** Em quantas ocasiões separadas foi visto. */
	vezes: number; abatidos: number;
	visto: number; abatido: number;
	/** Quando alguém olhou e não havia mais nenhum. */
	vazio: number;
	de: string;
}
export interface Area { x0: number; z0: number; x1: number; z1: number }

/** Lado, em blocos, da região em que os bichos são contados juntos. */
export const REGIAO_DOS_BICHOS = 64;
/** Pedaço igual, visto há menos que isto: não vale gravar outra vez. */
const RENOVAR_S = 120;
/** Visto de novo depois disto, é outra ocasião. */
const OUTRA_VEZ_S = 600;
const DIMENSOES = ["overworld", "the_nether", "the_end"];
const CHAO = /^(?:sand|red_sand|gravel|clay|water|lava|snow|ice)$/;

const CRIAR = `
	CREATE TABLE IF NOT EXISTS nome_curto (id INTEGER PRIMARY KEY, texto TEXT NOT NULL UNIQUE);
	CREATE TABLE IF NOT EXISTS pedaco (
		d INTEGER NOT NULL, cx INTEGER NOT NULL, cz INTEGER NOT NULL, seq INTEGER NOT NULL, visto INTEGER NOT NULL, bichos INTEGER NOT NULL,
		de INTEGER NOT NULL, y INTEGER, topo INTEGER, bioma INTEGER, tem TEXT, PRIMARY KEY (d, cx, cz)
	) WITHOUT ROWID;
	CREATE INDEX IF NOT EXISTS pedaco_seq ON pedaco (seq);
	CREATE TABLE IF NOT EXISTS bicho (
		d INTEGER NOT NULL, especie INTEGER NOT NULL, rx INTEGER NOT NULL, rz INTEGER NOT NULL, seq INTEGER NOT NULL,
		x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, maior INTEGER NOT NULL, restam INTEGER NOT NULL, vezes INTEGER NOT NULL,
		abatidos INTEGER NOT NULL, visto INTEGER NOT NULL, abatido INTEGER NOT NULL, vazio INTEGER NOT NULL, de INTEGER NOT NULL,
		PRIMARY KEY (d, especie, rx, rz)
	) WITHOUT ROWID;
`;

/** "sand=40,oak_log=12": curto no arquivo, e legível para quem abrir o banco. */
const juntar = (tem: Readonly<Record<string, number>>) => Object.entries(tem).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(",") || null;
function separar(tem: unknown): Record<string, number> {
	const r: Record<string, number> = {};
	if (typeof tem === "string") for (const par of tem.split(",")) {
		const i = par.indexOf("=");
		r[par.slice(0, i)] = Number(par.slice(i + 1));
	}
	return r;
}
const numeroDa = (dimensao: string) => { const i = DIMENSOES.indexOf(dimensao); return i < 0 ? DIMENSOES.length : i; };
type Linha = Record<string, string | number | null>;

/** Os nomes (blocos, biomas, Golems) viram números: o mesmo texto não se repete a cada pedaço. */
class Nomes {
	readonly #db: DatabaseSync;
	readonly #porTexto = new Map<string, number>();
	readonly #porNumero = new Map<number, string>();
	constructor(db: DatabaseSync) { this.#db = db; }
	#aprender(): void {
		for (const l of this.#db.prepare("SELECT id, texto FROM nome_curto").all()) {
			this.#porTexto.set(String(l.texto), Number(l.id));
			this.#porNumero.set(Number(l.id), String(l.texto));
		}
	}
	/** Só dentro de uma gravação. */
	numero(texto: string): number {
		let n = this.#porTexto.get(texto);
		if (n === undefined) {
			this.#db.prepare("INSERT OR IGNORE INTO nome_curto (texto) VALUES (?)").run(texto);
			this.#aprender();
			n = this.#porTexto.get(texto)!;
		}
		return n;
	}
	procurar(texto: string): number | undefined {
		if (!this.#porTexto.has(texto)) this.#aprender();
		return this.#porTexto.get(texto);
	}
	texto(n: unknown): string | undefined {
		if (n === null || n === undefined) return undefined;
		if (!this.#porNumero.has(Number(n))) this.#aprender();
		return this.#porNumero.get(Number(n));
	}
	/** Uma gravação desfeita leva os nomes novos junto. */
	esquecer(): void {
		this.#porTexto.clear();
		this.#porNumero.clear();
	}
}

const lerPedaco = (l: Linha, nomes: Nomes): PedacoLido => {
	const topo = nomes.texto(l.topo), bioma = nomes.texto(l.bioma);
	return {
		cx: Number(l.cx), cz: Number(l.cz), ...(l.y === null ? {} : { y: Number(l.y) }), ...(topo ? { topo } : {}), ...(bioma ? { bioma } : {}),
		tem: separar(l.tem), visto: Number(l.visto) * 1000, de: nomes.texto(l.de) ?? "", bichos: Number(l.bichos) * 1000,
	};
};
const lerBicho = (l: Linha, nomes: Nomes): BichoDoMapa => ({
	especie: nomes.texto(l.especie) ?? "", x: Number(l.x), y: Number(l.y), z: Number(l.z), maior: Number(l.maior), restam: Number(l.restam), vezes: Number(l.vezes),
	abatidos: Number(l.abatidos), visto: Number(l.visto) * 1000, abatido: Number(l.abatido) * 1000, vazio: Number(l.vazio) * 1000, de: nomes.texto(l.de) ?? "",
});

export class Mapa {
	readonly nome: string;
	readonly #db: DatabaseSync;
	readonly #agora: () => number;
	readonly #nomes: Nomes;
	readonly #comandos = new Map<string, StatementSync>();

	/** `db`: um banco já aberto por quem chama, que também o fecha. */
	constructor(db: DatabaseSync, nome: string, agora: () => number = Date.now) {
		this.#db = db;
		this.nome = nome;
		this.#agora = agora;
		db.exec(CRIAR);
		this.#nomes = new Nomes(db);
	}

	#sql(texto: string): StatementSync {
		let c = this.#comandos.get(texto);
		if (!c) this.#comandos.set(texto, (c = this.#db.prepare(texto)));
		return c;
	}
	#gravar(fazer: () => void): void {
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			fazer();
			this.#db.exec("COMMIT");
		} catch (e) {
			this.#db.exec("ROLLBACK");
			this.#nomes.esquecer();
			throw e;
		}
	}
	#seq(tabela: "pedaco" | "bicho"): number {
		return Number(this.#sql(`SELECT max(seq) n FROM ${tabela}`).get()!.n ?? 0);
	}

	/** Anota o que ele vê. `bichosVistos`: destes pedaços ele também enxergaria qualquer bicho. */
	anotar(dimensao: string, pedacos: readonly PedacoNovo[], bichosVistos: (p: PedacoNovo) => boolean = () => false): void {
		const d = numeroDa(dimensao), agora = Math.floor(this.#agora() / 1000);
		const ler = this.#sql("SELECT * FROM pedaco WHERE d = ? AND cx = ? AND cz = ?");
		// Lê antes de pedir a vez de gravar: parado no mesmo lugar, quase nada muda e ninguém espera por ele.
		const mudam = pedacos.flatMap((p) => {
			const l = ler.get(d, p.cx, p.cz) as Linha | undefined, antes = l && lerPedaco(l, this.#nomes);
			const tinha = Object.entries(antes?.tem ?? {});
			const tem = {
				...(p.chao ?? Object.fromEntries(tinha.filter(([k]) => CHAO.test(k)))),
				...(p.troncos ?? Object.fromEntries(tinha.filter(([k]) => !CHAO.test(k)))),
			};
			const novo = { y: p.y ?? (p.topo === "water" || p.topo === "lava" ? undefined : antes?.y), topo: p.topo ?? antes?.topo, bioma: p.bioma ?? antes?.bioma, tem: juntar(tem) };
			const viuBichos = bichosVistos(p) ? agora : Number(l?.bichos ?? 0);
			const mudou = !antes || agora - Number(l!.visto) >= RENOVAR_S || novo.y !== antes.y || novo.topo !== antes.topo || novo.bioma !== antes.bioma || novo.tem !== l!.tem;
			return mudou || viuBichos - Number(l!.bichos) >= RENOVAR_S ? [{ p, novo, viuBichos, mudou }] : [];
		});
		if (mudam.length === 0) return;
		this.#gravar(() => {
			let seq = this.#seq("pedaco");
			const eu = this.#nomes.numero(this.nome), n = (t: string | undefined) => (t === undefined ? null : this.#nomes.numero(t));
			for (const { p, novo, viuBichos, mudou } of mudam) {
				if (!mudou) this.#sql("UPDATE pedaco SET bichos = max(bichos, ?) WHERE d = ? AND cx = ? AND cz = ?").run(viuBichos, d, p.cx, p.cz);
				else this.#sql(`INSERT INTO pedaco VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
					ON CONFLICT (d, cx, cz) DO UPDATE SET seq = excluded.seq, visto = excluded.visto, bichos = max(bichos, excluded.bichos), de = excluded.de,
						y = excluded.y, topo = excluded.topo, bioma = excluded.bioma, tem = excluded.tem`)
					.run(d, p.cx, p.cz, ++seq, agora, viuBichos, eu, novo.y ?? null, n(novo.topo), n(novo.bioma), novo.tem);
			}
		});
	}

	#gravarBicho(d: number, especie: string, p: { x: number; y: number; z: number }, mudar: (b: BichoDoMapa & { novo: boolean }) => void): void {
		const id = this.#nomes.numero(especie), rx = Math.floor(p.x / REGIAO_DOS_BICHOS), rz = Math.floor(p.z / REGIAO_DOS_BICHOS);
		const l = this.#sql("SELECT * FROM bicho WHERE d = ? AND especie = ? AND rx = ? AND rz = ?").get(d, id, rx, rz) as Linha | undefined;
		const b = { ...(l ? lerBicho(l, this.#nomes) : { especie, x: p.x, y: p.y, z: p.z, maior: 0, restam: 0, vezes: 0, abatidos: 0, visto: 0, abatido: 0, vazio: 0, de: this.nome }), novo: !l };
		const era = JSON.stringify(b);
		mudar(b);
		if (!b.novo && JSON.stringify(b) === era) return;
		const s = (ms: number) => Math.floor(ms / 1000);
		this.#sql("INSERT OR REPLACE INTO bicho VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(d, id, rx, rz, this.#seq("bicho") + 1,
			Math.floor(b.x), Math.floor(b.y), Math.floor(b.z), b.maior, b.restam, b.vezes, b.abatidos, s(b.visto), s(b.abatido), s(b.vazio), this.#nomes.numero(b.de));
	}

	/** Os bichos soltos que ele vê de `daqui`, num raio em que veria todos. Região inteira à vista e sem a espécie: acabou ali. */
	anotarBichos(dimensao: string, daqui: { x: number; z: number }, raio: number, bichos: readonly GrupoDeBichos[]): void {
		const d = numeroDa(dimensao), agora = Math.floor(this.#agora() / 1000) * 1000, R = REGIAO_DOS_BICHOS;
		const inteira = (rx: number, rz: number) => [0, R].every((x) => [0, R].every((z) => Math.hypot(rx * R + x - daqui.x, rz * R + z - daqui.z) <= raio));
		const grupos = new Map<string, GrupoDeBichos>();
		for (const b of bichos) {
			const k = `${b.especie}:${Math.floor(b.x / R)},${Math.floor(b.z / R)}`, g = grupos.get(k);
			if (!g) grupos.set(k, { ...b });
			else g.n += b.n;
		}
		const sumiram = this.bichos(dimensao, undefined, { x0: daqui.x - raio, z0: daqui.z - raio, x1: daqui.x + raio, z1: daqui.z + raio })
			.filter((b) => (b.restam > 0 || agora - b.vazio >= RENOVAR_S * 1000) && inteira(Math.floor(b.x / R), Math.floor(b.z / R)) && !grupos.has(`${b.especie}:${Math.floor(b.x / R)},${Math.floor(b.z / R)}`));
		if (grupos.size + sumiram.length === 0) return;
		this.#gravar(() => {
			for (const g of grupos.values()) this.#gravarBicho(d, g.especie, g, (b) => {
				const n = inteira(Math.floor(g.x / R), Math.floor(g.z / R)) ? g.n : Math.max(g.n, b.restam);
				// O mesmo rebanho, há um instante: o que importa à equipe não mudou.
				if (!b.novo && n === b.restam && agora - b.visto < 30_000) return;
				if (agora - b.visto >= OUTRA_VEZ_S * 1000) b.vezes++;
				Object.assign(b, { x: Math.floor(g.x), y: Math.floor(g.y), z: Math.floor(g.z), restam: n, maior: Math.max(b.maior, n), visto: agora, de: this.nome });
			});
			for (const s of sumiram) this.#gravarBicho(d, s.especie, s, (b) => { b.restam = 0; b.vazio = agora; });
		});
	}

	/** Ele abateu um aqui. */
	abateu(dimensao: string, especie: string, onde: { x: number; y: number; z: number }): void {
		const agora = Math.floor(this.#agora() / 1000) * 1000;
		this.#gravar(() => this.#gravarBicho(numeroDa(dimensao), especie, onde, (b) => {
			if (agora - b.visto >= OUTRA_VEZ_S * 1000) b.vezes++;
			Object.assign(b, { x: Math.floor(onde.x), y: Math.floor(onde.y), z: Math.floor(onde.z), restam: Math.max(0, b.restam - 1), maior: Math.max(1, b.maior), abatidos: b.abatidos + 1, abatido: agora, visto: agora, de: this.nome });
		}));
	}

	/** Os pedaços conhecidos que tocam a área, em blocos. */
	pedacos(dimensao: string, a: Area): PedacoLido[] {
		return this.#sql(`WITH RECURSIVE c(cx) AS (SELECT ? UNION ALL SELECT cx + 1 FROM c WHERE cx < ?)
			SELECT p.* FROM c CROSS JOIN pedaco p ON p.d = ? AND p.cx = c.cx AND p.cz BETWEEN ? AND ?`)
			.all(Math.floor(a.x0 / 16), Math.floor(a.x1 / 16), numeroDa(dimensao), Math.floor(a.z0 / 16), Math.floor(a.z1 / 16)).map((l) => lerPedaco(l as Linha, this.#nomes));
	}

	/** Pedaços, no mapa inteiro, com algum destes na superfície. Olha tudo: só para quando perto não há. */
	comIsto(dimensao: string, blocos: readonly string[]): PedacoLido[] {
		if (blocos.length === 0) return [];
		return this.#db.prepare(`SELECT * FROM pedaco WHERE d = ? AND (${blocos.map(() => "instr(',' || tem, ?) > 0").join(" OR ")})`)
			.all(numeroDa(dimensao), ...blocos.map((b) => `,${b}=`)).map((l) => lerPedaco(l as Linha, this.#nomes));
	}

	pedaco(dimensao: string, p: { x: number; z: number }): PedacoLido | undefined {
		const l = this.#sql("SELECT * FROM pedaco WHERE d = ? AND cx = ? AND cz = ?").get(numeroDa(dimensao), Math.floor(p.x / 16), Math.floor(p.z / 16));
		return l && lerPedaco(l as Linha, this.#nomes);
	}

	/** Onde cada espécie foi vista ou abatida. Sem `especies`, todas. */
	bichos(dimensao: string, especies?: readonly string[], a?: Area): BichoDoMapa[] {
		const ids = especies?.map((e) => this.#nomes.procurar(e)).filter((n) => n !== undefined);
		if (ids?.length === 0) return [];
		const todas = this.#sql("SELECT * FROM bicho WHERE d = ? AND (? = '' OR especie IN (SELECT value FROM json_each(?)))")
			.all(numeroDa(dimensao), ids ? "sim" : "", JSON.stringify(ids ?? [])).map((l) => lerBicho(l as Linha, this.#nomes));
		return a ? todas.filter((b) => b.x >= a.x0 && b.x <= a.x1 && b.z >= a.z0 && b.z <= a.z1) : todas;
	}

	contar(): number {
		return Number(this.#sql("SELECT count(*) n FROM pedaco").get()!.n);
	}
}

/** Guarde e devolva como veio. */
export interface CursorDoMapa { pedacos: number; lugares: number; bichos: number }
export interface PontoDoMapa {
	id: string; tipo: "recurso" | "bicho" | "bau" | "cama" | "estacao" | "estrutura" | "perigo"; chave: string;
	x: number; y: number; z: number; n: number; abatidos?: number; visto: number; de: string; acabou?: true;
}
export interface LeituraDoMapa {
	seq: CursorDoMapa; mais: boolean; pedacos: PedacoDoMapa[]; pontos: PontoDoMapa[];
	golems: { nome: string; x: number; y: number; z: number; quando: number; agora: boolean }[];
}
/** Golem que não dá sinal há mais tempo que isto pode não estar mais ali. */
const SINAL_VALE_MS = 20_000;

/** O mapa para quem só olha, como a tela do programa: abre o quadro só para leitura e não segura ninguém. */
export class LeitorDoMapa {
	readonly #db: DatabaseSync;
	readonly #agora: () => number;
	#nomes: Nomes;
	#tabelas = new Set<string>();

	constructor(arquivo: string, agora: () => number = Date.now) {
		if (!existsSync(arquivo)) throw new Error(`não há quadro da equipe em ${arquivo}`);
		this.#db = new DatabaseSync(arquivo, { readOnly: true, timeout: 2000 });
		this.#agora = agora;
		this.#nomes = new Nomes(this.#db);
	}

	fechar(): void {
		this.#db.close();
	}

	/** Os Golems podem criar as tabelas depois que a tela já abriu o arquivo. */
	#tem(tabela: string): boolean {
		if (!this.#tabelas.has(tabela)) this.#tabelas = new Set(this.#db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((l) => String(l.name)));
		return this.#tabelas.has(tabela);
	}

	ler(q: { dimensao: string; area?: Area; desde?: CursorDoMapa | undefined; limite?: number }): LeituraDoMapa {
		const { dimensao, area, limite = 20_000 } = q, seq = { ...(q.desde ?? { pedacos: 0, lugares: 0, bichos: 0 }) }, d = numeroDa(dimensao);
		let mais = false;
		const dentro = (p: { x: number; z: number }) => !area || (p.x >= area.x0 && p.x <= area.x1 && p.z >= area.z0 && p.z <= area.z1);
		// Na memória de quem joga sozinho os lugares não têm número de ordem: vale a hora.
		const sozinho = this.#tem("estado");
		const linhas = (qual: keyof CursorDoMapa, tabela: string, filtro: string, valor: string | number): Linha[] => {
			if (!this.#tem(tabela)) return [];
			const ordem = sozinho && tabela === "lugar" ? "ultimo" : "seq";
			// O "+" impede o banco de varrer a dimensão inteira em vez de ir direto ao que é novo.
			// O fim é lido antes: o que está fora da área ou da dimensão também conta como lido.
			const fim = Number(this.#db.prepare(`SELECT max(${ordem}) n FROM ${tabela}`).get()!.n ?? 0);
			const r = this.#db.prepare(`SELECT * FROM ${tabela} WHERE ${ordem} > ? AND ${ordem} <= ? AND +${filtro} ORDER BY ${ordem} LIMIT ?`).all(seq[qual], fim, valor, limite) as Linha[];
			if (r.length === limite) mais = true;
			seq[qual] = r.length === limite ? Number(r.at(-1)![ordem]) : Math.max(seq[qual], fim);
			return r;
		};
		const pedacos = linhas("pedacos", "pedaco", "d = ?", d).filter((l) => dentro({ x: Number(l.cx) * 16 + 8, z: Number(l.cz) * 16 + 8 })).map((l) => { const { bichos: _, ...p } = lerPedaco(l, this.#nomes); return p; });
		const pontos: PontoDoMapa[] = [];
		for (const l of linhas("lugares", "lugar", "dimensao = ?", dimensao)) {
			let c: { x: number; y: number; z: number; quantidade: number; esgotado: boolean };
			try {
				c = sozinho ? { x: Number(l.x), y: Number(l.y), z: Number(l.z), quantidade: Number(l.quantidade), esgotado: l.esgotado === 1 } : JSON.parse(String(l.corpo));
			} catch {
				// Uma linha estragada não pode apagar o mapa inteiro da tela.
				continue;
			}
			const tipo = l.tipo === "estacao" && l.chave === "bed" ? "cama" : String(l.tipo);
			// O bicho vem da contagem que dura, e o bioma já está no pedaço.
			if (!dentro(c) || tipo === "mob" || tipo === "bioma") continue;
			pontos.push({ id: `${l.tipo}:${l.chave}:${l.celula}`, tipo: tipo as PontoDoMapa["tipo"], chave: String(l.chave), x: c.x, y: c.y, z: c.z, n: c.quantidade, visto: Number(l.ultimo), de: String(l.de ?? ""), ...(c.esgotado ? { acabou: true } : {}) });
		}
		for (const l of linhas("bichos", "bicho", "d = ?", d)) {
			const b = lerBicho(l, this.#nomes);
			if (dentro(b)) pontos.push({ id: `bicho:${b.especie}:${l.rx},${l.rz}`, tipo: "bicho", chave: b.especie, x: b.x, y: b.y, z: b.z, n: b.restam, abatidos: b.abatidos, visto: b.visto, de: b.de, ...(b.restam === 0 ? { acabou: true } : {}) });
		}
		const golems = !this.#tem("golem") ? [] : this.#db.prepare("SELECT * FROM golem WHERE dimensao = ?").all(dimensao)
			.map((l) => ({ nome: String(l.nome), x: Number(l.x), y: Number(l.y), z: Number(l.z), quando: Number(l.quando), agora: this.#agora() - Number(l.quando) < SINAL_VALE_MS }));
		return { seq, mais, pedacos, pontos, golems };
	}
}
