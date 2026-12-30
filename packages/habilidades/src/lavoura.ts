import { lerEstado, type Obra } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { replantarPendentes } from "./bosque.ts";
import { andarReto, type Cerca, cercado, cercaDe, fecharPorteira, lembrarCerca, passarPorteira, pisar } from "./cercas.ts";
import { itensDoBau } from "./guardar.ts";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, olhos, pes, SemSaida, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { aliviar } from "./estoque.ts";
import { explorar } from "./explorar.ts";
import { arrumarBarra, espacoSemDesgaste, segurar, semLevantarEscudo, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, quebrar } from "./minerar.ts";
import { centralizar, irPara } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { dentroDe, estacoes, intocavel, protegidas } from "./protegidas.ts";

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

const noCampo = (l: Lavoura, { x, z }: Pos) => x > l.min.x && x < l.min.x + l.largura && z > l.min.z && z < l.min.z + l.fundo;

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
		// O navegador às vezes recusa a terra arada. Dentro da cerca é tudo plano: ele vai reto.
		if (!(await pisar(ctx, mais(posto, 0, 1, 0))) && !(noCampo(l, await ctx.corpo.estado()) && await andarReto(ctx, mais(posto, 0, 1, 0)))) {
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
			if (!alvo || noPlano(await ctx.corpo.estado(), alvo) > 24) await explorar(ctx, ["river", "swamp", "beach"], "water");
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
			await explorar(ctx, ["plains", "savanna", "meadow"], TRIGO);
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
	// Semente parada no baú não vira pão: leva as que cabem na terra vazia.
	const { dimensao } = await ctx.corpo.estado();
	const guardadas = ctx.memoria.todos("bau", dimensao).filter((b) => !b.esgotado).reduce((n, b) => n + (itensDoBau(b).get(TRIGO) ?? 0), 0);
	const levar = Math.max(faltam, Math.min(trigo().length, await conta(TRIGO) + guardadas));
	if (levar > await conta(TRIGO)) {
		const r = await conseguir(TRIGO, levar);
		if (r !== "pronto") return r;
	}

	const tem = await tenho(ctx);
	const servico = s.molhar.length + s.tampar.length + s.limpar.length + s.colher.length + s.arar.length > 0 || [...s.semear.keys()].some((i) => (tem.get(i) ?? 0) > 0);
	// Sem nada a fazer lá dentro, não pisa na terra nem abre a porteira à toa.
	if (!servico && !cercado(cerca, await ctx.corpo.estado())) {
		if (comecar && s.crescendo < Math.min(SEMENTES_PARA_COMECAR, vagas) * 0.8) return "andou";
		o.proxima = Date.now() + VOLTAR_MS;
		meiosDaObra.salvar();
		return entregarColheita(ctx, meiosDaObra);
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
				await semLevantarEscudo(ctx, async () => {
					for (const p of perto) {
						await ctx.corpo.usarEm(p);
						await ctx.respirar(20);
					}
				});
				return true;
			});
			s = await olharTerra(ctx, l);
		}
		if (s.arar.length > 0) {
			ctx.registrar(`${s.arar.length} terras não araram, a primeira em ${texto(s.arar[0]!)}`);
			if (s.arar.length === celulasDe(l).length) throw new Falha(`não consigo arar a plantação em ${texto(l.min)}`);
		}
		for (let volta = 0; volta < 2; volta++) {
			let semeou = false;
			const grama = new Set(s.arar.map(chave));
			for (const [semente, todas] of s.semear) {
				const onde = todas.filter((p) => !grama.has(chave(p)));
				if (onde.length === 0 || await conta(semente) === 0) continue;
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
	return entregarEReplantar(ctx, meiosDaObra, PERTO_DO_CAMPO);
}

/** Dali o replantio ainda é caminho de quem colheu. Mais longe, ele largava doze trigos na mochila para subir um morro a 130 blocos, e a colheita não acabava nunca. */
const PERTO_DO_CAMPO = 40;
/** Primeiro o que o campo deu vai para os baús, que é o que os outros esperam; as mudas, com o que sobrar de tempo. */
export async function entregarEReplantar(ctx: Contexto, meios: MeiosDaObra, raio?: number): Promise<Avanco> {
	const r = await entregarColheita(ctx, meios);
	if (r === "pronto") await replantarPendentes(ctx, raio);
	return r;
}

/** Onde o app guarda o lugar dos baús comuns da vila. */
const ESTOQUE = "estoque da equipe";
/** Trigo que não vira pão: o que as ovelhas e as vacas da vila comem numa visita. */
const TRIGO_DOS_BICHOS = 12;
const BANCADA_PERTO = 64;
/** Pães de uma vez: cabem numa pilha. */
const PAES_POR_VEZ = 32;

/** O que o campo deu é de todos: faz pão do trigo e leva tudo aos baús da vila. Quem joga sozinho fica com a colheita. */
export async function entregarColheita(ctx: Contexto, meios: MeiosDaObra): Promise<Avanco> {
	const baus = ctx.memoria.guardado<Pos[]>(ESTOQUE) ?? [];
	if (baus.length === 0) return "pronto";
	const tem = await tenho(ctx);
	const trigo = tem.get("wheat") ?? 0;
	const e = await ctx.corpo.estado();
	// O dos bichos já está nos baús: o resto é pão. Reservado a cada visita, uma colheita de treze pés não dava pão nenhum.
	const guardado = ctx.memoria.todos("bau", e.dimensao).filter((b) => !b.esgotado).reduce((n, b) => n + (itensDoBau(b).get("wheat") ?? 0), 0);
	const dosBichos = Math.max(0, TRIGO_DOS_BICHOS - guardado);
	// Sem bancada por perto nem madeira para uma, o trigo vai como está: outro faz o pão.
	const daPao = tem.has("crafting_table") || [...tem].some(([i, n]) => i.endsWith("_log") || (i.endsWith("_planks") && n >= 4))
		|| estacoes(ctx, e.dimensao).some((l) => l.chave === "crafting_table" && noPlano(l, e) < BANCADA_PERTO);
	try {
		if (trigo >= dosBichos + 3 && daPao) {
			const mesa = estacoes(ctx, e.dimensao).filter((l) => l.chave === "crafting_table").sort((a, b) => noPlano(a, e) - noPlano(b, e))[0];
			// Só conta como bancada a que está ali do lado; levar o trigo até ela é mais barato que fazer outra.
			if (mesa && !tem.has("crafting_table") && noPlano(mesa, e) < BANCADA_PERTO && noPlano(mesa, e) > 8) await irPara(ctx, mesa, { alcance: 3, prazo: 40 });
			const r = await meios.avancar([{ tipo: "fazer", item: "bread", quantidade: Math.min(PAES_POR_VEZ, Math.floor((trigo - dosBichos) / 3)) }]);
			if (r !== "pronto") return r;
		}
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`o pão fica para depois: ${x.message}`);
	}
	try {
		const r = await aliviar(ctx, baus, (i) => i.endsWith("_hoe"), 1);
		if (r === "falta-bau" && await meios.avancar([{ tipo: "ter", item: "chest", quantidade: 1 }]) !== "pronto") return "andou";
		if (r === "falta-bau") await aliviar(ctx, baus, (i) => i.endsWith("_hoe"), 1);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		// O campo está em dia: a entrega não o faz recomeçar.
		ctx.registrar(`a colheita fica comigo por enquanto: ${x.message}`);
	}
	return "pronto";
}

