import type { Estado, Pos } from "@golem/corpo";
import {
	buscarComida, camaNaMao, comidaPronta, eCrua, type Contexto, distancia, dormirAgora, dormirNaCama, eNoite, entrarNaToca, escurecendo, esperarAbrigado, esperarAte, explorar, fazerToca, ferido, FOME_QUE_CURA, fornadas, guardarTudo, horaDeVoltar, itensDoBau, meusBaus, naSuperficie, noPlano, PERTO_NO_ESCURO, porCama, pontosDeComida, semFolga, sobras, tenho, VIDA_DE_PARAR,
} from "@golem/habilidades";
import { COMIDAS, type Pedido } from "@golem/planejador";
import { corDaCama } from "./cores.ts";
import { metas, pesos } from "./revisor.ts";

/** Uma vontade do Golem no modo autônomo. A maior nota vira a próxima ação, sem consultar IA. */
export interface Necessidade {
	nome: string;
	nota: number;
	fazer: { pedido: Pedido } | { acao: (ctx: Contexto) => Promise<void> } | { obra: () => Promise<"pronto" | "andou" | "esperando"> };
}

const COZIDA: Readonly<Record<string, string>> = { beef: "cooked_beef", porkchop: "cooked_porkchop", mutton: "cooked_mutton", chicken: "cooked_chicken" };
const NIVEL = ["wooden", "stone", "copper", "iron", "diamond", "netherite"];

/** O que carrega sempre; o resto vai para o baú quando o inventário enche. */
const FICAR = new Map(Object.entries({ cobblestone: 64, dirt: 32, coal: 16, torch: 32, stick: 8, oak_log: 8, wheat: 64, wheat_seeds: 32, carrot: 16, potato: 16, beetroot_seeds: 16 }));
const ferramenta = (i: string) => /_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)$|^(shield|bucket|crafting_table|furnace)$/.test(i) || /^cooked_|^bread$/.test(i);

/** Só repõe quando cai um quarto; senão, cada tocha usada viraria uma viagem. */
export const faltaParaMeta = (tem: number, quer: number) => tem < quer && (quer < 4 || tem < quer * 0.75);

/** De noite, sem cama e sem armadura, o lugar mais seguro é a base. */
export const ESPERAR_O_DIA = "esperar o dia na base";
/** Longe dela, ele se fecha onde está: a volta pela superfície é onde os esqueletos o acham. */
export const ABRIGAR_SE = "esperar o dia abrigado";
/** Com a fome neste ponto ele já não corre, e em pouco tempo perde vida: aí vale o risco de caçar no escuro. */
export const FOME_NO_FIM = 3;

