import { existe, familia, MADEIRAS, tora } from "./blocos.ts";
import { type Estilo, ESTILOS, type Modelo, MODELOS, type PedidoDeObra, type Projeto, type Tamanho, TAMANHOS } from "./contrato.ts";
import type { Elemento, Planta } from "./elementos.ts";
import { envelhecer, type Luxos, plantaRustica, TAMANHO_DO_MODELO } from "./rustico.ts";

export type PedidoCompleto = Required<Omit<PedidoDeObra, "arquivo" | "campo" | "bicho" | "lugar" | "modelo" | "terreno" | "largura" | "fundo">> & { estilo: Estilo; tamanho: Tamanho; modelo?: Modelo };

const PAREDE: Readonly<Record<Estilo, string>> = { cabana: "log", campo: "planks", pedra: "cobblestone", moderna: "planks", torre: "cobblestone", deserto: "sandstone", rustico: "log" };
/** Material de parede que já diz o estilo de quem não escolheu um. */
const ESTILO_DA_PAREDE: Readonly<Record<string, Estilo>> = { log: "cabana", planks: "campo", sandstone: "deserto", red_sandstone: "deserto" };
const ANDARES: Readonly<Record<Estilo, readonly [number, number, number]>> = {
	cabana: [1, 1, 2], campo: [1, 2, 2], pedra: [1, 1, 2], moderna: [1, 1, 2], torre: [2, 3, 3], deserto: [1, 1, 2], rustico: [1, 1, 1],
};
const NOME_DA_MADEIRA: Readonly<Record<string, string>> = {
	oak: "carvalho", spruce: "pinheiro", birch: "bétula", jungle: "madeira da selva", acacia: "acácia", dark_oak: "carvalho escuro", mangrove: "mangue",
	cherry: "cerejeira", pale_oak: "carvalho pálido", poplar: "álamo", bamboo: "bambu", crimson: "carmesim", warped: "madeira distorcida",
};

/** Material da parede como `planks`, `log` ou o id de um bloco inteiro. */
function normalizarParede(parede: string): string {
	const p = parede.toLowerCase().replace(/^minecraft:/, "");
	if (/^(planks?|wood|wooden)$|_planks$/.test(p)) return "planks";
	if (/^logs?$|_(log|stem|wood)$/.test(p)) return "log";
	const id = [p, `${p}s`].find(existe);
	if (!id) throw new Error(`não conheço o material de parede "${parede}"`);
	return familia(id).cheio;
}

/** Decide o que quem pediu não disse. */
export function completar(p: PedidoDeObra, madeiraDaRegiao = "oak"): PedidoCompleto {
	const conhecida = (m: string | undefined) => MADEIRAS.find((x) => x === m);
	const parede = p.parede ? normalizarParede(p.parede) : undefined;
	const pronto = MODELOS.find((m) => m === p.modelo) ?? (p.estilo === "rustico" ? MODELOS.find((m) => TAMANHO_DO_MODELO[m] === (p.tamanho ?? "pequena")) : undefined);
	const modelo = pronto === "celeiro" && p.modelo !== "celeiro" ? "estalagem" : pronto;
	const estilo = modelo ? "rustico" : ESTILOS.find((e) => e === p.estilo) ?? (parede === undefined ? "cabana" : ESTILO_DA_PAREDE[parede] ?? "pedra");
	const tamanho = modelo ? TAMANHO_DO_MODELO[modelo] : TAMANHOS.find((t) => t === p.tamanho) ?? ((p.andares ?? 1) > 1 && estilo !== "torre" ? "media" : "pequena");
	const daParede = p.parede && MADEIRAS.find((m) => p.parede!.replace(/^minecraft:/, "").replace(/_(planks|log|stem|wood)$/, "") === m);
	return {
		estilo, tamanho, ...(modelo ? { modelo } : {}),
		madeira: conhecida(p.madeira) ?? (daParede || undefined) ?? conhecida(madeiraDaRegiao) ?? "oak",
		parede: parede ?? PAREDE[estilo],
		andares: Math.min(3, Math.max(estilo === "torre" ? 2 : 1, Math.round(p.andares ?? ANDARES[estilo][TAMANHOS.indexOf(tamanho)]!))),
	};
}

