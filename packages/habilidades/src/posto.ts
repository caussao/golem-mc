import type { Pos } from "@golem/corpo";
import { FONTES } from "@golem/planejador";
import { type Contexto, distancia, Falha, noPlano } from "./contexto.ts";
import type { ElosDaEquipe } from "./equipe.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { comidaPronta, forca, pontosDeComida, tenho } from "./inventario.ts";
import { hostil } from "./bravos.ts";
import { coletar } from "./minerar.ts";
import { abrigar, eNoite, estaFechado } from "./sobreviver.ts";
import { renderDeNoite } from "./subsolo.ts";
import { armadurado } from "./vestir.ts";

/**
 * O "checkpoint" dos jogadores. Quem está longe chama um colega que está em casa; ele vem de `/tp` e segura o lugar; quem
 * chamou dá `/kill`, resolve em casa o que precisava e volta de `/tp` até o colega. O combinado vai pelo quadro da equipe, em
 * reservas: quem cai deixa de renovar as suas, e o outro percebe sozinho.
 */
export type MotivoDoPosto = "mochila" | "ferramenta" | "comida" | "noite";
export interface Chamado extends Pos { id: string; de: string; motivo: MotivoDoPosto; /** O que se junta ali, para adiantar. */ item?: string }
export interface Oferta { de: string; custo: number }

const PRE = "posto:";
type Recado = "vem" | "fica" | "vai";

