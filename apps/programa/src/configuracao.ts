import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { type ConfigIA, lerConfigIA } from "@golem/cerebro";
import { uuidOffline } from "../../../ferramentas/jogo-de-teste.ts";

export type Modo = "autonomo" | "ajudante";
export type Escolha = "plano" | "servico" | "desligada";
/** O que a tela da IA guarda. Vira o campo `ia` do Golem em `iaDoGolem`. */
export interface IA {
	escolha: Escolha;
	/** Fica guardado mesmo com outra escolha, para não digitar de novo. */
	servico?: { endereco: string; modelo: string; preco: { entrada: number; saida: number } };
	/** Só para o plano: em outro serviço há um modelo só. */
	modelos?: object;
	esforco?: object;
	prazos?: object;
	tetos?: object;
}
/** `programa.json`: o que a pessoa escolheu na tela. */
export interface Escolhas {
	dono?: string;
	modo: Modo;
	ia: IA;
	/** Resumo do `golem.json` que este programa escreveu. Se o arquivo mudou, alguém mexeu nele à mão. */
	marca?: string;
}

export const GOLEM = "Golem";
export const CHAVE = join(homedir(), ".golem", "chave-ia.txt");
/** O jogo só aceita estes nomes. */
export const nomeValido = (n: unknown): n is string => typeof n === "string" && /^\w{3,16}$/.test(n) && n.toLowerCase() !== GOLEM.toLowerCase();

// Com mais esforço que isto, desenhar uma casa passou dos 5 minutos de prazo (medido em 29/12/2026).
const PADRAO: Escolhas = { modo: "ajudante", ia: { escolha: "desligada", esforco: { arquiteto: "medium" } } };

export function lerEscolhas(dados: string): Escolhas {
	try {
		return { ...PADRAO, ...JSON.parse(readFileSync(join(dados, "programa.json"), "utf8")) as Partial<Escolhas> };
	} catch {
		return { ...PADRAO };
	}
}

/** Escreve ao lado e troca de uma vez: uma queda no meio deixa o arquivo antigo inteiro. */
export function gravar(arquivo: string, texto: string): void {
	mkdirSync(dirname(arquivo), { recursive: true });
	const novo = `${arquivo}.novo`;
	rmSync(novo, { force: true });
	writeFileSync(novo, texto, { mode: 0o600 });
	renameSync(novo, arquivo);
}
export const salvarEscolhas = (dados: string, e: Escolhas) => gravar(join(dados, "programa.json"), JSON.stringify(e, null, "\t"));

/** O campo `ia` do `golem.json`. Rejeita, com o motivo, o que o Golem recusaria ao ligar. */
export function iaDoGolem(ia: IA, arquivoDaChave = CHAVE): { bruto: object; config: ConfigIA } {
	const { escolha, servico, modelos, esforco, prazos, tetos } = ia;
	if (!["plano", "servico", "desligada"].includes(escolha)) throw new Error("escolha o plano da Claude, outro serviço ou desligada");
	if (escolha === "servico" && !servico) throw new Error("falta o endereço do serviço");
	const bruto = {
		...(escolha === "desligada" ? { ligada: false } : {}),
		...(escolha === "plano" ? { plano: true, ...(modelos ? { modelos } : {}) } : {}),
		...(escolha === "servico" ? { servico: { ...servico, ...(arquivoDaChave === CHAVE ? {} : { arquivoDaChave }) } } : {}),
		...(esforco ? { esforco } : {}), ...(prazos ? { prazos } : {}), ...(tetos ? { tetos } : {}),
	};
	return { bruto, config: lerConfigIA(bruto) };
}

/** Só passa adiante os campos que a tela conhece: nada do que vier a mais vai para o disco. */
export function lerIA(bruto: unknown): IA {
	const o = (typeof bruto === "object" && bruto !== null ? bruto : {}) as Record<string, unknown>;
	const objeto = (v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? v : undefined);
	const ia: IA = { escolha: o.escolha as Escolha };
	const s = objeto(o.servico) as IA["servico"] | undefined;
	if (s) ia.servico = { endereco: s.endereco, modelo: s.modelo, preco: { entrada: s.preco?.entrada, saida: s.preco?.saida } };
	for (const campo of ["modelos", "esforco", "prazos", "tetos"] as const) {
		const v = objeto(o[campo]);
		if (v) ia[campo] = v;
	}
	iaDoGolem(ia);
	return ia;
}

export interface Pastas { raiz: string; dados: string; casa: string }

export function montarConfig({ raiz, dados, casa }: Pastas, e: Escolhas & { dono: string }, arquivoDaChave = CHAVE): object {
	const daRaiz = (...p: string[]) => relative(raiz, join(...p)).replaceAll("\\", "/") || ".";
	return {
		ponte: daRaiz(casa, "jogo", "config", "mcpfabric.config.json"), golem: GOLEM, donos: [{ nome: e.dono, uuid: uuidOffline(e.dono) }],
		jogo: daRaiz(casa, "servidor", "versions", "26.4.1", "server-26.4.1.jar"), guard: true, pasta: daRaiz(dados), ia: iaDoGolem(e.ia, arquivoDaChave).bruto,
	};
}

const resumo = (t: string) => createHash("sha256").update(t).digest("hex");

/** De quem é o `golem.json`. O que uma pessoa escreveu, ou mudou, nunca é tocado. */
export function quemFez(dados: string, e: Escolhas): "ninguem" | "programa" | "pessoa" {
	const arquivo = join(dados, "golem.json");
	if (!existsSync(arquivo)) return "ninguem";
	return e.marca !== undefined && resumo(readFileSync(arquivo, "utf8")) === e.marca ? "programa" : "pessoa";
}

/** Escreve o `golem.json` e devolve as escolhas com a marca dele. */
export function escreverConfig(pastas: Pastas, e: Escolhas & { dono: string }, arquivoDaChave = CHAVE): Escolhas {
	if (quemFez(pastas.dados, e) === "pessoa") throw new Error("o golem.json foi escrito à mão, e eu não mexo nele");
	const texto = `${JSON.stringify(montarConfig(pastas, e, arquivoDaChave), null, "\t")}\n`;
	// A marca vai antes: se cair entre os dois, o arquivo velho conta como mexido, e nada se perde.
	const novas = { ...e, marca: resumo(texto) };
	salvarEscolhas(pastas.dados, novas);
	gravar(join(pastas.dados, "golem.json"), texto);
	return novas;
}
