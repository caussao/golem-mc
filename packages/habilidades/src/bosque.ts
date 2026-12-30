import { lugaresDasArvores } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { ALCANCA_DO_CHAO, colherDoAlto } from "./arvore.ts";
import { type Cerca, cercado, cercaDe, fecharPorteira, lembrarCerca, passarPorteira, pisar, temCerca } from "./cercas.ts";
import { centro, chave, type Contexto, distancia, Falha, mais, noPlano, olhos, SemSaida, texto } from "./contexto.ts";
import { explorar } from "./explorar.ts";
import { reservaDaArea } from "./equipe.ts";
import { colocar } from "./fabricar.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { arrumarBarra, espacoSemDesgaste, tenho } from "./inventario.ts";
import { type Campo, CAPIM, entregarEReplantar, lavouraDe, sairDoCampo } from "./lavoura.ts";
import { ALCANCE, apanhar, conhecerVeio, quebrar, valeApanhar } from "./minerar.ts";
import { aguardarTrajeto, irPara } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { anotarSemCaminho, semCaminhoDaqui } from "./semcaminho.ts";
import { eNoite } from "./sobreviver.ts";

/** As que crescem de uma muda só. */
export const DE_UMA_MUDA = ["oak", "birch", "spruce", "jungle", "acacia", "cherry"];
/** Estas só crescem com quatro mudas juntas, num quadrado. */
const DE_QUATRO = ["dark_oak", "pale_oak"];
/** Com isto plantado o bosque já está de pé. As outras vagas se enchem a cada volta, com as espécies que forem aparecendo. */
const MUDAS_PARA_COMECAR = 6;
/** A madeira da vila fica com mais lugares que cada uma das outras. */
const PESO_DA_DA_VILA = 3;
/** Quantas ele traz de uma espécie que o bosque ainda não tem. */
export const MUDAS_DA_NOVA = 2;
/** Uma muda leva de 10 a 30 minutos para virar árvore. */
const VOLTAR_MS = 9 * 60_000;
/** Galho mais longe que isto do pé já é da árvore vizinha. */
const COPA = 3.5;
/** Uma folha em cada vinte solta uma muda. */
const FOLHAS_POR_MUDA = 20;
/** Até onde vai a copa de uma árvore que já não tem tronco. */
const COPA_INTEIRA = 6;

export const mudaDe = (madeira: string) => (madeira === "mangrove" ? "mangrove_propagule" : `${madeira}_sapling`);
const ehMuda = (id: string) => id.endsWith("_sapling");
const ehTronco = (id: string) => /_(log|stem)$/.test(id);

/** Onde cresce cada árvore: o bloco logo acima da terra. */
export function pesDoBosque(o: Campo): Pos[] {
	if (!temCerca(o)) return o.projeto!.blocos.filter((b) => b.estado === "dirt").map((b) => mais(o.origem!, b.x, b.y + 1, b.z));
	const { min, largura, fundo } = lavouraDe(o);
	return lugaresDasArvores(largura, fundo).map((p) => mais(min, p.x, 1, p.z));
}

const madeiraDe = (id: string) => id.replace(/_(?:sapling|log|stem|leaves)$/, "");
/** Vai na memória dos lugares porque ela é comum à equipe: quem está longe sabe o que falta aqui. */
const NO_BOSQUE = "arvores-do-bosque";

/** As espécies que ainda não há no bosque da equipe. Sem bosque, nenhuma. */
export function especiesQueFaltam(ctx: Pick<Contexto, "memoria">, e: Pos & { dimensao: string }): string[] {
	const [b] = ctx.memoria.buscar({ tipo: "recurso", chaves: [NO_BOSQUE], perto: e, raio: LONGE_DO_BOSQUE, limite: 1 });
	if (!b) return [];
	const ha = String(b.dados.especies).split(",");
	return DE_UMA_MUDA.filter((m) => !ha.includes(m));
}
const LONGE_DO_BOSQUE = 1500;