type Planta = Pos & { id: string };
/** O que cada planta dá e com que ela nasce de novo. A beterraba enche pouco: fica para a plantação. */
const DE_COMER: Readonly<Record<string, { item: string; muda: string }>> = {
	wheat: { item: "wheat", muda: TRIGO }, carrots: { item: "carrot", muda: "carrot" }, potatoes: { item: "potato", muda: "potato" },
};
const ALDEAO_PERTO = 32;
const VILA_PERTO = 64;
/** A horta de emergência, fora de qualquer obra. */
interface Horta { dimensao: string; celulas: Pos[]; desde: number }
const HORTA = "horta";
/** Doze pés dão quatro pães por colheita. */
const PES_DA_HORTA = 12;
export const minhaHorta = (ctx: Pick<Contexto, "memoria">, dimensao: string): Horta | undefined => {
	const h = ctx.memoria.guardado<Horta | null>(HORTA);
	return h?.dimensao === dimensao ? h : undefined;
};

/** Baú, cama ou bancada que não são dele: tem alguém morando ali. */
function casaDeOutro(ctx: Contexto, dimensao: string, p: Pos): boolean {
	const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
	return (["bau", "estacao"] as const).some((t) => ctx.memoria.todos(t, dimensao).some((l) => !meus.has(chave(l)) && noPlano(l, p) < 16));
}

