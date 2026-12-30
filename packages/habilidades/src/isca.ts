import type { Entidade, Pos } from "@golem/corpo";
import { atiraDeLonge } from "./bravos.ts";
import { type Contexto, noPlano, texto } from "./contexto.ts";
import { quemEstaNaCama, teleportar } from "./jogadores.ts";
import { alturaEm } from "./mover.ts";
import { armadurado } from "./vestir.ts";

/** Até onde ele leva o monstro, contado da cama. A 16 blocos de quem perdeu de vista, o monstro desiste. */
const LEVAR_A = 26;
const LEVAR_MS = 25_000;
/** Mais fraco que isto, quem sai de casa à noite não volta. */
const VIDA_DE_ISCA = 14;
const ISCA = "isca:cama";
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Com monstro a menos de oito blocos da cama ninguém do dormitório dorme, e ele não vai embora: está vendo gente. Um só sai à vista
 * dele, leva-o para longe e volta de `/tp` até quem ficou ao lado das camas. Devolve se o monstro saiu de perto.
 */
export async function levarParaLonge(ctx: Contexto, cama: Pos, monstro: Entidade, perto: number): Promise<boolean> {
	const { corpo } = ctx, e = await corpo.estado();
	const colega = quemEstaNaCama(ctx, cama, e.dimensao);
	if (!colega || e.vida < VIDA_DE_ISCA || atiraDeLonge(monstro.tipo) && !(await armadurado(ctx)) || !ctx.equipe!.pegar(ISCA)) return false;
	try {
		// Passa ao lado dele, e não por cima; e nunca para o lado oposto, em que a casa ficaria entre os dois.
		const rumo = Math.atan2(monstro.z - cama.z, monstro.x - cama.x);
		const pontos = [0.9, -0.9, 1.5, -1.5].map((d) => ({ x: cama.x + Math.cos(rumo + d) * LEVAR_A, z: cama.z + Math.sin(rumo + d) * LEVAR_A }))
			.map((p) => ({ ...p, y: alturaEm(e.dimensao, p) ?? cama.y })).filter((p) => Math.abs(p.y - cama.y) <= 8);
		for (const p of pontos) {
			if (!(await corpo.ir(p, { alcance: 3, cavar: false, empilhar: false, correr: false, segundos: LEVAR_MS / 1000 }))) continue;
			ctx.registrar(`${monstro.tipo} não sai de perto das camas: levo-o para longe, por ${texto(p)}`);
			// Sem os reflexos: fugir ou se enterrar agora o deixaria ali. Se morrer, renasce na cama.
			let longe = false, sumiu = 0;
			for (const fim = Date.now() + LEVAR_MS; Date.now() < fim;) {
				await dormir(300);
				const eu = await corpo.estado(), x = (await corpo.entidades(48, ["hostile"])).find((b) => b.uuid === monstro.uuid);
				longe = x ? noPlano(x, cama) > perto + 6 : ++sumiu >= 3;
				if (longe || eu.vida <= VIDA_DE_ISCA / 2 || noPlano(eu, cama) > LEVAR_A - 4 && !(x && noPlano(x, eu) < 14) || !(await corpo.navegacao()).ativa) break;
			}
			await corpo.parar();
			await teleportar(ctx, { nome: colega.nome, uuid: `nome:${colega.nome.toLowerCase()}` });
			ctx.registrar(longe ? `${monstro.tipo} ficou para trás` : `${monstro.tipo} não veio atrás de mim`);
			return longe;
		}
		return false;
	} finally {
		ctx.equipe!.soltar(ISCA);
	}
}
