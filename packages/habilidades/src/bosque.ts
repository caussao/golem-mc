import { lugaresDasArvores } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { ALCANCA_DO_CHAO, colherDoAlto } from "./arvore.ts";
import { cercado, cercaDe, fecharPorteira, lembrarCerca, passarPorteira, pisar } from "./cercas.ts";
import { centro, chave, type Contexto, distancia, Falha, mais, noPlano, olhos, texto } from "./contexto.ts";
import { explorar } from "./explorar.ts";
import { colocar } from "./fabricar.ts";
import { arrumarBarra, espacoSemDesgaste, tenho } from "./inventario.ts";
import { type Campo, lavouraDe, sairDoCampo } from "./lavoura.ts";
import { ALCANCE, apanhar, conhecerVeio, quebrar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { dentroDe, protegidas } from "./protegidas.ts";

/** As que crescem de uma muda só. As outras pedem quatro juntas, ou água. */
const DE_UMA_MUDA = ["oak", "birch", "spruce", "jungle", "acacia", "cherry"];
/** Uma muda leva de 10 a 30 minutos para virar árvore. */
const VOLTAR_MS = 9 * 60_000;
/** Galho mais longe que isto do pé já é da árvore vizinha. */
const COPA = 3.5;
/** Uma folha em cada vinte solta uma muda. */
const FOLHAS_POR_MUDA = 20;

export const mudaDe = (madeira: string) => `${madeira}_sapling`;
const ehMuda = (id: string) => id.endsWith("_sapling");
const ehTronco = (id: string) => /_(log|stem)$/.test(id);

/** Onde cresce cada árvore: o bloco logo acima da terra. */
export function pesDoBosque(o: Campo): Pos[] {
	const { min, largura, fundo } = lavouraDe(o);
	return lugaresDasArvores(largura, fundo).map((p) => mais(min, p.x, 1, p.z));
}

export interface ServicoDoBosque { cortar: Bloco[]; plantar: Pos[]; crescendo: number }

export function oQueFazerNoBosque(pes: readonly Bloco[]): ServicoDoBosque {
	const vistos = pes.filter((b) => b.carregado);
	return {
		cortar: vistos.filter((b) => ehTronco(b.id)), plantar: vistos.filter((b) => !ehTronco(b.id) && !ehMuda(b.id)),
		crescendo: vistos.filter((b) => ehMuda(b.id)).length,
	};
}

/** Quebra com a mão as folhas ao alcance até ter as mudas. O que elas soltam cai em volta. */
async function desfolhar(ctx: Contexto, folhas: readonly Pos[], muda: string, quantas: number): Promise<void> {
	const mao = espacoSemDesgaste(await ctx.corpo.inventario());
	let n = 0;
	for (const f of folhas) {
		if (n % 8 === 0) await apanhar(ctx, muda, 5);
		if (((await tenho(ctx)).get(muda) ?? 0) >= quantas) return;
		if (distancia(olhos(await ctx.corpo.estado()), centro(f)) > ALCANCE) continue;
		if (mao !== undefined) await ctx.corpo.selecionar(mao);
		await quebrar(ctx, f);
		n++;
	}
	await apanhar(ctx, muda, 6);
}

/** Tira `quantidade` mudas a mais das folhas das árvores do mundo. */
export async function juntarMudas(ctx: Contexto, muda: string, quantidade: number): Promise<void> {
	const folha = muda.replace(/_sapling$/, "_leaves");
	const conta = async () => (await tenho(ctx)).get(muda) ?? 0;
	const alvo = await conta() + quantidade;
	const pular = new Set<string>();
	ctx.registrar(`tirando ${quantidade} ${muda} das folhas`);
	for (let vazias = 0; await conta() < alvo;) {
		const e = await ctx.corpo.estado();
		const obras = protegidas(ctx, e.dimensao);
		// Só as que se alcança do chão: as do alto da copa custariam uma subida cada.
		const folhas = (await ctx.corpo.varrer(3, [folha], 800)).achados.filter((p) => p.y - e.y < 6 && p.y - e.y > -8 && !pular.has(chave(p)) && !obras.some((c) => dentroDe(c, p, 1)))
			.sort((a, b) => distancia(a, e) - distancia(b, e));
		if (folhas.length < 6) {
			if (++vazias > 10) throw new Falha(`não achei folhas para tirar ${muda}`);
			await explorar(ctx);
			if (vazias % 3 === 0) return;
			continue;
		}
		const perto = folhas[0]!;
		if (distancia(olhos(e), centro(perto)) > ALCANCE - 0.5) {
			try {
				await irPara(ctx, perto, { alcance: 3, prazo: 25 });
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				for (const f of folhas) if (distancia(f, perto) < 3) pular.add(chave(f));
				continue;
			}
		}
		const daqui = olhos(await ctx.corpo.estado());
		const alcanca = folhas.filter((f) => distancia(daqui, centro(f)) <= ALCANCE).slice(0, FOLHAS_POR_MUDA);
		await desfolhar(ctx, alcanca, muda, alvo);
		for (const f of alcanca.length > 0 ? alcanca : [perto]) pular.add(chave(f));
	}
}

/** Chega a uma célula vizinha do pé, tirando as folhas baixas que fecham a passagem. */
async function chegarAoPe(ctx: Contexto, pe: Pos): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const lados = [mais(pe, 1, 0, 0), mais(pe, -1, 0, 0), mais(pe, 0, 0, 1), mais(pe, 0, 0, -1)].sort((a, b) => noPlano(a, e) - noPlano(b, e));
	for (let vez = 0; vez < 4; vez++) {
		if (noPlano(await ctx.corpo.estado(), centro(pe)) < 1.8) return true;
		for (const l of lados.slice(0, 2)) if (await pisar(ctx, l, 10)) return true;
		const aqui = await ctx.corpo.estado();
		const p = { x: Math.floor(aqui.x), y: pe.y, z: Math.floor(aqui.z) };
		const volta: Pos[] = [];
		for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (const y of [0, 1]) volta.push(mais(p, x, y, z));
		const folhas = (await ctx.corpo.blocos(volta)).filter((b) => b.id.endsWith("_leaves") && distancia(olhos(aqui), centro(b)) <= ALCANCE);
		if (folhas.length === 0) return false;
		for (const f of folhas.sort((a, b) => noPlano(a, pe) - noPlano(b, pe)).slice(0, 8)) await quebrar(ctx, f);
	}
	return false;
}

