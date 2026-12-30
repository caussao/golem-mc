import { type BlocoDoProjeto, comoSePoe, confere, ehDormitorio, type Estado, itemDe, lerEstado, metadePrincipal, type Obra, outraMetade, type ParteDaObra, PASSO, type Rumo } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { BLOCOS_COMUNS } from "./inventario.ts";

/** Quanto se olha além das paredes: lugar para andar em volta e pôr andaime. */
export const MARGEM = 4;
const ABAIXO = 5;
const ACIMA = 4;
/** Do olho até o bloco clicado. É o alcance de um jogador. */
const ALCANCE_DE_POR = 4.5;
const OLHOS = 1.62;
const MAIOR_QUEDA = 3;
/** Camadas acima da mais baixa inacabada que já podem ser erguidas: do mesmo lugar sobe a parede toda. */
const JANELA = 3;

/** Um clique nesses abre, liga ou mexe em alguma coisa, em vez de encostar o bloco novo. */
const REAGE = /_door$|trapdoor$|_gate$|_bed$|button$|chest$|barrel$|furnace$|smoker$|crafting_table$|_table$|lever$|anvil$|stonecutter$|grindstone$|loom$|composter$|bell$|sign$|campfire$|flower_pot$|potted_|shulker_box$|hopper$|dispenser$|dropper$|lectern$|bookshelf$|jukebox$|beacon$|cake$/;
/** O bloco novo entra no lugar destes sem quebrar nada. */
const SUBSTITUI = /^(short_grass|tall_grass|grass|fern|large_fern|dead_bush|water|lava|vine|glow_lichen|snow|fire|seagrass|tall_seagrass|leaf_litter|bush|short_dry_grass|tall_dry_grass|hanging_roots)$/;
const PERIGO = /^(lava|fire|soul_fire|magma_block|cactus|sweet_berry_bush|powder_snow|cobweb|wither_rose|pointed_dripstone|campfire|soul_campfire)$/;
/** O que ele mesmo semeou não é mato. */
const PLANTADO = /^(wheat|carrots|potatoes|beetroots)$|_sapling$/;
/** O que o mundo já traz no chão. Em volta da casa só isto sai: baú, cerca e tocha de alguém ficam. */
const NATURAL = /^(grass_block|(coarse_|rooted_)?dirt|podzol|mycelium|mud|clay|moss_block|(red_)?sand|(red_)?sandstone|gravel|stone|deepslate|granite|diorite|andesite|tuff|calcite|dripstone_block|snow_block|(\w+_)?terracotta|\w+_ore)$/;
const MOLHA = /^(water|lava)$/;
const ABRE = /_door$|_gate$/;
const SOBE = /^ladder$|vine/;
/** Entram depois das paredes e do telhado, já sem andaime no caminho. A fogueira não: ela fica no alto da chaminé. */
const MOBILIA = /_door$|_bed$|torch$|lantern$|chest$|barrel$|furnace$|smoker$|crafting_table$|_table$|carpet$|flower_pot$|potted_|sign$|button$|lever$|stonecutter$|anvil$|cauldron$|composter$|lectern$|loom$|grindstone$|bell$/;
const PRECISA_DE_CHAO = /_door$|_bed$|^(soul_|redstone_|copper_)?torch$|carpet$|_pressure_plate$|flower_pot$|potted_|^rail$|_rail$/;

export const ehMobilia = (e: Estado) => MOBILIA.test(lerEstado(e).id);

const LADOS: readonly Pos[] = [{ x: 0, y: -1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }];
const HORIZONTAIS = LADOS.filter((l) => l.y === 0);

/** De que lados este estado aceita ser encostado. Uma viga deitada só sai assim se clicada na ponta. */
function ladosQueServem(estado: Estado): readonly Pos[] {
	const { id, props } = lerEstado(estado);
	if (/wall_(torch|sign|banner)$|_wall_(sign|banner)$|^ladder$/.test(id) && props.facing) {
		const d = PASSO[props.facing as Rumo];
		return [{ x: -d.x, y: 0, z: -d.z }];
	}
	// A veneziana se prende na parede de trás.
	if (id.endsWith("_trapdoor") && props.open === "true" && props.facing) {
		const d = PASSO[props.facing as Rumo];
		return [{ x: -d.x, y: 0, z: -d.z }];
	}
	if (PRECISA_DE_CHAO.test(id)) return [LADOS[0]!];
	if (props.axis) return LADOS.filter((l) => l[props.axis as "x" | "y" | "z"] !== 0);
	if (props.type === "top" || (props.half === "top" && !id.endsWith("_door"))) return LADOS.filter((l) => l.y >= 0);
	if (props.type === "bottom" || props.half === "bottom") return LADOS.filter((l) => l.y <= 0);
	if (props.hanging === "true") return [LADOS[5]!];
	return LADOS;
}