/** O desenho pronto de cada estilo, para quando não há IA. */
export function plantaDoEstilo(p: PedidoCompleto, madeiras: readonly string[] = [p.madeira]): Planta {
	const m = p.madeira;
	if (p.estilo === "rustico") return plantaRustica(p.modelo ?? "lenhador", madeiras);
	const parede = p.parede === "planks" ? `${m}_planks` : p.parede === "log" ? tora(m) : p.parede;
	const f = familia(parede);
	const paleta: Paleta = {
		parede,
		// Colunas da mesma tora da parede sumiriam nela.
		estrutura: parede === tora(m) && p.estilo !== "cabana" ? `${m}_planks` : tora(m),
		tora: tora(m), tabua: `${m}_planks`, laje: `${m}_slab`, cerca: `${m}_fence`, porta: `${m}_door`,
		base: "cobblestone", vidro: "glass_pane",
		laje_alta: `${m}_slab[type=top]`, viga: `${tora(m)}[axis=z]`, laje_pedra: f.laje && f.cheio === parede ? f.laje : `${m}_slab`,
		pedra: p.parede === "planks" || p.parede === "log" || !f.escada || !f.laje ? "cobblestone" : parede,
	};
	const o = new Obra(p, paleta);
	DESENHOS[p.estilo](o);
	const usados = new Set(o.elementos.flatMap((e) => Object.values(e)));
	return {
		nome: `${{ cabana: "cabana", campo: "casa de campo", pedra: "casa de pedra", moderna: "casa moderna", torre: "torre", deserto: "casa do deserto" }[p.estilo as Exclude<Estilo, "rustico">]} de ${NOME_DA_MADEIRA[m] ?? m}`,
		estilo: p.estilo, paleta: Object.fromEntries(Object.entries(paleta).filter(([n]) => usados.has(n))), elementos: o.elementos,
	};
}

/** Último toque no projeto: só o rústico tem. */
export const acabar = (projeto: Projeto, luxos: Luxos = {}): Projeto => (projeto.estilo === "rustico" ? envelhecer(projeto, luxos) : projeto);

type Paleta = Record<"parede" | "estrutura" | "tora" | "tabua" | "laje" | "cerca" | "porta" | "base" | "vidro" | "pedra" | "laje_alta" | "laje_pedra" | "viga", string>;
type Medidas = readonly [largura: number, profundidade: number];

class Obra {
	readonly elementos: Elemento[] = [];
	readonly p: PedidoCompleto;
	readonly paleta: Paleta;
	constructor(p: PedidoCompleto, paleta: Paleta) {
		this.p = p;
		this.paleta = paleta;
	}
	por(...e: Elemento[]): void { this.elementos.push(...e); }
	medidas(pequena: Medidas, media: Medidas, grande: Medidas): Medidas { return { pequena, media, grande }[this.p.tamanho]; }
	get grande(): boolean { return this.p.tamanho === "grande"; }
	get pequena(): boolean { return this.p.tamanho === "pequena"; }

