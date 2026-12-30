import type { Bloco, Pos } from "@golem/corpo";
import { centro, type Contexto, esperarAte, mais, noPlano, pes, texto } from "./contexto.ts";
import { refazerPicareta } from "./ferramenta.ts";
import { colocar } from "./fabricar.ts";
import { BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { quebrar, temBloco, vizinhos } from "./minerar.ts";
import { centralizar } from "./mover.ts";
import { dentroDe, protegidas } from "./protegidas.ts";

const LADOS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Parede mais grossa que isto é morro: dali sai quem sobe cavando. */
const PAREDE = 6;
/** Isto não volta igual ao lugar, ou é de alguém: por ali não se passa. */
const NAO_ABRIR = /glass|door|gate$|chest|barrel|shulker|_bed$|furnace|table$|sign$|lantern|spawner|infested|bookshelf/;
const vao = (b: Bloco | undefined) => b !== undefined && b.carregado && b.altura < 0.1 && !/water|lava|fire|cactus/.test(b.id);

/** Os quatro lados fechados, e nenhum deles dá para subir com um pulo. */
async function noPoco(ctx: Contexto, p: Pos): Promise<boolean> {
	const b = await ctx.corpo.blocos([mais(p, 0, 2, 0), ...LADOS.flatMap(([x, z]) => [0, 1, 2].map((y) => mais(p, x, y, z)))]);
	return b.length === 13 && b.every((x) => x.carregado) && LADOS.every((_, i) => {
		const [pe, meio, alto] = b.slice(1 + 3 * i, 4 + 3 * i) as [Bloco, Bloco, Bloco];
		const passa = /_door$|_gate$|^ladder$/.test(pe.id) || (vao(meio) && (vao(pe) || (pe.altura <= 1 && vao(alto) && vao(b[0]))));
		return !passa;
	});
}

/** A parede deste lado, de cima para baixo e de dentro para fora. `undefined`: é grossa demais, tem lava ou água encostada, ou não se abre. */
async function parede(ctx: Contexto, p: Pos, [dx, dz]: readonly [number, number], dimensao: string): Promise<{ blocos: Bloco[]; fora: Pos } | undefined> {
	const passo = (n: number, y: number) => mais(p, dx * n, y, dz * n);
	const b = await ctx.corpo.blocos(Array.from({ length: PAREDE + 1 }, (_, i) => [1, 0, -1].map((y) => passo(i + 1, y))).flat(), true);
	const donos = protegidas(ctx, dimensao).filter((c) => c.dono), blocos: Bloco[] = [];
	for (let i = 0; i <= PAREDE; i++) {
		const [cima, baixo, chao] = b.slice(3 * i, 3 * i + 3) as [Bloco, Bloco, Bloco];
		if (![cima, baixo, chao].every((x) => x?.carregado) || !temBloco(chao)) return undefined;
		const fechados = [cima, baixo].filter((x) => !vao(x));
		if (fechados.length === 0) return blocos.length > 0 ? { blocos, fora: passo(i + 1, 0) } : undefined;
		if (fechados.some((x) => x.dureza < 0 || x.altura === 0 || x.soltaItem === false || NAO_ABRIR.test(x.id) || donos.some((c) => dentroDe(c, x)))) return undefined;
		blocos.push(...fechados);
	}
	return undefined;
}

/** Anda em linha reta até o meio desta célula, sem o navegador: numa obra ele dá a volta por onde não há. */
async function andarReto(ctx: Contexto, celula: Pos): Promise<boolean> {
	const { corpo } = ctx, meio = centro(celula), perto = async () => noPlano(await corpo.estado(), meio) < 0.35;
	await corpo.olhar({ ...meio, y: celula.y + 1.6 });
	await corpo.teclas({ frente: true });
	try {
		return await esperarAte(ctx, 1_500, perto);
	} finally {
		await corpo.teclas({});
	}
}

/**
 * Num poço, ou numa sala sem porta em que ele só cabe de pé: abre a parede do lado do destino, com dois de altura, sai por ali e a repõe.
 * O navegador não faz isso perto de uma obra, e sem isto ele morria para recomeçar.
 */
export async function sairDoPoco(ctx: Contexto, destino?: Pos): Promise<boolean> {
	const { corpo } = ctx, e = await corpo.estado(), p = pes(e);
	if (!e.noChao || e.naAgua || !(await noPoco(ctx, p))) return false;
	const rumo = (l: readonly [number, number]) => (destino ? noPlano(centro(mais(p, l[0], 0, l[1])), destino) : 0);
	const abertura = async () => {
		const saidas = [];
		for (const l of LADOS) { const s = await parede(ctx, p, l, e.dimensao); if (s) saidas.push({ ...s, l }); }
		// Uma parede fina do outro lado vale mais que três blocos na direção certa.
		return saidas.sort((a, b) => a.blocos.length + rumo(a.l) - b.blocos.length - rumo(b.l));
	};
	let saidas = await abertura();
	// Sem picareta a pedra não volta para a mão, e a parede ficaria aberta.
	if (saidas.length === 0 && await refazerPicareta(ctx)) saidas = await abertura();
	for (const { blocos, fora } of saidas) {
		if ((await corpo.blocos(blocos.flatMap(vizinhos))).some((b) => /^(?:lava|water|flowing_\w+)$/.test(b.id))) continue;
		ctx.registrar(`fechado pelos quatro lados em ${texto(p)}: abro a parede para sair por ${texto(fora)}, e a reponho`);
		await centralizar(ctx, p);
		const abertos: Bloco[] = [];
		let passou = true;
		for (const b of blocos) {
			// O de baixo se abre de dentro da célula anterior: numa parede grossa ele avança conforme abre.
			const antes = mais(b, Math.sign(p.x - b.x), p.y - b.y, Math.sign(p.z - b.z));
			if (b.y > p.y && noPlano(antes, p) > 0.5) passou &&= await andarReto(ctx, antes);
			passou &&= await quebrar(ctx, b);
			if (!passou) break;
			abertos.push(b);
		}
		if (passou) {
			for (let n = 1, c = p; passou && (c.x !== fora.x || c.z !== fora.z); n++) {
				c = mais(p, Math.sign(fora.x - p.x) * n, 0, Math.sign(fora.z - p.z) * n);
				passou = await andarReto(ctx, c);
			}
			await ctx.respirar(150);
		}
		const agora = pes(await corpo.estado()), saiu = agora.x === fora.x && agora.z === fora.z;
		// Só ao sair: por dentro, repor o fecharia outra vez.
		if (saiu) await repor(ctx, abertos, fora, e.dimensao);
		// Abriu e não passou: daqui o que há em volta já é outro, e quem chamou tenta de novo.
		if (saiu || abertos.length > 0) return true;
	}
	return false;
}

/** Fecha a parede por fora, do fundo para a frente. No mato, longe de qualquer obra, o buraco fica. */
async function repor(ctx: Contexto, abertos: readonly Bloco[], fora: Pos, dimensao: string): Promise<void> {
	const obras = protegidas(ctx, dimensao);
	for (const b of [...abertos].sort((a, c) => noPlano(c, fora) - noPlano(a, fora) || a.y - c.y)) {
		if (!obras.some((c) => dentroDe(c, b, 1))) continue;
		const itens = await tenho(ctx), ha = (i: string) => (itens.get(i) ?? 0) > 0;
		const item = ha(b.id) ? b.id : b.id === "stone" && ha("cobblestone") ? "cobblestone" : BLOCOS_COMUNS.find(ha);
		if (!item || !(await colocar(ctx, b, item, item === b.id ? b.estado : item))) ctx.registrar(`a parede ficou aberta em ${texto(b)}`);
	}
}
