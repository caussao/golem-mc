import type { Pilha, Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
import { centro, chave, type Contexto, contar, esperarAte, Falha, mais, texto } from "./contexto.ts";
import { comReserva, reservaDoBau } from "./equipe.ts";
import { carrego } from "./estoque.ts";
import { colocar, espacoNaJanela, marcarMeu } from "./fabricar.ts";
import { tenho } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { DE_ALGUEM, irPara } from "./mover.ts";

/** Baús que ele pode usar: só os que ele mesmo colocou. Os dos outros exigem autorização. */
export function meusBaus(ctx: Contexto, dimensao: string): Lugar[] {
	const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
	return ctx.memoria.todos("bau", dimensao).filter((l) => meus.has(chave(l)));
}

export const itensDoBau = (l: Lugar) => new Map(Object.entries((l.dados.itens ?? {}) as Record<string, number>));

/** Vai até o baú, abre, faz o que for pedido e anota o conteúdo real na memória. */
async function noBau<T>(ctx: Contexto, onde: Pos, fazer: () => Promise<T>): Promise<T> {
	await irPara(ctx, centro(onde), { alcance: 2.4 });
	return comReserva(ctx, reservaDoBau((await ctx.corpo.estado()).dimensao, onde), "o baú", () => mexerNoBau(ctx, onde, fazer));
}

/** Tira o bloco que ele mesmo pôs em cima de um baú dele, ao fechar a base ou um abrigo: tampado, o baú não abre. */
async function destampar(ctx: Contexto, bau: Pos): Promise<void> {
	const [b] = await ctx.corpo.blocos([mais(bau, 0, 1, 0)]);
	if (!temBloco(b) || DE_ALGUEM.test(b!.id) || !(ctx.memoria.guardado<string[]>("meus") ?? []).includes(chave(bau))) return;
	if (await quebrar(ctx, b!)) ctx.registrar(`tirei ${b!.id} de cima do baú em ${texto(bau)}`);
}

async function mexerNoBau<T>(ctx: Contexto, onde: Pos, fazer: () => Promise<T>): Promise<T> {
	const [b] = await ctx.corpo.blocos([onde]);
	const dimensao = (await ctx.corpo.estado()).dimensao;
	const lembrado = ctx.memoria.todos("bau", dimensao).find((l) => chave(l) === chave(onde));
	if (!b || !/chest|barrel|shulker/.test(b.id)) {
		if (lembrado) ctx.memoria.esquecer(lembrado.id);
		marcarMeu(ctx, onde, false);
		throw new Falha("o baú não está mais lá");
	}
	let abriu = false;
	// Um golpe, a fome ou outro reflexo fecha a janela no meio: a segunda vez costuma dar certo.
	for (let vez = 0; vez < 3 && !abriu; vez++) {
		if (vez > 0) {
			await ctx.respirar(400);
			await destampar(ctx, onde);
			await irPara(ctx, centro(onde), { alcance: 2.4, prazo: 20 });
		}
		await ctx.corpo.fechar();
		await ctx.corpo.olhar(centro(onde));
		await ctx.corpo.abrir(onde);
		abriu = await esperarAte(ctx, 2500, async () => (await ctx.corpo.janela()).aberta);
	}
	if (!abriu) {
		const [acima] = await ctx.corpo.blocos([{ ...onde, y: onde.y + 1 }]);
		throw new Falha(`o baú não abriu${acima && !acima.ar ? `: há ${acima.id} em cima dele` : ""}`);
	}
	await ctx.respirar(150);
	try {
		return await fazer();
	} finally {
		await ctx.respirar(150);
		const itens: Record<string, number> = {};
		for (const s of (await ctx.corpo.janela()).itens) itens[s.item] = (itens[s.item] ?? 0) + s.quantidade;
		// Apaga antes: a memória junta os dados novos com os antigos, e item retirado precisa sumir.
		if (lembrado) ctx.memoria.esquecer(lembrado.id);
		ctx.memoria.lembrar({ tipo: "bau", chave: b.id, dimensao, x: onde.x, y: onde.y, z: onde.z, dados: { itens } });
		await ctx.corpo.fechar();
	}
}

/** Com a mochila cheia, a pilha que fica no baú no lugar da que ele tira: primeiro o que a obra não usa, depois um monte repetido. */
function pilhaDeTroca(ctx: Contexto, pilhas: readonly Pilha[], item: string): Pilha | undefined {
	const total = contar(pilhas);
	const daObra = (p: Pilha) => ctx.separado?.has(p.item) === true;
	const repetida = (p: Pilha) => pilhas.some((q) => q !== p && q.item === p.item);
	return pilhas.filter((p) => p.item !== item && (daObra(p) ? repetida(p) : total.get(p.item)! - p.quantidade >= carrego(p.item)))
		.sort((a, b) => Number(daObra(a)) - Number(daObra(b)) || a.quantidade - b.quantidade)[0];
}

/**
 * Passa a quantidade exata entre o baú aberto e o inventário, e devolve quanto passou.
 * Pilha inteira vai de uma vez; de uma pilha maior, os itens saem um a um.
 */
async function passar(ctx: Contexto, direcao: "tirar" | "guardar", item: string, quantidade: number): Promise<number> {
	const c = ctx.corpo;
	let falta = quantidade;
	for (let voltas = 0; falta > 0 && voltas < 40; voltas++) {
		const j = await c.janela();
		if (!j.aberta) break;
		const pilhas = await c.inventario();
		const mochila = pilhas.map((p) => ({ espaco: espacoNaJanela(j, p.espaco), item: p.item, quantidade: p.quantidade }));
		const todosDaMochila = Array.from({ length: 36 }, (_, i) => j.tamanho + i);
		const todosDoBau = Array.from({ length: j.tamanho }, (_, i) => i);
		const [de, para, lugares] = direcao === "tirar" ? [j.itens, mochila, todosDaMochila] : [mochila, j.itens, todosDoBau];
		const origem = de.filter((s) => s.item === item).sort((a, b) => a.quantidade - b.quantidade)[0];
		const livre = lugares.find((s) => !para.some((x) => x.espaco === s));
		if (!origem) break;
		if (livre === undefined) {
			const troco = direcao === "tirar" ? pilhaDeTroca(ctx, pilhas, item) : undefined;
			if (!troco) break;
			for (const espaco of [origem.espaco, espacoNaJanela(j, troco.espaco), origem.espaco]) await c.clicar(espaco, "pegar");
			falta -= origem.quantidade;
			ctx.registrar(`mochila cheia: troquei ${troco.quantidade} ${troco.item} por ${origem.quantidade} ${item} no baú`);
		} else if (origem.quantidade <= falta) {
			await c.clicar(origem.espaco, "mover");
			falta -= origem.quantidade;
		} else {
			await c.clicar(origem.espaco, "pegar");
			for (let i = 0; i < falta; i++) await c.clicar(livre, "pegar", 1);
			await c.clicar(origem.espaco, "pegar");
			falta = 0;
		}
		await ctx.respirar(80);
	}
	return quantidade - falta;
}

export async function tirarDoBau(ctx: Contexto, onde: Pos, item: string, quantidade: number): Promise<void> {
	const veio = await noBau(ctx, onde, () => passar(ctx, "tirar", item, quantidade));
	if (veio < quantidade && (await ctx.corpo.inventario()).length >= 36) throw new Falha(`a mochila está cheia: não coube ${quantidade - veio} ${item}`);
	if (veio < quantidade) throw new Falha(`o baú só tinha ${veio} de ${quantidade} ${item}`);
}

/** Guarda tudo o que passa do que ele precisa carregar. */
export async function guardarNoBau(ctx: Contexto, onde: Pos, ficar: ReadonlyMap<string, number>, sempre: (item: string) => boolean): Promise<void> {
	await noBau(ctx, onde, async () => {
		for (const [item, n] of await tenho(ctx)) {
			const sobra = n - (ficar.get(item) ?? 0);
			if (sobra <= 0 || sempre(item)) continue;
			await passar(ctx, "guardar", item, sobra);
		}
	});
}

/** Põe um baú novo e o registra como dele. */
export async function porBau(ctx: Contexto, onde: Pos): Promise<void> {
	if (!(await colocar(ctx, onde, "chest"))) throw new Falha("não consegui pôr o baú");
	const { dimensao } = await ctx.corpo.estado();
	marcarMeu(ctx, onde, true);
	ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao, ...onde, dados: { itens: {} } });
}
