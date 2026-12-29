import { lerEstado, type Obra } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { type Cerca, cercado, cercaDe, fecharPorteira, lembrarCerca, passarPorteira, pisar } from "./cercas.ts";
import { chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, pes, SemSaida, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { explorar } from "./explorar.ts";
import { arrumarBarra, espacoSemDesgaste, segurar, tenho } from "./inventario.ts";
import { apanhar, quebrar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { dentroDe, protegidas } from "./protegidas.ts";

type Avanco = "pronto" | "andou" | "esperando";

/** A terra do lado de dentro da cerca. `min.y` é a camada do chão. */
export interface Lavoura { dimensao: string; min: Pos; largura: number; fundo: number }

/** Dados da plantação e do cercado que ficam junto com a obra. */
export type Campo = Obra & {
	/** Quando vale a pena voltar para cuidar. */
	proxima?: number;
	/** Os bichos do cercado e desde quando são conhecidos: o jogo não diz quais são filhotes. */
	bichos?: Record<string, number>;
};

/** Menos que isto não compensa começar. Com a primeira colheita, as sementes se multiplicam. */
const SEMENTES_PARA_COMECAR = 10;
/** Em fileiras alternadas o trigo leva uns 24 min para amadurecer. */
const VOLTAR_MS = 7 * 60_000;
const ALCANCE_NO_CHAO = 3.8;
export const CAPIM = ["short_grass", "tall_grass", "fern", "large_fern"];
const MADURO: Readonly<Record<string, string>> = { wheat: "7", carrots: "7", potatoes: "7", beetroots: "3" };
const TRIGO = "wheat_seeds";
/** O que se planta entre as fileiras de trigo, conforme o que ele tiver, e a planta que nasce. */
const OUTRAS: Readonly<Record<string, string>> = { carrot: "carrots", potato: "potatoes", beetroot_seeds: "beetroots" };
const ARAVEL = new Set(["dirt", "grass_block", "coarse_dirt", "rooted_dirt", "dirt_path"]);

export function lavouraDe(o: Obra): Lavoura {
	const { x, z } = o.projeto!.tamanho;
	return { dimensao: o.dimensao, min: mais(o.origem!, 1, 0, 1), largura: x - 2, fundo: z - 2 };
}

/** Um poço a cada nove blocos: a água alcança quatro para cada lado. */
const meios = (n: number) => (n <= 9 ? [n >> 1] : Array.from({ length: Math.round(n / 9) }, (_, i) => i * 9 + 4));
export const pocos = (l: Lavoura): Pos[] => meios(l.largura).flatMap((x) => meios(l.fundo).map((z) => mais(l.min, x, 0, z)));
export function celulasDe(l: Lavoura): Pos[] {
	const agua = new Set(pocos(l).map(chave));
	return Array.from({ length: l.largura * l.fundo }, (_, i) => mais(l.min, i % l.largura, 0, Math.floor(i / l.largura))).filter((p) => !agua.has(chave(p)));
}
/** Trigo em uma fileira sim, outra não: sem outro igual ao lado, cada pé cresce no dobro da velocidade. */
export const temFileira = (l: Lavoura, p: Pos) => (p.z - l.min.z) % 2 === 0;

/** A semente de cada fileira do meio: segue a que já está nela; vazia, recebe a que houver na mochila, uma de cada. */
function fileirasDoMeio(l: Lavoura, ver: (p: Pos) => Bloco | undefined, tem: ReadonlyMap<string, number>): Map<number, string> {
	const r = new Map<number, string>();
	const vazias: number[] = [];
	for (let z = l.min.z + 1; z < l.min.z + l.fundo; z += 2) {
		const plantas = Array.from({ length: l.largura }, (_, x) => ver({ x: l.min.x + x, y: l.min.y + 1, z })?.id);
		const ja = Object.keys(OUTRAS).find((s) => plantas.includes(OUTRAS[s]!));
		if (ja) r.set(z, ja);
		else vazias.push(z);
	}
	const usadas = (s: string) => [...r.values()].filter((v) => v === s).length;
	const resta = new Map(Object.keys(OUTRAS).map((s) => [s, (tem.get(s) ?? 0) - usadas(s) * l.largura]));
	for (const z of vazias) {
		const [s] = [...resta].filter(([s, n]) => (tem.get(s) ?? 0) > 0 && (n > 0 || usadas(s) === 0)).sort((a, b) => usadas(a[0]) - usadas(b[0]) || b[1] - a[1])[0] ?? [];
		if (!s) break;
		r.set(z, s);
		resta.set(s, resta.get(s)! - l.largura);
	}
	return r;
}

/** A tampa é uma laje dentro da própria água: não congela na neve, molha igual e dá para pisar. */
const tampado = (b: Bloco | undefined) => b !== undefined && b.id.endsWith("_slab") && b.estado.includes("waterlogged=true");

export interface Servico { molhar: Pos[]; tampar: Pos[]; limpar: Pos[]; colher: Pos[]; arar: Pos[]; crescendo: number;
	/** De cada semente, onde ela vai. */
	semear: Map<string, Pos[]>;
}

/** O que a terra pede agora, pelo que se vê nela e pelas sementes que há. */
export function oQueFazer(l: Lavoura, ver: (p: Pos) => Bloco | undefined, tem: ReadonlyMap<string, number> = new Map()): Servico {
	const s: Servico = { molhar: [], tampar: [], limpar: [], colher: [], arar: [], semear: new Map(), crescendo: 0 };
	const meio = fileirasDoMeio(l, ver, tem);
	for (const p of pocos(l)) {
		const poco = ver(p);
		if (poco?.id === "water") s.tampar.push(p);
		else if (!tampado(poco)) s.molhar.push(p);
		const c = ver(mais(p, 0, 1, 0));
		if (c?.carregado && !c.ar) s.limpar.push(mais(p, 0, 1, 0));
	}
	for (const p of celulasDe(l)) {
		const chao = ver(p);
		const em = mais(p, 0, 1, 0);
		const planta = ver(em);
		if (!chao?.carregado || !planta?.carregado) continue;
		const maduro = MADURO[planta.id];
		if (maduro) {
			if (lerEstado(planta.estado).props.age === maduro) s.colher.push(em);
			else s.crescendo++;
			continue;
		}
		if (!planta.ar) s.limpar.push(em);
		if (ARAVEL.has(chao.id)) s.arar.push(p);
		const semente = temFileira(l, p) ? TRIGO : meio.get(p.z);
		if (semente && (ARAVEL.has(chao.id) || chao.id === "farmland")) s.semear.set(semente, [...(s.semear.get(semente) ?? []), p]);
	}
	return s;
}

async function olharTerra(ctx: Contexto, l: Lavoura): Promise<Servico> {
	const celulas = [...celulasDe(l), ...pocos(l)].flatMap((p) => [p, mais(p, 0, 1, 0)]);
	const vistos = new Map<string, Bloco>();
	for (let i = 0; i < celulas.length; i += 200) for (const b of await ctx.corpo.blocos(celulas.slice(i, i + 200))) vistos.set(chave(b), b);
	return oQueFazer(l, (p) => vistos.get(chave(p)), await tenho(ctx));
}

/** Percorre a terra parando onde alcança mais alvos de cada vez. */
async function percorrer(ctx: Contexto, l: Lavoura, alvos: readonly Pos[], agir: (perto: Pos[]) => Promise<boolean>): Promise<void> {
	let falta = [...alvos];
	const postos = celulasDe(l);
	const ruins = new Set<string>();
	while (falta.length > 0) {
		const e = await ctx.corpo.estado();
		let melhor: { p: Pos; nota: number } | undefined;
		for (const p of postos) {
			if (ruins.has(chave(p))) continue;
			const n = falta.filter((a) => noPlano(a, p) <= ALCANCE_NO_CHAO).length;
			const nota = n - noPlano(e, p) * 0.4;
			if (n > 0 && (!melhor || nota > melhor.nota)) melhor = { p, nota };
		}
		if (!melhor) return;
		const posto = melhor.p;
		if (!(await pisar(ctx, mais(posto, 0, 1, 0)))) {
			ruins.add(chave(posto));
			if (ruins.size > 12) throw new SemSaida(`não consigo andar na plantação em ${texto(l.min)}`);
			continue;
		}
		const perto = falta.filter((a) => noPlano(a, posto) <= ALCANCE_NO_CHAO);
		const feitos = new Set(perto);
		falta = falta.filter((a) => !feitos.has(a));
		if (!(await agir(perto))) return;
	}
}

/** Pisa no que caiu dentro da cerca. */
async function recolher(ctx: Contexto, l: Lavoura): Promise<void> {
	const dentro = { min: l.min, max: mais(l.min, l.largura - 1, 2, l.fundo - 1), dimensao: l.dimensao };
	const vistos = new Set<string>();
	for (let i = 0; i < 80; i++) {
		const item = (await ctx.corpo.entidades(24, ["item"])).filter((x) => !vistos.has(x.uuid) && dentroDe(dentro, x, 0.4)).sort((a, b) => a.distancia - b.distancia)[0];
		if (!item) return;
		vistos.add(item.uuid);
		const p = { x: Math.min(dentro.max.x, Math.max(l.min.x, Math.floor(item.x))), y: l.min.y + 1, z: Math.min(dentro.max.z, Math.max(l.min.z, Math.floor(item.z))) };
		if (item.distancia > 1.1) await pisar(ctx, p, 8);
		// O que acabou de cair só pode ser pego meio segundo depois.
		await esperarAte(ctx, 600, async () => !(await ctx.corpo.entidades(6, ["item"])).some((x) => x.uuid === item.uuid));
	}
}

const aguaParada = (b: Bloco | undefined) => b?.id === "water" && /level=0\b/.test(b.estado || "level=0");

/** Água parada com ar em cima, a mais fácil de alcançar daqui. Não mexe na de uma obra. */
async function acharAgua(ctx: Contexto): Promise<Pos | undefined> {
	const e = await ctx.corpo.estado();
	const obras = protegidas(ctx, e.dimensao);
	const perto = (await ctx.corpo.varrer(6, ["water"], 500)).achados.filter((p) => p.y >= e.y - 12 && !obras.some((c) => dentroDe(c, p, 1)))
		.sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 150);
	const vistos = perto.length === 0 ? [] : await ctx.corpo.blocos(perto.flatMap((p) => [p, mais(p, 0, 1, 0)]));
	return perto.find((_, i) => aguaParada(vistos[2 * i]) && vistos[2 * i + 1]?.ar);
}

/** Enche um balde vazio na água mais próxima, ou sai à procura dela. */
export async function encherBalde(ctx: Contexto): Promise<void> {
	const cheio = async () => ((await tenho(ctx)).get("water_bucket") ?? 0) > 0;
	if (await cheio()) return;
	for (let i = 0; i < 12; i++) {
		const agua = await acharAgua(ctx);
		if (!agua) {
			const e = await ctx.corpo.estado();
			const molhado = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("agua");
			const [bioma] = ctx.memoria.buscar({ tipo: "bioma", chaves: ["river", "swamp", "beach", "ocean", "deep_ocean", "lukewarm_ocean", "cold_ocean", "mangrove_swamp"], perto: e, limite: 1 });
			const alvo = molhado?.dimensao === e.dimensao && noPlano(molhado, e) > 24 ? molhado : bioma && noPlano(bioma, e) > 24 ? bioma : undefined;
			if (alvo) await irPara(ctx, alvo, { alcance: 14, prazo: 60 + noPlano(alvo, e) }).catch((x) => { if (!(x instanceof Falha)) throw x; });
			if (!alvo || noPlano(await ctx.corpo.estado(), alvo) > 24) await explorar(ctx);
			continue;
		}
		ctx.registrar(`enchendo o balde em ${texto(agua)}`);
		await irPara(ctx, mais(agua, 0.5, 1, 0.5), { alcance: 2, prazo: 90 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		await segurar(ctx, "bucket");
		await ctx.corpo.olhar(mais(agua, 0.5, 0.85, 0.5));
		await ctx.respirar(100);
		await ctx.corpo.usar();
		if (await esperarAte(ctx, 800, cheio)) {
			ctx.memoria.guardar("agua", { ...agua, dimensao: (await ctx.corpo.estado()).dimensao });
			return;
		}
		// Algo no meio do caminho: chega mais perto da próxima vez.
		await irPara(ctx, mais(agua, 0.5, 1, 0.5), { alcance: 1, prazo: 30 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	}
	throw new Falha("não consegui encher o balde de água");
}

/** Cava o poço, se preciso, e despeja a água. Fica na célula vizinha: de mais longe, a beirada esconde o fundo. */
async function encherPoco(ctx: Contexto, l: Lavoura, poco: Pos): Promise<boolean> {
	const lados = [mais(poco, -1, 1, 0), mais(poco, 1, 1, 0), mais(poco, 0, 1, -1), mais(poco, 0, 1, 1)].filter((p) => celulasDe(l).some((c) => c.x === p.x && c.z === p.z));
	for (const lado of lados) {
		if (!(await pisar(ctx, lado))) continue;
		const [b] = await ctx.corpo.blocos([poco]);
		if (b && !b.ar && b.id !== "water" && !(await quebrar(ctx, poco))) continue;
		// O que ele derramou fora do lugar não volta sozinho para o balde.
		if (((await tenho(ctx)).get("water_bucket") ?? 0) === 0) return false;
		await segurar(ctx, "water_bucket");
		// Mira na parede do outro lado: para o fundo, a vista raspa na beirada e a água cairia em cima dela.
		await ctx.corpo.olhar(mais(poco, 0.5 + (poco.x - lado.x) * 0.45, 0.5, 0.5 + (poco.z - lado.z) * 0.45));
		await ctx.respirar(100);
		await ctx.corpo.usar();
		if (await esperarAte(ctx, 2000, async () => aguaParada((await ctx.corpo.blocos([poco]))[0]))) return true;
	}
	return false;
}

/** Corta capim até ter `quantidade` sementes a mais. Cada tufo solta uma a cada oito vezes. */
export async function juntarSementes(ctx: Contexto, quantidade: number): Promise<void> {
	const conta = async () => (await tenho(ctx)).get("wheat_seeds") ?? 0;
	const alvo = await conta() + quantidade;
	const pular = new Set<string>();
	let cortados = 0;
	for (let vazias = 0; await conta() < alvo;) {
		const e = await ctx.corpo.estado();
		const obras = protegidas(ctx, e.dimensao);
		const capim = (await ctx.corpo.varrer(4, CAPIM, 500)).achados.filter((p) => Math.abs(p.y - e.y) < 14 && !pular.has(chave(p)) && !obras.some((c) => dentroDe(c, p, 1)));
		if (capim.length === 0) {
			if (++vazias > 10) throw new Falha("não achei capim para tirar sementes");
			await explorar(ctx);
			// Volta ao planejador de vez em quando: uma vila ou plantação no caminho pode mudar o plano.
			if (vazias % 3 === 0) return;
			continue;
		}
		if (cortados === 0) ctx.registrar(`cortando capim atrás de sementes (faltam ${alvo - await conta()})`);
		// Vai aonde há mais tufos juntos, sem andar demais.
		const nota = (p: Pos) => capim.filter((q) => distancia(p, q) < 4).length - distancia(p, e) * 0.5;
		const perto = [...capim].sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 80);
		const ir = distancia(perto[0]!, e) < 4 ? perto[0]! : perto.reduce((a, b) => (nota(b) > nota(a) ? b : a));
		if (distancia(ir, e) >= 4) {
			try {
				await irPara(ctx, ir, { alcance: 2, prazo: 25 });
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				pular.add(chave(ir));
				continue;
			}
		}
		const aqui = await ctx.corpo.estado();
		const mao = espacoSemDesgaste(await ctx.corpo.inventario());
		if (mao !== undefined) await ctx.corpo.selecionar(mao);
		const alcanca = capim.filter((p) => distancia(mais(aqui, 0, 1.6, 0), mais(p, 0.5, 0.4, 0.5)) < 4.3);
		for (const p of alcanca) {
			pular.add(chave(p));
			await ctx.corpo.olhar(mais(p, 0.5, 0.4, 0.5));
			await ctx.corpo.quebrar(p);
			cortados++;
			if (await ctx.respirar(55)) break;
		}
		if (alcanca.length === 0) pular.add(chave(ir));
		await apanhar(ctx, "wheat_seeds", 7);
	}
}

/**
 * Deixa a plantação em dia: água, terra arada, o que está maduro colhido e tudo semeado de novo. Serve para
 * começar uma e para cuidar dela depois. `comecar`: só fica pronta com sementes na terra.
 */
export async function cuidarDaLavoura(ctx: Contexto, o: Campo, meiosDaObra: MeiosDaObra, comecar = false): Promise<Avanco> {
	const l = lavouraDe(o);
	const cerca = cercaDe(o);
	lembrarCerca(ctx, cerca);
	const conta = async (item: string) => (await tenho(ctx)).get(item) ?? 0;
	const conseguir = async (item: string, quantidade: number) => meiosDaObra.avancar([{ tipo: "ter", item, quantidade }]);

	if (![...(await tenho(ctx)).keys()].some((i) => i.endsWith("_hoe"))) {
		const r = await conseguir("stone_hoe", 1);
		if (r !== "pronto") return r;
	}
	const longe = async () => noPlano(await ctx.corpo.estado(), cerca.fora) > 60;
	if (await longe()) await irPara(ctx, cerca.fora, { alcance: 3 });
	let s = await olharTerra(ctx, l);
	if (s.molhar.length > 0 && await conta("water_bucket") === 0) {
		if (await conta("bucket") === 0) {
			const r = await conseguir("bucket", 1);
			if (r !== "pronto") return r;
		}
		await encherBalde(ctx);
		return "andou";
	}
	const laje = `${/(\w+)_fence_gate/.exec(o.projeto!.blocos.find((b) => b.estado.includes("_fence_gate"))!.estado)![1]}_slab`;
	if (s.molhar.length + s.tampar.length > await conta(laje)) {
		const r = await conseguir(laje, s.molhar.length + s.tampar.length);
		if (r !== "pronto") return r;
	}
	const trigo = () => s.semear.get(TRIGO) ?? [];
	const vagas = trigo().length + s.crescendo + s.colher.length;
	const faltam = Math.min(SEMENTES_PARA_COMECAR, vagas) - s.crescendo - s.colher.length;
	if (faltam > await conta(TRIGO)) {
		const r = await conseguir(TRIGO, faltam);
		if (r !== "pronto") return r;
	}

	if (!cercado(cerca, await ctx.corpo.estado())) await passarPorteira(ctx, cerca, "entrar");
	else await fecharPorteira(ctx, cerca);
	try {
		for (const p of s.molhar.slice(0, await conta("water_bucket"))) {
			if (!(await encherPoco(ctx, l, p))) throw new Falha(`não consegui pôr água na plantação, em ${texto(p)}`);
		}
		for (const p of [...s.molhar, ...s.tampar]) {
			if (noPlano(await ctx.corpo.estado(), mais(p, 0.5, 0, 0.5)) > 3) await pisar(ctx, mais(p, -1, 1, 0));
			// Sem a tampa a plantação funciona: não vale parar por causa dela.
			await colocar(ctx, p, laje, `${laje}[type=top]`);
		}
		const colhidos = s.colher.length;
		if (colhidos + s.limpar.length > 0) {
			const mao = espacoSemDesgaste(await ctx.corpo.inventario());
			await percorrer(ctx, l, [...s.colher, ...s.limpar], async (perto) => {
				if (mao !== undefined) await ctx.corpo.selecionar(mao);
				for (const p of perto) {
					await ctx.corpo.olhar(mais(p, 0.5, 0.3, 0.5));
					await ctx.corpo.quebrar(p);
					await ctx.respirar(60);
				}
				// O que não saiu de primeira tem dureza: vai do jeito normal.
				for (const b of (await ctx.corpo.blocos(perto)).filter((x) => !x.ar)) await quebrar(ctx, b);
				return true;
			});
			await recolher(ctx, l);
			s = await olharTerra(ctx, l);
		}
		for (let volta = 0; volta < 3 && s.arar.length > 0; volta++) {
			await percorrer(ctx, l, s.arar, async (perto) => {
				const enxada = [...(await tenho(ctx)).keys()].find((i) => i.endsWith("_hoe"));
				if (!enxada) return false;
				await segurar(ctx, enxada);
				for (const p of perto) {
					await ctx.corpo.usarEm(p);
					await ctx.respirar(20);
				}
				return true;
			});
			s = await olharTerra(ctx, l);
		}
		for (let volta = 0; volta < 2; volta++) {
			let semeou = false;
			for (const [semente, onde] of s.semear) {
				if (await conta(semente) === 0) continue;
				semeou = true;
				await percorrer(ctx, l, onde, async (perto) => {
					if (await conta(semente) === 0) return false;
					await segurar(ctx, semente);
					for (const p of perto) {
						await ctx.corpo.usarEm(p);
						await ctx.respirar(20);
					}
					return true;
				});
			}
			if (!semeou) break;
			s = await olharTerra(ctx, l);
		}
		if (colhidos > 0) ctx.registrar(`colhi ${colhidos} pés; ${s.crescendo} crescendo, ${trigo().length} lugares sem semente`);
	} finally {
		await arrumarBarra(ctx).catch(() => undefined);
	}
	o.proxima = Date.now() + VOLTAR_MS;
	meiosDaObra.salvar();
	if (comecar && (s.molhar.length > 0 || s.crescendo < Math.min(SEMENTES_PARA_COMECAR, vagas) * 0.8)) return "andou";
	await sairDoCampo(ctx, cerca);
	return "pronto";
}

/** Sai e deixa a porteira fechada. */
export async function sairDoCampo(ctx: Contexto, cerca: Cerca): Promise<void> {
	const e = await ctx.corpo.estado();
	if (cercado(cerca, pes(e)) || cercado(cerca, e)) await passarPorteira(ctx, cerca, "sair");
	else await fecharPorteira(ctx, cerca);
}
