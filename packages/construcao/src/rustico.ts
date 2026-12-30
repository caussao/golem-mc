import { tora } from "./blocos.ts";
import type { BlocoDoProjeto, Modelo, Projeto, Rumo, Tamanho } from "./contrato.ts";
import type { Elemento, Planta } from "./elementos.ts";
import { estadoDaMetade } from "./armazem.ts";
import { escreverEstado, lerEstado, PASSO } from "./estados.ts";

/** O estilo rústico: seis casas prontas, que só mudam de madeira e de enfeite conforme o que há no lugar. */

/** De que madeira é cada parte. `escura` também pode ser pedregulho, onde só há uma ou duas espécies. */
interface Madeiras { clara: string; media: string; escura: string; telha: string; remate?: string }

/** Da mais clara para a mais escura. */
const DE_CLARA_A_ESCURA = ["birch", "pale_oak", "oak", "jungle", "poplar", "acacia", "cherry", "mangrove", "spruce", "dark_oak"];

function papeis(madeiras: readonly string[]): Madeiras {
	const [clara, ...resto] = [...new Set(madeiras)].slice(0, 3).sort((a, b) => DE_CLARA_A_ESCURA.indexOf(a) - DE_CLARA_A_ESCURA.indexOf(b));
	const [media, escura] = resto;
	if (clara === undefined) throw new Error("falta dizer a madeira");
	if (escura) return { clara, media: media!, escura, telha: escura };
	if (media) return { clara, media, escura: "cobblestone", telha: media, remate: clara };
	return { clara, media: clara, escura: "cobblestone", telha: clara, remate: "cobblestone" };
}
const tabua = (m: string) => (m === "cobblestone" ? m : `${m}_planks`);

type Coluna = readonly (readonly [dy: number, peca: "cheio" | "degrau" | "avesso" | "laje" | "laje-alta"])[];

/** Telhado bem inclinado: dois blocos de altura para cada um de largura. */
const ingreme = (vao: number): Coluna[] => {
	const meio = (vao - 1) / 2;
	return [
		[[-1, "degrau"], [-2, "avesso"]],
		...Array.from({ length: meio }, (_, i): Coluna => [[2 * i, "cheio"], [2 * i + 1, "degrau"]]),
		[[2 * meio - 1, "cheio"], [2 * meio, "cheio"], [2 * meio + 1, "laje"]],
	];
};
/** Telhado de celeiro, quebrado: sobe a pique e deita perto da cumeeira. Para onze blocos de vão. */
const CELEIRO: Coluna[] = [
	[[-1, "degrau"], [-2, "avesso"]], [[0, "cheio"], [1, "degrau"]], [[2, "cheio"], [3, "degrau"]], [[4, "degrau"]], [[5, "laje"], [4, "avesso"]], [[5, "laje-alta"]], [[6, "laje"], [5, "cheio"]],
];

