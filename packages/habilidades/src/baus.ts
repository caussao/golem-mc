import { type LugarDeBau, metadePrincipal, outraMetade, type Rumo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
import { COMIDAS } from "@golem/planejador";
import { chave, type Contexto, distancia } from "./contexto.ts";
import { maxPilha } from "./inventario.ts";

/** Cada baú da equipe guarda um destes. */
export const TIPOS_DE_BAU = [
	"madeiras", "pedras", "terra e areia", "minérios e metais", "ferramentas e armaduras", "comida", "sementes e mudas", "restos de bichos", "diversos",
] as const;
export type TipoDeBau = (typeof TIPOS_DE_BAU)[number];

const ARVORES = "oak|spruce|birch|jungle|acacia|dark_oak|pale_oak|mangrove|cherry|crimson|warped|bamboo";
/** A primeira que servir. A ordem importa: `oak_sapling` é muda antes de ser madeira. */
const REGRAS: readonly (readonly [TipoDeBau, RegExp])[] = [
	["restos de bichos", /^(?:rotten_flesh|poisonous_potato|spider_eye|fermented_spider_eye|bone|string|leather|feather|gunpowder|ender_pearl|slime_ball|magma_cream|ink_sac|glow_ink_sac|rabbit_hide|rabbit_foot|honeycomb|phantom_membrane|blaze_rod|blaze_powder|breeze_rod|ghast_tear|prismarine_\w+|\w+_scute|cobweb|resin_clump|\w+_wool)$/],
	["ferramentas e armaduras", /_(?:pickaxe|axe|shovel|sword|hoe|spear|helmet|chestplate|leggings|boots|horse_armor)$|^(?:shield|bow|crossbow|trident|mace|\w*arrow|shears|flint_and_steel|fishing_rod|brush|spyglass|compass|clock|lead|name_tag|saddle|elytra)$|(?:^|_)bucket$/],
	["sementes e mudas", /_(?:seeds|sapling|propagule|leaves|tulip|fungus|roots|sprouts|pod|bluet|orchid|daisy)$|^(?:bone_meal|sugar_cane|bamboo|cactus|kelp|seagrass|vine|lily_pad|nether_wart|short_grass|tall_grass|fern|large_fern|bush|dead_bush|dandelion|poppy|allium|cornflower|lily_of_the_valley|sunflower|lilac|rose_bush|peony|torchflower|pink_petals|wildflowers|leaf_litter|azalea|flowering_azalea|glow_lichen|pointed_dripstone)$/],
	["comida", /^(?:wheat|sugar|egg|\w+_egg|pumpkin|melon|cake|honey_bottle|cocoa_beans|brown_mushroom|red_mushroom|beetroot|dried_kelp|hay_block|golden_apple|enchanted_golden_apple|glow_berries|\w+_stew|\w+_soup|tropical_fish|pufferfish)$|^cooked_/],
	["minérios e metais", /^raw_|_(?:ingot|nugget|ore|scrap)$|^(?:coal|charcoal|diamond|emerald|lapis_lazuli|redstone|quartz|amethyst_shard|ancient_debris)$|^(?:iron|gold|diamond|emerald|lapis|redstone|coal|netherite|copper)_block$/],
	["terra e areia", /^(?:dirt|grass_block|coarse_dirt|rooted_dirt|podzol|mycelium|mud|packed_mud|sand|red_sand|gravel|clay|clay_ball|flint|snow|snowball|snow_block|ice|packed_ice|blue_ice|moss_block|moss_carpet|soul_sand|soul_soil|\w+_concrete_powder)$/],
	["madeiras", new RegExp(`^(?:stripped_)?(?:${ARVORES})_|^(?:stick|ladder|crafting_table|chest|trapped_chest|barrel|bowl|bookshelf|composter|lectern|loom|beehive|campfire)$`)],
	["pedras", /stone|deepslate|granite|diorite|andesite|tuff|calcite|basalt|brick|terracotta|concrete$|quartz_|glass|netherrack|obsidian|purpur|furnace$|^smoker$/],
];
export const tipoDoItem = (item: string): TipoDeBau => (item in COMIDAS ? "comida" : REGRAS.find(([, r]) => r.test(item))?.[0] ?? "diversos");

export const pilhasDe = (item: string, n: number) => Math.ceil(n / maxPilha(item));
type Itens = ReadonlyMap<string, number>;
/** Quantas pilhas de cada tipo, da maior para a menor. */
export function pilhasPorTipo(itens: Itens): [TipoDeBau, number][] {
	const soma = new Map<TipoDeBau, number>();
	for (const [i, n] of itens) if (n > 0) soma.set(tipoDoItem(i), (soma.get(tipoDoItem(i)) ?? 0) + pilhasDe(i, n));
	return [...soma].sort((a, b) => b[1] - a[1] || TIPOS_DE_BAU.indexOf(a[0]) - TIPOS_DE_BAU.indexOf(b[0]));
}

/** Um lugar do estoque comum: com baú de pé, ou só o chão combinado para um. */
export interface BauVisto {
	onde: Pos;
	chave: string;
	dePe: boolean;
	/** Sem baú, mas dá para pôr um. */
	vago: boolean;
	/** Ausente: ainda não guarda nada, ou ninguém o abriu. */
	tipo?: TipoDeBau;
	itens: Itens;
	livres: number;
	/** As pilhas do mesmo item estão lado a lado. */
	emOrdem: boolean;
	/** Quando alguém da equipe o abriu pela última vez. Zero: nunca. */
	visto: number;
	/** Sem teto: no mato qualquer um o vê, e quem o abre de noite está na rua. */
	relento: boolean;
	/** Fica no armazém. */
	armazem: boolean;
	/** Para onde ele tem de abrir, para a outra metade se juntar a ele. */
	frente?: Rumo;
	/** A outra metade, se ele é duplo. */
	outra?: Pos;
	/** É simples, mas com um baú posto aqui vira duplo. */
	crescer?: Pos;
}

/** O que há agora num lugar. */
export type Visto = Pos & { carregado: boolean; id: string; ar: boolean; altura: number; estado?: string };
/** Os espaços de um baú simples. Um duplo tem o dobro. */
export const ESPACOS_DO_BAU = 27;
const inteira = (p: Pos): Pos => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const daVaga = (b: Visto | undefined) => (b ? b.carregado && !/water|lava/.test(b.id) && (b.ar || b.altura <= 0.2) : true);
/** A outra metade que a memória guardou. */
export const metadeLembrada = (l: Pick<Lugar, "dados">): Pos | undefined => (l.dados.outra as Pos | null | undefined) ?? undefined;

export const EH_BAU = /^(?!ender_)(?:\w+_)?chest$|^barrel$|shulker_box$/;

/**
 * O que se sabe dos baús nestes lugares, na mesma ordem, cada duplo uma vez só. `blocos`: o que há lá e nas outras metades agora;
 * sem isto, vale a memória.
 */
export function verBaus(ctx: Pick<Contexto, "memoria">, dimensao: string, lugares: readonly LugarDeBau[], blocos?: readonly Visto[], relento: readonly (boolean | undefined)[] = []): BauVisto[] {
	const lembrados = new Map<string, Lugar>(ctx.memoria.todos("bau", dimensao).filter((l) => !l.esgotado).map((l) => [chave(l), l]));
	const ha = new Map(blocos?.map((b) => [chave(b), b]));
	/** O baú que está de pé aqui, com a outra metade dele, se tiver. */
	const dePeEm = (p: Pos): { onde: Pos; outra?: Pos } | undefined => {
		const b = ha.get(chave(p)), l = lembrados.get(chave(p));
		if (b?.carregado ? !EH_BAU.test(b.id) : !l) return undefined;
		const outra = b?.carregado ? outraMetade(p, b.estado ?? "") : metadeLembrada(l!);
		return outra ? { onde: metadePrincipal(p, outra), outra: chave(metadePrincipal(p, outra)) === chave(p) ? outra : p } : { onde: p };
	};
	const feitos = new Set<string>();
	const baus = lugares.flatMap((lugar, i): BauVisto[] => {
		const p = inteira(lugar), par = lugar.outra && inteira(lugar.outra);
		// Do armazém que o chefe deu por pronto, longe demais para ver, vale o que está no projeto.
		const longe = lugar.armazem && blocos && !ha.get(chave(p))?.carregado ? { onde: p, ...(par ? { outra: par } : {}) } : undefined;
		const la = dePeEm(p) ?? (par && dePeEm(par)) ?? longe;
		const onde = la?.onde ?? p, { outra } = la ?? {};
		if (feitos.has(chave(onde)) || (outra && feitos.has(chave(outra)))) return [];
		for (const c of outra ? [onde, outra] : [onde]) feitos.add(chave(c));
		// Quem o conheceu simples pode ter anotado a metade que hoje não é a principal.
		const l = la && (lembrados.get(chave(onde)) ?? (outra && lembrados.get(chave(outra))));
		const dados = (l?.dados ?? {}) as { itens?: Record<string, number>; livres?: number; tipo?: TipoDeBau; emOrdem?: boolean; relento?: boolean };
		const itens = new Map(Object.entries(dados.itens ?? {}).filter(([, n]) => n > 0));
		const mudou = l !== undefined && (metadeLembrada(l) === undefined) !== (outra === undefined), espacos = ESPACOS_DO_BAU * (outra ? 2 : 1);
		const falta = la && !outra && par ? (chave(onde) === chave(p) ? par : p) : undefined;
		// Virado para outro lado, ele não se junta a ninguém.
		const junta = falta && ha.get(chave(falta)) && daVaga(ha.get(chave(falta))) && (ha.get(chave(onde))?.estado ?? "").includes(`facing=${lugar.frente}`);
		return [{
			onde, chave: chave(onde), dePe: la !== undefined, itens, ...(dados.tipo ? { tipo: dados.tipo } : {}),
			vago: !la && daVaga(blocos ? ha.get(chave(p)) : undefined),
			livres: dados.livres !== undefined && !mudou ? dados.livres : Math.max(0, espacos - [...itens].reduce((s, [i, n]) => s + pilhasDe(i, n), 0)),
			// Só quem o abriu com estas regras anota `livres`: o que veio de antes, ou mudou de tamanho, conta como nunca visto.
			emOrdem: dados.emOrdem ?? itens.size === 0, visto: !l || dados.livres === undefined || mudou ? 0 : l.vistoUltimo,
			relento: !lugar.armazem && (relento[i] ?? dados.relento ?? false), armazem: lugar.armazem === true,
			...(lugar.frente ? { frente: lugar.frente } : {}), ...(outra ? { outra } : {}), ...(junta ? { crescer: falta } : {}),
		}];
	});
	dividir(baus);
	return baus;
}

/**
 * Dá um tipo aos baús de antes, cheios de tudo. Do tipo de que mais há ao de que menos há, cada um fica com o baú onde mais está;
 * se faltarem baús, o último é o de diversos. O que sobrar de baú segue a maioria do que tem dentro.
 */
function dividir(baus: BauVisto[]): void {
	const semTipo = () => baus.filter((b) => b.dePe && !b.tipo && b.itens.size > 0);
	if (semTipo().length === 0) return;
	const cada = new Map(baus.map((b) => [b, new Map(pilhasPorTipo(b.itens))]));
	const soma = (t: TipoDeBau) => baus.reduce((s, b) => s + (cada.get(b)!.get(t) ?? 0), 0);
	const tem = new Set(baus.map((b) => b.tipo));
	const faltam = TIPOS_DE_BAU.filter((t) => !tem.has(t) && soma(t) > 0).sort((x, y) => soma(y) - soma(x));
	const outros = baus.filter((b) => b.vago || (b.dePe && !b.tipo && b.itens.size === 0)).length;
	while (faltam.length > 0) {
		const livres = semTipo();
		if (livres.length === 0) break;
		const ultimo = livres.length + outros === 1 && faltam.length > 1 && !tem.has("diversos");
		const tipo = ultimo ? "diversos" : faltam.shift()!;
		if (ultimo) faltam.length = 0;
		livres.reduce((m, b) => ((cada.get(b)!.get(tipo) ?? 0) > (cada.get(m)!.get(tipo) ?? 0) ? b : m)).tipo = tipo;
	}
	for (const b of semTipo()) b.tipo = pilhasPorTipo(b.itens)[0]![0];
}

/** Grava os tipos que `verBaus` deduziu: daqui em diante valem para todos, mesmo com o conteúdo mudando. */
export function combinarTipos(ctx: Pick<Contexto, "memoria">, dimensao: string, baus: readonly BauVisto[]): void {
	const lembrados = new Map(ctx.memoria.todos("bau", dimensao).map((l) => [chave(l), l]));
	// Com o armazém de pé, os outros só esperam a mudança: não guardam mais tipo nenhum.
	const la = baus.filter((b) => b.armazem);
	for (const b of la.length > 0 ? la : baus) {
		const l = lembrados.get(b.chave);
		if (l && b.tipo && !l.dados.tipo) ctx.memoria.lembrar({ tipo: "bau", chave: l.chave, dimensao, ...b.onde, dados: { ...l.dados, tipo: b.tipo } });
	}
}

const cabe = (b: BauVisto, item: string) => b.livres > 0 || (b.itens.get(item) ?? 0) % maxPilha(item) !== 0;
/** Baús mais longe que isto um do outro são de depósitos diferentes. */
const OUTRO_DEPOSITO = 12;

/**
 * Para onde vão estes itens, todos do mesmo tipo: o baú do tipo; cheio, outro ao lado dele; sem mais nenhum, o de diversos, e
 * por último o fim da fila. `dePe: false` na resposta: falta pôr o baú. Quem pergunta depois, com os mesmos baús, ouve o mesmo.
 */
export function escolherBau(tipo: TipoDeBau, itens: Itens, baus: readonly BauVisto[]): BauVisto | undefined {
	return noArmazem(tipo, itens, baus) ?? debaixoDeTeto(tipo, itens, baus) ?? escolher(tipo, itens, baus);
}
/** Este baú tem de crescer, ou ainda nem existe: para guardar isto nele, falta pôr um. */
export const faltaPor = (b: BauVisto, itens: Itens): Pos | undefined => (!b.dePe ? b.onde : b.crescer && ![...itens.keys()].some((i) => cabe(b, i)) ? b.crescer : undefined);
/** Com o armazém de pé, tudo vai para lá enquanto houver baú do tipo com lugar, ou um ainda sem tipo. */
function noArmazem(tipo: TipoDeBau, itens: Itens, baus: readonly BauVisto[]): BauVisto | undefined {
	const la = baus.filter((b) => b.armazem);
	const b = la.length > 0 ? escolher(tipo, itens, la) : undefined;
	return b && (!b.tipo || b.tipo === tipo) && (b.vago || b.crescer || [...itens.keys()].some((i) => cabe(b, i))) ? b : undefined;
}
/**
 * O baú do tipo que já tem mais deste item, e com lugar para mais: as tábuas ficavam doze em um, trinta no outro, e quem
 * precisava de quarenta fazia duas viagens. `undefined`: nenhum tem.
 */
export function casaDoItem(item: string, baus: readonly BauVisto[]): BauVisto | undefined {
	const la = baus.some((b) => b.armazem), teto = baus.some((b) => b.dePe && !b.relento);
	const servem = baus.filter((b) => b.dePe && b.tipo === tipoDoItem(item) && b.armazem === la && (!teto || !b.relento) && (b.itens.get(item) ?? 0) > 0 && cabe(b, item));
	const casa = servem.reduce<BauVisto | undefined>((m, b) => (!m || b.itens.get(item)! > m.itens.get(item)! ? b : m), undefined);
	// O estoque mudou de lugar: o que está no depósito velho não chama mais nada para lá.
	const regra = casa && escolherBau(tipoDoItem(item), new Map([[item, 1]]), baus);
	return regra && distancia(regra.onde, casa.onde) <= OUTRO_DEPOSITO ? casa : undefined;
}
/** O lugar com teto vem antes do que está no mato, se for do tipo ou ainda não for de nenhum. */
function debaixoDeTeto(tipo: TipoDeBau, itens: Itens, baus: readonly BauVisto[]): BauVisto | undefined {
	if (!baus.some((b) => b.relento)) return undefined;
	const b = escolher(tipo, itens, baus.filter((x) => !x.relento));
	return b && (b.vago || !b.tipo || b.tipo === tipo) && (b.vago || [...itens.keys()].some((i) => cabe(b, i))) ? b : undefined;
}
function escolher(tipo: TipoDeBau, itens: Itens, baus: readonly BauVisto[]): BauVisto | undefined {
	const serve = (b: BauVisto) => b.dePe && [...itens.keys()].some((i) => cabe(b, i));
	const dele = baus.filter((b) => b.dePe && b.tipo === tipo);
	const semDono = baus.filter((b) => b.dePe && !b.tipo);
	const comVaga = dele.find(serve);
	// O armazém ficou pronto: os baús dele vêm antes na lista, e o tipo se muda da praça para lá.
	const mudar = comVaga && semDono[0] && baus.indexOf(semDono[0]) < baus.indexOf(dele[0]!) && distancia(semDono[0].onde, comVaga.onde) > OUTRO_DEPOSITO;
	if (comVaga) return mudar ? semDono[0] : comVaga;
	// Cheio, mas simples: com a outra metade ele dobra, e o tipo continua num lugar só.
	const cresce = dele.find((b) => b.crescer);
	if (cresce) return cresce;
	const ultimo = dele.at(-1);
	const aoLado = (l: readonly BauVisto[]) => (ultimo ? [...l].sort((a, b) => distancia(a.onde, ultimo.onde) - distancia(b.onde, ultimo.onde)) : l)[0];
	const livre = aoLado(semDono);
	if (livre) return livre;
	const diversos = baus.find((b) => b.tipo === "diversos" && serve(b));
	// Uma pilha só não paga um baú novo.
	const poucos = !ultimo && [...itens].reduce((s, [i, n]) => s + pilhasDe(i, n), 0) <= 1;
	return (poucos ? diversos : undefined) ?? aoLado(baus.filter((b) => b.vago)) ?? diversos ?? baus.findLast(serve);
}

/** `mudanca`: vai de outro depósito para o armazém. */
export interface ForaDoLugar { de: BauVisto; tipo: TipoDeBau; itens: Itens; pilhas: number; para: BauVisto; mudanca?: true }
/** Por tão poucas pilhas ninguém atravessa isto: duas toras já custaram noventa blocos de ida, com a noite chegando. */
const POUCAS = 2;
const LONGE_PARA_POUCO = 40;
/** O que está repartido entre baús do mesmo tipo, um ao lado do outro, e cabe inteiro no que tem mais. */
export function repartidos(baus: readonly BauVisto[]): ForaDoLugar[] {
	const teto = baus.some((b) => b.dePe && !b.relento);
	return baus.filter((b) => b.dePe && b.tipo && (!teto || !b.relento)).flatMap((de) => {
		const cada = new Map<BauVisto, Map<string, number>>(), livres = new Map<BauVisto, number>();
		for (const [i, n] of de.itens) {
			const para = tipoDoItem(i) === de.tipo ? casaDoItem(i, baus) : undefined;
			if (!para || para === de || distancia(para.onde, de.onde) > OUTRO_DEPOSITO || (para.itens.get(i) === n && baus.indexOf(para) > baus.indexOf(de))) continue;
			const mais = pilhasDe(i, para.itens.get(i)! + n) - pilhasDe(i, para.itens.get(i)!), ha = livres.get(para) ?? para.livres;
			if (mais > ha) continue;
			livres.set(para, ha - mais);
			cada.set(para, (cada.get(para) ?? new Map<string, number>()).set(i, n));
		}
		return [...cada].map(([para, itens]): ForaDoLugar => ({ de, tipo: de.tipo!, itens, pilhas: [...itens].reduce((s, [i, n]) => s + pilhasDe(i, n), 0), para }));
	});
}
/** O que está num baú de outro tipo, num baú do mato ou, com o armazém de pé, fora dele, e tem lugar melhor. */
export function foraDoLugar(baus: readonly BauVisto[]): ForaDoLugar[] {
	const armazem = baus.some((b) => b.armazem);
	const vale = (fs: ForaDoLugar[]) => (fs.reduce((s, f) => s + f.pilhas, 0) > POUCAS ? fs : fs.filter((f) => distancia(f.de.onde, f.para.onde) <= LONGE_PARA_POUCO));
	return baus.filter((b) => b.dePe).flatMap((de) => vale(pilhasPorTipo(de.itens).flatMap(([tipo]): ForaDoLugar[] => {
		// Cama guardada debaixo do teto onde se dorme já está onde vai servir.
		const fica = (i: string) => armazem && !de.armazem && !de.relento && i.endsWith("_bed");
		const itens = new Map([...de.itens].filter(([i]) => tipoDoItem(i) === tipo && !fica(i)));
		if (itens.size === 0) return [];
		const pilhas = [...itens].reduce((s, [i, n]) => s + pilhasDe(i, n), 0);
		if (armazem && !de.armazem) {
			const la = noArmazem(tipo, itens, baus);
			if (la) return [{ de, tipo, itens, pilhas, para: la, mudanca: true }];
		}
		if (de.relento) {
			const teto = debaixoDeTeto(tipo, itens, baus);
			if (teto) return [{ de, tipo, itens, pilhas, para: teto }];
		}
		if (tipo === de.tipo) return [];
		const para = escolherBau(tipo, itens, baus.filter((b) => b !== de));
		const melhora = para && (!para.tipo || para.tipo === tipo || (para.tipo === "diversos" && de.tipo !== "diversos"));
		return !melhora || (de.tipo === "diversos" && pilhas <= 1 && !para.dePe) ? [] : [{ de, tipo, itens, pilhas, para }];
	})));
}

/** Quantas pilhas estão no baú errado, pelo que a equipe lembra, mais os baús com pilhas espalhadas. Zero: não há o que arrumar. */
export function bagunca(ctx: Pick<Contexto, "memoria">, lugares: readonly LugarDeBau[], dimensao = "overworld"): number {
	const baus = verBaus(ctx, dimensao, lugares);
	return foraDoLugar(baus).reduce((s, f) => s + f.pilhas, 0) + baus.filter((b) => !b.emOrdem).length;
}
