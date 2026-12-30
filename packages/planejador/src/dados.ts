import { readFile } from "node:fs/promises";
import { lerZip } from "./zip.ts";

/** Os ids aparecem sem o prefixo `minecraft:` em todo o projeto; só a ponte usa o id completo. */
export const curto = (id: string) => id.replace(/^minecraft:/, "");

export interface Receita {
	id: string;
	onde: "mesa" | "fornalha";
	resultado: string;
	quantidade: number;
	/** Itens aceitos em cada espaço da grade, linha por linha; `null` é espaço vazio. */
	grade: (string[] | null)[];
	largura: number;
	/** Cabe na grade 2×2 do inventário, sem bancada. */
	cabeNoInventario: boolean;
}

export const NIVEIS = ["wooden", "stone", "copper", "iron", "diamond", "netherite"] as const;
export type Nivel = (typeof NIVEIS)[number];
export type Classe = "pickaxe" | "axe" | "shovel" | "hoe";

/** Pintar uma cama pronta, ou lã de volta para branco, não dá nada a mais, e a tinta manda caçar esqueleto. */
const soRepinta = (r: Receita) => (r.resultado.endsWith("_bed") || r.resultado === "white_wool") && r.grade.some((g) => g?.some((i) => i.endsWith(r.resultado.endsWith("_bed") ? "_bed" : "_wool")));

/** O que o planejador sabe sobre o jogo. Vem dos dados do próprio jogo, não de uma lista nossa. */
export class Jogo {
	readonly receitas: readonly Receita[];
	readonly #porResultado = new Map<string, Receita[]>();
	#itens: Set<string> | undefined;
	readonly #tinta: readonly Receita[];
	readonly #classe: ReadonlyMap<string, Classe>;
	readonly #incorreto: ReadonlyMap<Nivel, ReadonlySet<string>>;

	constructor(todas: Receita[], classe: ReadonlyMap<string, Classe>, incorreto: ReadonlyMap<Nivel, ReadonlySet<string>>) {
		const receitas = this.receitas = todas.filter((r) => !soRepinta(r));
		this.#tinta = todas.filter((r) => r.resultado.endsWith("_wool") && r.grade.some((g) => g?.some((i) => i.endsWith("_dye"))));
		this.#classe = classe;
		this.#incorreto = incorreto;
		for (const r of receitas) {
			const lista = this.#porResultado.get(r.resultado);
			if (lista) lista.push(r);
			else this.#porResultado.set(r.resultado, [r]);
		}
	}

	receitasDe(item: string): readonly Receita[] {
		return this.#porResultado.get(item) ?? [];
	}

	/** Como pintar lã de outra cor. O planejador não conta com isto: ele mandaria caçar atrás da tinta. */
	tingir(la: string): Receita | undefined {
		return this.#tinta.find((r) => r.resultado === la);
	}

	/** Existe alguma receita que faça ou use o item. */
	conhece(item: string): boolean {
		this.#itens ??= new Set(this.receitas.flatMap((r) => [r.resultado, ...r.grade.flatMap((g) => g ?? [])]));
		return this.#itens.has(item);
	}

	classeDe(bloco: string): Classe | undefined {
		return this.#classe.get(bloco);
	}

	/** Ferramentas que fazem todos esses blocos soltarem o item, da mais simples à melhor. */
	ferramentasPara(classe: Classe, blocos: readonly string[]): string[] {
		return NIVEIS
			.filter((n) => blocos.every((b) => !this.#incorreto.get(n)?.has(b)))
			.map((n) => `${n}_${classe}`);
	}

	/** Lê receitas e etiquetas do .jar do Minecraft (cliente ou servidor). */
	static async doJar(caminho: string): Promise<Jogo> {
		const arquivos = lerZip(await readFile(caminho), (n) =>
			n.endsWith(".json") && /^data\/minecraft\/(recipe|tags\/item|tags\/block)\//.test(n));
		if (arquivos.size === 0) throw new Error(`${caminho} não tem os dados do jogo`);
		const json = (nome: string) => {
			const dados = arquivos.get(nome);
			return dados && (JSON.parse(dados.toString("utf8")) as Record<string, unknown>);
		};

		const resolvidas = new Map<string, string[]>();
		function etiqueta(tipo: "item" | "block", nome: string): string[] {
			const chave = `${tipo}/${nome}`;
			const pronta = resolvidas.get(chave);
			if (pronta) return pronta;
			const saida = new Set<string>();
			resolvidas.set(chave, []);
			const valores = (json(`data/minecraft/tags/${tipo}/${nome}.json`)?.values ?? []) as (string | { id: string })[];
			for (const v of valores) {
				const id = typeof v === "string" ? v : v.id;
				if (id.startsWith("#")) for (const x of etiqueta(tipo, curto(id.slice(1)))) saida.add(x);
				else saida.add(curto(id));
			}
			const lista = [...saida];
			resolvidas.set(chave, lista);
			return lista;
		}
		const aceitos = (v: unknown): string[] => {
			if (Array.isArray(v)) return v.flatMap(aceitos);
			if (typeof v !== "string") return [];
			return v.startsWith("#") ? etiqueta("item", curto(v.slice(1))) : [curto(v)];
		};

		const receitas: Receita[] = [];
		for (const nome of arquivos.keys()) {
			const achado = /^data\/minecraft\/recipe\/(.+)\.json$/.exec(nome);
			if (!achado) continue;
			const r = json(nome)!;
			const resultado = r.result as { id?: string; count?: number } | undefined;
			if (!resultado?.id) continue;
			const base = { id: achado[1]!, resultado: curto(resultado.id), quantidade: resultado.count ?? 1 };
			const tipo = curto(String(r.type));
			if (tipo === "crafting_shaped") {
				const padrao = r.pattern as string[];
				const chave = r.key as Record<string, unknown>;
				const largura = Math.max(...padrao.map((l) => l.length));
				const grade = padrao.flatMap((l) => [...l.padEnd(largura)].map((c) => (c === " " ? null : aceitos(chave[c]))));
				receitas.push({ ...base, onde: "mesa", grade, largura, cabeNoInventario: largura <= 2 && padrao.length <= 2 });
			} else if (tipo === "crafting_shapeless") {
				const grade = (r.ingredients as unknown[]).map(aceitos);
				const cabe = grade.length <= 4;
				receitas.push({ ...base, onde: "mesa", grade, largura: cabe ? 2 : 3, cabeNoInventario: cabe });
			} else if (tipo === "smelting") {
				receitas.push({ ...base, onde: "fornalha", grade: [aceitos(r.ingredient)], largura: 1, cabeNoInventario: false });
			}
		}

		const classe = new Map<string, Classe>();
		for (const c of ["pickaxe", "axe", "shovel", "hoe"] as const) {
			for (const b of etiqueta("block", `mineable/${c}`)) if (!classe.has(b)) classe.set(b, c);
		}
		const incorreto = new Map(NIVEIS.map((n) => [n, new Set(etiqueta("block", `incorrect_for_${n}_tool`))] as const));
		return new Jogo(receitas, classe, incorreto);
	}
}
