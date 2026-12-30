import type { Pos } from "@golem/corpo";
import { centro, chave, type Contexto, contar, esperarAte, Falha, mais, noPlano, pes, texto } from "./contexto.ts";
import { colocar, marcarMeu, RUMOS } from "./fabricar.ts";
import { fornadas, mesmaFornalha } from "./fornadas.ts";
import { porBau } from "./guardar.ts";
import { BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { apanhar, quebrar, temBloco } from "./minerar.ts";
import { cabeMovel } from "./movel.ts";
import { alturaEm, centralizar, DE_ALGUEM, irPara } from "./mover.ts";

/** Sala 3×2×3 cavada em terreno firme. Serve de base até a fase de construção. */
const DENTRO: Pos[] = [];
const CASCA: Pos[] = [];
for (let x = -2; x <= 2; x++) for (let y = -1; y <= 2; y++) for (let z = -2; z <= 2; z++) {
	const dentro = Math.abs(x) <= 1 && Math.abs(z) <= 1 && (y === 0 || y === 1);
	const quina = [Math.abs(x) === 2, Math.abs(z) === 2, y === -1 || y === 2].filter(Boolean).length > 1;
	if (dentro) DENTRO.push({ x, y, z });
	else if (!quina) CASCA.push({ x, y, z });
}
const CAI = /sand|gravel|powder|_ore$/;

/**
 * O que falta tapar. Um baú ou uma laje no lugar da parede também fecha a passagem, mas bloco em cima de baú não
 * o deixa abrir: ali se fecha em volta do vão, por fora.
 */
async function buracos(ctx: Contexto, c: Pos): Promise<Pos[]> {
	const abertas = async (ps: readonly Pos[]) => (await ctx.corpo.blocos(ps)).filter((b) => !temBloco(b) && !(b.carregado && !b.ar && b.altura > 0.4));
	const vaos = await abertas(CASCA.map((d) => mais(c, d.x, d.y, d.z)));
	if (vaos.length === 0) return [];
	const embaixo = await ctx.corpo.blocos(vaos.map((b) => mais(b, 0, -1, 0)));
	const sobreBau = vaos.filter((_, i) => embaixo[i]!.id.endsWith("chest"));
	if (sobreBau.length === 0) return vaos;
	const sala = new Set(DENTRO.map((d) => chave(mais(c, d.x, d.y, d.z))));
	const livres = new Set(sobreBau.map(chave));
	const fora = new Map(sobreBau.flatMap((b) => [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map(([x, y, z]) => mais(b, x!, y!, z!)))
		.map((p) => [chave(p), p] as const).filter(([k]) => !sala.has(k) && !livres.has(k)));
	for (const b of vaos) if (!livres.has(chave(b))) fora.delete(chave(b));
	return [...vaos.filter((b) => !livres.has(chave(b))), ...await abertas([...fora.values()])];
}

export const tocaFechada = async (ctx: Contexto, c: Pos): Promise<boolean> => (await buracos(ctx, c)).length === 0;

async function acharTerreno(ctx: Contexto): Promise<Pos> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	const candidatos: Pos[] = [];
	for (let raio = 0; raio <= 24; raio += 4) {
		for (let i = 0; i < Math.max(1, raio * 2); i += 2) {
			const a = (i / Math.max(1, raio * 2)) * Math.PI * 2;
			const x = Math.round(p.x + Math.cos(a) * raio);
			const z = Math.round(p.z + Math.sin(a) * raio);
			const chao = Math.min(alturaEm(e.dimensao, { x, z }) ?? p.y, p.y + 6);
			for (const fundo of [5, 8]) candidatos.push({ x, y: chao - fundo, z });
		}
	}
	for (const c of candidatos) {
		const blocos = await ctx.corpo.blocos([...DENTRO, ...CASCA].map((d) => mais(c, d.x, d.y, d.z)));
		if (blocos.every((b) => temBloco(b) && b.dureza >= 0 && b.dureza < 5 && !CAI.test(b.id) && !DE_ALGUEM.test(b.id))) return c;
		await ctx.respirar(5);
	}
	throw new Falha("nenhum terreno firme por perto para a base");
}

/** Cava, fecha e mobilia a base. Precisa de picareta e de um baú, bancada e fornalha no inventário. */
export async function fazerToca(ctx: Contexto): Promise<Pos> {
	const salvo = ctx.memoria.guardado<Pos>("toca-em-obra");
	const c = salvo && noPlano(salvo, await ctx.corpo.estado()) < 64 ? salvo : await acharTerreno(ctx);
	ctx.memoria.guardar("toca-em-obra", c);
	ctx.registrar(`cavando a base em ${texto(c)}`);
	try {
		await irPara(ctx, { ...centro(c), y: c.y }, { alcance: 0.6, prazo: 120 });
	} catch (x) {
		if (x instanceof Falha) ctx.memoria.guardar("toca-em-obra", null);
		throw x;
	}
	for (const d of [...DENTRO].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || b.y - a.y)) {
		const alvo = mais(c, d.x, d.y, d.z);
		if (await quebrar(ctx, alvo)) continue;
		const [b] = await ctx.corpo.blocos([alvo], true);
		// Da próxima vez ele escolhe outro lugar.
		ctx.memoria.guardar("toca-em-obra", null);
		throw new Falha(`não consegui cavar a base: ${b?.id} em ${texto(alvo)}, e estou em ${texto(await ctx.corpo.estado())}`);
	}
	await apanhar(ctx, undefined, 5);
	await irPara(ctx, { ...centro(c), y: c.y }, { alcance: 0.6, prazo: 30 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	await centralizar(ctx, c);
	await fecharToca(ctx, c);

	const { dimensao } = await ctx.corpo.estado();
	const itens = await tenho(ctx);
	for (const [item, d] of [["crafting_table", [1, 0, 1]], ["furnace", [1, 0, -1]], ["chest", [-1, 0, 1]], ["torch", [0, 0, -1]]] as const) {
		if (!itens.get(item)) continue;
		const onde = mais(c, ...(d as [number, number, number]));
		if (item === "chest") await porBau(ctx, onde);
		else if (await colocar(ctx, onde, item)) {
			marcarMeu(ctx, onde, true);
			// Sem lembrar já, o passo seguinte faria outra bancada e outra fornalha ao lado destas.
			if (item !== "torch") ctx.memoria.lembrar({ tipo: "estacao", chave: item, dimensao, ...onde });
		}
	}
	await porCama(ctx, c);
	ctx.memoria.lembrar({ tipo: "construcao", chave: "toca", dimensao, ...c, dados: { dono: "golem" } });
	ctx.memoria.guardar("base", { ...c, dimensao });
	ctx.memoria.guardar("toca-em-obra", null);
	ctx.registrar(`base pronta em ${texto(c)}`);
	return c;
}

export async function fecharToca(ctx: Contexto, c: Pos): Promise<void> {
	for (let volta = 0; volta < 3; volta++) {
		const abertas = await buracos(ctx, c);
		if (abertas.length === 0) return;
		for (const b of abertas) {
			const itens = contar(await ctx.corpo.inventario());
			const material = BLOCOS_COMUNS.find((m) => (itens.get(m) ?? 0) > 0);
			if (!material) throw new Falha("sem blocos para fechar a base");
			if (ocupo(await ctx.corpo.estado(), b)) await sairDoBuraco(ctx, c, b);
			if (!(await colocar(ctx, b, material))) ctx.registrar(`parede ${chave(b)} não aceitou o bloco`);
		}
		await ctx.respirar(100);
	}
	if (!(await tocaFechada(ctx, c))) throw new Falha("a base ficou com buraco");
}

/** O corpo tem 0,6 de largura e 1,8 de altura: com ele ali, o jogo recusa o bloco. */
const ocupo = (e: Pos, b: Pos) => Math.abs(b.x + 0.5 - e.x) < 0.8 && Math.abs(b.z + 0.5 - e.z) < 0.8 && b.y + 1 > e.y + 0.01 && b.y < e.y + 1.8;

/** Quem entra cavando por baixo cai no buraco que abriu no piso: sobe para outro canto da sala antes de tapá-lo. */
async function sairDoBuraco(ctx: Contexto, c: Pos, buraco: Pos): Promise<void> {
	const piso = DENTRO.filter((d) => d.y === 0).map((d) => mais(c, d.x, 0, d.z)).filter((p) => p.x !== buraco.x || p.z !== buraco.z);
	const blocos = await ctx.corpo.blocos(piso.flatMap((p) => [mais(p, 0, -1, 0), p, mais(p, 0, 1, 0)]));
	const livres = piso.filter((_, i) => temBloco(blocos[3 * i]) && blocos.slice(3 * i + 1, 3 * i + 3).every((b) => b.altura === 0 && b.id !== "torch"));
	for (const p of livres.sort((a, b) => noPlano(a, buraco) - noPlano(b, buraco)).slice(0, 3)) {
		await irPara(ctx, centro(p), { alcance: 0.6, prazo: 15 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		await centralizar(ctx, p);
		if (!ocupo(await ctx.corpo.estado(), buraco)) return;
	}
}

/** Volta para dentro da base e fecha a passagem. */
export async function entrarNaToca(ctx: Contexto, c: Pos): Promise<void> {
	await irPara(ctx, { ...centro(c), y: c.y }, { alcance: 0.6, prazo: 180 });
	await centralizar(ctx, c);
	await fecharToca(ctx, c);
}

export const camaNaMao = (itens: ReadonlyMap<string, number>) => [...itens.keys()].find((i) => i.endsWith("_bed"));

/** Arma a cama no primeiro destes lugares que estiver livre, a céu aberto. É ali que ele passa a renascer. */
export async function colocarCama(ctx: Contexto, lugares: readonly Pos[]): Promise<void> {
	for (const pe of lugares) {
		// Bem no vão ao lado: um passo a mais e o corpo dele ocuparia o lugar da cama.
		await irPara(ctx, centro(mais(pe, 1, 0, 0)), { alcance: 0.6, prazo: 120 + noPlano(await ctx.corpo.estado(), pe) });
		// O corpo não pode invadir a célula da cama: o servidor recusa.
		await centralizar(ctx, mais(pe, 1, 0, 0));
		const cabeceira = mais(pe, 0, 0, -1);
		const vaos = await ctx.corpo.blocos([pe, cabeceira, mais(pe, 0, 1, 0), mais(cabeceira, 0, 1, 0), mais(pe, 1, 0, 0), mais(pe, 1, 1, 0)]);
		const chao = await ctx.corpo.blocos([mais(pe, 0, -1, 0), mais(cabeceira, 0, -1, 0)]);
		// Capim e neve rasa saem na hora de pôr; bloco de verdade ou cama de outro, não.
		if (vaos.some((b) => !b.carregado || temBloco(b) || b.id.endsWith("_bed") || b.id === "water" || b.id === "lava") || !chao.every((b) => temBloco(b)) || !(await cabeMovel(ctx, [pe, cabeceira]))) continue;
		try {
			await porCama(ctx, mais(pe, 1, 0, 0));
			// De noite ele se deita ao marcá-la, e ao levantar ela pode não ter voltado ao lugar.
			if (ctx.memoria.guardado<Pos | null>("cama") == null) throw new Falha("a cama não voltou ao lugar");
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			continue;
		}
		ctx.registrar(`armei a minha cama em ${texto(pe)}: é aqui que eu renasço`);
		return;
	}
	throw new Falha("não achei onde armar a cama na vila");
}

export async function porCama(ctx: Contexto, c: Pos): Promise<void> {
	const dePe = await ctx.corpo.estado();
	const cama = camaNaMao(await tenho(ctx));
	if (!cama) return;
	// Pé ao lado do centro e cabeceira no canto norte: sobra o meio para ficar de pé.
	const pe = mais(c, -1, 0, 0);
	// Uma bancada, uma fornalha apagada ou uma pedra que ficou no lugar dela sai; o baú, não.
	const dimensao = (await ctx.corpo.estado()).dimensao;
	for (const b of await ctx.corpo.blocos([pe, mais(pe, 0, 0, -1)])) {
		const naFornada = fornadas(ctx).some((f) => f.dimensao === dimensao && mesmaFornalha(f.onde, b));
		if (temBloco(b) && !naFornada && !/chest|barrel|shulker|_bed$/.test(b.id)) await quebrar(ctx, b);
	}
	if (!(await colocar(ctx, pe, cama, `${cama}[facing=north]`))) throw new Falha("a cama não coube na base");
	marcarMeu(ctx, pe, true);
	ctx.memoria.guardar("cama", pe);
	// Usar a cama marca onde ele renasce, mesmo de dia, quando o jogo não deixa dormir.
	await ctx.corpo.usarEm(pe);
	// De noite o mesmo clique o deita, e deitado ele não anda nem cava: dois passaram assim a noite inteira.
	if (await esperarAte(ctx, 300, () => deitadoEm(ctx, pe))) await levantar(ctx, pe, dePe);
}

/** Deita a 0,6875 do bloco e assenta em 0,5625. Ao acordar, vai para o chão ao lado. */
export async function deitadoEm(ctx: Contexto, cama: Pos): Promise<boolean> {
	const p = await ctx.corpo.estado();
	return p.y - cama.y > 0.5 && p.y - cama.y < 0.75 && noPlano(p, centro(cama)) < 1.6;
}

/** Um baú encostado na cabeceira o segura na diagonal, em cima do lugar da cama, e ela não volta: ele contorna pela quina livre. */
async function sairDaCama(ctx: Contexto, destino: Pos): Promise<void> {
	const p = pes(await ctx.corpo.estado());
	if (p.x !== destino.x && p.z !== destino.z) {
		const quinas = [{ ...destino, x: p.x }, { ...destino, z: p.z }];
		const b = await ctx.corpo.blocos(quinas.flatMap((q) => [q, mais(q, 0, 1, 0)]));
		const livre = quinas.find((_, i) => b[2 * i]?.altura === 0 && b[2 * i + 1]?.altura === 0);
		if (livre) await centralizar(ctx, livre);
	}
	await centralizar(ctx, destino);
}

/** Ao lado de uma metade ou da outra, com chão e lugar para o corpo. Os mais perto primeiro. */
async function vagosEmVolta(ctx: Contexto, partes: readonly Pos[]): Promise<Pos[]> {
	const e = await ctx.corpo.estado(), lados = partes.flatMap((c) => RUMOS.map(([, x, z]) => mais(c, x, 0, z))).filter((p) => !partes.some((c) => chave(c) === chave(p)));
	const b = await ctx.corpo.blocos(lados.flatMap((p) => [p, mais(p, 0, 1, 0), mais(p, 0, -1, 0)]));
	return lados.filter((_, i) => b[3 * i]!.altura < 0.1 && b[3 * i + 1]!.altura < 0.1 && temBloco(b[3 * i + 2]!)).sort((a, c) => noPlano(centro(a), e) - noPlano(centro(c), e));
}

/** Só o jogo tira alguém da cama, e a tela dela não obedece à ponte: ele a desarma embaixo de si e arma de novo igual. */
export async function levantar(ctx: Contexto, cama: Pos, dePe: Pos): Promise<void> {
	const { corpo } = ctx;
	const [antes] = await corpo.blocos([cama]), id = antes!.id;
	await corpo.quebrar(cama);
	if (!(await esperarAte(ctx, 4000, async () => !(await deitadoEm(ctx, cama)) && (await corpo.inventario()).some((x) => x.item === id)))) {
		const minha = ctx.memoria.guardado<Pos | null>("cama");
		if ((await corpo.blocos([cama]))[0]!.id.endsWith("_bed")) return ctx.registrar("não consegui levantar da cama");
		// Quem espera colado nela apanha o que cai. Lembrada como dele, ele se deitaria na do vizinho, e o chefe não lhe daria outra.
		if (minha && chave(minha) === chave(cama)) ctx.memoria.guardar("cama", null);
		return ctx.registrar("levantei, mas a cama não voltou para a mochila: quem estava ao lado a apanhou");
	}
	await armarDeNovo(ctx, { ...cama, estado: antes!.estado }, dePe);
}

/** No jogo de verdade o estado vem com `minecraft:`, e a mochila conta pelo nome curto: com ele, a cama nunca voltava ao lugar. */
const itemDo = (estado: string) => estado.replace(/\[.*/, "").replace(/^minecraft:/, "");
const LARGADA = "cama-largada";
type CamaLargada = Pos & { estado: string };
/** Uma ordem nova o tirou da cama desarmando-a: ela volta ao lugar antes do serviço seguinte. */
export function largueiACama(ctx: Contexto, cama: Pos, estado: string): void {
	ctx.memoria.guardar(LARGADA, { x: cama.x, y: cama.y, z: cama.z, estado } satisfies CamaLargada);
}
/** Sem isto o chefe o via sem cama e o mandava armar uma no dormitório, com a casa dele sem nenhuma. */
export async function rearmarCama(ctx: Contexto): Promise<void> {
	const cama = ctx.memoria.guardado<CamaLargada | null>(LARGADA);
	if (!cama) return;
	ctx.memoria.guardar(LARGADA, null);
	const e = await ctx.corpo.estado();
	if (noPlano(cama, e) < 6 && Math.abs(cama.y - e.y) < 3 && ((await tenho(ctx)).get(itemDo(cama.estado)) ?? 0) > 0) return armarDeNovo(ctx, cama, e);
	const minha = ctx.memoria.guardado<Pos | null>("cama");
	if (minha && chave(minha) === chave(cama) && !(await ctx.corpo.blocos([cama]))[0]?.id.endsWith("_bed")) ctx.memoria.guardar("cama", null);
}

/**
 * Uma cama e um baú de cada lado, e o teto baixo não deixa subir em cima: dali não se sai, e o `/kill` o devolve ao mesmo lugar.
 * Desarma uma das camas em volta, a dele primeiro, e a leva consigo.
 */
export async function abrirCanto(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx, p = pes(await corpo.estado()), lados = RUMOS.map(([, x, z]) => mais(p, x, 0, z));
	const b = await corpo.blocos([mais(p, 0, 2, 0), ...lados.flatMap((l) => [l, mais(l, 0, 1, 0), mais(l, 0, 2, 0)])]);
	if (b.length < 13 || b.some((x) => !x.carregado)) return false;
	const vao = (x: { altura: number }) => x.altura < 0.1, lado = (i: number) => b.slice(1 + 3 * i, 4 + 3 * i) as [typeof b[0], typeof b[0], typeof b[0]];
	// Dá para subir num bloco de até um de altura quando há dois de vão em cima dele e em cima da cabeça.
	if (lados.some((_, i) => { const [pe, meio, alto] = lado(i); return !!pe && !!meio && !!alto && vao(meio) && (vao(pe) || /_door$|_gate$/.test(pe.id) || (pe.altura <= 1 && vao(alto) && vao(b[0]!))); })) return false;
	const minha = ctx.memoria.guardado<Pos | null>("cama");
	const camas = lados.map((l, i) => ({ l, id: lado(i)[0]!.id })).filter((x) => x.id.endsWith("_bed")).sort((a, c) => (minha ? noPlano(a.l, minha) - noPlano(c.l, minha) : 0));
	const [cama] = camas;
	if (!cama) return false;
	ctx.registrar(`fechado entre camas e paredes em ${texto(p)}: desarmo a cama em ${texto(cama.l)} para sair`);
	await corpo.quebrar(cama.l);
	await esperarAte(ctx, 2_000, async () => (await corpo.blocos([cama.l]))[0]!.altura < 0.1);
	if (minha && noPlano(minha, cama.l) < 1.5 && !(await corpo.blocos([minha]))[0]!.id.endsWith("_bed")) ctx.memoria.guardar("cama", null);
	return true;
}

/** `cama`: qualquer uma das metades, com o estado que tinha. Ele está em cima do lugar dela, ou ao lado. */
async function armarDeNovo(ctx: Contexto, cama: CamaLargada, dePe: Pos): Promise<void> {
	const { corpo } = ctx, id = itemDo(cama.estado);
	const [rumo, x, z] = RUMOS.find(([r]) => cama.estado.includes(`facing=${r}`)) ?? RUMOS[3];
	const pe = cama.estado.includes("part=head") ? mais(cama, -x, 0, -z) : cama, partes = [pe, mais(pe, x, 0, z)];
	const emCima = (p: Pos) => partes.some((c) => c.x === Math.floor(p.x) && c.z === Math.floor(p.z));
	if (!emCima(dePe)) await sairDaCama(ctx, pes(dePe));
	// Já deitado quando mandaram dormir, ele "voltava" para cima dela, e a armava em volta de si: ficou preso ali dentro.
	if (emCima(await corpo.estado())) for (const lado of await vagosEmVolta(ctx, partes)) {
		await sairDaCama(ctx, lado);
		if (!emCima(await corpo.estado())) break;
	}
	if (emCima(await corpo.estado())) {
		const minha = ctx.memoria.guardado<Pos | null>("cama");
		if (minha && emCima(minha)) ctx.memoria.guardar("cama", null);
		return ctx.registrar("sem lado livre para sair, levo a cama comigo");
	}
	// Sem clicar nela: de noite, isso o deitaria outra vez.
	const armou = await colocar(ctx, pe, id, `${id}[facing=${rumo}]`);
	const minha = ctx.memoria.guardado<Pos | null>("cama");
	if (!armou && minha && chave(minha) === chave(cama)) ctx.memoria.guardar("cama", null);
}