	/** Altura da parede sob telhado inclinado: o último andar aproveita o vão do telhado e pede uma fiada a menos. */
	altura(): number {
		return this.p.andares > 1 ? 4 * this.p.andares - 2 : this.pequena ? 3 : 4;
	}
	/** Degrau com rumo; `virado` fica de cabeça para baixo, como mão-francesa. */
	degrau(material: "tabua" | "pedra" | "base", facing: string, virado = false): string {
		return `${familia(this.paleta[material]).escada}[facing=${facing}${virado ? ",half=top" : ""}]`;
	}
	janelas(y: number, altura: number, lista: readonly (readonly [x: number, z: number, largura: number])[], peitoril?: string): void {
		for (const [x, z, largura] of lista) this.por({ tipo: "janela", x, y, z, largura, altura, bloco: "vidro", ...(peitoril ? { peitoril } : {}) });
	}
	tochas(y: number, ...lista: readonly (readonly [x: number, z: number])[]): void {
		for (const [x, z] of lista) this.por({ tipo: "luz", x, y, z });
	}
	/** Chaminé encostada por fora na parede leste, com pé largo. */
	chamine(x: number, z: number, topo: number): void {
		this.por(
			{ tipo: "bloco", x, y: 1, z: z - 1, altura: 2, profundidade: 3, bloco: "base" },
			{ tipo: "chamine", x, y: 1, z, altura: topo, bloco: "base" },
		);
	}
	/**
	 * Pisos de cima, escada, divisórias, móveis e tochas de um corpo com o canto em (0, 0).
	 * A escada fica na parede oeste; a porta de entrada, na parede norte, longe do canto.
	 * `larguras`: de cada andar. `frente`: quanto os andares de cima avançam para o norte.
	 */
	interior(larguras: readonly number[], P: number, { fornalha = 2, frente = 0 } = {}): void {
		const dz = P - 2;
		const n = larguras.length;
		for (let a = 1; a < n; a++) this.por({ tipo: "piso", x: 1, y: 4 * a, z: 1 - frente, largura: larguras[a]! - 2, profundidade: dz + frente, bloco: "tabua" });
		if (n > 1 && P < 9) this.por({ tipo: "escada", x: 1, y: 1, z: dz, altura: 4 * (n - 1), rumo: "south", bloco: "ladder" });
		else for (let a = 0; a < n - 1; a++) this.por({ tipo: "escada", x: 1, y: 4 * a + 1, z: 2, altura: 4, rumo: "south", bloco: "tabua" });
		for (const [a, L] of larguras.entries()) {
			const y = 4 * a + 1;
			const dx = L - 2;
			const topo = a === n - 1;
			const norte = a === 0 ? 1 : 1 - frente;
			// Dois cômodos por andar: atravessado nas casas fundas, ao lado nas largas.
			if (P >= 12) {
				this.por({ tipo: "divisoria", x: 1, y, z: 8, eixo: "x", comprimento: dx, altura: 3, bloco: "tabua" }, { tipo: "vazio", x: 3, y, z: 8, largura: 1, altura: 2, profundidade: 1 });
				this.tochas(y + 2, [1, 9]);
				this.por({ tipo: "movel", x: 1, y, z: dz, bloco: "barrel", rumo: "north" });
			} else if (L >= 12) {
				const x = L - 5;
				this.por({ tipo: "divisoria", x, y, z: norte, eixo: "z", comprimento: dz - norte + 1, altura: 3, bloco: "tabua" }, { tipo: "vazio", x, y, z: 4, largura: 1, altura: 2, profundidade: 1 });
				this.tochas(y + 2, [x + 1, dz]);
				this.por({ tipo: "movel", x: x + 1, y, z: norte, bloco: "barrel", rumo: "south" });
			}
			this.tochas(y + 2, [1, norte]);
			if (L >= 9 || P >= 9) this.tochas(y + 2, [dx, norte]);
			if (a === 0) this.por({ tipo: "movel", x: dx, y, z: 1, bloco: "crafting_table", rumo: "west" }, { tipo: "movel", x: dx, y, z: fornalha, bloco: "furnace", rumo: "west" });
			if (topo) this.por({ tipo: "movel", x: dx - 1, y, z: dz, bloco: "white_bed", rumo: "east" });
			if (topo || a === 0) this.por({ tipo: "movel", x: dx, y, z: dz - 1, bloco: "chest", rumo: "west" });
			else this.por({ tipo: "movel", x: dx, y, z: dz, bloco: "barrel", rumo: "west" });
		}
	}
}

/** Vãos entre as colunas que `paredes` levanta com esta distância, como [começo, largura]. */
function vaos(lado: number, pilares: number): [number, number][] {
	const n = Math.max(1, Math.round((lado - 1) / pilares));
	const c = Array.from({ length: n + 1 }, (_, i) => Math.round(i * (lado - 1) / n));
	return c.slice(1).map((fim, i): [number, number] => [c[i]! + 1, fim - c[i]! - 1]).filter(([, l]) => l > 0);
}

const DESENHOS: Readonly<Record<Exclude<Estilo, "rustico">, (o: Obra) => void>> = { cabana, campo, pedra, moderna, torre, deserto };

