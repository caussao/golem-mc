import type { Pos } from "@golem/corpo";
import { centro, type Contexto, distancia, esperarAte, texto } from "./contexto.ts";
import { fabricar } from "./fabricar.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { tenho } from "./inventario.ts";
import { apanhar, quebrar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import { conseguirSo } from "./passeios.ts";
import { intocavel } from "./protegidas.ts";

const LAS_DA_CAMA = 3;
/** Quatro linhas dão uma lã branca. */
const LINHAS_DA_LA = 4;
/** Flor mais longe do que isto custa mais do que a próxima ovelha. */
const PERTO_DA_FLOR = 40;
const PERTO_DO_BAU = 64;

type Itens = ReadonlyMap<string, number>;
const lasDe = (itens: Itens) => [...itens].filter(([i, n]) => i.endsWith("_wool") && n > 0);
const quantas = (itens: Itens) => lasDe(itens).reduce((s, [, n]) => s + n, 0);

/** De que item sai cada corante com uma peça só, e quantos ela rende. Vem das receitas do jogo. */
function fontesDeCorante(ctx: Contexto): { cor: string; de: string; rende: number }[] {
	const diretas = ctx.jogo.receitas.filter((r) => r.resultado.endsWith("_dye")).flatMap((r) => {
		const usa = r.grade.filter((g) => g !== null);
		return usa.length === 1 ? usa[0]!.map((de) => ({ cor: r.resultado.replace("_dye", ""), de, rende: r.quantidade })) : [];
	});
	const osso = ctx.jogo.receitasDe("bone_meal").find((r) => r.grade.some((g) => g?.includes("bone")));
	return [...diretas, ...(osso ? diretas.filter((f) => f.de === "bone_meal").map((f) => ({ ...f, de: "bone", rende: f.rende * osso.quantidade })) : [])];
}

interface Tinta { cor: string; /** Quantas lãs de outra cor pintar. */ pintar: number; /** O que falta colher. */ flores: (Pos & { id: string })[] }

/** A cor que fecha três lãs com menos trabalho: corante que já há, ou flores ali perto. */
async function escolherCor(ctx: Contexto, itens: Itens, dimensao: string, e: Pos): Promise<Tinta | undefined> {
	if (quantas(itens) < LAS_DA_CAMA) return undefined;
	const fontes = fontesDeCorante(ctx);
	const quais = [...new Set(fontes.map((f) => f.de))].filter((i) => !/^(?:bone|bone_meal|lapis_lazuli|beetroot)$/.test(i));
	const flores = (await ctx.corpo.varrer(3, quais, 200)).achados.filter((b) => distancia(b, e) <= PERTO_DA_FLOR && Math.abs(b.y - e.y) <= 12 && !intocavel(ctx, dimensao, b)).sort((a, b) => distancia(a, e) - distancia(b, e));
	const opcoes = [...new Set(fontes.map((f) => f.cor))].flatMap((cor) => {
		const pintar = LAS_DA_CAMA - (itens.get(`${cor}_wool`) ?? 0);
		const daCor = new Map(fontes.filter((f) => f.cor === cor).map((f) => [f.de, f.rende]));
		let falta = pintar - (itens.get(`${cor}_dye`) ?? 0) - [...daCor].reduce((s, [de, rende]) => s + (itens.get(de) ?? 0) * rende, 0);
		const colher: (Pos & { id: string })[] = [];
		for (const f of flores) {
			if (falta <= 0) break;
			// As altas ocupam dois blocos, e os dois são a mesma flor.
			if (!daCor.has(f.id) || colher.some((c) => c.x === f.x && c.z === f.z)) continue;
			colher.push(f);
			falta -= daCor.get(f.id)!;
		}
		return falta > 0 ? [] : [{ cor, pintar, flores: colher }];
	});
	const custo = (t: Tinta) => t.pintar + t.flores.reduce((s, f) => s + 4 + distancia(f, e) / 4, 0);
	return opcoes.sort((a, b) => custo(a) - custo(b))[0];
}

/**
 * Lãs de cores diferentes não fazem cama. Com três ou mais, pinta as que faltam para uma cor só, com o corante que há ou
 * com as flores ali perto; linha vira lã branca. `true`: fez alguma coisa, e vale olhar de novo o que dá para fazer.
 */
export async function completarCor(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado(), itens = await tenho(ctx);
	if (lasDe(itens).some(([, n]) => n >= LAS_DA_CAMA)) return false;
	const linhas = Math.floor((itens.get("string") ?? 0) / LINHAS_DA_LA);
	const deLinha = ctx.jogo.receitasDe("white_wool").find((r) => r.grade.every((g) => g?.includes("string")));
	if (linhas > 0 && deLinha) {
		await fabricar(ctx, { tipo: "fabricar", receita: deLinha, vezes: Math.min(linhas, LAS_DA_CAMA), escolha: deLinha.grade.map(() => "string"), mesa: false });
		return true;
	}
	const t = await escolherCor(ctx, itens, e.dimensao, e);
	if (t) {
		ctx.registrar(`pinto ${t.pintar} lã${t.pintar > 1 ? "s" : ""} de ${t.cor} para fechar uma cama${t.flores[0] ? `, com ${t.flores.length} ${t.flores[0].id} em ${texto(t.flores[0])}` : ""}`);
		return pintar(ctx, t);
	}
	// O que está nos baús ali perto também conta: leva a lã de lá e decide de novo com tudo na mão.
	const perto = meusBaus(ctx, e.dimensao).filter((b) => distancia(b, e) < PERTO_DO_BAU);
	const nosBaus = new Map<string, number>();
	for (const b of perto) for (const [i, n] of itensDoBau(b)) nosBaus.set(i, (nosBaus.get(i) ?? 0) + n);
	const comLinha = deLinha ? Math.floor(((itens.get("string") ?? 0) + (nosBaus.get("string") ?? 0)) / LINHAS_DA_LA) : 0;
	const tudo = new Map(nosBaus);
	for (const [i, n] of itens) tudo.set(i, (tudo.get(i) ?? 0) + n);
	tudo.set("white_wool", (tudo.get("white_wool") ?? 0) + comLinha);
	const ficaBranca = comLinha > 0 && tudo.get("white_wool")! >= LAS_DA_CAMA;
	const nova = ficaBranca ? undefined : await escolherCor(ctx, tudo, e.dimensao, e);
	if (!ficaBranca && !nova) return false;
	const corantes = new Set(nova ? [`${nova.cor}_dye`, ...fontesDeCorante(ctx).filter((f) => f.cor === nova.cor).map((f) => f.de)] : []);
	let pegou = false;
	for (const b of perto) for (const [i, n] of itensDoBau(b)) {
		const leva = i === "string" && comLinha > 0 ? Math.min(n, LINHAS_DA_LA * LAS_DA_CAMA) : i.endsWith("_wool") || corantes.has(i) ? Math.min(n, LAS_DA_CAMA) : 0;
		if (leva > 0) { await tirarDoBau(ctx, b, i, leva); pegou = true; }
	}
	return pegou;
}

async function pintar(ctx: Contexto, t: Tinta): Promise<boolean> {
	for (const f of t.flores) {
		await irPara(ctx, centro(f), { alcance: 2.4, prazo: 30 });
		const naMao = async () => (await tenho(ctx)).get(f.id) ?? 0;
		const antes = await naMao();
		await quebrar(ctx, f);
		// A flor cai no mesmo instante, e o item leva um pouco para aparecer: sem esperar, ele a deixava ali.
		await esperarAte(ctx, 1_000, async () => await naMao() > antes || (await ctx.corpo.entidades(6, ["item"])).some((x) => x.item?.id === f.id));
		await apanhar(ctx, f.id, 6);
	}
	const tinta = `${t.cor}_dye`, la = `${t.cor}_wool`;
	await conseguirSo(ctx, tinta, t.pintar, `corante ${t.cor}`, 6);
	const receita = ctx.jogo.tingir(la);
	if (!receita) return false;
	for (let i = 0; i < t.pintar; i++) {
		// Da que ele tem menos: a cor que quase fecha outra cama fica.
		const [outra] = lasDe(await tenho(ctx)).filter(([x]) => x !== la).sort((a, b) => a[1] - b[1])[0] ?? [];
		if (!outra) return false;
		await fabricar(ctx, { tipo: "fabricar", receita, vezes: 1, escolha: receita.grade.map((g) => (!g ? null : g.includes(tinta) ? tinta : outra)), mesa: false });
	}
	return true;
}
