import { type BlocoDoProjeto, type Caixa2, type CampoDaVila, itemDe, lerEstado, type LugarDeBau, type Obra, type Projeto, type Relevo, type Rumo, RUMOS, TIPOS_DE_CAMPO } from "@golem/construcao";
import type { Estado, Pos } from "@golem/corpo";
import { acertarRelogio, chave, type Caixa, type Contexto, type Elos, eNoite, faltaClarear, faltaParaNoite, fechadoNoChao, ISCAS, itensDoBau, lugaresPlanos, meusBaus, ondeHa, proteger, resumoDoMapa, tenho, terraFirme } from "@golem/habilidades";
import type { OndeHa } from "@golem/planejador";
import { diario } from "./diario.ts";
import type { Dono, Fila, Trabalho } from "./fila.ts";
import type { Obras } from "./obras.ts";

/** Uma obra já desenhada e com lugar no mundo. `limpo` e `comecou` vêm de quem a largou no meio. */
export type ObraDaEquipe = Required<Pick<Obra, "nome" | "dimensao" | "projeto" | "origem" | "alicerce" | "chao">> & Pick<Obra, "limpo" | "comecou" | "volta"> & {
	/** A mesma para todos os Golems, de uma entrega para outra: é por ela que se reserva a obra. */
	chave: string;
	/** Depois da cerca, ainda há o que arar, molhar e semear. */
	campo?: CampoDaVila;
	/** Só no cercado: o que criar ali. */
	bicho?: string;
	/** Só na mina: onde dá para cavar sem passar embaixo dos vizinhos. */
	subsolo?: Caixa2[];
};

/** A área da vila a clarear, com tochas em postes desta madeira. `y`: a altura do chão no meio. */
/** `canteiros`: onde ainda se vai erguer. Tocha ali some na obra, e a limpeza em volta dela desfaz a parede do colega. */
export interface LuzDaEquipe { chave: string; nome: string; dimensao: string; area: Caixa2; y: number; poste?: string; canteiros?: Caixa2[] }

/** O que o chefe entrega a um Golem. `chave` identifica esta entrega: a mesma, de novo, não vira outro pedido. */
export type TarefaDeEquipe = {
	chave: string;
	texto: string;
	/** O que já está de pé ou subindo, e o terreno inteiro da vila. */
	/** `baus`: onde fica o estoque de todos. */
	vila?: { obras: Caixa[]; terras: Caixa[]; baus?: LugarDeBau[] };
} & (
	| { tipo: "erguer"; obra: ObraDaEquipe }
	| { tipo: "iluminar"; luz: LuzDaEquipe }
	/** `longe`: outros já procuraram por perto e não acharam. */
	/** `rumo`: por onde começar a procurar, para dois atrás da mesma coisa não olharem o mesmo lado. */
	| { tipo: "juntar"; item: string; quantidade: number; baus: LugarDeBau[]; longe?: true; rumo?: Pos; /** O que mais trazer da mesma viagem, se houver por lá. */ tambem?: { item: string; quantidade: number }[] }
	/** Pegar no estoque estas ferramentas e armar a cama na vila. */
	/** `nova`: a cama que ele diz ser sua é de um colega. Fica lá, e ele pega outra. */
	| { tipo: "equipar"; itens: string[]; camas: Pos[]; nova?: true }
	/** Passar a dormir numa casa pronta, na cama que já está nela ou na que ele levar. `rumo`: para onde vai a cabeceira. */
	| { tipo: "morar"; cama: Pos; rumo?: Rumo }
	/** Esvaziar a mochila nos baús de todos e pôr cada coisa no seu baú. */
	/** `soEsvaziar`: vários de uma vez, cada um só com a própria mochila. */
	| { tipo: "arrumar"; baus: LugarDeBau[]; soEsvaziar?: true }
	/** Todos na cama ao mesmo tempo, para a noite passar. */
	/** `lugar`: a cama dele no dormitório, as que ele arma antes (a dele por último) e o colega até quem ir de /tp. */
	| { tipo: "dormir"; lugar?: { cama: Pos; armar: Pos[]; junto?: string } }
	| { tipo: "olhar"; centro: Pos; raio: number }
	/** Colher, semear, cuidar dos bichos num campo já pronto. A obra vai junto: quem cuida pode não ser quem fez. */
	| { tipo: "cuidar"; obra: ObraDaEquipe & { campo: CampoDaVila } }
	/** Conferir bloco a bloco uma obra pronta, e consertar o que um creeper ou a pressa deixou errado. */
	| { tipo: "vistoriar"; obra: ObraDaEquipe }
);
/** O que este Golem aceita. O chefe só entrega o que estiver aqui: uma tarefa nova entra nesta lista e em `lerTarefa`. */
/**
 * O que decide se ele se fecha no chão ao escurecer. Entre largar uma tarefa e começar a outra ele não faz nada: ali o guia
 * do mutirão se fechou até clarear, com as camas no baú ao lado. A ordem já recebida vale desde que chega.
 */
