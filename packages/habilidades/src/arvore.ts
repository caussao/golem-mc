import type { Pos } from "@golem/corpo";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, olhos, pes, texto } from "./contexto.ts";
import { segurar, BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, quebrar, temBloco } from "./minerar.ts";
import { aguardarTrajeto, centralizar, irPara } from "./mover.ts";

const TERRA = /dirt|grass_block|podzol|mud$|moss_block|mycelium|nylium/;
/** Do chão, ao lado do pé, a mão alcança até o sexto tronco. */
export const ALCANCA_DO_CHAO = 5;
/** Quantos blocos ele empilha, no máximo, para colher uma árvore. */
const MAIOR_PILHA = 12;

/** O tronco do pé: o mais baixo, plantado na terra e com mais troncos bem em cima dele. */
export async function peDaArvore(ctx: Pick<Contexto, "corpo">, troncos: readonly Pos[]): Promise<Pos | undefined> {
	const emCima = (b: Pos) => troncos.filter((t) => t.x === b.x && t.z === b.z).length;
	const baixo = Math.min(...troncos.map((t) => t.y));
	const pes = troncos.filter((t) => t.y <= baixo + 1);
	const chao = await ctx.corpo.blocos(pes.map((t) => mais(t, 0, -1, 0)));
	return pes.filter((_, i) => TERRA.test(chao[i]!.id)).sort((a, b) => emCima(b) - emCima(a))[0];
}

/** Pula e põe um bloco sob os pés. O navegador só sabe empilhar terra e pedra; aqui serve qualquer um. */
async function subirUm(ctx: Contexto, item: string): Promise<boolean> {
	const { corpo } = ctx;
	const p = pes(await corpo.estado());
	const teto = mais(p, 0, 2, 0);
	if ((await corpo.blocos([teto]))[0]!.altura > 0 && !(await quebrar(ctx, teto))) return false;
	await centralizar(ctx, p);
	await segurar(ctx, item);
	const estado = /_(log|stem)$/.test(item) ? `${item}[axis=y]` : item;
	let posto = false;
	// Segura o pulo: se o tempo de um não der, o próximo serve.
	await corpo.teclas({ pular: true });
	try {
		await esperarAte(ctx, 4_000, async () => {
			if ((await corpo.estado()).y < p.y + 1) return false;
			return posto = (await corpo.colocar(p, estado)).aceito;
		});
	} finally {
		await corpo.teclas({});
	}
	if (!posto) return false;
	return esperarAte(ctx, 1_500, async () => {
		const e = await corpo.estado();
		return e.noChao && pes(e).y === p.y + 1;
	});
}

/** Cava o bloco sob os pés e cai um. */
async function descerUm(ctx: Contexto): Promise<boolean> {
	const p = pes(await ctx.corpo.estado());
	if (!(await quebrar(ctx, mais(p, 0, -1, 0)))) return false;
	return esperarAte(ctx, 1_500, async () => {
		const e = await ctx.corpo.estado();
		return e.noChao && pes(e).y < p.y;
	});
}

/**
 * Colhe uma árvore que não se alcança do chão. O tronco do pé fica como base; ele sobe empilhando em cima dela, com
 * terra ou com os próprios troncos, só desce depois de quebrar tudo o que alcança, e leva a pilha e a base na volta.
 * Sem `base`, sobe do chão de onde está. Quem fica de fora são os galhos longe demais para o lado.
 */
export async function colherDoAlto(ctx: Contexto, troncos: readonly Pos[], blocos: readonly string[], base?: Pos): Promise<void> {
	const { corpo } = ctx;
	const restam = new Map(troncos.filter((t) => !base || chave(t) !== chave(base)).map((t) => [chave(t), t]));
	const quebrarAoAlcance = async () => {
		for (;;) {
			const e = await corpo.estado();
			const perto = [...restam.values()].filter((t) => distancia(olhos(e), centro(t)) <= ALCANCE).sort((a, b) => a.y - b.y || noPlano(a, e) - noPlano(b, e));
			if (perto.length === 0) return;
			const [b] = await corpo.blocos([perto[0]!]);
			if (b && blocos.includes(b.id)) await quebrar(ctx, b);
			restam.delete(chave(perto[0]!));
		}
	};
	if (base) {
		await irPara(ctx, { ...centro(base), y: base.y }, { alcance: 1.6, prazo: 150 });
		await quebrarAoAlcance();
		// O que caiu até aqui pode ser a pilha.
		await apanhar(ctx, undefined, 4);
		const emCima = mais(base, 0, 1, 0);
		if (await corpo.ir({ ...centro(emCima), y: emCima.y }, { alcance: 0.6, cavar: false, empilhar: false, segundos: 12 })) await aguardarTrajeto(ctx, 12);
		const p = pes(await corpo.estado());
		if (chave(p) !== chave(emCima)) throw new Falha(`não consegui subir no pé da árvore em ${texto(base)}: estou em ${texto(p)}`);
	}
	const coluna = pes(await corpo.estado());
	/** O que ficou em cima das folhas cai quando a folha sai de baixo, e é apanhado lá no chão. */
	const derrubar = async () => {
		for (let i = 0; i < 12; i++) {
			const e = await corpo.estado();
			const altos = (await corpo.entidades(5, ["item"])).filter((x) => x.y > coluna.y + 1).map((x) => ({ x: Math.floor(x.x), y: Math.floor(x.y - 0.2), z: Math.floor(x.z) }));
			const folha = (await corpo.blocos(altos)).find((b) => b.id.endsWith("_leaves") && distancia(olhos(e), centro(b)) <= ALCANCE);
			if (!folha || !(await quebrar(ctx, folha))) return;
			await ctx.respirar(300);
		}
	};
	const naColuna = async () => {
		const p = pes(await corpo.estado());
		return p.x === coluna.x && p.z === coluna.z && p.y >= coluna.y ? p : undefined;
	};
	let subiu = 0;
	try {
		for (;;) {
			await quebrarAoAlcance();
			const e = await corpo.estado();
			const acima = [...restam.values()].some((t) => t.y + 0.5 > olhos(e).y && noPlano(centro(t), centro(coluna)) <= ALCANCE);
			if (!acima || subiu >= MAIOR_PILHA || !(await naColuna())) break;
			const tem = await tenho(ctx);
			const item = [...BLOCOS_COMUNS, ...blocos].find((i) => (tem.get(i) ?? 0) > 0);
			if (!item) {
				ctx.registrar("faltou bloco para subir mais na árvore");
				break;
			}
			if (!(await subirUm(ctx, item))) {
				ctx.registrar(`não consegui subir mais na árvore, em ${texto(await corpo.estado())}`);
				break;
			}
			subiu++;
		}
	} finally {
		// Descer cavando a pilha: pular dela perderia os blocos e, do alto, machuca.
		for (let p = await naColuna(); p && p.y > coluna.y; p = await naColuna()) {
			await derrubar();
			if (!(await descerUm(ctx))) break;
		}
	}
	if (base && temBloco((await corpo.blocos([base]))[0])) await quebrar(ctx, base);
	for (const b of blocos) await apanhar(ctx, b, 7);
}
