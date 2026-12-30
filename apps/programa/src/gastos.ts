import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { arquivoDeUso, type Chamada, lerUso } from "@golem/cerebro";
import { MAX_GOLEMS, nomesDosGolems, pastaDoChefe, pastaDoGolem } from "./configuracao.ts";

export type De = "golem" | "testes";
export type Periodo = "hoje" | "semana" | "tudo";

export interface Linha {
	papel: string;
	modelo: string;
	chamadas: number;
	falhas: number;
	mediana: number;
	pior: number;
	/** Tudo o que entrou, com o que veio do cache. */
	entrada: number;
	cache: number;
	saida: number;
	pensou: number;
	valor: number;
}
export interface Resumo { linhas: Linha[]; total: Linha; ultimas: Chamada[] }
/** `quem`: o total de cada Golem, com o nome em `papel`. Só quem usou a IA. */
export type Gastos = Resumo & { quem: Linha[] };

const ULTIMAS = 60;

export function desdeQuando(p: Periodo, agora = Date.now()): number {
	if (p === "tudo") return 0;
	if (p === "semana") return agora - 7 * 86_400_000;
	return new Date(agora).setHours(0, 0, 0, 0);
}

function juntar(papel: string, modelo: string, cs: readonly Chamada[]): Linha {
	const soma = (campo: "entrada" | "cache" | "saida" | "pensou" | "valor") => cs.reduce((s, c) => s + c[campo], 0);
	// A que falhou por prazo ou queda diria pouco sobre a pressa do modelo.
	const tempos = cs.filter((c) => c.fim === "ok").map((c) => c.ms).sort((a, b) => a - b);
	return {
		papel, modelo, chamadas: cs.length, falhas: cs.filter((c) => c.fim !== "ok").length,
		mediana: tempos[Math.floor((tempos.length - 1) / 2)] ?? 0, pior: tempos.at(-1) ?? 0,
		entrada: soma("entrada"), cache: soma("cache"), saida: soma("saida"), pensou: soma("pensou"), valor: soma("valor"),
	};
}

export function resumir(chamadas: readonly Chamada[]): Resumo {
	const grupos = Map.groupBy(chamadas, (c) => `${c.papel}\n${c.modelo}`);
	return {
		linhas: [...grupos.values()].map((cs) => juntar(cs[0]!.papel, cs[0]!.modelo, cs)).sort((a, b) => b.valor - a.valor),
		total: juntar("", "", chamadas),
		ultimas: [...chamadas].sort((a, b) => b.quando - a.quando).slice(0, ULTIMAS),
	};
}

/** O teste da tela guarda o gasto à parte: o arquivo do Golem é regravado por ele enquanto está ligado. */
export const GASTO_DO_TESTE = "teste-ia.json";
export const GASTO_DAS_CONSTRUCOES = "construcoes-ia.json";

/** Onde cada um anota o que gastou. O chefe também usa a IA, para as frases que não entendeu. */
export const usoDeCada = (dados: string): [nome: string, arquivo: string][] => [
	...nomesDosGolems(MAX_GOLEMS).map((n, i): [string, string] => [n, arquivoDeUso(join(pastaDoGolem(dados, i), "gasto.json"))]),
	["Chefe", arquivoDeUso(join(pastaDoChefe(dados), "gasto.json"))], ["Construções", arquivoDeUso(join(dados, GASTO_DAS_CONSTRUCOES))], ["Botão Testar", arquivoDeUso(join(dados, GASTO_DO_TESTE))],
];

export function arquivosDeUso(de: De, { dados, raiz }: { dados: string; raiz: string }): string[] {
	if (de === "golem") return usoDeCada(dados).map(([, arquivo]) => arquivo);
	const teste = join(raiz, "run", "teste");
	// Cada prova guarda o dela. As da IA de mentira não dizem nada sobre tempo nem tokens.
	return [...["diarios", "vida"].map((p) => join(teste, p)).filter((p) => existsSync(p))
		.flatMap((p) => readdirSync(p).filter((f) => f.endsWith("-uso.jsonl") && !f.includes("mentira")).map((f) => join(p, f))), ...pastas(teste).flatMap((p) => dosEnsaios(join(teste, p)))];
}

const pastas = (p: string) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);
const DE_CADA = /^(chefe|golem\d*)$/;
/** Nos ensaios da vila, o chefe e cada Golem têm a pasta deles; na cópia guardada de um ensaio, um andar abaixo. */
function dosEnsaios(p: string): string[] {
	if (!/^(ensaio|base|cenas?|palco)/.test(basename(p))) return [];
	const dentro = pastas(p), daqui = (de: string, nomes: string[]) => nomes.filter((n) => DE_CADA.test(n)).map((n) => join(de, n, "gasto-uso.jsonl")).filter((a) => existsSync(a));
	return [...daqui(p, dentro), ...dentro.filter((n) => !DE_CADA.test(n)).flatMap((n) => daqui(join(p, n), pastas(join(p, n))))];
}
/** De quem é o gasto, pela pasta: `Chefe`, `Golem2`. */
const deQuem = (arquivo: string) => { const n = basename(dirname(arquivo)); return DE_CADA.test(n) ? n[0]!.toUpperCase() + n.slice(1) : "Provas"; };

/** O mesmo ensaio pode estar na pasta dele e na cópia guardada: cada chamada conta uma vez. */
function dosTestes(arquivos: readonly string[], desde: number): (readonly [string, Chamada[]])[] {
	const vistas = new Set<string>(), por = new Map<string, Chamada[]>();
	for (const a of arquivos) for (const c of lerUso(a, desde)) {
		const k = `${c.quando} ${c.papel} ${c.ms} ${c.entrada} ${c.saida}`;
		if (vistas.has(k)) continue;
		vistas.add(k);
		const nome = deQuem(a);
		por.set(nome, [...(por.get(nome) ?? []), c]);
	}
	return [...por].sort(([a], [b]) => a.localeCompare(b));
}

export function gastos(de: De, periodo: Periodo, onde: { dados: string; raiz: string }): Gastos {
	const desde = desdeQuando(periodo);
	const cada = de === "testes" ? dosTestes(arquivosDeUso(de, onde), desde) : usoDeCada(onde.dados).map(([nome, arquivo]) => [nome, lerUso(arquivo, desde)] as const);
	return { ...resumir(cada.flatMap(([, cs]) => cs)), quem: cada.filter(([, cs]) => cs.length > 0).map(([nome, cs]) => juntar(nome, "", cs)) };
}