export const servicoDaNoite = (itens: readonly Trabalho[], fazendo: number | undefined): Trabalho["tarefa"] | undefined =>
	(itens.find((x) => x.tarefa.tipo === "dormir" && x.tarefa.lugar) ?? itens.find((x) => x.id === fazendo))?.tarefa;

export const SABE = ["erguer", "juntar", "olhar", "iluminar", "equipar", "cuidar", "arrumar", "dormir", "vistoriar", "mutirao", "morar"] as const;

export interface EntregaDoGolem {
	chave: string;
	estado: "fazendo" | "pronto" | "falhou";
	motivo?: string;
	/** Cresce a cada passo que dá certo. Parado por muito tempo, ele travou. */
	passos: number;
	/** Só nas obras: o que outro precisa para continuar dali. */
	obra?: { certos: number; total: number; limpo: boolean; comecou?: number };
	/** Depois de erguer ou vistoriar: quantos blocos continuam errados, e os primeiros deles. Ausente: ninguém conferiu. */
	vistoria?: { erros: number; amostra: string[] };
	/** Só em `olhar`, depois de pronto: o chão e a madeira que mais há por ali. */
	relevo?: Relevo;
	madeira?: string;
	/** Outros lugares que ele já viu e parecem planos, se este não servir. */
	planos?: Pos[];
}

export interface BauVisto { onde: string; visto: number; itens: Record<string, number> }

export interface RetratoDaEquipe {
	nome: string;
	sabe: readonly string[];
	/** Sem pedido nenhum, nem do chefe nem dos donos, e sem ordem de parar. */
	livre: boolean;
	pausado: boolean;
	atividade: string;
	onde?: Pos & { dimensao: string };
	entregas: EntregaDoGolem[];
	/** O que há nos baús da equipe, até onde ele sabe. */
	estoque: Record<string, number>;
	/** O mesmo, baú por baú, com a hora da última visita que ele conhece. Vazio: o baú saiu dali. */
	baus?: BauVisto[];
	/** O que falta a ele para trabalhar bem. `cama`: onde renasce, se já armou uma. `relento`: quantos baús da equipe ele sabe que estão sem teto. */
	tem?: { cama?: Pos; camaNaMao: boolean; semFerro: string[]; pilhas?: number; relento?: number };
	corpo?: { vida: number; fome: number };
	/** O que leva na mochila. */
	leva?: Record<string, number>;
	/** Quando morreu e como, no último dia do jogo ou pouco mais. */
	mortes?: { quando: number; como: string; onde?: Pos }[];
	/** O creeper que explodiu perto dele e não o matou, na última meia hora. */
	explosoes?: { quando: number; onde: Pos }[];
	/** Ausente quando ele não sabe a hora. `falta`: ms até anoitecer. `clareia`: ms até o sol nascer. */
	hora?: { noite: boolean; falta: number; clareia?: number };
	/** Segura o lugar de um colega longe de casa, ou foi em casa enquanto um colega segura o seu. `noite`: até clarear. */
	posto?: { com: string; papel: "guarda" | "fora"; noite?: true };
	/** O que está indo buscar no mundo agora. */
	busca?: string;
	/** Fechado no chão, parado ou trabalhando por túnel. */
	fechado?: boolean;
	/** Do que só há em certos lugares, o mais perto da vila que a equipe conhece. */
	fontes?: OndeHa[];
	/** O que a equipe já viu em volta da vila, em poucas linhas, para a IA do chefe. */
	mapa?: string[];
}

