import type { Corpo, Estado } from "@golem/corpo";
import {
	buscarFornada, type Contexto, ContextoVivo, descrever, distancia, esperarAte, executarPasso, Falha, fornadas, Interrompida, itensDoBau, irPara, meusBaus, Morreu,
	mesmaFornalha, noPlano, observar, passarTempo, primeiroPossivel, Reflexos, serve, tenho, texto,
} from "@golem/habilidades";
import type { Memoria } from "@golem/memoria";
import { type Fonte, type Jogo, Planejador, type Pedido, type Politica, SemPlano, type Situacao } from "@golem/planejador";
import { type Dono, Fila, type Trabalho } from "./fila.ts";
import { necessidades } from "./necessidades.ts";
import { lerOrdem, type Modo } from "./ordens.ts";

const POLITICA: Politica = { reserva: new Map([["stone_pickaxe", 1], ["torch", 8]]) };
/** Pedra e terra existem em todo lugar; não vale a pena registrar cada uma. */
const COMUM = new Set(["cobblestone", "dirt"]);
const MAX_FALHAS = 6;
/** Quanto trazer por viagem de materiais que sempre voltam a faltar. */
const lote = (item: string) => (item.endsWith("_log") ? 6 : item === "coal" ? 8 : item === "cobblestone" ? 16 : 1);

/** `esperando`: só falta o que ainda está na fornalha. */
type Avanco = "pronto" | "andou" | "esperando";

export interface OpcoesGerente {
	corpo: Corpo;
	memoria: Memoria;
	jogo: Jogo;
	donos: readonly Dono[];
	modo?: Modo;
	registrar?: (texto: string) => void;
}

/** Decide o que fazer agora: ordem dos donos primeiro, depois a vida própria. Tudo em código. */
export class Gerente {
	readonly ctx: ContextoVivo;
	readonly fila: Fila;
	readonly #donos: readonly Dono[];
	readonly #planejador: Planejador;
	#modo: Modo;
	#pausado: boolean;
	#encerrar = false;
	#chamado: Dono | undefined;
	#atividade = "começando";
	#adiar = new Map<string, number>();
	#preso = { x: 0, y: 0, z: 0, falhas: 0 };
	#ultimoKill = 0;
	#mortes = 0;
	#visto: Estado | undefined;
	#vistoEm = 0;
	#relogio = Date.now();
	/** Parado diante da fornalha, sem mais nada a fazer. Um pedido novo o tira dali. */
	#plantado = false;

	constructor(o: OpcoesGerente) {
		const registrar = o.registrar ?? (() => {});
		this.ctx = new ContextoVivo({ corpo: o.corpo, memoria: o.memoria, jogo: o.jogo, registrar });
		this.ctx.usarReflexo(new Reflexos(this.ctx).agir);
		this.fila = new Fila(o.memoria);
		this.#donos = o.donos;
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
		this.ctx.interromper("encerrando");
	}