class Desenho {
	readonly elementos: Elemento[] = [];
	por(...e: Elemento[]): this { this.elementos.push(...e); return this; }
	b(x: number, y: number, z: number, bloco: string, largura = 1, altura = 1, profundidade = 1): this {
		return this.por({ tipo: "bloco", x, y, z, bloco, largura, altura, profundidade });
	}
	/** Duas águas de perfil livre, com a cumeeira de norte a sul. `colunas` vai do beiral, um bloco fora da parede, até o meio. */
	telhado(o: { x: number; y: number; z: number; largura: number; profundidade: number; madeira: string; borda: string; empena: string; frente?: number; fundo?: number }, colunas: readonly Coluna[]): this {
		const meio = (o.largura - 1) / 2;
		const comeco = meio + 1 - colunas.length;
		for (let i = Math.max(0, comeco); i <= meio; i++) {
			const altura = Math.min(...colunas[i - comeco]!.map(([dy]) => dy));
			if (altura > 0) for (const z of [o.z, o.z + o.profundidade - 1]) this.b(o.x + i, o.y, z, o.empena, o.largura - 2 * i, altura);
		}
		const [z0, z1] = [o.z - (o.frente ?? 1), o.z + o.profundidade - 1 + (o.fundo ?? 1)];
		for (const [n, coluna] of colunas.entries()) {
			const i = comeco + n;
			for (const x of new Set([i, o.largura - 1 - i])) for (const [dy, peca] of coluna) {
				const facing = x === i ? "east" : "west";
				const bloco = (m: string) => ({
					cheio: tabua(m), degrau: `${m}_stairs[facing=${facing}]`, avesso: `${m}_stairs[facing=${facing},half=top]`, laje: `${m}_slab`, "laje-alta": `${m}_slab[type=top]`,
				})[peca];
				this.b(o.x + x, o.y + dy, z0, bloco(o.borda));
				this.b(o.x + x, o.y + dy, z1, bloco(o.borda));
				if (z1 - z0 > 1) this.b(o.x + x, o.y + dy, z0 + 1, bloco(o.madeira), 1, 1, z1 - z0 - 1);
			}
		}
		return this;
	}
	/** Janela com veneziana dos dois lados e, se pedirem, um vaso no peitoril. `fora` é para onde ela olha. */
	janela(x: number, y: number, z: number, fora: Rumo, o: { largura?: number; altura?: number; veneziana?: string; peitoril?: string; flor?: string } = {}): this {
		const [largura, altura] = [o.largura ?? 1, o.altura ?? 1];
		const deitada = fora === "north" || fora === "south";
		this.por({ tipo: "janela", x, y, z, largura, altura, bloco: "glass_pane", ...(o.peitoril ? { peitoril: o.peitoril } : {}) });
		const [dx, dz] = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[fora] as [number, number];
		if (o.veneziana) for (const l of [-1, largura]) this.b(x + dx + (deitada ? l : 0), y, z + dz + (deitada ? 0 : l), `${o.veneziana}_trapdoor[facing=${fora}]`, 1, altura);
		if (o.flor) this.b(x + dx, y, z + dz, o.flor);
		return this;
	}
	/** Pontas de tora que se cruzam nos cantos, como em cabana de verdade. */
	pontas(largura: number, profundidade: number, y0: number, y1: number, tora: string): this {
		for (let y = y0; y <= y1; y++) for (const x of [0, largura - 1]) for (const z of [0, profundidade - 1]) {
			if (y % 2 === 0) this.b(x === 0 ? -1 : largura, y, z, `${tora}[axis=x]`);
			else this.b(x, y, z === 0 ? -1 : profundidade, `${tora}[axis=z]`);
		}
		return this;
	}
	/** Chaminé de pedra que afina para cima, com brasa no topo: é dela que sai a fumaça. */
	chamine(x: number, z: number, topo: number, pe: { x: number; z: number; largura: number; profundidade: number; altura: number }): this {
		this.b(pe.x, 1, pe.z, "cobblestone", pe.largura, pe.altura, pe.profundidade);
		return this.b(x, 1, z, "cobblestone", 1, topo).b(x, topo + 1, z, "campfire[facing=north]");
	}
	lenha(x: number, z: number, comprimento: number, eixo: "x" | "z", tora: string): this {
		const deitada = `${tora}[axis=${eixo === "x" ? "z" : "x"}]`;
		const caixa = (n: number, y: number, i: number) => eixo === "x" ? this.b(x + i, y, z, deitada, n, 1, 1) : this.b(x, y, z + i, deitada, 1, 1, n);
		caixa(comprimento, 1, 0);
		if (comprimento > 1) caixa(comprimento - 1, 2, 0);
		return this;
	}
	moveis(...lista: readonly (readonly [x: number, y: number, z: number, bloco: string, rumo: Rumo])[]): this {
		for (const [x, y, z, bloco, rumo] of lista) this.por({ tipo: "movel", x, y, z, bloco, rumo });
		return this;
	}
	/** Baús de dois em dois, que o jogo junta num só, com 54 espaços. `x`, `y`, `z`: a metade mais a oeste, ou mais ao norte. */
	duplos(...lista: readonly (readonly [x: number, y: number, z: number, rumo: Rumo])[]): this {
		for (const [x, y, z, rumo] of lista) {
			const a = { x, y, z }, b = { x: x + Math.abs(PASSO[rumo].z), y, z: z + Math.abs(PASSO[rumo].x) };
			for (const [p, outra] of [[a, b], [b, a]] as const) this.por({ tipo: "movel", ...p, bloco: estadoDaMetade(p, outra, rumo), rumo });
		}
		return this;
	}
	tochas(...lista: readonly (readonly [x: number, y: number, z: number])[]): this {
		for (const [x, y, z] of lista) this.por({ tipo: "luz", x, y, z });
		return this;
	}
	planta(nome: string): Planta { return { nome, estilo: "rustico", paleta: {}, elementos: this.elementos }; }
}

