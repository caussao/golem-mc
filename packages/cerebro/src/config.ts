import { homedir } from "node:os";
import { join } from "node:path";
import type { Tetos } from "./contrato.ts";
import { MODELOS, type Preco } from "./precos.ts";

/** `triagem` entende frases simples; `estrategista` cuida das difíceis e das revisões; `arquiteto` desenha as obras. */
export type Papel = "triagem" | "estrategista" | "arquiteto";
const ESFORCOS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Esforco = (typeof ESFORCOS)[number];

/** Outro serviço no lugar da Claude, no formato `/chat/completions` (DeepSeek e outros). */
export interface Servico {
	/** Sem barra no fim, como `https://exemplo.com/v1`. */
	endereco: string;
	arquivoDaChave: string;
	preco: Preco;
	/** O modelo enxerga imagens: o Arquiteto pode rever o desenho. */
	imagens: boolean;
}

export interface ConfigIA {
	ligada: boolean;
	servico?: Servico;
	/** Usa o plano da Claude de quem roda o Golem, pelo Claude Code instalado no computador, no lugar da API. */
	plano?: true;
	modelos: Record<Papel, string>;
	esforco: Record<Papel, Esforco>;
	/** Dólares, contados nos últimos 60 minutos e nas últimas 24 horas. */
	tetos: Tetos;
	/** Segundos que cada chamada pode levar. */
	prazos: Record<Papel, number>;
}

const PADRAO: ConfigIA = {
	ligada: true,
	modelos: { triagem: "claude-haiku-5-5", estrategista: "claude-opus-5-6", arquiteto: "claude-opus-5-6" },
	// Em `xhigh` o desenho passou dos 300 s; em `medium` saiu tão bom quanto em `high`, na metade do tempo (29/12/2026).
	esforco: { triagem: "low", estrategista: "low", arquiteto: "medium" },
	tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 },
	prazos: { triagem: 15, estrategista: 60, arquiteto: 300 },
};

/** No plano não se paga por frase, e ele respondeu mais depressa que o Haiku, que pensa mais (medido em 29/12/2026). */
const TRIAGEM_DO_PLANO = "claude-sonnet-5-6";
/** O normal é de 2 a 5 s, mas com o computador cheio de jogos abertos ele já passou de 15. */
const PRAZO_DO_PLANO = 30;
/** No plano o dólar é só estimativa: ninguém cobra por frase. Fica um freio para o caso de um laço sem fim. */
const TETOS_DO_PLANO: Tetos = { hora: 50, dia: 500, vidaPropriaDia: 500 };
/** Até 30/12/2026 a tela gravava os limites de quem paga por uso também para quem usa o plano. */
const tetosDoPlano = (t: unknown) => (JSON.stringify(t) === JSON.stringify(PADRAO.tetos) ? undefined : t);

/** Lê o campo `ia` de `data/golem.json`. O que faltar vem do padrão; o que estiver errado vira um erro claro. */
export function lerConfigIA(bruto: unknown): ConfigIA {
	const ia = objeto(bruto, "ia", { ...PADRAO, servico: 0, plano: 0 });
	const ligada = ia.ligada ?? PADRAO.ligada;
	if (typeof ligada !== "boolean") throw new Error('"ia.ligada" precisa ser true ou false');
	if (ia.plano !== undefined && typeof ia.plano !== "boolean") throw new Error('"ia.plano" precisa ser true ou false');
	if (ia.plano && ia.servico !== undefined) throw new Error('"ia" aceita "plano" ou "servico", não os dois');
	const outro = ia.servico === undefined ? undefined : lerServico(ia.servico);
	return {
		ligada,
		...(outro ? { servico: outro.servico } : {}),
		...(ia.plano ? { plano: true as const } : {}),
		modelos: outro ? grupo(ia.modelos, "modelos", (v) => typeof v === "string" && v !== "", "o nome de um modelo", { triagem: outro.modelo, estrategista: outro.modelo, arquiteto: outro.modelo })
			: grupo(ia.modelos, "modelos", (v) => MODELOS.includes(v as string), `um destes modelos: ${MODELOS.join(", ")}`, ia.plano ? { ...PADRAO.modelos, triagem: TRIAGEM_DO_PLANO } : PADRAO.modelos),
		esforco: grupo(ia.esforco, "esforco", (v) => ESFORCOS.includes(v as Esforco), `um destes: ${ESFORCOS.join(", ")}`),
		tetos: grupo(ia.plano ? tetosDoPlano(ia.tetos) : ia.tetos, "tetos", (v) => Number.isFinite(v) && (v as number) >= 0, "um valor em dólares, zero ou mais", ia.plano ? TETOS_DO_PLANO : PADRAO.tetos),
		prazos: grupo(ia.prazos, "prazos", (v) => Number.isFinite(v) && (v as number) >= 1 && (v as number) <= 600, "um número de segundos, de 1 a 600", ia.plano ? { ...PADRAO.prazos, triagem: PRAZO_DO_PLANO } : PADRAO.prazos),
	};
}

