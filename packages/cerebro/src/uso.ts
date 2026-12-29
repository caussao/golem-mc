import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Papel } from "./config.ts";

/** Uma chamada à IA, para a pessoa ver onde vão o tempo e os tokens. */
export interface Chamada {
	quando: number;
	papel: Papel;
	modelo: string;
	ms: number;
	/** Tudo o que entrou, com o que veio do cache. */
	entrada: number;
	cache: number;
	/** Tudo o que saiu, com o que ele pensou. */
	saida: number;
	pensou: number;
	/** Em dólares, pelo preço da API, mesmo quando sai do plano. */
	valor: number;
	/** `ok`, ou por que não serviu. */
	fim: string;
	pergunta: string;
	resposta: string;
}

const MAXIMO = 5 * 1024 * 1024;
const VELHO = ".antigo";

export const arquivoDeUso = (arquivoDeGasto: string) => arquivoDeGasto.replace(/(\.json)?$/, "-uso.jsonl");

/** Uma linha por chamada. Ao crescer demais, o arquivo vira o antigo e começa outro. */
export function anotarUso(arquivo: string, c: Chamada): void {
	try {
		mkdirSync(dirname(arquivo), { recursive: true });
		if (existsSync(arquivo) && statSync(arquivo).size > MAXIMO) renameSync(arquivo, arquivo + VELHO);
		appendFileSync(arquivo, `${JSON.stringify(c)}\n`);
	} catch { /* É só para consulta: a IA não para por causa disso. */ }
}

export function lerUso(arquivo: string, desde = 0): Chamada[] {
	return [arquivo + VELHO, arquivo].filter((a) => existsSync(a)).flatMap((a) => readFileSync(a, "utf8").split("\n")).flatMap((l) => {
		try {
			const c = JSON.parse(l) as Chamada;
			return c.quando >= desde ? [c] : [];
		} catch {
			return [];
		}
	});
}