/** Toras deitadas e telhado de duas águas que avança para cobrir a varanda. */
function cabana(o: Obra): void {
	const [L, P] = o.medidas([7, 7], [9, 9], [11, 13]);
	const n = o.p.andares;
	const H = o.altura();
	const meio = (L - 1) / 2;
	const l = o.pequena ? 1 : 2;
	const cz = P >= 12 ? 5 : P - 4;
	o.por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: "tabua", borda: "base" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: n > 1 ? 4 : H, bloco: "parede", cantos: "estrutura", base: "base" },
	);
	if (n > 1) o.por({ tipo: "paredes", x: 0, y: 5, z: 0, largura: L, profundidade: P, altura: H - 4, bloco: "tabua", cantos: "estrutura" });
	for (let a = 0; a < n; a++) {
		const y = 4 * a + 1;
		o.por({ tipo: "porta", x: meio, y, z: 0, bloco: "porta" });
		o.janelas(y + 1, 1, [[1, 0, l], [L - 1 - l, 0, l], [0, P - 3, 1], [0, 2, 1], [L - 1, cz === 3 ? 5 : 2, 1], [meio, P - 1, 1]]);
		if (P >= 12) o.janelas(y + 1, 1, [[L - 1, P - 3, 1]]);
		// Varanda no térreo e, nos andares de cima, sacadas sobre ela.
		o.por({ tipo: "varanda", x: 0, y: 4 * a, z: -2, largura: L, profundidade: 2, altura: a === n - 1 ? H - 4 * a : 3, piso: "tabua", pilares: "tora", guarda: "cerca" });
	}
	o.por(
		{ tipo: "bloco", x: 1, y: H, z: -2, largura: L - 2, bloco: "tora" },
		{ tipo: "telhado", forma: "duas-aguas", x: 0, y: H + 1, z: 0, largura: L, profundidade: P, eixo: "z", beiral: 1, avanco: 3, bloco: "tabua", empena: "tabua", borda: "base" },
		{ tipo: "janela", x: meio, y: H + 2, z: 0, largura: 1, altura: 1, bloco: "vidro" },
	);
	o.interior(Array(n).fill(L), P, { fornalha: cz });
	o.chamine(L, cz, H + 2 + meio);
	o.tochas(2, [meio - 1, -1]);
}

/** Enxaimel: esqueleto de toras à vista, telhado escuro e andar de cima avançado sobre a entrada. */
function campo(o: Obra): void {
	const [L, P] = o.medidas([7, 7], [9, 9], [11, 13]);
	const n = o.p.andares;
	const H = o.altura();
	const meio = (L - 1) / 2;
	const f = n > 1 ? 1 : 0;
	const pilares = L === 7 ? 2 : 3;
	o.por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: "tabua", borda: "base" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: f ? 3 : H, bloco: "parede", cantos: "estrutura", pilares, base: "base" },
	);
	for (let a = 1; a < n; a++) o.por(
		{ tipo: "paredes", x: 0, y: 4 * a, z: -f, largura: L, profundidade: P + f, altura: 1, bloco: "estrutura" },
		{ tipo: "paredes", x: 0, y: 4 * a + 1, z: -f, largura: L, profundidade: P + f, altura: a === n - 1 ? 2 : 3, bloco: "parede", cantos: "estrutura", pilares },
	);
	if (f) for (const x of new Set(vaos(L, pilares).flatMap(([c, l]) => [c - 1, c + l]))) o.por({ tipo: "bloco", x, y: 3, z: -1, bloco: o.degrau("tabua", "south", true) });
	o.por({ tipo: "telhado", forma: "duas-aguas", x: 0, y: H + 1, z: -f, largura: L, profundidade: P + f, eixo: "z", beiral: 1, bloco: "base", empena: "parede", borda: "tabua" });
	// O triângulo da frente e o de trás repetem o esqueleto: viga deitada e colunas ao lado da janela.
	for (const z of [-f, P - 1]) {
		o.por({ tipo: "bloco", x: 1, y: H + 1, z, largura: L - 2, bloco: "estrutura" });
		for (const x of [meio - 3, meio - 1, meio + 1, meio + 3]) {
			const alto = Math.min(x, L - 1 - x) - 1;
			if (alto > 0) o.por({ tipo: "pilar", x, y: H + 2, z, altura: alto, bloco: "estrutura" });
		}
		o.janelas(H + 2, 1, [[meio, z, 1]]);
	}
	for (let a = 0; a < n; a++) {
		const y = 4 * a + 1;
		const alta = a === 0 && H > 3 || a > 0 && a < n - 1 ? 2 : 1;
		const z = a === 0 ? 0 : -f;
		const daFrente = vaos(L, pilares).filter(([c, l]) => a > 0 || meio < c || meio >= c + l);
		o.janelas(y + 1, alta, daFrente.filter(([, l]) => l < 3).map(([c, l]) => [c, z, l]), a > 0 || !f ? "tabua" : undefined);
		if (a > 0 && L === 11) o.janelas(y + 1, alta, [[meio, z, 1]], "tabua");
		for (const [c, l] of vaos(P + (a ? f : 0), pilares).filter((_, i) => i % 2 === 0)) o.janelas(y + 1, 1, [[0, z + c, l], [L - 1, z + c, l]]);
		o.janelas(y + 1, 1, [[meio, P - 1, 1]]);
	}
	o.por({ tipo: "porta", x: meio, y: 1, z: 0, bloco: "porta" });
	if (!f) o.por({ tipo: "bloco", x: meio - 1, y: 3, z: -1, largura: 3, bloco: "laje" });
	o.interior(Array(n).fill(L), P, { frente: f });
	o.tochas(2, [meio - 1, -1], [meio + 1, -1]);
}

