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
	/** Quem mais pode dar ordens, além do dono. */
	amigos?: string[];
	modo: Modo;
	ia: IA;
	/** Quantos Golems jogam juntos, de 1 a 4. */
	golems: number;
	/** Onde eles jogam. Sem isto, no mundo da casa. */
	lan?: { nome: string; endereco: string };
	/** As janelas dos jogos ficam fora da tela: quem quiser olhar usa as câmeras. */
	esconder: boolean;
	/** O jogo do Golem abre com o modpack de otimização. */
	modpack: boolean;
	/** A seed de cada mundo, por `chaveDoMundo`. Sem ela, os Golems só sabem o que viram. */
	seeds?: Record<string, string>;
	/** Resumo do `golem.json` que este programa escreveu. Se o arquivo mudou, alguém mexeu nele à mão. */
	marca?: string;
}

const chaveDoMundo = (e: Escolhas) => (e.lan ? `lan:${e.lan.nome}` : "casa");
/** A seed do mundo escolhido agora. */
export const seedDoMundo = (e: Escolhas): string | undefined => e.seeds?.[chaveDoMundo(e)];
export function comSeed(e: Escolhas, seed: string | undefined): Escolhas {
	const { [chaveDoMundo(e)]: _, ...outras } = e.seeds ?? {};
	return { ...e, seeds: { ...outras, ...(seed ? { [chaveDoMundo(e)]: seed } : {}) } };
}

export const MAX_GOLEMS = 4;
export const GOLEM = "Golem";
/** O nome de cada um. O primeiro é sempre o mesmo: a memória e o inventário são dele. */
export const nomesDosGolems = (quantos: number): string[] => Array.from({ length: Math.min(MAX_GOLEMS, Math.max(1, Math.trunc(quantos) || 1)) }, (_, i) => (i === 0 ? GOLEM : `${GOLEM}${i + 1}`));
/** Onde o Golem de número `i` guarda memória, porta e gastos. */
export const pastaDoGolem = (dados: string, i: number): string => (i === 0 ? dados : join(dados, `golem${i + 1}`));
export const pastaDoJogo = (casa: string, i: number): string => join(casa, i === 0 ? "jogo" : `jogo${i + 1}`);
export const CHAVE = join(homedir(), ".golem", "chave-ia.txt");
/** O jogo só aceita estes nomes. */
export const nomeValido = (n: unknown): n is string => typeof n === "string" && /^\w{3,16}$/.test(n) && !nomesDosGolems(MAX_GOLEMS).some((g) => g.toLowerCase() === n.toLowerCase());

// Com mais esforço que isto, desenhar uma casa passou dos 5 minutos de prazo (medido em 29/12/2026).
const PADRAO: Escolhas = { modo: "ajudante", golems: 1, esconder: true, modpack: true, ia: { escolha: "desligada", esforco: { arquiteto: "medium" } } };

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

export interface Pastas { raiz: string; dados: string; casa: string; /** Onde ficam as construções, se não for na raiz. */ construcoes?: string }

/** O que muda quando o mundo é de outra pessoa. */
export interface Lugar { guard: boolean; uuidDoDono?: string; jar?: string }
type ComDono = Escolhas & { dono: string };
/** O primeiro é o principal, por quem a janela fala. */
const donos = (e: ComDono, lugar?: Lugar) => [{ nome: e.dono, uuid: lugar?.uuidDoDono ?? uuidOffline(e.dono) },
	...(e.amigos ?? []).filter((n) => nomeValido(n) && n.toLowerCase() !== e.dono.toLowerCase()).map((nome) => ({ nome, uuid: uuidOffline(nome) }))];
const daRaiz = (raiz: string, ...p: string[]) => relative(raiz, join(...p)).replaceAll("\\", "/") || ".";
/** A pasta em que os Golems do mesmo mundo se combinam. Cada mundo tem a sua. */
export const pastaDaEquipe = (dados: string, e: Escolhas) => join(dados, e.lan ? `equipe-lan-${createHash("sha256").update(e.lan.nome).digest("hex").slice(0, 12)}` : "equipe");
export const pastaDoChefe = (dados: string): string => join(dados, "chefe");