/** Corta uma árvore inteira, sem tocar na vizinha. */
async function cortar(ctx: Contexto, pe: Bloco, outros: readonly Pos[]): Promise<void> {
	const ligados = new Map<string, Pos>();
	await conhecerVeio(ctx, pe, [pe.id], ligados);
	const troncos = [...ligados.values()].filter((t) => noPlano(t, pe) <= COPA && !outros.some((o) => noPlano(t, o) < noPlano(t, pe))).sort((a, b) => a.y - b.y);
	if (!(await chegarAoPe(ctx, pe))) throw new Falha(`não chego na árvore em ${texto(pe)}`);
	if (troncos.some((t) => t.y - pe.y > ALCANCA_DO_CHAO || noPlano(t, pe) > 1.5)) await colherDoAlto(ctx, troncos, [pe.id], pe);
	else for (const t of troncos) await quebrar(ctx, t);
	await apanhar(ctx, undefined, 5);
}

/**
 * Deixa o bosque em dia: corta as árvores crescidas, tira mudas das folhas delas e planta nos lugares vazios.
 * `comecar`: só fica pronto com muda em todos os lugares.
 */
export async function cuidarDoBosque(ctx: Contexto, o: Campo, meios: MeiosDaObra, comecar = false): Promise<"pronto" | "andou" | "esperando"> {
	const cerca = cercaDe(o);
	lembrarCerca(ctx, cerca);
	// As mudas deixam de ser lixo na mochila.
	ctx.memoria.guardar("bosque", true);
	const pes = pesDoBosque(o);
	const olhar = async () => oQueFazerNoBosque(await ctx.corpo.blocos(pes));
	if (noPlano(await ctx.corpo.estado(), cerca.fora) > 60) await irPara(ctx, cerca.fora, { alcance: 3 });
	let s = await olhar();
	const daCerca = /(\w+)_fence_gate/.exec(o.projeto!.blocos.find((b) => b.estado.includes("_fence_gate"))!.estado)![1]!;
	const tem = async () => {
		const itens = await tenho(ctx);
		return DE_UMA_MUDA.map((m) => [mudaDe(m), itens.get(mudaDe(m)) ?? 0] as const).filter(([, n]) => n > 0).sort((a, b) => Number(b[0] === mudaDe(daCerca)) - Number(a[0] === mudaDe(daCerca)) || b[1] - a[1]);
	};
	const total = async () => (await tem()).reduce((soma, [, n]) => soma + n, 0);
	// Com árvore para cortar, as mudas saem das folhas dela.
	if (s.cortar.length === 0 && s.plantar.length > await total() && (comecar || s.crescendo < pes.length / 2)) {
		const muda = (await tem())[0]?.[0] ?? mudaDe(DE_UMA_MUDA.includes(daCerca) ? daCerca : "oak");
		const outras = await total() - ((await tenho(ctx)).get(muda) ?? 0);
		const r = await meios.avancar([{ tipo: "ter", item: muda, quantidade: s.plantar.length - outras }]);
		if (r !== "pronto") return r;
	}
	if (s.cortar.length + s.plantar.length > 0) {
		if (!cercado(cerca, await ctx.corpo.estado())) await passarPorteira(ctx, cerca, "entrar");
		else await fecharPorteira(ctx, cerca);
		try {
			for (const pe of s.cortar) {
				const muda = pe.id.replace(/_(log|stem)$/, "_sapling");
				await cortar(ctx, pe, pes.filter((p) => chave(p) !== chave(pe)));
				const volta: Pos[] = [];
				for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = 0; y <= 5; y++) volta.push(mais(pe, x, y, z));
				const folhas = (await ctx.corpo.blocos(volta)).filter((b) => b.id.endsWith("_leaves"));
				// Uma para o lugar desta e outra para algum que ficou vazio.
				await desfolhar(ctx, folhas, muda, 2);
				if (!(await plantar(ctx, pe, await tem()))) ctx.registrar(`fiquei sem muda para replantar em ${texto(pe)}`);
			}
			if (s.cortar.length > 0) ctx.registrar(`cortei ${s.cortar.length} árvores do bosque`);
			for (const pe of (await olhar()).plantar) {
				const mudas = await tem();
				if (mudas.length === 0) break;
				await plantar(ctx, pe, mudas);
			}
			s = await olhar();
		} finally {
			await arrumarBarra(ctx).catch(() => undefined);
		}
	}
	o.proxima = Date.now() + VOLTAR_MS;
	meios.salvar();
	if (comecar && s.plantar.length > 0) return "andou";
	await sairDoCampo(ctx, cerca);
	return "pronto";
}

