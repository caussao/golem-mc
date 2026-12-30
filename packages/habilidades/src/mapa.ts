import type { Entidade, Pos, Varredura } from "@golem/corpo";
import type { BichoDoMapa, Mapa, PedacoLido, PedacoNovo } from "@golem/memoria";
import { biomasDe, COMIDAS, FONTES } from "@golem/planejador";
import { noMeuCercado } from "./cercas.ts";
import { type Contexto, distancia, noModoJusto, noPlano, serve } from "./contexto.ts";
import { intocavel } from "./protegidas.ts";
import { comBando } from "./saqueadores.ts";

type ComMapa = Pick<Contexto, "memoria" | "equipe" | "evitar" | "atlas">;
type Aqui = Pos & { dimensao: string };

/** O da equipe ou, para quem joga sozinho, o da memória dele. */
export const mapaDe = (ctx: Pick<Contexto, "memoria" | "equipe">): Mapa => ctx.equipe?.mapa ?? ctx.memoria.mapa;

// ---- o que ele anota ao passar ----

/** O mapa ajuda, mas ninguém larga o serviço porque o arquivo estava ocupado. */
async function semParar(ctx: Pick<Contexto, "registrar">, fazer: () => unknown): Promise<void> {
	try {
		await fazer();
	} catch (x) {
		ctx.registrar(`mapa: ${(x as Error).message}`);
	}
}

/** Até onde ele enxerga qualquer bicho solto. Sem raio-X, só o que está à vista: conta bem menos. */
export const VE_BICHOS = 96;
const VE_BICHOS_JUSTO = 40;
/** O pedaço medido há menos que isto não é medido de novo: o chão quase não muda. */
const MEDIDO_VALE_MS = 15 * 60_000;
/** Posições lidas por vez, no máximo: cinco pedidos à ponte, no mesmo quadro do jogo. */
const POSICOES = 1000;
const COLUNAS = [[3, 3], [12, 4], [4, 12], [12, 12]] as const;
/** O mar e os rios: sem altura conhecida, a superfície deve estar por aqui. */
const NIVEL_DO_MAR = 62;
const CHAO: Readonly<Record<string, string>> = {
	sand: "sand", red_sand: "red_sand", gravel: "gravel", clay: "clay", water: "water", lava: "lava", snow: "snow", snow_block: "snow", powder_snow: "snow", ice: "ice", packed_ice: "ice", blue_ice: "ice",
	kelp: "water", kelp_plant: "water", seagrass: "water", tall_seagrass: "water", bubble_column: "water",
};
const AREIAS = ["sand", "red_sand"];
const medidos = new WeakMap<object, Map<string, number>>();

/**
 * O chão de cada pedaço novo, por cinco colunas lidas em volta da altura que a varredura já dá. A ponte não diz qual é o
 * bloco de cima; perguntar por estes poucos custa um quadro do jogo, e só uma vez por pedaço.
 */