	async rodar(): Promise<void> {
		await this.ctx.corpo.ouvir();
		const escuta = this.#escutar();
		try {
			while (!this.#encerrar) await this.#ciclo();
		} finally {
			this.#encerrar = true;
			await escuta;
			await this.ctx.corpo.parar().catch(() => undefined);
		}
	}

	/** Corre ao lado da tarefa: é o que faz `para` valer na hora e a memória crescer pelo caminho. */
	async #escutar(): Promise<void> {
		while (!this.#encerrar) {
			try {
				for (const f of await this.ctx.corpo.ouvir()) {
					const dono = !f.sistema && this.#donos.find((d) => d.nome === f.de);
					if (dono) await this.#atender(dono, f.texto);
				}
				await this.#observarSeAndou();
			} catch (e) {
				this.ctx.registrar(`escuta: ${(e as Error).message}`);
			}
			await new Promise((ok) => setTimeout(ok, 400));
		}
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

	async #atender(dono: Dono, frase: string): Promise<void> {
		const falar = (t: string) => this.ctx.corpo.falar(`${dono.nome}, ${t}`);
		const ordem = lerOrdem(frase, this.ctx.jogo);
		this.ctx.registrar(`${dono.nome} pediu: ${frase} → ${ordem.tipo}`);
		switch (ordem.tipo) {
			case "para": {
				this.#pausar(true);
				await this.ctx.corpo.parar();
				const outro = this.fila.atual?.autor;
				await falar(outro && outro.uuid !== dono.uuid ? `parei. ${outro.nome}, seu pedido ficou guardado.` : "parei.");
				return;
			}
			case "continua":
				this.#pausar(false);
				return falar("continuando.");
			case "vem":
				this.#chamado = dono;
				this.ctx.interromper("chamado");
				return falar("indo.");
			case "status": {
				const e = await this.ctx.corpo.estado();
				return falar(`${this.#pausado ? "parado" : this.#atividade}. Vida ${Math.ceil(e.vida)}, fome ${e.fome}, em ${texto(e)}, modo ${this.#modo === "autonomo" ? "autônomo" : "ajudante"}.`);
			}
			case "fila":
				return falar(this.fila.itens.length === 0 ? "a fila está vazia." : this.fila.itens.map((t) => `#${t.id} ${t.texto} (${t.autor.nome})`).join("; "));
			case "cancela": {
				const atual = this.fila.atual?.id;
				const saiu = this.fila.cancelar(dono, this.#donos[0], ordem.id);
				if (saiu.some((t) => t.id === atual)) this.ctx.interromper("cancelado");
				return falar(saiu.length === 0 ? "não achei um pedido seu para cancelar." : `cancelei ${saiu.map((t) => `#${t.id}`).join(", ")}.`);
			}
			case "modo":
				this.#modo = ordem.modo;
				this.ctx.memoria.guardar("modo", this.#modo);
				if (this.fila.itens.length === 0) this.ctx.interromper("mudou de modo");
				return falar(ordem.modo === "ajudante" ? "modo ajudante: fico por perto esperando pedidos." : "modo autônomo: sem pedidos, cuido da minha vida.");
			case "trabalho": {
				const antes = this.fila.itens.length;
				const t = this.fila.entrar(dono, frase, ordem.pedido);
				if (antes === 0 || this.#plantado) this.ctx.interromper("pedido novo");
				return falar(antes === 0 ? `anotei: ${t.texto}. Começando.` : `anotei. É o ${antes + 1}º da fila; agora estou no pedido de ${this.fila.atual!.autor.nome}.`);
			}
			case "nao-entendi":
				return falar("ainda não entendo isso. Tente: vem, para, continua, status, fila, cancela, modo ajudante, ou pega 3 iron_ingot.");
		}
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
		try {
			if (this.#chamado) return await this.#irAteDono(this.#chamado);
			if (this.#pausado) {
				this.#atividade = "parado";
				await ctx.respirar(400);
				return;
			}
			const pronta = fornadas(ctx).find((f) => f.faltaMs <= 0);
			if (pronta) return await this.#buscar(pronta);
			// Pedido parado na fornalha dá a vez ao próximo.
			for (const t of this.fila.itens) if (await this.#trabalhar(t) !== "esperando") return;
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
		const e = await corpo.estado();
		const culpados = await corpo.entidades(12, ["hostile"]).catch(() => []);
		registrar(`morri em ${texto(e)}, perto de: ${culpados.map((c) => c.tipo).join(", ") || "ninguém"}`);
		const onde = { dimensao: e.dimensao, x: e.x, y: e.y, z: e.z, dados: { perto: culpados.map((c) => c.tipo) } };
		memoria.lembrar({ ...onde, tipo: "acontecimento", chave: "morte", celula: `${Date.now()}` });
		memoria.lembrar({ ...onde, tipo: "perigo", chave: "morte" });
		for (let i = 0; i < 20; i++) {
			await new Promise((ok) => setTimeout(ok, 1000));
			await corpo.renascer().catch(() => undefined);
			if ((await corpo.estado()).vida > 0) return;
		}
		throw new Error("não consegui renascer");
	}

	async #irAteDono(dono: Dono): Promise<void> {
		const { ctx } = this;
		this.#atividade = `indo até ${dono.nome}`;
		for (let i = 0; i < 6; i++) {
			const perto = (await ctx.corpo.entidades(64, ["player"])).find((p) => p.uuid === dono.uuid);
			if (!perto) {
				const antes = await ctx.corpo.estado();
				await ctx.corpo.falar(`/tp ${dono.nome}`);
				await ctx.respirar(1200);
				const depois = await ctx.corpo.estado();
				if (distancia(antes, depois) < 8 && !(await ctx.corpo.entidades(64, ["player"])).some((p) => p.uuid === dono.uuid)) {
					await ctx.corpo.falar(`${dono.nome}, não consegui chegar até você.`);
					break;
				}
				continue;
			}
			if (perto.distancia <= 3.5) break;
			try {
				await irPara(ctx, perto, { alcance: 2.5, prazo: 60 });
			} catch (e) {
				if (!(e instanceof Falha)) throw e;
			}
		}
		this.#chamado = undefined;
		// Quem chama quer o Golem ali; os trabalhos continuam depois de um instante.
		await ctx.respirar(3000);
	}

	async #buscar(f: ReturnType<typeof fornadas>[number]): Promise<void> {
		this.#atividade = `buscando ${f.item} na fornalha`;
		this.#plantado = f.faltaMs > 0;
		try {
			await buscarFornada(this.ctx, f);
		} catch (e) {
			if (!(e instanceof Falha)) throw e;
			await this.#registrarFalha(e);
		} finally {
			this.#plantado = false;
		}
	}

	async #trabalhar(t: Trabalho): Promise<Avanco> {
		const { ctx } = this;
		if (t.meta === undefined) {
			const tem = (await tenho(ctx)).get(t.pedido.item) ?? 0;
			t.meta = t.pedido.tipo === "ter" ? t.pedido.quantidade : tem + t.pedido.quantidade;
			this.fila.salvar();
		}
		try {
			const r = await this.#avancar({ tipo: "ter", item: t.pedido.item, quantidade: t.meta }, `${t.texto} (${t.autor.nome})`);
			if (r === "esperando") return r;
			if (r === "pronto") {
				this.fila.sair(t.id);
				await ctx.corpo.falar(`${t.autor.nome}, pronto: ${t.texto}.`);
			} else if (t.falhas > 0) {
				t.falhas = 0;
				this.fila.salvar();
			}
			return r;
		} catch (e) {
			if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
			t.falhas++;
			this.fila.salvar();
			await this.#registrarFalha(e);
			if (e instanceof SemPlano || t.falhas >= MAX_FALHAS) {
				this.fila.sair(t.id);
				await ctx.corpo.falar(`${t.autor.nome}, não consegui: ${t.texto}. Motivo: ${e.message}.`);
			}
			return "andou";
		}
	}

	async #viver(): Promise<void> {
		const { ctx } = this;
		const agora = Date.now();
		const lista = await necessidades(ctx, await ctx.corpo.estado());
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
				if (!(e instanceof Falha || e instanceof SemPlano)) throw e;
				// Muda de assunto por um tempo em vez de insistir no que não está dando certo.
				this.#adiar.set(n.nome, agora + 45_000);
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
		await ctx.corpo.fechar();
		await observar(ctx, 4);
		const e = await ctx.corpo.estado();
		if (distancia(e, this.#preso) > 6) this.#preso = { x: e.x, y: e.y, z: e.z, falhas: 0 };
		this.#preso.falhas++;
		if (this.#preso.falhas < 2) return;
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
