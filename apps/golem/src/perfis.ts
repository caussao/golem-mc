import type { Percepcao } from "@golem/corpo";
import type { Caixa, Comandos } from "@golem/habilidades";
import type { Dono } from "./fila.ts";

/** Como ele se comporta em um mundo ou servidor. O que faltar vem do `golem.json`. */
export interface Perfil {
	nome?: string;
	donos?: Dono[];
	percepcao?: Percepcao;
	/** O servidor tem o golem-guard? */
	guard?: boolean;
	comandos?: Partial<Comandos>;
	areas?: (Caixa & { dono: string })[];
	/** A semente do mundo, para ele saber onde cada bioma deve estar. Entre aspas: um número deste tamanho perde casas. */
	semente?: string;
	/** `false`: não usa a semente, mesmo sabendo qual é. */
	atlas?: boolean;
}

const DIMENSOES = ["overworld", "the_nether", "the_end"];
const CAMPOS = ["nome", "donos", "percepcao", "guard", "comandos", "areas", "semente", "atlas"];

class PerfilErrado extends Error {}
const errado = (onde: string, motivo: string): never => { throw new PerfilErrado(`perfis.json, ${onde}: ${motivo}`); };
type Solto = Record<string, unknown>;
const objeto = (v: unknown, onde: string, campos?: readonly string[]): Solto => {
	if (typeof v !== "object" || v === null || Array.isArray(v)) return errado(onde, "precisa estar entre { e }");
	// Um nome escrito errado seria ignorado em silêncio, e a proteção que ele pedia não existiria. "//" é comentário.
	const estranho = campos && Object.keys(v).find((c) => c !== "//" && !campos.includes(c));
	return estranho === undefined ? v as Solto : errado(onde, `não conheço "${estranho}". Os campos são ${campos!.join(", ")}`);
};
const lista = (v: unknown, onde: string): unknown[] => (Array.isArray(v) ? v : errado(onde, "precisa estar entre [ e ]"));
const simNao = (v: unknown, onde: string): boolean => (typeof v === "boolean" ? v : errado(onde, "use true ou false"));
const nomeado = (v: unknown, onde: string): string => (typeof v === "string" && v.trim() ? v.trim() : errado(onde, "falta um texto"));

export function lerPercepcaoDoArquivo(v: unknown, onde: string): Percepcao {
	return v === "total" || v === "justo" ? v : errado(onde, 'use "total" ou "justo"');
}

export function lerSemente(v: unknown, onde: string): string {
	// Acima disto o JSON já arredondou o número, e o mapa sairia de outro mundo.
	return typeof v === "string" && v.trim() ? v.trim() : Number.isSafeInteger(v) ? String(v) : errado(onde, "escreva a semente entre aspas");
}

export function lerDonos(v: unknown, onde: string): Dono[] {
	const donos = lista(v, onde).map((d, i) => {
		const o = objeto(d, `${onde}[${i}]`, ["nome", "uuid"]);
		const uuid = nomeado(o.uuid, `${onde}[${i}].uuid`);
		return /^[0-9a-f-]{36}$/i.test(uuid) ? { nome: nomeado(o.nome, `${onde}[${i}].nome`), uuid } : errado(`${onde}[${i}].uuid`, "não é um UUID, com 36 caracteres");
	});
	return donos.length > 0 ? donos : errado(onde, "precisa de pelo menos um dono");
}