/** A muda da espécie com menos pés no bosque; a da vila pode ter mais que as outras. */
export function mudaDaVez(mudas: readonly (readonly [string, number])[], plantadas: ReadonlyMap<string, number>, daVila: string): (readonly [string, number])[] {
	const cheio = ([id]: readonly [string, number]) => ((plantadas.get(madeiraDe(id)) ?? 0) + 1) / (madeiraDe(id) === daVila ? PESO_DA_DA_VILA : 1);
	return [...mudas].sort((a, b) => cheio(a) - cheio(b) || b[1] - a[1]);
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

/** Tira `quantidade` mudas a mais das folhas das árvores do mundo. Com `copa`, só das que sobraram em volta daquele pé, sem sair à procura. */
export async function juntarMudas(ctx: Contexto, muda: string, quantidade: number, copa?: { pe: Pos; folhas: number }): Promise<void> {
	const folha = muda.replace(/_sapling$/, "_leaves");
	const conta = async () => (await tenho(ctx)).get(muda) ?? 0;
	const alvo = await conta() + quantidade;
	const pular = new Set<string>();
	let tiradas = 0;
	if (!copa) ctx.registrar(`tirando ${quantidade} ${muda} das folhas`);
	for (let vazias = 0; await conta() < alvo;) {
		const e = await ctx.corpo.estado();
		const obras = protegidas(ctx, e.dimensao);
		// Só as que se alcança do chão: as do alto da copa custariam uma subida cada.
		const folhas = (await ctx.corpo.varrer(copa ? 1 : 3, [folha], 800)).achados.filter((p) => p.y - e.y < (copa ? 9 : 6) && p.y - e.y > -8 && !pular.has(chave(p)) && !obras.some((c) => dentroDe(c, p, 1) && !(copa && dentroDe(c, copa.pe, 1))) && (!copa || noPlano(p, copa.pe) < COPA_INTEIRA))
			.sort((a, b) => distancia(a, e) - distancia(b, e));
		if (copa && (folhas.length === 0 || tiradas >= copa.folhas)) return;
		if (folhas.length < 6 && !copa) {
			if (++vazias > 10) throw new Falha(`não achei folhas para tirar ${muda}`);
			await explorar(ctx, [], muda);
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
		tiradas += alcanca.length;
		for (const f of alcanca.length > 0 ? alcanca : [perto]) pular.add(chave(f));
	}
}

/** A copa de um carvalho baixo desce à altura da cabeça e tapa a passagem da porteira. */
async function abrirEntrada(ctx: Contexto, c: Cerca): Promise<void> {
	if (noPlano(await ctx.corpo.estado(), centro(c.fora)) > 1.5) await irPara(ctx, centro(c.fora), { alcance: 1, prazo: 90 });
	const [dx, dz] = [c.dentro.x - c.porteira.x, c.dentro.z - c.porteira.z];
	const passagem = [c.fora, c.porteira, c.dentro, mais(c.dentro, dx, 0, dz)].flatMap((p) => [mais(p, 0, 1, 0), p]);
	for (const b of await ctx.corpo.blocos(passagem)) if (b.id.endsWith("_leaves")) await quebrar(ctx, b);
}

const PACIENCIA_COM_A_ARVORE_MS = 30_000;
/** Chega a uma célula vizinha do pé, tirando as folhas baixas que fecham a passagem. */
async function chegarAoPe(ctx: Contexto, pe: Pos): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const lados = [mais(pe, 1, 0, 0), mais(pe, -1, 0, 0), mais(pe, 0, 0, 1), mais(pe, 0, 0, -1)].sort((a, b) => noPlano(a, e) - noPlano(b, e));
	// Quatro lados, quatro vezes, dez segundos cada: uma árvore só o segurava por mais de dois minutos.
	const desde = Date.now(), cedo = () => Date.now() - desde < PACIENCIA_COM_A_ARVORE_MS;
	for (let vez = 0; vez < 4 && cedo(); vez++) {
		if (noPlano(await ctx.corpo.estado(), centro(pe)) < 1.8) return true;
		for (const l of vez === 0 ? lados.slice(0, 2) : lados) if (cedo() && await pisar(ctx, l, 10)) return true;
		const aqui = await ctx.corpo.estado();
		const p = { x: Math.floor(aqui.x), y: pe.y, z: Math.floor(aqui.z) };
		const volta: Pos[] = [];
		for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (const y of [0, 1]) volta.push(mais(p, x, y, z));
		const folhas = (await ctx.corpo.blocos(volta)).filter((b) => b.id.endsWith("_leaves") && distancia(olhos(aqui), centro(b)) <= ALCANCE);
		if (folhas.length === 0) break;
		for (const f of folhas.sort((a, b) => noPlano(a, pe) - noPlano(b, pe)).slice(0, 8)) await quebrar(ctx, f);
	}
	// Entre copas baixas o caminho fecha de novo a cada folha tirada: aqui dentro só há folha para cavar.
	if (await ctx.corpo.ir(centro(pe), { alcance: 2, empilhar: false, segundos: 20 })) await aguardarTrajeto(ctx, 20);
	return noPlano(await ctx.corpo.estado(), centro(pe)) < 3;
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

/** O que parou tão acima do pé está em cima de uma copa: indo buscar, ele cavava o tronco da vizinha para subir. Desce quando as folhas caírem. */
const NA_COPA = 3;

/** As mudas que a equipe guardou: das espécies que faltam no bosque primeiro. */
async function mudasDosBaus(ctx: Contexto, plantadas: ReadonlyMap<string, number>, daVila: string, vagas: number): Promise<void> {
	const e = await ctx.corpo.estado();
	const baus = meusBaus(ctx, e.dimensao).filter((b) => noPlano(b, e) < ALCANCE_DO_SERVICO);
	const ha = DE_UMA_MUDA.map((m) => [mudaDe(m), baus.reduce((s, b) => s + (itensDoBau(b).get(mudaDe(m)) ?? 0), 0)] as const).filter(([, n]) => n > 0);
	let falta = vagas;
	for (const [muda] of mudaDaVez(ha, plantadas, daVila)) for (const b of baus) {
		const leva = Math.min(falta, itensDoBau(b).get(muda) ?? 0, plantadas.has(madeiraDe(muda)) ? Infinity : MUDAS_DA_NOVA * 2);
		if (leva <= 0) continue;
		await irPara(ctx, b, { alcance: 3, prazo: 60 });
		await tirarDoBau(ctx, b, muda, leva);
		falta -= leva;
	}
}

/**
 * Deixa o bosque em dia: corta as árvores crescidas, tira mudas das folhas delas e planta nos lugares vazios.
 * `comecar`: fica pronto com as primeiras mudas; as outras vagas se enchem nas voltas seguintes.
 */
export async function cuidarDoBosque(ctx: Contexto, o: Campo, meios: MeiosDaObra, comecar = false): Promise<"pronto" | "andou" | "esperando"> {
	const cerca = temCerca(o) ? cercaDe(o) : undefined;
	if (cerca) lembrarCerca(ctx, cerca);
	const { entrada, tamanho } = o.projeto!, chegada = cerca?.fora ?? mais(o.origem!, entrada.x, entrada.y, entrada.z);
	const area = { min: mais(o.origem!, -1, 0, -1), max: mais(o.origem!, tamanho.x, tamanho.y + COPA_INTEIRA, tamanho.z), dimensao: o.dimensao };
	const dentro = (p: Pos) => (cerca ? cercado(cerca, p) : dentroDe(area, p));
	// As mudas deixam de ser lixo na mochila.
	ctx.memoria.guardar("bosque", true);
	const pes = pesDoBosque(o);
	const noChao = (item: string, p: Pos) => valeApanhar(item) && p.y < pes.reduce((a, b) => (noPlano(b, p) < noPlano(a, p) ? b : a)).y + NA_COPA;
	const olhar = async () => oQueFazerNoBosque(await ctx.corpo.blocos(pes));
	if (noPlano(await ctx.corpo.estado(), chegada) > 60) await irPara(ctx, chegada, { alcance: 3 });
	let s = await olhar();
	const daCerca = o.projeto!.blocos.map((b) => /(\w+?)_fence/.exec(b.estado)?.[1]).find((x) => x) ?? "oak";
	const plantadas = async () => {
		const n = new Map<string, number>();
		for (const b of await ctx.corpo.blocos(pes)) if (ehTronco(b.id) || ehMuda(b.id)) n.set(madeiraDe(b.id), (n.get(madeiraDe(b.id)) ?? 0) + 1);
		return n;
	};
	const tem = async () => {
		const itens = await tenho(ctx);
		return mudaDaVez(DE_UMA_MUDA.map((m) => [mudaDe(m), itens.get(mudaDe(m)) ?? 0] as const).filter(([, n]) => n > 0), await plantadas(), daCerca);
	};
	const total = async () => (await tem()).reduce((soma, [, n]) => soma + n, 0);
	// Com árvore para cortar, as mudas saem das folhas dela.
	const crescidas = pes.length - s.plantar.length, vagas = Math.min(s.plantar.length, Math.max(0, MUDAS_PARA_COMECAR - crescidas));
	if (s.plantar.length > await total()) await mudasDosBaus(ctx, await plantadas(), daCerca, s.plantar.length - await total()).catch((x: unknown) => {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(x.message);
	});
	if (s.cortar.length === 0 && vagas > await total()) {
		const muda = mudaDe(DE_UMA_MUDA.includes(daCerca) ? daCerca : "oak");
		const outras = await total() - ((await tenho(ctx)).get(muda) ?? 0);
		try {
			const r = await meios.avancar([{ tipo: "ter", item: muda, quantidade: vagas - outras }]);
			if (r !== "pronto") return r;
		} catch (x) {
			if (!(x instanceof Falha) || comecar) throw x;
			// O que já tem vai para a terra; as vagas que sobrarem ficam para a próxima volta.
			ctx.registrar(x.message);
		}
	}
	if (s.cortar.length + s.plantar.length > 0) {
		if (!cerca) {
			if (!dentro(await ctx.corpo.estado())) await irPara(ctx, chegada, { alcance: 3, prazo: 90 });
		} else if (!cercado(cerca, await ctx.corpo.estado())) {
			await abrirEntrada(ctx, cerca);
			await passarPorteira(ctx, cerca, "entrar");
		} else await fecharPorteira(ctx, cerca);
		try {
			let cortadas = 0, contou = Date.now();
			for (const pe of s.cortar) {
				if (Date.now() - contou > CONTA_DE_NOVO) {
					ctx.registrar(`no bosque: ${cortadas} de ${s.cortar.length} árvores cortadas`);
					contou = Date.now();
				}
				const muda = pe.id.replace(/_(log|stem)$/, "_sapling");
				try {
					await cortar(ctx, pe, pes.filter((p) => chave(p) !== chave(pe)));
				} catch (x) {
					if (!(x instanceof Falha)) throw x;
					// Uma árvore difícil não faz largar as outras oito.
					ctx.registrar(x.message);
					continue;
				}
				cortadas++;
				const volta: Pos[] = [];
				for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) for (let y = 0; y <= 5; y++) volta.push(mais(pe, x, y, z));
				const folhas = (await ctx.corpo.blocos(volta)).filter((b) => b.id.endsWith("_leaves"));
				// Uma para o lugar desta e outra para algum que ficou vazio.
				await desfolhar(ctx, folhas, muda, 2);
				if (!(await plantar(ctx, pe, await tem()))) ctx.registrar(`fiquei sem muda para replantar em ${texto(pe)}`);
			}
			if (s.cortar.length > 0) {
				ctx.registrar(`cortei ${cortadas} de ${s.cortar.length} árvores do bosque`);
				// Folha que caiu enquanto ele cortava as outras também deu muda.
				await apanhar(ctx, (i, p) => noChao(i, p) && dentro(p), 18);
			}
			const vagos = (await olhar()).plantar;
			let postas = 0;
			for (const pe of vagos) {
				if (await total() === 0 && s.cortar.length > 0) await juntarMudas(ctx, s.cortar[0]!.id.replace(/_(log|stem)$/, "_sapling"), 1, { pe, folhas: FOLHAS_POR_MUDA * 2 });
				const mudas = await tem();
				if (mudas.length === 0) break;
				if (await plantar(ctx, pe, mudas)) postas++;
			}
			if (vagos.length > 0) ctx.registrar(`plantei ${postas} de ${vagos.length} lugares vagos do bosque${postas < vagos.length && await total() === 0 ? ": acabaram as mudas" : ""}`);
			// Enquanto ele plantava, caíram as últimas.
			if (s.cortar.length > 0) await apanhar(ctx, (i, p) => noChao(i, p) && dentro(p), 18);
			s = await olhar();
		} finally {
			await arrumarBarra(ctx).catch(() => undefined);
		}
	}
	o.proxima = Date.now() + VOLTAR_MS;
	meios.salvar();
	const especies = [...(await plantadas()).keys()].sort();
	if (especies.length > 0) ctx.memoria.lembrar({ tipo: "recurso", chave: NO_BOSQUE, dimensao: o.dimensao, ...chegada, dados: { especies: especies.join(",") } });
	if (comecar && pes.length - s.plantar.length < Math.min(pes.length, MUDAS_PARA_COMECAR)) return "andou";
	if (cerca) {
		await sairDoCampo(ctx, cerca);
		// A copa passa por cima da cerca: parte do que ela soltou caiu do lado de fora.
		await apanhar(ctx, (i, p) => noChao(i, p) && !cercado(cerca, p), 20);
	}
	// A madeira primeiro, que as obras esperam. As mudas vão junto: quem cuidar da próxima vez as acha no baú.
	return entregarEReplantar(ctx, meios);
}

/** Onde havia uma árvore que alguém da equipe cortou por madeira e ainda falta pôr outra. */
export interface Toco { id: number; dimensao: string; madeira: string; pes: Pos[] }
/** Vai na memória dos lugares porque ela é comum à equipe: quem tiver a muda replanta, não importa quem cortou. */
const PE_CORTADO = "pe-cortado";
/** Dali ele ainda volta; mais longe, resolve antes de ir. */
const PERTO_DO_TOCO = 24;
const PLANTAVEL = /^(?:dirt|grass_block|podzol|coarse_dirt|rooted_dirt|mycelium|moss_block|pale_moss_block|mud|muddy_mangrove_roots)$/;

/** Os pés cortados que esperam muda, do mais perto para o mais longe. */
export function tocos(ctx: Pick<Contexto, "memoria">, perto: Pos & { dimensao: string }, raio: number): Toco[] {
	return ctx.memoria.buscar({ tipo: "recurso", chaves: [PE_CORTADO], perto, raio, limite: 60 })
		.map((l) => ({ id: l.id, dimensao: l.dimensao, ...JSON.parse(String(l.dados.toco)) as Pick<Toco, "madeira" | "pes"> }))
		.sort((a, b) => noPlano(a.pes[0]!, perto) - noPlano(b.pes[0]!, perto));
}

const PRIMEIRA_HORA = 60 * 60_000;
/** Em equipe, até o dormitório estar de pé cada minuto de dia conta: a muda que não caiu sozinha fica para depois. */
export function comPressa(ctx: Pick<Contexto, "memoria" | "equipe">): boolean {
	if (!ctx.equipe) return false;
	const desde = ctx.memoria.guardado<number>("primeiro toco");
	return desde === undefined || Date.now() - desde < PRIMEIRA_HORA || !ctx.memoria.guardado("cama");
}

/** Os lugares onde a árvore de `tronco` volta a ser plantada: o pé dela ou, nas que só crescem de quatro mudas, o quadrado todo. */
export function lugaresDaMuda(pe: Pos, tronco: string, troncos: readonly Pos[]): Pos[] {
	const madeira = tronco.replace(/_log$/, "");
	if (!DE_QUATRO.includes(madeira)) return [pe];
	const ha = new Set(troncos.map(chave));
	for (const [x, z] of [[0, 0], [-1, 0], [0, -1], [-1, -1]] as const) {
		const quadra = [mais(pe, x, 0, z), mais(pe, x + 1, 0, z), mais(pe, x, 0, z + 1), mais(pe, x + 1, 0, z + 1)];
		if (quadra.every((p) => ha.has(chave(p)))) return quadra;
	}
	return [];
}

/** Lembra que ali falta uma muda. As folhas levam um ou dois minutos para cair, e é delas que ela vem. */
export function anotarToco(ctx: Contexto, dimensao: string, tronco: string, pes: readonly Pos[]): void {
	const madeira = tronco.replace(/_log$/, "");
	if (pes.length === 0 || !(DE_UMA_MUDA.includes(madeira) || DE_QUATRO.includes(madeira) || madeira === "mangrove")) return;
	const novos = pes.map(({ x, y, z }) => ({ x, y, z }));
	ctx.memoria.lembrar({ tipo: "recurso", chave: PE_CORTADO, dimensao, ...novos[0]!, dados: { toco: JSON.stringify({ madeira, pes: novos }) } });
	if (ctx.memoria.guardado("primeiro toco") === undefined) ctx.memoria.guardar("primeiro toco", Date.now());
}

/**
 * Planta de novo onde cortaram árvores por madeira, para a mata não acabar. `proximo`: aonde ele vai agora; se é ali
 * perto, só usa a muda que já tem ou que já caiu, e o resto fica para a volta. Sem isso, tira das folhas a que faltar.
 * O que ficar sem muda continua lembrado, para quem passar com uma ou para quem cuidar da horta e do bosque.
 */
export async function replantarTocos(ctx: Contexto, proximo?: Pos): Promise<void> {
	const pressa = comPressa(ctx);
	const vistos = tentados.get(ctx.memoria) ?? new Map<string, { quando: number; vezes: number }>();
	tentados.set(ctx.memoria, vistos);
	for (let vez = 0; vez < 16; vez++) {
		const e = await ctx.corpo.estado();
		const antes = (t: Toco) => vistos.get(chave(t.pes[0]!)) ?? { quando: 0, vezes: 0 };
		const insiste = (t: Toco) => !pressa && antes(t).vezes < 2 && (!proximo || noPlano(t.pes[0]!, proximo) > PERTO_DO_TOCO);
		// Passando perto de novo em seguida, não olha o mesmo lugar a cada árvore.
		const t = tocos(ctx, e, PERTO_DO_TOCO * 1.5).find((x) => insiste(x) || antes(x).quando + 20_000 < Date.now());
		if (!t) return;
		const insistiu = insiste(t);
		vistos.set(chave(t.pes[0]!), { quando: Date.now(), vezes: antes(t).vezes + Number(insistiu) });
		if (await replantar(ctx, t, insistiu) || !insistiu) continue;
		ctx.registrar(`fiquei sem muda de ${t.madeira} para replantar em ${texto(t.pes[0]!)}: fica anotado`);
		if (!proximo) return;
	}
}
/** Quando ele olhou cada pé pela última vez, e quantas vezes já tirou folhas por ele. */
const tentados = new WeakMap<object, Map<string, { quando: number; vezes: number }>>();

/** Longe assim do campo, o replantio ainda faz parte do serviço de cuidar dele. */
const ALCANCE_DO_SERVICO = 160;
/** Quem corta vinte árvores calado parece parado. */
const CONTA_DE_NOVO = 60_000;
/** Um serviço curto: o resto fica para a próxima volta, que vem em dez minutos. */
const PES_POR_VEZ = 12;
const REPLANTIO_MS = 150_000;
/** Pés seguidos a que ele não chega antes de largar os outros. */
const TOCOS_PERDIDOS = 2;
const LONGE_DO_TOCO = 8;

/**
 * O serviço que fecha a conta: quem cuidou do bosque ou da horta replanta, de dia, os pés cortados que ficaram sem muda.
 * As mudas saem da mochila, dos baús e das folhas à vista; faltando a da mesma árvore, serve outra que cresça sozinha.
 */
export async function replantarPendentes(ctx: Contexto, raio = ALCANCE_DO_SERVICO): Promise<void> {
	if (comPressa(ctx) || eNoite(ctx) === true) return;
	const e = await ctx.corpo.estado();
	const barrado = semCaminhoDaqui(ctx, e);
	const faltam = tocos(ctx, e, raio).filter((t) => !barrado(t.pes[0]!)).slice(0, PES_POR_VEZ);
	if (faltam.length === 0) return;
	ctx.registrar(`${faltam.length} árvores cortadas esperam muda: vou replantar`);
	try {
		await buscarMudas(ctx, faltam);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(x.message);
	}
	const fim = Date.now() + REPLANTIO_MS;
	let plantou = 0, perdidos = 0, semMuda = 0;
	for (const [i, t] of faltam.entries()) {
		const daqui = await ctx.corpo.estado();
		if (semCaminhoDaqui(ctx, daqui)(t.pes[0]!)) continue;
		if (Date.now() > fim || perdidos >= TOCOS_PERDIDOS) {
			ctx.registrar(`replantei ${plantou} de ${faltam.length}; os outros ${faltam.length - i} ficam para a próxima volta`);
			return;
		}
		const mudas = [...await tenho(ctx)].filter(([i, n]) => n > 0 && DE_UMA_MUDA.some((m) => mudaDe(m) === i)).map(([i]) => i);
		if (mudas.length === 0 && !(await tenho(ctx)).get(mudaDe(t.madeira))) {
			semMuda++;
			continue;
		}
		if (noPlano(daqui, t.pes[0]!) > PERTO_DO_TOCO) ctx.registrar(`vou replantar em ${texto(t.pes[0]!)}`);
		if (await replantar(ctx, t, false, mudas[0])) plantou++;
		else if (distancia(await ctx.corpo.estado(), t.pes[0]!) > LONGE_DO_TOCO) perdidos++;
	}
	// Calado, parecia que ele tinha parado no meio.
	ctx.registrar(plantou === 0 && semMuda === faltam.length ? `não tenho muda nem folha por perto de onde tirá-la: as ${faltam.length} árvores ficam anotadas` : `replantei ${plantou} de ${faltam.length}${semMuda > 0 ? `; para ${semMuda} faltou muda, e ficam anotadas` : ""}`);
}

async function buscarMudas(ctx: Contexto, faltam: readonly Toco[]): Promise<void> {
	const total = async () => [...await tenho(ctx)].filter(([i]) => ehMuda(i)).reduce((s, [, n]) => s + n, 0);
	const e = await ctx.corpo.estado();
	const quer = new Map<string, number>();
	for (const t of faltam) quer.set(mudaDe(t.madeira), (quer.get(mudaDe(t.madeira)) ?? 0) + t.pes.length);
	for (const m of DE_UMA_MUDA) if (!quer.has(mudaDe(m))) quer.set(mudaDe(m), faltam.length);
	const baus = meusBaus(ctx, e.dimensao).filter((b) => noPlano(b, e) < ALCANCE_DO_SERVICO).sort((a, b) => noPlano(a, e) - noPlano(b, e));
	// As da mesma árvore vêm primeiro na lista; as outras só completam a conta.
	for (const [muda, n] of quer) for (const b of baus) {
		const falta = Math.min(n - ((await tenho(ctx)).get(muda) ?? 0), itensDoBau(b).get(muda) ?? 0);
		if (falta <= 0 || (!faltam.some((t) => mudaDe(t.madeira) === muda) && await total() >= faltam.length)) continue;
		await irPara(ctx, b, { alcance: 3, prazo: 60 });
		await tirarDoBau(ctx, b, muda, falta);
	}
	const falta = faltam.length - await total();
	if (falta <= 0) return;
	// Sem sair à procura: só das folhas que já estão à vista.
	const folhas = (await ctx.corpo.varrer(3, DE_UMA_MUDA.map((m) => `${m}_leaves`), 200)).achados;
	if (folhas.length >= FOLHAS_POR_MUDA) await juntarMudas(ctx, folhas[0]!.id.replace(/_leaves$/, "_sapling"), falta);
}

/** Copa alta, que do chão não se alcança: sobe embaixo dela com os troncos que cortou e tira as folhas de lá. */
async function desfolharDoAlto(ctx: Contexto, t: Toco, mudas: number): Promise<void> {
	const folha = `${t.madeira}_leaves`;
	const pe = t.pes[0]!;
	const copa = (await ctx.corpo.varrer(1, [folha], 800)).achados.filter((p) => p.y > pe.y && p.y - pe.y < 14 && noPlano(p, pe) < ALCANCE - 0.5).sort((a, b) => a.y - b.y || noPlano(a, pe) - noPlano(b, pe));
	if (copa.length < FOLHAS_POR_MUDA / 2) return;
	ctx.registrar(`a copa ficou alta: subo para tirar ${mudas} ${mudaDe(t.madeira)} das folhas`);
	if (noPlano(await ctx.corpo.estado(), centro(pe)) > 0.8) await irPara(ctx, centro(pe), { alcance: 0.6, prazo: 20 });
	await colherDoAlto(ctx, copa.slice(0, mudas * FOLHAS_POR_MUDA * 2), [folha, `${t.madeira}_log`]);
	await apanhar(ctx, mudaDe(t.madeira), COPA_INTEIRA + 2);
}

/** Põe a muda no lugar. `false`: faltou muda, e o pé continua anotado. `outra`: serve no lugar da que faltar. */
export async function replantar(ctx: Contexto, t: Toco, insiste: boolean, outra?: string): Promise<boolean> {
	const reserva = reservaDaArea(t.dimensao, t.pes[0]!);
	if (ctx.equipe && !ctx.equipe.pegar(reserva)) return false;
	const conta = async (i: string) => (await tenho(ctx)).get(i) ?? 0;
	let muda = mudaDe(t.madeira);
	const daqui = await ctx.corpo.estado();
	try {
		if (noPlano(await ctx.corpo.estado(), t.pes[0]!) > PERTO_DO_TOCO * 1.5) await irPara(ctx, centro(t.pes[0]!), { alcance: 5, prazo: Math.min(90, 25 + noPlano(daqui, t.pes[0]!)) });
		const vistos = await ctx.corpo.blocos(t.pes.flatMap((p) => [p, mais(p, 0, -1, 0)]));
		if (vistos.some((b) => !b.carregado)) return false;
		const obras = [...protegidas(ctx, t.dimensao), ...(ctx.equipe?.terras ?? [])];
		// Tem de caber em todos: duas ou três mudas de carvalho-escuro nunca crescem.
		const cabe = t.pes.every((p, i) => (vistos[2 * i]!.ar || ehMuda(vistos[2 * i]!.id) || CAPIM.includes(vistos[2 * i]!.id)) && PLANTAVEL.test(vistos[2 * i + 1]!.id) && !obras.some((c) => dentroDe(c, p, 1)));
		let faltam = t.pes.filter((_, i) => !ehMuda(vistos[2 * i]!.id));
		if (!cabe || faltam.length === 0) {
			ctx.memoria.esgotar(t.id);
			return true;
		}
		const caidas = (await ctx.corpo.entidades(PERTO_DO_TOCO, ["item"])).filter((x) => x.item?.id === muda && noPlano(x, t.pes[0]!) < COPA_INTEIRA + 2 && x.y < t.pes[0]!.y + NA_COPA);
		if (await conta(muda) + caidas.length < faltam.length && !insiste) {
			if (!outra) return false;
			muda = outra;
			faltam = faltam.slice(0, 1);
		}
		if (noPlano(await ctx.corpo.estado(), t.pes[0]!) > 4) await irPara(ctx, centro(t.pes[0]!), { alcance: 3, prazo: 40 });
		// Com a que precisa na mão, não corre atrás de todas as que a copa soltou.
		if (await conta(muda) < faltam.length) await apanhar(ctx, (id, p) => id === muda && p.y < t.pes[0]!.y + NA_COPA, COPA_INTEIRA + 2);
		const preciso = faltam.length - await conta(muda);
		if (preciso > 0 && insiste) {
			await juntarMudas(ctx, muda, preciso, { pe: t.pes[0]!, folhas: preciso * FOLHAS_POR_MUDA * 2 });
			if (await conta(muda) < faltam.length) await desfolharDoAlto(ctx, t, faltam.length - await conta(muda));
		}
		if (await conta(muda) < faltam.length) return false;
		for (const p of faltam) if (!(await plantar(ctx, p, [[muda, 1]]))) return false;
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(x.message);
		if (x instanceof SemSaida && distancia(await ctx.corpo.estado(), t.pes[0]!) > LONGE_DO_TOCO) anotarSemCaminho(ctx, daqui, t.pes[0]!);
		return false;
	} finally {
		ctx.equipe?.soltar(reserva);
	}
	ctx.memoria.esgotar(t.id);
	ctx.registrar(`replantei ${muda} em ${texto(t.pes[0]!)}`);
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
