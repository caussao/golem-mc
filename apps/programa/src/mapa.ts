import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { type CursorDoMapa, expandir, lugarComum, radical, semAcento } from "@golem/memoria";
import { acharBicho, itensComNome, nomeEmPortugues } from "../../golem/src/nomes.ts";
import type { Casa } from "./casa.ts";
import { pastaDaEquipe, pastaDoChefe } from "./configuracao.ts";
import { corDoBioma, corDoBloco } from "./cores-do-mapa.ts";
import { dimensoes, lerMapa, obrasDaVila, type Obra } from "./leitura-do-mapa.ts";
import type { Previsao } from "./previsao.ts";

export interface MundoDoMapa { id: string; titulo: string; quando: number; vivo: boolean }
interface Onde { quadro: string; chefe: string }

/** A casa da pessoa é "casa"; um teste é o nome da pasta dele. */
export const CASA = "casa";
const DE_TESTE = /^(ensaio|cena|palco)-(\d+)$/;
const TITULOS: Readonly<Record<string, string>> = { ensaio: "Vila", cena: "Cena", palco: "Palco" };
/** Um mundo em que se escreveu há menos que isto está sendo jogado. */
const VIVO = 60_000;

const quando = (arquivo: string) => Math.max(...[arquivo, `${arquivo}-wal`].map((a) => statSync(a, { throwIfNoEntry: false })?.mtimeMs ?? 0));

/** De números a nomes: cada nome vai uma vez, e o mapa inteiro só repete o número dele. */
class Nomes {
	readonly lista: { id: string; nome: string; cor: string }[] = [];
	readonly #numero = new Map<string, number>();
	de(id: string, bioma = false): number {
		const chave = bioma ? `bioma:${id}` : id;
		let n = this.#numero.get(chave);
		if (n === undefined) {
			n = this.lista.push({ id: chave, nome: bioma ? nomeDoBioma(id) : nomeEmPortugues(id), cor: bioma ? corDoBioma(id) : corDoBloco(id) }) - 1;
			this.#numero.set(chave, n);
		}
		return n;
	}
}

const ADJETIVOS: readonly (readonly [RegExp, string])[] = [
	[/^deep_/, " fundo"], [/^warm_/, " morno"], [/^lukewarm_/, " tépido"], [/^cold_/, " frio"], [/^frozen_|^snowy_/, " com neve"], [/^old_growth_/, " de árvores gigantes"], [/^windswept_/, " de montanha"], [/^sparse_/, " aberta"], [/^sunflower_/, " de girassóis"],
];
const OUTROS_BIOMAS: Readonly<Record<string, string>> = {
	jagged_peaks: "picos pontudos", frozen_peaks: "picos gelados", stony_peaks: "picos de pedra", snowy_slopes: "encosta nevada", grove: "bosque nevado", stony_shore: "costa de pedra", bamboo_jungle: "selva de bambu", pale_garden: "jardim pálido",
	ice_spikes: "espinhos de gelo", nether_wastes: "ermos do Nether", soul_sand_valley: "vale das almas", basalt_deltas: "delta de basalto", crimson_forest: "floresta carmesim", warped_forest: "floresta distorcida", the_end: "The End", lush_caves: "cavernas verdes",
	dripstone_caves: "cavernas de espeleotemas", deep_dark: "escuridão profunda", savanna_plateau: "planalto de savana", wooded_badlands: "terras áridas com mata", eroded_badlands: "terras áridas", old_growth_birch_forest: "floresta de bétulas altas",
};
export function nomeDoBioma(id: string): string {
	const pronto = OUTROS_BIOMAS[id] ?? lugarComum(id.replaceAll("_", " "))?.nome;
	if (pronto) return pronto;
	for (const [r, fim] of ADJETIVOS) if (r.test(id)) return `${nomeDoBioma(id.replace(r, ""))}${fim}`;
	return id.replaceAll("_", " ");
}