type ObraNoLugar = Obra & Required<Pick<Obra, "projeto" | "origem">>;

export interface Tarefinha extends Pos {
	/** `ajeitar`: o bloco já está lá, e falta descascar a tora ou abrir o alçapão. */
	fazer: "por" | "tirar" | "ajeitar";
	/** Como o bloco tem de ficar. Vazio para `tirar`. */
	estado: Estado;
	/** O que vai na mão. Para `ajeitar`, `axe` é qualquer machado, e vazio é qualquer coisa. */
	item: string;
	peso: number;
}

export interface Posto {
	/** Onde ficar de pé. */
	pe: Pos;
	/** Quantos blocos de andaime cavar sob os pés antes de sair andando. */
	descer: number;
	/** Quantos blocos empilhar para chegar. */
	subir: number;
	tarefas: Tarefinha[];
}

/**
 * O pedaço de mundo em volta da obra, em memória, e as contas sobre ele: o que falta, por onde se anda
 * e de onde se alcança mais. Não fala com o jogo.
 */
export class Canteiro {
	readonly min: Pos;
	readonly tam: Pos;
	readonly #obra: ObraNoLugar;
	readonly #mundo: (Bloco | undefined)[];
	/** O que o projeto quer em cada célula. `null` é ar. */
	readonly #quer = new Map<number, Estado | null>();
	readonly #alicerce = new Set<number>();
	/** Blocos do projeto que são de outra parte da obra. */
	readonly #deOutra = new Set<number>();
	/** Terra do morro encostada na casa. */
	readonly #volta = new Set<number>();
	/** O que fica bonito, mas não fecha nada: a terra de fora e, no abrigo da primeira noite, o calçamento. */
	readonly #acabamento = new Set<number>();
	/** Os blocos do projeto que cabem a este canteiro. */
	readonly #blocos: BlocoDoProjeto[] = [];
	/** O terreno já foi limpo: terra ou pedra fora do projeto é andaime. */
	limpo: boolean;
	/** De que fazer o andaime: o bloco comum que mais sobra. */
	andaime = "dirt";
	/** Quantas vezes cada célula não deu certo. */
	readonly falhas = new Map<number, number>();
	repescagens = 0;
	/** Lugares a que ele não chega, ou de onde não alcança nada do que a conta dizia. */
	readonly ruins = new Set<number>();

