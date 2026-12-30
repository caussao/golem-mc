import type { Bloco, Corpo, Pos } from "@golem/corpo";
import { hostil } from "./bravos.ts";
import { centro, chave, type Contexto, distancia, Falha, mais, noPlano, pes, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { fazerComOQueTem } from "./ferramenta.ts";
import { descerCavando } from "./galeria.ts";
import { BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { alturaEm, centralizar, irPara } from "./mover.ts";

/** Do outro lado há mais monstros do que ele aguenta sem armadura: este veio fica para depois. */
export class CavernaCheia extends Falha {}

const PEITORAL = /^(?:iron|diamond|netherite)_chestplate$/;
const ESPADA = /^(?:stone|copper|iron|diamond|netherite)_sword$/;
/** Quantos segundos a mais, por peça, vale gastar em um veio enterrado em vez de um que dá para uma caverna. */
const PENA_S = 60;
const PENA_COM_ESPADA_S = 45;

/** Quanto pesa uma caverna para quem está vestido assim. Com peitoral de ferro, nada. */
export async function penaDaCaverna(ctx: Contexto): Promise<number> {
	if ((await ctx.corpo.vestido()).some((p) => PEITORAL.test(p ?? ""))) return 0;
	return [...(await tenho(ctx)).keys()].some((i) => ESPADA.test(i)) ? PENA_COM_ESPADA_S : PENA_S;
}

/** Minério que fica fundo, onde há monstro. */
const FUNDO = /(?:iron|gold|diamond|redstone|lapis|emerald)_ore$/;
/** Antes de ir ao ferro, a espada de pedra: um segundo na bancada que já serviu à picareta. */
export async function garantirEspada(ctx: Contexto, blocos: readonly string[], buscarPedra: (quantas: number) => Promise<void>): Promise<void> {
	if (!blocos.some((b) => FUNDO.test(b))) return;
	const tem = await tenho(ctx);
	const [ids, n] = [[...tem.keys()], (i: string) => tem.get(i) ?? 0];
	if (ids.some((i) => ESPADA.test(i)) || !ids.some((i) => i.endsWith("_pickaxe"))) return;
	if (n("stick") < 1 && !ids.some((i) => i.endsWith("_log") || (i.endsWith("_planks") && n(i) >= 2))) return;
	if (n("cobblestone") < 2) await buscarPedra(2 - n("cobblestone"));
	if (await fazerComOQueTem(ctx, "stone_sword")) ctx.registrar("fiz a espada antes de descer atrás de minério");
}

const TETO = 24;
const naoETeto = /_(?:leaves|log)$/;
const fechado = (b: Bloco | undefined) => b !== undefined && b.carregado && b.altura > 0 && !naoETeto.test(b.id);
const LADOS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

async function ler(ctx: Pick<Contexto, "corpo">, ps: readonly Pos[]): Promise<Bloco[]> {
	const saida: Bloco[] = [];
	for (let i = 0; i < ps.length; i += 400) saida.push(...await ctx.corpo.blocos(ps.slice(i, i + 400)));
	return saida;
}

/** Quais destes pontos têm rocha por cima: ali é escuro a qualquer hora. */
async function cobertos(ctx: Pick<Contexto, "corpo">, ps: readonly Pos[]): Promise<boolean[]> {
	const acima = await ler(ctx, ps.flatMap((p) => Array.from({ length: TETO }, (_, h) => mais(p, 0, h + 1, 0))));
	return ps.map((_, i) => acima.slice(i * TETO, (i + 1) * TETO).some(fechado));
}

/** Os que dão para o ar de uma caverna. Na encosta, com o céu por cima, não conta. */
export async function naCaverna(ctx: Pick<Contexto, "corpo">, minerios: readonly Pos[]): Promise<Set<string>> {
	const lados = await ler(ctx, minerios.flatMap((b) => LADOS.map(([x, y, z]) => mais(b, x, y, z))));
	const ares = lados.flatMap((v, i) => (v.ar ? [{ v, de: minerios[Math.floor(i / LADOS.length)]! }] : []));
	const escuro = await cobertos(ctx, ares.map((a) => a.v));
	return new Set(ares.filter((_, i) => escuro[i]).map((a) => chave(a.de)));
}

/** Em quais destes caminhos, já dentro da rocha, há um vão no meio. */
export async function cruzamCaverna(ctx: Pick<Contexto, "corpo">, linhas: readonly (readonly { p: Pos; fechado: boolean }[])[]): Promise<boolean[]> {
	const vaos = linhas.map((l) => l.slice(Math.max(0, l.findIndex((c) => c.fechado))).find((c) => !c.fechado && l.some((o) => o.fechado))?.p);
	const escuro = await cobertos(ctx, vaos.flatMap((v) => (v ? [v] : [])));
	let n = 0;
	return vaos.map((v) => v !== undefined && escuro[n++]!);
}

const RECUSA_MS = 10 * 60_000;
const RAIO_DA_RECUSA = 8;
const recusados = new WeakMap<Corpo, { p: Pos; dimensao: string; ate: number }[]>();
export function recusarCaverna(ctx: Pick<Contexto, "corpo">, dimensao: string, ...ps: Pos[]): void {
	const vivos = (recusados.get(ctx.corpo) ?? []).filter((r) => r.ate > Date.now());
	recusados.set(ctx.corpo, [...vivos, ...ps.map((p) => ({ p: { x: p.x, y: p.y, z: p.z }, dimensao, ate: Date.now() + RECUSA_MS }))]);
}
export function cavernaRecusada(ctx: Pick<Contexto, "corpo">, dimensao: string, agora = Date.now()): (p: Pos) => boolean {
	const vivos = (recusados.get(ctx.corpo) ?? []).filter((r) => r.dimensao === dimensao && r.ate > agora);
	return (p) => vivos.some((r) => distancia(r.p, p) <= RAIO_DA_RECUSA);
}

/** Dois ou mais a esta distância, e sem armadura ele não passa. */
const PERTO_DELES = 16;
const BANDO = 2;
const VER_MS = 400;
/** O túnel dele cabe nisto; um vão maior é caverna. */
const TUNEL = 40;
const VAO = 4;
const EM_VOLTA: Pos[] = [];
for (let x = -3; x <= 3; x++) for (let y = -2; y <= 3; y++) for (let z = -3; z <= 3; z++) EM_VOLTA.push({ x, y, z });

/** `caverna`: ele já está nela. `parede`: ela está atrás da pedra que ele ia abrir. */
async function vaoPorPerto(ctx: Contexto, p: Pos): Promise<"caverna" | "parede" | undefined> {
	if (!(await cobertos(ctx, [mais(p, 0, 1, 0)]))[0]) return undefined;
	const livres = new Set((await ler(ctx, EM_VOLTA.map((d) => mais(p, d.x, d.y, d.z)))).filter((b) => b.carregado && b.altura === 0).map(chave));
	const meus = new Set([chave(p)]);
	for (let borda = [p]; borda.length > 0;) {
		borda = borda.flatMap((b) => LADOS.map(([x, y, z]) => mais(b, x, y, z))).filter((v) => livres.has(chave(v)) && !meus.has(chave(v)) && meus.add(chave(v)));
	}
	// Com dois blocos de pedra no meio, o próximo que ele quebrar ainda não abre nada.
	const outros = [...livres].filter((c) => { const [x, y, z] = c.split(",").map(Number) as [number, number, number]; return !meus.has(c) && Math.abs(x - p.x) <= 2 && Math.abs(z - p.z) <= 2 && y >= p.y - 1 && y <= p.y + 2; });
	if (meus.size <= TUNEL && outros.length < VAO) return undefined;
	// Na boca do túnel o vão é a rua: só conta o que tem rocha por cima.
	const escuras = async (cs: Iterable<string>) => (await cobertos(ctx, [...cs].map((c) => { const [x, y, z] = c.split(",").map(Number) as [number, number, number]; return { x, y, z }; }))).filter(Boolean).length;
	if (meus.size > TUNEL && await escuras(meus) > TUNEL) return "caverna";
	return outros.length >= VAO && await escuras(outros) >= VAO ? "parede" : undefined;
}

interface Vigia { alvo: Pos; viu: number; partida?: { p: Pos; perto: number; vao: boolean } }
const vigias = new WeakMap<Corpo, Vigia>();

/** Enquanto `ir` não acaba, olha o que há em volta do túnel. */
export async function comVigia(ctx: Contexto, alvo: Pos, ir: () => Promise<void>): Promise<void> {
	// Um minério de passagem, no meio do caminho, também passa por aqui.
	const antes = vigias.get(ctx.corpo);
	vigias.set(ctx.corpo, { alvo, viu: 0 });
	try {
		await ir();
	} finally {
		if (antes) vigias.set(ctx.corpo, antes);
		else vigias.delete(ctx.corpo);
	}
}

/** Um vão escuro logo ali, com monstros: para, tapa e desiste deste veio. Sem vigia, não faz nada. */
export async function espreitar(ctx: Contexto): Promise<void> {
	const v = vigias.get(ctx.corpo);
	if (!v || Date.now() - v.viu < VER_MS) return;
	v.viu = Date.now();
	const deles = (await ctx.corpo.entidades(PERTO_DELES, ["hostile"])).filter((x) => hostil(ctx.corpo, x));
	const p = pes(await ctx.corpo.estado());
	const perto = Math.min(Infinity, ...deles.map((x) => distancia(x, p)));
	const vao = deles.length >= BANDO ? await vaoPorPerto(ctx, p) : undefined;
	v.partida ??= { p, perto, vao: vao !== undefined };
	// Já saiu daqui assim: só o que piora conta, ou ele não iria embora nunca.
	if (!vao || (v.partida.vao && (distancia(p, v.partida.p) < 3 || perto > v.partida.perto - 2))) return;
	await ctx.corpo.parar();
	if (vao === "caverna") await tapar(ctx, p);
	recusarCaverna(ctx, (await ctx.corpo.estado()).dimensao, v.alvo, p);
	throw new CavernaCheia(`caverna com ${deles.length} monstros em ${texto(p)}: deixo este veio e vou a outro`);
}

/** Passar a esta distância de um bando o traz junto. */
const LONGE_DO_BANDO = 8;
const VE_BANDO = 40;
/** Diz se o caminho reto daqui até um ponto passa perto de dois ou mais monstros. */
export async function passaPeloBando(ctx: Contexto, e: Pos): Promise<(p: Pos) => boolean> {
	const deles = (await ctx.corpo.entidades(VE_BANDO, ["hostile"])).filter((x) => hostil(ctx.corpo, x));
	return (p) => {
		const [dx, dy, dz] = [p.x - e.x, p.y - e.y, p.z - e.z];
		const tamanho = Math.max(0.01, dx * dx + dy * dy + dz * dz);
		return deles.filter((x) => {
			const t = Math.min(1, Math.max(0, ((x.x - e.x) * dx + (x.y - e.y) * dy + (x.z - e.z) * dz) / tamanho));
			// Quem já está em cima dele fica para trás em qualquer outro rumo.
			return t > 0 && distancia(x, { x: e.x + dx * t, y: e.y + dy * t, z: e.z + dz * t }) < LONGE_DO_BANDO;
		}).length >= BANDO;
	};
}

/** Mais raso que isto, o caminho direto já é curto. */
const FUNDO_BASTANTE = 4;
/** Mais fundo que isto, a escada inteira custa mais que outro veio. */
const MAIS_FUNDO = 32;
/** A esta distância, sair para a superfície e descer de novo custa mais que ir reto. */
const JA_ALI = 10;
/**
 * Até um veio enterrado, sem passar por caverna: o navegador entraria pela boca aberta dela, que é o caminho mais curto.
 * Vai pela superfície até ali perto e desce por uma escada própria. O que falta, quem chamou completa.
 */
export async function chegarPorCima(ctx: Contexto, alvo: Pos): Promise<void> {
	const e = await ctx.corpo.estado();
	if (distancia(e, alvo) < JA_ALI || (await cobertos(ctx, [mais(pes(e), 0, 1, 0)]))[0]) return;
	const chaoEm = async (x: number, z: number) => {
		const y = Math.floor(Math.max(alturaEm(e.dimensao, { x, z }) ?? e.y, e.y));
		return (await ctx.corpo.blocos(Array.from({ length: 48 }, (_, i) => ({ x, y: y + 20 - i, z })))).find(fechado)?.y;
	};
	const [ax, az] = [Math.floor(alvo.x), Math.floor(alvo.z)];
	const teto = await chaoEm(ax, az);
	if (teto === undefined || teto - alvo.y < FUNDO_BASTANTE || teto - alvo.y > MAIS_FUNDO) return;
	// A escada anda um bloco para cada um que desce, reta, por um dos quatro lados: vai pelo que passa mais longe de um vão.
	const recuo = teto + 1 - alvo.y;
	const lados = await Promise.all([[1, 0], [-1, 0], [0, 1], [0, -1]].map(async ([dx, dz]) => {
		const degraus = Array.from({ length: recuo - 1 }, (_, h) => ({ x: ax + dx! * (h + 1), y: Math.floor(alvo.y) + h + 1, z: az + dz! * (h + 1) }));
		const volta = degraus.slice(0, -2).flatMap((p) => [-2, 0, 2].flatMap((l) => [-2, 0, 2].map((h) => mais(p, dz! * l, h, dx! * l))));
		return { x: ax + dx! * recuo, z: az + dz! * recuo, vaos: (await ler(ctx, volta)).filter((b) => b.altura === 0).length };
	}));
	const longe = (l: { x: number; z: number }) => noPlano({ ...l, y: 0 }, e);
	const { x, z } = lados.sort((a, b) => a.vaos - b.vaos || longe(a) - longe(b))[0]!;
	const chao = await chaoEm(x, z);
	if (chao === undefined || chao < alvo.y) return;
	await irPara(ctx, { x: x + 0.5, y: chao + 1, z: z + 0.5 }, { alcance: 1.5, prazo: 60 + longe({ x, z }) });
	for (let vez = 0; vez < 3 && pes(await ctx.corpo.estado()).y > alvo.y; vez++) if (!(await descerCavando(ctx, centro(alvo)))) return;
}

/** Fecha os quatro lados, começando pelo de quem está mais perto. */
async function tapar(ctx: Contexto, p: Pos): Promise<void> {
	// Na beira do bloco, o corpo dele ocupa a célula do lado, e o servidor recusa a tampa.
	await centralizar(ctx, p);
	const [bicho] = await ctx.corpo.entidades(PERTO_DELES, ["hostile"]);
	const lados = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => mais(p, x!, 0, z!));
	if (bicho) lados.sort((a, b) => distancia(a, bicho) - distancia(b, bicho));
	for (const c of lados.flatMap((l) => [l, mais(l, 0, 1, 0)])) {
		const [b] = await ctx.corpo.blocos([c]);
		if (!b?.ar) continue;
		const tem = await tenho(ctx);
		const material = BLOCOS_COMUNS.find((i) => (tem.get(i) ?? 0) > 0);
		if (!material) return;
		await colocar(ctx, c, material);
	}
}
