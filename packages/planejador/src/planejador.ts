import type { Jogo, Receita } from "./dados.ts";
import { FONTES, type Fonte } from "./fontes.ts";

export type Pedido =
	/** Garante que existam `quantidade`; não faz outro se já houver. */
	| { tipo: "ter"; item: string; quantidade: number }
	/** Fabrica ou coleta `quantidade` novos, além do que já existe. */
	| { tipo: "fazer"; item: string; quantidade: number };

export type Passo =
	| { tipo: "bau"; bau: string; item: string; quantidade: number }
	/** `basta`: o que o pedido usa; o resto da quantidade é para já deixar pronto, e não vale uma viagem. */
	| { tipo: "coletar"; item: string; quantidade: number; blocos: readonly string[]; ferramentas?: string[]; basta?: number }
	| { tipo: "cacar"; item: string; quantidade: number; mobs: readonly string[] }
	| { tipo: "fabricar"; receita: Receita; vezes: number; escolha: (string | null)[]; mesa: boolean }
	| { tipo: "fundir"; receita: Receita; vezes: number; entrada: string; combustivel: string; quantidadeCombustivel: number };

export interface Situacao {
	inventario: ReadonlyMap<string, number>;
	/** Baús conhecidos e quanto custa, em segundos, ir até cada um. */
	baus?: readonly { id: string; itens: ReadonlyMap<string, number>; custo: number }[];
	/** Já há uma dessas estações por perto. */
	estacoes?: { mesa?: boolean; fornalha?: boolean };
	/** Quanto mais do mesmo ainda cabe na fornalha dele que já está acesa ali perto, sem precisar de outra. */
	noFogo?: ReadonlyMap<string, number>;
	/** Segundos até a fonte conhecida mais próxima; `undefined` quando nenhuma é conhecida. */
	distancia?: (fonte: Fonte) => number | undefined;
}

export interface Politica {
	/** Unidades extras a fazer de cada item quando o material já está na mão. */
	reserva?: ReadonlyMap<string, number>;
	/** Quantidade que nunca é gasta como ingrediente: mínimo guardado ou separado para uma obra. */
	guardar?: ReadonlyMap<string, number>;
}

export class SemPlano extends Error {
	override name = "SemPlano";
}

/** Quanto custa procurar algo sem fonte conhecida, em segundos. */
const CUSTO_DE_PROCURAR = 400;
/** Só existe em bioma raro. Com o mesmo preço da árvore que ele também não viu, o bambu ganhava por ser rápido de cortar, e por um graveto ele andava 200 blocos. */
const RARO = /^(?:bamboo|(?:jungle|mangrove|cherry|pale_oak)_(?:log|sapling))$/;
const procurar = (item: string): number => CUSTO_DE_PROCURAR * (RARO.test(item) ? 5 : 1);
const CUSTO_MESA = 1.5;
const CUSTO_FUNDIR = 11;
/** Itens que cada unidade de combustível funde. Troncos ficam de fora: viram tábua antes. */
const COMBUSTIVEIS: Readonly<Record<string, number>> = { coal: 8, charcoal: 8 };
const FUNDE_POR_TABUA = 1.5;

const ehTabua = (i: string) => i.endsWith("_planks");
/** A partir de quantas pedras uma picareta melhor se paga: são 0,5 s a menos em cada. */
const MUITA_PEDRA = 24;
const ehFerramenta = (i: string) => /_(pickaxe|axe|shovel|hoe|sword)$/.test(i);

/** Transforma "quero isso" na sequência de passos mais barata. Só código: não consulta nenhum modelo. */
export class Planejador {
	readonly #jogo: Jogo;
	readonly #fontes = new Map<string, Fonte[]>();

	constructor(jogo: Jogo, fontes: readonly Fonte[] = FONTES) {
		this.#jogo = jogo;
		for (const f of fontes) this.#fontes.set(f.item, [...(this.#fontes.get(f.item) ?? []), f]);
	}

