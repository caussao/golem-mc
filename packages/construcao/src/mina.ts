import { tora } from "./blocos.ts";
import type { Projeto, Tamanho } from "./contrato.ts";
import type { Elemento } from "./elementos.ts";
import { PASSO } from "./estados.ts";
import { gerar } from "./planta.ts";

const MEDIDAS: Readonly<Record<Tamanho, readonly [largura: number, profundidade: number]>> = { pequena: [7, 9], media: [9, 9], grande: [9, 11] };
/** Quantas células do piso ficam sem tábua. Do quarto degrau em diante, a escada já passa por baixo dele. */
const BOCA = 3;

/**
 * A casa da boca da mina, rústica. Em um canto dela falta o piso: é por ali que a escada desce, de costas para a porta.
 * O chão natural fica lá até alguém cavar. `madeiras`: até três espécies, a principal primeiro.
 */
export function projetoDaMina(madeiras: readonly string[], tamanho: Tamanho = "pequena"): Projeto {
	const [parede, telha = parede, remate] = madeiras;
	if (parede === undefined || telha === undefined) throw new Error("falta dizer a madeira");
	const [L, P] = MEDIDAS[tamanho];
	const meio = L >> 1;
	const viga = `stripped_${tora(telha)}`;
	const boca = { x: L - 2, z: 3 };
	const bloco = (x: number, y: number, z: number, b: string, [largura, altura, profundidade]: readonly [number, number, number] = [1, 1, 1]): Elemento => ({ tipo: "bloco", x, y, z, bloco: b, largura, altura, profundidade });
	const movel = (z: number, b: string): Elemento => ({ tipo: "movel", x: 1, y: 1, z, bloco: b, rumo: "east" });
	const elementos: Elemento[] = [
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: L, profundidade: P, bloco: `${parede}_planks`, borda: "cobblestone" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: L, profundidade: P, altura: 4, bloco: `${parede}_planks`, cantos: viga, base: "cobblestone", topo: viga },
		{ tipo: "telhado", forma: "duas-aguas", x: 0, y: 5, z: 0, largura: L, profundidade: P, eixo: "z", beiral: 1, avanco: 2, bloco: `${telha}_planks`, empena: `${parede}_planks`, borda: remate ? `${remate}_planks` : "cobblestone" },
		{ tipo: "porta", x: meio, y: 1, z: 0, bloco: `${telha}_door` },
		// Escora de mina na frente: dois esteios, a viga e as mãos-francesas.
		bloco(meio - 2, 1, -2, viga, [1, 3, 1]), bloco(meio + 2, 1, -2, viga, [1, 3, 1]), bloco(meio - 2, 4, -2, `${viga}[axis=x]`, [5, 1, 1]),
		bloco(meio - 1, 3, -2, `${telha}_stairs[facing=west,half=top]`), bloco(meio + 1, 3, -2, `${telha}_stairs[facing=east,half=top]`),
		bloco(meio, 3, -2, "lantern[hanging=true]"),
		// O que já saiu lá de baixo.
		bloco(L - 1, 1, -1, "cobblestone", [1, 2, 1]), bloco(L - 1, 1, -2, "cobblestone"), bloco(0, 1, -1, "barrel[facing=up]"),
		{ tipo: "janela", x: 0, y: 2, z: 3, largura: 1, altura: 2, bloco: "glass_pane" },
		{ tipo: "janela", x: L - 1, y: 2, z: P - 4, largura: 1, altura: 2, bloco: "glass_pane" },
		{ tipo: "janela", x: meio, y: 2, z: P - 1, largura: 1, altura: 1, bloco: "glass_pane", peitoril: `${telha}_planks` },
		movel(1, "crafting_table"), movel(2, "furnace"), movel(4, "chest"), movel(6, "chest"),
		...(P > 9 ? [movel(8, "chest"), movel(9, "furnace")] : []),
		// Guarda-corpo dos lados por onde ninguém desce.
		bloco(boca.x - 1, 1, boca.z + 1, `${telha}_fence`, [1, 1, BOCA - 1]), bloco(boca.x, 1, boca.z + BOCA, `${telha}_fence`),
		{ tipo: "luz", x: L - 2, y: 3, z: 2 }, { tipo: "luz", x: 1, y: 3, z: 5 }, { tipo: "luz", x: L - 2, y: 3, z: P - 2 },
	];
	const p = gerar({ nome: "mina", estilo: "rustico", paleta: {}, elementos });
	// `gerar` empurra tudo para começar em zero: a porta diz quanto.
	const fora = PASSO.north;
	const [dx, dz] = [p.entrada.x - meio - fora.x, p.entrada.z - fora.z];
	return { ...p, blocos: p.blocos.filter((b) => !(b.y === 0 && b.x === boca.x + dx && b.z >= boca.z + dz && b.z < boca.z + dz + BOCA)) };
}
