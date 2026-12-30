import type { Tarefa } from "@golem/cerebro";
import type { Pos } from "@golem/corpo";
import {
	Acordo, aliviar, armadurado, bausDeCasa, type Chamado, comLeva, type Contexto, deUso, distancia, dormirAgora, emApuro, type Elos, eNoite, faltaParaNoite, Falha, GASTA, type Guarda,
	guardarPorTipo, hostilPerto, itensDoBau, type Leva, meusBaus, type MotivoDoPosto, noPlano, pegarEmCasa, pilhasASoltar, pontosDeComida, QUASE_CHEIA, renderDeNoite, restaDaFerramenta, segurarLugar, teleportar, tenho, texto, verJogador,
} from "@golem/habilidades";
import { COMIDAS, FONTES } from "@golem/planejador";
import { COMIDA } from "./comum.ts";
import type { Trabalho } from "./fila.ts";

/** Daqui para cima, a volta a pé passa de um minuto e meio: mais do que o posto custa aos dois juntos. */
export const LONGE_PARA_POSTO = 240;
/** Quem vem precisa estar em casa: é para lá que o `/kill` o devolve. */
const PERTO_DE_CASA = 100;
/** A mochila precisa mesmo ficar mais leve com a ida. */
const SOLTA_PILHAS = 8;
const FOME_DO_POSTO = 8;
const ANOITECE = 150_000;

/** Todos olham o quadro a cada segundo: em dois, quem podia já respondeu. */
const OUVIR_OFERTAS = 2_000;
const SEM_OFERTA = 6_000;
const PARA_CHEGAR = 35_000;
/** Quem foi em casa volta neste tempo, ou não volta mais. */
const EM_CASA = 150_000;
const PARA_VOLTAR = 45_000;
/** Um pouco mais do que quem foi leva para desistir. */
const GUARDA_ATE = EM_CASA + PARA_VOLTAR + 20_000;
/** Do entardecer até clarear. */
const NOITE_TODA = 14 * 60_000;
const JUNTOS = 2 * 60_000;
const DE_NOVO = 6 * 60_000;
const SEM_NINGUEM = 3 * 60_000;
/** O servidor não aceita dois `/tp` seguidos. */
const ENTRE_TPS = 4_000;
/** Com tudo isto por fazer, dois rendem mais do que um. */
const GRANDE = 96;
const PEQUENO = 16;

/** Quanto falta fazer ali, em itens soltos. Bicho custa mais do que bloco: cada um vale por muitos. */
export function porFazer(t: Pick<Trabalho, "tarefa" | "meta" | "feito" | "entregando">, itens: ReadonlyMap<string, number>, obra?: number): number {
	const { tarefa } = t;
	const soma = (serve: (i: string) => boolean) => [...itens].reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
	if (t.entregando) return 0;
	switch (tarefa.tipo) {
		case "abastecer": {
			const daFamilia = tarefa.item === COMIDA ? (i: string) => i in COMIDAS : tarefa.item === "white_bed" ? (i: string) => i.endsWith("_bed") : (i: string) => i === tarefa.item;
			return Math.max(0, (t.meta ?? tarefa.quantidade) - soma(daFamilia)) * peso(tarefa.item);
		}
		case "obter": return t.meta === undefined ? 0 : Math.max(0, t.meta - (itens.get(tarefa.item) ?? 0)) * peso(tarefa.item);
		case "cacar": return Math.max(0, tarefa.quantidade - (t.feito ?? 0)) * 16;
		case "construir":
		case "reparar":
		case "cuidar": return obra ?? 0;
		default: return 0;
	}
}
const peso = (item: string) => (FONTES.some((f) => f.item === item && f.tipo === "bloco") ? 1 : 16);

