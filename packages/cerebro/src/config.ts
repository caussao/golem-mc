import type { Tetos } from "./contrato.ts";
import { MODELOS } from "./precos.ts";

/** `triagem` entende frases simples; `estrategista` cuida das difíceis e das revisões; `arquiteto` desenha as obras. */
export type Papel = "triagem" | "estrategista" | "arquiteto";
const ESFORCOS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Esforco = (typeof ESFORCOS)[number];

export interface ConfigIA {
	ligada: boolean;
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
	esforco: { triagem: "low", estrategista: "low", arquiteto: "xhigh" },
	tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 },
	prazos: { triagem: 15, estrategista: 60, arquiteto: 300 },
};

/** Lê o campo `ia` de `data/golem.json`. O que faltar vem do padrão; o que estiver errado vira um erro claro. */
export function lerConfigIA(bruto: unknown): ConfigIA {
	const ia = objeto(bruto, "ia", PADRAO);
	const ligada = ia.ligada ?? PADRAO.ligada;
	if (typeof ligada !== "boolean") throw new Error('"ia.ligada" precisa ser true ou false');
	return {
		ligada,
		modelos: grupo(ia.modelos, "modelos", (v) => MODELOS.includes(v as string), `um destes modelos: ${MODELOS.join(", ")}`),
		esforco: grupo(ia.esforco, "esforco", (v) => ESFORCOS.includes(v as Esforco), `um destes: ${ESFORCOS.join(", ")}`),
		tetos: grupo(ia.tetos, "tetos", (v) => Number.isFinite(v) && (v as number) >= 0, "um valor em dólares, zero ou mais"),
		prazos: grupo(ia.prazos, "prazos", (v) => Number.isFinite(v) && (v as number) >= 1 && (v as number) <= 600, "um número de segundos, de 1 a 600"),
	};
}

function grupo<C extends "modelos" | "esforco" | "tetos" | "prazos">(bruto: unknown, nome: C, serve: (v: unknown) => boolean, precisa: string): ConfigIA[C] {
	const saida = { ...PADRAO[nome], ...objeto(bruto, `ia.${nome}`, PADRAO[nome]) };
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