/** Quem pede o item quer saber onde se consegue: lã é ovelha, vidro é areia. */
const VEM_DE: readonly (readonly [RegExp, readonly string[]])[] = [
	[/_wool$|_carpet$|^string$|mutton/, ["sheep"]], [/^leather|beef|milk/, ["cow", "mooshroom"]], [/porkchop/, ["pig"]], [/^feather$|chicken$|^egg$|^arrow$/, ["chicken"]],
	[/^bone/, ["skeleton"]], [/^gunpowder$|^tnt$/, ["creeper"]], [/^ender_pearl$/, ["enderman"]], [/^honey/, ["bee"]], [/^ink_sac$/, ["squid"]], [/^rotten/, ["zombie"]], [/^clay|^brick|flower_pot/, ["clay"]],
	[/glass|^sandstone/, ["sand", "red_sand"]], [/^flint$/, ["gravel"]], [/^water|_boat$/, ["water"]], [/^lava/, ["lava"]], [/^sugar$|^paper$|^book/, ["sugar_cane"]],
];
const SOLTOS: Readonly<Record<string, readonly string[]>> = {
	agua: ["water"], lava: ["lava"], neve: ["snow", "snow_block"], gelo: ["ice"], cascalho: ["gravel"], carne: ["cow", "pig", "sheep", "chicken"], comida: ["cow", "pig", "sheep", "chicken"], monstro: ["zombie", "skeleton", "creeper", "spider"],
	gerador: ["spawner"], minerio: ["iron_ore", "coal_ore", "gold_ore", "diamond_ore", "copper_ore", "redstone_ore", "lapis_ore", "emerald_ore"], bicho: ["cow", "pig", "sheep", "chicken", "horse", "rabbit"], bau: ["chest", "barrel"], casa: ["obra"], obra: ["obra"],
};
const MADEIRA = ["oak", "birch", "spruce", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar"].map((m) => `${m}_log`);

/** Onde o chão inteiro é feito disso: ver o bioma já é ter visto o bloco. */
const CHAO_DO_BIOMA: Readonly<Record<string, readonly string[]>> = { sand: ["beach", "desert"], red_sand: ["badlands"], water: ["river", "ocean"], snow: ["snowy_plains", "snowy_slopes"] };

export interface Alvo { titulo: string; ids: string[]; biomas: string[] }
/** "lã", "areia", "floresta": o que marcar no mapa. `undefined`: não conheço. */
export function acharAlvo(frase: string): Alvo | undefined {
	const texto = frase.trim().replace(/^(?:onde (?:tem|há|fica|estão?) )?(?:(?:[ao]s?|uma?|algum(?:a|as|ns)?) )?/i, "").replace(/\?+$/, "").trim();
	if (texto.length < 2 || texto.length > 40) return undefined;
	const r = radical(texto), ids = new Set<string>(), biomas: string[] = [];
	const lugar = lugarComum(texto), bicho = acharBicho(texto);
	if (/^(?:madeira|arvore|tronco|tora)$/.test(semAcento(texto).replace(/s$/, ""))) for (const m of MADEIRA) ids.add(m);
	else if (SOLTOS[r]) for (const i of SOLTOS[r]) ids.add(i);
	else if (bicho) ids.add(bicho);
	else if (lugar?.tipo === "bioma") biomas.push(lugar.chave);
	else {
		if (lugar) ids.add(lugar.chave);
		const itens = itensComNome(texto), cru = semAcento(texto).replaceAll(" ", "_");
		// O nome do jogo também vale; o que ninguém conhece, não.
		if (!lugar && itens.length === 0 && nomeEmPortugues(cru) === cru.replaceAll("_", " ")) return undefined;
		for (const i of itens.length > 0 ? itens : lugar ? [] : [cru]) {
			const fonte = VEM_DE.find(([padrao]) => padrao.test(i))?.[1];
			for (const x of fonte ?? expandir(i).blocos) ids.add(x);
		}
	}
	for (const i of [...ids]) if (/^(?!deepslate_|nether_)\w+_ore$/.test(i)) ids.add(`deepslate_${i}`);
	for (const i of ids) biomas.push(...CHAO_DO_BIOMA[i] ?? []);
	return { titulo: texto, ids: [...ids], biomas };
}

/** O mapa do que os Golems já viram, no mundo da pessoa e nos de teste. Só lê. */
export class Mapa {
	readonly #casa: Casa;
	readonly #previsao: Previsao | undefined;
	readonly #nomes = new Nomes();
	readonly #obras = new Map<string, { quando: number; obras: Obra[] }>();

	constructor(casa: Casa, previsao?: Previsao) {
		this.#casa = casa;
		this.#previsao = previsao;
	}

	get #testes(): string { return join(this.#casa.pastas.raiz, "run", "teste"); }

	/** Com um Golem só não há quadro da equipe: vale a memória dele, a do mundo em que jogou por último. */
	#daCasa(): Onde {
		const { dados } = this.#casa.pastas, chefe = join(pastaDoChefe(dados), "chefe.db"), e = this.#casa.escolhas;
		const quadro = join(pastaDaEquipe(dados, e), "quadro.db"), mundos = join(dados, "mundos");
		if (e.golems > 1 || !existsSync(mundos)) return { quadro, chefe };
		const sozinho = readdirSync(mundos).filter((f) => f.endsWith(".db")).map((f) => join(mundos, f)).sort((a, b) => quando(b) - quando(a))[0];
		return { quadro: sozinho && quando(sozinho) > quando(quadro) ? sozinho : quadro, chefe };
	}
	#onde(id: string): Onde {
		if (id === CASA) return this.#daCasa();
		if (!DE_TESTE.test(id)) throw new Error("não conheço esse mundo");
		return { quadro: join(this.#testes, id, "equipe", "quadro.db"), chefe: join(this.#testes, id, "chefe", "chefe.db") };
	}

	mundos(): { casa?: MundoDoMapa; testes: MundoDoMapa[] } {
		const um = (id: string, titulo: string): MundoDoMapa[] => {
			const q = quando(this.#onde(id).quadro);
			return q > 0 ? [{ id, titulo, quando: q, vivo: Date.now() - q < VIVO }] : [];
		};
		const [casa] = um(CASA, this.#casa.escolhas.lan?.nome ?? "Mundo da casa");
		const pastas = existsSync(this.#testes) ? readdirSync(this.#testes) : [];
		const testes = pastas.flatMap((p) => { const [, tipo, n] = DE_TESTE.exec(p) ?? []; return tipo ? um(p, `${TITULOS[tipo]} ${n}`) : []; });
		return { ...(casa ? { casa } : {}), testes: testes.sort((a, b) => Number(b.vivo) - Number(a.vivo) || b.quando - a.quando) };
	}

	/** O que mudou desde o cursor. `nomes`: quantos a tela já tem. */
	ler({ mundo, dimensao = "overworld", desde, nomes = 0 }: { mundo: string; dimensao?: string; desde?: CursorDoMapa | undefined; nomes?: number }) {
		const { quadro, chefe } = this.#onde(mundo);
		if (!existsSync(quadro)) return { vazio: true as const };
		const l = lerMapa(quadro, dimensao, desde), n = this.#nomes;
		return {
			// O teste seguinte da mesma vaga começa outro arquivo: a tela larga o mapa do anterior.
			arquivo: String(statSync(quadro, { bigint: true }).ino), seq: l.seq, mais: l.mais, golems: l.golems, ...(desde ? {} : { dimensoes: dimensoes(quadro) }), obras: this.#obrasDe(chefe, dimensao),
			pedacos: l.pedacos.map((p) => [p.cx, p.cz, p.y ?? null, p.topo ? n.de(p.topo) : -1, p.bioma ? n.de(p.bioma, true) : -1, Object.entries(p.tem).flatMap(([id, q]) => [n.de(id), q]), p.visto, p.de]),
			pontos: l.pontos.map((p) => [p.id, p.tipo, n.de(p.chave), Math.floor(p.x), Math.floor(p.y), Math.floor(p.z), p.n, p.visto, p.de, p.acabou ? 1 : 0, p.abatidos ?? 0]),
			nomes: n.lista.slice(nomes), desdeNome: nomes,
		};
	}

	/** O chefe guarda o projeto inteiro de cada obra: lê de novo só quando mudou, e no máximo a cada 5 s. */
	#obrasDe(arquivo: string, dimensao: string): Obra[] {
		const chave = `${arquivo} ${dimensao}`, antes = this.#obras.get(chave);
		if (antes && (Date.now() - antes.quando < 5_000 || quando(arquivo) < antes.quando)) return antes.obras;
		let obras: Obra[];
		try { obras = obrasDaVila(arquivo, dimensao); } catch { obras = antes?.obras ?? []; }
		this.#obras.set(chave, { quando: Date.now(), obras });
		return obras;
	}

	/** O que a seed diz, sem ninguém ter ido lá. Vazio sem seed. */
	previsto(o: { mundo: string; dimensao: string; ids?: string[]; perto?: { x: number; z: number }; celulas?: [number, number][] }) {
		return this.#previsao?.ver(o.mundo, o.dimensao, o, (id) => ({ nome: nomeDoBioma(id), cor: corDoBioma(id) })) ?? { seed: false };
	}
}
