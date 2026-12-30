import type { Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
import { biomasDe, FONTES, materiaDe, type OndeHa } from "@golem/planejador";
import { type Contexto, Falha, noPlano, serve, texto } from "./contexto.ts";
import { explorar, procurarDaqui } from "./explorar.ts";
import { tenho } from "./inventario.ts";
import { cacar, coletar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import { observar } from "./observar.ts";
import { comBando } from "./saqueadores.ts";

/** Em volta de casa a busca comum já olhou: o que serve à viagem fica depois disto. */
const JA_OLHADO = 240;
/** Mais longe ele não vai nem lembrando: seriam dez minutos só de ida. */
const LONGE_DEMAIS = 2500;
/** Meio minuto por vez, para o resto do programa ver a hora, a fome e os monstros. */
const PERNA = 40;
/** Caminhadas em terreno novo, de uns sessenta blocos, quando ninguém sabe onde fica o bioma. */
const PASSEIOS = 14;
const EM_VOLTA = 48;

/** Uma ida longe, guardada na tarefa: interrompido, ele continua de onde estava. */
export interface Expedicao { desde: number; destino?: Pos; passeios: number; parado: number; menor?: number; /** Aonde não deu para chegar. */ ruins: Pos[]; chegou?: true }
export const novaExpedicao = (): Expedicao => ({ desde: Date.now(), passeios: 0, parado: 0, ruins: [] });

const biomasDoItem = (item: string) => biomasDe(materiaDe(item)?.[0] ?? item);
const fonteDe = (item: string) => FONTES.find((f) => f.item === item);

/** O lugar lembrado mais perto que tem isto: o próprio bloco ou, sem ele, o bioma. */
function lembrado(ctx: Contexto, item: string, e: Pos & { dimensao: string }, aceitar: (l: Lugar) => boolean): (Pos & { chave: string }) | undefined {
	const raw = materiaDe(item)?.[0] ?? item, f = fonteDe(raw);
	const pega = (tipo: "recurso" | "bioma", chaves: readonly string[]) => (chaves.length === 0 ? [] : ctx.memoria.buscar({ tipo, chaves, perto: e, limite: 1, raio: LONGE_DEMAIS, aceitar: (l) => serve(ctx, l) && !comBando(ctx, l) && aceitar(l) }));
	return pega("recurso", f?.tipo === "bloco" ? f.de : [])[0] ?? pega("bioma", biomasDe(raw))[0];
}

/**
 * Um passo da viagem até um bioma que tenha `item`. Primeiro um de que a equipe se lembre, por longe que seja; sem
 * nenhum, terreno novo até aparecer um. Em "chegou" a coleta comum assume, de onde ele está.
 */
export async function viajar(ctx: Contexto, item: string, v: Expedicao, salvar: () => void): Promise<"andou" | "chegou"> {
	const biomas = biomasDoItem(item), e = await ctx.corpo.estado();
	if (v.chegou || e.dimensao !== "overworld") return "chegou";
	const base = ctx.memoria.guardado<Pos[]>("estoque da equipe")?.[0] ?? ctx.memoria.guardado<Pos | null>("base") ?? e;
	// A árvore vista nesta viagem serve onde for; de bioma perto de casa, a busca comum já voltou sem nada.
	const novo = (p: Lugar) => (noPlano(p, base) > JA_OLHADO || (p.tipo === "recurso" && p.vistoUltimo > v.desde)) && !v.ruins.some((r) => noPlano(r, p) < 64);
	if (!v.destino) {
		const la = lembrado(ctx, item, e, novo);
		if (la) {
			v.destino = { x: la.x, y: la.y, z: la.z };
			ctx.registrar(`viagem atrás de ${item}: vou a ${la.chave}, em ${texto(la)}, a ${Math.round(noPlano(la, e))} blocos`);
		} else {
			// Minério e pedra não têm bioma: dois passeios em terreno novo e ele cava de lá.
			const teto = biomas.length === 0 ? 2 : PASSEIOS;
			if (v.passeios >= teto) {
				if (biomas.length === 0) { v.chegou = true; salvar(); return "chegou"; }
				throw new Falha(`andei até ${texto(e)} e não achei nenhum bioma com ${item}`);
			}
			v.passeios++;
			salvar();
			ctx.registrar(`por perto já procuraram ${item} e não acharam, e ninguém conhece ${biomas.length > 0 ? biomas.slice(0, 3).join(", ") : "outro lugar"}: olho terreno novo (${v.passeios} de ${teto})`);
			await explorar(ctx).catch((x) => { if (!(x instanceof Falha)) throw x; });
			return "andou";
		}
	}
	const destino = v.destino;
	await irPara(ctx, destino, { alcance: 16, prazo: PERNA }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	await observar(ctx, 5);
	const aqui = await ctx.corpo.estado(), falta = noPlano(aqui, destino);
	if (falta <= 24) {
		v.chegou = true;
		const raw = materiaDe(item)?.[0] ?? item, f = fonteDe(raw);
		procurarDaqui(ctx, f?.tipo === "mob" ? f.de[0]! : raw, aqui);
		ctx.registrar(`cheguei à região de ${item}, em ${texto(destino)}`);
	} else if (falta < (v.menor ?? Infinity) - 8) {
		v.menor = falta;
		v.parado = 0;
	} else if (++v.parado >= 4) {
		ctx.registrar(`não chego a ${texto(destino)}: parei a ${Math.round(falta)} blocos, procuro outro`);
		v.ruins.push(destino);
		delete v.destino;
		delete v.menor;
		v.parado = 0;
	}
	salvar();
	return v.chegou ? "chegou" : "andou";
}

/** Já que está aqui: o que mais falta à vila e se vê em volta. Não achar não é falha, e procurar mais longe não é desta viagem. */
export async function aproveitarViagem(ctx: Contexto, item: string, quantidade: number): Promise<number> {
	const f = fonteDe(item), tinha = (await tenho(ctx)).get(item) ?? 0;
	if (!f) return 0;
	const perto = { onde: await ctx.corpo.estado(), raio: EM_VOLTA };
	try {
		if (f.tipo === "bloco") await coletar(ctx, item, tinha + quantidade, f.de, perto);
		else await cacar(ctx, item, tinha + quantidade, f.de, { aoRedor: perto });
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`de ${item}, já que estou aqui: ${x.message}`);
	}
	const trouxe = Math.max(0, ((await tenho(ctx)).get(item) ?? 0) - tinha);
	if (trouxe > 0) ctx.registrar(`aproveitei a viagem: mais ${trouxe} ${item}`);
	return trouxe;
}

/** O que conta ao chefe: de cada matéria que não se cava em casa, o lugar mais perto que a equipe conhece. */
const CONTADAS = ["sand", "clay_ball", "oak_log", "birch_log", "spruce_log", "jungle_log", "acacia_log", "dark_oak_log", "cherry_log", "mangrove_log", "pale_oak_log", "white_wool", "leather"];
export function ondeHa(ctx: Pick<Contexto, "memoria">, casa: Pos & { dimensao: string }): OndeHa[] {
	return CONTADAS.flatMap((item): OndeHa[] => {
		const f = fonteDe(item)!, busca = (tipo: "recurso" | "mob" | "bioma", chaves: readonly string[]) => ctx.memoria.buscar({ tipo, chaves, perto: casa, limite: 1, raio: LONGE_DEMAIS })[0];
		// Um bicho visto diz que ali pastam outros; o bioma sozinho é só um palpite, e o bloco visto vale mais.
		const l = busca(f.tipo === "mob" ? "mob" : "recurso", f.de) ?? busca("bioma", biomasDe(item));
		return l ? [{ item, chave: l.chave, x: Math.round(l.x), z: Math.round(l.z), longe: Math.round(noPlano(l, casa)) }] : [];
	});
}