async function medirChao(ctx: Contexto, v: Varredura, e: Pos): Promise<Map<string, Pick<PedacoNovo, "topo" | "chao">>> {
	const saida = new Map<string, Pick<PedacoNovo, "topo" | "chao">>();
	if (v.dimensao === "the_nether") return saida;
	const agora = Date.now(), ja = medidos.get(ctx.memoria) ?? new Map<string, number>();
	medidos.set(ctx.memoria, ja);
	if (ja.size > 20_000) ja.clear();
	const nome = (p: { cx: number; cz: number }) => `${v.dimensao}:${p.cx},${p.cz}`;
	const novos = v.pedacos.filter((p) => agora - (ja.get(nome(p)) ?? 0) >= MEDIDO_VALE_MS)
		.sort((a, b) => Math.hypot(a.cx * 16 + 8 - e.x, a.cz * 16 + 8 - e.z) - Math.hypot(b.cx * 16 + 8 - e.x, b.cz * 16 + 8 - e.z));
	if (novos.length === 0) return saida;
	const pedir: Pos[] = [], colunas: { p: (typeof novos)[number]; meio: boolean; de: number; n: number }[] = [];
	const escolhidos: typeof novos = [];
	for (const p of novos) {
		if (pedir.length + 27 > POSICOES) break;
		escolhidos.push(p);
		const topo = p.y === undefined ? NIVEL_DO_MAR : p.y - 1;
		for (const [i, [x, z]] of ([[8, 8], ...COLUNAS] as const).entries()) {
			const ys = i === 0 ? [topo + 1, topo, topo - 1] : [topo + 3, topo + 2, topo + 1, topo, topo - 1, topo - 2];
			colunas.push({ p, meio: i === 0, de: pedir.length, n: ys.length });
			for (const y of ys) pedir.push({ x: p.cx * 16 + x, y, z: p.cz * 16 + z });
		}
	}
	const partes = Array.from({ length: Math.ceil(pedir.length / 200) }, (_, i) => pedir.slice(i * 200, (i + 1) * 200));
	const [lidos, areia] = await Promise.all([
		Promise.all(partes.map((ps) => ctx.corpo.blocos(ps))).then((r) => r.flat()),
		// Uma faixa estreita de praia passa entre as colunas: a areia à mostra também conta.
		ctx.corpo.varrer(v.raio, AREIAS, 200),
	]);
	const contas = new Map<string, { chao: Record<string, number>; colunas: number; topo?: string }>(), chegaram = new Set<object>();
	for (const c of colunas) {
		const conta = contas.get(nome(c.p)) ?? { chao: {}, colunas: 0 };
		contas.set(nome(c.p), conta);
		const bs = lidos.slice(c.de, c.de + c.n).filter((b) => b?.carregado);
		if (bs.length > 0) chegaram.add(c.p);
		// De cima para baixo: o que não é ar, folha, tronco nem mato. A camada de neve conta, e o chão é o que está debaixo dela.
		const cheio = bs.findIndex((b) => !b.ar && !/_leaves$|_log$|_wood$/.test(b.id) && (b.id in CHAO || b.altura >= 0.9));
		// Já começa dentro do morro: esta coluna é mais alta do que se leu, e não diz nada.
		if (cheio < 0 || (cheio === 0 && !c.meio && !(bs[0]!.id in CHAO))) continue;
		const id = bs[cheio]!.id;
		conta.colunas++;
		if (CHAO[id]) conta.chao[CHAO[id]] = (conta.chao[CHAO[id]] ?? 0) + 1;
		if (c.meio) conta.topo = CHAO[id] ?? id;
	}
	const alturas = new Map(v.pedacos.map((p) => [nome(p), p.y ?? NIVEL_DO_MAR]));
	for (const a of areia?.achados ?? []) {
		const n = nome({ cx: Math.floor(a.x / 16), cz: Math.floor(a.z / 16) }), conta = contas.get(n);
		// Debaixo d'água ou numa caverna ela não serve de fonte.
		if (conta && AREIAS.includes(a.id) && a.exposto && a.y >= NIVEL_DO_MAR && a.y >= alturas.get(n)! - 6) conta.chao[a.id] ??= 0.2;
	}
	for (const p of escolhidos) {
		const conta = contas.get(nome(p))!;
		if (chegaram.has(p)) ja.set(nome(p), agora);
		if (conta.colunas === 0) continue;
		saida.set(`${p.cx},${p.cz}`, { ...(conta.topo ? { topo: conta.topo } : {}), chao: Object.fromEntries(Object.entries(conta.chao).map(([k, n]) => [k, Math.max(1, Math.min(100, Math.round((100 * n) / conta.colunas)))])) });
	}
	return saida;
}

/** Até onde, em volta dele, o terreno já tinha chegado. Logo depois de um /tp a varredura vem com buracos, ou vazia. */
export function terrenoAte(v: Varredura, e: { x: number; z: number }): number {
	const tem = new Set(v.pedacos.map((p) => `${p.cx},${p.cz}`)), x = Math.floor(e.x / 16), z = Math.floor(e.z / 16);
	let ate = v.raio * 16;
	for (let cx = x - v.raio; cx <= x + v.raio; cx++) for (let cz = z - v.raio; cz <= z + v.raio; cz++) {
		if (!tem.has(`${cx},${cz}`)) ate = Math.min(ate, Math.hypot(Math.max(cx * 16 - e.x, 0, e.x - cx * 16 - 16), Math.max(cz * 16 - e.z, 0, e.z - cz * 16 - 16)));
	}
	return ate;
}

/** Põe no mapa de todos o que ele acabou de varrer e os bichos soltos que viu. */
export async function anotarNoMapa(ctx: Contexto, v: Varredura, bichos: readonly Entidade[]): Promise<void> {
	await semParar(ctx, () => anotar(ctx, v, bichos));
}
async function anotar(ctx: Contexto, v: Varredura, bichos: readonly Entidade[]): Promise<void> {
	const e = await ctx.corpo.estado(), mapa = mapaDe(ctx), chao = await medirChao(ctx, v, e);
	const olho = noModoJusto(ctx) ? VE_BICHOS_JUSTO : VE_BICHOS, chegou = terrenoAte(v, e);
	// Onde o terreno ainda não chegou, a falta de bicho não quer dizer nada.
	const ve = chegou >= v.raio * 16 ? olho : Math.min(olho, chegou);
	mapa.anotar(v.dimensao, v.pedacos.map((p): PedacoNovo => {
		const troncos = Object.fromEntries(Object.entries(p.contagem).filter(([id]) => /_(?:log|stem)$/.test(id) && !id.startsWith("stripped_")));
		return { cx: p.cx, cz: p.cz, y: p.y, bioma: p.bioma, ...chao.get(`${p.cx},${p.cz}`), ...(v.parcial && Object.keys(troncos).length === 0 ? {} : { troncos }) };
	}), (p) => Math.hypot(p.cx * 16 + 8 - e.x, p.cz * 16 + 8 - e.z) <= ve);
	// Ovelha no cercado de alguém não diz onde nasce ovelha.
	mapa.anotarBichos(v.dimensao, e, ve, bichos.filter((b) => b.especie === "passive" && noPlano(b, e) <= olho && !intocavel(ctx, v.dimensao, b) && !noMeuCercado(ctx, v.dimensao, b))
		.map((b) => ({ especie: b.tipo, x: b.x, y: b.y, z: b.z, n: 1 })));
}

