import { type Corpo, CorpoEnvolto, type Janela, type Pos } from "@golem/corpo";
import { BLOCOS_COMUNS, distancia, noPlano, texto } from "@golem/habilidades";
import { COMIDAS } from "@golem/planejador";

/**
 * Percebe quem tem serviço e não avança: imóvel, ou indo e voltando entre os mesmos dois lugares. O que ele espera de
 * verdade é dito uma vez; o resto devolve o serviço, e na segunda vez vai para a IA de socorro.
 */

const MINUTO = 60_000;
/** No mesmo lugar e sem nada mudar por este tempo: ou ele sabe dizer o que espera, ou larga. */
export const PARADO_MS = MINUTO;
/** Quem saiu daqui para mais longe que isto andou. */
const NO_LUGAR = 2.5;
/** Pontos a esta distância são o mesmo lugar: a galinha anda, e quem chega de /tp cai ao lado do colega. */
const MESMO_LUGAR = 32;
/** Mais perto que isto não é viagem: é o mesmo canteiro. */
const VIAGEM = 64;
/** Idas e voltas inteiras entre os mesmos dois lugares. */
const VOLTAS = 3;
/** Por quanto tempo uma parada conta como repetida. */
const LEMBRA = 30 * MINUTO;
const PERTO = 16;

export interface Momento {
	agora: number;
	onde: Pos;
	/** Qual serviço, e como ele se chama no diário. */
	servico: string;
	nome: string;
	itens: ReadonlyMap<string, number>;
	/** O resto que só muda com trabalho: blocos certos da obra, bichos no cercado, o que ele quebrou e pôs. */
	feito: string;
	/** Mexeu em bloco ou levou golpe: não está imóvel, mas pode estar indo e vindo. */
	mexeu: string;
	/** Quantas vezes passou algo de um lado para o outro numa janela: baú, fornalha ou bancada. */
	trocas?: number;
	/** Quantos blocos já quebrou e pôs. */
	blocos?: number;
	/** O que ele espera, se tem motivo. */
	espera?: string | undefined;
	/** Foge, dorme ou vai para casa: a viagem não é do serviço. */
	semViagem?: boolean;
}
export interface Veredito {
	que: "espera" | "larga" | "ia";
	motivo: string;
	/** Anda, mas sempre entre os mesmos dois lugares. */
	viaja?: true;
}

/** Tantos blocos mexidos já são o próprio serviço: limpar um terreno, abrir uma rua. */
const JA_E_OBRA = 32;
/** As voltas têm de caber nisto: indo e vindo o dia todo, qualquer um passa três vezes no mesmo lugar. */
const JANELA_MS = 10 * MINUTO;
/** Blocos que ele gasta para subir e descer no caminho. Mais que isto foi juntar ou entregar. */
const GASTA_NO_CAMINHO = 16;
/** A viagem rendeu: a mochila mudou, sem contar o almoço e os blocos do caminho. */
const rendeu = (antes: ReadonlyMap<string, number>, agora: ReadonlyMap<string, number>) =>
	[...new Set([...antes.keys(), ...agora.keys()])].some((i) => !(i in COMIDAS) && Math.abs((agora.get(i) ?? 0) - (antes.get(i) ?? 0)) > (BLOCOS_COMUNS.includes(i) ? GASTA_NO_CAMINHO : 0));

export class Ociosidade {
	#onde: Pos | undefined;
	#marca = "";
	#desde = 0;
	#disse = "";
	/** De cada serviço, os lugares por onde passou desde a última vez que algo mudou. */
	readonly #viagens = new Map<string, { feito: string; itens: ReadonlyMap<string, number>; blocos: number; lugares: Pos[]; ordem: { i: number; quando: number }[]; quando: number }>();
	#vezes: { servico: string; onde: Pos; quando: number }[] = [];

	/** Uma olhada, a cada poucos segundos. */
	ver(m: Momento): Veredito | undefined {
		return this.#imovel(m) ?? (m.semViagem ? this.#esquecerViagem(m.servico) : this.#vaiEVem(m));
	}

	/** Já é hora de perguntar o que ele espera? */
	quieto(agora: number): boolean {
		return this.#onde !== undefined && agora - this.#desde >= PARADO_MS;
	}

	/** Não há serviço, ou o corpo está com outro. */
	zerar(): void {
		this.#onde = undefined;
	}

	#imovel(m: Momento): Veredito | undefined {
		const marca = `${m.servico}|${[...m.itens].join()}|${m.feito}|${m.mexeu}`;
		if (!this.#onde || marca !== this.#marca || distancia(m.onde, this.#onde) > NO_LUGAR) {
			this.#onde = { x: m.onde.x, y: m.onde.y, z: m.onde.z };
			this.#marca = marca;
			this.#desde = m.agora;
			this.#disse = "";
			return undefined;
		}
		const parado = m.agora - this.#desde;
		if (parado < PARADO_MS) return undefined;
		if (m.espera !== undefined) {
			// Só o que ele espera importa: quantos segundos faltam muda a cada olhada.
			const que = m.espera.replace(/\d+/g, "N");
			if (this.#disse === que) return undefined;
			this.#disse = que;
			return { que: "espera", motivo: m.espera };
		}
		const s = Math.round(parado / 1000);
		this.#desde = m.agora;
		return this.#acusar(m, `${s} s sem sair do lugar nem mudar nada`);
	}

