import { type Cerebro, type Ordem, type PedidoDeRevisao, SemIA, type Situacao as SituacaoIA } from "@golem/cerebro";
import { type Corpo, ErroDaPonte, type Estado, type Fala } from "@golem/corpo";
import {
	buscarFornada, chegarPerto, type Contexto, ContextoVivo, contar, descrever, distancia, esperarAte, executarPasso, Falha, fornadas, Interrompida, irPara, itensDoBau, meusBaus, Morreu,
	mesmaFornalha, noPlano, observar, passarTempo, primeiroPossivel, recuperarItensPresos, Reflexos, seguir, SemSaida, serve, tenho, texto,
} from "@golem/habilidades";
import { aprender, despreferir, esquecerMarcado, licoes, marcar, type Memoria, preferencias, preferir } from "@golem/memoria";
import { type Fonte, type Jogo, Planejador, type Pedido, type Politica, SemPlano, type Situacao } from "@golem/planejador";
import type { Aviso, Central, Retrato } from "./central.ts";
import { type Andamento, type Dono, Fila, type Trabalho, type Via } from "./fila.ts";
import { dizerOnde, lugaresParaIA } from "./lugares.ts";
import { faltaParaMeta, necessidades } from "./necessidades.ts";
import { nomeEmPortugues } from "./nomes.ts";
import { lerOrdem, type Modo } from "./ordens.ts";
import { metas, porMeta, projeto, Revisor } from "./revisor.ts";
import { type Avanco, descreverTarefa, fazerTarefa } from "./tarefas.ts";

const POLITICA: Politica = { reserva: new Map([["stone_pickaxe", 1], ["torch", 8]]) };
/** Pedra e terra existem em todo lugar; não vale a pena registrar cada uma. */
const COMUM = new Set(["cobblestone", "dirt"]);
const MAX_FALHAS = 6;
/** Depois de ter ferramentas, comida e base; antes de encher o estoque e passear. */
const NOTA_PROJETO = 40;
/** Quanto trazer por viagem de materiais que sempre voltam a faltar. */
const lote = (item: string) => (item.endsWith("_log") ? 6 : item === "coal" ? 8 : item === "cobblestone" ? 16 : 1);

/** O chat do jogo corta em 256 caracteres. */
const LINHA = 240;
const AJUDA = "Tente: vem, me segue, para, continua, status, fila, cancela, pega 6 ferros, me traz 3 tochas, onde tem ferro?, vai pra base.";
const DEMOROU: Readonly<Record<SemIA["motivo"], string>> = {
	desligada: "minha IA está desligada", "sem-acesso": "minha IA está sem acesso", teto: "minha IA chegou ao limite de gasto",
	prazo: "a IA demorou demais", "fora-do-ar": "a IA está fora do ar", recusada: "a IA não quis responder isso", "resposta-invalida": "não entendi a resposta da IA",
};

/** Ordens que mandam no corpo ou no modo. Só a última dita vale, mesmo que a IA termine de ler outra depois. */
const COMANDO: Partial<Record<Ordem["tipo"], "corpo" | "modo">> = { para: "corpo", vem: "corpo", segue: "corpo", continua: "corpo", modo: "modo" };
/** Quantas vezes ele pode morrer, ou esbarrar no mesmo erro, antes de desistir de um pedido. */
const MAX_TROPECOS = 4;

/** Não diz nada sobre a tarefa: foi interrompida, ou o jogo está fora do ar. */
const passageiro = (e: unknown) => e instanceof Interrompida || (e instanceof ErroDaPonte && e.codigo === "inacessivel");
const motivoDe = (e: unknown) => (e instanceof Morreu ? "morri no caminho" : (e as Error).message);

export interface OpcoesGerente {
	corpo: Corpo;
	memoria: Memoria;
	jogo: Jogo;
	donos: readonly Dono[];
	modo?: Modo;
	registrar?: (texto: string) => void;
	/** Sem ele, só valem as frases que o código entende. */
	cerebro?: Cerebro;
	nome?: string;
	/** Entre uma revisão da IA e outra, em ms. */
	intervaloRevisao?: number;
}

/**
 * Decide o que fazer agora: ordem dos donos primeiro, depois a vida própria. A IA só traduz frases
 * livres e dá opinião nas revisões; as duas coisas correm ao lado, e ele nunca para para esperar.
 */