/** Ele acabou de abater este. */
export const anotarAbate = (ctx: Contexto, especie: string, onde: Pos): Promise<void> =>
	semParar(ctx, async () => mapaDe(ctx).abateu((await ctx.corpo.estado()).dimensao, especie, onde));

// ---- onde procurar ----

export interface Destino {
	x: number; z: number; y?: number; distancia: number;
	/** De onde vem o palpite: `visto` está lá; `abate` já teve; `fronteira` é bioma certo por olhar; `atlas` vem da seed; `novo` ninguém viu. */
	como: "visto" | "abate" | "fronteira" | "atlas" | "novo";
	chave: string;
	/** Chance de achar, de 0 a 1, e quanto ela vale por bloco andado. */
	certeza: number; nota: number;
	motivo: string;
}
export interface OndeProcurar {
	/** Em volta de onde se procura, e até onde. Sem isto, em volta dele. */
	casa?: Pos | undefined; teto?: number | undefined;
	/** Até onde se vai pelo que alguém viu ou a seed garante; `teto` fica só para os palpites. */
	sabidoAte?: number | undefined;
	/** Só o que fica mais longe de casa que isto. */
	fora?: number | undefined;
	/** O que foi visto depois disto serve mesmo perto de casa. */
	desde?: number | undefined;
	/** Biomas certos, se quem chama sabe melhor. */
	biomas?: readonly string[] | undefined;
	/** Aonde ele já foi nesta busca. */
	olhados?: readonly (readonly [number, number])[] | undefined;
	/** Quem acabou de achar um olha primeiro ali em volta. */
	aquiPerto?: boolean | undefined;
	limite?: number | undefined;
	aceitar?: ((d: Destino) => boolean) | undefined;
}

/** As voltas em torno de casa: a que distância e quantos pontos cada uma tem. */
export const VOLTAS = [[100, 6], [200, 10], [300, 14], [420, 16], [560, 20], [720, 24]] as const;
/** De um ponto ele olha uns oitenta blocos em volta. */
const VISTA = 80;
/** Chegar, olhar e escolher de novo custa como andar isto. */
const CUSTO_FIXO = 40;
/** Mais perto que isto ele já o teria visto. */
const JA_VERIA = 48;
/** O que alguém olhou há menos que isto não se olha de novo. */
export const OLHADO_VALE_MS = 20 * 60_000;
const HORA = 3_600_000;
/**
 * Chance, por pedaço, de haver ali o que se procura: no bioma certo, sem saber o bioma e no bioma errado. Um pouco abaixo da
 * verdade, de propósito: quem aposta e perde ainda tem de voltar, e um rebanho sabido a 330 blocos perdia para um campo a 80.
 */
const CHANCE = { certo: 0.003, talvez: 0.0015, errado: 0.0003 };
const CHANCE_MINIMA = 0.02;
/** O bioma que a seed garante tem o capim; a ovelha, só às vezes. Um rebanho visto a 300 blocos vale mais que o campo ao lado. */
const BIOMA_NAO_E_BICHO = 0.3;
const LEMBRADO_LONGE = 2500;
const PALPITE_LONGE = 1000;
const MAR = /ocean/;

const DO_CHAO = /^(?:sand|red_sand|gravel|clay|water|lava|snow|ice)$/;
/** O que o alvo é no mundo: bichos, ou blocos. Aceita o item, o bloco, o bicho e a busca por "comida". */
export function alvosDe(alvo: string): { bichos: string[]; blocos: string[] } {
	if (alvo === "comida") return { bichos: [...new Set(FONTES.filter((f) => f.tipo === "mob" && `cooked_${f.item}` in COMIDAS).flatMap((f) => f.de))], blocos: [] };
	const f = FONTES.find((x) => x.item === alvo) ?? (/_wool$/.test(alvo) ? FONTES.find((x) => x.item === "white_wool") : undefined);
	if (f?.tipo === "mob") return { bichos: [...f.de], blocos: [] };
	const bicho = FONTES.some((x) => x.tipo === "mob" && x.de.includes(alvo));
	return bicho ? { bichos: [alvo], blocos: [] } : { bichos: [], blocos: [...f?.de ?? [alvo]] };
}

