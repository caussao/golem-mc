import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { type CursorDoMapa, LeitorDoMapa, type LeituraDoMapa, type PedacoDoMapa, type PontoDoMapa } from "@golem/memoria";

/**
 * Tudo o que a tela lê do que os Golems sabem do mundo, no formato do mapa da equipe (`LeitorDoMapa`). O que foi visto
 * antes de existir o mapa sai no mesmo formato, com menos detalhe: do bioma por região e do que se achou em cada pedaço.
 */

/** Marca de lugar que só serve ao lenhador. */
const NAO_MOSTRA = "pe-cortado";

/** Abre, lê e fecha: um arquivo de teste preso por esta tela não poderia ser mudado de lugar. */
export function lerMapa(arquivo: string, dimensao: string, desde?: CursorDoMapa): LeituraDoMapa {
	const leitor = new LeitorDoMapa(arquivo);
	let l: LeituraDoMapa;
	try {
		l = leitor.ler({ dimensao, desde });
	} finally {
		leitor.fechar();
	}
	l.pontos = l.pontos.filter((p) => p.chave !== NAO_MOSTRA);
	if (desde) return l;
	const tem = new Set(l.pedacos.map((p) => `${p.cx},${p.cz}`)), bichos = new Set(l.pontos.filter((p) => p.tipo === "bicho").map((p) => p.chave));
	const antigo = comDb(arquivo, (db) => ({ pedacos: pedacosAntigos(db, dimensao), bichos: bichosAntigos(db, dimensao) }));
	return { ...l, pedacos: [...antigo.pedacos.filter((p) => !tem.has(`${p.cx},${p.cz}`)), ...l.pedacos], pontos: [...l.pontos, ...antigo.bichos.filter((p) => !bichos.has(p.chave))] };
}

function comDb<T>(arquivo: string, fazer: (db: DatabaseSync) => T): T {
	const db = new DatabaseSync(arquivo, { readOnly: true, timeout: 2000 });
	try {
		return fazer(db);
	} finally {
		db.close();
	}
}
const existe = (db: DatabaseSync, tabela: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tabela) !== undefined;
/** Como se lê uma linha de `lugar`: no quadro da equipe o corpo é um JSON; na memória de um Golem, colunas. */
const campos = (db: DatabaseSync) => (existe(db, "reserva") ? { x: "json_extract(corpo, '$.x')", y: "json_extract(corpo, '$.y')", z: "json_extract(corpo, '$.z')", n: "json_extract(corpo, '$.quantidade')", de: "de" } : { x: "x", y: "y", z: "z", n: "quantidade", de: "''" });

function bichosAntigos(db: DatabaseSync, dimensao: string): PontoDoMapa[] {
	if (!existe(db, "lugar")) return [];
	const c = campos(db);
	return db.prepare(`SELECT chave, celula, ultimo, ${c.x} AS x, ${c.y} AS y, ${c.z} AS z, ${c.n} AS n, ${c.de} AS de FROM lugar WHERE dimensao = ? AND tipo = 'mob'`).all(dimensao)
		.map((l) => ({ id: `mob:${l.chave}:${l.celula}`, tipo: "bicho", chave: String(l.chave), x: Number(l.x), y: Number(l.y), z: Number(l.z), n: Number(l.n), visto: Number(l.ultimo), de: String(l.de) }));
}

const NO_CHAO = /_log$|^(?:clay|sand|red_sand|gravel|water)$/;
function pedacosAntigos(db: DatabaseSync, dimensao: string): PedacoDoMapa[] {
	if (!existe(db, "lugar")) return [];
	const c = campos(db), biomas = new Map<string, string>();
	for (const b of db.prepare(`SELECT chave, celula FROM lugar WHERE dimensao = ? AND tipo = 'bioma' ORDER BY ultimo`).all(dimensao)) biomas.set(String(b.celula), String(b.chave));
	const saem = new Map<string, PedacoDoMapa>();
	for (const l of db.prepare(`SELECT celula, chave, ultimo, ${c.de} AS de, ${c.n} AS n FROM lugar WHERE dimensao = ? AND tipo = 'recurso'`).all(dimensao)) {
		const celula = String(l.celula), [cx, cz] = celula.split(",").map(Number) as [number, number];
		if (!/^-?\d+,-?\d+$/.test(celula)) continue;
		const bioma = biomas.get(`${Math.floor(cx / 4)},${Math.floor(cz / 4)}`);
		let p = saem.get(celula);
		// Sem altura: a que se guardava era a de quem olhava, às vezes no fundo da mina.
		if (!p) saem.set(celula, (p = { cx, cz, tem: {}, visto: 0, de: "", ...(bioma ? { bioma } : {}) }));
		if (NO_CHAO.test(String(l.chave)) && Number(l.n) > 0) p.tem[String(l.chave)] = Number(l.n);
		if (Number(l.ultimo) > p.visto) [p.visto, p.de] = [Number(l.ultimo), String(l.de)];
	}
	return [...saem.values()];
}

/** As dimensões em que já se viu alguma coisa. */
export function dimensoes(arquivo: string): string[] {
	return comDb(arquivo, (db) => {
		const de = ["lugar", "golem"].filter((t) => existe(db, t)).map((t) => `SELECT DISTINCT dimensao FROM ${t}`);
		return de.length === 0 ? [] : db.prepare(de.join(" UNION ")).all().map((l) => String(l.dimensao));
	});
}

export interface Obra { nome: string; tipo: string; estado: string; x: number; z: number; largura: number; fundo: number }
/** As obras da vila, do que o chefe guarda. Os buracos a tapar não interessam a quem olha o mapa. */
export function obrasDaVila(arquivo: string, dimensao: string): Obra[] {
	if (!existsSync(arquivo)) return [];
	return comDb(arquivo, (db) => {
		if (!existe(db, "estado")) return [];
		const guardado = db.prepare("SELECT valor FROM estado WHERE chave = 'vila'").get();
		const vila = guardado && JSON.parse(String(guardado.valor)) as { dimensao?: string; lotes?: { nome: string; tipo: string; estado: string; origem?: { x: number; z: number }; area?: { x: number; z: number; largura: number; fundo: number }; projeto?: { tamanho?: { x: number; z: number } } }[] } | null;
		if (!vila?.lotes || (vila.dimensao ?? "overworld") !== dimensao) return [];
		return vila.lotes.flatMap((l): Obra[] => {
			const t = l.projeto?.tamanho, a = l.origem && t ? { x: l.origem.x, z: l.origem.z, largura: t.x, fundo: t.z } : l.area;
			return a && l.tipo !== "buraco" ? [{ nome: l.nome, tipo: l.tipo, estado: l.estado, x: a.x, z: a.z, largura: a.largura, fundo: a.fundo }] : [];
		});
	});
}