/** Toras deitadas que se cruzam nos cantos, varanda de ponta a ponta sob o telhado. */
function lenhador(w: Madeiras): Planta {
	const [L, P] = [9, 7];
	return new Desenho()
		.por(
			{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${w.media}_planks`, borda: "cobblestone" },
			{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: 4, bloco: tora(w.clara), base: "cobblestone" },
			{ tipo: "varanda", x: 0, y: 0, z: -2, largura: L, profundidade: 2, altura: 3, piso: `${w.media}_planks`, pilares: `stripped_${tora(w.clara)}`, guarda: `${w.media}_fence` },
			{ tipo: "telhado", forma: "duas-aguas", x: 0, y: 5, z: 0, largura: L, profundidade: P, eixo: "x", beiral: 2, avanco: 1, bloco: `${w.media}_planks`, empena: `stripped_${tora(w.clara)}`, borda: tabua(w.escura) },
		)
		.pontas(L, P, 2, 4, tora(w.clara))
		.b(0, 3, -2, `stripped_${tora(w.clara)}[axis=x]`, L)
		.por({ tipo: "porta", x: 4, y: 1, z: 0, bloco: `${w.media}_door` })
		.janela(2, 2, 0, "north", { altura: 2, veneziana: w.media }).janela(6, 2, 0, "north", { altura: 2, veneziana: w.media })
		.janela(3, 2, 6, "south", { peitoril: `${w.media}_planks`, flor: "flower_pot" }).janela(5, 2, 6, "south", { peitoril: `${w.media}_planks`, flor: "flower_pot" })
		.janela(0, 2, 3, "west", { altura: 2, veneziana: w.media }).janela(0, 6, 3, "west").janela(8, 6, 3, "east")
		.chamine(9, 3, 9, { x: 9, z: 2, largura: 1, profundidade: 3, altura: 3 })
		.lenha(-1, 2, 3, "z", tora(w.clara))
		.moveis([1, 1, 1, "crafting_table", "east"], [7, 1, 3, "furnace", "west"], [7, 1, 2, "barrel", "west"], [7, 1, 5, "chest", "west"], [2, 1, 5, "white_bed", "west"])
		.b(0, 1, -1, "barrel[facing=up]")
		.b(7, 3, -1, "lantern[hanging=true]").b(1, 3, -1, "lantern[hanging=true]")
		.tochas([1, 3, 2], [7, 4, 1], [4, 4, 5])
		.planta("cabana do lenhador");
}

/** Pedra gasta embaixo, telhado a pique, telheiro de lenha encostado. */
function pastor(w: Madeiras): Planta {
	const [L, P] = [7, 9];
	const d = new Desenho().por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${w.media}_planks`, borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: 4, bloco: "cobblestone", topo: `stripped_${tora(w.media)}` },
	).telhado({ x: 0, y: 5, z: 0, largura: L, profundidade: P, madeira: w.media, borda: w.escura, empena: `${w.clara}_planks`, frente: 2 }, ingreme(L));
	// O triângulo da frente e o de trás mostram o esqueleto.
	for (const z of [0, P - 1]) d.b(2, 5, z, `stripped_${tora(w.media)}`, 1, 4).b(4, 5, z, `stripped_${tora(w.media)}`, 1, 4).b(1, 5, z, `stripped_${tora(w.media)}[axis=x]`, 5);
	// Telheiro no lado oeste.
	for (const z of [2, 6]) d.b(-3, 1, z, `stripped_${tora(w.media)}`, 1, 2);
	d.b(-3, 3, 1, `${w.media}_slab`, 1, 1, 7).b(-2, 3, 1, `${w.media}_slab[type=top]`, 1, 1, 7).b(-1, 3, 1, `${w.media}_slab[type=top]`, 1, 1, 7);
	return d
		.lenha(-1, 3, 3, "z", tora(w.media)).b(-1, 1, 6, "hay_block").b(-2, 1, 6, "hay_block[axis=z]")
		.por({ tipo: "porta", x: 3, y: 1, z: 0, bloco: `${w.media}_door` })
		.b(2, 1, -1, "cobblestone", 1, 2).b(4, 1, -1, "cobblestone", 1, 2).b(2, 3, -1, `${w.media}_stairs[facing=south]`).b(4, 3, -1, `${w.media}_stairs[facing=south]`).b(3, 3, -1, `${w.media}_slab[type=top]`)
		.janela(3, 6, 0, "north", { altura: 2, veneziana: w.media }).janela(3, 6, 8, "south", { altura: 2 })
		.janela(3, 2, 8, "south", { veneziana: w.media, peitoril: `${w.media}_planks`, flor: "flower_pot" })
		.janela(6, 2, 2, "east", { veneziana: w.media }).janela(6, 2, 6, "east", { veneziana: w.media, altura: 1 })
		.chamine(7, 4, 13, { x: 7, z: 3, largura: 1, profundidade: 3, altura: 4 })
		.moveis([1, 1, 1, "crafting_table", "east"], [5, 1, 4, "furnace", "west"], [5, 1, 3, "barrel", "west"], [5, 1, 7, "chest", "west"], [2, 1, 7, "white_bed", "west"])
		.b(3, 4, -1, "lantern")
		.tochas([1, 3, 3], [5, 3, 1], [3, 4, 7])
		.planta("casa de pedra do pastor");
}

