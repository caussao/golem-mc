import type { Bloco, Pos } from "@golem/corpo";
import { chave, type Contexto, mais } from "./contexto.ts";

/** Onde pôr baú, cama, bancada e fornalha: uma regra só, para nenhum deles trancar alguém. */

const LADOS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const PORTA = /_door$/;
const PASSA = /_door$|_fence_gate$|^ladder$/;
/** Em cima disto não se anda: o navegador não sobe em móvel para sair de um canto. */
const MOVEL = /chest$|barrel$|_bed$|furnace$|smoker$|shulker_box$|^crafting_table$|_table$|anvil$|cauldron$|composter$|lectern$|bookshelf$/;

/** As quatro células que a porta pede livres: pés e cabeça, dos dois lados. Sem saber para onde ela abre, as oito. `porta`: a metade de baixo. */
export function vaoDaPorta(porta: Pos & { estado?: string }): Pos[] {
	const rumo = /facing=(\w+)/.exec(porta.estado ?? "")?.[1];
	const lados = !rumo ? LADOS : rumo === "east" || rumo === "west" ? LADOS.slice(0, 2) : LADOS.slice(2);
	return lados.flatMap(([x, z]) => [mais(porta, x, 0, z), mais(porta, x, 1, z)]);
}

const R = 4;
/** O que há em volta do lugar, lido de uma vez só: serve para todos os lugares a até dois blocos de `meio`. */
export class Redondeza {
	readonly #meio: Pos;
	readonly #vistos: ReadonlyMap<string, Bloco>;
	readonly #portas: ReadonlySet<string>;

	private constructor(meio: Pos, blocos: readonly Bloco[]) {
		this.#meio = meio;
		this.#vistos = new Map(blocos.map((b) => [chave(b), b]));
		this.#portas = new Set(blocos.filter((b) => PORTA.test(b.id)).flatMap((b) => vaoDaPorta(b.estado?.includes("half=upper") ? { ...mais(b, 0, -1, 0), estado: b.estado } : b)).map(chave));
	}

	static async ver(ctx: Pick<Contexto, "corpo">, p: Pos): Promise<Redondeza> {
		const meio = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }, celulas: Pos[] = [];
		for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) for (let y = -2; y <= 3; y++) celulas.push(mais(meio, x, y, z));
		return new Redondeza(meio, await ctx.corpo.blocos(celulas));
	}

	/** Em frente ou atrás de uma porta, na altura dos pés ou da cabeça. */
	naPorta(celulas: readonly Pos[]): boolean { return celulas.some((c) => this.#portas.has(chave(c))); }

	/** Com um móvel nestas células, alguém que passava dali para fora fica sem saída? */
	tranca(celulas: readonly Pos[]): boolean {
		const antes = this.#cabem(new Set()), depois = this.#cabem(new Set(celulas.map(chave)));
		const ilha = this.#ilhas(antes), nova = this.#ilhas(depois), par = new Map<number, number>();
		for (const k of depois) {
			const [a, d] = [ilha.get(k)!, nova.get(k)!];
			if ((par.get(a) ?? d) !== d) return true;
			par.set(a, d);
		}
		return false;
	}

	/** Pode pôr um móvel aqui? */
	serve(celulas: readonly Pos[]): boolean { return !this.naPorta(celulas) && !this.tranca(celulas); }

	/** Onde alguém fica de pé, com estas células tomadas. */
	#cabem(tomadas: ReadonlySet<string>): Set<string> {
		const livre = (p: Pos) => { const b = this.#vistos.get(chave(p)); return b !== undefined && b.carregado && !tomadas.has(chave(p)) && (b.altura < 0.2 || PASSA.test(b.id)) && b.id !== "lava"; };
		const chao = (p: Pos) => { const b = this.#vistos.get(chave(p)); return b !== undefined && !tomadas.has(chave(p)) && b.altura >= 0.4 && b.altura <= 1 && !MOVEL.test(b.id) && !PASSA.test(b.id); };
		const r = new Set<string>();
		for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) for (let y = -1; y <= 1; y++) {
			const p = mais(this.#meio, x, y, z);
			if (livre(p) && livre(mais(p, 0, 1, 0)) && (chao(mais(p, 0, -1, 0)) || PASSA.test(this.#vistos.get(chave(p))!.id))) r.add(chave(p));
		}
		return r;
	}

	/** De cada célula, em que pedaço ligado ela está. O que chega à borda do que se vê é tudo um só: o lado de fora. */
	#ilhas(cabem: ReadonlySet<string>): Map<string, number> {
		const de = new Map<string, number>(), livre = (p: Pos) => { const b = this.#vistos.get(chave(p)); return b !== undefined && b.altura < 0.2; };
		const pos = (k: string) => { const [x, y, z] = k.split(",").map(Number) as [number, number, number]; return { x, y, z }; };
		const vizinhas = (p: Pos) => LADOS.flatMap(([x, z]) => [-1, 0, 1].map((y) => mais(p, x, y, z))
			// Subir pede lugar para a cabeça em cima dele; descer, em cima de onde vai.
			.filter((q) => cabem.has(chave(q)) && (q.y === p.y || livre(q.y > p.y ? mais(p, 0, 2, 0) : mais(q, 0, 2, 0)))));
		const naBorda = (p: Pos) => Math.abs(p.x - this.#meio.x) === R || Math.abs(p.z - this.#meio.z) === R;
		let n = 0;
		const encher = (inicio: string[], ilha: number) => {
			const fila = inicio.filter((k) => !de.has(k));
			for (const k of fila) de.set(k, ilha);
			for (const k of fila) for (const q of vizinhas(pos(k)).map(chave)) if (!de.has(q)) { de.set(q, ilha); fila.push(q); }
		};
		encher([...cabem].filter((k) => naBorda(pos(k))), n);
		for (const k of cabem) if (!de.has(k)) encher([k], ++n);
		return de;
	}
}

/** Pode pôr um móvel nestas células sem tampar porta nem trancar ninguém? */
export const cabeMovel = async (ctx: Pick<Contexto, "corpo">, celulas: readonly Pos[]): Promise<boolean> => (await Redondeza.ver(ctx, celulas[0]!)).serve(celulas);