/**
 * Põe uma muda no lugar da árvore que ele cortou por madeira, para a mata não acabar. Só com muda da mesma árvore na
 * mochila ou caída ali. Quem limpa terreno para uma obra não passa por aqui.
 */
export async function replantar(ctx: Contexto, pe: Pos, tronco: string): Promise<boolean> {
	const madeira = tronco.replace(/_(?:log|wood)$/, "");
	if (!DE_UMA_MUDA.includes(madeira) || noPlano(await ctx.corpo.estado(), pe) > 24) return false;
	const muda = mudaDe(madeira);
	const [lugar, chao] = await ctx.corpo.blocos([pe, mais(pe, 0, -1, 0)]);
	if (!lugar?.ar || !/^(?:dirt|grass_block|podzol|coarse_dirt|rooted_dirt|mycelium|moss_block|mud)$/.test(chao!.id)) return false;
	await apanhar(ctx, muda, 7);
	const tem = (await tenho(ctx)).get(muda) ?? 0;
	if (tem === 0) return false;
	try {
		if (!(await plantar(ctx, pe, [[muda, tem]]))) return false;
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		return false;
	}
	ctx.registrar(`replantei ${muda} em ${texto(pe)}`);
	return true;
}

async function plantar(ctx: Contexto, pe: Pos, mudas: readonly (readonly [string, number])[]): Promise<boolean> {
	const [muda] = mudas[0] ?? [];
	if (!muda || !(await chegarAoPe(ctx, pe))) return false;
	const e = await ctx.corpo.estado();
	// Em cima do lugar da muda ele não consegue pôr.
	if (noPlano(e, centro(pe)) < 0.9) for (const l of [mais(pe, 1, 0, 0), mais(pe, -1, 0, 0), mais(pe, 0, 0, 1)]) if (await pisar(ctx, l, 8)) break;
	const [b] = await ctx.corpo.blocos([pe]);
	if (b && !b.ar && !(await quebrar(ctx, pe))) return false;
	return colocar(ctx, pe, muda);
}