/** Casa em L: corpo de pedra e tábua, ala de frente e alpendre no canto. */
function fazenda(w: Madeiras): Planta {
	const d = new Desenho().por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: 13, profundidade: 7, bloco: `${w.clara}_planks`, borda: "cobblestone" },
		{ tipo: "piso", x: 1, y: 0, z: -5, largura: 5, profundidade: 6, bloco: `${w.clara}_planks`, borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 13, profundidade: 7, altura: 4, bloco: `${w.clara}_planks`, cantos: `stripped_${tora(w.media)}`, pilares: 3, base: "cobblestone", topo: `stripped_${tora(w.media)}` },
		{ tipo: "paredes", x: 1, y: 1, z: -5, largura: 5, profundidade: 6, altura: 3, bloco: "cobblestone", cantos: `stripped_${tora(w.media)}` },
		{ tipo: "telhado", forma: "duas-aguas", x: 1, y: 4, z: -5, largura: 5, profundidade: 5, eixo: "z", beiral: 1, bloco: `${w.media}_planks`, empena: `${w.clara}_planks`, borda: tabua(w.escura) },
		{ tipo: "telhado", forma: "duas-aguas", x: 0, y: 5, z: 0, largura: 13, profundidade: 7, eixo: "x", beiral: 1, bloco: `${w.media}_planks`, empena: `${w.clara}_planks`, borda: tabua(w.escura) },
		{ tipo: "vazio", x: 2, y: 1, z: 0, largura: 3, altura: 3, profundidade: 1 },
		{ tipo: "varanda", x: 7, y: 0, z: -3, largura: 6, profundidade: 3, altura: 2, piso: `${w.media}_planks`, pilares: `stripped_${tora(w.media)}`, guarda: `${w.media}_fence` },
	);
	// Onde a cumeeira da ala entra no telhado maior, sem o arremate escuro.
	d.b(3, 6, 0, `${w.media}_slab`);
	// Alpendre: três fileiras de laje que descem do beiral.
	d.b(7, 4, -1, `${w.media}_slab`, 6).b(7, 3, -2, `${w.media}_slab[type=top]`, 6).b(7, 3, -3, `${w.media}_slab`, 6);
	return d
		.por({ tipo: "porta", x: 8, y: 1, z: 0, bloco: `${w.media}_door` })
		.janela(3, 2, -5, "north", { altura: 2, veneziana: w.media })
		.janela(10, 2, 0, "north", { largura: 2, altura: 2 })
		.janela(1, 2, -3, "west", { peitoril: `${w.media}_planks` }).janela(5, 2, -3, "east", { peitoril: `${w.media}_planks` })
		.janela(1, 2, 6, "south", { largura: 2, altura: 2 }).janela(7, 2, 6, "south", { largura: 1, altura: 2 }).janela(10, 2, 6, "south", { largura: 2, altura: 2 })
		.janela(0, 2, 4, "west", { altura: 2 }).janela(12, 2, 4, "east", { altura: 2 }).janela(0, 6, 3, "west").janela(12, 6, 3, "east")
		.chamine(5, 7, 10, { x: 4, z: 7, largura: 3, profundidade: 1, altura: 3 })
		.b(12, 1, -1, "hay_block").b(12, 2, -1, "flower_pot").b(7, 1, -1, "barrel[facing=up]")
		.moveis([5, 1, 5, "furnace", "north"], [4, 1, 5, "smoker", "north"], [6, 1, 5, "crafting_table", "north"], [11, 1, 1, "chest", "west"], [11, 1, 3, "barrel", "west"], [2, 1, -3, "white_bed", "north"], [4, 1, -4, "chest", "west"], [8, 1, 4, `${w.media}_fence`, "north"], [8, 2, 4, `${w.clara}_pressure_plate`, "north"])
		.tochas([1, 3, 2], [11, 3, 5], [7, 3, 1], [2, 3, -2], [9, 2, -1])
		.planta("casa de fazenda");
}

