import { createHash } from "node:crypto";
import { type Cerebro, type Oficina, SemIA } from "@golem/cerebro";
import { acabar, bausDoProjeto, type Caixa2, completar, desenhar, deslocarBau, ehDormitorio, type FaseDaObra, gerar, type Luxos, materiais, MODELOS, type Obra, paraPng, type PedidoDeObra, plantaDoEstilo, type Projeto, projetoDaMina, projetoDoCampo, type TipoDeCampo, validar, type Vista } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { alongarMina, avancarObra, type Campo, cercaDe, comecarMina, type Contexto, cuidarDaLavoura, cuidarDoBosque, cuidarDoRebanho, descreverMina, desproteger, distancia, escolherTerreno, eNoite, ESPACOS_DO_BAU, Falha, itensDoBau, lembrarCerca, temCerca, marcarMeu, type MeiosDaObra, meusBaus, type Mina, minaAcabada, noPlano, prepararLuz, prepararPlano, reservaDaObra, texto, trabalharNaMina, voltarDaMina } from "@golem/habilidades";
import { preferencias } from "@golem/memoria";
import { Planejador, SemPlano } from "@golem/planejador";
import type { LuzDaEquipe, ObraDaEquipe } from "./equipe.ts";
import type { Dono, Trabalho } from "./fila.ts";
import { combinaComObra } from "./lugares.ts";
import { comArtigo, nomeDaObra, nomeEmPortugues } from "./nomes.ts";
import type { Plantas } from "./plantas.ts";
import { vistoriarObra } from "./vistoria.ts";

/** Tudo o que faz uma obra andar. Os testes trocam o que precisam. */
export interface Ferramentas extends Oficina {
	completar: typeof completar;
	plantaDoEstilo: typeof plantaDoEstilo;
	escolherTerreno: typeof escolherTerreno;
	avancarObra: typeof avancarObra;
	cuidarDaLavoura: typeof cuidarDaLavoura;
	cuidarDoBosque: typeof cuidarDoBosque;
	cuidarDoRebanho: typeof cuidarDoRebanho;
	trabalharNaMina: typeof trabalharNaMina;
	voltarDaMina: typeof voltarDaMina;
	prepararLuz: typeof prepararLuz;
	prepararPlano: typeof prepararPlano;
	vistoriarObra: typeof vistoriarObra;
}
const REAIS: Ferramentas = { completar, plantaDoEstilo, gerar, validar, desenhar, paraPng, vistoriarObra, escolherTerreno, avancarObra, cuidarDoBosque, cuidarDaLavoura, cuidarDoRebanho, trabalharNaMina, voltarDaMina, prepararLuz, prepararPlano };

/**
 * `frase`: como foi pedida, para o Arquiteto. `avisada`: quem pediu já sabe que ela espera a aprovação.
 * `erguida`: num campo, a cerca já está de pé e falta plantar ou trazer os bichos.
 * `equipe`: é de uma vila, e só um Golem mexe nela por vez. `recado`: o que falta contar a quem pediu.
 * `area`: num serviço de terreno, onde ele é feito. `luz`: o que já se fez para clarear, e de que é o poste.
 * `vistoria`: numa obra da vila, o que a última conferência deixou por consertar. `so`: já estava de pé, e ele só veio conferir.
 */
export type ObraGuardada = Campo & Mina & {
	frase: string; avisada?: boolean; erguida?: boolean; equipe?: string; recado?: string; area?: Caixa2; poste?: string; canteiros?: Caixa2[];
	luz?: { voltas: number; tochas: number; antes: number; sobrou: number };
	vistoria?: { so?: true; acabou?: true; erros?: number; amostra?: string[] };
};
type Desenho = Pick<Obra, "projeto" | "alicerce" | "chao" | "volta">;
type Onde = Pos & { dimensao: string };

/** Dono das obras que ele faz por conta própria. */
export const ELE_MESMO: Dono = { nome: "Golem", uuid: "golem" };

/** Tentar de novo daria no mesmo. */
export class ObraInviavel extends Falha {}

const MUITOS_BLOCOS = 700;
const LADO_GRANDE = 20;
/** Juntar material também leva tempo, mas não tanto. */
const PACIENCIA = 60 * 60_000;
/** Lado da área, quando ninguém diz. A luz passa um pouco das obras que houver ali. */
const LADO_DA_LUZ = 33;
/** Um conserto pequeno que não acaba nisto espera material: fica para a próxima vistoria. */
const PRAZO_DO_CONSERTO = 15 * 60_000;
const LADO_DO_PLANO = 16;
const EM_VOLTA = 8;
const MAIOR_LUZ = 128;
/** Quantas vezes se olha de novo se sobrou escuro. */
const VOLTAS_DA_LUZ = 4;
/** Parte das tochas da volta que precisa ter dado certo para valer outra. */
const RENDEU = 0.3;
/** Quanto dura um turno na mina, quando alguém pede. O resto ele cava nas horas vagas. */
const TURNO_NA_MINA = 20 * 60_000;
/** Até olhar de novo a mina, com a última fornada no fogo ou com os baús cheios. */
const FOGO_DA_MINA = 3 * 60_000;
const BAUS_CHEIOS = 30 * 60_000;
/** Abaixo da casa ele já está dentro da mina. */
const DENTRO_DA_MINA = 3;
/** Entre uma tentativa e outra, quando o aviso não saiu. */
const AVISAR_DE_NOVO = 10_000;
const MADEIRAS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar"];
const FASES: Readonly<Record<FaseDaObra | "parada", string>> = { projetando: "fazendo o projeto", "esperando-ok": "esperando aprovação", erguendo: "erguendo", pronta: "pronta", parada: "parada" };

export const porcento = (o: Obra) => (o.total ? Math.floor((100 * (o.certos ?? 0)) / o.total) : undefined);