export class Gerente implements Central {
	readonly ctx: ContextoVivo;
	readonly fila: Fila;
	readonly donos: readonly Dono[];
	readonly #nome: string;
	readonly #cerebro: Cerebro | undefined;
	readonly #revisor: Revisor | undefined;
	readonly #ouvintes = new Set<(a: Aviso) => void>();
	readonly #recentes: string[] = [];
	/** Frases que a IA ainda está lendo. */
	readonly #pensando = new Map<AbortController, Dono>();
	/** Conta as frases pela ordem em que chegaram. */
	#frases = 0;
	/** A frase mais nova que mandou no corpo, no modo ou cancelou os pedidos de alguém. */
	readonly #ultima = new Map<string, number>();
	/** O pedido em execução. Nem sempre é o primeiro da fila: esse pode estar esperando a fornalha. */
	#fazendo: number | undefined;
	#morto = false;
	readonly #planejador: Planejador;
	#modo: Modo;
	#pausado: boolean;
	#encerrar = false;
	#chamados: Dono[] = [];
	#seguindo: Dono | undefined;
	#atividade = "começando";
	#adiar = new Map<string, number>();
	readonly #repondo = new Set<string>();
	#preso = { x: 0, y: 0, z: 0, falhas: 0 };
	#ultimoKill = 0;
	#mortes = 0;
	#visto: Estado | undefined;
	#vistoEm = 0;
	#relogio = Date.now();
	/** Parado diante da fornalha, sem mais nada a fazer. Um pedido novo o tira dali. */
	#plantado = false;

