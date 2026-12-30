import type { Bloco, Entidade, Pos } from "@golem/corpo";
import { contar, centro, chave, type Contexto, distancia, esperarAte, Falha, noPlano, olhos, texto } from "./contexto.ts";
import { comPressa, DE_UMA_MUDA, especiesQueFaltam, juntarMudas, mudaDe, MUDAS_DA_NOVA, replantar, type Toco, tocos } from "./bosque.ts";
import { reservaDaArea } from "./equipe.ts";
import { abastecer, daParaUmBau } from "./estoque.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { COMIDAS } from "@golem/planejador";
import { hostil } from "./bravos.ts";
import { tenho } from "./inventario.ts";
import { abater, ALCANCE, apanhar, conhecerVeio, quebrar, seguroQuebrar, semLa, tosquiar, valeApanhar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import { conseguirSo, emCercado, estaComNome } from "./passeios.ts";
import { estacoes, intocavel } from "./protegidas.ts";
import { eNoite, faltaParaNoite } from "./sobreviver.ts";
import { type BocaAberta, Bocas, fecharBoca } from "./bocas.ts";
import { andaAte, camaQueDa, contarCamas, faltamCamas, laParaJuntar } from "./camas.ts";
import { noMeuCercado } from "./cercas.ts";
import { poupado } from "./poupar.ts";

interface Regra {
	/** O que se ganha, em todas as formas: é a soma delas que se compara com `chega`. */
	itens: readonly string[];
	/** Com esta quantidade, na mochila e nos baús, ele passa reto. */
	chega: number;
	/** Até que distância vale o desvio: à mostra e enterrado. */
	aMostra: number;
	enterrado: number;
	/** Quanto o desvio pode durar. Um veio de carvão tem até vinte, e a tarefa dele espera. */
	prazo?: number;
}
const MINERIOS: Readonly<Record<string, Regra>> = {
	diamond: { itens: ["diamond"], chega: 64, aMostra: 14, enterrado: 6 },
	emerald: { itens: ["emerald"], chega: 64, aMostra: 14, enterrado: 6 },
	gold: { itens: ["raw_gold", "gold_ingot"], chega: 16, aMostra: 7, enterrado: 3 },
	iron: { itens: ["raw_iron", "iron_ingot"], chega: 40, aMostra: 7, enterrado: 3 },
	coal: { itens: ["coal"], chega: 32, aMostra: 6, enterrado: 2.5, prazo: 20_000 },
};
/** As primeiras mudas saem das hortas dos aldeões; depois, a plantação dele as multiplica. */
const HORTA: Readonly<Record<string, { regra: Regra; maduro: string }>> = {
	carrots: { regra: { itens: ["carrot"], chega: 4, aMostra: 12, enterrado: 0 }, maduro: "age=7" },
	potatoes: { regra: { itens: ["potato"], chega: 4, aMostra: 12, enterrado: 0 }, maduro: "age=7" },
	beetroots: { regra: { itens: ["beetroot_seeds"], chega: 4, aMostra: 12, enterrado: 0 }, maduro: "age=3" },
};
const BLOCOS = Object.keys(MINERIOS).flatMap((m) => [`${m}_ore`, `deepslate_${m}_ore`]).concat(Object.keys(HORTA));
const regraDo = (id: string) => HORTA[id]?.regra ?? MINERIOS[id.replace(/^deepslate_/, "").replace(/_ore$/, "")]!;
const BICHOS: Readonly<Record<string, string>> = { cow: "beef", mooshroom: "beef", pig: "porkchop", sheep: "mutton", chicken: "chicken" };
/** Bicho mais longe que isto já é caçada. */
const PERTO_DO_BICHO = 9;
/** Enquanto a equipe não tem cama para todos, toda ovelha a esta distância interessa. */
const PERTO_DA_LA = 40;
/** Faltando cama, com isto de comida ele passa reto pelos outros bichos. */
const CARNE_COM_PRESSA = 4;
/** Faltando isto para a noite, a lã espalhada pelas mochilas se junta no estoque. */
const JUNTAR_LA_MS = 4 * 60_000;
const MS_POR_BLOCO = 300;
const AO_LADO_DO_ESTOQUE = 40;
/** Um por vez no estoque: o último a chegar acha as três lãs lá e faz a cama. */
const VEZ_DA_LA = "juntar a lã";
const OLHA_A_CADA_MS = 2_500;
/** Depois de um desvio que não deu em nada, ele segue o caminho um pouco antes de olhar de novo. */
const DESCANSO_MS = 6_000;
/** O que não deu certo, ou já foi visto, não chama a atenção de novo tão cedo. */
const ESQUECE_MS = 10 * 60_000;

type Achado = { bloco: Pos & { id: string } } | { bicho: Entidade } | { caido: Entidade } | { toco: Toco } | { arvore: Pos & { id: string } } | { cama: string } | { la: string } | { boca: BocaAberta };
/** Uma ferramenta ou armadura no chão é de quem morreu ali, e ele volta para buscar. */
const DE_QUEM_MORREU = /_(?:pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots|bed)$|^(?:shield|bow)$/;
const PERTO_DO_CAIDO = 9;
const MUDAS_QUE_BASTAM = 4;
/** Com a muda na mochila, o pé cortado a esta distância vale o desvio. */
const PERTO_DO_TOCO = 14;
/** Uma espécie que o bosque da vila não tem vale um desvio destes, uma vez só. */
const PERTO_DA_ARVORE_NOVA = 24;
const MADEIRA_DO_LADO = 40;
const COPA_AO_ALCANCE = 9;
/** Uma folha em vinte solta muda; na selva, uma em quarenta. */
const FOLHAS_DA_NOVA = 90;

/**
 * Pega o que está de graça no caminho: a esmeralda na parede da caverna, o ferro a três passos, a vaca ali na frente.
 * Só o que é perto, seguro e ainda faz falta; quem já tem bastante passa reto.
 */
export class Oportunidades {
	readonly #ctx: Contexto;
	readonly #pode: () => boolean;
	readonly #carneQueChega: () => Promise<number> | number;
	readonly #ignorar = new Map<string, number>();
	#proxima = 0;
	#ocupado = false;
	#achado: Achado | undefined;
	readonly #bocas = new Bocas();

	/** `pode`: se agora é hora de se desviar. `carneQueChega`: com quantas peças de comida ele para de caçar no caminho. */
	constructor(ctx: Contexto, { pode, carneQueChega = () => 16 }: { pode: () => boolean; carneQueChega?: () => Promise<number> | number }) {
		this.#ctx = ctx;
		this.#pode = pode;
		this.#carneQueChega = carneQueChega;
	}

	/** Uma olhada rápida em volta. `true`: há algo que vale o desvio, e `pegar` vai buscar. */
	async ver(): Promise<boolean> {
		// Entrar no chão e sair dele se nota sempre; fechar o que ficou aberto espera a hora de se desviar.
		const boca = this.#ocupado ? undefined : await this.#bocas.ver(this.#ctx);
		if (boca && this.#pode()) {
			this.#achado = { boca };
			return true;
		}
		if (this.#ocupado || Date.now() < this.#proxima || !this.#pode()) return false;
		this.#proxima = Date.now() + OLHA_A_CADA_MS;
		const { corpo } = this.#ctx;
		const e = await corpo.estado();
		if (e.vida < 12 || e.naAgua) return false;
		const [v, vivos, pilhas] = await Promise.all([corpo.varrer(1, BLOCOS, 200), corpo.entidades(14, ["passive", "hostile"]), corpo.inventario()]);
		if (pilhas.length >= 34 || vivos.some((x) => x.especie === "hostile" && hostil(corpo, x))) return false;
		const tem = await this.#tudoQueTenho(e.dimensao, e);
		const falta = (itens: readonly string[], chega: number) => itens.reduce((s, i) => s + (tem.get(i) ?? 0), 0) < chega;
		const perto = v.achados.filter((b) => {
			const r = regraDo(b.id);
			return distancia(centro(b), olhos(e)) <= (b.exposto ? r.aMostra : r.enterrado) && this.#novo(chave(b)) && falta(r.itens, r.chega);
		}).sort((a, b) => regraDo(b.id).aMostra - regraDo(a.id).aMostra || distancia(a, e) - distancia(b, e)).slice(0, 8);
		const blocos: Bloco[] = perto.length > 0 ? await corpo.blocos(perto, true) : [];
		// Horta sem aldeão por perto é de algum jogador.
		const aldeao = blocos.some((b) => b.id in HORTA) && (await corpo.entidades(32, ["passive"])).some((x) => x.tipo === "villager");
		for (const b of blocos) {
			const horta = HORTA[b.id];
			if (horta && (!aldeao || !b.estado.includes(horta.maduro))) continue;
			if (b.soltaItem === false || intocavel(this.#ctx, e.dimensao, b) || !(await seguroQuebrar(this.#ctx, b))) continue;
			this.#achado = { bloco: b };
			return true;
		}
		const caido = pilhas.length < 28 ? await this.#caido(e) : undefined;
		if (caido) {
			this.#achado = { caido };
			return true;
		}
		const toco = tocos(this.#ctx, e, PERTO_DO_TOCO).find((t) => this.#novo(chave(t.pes[0]!)) && pilhas.some((p) => p.item === mudaDe(t.madeira) && p.quantidade >= t.pes.length));
		if (toco) {
			this.#achado = { toco };
			return true;
		}
		const arvore = await this.#arvoreNova(e);
		if (arvore) {
			this.#achado = { arvore };
			return true;
		}
		contarCamas(this.#ctx, new Map(pilhas.map((p) => [p.item, pilhas.reduce((s, q) => s + (q.item === p.item ? q.quantidade : 0), 0)])));
		const cama = camaQueDa(this.#ctx, await tenho(this.#ctx));
		if (cama && this.#novo(cama) && await this.#temMadeira(e)) {
			this.#achado = { cama };
			return true;
		}
		const la = this.#laDaVez(e);
		if (la && this.#novo(la)) {
			this.#achado = { la };
			return true;
		}
		// À noite ele não sai atrás de ovelha; de dia, enquanto falta cama a alguém, vale um desvio bem maior.
		const querLa = eNoite(this.#ctx) !== true && faltamCamas(this.#ctx, e.dimensao) > 0;
		const poupa = poupado(this.#ctx, e.dimensao);
		if (querLa) {
			for (const x of await corpo.entidades(PERTO_DA_LA, ["passive"])) {
				if (x.tipo !== "sheep" || poupa(x) || Math.abs(x.y - e.y) > 10 || !this.#novo(x.uuid) || semLa(x.uuid)) continue;
				if (intocavel(this.#ctx, e.dimensao, x) || noMeuCercado(this.#ctx, e.dimensao, x) || await emCercado(this.#ctx, x)) continue;
				this.#achado = { bicho: x };
				return true;
			}
		}
		const bichos = vivos.filter((x) => x.tipo in BICHOS && !poupa(x) && x.distancia <= PERTO_DO_BICHO && Math.abs(x.y - e.y) <= 3 && this.#novo(x.uuid));
		if (bichos.length === 0) return false;
		const comida = [...tem].reduce((s, [i, n]) => s + (i in COMIDAS ? n : 0), 0);
		const las = [...tem].reduce((s, [i, n]) => s + (i.endsWith("_wool") ? n : i.endsWith("_bed") ? 3 : 0), 0);
		// Cada vaca no caminho custa uns quinze segundos do único dia que ele tem para achar as ovelhas.
		const chega = Math.min(await this.#carneQueChega(), querLa ? CARNE_COM_PRESSA : Infinity);
		for (const b of bichos) {
			if (comida >= chega && !(b.tipo === "sheep" && las < 3 && !this.#ctx.memoria.guardado("cama"))) continue;
			if (intocavel(this.#ctx, e.dimensao, b) || noMeuCercado(this.#ctx, e.dimensao, b) || await emCercado(this.#ctx, b)) continue;
			this.#achado = { bicho: b };
			return true;
		}
		return false;
	}

	/** Busca o que `ver` achou. Não dar certo não atrapalha o que ele estava fazendo. */
	async pegar(): Promise<void> {
		const a = this.#achado;
		this.#achado = undefined;
		if (!a || this.#ocupado) return;
		this.#ocupado = true;
		let descanso = 0;
		this.#ignorar.set("boca" in a ? chave(a.boca.boca) : "bloco" in a ? chave(a.bloco) : "cama" in a ? a.cama : "la" in a ? a.la : "toco" in a ? chave(a.toco.pes[0]!) : "arvore" in a ? a.arvore.id : "caido" in a ? a.caido.uuid : a.bicho.uuid, Date.now() + ESQUECE_MS);
		try {
			if ("boca" in a) await fecharBoca(this.#ctx, a.boca);
			else if ("caido" in a) await this.#apanhar(a.caido);
			else if ("cama" in a) await this.#fazerCama(a.cama);
			else if ("la" in a) await this.#juntarLa(a.la);
			else if ("toco" in a) await replantar(this.#ctx, a.toco, false);
			else if ("arvore" in a) await this.#mudaNova(a.arvore);
			else if ("bloco" in a) await this.#veio(a.bloco);
			else await this.#bicho(a.bicho);
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			descanso = DESCANSO_MS;
			this.#ctx.registrar(`deixei para lá: ${x.message}`);
		} finally {
			this.#ocupado = false;
			this.#proxima = Date.now() + descanso;
		}
	}

	/** Uma árvore de que o bosque da vila ainda não tem muda, nem plantada nem guardada. */
	async #arvoreNova(e: Pos & { dimensao: string }): Promise<(Pos & { id: string }) | undefined> {
		const ctx = this.#ctx;
		if (eNoite(ctx) === true || comPressa(ctx)) return undefined;
		const tem = new Map(await tenho(ctx));
		for (const b of meusBaus(ctx, e.dimensao)) for (const [i, n] of itensDoBau(b)) tem.set(i, (tem.get(i) ?? 0) + n);
		const folhas = especiesQueFaltam(ctx, e).filter((m) => (tem.get(mudaDe(m)) ?? 0) < MUDAS_DA_NOVA).map((m) => `${m}_leaves`).filter((f) => this.#novo(f));
		if (folhas.length === 0) return undefined;
		// Só copa que se alcança do chão, mesmo com a árvore num degrau acima dele.
		return (await ctx.corpo.varrer(2, folhas, 60)).achados.filter((f) => Math.abs(f.y - e.y) < COPA_AO_ALCANCE && distancia(f, e) < PERTO_DA_ARVORE_NOVA && !intocavel(ctx, e.dimensao, f)).sort((a, b) => distancia(a, e) - distancia(b, e))[0];
	}

	async #mudaNova(folha: Pos & { id: string }): Promise<void> {
		const ctx = this.#ctx, muda = folha.id.replace("_leaves", "_sapling");
		// Um da equipe basta.
		if (ctx.equipe && !ctx.equipe.pegar(`muda nova: ${muda}`)) return;
		const antes = (await tenho(ctx)).get(muda) ?? 0;
		ctx.registrar(`no caminho: ${muda} para o bosque da vila, que ainda não tem dessa árvore`);
		await juntarMudas(ctx, muda, MUDAS_DA_NOVA, { pe: folha, folhas: FOLHAS_DA_NOVA });
		ctx.registrar(`levo ${((await tenho(ctx)).get(muda) ?? 0) - antes} ${muda} para o bosque`);
	}

	/** O que um colega deixou cair ou uma árvore soltou depois que ele saiu. O que está com alguém ao lado é de quem está ali. */
	async #caido(e: Pos & { dimensao: string }): Promise<Entidade | undefined> {
		const ctx = this.#ctx;
		const [itens, gente] = await Promise.all([ctx.corpo.entidades(PERTO_DO_CAIDO, ["item"]), ctx.corpo.entidades(24, ["player"])]);
		if (itens.some((x) => DE_QUEM_MORREU.test(x.item?.id ?? ""))) return undefined;
		// Quem já tem com que replantar não sobe numa copa por mais uma muda: cada ida custava 13 s e uma queda.
		const mochila = itens.some((x) => x.item?.id.endsWith("_sapling")) ? contar(await ctx.corpo.inventario()) : undefined;
		return itens.find((x) => x.item && valeApanhar(x.item.id) && !(x.item.id.endsWith("_sapling") && (mochila?.get(x.item.id) ?? 0) >= MUDAS_QUE_BASTAM) && Math.abs(x.y - e.y) <= 3 && this.#novo(x.uuid) && !gente.some((g) => distancia(g, x) < 6) && !intocavel(ctx, e.dimensao, x));
	}

	async #apanhar(x: Entidade): Promise<void> {
		const ctx = this.#ctx;
		ctx.registrar(`no caminho: ${x.item!.quantidade} ${x.item!.id} no chão, em ${texto(x)}`);
		if (x.distancia > 6) await irPara(ctx, x, { alcance: 2, prazo: 15 });
		await apanhar(ctx, valeApanhar, 6);
		// O que não deu para pegar não chama de novo.
		for (const y of await ctx.corpo.entidades(PERTO_DO_CAIDO, ["item"])) this.#ignorar.set(y.uuid, Date.now() + ESQUECE_MS);
	}

	#novo(c: string): boolean {
		return (this.#ignorar.get(c) ?? 0) < Date.now();
	}

	async #tudoQueTenho(dimensao: string, e: Pos): Promise<Map<string, number>> {
		const tudo = new Map(await tenho(this.#ctx));
		for (const b of meusBaus(this.#ctx, dimensao)) {
			if (distancia(b, e) < 150) for (const [i, n] of itensDoBau(b)) tudo.set(i, (tudo.get(i) ?? 0) + n);
		}
		return tudo;
	}

	async #veio(alvo: Pos & { id: string }): Promise<void> {
		const ctx = this.#ctx;
		const { dimensao } = await ctx.corpo.estado();
		if (ctx.equipe && !ctx.equipe.pegar(reservaDaArea(dimensao, alvo))) return;
		const nome = alvo.id.replace(/^deepslate_/, "");
		const blocos = [nome, `deepslate_${nome}`];
		ctx.registrar(`no caminho: ${alvo.id} em ${texto(alvo)}`);
		const veio = new Map<string, Pos>([[chave(alvo), alvo]]);
		// Da horta alheia sai um pé por vez, só até ter muda.
		if (!(alvo.id in HORTA)) await conhecerVeio(ctx, alvo, blocos, veio);
		const { itens, prazo = 60_000 } = regraDo(alvo.id);
		const comeco = Date.now(), conta = async () => { const t = await tenho(ctx); return itens.reduce((s, i) => s + (t.get(i) ?? 0), 0); }, antes = await conta();
		for (const fim = comeco + prazo; veio.size > 0 && Date.now() < fim; ) {
			const e = await ctx.corpo.estado();
			const b = [...veio.values()].sort((p, q) => distancia(centro(p), olhos(e)) - distancia(centro(q), olhos(e)))[0]!;
			veio.delete(chave(b));
			this.#ignorar.set(chave(b), Date.now() + ESQUECE_MS);
			if (distancia(centro(b), olhos(e)) > ALCANCE) await irPara(ctx, centro(b), { alcance: 2.6, prazo: 20 });
			if (await seguroQuebrar(ctx, b)) await quebrar(ctx, b);
		}
		await ctx.respirar(300);
		for (const i of itens) await apanhar(ctx, i, 7);
		// O que ficou do veio não o chama de volta a cada passo.
		for (const c of veio.keys()) this.#ignorar.set(c, Date.now() + ESQUECE_MS);
		ctx.registrar(`o desvio rendeu ${await conta() - antes} ${itens[0]} em ${Math.round((Date.now() - comeco) / 1000)} s`);
	}

	/** Três tábuas, e mais uma bancada se não há nenhuma: sem isso à mão, a cama espera. */
	async #temMadeira(e: Pos & { dimensao: string }): Promise<boolean> {
		const tem = await tenho(this.#ctx);
		const tabuas = [...tem].reduce((s, [i, n]) => s + (i.endsWith("_planks") ? n : /_(?:log|stem)$/.test(i) ? 4 * n : 0), 0);
		const bancada = tem.has("crafting_table") || estacoes(this.#ctx, e.dimensao).some((l) => l.chave === "crafting_table" && distancia(l, e) < 20);
		return tabuas >= (bancada ? 3 : 8);
	}

	/** Lã na mochila não deita ninguém: faz a cama já, e quem buscava por ele procura uma a menos. */
	async #fazerCama(cama: string): Promise<void> {
		const ctx = this.#ctx;
		await conseguirSo(ctx, cama, ((await tenho(ctx)).get(cama) ?? 0) + 1, "uma cama", 6);
		contarCamas(ctx, await tenho(ctx));
		this.#ignorar.delete(cama);
	}

	/** A cor que ele leva agora ao estoque: a noite vem aí, e ainda dá para chegar lá antes dela. */
	#laDaVez(e: Pos & { dimensao: string }): string | undefined {
		const estoque = this.#ctx.memoria.guardado<Pos[]>("estoque da equipe")?.[0], falta = faltaParaNoite(this.#ctx);
		if (!estoque || !falta || falta > JUNTAR_LA_MS) return undefined;
		return andaAte(this.#ctx, e, estoque) * MS_POR_BLOCO < falta ? laParaJuntar(this.#ctx, e.dimensao, noPlano(e, estoque) < AO_LADO_DO_ESTOQUE) : undefined;
	}

	/** Deixa a sua no estoque; se com ela já há três, faz a cama ali mesmo, com a madeira dos baús. */
	async #juntarLa(la: string): Promise<void> {
		const ctx = this.#ctx, estoque = ctx.memoria.guardado<Pos[]>("estoque da equipe")!;
		// Não dando certo, a noite está perto demais para esperar dez minutos.
		this.#ignorar.set(la, Date.now() + 60_000);
		ctx.registrar(`a noite vem aí: junto a ${la} da equipe no estoque, em ${texto(estoque[0]!)}`);
		await irPara(ctx, centro(estoque[0]!), { alcance: 4, prazo: 120 });
		if (!await esperarAte(ctx, 30_000, async () => ctx.equipe!.pegar(VEZ_DA_LA))) return;
		try {
			const minhas = (await tenho(ctx)).get(la) ?? 0;
			if (minhas > 0 && await abastecer(ctx, la, minhas, estoque) !== "pronto") {
				// O primeiro a chegar faz o baú: sem ele, cada um passaria a noite com a sua lã na mochila.
				ctx.registrar("não há baú para a lã: faço um");
				await this.#madeiraDoLado();
				await conseguirSo(ctx, "chest", 1, "um baú", 8);
				if (await abastecer(ctx, la, minhas, estoque) !== "pronto") throw new Falha("não há baú para a lã");
			}
			const { dimensao } = await ctx.corpo.estado();
			const nosBaus = (serve: (i: string) => boolean) => meusBaus(ctx, dimensao).flatMap((b) => [...itensDoBau(b)].filter(([i, n]) => serve(i) && n > 0).map(([item, n]) => ({ b, item, n })));
			if (nosBaus((i) => i === la).reduce((s, x) => s + x.n, 0) < 3) return;
			for (const { b, n } of nosBaus((i) => i === la)) {
				const falta = 3 - ((await tenho(ctx)).get(la) ?? 0);
				if (falta > 0) await tirarDoBau(ctx, b, la, Math.min(n, falta));
			}
			if (!await this.#temMadeira(await ctx.corpo.estado())) {
				const [m] = [...nosBaus((i) => i.endsWith("_planks")).filter((x) => x.n >= 8).map((x) => ({ ...x, leva: 8 })), ...nosBaus((i) => /_(?:log|stem)$/.test(i)).filter((x) => x.n >= 2).map((x) => ({ ...x, leva: 2 }))];
				if (m) await tirarDoBau(ctx, m.b, m.item, m.leva);
			}
			const cama = la.replace("_wool", "_bed");
			try {
				await this.#fazerCama(cama);
			} catch (x) {
				// Sem a cama, a lã volta para onde outro a alcança.
				if (x instanceof Falha) await abastecer(ctx, la, 3, estoque);
				throw x;
			}
			await abastecer(ctx, cama, 1, estoque);
		} finally {
			ctx.equipe!.soltar(VEZ_DA_LA);
			contarCamas(ctx, await tenho(ctx));
		}
		this.#ignorar.delete(la);
	}

	/** Três toras dão a bancada e o baú. Só de árvore à vista: escolhendo sozinho ele já saiu à noite atrás de bambu, a duzentos blocos. */
	async #madeiraDoLado(): Promise<void> {
		const ctx = this.#ctx, tem = await tenho(ctx);
		if (daParaUmBau(tem)) return;
		const e = await ctx.corpo.estado();
		const [tora] = (await ctx.corpo.varrer(3, [...DE_UMA_MUDA, "dark_oak"].map((m) => `${m}_log`), 200)).achados.filter((b) => distancia(b, e) < MADEIRA_DO_LADO && !intocavel(ctx, e.dimensao, b)).sort((a, b) => distancia(a, e) - distancia(b, e));
		if (!tora) throw new Falha("não há baú para a lã, nem árvore por perto para fazer um");
		await conseguirSo(ctx, tora.id, (tem.get(tora.id) ?? 0) + 3, "madeira para o baú", 3);
	}

	async #bicho(b: Entidade): Promise<void> {
		// Dois Golems não correm atrás do mesmo.
		if (this.#ctx.equipe && !this.#ctx.equipe.pegar(`bicho:${b.uuid}`)) return;
		// Bicho com nome é de alguém.
		if (await estaComNome(this.#ctx, b)) return;
		if (b.tipo === "sheep" && (await tenho(this.#ctx)).has("shears")) {
			if (await tosquiar(this.#ctx, b)) await this.#ctx.respirar(500);
			return apanhar(this.#ctx, (i) => i.endsWith("_wool"), 7);
		}
		if (!(await abater(this.#ctx, b))) return;
		await this.#ctx.respirar(400);
		await apanhar(this.#ctx, undefined, 6);
	}
}
