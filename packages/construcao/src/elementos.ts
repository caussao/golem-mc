import type { Rumo } from "./contrato.ts";

/**
 * O vocabulário do Arquiteto. `x`, `y`, `z` são sempre o canto de menor valor do elemento.
 * Onde se pede um bloco, vale um nome da paleta ou o id do jogo, com estado se for preciso.
 */
interface Lugar { x: number; y: number; z: number }
interface Area extends Lugar { largura: number; profundidade: number }

export interface Piso extends Area { tipo: "piso"; bloco: string; borda?: string }
export interface Paredes extends Area {
	tipo: "paredes"; altura: number; bloco: string;
	/** Colunas nos quatro cantos e, com `pilares`, também a cada tantos blocos. */
	cantos?: string; pilares?: number;
	/** Primeira e última fiadas. */
	base?: string; topo?: string;
}
export interface Divisoria extends Lugar { tipo: "divisoria"; eixo: "x" | "z"; comprimento: number; altura: number; bloco: string }
export interface Telhado extends Area {
	tipo: "telhado"; forma: "duas-aguas" | "quatro-aguas" | "plano"; bloco: string; beiral: number;
	/** Direção da cumeeira. */
	eixo?: "x" | "z";
	/** Quanto as duas águas passam da parede na ponta de menor x ou z. Sem ele, vale o beiral. */
	avanco?: number;
	/** Fechamento do triângulo sob as duas águas. */
	empena?: string;
	/** Arremate: a ponta das duas águas, ou a mureta do telhado plano. */
	borda?: string;
}
export interface Porta extends Lugar { tipo: "porta"; bloco: string }
export interface JanelaDaPlanta extends Lugar { tipo: "janela"; largura: number; altura: number; bloco: string; peitoril?: string }
export interface EscadaInterna extends Lugar { tipo: "escada"; altura: number; rumo: Rumo; bloco: string }
export interface Pilar extends Lugar { tipo: "pilar"; altura: number; bloco: string }
export interface Chamine extends Lugar { tipo: "chamine"; altura: number; bloco: string }
export interface Varanda extends Area { tipo: "varanda"; altura: number; piso: string; pilares?: string; cobertura?: string; guarda?: string }
export interface Movel extends Lugar { tipo: "movel"; bloco: string; rumo: Rumo }
export interface Luz extends Lugar { tipo: "luz" }
export interface BlocoAvulso extends Lugar { tipo: "bloco"; bloco: string; largura?: number; altura?: number; profundidade?: number }
export interface Vazio extends Area { tipo: "vazio"; altura: number }
export interface Troca extends Area { tipo: "trocar"; altura: number; de: string; para: string }

export type Elemento = Piso | Paredes | Divisoria | Telhado | Porta | JanelaDaPlanta | EscadaInterna | Pilar | Chamine | Varanda | Movel | Luz | BlocoAvulso | Vazio | Troca;

/** Descrição de uma obra em elementos, como o Arquiteto (IA) ou um estilo pronto a escreve. */
export interface Planta {
	nome: string;
	estilo: string;
	/** Nome livre → bloco. Em lista quando vem da IA: o esquema fechado não aceita campos de nome livre. */
	paleta: Record<string, string> | { nome: string; bloco: string }[];
	elementos: Elemento[];
}

type Esquema = { [campo: string]: unknown };
const texto = (description: string): Esquema => ({ type: "string", description });
const inteiro = (description?: string): Esquema => description ? { type: "integer", description } : { type: "integer" };
const um = (...opcoes: string[]): Esquema => ({ type: "string", enum: opcoes });
const objeto = (properties: Record<string, Esquema>, opcionais: readonly string[] = []): Esquema => ({
	type: "object", properties, required: Object.keys(properties).filter((p) => !opcionais.includes(p)), additionalProperties: false,
});
const xyz = { x: inteiro(), y: inteiro(), z: inteiro() };
const area = { ...xyz, largura: inteiro(), profundidade: inteiro() };
const bloco: Esquema = { type: "string" };
const caso = (tipo: string, campos: Record<string, Esquema>, opcionais: Record<string, Esquema> = {}): Esquema =>
	objeto({ tipo: { type: "string", const: tipo }, ...campos, ...opcionais }, Object.keys(opcionais));

/** JSON Schema de `Planta`, no subconjunto que a API aceita. Ela limita os campos opcionais a 24 por esquema. */
export const ESQUEMA_PLANTA: Record<string, unknown> = objeto({
	nome: texto("Curto, em português, como as pessoas vão chamar a obra: cabana de pinho"),
	estilo: texto("Uma palavra"),
	paleta: { type: "array", description: "De 4 a 9 materiais", items: objeto({ nome: texto("Nome livre: parede, estrutura, base"), bloco: texto("Id do jogo, como spruce_planks") }) },
	elementos: {
		type: "array", description: "Na ordem em que valem: os de baixo da lista cobrem os de cima",
		items: {
			anyOf: [
				caso("piso", { ...area, bloco }, { borda: bloco }),
				caso("paredes", { ...area, altura: inteiro(), bloco }, { cantos: bloco, pilares: inteiro("Distância entre colunas"), base: bloco, topo: bloco }),
				caso("divisoria", { ...xyz, eixo: um("x", "z"), comprimento: inteiro(), altura: inteiro(), bloco }),
				caso("telhado", { forma: um("duas-aguas", "quatro-aguas", "plano"), ...area, beiral: inteiro("0, 1 ou 2"), bloco }, { eixo: um("x", "z"), avanco: inteiro(), empena: bloco, borda: bloco }),
				caso("porta", { ...xyz, bloco }),
				caso("janela", { ...xyz, largura: inteiro(), altura: inteiro(), bloco }, { peitoril: bloco }),
				caso("escada", { ...xyz, altura: inteiro("Quantos blocos sobe"), rumo: um("north", "east", "south", "west"), bloco }),
				caso("pilar", { ...xyz, altura: inteiro(), bloco }),
				caso("chamine", { ...xyz, altura: inteiro(), bloco }),
				caso("varanda", { ...area, altura: inteiro("Dos pilares"), piso: bloco }, { pilares: bloco, cobertura: bloco, guarda: bloco }),
				caso("movel", { ...xyz, bloco, rumo: um("north", "east", "south", "west") }),
				caso("luz", { ...xyz }),
				caso("bloco", { ...xyz, bloco }, { largura: inteiro(), altura: inteiro(), profundidade: inteiro() }),
				caso("vazio", { ...area, altura: inteiro() }),
				caso("trocar", { ...area, altura: inteiro(), de: bloco, para: bloco }),
			],
		},
	},
});