/** O arquivo do Golem de número `i`. */
export function montarConfig({ raiz, dados, casa }: Pastas, e: ComDono, arquivoDaChave = CHAVE, i = 0, lugar?: Lugar): object {
	const minha = pastaDoGolem(dados, i);
	return {
		ponte: daRaiz(raiz, pastaDoJogo(casa, i), "config", "mcpfabric.config.json"), golem: nomesDosGolems(MAX_GOLEMS)[i], donos: donos(e, lugar),
		jogo: daRaiz(raiz, lugar?.jar ?? join(casa, "servidor", "versions", "26.4.1", "server-26.4.1.jar")), guard: lugar?.guard ?? true, pasta: daRaiz(raiz, minha), ia: iaDoGolem(e.ia, arquivoDaChave).bruto,
		// Só no mundo da casa: do mundo de outra pessoa não se procura a semente.
		...(e.lan ? {} : { mundo: daRaiz(raiz, join(casa, "servidor", "world")) }),
		...(e.golems > 1 ? { equipe: daRaiz(raiz, pastaDaEquipe(dados, e)), chefe: daRaiz(raiz, pastaDoChefe(dados), "porta.json"), porta: 0 } : {}),
		...(i > 0 ? { soPeloNome: true } : {}),
		// A que a pessoa escreveu, para este mundo.
		...(seedDoMundo(e) ? { semente: seedDoMundo(e) } : {}),
	};
}

/** Os Golems a mais e o chefe deles. São pastas só deste programa: podem ser reescritas. */
export function escreverEquipe(pastas: Pastas, e: ComDono, arquivoDaChave = CHAVE, lugar?: Lugar): void {
	const { raiz, dados, casa } = pastas;
	const nomes = nomesDosGolems(e.golems);
	const texto = (o: object) => `${JSON.stringify(o, null, "\t")}\n`;
	for (let i = 1; i < nomes.length; i++) gravar(join(pastaDoGolem(dados, i), "golem.json"), texto(montarConfig(pastas, e, arquivoDaChave, i, lugar)));
	if (nomes.length > 1) gravar(join(pastaDoChefe(dados), "chefe.json"), texto({
		donos: donos(e, lugar), golems: nomes.map((_, i) => daRaiz(raiz, pastaDoGolem(dados, i), "porta.json")), pasta: daRaiz(raiz, pastaDoChefe(dados)), porta: 0,
		jogo: daRaiz(raiz, lugar?.jar ?? join(casa, "servidor", "versions", "26.4.1", "server-26.4.1.jar")), ia: iaDoGolem(e.ia, arquivoDaChave).bruto,
	}));
}

const resumo = (t: string) => createHash("sha256").update(t).digest("hex");

/** De quem é o `golem.json`. O que uma pessoa escreveu, ou mudou, nunca é tocado. */
export function quemFez(dados: string, e: Escolhas): "ninguem" | "programa" | "pessoa" {
	const arquivo = join(dados, "golem.json");
	if (!existsSync(arquivo)) return "ninguem";
	return e.marca !== undefined && resumo(readFileSync(arquivo, "utf8")) === e.marca ? "programa" : "pessoa";
}

/** Escreve o `golem.json` e devolve as escolhas com a marca dele. */
export function escreverConfig(pastas: Pastas, e: ComDono, arquivoDaChave = CHAVE, lugar?: Lugar): Escolhas {
	if (quemFez(pastas.dados, e) === "pessoa") throw new Error("o golem.json foi escrito à mão, e eu não mexo nele");
	const texto = `${JSON.stringify(montarConfig(pastas, e, arquivoDaChave, 0, lugar), null, "\t")}\n`;
	// A marca vai antes: se cair entre os dois, o arquivo velho conta como mexido, e nada se perde.
	const novas = { ...e, marca: resumo(texto) };
	salvarEscolhas(pastas.dados, novas);
	gravar(join(pastas.dados, "golem.json"), texto);
	return novas;
}
