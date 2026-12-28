import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Gasto, SemIA, type Tetos } from "./contrato.ts";

const HORA = 3_600_000;
const DIA = 24 * HORA;
/** Folga para o arredondamento das somas. */
const QUASE_NADA = 1e-9;

interface Lancamento { quando: number; valor: number; vidaPropria: boolean }
interface Salvo {
	/** Soma do que já passou de 24 horas. */
	antigo: number;
	chamadas: number;
	lancamentos: Lancamento[];
}

/** Troca o valor reservado pelo que a chamada custou. Zero desfaz a reserva. */
export type Acertar = (valor: number) => void;

/**
 * Conta o gasto com a IA nos últimos 60 minutos e nas últimas 24 horas.
 * O pior caso é anotado em disco antes da chamada: se o programa cair no meio dela, o gasto não some.
 */
export class Caixa {
	readonly #arquivo: string;
	readonly #tetos: Tetos;
	readonly #agora: () => number;
	readonly #registrar: (texto: string) => void;
	#salvo: Salvo;

	constructor({ arquivo, tetos, agora = Date.now, registrar = () => {} }: { arquivo: string; tetos: Tetos; agora?: () => number; registrar?: (texto: string) => void }) {
		this.#arquivo = arquivo;
		this.#tetos = tetos;
		this.#agora = agora;
		this.#registrar = registrar;
		this.#salvo = this.#ler();
		if (existsSync(arquivo)) this.#gravar();
	}

	/** Separa o dinheiro da chamada. Rejeita com `SemIA("teto")` se o pior caso não couber em algum teto. */
	reservar(piorCaso: number, vidaPropria: boolean): Acertar {
		const g = this.gasto();
		const cabe = (gasto: number, teto: number) => gasto + piorCaso <= teto + QUASE_NADA;
		if (!cabe(g.hora, g.tetos.hora)) throw new SemIA("teto", `teto de US$ ${g.tetos.hora} por hora`);
		if (!cabe(g.dia, g.tetos.dia)) throw new SemIA("teto", `teto de US$ ${g.tetos.dia} por dia`);
		if (vidaPropria && !cabe(g.vidaPropriaDia, g.tetos.vidaPropriaDia)) throw new SemIA("teto", `teto de US$ ${g.tetos.vidaPropriaDia} por dia da vida própria`);

		const lancamento: Lancamento = { quando: this.#agora(), valor: piorCaso, vidaPropria };
		this.#salvo.lancamentos.push(lancamento);
		this.#salvo.chamadas++;
		this.#gravar();
		return (valor) => {
			lancamento.valor = valor;
			if (valor === 0) {
				this.#salvo.lancamentos = this.#salvo.lancamentos.filter((l) => l !== lancamento);
				this.#salvo.chamadas--;
			}
			this.#gravar();
		};
	}

	gasto(): Gasto {
		const agora = this.#agora();
		const vencidos = this.#salvo.lancamentos.filter((l) => agora - l.quando >= DIA);
		if (vencidos.length > 0) {
			this.#salvo.antigo += soma(vencidos);
			this.#salvo.lancamentos = this.#salvo.lancamentos.filter((l) => !vencidos.includes(l));
		}
		const dia = this.#salvo.lancamentos;
		return {
			hora: soma(dia.filter((l) => agora - l.quando < HORA)),
			dia: soma(dia),
			vidaPropriaDia: soma(dia.filter((l) => l.vidaPropria)),
			total: this.#salvo.antigo + soma(dia),
			chamadas: this.#salvo.chamadas,
			tetos: { ...this.#tetos },
		};
	}

	#ler(): Salvo {
		if (!existsSync(this.#arquivo)) return { antigo: 0, chamadas: 0, lancamentos: [] };
		try {
			const s = JSON.parse(readFileSync(this.#arquivo, "utf8")) as Salvo;
			const certo = Number.isFinite(s.antigo) && Number.isFinite(s.chamadas)
				&& s.lancamentos.every((l) => Number.isFinite(l.quando) && Number.isFinite(l.valor) && typeof l.vidaPropria === "boolean");
			if (!certo) throw new Error("formato errado");
			return s;
		} catch {
			// Sem saber o que foi gasto, conta o dia como cheio: melhor 24 horas sem IA do que passar do teto.
			this.#registrar(`IA: não consegui ler ${this.#arquivo}. Ela fica parada por 24 horas; para voltar antes, feche o Golem e apague o arquivo.`);
			// O negativo em `antigo` tira do total o que é só bloqueio.
			return { antigo: -this.#tetos.dia, chamadas: 0, lancamentos: [{ quando: this.#agora(), valor: this.#tetos.dia, vidaPropria: true }] };
		}
	}

	/** Escreve ao lado e troca de uma vez: uma queda no meio deixa o arquivo antigo inteiro. */
	#gravar(): void {
		const novo = `${this.#arquivo}.novo`;
		try {
			mkdirSync(dirname(this.#arquivo), { recursive: true });
			const f = openSync(novo, "w");
			try {
				writeFileSync(f, JSON.stringify(this.#salvo));
				fsyncSync(f);
			} finally {
				closeSync(f);
			}
			renameSync(novo, this.#arquivo);
		} catch (erro) {
			this.#registrar(`IA: não consegui guardar o gasto (${(erro as NodeJS.ErrnoException).code ?? "erro"}). A conta segue na memória.`);
		}
	}
}

const soma = (ls: readonly Lancamento[]) => ls.reduce((s, l) => s + l.valor, 0);
