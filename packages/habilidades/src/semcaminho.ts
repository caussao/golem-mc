import type { Pos } from "@golem/corpo";
import { type Contexto, distancia, noPlano } from "./contexto.ts";

/**
 * O alto de um morro do outro lado do rio prendeu três Golems seguidos, quatro minutos cada um, atrás das mesmas
 * árvores. Quem não chegou anota, e por um tempo ninguém que saia do mesmo lado volta a tentar.
 */
const SEM_CAMINHO = "sem-caminho";
const VALE_MS = 25 * 60_000;
/** Em volta do lugar, o morro é o mesmo. */
const EM_VOLTA = 20;
const ALTURA = 16;
/** Quem está a esta distância do lugar já passou pelo que barrava os outros. */
const JA_LA = 14;
/** De tão longe do ponto de onde o outro saiu, o caminho é outro. */
const MESMA_PARTIDA = 96;

type Aqui = Pos & { dimensao: string };

/** Vai na memória dos lugares porque ela é comum à equipe. `de`: de onde ele saiu. */
export function anotarSemCaminho(ctx: Pick<Contexto, "memoria">, de: Aqui, ate: Pos): void {
	const [x, y, z] = [ate.x, ate.y, ate.z].map(Math.floor) as [number, number, number];
	ctx.memoria.lembrar({ tipo: "recurso", chave: SEM_CAMINHO, dimensao: de.dimensao, x, y, z, dados: { deX: Math.round(de.x), deZ: Math.round(de.z) } });
}

const PONTO = "ponto-dificil";
/** Tentou de mais de uma posição e não alcançou estes pontos: por um tempo, os colegas também os deixam por último. */
export function anotarPontosDificeis(ctx: Pick<Contexto, "memoria">, dimensao: string, pontos: readonly Pos[]): void {
	for (const { x, y, z } of pontos) ctx.memoria.lembrar({ tipo: "recurso", chave: PONTO, dimensao, x, y, z, dados: {} });
}
export function pontosDificeis(ctx: Pick<Contexto, "memoria">, e: Aqui, vale = VALE_MS, agora = Date.now()): Pos[] {
	return ctx.memoria.buscar({ tipo: "recurso", chaves: [PONTO], perto: e, raio: 200, limite: 300, aceitar: (l) => agora - l.vistoUltimo < vale });
}

const PENDENTE = "bloco-pendente";
/** Não há de onde pôr este bloco: fica para quando algo em volta dele mudar, ou para daqui a um tempo. `volta` resume os vizinhos. */
export function anotarPendentes(ctx: Pick<Contexto, "memoria">, dimensao: string, pontos: readonly (Pos & { volta: string })[]): void {
	for (const { x, y, z, volta } of pontos) ctx.memoria.lembrar({ tipo: "recurso", chave: PENDENTE, dimensao, x, y, z, dados: { volta } });
}
export function pendentes(ctx: Pick<Contexto, "memoria">, e: Aqui, agora = Date.now()): (Pos & { volta: string })[] {
	return ctx.memoria.buscar({ tipo: "recurso", chaves: [PENDENTE], perto: e, raio: 200, limite: 300, aceitar: (l) => agora - l.vistoUltimo < VALE_MS })
		.map(({ x, y, z, dados }) => ({ x, y, z, volta: String(dados.volta) }));
}

/** Saindo daqui, alguém da equipe tentou há pouco e não chegou lá? Lê a memória uma vez e responde por muitos lugares. */
export function semCaminhoDaqui(ctx: Pick<Contexto, "memoria">, e: Aqui, agora = Date.now()): (p: Pos) => boolean {
	const falhas = ctx.memoria.buscar({ tipo: "recurso", chaves: [SEM_CAMINHO], perto: e, raio: 200, limite: 40, aceitar: (l) => agora - l.vistoUltimo < VALE_MS })
		.filter((l) => noPlano({ x: Number(l.dados.deX), y: 0, z: Number(l.dados.deZ) }, e) < MESMA_PARTIDA);
	return (p) => distancia(p, e) > JA_LA && falhas.some((l) => noPlano(l, p) < EM_VOLTA && Math.abs(l.y - p.y) < ALTURA);
}