/** Pedra bruta, telhado de madeira correndo de lado, chaminé na empena; a grande ganha uma ala de frente. */
function pedra(o: Obra): void {
	const [L, P] = o.medidas([7, 7], [11, 9], [13, 9]);
	const n = o.p.andares;
	const H = o.altura();
	const cz = (P - 1) / 2;
	const cume = H + 1 + cz;
	const ala = o.grande ? { x: 2, largura: 7, z: -4 } : undefined;
	const px = ala ? 5 : (L - 1) / 2;
	if (ala) o.por(
		{ tipo: "piso", x: ala.x, y: 0, z: ala.z, largura: ala.largura, profundidade: -ala.z, bloco: "tabua", borda: "base" },
		{ tipo: "paredes", x: ala.x, y: 1, z: ala.z, largura: ala.largura, profundidade: 1 - ala.z, altura: 3, bloco: "parede", cantos: "estrutura" },
		{ tipo: "telhado", forma: "duas-aguas", x: ala.x, y: 4, z: ala.z, largura: ala.largura, profundidade: -ala.z, eixo: "z", beiral: 1, bloco: "tabua", empena: "parede", borda: "tabua" },
	);
	o.por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: "tabua", borda: "base" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: H, bloco: "parede", cantos: "estrutura", topo: "estrutura" },
	);
	for (let a = 1; a < n; a++) o.por({ tipo: "paredes", x: 0, y: 4 * a, z: 0, largura: L, profundidade: P, altura: 1, bloco: "estrutura" });
	o.por({ tipo: "telhado", forma: "duas-aguas", x: 0, y: H + 1, z: 0, largura: L, profundidade: P, eixo: "x", beiral: 1, bloco: "tabua", empena: "parede", borda: "tabua" });
	const alta = H > 3 ? 2 : 1;
	if (ala) {
		o.por({ tipo: "vazio", x: 4, y: 1, z: 0, largura: 3, altura: 2, profundidade: 1 }, { tipo: "porta", x: px, y: 1, z: ala.z, bloco: "porta" });
		o.janelas(2, 1, [[3, ala.z, 1], [7, ala.z, 1], [ala.x, -2, 1], [ala.x + 6, -2, 1]], "tabua");
		o.janelas(5, 1, [[px, ala.z, 1]]);
		o.janelas(2, 2, [[L - 3, 0, 1]], "tabua");
		o.tochas(3, [3, -3], [7, -3]);
		o.tochas(2, [px - 1, ala.z - 1], [px + 1, ala.z - 1]);
		for (let a = 1; a < n; a++) o.janelas(4 * a + 2, 1, a === 1 ? [[L - 3, 0, 1]] : [[2, 0, 2], [6, 0, 1], [L - 4, 0, 2]]);
	} else {
		// Alpendre de três blocos sobre a porta, na altura do beiral.
		o.por({ tipo: "porta", x: px, y: 1, z: 0, bloco: "porta" }, { tipo: "varanda", x: px - 1, y: 0, z: -2, largura: 3, profundidade: 2, altura: 2, piso: "base", pilares: "cerca", cobertura: "laje" });
		o.janelas(2, alta, o.pequena ? [[1, 0, 1], [5, 0, 1]] : [[2, 0, 1], [L - 3, 0, 1]], "tabua");
		for (let a = 1; a < n; a++) o.janelas(4 * a + 2, 1, [[px, 0, 1], [px - 3 + (o.pequena ? 1 : 0), 0, 1], [px + 3 - (o.pequena ? 1 : 0), 0, 1]]);
		o.tochas(2, [px - 1, -1]);
	}
	for (let a = 0; a < n; a++) {
		o.janelas(4 * a + 2, 1, [[0, cz, 1], [(L - 1) / 2 - 1, P - 1, 1], [(L - 1) / 2 + 1, P - 1, 1]]);
		// Contrafortes nos cantos dão espessura à parede lisa.
		if (a === 0 && !o.pequena) for (const z of [-1, P]) for (const x of [0, L - 1]) o.por(
			{ tipo: "bloco", x, y: 1, z, altura: 2, bloco: "pedra" },
			{ tipo: "bloco", x, y: 3, z, bloco: o.degrau("pedra", z < 0 ? "south" : "north") },
		);
	}
	o.janelas(H + 2, 1, [[0, cz, 1]]);
	o.interior(Array(n).fill(L), P, { fornalha: cz });
	o.chamine(L, cz, cume + 2);
}