	constructor(o: OpcoesGerente) {
		const registrar = (t: string) => {
			o.registrar?.(t);
			if (this.#recentes.push(t) > 30) this.#recentes.shift();
			this.#avisar("diario", t);
		};
		this.ctx = new ContextoVivo({ corpo: o.corpo, memoria: o.memoria, jogo: o.jogo, registrar });
		this.ctx.usarReflexo(new Reflexos(this.ctx).agir);
		this.fila = new Fila(o.memoria);
		this.donos = o.donos;
		this.#nome = o.nome ?? "Golem";
		this.#cerebro = o.cerebro;
		this.#revisor = o.cerebro && new Revisor({ cerebro: o.cerebro, memoria: o.memoria, registrar, ...(o.intervaloRevisao ? { intervalo: o.intervaloRevisao } : {}) });
		this.#planejador = new Planejador(o.jogo);
		this.#modo = o.modo ?? o.memoria.guardado<Modo>("modo") ?? "autonomo";
		this.#pausado = o.memoria.guardado<boolean>("pausado") ?? false;
		o.memoria.guardar("modo", this.#modo);
	}

	get modo(): Modo { return this.#modo; }
	get pausado(): boolean { return this.#pausado; }
	get atividade(): string { return this.#atividade; }
	get mortes(): number { return this.#mortes; }

	encerrar(): void {
		this.#encerrar = true;
		this.#esquecerFrases();
		this.#revisor?.desistir();
		this.ctx.interromper("encerrando");
	}

	async rodar(): Promise<void> {
		await this.ctx.corpo.ouvir();
		const escuta = this.#escutar();
		try {
			await recuperarItensPresos(this.ctx).catch((e) => this.ctx.registrar(`não consegui conferir o cursor: ${(e as Error).message}`));
			while (!this.#encerrar) await this.#ciclo();
		} finally {
			this.#encerrar = true;
			await escuta;
			await this.ctx.corpo.parar().catch(() => undefined);
		}
	}

	/** Corre ao lado da tarefa: é o que faz `para` valer na hora e a memória crescer pelo caminho. */
	async #escutar(): Promise<void> {
		let observando: Promise<void> | undefined;
		while (!this.#encerrar) {
			try {
				for (const f of await this.ctx.corpo.ouvir()) {
					const dono = this.#quem(f);
					if (dono) this.#atenderNoChat(dono, f.texto);
				}
				this.#revisor?.talvez((motivo) => this.#paraRevisar(motivo), () => this.#livre());
			} catch (e) {
				this.ctx.registrar(`escuta: ${(e as Error).message}`);
			}
			// Olhar o mapa em volta demora, e um `para` não pode esperar por isso.
			observando ??= this.#observarSeAndou()
				.catch((e) => this.ctx.registrar(`observação: ${(e as Error).message}`))
				.then(() => new Promise<void>((ok) => setTimeout(ok, 400)))
				.finally(() => { observando = undefined; });
			await new Promise((ok) => setTimeout(ok, 150));
		}
		await observando;
	}

	async #observarSeAndou(): Promise<void> {
		const e = await this.ctx.corpo.estado();
		const agora = Date.now();
		passarTempo(this.ctx, e, agora - this.#relogio);
		this.#relogio = agora;
		if (this.#visto?.dimensao === e.dimensao && (noPlano(this.#visto, e) < 24 || Date.now() - this.#vistoEm < 5000)) return;
		this.#visto = e;
		this.#vistoEm = Date.now();
		await observar(this.ctx, 5);
	}

	/** O `/golem` traz o UUID conferido pelo servidor; no chat só há o nome. */
	#quem(f: Fala): Dono | undefined {
		if (f.sistema) return undefined;
		return this.donos.find((d) => (f.uuid ? d.uuid.toLowerCase() === f.uuid.toLowerCase() : d.nome === f.de));
	}

	/** Não espera: a IA pode demorar, e `para` precisa ser ouvido enquanto isso. */
	#atenderNoChat(dono: Dono, frase: string): void {
		void this.#atender(dono, frase, "chat")
			.then((r) => (r ? this.#dizer(dono, r, "chat") : undefined))
			.catch((e) => this.ctx.registrar(`resposta: ${(e as Error).message}`));
	}

	/** Pelo terminal ou pelo painel. */
	pedir(dono: Dono, frase: string): Promise<string> {
		return this.#atender(dono, frase, "terminal");
	}

	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => void this.#ouvintes.delete(ouvinte);
	}

	#avisar(tipo: Aviso["tipo"], texto: string): void {
		for (const o of this.#ouvintes) o({ quando: Date.now(), tipo, texto });
	}

	/** O terminal vê tudo; no chat só sai o que foi pedido no chat. */
	async #dizer(dono: Dono, texto: string, via: Via): Promise<void> {
		const frase = `${dono.nome}, ${texto}`;
		this.#avisar("fala", frase);
		if (via === "terminal") return;
		for (let resto = frase, i = 0; resto && i < 4; i++) {
			const corte = resto.length <= LINHA ? resto.length : Math.max(resto.lastIndexOf(" ", LINHA), LINHA / 2);
			// Uma linha que começasse com "/" seria um comando do jogo.
			await this.ctx.corpo.falar((i > 0 ? "… " : "") + resto.slice(0, corte));
			resto = resto.slice(corte).trimStart();
		}
	}

	async retrato(): Promise<Retrato> {
		const e = await this.ctx.corpo.estado().catch(() => undefined);
		const itens = e ? await this.ctx.corpo.inventario().catch(() => []) : [];
		return {
			nome: this.#nome, modo: this.#modo, pausado: this.#pausado, atividade: this.#atividade, mortes: this.#mortes,
			...(e ? { corpo: { vida: e.vida, fome: e.fome, dimensao: e.dimensao, x: e.x, y: e.y, z: e.z } } : {}),
			inventario: Object.fromEntries(contar(itens)),
			fila: this.fila.itens.map((t) => ({ id: t.id, autor: t.autor.nome, texto: t.texto, atual: t.id === this.#emMaos()?.id })),
			metas: Object.fromEntries(Object.entries(metas(this.ctx.memoria)).map(([i, m]) => [i, m.quantidade])),
			...(this.#cerebro ? { gasto: this.#cerebro.gasto() } : {}),
			donos: this.donos.map((d) => d.nome),
		};
	}

	/** O pedido em execução ou, entre um e outro, o próximo. */
	#emMaos(): Trabalho | undefined {
		return this.fila.itens.find((t) => t.id === this.#fazendo) ?? this.fila.atual;
	}

	async #atender(dono: Dono, frase: string, via: Via): Promise<string> {
		const chegada = ++this.#frases;
		const quando = Date.now();
		const mudouDeIdeia = (sobre: string) => (this.#ultima.get(sobre) ?? 0) > chegada;
		const cancelou = () => mudouDeIdeia(`cancela ${dono.uuid}`);
		let ordens = lerOrdem(frase, this.ctx.jogo);
		this.ctx.registrar(`${dono.nome} pediu: ${frase}${ordens ? ` → ${ordens.map((o) => o.tipo).join(", ")}` : ""}`);
		let daIA = false;
		if (!ordens) {
			if (!this.#cerebro) return `ainda não entendo isso. ${AJUDA}`;
			const parar = new AbortController();
			this.#pensando.set(parar, dono);
			try {
				ordens = await this.#cerebro.entender({ de: dono.nome, frase, situacao: await this.#paraIA() }, parar.signal);
			} catch (e) {
				if (parar.signal.aborted) return cancelou() ? `deixei de lado: ${frase}.` : "";
				if (!(e instanceof SemIA)) throw e;
				this.ctx.registrar(`sem IA (${e.motivo}): ${e.message}`);
				return `não entendi, e ${DEMOROU[e.motivo]}. ${AJUDA}`;
			} finally {
				this.#pensando.delete(parar);
			}
			if (parar.signal.aborted) return cancelou() ? `deixei de lado: ${frase}.` : "";
			daIA = true;
			this.ctx.registrar(`a IA entendeu: ${ordens.map((o) => (o.tipo === "trabalho" ? descreverTarefa(o.tarefa) : o.tipo)).join("; ")}`);
		}
		const respostas: string[] = [];
		let trabalhou = false;
		for (const lida of ordens) {
			let o = lida;
			// O que vale na hora sairia antes do trabalho pedido na mesma frase.
			if (trabalhou && o.tipo === "vem") o = { tipo: "trabalho", tarefa: { tipo: "vir" } };
			else if (trabalhou && ["para", "continua", "segue", "marcar", "cancela"].includes(o.tipo)) {
				respostas.push(`"${o.tipo}" você me pede quando eu terminar.`);
				continue;
			}
			// Enquanto a IA lia ou ele cumpria o começo da frase, alguém pode ter dito outra coisa.
			const manda = COMANDO[o.tipo];
			if (manda && mudouDeIdeia(manda)) {
				respostas.push(`"${o.tipo}" ficou para trás: recebi outra ordem depois.`);
				continue;
			}
			if (manda) this.#ultima.set(manda, chegada);
			if (o.tipo === "cancela" && o.id === undefined) this.#ultima.set(`cancela ${dono.uuid}`, chegada);
			if (o.tipo === "trabalho" && cancelou()) {
				respostas.push(`deixei de lado: ${descreverTarefa(o.tarefa)}.`);
				continue;
			}
			trabalhou ||= o.tipo === "trabalho";
			const descrita = daIA || ordens.length > 1;
			const r = await this.#cumprir(dono, o, o.tipo === "trabalho" && descrita ? descreverTarefa(o.tarefa) : frase, via, quando);
			if (r) respostas.push(r);
		}
		return respostas.join(" ") || "certo.";
	}

	#esquecerFrases(de?: Dono): void {
		for (const [c, dono] of this.#pensando) if (!de || dono.uuid === de.uuid) c.abort();
	}

	async #cumprir(dono: Dono, ordem: Ordem, nome: string, via: Via, quando: number): Promise<string> {
		const { memoria, corpo, jogo } = this.ctx;
		switch (ordem.tipo) {
			case "para": {
				this.#chamados = [];
				this.#seguindo = undefined;
				this.#pausar(true);
				await corpo.parar();
				const { autor: outro, via: por } = this.#emMaos() ?? {};
				if (outro && outro.uuid !== dono.uuid) {
					if (via === "terminal") void this.#dizer(outro, `${dono.nome} me mandou parar. Seu pedido ficou guardado.`, por!).catch(() => undefined);
					else return `parei. ${outro.nome}, seu pedido ficou guardado.`;
				}
				return "parei.";
			}
			case "continua":
				this.#pausar(false);
				return "continuando.";
			case "vem":
				if (!this.#chamados.some((d) => d.uuid === dono.uuid)) this.#chamados.push(dono);
				this.#seguindo = undefined;
				if (this.#chamados.length > 1) return `já vou, depois de atender ${this.#chamados[0]!.nome}.`;
				this.ctx.interromper("chamado");
				return "indo.";
			case "segue":
				this.#seguindo = dono;
				this.ctx.interromper("seguir");
				return "vou com você. Diga \"para\" quando quiser que eu fique.";
			case "status": {
				const e = await corpo.estado();
				return `${this.#pausado ? "parado" : this.#atividade}. Vida ${Math.ceil(e.vida)}, fome ${e.fome}, em ${texto(e)}, modo ${this.#modo === "autonomo" ? "autônomo" : "ajudante"}.`;
			}
			case "fila":
				return this.fila.itens.length === 0 ? "a fila está vazia." : this.fila.itens.map((t) => `#${t.id} ${t.texto} (${t.autor.nome})`).join("; ");
			case "cancela": {
				if (ordem.id === undefined) this.#esquecerFrases(dono);
				const atual = this.#fazendo;
				const saiu = this.fila.cancelar(dono, this.donos[0], ordem.id);
				if (saiu.some((t) => t.id === atual)) this.ctx.interromper("cancelado");
				return saiu.length === 0 ? "não achei um pedido seu para cancelar." : `cancelei ${saiu.map((t) => `#${t.id}`).join(", ")}.`;
			}
			case "modo":
				this.#modo = ordem.modo;
				memoria.guardar("modo", this.#modo);
				if (ordem.modo === "ajudante") this.#revisor?.desistir();
				if (this.#fazendo === undefined) this.ctx.interromper("mudou de modo");
				return ordem.modo === "ajudante" ? "modo ajudante: fico por perto esperando pedidos." : "modo autônomo: sem pedidos, cuido da minha vida.";
			case "trabalho": {
				const ocupado = this.fila.itens.find((t) => t.id === this.#fazendo);
				const novo = this.fila.entrar(dono, nome, ordem.tarefa, via, quando, this.#fazendo);
				const lugar = this.fila.itens.indexOf(novo);
				const seguia = this.#seguindo;
				this.#seguindo = undefined;
				if (!ocupado || this.#plantado || seguia) this.ctx.interromper("pedido novo");
				if (this.#pausado) return `anotei: ${nome}. Estou parado; diga "continua" para eu começar.`;
				return lugar === 0 ? `anotei: ${nome}. Começando.` : `anotei: ${nome}. É o ${lugar + 1}º da fila; agora estou no pedido de ${(ocupado ?? this.fila.atual!).autor.nome}.`;
			}
			case "manter": {
				if (!jogo.conhece(ordem.item)) return `não conheço ${ordem.item}.`;
				porMeta(memoria, ordem.item, ordem.quantidade, "dono");
				return ordem.quantidade > 0 ? `vou manter ${ordem.quantidade} ${nomeEmPortugues(ordem.item, ordem.quantidade)}.` : `não vou mais manter ${nomeEmPortugues(ordem.item)}.`;
			}
			case "onde":
				return dizerOnde(this.ctx, ordem.procurar, await corpo.estado());
			case "marcar": {
				// "Aqui" é onde está quem falou, se der para ver; senão, onde ele mesmo está.
				const e = await corpo.estado();
				const autor = (await corpo.entidades(96, ["player"])).find((p) => p.uuid === dono.uuid);
				const onde = autor ?? e;
				marcar(memoria, ordem.nome, { dimensao: e.dimensao, x: onde.x, y: onde.y, z: onde.z }, dono.nome);
				return `marquei "${ordem.nome}" em ${texto(onde)}${autor ? "" : ", onde eu estou"}.`;
			}
			case "esquecer":
				return esquecerMarcado(memoria, ordem.nome) + despreferir(memoria, ordem.nome) > 0 ? `esqueci "${ordem.nome}".` : `não lembro de nada chamado "${ordem.nome}".`;
			case "preferir":
				preferir(memoria, ordem.texto, dono.nome);
				return "vou lembrar disso.";
			case "responder":
				return ordem.texto;
		}
	}

	/** Sem pedidos e no modo autônomo: a única hora em que a IA pode opinar sobre a vida dele. */
	#livre(): boolean {
		return !this.#encerrar && !this.#pausado && this.#modo === "autonomo" && this.fila.itens.length === 0;
	}

	async #paraIA(): Promise<SituacaoIA> {
		const { ctx } = this;
		const e = await ctx.corpo.estado();
		return {
			modo: this.#modo, atividade: this.#pausado ? "parado" : this.#atividade, vida: Math.ceil(e.vida), fome: e.fome, dimensao: e.dimensao,
			posicao: { x: Math.floor(e.x), y: Math.floor(e.y), z: Math.floor(e.z) },
			inventario: Object.fromEntries(await tenho(ctx)),
			fila: this.fila.itens.map((t) => ({ id: t.id, autor: t.autor.nome, texto: t.texto })),
			lugares: lugaresParaIA(ctx, e), preferencias: preferencias(ctx.memoria),
		};
	}

	async #paraRevisar(motivo: PedidoDeRevisao["motivo"]): Promise<PedidoDeRevisao> {
		const { ctx } = this;
		return {
			motivo, situacao: await this.#paraIA(),
			necessidades: (await necessidades(ctx, await ctx.corpo.estado())).map((n) => ({ nome: n.nome, nota: Math.round(n.nota) })),
			metas: Object.fromEntries(Object.entries(metas(ctx.memoria)).map(([i, m]) => [i, m.quantidade])),
			recentes: this.#recentes.slice(-20), licoes: licoes(ctx.memoria),
		};
	}

	#pausar(sim: boolean): void {
		this.#pausado = sim;
		this.ctx.memoria.guardar("pausado", sim);
		if (sim) this.ctx.interromper("parado");
	}

	async #ciclo(): Promise<void> {
		const { ctx } = this;
		ctx.liberar();
		if (this.#encerrar) return;
		if (this.#morto) return this.#voltarAVida();
		try {
			if (this.#chamados[0]) return await this.#irAteDono(this.#chamados[0]);
			if (this.#seguindo) return await this.#acompanhar(this.#seguindo);
			if (this.#pausado) {
				this.#atividade = "parado";
				await ctx.respirar(400);
				return;
			}
			const pronta = fornadas(ctx).find((f) => f.faltaMs <= 0 && (this.#adiar.get(`fornada ${texto(f.onde)}`) ?? 0) < Date.now());
			if (pronta) return await this.#buscar(pronta);
			// Pedido parado na fornalha dá a vez ao próximo.
			for (const t of [...this.fila.itens]) {
				// Pode ter sido cancelado enquanto ele olhava o anterior.
				if (this.fila.itens.includes(t) && await this.#trabalhar(t) !== "esperando") return;
			}
			if (await this.#manter()) return;
			if (this.#modo === "ajudante") {
				const [fogo] = fornadas(ctx);
				if (fogo) return await this.#buscar(fogo);
				this.#atividade = "esperando um pedido";
				await ctx.respirar(400);
				return;
			}
			await this.#viver();
		} catch (e) {
			await this.#tratar(e);
		}
	}

	async #tratar(e: unknown): Promise<void> {
		const { corpo, registrar } = this.ctx;
		if (e instanceof Morreu) return this.#renascer();
		// Fechar a janela devolve ao inventário o que estava na mão ou na grade.
		await corpo.parar().catch(() => undefined);
		await corpo.pararDeQuebrar().catch(() => undefined);
		await corpo.fechar().catch(() => undefined);
		if (e instanceof Interrompida) return this.ctx.liberar();
		registrar(`problema: ${(e as Error).message}`);
		// Erro da ponte costuma ser passageiro, como a troca de tela depois de uma morte.
		await new Promise((ok) => setTimeout(ok, 1000));
	}

	async #renascer(): Promise<void> {
		const { corpo, memoria, registrar } = this.ctx;
		this.#mortes++;
		this.#morto = true;
		const e = (await corpo.estado().catch(() => undefined)) ?? this.#visto;
		if (!e) return;
		const culpados = await corpo.entidades(12, ["hostile"]).catch(() => []);
		registrar(`morri em ${texto(e)}, perto de: ${culpados.map((c) => c.tipo).join(", ") || "ninguém"}`);
		const onde = { dimensao: e.dimensao, x: e.x, y: e.y, z: e.z, dados: { perto: culpados.map((c) => c.tipo) } };
		memoria.lembrar({ ...onde, tipo: "acontecimento", chave: "morte", celula: `${Date.now()}` });
		memoria.lembrar({ ...onde, tipo: "perigo", chave: "morte" });
		aprender(memoria, `morte:${culpados[0]?.tipo ?? "outra"}`, culpados[0] ? `${culpados[0].tipo} já me matou mais de uma vez` : "já morri mais de uma vez sem inimigo por perto: queda, fogo ou falta de ar");
		this.#revisor?.adiantar("morte");
	}

	/** Uma tentativa por ciclo, pelo tempo que precisar: a ponte pode falhar enquanto o jogo troca de tela. */
	async #voltarAVida(): Promise<void> {
		const { corpo } = this.ctx;
		this.#atividade = "renascendo";
		await new Promise((ok) => setTimeout(ok, 1000));
		await corpo.renascer().catch(() => undefined);
		const e = await corpo.estado().catch(() => undefined);
		if (e && e.vida > 0) this.#morto = false;
	}

	async #irAteDono(dono: Dono): Promise<void> {
		this.#atividade = `indo até ${dono.nome}`;
		try {
			await chegarPerto(this.ctx, dono, 3);
		} catch (e) {
			if (passageiro(e)) throw e;
			// Morrer de novo no mesmo caminho não ajuda ninguém: quem chamou decide se insiste.
			this.#chamados = this.#chamados.filter((d) => d.uuid !== dono.uuid);
			await this.#dizer(dono, `não consegui chegar até você: ${motivoDe(e)}.`, "chat");
			if (!(e instanceof Falha)) throw e;
		}
		this.#chamados = this.#chamados.filter((d) => d.uuid !== dono.uuid);
		// Quem chama quer o Golem ali; os trabalhos continuam depois de um instante.
		await this.ctx.respirar(3000);
	}

	async #acompanhar(dono: Dono): Promise<void> {
		this.#atividade = `seguindo ${dono.nome}`;
		try {
			await seguir(this.ctx, dono);
		} catch (e) {
			if (passageiro(e)) throw e;
			this.#seguindo = undefined;
			await this.#dizer(dono, `parei de seguir: ${motivoDe(e)}.`, "chat");
			if (!(e instanceof Falha)) throw e;
		}
		this.#seguindo = undefined;
	}

	/** Metas de estoque que um dono pediu. Valem nos dois modos. */
	async #manter(): Promise<boolean> {
		const tem = await tenho(this.ctx);
		for (const [item, m] of Object.entries(metas(this.ctx.memoria))) {
			const nome = `manter ${m.quantidade} ${item}`;
			if (m.de !== "dono" || !(this.#repondo.has(item) ? (tem.get(item) ?? 0) < m.quantidade : faltaParaMeta(tem.get(item) ?? 0, m.quantidade)) || (this.#adiar.get(nome) ?? 0) > Date.now()) {
				this.#repondo.delete(item);
				continue;
			}
			// Começou a repor: vai até o fim, e não só até sair da faixa de alerta.
			this.#repondo.add(item);
			try {
				if (await this.#avancar({ tipo: "ter", item, quantidade: m.quantidade }, nome) === "andou") return true;
			} catch (e) {
				if (passageiro(e)) throw e;
				this.#adiar.set(nome, Date.now() + 120_000);
				if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
				await this.#registrarFalha(e);
				return true;
			}
		}
		return false;
	}

	async #buscar(f: ReturnType<typeof fornadas>[number]): Promise<void> {
		this.#atividade = `buscando ${f.item} na fornalha`;
		this.#plantado = f.faltaMs > 0;
		try {
			await buscarFornada(this.ctx, f);
		} catch (e) {
			if (passageiro(e)) throw e;
			this.#adiar.set(`fornada ${texto(f.onde)}`, Date.now() + 60_000);
			if (!(e instanceof Falha)) throw e;
			await this.#registrarFalha(e);
		} finally {
			this.#plantado = false;
		}
	}

	async #trabalhar(t: Trabalho): Promise<Avanco> {
		const { ctx } = this;
		const nome = `${t.texto} (${t.autor.nome})`;
		this.#atividade = nome;
		this.#fazendo = t.id;
		try {
			const r = await fazerTarefa(ctx, t, t.autor, { avancar: (p) => this.#avancar(p, nome), salvar: () => this.fila.salvar() });
			if (r === "esperando") return r;
			if (r === "pronto") {
				this.fila.sair(t.id);
				await this.#dizer(t.autor, `pronto: ${t.texto}.`, t.via);
			} else if (t.falhas > 0 || t.erros) {
				t.falhas = 0;
				delete t.erros;
				this.fila.salvar();
			}
			this.#preso.falhas = 0;
			return r;
		} catch (e) {
			if (passageiro(e)) throw e;
			if (!(e instanceof Falha || e instanceof SemPlano)) {
				if (e instanceof Morreu) t.mortes = (t.mortes ?? 0) + 1;
				else t.erros = (t.erros ?? 0) + 1;
				this.fila.salvar();
				if (Math.max(t.mortes ?? 0, t.erros ?? 0) >= MAX_TROPECOS) {
					this.fila.sair(t.id);
					const motivo = e instanceof Morreu ? `já morri ${t.mortes} vezes tentando` : (e as Error).message;
					await this.#dizer(t.autor, `desisti: ${t.texto}. Motivo: ${motivo}.`, t.via).catch(() => undefined);
				}
				throw e;
			}
			t.falhas++;
			this.fila.salvar();
			await this.#registrarFalha(e);
			// Só o que se consegue tentando de novo merece insistência.
			if (e instanceof SemPlano || t.falhas >= (t.tarefa.tipo === "obter" ? MAX_FALHAS : 2)) {
				this.fila.sair(t.id);
				await this.#dizer(t.autor, `não consegui: ${t.texto}. Motivo: ${e.message}.`, t.via);
			}
			return "andou";
		} finally {
			this.#fazendo = undefined;
		}
	}

	/** O próximo pedaço do projeto que a IA propôs. Passo que não dá certo é pulado. */
	async #tocarProjeto(): Promise<void> {
		const { memoria, registrar } = this.ctx;
		const p = projeto(memoria)!;
		const passo: Andamento = p.passos[0]!;
		const salvar = () => memoria.guardar("projeto", p.passos.length > 0 ? p : null);
		const pular = () => {
			p.passos.shift();
			salvar();
			if (p.passos.length > 0) return;
			registrar(`projeto terminado: ${p.nome}`);
			this.#revisor?.adiantar("terminou");
		};
		try {
			const r = await fazerTarefa(this.ctx, passo, undefined, { avancar: (x) => this.#avancar(x, `projeto ${p.nome}`), salvar });
			if (r === "esperando") return this.#buscar(fornadas(this.ctx)[0]!);
			if (r === "pronto") pular();
		} catch (e) {
			if (e instanceof SemPlano || (!passageiro(e) && ++passo.falhas >= 3)) {
				registrar(`projeto ${p.nome}: pulei "${descreverTarefa(passo.tarefa)}"`);
				pular();
			} else salvar();
			throw e;
		}
	}

	async #viver(): Promise<void> {
		const { ctx } = this;
		const agora = Date.now();
		const lista = await necessidades(ctx, await ctx.corpo.estado());
		const meu = projeto(ctx.memoria);
		if (meu) lista.splice(lista.findIndex((n) => n.nota < NOTA_PROJETO), 0, { nome: `projeto ${meu.nome}`, nota: NOTA_PROJETO, fazer: { acao: () => this.#tocarProjeto() } });
		const livres = lista.filter((x) => (this.#adiar.get(x.nome) ?? 0) < agora);
		for (const n of livres.length > 0 ? livres : lista.slice(0, 1)) {
			const [fogo] = fornadas(ctx);
			// Passear não vale a pena com algo no fogo: longe dali a fornalha para.
			if (fogo && n.nome === "curiosidade") return this.#buscar(fogo);
			this.#atividade = n.nome;
			try {
				if ("pedido" in n.fazer) {
					if (await this.#avancar(n.fazer.pedido, n.nome) === "esperando") continue;
				} else {
					ctx.registrar(`vontade: ${n.nome}`);
					await n.fazer.acao(ctx);
				}
				this.#preso.falhas = 0;
			} catch (e) {
				if (passageiro(e)) throw e;
				// Muda de assunto por um tempo em vez de insistir no que não está dando certo.
				this.#adiar.set(n.nome, Date.now() + 45_000);
				if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
				await this.#registrarFalha(e);
			}
			return;
		}
		const [fogo] = fornadas(ctx);
		if (fogo) await this.#buscar(fogo);
	}

	/** Executa o próximo passo possível do pedido, contando com o que já está no fogo. */
	async #avancar(pedido: Pedido, nome: string): Promise<Avanco> {
		const s = await this.situacao();
		const tem = s.inventario;
		if (pedido.tipo === "ter" && (tem.get(pedido.item) ?? 0) >= pedido.quantidade) return "pronto";
		const fogo = fornadas(this.ctx);
		const contando = new Map(tem);
		for (const f of fogo) contando.set(f.item, (contando.get(f.item) ?? 0) + f.quantidade);
		const passos = this.#planejador.planejar(pedido, { ...s, inventario: contando }, POLITICA);
		const passo = fogo.length > 0 ? primeiroPossivel(passos, tem) : passos[0];
		if (!passo) return fogo.length > 0 ? "esperando" : "pronto";
		this.#atividade = `${nome}: ${descrever(passo)}`;
		this.ctx.registrar(`${nome}: ${descrever(passo)}${passos.length > 1 ? ` (mais ${passos.length - 1} passos)` : ""}`);
		// Só um passo por vez: o mundo muda, e planejar de novo custa cerca de 1 ms.
		// O que o dono pediu vem na quantidade exata.
		const viagem = passo.tipo === "coletar" && passo.item !== pedido.item ? { ...passo, quantidade: Math.max(passo.quantidade, lote(passo.item)) } : passo;
		await executarPasso(this.ctx, viagem);
		return "andou";
	}

	async situacao(): Promise<Situacao> {
		const { ctx } = this;
		const e = await ctx.corpo.estado();
		const perto = (tipo: string) => ctx.memoria.todos("estacao", e.dimensao).some((l) => l.chave === tipo && distancia(l, e) < 20 && !fornadas(ctx).some((f) => mesmaFornalha(f.onde, l)));
		return {
			inventario: await tenho(ctx),
			estacoes: { mesa: perto("crafting_table"), fornalha: perto("furnace") },
			baus: meusBaus(ctx, e.dimensao).map((l) => ({ id: `${l.x},${l.y},${l.z}`, itens: itensDoBau(l), custo: 4 + distancia(l, e) / 3 })),
			distancia: (f: Fonte) => {
				if (COMUM.has(f.item)) return 5;
				const [l] = ctx.memoria.buscar({ tipo: f.tipo === "mob" ? "mob" : "recurso", chaves: f.de, perto: e, limite: 1, aceitar: (x) => serve(ctx, x) });
				return l && (noPlano(l, e) / 4 + Math.abs(l.y - e.y) / 1.2) / Math.max(0.2, l.confianca);
			},
		};
	}

	/** Conta as falhas no mesmo lugar e, se for o caso, aplica as saídas em ordem: subir e, por último, `/kill`. */
	async #registrarFalha(erro: Error): Promise<void> {
		const { ctx } = this;
		ctx.registrar(`falhou: ${erro.message}`);
		// O mesmo problema em outro lugar é a mesma lição.
		const licao = erro.message.replace(/\s*\(-?\d+ -?\d+ -?\d+\)/g, "").replace(/\d+/g, "N");
		aprender(ctx.memoria, licao, licao);
		await ctx.corpo.fechar();
		// "Ainda é de dia" ou "não sei onde fica" não dizem nada sobre o lugar.
		if (!(erro instanceof SemSaida)) return;
		await observar(ctx, 4);
		const e = await ctx.corpo.estado();
		if (distancia(e, this.#preso) > 6) this.#preso = { x: e.x, y: e.y, z: e.z, falhas: 0 };
		this.#preso.falhas++;
		if (this.#preso.falhas < 2) return;
		this.#revisor?.adiantar("falhou");
		ctx.registrar("parece que estou preso; tentando subir");
		ctx.memoria.lembrar({ tipo: "caminho", chave: "preso", dimensao: e.dimensao, x: e.x, y: e.y, z: e.z });
		await irPara(ctx, { x: e.x + 6, y: e.y + 12, z: e.z + 6 }, { alcance: 6, prazo: 60 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		// Se saiu do lugar, não estava preso: o motivo da falha era outro.
		if (distancia(await ctx.corpo.estado(), e) > 4) this.#preso.falhas = 0;
		else if (this.#preso.falhas >= 4 && Date.now() - this.#ultimoKill > 300_000) {
			this.#ultimoKill = Date.now();
			this.#preso.falhas = 0;
			ctx.registrar("sem outra saída: /kill");
			await ctx.corpo.falar("/kill");
			await esperarAte(ctx, 3000, async () => false);
		}
	}
}

export type { Contexto };
