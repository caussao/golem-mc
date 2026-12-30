import type { Entidade, Pos } from "@golem/corpo";
import { hostil } from "./bravos.ts";
import { type Contexto, distancia, mais, noPlano, texto } from "./contexto.ts";
import { BARRA, melhorArma } from "./inventario.ts";
import { intocavel } from "./protegidas.ts";
import { armadurado } from "./vestir.ts";

/** O jogo recusa a cama com monstro que encoste nesta caixa em volta da cabeceira. Caixa, e não círculo: na diagonal são 11 blocos. */
const LADO = 8;
const ALTURA = 5;
/** Meia largura e altura do corpo: basta encostar. O da caverna embaixo alcança a caixa com a cabeça. */
const CORPO: Readonly<Record<string, readonly [number, number]>> = { spider: [0.7, 0.9], cave_spider: [0.35, 0.5], enderman: [0.3, 2.9], ravager: [0.98, 2.2], warden: [0.45, 2.9], wither_skeleton: [0.35, 2.4], silverfish: [0.2, 0.3], endermite: [0.2, 0.3] };
/** Para a cama, estes não são monstros. */
const NAO_CONTAM = /^(?:polar_bear|slime|magma_cube|sulfur_cube|phantom|ghast|shulker|hoglin|ender_dragon)$/;
/** Vida com que se sai para brigar de noite, e com que se larga a briga. */
const VIDA_PARA_SAIR = 14;
const VIDA_PARA_VOLTAR = 8;
const BRIGA_MS = 30_000;
/** Quem não se deixa ver a esta distância está atrás de uma parede, ou numa caverna. */
const DO_LADO = 3.5;
/** O mesmo combinado da isca: com dois fora de casa, a noite demora mais. */
const ISCA = "isca:cama";

/** De um bloco da cama, a cabeceira: é dela que o jogo mede. */
export async function cabeceiraDe(ctx: Contexto, cama: Pos): Promise<Pos> {
	const [b] = await ctx.corpo.blocos([cama]), rumo = /facing=(\w+)/.exec(b?.estado ?? "")?.[1];
	if (!rumo || b!.estado.includes("part=head")) return cama;
	return mais(cama, rumo === "east" ? 1 : rumo === "west" ? -1 : 0, 0, rumo === "south" ? 1 : rumo === "north" ? -1 : 0);
}

/** Este monstro impede de deitar na cama com esta cabeceira? O enderman conta mesmo calmo; o piglin zumbi, só bravo. */
export function impedeDeDormir(ctx: Contexto, x: Entidade, cabeceira: Pos): boolean {
	if (NAO_CONTAM.test(x.tipo) || (x.vida ?? 1) <= 0 || (x.tipo !== "enderman" && !hostil(ctx.corpo, x))) return false;
	const [meio, alto] = CORPO[x.tipo] ?? [0.3, 1.95];
	return Math.max(Math.abs(x.x - cabeceira.x - 0.5), Math.abs(x.z - cabeceira.z - 0.5)) < LADO + meio && x.y < cabeceira.y + ALTURA && x.y + alto > cabeceira.y - ALTURA;
}

/** Os que impedem agora, o mais perto dele primeiro. */
export const quemImpede = async (ctx: Contexto, cabeceira: Pos): Promise<Entidade[]> =>
	(await ctx.corpo.entidades(24, ["hostile"])).filter((x) => impedeDeDormir(ctx, x, cabeceira)).sort((a, b) => a.distancia - b.distancia);

/** Quem tem arma e armadura inteira vai até o monstro e o mata, em vez de esperar. `false`: não é caso disso, ou não há caminho até ele. */
export async function matarParaDormir(ctx: Contexto, monstro: Entidade, cabeceira: Pos): Promise<boolean> {
	const { corpo } = ctx, arma = melhorArma(await corpo.inventario());
	// O enderman calmo, só piora quem mexe com ele.
	if (!arma || !hostil(corpo, monstro) || (await corpo.estado()).vida < VIDA_PARA_SAIR || !(await armadurado(ctx))) return false;
	if (ctx.equipe?.pegar && !ctx.equipe.pegar(ISCA)) return false;
	try {
		ctx.registrar(`${monstro.tipo} em ${texto(monstro)} não deixa dormir: vou matá-lo`);
		let maisPerto = Infinity, semChegar = 0;
		for (const fim = Date.now() + BRIGA_MS; Date.now() < fim;) {
			const la = (await corpo.entidades(32, ["hostile"])).find((x) => x.uuid === monstro.uuid);
			if (!la || !impedeDeDormir(ctx, la, cabeceira)) return true;
			if ((await corpo.estado()).vida <= VIDA_PARA_VOLTAR) return false;
			// O creeper é com os reflexos, que sabem bater e recuar: aqui ele só chega à vista dele.
			const creeper = la.tipo === "creeper", ate = creeper ? DO_LADO : 2.8;
			if (la.distancia > ate) {
				if (la.distancia > maisPerto - 0.5 && ++semChegar > 5) break;
				maisPerto = Math.min(maisPerto, la.distancia);
				if (!(await corpo.ir(la, { alcance: creeper ? 3 : 1.8, cavar: false, empilhar: false, segundos: 8 }))) break;
				for (let i = 0; i < 8 && (await corpo.navegacao()).ativa; i++) if (await ctx.respirar(120)) break;
				continue;
			}
			await corpo.parar();
			if (creeper) {
				if (!(await ctx.respirar(200)) && ++semChegar > 5) break;
				continue;
			}
			await corpo.selecionar(arma.espaco < 9 ? arma.espaco : BARRA.espada);
			await corpo.olhar({ x: la.x, y: la.y + 0.6, z: la.z });
			await corpo.atacar(la.uuid);
			await ctx.respirar(arma.item.endsWith("_axe") ? 1_150 : 640);
		}
		await corpo.parar();
		ctx.registrar(`não dá para chegar ao ${monstro.tipo}`);
		return false;
	} finally {
		ctx.equipe?.soltar?.(ISCA);
	}
}

/**
 * Outra cama em que o monstro não atrapalha. Só com todos os colegas já deitados: antes disso, a vazia pode ser a de um que ainda vem.
 */
export async function outraCamaLivre(ctx: Contexto, camas: readonly Pos[], menos: Pos): Promise<Pos | undefined> {
	const e = await ctx.corpo.estado(), vistas = await ctx.corpo.blocos(camas.slice(0, 64));
	const pes = vistas.filter((b) => b.id.endsWith("_bed") && b.estado.includes("part=foot")), ocupada = (estado: string) => estado.includes("occupied=true");
	if (pes.filter((b) => ocupada(b.estado)).length < (ctx.equipe?.colegas?.().length ?? 0)) return undefined;
	const deles = await ctx.corpo.entidades(32, ["hostile"]), minha = await cabeceiraDe(ctx, menos);
	for (const b of pes.sort((x, y) => distancia(x, e) - distancia(y, e))) {
		if (ocupada(b.estado) || distancia(b, e) > 24 || intocavel(ctx, e.dimensao, b)) continue;
		const cabeceira = await cabeceiraDe(ctx, b);
		if (noPlano(cabeceira, minha) > 0 && !deles.some((x) => impedeDeDormir(ctx, x, cabeceira))) return { x: b.x, y: b.y, z: b.z };
	}
	return undefined;
}
