import type { Estado, Pos } from "@golem/corpo";
import { type Contexto, distancia, itensDoBau, meusBaus, texto } from "@golem/habilidades";
import { type Achado, acharLugar, confianca, type Lugar, marcados, radical } from "@golem/memoria";
import { NOME_DE_OBRA } from "./frases-de-obra.ts";
import { acharLugarComum, nomeEmPortugues } from "./nomes.ts";

/** "cabana", "a casa da Ana" e "cabana de carvalho" servem para a cabana de carvalho da Ana. */
export function combinaComObra(termo: string, nome: string, dono: string): boolean {
	const pedido = radical(termo).split(" ").filter((p) => !/^(?:a|o|minha|nossa|sua|meu)$/.test(p));
	if (!NOME_DE_OBRA.test(pedido.join(" "))) return false;
	// Cada um chama do seu jeito, mas ele só faz uma coisa de cada.
	if (/^plantacao/.test(radical(nome))) return /^(?:plantacao|horta|fazenda|fazendinha|roca|lavoura|obra)/.test(pedido.join(" "));
	if (/^cercado/.test(radical(nome))) pedido[0] = pedido[0]!.replace(/^(?:cercadinho|curral|galinheiro|chiqueiro|criacao)$/, "cercado");
	if (radical(nome) === "mina" && /^mineradora?$/.test(pedido[0]!)) pedido[0] = "mina";
	pedido[0] = pedido[0]!.replace(/^(?:taverna|pousada)$/, "estalagem");
	const dela = new Set([...radical(nome).split(" "), ...radical(dono).split(" "), "obra", "construcao", ...(/^(?:torre|cercado|celeiro|bosque|mina)/.test(nome) ? [] : ["casa", "casinha"])]);
	return pedido.every((p) => dela.has(p));
}

function acharObra(ctx: Contexto, termo: string, e: Estado): Achado | undefined {
	const exato = (l: Lugar) => Number(radical(l.chave) === radical(termo));
	return ctx.memoria.todos("construcao", e.dimensao)
		.filter((l) => l.dados.obra !== undefined && combinaComObra(termo, l.chave, String(l.dados.dono ?? "")))
		.map((l) => ({ ...l, distancia: distancia(l, e), confianca: confianca(l, Date.now()) }))
		.sort((a, b) => exato(b) - exato(a) || a.distancia - b.distancia)[0];
}

/** Procura pelo nome que um dono deu, pelas obras que ele fez e, depois, pelo que a coisa é. */
export function acharDestino(ctx: Contexto, termo: string, e: Estado): Achado | undefined {
	const obra = acharObra(ctx, termo, e);
	if (obra && !marcados(ctx.memoria, e.dimensao).some((l) => radical(l.chave) === radical(termo))) return obra;
	const comum = acharLugarComum(termo) ?? termo;
	const chaves = comum.endsWith("_ore") && !comum.startsWith("deepslate_") ? [comum, `deepslate_${comum}`] : [comum];
	return [termo, ...chaves].flatMap((c) => acharLugar(ctx.memoria, c, e, 1))
		.sort((a, b) => Number(b.tipo === "marcado") - Number(a.tipo === "marcado") || a.distancia - b.distancia)[0];
}

const haQuanto = (ms: number) => {
	const min = Math.round(ms / 60_000);
	return min < 2 ? "agora há pouco" : min < 90 ? `há ${min} min` : min < 36 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`;
};

/** Olha de novo em volta: a memória guarda minério e árvore por pedaço de mapa, nem sempre com o bloco certo. */
async function blocoPerto(ctx: Contexto, l: Achado): Promise<Pos | undefined> {
	const { achados } = await ctx.corpo.varrer(Math.min(7, Math.ceil(l.distancia / 16) + 1), [l.chave], 500);
	const e = await ctx.corpo.estado();
	return achados.sort((a, b) => distancia(a, e) - distancia(b, e))[0];
}

export async function dizerOnde(ctx: Contexto, termo: string, e: Estado): Promise<string> {
	const l = acharDestino(ctx, termo, e);
	if (l?.tipo === "recurso" && l.distancia < 100) {
		const b = await blocoPerto(ctx, l);
		if (b) return `${nomeEmPortugues(termo)}: em ${texto(b)}, a ${Math.round(distancia(b, e))} blocos.`;
	}
	if (!l) return `ainda não vi ${nomeEmPortugues(termo)}. Posso procurar: "procura ${nomeEmPortugues(termo)}".`;
	if (l.dados.obra !== undefined) return `${l.chave}: em ${texto(l)}, a ${Math.round(l.distancia)} blocos${l.dados.pronta ? "" : ", ainda em obras"}.`;
	const quanto = l.quantidade > 1 ? `, uns ${l.quantidade}` : "";
	const quando = l.tipo === "marcado" ? "" : `, visto ${haQuanto(Date.now() - l.vistoUltimo)}`;
	return `${nomeEmPortugues(termo)}: ${l.tipo === "marcado" ? "em" : "perto de"} ${texto(l)}, a ${Math.round(l.distancia)} blocos${quanto}${quando}.`;
}

/** O que vai para a IA sobre o mundo: os lugares com nome, a base, os baús e as estruturas mais próximas. */
export function lugaresParaIA(ctx: Contexto, e: Estado): string[] {
	const { memoria } = ctx;
	const linha = (nome: string, p: { x: number; y: number; z: number }) => `${nome} em ${texto(p)}, a ${Math.round(distancia(p, e))} blocos`;
	const base = memoria.guardado<{ x: number; y: number; z: number; dimensao: string } | null>("base");
	const perto = (l: Lugar[], n: number) => l.sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, n);
	return [
		...(base?.dimensao === e.dimensao ? [linha("base", base)] : []),
		...perto(marcados(memoria, e.dimensao), 15).map((l) => linha(`"${l.chave}" (nome dado por um dono)`, l)),
		...perto(memoria.todos("construcao", e.dimensao).filter((l) => l.dados.obra !== undefined), 10).map((l) => linha(`"${l.chave}" (obra que ele fez para ${String(l.dados.dono)}${l.dados.pronta ? "" : ", ainda não terminada"})`, l)),
		...perto(memoria.todos("estrutura", e.dimensao), 5).map((l) => linha(l.chave, l)),
		...perto(meusBaus(ctx, e.dimensao), 4).map((l) => `${linha("baú", l)}: ${[...itensDoBau(l)].map(([i, n]) => `${n} ${i}`).join(", ") || "vazio"}`),
	];
}
