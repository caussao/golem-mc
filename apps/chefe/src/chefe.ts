import { basename, dirname } from "node:path";
import { type Cerebro, type Ordem, SemIA } from "@golem/cerebro";
import {
	acrescentar, areaDaVila, chaoDoLote, deFrente, descreverVila, desenhar, type Lote, loteDe, lugaresDoEstoque, mudarEstilo, paraPng, type PedidoDeObra, planejarVila, raioDaVila, type Relevo,
	seAtrapalham, tirar, trocar, type Vila, VilaInviavel, type Vista,
} from "@golem/construcao";
import type { Caixa } from "@golem/habilidades";
import type { Memoria } from "@golem/memoria";
import type { Aviso, Central, Retrato, RetratoDaObra } from "../../golem/src/central.ts";
import type { EntregaDoGolem, RetratoDaEquipe, TarefaDeEquipe } from "../../golem/src/equipe.ts";
import type { Dono } from "../../golem/src/fila.ts";
import type { Contato } from "./contato.ts";
import { AJUDA, falaDeVila, lerFrases, MAX_CASAS, type OrdemDoChefe, type PedidoDaVila } from "./frases.ts";
import { oQueJuntar } from "./materiais.ts";

/** Os prazos, em ms. Os testes encurtam. */
export interface Prazos {
	/** Sem resposta por tanto tempo, ele caiu. Maior que a vida de uma reserva: quando a obra muda de mãos, a dele já venceu. */
	caiu: number;
	/** Responde, mas nenhum passo deu certo. */
	travou: number;
	/** Uma entrega que ele diz não conhecer: pode ainda estar chegando. */
	chegada: number;
	/** Quanto quem falhou numa tarefa fica sem ela. Dobra a cada falha da mesma tarefa. */
	castigo: number;
}
const PRAZOS: Prazos = { caiu: 60_000, travou: 15 * 60_000, chegada: 10_000, castigo: 60_000 };
const MAX_CASTIGO = 20 * 60_000;

type Fase = "sem-vila" | "olhando" | "erguendo" | "pronta";
/** Uma tarefa nas mãos de um Golem. */
interface Entrega {
	chave: string;
	golem: string;
	tipo: "olhar" | "erguer" | "juntar" | "iluminar";
	texto: string;
	lote?: number;
	item?: string;
	quantidade?: number;
	quando: number;
	passos: number;
	/** Quando `passos` mudou pela última vez. */
	mudou: number;
}
type ObraEmCurso = NonNullable<EntregaDoGolem["obra"]>;

interface Estado {
	fase: Fase;
	/** Muda a cada vila: a obra 3 desta não é a obra 3 da outra. */
	vila: string;
	pedido?: PedidoDaVila;
	parado: boolean;
	entregas: Entrega[];
	/** Quantas entregas já foram feitas. */
	feitas: number;
	/** Por lote, o que o último que mexeu nele contou. */
	obras: Record<number, ObraEmCurso>;
	/** Falta clarear a vila. Fica para o fim: só com tudo de pé se vê onde sobra sombra. */
	escura?: boolean;
	comecou?: number;
	terminou?: number;
}
const VAZIO: Estado = { fase: "sem-vila", vila: "", parado: false, entregas: [], feitas: 0, obras: {} };
/** Os jeitos de casa quando ninguém escolhe um, para a vila não ficar toda igual. */
const VARIEDADE = ["campo", "cabana", "pedra"] as const;
const RUSTICAS = ["lenhador", "pastor", "fazenda", "chale"] as const;
/** Numa vila deste tamanho para cima, o plano já traz madeira e onde guardar. As menores os têm a pedido. */
const CASAS_PARA_UTEIS = 4;
const UTEIS: readonly PedidoDeObra[] = [{ campo: "bosque" }, { modelo: "armazem" }];
const MADEIRA = "oak";

export interface OpcoesDoChefe {
	contatos: readonly Contato[];
	donos: readonly Dono[];
	memoria: Memoria;
	registrar?: (texto: string) => void;
	/** Só lê as frases que o código não entendeu. Sem ele, tudo funciona do mesmo jeito. */
	cerebro?: Cerebro;
	prazos?: Partial<Prazos>;
	agora?: () => number;
}

/**
 * O chefe da equipe. Não tem conta no jogo: planeja a vila, entrega uma tarefa a cada Golem livre, acompanha pela
 * porta local deles e passa adiante a de quem caiu ou travou. Tudo o que decide fica em disco antes de valer.
 */