/** As construções pedidas pelos donos: do desenho, feito ao lado do trabalho, até os reparos. */
export class Obras {
	readonly #ctx: Contexto;
	readonly #ferramentas: Ferramentas;
	readonly #cerebro: Cerebro | undefined;
	readonly #principal: Dono | undefined;
	readonly #plantas: Plantas | undefined;
	/** Chamada quando há o que fazer com um projeto, ou quando ele não deu certo. */
	readonly #acordar: () => void;
	/** Avisos saindo agora, ou que não saíram: quando tentar de novo. */
	readonly #avisando = new Map<number, number>();
	readonly #itens = new Map<number, ObraGuardada>();
	#proximo = 1;
	/** Tempo de trabalho desde o último bloco certo. */
	readonly #semAvanco = new Map<number, { certos: number; ms: number }>();
	readonly #desenhando = new Map<number, AbortController>();
	/** O conserto em curso de cada obra. `obra` ausente: já foi feito, e falta conferir. */
	readonly #consertos = new Map<number, { desde: number; obra?: Obra }>();
	readonly #semProjeto = new Map<number, string>();
	/** O último desenho gravado de cada obra. É grande, e só vai para o disco de novo se for trocado. */
	readonly #gravado = new Map<number, Desenho>();
	readonly #previas = new WeakMap<Projeto, Map<Vista, Buffer>>();
	readonly #versoes = new WeakMap<Projeto, string>();

	constructor(o: { ctx: Contexto; ferramentas?: Partial<Ferramentas> | undefined; cerebro?: Cerebro | undefined; principal: Dono | undefined; plantas?: Plantas | undefined; acordar: () => void }) {
		this.#ctx = o.ctx;
		this.#ferramentas = { ...REAIS, ...o.ferramentas };
		this.#cerebro = o.cerebro;
		this.#principal = o.principal;
		this.#plantas = o.plantas;
		this.#acordar = o.acordar;
		const { memoria } = o.ctx;
		const salvo = memoria.guardado<{ ids: number[]; proximo: number }>("obras");
		this.#proximo = salvo?.proximo ?? 1;
		for (const id of salvo?.ids ?? []) {
			const leve = memoria.guardado<ObraGuardada | null>(`obra:${id}`);
			if (!leve) continue;
			const desenho = memoria.guardado<Desenho | null>(`obra:${id}:desenho`) ?? {};
			this.#itens.set(id, { ...leve, ...desenho });
			this.#gravado.set(id, desenho);
		}
	}

	/** Ao abrir: esquece o que nem começou e ninguém mais pede, e volta a desenhar o que falta. */
	retomar(fila: readonly Trabalho[]): void {
		for (const o of this.lista) {
			const pedida = fila.some((t) => t.obra === o.id);
			if (!pedida && o.comecou === undefined) this.parar(o.id);
			else if (pedida && !o.projeto && !o.pedido.terreno) this.#projetar(o);
			else if (pedida) this.#pedirAprovacao(o);
		}
	}

	/** Da mais nova para a mais antiga. */
	get lista(): ObraGuardada[] {
		return [...this.#itens.values()].reverse();
	}

	achar(id: number | undefined): ObraGuardada | undefined {
		return id === undefined ? undefined : this.#itens.get(id);
	}

	pode(quem: Dono, o: Obra): boolean {
		return o.dono === quem.uuid || quem.uuid === this.#principal?.uuid;
	}

	/** Registra o pedido e já começa a desenhar, mesmo que ele esteja ocupado com outra coisa. */
	criar(autor: Dono, pedido: PedidoDeObra, frase: string, onde: Onde): ObraGuardada {
		pedido = this.#variar(pedido);
		const base = nomeDaObra(pedido);
		const usados = new Set(this.lista.map((o) => o.nome));
		let nome = base;
		for (let i = 2; usados.has(nome); i++) nome = `${base} ${i}`;
		const { dimensao, x, y, z } = onde;
		const o: ObraGuardada = {
			id: this.#proximo++, dono: autor.uuid, nomeDoDono: autor.nome, nome, pedido, frase, fase: "projetando", desenho: "estilo",
			perto: { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }, dimensao,
		};
		this.#itens.set(o.id, o);
		this.#gravarLista();
		this.salvar(o);
		// Para mexer no terreno é preciso estar lá e olhar.
		if (!pedido.terreno) this.#projetar(o);
		return o;
	}

	/** Quem pede duas casas rústicas sem dizer quais recebe duas diferentes. */
	#variar(p: PedidoDeObra): PedidoDeObra {
		if (p.estilo !== "rustico" || p.modelo || p.parede || p.andares) return p;
		const servem = MODELOS.filter((modelo) => modelo !== "celeiro" && modelo !== "armazem" && completar({ modelo }).tamanho === completar(p).tamanho);
		const feitas = (modelo: string) => this.lista.filter((o) => o.pedido.modelo === modelo).length;
		return { ...p, modelo: servem.reduce((a, b) => (feitas(b) < feitas(a) ? b : a)) };
	}

	/** Uma obra da equipe, já com projeto e lugar. A que ele largou no meio é a mesma, e continua de onde parou. */
	receber(autor: Dono, { chave, campo, bicho, ...dados }: ObraDaEquipe): ObraGuardada {
		const antes = this.lista.find((o) => o.equipe === chave);
		const { limpo } = { limpo: antes?.limpo, ...dados };
		const o: ObraGuardada = {
			...dados, id: antes?.id ?? this.#proximo++, equipe: chave, dono: autor.uuid, nomeDoDono: autor.nome, pedido: { ...(campo ? { campo } : {}), ...(bicho ? { bicho } : {}) }, frase: dados.nome, fase: "erguendo", desenho: "estilo",
			perto: dados.origem, ...(limpo ? { limpo } : {}), ...(antes?.mina ? { mina: antes.mina } : {}),
		};
		this.#itens.set(o.id, o);
		this.#gravarLista();
		this.#comecar(o);
		this.salvar(o);
		return o;
	}

	/** Uma obra da vila já de pé, para conferir e consertar. O que ele anotou dela continua valendo. */
	receberVistoria(autor: Dono, obra: ObraDaEquipe): ObraGuardada {
		const antes = this.lista.find((o) => o.equipe === obra.chave);
		const o = this.receber(autor, { ...obra, limpo: true });
		Object.assign(o, { ...antes, ...o, terminou: antes?.terminou ?? Date.now(), vistoria: { so: true } });
		this.#consertos.delete(o.id);
		this.salvar(o);
		return o;
	}

	/** Um campo da vila que já está pronto, para cuidar. Quem o fez continua com o que anotou dele. */
	receberCampo(autor: Dono, obra: ObraDaEquipe): ObraGuardada {
		const antes = this.lista.find((o) => o.equipe === obra.chave);
		if (antes?.terminou !== undefined && antes.fase === "pronta") return antes;
		const o = this.receber(autor, obra);
		o.fase = "pronta";
		o.terminou = Date.now();
		this.salvar(o);
		return o;
	}