/** Telhado quebrado, portão alto com travas em X, feno e baias. */
function celeiro(w: Madeiras): Planta {
	const [L, P] = [11, 14];
	const d = new Desenho().por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${w.media}_planks`, borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: 5, bloco: `${w.media}_planks`, cantos: `stripped_${tora(w.clara)}`, pilares: 5, base: "cobblestone", topo: `stripped_${tora(w.clara)}` },
	).telhado({ x: 0, y: 6, z: 0, largura: L, profundidade: P, madeira: w.telha, borda: w.remate ?? w.clara, empena: `${w.media}_planks` }, CELEIRO);
	for (const z of [0, P - 1]) d.b(3, 6, z, `stripped_${tora(w.clara)}`, 1, 4).b(7, 6, z, `stripped_${tora(w.clara)}`, 1, 4).b(1, 5, z, `stripped_${tora(w.clara)}[axis=x]`, 9);
	// Mezanino de feno nos fundos.
	d.b(1, 5, 8, `${w.media}_slab[type=top]`, 9, 1, 5).b(1, 6, 10, "hay_block", 3, 1, 3).b(1, 7, 11, "hay_block", 2, 1, 2).b(7, 6, 11, "hay_block", 3, 1, 2);
	for (const x of [3, 7]) d.b(x, 1, 8, `stripped_${tora(w.clara)}`, 1, 4);
	return d
		.b(3, 1, 0, `stripped_${tora(w.clara)}`, 1, 4).b(7, 1, 0, `stripped_${tora(w.clara)}`, 1, 4)
		.b(4, 1, 0, `stripped_${tora(w.clara)}[axis=x]`, 3, 4)
		.por({ tipo: "porta", x: 5, y: 1, z: 0, bloco: `${w.clara}_door` }, { tipo: "porta", x: 4, y: 1, z: 0, bloco: `${w.clara}_door` }, { tipo: "porta", x: 6, y: 1, z: 0, bloco: `${w.clara}_door` })
		.b(4, 3, 0, `${w.media}_planks`, 3, 2)
		.janela(5, 8, 0, "north", { altura: 2, veneziana: w.clara }).janela(5, 8, 13, "south", { altura: 2 })
		.janela(2, 3, 0, "north", { altura: 1 }).janela(8, 3, 0, "north", { altura: 1 })
		.janela(0, 3, 2, "west", { largura: 2, peitoril: `${w.clara}_planks` }).janela(0, 3, 6, "west", { largura: 2, peitoril: `${w.clara}_planks` }).janela(0, 3, 10, "west", { largura: 2, peitoril: `${w.clara}_planks` })
		.janela(10, 3, 2, "east", { largura: 2, peitoril: `${w.clara}_planks` }).janela(10, 3, 6, "east", { largura: 2, peitoril: `${w.clara}_planks` }).janela(10, 3, 10, "east", { largura: 2, peitoril: `${w.clara}_planks` })
		.b(5, 11, -1, `${w.clara}_fence`).b(5, 10, -1, "lantern[hanging=true]")
		.b(11, 1, 3, "hay_block", 1, 1, 3).b(11, 2, 4, "hay_block").b(-1, 1, 1, "barrel[facing=up]").b(-1, 1, 2, "barrel[facing=up]").b(-1, 1, 8, "composter")
		.b(3, 1, 3, `${w.clara}_fence`, 1, 1, 5).b(7, 1, 3, `${w.clara}_fence`, 1, 1, 5).b(1, 1, 7, `${w.clara}_fence`, 2).b(8, 1, 7, `${w.clara}_fence`, 2)
		.por({ tipo: "escada", x: 5, y: 1, z: 12, altura: 5, rumo: "south", bloco: "ladder" })
		.moveis([1, 1, 12, "chest", "east"], [2, 1, 12, "crafting_table", "north"], [9, 1, 12, "furnace", "west"], [8, 1, 12, "barrel", "north"], [1, 1, 9, "white_bed", "south"])
		.tochas([1, 4, 1], [9, 4, 1], [1, 4, 5], [9, 4, 5], [4, 3, 12], [6, 3, 12], [4, 8, 12], [6, 8, 1])
		.planta("celeiro");
}

/** Térreo de pedra, andar de cima em tábua que avança sobre a rua, sacada e ala lateral. */
function estalagem(w: Madeiras): Planta {
	const [L, P] = [13, 9];
	const d = new Desenho().por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${w.media}_planks`, borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: 3, bloco: "cobblestone", cantos: `stripped_${tora(w.media)}` },
		{ tipo: "piso", x: 1, y: 4, z: 0, largura: L - 2, profundidade: P - 1, bloco: `${w.media}_planks` },
		{ tipo: "paredes", x: 0, y: 4, z: -1, largura: L, profundidade: P + 1, altura: 1, bloco: tora(w.media) },
		{ tipo: "paredes", x: 0, y: 5, z: -1, largura: L, profundidade: P + 1, altura: 3, bloco: `${w.clara}_planks`, cantos: `stripped_${tora(w.media)}`, pilares: 3, topo: `stripped_${tora(w.media)}` },
	);
	// Pontas de viga seguram o andar que avança.
	for (const x of [0, 3, 6, 9, 12]) d.b(x, 3, -1, `${w.media}_stairs[facing=south,half=top]`);
	// Ala da frente: um dormitório com a empena virada para a rua.
	d.por(
		{ tipo: "paredes", x: 4, y: 5, z: -3, largura: 5, profundidade: 3, altura: 3, bloco: `${w.clara}_planks`, cantos: `stripped_${tora(w.media)}`, topo: `stripped_${tora(w.media)}` },
		{ tipo: "piso", x: 4, y: 4, z: -3, largura: 5, profundidade: 2, bloco: `${w.media}_planks`, borda: tora(w.media) },
		{ tipo: "telhado", forma: "duas-aguas", x: 4, y: 8, z: -3, largura: 5, profundidade: 4, eixo: "z", beiral: 1, bloco: `${w.media}_planks`, empena: `${w.clara}_planks`, borda: tabua(w.escura) },
		{ tipo: "vazio", x: 5, y: 5, z: -1, largura: 3, altura: 3, profundidade: 1 },
		{ tipo: "piso", x: 4, y: 0, z: -3, largura: 5, profundidade: 3, bloco: "cobblestone" },
	);
	d.por({ tipo: "telhado", forma: "duas-aguas", x: 0, y: 8, z: -1, largura: L, profundidade: P + 1, eixo: "x", beiral: 1, bloco: `${w.media}_planks`, empena: `${w.clara}_planks`, borda: tabua(w.escura) });
	for (const x of [4, 8]) d.b(x, 1, -3, "cobblestone", 1, 1).b(x, 2, -3, `stripped_${tora(w.media)}`, 1, 2);
	for (const [x, z] of [[2, -1], [10, -1]] as const) d.janela(x === 2 ? 1 : 10, 6, z, "north", { largura: 2, peitoril: `${w.media}_planks` });
	return d
		.janela(6, 6, -3, "north", { altura: 1, veneziana: w.media, peitoril: `${w.media}_planks`, flor: "flower_pot" })
		.por({ tipo: "porta", x: 6, y: 1, z: 0, bloco: `${w.media}_door` })
		.janela(2, 2, 0, "north", { altura: 1, veneziana: w.media, largura: 1 }).janela(10, 2, 0, "north", { veneziana: w.media })
		.janela(0, 2, 2, "west", { veneziana: w.media }).janela(0, 2, 6, "west", { veneziana: w.media }).janela(12, 2, 6, "east", { veneziana: w.media })
		.janela(0, 6, 3, "west", { largura: 2 }).janela(12, 6, 0, "east", { largura: 2 }).janela(12, 6, 6, "east", { largura: 2 })
		.janela(4, 2, 8, "south", { veneziana: w.media }).janela(8, 2, 8, "south", { veneziana: w.media })
		.janela(1, 6, 8, "south", { largura: 2 }).janela(7, 6, 8, "south", { largura: 2 }).janela(10, 6, 8, "south", { largura: 2 })
		.janela(0, 9, 3, "west").janela(12, 9, 2, "east")
		.chamine(13, 4, 14, { x: 13, z: 3, largura: 1, profundidade: 3, altura: 5 })
		.b(5, 3, -2, "lantern[hanging=true]").b(7, 3, -2, "lantern[hanging=true]")
		.b(-1, 1, 0, "barrel[facing=up]").b(-1, 1, 1, "barrel[facing=up]").b(-1, 2, 0, "barrel[facing=west]").lenha(-1, 4, 4, "z", tora(w.media))
		.por({ tipo: "escada", x: 1, y: 1, z: 2, altura: 4, rumo: "south", bloco: `${w.media}_planks` })
		.moveis([11, 1, 4, "furnace", "west"], [11, 1, 3, "smoker", "west"], [11, 1, 5, "crafting_table", "west"], [11, 1, 7, "chest", "west"], [10, 1, 7, "barrel", "north"], [6, 1, 5, `${w.media}_fence`, "north"], [6, 2, 5, `${w.clara}_pressure_plate`, "north"], [8, 1, 5, `${w.media}_fence`, "north"], [8, 2, 5, `${w.clara}_pressure_plate`, "north"],
			[10, 5, 7, "white_bed", "east"], [11, 5, 5, "chest", "west"], [4, 5, 7, "white_bed", "west"], [10, 5, 0, "white_bed", "east"])
		.tochas([1, 3, 1], [11, 3, 1], [5, 3, 7], [11, 3, 6], [1, 7, 0], [11, 7, 3], [6, 7, 7], [1, 7, 7])
		.planta("estalagem");
}

