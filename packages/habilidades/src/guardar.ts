import { estadoDaMetade, metadePrincipal, outraMetade, type Rumo } from "@golem/construcao";
import type { Janela, Pilha, Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
import { EH_BAU, ESPACOS_DO_BAU, metadeLembrada, pilhasPorTipo, type TipoDeBau } from "./baus.ts";
import { centro, chave, type Contexto, contar, esperarAte, Falha, mais, texto } from "./contexto.ts";
import { comReserva, reservaDoBau } from "./equipe.ts";
import { carrego } from "./estoque.ts";
import { colocar, espacoNaJanela, marcarMeu } from "./fabricar.ts";
import { maxPilha, tenho } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { Redondeza } from "./movel.ts";
import { comPromessa } from "./promessas.ts";
import { DE_ALGUEM, irPara } from "./mover.ts";

/** Baús que ele pode usar: só os que ele mesmo colocou. Os dos outros exigem autorização. */
export function meusBaus(ctx: Contexto, dimensao: string): Lugar[] {
	const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
	const baus = ctx.memoria.todos("bau", dimensao).filter((l) => !l.esgotado && meus.has(chave(l)));
	const metades = new Set(baus.flatMap((l) => { const o = metadeLembrada(l); return o ? [chave(o)] : []; }));
	return metades.size === 0 ? baus : baus.filter((l) => !metades.has(chave(l)));
}

/** O baú deste lugar e, se ele é duplo, a outra metade. Do duplo, `onde` é sempre a mesma metade, tanto faz por qual se perguntou. */
export async function bauEm(ctx: Pick<Contexto, "corpo">, { x, y, z }: Pos): Promise<{ onde: Pos; outra?: Pos }> {
	const p = { x, y, z }, [b] = await ctx.corpo.blocos([p]);
	const outra = b?.carregado ? outraMetade(p, b.estado) : undefined;
	if (!outra) return { onde: p };
	const onde = metadePrincipal(p, outra);
	return { onde, outra: chave(onde) === chave(p) ? outra : p };
}

/** O baú saiu dali. Fica anotado, sem nada dentro, para a notícia chegar aos outros: apagado, cada um só descobriria indo lá. */
export function sumiuBau(ctx: Contexto, dimensao: string, onde: Pos): void {
	const { memoria } = ctx;
	for (const l of memoria.todos("bau", dimensao).filter((x) => chave(x) === chave(onde))) {
		memoria.esquecer(l.id);
		memoria.lembrar({ tipo: "bau", chave: l.chave, dimensao, x: l.x, y: l.y, z: l.z, dados: { itens: {} } });
	}
	for (const l of memoria.todos("bau", dimensao)) if (chave(l) === chave(onde)) memoria.esgotar(l.id);
	marcarMeu(ctx, onde, false);
}

/** Até esta altura se procura o teto. */
const TETO = 8;
/** Destes lugares, quais não têm teto: copa de árvore não é teto, e baú em cima de baú também não. `undefined`: longe demais para ver. */
export async function aoRelento(ctx: Pick<Contexto, "corpo">, lugares: readonly Pos[]): Promise<(boolean | undefined)[]> {
	const r: (boolean | undefined)[] = [];
	for (let i = 0; i < lugares.length; i += 60) {
		const vez = lugares.slice(i, i + 60);
		const blocos = await ctx.corpo.blocos(vez.flatMap((p) => Array.from({ length: TETO }, (_, h) => mais(p, 0, h + 1, 0))));
		r.push(...vez.map((_, n) => {
			const acima = blocos.slice(n * TETO, n * TETO + TETO);
			return acima.every((b) => b.carregado) ? !acima.some((b) => !b.ar && b.altura > 0.2 && !/_(?:leaves|log|stem)$/.test(b.id) && !EH_BAU.test(b.id)) : undefined;
		}));
	}
	return r;
}

export const itensDoBau = (l: Lugar) => new Map(Object.entries((l.dados.itens ?? {}) as Record<string, number>));

/** Vai até o baú, abre, faz o que for pedido e anota o conteúdo real na memória. */
async function noBau<T>(ctx: Contexto, onde: Pos, fazer: (dele: { tipo?: TipoDeBau }) => Promise<T>): Promise<T> {
	await irPara(ctx, centro(onde), { alcance: 2.4 });
	const { dimensao } = await ctx.corpo.estado(), bau = await bauEm(ctx, await oQueSobrou(ctx, dimensao, onde));
	if (bau.outra) juntarNaMemoria(ctx, dimensao, bau.onde, bau.outra);
	return comReserva(ctx, reservaDoBau(dimensao, bau.onde), "o baú", () => mexerNoBau(ctx, bau, fazer));
}

/** Quebraram a metade principal do duplo: o que ficou é um baú simples, na outra. */
async function oQueSobrou(ctx: Contexto, dimensao: string, onde: Pos): Promise<Pos> {
	const l = ctx.memoria.todos("bau", dimensao).find((x) => !x.esgotado && chave(x) === chave(onde)), outra = l && metadeLembrada(l);
	if (!outra) return onde;
	const [aqui, la] = await ctx.corpo.blocos([onde, outra]);
	if (!aqui?.carregado || EH_BAU.test(aqui.id) || !la || !EH_BAU.test(la.id)) return onde;
	const meu = (ctx.memoria.guardado<string[]>("meus") ?? []).includes(chave(onde));
	sumiuBau(ctx, dimensao, onde);
	if (meu) marcarMeu(ctx, outra, true);
	return outra;
}

/** Um baú posto ao lado fez dos dois um só: o que se sabia pela outra metade passa para a principal, e a outra deixa de existir para a equipe. */
export function juntarNaMemoria(ctx: Contexto, dimensao: string, onde: Pos, outra: Pos): void {
	const baus = ctx.memoria.todos("bau", dimensao).filter((l) => !l.esgotado);
	const [daqui, dali] = [onde, outra].map((p) => baus.find((l) => chave(l) === chave(p)));
	const meu = (ctx.memoria.guardado<string[]>("meus") ?? []).includes(chave(outra));
	if (dali && !daqui) ctx.memoria.lembrar({ tipo: "bau", chave: dali.chave, dimensao, ...onde, dados: dali.dados });
	if (dali && meu) sumiuBau(ctx, dimensao, outra);
	else if (dali) ctx.memoria.esquecer(dali.id);
	if (meu) {
		marcarMeu(ctx, outra, false);
		marcarMeu(ctx, onde, true);
	}
}

/** Tira o bloco que ele mesmo pôs em cima de um baú dele, ao fechar a base ou um abrigo: tampado, o baú não abre. No duplo, nem por um lado só. */
async function destampar(ctx: Contexto, bau: Pos, outra?: Pos): Promise<void> {
	if (!(ctx.memoria.guardado<string[]>("meus") ?? []).includes(chave(bau))) return;
	for (const b of await ctx.corpo.blocos([bau, ...(outra ? [outra] : [])].map((p) => mais(p, 0, 1, 0)))) {
		if (!temBloco(b) || DE_ALGUEM.test(b.id)) continue;
		if (await quebrar(ctx, b)) ctx.registrar(`tirei ${b.id} de cima do baú em ${texto(bau)}`);
	}
}

/** Já saiu da memória: quem tentar de novo vai a outro. */
export const BAU_SUMIU = "o baú não está mais lá";
async function mexerNoBau<T>(ctx: Contexto, { onde, outra }: { onde: Pos; outra?: Pos }, fazer: (dele: { tipo?: TipoDeBau }) => Promise<T>): Promise<T> {
	const [b] = await ctx.corpo.blocos([onde]);
	const dimensao = (await ctx.corpo.estado()).dimensao;
	const lembrado = ctx.memoria.todos("bau", dimensao).find((l) => chave(l) === chave(onde));
	if (!b || !EH_BAU.test(b.id)) {
		sumiuBau(ctx, dimensao, onde);
		throw new Falha(BAU_SUMIU);
	}
	let abriu = false;
	// Um golpe, a fome ou outro reflexo fecha a janela no meio: a segunda vez costuma dar certo.
	for (let vez = 0; vez < 3 && !abriu; vez++) {
		if (vez > 0) {
			await ctx.respirar(400);
			await destampar(ctx, onde, outra);
			await irPara(ctx, centro(onde), { alcance: 2.4, prazo: 20 });
		}
		await ctx.corpo.fechar();
		await ctx.corpo.olhar(centro(onde));
		await ctx.corpo.abrir(onde);
		abriu = await esperarAte(ctx, 2500, async () => (await ctx.corpo.janela()).aberta);
	}
	if (!abriu) {
		const acima = (await ctx.corpo.blocos([onde, ...(outra ? [outra] : [])].map((p) => mais(p, 0, 1, 0)))).filter((x) => !x.ar);
		const tampa = acima.find((x) => !EH_BAU.test(x.id)) ?? acima[0];
		throw new Falha(`o baú não abriu${tampa ? `: há ${tampa.id} em cima dele` : ""}`);
	}
	await ctx.respirar(150);
	// O de cada um, na memória: quem fez pode mudar.
	const dele: { tipo?: TipoDeBau } = { ...(lembrado?.dados.tipo ? { tipo: lembrado.dados.tipo as TipoDeBau } : {}) };
	try {
		return await fazer(dele);
	} finally {
		// Uma ordem de parar cai aqui no meio: sem `finally`, o que ele já mexeu ficaria por anotar.
		await ctx.respirar(150).finally(() => anotar(ctx, { ...onde, dimensao, id: b.id }, lembrado, dele.tipo, outra));
	}
}

/** Lê o que ficou no baú aberto, guarda na memória e fecha. Janela que um golpe fechou não diz nada: vale o que se sabia. */
async function anotar(ctx: Contexto, bau: Pos & { dimensao: string; id: string }, lembrado: Lugar | undefined, tipo: TipoDeBau | undefined, outra: Pos | undefined): Promise<void> {
	const j = await ctx.corpo.janela();
	if (!j.aberta) return;
	const itens: Record<string, number> = {};
	for (const s of j.itens) itens[s.item] = (itens[s.item] ?? 0) + s.quantidade;
	const [relento] = await aoRelento(ctx, [bau]);
	// Apaga antes: a memória junta os dados novos com os antigos, e item retirado precisa sumir.
	if (lembrado) ctx.memoria.esquecer(lembrado.id);
	const { x, y, z } = bau;
	ctx.memoria.lembrar({ tipo: "bau", chave: bau.id, dimensao: bau.dimensao, x, y, z, dados: { itens, livres: j.tamanho - j.itens.length, emOrdem: emOrdem(j.itens), ...(relento === undefined ? {} : { relento }), ...(tipo ? { tipo } : {}), ...(outra ? { outra } : {}) } });
	await ctx.corpo.fechar();
}

type Conteudo = Janela["itens"];
const quebradas = (itens: Conteudo, item: string) => itens.filter((s) => s.item === item && s.quantidade < maxPilha(item)).sort((a, b) => a.quantidade - b.quantidade);
/** As pilhas do mesmo item estão juntas, sem vão no começo e sem duas pela metade. */
function emOrdem(itens: Conteudo): boolean {
	const fila = [...itens].sort((a, b) => a.espaco - b.espaco);
	const trocas = fila.filter((s, i) => i > 0 && s.item !== fila[i - 1]!.item).length + (fila.length > 0 ? 1 : 0);
	return fila.every((s, i) => s.espaco === i) && trocas === new Set(fila.map((s) => s.item)).size && fila.every((s) => quebradas(itens, s.item).length < 2);
}

/** Com o baú aberto: junta as pilhas pela metade e põe as iguais lado a lado, em ordem de nome. */
async function porEmOrdem(ctx: Contexto): Promise<void> {
	const c = ctx.corpo;
	let j = await c.janela();
	if (!j.aberta || emOrdem(j.itens)) return;
	for (const item of new Set(j.itens.map((s) => s.item))) {
		for (let vez = 0, q = quebradas(j.itens, item); q.length > 1 && vez < 12; vez++, q = quebradas(j.itens, item)) {
			// O que não coube na maior volta para onde estava.
			for (const espaco of [q[0]!.espaco, q.at(-1)!.espaco, q[0]!.espaco]) await c.clicar(espaco, "pegar");
			j = await c.janela();
			// Duas poções iguais no nome não se juntam.
			if (quebradas(j.itens, item).length >= q.length) break;
		}
	}
	const tem: (string | undefined)[] = Array.from({ length: j.tamanho }, () => undefined);
	for (const s of j.itens) tem[s.espaco] = s.item;
	const quero = tem.filter((i) => i !== undefined).sort();
	for (let de = 0; de < tem.length; de++) {
		if (tem[de] === undefined || tem[de] === quero[de]) continue;
		// Cada clique solta a pilha no lugar dela e pega a que estava lá. Sem respirar no meio: parar aqui a deixaria na mão.
		await c.clicar(de, "pegar");
		let naMao = tem[de];
		tem[de] = undefined;
		while (naMao !== undefined) {
			const para = quero.findIndex((i, k) => i === naMao && tem[k] !== naMao);
			await c.clicar(para, "pegar");
			[naMao, tem[para]] = [tem[para], naMao];
		}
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
		/** Quanto ainda cabe numa pilha já começada do outro lado. */
		const vaga = (s: { quantidade: number }) => maxPilha(item) - s.quantidade;
		const comecada = para.filter((s) => s.item === item && vaga(s) > 0).sort((a, b) => vaga(b) - vaga(a))[0];
		if (!origem) break;
		if (livre === undefined && !comecada) {
			const troco = direcao === "tirar" ? pilhaDeTroca(ctx, pilhas, item) : undefined;
			if (!troco) break;
			for (const espaco of [origem.espaco, espacoNaJanela(j, troco.espaco), origem.espaco]) await c.clicar(espaco, "pegar");
			falta -= origem.quantidade;
			ctx.registrar(`mochila cheia: troquei ${troco.quantidade} ${troco.item} por ${origem.quantidade} ${item} no baú`);
		} else if (origem.quantidade <= falta) {
			await c.clicar(origem.espaco, "mover");
			// Sem espaço vazio do outro lado, só entra o que as pilhas começadas comportam.
			const passou = livre !== undefined ? origem.quantidade : Math.min(origem.quantidade, para.reduce((s, x) => s + (x.item === item ? vaga(x) : 0), 0));
			falta -= passou;
		} else {
			// Numa pilha começada, se couber tudo: assim não sobram duas pela metade.
			const naComecada = comecada && (livre === undefined || vaga(comecada) >= falta);
			const n = naComecada ? Math.min(falta, vaga(comecada)) : falta;
			await c.clicar(origem.espaco, "pegar");
			for (let i = 0; i < n; i++) await c.clicar(naComecada ? comecada.espaco : livre!, "pegar", 1);
			await c.clicar(origem.espaco, "pegar");
			falta -= n;
		}
		await ctx.respirar(80);
	}
	return quantidade - falta;
}

/** Graveto e tábua entram em quase tudo: por dois gravetos ele já voltou ao mesmo baú quatro vezes, a meio minuto cada. */
const MIUDEZA = /^stick$|_planks$/;
const PUNHADO = 8;
/** Alguém levou antes. O baú já está anotado como está: basta refazer a conta. */
export class BauComMenos extends Falha {}
/** `punhado`: já que veio até aqui, traz uns a mais do que sempre volta a faltar. */
export async function tirarDoBau(ctx: Contexto, onde: Pos, item: string, quantidade: number, punhado = false): Promise<void> {
	const veio = await comPromessa(ctx, onde, item, quantidade, () => noBau(ctx, onde, async () => {
		const n = await passar(ctx, "tirar", item, quantidade);
		// Só depois do que ele pediu, e sem trocar nada da mochila por isso.
		if (punhado && MIUDEZA.test(item) && n >= quantidade && quantidade < PUNHADO && (await ctx.corpo.inventario()).length < 34) await passar(ctx, "tirar", item, PUNHADO - quantidade);
		return n;
	}));
	if (veio < quantidade && (await ctx.corpo.inventario()).length >= 36) throw new Falha(`a mochila está cheia: não coube ${quantidade - veio} ${item}`);
	if (veio < quantidade) throw new BauComMenos(`o baú só tinha ${veio} de ${quantidade} ${item}`);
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

/**
 * Deixa isto num baú da equipe que guarda este tipo, e arruma as pilhas dele. `false`: aberto, ele mostrou que é de outro tipo, e nada
 * foi posto. `aqui`: não há lugar melhor, vai assim mesmo.
 */
export async function deixarNoBau(ctx: Contexto, onde: Pos, tipo: TipoDeBau, levar: ReadonlyMap<string, number>, aqui: boolean): Promise<boolean> {
	marcarMeu(ctx, onde, true);
	return noBau(ctx, onde, async (dele) => {
		const ha = new Map<string, number>();
		for (const s of (await ctx.corpo.janela()).itens) ha.set(s.item, (ha.get(s.item) ?? 0) + s.quantidade);
		// Outro Golem pode ter posto algo aqui há um segundo: o que está dentro vale mais que a memória.
		dele.tipo ??= pilhasPorTipo(ha)[0]?.[0] ?? tipo;
		if (dele.tipo !== tipo && !aqui) return false;
		for (const [item, n] of levar) await passar(ctx, "guardar", item, n);
		await porEmOrdem(ctx);
		return true;
	});
}

/** Tira estes itens de um baú da equipe, junto, e deixa as pilhas que ficam em ordem. Vazio, só abre, vê e arruma. `mudanca`: esvaziado, ou só com camas, ele não guarda mais tipo nenhum. */
export async function tirarParaArrumar(ctx: Contexto, onde: Pos, tirar: ReadonlyMap<string, number>, tipo?: TipoDeBau, mudanca = false): Promise<void> {
	marcarMeu(ctx, onde, true);
	await noBau(ctx, onde, async (dele) => {
		if (tipo) dele.tipo = tipo;
		for (const [item, n] of tirar) await passar(ctx, "tirar", item, n);
		await porEmOrdem(ctx);
		const j = await ctx.corpo.janela();
		if (mudanca && j.aberta && j.itens.every((s) => s.item.endsWith("_bed"))) delete dele.tipo;
	});
}

/**
 * Põe um baú novo e o registra como dele. `frente`: para onde ele abre, quando ali cabe um duplo; `par`: o que já está ao lado,
 * a que este se junta. Devolve onde fica o baú: do duplo, a metade principal.
 */
export async function porBau(ctx: Contexto, onde: Pos, tipo?: TipoDeBau, { frente, par }: { frente?: Rumo; par?: Pos } = {}): Promise<Pos> {
	// Com `frente`, o lugar vem do projeto, que já conferiu a passagem: aqui só a porta, que alguém pode ter posto depois.
	const volta = await Redondeza.ver(ctx, onde);
	if (frente ? volta.naPorta([onde]) : !volta.serve([onde])) throw new Falha(`um baú em ${texto(onde)} tamparia a porta ou fecharia a passagem`);
	const estado = !frente ? "chest" : par ? estadoDaMetade(onde, par, frente) : `chest[facing=${frente}]`;
	// Virado para outro lado ele ainda guarda coisas, só não cresce. A metade que não se juntasse seria um baú perdido.
	if (!(await colocar(ctx, onde, "chest", estado)) && (!frente || par || !(await colocar(ctx, onde, "chest")))) throw new Falha("não consegui pôr o baú");
	const { dimensao } = await ctx.corpo.estado(), bau = await bauEm(ctx, onde);
	marcarMeu(ctx, bau.onde, true);
	if (bau.outra) {
		juntarNaMemoria(ctx, dimensao, bau.onde, bau.outra);
		const dados = ctx.memoria.todos("bau", dimensao).find((l) => !l.esgotado && chave(l) === chave(bau.onde))?.dados ?? {};
		const livres = typeof dados.livres === "number" ? { livres: dados.livres + ESPACOS_DO_BAU } : {};
		ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao, ...bau.onde, dados: { itens: {}, ...dados, ...livres, ...(tipo ? { tipo } : {}), outra: bau.outra } });
	} else ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao, ...bau.onde, dados: { itens: {}, ...(tipo ? { livres: ESPACOS_DO_BAU, emOrdem: true, tipo } : {}) } });
	return bau.onde;
}