function lerServico(bruto: unknown): { servico: Servico; modelo: string } {
	const s = objeto(bruto, "ia.servico", { endereco: 0, modelo: 0, arquivoDaChave: 0, preco: 0, imagens: 0 });
	const { endereco, modelo, arquivoDaChave = join(homedir(), ".golem", "chave-ia.txt"), imagens = false } = s;
	const url = typeof endereco === "string" && URL.canParse(endereco) ? new URL(endereco) : undefined;
	// Sem https, a chave iria aberta pela rede.
	if (!url || (url.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(url.hostname))) throw new Error('"ia.servico.endereco" precisa ser um endereço https, como https://exemplo.com/v1');
	if (typeof modelo !== "string" || modelo === "") throw new Error('"ia.servico.modelo" precisa ser o nome de um modelo');
	if (typeof arquivoDaChave !== "string" || arquivoDaChave === "") throw new Error('"ia.servico.arquivoDaChave" precisa ser o caminho de um arquivo');
	if (typeof imagens !== "boolean") throw new Error('"ia.servico.imagens" precisa ser true ou false');
	const { entrada, saida } = objeto(s.preco, "ia.servico.preco", { entrada: 0, saida: 0 });
	const vale = (v: unknown): v is number => Number.isFinite(v) && (v as number) >= 0;
	// Sem preço, os tetos em dólares não valeriam nada.
	if (!vale(entrada) || !vale(saida)) throw new Error('"ia.servico.preco" precisa de "entrada" e "saida", em dólares por 1 milhão de tokens');
	return { modelo, servico: { endereco: (endereco as string).replace(/\/+$/, ""), arquivoDaChave, preco: { entrada, saida }, imagens } };
}

function grupo<C extends "modelos" | "esforco" | "tetos" | "prazos">(bruto: unknown, nome: C, serve: (v: unknown) => boolean, precisa: string, padrao: ConfigIA[C] = PADRAO[nome]): ConfigIA[C] {
	const saida = { ...padrao, ...objeto(bruto, `ia.${nome}`, PADRAO[nome]) };
	for (const [campo, valor] of Object.entries(saida)) {
		if (!serve(valor)) throw new Error(`"ia.${nome}.${campo}" precisa ser ${precisa}. Está ${JSON.stringify(valor)}`);
	}
	return saida;
}

/** Recusa campo desconhecido: um teto com o nome errado passaria despercebido. */
function objeto(bruto: unknown, nome: string, padrao: object): Record<string, unknown> {
	if (bruto === undefined) return {};
	if (typeof bruto !== "object" || bruto === null || Array.isArray(bruto)) throw new Error(`"${nome}" precisa ser um objeto`);
	const estranho = Object.keys(bruto).find((c) => !Object.hasOwn(padrao, c));
	if (estranho !== undefined) throw new Error(`"${nome}.${estranho}" não existe. Os campos são: ${Object.keys(padrao).join(", ")}`);
	return bruto as Record<string, unknown>;
}
