import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Cerebro, type Gesto, type PedidoDeSocorro, SemIA, type Situacao, type Tentativa } from "@golem/cerebro";
import type { Pos } from "@golem/corpo";
import { beirada, centro, colocar, type Contexto, distancia, Falha, irPara, mais, Morreu, olhos, pes, quebrar, resumoDoMapa, texto } from "@golem/habilidades";

/**
 * A exceção que o código não previu: a IA assume o corpo, resolve e devolve. Cada vez vira um relatório, com a regra
 * que faltou, para o código aprender o caso e não precisar dela na próxima.
 */

const MINUTO = 60_000;
/** Falhas iguais, neste tempo, para chamar. */
const VEZES = 3;
const JANELA = 10 * MINUTO;
const RODADAS = 6;
/** Preso, só interessa o que há ali em volta. */
const PERTO_DELE = 160;
const TEMPO = 4 * MINUTO;
/** Sem a mesma falha por este tempo depois do socorro, resolveu. */
const CONFERIR = 3 * MINUTO;
/** Depois de um socorro que não resolveu, a mesma causa espera. */
const DESCANSO = 10 * MINUTO;
const LADO = 7;
const ABAIXO = 2;
const ACIMA = 4;
const QUEBRAS = 12;
/** O mundo é assim, e não o corpo que travou: gesto nenhum muda. */
const DO_MUNDO = /^(?:é noite|ainda é|só de dia|o baú só tinha|faltou |faltam |não sei (?:como|onde)|não achei|não encontrei|não consegui dormir|fiquei com|procurei)/;
const GUARDA = /(?:chest|barrel|shulker_box|furnace|smoker|crafting_table|bed|spawner|_door)$/;
const PERIGO = /^(?:lava|water|bubble_column|fire|soul_fire)$/;
const LETRAS = "#ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export type Desfecho = "resolveu" | "voltou" | "desistiu" | "sem IA" | "interrompido" | "não conferido";

/** O que fica escrito de cada socorro, uma linha de JSON por vez. */
export interface Relatorio {
	quando: string;
	golem: string;
	causa: string;
	problema: string;
	servico: string;
	onde: Pos;
	volta: PedidoDeSocorro["volta"];
	recentes: readonly string[];
	rodadas: (Tentativa & { depois: string })[];
	/** A regra que faltou no código, nas palavras da IA. */
	codigo: string;
	segundos: number;
	desfecho: Desfecho;
}

/** O mesmo problema em outro lugar é a mesma causa. */
export const causaDe = (problema: string) => problema.replace(/\s*\(-?\d+ -?\d+ -?\d+\)/g, "").replace(/\d+/g, "N");

export interface Chamado { causa: string; problema: string; vezes: number; destino?: Pos }

export interface MeiosDoSocorro {
	ctx: Contexto;
	cerebro: Cerebro;
	nome: string;
	/** Onde ficam os relatórios. Sem ele, só na memória. */
	arquivo?: string | undefined;
	situacao(): Promise<Situacao>;
	recentes(): readonly string[];
	/** Renasce na cama. `false`: agora não dá. */
	paraCama(): Promise<boolean>;
	/** "é noite, faltam 4 min para clarear". */
	hora?(): string;
	agora?: () => number;
}

export class Pronto {
	readonly #m: MeiosDoSocorro;
	readonly #agora: () => number;
	#falhas: { causa: string; quando: number }[] = [];
	#chamado: Chamado | undefined;
	readonly #descanso = new Map<string, number>();
	#feitos: Relatorio[] = [];
	#conferindo: { r: Relatorio; ate: number } | undefined;

	constructor(m: MeiosDoSocorro) {
		this.#m = m;
		this.#agora = m.agora ?? Date.now;
		if (m.arquivo) this.#feitos = lerRelatorios(m.arquivo).slice(-300);
	}