export async function necessidades(ctx: Contexto, e: Estado): Promise<Necessidade[]> {
	const itens = await tenho(ctx);
	// A fornalha que está trabalhando volta com ele; não precisa de outra.
	const semFornalhaNaMao = !itens.has("furnace");
	if (fornadas(ctx).some((f) => f.pus && f.dimensao === e.dimensao && noPlano(f.onde, e) < 64)) itens.set("furnace", (itens.get("furnace") ?? 0) + 1);
	const n = (item: string) => itens.get(item) ?? 0;
	const soma = (final: string) => [...itens].reduce((s, [i, q]) => s + (i.endsWith(final) ? q : 0), 0);
	const nivel = (peca: string) => Math.max(-1, ...[...itens.keys()].filter((i) => i.endsWith(`_${peca}`) && !(peca === "axe" && i.endsWith("_pickaxe"))).map((i) => NIVEL.indexOf(i.split("_")[0]!)));
	const ter = (item: string, quantidade = 1) => ({ pedido: { tipo: "ter", item, quantidade } as const });
	const lista: Necessidade[] = [];
	const base = ctx.memoria.guardado<{ x: number; y: number; z: number; dimensao: string } | null>("base");

	// O que já está no fogo conta: sem isso, ele caçaria de novo enquanto a carne assa.
	const vestido = await ctx.corpo.vestido();
	const protegido = (peca: string) => vestido.some((v) => v?.endsWith(`_${peca}`) && !/^(?:leather|golden)_/.test(v)) || nivel(peca) >= 2;
	const indefeso = !["chestplate", "leggings", "helmet", "boots"].every(protegido);
	const arriscado = indefeso || semFolga(e, itens);
	const aberto = escurecendo(ctx) && arriscado;
	const daBase = base && base.dimensao === e.dimensao ? noPlano(base, e) : Infinity;
	/** O que leva para longe, a céu aberto, espera o dia enquanto ele não tiver a armadura inteira, vida e comida. */
	const naRua = (nota: number) => (aberto ? nota * 0.45 : nota);

	// Só o fogo de perto: longe, a fornalha para, e ele passaria fome contando com um bife que nunca vai buscar.
	const noFogo = fornadas(ctx).filter((f) => f.dimensao === e.dimensao && noPlano(f.onde, e) < 64);
	const comida = pontosDeComida(itens) + pontosDeComida(new Map(noFogo.map((f) => [f.item, f.quantidade])));
	const pedra = nivel("pickaxe") >= 1;
	if (comida < 12 && (!aberto || (e.fome <= FOME_NO_FIM && !ferido(e)))) lista.push({ nome: "comida", nota: e.fome < 8 ? 95 : e.fome < 15 ? 75 : pedra ? 45 : 20, fazer: { acao: comerJa } });
	if (precisaComer(e, itens) && !aberto) lista.push({ nome: "comida para me curar", nota: 98, fazer: { acao: comerPerto } });
	// O que já está pronto em casa vem antes de caçar, e é tudo o que resta à noite.
	const guardada = comida >= 12 || e.fome >= 18 ? undefined : comidaGuardada(ctx, e, itens, aberto);
	if (guardada) lista.push({ nome: "comida do baú", nota: e.fome < 15 ? 97 : 57, fazer: { pedido: guardada } });
	const [crua] = Object.keys(COZIDA).filter((c) => n(c) > 0).sort((a, b) => n(b) - n(a));
	const temPronta = Object.values(COZIDA).some((c) => n(c) > 0) || n("bread") > 0;
	if (crua && podeAssar(itens) && (n(crua) >= 3 || (e.fome <= 16 && !temPronta))) lista.push({ nome: "assar carne", nota: e.fome <= 14 && !temPronta ? 76 : 48, fazer: ter(COZIDA[crua]!, n(COZIDA[crua]!) + n(crua)) });

	// Guarda um pouco de trigo para os bichos do cercado, se não estiver faltando para ele.
	const nosBaus = meusBaus(ctx, e.dimensao).filter((b) => noPlano(b, e) < (aberto ? PERTO_NO_ESCURO : 100)).reduce((s, b) => s + (itensDoBau(b).get("wheat") ?? 0), 0);
	const trigo = n("wheat") + nosBaus - (comida < 12 ? 0 : 6);
	if (trigo >= 3 && n("bread") < 32) lista.push({ nome: "pão", nota: comida < 12 ? (e.fome < 8 ? 96 : 77) : 47, fazer: ter("bread", n("bread") + Math.min(16, Math.floor(trigo / 3))) });

	if (nivel("pickaxe") < 1) lista.push({ nome: "picareta de pedra", nota: 80, fazer: ter("stone_pickaxe") });
	else if (nivel("sword") < 1) lista.push({ nome: "espada de pedra", nota: 79, fazer: ter("stone_sword") });
	else if (nivel("axe") < 1) lista.push({ nome: "machado de pedra", nota: 78, fazer: ter("stone_axe") });
	else if (nivel("shovel") < 1) lista.push({ nome: "pá de pedra", nota: 77, fazer: ter("stone_shovel") });
	for (const [peca, nota] of [["pickaxe", 60], ["sword", 59], ["axe", 58]] as const) {
		if (nivel(peca) >= 1 && nivel(peca) < 3) lista.push({ nome: `${peca} de ferro`, nota, fazer: ter(`iron_${peca}`) });
	}

	const ARMADURA = [["chestplate", 45.5], ["leggings", 45.4], ["helmet", 45.3], ["boots", 45.2]] as const;
	if (nivel("pickaxe") >= 3) {
		if (n("shield") === 0 && !vestido.includes("shield")) lista.push({ nome: "escudo", nota: 45.6, fazer: ter("shield") });
		for (const [peca, nota] of ARMADURA) if (!protegido(peca)) lista.push({ nome: `${peca} de ferro`, nota, fazer: ter(`iron_${peca}`) });
		// Só com a armadura completa vale descer atrás de diamante.
		if (ARMADURA.every(([p]) => protegido(p))) {
			if (nivel("pickaxe") < 4) lista.push({ nome: "picareta de diamante", nota: 27, fazer: ter("diamond_pickaxe") });
			else if (nivel("sword") < 4) lista.push({ nome: "espada de diamante", nota: 26, fazer: ter("diamond_sword") });
		}
	}

	if (pedra) {
		if (n("torch") < 4) lista.push({ nome: "tochas", nota: 52, fazer: ter("torch", 8) });
		if (!base) {
			const falta = (["crafting_table", "furnace", "chest"] as const).find((m) => n(m) === 0);
			if (falta) lista.push({ nome: "móveis da base", nota: 51, fazer: ter(falta) });
			else if (n("cobblestone") + n("dirt") < 24) lista.push({ nome: "pedra para a base", nota: 50.5, fazer: ter("cobblestone", 32) });
			// A fornalha que está no fogo vem antes: sem ela, a base ficaria sem nenhuma, e ele faria outra depois.
			else if (!semFornalhaNaMao) lista.push({ nome: "base", nota: 50, fazer: { acao: async (c) => { await fazerToca(c); } } });
		}
		if (soma("_log") < 8) lista.push({ nome: "madeira", nota: naRua(32), fazer: ter(madeiraPreferida(itens), n(madeiraPreferida(itens)) + 8 - soma("_log")) });
		if (n("cobblestone") < 32) lista.push({ nome: "pedra", nota: 31, fazer: ter("cobblestone", 48) });
		if (n("coal") < 8) lista.push({ nome: "carvão", nota: 30, fazer: ter("coal", 12) });
		if (n("iron_ingot") < 8) lista.push({ nome: "ferro", nota: 28, fazer: ter("iron_ingot", 8) });
	}

	if (base && base.dimensao === e.dimensao) {
		const cama = ctx.memoria.guardado("cama");
		// De dia, conta a distância para não ser pego no caminho.
		if (arriscado && horaDeVoltar(ctx, daBase) && daBase < 400) lista.push({ nome: "voltar antes da noite", nota: 72, fazer: { acao: (c) => entrarNaToca(c, base) } });
		if (aberto && !(!cama && camaNaMao(itens)) && daBase <= PERTO_NO_ESCURO) {
			lista.push({ nome: ESPERAR_O_DIA, nota: e.vida <= e.vidaMaxima / 2 ? 56 : 29, fazer: { acao: async (c) => {
				await entrarNaToca(c, base);
				await esperarAte(c, 30_000, async () => !escurecendo(c));
			} } });
		}
		if (cama) {
			// Sem saber a hora, só tenta quando já está perto. Uma tentativa a cada 3 minutos.
			const noite = eNoite(ctx);
			const descansou = Date.now() - (ctx.memoria.guardado<number>("tentouDormir") ?? 0) > 180_000;
			if (descansou && (noite ?? noPlano(base, e) < 40) && noPlano(base, e) < (aberto ? PERTO_NO_ESCURO : 200)) {
				lista.push({ nome: "dormir", nota: 70, fazer: { acao: async (c) => { await entrarNaToca(c, base); await dormirNaCama(c); } } });
			}
		} else if (camaNaMao(itens) && !(aberto && daBase > PERTO_NO_ESCURO)) {
			lista.push({ nome: "pôr a cama", nota: 53, fazer: { acao: async (c) => { await entrarNaToca(c, base); await porCama(c, base); } } });
		} else if (ctx.memoria.buscar({ tipo: "mob", chaves: ["sheep"], perto: e, limite: 1 }).length > 0) {
			lista.push({ nome: "cama", nota: naRua(46), fazer: ter(corDaCama(ctx, itens, e.dimensao)) });
		}
	}

	// Cama na mochila e a noite longe de casa: dorme ali mesmo e leva a cama embora. Sem conseguir, abriga-se.
	if (eNoite(ctx) === true && camaNaMao(itens) && !ctx.memoria.guardado("cama") && daBase > PERTO_NO_ESCURO && Date.now() - (ctx.memoria.guardado<number>("tentouDormir") ?? 0) > 180_000) {
		lista.push({ nome: "dormir aqui", nota: 71.5, fazer: { acao: dormirAgora } });
	}
	// Sem base ainda, juntar o que falta para ela vem antes; debaixo da terra, também o que houver para minerar ali.
	if (aberto && eNoite(ctx) === true && daBase > PERTO_NO_ESCURO) {
		lista.push({ nome: ABRIGAR_SE, nota: !naSuperficie(e) ? 28 : base ? 71 : 49, fazer: { acao: esperarAbrigado } });
	}

	const espacos = (await ctx.corpo.inventario()).length;
	const [bau] = meusBaus(ctx, e.dimensao).sort((a, b) => distancia(a, e) - distancia(b, e));
	if (bau && espacos >= 26) {
		const perto = noPlano(bau, e) < (aberto ? PERTO_NO_ESCURO : 200);
		const ficar = new Map(FICAR);
		for (const [item, m] of Object.entries(metas(ctx.memoria))) ficar.set(item, Math.max(ficar.get(item) ?? 0, m.quantidade));
		// Sem cama posta, a lã e a própria cama ficam na mochila: no baú, ele as guardaria e buscaria sem parar.
		const daCama = ctx.memoria.guardado("cama") ? /^$/ : /_(bed|wool)$/;
		// O material da obra em andamento anda com ele: guardar seria buscar de novo em seguida.
		const fica = (item: string) => (ferramenta(item) || daCama.test(item) || ctx.separado?.has(item) ? Infinity : ficar.get(item) ?? 0);
		// Longe de casa, só volta quando a mochila está mesmo no fim: a viagem de ida e volta passa de um minuto.
		if (perto && (espacos >= 32 || noPlano(bau, e) < 48) && sobras(itens, fica).length > 2) lista.push({ nome: "guardar", nota: 55, fazer: { acao: (c) => guardarTudo(c, fica) } });
	}
	if (pedra) {
		for (const [item, m] of Object.entries(metas(ctx.memoria))) {
			if (m.de === "ia" && faltaParaMeta(n(item), m.quantidade)) lista.push({ nome: `meta: ${item}`, nota: 35, fazer: ter(item, m.quantidade) });
		}
	}
	if (!aberto) lista.push({ nome: "curiosidade", nota: 10, fazer: { acao: explorar } });
	const fatores = pesos(ctx.memoria);
	// Sobreviver não se negocia: a IA pode subir uma vontade urgente, não baixar.
	for (const v of lista) v.nota *= Math.max(v.nota >= 70 ? 1 : 0.5, Math.min(1.5, fatores[v.nome] ?? 1));
	return lista.sort((a, b) => b.nota - a.nota);
}