/** O lado da equipe na porta local. */
export interface PortaDaEquipe {
	retrato(): Promise<RetratoDaEquipe>;
	receber(tarefa: TarefaDeEquipe): void;
	/** Larga a tarefa, ou esquece a que já terminou. */
	soltar(chave: string): void;
	/** O dormitório ou o armazém ficou de pé: quem está na rua não pode voltar com as coisas para o lugar de antes. */
	mudarBaus(baus: LugarDeBau[]): void;
}

/** Até onde vale andar atrás de um terreno melhor. */
const LONGE_DEMAIS = 220;
/** Até quando uma morte ainda diz algo ao chefe. */
const MORTE_RECENTE = 30 * 60_000;
/** O diário e o mapa anotam a mesma morte com pouca diferença. */
const MESMA_MORTE = 5000;
const FONTES_VALEM = 60_000;
/** A notícia de um baú tirado do lugar chega a todos bem antes disto. */
const SAIU_HA_POUCO = 120_000;

type Registro = Omit<EntregaDoGolem, "relevo" | "madeira" | "planos" | "obra" | "vistoria"> & { trabalho: number; obra?: number };
const NOME = "equipe";
/** Onde fica, na memória dele, o lugar dos baús de todos. */
export const ESTOQUE_DA_EQUIPE = "estoque da equipe";
const relevoDe = (chave: string) => `equipe:relevo:${chave}`;
const GUARDADAS = 20;

/** As tarefas que vieram do chefe: entram na fila como as outras, e o andamento delas fica anotado para ele ler. */
export class TarefasDaEquipe {
	readonly #ctx: Contexto;
	readonly #fila: Fila;
	readonly #obras: Obras;
	readonly #dono: Dono;
	readonly #elos: Elos | undefined;
	#registros: Registro[];

	constructor(o: { ctx: Contexto; fila: Fila; obras: Obras; dono: Dono; elos: Elos | undefined }) {
		this.#ctx = o.ctx;
		this.#fila = o.fila;
		this.#obras = o.obras;
		this.#dono = o.dono;
		this.#elos = o.elos;
		this.#registros = o.ctx.memoria.guardado<Registro[]>(NOME) ?? [];
		if (o.elos) o.elos.terras = o.ctx.memoria.guardado<Caixa[]>("terras") ?? [];
	}

