import type { Entidade, Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
// Antes do mapa: os dois se importam, e quem vem primeiro tem de ser este.
import { matasDe } from "./explorar.ts";
import { hostil } from "./bravos.ts";
import type { Cerca } from "./cercas.ts";
import { type Contexto, Falha, noPlano, serve, texto } from "./contexto.ts";
import { atento, mapaDe, OLHADO_VALE_MS, ondeProcurar } from "./mapa.ts";
import { alturaEm, irPara } from "./mover.ts";
import { observar } from "./observar.ts";

/**
 * Que bicho vale a viagem de quem enche um cercado, e quando não vale nenhum. Na vila 240 um morreu cavando atrás de uma
 * galinha numa caverna e, renascido, escolheu a mesma; na 210 três andaram 270 blocos, um depois do outro, pelos mesmos lugares.
 */

/** Trazer a pé de 180 blocos levou três minutos e meio; de mais longe, quase tudo se perde no caminho. */
export const LONGE_A_CONDUZIR = 200;
/** O chefe lê isto no motivo e deixa a espécie de lado por um bom tempo, para todos. */
export const SEM_BICHO = "ao alcance do cercado: fica para mais tarde";
const ENTERRADO = 10;
/** Um monstro só ele enfrenta. */
const BANDO = 2;
const JUNTO_DELE = 14;
const VALE_MS = 20 * 60_000;
/** Bicho anda: o que não veio há pouco ainda está por aqui. */
const MESMO_LUGAR = 24;
/** Onde se morreu, os arredores também ficam para depois. */
const ARREDORES = 48;
const VISTO_MS = 10 * 60_000;
/** Começar três vezes a mesma viagem sem acabar nenhuma é sinal de que não se chega lá. */
const COMECOS = 3;
/** Quantos lugares ele vai olhar de cada vez, se ninguém sabe onde há. */
const OLHADAS = 4;
/** Mais perto que isto ele já os vê todos. */
const JA_VISTO = 40;

type Aqui = Pos & { dimensao: string };
interface Conta { recusas: Set<string>; indo?: { chave: string; onde: Pos; desde: number; vezes: number } | undefined; olhados: { onde: [number, number]; ate: number }[]; emVao: number }
const contas = new WeakMap<object, Conta>();
function contaDe(ctx: Contexto): Conta {
	const c = contas.get(ctx.memoria) ?? { recusas: new Set<string>(), olhados: [], emVao: 0 };
	contas.set(ctx.memoria, c);
	return c;
}

const RECUSA = "recusa:";
/** `quem`: o uuid do bicho, a espécie ou `*`, que vale para todas. As recusas são de todos: um não refaz a viagem perdida do outro. */
function recusar(ctx: Contexto, quem: string, dimensao: string, p: Pos, raio: number): void {
	const chave = `${RECUSA}${quem}:${dimensao}:${Math.round(p.x)}:${Math.round(p.z)}:${raio}:${Date.now() + VALE_MS}`;
	contaDe(ctx).recusas.add(chave);
	ctx.equipe?.pegar(chave);
}
function recusado(ctx: Contexto, dimensao: string): (p: Pos, quem: readonly (string | undefined)[]) => boolean {
	const { recusas } = contaDe(ctx);
	for (const k of recusas) if (Number(k.split(":").at(-1)) < Date.now()) {
		recusas.delete(k);
		ctx.equipe?.soltar(k);
	}
	const valem = [...recusas, ...ctx.equipe?.alheias().keys() ?? []].filter((k) => k.startsWith(RECUSA)).map((k) => k.split(":")).filter((k) => k[2] === dimensao && Number(k[6]) > Date.now());
	return (p, quem) => valem.some(([, q, , x, z, raio]) => quem.includes(q) && Math.hypot(p.x - Number(x), p.z - Number(z)) <= Number(raio));
}

/** Este não veio: por uns minutos ninguém insiste nele, nem vai de longe até onde ele está. */
export function naoVeio(ctx: Contexto, dimensao: string, b: Entidade): void {
	recusar(ctx, b.uuid, dimensao, b, 1e4);
	recusar(ctx, `longe ${b.tipo}`, dimensao, b, MESMO_LUGAR);
}
export const lugarVazio = (ctx: Contexto, bicho: string, dimensao: string, p: Pos): void => recusar(ctx, `longe ${bicho}`, dimensao, p, MESMO_LUGAR);

/** Embaixo da terra não se vai buscar bicho: é cavar até uma caverna, e trazê-lo de lá é pior ainda. */
export function enterrado(ctx: Contexto, p: Aqui): boolean {
	const chao = alturaEm(p.dimensao, p) ?? mapaDe(ctx).pedaco(p.dimensao, p)?.y;
	return chao !== undefined && p.y < chao - ENTERRADO;
}

/** Serve para encher este cercado? Sem monstros em volta, à superfície, ao alcance a pé e sem ninguém ter morrido ali há pouco. */
export async function alvosBons(ctx: Contexto, cerca: Cerca): Promise<(b: Pos & { tipo: string; uuid?: string }) => boolean> {
	const { dimensao } = cerca, nao = recusado(ctx, dimensao), monstros = (await ctx.corpo.entidades(56, ["hostile"])).filter((x) => x.especie === "hostile" && hostil(ctx.corpo, x));
	const mortes = ctx.memoria.buscar({ tipo: "acontecimento", chaves: ["morte"], perto: { ...cerca.fora, dimensao }, limite: 6, aceitar: (m) => Date.now() - m.vistoUltimo < VALE_MS && noPlano(m, cerca.fora) > ARREDORES });
	return (b) => noPlano(b, cerca.fora) <= LONGE_A_CONDUZIR && !enterrado(ctx, { ...b, dimensao }) && !nao(b, ["*", b.uuid, ...(b.uuid ? [] : [`longe ${b.tipo}`])])
		&& monstros.filter((m) => noPlano(m, b) <= JUNTO_DELE).length < BANDO && !mortes.some((m) => noPlano(m, b) <= ARREDORES);
}

/** Vai até ele: se não voltar daqui, na próxima vez se sabe por quê. */
export function indoAte(ctx: Contexto, bicho: string, p: Pos): void {
	const c = contaDe(ctx), chave = bicho, mesmo = c.indo?.chave === chave && noPlano(c.indo.onde, p) <= MESMO_LUGAR && Date.now() - c.indo.desde < VALE_MS;
	c.indo = { chave, onde: { x: p.x, y: p.y, z: p.z }, desde: mesmo ? c.indo!.desde : Date.now(), vezes: mesmo ? c.indo!.vezes + 1 : 1 };
}
export const chegouLa = (ctx: Contexto): void => { contaDe(ctx).indo = undefined; };

/** Morreu, foi afugentado por um bando ou recomeçou vezes demais a caminho do último: aquele e os arredores ficam para depois. */
export async function conferirUltimo(ctx: Contexto, dimensao: string): Promise<void> {
	const c = contaDe(ctx), { indo } = c;
	if (!indo) return;
	const e = await ctx.corpo.estado();
	const morte = ctx.memoria.buscar({ tipo: "acontecimento", chaves: ["morte"], perto: { ...indo.onde, dimensao }, limite: 1, aceitar: (m) => m.vistoUltimo >= indo.desde })[0];
	const bando = (await ctx.corpo.entidades(JUNTO_DELE + 2, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 8).length >= BANDO;
	if (!morte && !bando && indo.vezes < COMECOS) return;
	recusar(ctx, "*", dimensao, indo.onde, ARREDORES);
	ctx.registrar(`deixo ${indo.chave} em ${texto(indo.onde)}: ${morte ? "morri indo para lá" : bando ? "há monstros demais no caminho" : `comecei ${indo.vezes} vezes e não cheguei`}`);
	c.indo = undefined;
}

/** Quantas vezes seguidas ele voltou de mãos vazias. */
export function voltou(ctx: Contexto, trouxe: boolean): number {
	const c = contaDe(ctx);
	c.emVao = trouxe ? 0 : c.emVao + 1;
	return c.emVao;
}
export function desistir(ctx: Contexto, bicho: string, porque: string): never {
	contaDe(ctx).emVao = 0;
	return semBicho(bicho, porque);
}
function semBicho(bicho: string, porque: string): never {
	throw new Falha(`${porque}: não há ${bicho} ${SEM_BICHO}`);
}

/**
 * O bicho lembrado mais perto daqui que serve. Sem nenhum, vai olhar onde a equipe tem mais motivo para crer que haja, sem
 * repetir o que alguém olhou há pouco; depois de uns lugares, desiste da espécie.
 */
export async function procurarBicho(ctx: Contexto, cerca: Cerca, bicho: string, livre: (p: Pos) => boolean): Promise<Lugar> {
	const { dimensao } = cerca, c = contaDe(ctx), casa = { ...cerca.fora, dimensao };
	await observar(ctx);
	for (let i = 0, andou = 0; ; i++) {
		const e = await ctx.corpo.estado(), bom = await alvosBons(ctx, cerca);
		const [l] = ctx.memoria.buscar({ tipo: "mob", chaves: [bicho], perto: e, limite: 1, aceitar: (x) => Date.now() - x.vistoUltimo < VISTO_MS && noPlano(x, e) > JA_VISTO && serve(ctx, x) && livre(x) && bom({ x: x.x, y: x.y, z: x.z, tipo: bicho }) });
		if (l) {
			ctx.registrar(`achei ${bicho} em ${texto(l)}`);
			return l;
		}
		c.olhados = c.olhados.filter((o) => o.ate > Date.now());
		const [d] = i >= OLHADAS ? [] : ondeProcurar(ctx, bicho, e, { casa, teto: LONGE_A_CONDUZIR, sabidoAte: LONGE_A_CONDUZIR, biomas: matasDe([bicho]), olhados: c.olhados.map((o) => o.onde), limite: 1, aceitar: (x) => bom({ x: x.x, y: x.y ?? e.y, z: x.z, tipo: bicho }) });
		// Um andou e não achou: até alguém ver um, nem ele nem os outros saem de novo à procura.
		if (i === 0 && d?.como !== "visto" && recusado(ctx, dimensao)(casa, [`procurar ${bicho}`])) semBicho(bicho, "já se procurou há pouco");
		if (!d) {
			recusar(ctx, `procurar ${bicho}`, dimensao, casa, LONGE_A_CONDUZIR);
			desistir(ctx, bicho, i > 0 ? `andei uns ${Math.round(andou)} blocos e olhei ${i} lugares` : "o que havia em volta já foi olhado");
		}
		c.olhados.push({ onde: [Math.round(d.x), Math.round(d.z)], ate: Date.now() + OLHADO_VALE_MS });
		ctx.equipe?.pegar(`busca:${dimensao}:${bicho}:${Math.round(d.x)}:${Math.round(d.z)}:${Date.now()}`);
		const destino = { x: d.x, y: d.y ?? alturaEm(dimensao, d) ?? e.y, z: d.z };
		ctx.registrar(`procurando ${bicho} em ${texto(destino)}, a ${Math.round(d.distancia)} blocos: ${d.motivo}`);
		indoAte(ctx, bicho, destino);
		await irPara(ctx, destino, { alcance: 14, prazo: 60 + d.distancia, basta: await atento(ctx, bicho) }).catch((f) => { if (!(f instanceof Falha)) throw f; });
		chegouLa(ctx);
		andou += noPlano(e, await ctx.corpo.estado());
		await observar(ctx, 6);
	}
}