/** Dois cantos quaisquer. Com só x e z, vale do fundo ao céu. */
function lerArea(v: unknown, onde: string): Caixa & { dono: string } {
	const a = objeto(v, onde, ["nome", "dimensao", "de", "ate"]);
	const canto = (c: "de" | "ate") => {
		const n = lista(a[c], `${onde}.${c}`);
		return (n.length === 2 || n.length === 3) && n.every((x) => Number.isInteger(x)) ? n as number[] : errado(`${onde}.${c}`, "use [x, z] ou [x, y, z], com números inteiros");
	};
	const [de, ate] = [canto("de"), canto("ate")];
	if (de.length !== ate.length) errado(onde, '"de" e "ate" precisam ter a mesma quantidade de números');
	const [a1, b1] = [de, ate].map((c) => (c.length === 2 ? [c[0]!, c[1]!] : [c[0]!, c[2]!])) as [number[], number[]];
	const ys = de.length === 2 ? [-64, 320] : [de[1]!, ate[1]!];
	const dimensao = a.dimensao === undefined ? "overworld" : nomeado(a.dimensao, `${onde}.dimensao`);
	if (!DIMENSOES.includes(dimensao)) errado(`${onde}.dimensao`, `use ${DIMENSOES.join(", ")}`);
	return {
		dono: nomeado(a.nome, `${onde}.nome`), dimensao,
		min: { x: Math.min(a1[0]!, b1[0]!), y: Math.min(ys[0]!, ys[1]!), z: Math.min(a1[1]!, b1[1]!) },
		max: { x: Math.max(a1[0]!, b1[0]!), y: Math.max(ys[0]!, ys[1]!), z: Math.max(a1[1]!, b1[1]!) },
	};
}

/** Lê o arquivo inteiro: um erro em qualquer perfil aparece ao ligar, e não no dia em que ele for usado. */
export function lerPerfis(texto: string): Map<string, Perfil> {
	let bruto: unknown;
	try {
		bruto = JSON.parse(texto);
	} catch (e) {
		return errado("arquivo", `não é um JSON válido: ${(e as Error).message}`);
	}
	return new Map(Object.entries(objeto(bruto, "arquivo")).filter(([mundo]) => mundo !== "//").map(([mundo, v]) => {
		const p = objeto(v, mundo, CAMPOS);
		const comandos = p.comandos === undefined ? undefined : objeto(p.comandos, `${mundo}.comandos`, ["kill", "tp"]);
		return [mundo, {
			...(p.nome === undefined ? {} : { nome: nomeado(p.nome, `${mundo}.nome`) }),
			...(p.donos === undefined ? {} : { donos: lerDonos(p.donos, `${mundo}.donos`) }),
			...(p.percepcao === undefined ? {} : { percepcao: lerPercepcaoDoArquivo(p.percepcao, `${mundo}.percepcao`) }),
			...(p.guard === undefined ? {} : { guard: simNao(p.guard, `${mundo}.guard`) }),
			...(comandos ? { comandos: Object.fromEntries((["kill", "tp"] as const).filter((c) => comandos[c] !== undefined).map((c) => [c, simNao(comandos[c], `${mundo}.comandos.${c}`)])) } : {}),
			...(p.areas === undefined ? {} : { areas: lista(p.areas, `${mundo}.areas`).map((a, i) => lerArea(a, `${mundo}.areas[${i}]`)) }),
			...(p.semente === undefined ? {} : { semente: lerSemente(p.semente, `${mundo}.semente`) }),
			...(p.atlas === undefined ? {} : { atlas: simNao(p.atlas, `${mundo}.atlas`) }),
		}];
	}));
}

/** O perfil deste mundo ou, se pedido na linha de comando, o que tem este nome. */
export function acharPerfil(perfis: ReadonlyMap<string, Perfil>, mundo: string, nome?: string): Perfil | undefined {
	if (nome === undefined) return perfis.get(mundo);
	const achado = perfis.get(nome) ?? [...perfis.values()].find((p) => p.nome?.toLowerCase() === nome.toLowerCase());
	return achado ?? errado("arquivo", `não há perfil chamado "${nome}"`);
}

/** Os dois valem em qualquer mundo, a não ser que o perfil diga outra coisa. Sem o golem-guard, quem decide se aceita é o servidor. */
export const comandosDe = (guard: boolean, p?: Perfil): Comandos => ({
	kill: p?.comandos?.kill ?? true, tp: p?.comandos?.tp ?? true, ...(guard ? {} : { incerto: true }),
});