	receber(t: TarefaDeEquipe): void {
		if (this.#registros.some((r) => r.chave === t.chave)) return;
		const { memoria } = this.#ctx;
		if (t.vila) {
			for (const c of t.vila.obras) proteger(this.#ctx, c);
			memoria.guardar("terras", t.vila.terras);
			if (t.vila.baus) memoria.guardar(ESTOQUE_DA_EQUIPE, t.vila.baus);
			if (this.#elos) this.#elos.terras = t.vila.terras;
		}
		const entrar = (tarefa: Trabalho["tarefa"]) => this.#fila.entrar(this.#dono, t.texto, tarefa, "terminal");
		let trabalho: Trabalho;
		if (t.tipo === "erguer") {
			const obra = this.#obras.receber(this.#dono, t.obra);
			trabalho = entrar({ tipo: "construir", pedido: {} });
			trabalho.obra = obra.id;
		} else if (t.tipo === "vistoriar") {
			const obra = this.#obras.receberVistoria(this.#dono, t.obra);
			trabalho = entrar({ tipo: "reparar", nome: t.obra.nome });
			trabalho.obra = obra.id;
		} else if (t.tipo === "iluminar") {
			const obra = this.#obras.receberLuz(this.#dono, t.luz);
			trabalho = entrar({ tipo: "construir", pedido: obra.pedido });
			trabalho.obra = obra.id;
		} else if (t.tipo === "cuidar") {
			this.#obras.receberCampo(this.#dono, t.obra);
			// Com um cercado de vacas e outro de ovelhas, o mais perto dele podia ser o errado.
			trabalho = entrar({ tipo: "cuidar", de: t.obra.campo, onde: t.obra.origem });
		} else if (t.tipo === "equipar") {
			if (t.nova) memoria.guardar("cama", null);
			trabalho = entrar({ tipo: "equipar", itens: t.itens, camas: t.camas });
		} else if (t.tipo === "morar") trabalho = entrar({ tipo: "equipar", itens: [], camas: [t.cama], pronta: true, ...(t.rumo ? { rumo: t.rumo } : {}) });
		else if (t.tipo === "arrumar") trabalho = entrar({ tipo: "arrumar", baus: t.baus, ...(t.soEsvaziar ? { soEsvaziar: true } : {}) });
		else if (t.tipo === "dormir") trabalho = entrar({ tipo: "dormir", ...(t.lugar ? { lugar: t.lugar } : {}) });
		else trabalho = entrar(t.tipo === "juntar" ? { tipo: "abastecer", item: t.item, quantidade: t.quantidade, baus: t.baus, ...(t.longe ? { longe: true } : {}), ...(t.rumo ? { rumo: t.rumo } : {}), ...(t.tambem?.length ? { tambem: t.tambem } : {}) } : { tipo: "olhar", centro: t.centro, raio: t.raio });
		trabalho.equipe = t.chave;
		this.#fila.salvar();
		this.#registros.push({ chave: t.chave, estado: "fazendo", passos: 0, trabalho: trabalho.id, ...(trabalho.obra === undefined ? {} : { obra: trabalho.obra }) });
		for (const r of this.#registros.splice(0, this.#registros.length - GUARDADAS)) memoria.guardar(relevoDe(r.chave), null);
		this.#salvar();
	}

	mudarBaus(baus: LugarDeBau[]): void {
		this.#ctx.memoria.guardar(ESTOQUE_DA_EQUIPE, baus);
		for (const { equipe, tarefa } of this.#fila.itens) if (equipe !== undefined && tarefa.tipo === "abastecer") tarefa.baus = baus;
		this.#fila.salvar();
	}

	/** Devolve o trabalho que saiu da fila, para quem o estiver fazendo parar. */
	soltar(chave: string): Trabalho | undefined {
		const t = this.#fila.itens.find((x) => x.equipe === chave);
		if (t) {
			this.#fila.sair(t.id);
			this.#obras.parar(t.obra);
		}
		this.#registros = this.#registros.filter((r) => r.chave !== chave);
		this.#ctx.memoria.guardar(relevoDe(chave), null);
		this.#salvar();
		return t;
	}

	andou(t: Trabalho): void {
		const r = this.#de(t);
		if (r) r.passos++;
	}

	/** Com `motivo`, não deu certo. */
	terminou(t: Trabalho, motivo?: string): void {
		const r = this.#de(t);
		if (!r) return;
		r.estado = motivo === undefined ? "pronto" : "falhou";
		if (motivo !== undefined) r.motivo = motivo;
		this.#salvar();
	}

	guardarRelevo(t: Trabalho, relevo: Relevo, madeira: string, dimensao: string): void {
		if (t.equipe === undefined || t.tarefa.tipo !== "olhar") return;
		const { centro } = t.tarefa, planos = [...lugaresPlanos(dimensao, centro, LONGE_DEMAIS, 8), ...terraFirme(this.#ctx, dimensao, centro, LONGE_DEMAIS, 4)];
		this.#ctx.memoria.guardar(relevoDe(t.equipe), { relevo, madeira, planos });
	}

	entregas(): EntregaDoGolem[] {
		return this.#registros.map(({ trabalho, obra: id, ...r }): EntregaDoGolem => {
			// Um dono pode ter cancelado o pedido pela fila.
			if (r.estado === "fazendo" && !this.#fila.itens.some((t) => t.id === trabalho)) r = { ...r, estado: "falhou", motivo: "cancelada por um dono" };
			const o = this.#obras.achar(id);
			const visto = r.estado === "pronto" ? this.#ctx.memoria.guardado<Pick<EntregaDoGolem, "relevo" | "madeira" | "planos"> | null>(relevoDe(r.chave)) : undefined;
			return {
				...r,
				...(o ? { obra: { certos: o.certos ?? 0, total: o.total ?? o.projeto?.blocos.length ?? 0, limpo: o.limpo ?? false, ...(o.comecou ? { comecou: o.comecou } : {}) } } : {}),
				...(r.estado === "pronto" && o?.vistoria?.erros !== undefined ? { vistoria: { erros: o.vistoria.erros, amostra: o.vistoria.amostra ?? [] } } : {}),
				...visto,
			};
		});
	}

	/** Como ele está, para o chefe perceber quem precisa de ajuda. */
	async sinais(e: Estado): Promise<Pick<RetratoDaEquipe, "corpo" | "leva" | "mortes" | "explosoes" | "hora" | "fechado" | "fontes" | "mapa">> {
		const agora = Date.now();
		await acertarRelogio(this.#ctx);
		const noite = eNoite(this.#ctx, agora);
		const itens = await tenho(this.#ctx).catch(() => undefined);
		const mortes = diario(this.#ctx.memoria).filter((a) => a.tipo === "morte" && a.quando > agora - MORTE_RECENTE);
		const lugares = mortes.length > 0 ? this.#ctx.memoria.todos("acontecimento").filter((l) => l.chave === "morte") : [];
		const ondeFoi = (quando: number) => { const l = lugares.find((x) => Math.abs(x.vistoUltimo - quando) < MESMA_MORTE); return l ? { onde: { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) } } : {}; };
		const explosoes = this.#ctx.memoria.todos("acontecimento").filter((l) => l.chave === "explosao" && l.vistoUltimo > agora - MORTE_RECENTE).map((l) => ({ quando: l.vistoUltimo, onde: { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) } }));
		return {
			...(explosoes.length > 0 ? { explosoes } : {}),
			corpo: { vida: Math.round(e.vida), fome: e.fome }, ...(itens ? { leva: Object.fromEntries(itens) } : {}),
			mortes: mortes.map((a) => ({ quando: a.quando, como: a.texto, ...ondeFoi(a.quando) })),
			...(noite === undefined ? {} : { hora: { noite, falta: faltaParaNoite(this.#ctx, agora) ?? 0, clareia: faltaClarear(this.#ctx, agora) ?? 0 } }),
			fechado: await fechadoNoChao(this.#ctx, e).catch(() => false), ...this.#doMundo(e, agora),
		};
	}

	#sabidas: { ate: number; fontes: OndeHa[]; mapa: string[] } | undefined;
	/** O chefe pergunta a cada dois segundos, e isto muda devagar. */
	#doMundo(e: Estado, agora: number): { fontes: OndeHa[]; mapa: string[] } {
		if ((this.#sabidas?.ate ?? 0) <= agora) {
			const [bau] = this.#ctx.memoria.guardado<Pos[]>(ESTOQUE_DA_EQUIPE) ?? [];
			const daqui = { ...(bau ?? e), dimensao: "overworld" };
			this.#sabidas = { ate: agora + FONTES_VALEM, fontes: ondeHa(this.#ctx, daqui), mapa: resumoDoMapa(this.#ctx, daqui) };
		}
		const { fontes, mapa } = this.#sabidas!;
		return { fontes, mapa };
	}

	estoque(dimensao: string): Record<string, number> {
		const soma: Record<string, number> = {};
		for (const b of meusBaus(this.#ctx, dimensao)) for (const [i, n] of itensDoBau(b)) soma[i] = (soma[i] ?? 0) + n;
		return soma;
	}

	bausVistos(dimensao: string): BauVisto[] {
		const agora = Date.now();
		const sairam = this.#ctx.memoria.todos("bau", dimensao).filter((l) => l.esgotado && agora - l.vistoUltimo < SAIU_HA_POUCO);
		return [...meusBaus(this.#ctx, dimensao).map((b) => ({ onde: chave(b), visto: b.vistoUltimo, itens: Object.fromEntries(itensDoBau(b)) })),
			...sairam.map((l) => ({ onde: chave(l), visto: l.vistoUltimo, itens: {} }))];
	}

	#de(t: Trabalho): Registro | undefined {
		return t.equipe === undefined ? undefined : this.#registros.find((r) => r.chave === t.equipe);
	}
	#salvar(): void {
		this.#ctx.memoria.guardar(NOME, this.#registros);
	}
}

// --- o que chega pela porta ------------------------------------------------------

/** A tarefa não faz sentido. Nada dela é aproveitado. */
export class TarefaRecusada extends Error {}
const recusar = (motivo: string): never => { throw new TarefaRecusada(motivo); };
const objeto = (x: unknown, nome: string): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : recusar(`${nome} não é um objeto`));
const lista = (x: unknown, nome: string, max: number): unknown[] => (Array.isArray(x) && x.length <= max ? x : recusar(`${nome} não é uma lista de até ${max}`));
const palavra = (x: unknown, nome: string, max = 120): string => (typeof x === "string" && x.length > 0 && x.length <= max && !/\p{Cc}/u.test(x) ? x : recusar(`${nome} não é um texto de até ${max} letras`));
const inteiro = (x: unknown, nome: string, min: number, max: number): number => (Number.isInteger(x) && (x as number) >= min && (x as number) <= max ? x as number : recusar(`${nome} não é um inteiro de ${min} a ${max}`));
const JOGADOR = /^\w{3,16}$/;
const ID = /^[a-z0-9_]+$/;
const id = (x: unknown, nome: string) => { const p = palavra(x, nome, 64); return ID.test(p) ? p : recusar(`${nome} não é um id do jogo`); };

const BORDA = 30_000_000;
function lugar(x: unknown, nome: string, limite = BORDA): Pos {
	const o = objeto(x, nome);
	return { x: inteiro(o.x, `${nome}.x`, -limite, limite), y: inteiro(o.y, `${nome}.y`, -limite, limite), z: inteiro(o.z, `${nome}.z`, -limite, limite) };
}
const caixa = (x: unknown): Caixa => {
	const o = objeto(x, "caixa");
	return { dimensao: id(o.dimensao, "dimensão"), min: lugar(o.min, "min"), max: lugar(o.max, "max") };
};

/** O maior lado de uma obra da vila, e quantos blocos ela pode ter. */
const LADO = 64;
const BLOCOS = 20_000;

function lerProjeto(x: unknown): Projeto {
	const o = objeto(x, "projeto");
	const tamanho = lugar(o.tamanho, "tamanho", 256);
	if (Math.min(tamanho.x, tamanho.y, tamanho.z) < 1 || Math.max(tamanho.x, tamanho.z) > LADO) recusar(`o projeto precisa ter de 1 a ${LADO} blocos de lado`);
	const dentro = (p: Pos) => p.x >= 0 && p.y >= 0 && p.z >= 0 && p.x < tamanho.x && p.y < tamanho.y && p.z < tamanho.z;
	const blocos = lista(o.blocos, "blocos", BLOCOS).map((b): BlocoDoProjeto => {
		const estado = palavra(objeto(b, "bloco").estado, "estado", 200);
		const p = lugar(b, "bloco", 256);
		if (!dentro(p)) recusar("há um bloco fora do tamanho do projeto");
		try {
			lerEstado(estado);
			itemDe(estado);
		} catch (e) {
			recusar((e as Error).message);
		}
		return { ...p, estado };
	});
	if (blocos.length === 0) recusar("o projeto não tem blocos");
	const entrada = objeto(o.entrada, "entrada");
	const rumo = RUMOS.find((r) => r === entrada.rumo) ?? recusar("a entrada precisa de rumo");
	return {
		nome: palavra(o.nome, "nome do projeto"), estilo: palavra(o.estilo, "estilo"), tamanho, blocos,
		vazios: lista(o.vazios, "vazios", BLOCOS * 2).map((v) => lugar(v, "vazio", 256)), entrada: { ...lugar(entrada, "entrada", 256), rumo },
	};
}

function pedaco(x: unknown, nome: string): Caixa2 {
	const a = objeto(x, nome);
	return { x: inteiro(a.x, `${nome}.x`, -BORDA, BORDA), z: inteiro(a.z, `${nome}.z`, -BORDA, BORDA), largura: inteiro(a.largura, `largura de ${nome}`, 1, 192), fundo: inteiro(a.fundo, `fundo de ${nome}`, 1, 192) };
}

function lerObra(x: unknown): ObraDaEquipe {
	const o = objeto(x, "obra");
	const chao = objeto(o.chao, "chão");
	const largura = inteiro(chao.largura, "largura do chão", 1, LADO * 2);
	const alturas = lista(chao.alturas, "alturas", LADO * LADO * 4).map((y) => inteiro(y, "altura", -4096, 4096));
	if (alturas.length % largura !== 0) recusar("o chão não fecha um retângulo");
	return {
		chave: palavra(o.chave, "chave da obra", 64), nome: palavra(o.nome, "nome da obra"), dimensao: id(o.dimensao, "dimensão"), projeto: lerProjeto(o.projeto), origem: lugar(o.origem, "origem"),
		alicerce: lista(o.alicerce, "alicerce", BLOCOS).map((a) => lugar(a, "alicerce", 256)), chao: { x: inteiro(chao.x, "chão.x", -BORDA, BORDA), z: inteiro(chao.z, "chão.z", -BORDA, BORDA), largura, alturas },
		...(o.volta === undefined ? {} : { volta: lista(o.volta, "volta", 4000).map((a) => lugar(a, "volta", 256)) }),
		...(o.campo === undefined ? {} : { campo: TIPOS_DE_CAMPO.find((c) => c === o.campo) ?? recusar("esse campo não existe") }),
		...(o.bicho === undefined ? {} : { bicho: typeof o.bicho === "string" && Object.hasOwn(ISCAS, o.bicho) ? o.bicho : recusar("esse bicho não se cria") }),
		...(o.subsolo === undefined ? {} : { subsolo: lista(o.subsolo, "subsolo", 4).map((c) => pedaco(c, "subsolo")) }),
		...(o.limpo === true ? { limpo: true } : {}), ...(typeof o.comecou === "number" && Number.isFinite(o.comecou) ? { comecou: o.comecou } : {}),
	};
}

function lerLuz(x: unknown): LuzDaEquipe {
	const o = objeto(x, "luz");
	return {
		chave: palavra(o.chave, "chave da luz", 64), nome: palavra(o.nome, "nome da luz"), dimensao: id(o.dimensao, "dimensão"), y: inteiro(o.y, "y", -4096, 4096),
		area: pedaco(o.area, "área"),
		...(o.poste === undefined ? {} : { poste: id(o.poste, "madeira do poste") }),
		...(o.canteiros === undefined ? {} : { canteiros: lista(o.canteiros, "canteiros", 200).map((c) => pedaco(c, "canteiro")) }),
	};
}

function lerBau(x: unknown): LugarDeBau {
	const o = objeto(x, "baú"), frente = RUMOS.find((r) => r === o.frente);
	return { ...lugar(x, "baú"), ...(o.outra === undefined ? {} : { outra: lugar(o.outra, "outra metade do baú") }), ...(frente ? { frente } : {}), ...(o.armazem === true ? { armazem: true } : {}) };
}

/** Confere cada campo: nada do que chega pela porta vai para a memória sem passar por aqui. */
export const lerBaus = (x: unknown): LugarDeBau[] => lista(x, "baús", 64).map(lerBau);

export function lerTarefa(x: unknown): TarefaDeEquipe {
	const o = objeto(x, "tarefa");
	const vila = o.vila === undefined ? undefined : objeto(o.vila, "vila");
	const base = {
		chave: palavra(o.chave, "chave", 64), texto: palavra(o.texto, "texto"),
		...(vila ? { vila: { obras: lista(vila.obras, "obras da vila", 200).map(caixa), terras: lista(vila.terras, "terras", 200).map(caixa), ...(vila.baus === undefined ? {} : { baus: lista(vila.baus, "baús da vila", 64).map(lerBau) }) } } : {}),
	};
	switch (o.tipo) {
		case "erguer":
		case "vistoriar": return { ...base, tipo: o.tipo, obra: lerObra(o.obra) };
		case "iluminar": return { ...base, tipo: "iluminar", luz: lerLuz(o.luz) };
		case "cuidar": {
			const obra = lerObra(o.obra);
			return { ...base, tipo: "cuidar", obra: { ...obra, campo: obra.campo ?? recusar("só se cuida de um campo") } };
		}
		case "juntar": return { ...base, tipo: "juntar", item: id(o.item, "item"), quantidade: inteiro(o.quantidade, "quantidade", 1, 1024), baus: lista(o.baus, "baús", 64).map(lerBau), ...(o.longe === true ? { longe: true } : {}), ...(o.rumo === undefined ? {} : { rumo: lugar(o.rumo, "rumo") }), ...(o.tambem === undefined ? {} : { tambem: lista(o.tambem, "também", 6).map((x) => { const f = objeto(x, "também"); return { item: id(f.item, "item"), quantidade: inteiro(f.quantidade, "quantidade", 1, 256) }; }) }) };
		case "equipar": return { ...base, tipo: "equipar", itens: lista(o.itens, "itens", 12).map((i) => id(i, "item")), camas: lista(o.camas, "camas", 16).map((c) => lugar(c, "cama")), ...(o.nova === true ? { nova: true } : {}) };
		case "morar": return { ...base, tipo: "morar", cama: lugar(o.cama, "cama"), ...(o.rumo === undefined ? {} : { rumo: RUMOS.find((r) => r === o.rumo) ?? recusar("o rumo da cama não existe") }) };
		case "arrumar": return { ...base, tipo: "arrumar", baus: lista(o.baus, "baús", 64).map(lerBau), ...(o.soEsvaziar === true ? { soEsvaziar: true } : {}) };
		case "dormir": {
			const l = o.lugar === undefined ? undefined : objeto(o.lugar, "lugar de dormir");
			return { ...base, tipo: "dormir", ...(l ? { lugar: { cama: lugar(l.cama, "cama"), armar: lista(l.armar, "camas por armar", 16).map((c) => lugar(c, "cama")), ...(l.junto === undefined ? {} : { junto: JOGADOR.test(palavra(l.junto, "colega", 16)) ? l.junto as string : recusar("o colega não tem nome de jogador") }) } } : {}) };
		}
		case "olhar": return { ...base, tipo: "olhar", centro: lugar(o.centro, "centro"), raio: inteiro(o.raio, "raio", 1, 96) };
		default: return recusar("não sei fazer esse tipo de tarefa");
	}
}