/** Volumes retos de madeira, parede de pedra que avança e passa do telhado, vidro grande e lajes planas. */
function moderna(o: Obra): void {
	const [L, P] = o.medidas([8, 7], [12, 9], [14, 9]);
	const n = o.p.andares;
	// Corpo alto à esquerda; à direita um anexo baixo, cujo telhado vira terraço quando há andar de cima.
	const A = o.pequena ? L : 8;
	const alto = n > 1 ? 4 * n : o.pequena ? 4 : 5;
	o.por({ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: "tabua", borda: "base" });
	if (A < L) o.por(
		{ tipo: "paredes", x: A - 1, y: 1, z: 0, largura: L - A + 1, profundidade: P, altura: 3, bloco: "base", cantos: "base" },
		{ tipo: "piso", x: A, y: 4, z: -1, largura: L - A + 1, profundidade: P + 2, bloco: n > 1 ? "tabua" : "laje", borda: "tora" },
	);
	o.por({ tipo: "paredes", x: 0, y: 1, z: 0, largura: A, profundidade: P, altura: (n > 1 ? 4 : alto) - 1, bloco: "parede", cantos: "estrutura" });
	for (let a = 1; a < n; a++) o.por(
		{ tipo: "piso", x: 0, y: 4 * a, z: -2, largura: A, profundidade: P + 2, bloco: "tabua", borda: "tora" },
		{ tipo: "paredes", x: 0, y: 4 * a + 1, z: -2, largura: A, profundidade: P + 2, altura: 3, bloco: "parede", cantos: "estrutura" },
	);
	const f = n > 1 ? 1 : 0;
	o.por(
		{ tipo: "telhado", forma: "plano", x: 0, y: alto, z: -2 - f, largura: A + 1, profundidade: P + 3 + f, beiral: 0, bloco: "laje" },
		{ tipo: "paredes", x: 0, y: alto, z: -2 - f, largura: A + 1, profundidade: P + 3 + f, altura: 1, bloco: "tora" },
		{ tipo: "bloco", x: 0, y: 1, z: -2 - f, altura: alto + 1, profundidade: P + 2 + f, bloco: "base" },
		{ tipo: "pilar", x: A - 1, y: 1, z: -2, altura: (n > 1 ? 4 : alto) - 1, bloco: "tora" },
		{ tipo: "bloco", x: 1, y: 0, z: -2, largura: A - 1, profundidade: 2, bloco: "laje_alta" },
	);
	// Frestas quebram a parede de pedra.
	for (let a = 0; a < n; a++) o.janelas(4 * a + 2, 1, [[0, P - 3, 1]]);
	o.por({ tipo: "porta", x: 2, y: 1, z: 0, bloco: "porta" });
	o.janelas(1, alto === 5 ? 3 : 2, [[4, 0, A - 5]]);
	if (A < L) {
		o.por({ tipo: "vazio", x: A - 1, y: 1, z: 3, largura: 1, altura: 2, profundidade: 3 });
		o.janelas(2, 1, [[A + 1, 0, L - A - 2], [A + 1, P - 1, L - A - 2]]);
		o.tochas(3, [A, 1], [L - 2, P - 2]);
		o.por({ tipo: "movel", x: L - 2, y: 1, z: 1, bloco: "barrel", rumo: "west" });
	} else o.janelas(2, 1, [[A - 1, 2, 3]]);
	o.janelas(2, 1, [[3, P - 1, 3]]);
	for (let a = 1; a < n; a++) {
		o.janelas(4 * a + 1, 2, [[2, -2, A - 4]]);
		o.janelas(4 * a + 2, 1, [[3, P - 1, 3]]);
		if (A === L) o.janelas(4 * a + 2, 1, [[A - 1, 1, 3]]);
	}
	if (n > 1 && A < L) o.por(
		{ tipo: "porta", x: A - 1, y: 5, z: 3, bloco: "porta" },
		{ tipo: "bloco", x: A, y: 5, z: -1, largura: L - A + 1, bloco: "cerca" },
		{ tipo: "bloco", x: A, y: 5, z: P, largura: L - A + 1, bloco: "cerca" },
		{ tipo: "bloco", x: L, y: 5, z: 0, profundidade: P, bloco: "cerca" },
	);
	o.interior(Array(n).fill(A), P, { frente: 2 * f });
	o.tochas(2, [3, -1]);
}