/** Cada Golem participa de um posto por vez: soltar tudo o que começa com `posto:` é sair do combinado. */
export class Acordo {
	readonly #elos: ElosDaEquipe;
	constructor(elos: ElosDaEquipe) { this.#elos = elos; }

	#ler(verbo: string): { de: string; id: string; resto: string }[] {
		const r: { de: string; id: string; resto: string }[] = [];
		for (const [k, de] of this.#elos.alheias()) {
			if (!k.startsWith(`${PRE}${verbo}:`)) continue;
			const [, , id = "", ...resto] = k.split(":");
			r.push({ de, id, resto: resto.join(":") });
		}
		return r;
	}
	sair(): void { this.#elos.soltarTodas(PRE); }

	// --- quem chama ---
	chamar(id: string, onde: Pos, motivo: MotivoDoPosto, item?: string): void {
		this.#elos.pegar(`${PRE}chama:${id}:${JSON.stringify([Math.floor(onde.x), Math.floor(onde.y), Math.floor(onde.z), motivo, item ?? ""])}`);
	}
	/** Quem pode vir, o de menor prejuízo primeiro. */
	ofertas(id: string): Oferta[] {
		return this.#ler("oferta").filter((o) => o.id === id).map((o) => ({ de: o.de, custo: Number(o.resto) })).sort((a, b) => a.custo - b.custo || (a.de < b.de ? -1 : 1));
	}
	/** Só quem chamou escolhe, e escolhe um: os outros ficam livres quando o chamado some. */
	escolher(id: string, quem: string): void { this.#recado(id, "vem", quem); }
	responder(id: string, quem: string, oque: "fica" | "vai"): void { this.#recado(id, oque, quem); }
	#recado(id: string, oque: Recado, quem: string): void {
		// O novo entra antes de o velho sair: sem nenhum dos dois, o colega entenderia que foi largado.
		this.#elos.pegar(`${PRE}recado:${id}:${oque}:${quem}`);
		this.#elos.soltarTodas(`${PRE}chama:`);
		for (const x of ["vem", "fica", "vai"]) if (x !== oque) this.#elos.soltar(`${PRE}recado:${id}:${x}:${quem}`);
	}
	/** O colega está lá, e quanto já adiantou. */
	guardando(id: string, quem: string): number | undefined { return this.#conta("guarda", id, quem); }
	/** O colega já foi embora, levando isto para o estoque. */
	levou(id: string, quem: string): number | undefined { return this.#conta("leva", id, quem); }
	#conta(verbo: string, id: string, quem: string): number | undefined {
		const n = this.#ler(verbo).filter((x) => x.id === id && x.de === quem).map((x) => Number(x.resto));
		return n.length > 0 ? Math.max(...n) : undefined;
	}

	// --- quem vem ---
	chamados(): Chamado[] {
		return this.#ler("chama").flatMap(({ de, id, resto }) => {
			try {
				const [x, y, z, motivo, item] = JSON.parse(resto) as [number, number, number, MotivoDoPosto, string];
				return [{ id, de, x, y, z, motivo, ...(item ? { item } : {}) }];
			} catch { return []; }
		});
	}
	oferecer(id: string, custo: number): void { this.#elos.pegar(`${PRE}oferta:${id}:${Math.round(custo)}`); }
	/** O que quem chamou disse a mim. Nada: escolheu outro, desistiu ou caiu. */
	recado(id: string): Recado | undefined {
		const meus = this.#ler("recado").filter((r) => r.id === id && r.resto.endsWith(`:${this.#elos.nome}`)).map((r) => r.resto.split(":")[0] as Recado);
		return (["vai", "fica", "vem"] as const).find((r) => meus.includes(r));
	}
	#guarda: string | undefined;
	guardar(id: string, juntou: number): void {
		const nova = `${PRE}guarda:${id}:${juntou}`, velha = this.#guarda;
		this.#elos.pegar(this.#guarda = nova);
		if (velha && velha !== nova) this.#elos.soltar(velha);
		this.#elos.soltarTodas(`${PRE}oferta:`);
	}
	levar(id: string, juntou: number): void {
		this.#elos.pegar(`${PRE}leva:${id}:${juntou}`);
		this.#elos.soltarTodas(`${PRE}guarda:`);
	}
}

// --- o lugar ----------------------------------------------------------------------

const RAIO_DO_POSTO = 24;
const PERIGO = 20;
const MOCHILA_DO_GUARDA = 32;

export interface Guarda { onde: Pos; item?: string; /** Não rendeu: só segura o lugar. */ parou?: boolean }

/**
 * Um pouco da espera de quem segura o lugar: junta ali perto o mesmo que o colega juntava; de noite, ou com monstro por perto,
 * fecha-se no chão. Devolve quanto juntou.
 */
export async function segurarLugar(ctx: Contexto, g: Guarda): Promise<number> {
	const e = await ctx.corpo.estado();
	if (await estaFechado(ctx) && !g.parou) g.parou = true;
	if (eNoite(ctx) === true && !(await armadurado(ctx))) {
		if (!(await renderDeNoite(ctx, 10_000))) await ctx.respirar(1_000);
		return 0;
	}
	const perto = (await ctx.corpo.entidades(PERIGO, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 8);
	if (perto.length > 0) {
		await abrigar(ctx).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
		await ctx.respirar(800);
		return 0;
	}
	const blocos = FONTES.find((f) => f.tipo === "bloco" && f.item === g.item)?.de;
	if (g.parou || !g.item || !blocos || (await ctx.corpo.inventario()).length >= MOCHILA_DO_GUARDA) {
		await ctx.respirar(500);
		return 0;
	}
	const conta = async () => (await tenho(ctx)).get(g.item!) ?? 0, antes = await conta();
	try {
		await coletar(ctx, g.item, 8, blocos, { onde: g.onde, raio: RAIO_DO_POSTO, ate: Date.now() + 25_000 });
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`seguro o lugar sem adiantar mais nada: ${x.message}`);
		g.parou = true;
	}
	return Math.max(0, await conta() - antes);
}

// --- em casa ----------------------------------------------------------------------

/** Com menos que isto de uso, a ferramenta já é a próxima a faltar. */
export const GASTA = 0.15;
const CLASSES = ["pickaxe", "axe", "shovel", "sword"] as const;
const DE_LUZ = 16;
const DE_COMER = 12;
const DEPOSITO = 64;

/** Quanto resta da melhor ferramenta desta classe, de 0 a 1. */
export async function restaDaFerramenta(ctx: Contexto, classe: string): Promise<number> {
	return Math.max(0, ...(await ctx.corpo.inventario()).filter((p) => p.item.endsWith(`_${classe}`)).map((p) => (p.resistencia ? 1 - (p.desgaste ?? 0) / p.resistencia : 1)));
}

/** Pega nos baús de casa o que lhe falta para voltar ao serviço: ferramenta, comida e tochas. O que não há, fica sem. */
export async function pegarEmCasa(ctx: Contexto): Promise<void> {
	const e = await ctx.corpo.estado();
	const nosBaus = () => meusBaus(ctx, e.dimensao).filter((b) => distancia(b, e) < DEPOSITO).sort((a, b) => distancia(a, e) - distancia(b, e));
	const pegar = async (serve: (i: string) => boolean, falta: number) => {
		for (const b of nosBaus()) for (const [i, n] of [...itensDoBau(b)].sort((a, c) => forca(c[0]) - forca(a[0]))) {
			if (falta <= 0) return;
			if (n <= 0 || !serve(i)) continue;
			try {
				await tirarDoBau(ctx, b, i, Math.min(n, falta));
				falta -= Math.min(n, falta);
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				ctx.registrar(x.message);
			}
		}
	};
	for (const c of CLASSES) if (await restaDaFerramenta(ctx, c) < GASTA * 2) await pegar((i) => i.endsWith(`_${c}`), 1);
	const tem = await tenho(ctx);
	if (pontosDeComida(tem) < 24) await pegar(comidaPronta, DE_COMER);
	const tochas = tem.get("torch") ?? 0;
	if (tochas < DE_LUZ / 2) await pegar((i) => i === "torch", DE_LUZ - tochas);
}

/** Os baús de casa, para quem não recebeu do chefe a lista deles. */
export const bausDeCasa = (ctx: Contexto, dimensao: string, cama: Pos): Pos[] =>
	meusBaus(ctx, dimensao).filter((b) => noPlano(b, cama) < DEPOSITO).map(({ x, y, z }) => ({ x, y, z }));

/** Há quem o ataque a esta distância, no mesmo andar. */
export const hostilPerto = async (ctx: Contexto, e: Pos, raio: number): Promise<boolean> =>
	(await ctx.corpo.entidades(raio, ["hostile"])).some((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 6);