	/** Algo falhou. Devolve `true` se é hora de chamar a IA, em vez de desistir. */
	falhou(problema: string, { ja = false }: { ja?: boolean } = {}): boolean {
		if (DO_MUNDO.test(problema)) return false;
		const causa = causaDe(problema), agora = this.#agora();
		this.#falhas = [...this.#falhas.filter((f) => agora - f.quando < JANELA), { causa, quando: agora }];
		if (this.#conferindo?.r.causa === causa) this.#fechar("voltou");
		const vezes = this.#falhas.filter((f) => f.causa === causa).length;
		if ((!ja && vezes < VEZES) || (this.#descanso.get(causa) ?? 0) > agora) return false;
		// "sem caminho de (…) até (…)": o último é aonde ele ia.
		const [, x, y, z] = [...problema.matchAll(/\((-?\d+) (-?\d+) (-?\d+)\)/g)].at(-1) ?? [];
		this.#chamado = { causa, problema, vezes, ...(x ? { destino: { x: +x, y: +y!, z: +z! } } : {}) };
		return true;
	}

	get espera(): boolean {
		return this.#chamado !== undefined;
	}

	/** De tempos em tempos: o último socorro resolveu mesmo? */
	conferir(): void {
		if (this.#conferindo && this.#agora() >= this.#conferindo.ate) this.#fechar("resolveu");
	}

	encerrar(): void {
		if (this.#conferindo) this.#fechar("não conferido");
	}

	/** A IA com o corpo na mão. Devolve `desistiu` se o serviço não tem como dar certo. */
	async atender(servico: string): Promise<Desfecho | undefined> {
		const c = this.#chamado;
		if (!c) return undefined;
		this.#chamado = undefined;
		if (this.#conferindo) this.#fechar("não conferido");
		const { ctx, cerebro, nome } = this.#m, comeco = this.#agora();
		const e = await ctx.corpo.estado();
		const r: Relatorio = {
			quando: new Date(comeco).toISOString(), golem: nome, causa: c.causa, problema: c.problema, servico, onde: pes(e),
			volta: await emVolta(ctx, e), recentes: this.#m.recentes().slice(-25), rodadas: [], codigo: "", segundos: 0, desfecho: "não conferido",
		};
		ctx.registrar(`peço ajuda à IA: ${c.problema} (${c.vezes} ${c.vezes === 1 ? "vez" : "vezes"})`);
		// O que já se sabe desta causa. Uma que voltou diz tanto quanto uma que resolveu.
		const antes = this.#feitos.filter((f) => f.causa === c.causa && f.rodadas.length > 0 && /^(?:resolveu|voltou)$/.test(f.desfecho)).slice(-4)
			.map((f) => `${f.desfecho}: ${f.rodadas.map((x) => `${x.ideia} [${x.gestos.map((g) => `${g.gesto.tipo}: ${g.deu}`).join("; ")}]`).join(" → ")}`.slice(0, 500));
		const cama = ctx.memoria.guardado<Pos | null>("cama");
		let quebrou = 0;
		const fim = (desfecho: Desfecho) => {
			r.segundos = Math.round((this.#agora() - comeco) / 1000);
			this.#descanso.set(c.causa, this.#agora() + (desfecho === "resolveu" ? MINUTO : DESCANSO));
			this.#falhas = this.#falhas.filter((f) => f.causa !== c.causa);
			ctx.registrar(`socorro da IA: ${desfecho === "resolveu" ? "volto ao serviço" : desfecho}, em ${r.segundos} s e ${r.rodadas.length} ${r.rodadas.length === 1 ? "rodada" : "rodadas"}`);
			this.#conferindo = { r, ate: this.#agora() + CONFERIR };
			if (desfecho !== "resolveu") this.#fechar(desfecho);
			return desfecho;
		};
		try {
			while (r.rodadas.length < RODADAS && this.#agora() - comeco < TEMPO) {
				const agora = await ctx.corpo.estado();
				const s = await this.#perguntar(cerebro, {
					problema: this.#m.hora ? `${c.problema} (${this.#m.hora()})` : c.problema, vezes: c.vezes, situacao: await this.#m.situacao(), ...(c.destino ? { destino: c.destino } : {}), ...(cama ? { cama } : {}),
					volta: r.rodadas.length === 0 ? r.volta : await emVolta(ctx, agora), recentes: this.#m.recentes().slice(-25), mapa: resumoDoMapa(ctx, agora, PERTO_DELE), tentativas: r.rodadas, antes,
				});
				if (s.codigo) r.codigo = s.codigo;
				ctx.registrar(`IA no comando: ${s.ideia}`);
				const rodada: Relatorio["rodadas"][number] = { ideia: s.ideia, gestos: [], depois: s.depois };
				r.rodadas.push(rodada);
				const feitos = rodada.gestos as { gesto: Gesto; deu: string }[];
				let certo = true;
				for (const gesto of s.gestos) {
					let deu: string;
					try {
						deu = gesto.tipo === "quebrar" && ++quebrou > QUEBRAS ? "não: já quebrou blocos demais" : await this.#fazer(gesto);
					} catch (x) {
						// Foi ela que mandou renascer: acorda na cama, e o serviço recomeça de lá.
						if (x instanceof Morreu && gesto.tipo === "cama") {
							feitos.push({ gesto, deu: "ok" });
							fim("resolveu");
							throw x;
						}
						if (!(x instanceof Falha)) throw x;
						deu = `não: ${x.message}`;
					}
					feitos.push({ gesto, deu });
					certo = deu === "ok";
					if (!certo) break;
				}
				if (s.depois === "desisto" && certo) return fim("desistiu");
				if (s.depois === "resolvido" && certo) return fim("resolveu");
			}
			return fim("desistiu");
		} catch (x) {
			if (x instanceof SemIA) return fim("sem IA");
			if (this.#conferindo?.r !== r) {
				r.desfecho = "interrompido";
				r.segundos = Math.round((this.#agora() - comeco) / 1000);
				this.#guardar(r);
			}
			throw x;
		}
	}

	/** Os reflexos seguem valendo enquanto ela pensa. */
	async #perguntar(cerebro: Cerebro, p: PedidoDeSocorro) {
		const parar = new AbortController();
		let acabou = false;
		const resposta = cerebro.socorrer(p, parar.signal).finally(() => { acabou = true; });
		resposta.catch(() => undefined);
		try {
			while (!acabou) await this.#m.ctx.respirar(100);
		} catch (x) {
			parar.abort();
			throw x;
		}
		return await resposta;
	}

	/** "ok", ou "não" e o motivo: é o que ela lê na rodada seguinte. */
	async #fazer(g: Gesto): Promise<string> {
		const { ctx } = this.#m, { corpo } = ctx;
		const e = await corpo.estado();
		switch (g.tipo) {
			case "andar":
				await irPara(ctx, centro(g), { alcance: 1, prazo: 45 });
				return "ok";
			case "passo": {
				const alvo = { x: g.x + 0.5, y: e.y, z: g.z + 0.5 };
				if (await beirada(ctx, e, alvo)) return "não: cairia de um lugar alto";
				await corpo.olhar({ ...alvo, y: e.y + 1.6 });
				try {
					await corpo.teclas({ frente: true, ...(g.pular ? { pular: true } : {}) });
					for (const fim = Date.now() + 1_000; Date.now() < fim && Math.hypot((await corpo.estado()).x - alvo.x, (await corpo.estado()).z - alvo.z) > 0.25;) if (await ctx.respirar(50)) break;
				} finally {
					await corpo.teclas({});
				}
				const la = await corpo.estado();
				return Math.hypot(la.x - e.x, la.z - e.z) > 0.3 ? "ok" : "não: não saí do lugar";
			}
			case "quebrar": {
				if (distancia(olhos(e), centro(g)) > 5) return "não: longe demais, a mais de 4 blocos dos olhos";
				const [b, baixo, ...lados] = await corpo.blocos([g, mais(g, 0, -1, 0), mais(g, 1, 0, 0), mais(g, -1, 0, 0), mais(g, 0, 0, 1), mais(g, 0, 0, -1), mais(g, 0, 1, 0)]);
				if (!b?.carregado) return "não: não vejo esse bloco";
				if (b.ar) return "não: ali não há bloco";
				const minha = ctx.memoria.guardado<Pos | null>("cama");
				if (GUARDA.test(b.id) && !(b.id.endsWith("_bed") && minha && distancia(minha, g) < 1.5)) return `não: ${b.id} fica como está`;
				if (lados.some((x) => PERIGO.test(x.id)) || PERIGO.test(b.id)) return "não: há água ou lava encostada";
				const p = pes(e);
				if (g.x === p.x && g.z === p.z && g.y < p.y && !(baixo && baixo.altura > 0)) return "não: embaixo dele não há chão";
				if (!(await quebrar(ctx, g))) return `não: ${b.id} não quebrou`;
				if (minha && !(await corpo.blocos([minha]))[0]?.id.endsWith("_bed")) ctx.memoria.guardar("cama", null);
				return "ok";
			}
			case "por":
				if (distancia(olhos(e), centro(g)) > 5) return "não: longe demais, a mais de 4 blocos dos olhos";
				return await colocar(ctx, { x: g.x, y: g.y, z: g.z }, g.item) ? "ok" : `não: ${g.item} não ficou em ${texto(g)}`;
			case "esperar":
				for (const fim = Date.now() + g.segundos * 1000; Date.now() < fim;) await ctx.respirar(200);
				return "ok";
			case "cama":
				if (!(await this.#m.paraCama())) return "não: agora não dá para renascer na cama";
				// Quem morre recebe `Morreu` daqui.
				for (const fim = Date.now() + 5_000; Date.now() < fim;) await ctx.respirar(100);
				return "ok";
		}
	}

	#fechar(desfecho: Desfecho): void {
		const r = this.#conferindo!.r;
		this.#conferindo = undefined;
		r.desfecho = desfecho;
		if (desfecho === "voltou") {
			this.#descanso.set(r.causa, 0);
			this.#m.ctx.registrar(`o socorro da IA não bastou: ${r.causa}`);
		}
		this.#guardar(r);
	}

	#guardar(r: Relatorio): void {
		this.#feitos.push(r);
		if (!this.#m.arquivo) return;
		try {
			mkdirSync(dirname(this.#m.arquivo), { recursive: true });
			appendFileSync(this.#m.arquivo, `${JSON.stringify(r)}\n`);
		} catch (x) {
			this.#m.ctx.registrar(`não deu para guardar o relatório do socorro: ${(x as Error).message}`);
		}
	}
}

export function lerRelatorios(arquivo: string): Relatorio[] {
	let linhas: string[];
	try {
		linhas = readFileSync(arquivo, "utf8").split("\n");
	} catch {
		return [];
	}
	// Uma linha cortada por um programa que fechou no meio não perde as outras.
	return linhas.flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as Relatorio] : []; } catch { return []; } });
}

/** Os blocos em volta em camadas de letras: 15 por 15, de dois abaixo dos pés a quatro acima. */
export async function emVolta(ctx: Contexto, e: Pos): Promise<PedidoDeSocorro["volta"]> {
	const p = pes(e), n = 2 * LADO + 1;
	const camadas = await Promise.all(Array.from({ length: ABAIXO + ACIMA + 1 }, async (_, i) => {
		const y = p.y - ABAIXO + i;
		// O jogo responde por no máximo 512 blocos de cada vez.
		return { y, blocos: await ctx.corpo.blocos(Array.from({ length: n * n }, (_, k) => ({ x: p.x - LADO + (k % n), y, z: p.z - LADO + Math.floor(k / n) }))) };
	}));
	const nomeDe = (b: { id: string; estado: string }) => {
		// Só o que muda por onde o corpo passa.
		const mais = [...b.estado.matchAll(/(?:facing|half|part|type|open|level)=\w+/g)].map((m) => m[0]).filter((x) => x !== "level=0");
		return /_(?:door|bed|stairs|slab|trapdoor|gate)$|^water|^lava/.test(b.id) && mais.length > 0 ? `${b.id}[${mais.join(",")}]` : b.id;
	};
	const conta = new Map<string, number>();
	for (const c of camadas) for (const b of c.blocos) if (b.carregado && !b.ar) conta.set(nomeDe(b), (conta.get(nomeDe(b)) ?? 0) + 1);
	const letra = new Map([...conta].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, LETRAS[i] ?? "*"]));
	return {
		oeste: p.x - LADO, norte: p.z - LADO,
		legenda: Object.fromEntries([...letra].filter(([, l]) => l !== "*").map(([id, l]) => [l, id])),
		camadas: camadas.map(({ y, blocos }) => ({
			y, linhas: Array.from({ length: n }, (_, z) => Array.from({ length: n }, (_, x) => { const b = blocos[z * n + x]; return !b?.carregado ? "?" : b.ar ? "." : letra.get(nomeDe(b))!; }).join("")),
		})),
	};
}