	/** Lista vazia quer dizer que o pedido já está atendido. */
	planejar(pedido: Pedido, situacao: Situacao, politica: Politica = {}): Passo[] {
		return new Busca(this.#jogo, this.#fontes, situacao, politica).resolver(pedido);
	}

	/** Um plano só para vários itens, com as viagens juntas. O que um pedido separou, outro não usa como ingrediente. */
	planejarVarios(pedidos: readonly Pedido[], situacao: Situacao, politica: Politica = {}): Passo[] {
		return new Busca(this.#jogo, this.#fontes, situacao, politica).resolverVarios(pedidos);
	}

	/** Quantas vezes a receita pode ser feita só com o que está no inventário. */
	maximoPossivel(receita: Receita, inventario: ReadonlyMap<string, number>, politica: Politica = {}): number {
		let vezes = 0;
		const livre = new Map(inventario);
		for (const [i, n] of politica.guardar ?? []) livre.set(i, (livre.get(i) ?? 0) - n);
		for (;;) {
			for (const aceitos of receita.grade) {
				if (!aceitos) continue;
				const item = aceitos.reduce<string | undefined>((m, i) =>
					(livre.get(i) ?? 0) > (m ? livre.get(m)! : 0) ? i : m, undefined);
				if (!item) return vezes;
				livre.set(item, livre.get(item)! - 1);
			}
			vezes++;
			if (vezes >= 64 * 36) return vezes;
		}
	}
}

class Busca {
	readonly #jogo: Jogo;
	readonly #fontes: ReadonlyMap<string, Fonte[]>;
	readonly #situacao: Situacao;
	readonly #politica: Politica;
	/** O que estará livre no inventário no ponto atual do plano. */
	readonly #livre: Map<string, number>;
	readonly #baus: { id: string; itens: Map<string, number>; custo: number }[];
	readonly #custo = new Map<string, number>();
	readonly #passos: Passo[] = [];
	#mesa: boolean;
	#fornalha: boolean;

	constructor(jogo: Jogo, fontes: ReadonlyMap<string, Fonte[]>, situacao: Situacao, politica: Politica) {
		this.#jogo = jogo;
		this.#fontes = fontes;
		this.#situacao = situacao;
		this.#politica = politica;
		this.#livre = new Map(situacao.inventario);
		this.#baus = (situacao.baus ?? []).map((b) => ({ ...b, itens: new Map(b.itens) }));
		this.#mesa = situacao.estacoes?.mesa ?? false;
		this.#fornalha = situacao.estacoes?.fornalha ?? false;
		this.#calcularCustos();
	}

	resolver({ tipo, item, quantidade }: Pedido): Passo[] {
		const tem = this.#livre.get(item) ?? 0;
		const falta = tipo === "ter" ? quantidade - tem : quantidade;
		if (falta <= 0) return [];
		// O que já existe do próprio item não vira ingrediente dele nem conta como novo.
		this.#livre.set(item, 0);
		if (tipo === "ter") this.#buscarNosBaus(item, falta);
		const resta = tipo === "ter" ? falta - (this.#livre.get(item) ?? 0) : falta;
		if (resta > 0) {
			this.#produzir(item, resta, new Set());
			this.#fazerReserva(item);
		}
		return juntarFornadas(juntarColetas(this.#passos), this.#situacao.inventario);
	}

	resolverVarios(pedidos: readonly Pedido[]): Passo[] {
		const faltas: [string, number][] = [];
		// Separa tudo antes de fabricar: senão a escada do telhado levaria as tábuas da parede.
		for (const { tipo, item, quantidade } of pedidos) {
			let tem = tipo === "ter" ? Math.min(quantidade, this.#livre.get(item) ?? 0) : 0;
			// Se ainda vai fazer mais tábuas, a conta fecha no fim. Separadas, as quatro da bancada iam para a obra, e ele fazia mais quatro.
			if (ehTabua(item) && tem < quantidade) tem = 0;
			this.#livre.set(item, (this.#livre.get(item) ?? 0) - tem);
			if (quantidade > tem) faltas.push([item, quantidade - tem]);
		}
		for (const [item, falta] of faltas) this.#usar(item, falta, new Set());
		return juntarFornadas(juntarColetas(this.#passos), this.#situacao.inventario);
	}

	/** Preço de cada item em segundos, partindo das fontes e aplicando as receitas até estabilizar. */
	#calcularCustos(): void {
		// O que não sai do mundo, como o fardo de feno, só vale por estar na mão. Sem preço, nem o que já tem virava trigo e pão.
		for (const [i, n] of this.#situacao.inventario) if (n > 0 && !this.#fontes.has(i)) this.#custo.set(i, CUSTO_DE_PROCURAR);
		for (const [item, fontes] of this.#fontes) this.#custo.set(item, Math.min(...fontes.map((f) => this.#custoFonte(f))));
		for (const b of this.#baus) {
			for (const i of b.itens.keys()) this.#custo.set(i, Math.min(this.#custoDe(i), b.custo / 8));
		}
		for (let mudou = true, voltas = 0; mudou && voltas < 30; voltas++) {
			mudou = false;
			for (const r of this.#jogo.receitas) {
				let total = r.onde === "fornalha" ? CUSTO_FUNDIR : CUSTO_MESA;
				for (const aceitos of r.grade) {
					if (!aceitos) continue;
					let menor = Infinity;
					for (const i of aceitos) menor = Math.min(menor, this.#custoDe(i));
					total += menor;
					if (total === Infinity) break;
				}
				const porUnidade = total / r.quantidade;
				if (porUnidade < this.#custoDe(r.resultado) - 1e-6) {
					this.#custo.set(r.resultado, porUnidade);
					mudou = true;
				}
			}
		}
	}

	#custoDe(item: string): number {
		return this.#custo.get(item) ?? Infinity;
	}

	/** A viagem é dividida por 8: raramente se vai até um lugar por uma unidade só. */
	#custoFonte(f: Fonte): number {
		return f.segundos + (this.#situacao.distancia ? this.#situacao.distancia(f) ?? procurar(f.item) : 30) / 8;
	}

	/** Tira `n` do que está livre, produzindo o que faltar. */
	#usar(item: string, n: number, pilha: ReadonlySet<string>): void {
		const disponivel = this.#disponivel(item);
		if (disponivel < n) {
			this.#buscarNosBaus(item, n - disponivel);
			// Fazer a ferramenta pode gastar parte do que já havia: confere de novo.
			for (let i = 0; i < 3; i++) {
				const resta = n - this.#disponivel(item);
				if (resta <= 0) break;
				this.#produzir(item, resta, pilha);
			}
		}
		this.#livre.set(item, (this.#livre.get(item) ?? 0) - n);
	}

	#disponivel(item: string): number {
		return Math.max(0, (this.#livre.get(item) ?? 0) - (this.#politica.guardar?.get(item) ?? 0));
	}

	#buscarNosBaus(item: string, n: number): void {
		for (const b of [...this.#baus].sort((x, y) => x.custo - y.custo)) {
			const tem = b.itens.get(item) ?? 0;
			if (n <= 0) return;
			if (tem === 0 || b.custo > this.#precoSemBau(item) * n) continue;
			const pega = Math.min(tem, n);
			b.itens.set(item, tem - pega);
			this.#ganhar(item, pega);
			this.#passos.push({ tipo: "bau", bau: b.id, item, quantidade: pega });
			n -= pega;
		}
	}

	#precoSemBau(item: string): number {
		const fontes = this.#fontes.get(item);
		return fontes ? Math.min(...fontes.map((f) => this.#custoFonte(f))) * 8 : Infinity;
	}

	#ganhar(item: string, n: number): void {
		this.#livre.set(item, (this.#livre.get(item) ?? 0) + n);
	}

	#produzir(item: string, n: number, pilha: ReadonlySet<string>): void {
		if (pilha.has(item)) throw new SemPlano(`${item} depende dele mesmo`);
		const dentro = new Set(pilha).add(item);
		const opcoes: { custo: number; fazer: () => void }[] = [];
		for (const f of this.#fontes.get(item) ?? []) {
			opcoes.push({ custo: this.#custoFonte(f) * n, fazer: () => this.#coletar(f, n, dentro) });
		}
		for (const r of this.#jogo.receitasDe(item)) {
			const vezes = Math.ceil(n / r.quantidade);
			const custo = this.#custoAgora(r, vezes, dentro);
			if (custo < Infinity) opcoes.push({ custo, fazer: () => this.#executar(r, vezes, dentro) });
		}
		opcoes.sort((a, b) => a.custo - b.custo);
		this.#primeiraQueDer(opcoes.map((o) => o.fazer), `não sei como conseguir ${item}`);
	}

	/** Tenta as opções em ordem, desfazendo as que não dão certo. O motivo que vale é o da melhor delas. */
	#primeiraQueDer(opcoes: readonly (() => void)[], semOpcao: string): void {
		let motivo: SemPlano | undefined;
		for (const fazer of opcoes) {
			const volta = this.#marcar();
			try {
				fazer();
				return;
			} catch (e) {
				if (!(e instanceof SemPlano)) throw e;
				motivo ??= e;
				volta();
			}
		}
		throw motivo ?? new SemPlano(semOpcao);
	}

	/** Guarda o estado para desfazer uma opção que não deu certo. */
	#marcar(): () => void {
		const livre = new Map(this.#livre);
		const baus = this.#baus.map((b) => new Map(b.itens));
		const { length } = this.#passos;
		const mesa = this.#mesa;
		const fornalha = this.#fornalha;
		return () => {
			this.#livre.clear();
			for (const [k, v] of livre) this.#livre.set(k, v);
			this.#baus.forEach((b, i) => { b.itens = baus[i]!; });
			this.#passos.length = length;
			this.#mesa = mesa;
			this.#fornalha = fornalha;
		};
	}

	/** Custo da receita descontando o que já está na mão. */
	#custoAgora(r: Receita, vezes: number, pilha: ReadonlySet<string>): number {
		const gasto = new Map<string, number>();
		let total = (r.onde === "fornalha" ? CUSTO_FUNDIR : CUSTO_MESA) * vezes;
		for (const aceitos of r.grade) {
			if (!aceitos) continue;
			const item = this.#escolher(aceitos, vezes, pilha, gasto);
			if (!item) return Infinity;
			const ja = gasto.get(item) ?? 0;
			const falta = Math.max(0, vezes - Math.max(0, this.#disponivel(item) - ja));
			// Trigo só se consegue plantando, e custa infinito para o planejador. Já na mão, não custa nada.
			if (falta > 0) total += falta * this.#custoDe(item);
			gasto.set(item, ja + vezes);
		}
		return total;
	}

	/** Entre os itens aceitos em um espaço, o que sai mais barato agora. */
	#escolher(aceitos: readonly string[], vezes: number, pilha: ReadonlySet<string>, gasto: ReadonlyMap<string, number>): string | undefined {
		let melhor: string | undefined;
		let menor = Infinity;
		for (const i of aceitos) {
			const falta = Math.max(0, vezes - Math.max(0, this.#disponivel(i) - (gasto.get(i) ?? 0)));
			// Fazer "oak_wood" para depois fazer tábua joga fora um tronco em cada quatro.
			if (falta > 0 && (pilha.has(i) || (/_wood$/.test(i) && aceitos.includes(i.replace(/^stripped_|_wood$/g, "") + "_log")))) continue;
			const custo = falta === 0 ? 0 : falta * this.#custoPelaMao(i, falta) + this.#viagemDaMadeira(i, falta);
			if (custo < menor) {
				menor = custo;
				melhor = i;
			}
		}
		return melhor;
	}

	/** O resto da ida até a árvore, que o preço por unidade divide por oito: por uma tábua que falta não se vai a 180 blocos havendo outra madeira ao lado. */
	#viagemDaMadeira(item: string, n: number): number {
		// Bambu não tem tronco: sem isto a viagem até ele saía de graça, e para assar carne ele foi buscá-lo a 200 blocos.
		if (item === "bamboo_planks") return this.#disponivel("bamboo_block") * 2 + this.#disponivel("bamboo") * 2 / 9 >= n ? 0 : this.#custoDe("bamboo") * 7;
		if (item === "charcoal") return Math.min(...[...this.#fontes.keys()].filter((i) => i.endsWith("_log")).map((i) => (this.#disponivel(i) >= n ? 0 : this.#custoDe(i) * 7)));
		const [, tipo, forma] = /^(?:stripped_)?(\w+?)_(planks|log|wood)$/.exec(item) ?? [], tronco = `${tipo}_log`;
		if (!this.#fontes.has(tronco) || (item !== tronco && this.#disponivel(tronco) * (forma === "planks" ? 4 : 0.75) >= n)) return 0;
		return this.#custoDe(tronco) * 7;
	}

	/** Uma receita acima: tábua de carvalho sai barata se houver tronco de carvalho na mão. */
	#custoPelaMao(item: string, n: number): number {
		let menor = this.#custoDe(item);
		for (const r of this.#jogo.receitasDe(item)) {
			if (r.onde !== "mesa" || r.grade.length !== 1) continue;
			const vezes = Math.ceil(n / r.quantidade);
			if (r.grade[0]!.some((i) => this.#disponivel(i) >= vezes)) menor = Math.min(menor, CUSTO_MESA / r.quantidade);
		}
		return menor;
	}

	#coletar(f: Fonte, n: number, pilha: ReadonlySet<string>): void {
		if (f.tipo === "mob") {
			this.#passos.push({ tipo: "cacar", item: f.item, quantidade: n, mobs: f.de });
		} else {
			const ferramentas = f.exige && this.#jogo.ferramentasPara(f.exige, f.de);
			if (ferramentas && f.item === "cobblestone" && n >= MUITA_PEDRA) n += this.#picaretaDePedra(ferramentas, pilha);
			if (ferramentas) this.#garantirFerramenta(ferramentas, pilha);
			this.#passos.push({ tipo: "coletar", item: f.item, quantidade: n, blocos: f.de, ...(ferramentas ? { ferramentas } : {}) });
		}
		this.#ganhar(f.item, n);
	}

	/**
	 * A de pedra quebrou no meio de um serviço grande: a mais barata seria a de madeira, que leva o dobro do tempo por
	 * bloco e quebra antes. Faz outra com a pedra que já juntou, mesmo separada, e devolve quantas repor.
	 */
	#picaretaDePedra(servem: readonly string[], pilha: ReadonlySet<string>): number {
		const tenho = (i: string) => Math.max(this.#livre.get(i) ?? 0, this.#situacao.inventario.get(i) ?? 0);
		if (pilha.has("stone_pickaxe") || tenho("cobblestone") < 3 || servem.some((t) => !/^(wooden|golden)_/.test(t) && tenho(t) > 0)) return 0;
		const volta = this.#marcar();
		try {
			this.#ganhar("cobblestone", 3);
			this.#produzir("stone_pickaxe", 1, pilha);
			return 3;
		} catch (e) {
			if (!(e instanceof SemPlano)) throw e;
			volta();
			return 0;
		}
	}

	#garantirFerramenta(servem: readonly string[], pilha: ReadonlySet<string>): void {
		if (servem.some((t) => (this.#livre.get(t) ?? 0) > 0 || (this.#situacao.inventario.get(t) ?? 0) > 0)) return;
		const ordem = servem.filter((t) => !pilha.has(t)).sort((a, b) => this.#custoDe(a) - this.#custoDe(b));
		// A mais barata pode depender do próprio item que se quer, como picareta de cobre para pegar cobre.
		this.#primeiraQueDer(ordem.filter((t) => this.#custoDe(t) < Infinity).map((t) => () => {
			this.#buscarNosBaus(t, 1);
			if ((this.#livre.get(t) ?? 0) === 0) this.#produzir(t, 1, pilha);
		}), `sem ferramenta possível entre ${servem.join(", ")}`);
	}

	#executar(r: Receita, vezes: number, pilha: ReadonlySet<string>): void {
		if (r.onde === "fornalha") {
			this.#fundir(r, vezes, pilha);
			return;
		}
		// Primeiro o material, depois a bancada: assim uma viagem só traz a madeira dos dois.
		const mesa = !r.cabeNoInventario;
		if (mesa && !this.#mesa) this.#garantirEstacao("crafting_table", pilha);
		// Ingrediente que não dá certo sai da escolha: tábua de bambu pede bancada, então não serve para fazer uma.
		const evitar = new Set(pilha);
		for (let motivo: SemPlano | undefined; ; ) {
			const gasto = new Map<string, number>();
			const escolha = r.grade.map((aceitos) => {
				if (!aceitos) return null;
				const item = this.#escolher(aceitos, vezes, evitar, gasto);
				if (!item) throw motivo ?? new SemPlano(`sem ingrediente possível para ${r.id}`);
				gasto.set(item, (gasto.get(item) ?? 0) + vezes);
				return item;
			});
			const volta = this.#marcar();
			let atual = "";
			try {
				for (const [item, n] of gasto) this.#usar(atual = item, n, pilha);
			} catch (e) {
				if (!(e instanceof SemPlano) || evitar.has(atual)) throw e;
				motivo ??= e;
				evitar.add(atual);
				volta();
				continue;
			}
			this.#passos.push({ tipo: "fabricar", receita: r, vezes, escolha, mesa });
			this.#ganhar(r.resultado, vezes * r.quantidade);
			return;
		}
	}

	#garantirEstacao(estacao: "crafting_table" | "furnace", pilha: ReadonlySet<string>): void {
		// A que está separada para a obra também serve: ele a usa e leva de volta. Sem isto saíam duas bancadas e duas fornalhas.
		const separada = (this.#situacao.inventario.get(estacao) ?? 0) > 0 || this.#passos.some((p) => (p.tipo === "fabricar" ? p.receita.resultado : p.tipo === "bau" ? p.item : "") === estacao);
		if ((this.#livre.get(estacao) ?? 0) === 0 && !separada) {
			this.#buscarNosBaus(estacao, 1);
			if ((this.#livre.get(estacao) ?? 0) === 0) this.#produzir(estacao, 1, pilha);
		}
		if (estacao === "crafting_table") this.#mesa = true;
		else this.#fornalha = true;
	}

	#fundir(r: Receita, vezes: number, pilha: ReadonlySet<string>): void {
		const entrada = this.#escolher(r.grade[0]!, vezes, pilha, new Map());
		if (!entrada) throw new SemPlano(`sem ingrediente possível para ${r.id}`);
		const caca = this.#fontes.get(entrada)?.every((f) => f.tipo === "mob") ?? false;
		if (caca) this.#usar(entrada, vezes, pilha);
		if (!this.#fornalha && (this.#situacao.noFogo?.get(r.resultado) ?? 0) < vezes) this.#garantirEstacao("furnace", pilha);
		if (!caca) this.#usar(entrada, vezes, pilha);
		const { combustivel, quantidade } = this.#combustivel(vezes, pilha);
		this.#usar(combustivel, quantidade, pilha);
		this.#passos.push({ tipo: "fundir", receita: r, vezes, entrada, combustivel, quantidadeCombustivel: quantidade });
		this.#ganhar(r.resultado, vezes * r.quantidade);
	}

	#combustivel(vezes: number, pilha: ReadonlySet<string>): { combustivel: string; quantidade: number } {
		const opcoes: { combustivel: string; quantidade: number; custo: number }[] = [];
		const tabuas = this.#jogo.receitas.filter((r) => ehTabua(r.resultado)).map((r) => r.resultado);
		for (const [c, porUnidade] of [...Object.entries(COMBUSTIVEIS), ...tabuas.map((t) => [t, FUNDE_POR_TABUA] as const)]) {
			if (pilha.has(c)) continue;
			const quantidade = Math.ceil(vezes / porUnidade);
			const falta = Math.max(0, quantidade - this.#disponivel(c));
			// Buscar combustível longe só para uma fornada raramente compensa: a viagem inteira conta.
			const custo = falta === 0 ? 0 : falta * this.#custoPelaMao(c, falta) + (this.#fontes.has(c) ? this.#precoSemBau(c) - this.#custoDe(c) : this.#viagemDaMadeira(c, falta));
			opcoes.push({ combustivel: c, quantidade, custo });
		}
		const melhor = opcoes.sort((a, b) => a.custo - b.custo)[0];
		if (!melhor || melhor.custo === Infinity) throw new SemPlano("sem combustível possível");
		return melhor;
	}

	/** Aproveita a viagem à bancada: faz a reserva só se o material já estiver na mão. */
	#fazerReserva(item: string): void {
		const reserva = this.#politica.reserva?.get(item) ?? 0;
		const ultimo = this.#passos.at(-1);
		if (reserva <= 0 || ultimo?.tipo !== "fabricar" || ultimo.receita.resultado !== item) return;
		const custo = new Map<string, number>();
		for (const i of ultimo.escolha) if (i) custo.set(i, (custo.get(i) ?? 0) + 1);
		const cabem = Math.min(...[...custo].map(([i, n]) => Math.floor(this.#disponivel(i) / n)));
		const extra = Math.min(Math.ceil(reserva / ultimo.receita.quantidade), cabem);
		if (extra <= 0) return;
		for (const [i, n] of custo) this.#livre.set(i, this.#livre.get(i)! - n * extra);
		ultimo.vezes += extra;
		this.#ganhar(item, extra * ultimo.receita.quantidade);
	}
}

/** Junta coletas do mesmo item na primeira vez em que ele aparece, para fazer uma viagem só. */
function juntarColetas(passos: Passo[]): Passo[] {
	const primeira = new Map<string, Extract<Passo, { tipo: "coletar" | "cacar" | "bau" }>>();
	const saida: Passo[] = [];
	for (const p of passos) {
		if (p.tipo === "fabricar" || p.tipo === "fundir") {
			saida.push(p);
			continue;
		}
		const chave = `${p.tipo}:${p.tipo === "bau" ? p.bau : ""}:${p.item}`;
		const antes = primeira.get(chave);
		if (antes) {
			antes.quantidade += p.quantidade;
			continue;
		}
		const novo = { ...p };
		primeira.set(chave, novo);
		saida.push(novo);
	}
	return saida;
}

/**
 * Adianta para a primeira fornada as da mesma receita que vêm depois, até onde o material na mão der. Cada peça da obra
 * pede as suas tábuas, e sem isto ele fazia de quatro em quatro, trinta vezes seguidas.
 */
function juntarFornadas(passos: Passo[], inventario: ReadonlyMap<string, number>): Passo[] {
	// Tábua é tábua, saia de tronco ou de tronco descascado: usa já o que está na mão, e a fornada de depois diminui.
	const mesma = (a: Fabricar, b: Passo): b is Fabricar => b.tipo === "fabricar" && b.receita === a.receita && (a.receita.grade.length === 1 || b.escolha.every((x, i) => x === a.escolha[i]));
	const estoque = new Map(inventario);
	for (let i = 0; i < passos.length; i++) {
		const p = passos[i]!;
		if (p.tipo === "fabricar") {
			const usa = contarEscolha(p);
			// O menor estoque de cada material daqui até a fornada que se quer adiantar.
			const agora = new Map(estoque);
			mudar(agora, p);
			const menor = new Map([...usa.keys()].map((m) => [m, agora.get(m) ?? 0]));
			for (let j = i + 1; j < passos.length; j++) {
				const q = passos[j]!;
				if (mesma(p, q)) {
					const cabem = Math.min(q.vezes, ...[...usa].map(([m, n]) => Math.floor(Math.max(0, menor.get(m)!) / n)));
					if (cabem > 0) {
						p.vezes += cabem;
						q.vezes -= cabem;
						for (const [m, n] of usa) {
							menor.set(m, menor.get(m)! - n * cabem);
							agora.set(m, agora.get(m)! - n * cabem);
						}
						agora.set(p.receita.resultado, (agora.get(p.receita.resultado) ?? 0) + cabem * p.receita.quantidade);
					}
					if (q.vezes === 0) {
						passos.splice(j--, 1);
						continue;
					}
				}
				mudar(agora, q);
				for (const m of usa.keys()) menor.set(m, Math.min(menor.get(m)!, agora.get(m) ?? 0));
			}
		}
		mudar(estoque, p);
	}
	return passos;
}

type Fabricar = Extract<Passo, { tipo: "fabricar" }>;

/** Quanto uma vez da receita gasta de cada material. */
function contarEscolha(p: Fabricar): Map<string, number> {
	const usa = new Map<string, number>();
	for (const i of p.escolha) if (i) usa.set(i, (usa.get(i) ?? 0) + 1);
	return usa;
}

/** O que o passo tira e põe na mochila. */
function mudar(estoque: Map<string, number>, p: Passo): void {
	const soma = (i: string, n: number) => estoque.set(i, (estoque.get(i) ?? 0) + n);
	if (p.tipo === "fabricar") {
		for (const [i, n] of contarEscolha(p)) soma(i, -n * p.vezes);
		soma(p.receita.resultado, p.vezes * p.receita.quantidade);
	} else if (p.tipo === "fundir") {
		soma(p.entrada, -p.vezes);
		soma(p.combustivel, -p.quantidadeCombustivel);
		soma(p.receita.resultado, p.vezes * p.receita.quantidade);
	} else soma(p.item, p.quantidade);
}

export { ehFerramenta };