export class Chefe implements Central {
	readonly donos: readonly Dono[];
	readonly #contatos: readonly Contato[];
	readonly #memoria: Memoria;
	readonly #registrar: (texto: string) => void;
	readonly #cerebro: Cerebro | undefined;
	readonly #prazos: Prazos;
	readonly #agora: () => number;
	readonly #ouvintes = new Set<(a: Aviso) => void>();
	readonly #estado: Estado;
	#vila: Vila | undefined;
	#relevo: Relevo | undefined;
	/** O último retrato de cada um, e quando veio. */
	readonly #vistos = new Map<string, { retrato: RetratoDaEquipe; quando: number }>();
	/** Quem já foi dado por caído, para avisar uma vez só. */
	readonly #caidos = new Set<string>();
	/** Quem falhou em quê, e até quando fica sem aquilo. */
	readonly #castigos = new Map<string, number>();
	readonly #falhas = new Map<string, number>();
	/** Quem respondeu nesta volta. */
	readonly #presentes = new Set<string>();
	readonly #inicio: number;
	#passando: Promise<void> | undefined;
	#encerrado = false;

	constructor(o: OpcoesDoChefe) {
		this.donos = o.donos;
		this.#contatos = o.contatos;
		this.#memoria = o.memoria;
		this.#registrar = o.registrar ?? (() => {});
		this.#cerebro = o.cerebro;
		this.#prazos = { ...PRAZOS, ...o.prazos };
		this.#agora = o.agora ?? Date.now;
		this.#inicio = this.#agora();
		this.#estado = { ...structuredClone(VAZIO), ...o.memoria.guardado<Estado>("chefe") };
		this.#vila = o.memoria.guardado<Vila | null>("vila") ?? undefined;
		this.#relevo = o.memoria.guardado<Relevo | null>("relevo") ?? undefined;
		// O tempo em que o próprio chefe ficou desligado não conta contra ninguém.
		for (const e of this.#estado.entregas) e.mudou = this.#inicio;
	}

	get fase(): Fase { return this.#estado.fase; }
	get vila(): Vila | undefined { return this.#vila; }
	get entregas(): readonly Readonly<Entrega>[] { return this.#estado.entregas; }

	// --- a volta ------------------------------------------------------------------

	/** Olha a equipe, recolhe o que terminou e entrega o que falta. Chamadas juntas viram uma só. */
	passo(): Promise<void> {
		if (this.#encerrado) return Promise.resolve();
		return this.#passando ??= this.#dar().finally(() => { this.#passando = undefined; });
	}

	/** Não entrega mais nada e espera a volta em curso. Os Golems seguem com o que têm. */
	async encerrar(): Promise<void> {
		this.#encerrado = true;
		await this.#passando?.catch(() => undefined);
	}

	async #dar(): Promise<void> {
		this.#presentes.clear();
		await Promise.all(this.#contatos.map(async (c) => {
			try {
				this.#vistos.set(c.id, { retrato: await c.retrato(), quando: this.#agora() });
				this.#presentes.add(c.id);
				if (this.#caidos.delete(c.id)) this.#falar(`${this.#nome(c.id)} voltou.`);
			} catch { /* o tempo sem resposta decide */ }
		}));
		for (const c of this.#contatos) if (this.#respondeu(c.id)) await this.#recolher(c);
		this.#cobrarSumidos();
		this.#conferirFim();
		if (this.#estado.parado) return;
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id);
			if (!r) continue;
			const dele = this.#estado.entregas.find((e) => e.golem === c.id);
			if (!dele && r.livre) await this.#entregarA(c, r);
			else if (dele?.tipo === "juntar" && this.#proximoLote(c, r)) {
				// Abriu uma obra: ela vale mais que o estoque, e o que ele já juntou vai na mochila.
				this.#devolver(dele, "apareceu uma obra", false);
				await c.soltar(dele.chave).catch(() => undefined);
			}
		}
	}

	/** O retrato desta volta. Ausente em quem não respondeu agora. */
	#respondeu(id: string): RetratoDaEquipe | undefined {
		return this.#presentes.has(id) ? this.#vistos.get(id)?.retrato : undefined;
	}

	#nome(id: string): string {
		// Quem nunca respondeu ainda não disse o nome: vale o da pasta dele.
		return this.#vistos.get(id)?.retrato.nome ?? basename(dirname(id));
	}

	async #recolher(c: Contato): Promise<void> {
		const r = this.#respondeu(c.id)!;
		const soltar = (chave: string) => c.soltar(chave).catch((e: unknown) => this.#registrar(`${r.nome} não soltou ${chave}: ${(e as Error).message}`));
		// O que ele ainda tem de antes de cair, e já foi passado a outro.
		for (const d of r.entregas) if (!this.#estado.entregas.some((e) => e.chave === d.chave)) await soltar(d.chave);
		for (const e of this.#estado.entregas.filter((x) => x.golem === c.id)) {
			const d = r.entregas.find((x) => x.chave === e.chave);
			if (!d) {
				if (this.#agora() - e.quando > this.#prazos.chegada) this.#devolver(e, `${r.nome} não ficou com a tarefa`, false);
				continue;
			}
			if (e.lote !== undefined && d.obra) this.#estado.obras[e.lote] = d.obra;
			if (d.passos !== e.passos) {
				e.passos = d.passos;
				e.mudou = this.#agora();
				this.#salvar();
			}
			if (d.estado === "pronto") {
				this.#concluir(e, d, r);
				await soltar(e.chave);
			} else if (d.estado === "falhou") {
				this.#devolver(e, `${r.nome}: ${d.motivo ?? "não deu certo"}`);
				await soltar(e.chave);
			} else if (r.pausado) {
				// Um dono mandou este Golem parar. Outro pode seguir com a obra.
				this.#devolver(e, `${r.nome} está parado`, false);
				await soltar(e.chave);
			} else if (this.#agora() - e.mudou > this.#prazos.travou) {
				this.#devolver(e, `${r.nome} travou`);
				await soltar(e.chave);
			}
		}
	}

	#cobrarSumidos(): void {
		const agora = this.#agora();
		for (const c of this.#contatos) {
			const visto = this.#vistos.get(c.id)?.quando ?? this.#inicio;
			const dele = this.#estado.entregas.filter((x) => x.golem === c.id);
			// Quem nunca apareceu e não deve nada não faz falta a ninguém.
			if (agora - visto <= this.#prazos.caiu || (dele.length === 0 && !this.#vistos.has(c.id))) continue;
			if (!this.#caidos.has(c.id)) this.#falar(`${this.#nome(c.id)} caiu.${dele.length > 0 ? ` Passo adiante: ${dele.map((e) => e.texto).join(", ")}.` : ""}`);
			this.#caidos.add(c.id);
			for (const e of dele) this.#devolver(e, "o Golem caiu", false);
		}
		// A equipe diminuiu enquanto o chefe estava desligado. As reservas de quem saiu também precisam vencer.
		if (agora - this.#inicio <= this.#prazos.caiu) return;
		for (const e of this.#estado.entregas.filter((x) => !this.#contatos.some((c) => c.id === x.golem))) this.#devolver(e, `${this.#nome(e.golem)} saiu da equipe`, false);
	}

	/** A tarefa volta para a fila. O lote continua começado: quem pegar segue do ponto em que parou. */
	#devolver(e: Entrega, motivo: string, castigar = true): void {
		this.#estado.entregas = this.#estado.entregas.filter((x) => x !== e);
		this.#registrar(`de volta para a fila: ${e.texto} (${motivo})`);
		if (castigar) {
			const oque = this.#oque(e);
			const n = (this.#falhas.get(oque) ?? 0) + 1;
			this.#falhas.set(oque, n);
			this.#castigos.set(`${e.golem} ${oque}`, this.#agora() + Math.min(MAX_CASTIGO, this.#prazos.castigo * 2 ** (n - 1)));
			if (n === 3) this.#falar(`${e.texto} já deu errado três vezes. O último motivo: ${motivo}. Continuo tentando; você também pode trocar ou tirar esse lote se ele ainda não começou.`);
		}
		this.#salvar();
	}
	readonly #oque = (e: Pick<Entrega, "tipo" | "lote" | "item">) => `${e.tipo} ${e.lote ?? e.item ?? ""}`;
	readonly #castigado = (golem: string, oque: string) => (this.#castigos.get(`${golem} ${oque}`) ?? 0) > this.#agora();

	#concluir(e: Entrega, d: EntregaDoGolem, r: RetratoDaEquipe): void {
		this.#estado.entregas = this.#estado.entregas.filter((x) => x !== e);
		this.#falhas.delete(this.#oque(e));
		if (e.tipo === "olhar") {
			if (this.#estado.fase === "olhando") this.#planejar(d, r);
		} else if (e.tipo === "erguer") {
			const l = this.#vila && loteDe(this.#vila, e.lote!);
			if (l) {
				l.estado = "pronto";
				this.#salvarVila();
				const [prontos, total] = this.#contagem();
				this.#falar(`pronto: ${l.nome}, por ${r.nome}. ${prontos} de ${total}.`);
			}
		} else if (e.tipo === "iluminar") {
			this.#estado.escura = false;
			this.#falar(`a vila está iluminada, por ${r.nome}.`);
		} else this.#registrar(`${r.nome} trouxe ${e.quantidade} ${e.item} para o estoque`);
		this.#salvar();
	}

	#planejar(d: EntregaDoGolem, r: RetratoDaEquipe): void {
		const { pedido } = this.#estado;
		if (!pedido || !d.relevo) {
			this.#estado.fase = "sem-vila";
			this.#falar("não consegui ver o terreno. Peça a vila de novo.");
			return;
		}
		const { relevo } = d;
		const centro = { x: relevo.x + Math.floor(relevo.largura / 2), y: 0, z: relevo.z + Math.floor(relevo.fundo / 2) };
		const { modelo } = pedido;
		try {
			this.#vila = planejarVila({
				centro, dimensao: r.onde?.dimensao ?? "overworld", madeira: modelo.madeira ?? d.madeira ?? MADEIRA, ...(modelo.estilo ? { estilo: modelo.estilo } : {}), plantacao: pedido.plantacao,
				...(pedido.uteis === false || pedido.casas < CASAS_PARA_UTEIS ? {} : { uteis: UTEIS }),
				casas: Array.from({ length: pedido.casas }, (_, i): PedidoDeObra => ({ ...modelo, estilo: modelo.estilo ?? VARIEDADE[i % VARIEDADE.length]!, ...(modelo.estilo === "rustico" && !modelo.modelo ? { modelo: RUSTICAS[i % RUSTICAS.length]! } : {}) })),
			}, relevo);
		} catch (x) {
			if (!(x instanceof VilaInviavel)) throw x;
			this.#estado.fase = "sem-vila";
			this.#falar(`${x.message}. Leve um Golem para outro lugar, ou diga as coordenadas.`);
			return;
		}
		this.#relevo = relevo;
		this.#memoria.guardar("relevo", relevo);
		this.#estado.fase = "erguendo";
		this.#estado.escura = true;
		this.#estado.comecou = this.#agora();
		this.#salvarVila();
		const { x, y, z } = this.#vila.centro;
		this.#falar(`plano pronto: ${pedido.casas} casas em volta da praça em (${x} ${y} ${z}), ${this.#contagem()[1]} obras ao todo. Diga "plano" para ver cada lote.`);
	}

	#conferirFim(): void {
		if (this.#estado.fase !== "erguendo" || this.#lotes().some((l) => l.estado !== "pronto")) return;
		if (this.#estado.escura) {
			// Sem ninguém que consiga, a vila não fica esperando para sempre.
			if ((this.#falhas.get("iluminar ") ?? 0) < 4) return;
			this.#estado.escura = false;
			this.#falar("não consegui terminar de iluminar a vila. Peça \"ilumina a vila\" para eu tentar de novo.");
		}
		this.#estado.fase = "pronta";
		this.#estado.terminou = this.#agora();
		this.#salvar();
		this.#falar(`a vila está pronta: ${this.#contagem()[1]} obras em ${minutos(this.#estado.terminou - (this.#estado.comecou ?? this.#estado.terminou))}.`);
	}

	/** O que se ergue. */
	#lotes(): Lote[] {
		return this.#vila?.lotes.filter((l) => l.projeto) ?? [];
	}
	#contagem(): [number, number] {
		const todos = this.#lotes();
		return [todos.filter((l) => l.estado === "pronto").length, todos.length];
	}

	// --- entregar -----------------------------------------------------------------

	async #entregarA(c: Contato, r: RetratoDaEquipe): Promise<void> {
		const escolha = this.#escolher(c, r);
		if (!escolha) return;
		const { tarefa, ...resto } = escolha;
		const agora = this.#agora();
		// O relógio na chave: se o estado do chefe se perder, ela não repete a de uma entrega antiga.
		const chave = `${agora.toString(36)}.${++this.#estado.feitas}`;
		const e: Entrega = { ...resto, chave, golem: c.id, tipo: tarefa.tipo, texto: tarefa.texto, quando: agora, passos: 0, mudou: agora };
		// Em disco antes de sair: se o chefe cair agora, ao voltar ele sabe com quem ela está.
		this.#estado.entregas.push(e);
		const lote = e.lote === undefined ? undefined : loteDe(this.#vila!, e.lote);
		if (lote?.estado === "livre") {
			lote.estado = "fazendo";
			this.#salvarVila();
		}
		this.#salvar();
		this.#registrar(`${r.nome} fica com: ${tarefa.texto}`);
		try {
			await c.entregar({ ...tarefa, chave } as TarefaDeEquipe);
		} catch (x) {
			// Pode ter chegado ou não. O próximo retrato dele diz.
			this.#registrar(`entrega para ${r.nome}: ${(x as Error).message}`);
		}
	}

	/** A obra que este Golem pode pegar agora. */
	#proximoLote(c: Contato, r: RetratoDaEquipe): Lote | undefined {
		const vila = this.#vila;
		if (this.#estado.fase !== "erguendo" || !vila || !r.sabe.includes("erguer")) return undefined;
		const comAlguem = this.#estado.entregas.flatMap((e) => (e.lote === undefined ? [] : loteDe(vila, e.lote) ?? []));
		const longe = (l: Lote) => (r.onde ? Math.hypot(l.area.x + l.area.largura / 2 - r.onde.x, l.area.z + l.area.fundo / 2 - r.onde.z) : 0);
		// Primeiro o que alguém largou no meio; depois as casas e a plantação; por fim a praça e as ruas, já sem andaime por perto.
		const vez = (l: Lote) => (l.estado === "fazendo" ? 0 : deFrente(l) ? 1 : 2);
		return this.#lotes().filter((l) => l.estado !== "pronto" && !comAlguem.some((o) => o.id === l.id || seAtrapalham(l, o)) && !this.#castigado(c.id, `erguer ${l.id}`))
			.sort((a, b) => vez(a) - vez(b) || longe(a) - longe(b) || a.id - b.id)[0];
	}

	#escolher(c: Contato, r: RetratoDaEquipe): { tarefa: SemChave; lote?: number; item?: string; quantidade?: number } | undefined {
		const { fase, pedido, entregas } = this.#estado;
		if (fase === "olhando" && pedido) {
			if (entregas.some((e) => e.tipo === "olhar") || !r.onde || !r.sabe.includes("olhar") || this.#castigado(c.id, "olhar ")) return undefined;
			if (pedido.perto && r.nome.toLowerCase() !== pedido.perto && this.#contatos.some((o) => this.#respondeu(o.id)?.nome.toLowerCase() === pedido.perto)) return undefined;
			const centro = pedido.onde ? { x: pedido.onde.x, y: pedido.onde.y ?? r.onde.y, z: pedido.onde.z } : { x: r.onde.x, y: r.onde.y, z: r.onde.z };
			return { tarefa: { tipo: "olhar", texto: "olhar o terreno da vila", centro, raio: raioDaVila(pedido.casas + (pedido.uteis === false || pedido.casas < CASAS_PARA_UTEIS ? 2 : 4), pedido.modelo.tamanho) } };
		}
		if (fase !== "erguendo" || !this.#vila || !this.#relevo) return undefined;
		const vila = this.#vila;
		const lote = this.#proximoLote(c, r);
		if (lote) return { lote: lote.id, tarefa: { ...this.#obra(lote), vila: this.#cercas() } };
		const { escura } = this.#estado;
		if (escura && this.#lotes().every((l) => l.estado === "pronto")) {
			if (entregas.some((e) => e.tipo === "iluminar") || !r.sabe.includes("iluminar") || this.#castigado(c.id, "iluminar ")) return undefined;
			return { tarefa: { tipo: "iluminar", texto: "iluminar a vila", luz: { chave: `${this.#estado.vila}/luz`, nome: "luz da vila", dimensao: vila.dimensao, area: areaDaVila(vila), y: vila.centro.y, poste: vila.madeira }, vila: this.#cercas() } };
		}
		// Ninguém mais cabe nas obras agora: abastece quem está nelas.
		const casas = this.#lotes().filter((l) => l.estado === "livre");
		const ha = { ...r.estoque };
		for (const e of entregas) if (e.tipo === "juntar") ha[e.item!] = (ha[e.item!] ?? 0) + e.quantidade!;
		const juntar = r.sabe.includes("juntar") ? oQueJuntar(vila, casas, ha) : undefined;
		const baus = juntar ? lugaresDoEstoque(vila, this.#relevo) : [];
		if (!juntar || baus.length === 0 || this.#castigado(c.id, `juntar ${juntar.item}`)) return undefined;
		return { ...juntar, tarefa: { tipo: "juntar", texto: `juntar ${juntar.quantidade} ${juntar.item} para a vila`, ...juntar, baus, vila: this.#cercas() } };
	}

	#obra(l: Lote): Extract<SemChave, { tipo: "erguer" }> {
		const antes = this.#estado.obras[l.id];
		return {
			tipo: "erguer", texto: l.nome,
			obra: {
				chave: `${this.#estado.vila}/${l.id}`, nome: l.nome, dimensao: this.#vila!.dimensao, projeto: l.projeto!, origem: l.origem!, alicerce: l.alicerce ?? [], chao: chaoDoLote(this.#vila!, this.#relevo!, l),
				...(l.tipo === "plantacao" || l.tipo === "bosque" ? { campo: l.tipo } : {}), ...(antes?.limpo ? { limpo: true } : {}), ...(antes?.comecou ? { comecou: antes.comecou } : {}),
			},
		};
	}

	/** O que ninguém pode atravessar cavando, e o terreno de onde não se tira material. */
	#cercas(): { obras: Caixa[]; terras: Caixa[] } {
		const { dimensao, lotes } = this.#vila!;
		const obras = lotes.filter((l) => l.projeto && l.estado !== "livre").map((l): Caixa => {
			const { tamanho: t } = l.projeto!;
			return { dimensao, min: l.origem!, max: { x: l.origem!.x + t.x - 1, y: l.origem!.y + t.y - 1, z: l.origem!.z + t.z - 1 } };
		});
		const terras = lotes.map((l): Caixa => ({ dimensao, min: { x: l.area.x, y: -64, z: l.area.z }, max: { x: l.area.x + l.area.largura - 1, y: 320, z: l.area.z + l.area.fundo - 1 } }));
		return { obras, terras };
	}

	// --- o que os donos pedem ----------------------------------------------------------

	async pedir(dono: Dono, frase: string): Promise<string> {
		let ordens = lerFrases(frase);
		let sobrou = "";
		if (!ordens) {
			if (!this.#cerebro) return `não entendi. ${AJUDA}`;
			const lidas = await this.#perguntar(dono, frase);
			if (typeof lidas === "string") return lidas;
			ordens = lidas;
			// A IA não sabe pedir vilas: melhor avisar do que deixar o pedido sumir.
			if (falaDeVila(frase)) sobrou = ' Sobre a vila, me peça só isso: "faz uma vila com 6 casas".';
		}
		this.#registrar(`${dono.nome} pediu: ${frase} → ${ordens.map((o) => o.tipo).join(", ")}`);
		const respostas: string[] = [];
		for (const o of ordens) {
			try {
				respostas.push(await this.#cumprir(dono, o));
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
				respostas.push(`não deu: ${e.message}.`);
			}
		}
		void this.passo().catch((e: unknown) => this.#registrar(`problema: ${(e as Error).message}`));
		// "Para, faz uma vila": já voltou ao trabalho, e não falta dizer "continua".
		return respostas.map((r) => (r === PAREI && !this.#estado.parado ? "parei o que estavam fazendo." : r)).join(" ") + sobrou;
	}

	/** A IA só traduz a frase para o que o código já sabe fazer. */
	async #perguntar(dono: Dono, frase: string): Promise<OrdemDoChefe[] | string> {
		const [prontos, total] = this.#contagem();
		let ordens: Ordem[];
		try {
			ordens = await this.#cerebro!.entender({
				de: dono.nome, frase,
				situacao: {
					modo: "ajudante", atividade: `chefe de uma equipe de Golems; vila com ${prontos} de ${total} obras prontas`, vida: 20, fome: 20, dimensao: this.#vila?.dimensao ?? "overworld",
					posicao: this.#vila?.centro ?? { x: 0, y: 64, z: 0 }, inventario: {}, fila: [], lugares: [], preferencias: [],
				},
			});
		} catch (e) {
			if (!(e instanceof SemIA)) throw e;
			return `não entendi, e a IA não ajudou (${e.motivo}). ${AJUDA}`;
		}
		const minhas = ordens.flatMap((o): OrdemDoChefe[] => {
			if (o.tipo === "para" || o.tipo === "continua" || o.tipo === "status") return [{ tipo: o.tipo }];
			return o.tipo === "trabalho" && o.tarefa.tipo === "construir" && !o.tarefa.pedido.campo && !o.tarefa.pedido.arquivo ? [{ tipo: "acrescentar", pedido: o.tarefa.pedido, vezes: 1 }] : [];
		});
		if (minhas.length > 0) return minhas;
		const fala = ordens.find((o) => o.tipo === "responder");
		if (fala) return fala.texto;
		return `isso eu não faço; um Golem faz. Diga "@${this.#vistos.values().next().value?.retrato.nome ?? "Golem"} ${frase}".`;
	}

	/** O plano em andamento, para mudar. */
	#aberta(): { vila: Vila; relevo: Relevo } {
		if (!this.#vila || !this.#relevo || (this.#estado.fase !== "erguendo" && this.#estado.fase !== "pronta")) throw new VilaInviavel(this.#estado.fase === "olhando" ? "ainda estou fazendo o plano" : "não há vila nenhuma");
		return { vila: this.#vila, relevo: this.#relevo };
	}

	async #cumprir(dono: Dono, o: OrdemDoChefe): Promise<string> {
		switch (o.tipo) {
			case "ajuda": return AJUDA;
			case "vila": return this.#comecar(o.pedido);
			case "status": return this.#status();
			case "equipe": return this.#equipe();
			case "plano": {
				const { vila } = this.#aberta();
				return `${descreverVila(vila).join("; ")}.`;
			}
			case "para":
				this.#estado.parado = true;
				await this.#recolherTudo();
				return PAREI;
			case "continua":
				this.#estado.parado = false;
				this.#salvar();
				return this.#estado.fase === "erguendo" || this.#estado.fase === "olhando" ? "continuando." : "pode pedir: não há vila em andamento.";
			case "cancela": {
				if (this.#estado.fase !== "erguendo" && this.#estado.fase !== "olhando") return "não há vila em andamento.";
				await this.#recolherTudo();
				const [prontos, total] = this.#contagem();
				const olhava = this.#estado.fase === "olhando";
				this.#estado.fase = "sem-vila";
				this.#salvar();
				return olhava ? "deixei a vila de lado." : `deixei a vila de lado, com ${prontos} de ${total} obras prontas. O que está de pé fica.`;
			}
			case "trocar": {
				const { vila, relevo } = this.#aberta();
				const nova = trocar(vila, relevo, o.id, o.pedido);
				return this.#mudou(`trocado: o lote ${nova.id} vai ser ${semNumero(nova.nome)}, em (${nova.area.x} ${nova.y} ${nova.area.z}).`);
			}
			case "tirar": {
				const { vila, relevo } = this.#aberta();
				return this.#mudou(`tirei ${tirar(vila, relevo, o.id).nome}.`);
			}
			case "acrescentar": {
				const { vila, relevo } = this.#aberta();
				if (!o.pedido.campo && vila.lotes.filter((l) => l.tipo === "casa").length + o.vezes > MAX_CASAS) return `uma vila vai até ${MAX_CASAS} casas.`;
				const novas: Lote[] = [];
				try {
					for (let i = 0; i < o.vezes; i++) novas.push(acrescentar(vila, relevo, o.pedido));
				} catch (e) {
					if (!(e instanceof VilaInviavel) || novas.length === 0) throw e;
				}
				return this.#mudou(`acrescentei ${novas.map((l) => l.nome).join(", ")}${novas.length < o.vezes ? `; as outras ${o.vezes - novas.length} não couberam` : ""}.`);
			}
			case "estilo": {
				const { vila, relevo } = this.#aberta();
				const mudadas = mudarEstilo(vila, relevo, o.pedido);
				return this.#mudou(mudadas.length === 0 ? "todas as casas já começaram; vale para as próximas que você pedir." : `mudei ${mudadas.length === 1 ? "a casa que ainda não tinha começado" : `as ${mudadas.length} casas que ainda não tinham começado`}. O que já está de pé fica como está.`);
			}
			case "iluminar": {
				this.#aberta();
				this.#estado.escura = true;
				this.#falhas.delete("iluminar ");
				const falta = this.#lotes().some((l) => l.estado !== "pronto");
				this.#estado.fase = "erguendo";
				this.#salvar();
				return falta ? "a vila vai ser toda iluminada assim que as obras acabarem." : "vou mandar olhar a vila e pôr tocha em todo ponto escuro.";
			}
			case "recado": {
				const c = this.#contatos.find((x) => this.#vistos.get(x.id)?.retrato.nome.toLowerCase() === o.golem.toLowerCase());
				if (!c) return `não conheço ${o.golem}. Na equipe: ${[...this.#vistos.values()].map((v) => v.retrato.nome).join(", ") || "ninguém ainda"}.`;
				try {
					return `${this.#nome(c.id)}: ${await c.pedir(dono, o.frase)}`;
				} catch (e) {
					return `${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
				}
			}
		}
	}

	#comecar(pedido: PedidoDaVila): string {
		if (this.#estado.fase === "erguendo" || this.#estado.fase === "olhando") return "já há uma vila em andamento. Mude o plano dela, ou diga \"cancela a vila\" antes.";
		if (pedido.casas < 1 || pedido.casas > MAX_CASAS) return `uma vila tem de 1 a ${MAX_CASAS} casas.`;
		this.#vila = undefined;
		this.#relevo = undefined;
		this.#memoria.guardar("relevo", null);
		this.#memoria.guardar("vila", null);
		this.#falhas.clear();
		this.#castigos.clear();
		const { feitas } = this.#estado;
		delete this.#estado.comecou;
		delete this.#estado.terminou;
		Object.assign(this.#estado, structuredClone(VAZIO), { feitas, fase: "olhando", vila: `v${this.#agora().toString(36)}`, pedido });
		this.#salvar();
		const vivos = this.#contatos.filter((c) => this.#respondeu(c.id)).length;
		return `vou fazer uma vila com ${pedido.casas} ${pedido.casas === 1 ? "casa" : "casas"}. ${vivos === 0 ? "Nenhum Golem está ligado agora; começo assim que um aparecer." : "Primeiro um Golem olha o terreno, e eu faço o plano."}`;
	}

	#mudou(resposta: string): string {
		if (this.#estado.fase === "pronta" && this.#lotes().some((l) => l.estado !== "pronto")) {
			this.#estado.fase = "erguendo";
			// O que entra agora faz sombra nova.
			this.#estado.escura = true;
		}
		this.#salvarVila();
		this.#salvar();
		return resposta;
	}

	/** Pede de volta tudo o que está com os Golems. O andamento das obras já está anotado. */
	async #recolherTudo(): Promise<void> {
		const todas = this.#estado.entregas;
		this.#estado.entregas = [];
		this.#salvar();
		// Se alguém não responder agora, a volta seguinte vê que ele tem algo que não é mais dele.
		await Promise.all(todas.map((e) => this.#contatos.find((c) => c.id === e.golem)?.soltar(e.chave).catch(() => undefined)));
	}

	#status(): string {
		const { fase, parado } = this.#estado;
		if (fase === "sem-vila") return `não há vila em andamento. ${this.#equipe()}`;
		if (fase === "olhando") return `fazendo o plano da vila. ${this.#equipe()}`;
		const [prontos, total] = this.#contagem();
		if (fase === "pronta") return `a vila está pronta: ${total} obras.`;
		return `${parado ? "parada: " : ""}${prontos} de ${total} obras prontas. ${this.#equipe()}`;
	}

	#equipe(): string {
		if (this.#contatos.length === 0) return "não há nenhum Golem na equipe.";
		return `${this.#contatos.map((c) => {
			const visto = this.#vistos.get(c.id);
			if (!visto || this.#caidos.has(c.id) || this.#agora() - visto.quando > this.#prazos.caiu) return `${this.#nome(c.id)}: desligado`;
			const e = this.#estado.entregas.find((x) => x.golem === c.id);
			const o = e?.lote === undefined ? undefined : this.#estado.obras[e.lote];
			return `${this.#nome(c.id)}: ${e ? `${e.texto}${o?.total ? ` (${Math.floor((100 * o.certos) / o.total)}%)` : ""}` : visto.retrato.livre ? "livre" : visto.retrato.atividade}`;
		}).join("; ")}.`;
	}

	// --- para o terminal e o painel ------------------------------------------------------

	async retrato(): Promise<Retrato> {
		const { entregas, fase, parado, obras } = this.#estado;
		const [prontos, total] = this.#contagem();
		return {
			nome: "Chefe", modo: "ajudante", pausado: parado, mortes: 0, metas: {}, donos: this.donos.map((d) => d.nome),
			atividade: { "sem-vila": "esperando um pedido", olhando: "planejando a vila", erguendo: prontos === total ? "iluminando a vila" : `vila: ${prontos} de ${total} obras prontas`, pronta: "a vila está pronta" }[fase],
			inventario: { ...[...this.#vistos.values()].sort((a, b) => b.quando - a.quando)[0]?.retrato.estoque },
			fila: entregas.map((e, i) => ({ id: i + 1, autor: this.#nome(e.golem), texto: e.texto, atual: true })),
			obras: this.#lotes().map((l): RetratoDaObra => {
				const com = entregas.find((e) => e.lote === l.id);
				const o = obras[l.id];
				return {
					id: l.id, nome: l.nome, dono: com ? this.#nome(com.golem) : "", fase: l.estado === "pronto" ? "pronta" : com ? "erguendo" : l.estado === "fazendo" ? "parada" : "projetando",
					...(o?.total ? { porcento: Math.floor((100 * o.certos) / o.total) } : {}), previa: `${l.nome}-${l.projeto!.blocos.length}-${l.area.x}-${l.area.z}`,
				};
			}),
		};
	}

	previa(obra: number, vista: Vista): Buffer | undefined {
		const projeto = this.#vila && loteDe(this.#vila, obra)?.projeto;
		return projeto && paraPng(desenhar(projeto, vista));
	}

	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => void this.#ouvintes.delete(ouvinte);
	}

	#falar(texto: string): void {
		this.#registrar(texto);
		for (const o of this.#ouvintes) o({ quando: Date.now(), tipo: "fala", texto });
	}

	#salvar(): void {
		this.#memoria.guardar("chefe", this.#estado);
	}
	/** O plano é grande: só vai para o disco quando muda. */
	#salvarVila(): void {
		this.#memoria.guardar("vila", this.#vila ?? null);
	}
}

type SemChave = TarefaDeEquipe extends infer T ? (T extends TarefaDeEquipe ? Omit<T, "chave"> : never) : never;
const PAREI = 'parei a equipe. O que está pela metade fica guardado; diga "continua" para seguir.';
const semNumero = (nome: string) => nome.replace(/^casa \d+: /, "");
const minutos = (ms: number) => { const m = Math.round(ms / 60_000); return m === 1 ? "1 minuto" : `${m} minutos`; };
