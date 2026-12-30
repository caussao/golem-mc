import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { lerRelatorios, type Relatorio } from "../../golem/src/socorro.ts";
import { MAX_GOLEMS, nomesDosGolems, pastaDoGolem } from "./configuracao.ts";
import type { De } from "./gastos.ts";

export interface UmSocorro {
	quando: number;
	golem: string;
	/** "Vila 210", nos testes. */
	mundo?: string;
	problema: string;
	servico: string;
	onde: { x: number; y: number; z: number };
	desfecho: Relatorio["desfecho"];
	segundos: number;
	/** O que a IA pensou e fez, na ordem. */
	passos: { ideia: string; gestos: { texto: string; deu: boolean; motivo?: string }[] }[];
	regra: string;
	/** Quantas vezes esta causa já apareceu, contando esta. */
	vezes: number;
}
export interface ErroDoVigia { quando: number; mundo: string; golem: string; erro: string; causa: string; regra: string; prova: string; gravidade: 1 | 2 | 3 }

const ULTIMOS = 200;
const subpastas = (p: string) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);

/** Um relatório pela metade, ou de outra versão, não derruba a lista. */
const inteiro = (r: Partial<Relatorio>): r is Relatorio => typeof r.quando === "string" && typeof r.golem === "string" && typeof r.problema === "string" && Array.isArray(r.rodadas) && typeof r.onde === "object" && r.onde !== null;

const GESTOS: Readonly<Record<string, string>> = { andar: "andou até", passo: "deu um passo para", quebrar: "quebrou o bloco em", por: "pôs um bloco em", esperar: "esperou", cama: "voltou para a cama" };
type Gesto = Relatorio["rodadas"][number]["gestos"][number]["gesto"];
function contar(g: Gesto): string {
	const onde = "x" in g ? ` (${[g.x, "y" in g ? g.y : undefined, g.z].filter((n) => n !== undefined).join(" ")})` : "";
	return `${GESTOS[g.tipo] ?? g.tipo}${onde}${"segundos" in g ? ` ${g.segundos} s` : ""}`;
}

/** O mesmo teste pode estar na pasta dele e na cópia guardada: cada socorro conta uma vez. */
function arquivos(de: De, { dados, raiz }: { dados: string; raiz: string }): { arquivo: string; mundo?: string }[] {
	if (de === "golem") return nomesDosGolems(MAX_GOLEMS).map((_, i) => ({ arquivo: join(pastaDoGolem(dados, i), "socorros.jsonl") }));
	const teste = join(raiz, "run", "teste");
	const daqui = (pasta: string, mundo: string) => subpastas(pasta).filter((g) => /^golem\d*$/.test(g)).map((g) => ({ arquivo: join(pasta, g, "socorros.jsonl"), mundo }));
	const titulo = (p: string) => { const [, tipo, n] = /^(ensaio|cena|palco)-(\d+)$/.exec(p) ?? []; return tipo ? `${tipo === "ensaio" ? "Vila" : tipo === "cena" ? "Cena" : "Palco"} ${n}` : undefined; };
	return subpastas(teste).flatMap((p) => {
		const t = titulo(p);
		if (t) return daqui(join(teste, p), t);
		if (!p.startsWith("base-")) return [];
		return [...daqui(join(teste, p), `Cópia ${p.slice(5)}`), ...subpastas(join(teste, p)).flatMap((q) => daqui(join(teste, p, q), titulo(q) ?? `Cópia ${p.slice(5)}`))];
	});
}

export function socorros(de: De, onde: { dados: string; raiz: string }): { socorros: UmSocorro[]; erros: ErroDoVigia[] } {
	const vistos = new Map<string, Relatorio & { mundo?: string }>();
	for (const { arquivo, mundo } of arquivos(de, onde)) {
		if (!statSync(arquivo, { throwIfNoEntry: false })?.size) continue;
		for (const r of lerRelatorios(arquivo)) if (inteiro(r) && !vistos.has(`${r.quando} ${r.golem} ${r.causa}`)) vistos.set(`${r.quando} ${r.golem} ${r.causa}`, { ...r, ...(mundo ? { mundo } : {}) });
	}
	const todos = [...vistos.values()], vezes = Map.groupBy(todos, (r) => r.causa);
	const lista = todos.sort((a, b) => b.quando.localeCompare(a.quando)).slice(0, ULTIMOS).map((r): UmSocorro => ({
		quando: Date.parse(r.quando), golem: r.golem, ...(r.mundo ? { mundo: r.mundo } : {}), problema: r.problema, servico: r.servico, onde: r.onde, desfecho: r.desfecho, segundos: r.segundos, regra: r.codigo ?? "", vezes: vezes.get(r.causa)!.length,
		passos: r.rodadas.map((x) => ({ ideia: x.ideia, gestos: (x.gestos ?? []).map(({ gesto, deu }) => ({ texto: contar(gesto), deu: deu === "ok", ...(deu === "ok" ? {} : { motivo: deu.replace(/^não: /, "") }) })) })),
	}));
	return { socorros: lista, erros: de === "testes" ? errosDoVigia(join(onde.raiz, "run", "teste", "vigia", "apontamentos.jsonl")) : [] };
}

/** Só o que o segundo modelo conferiu e confirmou. */
export function errosDoVigia(arquivo: string): ErroDoVigia[] {
	if (!existsSync(arquivo)) return [];
	const linhas = readFileSync(arquivo, "utf8").split("\n").flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as Record<string, unknown>] : []; } catch { return []; } });
	const t = (v: unknown) => (typeof v === "string" ? v : "");
	return linhas.filter((l) => l.procede === true && t(l.erro)).map((l): ErroDoVigia => ({
		quando: Date.parse(t(l.quando)) || 0, mundo: /^\d+$/.test(t(l.vila)) ? `Vila ${t(l.vila)}` : t(l.vila), golem: t(l.golem), erro: t(l.erro), causa: t(l.causa), regra: t(l.regra), prova: t(l.prova).trim(), gravidade: l.gravidade === 3 ? 3 : l.gravidade === 2 ? 2 : 1,
	})).sort((a, b) => b.quando - a.quando).slice(0, ULTIMOS);
}