/** Fica numa vila de aldeões: há um deles por perto, ou ele se lembra da vila. */
export async function deAldeao(ctx: Contexto, dimensao: string): Promise<(p: Pos) => boolean> {
	const aldeoes = [...(await ctx.corpo.entidades(56, ["passive"])).filter((x) => x.tipo === "villager").map((x) => ({ p: x as Pos, ate: ALDEAO_PERTO })),
		...ctx.memoria.todos("estrutura", dimensao).filter((l) => l.chave === "vila").map((l) => ({ p: l as Pos, ate: VILA_PERTO }))];
	return (p) => aldeoes.some((a) => noPlano(a.p, p) <= a.ate);
}

/** As plantas maduras que ele pode colher: as da equipe, a da horta dele e as de uma vila de aldeões. As outras são de algum jogador. */
export async function plantasMaduras(ctx: Contexto, raio = 6): Promise<Planta[]> {
	const e = await ctx.corpo.estado();
	const vistas = (await ctx.corpo.varrer(raio, Object.keys(DE_COMER), 500)).achados.filter((p) => !intocavel(ctx, e.dimensao, p));
	if (vistas.length === 0) return [];
	const minha = new Set(minhaHorta(ctx, e.dimensao)?.celulas.map((c) => chave(mais(c, 0, 1, 0))));
	const nossas = protegidas(ctx, e.dimensao).filter((c) => !c.dono);
	const deles = await deAldeao(ctx, e.dimensao);
	const pode = vistas.filter((p) => minha.has(chave(p)) || nossas.some((c) => dentroDe(c, p)) || deles(p))
		.sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 200);
	const blocos = pode.length === 0 ? [] : await ctx.corpo.blocos(pode);
	return pode.filter((_, i) => blocos[i]!.id in DE_COMER && lerEstado(blocos[i]!.estado).props.age === MADURO[blocos[i]!.id]);
}

/** Anda de alvo em alvo e trata de uma vez os que o braço alcança. Os que não têm caminho ficam para trás. */
export async function aoAlcance(ctx: Contexto, alvos: readonly Planta[], alcance: number, agir: (perto: Planta[]) => Promise<boolean>): Promise<void> {
	let falta = [...alvos];
	let ruins = 0;
	for (const fim = Date.now() + 90_000; falta.length > 0 && Date.now() < fim && ruins < 4; ) {
		const olho = olhos(await ctx.corpo.estado());
		falta.sort((a, b) => distancia(centro(a), olho) - distancia(centro(b), olho));
		const perto = falta.filter((p) => distancia(centro(p), olho) <= ALCANCE);
		if (perto.length === 0) {
			const alvo = falta[0]!;
			const foi = await irPara(ctx, centro(alvo), { alcance, prazo: 45 + distancia(alvo, olho) }).then(() => true, (x: unknown) => {
				if (!(x instanceof Falha)) throw x;
				return false;
			});
			if (foi && distancia(centro(alvo), olhos(await ctx.corpo.estado())) <= ALCANCE) continue;
			ruins++;
			falta = falta.filter((p) => p !== alvo);
			continue;
		}
		falta = falta.filter((p) => !perto.includes(p));
		if (!(await agir(perto))) return;
	}
}

/** Colhe até `quantas` plantas maduras e planta de novo cada uma. Devolve quantas colheu. */
export async function colherMaduras(ctx: Contexto, plantas: readonly Planta[], quantas: number): Promise<number> {
	let colhidas = 0;
	ctx.registrar(`colhendo ${plantas[0]?.id} maduro em ${texto(plantas[0]!)}`);
	await aoAlcance(ctx, plantas, 2.5, async (perto) => {
		const leva = perto.slice(0, quantas - colhidas);
		const mao = espacoSemDesgaste(await ctx.corpo.inventario());
		if (mao !== undefined) await ctx.corpo.selecionar(mao);
		for (const p of leva) {
			await ctx.corpo.olhar(mais(p, 0.5, 0.3, 0.5));
			await ctx.corpo.quebrar(p);
			await ctx.respirar(60);
		}
		for (const b of (await ctx.corpo.blocos(leva)).filter((x) => !x.ar)) await quebrar(ctx, b);
		await ctx.respirar(500);
		await apanhar(ctx, (id) => leva.some((p) => DE_COMER[p.id]!.item === id || DE_COMER[p.id]!.muda === id), 7);
		await replantar(ctx, leva);
		colhidas += leva.length;
		return colhidas < quantas;
	});
	await sairDaTerraArada(ctx);
	return colhidas;
}