/** O telhado desce até o chão: sem parede lateral, é a mais barata para o tamanho. */
function chale(w: Madeiras): Planta {
	const [L, P] = [11, 10];
	const colunas = ingreme(L).slice(1);
	const d = new Desenho()
		.por({ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${w.media}_planks`, borda: "cobblestone" })
		.telhado({ x: 0, y: 1, z: 0, largura: L, profundidade: P, madeira: w.telha, borda: w.remate ?? w.media, empena: `${w.clara}_planks`, frente: 2 }, colunas);
	for (const z of [0, P - 1]) d.b(2, 1, z, `stripped_${tora(w.media)}`, 1, 4).b(8, 1, z, `stripped_${tora(w.media)}`, 1, 4).b(3, 5, z, `stripped_${tora(w.media)}[axis=x]`, 5).b(4, 6, z, `stripped_${tora(w.media)}`, 1, 3).b(6, 6, z, `stripped_${tora(w.media)}`, 1, 3);
	return d
		.por({ tipo: "piso", x: 1, y: 0, z: -3, largura: 9, profundidade: 3, bloco: `${w.media}_planks` })
		.b(1, 1, -3, `${w.media}_fence`, 4).b(6, 1, -3, `${w.media}_fence`, 4)
		.b(3, 5, 5, `${w.media}_slab[type=top]`, 5, 1, 4)
		.por({ tipo: "porta", x: 5, y: 1, z: 0, bloco: `${w.media}_door` })
		.janela(3, 2, 0, "north", { altura: 2 }).janela(7, 2, 0, "north", { altura: 2 }).janela(5, 6, 0, "north", { altura: 3 })
		.janela(3, 2, 9, "south", { altura: 2 }).janela(7, 2, 9, "south", { altura: 2 }).janela(5, 6, 9, "south", { altura: 3 })
		.b(4, 4, -1, "lantern[hanging=true]").b(4, 5, -1, `${w.media}_slab[type=bottom]`, 3).b(6, 4, -1, "lantern[hanging=true]")
		.b(9, 1, 5, "cobblestone", 2, 6, 1).b(9, 7, 5, "cobblestone", 1, 5).b(9, 12, 5, "campfire[facing=north]")
		.por({ tipo: "escada", x: 5, y: 1, z: 8, altura: 5, rumo: "south", bloco: "ladder" })
		.moveis([8, 1, 5, "furnace", "west"], [8, 1, 4, "barrel", "west"], [8, 1, 3, "crafting_table", "west"], [2, 1, 3, "chest", "east"], [3, 1, 7, "white_bed", "west"], [4, 6, 8, "chest", "north"])
		.tochas([4, 3, 1], [6, 3, 1], [4, 3, 8], [6, 3, 8], [6, 6, 8])
		.planta("chalé em A");
}

/** Baixo e comprido, de pedra embaixo e tábua em cima: baús duplos nas três paredes, com um corredor largo no meio. */
function armazem(w: Madeiras): Planta {
	const [L, P] = [9, 11];
	const d = new Desenho().por(
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${w.media}_planks`, borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: 4, bloco: `${w.media}_planks`, cantos: `stripped_${tora(w.clara)}`, pilares: 5, base: "cobblestone", topo: `stripped_${tora(w.clara)}` },
		{ tipo: "telhado", forma: "duas-aguas", x: 0, y: 5, z: 0, largura: L, profundidade: P, eixo: "z", beiral: 1, avanco: 1, bloco: `${w.media}_planks`, empena: `${w.media}_planks`, borda: tabua(w.escura) },
	);
	// Um baú abre com outro em cima, mas não com um bloco cheio. O vão entre dois pares não deixa a metade de um se juntar ao vizinho.
	for (const z of [1, 4, 7]) for (const y of [1, 2]) d.duplos([1, y, z, "east"], [7, y, z, "west"]);
	return d
		.por({ tipo: "porta", x: 4, y: 1, z: 0, bloco: `${w.media}_door` })
		.janela(2, 2, 0, "north", { altura: 2, veneziana: w.media }).janela(6, 2, 0, "north", { altura: 2, veneziana: w.media })
		.janela(4, 6, 0, "north", { altura: 1 }).janela(4, 3, 10, "south", { altura: 1 })
		.b(2, 1, -1, "barrel[facing=up]").b(6, 1, -1, "hay_block")
		.duplos([2, 1, 9, "north"], [5, 1, 9, "north"])
		.moveis([7, 1, 3, "crafting_table", "west"])
		.tochas([1, 3, 5], [7, 3, 5], [3, 3, 1], [2, 3, 9])
		.planta("armazém");
}

