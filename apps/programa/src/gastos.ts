import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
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

/** Onde cada um anota o que gastou. O chefe também usa a IA, para as frases que não entendeu. */
export const usoDeCada = (dados: string): [nome: string, arquivo: string][] => [
	...nomesDosGolems(MAX_GOLEMS).map((n, i): [string, string] => [n, arquivoDeUso(join(pastaDoGolem(dados, i), "gasto.json"))]),
	["Chefe", arquivoDeUso(join(pastaDoChefe(dados), "gasto.json"))], ["Botão Testar", arquivoDeUso(join(dados, GASTO_DO_TESTE))],
];

export function arquivosDeUso(de: De, { dados, raiz }: { dados: string; raiz: string }): string[] {
	if (de === "golem") return usoDeCada(dados).map(([, arquivo]) => arquivo);
	// Cada prova guarda o dela. As da IA de mentira não dizem nada sobre tempo nem tokens.
	return ["diarios", "vida"].map((p) => join(raiz, "run", "teste", p)).filter((p) => existsSync(p))
		.flatMap((p) => readdirSync(p).filter((f) => f.endsWith("-uso.jsonl") && !f.includes("mentira")).map((f) => join(p, f)));
}

export function gastos(de: De, periodo: Periodo, onde: { dados: string; raiz: string }): Gastos {
	const desde = desdeQuando(periodo);
	if (de === "testes") return { ...resumir(arquivosDeUso(de, onde).flatMap((a) => lerUso(a, desde))), quem: [] };
	const cada = usoDeCada(onde.dados).map(([nome, arquivo]) => [nome, lerUso(arquivo, desde)] as const);
	return { ...resumir(cada.flatMap(([, cs]) => cs)), quem: cada.filter(([, cs]) => cs.length > 0).map(([nome, cs]) => juntar(nome, "", cs)) };
}