/** Em cima da terra arada, que é mais baixa que um bloco, a bancada iria parar em lugar errado, e um pulo a estragaria. */
async function sairDaTerraArada(ctx: Contexto): Promise<void> {
	const e = await ctx.corpo.estado();
	const chao = pes({ ...e, y: e.y + 0.2 });
	const volta = Array.from({ length: 225 }, (_, i) => mais(chao, i % 15 - 7, -1, Math.floor(i / 15) - 7)).sort((a, b) => noPlano(centro(a), e) - noPlano(centro(b), e)).slice(0, 170);
	const vistos = await ctx.corpo.blocos(volta.flatMap((p) => [p, mais(p, 0, 1, 0), mais(p, 0, 2, 0)]));
	if (vistos[0]?.id !== "farmland") return;
	const [firme] = volta.filter((_, i) => vistos[3 * i]!.altura === 1 && vistos[3 * i]!.id !== "farmland" && vistos[3 * i + 1]!.ar && vistos[3 * i + 2]!.ar);
	// Pode ser a célula ao lado, perto demais para contar como caminhada.
	if (firme && await pisar(ctx, mais(firme, 0, 1, 0), 8)) await centralizar(ctx, mais(firme, 0, 1, 0));
}

/** Põe a muda de volta em cada lugar que ficou vazio. */
async function replantar(ctx: Contexto, onde: readonly Planta[]): Promise<void> {
	const vazios = await ctx.corpo.blocos(onde.flatMap((p) => [p, mais(p, 0, -1, 0)]));
	const falta = onde.filter((_, i) => vazios[2 * i]!.ar && vazios[2 * i + 1]!.id === "farmland");
	await aoAlcance(ctx, falta, 2.5, async (perto) => {
		for (const p of perto) {
			const { muda } = DE_COMER[p.id]!;
			if (((await tenho(ctx)).get(muda) ?? 0) === 0) continue;
			await segurar(ctx, muda);
			await ctx.corpo.usarEm(mais(p, 0, -1, 0));
			await ctx.respirar(60);
		}
		return true;
	});
}

/** Os arbustos com baga madura que não ficam na casa de ninguém. */
export async function bagasMaduras(ctx: Contexto, raio = 6): Promise<Planta[]> {
	const e = await ctx.corpo.estado();
	const vistos = (await ctx.corpo.varrer(raio, ["sweet_berry_bush"], 300)).achados
		.filter((p) => !intocavel(ctx, e.dimensao, p) && !casaDeOutro(ctx, e.dimensao, p)).sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 100);
	const blocos = vistos.length === 0 ? [] : await ctx.corpo.blocos(vistos);
	return vistos.filter((_, i) => blocos[i]!.id === "sweet_berry_bush" && Number(lerEstado(blocos[i]!.estado).props.age) >= 2);
}

/** Colhe as bagas sem quebrar o arbusto, que dá outras. Fica do lado de fora: ele espeta quem anda dentro. */
export async function colherBagas(ctx: Contexto, arbustos: readonly Planta[], quantas: number): Promise<void> {
	const tem = async () => (await tenho(ctx)).get("sweet_berries") ?? 0;
	const alvo = await tem() + quantas;
	const { vida } = await ctx.corpo.estado();
	ctx.registrar(`colhendo bagas em ${texto(arbustos[0]!)}`);
	await aoAlcance(ctx, arbustos, 2, async (perto) => {
		const mao = espacoSemDesgaste(await ctx.corpo.inventario());
		if (mao !== undefined) await ctx.corpo.selecionar(mao);
		for (const p of perto) {
			await ctx.corpo.olhar(centro(p));
			await ctx.corpo.usarEm(p);
			await ctx.respirar(80);
		}
		await ctx.respirar(500);
		return await apanharBagas(ctx, vida) && await tem() < alvo;
	});
}

