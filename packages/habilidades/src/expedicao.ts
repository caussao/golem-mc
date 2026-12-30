import type { Pos } from "@golem/corpo";
import { biomasDe, FONTES, materiaDe, type OndeHa } from "@golem/planejador";
import { type Contexto, Falha, noPlano, texto } from "./contexto.ts";
import { explorar, procurarDaqui } from "./explorar.ts";
import { tenho } from "./inventario.ts";
import { alvosDe, mapaDe, ondeProcurar } from "./mapa.ts";
import { cacar, coletar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import { observar } from "./observar.ts";

/** Em volta de casa a busca comum já olhou: o que serve à viagem fica depois disto. */
const JA_OLHADO = 240;
/** Mais longe ele não vai nem lembrando: seriam dez minutos só de ida. */
const LONGE_DEMAIS = 2500;
/** Meio minuto por vez, para o resto do programa ver a hora, a fome e os monstros. */
const PERNA = 40;
/** Caminhadas em terreno novo, de uns sessenta blocos, quando ninguém sabe onde fica o bioma. */
const PASSEIOS = 14;
/** Quanto uma caminhada dessas anda. */
const PASSO = 60;
/** Chance de achar que já justifica ir longe. */
const VALE_A_VIAGEM = 0.1;
const EM_VOLTA = 48;

/** Uma ida longe, guardada na tarefa: interrompido, ele continua de onde estava. */
export interface Expedicao { desde: number; destino?: Pos; passeios: number; parado: number; menor?: number; /** Aonde não deu para chegar. */ ruins: Pos[]; chegou?: true; /** Terreno que ninguém viu: chegando lá, ele olha e escolhe de novo. */ palpite?: true }
export const novaExpedicao = (): Expedicao => ({ desde: Date.now(), passeios: 0, parado: 0, ruins: [] });

const biomasDoItem = (item: string) => biomasDe(materiaDe(item)?.[0] ?? item);
const fonteDe = (item: string) => FONTES.find((f) => f.item === item);

/**
 * Um passo da viagem até um bioma que tenha `item`. Primeiro um de que a equipe se lembre, por longe que seja; sem
 * nenhum, terreno novo até aparecer um. Em "chegou" a coleta comum assume, de onde ele está.
 */
export async function viajar(ctx: Contexto, item: string, v: Expedicao, salvar: () => void): Promise<"andou" | "chegou"> {
	const biomas = biomasDoItem(item), e = await ctx.corpo.estado();
	if (v.chegou || e.dimensao !== "overworld") return "chegou";
	const base = ctx.memoria.guardado<Pos[]>("estoque da equipe")?.[0] ?? ctx.memoria.guardado<Pos | null>("base") ?? e;
	// Indo ver terreno novo, uma notícia melhor de um colega muda o rumo.
	if (!v.destino || v.palpite) {
		// De perto de casa a busca comum já voltou sem nada; o que foi visto nesta viagem serve onde for.
		const opcoes = ondeProcurar(ctx, materiaDe(item)?.[0] ?? item, e, { casa: base, teto: LONGE_DEMAIS, fora: JA_OLHADO, desde: v.desde, biomas, limite: 30, aceitar: (d) => !v.ruins.some((r) => noPlano(r, d as Pos) < 64) });
		// Primeiro o que tem algum motivo, por longe que seja; terreno que ninguém viu, só sem nenhum.
		const la = opcoes.find((d) => d.como !== "novo" && d.certeza >= VALE_A_VIAGEM) ?? opcoes[0];
		if (la && la.como !== "novo" && la.certeza >= VALE_A_VIAGEM) {
			v.destino = { x: la.x, y: la.y ?? 64, z: la.z };
			delete v.palpite;
			delete v.menor;
			ctx.registrar(`viagem atrás de ${item}: vou a ${la.chave}, em ${texto(v.destino)}, a ${Math.round(la.distancia)} blocos: ${la.motivo}`);
		} else if (!v.destino) {
			// Minério e pedra não têm bioma: dois passeios em terreno novo e ele cava de lá.
			const teto = biomas.length === 0 ? 2 : PASSEIOS;
			if (v.passeios >= teto) {
				if (biomas.length === 0) { v.chegou = true; salvar(); return "chegou"; }
				throw new Falha(`andei até ${texto(e)} e não achei nenhum bioma com ${item}`);
			}
			v.passeios++;
			salvar();
			ctx.registrar(`por perto já procuraram ${item} e não acharam, e ninguém conhece ${biomas.length > 0 ? biomas.slice(0, 3).join(", ") : "outro lugar"}: olho terreno novo (${v.passeios} de ${teto})`);
			if (la && biomas.length > 0) {
				// Vale por todas as caminhadas que ele faria até lá.
				v.passeios += Math.max(0, Math.round(la.distancia / PASSO) - 1);
				v.destino = { x: la.x, y: la.y ?? 64, z: la.z };
				v.palpite = true;
			} else {
				await explorar(ctx).catch((x) => { if (!(x instanceof Falha)) throw x; });
				return "andou";
			}
		}
	}
	const destino = v.destino;
	await irPara(ctx, destino, { alcance: 16, prazo: PERNA }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	await observar(ctx, 5);
	const aqui = await ctx.corpo.estado(), falta = noPlano(aqui, destino);
	if (falta <= 24 && v.palpite) {
		v.ruins.push(destino);
		delete v.destino;
		delete v.menor;
		delete v.palpite;
		v.parado = 0;
	} else if (falta <= 24) {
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
		delete v.palpite;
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
export function ondeHa(ctx: Pick<Contexto, "memoria" | "equipe">, casa: Pos & { dimensao: string }): OndeHa[] {
	const mapa = mapaDe(ctx);
	/** O mapa da equipe sabe da areia, que a memória de lugares não guarda, e dos rebanhos vistos há mais tempo. */
	const noMapa = (item: string): OndeHa | undefined => {
		const { bichos, blocos } = alvosDe(item);
		const [l] = [...mapa.bichos(casa.dimensao, bichos).filter((b) => b.restam > 0).map((b) => ({ chave: b.especie, x: b.x, z: b.z })),
			...mapa.comIsto(casa.dimensao, blocos).map((p) => ({ chave: blocos.find((b) => p.tem[b]) ?? "", x: p.cx * 16 + 8, z: p.cz * 16 + 8 }))]
			.map((p) => ({ item, ...p, longe: Math.round(noPlano(p as unknown as Pos, casa)) })).filter((p) => p.longe <= LONGE_DEMAIS).sort((a, b) => a.longe - b.longe);
		return l;
	};
	return CONTADAS.flatMap((item): OndeHa[] => {
		const visto = noMapa(item);
		if (visto) return [visto];
		const f = fonteDe(item)!, busca = (tipo: "recurso" | "mob" | "bioma", chaves: readonly string[]) => ctx.memoria.buscar({ tipo, chaves, perto: casa, limite: 1, raio: LONGE_DEMAIS })[0];
		// Um bicho visto diz que ali pastam outros; o bioma sozinho é só um palpite, e o bloco visto vale mais.
		const l = busca(f.tipo === "mob" ? "mob" : "recurso", f.de) ?? busca("bioma", biomasDe(item));
		return l ? [{ item, chave: l.chave, x: Math.round(l.x), z: Math.round(l.z), longe: Math.round(noPlano(l, casa)) }] : [];
	});
}
