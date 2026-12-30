import type { Lote, PedidoDeObra } from "@golem/construcao";
import { ISCAS } from "@golem/habilidades";

/** O que toda vila cria: ovelhas dão a lã das camas sem morrer, e vacas dão carne e couro. */
export const CRIACOES: readonly PedidoDeObra[] = [{ campo: "cercado", bicho: "sheep" }, { campo: "cercado", bicho: "cow" }];

/** Este lote já é o que se quer pôr. Cercado de vaca não vale por cercado de ovelha. */
export const jaTem = (l: Lote, quer: PedidoDeObra): boolean =>
	quer.campo ? l.tipo === quer.campo && (quer.campo !== "cercado" || !quer.bicho || l.pedido?.bicho === quer.bicho) : l.pedido?.modelo === quer.modelo;

/** Sem um casal de trigos ele não atrai nem alimenta ninguém. */
const CASAL = 2;
/** Por que não adianta mandar alguém a este cercado agora. As sementes da galinha ele junta pelo caminho, e ovelha já criada se tosquia sem trigo. */
export function semComidaParaOsBichos(l: Lote, estoque: Readonly<Record<string, number>>, jaCriando: boolean): string | undefined {
	const bicho = l.pedido?.bicho;
	if (l.tipo !== "cercado" || !bicho || bicho === "chicken" || (bicho === "sheep" && jaCriando)) return undefined;
	return ISCAS[bicho]?.some((i) => (estoque[i] ?? 0) >= CASAL) ? undefined : `não há ${ISCAS[bicho]?.join(" nem ")} nos baús para os bichos`;
}

/** O que se faz ali, para quem lê. */
export const servicoDoCercado = (bicho: string | undefined): string => (bicho === "sheep" ? "tosquiar, alimentar e criar as ovelhas" : bicho === "cow" ? "alimentar e criar as vacas, e levar carne e couro" : "alimentar e criar os bichos");
export const contarCercado = (bicho: string | undefined): string => (bicho === "sheep" ? "tosquiou e alimentou as ovelhas" : "cuidou dos bichos");