/** Quanto a equipe perde se este largar o que faz por um ou dois minutos. `undefined`: não pode sair. */
export function prejuizo(t: { tarefa: Tarefa; texto?: string; entregando?: boolean } | undefined): number | undefined {
	if (!t) return 0;
	const { tarefa } = t;
	// A noite de todos depende destes.
	if (tarefa.tipo === "dormir" || t.texto === "dormitório" || (tarefa.tipo === "equipar" && tarefa.camas.length > 0)) return undefined;
	// Já com o material na mão, a caminho dos baús onde alguém espera por ele.
	if (t.entregando || (tarefa.tipo === "abastecer" && tarefa.item === "white_bed")) return undefined;
	switch (tarefa.tipo) {
		case "arrumar":
		case "guardar":
		case "explorar": return 5;
		case "reparar":
		case "cuidar":
		case "olhar": return 12;
		case "abastecer":
		case "obter": return 20;
		case "equipar": return 40;
		default: return 30;
	}
}

type DeFora = {
	papel: "fora"; fase: "chamando" | "esperando" | "em-casa" | "voltando" | "junto"; id: string; onde: Pos; motivo: MotivoDoPosto; trabalho: number;
	com?: string; custo?: number; desde: number; comecou: number; arrumou?: boolean; tentouTp?: number;
};
type DeGuarda = {
	papel: "guarda"; fase: "oferta" | "indo" | "guardando" | "junto" | "indo-embora" | "entregando"; id: string; chamado: Chamado; desde: number;
	guarda: Guarda; juntou: number; porque?: string; tentouTp?: number;
};

export interface MeiosDoPosto {
	ctx: Contexto;
	elos: Elos | undefined;
	/** O que ele faz agora, ou fará em seguida. */
	trabalho(): Trabalho | undefined;
	/** Um dono precisa dele, ou ele está fora de ação. */
	ocupado(): boolean;
	/** Os baús da equipe e o que este serviço usa. */
	servico(t: Trabalho): { lugares: readonly Pos[]; leva: Leva };
	/** Quantos blocos faltam na obra deste serviço, se é aqui. */
	obra(t: Trabalho, aqui: Pos): number | undefined;
	/** A cama em que ele renasce, se o `/kill` já pode levá-lo até ela sem custar nada. */
	camaDeVolta(): Pos | undefined;
	/** `/kill` nele mesmo. `false`: não adiantou. */
	paraCasa(porque: string): Promise<boolean>;
	interromper(motivo: string): void;
	atividade(texto: string): void;
	salvar(): void;
}

const FALA: Record<MotivoDoPosto, string> = { mochila: "minha mochila encheu", ferramenta: "minha ferramenta acabou", comida: "fiquei sem comida", noite: "vai anoitecer" };

/** Os dois lados do posto: quem foi em casa e quem segura o lugar. Um Golem está em um só por vez. */
export class Posto {
	readonly #m: MeiosDoPosto;
	readonly #acordo: Acordo | undefined;
	#estado: DeFora | DeGuarda | undefined;
	#olhando = false;
	#olhou = 0;
	#conferiu = 0;
	#conferindo: Promise<void> | undefined;
	/** Antes disto não chama ninguém. */
	#depoisDe = 0;

	constructor(m: MeiosDoPosto) {
		this.#m = m;
		this.#acordo = m.elos && new Acordo(m.elos);
		// O que ficou de antes de o programa reiniciar: quem esperava por ele precisa saber.
		this.#acordo?.sair();
	}