/** Fuste de pedra com pé largo e, no alto, um quarto de madeira que passa da parede, sob telhado pontudo. */
function torre(o: Obra): void {
	const [L] = o.medidas([5, 5], [5, 5], [7, 7]);
	const n = o.p.andares;
	const T = 4 * (n - 1);
	const meio = (L - 1) / 2;
	const y = T + 1;
	o.por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: L, bloco: "tabua", borda: "base" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: L, altura: T - 1, bloco: "parede" },
	);
	for (let a = 1; a < n - 1; a++) o.por({ tipo: "piso", x: 1, y: 4 * a, z: 1, largura: L - 2, profundidade: L - 2, bloco: "tabua" });
	o.por(
		{ tipo: "piso", x: -1, y: T, z: -1, largura: L + 2, profundidade: L + 2, bloco: "tabua", borda: "tora" },
		{ tipo: "paredes", x: -1, y, z: -1, largura: L + 2, profundidade: L + 2, altura: 3, bloco: "tabua", cantos: "tora" },
		{ tipo: "telhado", forma: "quatro-aguas", x: -1, y: T + 4, z: -1, largura: L + 2, profundidade: L + 2, beiral: 1, bloco: "tabua" },
	);
	for (let i = 0; i < L; i++) {
		const lados = [[i, -1, "south"], [i, L, "north"], [-1, i, "east"], [L, i, "west"]] as const;
		for (const [x, z, rumo] of lados) {
			if (i % 2 === 0) o.por({ tipo: "bloco", x, y: T - 1, z, bloco: o.degrau("pedra", rumo, true) });
			if (z !== -1 || Math.abs(x - meio) > 1) o.por({ tipo: "bloco", x, y: 1, z, bloco: o.degrau("pedra", rumo) });
		}
	}
	// A torre grande tem uma casinha de entrada encostada no pé.
	const ez = o.grande ? -4 : 0;
	if (o.grande) {
		const x = meio - 2;
		o.por(
			{ tipo: "vazio", x: x - 1, y: 1, z: -4, largura: 7, altura: 3, profundidade: 4 },
			{ tipo: "piso", x, y: 0, z: ez, largura: 5, profundidade: 4, bloco: "tabua", borda: "base" },
			{ tipo: "paredes", x, y: 1, z: ez, largura: 5, profundidade: 5, altura: 3, bloco: "parede", cantos: "tora" },
			{ tipo: "telhado", forma: "duas-aguas", x, y: 4, z: ez, largura: 5, profundidade: 4, eixo: "z", beiral: 1, bloco: "tabua", empena: "parede", borda: "tabua" },
			{ tipo: "bloco", x, y: 1, z: 0, largura: 5, altura: 6, bloco: "parede" },
			{ tipo: "vazio", x: meio, y: 1, z: 0, largura: 1, altura: 2, profundidade: 1 },
		);
		o.tochas(3, [x + 1, -1]);
		o.janelas(2, 1, [[x, -2, 1], [x + 4, -2, 1]]);
	}
	o.por({ tipo: "porta", x: meio, y: 1, z: ez, bloco: "porta" });
	for (let a = 0; a < n - 1; a++) {
		o.janelas(4 * a + 2, 1, [[0, meio, 1], [L - 1, meio, 1]]);
		if (a > 0) o.janelas(4 * a + 2, 1, [[meio, 0, 1]]);
	}
	const larga = o.pequena ? 1 : 3;
	const c = meio - (larga - 1) / 2;
	o.janelas(y + 1, 1, [[c, -1, larga], [-1, c, larga], [L, c, larga], [c, L, larga]]);
	o.por({ tipo: "escada", x: 1, y: 1, z: L - 2, altura: T, rumo: "south", bloco: "ladder" });
	const d = L - 2;
	o.por(
		{ tipo: "movel", x: d, y: 1, z: 1, bloco: "crafting_table", rumo: "west" }, { tipo: "movel", x: d, y: 1, z: 2, bloco: "furnace", rumo: "west" }, { tipo: "movel", x: d, y: 1, z: 3, bloco: "chest", rumo: "west" },
		{ tipo: "movel", x: L - 2, y, z: L - 1, bloco: "white_bed", rumo: "east" }, { tipo: "movel", x: L - 1, y, z: L - 2, bloco: "chest", rumo: "west" },
	);
	for (let a = 0; a < n - 1; a++) {
		o.tochas(4 * a + 3, [1, 1]);
		if (a > 0) o.por({ tipo: "movel", x: d, y: 4 * a + 1, z: d, bloco: "barrel", rumo: "west" });
	}
	o.tochas(y + 2, [0, 0]);
	if (!o.pequena) o.tochas(y + 2, [L - 1, 0]);
	o.tochas(2, [meio - 1, ez - 1], [meio + 1, ez - 1]);
}