const DESENHOS: Readonly<Record<Modelo, (w: Madeiras) => Planta>> = { lenhador, pastor, fazenda, chale, celeiro, estalagem, armazem };
export const TAMANHO_DO_MODELO: Readonly<Record<Modelo, Tamanho>> = { lenhador: "pequena", pastor: "pequena", fazenda: "media", chale: "media", celeiro: "grande", estalagem: "grande", armazem: "media" };

/** `madeiras`: até três espécies, a principal primeiro. */
export const plantaRustica = (modelo: Modelo, madeiras: readonly string[]): Planta => DESENHOS[modelo](papeis(madeiras));

/** O que só entra na casa se for fácil de conseguir ali, e quantos dá para ter de cada um. */
export const LUXOS = ["mossy_cobblestone", "andesite", "hay_block", "lantern", "flower_pot"] as const;
export type Luxos = Readonly<Partial<Record<(typeof LUXOS)[number], number>>>;
export const TODO_LUXO: Luxos = Object.fromEntries(LUXOS.map((l) => [l, Infinity]));

/** Em que o pedregulho vira, para a parede não ficar lisa. */
const GASTO: readonly (readonly [parte: number, material: string])[] = [[0.24, "mossy_cobblestone"], [0.44, "andesite"], [0.54, "stone"]];