/** "há 12 min". */
export function haQuanto(quando: number, agora = Date.now()): string {
	const min = Math.max(0, Math.round((agora - quando) / 60_000));
	return min < 1 ? "agora há pouco" : min < 90 ? `há ${min} min` : min < 48 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`;
}
/** "Golem2 viu" ou, se foi ele mesmo, "eu vi". */
const quem = (ctx: Pick<Contexto, "memoria" | "equipe">, de: string, fez: "viu" | "abateu") => (de === mapaDe(ctx).nome ? `eu ${fez === "viu" ? "vi" : "abati"}` : `${de} ${fez}`);

/** Quanto se aposta num lugar em que a espécie já foi vista. Bicho manso não some sozinho: só sai dali abatido. */
function chanceDoBicho(b: BichoDoMapa, agora: number): number {
	if (b.restam > 0) return Math.min(0.92, 0.65 + b.restam * 0.09) * 0.5 ** ((agora - b.visto) / (48 * HORA));
	if (b.vazio > 0 && agora - b.vazio < OLHADO_VALE_MS) return 0;
	// Renasce pouco, mas onde pastava um rebanho o capim é o mesmo, e em volta costuma haver outro.
	return Math.min(0.35, 0.18 + 0.02 * b.maior + ((agora - Math.max(b.vazio, b.abatido)) / (6 * HORA)) * 0.1);
}

function motivoDoBicho(ctx: ComMapa, b: BichoDoMapa, agora: number): string {
	if (b.abatidos > 0 && b.abatido >= b.visto) return `${quem(ctx, b.de, "abateu")} ${b.abatidos} aqui ${haQuanto(b.abatido, agora)}${b.restam > 0 ? `, e ${b.restam === 1 ? "ficou 1" : `ficaram ${b.restam}`}` : ""}`;
	const viu = `${quem(ctx, b.de, "viu")} ${b.restam || b.maior} aqui ${haQuanto(b.visto, agora)}`;
	return b.abatidos > 0 ? `${viu}, e ali já se abateram ${b.abatidos}` : viu;
}

/** Os lugares que colegas olharam há pouco ou vão olhar, desta busca (`iguais`) e das outras. */
function dosColegas(ctx: ComMapa, dimensao: string, alvo: string, agora: number): { iguais: [number, number][]; outros: [number, number][] } {
	const r = { iguais: [] as [number, number][], outros: [] as [number, number][] };
	for (const k of ctx.equipe?.alheias().keys() ?? []) {
		const [tipo, d, a, x, z, quando] = k.split(":");
		if (tipo === "busca" && d === dimensao && agora - Number(quando) < OLHADO_VALE_MS) r[a === alvo ? "iguais" : "outros"].push([Number(x), Number(z)]);
	}
	return r;
}

/**
 * Os melhores lugares para ir atrás de `alvo`, do que mais vale ao que menos: a chance de achar dividida pelo que se anda.
 * Conta o que qualquer Golem já viu, abateu ou olhou à toa, o que um colega está indo olhar agora, o perigo e, se houver, a seed.
 * Não anda nem pergunta nada ao jogo.
 */
export function ondeProcurar(ctx: ComMapa, alvo: string, perto: Aqui, o: OndeProcurar = {}): Destino[] {
	const { teto = 640, fora = 0, desde = Infinity, olhados = [], limite = 5 } = o, longeSabido = Math.max(teto, o.sabidoAte ?? 0), casa = o.casa ?? perto, { dimensao } = perto, mapa = mapaDe(ctx), agora = Date.now();
	const { bichos, blocos } = alvosDe(alvo), certos = new Set(o.biomas?.length ? o.biomas : biomasDe(alvo)), deles = dosColegas(ctx, dimensao, alvo, agora);
	const agua = alvo === "water" || blocos.includes("water");
	const longeDe = (p: { x: number; z: number }) => Math.hypot(p.x - casa.x, p.z - casa.z), ate = (p: { x: number; z: number }) => Math.hypot(p.x - perto.x, p.z - perto.z);
	const pertoDe = (ps: readonly (readonly [number, number])[], p: { x: number; z: number }, raio: number) => ps.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < raio);
	const saida: Destino[] = [];
	const por = (d: Omit<Destino, "distancia" | "nota">, quando = 0) => {
		const longe = longeDe(d), distancia = ate(d);
		if (d.certeza < CHANCE_MINIMA || longe > (/^(?:visto|abate|atlas)$/.test(d.como) ? longeSabido : teto) || (longe < fora && quando < desde)) return;
		if (comBando(ctx, { x: d.x, z: d.z, dimensao }) || !serve(ctx as Contexto, { chave: d.chave, x: d.x, z: d.z, dimensao })) return;
		const perigo = ctx.memoria.perigoEm({ x: d.x, y: d.y ?? 64, z: d.z, dimensao });
		const custo = distancia + CUSTO_FIXO + (o.aquiPerto ? longe / 2 : 0);
		const pronto = { ...d, distancia, nota: d.certeza / custo / (1 + perigo) };
		if (!o.aceitar || o.aceitar(pronto)) saida.push(pronto);
	};
	// Por uma lembrança vale ir longe; palpite, só até aqui.
	const raio = Math.min(teto, PALPITE_LONGE);
	const lado = Math.min(longeSabido, PALPITE_LONGE) + VISTA, area = { x0: casa.x - lado, z0: casa.z - lado, x1: casa.x + lado, z1: casa.z + lado };
	const conhecidos = mapa.pedacos(dimensao, area), porPedaco = new Map(conhecidos.map((p) => [`${p.cx},${p.cz}`, p]));

	// 1. O que está visto. Numa região de 64 blocos basta ir ao pedaço que tem mais.
	const noMapa = blocos.filter((b) => DO_CHAO.test(b) || /_(?:log|stem)$/.test(b));
	const quanto = (p: PedacoLido) => noMapa.reduce((s, b) => s + (p.tem[b] ?? 0), 0);
	if (noMapa.length > 0) {
		const melhores = new Map<string, PedacoLido>();
		for (const p of longeSabido > PALPITE_LONGE ? mapa.comIsto(dimensao, noMapa) : conhecidos) {
			const n = quanto(p), regiao = `${p.cx >> 2},${p.cz >> 2}`;
			if (n > 0 && n > (melhores.has(regiao) ? quanto(melhores.get(regiao)!) : 0)) melhores.set(regiao, p);
		}
		for (const p of melhores.values()) {
			const onde = { x: p.cx * 16 + 8, z: p.cz * 16 + 8 }, chave = noMapa.find((b) => p.tem[b])!;
			if (ate(onde) < JA_VERIA || pertoDe(olhados, onde, 40)) continue;
			por({ ...onde, ...(p.y === undefined ? {} : { y: p.y }), como: "visto", chave, certeza: Math.min(0.95, 0.6 + quanto(p) / 60) * 0.5 ** ((agora - p.visto) / (72 * HORA)) * (pertoDe(deles.iguais, onde, 40) ? 0.6 : 1), motivo: `${quem(ctx, p.de, "viu")} ${chave} aqui ${haQuanto(p.visto, agora)}` }, p.visto);
		}
	}
	// O que não é da superfície, como minério e cana, está na memória de lugares, que já é de todos.
	if (blocos.length > 0) for (const l of ctx.memoria.buscar({ tipo: "recurso", chaves: blocos, perto, limite: 4, raio: Math.min(LEMBRADO_LONGE, longeSabido + noPlano(casa, perto)), aceitar: (l) => l.dados.agua !== true && ate(l) >= JA_VERIA && !pertoDe(olhados, l, 40) }))
		if (!saida.some((d) => noPlano(d as Pos, l) < 48)) por({ x: l.x, y: l.y, z: l.z, como: "visto", chave: l.chave, certeza: 0.9 * l.confianca, motivo: `${l.chave} visto aqui ${haQuanto(l.vistoUltimo, agora)}` }, l.vistoUltimo);

	// 2. Onde a espécie foi vista ou abatida.
	const rebanhos = bichos.length === 0 ? [] : mapa.bichos(dimensao, bichos);
	for (const um of rebanhos) {
		// As regiões têm borda, e o rebanho não: o que está dos dois lados dela é um só.
		const juntos = rebanhos.filter((x) => x.especie === um.especie && noPlano(x, um) < 40), soma = (de: (x: BichoDoMapa) => number) => juntos.reduce((s, x) => s + de(x), 0);
		if (juntos.some((x) => x.restam > um.restam)) continue;
		const b = { ...um, restam: soma((x) => x.restam), maior: soma((x) => x.maior), abatidos: soma((x) => x.abatidos), abatido: Math.max(...juntos.map((x) => x.abatido)), visto: Math.max(...juntos.map((x) => x.visto)) };
		if (ate(b) < JA_VERIA || pertoDe(olhados, b, 40) || intocavel(ctx, dimensao, b) || noMeuCercado(ctx, dimensao, b)) continue;
		// Dois atrás do mesmo rebanho pequeno: o segundo chega e não há mais nada.
		if (b.restam < 6 && pertoDe(deles.iguais, b, 56)) continue;
		const vale = chanceDoBicho(b, agora);
		por({ x: b.x, y: b.y, z: b.z, como: b.restam > 0 ? "visto" : "abate", chave: b.especie, certeza: vale, motivo: motivoDoBicho(ctx, b, agora) }, b.visto);
	}

	// 3 a 5. O que falta olhar: quanto cada ponto mostraria de novo, pesado pelo bioma.
	const passou = [...olhados, ...deles.iguais, ...deles.outros];
	/** Aquilo teria sido anotado por quem passou? Bicho só se vê de perto; chão e árvore, de longe. */
	const olhou = (p: PedacoLido) => (noMapa.length > 0 ? p.visto : p.bichos);
	const regioes = new Map<string, string[]>();
	const biomaDaRegiao = (x: number, z: number): string[] => {
		const k = `${Math.floor(x / 64)},${Math.floor(z / 64)}`;
		let r = regioes.get(k);
		if (!r) regioes.set(k, (r = ctx.memoria.naCelula(dimensao, "bioma", k).map((l) => l.chave)));
		return r;
	};
	const daSeed = new Map<string, string | undefined>();
	const pelaSeed = (x: number, z: number) => {
		const k = `${Math.floor(x / 32)},${Math.floor(z / 32)}`;
		if (ctx.atlas && !daSeed.has(k)) daSeed.set(k, ctx.atlas.biomaEm(x, z, dimensao));
		return daSeed.get(k);
	};
	/** Terreno visto não muda; bicho anda, e o que alguém já olhou volta a valer aos poucos. */
	const falta = (p: PedacoLido | undefined) => {
		if (!p || olhou(p) === 0) return 1;
		const idade = agora - olhou(p);
		return noMapa.length > 0 || idade < OLHADO_VALE_MS ? 0 : Math.min(1, 0.1 + idade / (4 * HORA));
	};
	const chances = new Map<string, { n: number; bioma?: string | undefined }>();
	/** O que um pedaço ainda pode mostrar, e o bioma dele, visto ou da seed. */
	const chance = (cx: number, cz: number) => {
		const k = `${cx},${cz}`, ja = chances.get(k);
		if (ja) return ja;
		const p = porPedaco.get(k), x = cx * 16 + 8, z = cz * 16 + 8;
		let r: { n: number; bioma?: string | undefined };
		const lembrados = p ? [] : biomaDaRegiao(x, z);
		if (passou.length > 0 && pertoDe(passou, { x, z }, 64)) r = { n: 0 };
		// De antes do mapa: a região inteira já estava na memória, e árvore ou minério também estaria.
		else if (!p && blocos.length > 0 && !blocos.some((b) => DO_CHAO.test(b)) && lembrados.length > 0) r = { n: 0 };
		else {
			const sabido = p?.bioma ?? lembrados.find((b) => certos.has(b)) ?? lembrados[0] ?? pelaSeed(x, z);
			// Ao lado do que se viu, o mais provável é o bioma continuar.
			const bioma = sabido ?? [[-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2], [0, 2]].map(([i, j]) => porPedaco.get(`${cx + i!},${cz + j!}`)?.bioma).find((b) => b !== undefined);
			const base = bioma === undefined || certos.size === 0 ? CHANCE.talvez : certos.has(bioma) ? CHANCE.certo : CHANCE.errado;
			const mar = !agua && bioma !== undefined && MAR.test(bioma);
			// Onde pasta um rebanho pastam outros.
			const vizinho = rebanhos.some((b) => Math.hypot(b.x - x, b.z - z) < 128) ? 2 : 1;
			r = { n: mar ? 0 : base * falta(p) * vizinho, bioma };
		}
		chances.set(k, r);
		return r;
	};
	const olhar = (q: { x: number; z: number }) => {
		let soma = 0, doCerto = 0, mar = 0, n = 0;
		const c = Math.ceil(VISTA / 16), cx = Math.floor(q.x / 16), cz = Math.floor(q.z / 16), nomes = new Map<string, number>();
		for (let i = -c; i <= c; i++) for (let j = -c; j <= c; j++) {
			if (Math.hypot(i, j) * 16 > VISTA) continue;
			const p = chance(cx + i, cz + j);
			n++;
			soma += p.n;
			if (p.bioma && MAR.test(p.bioma)) mar++;
			if (p.bioma && certos.has(p.bioma) && p.n > 0) {
				doCerto += p.n;
				nomes.set(p.bioma, (nomes.get(p.bioma) ?? 0) + p.n);
			}
		}
		return { certeza: 1 - Math.exp(-soma), certo: doCerto > soma / 2, mar: mar / n, bioma: [...nomes].sort((a, b) => b[1] - a[1])[0]?.[0] };
	};
	const passo = raio > 500 ? 96 : 64;
	for (let x = Math.ceil((casa.x - raio) / passo) * passo; x <= casa.x + raio; x += passo) for (let z = Math.ceil((casa.z - raio) / passo) * passo; z <= casa.z + raio; z += passo) {
		const q = { x: x + 8, z: z + 8 };
		if (longeDe(q) > raio || longeDe(q) < fora || ate(q) < 32 || (passou.length > 0 && pertoDe(passou, q, 56))) continue;
		const v = olhar(q);
		if (!v.certo || !v.bioma || (v.mar > 0.4 && !agua)) continue;
		// Só o que alguém viu de longe ou a seed diz: a fronteira do bioma certo.
		por({ ...q, como: "fronteira", chave: v.bioma, certeza: v.certeza, motivo: `${v.bioma} que ninguém olhou ainda` });
	}
	// O bioma certo que alguém lembra, de antes do mapa: o que há lá dentro ninguém mediu.
	if (certos.size > 0) for (const l of ctx.memoria.buscar({ tipo: "bioma", chaves: [...certos], perto, limite: 2, raio: teto + noPlano(casa, perto), aceitar: (l) => ate(l) >= JA_VERIA && longeDe(l) >= fora && longeDe(l) <= teto && !pertoDe(passou, l, 56) && !mapa.pedaco(dimensao, l) }))
		por({ x: l.x, y: l.y, z: l.z, como: "fronteira", chave: l.chave, certeza: 0.4, motivo: `há ${l.chave} aqui` });
	if (ctx.atlas) for (const a of ctx.atlas.procurar(alvo, { x: perto.x, z: perto.z, dimensao }, longeSabido + noPlano(casa, perto), 8)) {
		const p = porPedaco.get(`${Math.floor(a.x / 16)},${Math.floor(a.z / 16)}`);
		// Alguém já esteve lá e não viu: a seed não sabe o que foi tirado.
		if (ate(a) < JA_VERIA || pertoDe(passou, a, 40) || (p && (noMapa.length > 0 ? quanto(p) === 0 && olhou(p) > 0 : agora - p.bichos < OLHADO_VALE_MS))) continue;
		por({ x: a.x, z: a.z, ...(a.y === undefined ? {} : { y: a.y }), como: "atlas", chave: a.chave, certeza: Math.min(1, a.certeza) * (bichos.length > 0 ? BIOMA_NAO_E_BICHO * falta(p) : 0.7), motivo: `pela seed há ${a.chave} aqui` });
	}
	// Terreno que ninguém viu: da volta mais curta para a mais longa. Em linha reta ele acabava a dois mil blocos dali.
	for (const [raio, pontos] of VOLTAS) {
		if (raio > teto || raio < fora) continue;
		const antes = saida.length;
		for (let i = 0; i < pontos; i++) {
			const a = (i * 2 * Math.PI) / pontos, q = { x: casa.x + Math.cos(a) * raio, z: casa.z + Math.sin(a) * raio };
			// Onde ele já está não há para onde ir.
			if (ate(q) < 32 || (passou.length > 0 && pertoDe(passou, q, 40))) continue;
			const v = olhar(q);
			if (v.mar > 0.4 && !agua) continue;
			por({ ...q, como: v.certo ? "fronteira" : "novo", chave: v.bioma ?? "terreno", certeza: v.certeza, motivo: v.certo ? `${v.bioma} que ninguém olhou ainda` : `a ${raio} blocos de casa, terreno que ninguém olhou` });
		}
		if (saida.length > antes && !o.aquiPerto) break;
	}
	saida.sort((a, b) => b.nota - a.nota);
	// Palpite que falha custa a volta: só passa na frente do que alguém viu se, contando essa volta, ainda se anda menos.
	const sabido = saida.find((d) => d.como === "visto" && d.certeza >= 0.6);
	if (sabido) {
		const vale = (d: Destino) => d.como === "visto" || d.distancia + (1 - d.certeza) * noPlano(d as Pos, sabido as Pos) < sabido.distancia;
		const i = saida.indexOf(sabido), antes = saida.slice(0, i);
		saida.splice(0, i + 1, ...antes.filter(vale), sabido, ...antes.filter((d) => !vale(d)));
	}
	return saida.slice(0, limite);
}

/** Apareceu, no caminho, o que ele ia procurar mais longe? Serve de `basta` para `irPara`. */
export async function atento(ctx: Contexto, alvo: string): Promise<(e: Aqui) => Promise<boolean>> {
	const { bichos, blocos } = alvosDe(alvo), chao = blocos.filter((b) => DO_CHAO.test(b) && b !== "water");
	const la = async () => (bichos.length === 0 ? [] : await ctx.corpo.entidades(64)).filter((x) => bichos.includes(x.tipo));
	// Os que já estavam à vista não serviram: não é por eles que ele para.
	const antes = new Set((await la()).map((x) => x.uuid)), desde = Date.now();
	const area = (e: Pos) => ({ x0: e.x - 56, z0: e.z - 56, x1: e.x + 56, z1: e.z + 56 });
	const tem = (e: Aqui) => (chao.length === 0 ? [] : mapaDe(ctx).pedacos(e.dimensao, area(e)).filter((p) => chao.some((b) => (p.tem[b] ?? 0) >= 20)));
	const sabidos = new Set(tem(await ctx.corpo.estado()).map((p) => `${p.cx},${p.cz}`));
	let quando = 0;
	return async (e) => {
		if (Date.now() - quando < 2_500) return false;
		quando = Date.now();
		if (tem(e).some((p) => p.visto >= desde - 1000 && !sabidos.has(`${p.cx},${p.cz}`))) return true;
		return (await la()).some((x) => !antes.has(x.uuid) && distancia(x, e) < 64 && Math.abs(x.y - e.y) < 20 && !comBando(ctx, { ...x, dimensao: e.dimensao }) && !intocavel(ctx, e.dimensao, x) && !noMeuCercado(ctx, e.dimensao, x) && !ctx.equipe?.alheias().has(`bicho:${x.uuid}`));
	};
}

// ---- o resumo para a IA ----

const RUMOS = ["leste", "sudeste", "sul", "sudoeste", "oeste", "noroeste", "norte", "nordeste"];
export const rumoAte = (de: { x: number; z: number }, a: { x: number; z: number }) => RUMOS[((Math.round(Math.atan2(a.z - de.z, a.x - de.x) / (Math.PI / 4)) % 8) + 8) % 8]!;
const NO_RESUMO = ["sand", "gravel", "clay", "oak_log", "birch_log", "spruce_log", "jungle_log", "acacia_log", "dark_oak_log", "cherry_log", "mangrove_log", "pale_oak_log", "water", "lava"];

/**
 * O que a equipe sabe em volta, em poucas linhas, para a IA e o chefe: de cada coisa, a mais perto, com distância e rumo.
 * "sand a 120 ao norte (112, -30)". Vazio, se ninguém olhou nada ainda.
 */
export function resumoDoMapa(ctx: Pick<Contexto, "memoria" | "equipe">, aqui: Aqui, raio = 500): string[] {
	try {
		return resumir(ctx, aqui, raio);
	} catch {
		// Vai no retrato e no socorro: sem o mapa os dois ainda servem, e o arquivo ocupado não pode derrubá-los.
		return [];
	}
}
function resumir(ctx: Pick<Contexto, "memoria" | "equipe">, aqui: Aqui, raio: number): string[] {
	const mapa = mapaDe(ctx), agora = Date.now(), pedacos = mapa.pedacos(aqui.dimensao, { x0: aqui.x - raio, z0: aqui.z - raio, x1: aqui.x + raio, z1: aqui.z + raio });
	if (pedacos.length === 0) return [];
	const onde = (p: { x: number; z: number }) => { const d = noPlano(p as Pos, aqui); return `${d < 16 ? "aqui mesmo" : `a ${Math.round(d)} ao ${rumoAte(aqui, p)}`} (${Math.round(p.x)}, ${Math.round(p.z)})`; };
	const centro = (p: PedacoLido) => ({ x: p.cx * 16 + 8, z: p.cz * 16 + 8 });
	const ordem = pedacos.map((p) => ({ p, d: noPlano(centro(p) as Pos, aqui) })).sort((a, b) => a.d - b.d).map(({ p }) => p);
	// Dez coisas, seis bichos e seis biomas: umas quatrocentas fichas no pior caso, que a IA paga a cada ronda.
	const coisas = NO_RESUMO.flatMap((b) => { const p = ordem.find((x) => (x.tem[b] ?? 0) >= (b.endsWith("_log") ? 8 : 20)) ?? ordem.find((x) => x.tem[b]); return p ? [{ d: noPlano(centro(p) as Pos, aqui), t: `${b} ${onde(centro(p))}` }] : []; }).sort((a, b) => a.d - b.d).slice(0, 10).map((c) => c.t);
	const porEspecie = new Map<string, BichoDoMapa>();
	for (const b of mapa.bichos(aqui.dimensao, undefined, { x0: aqui.x - raio, z0: aqui.z - raio, x1: aqui.x + raio, z1: aqui.z + raio })) {
		const melhor = porEspecie.get(b.especie), vale = (x: BichoDoMapa) => (x.restam > 0 ? 0 : 1e6) + noPlano(x, aqui);
		if (!melhor || vale(b) < vale(melhor)) porEspecie.set(b.especie, b);
	}
	const bichos = [...porEspecie.values()].sort((a, b) => noPlano(a, aqui) - noPlano(b, aqui)).slice(0, 6)
		.map((b) => `${b.especie} ${onde(b)}: ${b.restam > 0 ? `${b.restam} ${haQuanto(b.visto, agora)}` : `abatidos ${b.abatidos}, nenhum da última vez`}`);
	const biomas = new Map<string, PedacoLido>();
	for (const p of ordem) if (p.bioma && !biomas.has(p.bioma)) biomas.set(p.bioma, p);
	/** Por lado, quanto falta olhar: é para lá que ainda pode haver novidade. */
	const porLado = new Map<string, number>();
	for (const p of pedacos) { const q = centro(p); if (noPlano(q as Pos, aqui) <= Math.min(raio, 300)) porLado.set(rumoAte(aqui, q), (porLado.get(rumoAte(aqui, q)) ?? 0) + 1); }
	const total = (Math.PI * (Math.min(raio, 300) / 16) ** 2) / 8, pouco = RUMOS.filter((r) => (porLado.get(r) ?? 0) < total * 0.25);
	return [
		...(coisas.length > 0 ? [`no chão, o mais perto: ${coisas.join("; ")}`] : []),
		...(bichos.length > 0 ? [`bichos soltos: ${bichos.join("; ")}`] : []),
		`biomas: ${[...biomas].slice(0, 6).map(([b, p]) => `${b} ${onde(centro(p))}`).join("; ")}`,
		...(pouco.length > 0 && pouco.length < 8 ? [`quase ninguém olhou ainda para: ${pouco.join(", ")}`] : []),
	];
}