	#vaiEVem(m: Momento): Veredito | undefined {
		// Dez pedras por viagem não mudam a mochila mais que uma subida: quem mexeu em baú entregou ou buscou, e isso basta.
		const antes = this.#viagens.get(m.servico), feito = `${m.feito}|${m.trocas ?? 0}`, blocos = m.blocos ?? 0;
		const v = antes?.feito === feito && blocos - antes.blocos < JA_E_OBRA && !rendeu(antes.itens, m.itens) ? antes : { feito, itens: m.itens, blocos, lugares: [], ordem: [], quando: 0 };
		v.quando = m.agora;
		this.#viagens.set(m.servico, v);
		for (const [s, x] of this.#viagens) if (m.agora - x.quando > LEMBRA) this.#viagens.delete(s);
		let i = v.lugares.findIndex((p) => noPlano(p, m.onde) <= MESMO_LUGAR);
		if (i < 0) i = v.lugares.push({ x: m.onde.x, y: m.onde.y, z: m.onde.z }) - 1;
		const ultima = v.ordem.at(-1);
		if (ultima?.i === i) {
			// Conta de quando saiu dali, e não de quando chegou.
			ultima.quando = m.agora;
			return undefined;
		}
		v.ordem = [...v.ordem.filter((x) => m.agora - x.quando < JANELA_MS), { i, quando: m.agora }];
		// Só o lugar em que acabou de chegar pode fechar uma volta.
		for (let j = 0; j < v.lugares.length; j++) {
			if (noPlano(v.lugares[i]!, v.lugares[j]!) < VIAGEM) continue;
			const pontas = v.ordem.map((x) => x.i).filter((x) => x === i || x === j).filter((x, k, l) => k === 0 || x !== l[k - 1]);
			if (pontas.length <= VOLTAS * 2) continue;
			this.#viagens.delete(m.servico);
			return this.#acusar(m, `${VOLTAS} idas e voltas entre ${texto(v.lugares[j]!)} e ${texto(v.lugares[i]!)} sem nada mudar`, true);
		}
		return undefined;
	}

	#esquecerViagem(servico: string): undefined {
		this.#viagens.delete(servico);
	}

	/** Da primeira vez outro pode conseguir; no mesmo serviço ou no mesmo lugar outra vez, é o código que não sabe. */
	#acusar(m: Momento, motivo: string, viaja = false): Veredito {
		this.#vezes = this.#vezes.filter((v) => m.agora - v.quando < LEMBRA);
		const deNovo = this.#vezes.some((v) => v.servico === m.nome || distancia(v.onde, m.onde) < PERTO);
		this.#vezes.push({ servico: m.nome, onde: m.onde, quando: m.agora });
		return { que: deNovo ? "ia" : "larga", motivo, ...(viaja ? { viaja } : {}) };
	}
}

/** Conta os blocos que ele quebrou e pôs. O mesmo de novo não conta: bater sempre no que não sai é estar parado. */
export class CorpoContado extends CorpoEnvolto {
	#ultimos: string[] = [];
	mexidos = 0;
	trocas = 0;
	/** Golpes e usos. Só para medir: não livram ninguém de ser parado. */
	usos = 0;
	#usado = "";

	constructor(dentro: Corpo) {
		super(dentro);
	}

	#contar(que: string, p: Pos): void {
		const c = `${que} ${texto(p)}`;
		if (this.#ultimos.includes(c)) return;
		this.#ultimos = [...this.#ultimos.slice(-15), c];
		this.mexidos++;
	}
	override async quebrar(p: Pos): Promise<void> {
		this.#contar("quebrar", p);
		return this.dentro.quebrar(p);
	}
	override async clicar(espaco: number, modo: "pegar" | "mover", botao?: 0 | 1): Promise<Janela> {
		this.trocas++;
		return this.dentro.clicar(espaco, modo, botao);
	}
	override async atacar(uuid: string): Promise<boolean> {
		this.usos++;
		return this.dentro.atacar(uuid);
	}
	override async usar(): Promise<void> {
		this.usos++;
		return this.dentro.usar();
	}
	override async usarNaEntidade(uuid: string): Promise<boolean> {
		this.usos++;
		return this.dentro.usarNaEntidade(uuid);
	}
	override async usarEm(p: Pos): Promise<void> {
		// Tentar deitar setenta vezes na mesma cama não é trabalho.
		if (this.#usado !== texto(p)) this.usos++;
		this.#usado = texto(p);
		return this.dentro.usarEm(p);
	}
	override async colocar(p: Pos, estado: string): Promise<{ aceito: boolean; motivo: string }> {
		const r = await this.dentro.colocar(p, estado);
		if (r?.aceito) this.#contar("pôr", p);
		return r;
	}
}