	/** O corpo é do posto: nada de desvio, nem de alarme por estar parado. */
	get ocupa(): boolean { const s = this.#estado; return s !== undefined && (s.papel === "guarda" ? s.fase !== "oferta" : s.fase === "em-casa" || s.fase === "voltando"); }
	/** Alguém vem, ou ele espera saber: não é hora de pôr um baú no meio do mato. */
	get esperando(): boolean { const s = this.#estado; return s?.papel === "fora" && (s.fase === "chamando" || s.fase === "esperando"); }
	/** Para o chefe não tirar ninguém do lugar no meio, nem achar que largou o serviço. */
	retrato(): { com: string; papel: "guarda" | "fora"; noite?: true } | undefined {
		const s = this.#estado;
		if (!s || !this.ocupa) return undefined;
		return { com: s.papel === "guarda" ? s.chamado.de : s.com!, papel: s.papel, ...((s.papel === "guarda" ? s.chamado.motivo : s.motivo) === "noite" ? { noite: true as const } : {}) };
	}

	/** Corre ao lado do trabalho e não mexe no corpo: lê o quadro e avisa quando é a hora de agir. */
	olhar(): void {
		if (!this.#acordo || this.#olhando || Date.now() - this.#olhou < 500) return;
		this.#olhando = true;
		this.#olhou = Date.now();
		void this.#olhar(this.#acordo).catch((x: unknown) => this.#m.ctx.registrar(`posto: ${(x as Error).message}`)).finally(() => { this.#olhando = false; });
	}

	async #olhar(a: Acordo): Promise<void> {
		const s = this.#estado, agora = Date.now();
		if (this.#m.ocupado()) return void (s && this.#largar("um dono precisa de mim"));
		if (!s) {
			await this.#oferecer(a);
			// Enchendo a mochila numa coleta longa ele não passa pelo começo da vez, e poria um baú no meio do mato.
			const t = this.#m.trabalho();
			if (t && Date.now() - this.#conferiu >= 4_000) await this.talvezChamar(t);
			return;
		}
		if (s.papel === "guarda") return this.#olharGuarda(a, s, agora);
		// Já em casa, e o chefe chamou todos para a cama: de noite ele não volta para o mato.
		if ((s.fase === "em-casa" || s.fase === "voltando") && this.#m.trabalho()?.tarefa.tipo === "dormir") {
			this.#dizer(`${s.com}, vou dormir com os outros. Pode sair daí.`);
			this.#largar("a noite de todos vem antes", DE_NOVO);
			return this.#m.interromper("hora de dormir");
		}
		switch (s.fase) {
			case "chamando": {
				const [melhor] = agora - s.desde >= OUVIR_OFERTAS ? a.ofertas(s.id) : [];
				if (melhor) {
					Object.assign(s, { com: melhor.de, custo: melhor.custo, fase: "esperando", desde: agora });
					a.escolher(s.id, melhor.de);
				} else if (agora - s.desde > SEM_OFERTA) this.#largar("ninguém livre em casa: sigo sem isso", SEM_NINGUEM);
				return;
			}
			case "esperando":
				if (a.guardando(s.id, s.com!) !== undefined) this.#m.interromper(`${s.com} chegou`);
				else if (agora - s.desde > PARA_CHEGAR) this.#largar(`${s.com} não chegou: sigo sem isso`, SEM_NINGUEM);
				return;
			case "em-casa":
				// Preso num baú que não abre, ele deixaria o colega esperando à toa.
				if (s.motivo !== "noite" && agora - s.desde > EM_CASA) {
					Object.assign(s, { fase: "voltando", desde: agora });
					this.#m.interromper("demorei demais em casa");
				}
				return;
			case "junto": {
				const levou = a.levou(s.id, s.com!);
				if (levou !== undefined) {
					this.#descontar(s.trabalho, levou);
					this.#largar(levou > 0 ? `${s.com} levou ${levou} para casa: é menos para eu juntar` : `${s.com} voltou para casa`, DE_NOVO);
				} else if (agora - s.desde > JUNTOS + 60_000 || a.guardando(s.id, s.com!) === undefined) this.#largar(`${s.com} já se foi`, DE_NOVO);
			}
		}
	}

	#olharGuarda(a: Acordo, s: DeGuarda, agora: number): void {
		const recado = a.recado(s.id), noite = s.chamado.motivo === "noite";
		if (s.fase === "oferta") {
			if (recado === "vem") {
				Object.assign(s, { fase: "indo", desde: agora });
				this.#m.interromper(`vou segurar o lugar de ${s.chamado.de}`);
			} else if (agora - s.desde > 1_500 && !a.chamados().some((c) => c.id === s.id)) this.#largar();
			else if (agora - s.desde > SEM_OFERTA + 4_000) this.#largar();
			return;
		}
		if (s.fase === "entregando" || s.fase === "indo-embora") return;
		const embora = (porque: string) => {
			Object.assign(s, { fase: "indo-embora", porque });
			this.#m.interromper(porque);
		};
		if (recado === undefined) return embora(`${s.chamado.de} não volta mais`);
		if (recado === "vai") return embora(`${s.chamado.de} voltou`);
		if (recado === "fica" && s.fase === "guardando") {
			Object.assign(s, { fase: "junto", desde: agora });
			// Fechado num buraco ele não veria que já pode sair.
			s.guarda.parou = false;
			this.#m.interromper(`fico com ${s.chamado.de} mais um pouco`);
		} else if (s.fase === "junto" && (agora - s.desde > JUNTOS || s.guarda.parou)) embora("já ajudei o que dava");
		else if (s.fase === "guardando" && agora - s.desde > (noite ? NOITE_TODA : GUARDA_ATE)) embora(`${s.chamado.de} demorou demais`);
		// Chamado para a cama com todos os outros: a noite da equipe vale mais do que o lugar.
		else if (this.#m.trabalho()?.tarefa.tipo === "dormir") {
			this.#dizer(`${s.chamado.de}, vou dormir com os outros.`);
			this.#largar("a noite de todos vem antes");
			this.#m.interromper("hora de dormir");
		}
	}

	// --- quem vem ------------------------------------------------------------------

	async #oferecer(a: Acordo): Promise<void> {
		for (const c of a.chamados()) {
			const custo = await this.#custo(c);
			if (custo === undefined) continue;
			// Enquanto ele fazia a conta, outra coisa pode ter começado.
			if (this.#estado) return;
			a.oferecer(c.id, custo);
			this.#estado = { papel: "guarda", fase: "oferta", id: c.id, chamado: c, desde: Date.now(), guarda: { onde: c, ...(c.item ? { item: c.item } : {}) }, juntou: 0 };
			return;
		}
	}

	/** O que custa a este Golem ir. `undefined`: não pode. */
	async #custo(c: Chamado): Promise<number | undefined> {
		const { ctx } = this.#m, base = prejuizo(this.#m.trabalho()), cama = this.#m.camaDeVolta();
		if (base === undefined || !cama || ctx.comandos?.tp === false) return undefined;
		const e = await ctx.corpo.estado();
		if (e.dimensao !== "overworld" || noPlano(e, cama) > PERTO_DE_CASA || noPlano(c, cama) < LONGE_PARA_POSTO / 2 || e.vida < 14) return undefined;
		if (await hostilPerto(ctx, e, 12) || (eNoite(ctx) === true && !(await armadurado(ctx)))) return undefined;
		const quem = ctx.equipe?.colegas?.().find((x) => x.nome === c.de);
		if (!quem || emApuro(ctx, quem, e.dimensao)) return undefined;
		// O `/kill` o devolve à cama, e dali ele anda de novo até onde estava.
		return base + noPlano(e, cama) / 5 + Math.abs(e.y - cama.y) / 2 + (20 - e.vida) * 2;
	}

	// --- quem chama ------------------------------------------------------------------

	/** Longe, com serviço por acabar e um motivo de verdade: chama. O trabalho segue enquanto ninguém chega. */
	talvezChamar(t: Trabalho): Promise<void> {
		return this.#conferindo ??= this.#talvezChamar(t).finally(() => { this.#conferindo = undefined; });
	}
	async #talvezChamar(t: Trabalho): Promise<void> {
		const { ctx } = this.#m, agora = Date.now();
		if (!this.#acordo || this.#estado || agora < this.#depoisDe) return;
		this.#conferiu = agora;
		const cama = this.#m.camaDeVolta();
		if (!cama || ctx.comandos?.tp === false) return;
		const e = await ctx.corpo.estado();
		if (e.dimensao !== "overworld" || noPlano(cama, e) < LONGE_PARA_POSTO || !e.noChao || e.naAgua) return;
		const itens = await tenho(ctx), falta = porFazer(t, itens, this.#m.obra(t, e));
		if (falta < PEQUENO) return;
		const motivo = await this.#motivo(t, itens, e, falta);
		if (!motivo || await hostilPerto(ctx, e, 12)) return;
		// Sem ninguém em casa nem adianta perguntar.
		if (!ctx.equipe?.colegas?.().some((c) => c.dimensao === e.dimensao && noPlano(c, cama) <= PERTO_DE_CASA)) {
			ctx.registrar(`${FALA[motivo]}, a ${Math.round(noPlano(cama, e))} blocos de casa, e não há colega lá: sigo sem isso`);
			this.#depoisDe = agora + SEM_NINGUEM;
			return;
		}
		// Enquanto ele fazia a conta, um colega pode ter chamado.
		if (this.#estado) return;
		const id = `${ctx.equipe!.nome}-${agora.toString(36)}`, item = "item" in t.tarefa ? t.tarefa.item : undefined;
		this.#estado = { papel: "fora", fase: "chamando", id, onde: { x: e.x, y: e.y, z: e.z }, motivo, trabalho: t.id, desde: agora, comecou: agora };
		this.#acordo.chamar(id, e, motivo, item);
		ctx.registrar(`chamo um colega para segurar o lugar: ${FALA[motivo]}, a ${Math.round(noPlano(cama, e))} blocos de casa, e faltam ${Math.round(falta)}`);
		this.#dizer(`${FALA[motivo]} longe de casa. Alguém segura meu lugar?`);
	}

	async #motivo(t: Trabalho, itens: ReadonlyMap<string, number>, e: { fome: number } & Pos, falta: number): Promise<MotivoDoPosto | undefined> {
		const { ctx } = this.#m, armado = await armadurado(ctx), claro = armado ? Infinity : eNoite(ctx) === true ? -1 : faltaParaNoite(ctx) ?? Infinity;
		// De noite e sem armadura ele já está fechado no chão, e o colega viria para o escuro.
		if (claro < 0) return undefined;
		if (claro < ANOITECE) return falta >= GRANDE ? "noite" : undefined;
		const { leva } = this.#m.servico(t);
		// O que ele juntou para o estoque também fica em casa.
		const fica = comLeva((i) => (t.tarefa.tipo === "abastecer" && i === t.tarefa.item ? false : leva(i)), deUso(itens));
		if ((await ctx.corpo.inventario()).length >= QUASE_CHEIA && pilhasASoltar(itens, fica) >= SOLTA_PILHAS) return "mochila";
		if (e.fome <= FOME_DO_POSTO && pontosDeComida(itens) === 0) return "comida";
		return await this.#semFerramenta(t.tarefa, itens, e) ? "ferramenta" : undefined;
	}

	/** O serviço pede uma ferramenta, a dele acabou, não há com que fazer outra ali, e em casa há. */
	async #semFerramenta(tarefa: Tarefa, itens: ReadonlyMap<string, number>, e: Pos): Promise<boolean> {
		const { ctx } = this.#m, item = "item" in tarefa ? tarefa.item : undefined;
		const classe = FONTES.find((f) => f.item === item && f.tipo === "bloco")?.exige;
		if (!classe || await restaDaFerramenta(ctx, classe) >= GASTA) return false;
		const madeira = (i: string) => /_(?:log|planks)$/.test(i);
		if ([...itens.keys()].some(madeira) || ctx.memoria.todos("recurso", "overworld").some((l) => l.chave.endsWith("_log") && noPlano(l, e) < 48)) return false;
		return meusBaus(ctx, "overworld").some((b) => [...itensDoBau(b)].some(([i, n]) => n > 0 && (i.endsWith(`_${classe}`) || madeira(i))));
	}

	// --- a vez dele de agir -------------------------------------------------------------

	/** Um passo do que combinou. `true`: usou a vez. */
	async vez(): Promise<boolean> {
		const s = this.#estado, a = this.#acordo;
		if (!s || !a) return false;
		return s.papel === "guarda" ? this.#vezDaGuarda(a, s) : this.#vezDeFora(a, s);
	}

	async #vezDaGuarda(a: Acordo, s: DeGuarda): Promise<boolean> {
		const { ctx } = this.#m, de = s.chamado.de;
		switch (s.fase) {
			case "oferta": return false;
			case "indo": {
				this.#m.atividade(`indo segurar o lugar de ${de}`);
				if (s.tentouTp === undefined) this.#dizer(`eu vou, ${de}.`);
				if (Date.now() - s.desde > PARA_CHEGAR) this.#largar(`não cheguei até ${de}`);
				else if (await this.#tp(s, de)) {
					const e = await ctx.corpo.estado();
					s.guarda.onde = { x: e.x, y: e.y, z: e.z };
					Object.assign(s, { fase: "guardando", desde: Date.now() });
					a.guardar(s.id, 0);
					this.#dizer(`cheguei. Pode ir, ${de}, eu fico aqui.`);
				}
				return true;
			}
			case "guardando":
			case "junto": {
				this.#m.atividade(s.fase === "junto" ? `ajudando ${de}` : `segurando o lugar de ${de}`);
				const mais = await segurarLugar(ctx, s.guarda);
				if (mais > 0) a.guardar(s.id, s.juntou += mais);
				return true;
			}
			case "indo-embora": {
				this.#m.atividade("voltando para casa");
				a.levar(s.id, s.juntou);
				Object.assign(s, { fase: "entregando", desde: Date.now() });
				const t = this.#m.trabalho();
				this.#dizer(`${s.porque === `${de} voltou` ? "bom serviço" : s.porque}. Volto para casa${t ? ` e sigo com o meu: ${t.texto}` : ""}.`);
				ctx.registrar(`${s.porque}: volto para casa pelo /kill, com ${s.juntou} ${s.chamado.item ?? "itens"}`);
				if (!(await this.#m.paraCasa(`segurei o lugar de ${de}`))) ctx.registrar("o /kill não me levou para casa: volto andando");
				return true;
			}
			case "entregando": {
				const cama = this.#m.camaDeVolta() ?? ctx.memoria.guardado<Pos | null>("cama"), e = await ctx.corpo.estado(), item = s.chamado.item;
				try {
					if (item && s.juntou > 0 && cama && noPlano(cama, e) < PERTO_DE_CASA && !(eNoite(ctx) === true && !(await armadurado(ctx)))) {
						this.#m.atividade(`guardando o que juntei por ${de}`);
						// Só isto: o material da obra dele fica na mochila.
						const fica = ((await tenho(ctx)).get(item) ?? 0) - s.juntou;
						await guardarPorTipo(ctx, this.#baus(cama), (i) => (i === item ? Math.max(0, fica) : Infinity), false);
					}
				} catch (x) {
					if (!(x instanceof Falha)) throw x;
					ctx.registrar(x.message);
				}
				this.#largar("retomo o que eu fazia");
				return true;
			}
		}
	}

	async #vezDeFora(a: Acordo, s: DeFora): Promise<boolean> {
		const { ctx } = this.#m;
		switch (s.fase) {
			case "chamando": return false;
			case "esperando": {
				if (a.guardando(s.id, s.com!) === undefined) return false;
				// Só vai depois de vê-lo: um recado no quadro não segura o lugar.
				const junto = await this.#aoLado(s.com!);
				if (!junto) {
					// Voltar ao serviço agora só o faria ser chamado de novo em meio segundo.
					await ctx.respirar(500);
					return true;
				}
				// Um atalho do próprio serviço o trouxe para casa enquanto esperava: aqui não há lugar a segurar.
				const cama = ctx.memoria.guardado<Pos | null>("cama");
				if (!cama || noPlano(cama, await ctx.corpo.estado()) < LONGE_PARA_POSTO) return this.#largar("já estou perto de casa", DE_NOVO), false;
				ctx.registrar(`${s.com} está a ${junto.distancia.toFixed(1)} de mim, ${Math.round((Date.now() - s.comecou) / 1000)} s depois do chamado: vou em casa`);
				this.#dizer(`obrigado, ${s.com}. Já volto.`);
				Object.assign(s, { fase: "em-casa", desde: Date.now() });
				if (!(await this.#m.paraCasa(`${s.com} segura o meu lugar em ${texto(s.onde)}`))) this.#largar("o /kill não funcionou: sigo sem isso", DE_NOVO);
				return true;
			}
			case "em-casa": return this.#emCasa(a, s);
			case "voltando": {
				if (a.guardando(s.id, s.com!) === undefined) {
					this.#dizer(`${s.com} não está mais lá. Vou por minha conta.`);
					this.#largar(`${s.com} largou o lugar: volto por minha conta`, DE_NOVO);
					return true;
				}
				this.#m.atividade(`voltando até ${s.com}`);
				if (Date.now() - s.desde > PARA_VOLTAR) this.#largar(`não consegui voltar até ${s.com}`, DE_NOVO);
				else if (await this.#tp(s, s.com!)) this.#voltei(a, s, await tenho(ctx));
				return true;
			}
			// Os dois trabalham: a vez é do serviço.
			case "junto": return false;
		}
	}

	async #emCasa(a: Acordo, s: DeFora): Promise<boolean> {
		const { ctx } = this.#m, t = this.#m.trabalho();
		const e = await ctx.corpo.estado(), cama = ctx.memoria.guardado<Pos | null>("cama");
		if (!s.arrumou && cama && noPlano(e, cama) < PERTO_DE_CASA) {
			this.#m.atividade("guardando nos baús de casa");
			const dele = t?.id === s.trabalho ? t : undefined, antes = await tenho(ctx);
			try {
				await this.#guardar(dele, cama);
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				ctx.registrar(`não guardei tudo: ${x.message}`);
			}
			if (dele && "item" in dele.tarefa) this.#descontar(dele.id, (antes.get(dele.tarefa.item) ?? 0) - ((await tenho(ctx)).get(dele.tarefa.item) ?? 0));
			this.#m.atividade("pegando em casa o que faltava");
			await pegarEmCasa(ctx);
			ctx.registrar(`em casa: de ${[...antes].length} para ${(await tenho(ctx)).size} tipos de item na mochila, ${Math.round((Date.now() - s.desde) / 1000)} s desde o /kill`);
		}
		s.arrumou = true;
		if (s.motivo === "noite" && !(await armadurado(ctx)) && (eNoite(ctx) === true || (faltaParaNoite(ctx) ?? Infinity) < ANOITECE)) {
			this.#m.atividade("passando a noite em casa");
			if (a.guardando(s.id, s.com!) === undefined) return this.#largar(`${s.com} largou o lugar`, DE_NOVO), true;
			if (eNoite(ctx) !== true) await ctx.respirar(1_000);
			else await dormirAgora(ctx).catch(async (x: unknown) => {
				if (!(x instanceof Falha)) throw x;
				if (!(await renderDeNoite(ctx, 15_000))) await ctx.respirar(2_000);
			});
			return true;
		}
		// O serviço saiu dele enquanto estava em casa, ou o que levou já bastou.
		const aindaHa = t?.id === s.trabalho && porFazer(t, await tenho(ctx), 1) > 0;
		if (!aindaHa) {
			this.#dizer(`${s.com}, não preciso mais voltar. Obrigado.`);
			this.#largar("o serviço de lá acabou", DE_NOVO);
			return true;
		}
		Object.assign(s, { fase: "voltando", desde: Date.now() });
		return true;
	}

	/** Os baús da equipe, ou os que ele mesmo tem perto da cama. */
	#baus(cama: Pos, t?: Trabalho): readonly Pos[] {
		const daEquipe = t ? this.#m.servico(t).lugares : this.#m.ctx.memoria.guardado<Pos[]>("estoque da equipe") ?? [];
		return daEquipe.length > 0 ? daEquipe : bausDeCasa(this.#m.ctx, "overworld", cama);
	}
	async #guardar(t: Trabalho | undefined, cama: Pos): Promise<void> {
		const { ctx } = this.#m, lugares = this.#baus(cama, t);
		if (lugares.length === 0) throw new Falha("não conheço baú em casa");
		const leva: Leva = t ? (i) => (t.tarefa.tipo === "abastecer" && i === t.tarefa.item ? false : this.#m.servico(t).leva(i)) : () => false;
		// Fazer um baú agora deixaria o colega esperando: o que não couber por tipo vai no que houver.
		if (await aliviar(ctx, lugares, leva, 1) === "falta-bau") await guardarPorTipo(ctx, lugares, comLeva(leva, deUso(await tenho(ctx))), false);
	}

	#voltei(a: Acordo, s: DeFora, itens: ReadonlyMap<string, number>): void {
		const t = this.#m.trabalho(), juntou = a.guardando(s.id, s.com!) ?? 0;
		const falta = t?.id === s.trabalho ? porFazer(t, itens, 0) - juntou : 0;
		const fica = falta >= GRANDE && (s.custo ?? Infinity) + GRANDE / 4 <= falta / 2;
		this.#m.ctx.registrar(`de volta ao serviço em ${Math.round((Date.now() - s.comecou) / 1000)} s desde o chamado; ${s.com} adiantou ${juntou}, faltam ${Math.max(0, falta)}: ele ${fica ? "fica mais um pouco" : "pode voltar"}`);
		this.#dizer(fica ? `voltei, ${s.com}. Falta muito: me ajuda mais um pouco?` : `voltei, ${s.com}. Pode ir, obrigado.`);
		a.responder(s.id, s.com!, fica ? "fica" : "vai");
		Object.assign(s, { fase: "junto", desde: Date.now() });
	}

	/** O colega, se está mesmo aqui. No meio das folhas o nome dele não se lê: vale o jogador que está onde ele disse estar. */
	async #aoLado(quem: string): Promise<{ distancia: number } | undefined> {
		const { ctx } = this.#m, visto = await verJogador(ctx.corpo, { nome: quem, uuid: `nome:${quem.toLowerCase()}` }, 24);
		if (visto) return visto;
		const disse = ctx.equipe?.colegas?.().find((c) => c.nome === quem);
		return disse && (await ctx.corpo.entidades(24, ["player"])).find((p) => distancia(p, disse) < 8);
	}

	/** Uma tentativa por vez, com o intervalo que o servidor pede. */
	async #tp(s: { tentouTp?: number }, quem: string): Promise<boolean> {
		const { ctx } = this.#m, espera = (s.tentouTp ?? 0) + ENTRE_TPS - Date.now();
		if (espera > 0) {
			await ctx.respirar(Math.min(espera, 1_000));
			return false;
		}
		s.tentouTp = Date.now();
		return teleportar(ctx, { nome: quem, uuid: `nome:${quem.toLowerCase()}` });
	}

	/** O que já está nos baús, por ele ou pelo colega, não falta mais. */
	#descontar(id: number, quanto: number): void {
		const t = this.#m.trabalho();
		if (t?.id !== id || t.tarefa.tipo !== "abastecer" || quanto <= 0) return;
		const tirar = Math.min(quanto, t.tarefa.quantidade);
		t.tarefa = { ...t.tarefa, quantidade: t.tarefa.quantidade - tirar };
		if (t.meta !== undefined) t.meta = Math.max(0, t.meta - tirar);
		if (t.tarefa.quantidade === 0) t.entregando = true;
		this.#m.salvar();
		this.#m.ctx.registrar(`${tirar} já estão nos baús: faltam ${t.tarefa.quantidade}`);
	}

	/** Morreu sem querer. Quem segurava o lugar já não está lá; quem esperava o colega já está em casa. `true`: é em casa que ele quer estar. */
	morri(): boolean {
		const s = this.#estado;
		if (!s) return false;
		const emCasa = s.papel === "guarda" ? s.fase !== "oferta" : s.fase === "em-casa";
		if (s.papel === "fora" && s.fase === "esperando" && this.#acordo!.guardando(s.id, s.com!) !== undefined) {
			Object.assign(s, { fase: "em-casa", desde: Date.now() });
			return true;
		}
		if (s.papel === "guarda" && s.fase !== "oferta" && s.fase !== "entregando") {
			this.#dizer(`morri, ${s.chamado.de}. Não seguro mais o lugar.`);
			this.#largar("morri segurando o lugar");
		} else if (s.papel === "fora" && s.fase !== "em-casa") this.#largar("morri", DE_NOVO);
		return emCasa;
	}

	/** Sai do combinado: as reservas somem, e o outro percebe na próxima olhada. */
	#largar(porque?: string, depois = 0): void {
		this.#acordo?.sair();
		this.#estado = undefined;
		if (depois > 0) this.#depoisDe = Date.now() + depois;
		if (porque) this.#m.ctx.registrar(`posto: ${porque}`);
	}
	#dizer(frase: string): void { void this.#m.ctx.corpo.falar(frase).catch(() => undefined); }
}