/** O acabamento: mistura pedras parecidas, abre as venezianas e tira o luxo que falta. O mesmo projeto sai sempre igual. */
export function envelhecer(p: Projeto, luxos: Luxos = TODO_LUXO): Projeto {
	const sorte = (x: number, y: number, z: number) => {
		let h = Math.imul(x * 374761393 + y * 668265263 + z * 2147483647, 1274126177);
		h = Math.imul(h ^ (h >>> 13), 1103515245);
		return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
	};
	const resta = new Map<string, number>(LUXOS.map((l) => [l, luxos[l] ?? 0]));
	const gastar = (id: string) => {
		const n = resta.get(id);
		if (n === undefined) return true;
		if (n > 0) resta.set(id, n - 1);
		return n > 0;
	};
	const em = new Map(p.blocos.map((b) => [`${b.x},${b.y},${b.z}`, lerEstado(b.estado).id]));
	const blocos = [...p.blocos].sort((a, b) => a.y - b.y).flatMap((b): BlocoDoProjeto[] => {
		const { id, props } = lerEstado(b.estado);
		if (id.endsWith("_trapdoor")) return [{ ...b, estado: escreverEstado(id, { ...props, open: "true" }) }];
		if (id === "cobblestone") {
			const s = sorte(b.x, b.y, b.z);
			const novo = GASTO.find(([parte]) => s < parte)?.[1];
			return [novo && gastar(novo) ? { ...b, estado: novo } : b];
		}
		if (gastar(id)) return [b];
		if (id === "lantern" && props.hanging !== "true") return [{ ...b, estado: "torch" }];
		// O que está em cima do fardo não pode cair.
		const acima = em.get(`${b.x},${b.y + 1},${b.z}`);
		return id === "hay_block" && acima && acima !== "hay_block" && resta.get(acima) !== 0 ? [{ ...b, estado: "cobblestone" }] : [];
	});
	return { ...p, blocos };
}