const FOME_NA_OBRA = 14;
/** Com o teto da primeira noite por fazer, só para para comer quem já quase não corre. */
const FOME_NO_ABRIGO = 7;
/** Para assar basta a fornalha, ou a pedra dela. Quem só tem picareta de madeira também carrega fornalha. */
const podeAssar = (itens: ReadonlyMap<string, number>): boolean => (itens.get("furnace") ?? 0) > 0 || (itens.get("cobblestone") ?? 0) >= 8
	|| [...itens.keys()].some((i) => i.endsWith("_pickaxe") && !i.startsWith("wooden_") && !i.startsWith("golden_"));

/** A comida pronta que há nos baús dele por perto, como um pedido. */
export function comidaGuardada(ctx: Contexto, e: Estado, itens: ReadonlyMap<string, number>, escuro: boolean): Pedido | undefined {
	const [melhor] = meusBaus(ctx, e.dimensao).filter((b) => noPlano(b, e) < (escuro ? PERTO_NO_ESCURO : 60))
		.flatMap((b) => [...itensDoBau(b)].filter(([i, q]) => q > 0 && comidaPronta(i))).sort((a, b) => Math.min(8, b[1]) * COMIDAS[b[0]]! - Math.min(8, a[1]) * COMIDAS[a[0]]!);
	return melhor && { tipo: "ter", item: melhor[0], quantidade: (itens.get(melhor[0]) ?? 0) + Math.min(8, melhor[1]) };
}