	/** Com `parte`, cuida só daquele pedaço e do que há em volta dele. */
	constructor(obra: Obra, parte?: ParteDaObra) {
		if (!obra.projeto || !obra.origem) throw new Error("obra sem projeto ou sem terreno");
		this.#obra = obra as ObraNoLugar;
		this.limpo = (parte ?? obra).limpo ?? false;
		const { origem: o, projeto: { tamanho: t, blocos, vazios } } = this.#obra;
		const j = parte ?? { x: 0, z: 0, largura: t.x, fundo: t.z };
		const minha = (p: Pos) => p.x >= j.x && p.z >= j.z && p.x < j.x + j.largura && p.z < j.z + j.fundo;
		/** A terra em volta é do pedaço que está encostado nela. */
		const encostada = (p: Pos) => minha({ x: Math.min(Math.max(p.x, 0), t.x - 1), y: p.y, z: Math.min(Math.max(p.z, 0), t.z - 1) });
		const [volta, alicerce] = [(obra.volta ?? []).filter(encostada), (obra.alicerce ?? []).filter(encostada)];
		// A encosta pode ir além da margem: enxerga-se até ela, com lugar para ficar de pé.
		const de = { x: j.x - MARGEM, y: -ABAIXO, z: j.z - MARGEM }, ate = { x: j.x + j.largura + MARGEM, y: t.y + ACIMA, z: j.z + j.fundo + MARGEM };
		for (const p of [...volta, ...alicerce]) for (const e of ["x", "y", "z"] as const) {
			de[e] = Math.min(de[e], p[e] - 1);
			ate[e] = Math.max(ate[e], p[e] + (e === "y" ? ACIMA : 2));
		}
		this.min = { x: o.x + de.x, y: o.y + de.y, z: o.z + de.z };
		this.tam = { x: ate.x - de.x, y: ate.y - de.y, z: ate.z - de.z };
		this.#mundo = new Array(this.tam.x * this.tam.y * this.tam.z);
		const i = (p: Pos) => this.indice({ x: o.x + p.x, y: o.y + p.y, z: o.z + p.z });
		const abrigo = ehDormitorio(this.#obra.projeto);
		// O vão diante da porta pode ficar fora do projeto.
		for (const v of vazios) if (this.dentro({ x: o.x + v.x, y: o.y + v.y, z: o.z + v.z }) && (!parte || minha(v))) this.#quer.set(i(v), null);
		for (const b of [...blocos.filter((x) => !minha(x)), ...(obra.alicerce ?? []).filter((x) => !encostada(x))]) if (this.dentro({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z })) this.#deOutra.add(i(b));
		for (const b of blocos) {
			if (!minha(b)) continue;
			this.#quer.set(i(b), b.estado);
			this.#blocos.push(b);
			if (abrigo && b.y === 0 && b.estado !== "dirt") this.#acabamento.add(i(b));
		}
		for (const v of volta) {
			const p = { x: o.x + v.x, y: o.y + v.y, z: o.z + v.z };
			if (!this.dentro(p) || this.#quer.has(this.indice(p)) || this.#deOutra.has(this.indice(p))) continue;
			this.#quer.set(this.indice(p), null);
			this.#volta.add(this.indice(p));
			this.#acabamento.add(this.indice(p));
		}
		// Debaixo do piso ninguém vê: vai pedregulho. O que tapa vão em volta é terra, e com o tempo vira grama.
		const comPiso = new Set(blocos.filter((b) => b.y <= 2).map((b) => b.x * 4096 + b.z));
		for (const a of alicerce) {
			const embaixo = comPiso.has(a.x * 4096 + a.z);
			this.#quer.set(i(a), embaixo && !abrigo ? "cobblestone" : "dirt");
			this.#alicerce.add(i(a));
			if (!embaixo) this.#acabamento.add(i(a));
		}
	}

	/** No aterro serve qualquer bloco firme: primeiro o que saiu do próprio morro, guardando a terra que vai por cima. O resto sai da terra. */
	aterrarCom(itens: ReadonlyMap<string, number>): void {
		const tem = new Map(BLOCOS_COMUNS.map((i) => [i, itens.get(i) ?? 0]));
		const deCima = this.#blocos.filter((b) => b.estado === "dirt" && !this.#certo(this.indice({ x: this.#obra.origem.x + b.x, y: this.#obra.origem.y + b.y, z: this.#obra.origem.z + b.z }), b.estado)).length;
		tem.set("dirt", Math.max(0, (tem.get("dirt") ?? 0) - deCima));
		for (const i of this.#alicerce) {
			if (this.#certo(i, "")) continue;
			const [item, n] = [...tem].reduce((a, b) => (b[1] > a[1] ? b : a));
			this.#quer.set(i, n > 0 ? item : "dirt");
			if (n > 0) tem.set(item, n - 1);
		}
	}

	dentro(p: Pos): boolean {
		return p.x >= this.min.x && p.y >= this.min.y && p.z >= this.min.z && p.x < this.min.x + this.tam.x && p.y < this.min.y + this.tam.y && p.z < this.min.z + this.tam.z;
	}
	indice(p: Pos): number {
		return ((p.y - this.min.y) * this.tam.z + (p.z - this.min.z)) * this.tam.x + (p.x - this.min.x);
	}
	posicao(i: number): Pos {
		const x = i % this.tam.x;
		const resto = (i - x) / this.tam.x;
		const z = resto % this.tam.z;
		return { x: this.min.x + x, y: this.min.y + (resto - z) / this.tam.z, z: this.min.z + z };
	}
	*celulas(): Generator<Pos> {
		for (let i = 0; i < this.#mundo.length; i++) yield this.posicao(i);
	}
	ver(p: Pos): Bloco | undefined {
		return this.dentro(p) ? this.#mundo[this.indice(p)] : undefined;
	}
	anotar(b: Bloco): void {
		if (this.dentro(b)) this.#mundo[this.indice(b)] = b;
	}
	/** Enxerga tudo o que o projeto ocupa? */
	get lido(): boolean {
		return [...this.#quer.keys()].every((i) => this.#mundo[i]?.carregado);
	}

	#vago(b: Bloco | undefined): boolean {
		return b !== undefined && b.carregado && (b.ar || SUBSTITUI.test(b.id));
	}
	#certo(i: number, quer: Estado | null): boolean {
		const b = this.#mundo[i];
		if (!b) return false;
		if (this.#volta.has(i) && !b.ar && !this.#sai(b)) return true;
		// Num bosque de pé, a árvore é a colheita.
		// Cama armada num cômodo é de quem dorme ali, e baú a mais é do estoque.
		if (quer === null) return b.ar || PLANTADO.test(b.id) || (this.limpo && /_bed$|^chest$/.test(b.id)) || (this.limpo && this.#obra.projeto.nome === "bosque" && /_(log|leaves)$/.test(b.id));
		if (this.#alicerce.has(i)) return !b.ar && b.altura >= 0.9 && !b.id.endsWith("_leaves");
		return !b.ar && (confere(quer, b.estado) || this.#esperaAMetade(b, quer));
	}

	/** O que há na célula da outra metade deste baú do projeto, se já é um baú com que ele pode se juntar. */
	par(p: Pos, quer: Estado): Bloco | undefined {
		const o = outraMetade(p, quer), b = o && this.ver(o);
		return b && confere(quer.replace(/type=\w+/, "type=single"), b.estado) ? b : undefined;
	}
	/** O primeiro dos dois baús fica simples até chegar o outro, que então se junta a ele. Se os dois já estão ali, separados, só o principal fica. */
	#esperaAMetade(b: Bloco, quer: Estado): boolean {
		const o = outraMetade(b, quer);
		if (!o || !confere(quer.replace(/type=\w+/, "type=single"), b.estado)) return false;
		return !this.par(b, quer) || metadePrincipal(b, o).x === b.x && metadePrincipal(b, o).z === b.z;
	}

	/** Tirar esta terra de volta da casa faz bem? Não, se soltar água ou lava, ou se deixar uma árvore no ar. */
	#sai(b: Bloco): boolean {
		if (!NATURAL.test(b.id) && !BLOCOS_COMUNS.includes(b.id)) return false;
		if (LADOS.some((l) => l.y >= 0 && MOLHA.test(this.ver({ x: b.x + l.x, y: b.y + l.y, z: b.z + l.z })?.id ?? ""))) return false;
		for (let p = { ...b, y: b.y + 1 }; ; p = { ...p, y: p.y + 1 }) {
			const c = this.ver(p);
			if (!c || c.ar) return true;
			// Viga ou beiral da própria casa: não é árvore e não cai.
			if ((this.#quer.get(this.indice(p)) ?? "air") !== "air") return true;
			if (/_(log|stem|wood)$/.test(c.id)) return false;
			if (!this.#volta.has(this.indice(p))) return SUBSTITUI.test(c.id) || c.altura <= 0.2;
		}
	}

	/** Terra ou pedra que não é do projeto nem estava ali antes. */
	ehAndaime(p: Pos): boolean {
		const { chao } = this.#obra;
		const b = this.ver(p);
		if (!b || !BLOCOS_COMUNS.includes(b.id) || !this.limpo || !chao) return false;
		const i = this.indice(p);
		if (this.#deOutra.has(i)) return false;
		const quer = this.#quer.get(i);
		if (quer !== undefined) return !this.#certo(i, quer);
		const altura = p.x < chao.x || p.x >= chao.x + chao.largura ? undefined : chao.alturas[(p.z - chao.z) * chao.largura + (p.x - chao.x)];
		return altura !== undefined && p.y > altura;
	}

	/** Terra por cima de um vão que ainda dá para encher: posta agora, ela o fecharia oco. */
	esperaOFundo(t: Tarefinha, maxFalhas: number): boolean {
		const i = this.indice(t), baixo = this.indice({ ...t, y: t.y - 1 });
		return t.fazer === "por" && this.#alicerce.has(i) && this.#alicerce.has(baixo) && !this.#certo(baixo, "") && (this.falhas.get(baixo) ?? 0) < maxFalhas;
	}

	ehAcabamento(p: Pos): boolean { return this.#acabamento.has(this.indice(p)); }

	conferir(): { total: number; certos: number; faltam: BlocoDoProjeto[]; sobram: Pos[] } {
		const { origem: o } = this.#obra;
		const faltam = this.#blocos.filter((b) => !this.#certo(this.indice({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z }), b.estado));
		const sobram: Pos[] = [];
		for (const [i, quer] of this.#quer) if (quer === null && !this.#certo(i, null)) sobram.push(this.posicao(i));
		return { total: this.#blocos.length, certos: this.#blocos.length - faltam.length, faltam, sobram };
	}

	/** Tudo o que falta fazer, separado por etapa e na ordem delas. */
	pendencias(): { limpar: Tarefinha[]; estrutura: Tarefinha[]; andaime: Tarefinha[]; mobilia: Tarefinha[] } {
		const limpar: Tarefinha[] = [];
		const estrutura: Tarefinha[] = [];
		const mobilia: Tarefinha[] = [];
		const andaime: Tarefinha[] = [];
		const { limpo } = this;
		for (const [i, quer] of this.#quer) {
			if (this.#certo(i, quer)) continue;
			const p = this.posicao(i);
			const vago = this.#vago(this.#mundo[i]);
			const tirar: Tarefinha = { ...p, fazer: "tirar", estado: "", item: "", peso: 1 };
			if (quer === null) {
				// Água e lava não se quebram.
				if (/^(water|lava)$/.test(this.#mundo[i]?.id ?? "")) continue;
				(limpo && this.ehAndaime(p) ? andaime : limpar).push(tirar);
				continue;
			}
			const { item, quantidade } = itemDe(quer);
			const lista = ehMobilia(quer) ? mobilia : estrutura;
			const cru = comoSePoe(quer);
			if (!vago && cru !== quer && confere(cru, this.#mundo[i]!.estado)) {
				lista.push({ ...p, fazer: "ajeitar", estado: quer, item: quer.startsWith("stripped_") ? "axe" : "", peso: 1 });
				continue;
			}
			if (!vago) (limpo ? lista : limpar).push(tirar);
			// A outra metade da porta e da cama vem junto.
			else if (quantidade > 0) lista.push({ ...p, fazer: "por", estado: quer, item, peso: 1 });
		}
		if (limpo) for (const p of this.celulas()) if (!this.#quer.has(this.indice(p)) && this.ehAndaime(p)) andaime.push({ ...p, fazer: "tirar", estado: "", item: "", peso: 1 });
		return { limpar, estrutura, andaime, mobilia };
	}

	/** Este bloco pode ser posto agora? Devolve os vizinhos em que dá para encostá-lo. */
	apoios(t: Pick<Tarefinha, "x" | "y" | "z" | "estado">): Pos[] {
		return ladosQueServem(t.estado).map((l) => ({ x: t.x + l.x, y: t.y + l.y, z: t.z + l.z })).filter((v) => {
			const b = this.ver(v);
			return b !== undefined && b.carregado && !this.#vago(b) && !REAGE.test(b.id) && !/torch$|carpet$/.test(b.id);
		});
	}

	/**
	 * Onde pôr um bloco de apoio provisório para que `t` tenha onde encostar. No lugar de um bloco da obra,
	 * só se ele também não tem onde encostar: é o caso de um anel de vigas deitadas.
	 */
	apoioProvisorio(t: Tarefinha): Pos | undefined {
		const daObra = (v: Pos) => {
			const estado = this.#quer.get(this.indice(v));
			return estado ? this.apoios({ ...v, estado }).length > 0 : false;
		};
		return ladosQueServem(t.estado).map((l) => ({ x: t.x + l.x, y: t.y + l.y, z: t.z + l.z }))
			.filter((v) => this.dentro(v) && this.#vago(this.ver(v)) && !daObra(v) && this.apoios({ ...v, estado: "dirt" }).length > 0)
			// De preferência fora dos cômodos.
			.sort((a, b) => Number(this.#quer.has(this.indice(a))) - Number(this.#quer.has(this.indice(b))))[0];
	}

	#passa(p: Pos): boolean {
		const b = this.ver(p);
		// A veneziana que ainda não foi aberta é uma tampa fina: na altura da cabeça, não deixa passar nem subir.
		return b !== undefined && b.carregado && !PERIGO.test(b.id) && b.id !== "water" && !b.id.endsWith("_trapdoor") && (b.altura <= 0.2 || ABRE.test(b.id) || SOBE.test(b.id));
	}
	#chao(p: Pos): boolean {
		const b = this.ver(p);
		return b !== undefined && b.altura > 0.2 && b.altura <= 1 && !PERIGO.test(b.id) && !ABRE.test(b.id) && !SOBE.test(b.id);
	}
	#fica(p: Pos): boolean {
		return this.#passa(p) && this.#passa({ ...p, y: p.y + 1 }) && (this.#chao({ ...p, y: p.y - 1 }) || SOBE.test(this.ver(p)?.id ?? ""));
	}

	/** Quanto custa chegar a pé a cada célula, sem cavar nem empilhar. As mesmas regras do navegador. */
	alcancaveis(de: Pos): Map<number, { custo: number; descer: number }> {
		const saida = new Map<number, { custo: number; descer: number }>();
		// Faixas de custo em décimos: poucas dezenas de valores, dispensa uma fila de prioridade.
		const faixas: { p: Pos; custo: number; descer: number }[][] = [];
		const por = (p: Pos, custo: number, descer: number) => {
			if (!this.dentro(p)) return;
			const antes = saida.get(this.indice(p));
			if (antes && antes.custo <= custo) return;
			saida.set(this.indice(p), { custo, descer });
			(faixas[Math.round(custo * 10)] ??= []).push({ p, custo, descer });
		};
		por(de, 0, 0);
		for (let k = 1, p = { ...de, y: de.y - 1 }; this.ehAndaime(p); k++, p = { ...p, y: p.y - 1 }) por(p, k * 0.5, k);
		for (let f = 0; f < faixas.length; f++) {
			for (const { p, custo, descer } of faixas[f] ?? []) {
				if (saida.get(this.indice(p))!.custo < custo) continue;
				const acima = { ...p, y: p.y + 1 };
				if (SOBE.test(this.ver(acima)?.id ?? "") && this.#fica(acima)) por(acima, custo + 1.6, descer);
				const abaixo = { ...p, y: p.y - 1 };
				if (SOBE.test(this.ver(abaixo)?.id ?? "") && this.#fica(abaixo)) por(abaixo, custo + 1.2, descer);
				for (const l of HORIZONTAIS) {
					const h = { x: p.x + l.x, y: p.y, z: p.z + l.z };
					const alto = { ...h, y: h.y + 1 };
					if (this.#fica(h)) por(h, custo + (ABRE.test(this.ver(h)?.id ?? "") ? 2 : 1), descer);
					else if (this.#passa(h) && this.#passa(alto)) {
						for (let d = 1; d <= MAIOR_QUEDA; d++) {
							const q = { ...h, y: h.y - d };
							if (this.#fica(q)) {
								por(q, custo + 1 + 0.3 * d, descer);
								break;
							}
							if (!this.#passa(q)) break;
						}
					} else if (this.#passa({ ...p, y: p.y + 2 }) && this.#fica(alto)) por(alto, custo + 1.6, descer);
				}
			}
		}
		return saida;
	}

	/** Quem está de pé onde ainda vai um bloco da obra só sai dali pulando: nada pode ir sobre a cabeça dele. */
	#prende(pe: Pos, t: Tarefinha): boolean {
		return t.fazer === "por" && t.y === pe.y + 2 && t.x === pe.x && t.z === pe.z && !this.ehAndaime({ ...pe, y: pe.y - 1 })
			&& [pe, { ...pe, y: pe.y + 1 }].some((p) => this.#quer.get(this.indice(p)));
	}

	/** De pé em `pe`, alcança esta tarefa? */
	alcanca(pe: Pos, t: Tarefinha): boolean {
		if (this.#prende(pe, t)) return false;
		// Para o navegador, veneziana aberta é parede. Entre duas delas, em uma varanda, ele ficaria fechado.
		if (/_trapdoor\[.*open=true/.test(t.estado) && (t.y === pe.y || t.y === pe.y + 1) && Math.abs(t.x - pe.x) + Math.abs(t.z - pe.z) <= 1) return false;
		if (t.x === pe.x && t.z === pe.z && (t.y === pe.y || t.y === pe.y + 1 || (t.fazer === "tirar" && t.y === pe.y - 1))) return false;
		const olho = { x: pe.x + 0.5, y: pe.y + OLHOS, z: pe.z + 0.5 };
		return t.fazer !== "por" ? ateOBloco(olho, t) <= ALCANCE_DE_POR - 0.2 : this.apoios(t).some((a) => ateOBloco(olho, a) <= ALCANCE_DE_POR);
	}

	/**
	 * O melhor lugar para ficar agora: o que rende mais blocos por segundo, contando a caminhada e o andaime.
	 * Com `andaime` zero, só lugares a que se chega a pé.
	 */
	melhorPosto(de: Pos, tarefas: readonly Tarefinha[], andaime: number): Posto | undefined {
		if (tarefas.length === 0) return undefined;
		const perto = this.alcancaveis(de);
		let melhor: { pe: Pos; descer: number; subir: number; nota: number } | undefined;
		const avaliar = (pe: Pos, custo: number, descer: number, subir: number) => {
			// Pela escada de mão só se passa: o navegador não para no meio dela.
			if (SOBE.test(this.ver(pe)?.id ?? "") || this.ruins.has(this.indice(pe))) return;
			// De pé no baú ou na cama ele fica mais baixo do que a conta do alcance supõe.
			if (subir === 0 && MOBILIA.test(this.ver({ ...pe, y: pe.y - 1 })?.id ?? "")) return;
			let valor = 0;
			for (const t of tarefas) if (Math.abs(t.x - pe.x) <= 5 && Math.abs(t.z - pe.z) <= 5 && Math.abs(t.y - pe.y) <= 7 && this.alcanca(pe, t)) valor += t.peso;
			if (valor === 0) return;
			const nota = Math.min(valor, 40) / (custo + 4);
			if (!melhor || nota > melhor.nota) melhor = { pe, descer, subir, nota };
		};
		for (const [i, { custo, descer }] of perto) avaliar(this.posicao(i), custo, descer, 0);
		// Só sobe em andaime quando a pé não alcança mais nada: cada bloco empilhado também precisa ser tirado.
		if (!melhor && andaime > 0) {
			for (const [i, { custo, descer }] of perto) {
				const base = this.posicao(i);
				// Em cima da cama ou de meia laje o andaime não sobe: falta chão inteiro.
				if (!this.#chao({ ...base, y: base.y - 1 }) || this.ver({ ...base, y: base.y - 1 })!.altura < 0.9 || this.ver(base)?.altura !== 0 || !this.#vago(this.ver(base))) continue;
				let atrapalha = 0;
				for (let h = 1; h <= andaime; h++) {
					const pe = { ...base, y: base.y + h };
					if (!this.#passa({ ...pe, y: pe.y + 1 })) break;
					if (this.#quer.get(this.indice({ ...pe, y: pe.y - 1 }))) atrapalha += 6;
					avaliar(pe, custo + 5 * h + atrapalha, descer, h);
				}
			}
		}
		if (!melhor) return undefined;
		const { pe, descer, subir } = melhor;
		return { pe, descer, subir, tarefas: tarefas.filter((t) => this.alcanca(pe, t)) };
	}
}

const ateOBloco = (o: Pos, b: Pos) => Math.hypot(
	Math.max(b.x - o.x, 0, o.x - b.x - 1), Math.max(b.y - o.y, 0, o.y - b.y - 1), Math.max(b.z - o.z, 0, o.z - b.z - 1));

/** As tarefas da camada mais baixa inacabada e das logo acima, com peso maior para as de baixo. */
export function daVez(tarefas: readonly Tarefinha[], deCima = false): Tarefinha[] {
	if (tarefas.length === 0) return [];
	const ys = tarefas.map((t) => t.y);
	const ponta = deCima ? Math.max(...ys) : Math.min(...ys);
	return tarefas.flatMap((t) => {
		const d = Math.abs(t.y - ponta);
		return d <= JANELA ? [{ ...t, peso: 1 / (1 + d * 0.5) }] : [];
	});
}