	/** A luz da vila, que se mede quando as obras já estão de pé. */
	receberLuz(autor: Dono, { chave, y, area, poste, ...dados }: LuzDaEquipe): ObraGuardada {
		const antes = this.lista.find((o) => o.equipe === chave);
		const o: ObraGuardada = {
			...dados, id: antes?.id ?? this.#proximo++, equipe: chave, dono: autor.uuid, nomeDoDono: autor.nome, pedido: { terreno: "luz" }, frase: dados.nome, fase: "projetando", desenho: "estilo",
			area, ...(poste ? { poste } : {}), perto: { x: area.x + Math.floor(area.largura / 2), y, z: area.z + Math.floor(area.fundo / 2) },
		};
		this.#itens.set(o.id, o);
		this.#gravarLista();
		this.salvar(o);
		return o;
	}

	salvar(o: ObraGuardada): void {
		// Cancelada enquanto ele trabalhava nela.
		if (this.#itens.get(o.id) !== o) return;
		const { memoria } = this.#ctx;
		const { projeto, alicerce, chao, volta, ...leve } = o;
		const antes = this.#gravado.get(o.id);
		if (projeto !== antes?.projeto || alicerce !== antes?.alicerce || chao !== antes?.chao || volta !== antes?.volta) {
			const desenho: Desenho = { ...(projeto ? { projeto } : {}), ...(alicerce ? { alicerce } : {}), ...(chao ? { chao } : {}), ...(volta ? { volta } : {}) };
			memoria.guardar(`obra:${o.id}:desenho`, desenho);
			this.#gravado.set(o.id, desenho);
		}
		memoria.guardar(`obra:${o.id}`, leve);
	}

	/** A vez passa para o próximo pedido: falta o projeto ou a aprovação, e o corpo não tem o que fazer aqui. */
	espera(t: Trabalho): boolean {
		const o = this.achar(t.obra);
		return o !== undefined && (this.#desenhando.has(o.id) || o.fase === "esperando-ok");
	}

	/** Já tem lugar no mundo e está subindo. */
	erguendo(t: Trabalho): boolean {
		const o = this.achar(t.obra);
		return o?.fase === "erguendo" && o.comecou !== undefined;
	}

	/** É o dormitório que ele está erguendo, e não o conserto de um que já fecha. */
	abrigando(t: Trabalho): boolean {
		const o = this.achar(t.obra);
		return this.erguendo(t) && !o!.vistoria && ehDormitorio(o!.projeto!);
	}

	/** Mais da metade do dormitório de pé: fechá-lo leva segundos, e é abrigo para todos. */
	quaseAbrigo(t: Trabalho): boolean {
		return this.abrigando(t) && (porcento(this.achar(t.obra)!) ?? 0) >= 50;
	}

	/** Uma obra grande só começa com a palavra de um dono. Não depende do terreno, então ele pode estar em outra obra. */
	#pedirAprovacao(o: ObraGuardada): void {
		if (o.fase !== "projetando" || o.origem || !grande(o)) return;
		o.fase = "esperando-ok";
		this.salvar(o);
	}

	/**
	 * Conta a quem pediu que o projeto espera a aprovação. Pode ser chamada a toda hora: só fala o que ainda não
	 * foi dito, e o que não saiu, ou ficou por dizer quando o programa fechou, sai depois.
	 */
	avisarProjetos(fila: readonly Trabalho[], dizer: (t: Trabalho, texto: string) => Promise<void>): void {
		for (const t of fila) {
			const o = this.achar(t.obra);
			if (o?.recado !== undefined && (this.#avisando.get(o.id) ?? 0) <= Date.now()) {
				this.#avisando.set(o.id, Infinity);
				dizer(t, o.recado).then(() => {
					delete o.recado;
					this.salvar(o);
					this.#avisando.delete(o.id);
				}).catch((e) => {
					this.#avisando.set(o.id, Date.now() + AVISAR_DE_NOVO);
					this.#ctx.registrar(`aviso: ${(e as Error).message}`);
				});
				continue;
			}
			// As que já têm terreno vêm de uma versão que avisava depois de escolhê-lo.
			if (!o || o.fase !== "esperando-ok" || o.avisada || o.origem || (this.#avisando.get(o.id) ?? 0) > Date.now()) continue;
			this.#avisando.set(o.id, Infinity);
			dizer(t, `o projeto está pronto: ${o.nome}, ${resumo(o.projeto!)}. A prévia está no painel. Diga "pode construir" para eu começar, ou "cancela ${t.id}".`).then(() => {
				o.avisada = true;
				this.salvar(o);
				this.#avisando.delete(o.id);
			}).catch((e) => {
				this.#avisando.set(o.id, Date.now() + AVISAR_DE_NOVO);
				this.#ctx.registrar(`aviso: ${(e as Error).message}`);
			});
		}
	}

	/** O próximo pedaço da obra. */
	async avancar(t: Pick<Trabalho, "obra">, meios: Omit<MeiosDaObra, "salvar">): Promise<"pronto" | "andou" | "esperando"> {
		const o = this.achar(t.obra);
		if (!o) throw new ObraInviavel("não lembro mais dessa obra");
		const semProjeto = this.#semProjeto.get(o.id);
		if (semProjeto !== undefined) throw new ObraInviavel(`não consegui um projeto que servisse: ${semProjeto}`);
		if (o.fase === "esperando-ok") return "esperando";
		if (!o.projeto && !o.pedido.terreno) {
			this.#projetar(o);
			return "esperando";
		}
		const e = await this.#ctx.corpo.estado();
		const { equipe } = this.#ctx;
		if (o.equipe !== undefined && equipe && !equipe.pegar(reservaDaObra(o.equipe))) throw new ObraInviavel(`${o.nome} está com ${equipe.alheias().get(reservaDaObra(o.equipe)) ?? "outro Golem"}`);
		if (e.dimensao !== o.dimensao) throw new Falha("a obra fica em outra dimensão, e ainda não sei trocar de dimensão");
		// Um conserto da luz mede tudo de novo.
		if (o.pedido.terreno && (!o.origem || o.fase !== "erguendo")) return this.#medir(o);
		if (!o.origem) {
			const { projeto, origem, alicerce, chao, volta, semLugar } = await this.#ferramentas.escolherTerreno(this.#ctx, o.projeto!, o.perto, o.pedido.lugar, this.#aplainadoPerto(o));
			// Cancelada enquanto ele procurava o lugar.
			if (this.achar(o.id) !== o) return "andou";
			Object.assign(o, { projeto, origem, alicerce, chao, ...(volta && !o.pedido.campo ? { volta } : {}) });
			if (semLugar) o.recado = `não achei onde pôr a obra ${o.pedido.lugar === "agua" ? "na beira da água" : "no alto de um morro"} por aqui. Vou fazer em ${texto(origem)}; se não servir, diga "cancela".`;
			this.#comecar(o);
			this.salvar(o);
			return "andou";
		}
		if (o.fase !== "erguendo") {
			this.#comecar(o);
			this.salvar(o);
		}
		const comeco = Date.now();
		const tudo = { ...meios, salvar: () => this.salvar(o) };
		if (o.pedido.campo && o.pedido.campo !== "mina" && o.projeto && temCerca(o)) lembrarCerca(this.#ctx, cercaDe(o));
		let r = o.erguida || o.vistoria ? "pronto" : await this.#ferramentas.avancarObra(this.#ctx, o, tudo);
		// Na vila, só está pronta depois de conferida por quem está lá.
		if (r === "pronto" && o.equipe !== undefined && !o.pedido.terreno && (o.vistoria?.so || !o.erguida) && !o.vistoria?.acabou) r = await this.#vistoriar(o, tudo);
		if (o.vistoria?.so) return r;
		if (r === "pronto" && o.pedido.campo) {
			o.erguida = true;
			r = await this.#servir(o, tudo, true);
		}
		if (r === "pronto" && o.pedido.terreno === "luz") r = await this.#medir(o);
		const antes = this.#semAvanco.get(o.id);
		const certos = o.certos ?? 0;
		const ms = antes && certos <= antes.certos ? antes.ms + Date.now() - comeco : 0;
		this.#semAvanco.set(o.id, { certos, ms });
		// Cavar um morro não põe bloco nenhum, e quem cuida de não rodar à toa ali é o canteiro.
		if (r !== "pronto" && ms > PACIENCIA && !(o.pedido.terreno === "plano" && !o.limpo)) throw new ObraInviavel("faz uma hora que trabalho nela sem conseguir pôr mais nenhum bloco");
		return r;
	}

	/** Compara com o projeto o que está de pé e conserta uma vez só. O que não sair fica contado, em vez de virar um laço. */
	async #vistoriar(o: ObraGuardada, meios: MeiosDaObra): Promise<"pronto" | "andou" | "esperando"> {
		const v = o.vistoria ??= {};
		const conserto = this.#consertos.get(o.id);
		if (conserto?.obra) {
			let r: "pronto" | "andou" | "esperando" = "pronto";
			try {
				if (Date.now() - conserto.desde < PRAZO_DO_CONSERTO) r = await this.#ferramentas.avancarObra(this.#ctx, conserto.obra, { ...meios, salvar: () => {} });
			} catch (x) {
				if (!(x instanceof Falha || x instanceof SemPlano)) throw x;
				this.#ctx.registrar(`não consertei tudo: ${x.message}`);
			}
			if (r !== "pronto") return r;
			delete conserto.obra;
		}
		try {
			const { erros, amostra, terra, certos, total, conserto: fazer } = await this.#ferramentas.vistoriarObra(this.#ctx, o);
			if (this.achar(o.id) !== o) return "andou";
			Object.assign(o, { certos, total });
			// O dormitório que ele acabou de fechar se entrega já: por um carvão para quatro tochas, a noite chegava com as camas no baú. O chefe manda acabar depois.
			if (fazer && !conserto && !(ehDormitorio(o.projeto!) && !v.so)) {
				this.#ctx.registrar(`vistoria: ${o.nome} tem ${erros} blocos a consertar${amostra.length > 0 ? ` (${amostra.join("; ")})` : ""}${terra > 0 ? `, e ${terra} de terra na encosta` : ""}`);
				this.#consertos.set(o.id, { desde: Date.now(), obra: fazer });
				this.salvar(o);
				return "andou";
			}
			Object.assign(v, { acabou: true, erros, amostra });
		} catch (x) {
			// Acabou de erguer e não conseguiu conferir: a obra está feita, e o chefe manda alguém olhar depois.
			if (!(x instanceof Falha) || v.so) throw x;
			this.#ctx.registrar(`não conferi ${o.nome}: ${x.message}`);
			v.acabou = true;
		}
		this.#consertos.delete(o.id);
		this.salvar(o);
		return "pronto";
	}

	/** Vai ao lugar, olha e desenha o serviço. Na luz, repete até não sobrar ponto escuro. */
	async #medir(o: ObraGuardada): Promise<"pronto" | "andou" | "esperando"> {
		if (o.pedido.terreno === "plano") {
			// A casa que vem em seguida diz de que tamanho o chão precisa ser.
			const casa = o.pedido.largura === undefined ? this.lista.find((c) => c.id > o.id && !c.pedido.terreno && !c.origem && c.dimensao === o.dimensao && noPlano(c.perto, o.perto) < 12) : undefined;
			if (casa && this.#desenhando.has(casa.id)) return "esperando";
			o.area = areaEm(o.perto, o.pedido.largura ?? (casa?.projeto ? Math.max(casa.projeto.tamanho.x, casa.projeto.tamanho.z) + 6 : LADO_DO_PLANO), o.pedido.fundo);
			const { recado, ...terreno } = await this.#ferramentas.prepararPlano(this.#ctx, o.area, o.perto.y);
			if (this.achar(o.id) !== o) return "andou";
			Object.assign(o, terreno);
			o.recado = recado;
			delete o.limpo;
			this.#comecar(o);
			this.salvar(o);
			return "andou";
		}
		if (o.fase !== "erguendo") delete o.luz;
		o.area ??= this.#areaDaLuz(o);
		const luz = await this.#ferramentas.prepararLuz(this.#ctx, o.area, o.perto.y, o.poste, o.canteiros);
		if (this.achar(o.id) !== o) return "andou";
		// Só se sabe quantas tochas ficaram de pé quando a volta acaba.
		const feitas = o.luz ? o.luz.tochas + Math.min(o.projeto?.blocos.filter((b) => b.estado === "torch").length ?? 0, o.certos ?? Infinity) : 0;
		o.luz = { voltas: (o.luz?.voltas ?? 0) + 1, tochas: feitas, antes: o.luz?.antes ?? luz.escuros, sobrou: luz.escuros };
		// Se a última volta quase não rendeu, o que sobrou está onde ele não chega: outra só gastaria a noite.
		const rendeu = o.fase !== "erguendo" || !o.total || (o.certos ?? 0) >= o.total * RENDEU;
		const acabou = !luz.obra || o.luz.voltas > VOLTAS_DA_LUZ || !rendeu;
		if (acabou && feitas === 0 && luz.obra && o.luz.voltas > 1) throw new ObraInviavel(`não consegui chegar a nenhum dos ${luz.tochas} lugares de pôr tocha`);
		if (!acabou) {
			Object.assign(o, luz.obra, { limpo: true });
			for (const k of ["partes", "certos", "total"] as const) delete o[k];
			this.#comecar(o);
		}
		this.salvar(o);
		return acabou ? "pronto" : "andou";
	}

	/** O pedaço pedido; sem tamanho, um quadrado em volta de quem pediu e das obras que houver ali. */
	#areaDaLuz(o: ObraGuardada): Caixa2 {
		const { largura, fundo } = o.pedido;
		if (largura !== undefined) return areaEm(o.perto, largura, fundo);
		let area = areaEm(o.perto, LADO_DA_LUZ);
		for (const c of this.lista) {
			if (!c.origem || !c.projeto || c.pedido.terreno || c.dimensao !== o.dimensao) continue;
			const { x: X, z: Z } = c.projeto.tamanho;
			const { x, z } = c.origem;
			if (Math.max(x - o.perto.x, o.perto.x - x - X, z - o.perto.z, o.perto.z - z - Z) > EM_VOLTA) continue;
			const [x0, z0] = [Math.min(area.x, x - EM_VOLTA), Math.min(area.z, z - EM_VOLTA)];
			area = { x: x0, z: z0, largura: Math.max(area.x + area.largura, x + X + EM_VOLTA) - x0, fundo: Math.max(area.z + area.fundo, z + Z + EM_VOLTA) - z0 };
		}
		return { ...area, largura: Math.min(area.largura, MAIOR_LUZ), fundo: Math.min(area.fundo, MAIOR_LUZ) };
	}

	/** O pedaço que ele aplainou ali, se já não há nada em cima. */
	#aplainadoPerto(o: ObraGuardada): Caixa2 | undefined {
		return this.lista.find((p) => p.pedido.terreno === "plano" && p.fase === "pronta" && p.dono === o.dono && p.dimensao === o.dimensao && p.area && noPlano(p.perto, o.perto) < Math.max(p.area.largura, p.area.fundo) / 2 + 6)?.area;
	}

	async #servir(o: ObraGuardada, meios: MeiosDaObra, comecar: boolean): Promise<"pronto" | "andou" | "esperando"> {
		if (o.pedido.campo === "plantacao") return this.#ferramentas.cuidarDaLavoura(this.#ctx, o, meios, comecar);
		if (o.pedido.campo === "bosque") return this.#ferramentas.cuidarDoBosque(this.#ctx, o, meios, comecar);
		if (o.pedido.campo === "mina") {
			comecarMina(o);
			// A casa pronta já é a mina feita: cavar é o serviço dela, e leva horas.
			if (comecar) return "pronto";
			const r = await this.#ferramentas.trabalharNaMina(this.#ctx, o, meios);
			delete o.proxima;
			if (r === "esperando") o.proxima = Date.now() + (o.mina!.cheia ? BAUS_CHEIOS : FOGO_DA_MINA);
			meios.salvar();
			return r;
		}
		// Na vila, os bichos vêm depois: sem trigo ou sem bicho por perto, a obra não acabaria nunca.
		if (comecar && o.equipe !== undefined) return "pronto";
		return o.pedido.bicho ? this.#ferramentas.cuidarDoRebanho(this.#ctx, o, meios) : "pronto";
	}

	/** Um pouco do serviço numa plantação ou num cercado já feito. */
	cuidar(o: ObraGuardada, meios: Omit<MeiosDaObra, "salvar">): Promise<"pronto" | "andou" | "esperando"> {
		return this.#servir(o, { ...meios, salvar: () => this.salvar(o) }, false);
	}

	/** Um turno na mina, a pedido de alguém. Acaba na casa dela, com o que trouxe já guardado. */
	async minerar(t: Pick<Trabalho, "tarefa" | "feito" | "entregando">, o: ObraGuardada, meios: Omit<MeiosDaObra, "salvar">): Promise<"pronto" | "andou" | "esperando"> {
		comecarMina(o);
		if (!t.entregando) {
			// Uma vez por pedido. Quem manda trabalhar numa mina já acabada quer mais mina.
			t.entregando = true;
			if ((t.tarefa.tipo === "cuidar" && t.tarefa.aumentar) || minaAcabada(o)) {
				alongarMina(o);
				delete o.proxima;
				this.salvar(o);
			}
		}
		const comeco = Date.now();
		const r = await this.#servir(o, { ...meios, salvar: () => this.salvar(o) }, false);
		t.feito = (t.feito ?? 0) + Date.now() - comeco;
		if (o.mina!.cheia) throw new ObraInviavel("os baús da mina estão cheios. Tire alguma coisa deles e peça de novo");
		// Falta só a última fornada: ele volta para buscar sozinho.
		if (r === "esperando") return minaAcabada(o) ? "pronto" : r;
		if (r === "andou" && t.feito < TURNO_NA_MINA) return r;
		if (r === "andou") await this.#ferramentas.voltarDaMina(this.#ctx, o, { salvar: () => this.salvar(o) });
		return "pronto";
	}

	contarMina(o: ObraGuardada): string {
		return `${descreverMina(o)} ${minaAcabada(o) ? "Os corredores estão completos; para mais, diga \"aumenta a mina\"." : "O resto eu cavo nas horas vagas."}`;
	}

	/** O campo pronto mais perto. */
	campo(de: TipoDeCampo, perto: Onde): ObraGuardada | undefined {
		return this.lista.filter((o) => o.pedido.campo === de && o.origem && o.terminou !== undefined && o.dimensao === perto.dimensao)
			.sort((a, b) => distancia(a.origem!, perto) - distancia(b.origem!, perto))[0];
	}

	/** Está lá embaixo, em uma mina com mais por cavar. O que ficar pronto na casa dela espera ele subir. */
	cavando(e: Onde): boolean {
		return this.lista.some((o) => o.pedido.campo === "mina" && o.origem && o.terminou !== undefined && o.dimensao === e.dimensao && !minaAcabada(o) && e.y < o.origem.y - DENTRO_DA_MINA && noPlano(o.origem, e) < 120);
	}

	/** Os campos que já pedem cuidado, sem ir longe nem andar por aí à noite. Embaixo da terra não importa a hora. */
	paraCuidar(perto: Onde): ObraGuardada[] {
		const noite = eNoite(this.#ctx) === true;
		const naMina = (o: ObraGuardada) => o.pedido.campo === "mina" && perto.y < o.origem!.y - DENTRO_DA_MINA;
		// Mina acabada só tem serviço enquanto falta tirar algo da fornalha dela.
		const temServico = (o: ObraGuardada) => o.pedido.campo === "mina" ? !minaAcabada(o) || o.proxima !== undefined : o.pedido.campo !== "cercado" || o.pedido.bicho !== undefined;
		return this.lista.filter((o) => o.pedido.campo && o.origem && o.terminou !== undefined && o.fase === "pronta" && o.dimensao === perto.dimensao && (!noite || naMina(o)) && temServico(o)
			&& (o.proxima ?? 0) < Date.now() && noPlano(o.origem, perto) < 300);
	}

	/** A obra que ele mesmo resolveu fazer. Começa uma se ainda não houver. */
	propria(pedido: PedidoDeObra, onde: Onde): ObraGuardada {
		const minha = this.lista.find((o) => o.dono === ELE_MESMO.uuid && JSON.stringify(o.pedido) === JSON.stringify(pedido));
		return minha ?? this.criar(ELE_MESMO, pedido, "ideia dele", onde);
	}

	#comecar(o: ObraGuardada): void {
		if (o.fase === "pronta") delete o.erguida;
		o.fase = "erguendo";
		o.comecou ??= Date.now();
		this.#lembrar(o);
	}

	/** Só chega aqui a palavra de um dono: a ordem de aprovar não existe para a IA. */
	aprovar(o: ObraGuardada): void {
		// Sem terreno, só começa de verdade quando chegar a vez dela.
		if (o.origem) this.#comecar(o);
		else o.fase = "erguendo";
		this.salvar(o);
	}

	concluir(o: ObraGuardada): string {
		o.fase = "pronta";
		o.terminou = Date.now();
		this.salvar(o);
		this.#lembrar(o);
		// Os baús da sala de baús são dele: é onde passa a guardar.
		if (o.projeto?.nome === "armazém" && !o.vistoria?.so) for (const b of bausDoProjeto(o.projeto)) {
			const { x, y, z, outra } = deslocarBau(b, o.origem!), onde = { x, y, z };
			const novo = !this.#ctx.memoria.todos("bau", o.dimensao).some((l) => !l.esgotado && l.x === x && l.y === y && l.z === z && l.dados.livres !== undefined);
			marcarMeu(this.#ctx, onde, true);
			this.#ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: o.dimensao, ...onde, dados: { itens: {}, ...(outra ? { outra } : {}), ...(novo ? { livres: ESPACOS_DO_BAU * (outra ? 2 : 1), emOrdem: true } : {}) } });
		}
		this.#soltar(o);
		if (o.pedido.terreno) {
			if (o.luz) return contarLuz(o.luz);
			return o.origem && o.area ? `O chão ficou plano, ${o.area.largura} por ${o.area.fundo}.` : "";
		}
		const p = porcento(o);
		if (o.pedido.campo === "mina") return `A casa da mina está de pé${p === undefined || p === 100 ? "" : `, com ${p}% dos blocos no lugar`}. Vou cavando nas horas vagas; para eu ir agora, diga "trabalha na mina".`;
		return p === undefined ? "" : `A obra (${o.nome}) está com ${p}% dos blocos no lugar.${o.semCama ? " Faltou a cama: não achei ovelhas por perto." : ""}`;
	}

	/** O pedido saiu da fila antes do fim. Devolve o que ficou, para contar a quem pediu. */
	parar(id: number | undefined): string {
		const o = this.achar(id);
		if (!o) return "";
		this.#desenhando.get(o.id)?.abort();
		this.#desenhando.delete(o.id);
		this.#semProjeto.delete(o.id);
		this.#semAvanco.delete(o.id);
		this.#consertos.delete(o.id);
		this.#avisando.delete(o.id);
		this.#ctx.separado = undefined;
		this.#soltar(o);
		if (o.comecou === undefined) {
			this.#itens.delete(o.id);
			this.#gravado.delete(o.id);
			this.#gravarLista();
			this.#ctx.memoria.guardar(`obra:${o.id}`, null);
			this.#ctx.memoria.guardar(`obra:${o.id}:desenho`, null);
			return "";
		}
		// Um reparo largado no meio não desfaz a obra.
		if (o.terminou !== undefined) o.fase = "pronta";
		this.salvar(o);
		const p = porcento(o);
		return o.fase === "pronta" ? "" : `A obra (${o.nome}) ficou parada${p === undefined ? "" : ` em ${p}%`}. Para eu voltar nela, diga "termina ${comArtigo(o.nome)}".`;
	}

	/** Uma obra que já tem lugar no mundo, pelo nome ou a mais próxima. As que `quem` pode mandar vêm antes. */
	procurar(nome: string | undefined, quem: Dono, perto: Onde): ObraGuardada | undefined {
		return this.lista.filter((o) => o.origem && o.comecou !== undefined && (nome === undefined || combinaComObra(nome, o.nome, o.nomeDoDono)))
			.sort((a, b) => Number(this.pode(quem, b)) - Number(this.pode(quem, a))
				|| Number(b.dimensao === perto.dimensao) - Number(a.dimensao === perto.dimensao)
				|| distancia(a.origem!, perto) - distancia(b.origem!, perto))[0];
	}

	/** `parada`: começou, não terminou e ninguém mais está pedindo. */
	fase(o: Obra, naFila: boolean): FaseDaObra | "parada" {
		return o.fase === "erguendo" && !naFila ? "parada" : o.fase;
	}

	descrever(o: Obra, naFila: boolean): string {
		const p = porcento(o);
		const fase = this.fase(o, naFila);
		// O terreno só se escolhe indo lá, quando chegar a vez.
		if (fase === "projetando" && o.projeto) return `${o.nome}: projeto pronto, esperando a vez`;
		return `${o.nome}: ${FASES[fase]}${p === undefined || fase === "projetando" || fase === "esperando-ok" ? "" : ` (${p}%)`}`;
	}

	/** Muda quando o desenho muda. */
	versao(p: Projeto): string {
		let v = this.#versoes.get(p);
		if (!v) this.#versoes.set(p, (v = createHash("sha256").update(JSON.stringify([p.tamanho, p.blocos])).digest("hex").slice(0, 12)));
		return v;
	}

	previa(id: number, vista: Vista): Buffer | undefined {
		const projeto = this.achar(id)?.projeto;
		if (!projeto) return undefined;
		let vistas = this.#previas.get(projeto);
		if (!vistas) this.#previas.set(projeto, (vistas = new Map()));
		let png = vistas.get(vista);
		if (!png) vistas.set(vista, (png = this.#ferramentas.paraPng(this.#ferramentas.desenhar(projeto, vista))));
		return png;
	}

	/** O programa vai fechar: os desenhos pela metade recomeçam na próxima vez. */
	desistir(): void {
		for (const c of this.#desenhando.values()) c.abort();
	}

	#soltar(o: ObraGuardada): void {
		// O chão plano é para usar: dali em diante se constrói e se cava nele.
		if (o.pedido.terreno === "plano" && o.origem) desproteger(this.#ctx, o.dimensao, o.origem);
		if (o.equipe !== undefined) this.#ctx.equipe?.soltar(reservaDaObra(o.equipe));
	}

	#gravarLista(): void {
		this.#ctx.memoria.guardar("obras", { ids: [...this.#itens.keys()], proximo: this.#proximo });
	}

	#lembrar(o: ObraGuardada): void {
		if (o.pedido.terreno) return;
		const { entrada } = o.projeto!;
		this.#ctx.memoria.lembrar({
			tipo: "construcao", chave: o.nome, dimensao: o.dimensao, celula: `obra ${o.id}`,
			x: o.origem!.x + entrada.x + 0.5, y: o.origem!.y + entrada.y, z: o.origem!.z + entrada.z + 0.5,
			dados: { obra: o.id, dono: o.nomeDoDono, pronta: o.terminou !== undefined },
		});
	}

	#projetar(o: ObraGuardada): void {
		if (this.#desenhando.has(o.id)) return;
		const parar = new AbortController();
		this.#desenhando.set(o.id, parar);
		void (async () => {
			try {
				const { projeto, desenho } = await this.#desenhar(o, parar.signal);
				if (parar.signal.aborted) return;
				Object.assign(o, { projeto, desenho });
				this.salvar(o);
				this.#pedirAprovacao(o);
				this.#ctx.registrar(`projeto pronto (${desenho}): ${o.nome}, ${resumo(projeto)}`);
			} catch (e) {
				if (!parar.signal.aborted) this.#semProjeto.set(o.id, (e as Error).message);
			} finally {
				if (this.#desenhando.get(o.id) === parar) this.#desenhando.delete(o.id);
				if (!parar.signal.aborted && o.fase !== "esperando-ok") this.#acordar();
			}
		})();
	}

	async #desenhar(o: ObraGuardada, sinal: AbortSignal): Promise<{ projeto: Projeto; desenho: Obra["desenho"] }> {
		const { memoria, registrar } = this.#ctx;
		if (o.pedido.arquivo !== undefined) return { projeto: await this.#doArquivo(o.pedido.arquivo), desenho: "arquivo" };
		const madeiras = o.pedido.campo && o.pedido.madeira ? [o.pedido.madeira] : await madeirasDaRegiao(this.#ctx, o.perto, o.dimensao);
		const madeira = madeiras[0]!;
		const { campo } = o.pedido;
		if (campo === "mina") return { projeto: acabar(projetoDaMina(madeiras, o.pedido.tamanho), await luxosPorPerto(this.#ctx, o.dimensao)), desenho: "estilo" };
		if (campo) return { projeto: projetoDoCampo({ ...o.pedido, campo, madeira }), desenho: "estilo" };
		// Cancelada enquanto ele olhava em volta: não vale gastar com a IA.
		sinal.throwIfAborted();
		// A casa que a pessoa já viu e escolheu sai igual ao desenho, sem a IA.
		const pronta = o.pedido.modelo !== undefined;
		if (this.#cerebro && !pronta) {
			try {
				const planta = await this.#cerebro.projetar({ de: o.nomeDoDono, frase: o.frase, pedido: o.pedido, madeiraDaRegiao: madeira, preferencias: preferencias(memoria) }, sinal);
				return { projeto: this.#conferido(() => planta), desenho: "arquiteto" };
			} catch (e) {
				if (sinal.aborted) throw e;
				registrar(`projeto sem IA (${e instanceof SemIA ? `${e.motivo}: ` : ""}${(e as Error).message}): uso um estilo pronto`);
			}
		}
		// Uma escolha que não fecha com o estilo não pode deixar a pessoa sem casa.
		const { estilo, tamanho, andares, modelo } = o.pedido;
		const luxos = estilo === "rustico" || pronta ? await luxosPorPerto(this.#ctx, o.dimensao) : {};
		sinal.throwIfAborted();
		const tentativas = [o.pedido, { estilo, tamanho, andares, modelo }, { estilo }].map((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as PedidoDeObra);
		let motivo: unknown;
		for (const p of tentativas) {
			try {
				return { projeto: acabar(this.#conferido(() => this.#ferramentas.plantaDoEstilo(this.#ferramentas.completar(p, madeira), p.madeira ? undefined : madeiras)), luxos), desenho: "estilo" };
			} catch (e) {
				motivo ??= e;
			}
		}
		throw motivo;
	}

	/** Melhor recusar agora do que descobrir com meia obra de pé que falta um bloco impossível. */
	async #doArquivo(nome: string): Promise<Projeto> {
		if (!this.#plantas) throw new Error("não tenho pasta de plantas");
		const projeto = await this.#plantas.abrir(nome);
		const [problema] = this.#ferramentas.validar(projeto);
		if (problema) throw new Error(problema);
		const planejador = new Planejador(this.#ctx.jogo);
		const sem = [...materiais(projeto.blocos).keys()].filter((item) => {
			try {
				planejador.planejar({ tipo: "ter", item, quantidade: 1 }, { inventario: new Map() });
				return false;
			} catch (e) {
				if (e instanceof SemPlano) return true;
				throw e;
			}
		});
		if (sem.length > 0) throw new Error(`não sei conseguir ${sem.slice(0, 5).map((i) => nomeEmPortugues(i, 2)).join(", ")}${sem.length > 5 ? ` e mais ${sem.length - 5}` : ""}`);
		return projeto;
	}

	#conferido(planta: () => Parameters<Ferramentas["gerar"]>[0]): Projeto {
		const projeto = this.#ferramentas.gerar(planta());
		const [problema] = this.#ferramentas.validar(projeto);
		if (problema) throw new Error(problema);
		return projeto;
	}

}

/** Uma segunda árvore só vale a viagem se houver bastante dela. */
const PARTE_DA_SEGUNDA = 0.25;

/** Menos toras que isto é uma árvore solta, que não dá nem o abrigo. */
const ARVOREDO = 12;

/** A árvore mais perto de que haja mais de um pé, pelo que ele já viu: por uma floresta maior adiante ele andaria a vila inteira. Se não viu nenhuma, olha em volta. */
export const madeiraDaRegiao = async (ctx: Pick<Contexto, "corpo" | "memoria">, perto: Pos, dimensao: string): Promise<string> => {
	const [pe] = ctx.memoria.buscar({ tipo: "recurso", chaves: MADEIRAS.map((m) => `${m}_log`), perto: { ...perto, dimensao }, limite: 40, raio: 160 })
		.filter((l) => l.quantidade >= ARVOREDO).sort((a, b) => a.distancia - b.distancia);
	return pe ? pe.chave.replace(/_log$/, "") : (await madeirasDaRegiao(ctx, perto, dimensao))[0]!;
};

/** As árvores de que há bastante por perto, da mais comum para a menos. Nunca vem vazia. */
async function madeirasDaRegiao(ctx: Pick<Contexto, "corpo" | "memoria">, perto: Pos, dimensao: string): Promise<string[]> {
	const achados = ctx.memoria.buscar({ tipo: "recurso", chaves: MADEIRAS.map((m) => `${m}_log`), perto: { ...perto, dimensao }, limite: 12, raio: 160 });
	const soma = new Map<string, number>();
	for (const l of achados) soma.set(l.chave, (soma.get(l.chave) ?? 0) + l.quantidade / (1 + l.distancia / 40));
	if (soma.size === 0) {
		const vistos = await ctx.corpo.varrer(7, MADEIRAS.map((m) => `${m}_log`), 200).catch(() => undefined);
		for (const b of vistos?.achados ?? []) soma.set(b.id, (soma.get(b.id) ?? 0) + 1 / (1 + distancia(b, perto) / 40));
	}
	const ordem = [...soma].sort((a, b) => b[1] - a[1]);
	const boas = ordem.filter(([, n]) => n >= ordem[0]![1] * PARTE_DA_SEGUNDA).map(([l]) => l.replace(/_log$/, ""));
	return boas.length > 0 ? boas : ["oak"];
}

/** Enfeites que ele tem, ou que há ali perto: por eles não vale atrasar a casa. O musgo e o feno só entram se já estiverem guardados. */
async function luxosPorPerto(ctx: Contexto, dimensao: string): Promise<Luxos> {
	const tem = new Map<string, number>();
	const somar = (i: string, n: number) => tem.set(i, (tem.get(i) ?? 0) + n);
	for (const p of await ctx.corpo.inventario()) somar(p.item, p.quantidade);
	for (const b of meusBaus(ctx, dimensao)) for (const [i, n] of itensDoBau(b)) somar(i, n);
	const ha = new Map<string, number>();
	for (const b of (await ctx.corpo.varrer(4, ["andesite"], 200).catch(() => undefined))?.achados ?? []) ha.set(b.id, (ha.get(b.id) ?? 0) + 1);
	for (const b of (await ctx.corpo.varrer(4, ["clay", "iron_ore", "deepslate_iron_ore"], 200).catch(() => undefined))?.achados ?? []) ha.set(b.id, (ha.get(b.id) ?? 0) + 1);
	const n = (...itens: string[]) => itens.reduce((s, i) => s + (tem.get(i) ?? 0), 0);
	const perto = (minimo: number, ...ids: string[]) => (ids.reduce((s, i) => s + (ha.get(i) ?? 0), 0) >= minimo ? Infinity : 0);
	return {
		mossy_cobblestone: n("mossy_cobblestone"),
		andesite: n("andesite") + perto(60, "andesite"),
		hay_block: n("hay_block") + Math.floor(n("wheat") / 9),
		lantern: n("lantern") + Math.floor((9 * n("iron_ingot", "raw_iron") + n("iron_nugget")) / 8) + perto(4, "iron_ore", "deepslate_iron_ore"),
		flower_pot: n("flower_pot") + Math.floor(n("brick", "clay_ball") / 3) + perto(6, "clay"),
	};
}

/** Um retângulo com `p` no meio. */
const areaEm = (p: Pos, largura: number, fundo = largura): Caixa2 => ({ x: p.x - Math.floor(largura / 2), z: p.z - Math.floor(fundo / 2), largura, fundo });

function contarLuz({ tochas, antes, sobrou }: NonNullable<ObraGuardada["luz"]>): string {
	if (antes === 0) return "Já estava tudo claro: monstro nenhum nasce ali.";
	const feito = `Pus ${tochas} ${tochas === 1 ? "tocha" : "tochas"} e cobri os ${antes} pontos escuros`;
	return sobrou === 0 ? `${feito}: monstro nenhum nasce mais ali.` : `Pus ${tochas} ${tochas === 1 ? "tocha" : "tochas"}. Ainda ${sobrou === 1 ? "sobra 1 ponto escuro" : `sobram ${sobrou} pontos escuros`} que não alcancei, dos ${antes} que havia.`;
}

const grande = (o: Obra) =>
	o.pedido.tamanho === "grande" || o.projeto!.blocos.length > MUITOS_BLOCOS || Math.max(o.projeto!.tamanho.x, o.projeto!.tamanho.z) > LADO_GRANDE;

function resumo(p: Projeto): string {
	const principais = [...materiais(p.blocos)].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([i, n]) => `${n} ${nomeEmPortugues(i, n)}`);
	return `${p.tamanho.x} por ${p.tamanho.z} e ${p.tamanho.y} de altura, ${p.blocos.length} blocos (${principais.join(", ")})`;
}

/** O que falta juntar. Só dá para saber antes de começar: depois, parte já está na parede. */
export function faltaJuntar(o: Obra, tem: ReadonlyMap<string, number>): Record<string, number> | undefined {
	if (!o.projeto || o.comecou !== undefined) return undefined;
	return Object.fromEntries([...materiais(o.projeto.blocos)].map(([i, n]) => [i, n - (tem.get(i) ?? 0)] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]));
}