/**
 * Uma obra dura muito mais que uma refeição. Diz como conseguir comida antes de continuar, se já for a hora.
 * No escuro e sem armadura ele não sai para caçar: com fome, continua a obra; ferido, espera o dia fechado.
 */
export function comidaParaObra(itens: ReadonlyMap<string, number>, e: Estado, o: { escuro?: boolean; noite?: boolean; guardada?: Pedido | undefined; noFogo?: ReadonlyMap<string, number>; abrigo?: boolean } = {}): Exclude<Necessidade["fazer"], { obra: unknown }> | undefined {
	// Ferido, ele precisa comer antes de continuar andando por aí.
	const semCura = ferido(e) && e.fome < FOME_QUE_CURA;
	// Carne crua não conta: ele só a come na última hora, e passaria a obra inteira com fome ao lado dela.
	const pronta = pontosDeComida(new Map([...itens].filter(([i]) => !eCrua(i)))) + pontosDeComida(o.noFogo ?? new Map());
	if ((e.fome > (o.abrigo && !o.guardada ? FOME_NO_ABRIGO : FOME_NA_OBRA) && !semCura) || pronta >= 8) return undefined;
	const [crua] = Object.keys(COZIDA).filter((c) => (itens.get(c) ?? 0) >= 2).sort((a, b) => itens.get(b)! - itens.get(a)!);
	const assa = podeAssar(itens);
	if (o.guardada) return { pedido: o.guardada };
	if ((!crua || !assa) && o.escuro && e.fome > FOME_NO_FIM) return semCura && o.noite ? { acao: esperarAbrigado } : undefined;
	if (!crua || !assa) return { acao: precisaComer(e, itens) ? comerPerto : comerJa };
	const assada = COZIDA[crua]!;
	return { pedido: { tipo: "ter", item: assada, quantidade: (itens.get(assada) ?? 0) + itens.get(crua)! } };
}