/** Vida que ele aceita perder numa moita. Um Golem já foi de 18 a 2 andando dentro dela atrás das bagas no chão. */
const ESPINHOS = 4;
/** Pega as bagas caídas pisando ao lado do arbusto, nunca nele. `false`: já se espetou demais, chega. */
async function apanharBagas(ctx: Contexto, vida: number): Promise<boolean> {
	const espetado = async () => { const v = (await ctx.corpo.estado()).vida; return v <= 6 || v <= vida - ESPINHOS; };
	for (const x of (await ctx.corpo.entidades(6, ["item"])).filter((x) => x.item?.id === "sweet_berries")) {
		if (await espetado()) return false;
		const aqui = pes(x);
		const em = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => mais(aqui, dx!, 0, dz!));
		const vistos = await ctx.corpo.blocos(em.flatMap((p) => [p, mais(p, 0, -1, 0)]));
		const livre = em.find((_, i) => vistos[2 * i]!.altura === 0 && vistos[2 * i]!.id !== "sweet_berry_bush" && vistos[2 * i + 1]!.altura > 0);
		if (livre) await pisar(ctx, livre, 4);
	}
	return !(await espetado());
}

/**
 * Sem comida em lugar nenhum: planta trigo num pedaço de terra, de preferência ao lado da água, e lembra onde.
 * Precisa da enxada e das sementes na mochila. Devolve quantos pés pegaram.
 */
export async function semearHorta(ctx: Contexto): Promise<number> {
	const e = await ctx.corpo.estado();
	const agua = await acharAgua(ctx);
	const meio = agua && noPlano(agua, e) < 48 ? agua : mais(pes(e), 0, -1, 0);
	const obras = protegidas(ctx, e.dimensao);
	const volta = Array.from({ length: 81 }, (_, i) => mais(meio, i % 9 - 4, 0, Math.floor(i / 9) - 4)).filter((p) => !obras.some((c) => dentroDe(c, p, 1)));
	const vistos = await ctx.corpo.blocos(volta.flatMap((p) => [p, mais(p, 0, 1, 0)]));
	const serve = volta.filter((_, i) => {
		const cima = vistos[2 * i + 1]!;
		return (ARAVEL.has(vistos[2 * i]!.id) || vistos[2 * i]!.id === "farmland") && (cima.ar || CAPIM.includes(cima.id));
	}).sort((a, b) => noPlano(a, meio) - noPlano(b, meio)).slice(0, Math.min(PES_DA_HORTA, (await tenho(ctx)).get(TRIGO) ?? 0));
	const enxada = [...(await tenho(ctx)).keys()].find((i) => i.endsWith("_hoe"));
	if (serve.length < 3 || !enxada) return 0;
	await aoAlcance(ctx, serve.map((p) => ({ ...mais(p, 0, 1, 0), id: "wheat" })), 2.5, async (perto) => {
		for (const [item, faz] of [[undefined, "quebrar"], [enxada, "usarEm"], [TRIGO, "usarEm"]] as const) {
			if (item && ((await tenho(ctx)).get(item) ?? 0) === 0) continue;
			if (item) await segurar(ctx, item);
			const capim = item ? [] : (await ctx.corpo.blocos(perto)).filter((b) => !b.ar);
			const passar = async () => {
				for (const p of item ? perto : capim) {
					await ctx.corpo[faz](item ? mais(p, 0, -1, 0) : p);
					await ctx.respirar(60);
				}
			};
			await (item === enxada ? semLevantarEscudo(ctx, passar) : passar());
		}
		return true;
	});
	const nasceu = await ctx.corpo.blocos(serve.map((p) => mais(p, 0, 1, 0)));
	const celulas = serve.filter((_, i) => nasceu[i]!.id === "wheat");
	if (celulas.length > 0) ctx.memoria.guardar(HORTA, { dimensao: e.dimensao, celulas, desde: Date.now() } satisfies Horta);
	return celulas.length;
}

/** Sai e deixa a porteira fechada. */
export async function sairDoCampo(ctx: Contexto, cerca: Cerca): Promise<void> {
	const e = await ctx.corpo.estado();
	if (cercado(cerca, pes(e)) || cercado(cerca, e)) await passarPorteira(ctx, cerca, "sair");
	else await fecharPorteira(ctx, cerca);
}