/** Paredes claras e lisas com pontas de viga, telhado plano com mureta em degraus e portal grosso. */
function deserto(o: Obra): void {
	const [L, P] = o.medidas([7, 7], [9, 9], [13, 9]);
	const n = o.p.andares;
	// Os andares de cima ocupam só o lado esquerdo; o resto do telhado é terraço.
	const A = n > 1 && !o.pequena ? L === 13 ? 7 : 6 : L;
	const meio = L === 13 ? 6 : (L - 1) / 2;
	o.por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: "tabua", borda: "base" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: n > 1 ? 3 : 4, bloco: "parede" },
	);
	// Uma cinta de toras no nível do telhado poupa pedra: cada arenito são quatro areias.
	const mureta = (y: number, largura: number) => {
		o.por({ tipo: "telhado", forma: "plano", x: 0, y, z: 0, largura, profundidade: P, beiral: 0, bloco: "tabua", borda: "laje_pedra" });
		o.por({ tipo: "paredes", x: 0, y, z: 0, largura, profundidade: P, altura: 1, bloco: "tora" });
		for (const x of [0, largura - 1]) for (const z of [0, P - 1]) o.por({ tipo: "bloco", x, y, z, bloco: "parede", altura: 2 }, { tipo: "bloco", x, y: y + 2, z, bloco: "laje_pedra" });
	};
	const y1 = n > 1 ? 4 : 5;
	mureta(y1, L);
	for (let a = 1; a < n; a++) {
		o.por({ tipo: "paredes", x: 0, y: 4 * a + 1, z: 0, largura: A, profundidade: P, altura: 3, bloco: "parede" });
		mureta(4 * a + 4, A);
	}
	for (let a = 0; a < n; a++) {
		const largura = a === 0 ? L : A;
		const y = n > 1 ? 4 * a + 4 : 5;
		for (let x = 1; x < largura; x += 2) if (y > 4 || Math.abs(x - meio) > 1) for (const z of [-1, P]) o.por({ tipo: "bloco", x, y, z, bloco: "viga" });
		o.janelas(4 * a + 2, 1, [[0, P === 7 ? 3 : 6, 1], [largura - 1, P === 7 ? 3 : 6, 1], [2, P - 1, 1], [largura - 3, P - 1, 1]]);
		o.janelas(4 * a + 2, 1, a === 0 ? L === 13 ? [[2, 0, 2], [9, 0, 2]] : [[1, 0, 1], [L - 2, 0, 1]] : [[2, 0, A - 4]]);
	}
	// Portal: a porta fica no fundo de um vão grosso.
	o.por(
		{ tipo: "bloco", x: meio - 1, y: 1, z: -1, largura: 3, altura: 3, bloco: "parede" }, { tipo: "bloco", x: meio - 1, y: 4, z: -1, largura: 3, bloco: "laje_pedra" },
		{ tipo: "vazio", x: meio, y: 1, z: -1, largura: 1, altura: 2, profundidade: 1 }, { tipo: "bloco", x: meio, y: 0, z: -1, bloco: "base" },
		{ tipo: "porta", x: meio, y: 1, z: 0, bloco: "porta" },
	);
	if (A < L) o.por({ tipo: "porta", x: A - 1, y: 5, z: 3, bloco: "porta" });
	o.interior([L, ...Array<number>(n - 1).fill(A)], P);
	o.tochas(2, [meio - 1, -2], [meio + 1, -2]);
}