/** Quanto o baú custa em caminhada. O que fica no rumo da obra sai de graça: por duas toras ele foi à floresta com vinte e duas guardadas na vila. */
export function desvioAte(bau: Pos, daqui: Pos, canteiro: Pos | undefined): number {
	const reto = distancia(bau, daqui);
	return canteiro ? Math.min(reto, Math.max(0, reto + distancia(bau, canteiro) - distancia(daqui, canteiro))) : reto;
}

function madeiraPreferida(itens: ReadonlyMap<string, number>): string {
	return [...itens.keys()].find((i) => i.endsWith("_log") && !i.startsWith("stripped")) ?? "oak_log";
}

/** Com a vida assim, a comida longe não serve: ele morreria no caminho. */
export const COMIDA_PERTO = 48;
/** Quase sem vida e sem como se curar: antes de viajar ou descer à mina, comida. */
export const precisaComer = (e: Pick<Estado, "vida" | "fome">, itens: ReadonlyMap<string, number>): boolean =>
	e.vida <= VIDA_DE_PARAR && e.fome < FOME_QUE_CURA && ![...itens.keys()].some(comidaPronta);
/** Só abre a mochila com a vida baixa: é conferido a cada passo de qualquer tarefa. */
export async function precisaComerJa(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado();
	return e.vida <= VIDA_DE_PARAR && precisaComer(e, await tenho(ctx));
}
/** Com fome e com a refeição ali: carne crua e com que assar, ou comida pronta num baú perto. Vale parar qualquer serviço, que sem comer ele não se cura. */
export async function refeicaoAMao(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado();
	if (e.fome > FOME_NA_OBRA) return false;
	const itens = await tenho(ctx);
	if ([...itens.keys()].some(comidaPronta)) return false;
	return (Object.keys(COZIDA).some((c) => (itens.get(c) ?? 0) >= 2) && podeAssar(itens)) || comidaGuardada(ctx, e, itens, eNoite(ctx) === true) !== undefined;
}
const comerJa = (ctx: Contexto) => buscarComida(ctx);
const comerPerto = (ctx: Contexto) => buscarComida(ctx, { raio: COMIDA_PERTO });
