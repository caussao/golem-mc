import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CerebroClaude, type Cerebro, type ConfigIA, lerConfigIA, SemIA } from "@golem/cerebro";
import { acabar, CATALOGO, desenhar, type DoCatalogo, escreverGuardada, gerar, type Grupo, GRUPOS, type Guardada, lerGuardada, materiais, paraPng, pastaDe, type Projeto, validar, type Vista, VISTAS_DA_FOTO } from "@golem/construcao";
import { Jogo } from "@golem/planejador";
import { nomeEmPortugues } from "../../golem/src/nomes.ts";
import { gravar } from "./configuracao.ts";
import { GASTO_DAS_CONSTRUCOES } from "./gastos.ts";
import { PORQUE } from "./ia.ts";

/** O que já foi pedido à IA em uma construção da pessoa. */
interface Ficha { nome: string; texto: string; pedidos: { quando: number; frase: string }[] }
interface NaLista { id: string; nome: string; vista?: string; quando?: number }
export interface Detalhe extends NaLista {
	texto: string;
	grupo: Grupo | "minhas";
	tamanho: { x: number; y: number; z: number };
	materiais: { nome: string; quantidade: number }[];
	vistas: { id: string; titulo: string }[];
	pedidos: Ficha["pedidos"];
	/** O que dizer a um Golem para ele erguer. */
	frase?: string;
	/** Por que eles ainda não conseguem erguer. */
	impede?: string;
	desfaz: boolean;
}
export interface Trabalho { id?: string; nome: string; frase: string; desde: number; fim?: number; pronta?: string; motivo?: string }

/**
 * Um desenho custa perto de um terço do limite padrão de uma hora, que existe para um Golem sozinho não disparar a gastar.
 * Aqui cada pedido é um clique da pessoa: no plano, que não cobra por uso, e se ela não mexeu no limite, vale só o do dia.
 */
export function comFolga(c: ConfigIA): ConfigIA {
	if (!c.plano) return c;
	const padrao = lerConfigIA({ plano: true }), igual = <T>(a: T, b: T, novo: T) => (a === b ? novo : a);
	return {
		...c, tetos: { ...c.tetos, hora: igual(c.tetos.hora, padrao.tetos.hora, Math.max(c.tetos.hora, c.tetos.dia)) },
		// Mexer numa obra de milhares de blocos pode passar dos cinco minutos.
		prazos: { ...c.prazos, arquiteto: igual(c.prazos.arquiteto, padrao.prazos.arquiteto, 600) },
	};
}

/** O que o desenho mostra sem o jogo: a porta fica virada para o norte. */
const DESENHOS: Readonly<Record<string, Vista>> = { frente: "nordeste", fundos: "sudoeste", cima: "planta" };
const ARQUIVO = "construcao.json", FICHA = "ficha.json";
const MAX_FRASE = 600;

export interface OpcoesDasConstrucoes {
	/** Pasta com uma pasta por tipo, e dentro uma por construção. As da pessoa ficam em `minhas`. */
	pasta: string;
	dados: string;
	ia(): ConfigIA;
	jar(): string | undefined;
	/** Outra IA no lugar da de verdade, para os testes. */
	cerebro?: Pick<Cerebro, "projetar">;
}

/** As construções prontas e as da pessoa, e os pedidos para a IA criar ou mudar uma. */
export class Construcoes {
	readonly #o: OpcoesDasConstrucoes;
	readonly #minhas: string;
	readonly #projetos = new Map<string, Projeto>();
	readonly #desenhos = new Map<string, Buffer>();
	#trabalho: Trabalho | undefined;
	#parar: AbortController | undefined;

	constructor(o: OpcoesDasConstrucoes) {
		this.#o = o;
		this.#minhas = join(o.pasta, "minhas");
	}

	listar(): { grupos: { id: Grupo; titulo: string; itens: NaLista[] }[]; minhas: NaLista[]; trabalho?: Trabalho } {
		const daPronta = (c: DoCatalogo): NaLista => ({ id: c.id, nome: c.nome, vista: this.#vistas(c.id)[0]!.id });
		const pastas = existsSync(this.#minhas) ? readdirSync(this.#minhas, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(this.#minhas, e.name, ARQUIVO))) : [];
		const minhas = pastas.flatMap(({ name }): NaLista[] => {
			// Uma pasta estragada não pode esconder as outras.
			try { return [{ id: `minhas/${name}`, nome: this.#ficha(name).nome, vista: "frente", quando: statSync(join(this.#minhas, name, ARQUIVO)).mtimeMs }]; } catch { return []; }
		}).sort((a, b) => b.quando! - a.quando!);
		return {
			grupos: (Object.entries(GRUPOS) as [Grupo, string][]).map(([id, titulo]) => ({ id, titulo, itens: CATALOGO.filter((c) => c.grupo === id).map(daPronta) })),
			minhas, ...(this.#trabalho ? { trabalho: this.#trabalho } : {}),
		};
	}

	abrir(id: string): Detalhe {
		const projeto = this.#projeto(id);
		const pronta = this.#pronta(id);
		const ficha = pronta ? { nome: pronta.nome, texto: pronta.texto, pedidos: [] } : this.#ficha(this.#pastaDaMinha(id));
		const impede = pronta ? (pronta.frase ? undefined : "Os Golems ainda não aprenderam a erguer esta.") : oQueImpede(projeto);
		const frase = pronta ? pronta.frase : `construir a planta ${ficha.nome}`;
		return {
			id, nome: ficha.nome, texto: ficha.texto, grupo: pronta?.grupo ?? "minhas", tamanho: projeto.tamanho, pedidos: ficha.pedidos, vistas: this.#vistas(id),
			materiais: [...materiais(projeto.blocos)].filter(([i]) => i !== "air").sort((a, b) => b[1] - a[1]).map(([i, quantidade]) => ({ nome: nomeEmPortugues(i, quantidade), quantidade })),
			...(impede ? { impede } : frase ? { frase } : {}),
			desfaz: !pronta && this.#anteriores(this.#pastaDaMinha(id)).length > 0,
		};
	}

	foto(id: string, vista: string): Buffer {
		const foto = this.#foto(id, vista);
		if (foto) return readFileSync(foto);
		const lado = DESENHOS[vista];
		if (!lado) throw new Error("essa foto não existe");
		const chave = `${id} ${vista}`;
		let png = this.#desenhos.get(chave);
		if (!png) this.#desenhos.set(chave, png = paraPng(desenhar(this.#projeto(id), lado)));
		return png;
	}

	/** Começa a criar uma nova ou, com `id`, a mudar uma que existe. A pronta nunca muda: sai uma cópia. */
	pedir(frase: unknown, id?: string): Trabalho {
		if (typeof frase !== "string" || !frase.trim()) throw new Error("escreva o que você quer");
		if (frase.length > MAX_FRASE) throw new Error(`o pedido ficou comprido demais: use até ${MAX_FRASE} letras`);
		if (this.#trabalho && !this.#trabalho.fim) throw new Error(`a IA ainda está desenhando ${this.#trabalho.nome}: espere terminar`);
		const config = this.#o.ia();
		if (!config.ligada) throw new Error("quem desenha é a IA, e ela está desligada: ligue na aba IA");
		const atual = id === undefined ? undefined : this.#guardada(id);
		const t: Trabalho = { ...(id === undefined ? {} : { id }), nome: id === undefined ? "a construção nova" : this.#nome(id), frase: frase.trim(), desde: Date.now() };
		this.#trabalho = t;
		this.#parar = new AbortController();
		const sinal = this.#parar.signal;
		this.#fazer(t, atual, config, sinal).then((pronta) => { t.pronta = pronta; }, (e: unknown) => {
			t.motivo = sinal.aborted ? "Você cancelou o pedido." : `Não deu: ${porque(e)}. Nada mudou.`;
			if (!sinal.aborted) console.error(`construções: ${(e as Error).message}`);
		}).finally(() => { t.fim = Date.now(); });
		return t;
	}

	cancelar(): void { this.#parar?.abort(); }

	/** Volta para como estava antes da última mudança. */
	desfazer(id: string): void {
		const pasta = this.#pastaDaMinha(id), ultima = this.#anteriores(pasta).at(-1);
		if (ultima === undefined) throw new Error("não há mudança para desfazer");
		this.#conferirLivre(id);
		renameSync(join(this.#minhas, pasta, `antes-${ultima}.json`), join(this.#minhas, pasta, ARQUIVO));
		const ficha = this.#ficha(pasta);
		gravar(join(this.#minhas, pasta, FICHA), JSON.stringify({ ...ficha, pedidos: ficha.pedidos.slice(0, -1) }, null, "\t"));
		this.#mudou(id);
	}

	/** Sai da lista, mas os arquivos ficam em `minhas/.apagadas`. */
	apagar(id: string): void {
		const pasta = this.#pastaDaMinha(id), lixo = join(this.#minhas, ".apagadas");
		this.#conferirLivre(id);
		mkdirSync(lixo, { recursive: true });
		renameSync(join(this.#minhas, pasta), join(lixo, `${pasta}-${Date.now()}`));
		this.#mudou(id);
	}

	async #fazer(t: Trabalho, atual: Guardada | undefined, config: ConfigIA, sinal: AbortSignal): Promise<string> {
		const cerebro = this.#o.cerebro ?? await this.#ligarIA(comFolga(config));
		const planta = await cerebro.projetar({
			de: "dono", frase: t.frase, pedido: {}, madeiraDaRegiao: "oak", preferencias: [], livre: true,
			...(atual ? { atual: atual.planta ? { planta: atual.planta } : { pronta: atual.projeto } } : {}),
		}, sinal);
		sinal.throwIfAborted();
		const base = atual && !atual.planta ? atual.projeto : undefined;
		const projeto = gerar(planta, { livre: true, ...(base ? { base } : {}) });
		// Por cima de uma obra pronta, a planta só tem a mudança: sozinha ela não refaz a obra.
		const nova: Guardada = { projeto: base ? projeto : acabar(projeto), ...(base ? {} : { planta }) };
		const pedido = { quando: Date.now(), frase: t.frase };
		if (t.id?.startsWith("minhas/")) {
			const pasta = this.#pastaDaMinha(t.id), onde = join(this.#minhas, pasta), ficha = this.#ficha(pasta);
			renameSync(join(onde, ARQUIVO), join(onde, `antes-${(this.#anteriores(pasta).at(-1) ?? 0) + 1}.json`));
			this.#guardar(pasta, nova, { ...ficha, pedidos: [...ficha.pedidos, pedido] });
			this.#mudou(t.id);
			return t.id;
		}
		const pronta = t.id === undefined ? undefined : this.#pronta(t.id);
		const nome = this.#nomeLivre(pronta ? `${pronta.nome} mudado` : planta.nome);
		this.#guardar(pastaDe(nome), nova, { nome, texto: pronta ? `Feita a partir de: ${pronta.nome}.` : "Criada pela IA a seu pedido.", pedidos: [pedido] });
		return `minhas/${pastaDe(nome)}`;
	}

	async #ligarIA(config: ConfigIA): Promise<Pick<Cerebro, "projetar">> {
		const jar = this.#o.jar();
		if (!jar) throw new Error("ligue o mundo uma vez antes: ele baixa a lista de blocos do jogo");
		return new CerebroClaude({ config, jogo: await Jogo.doJar(jar), arquivoDeGasto: join(this.#o.dados, GASTO_DAS_CONSTRUCOES), registrar: (texto) => console.log(texto) });
	}

	#guardar(pasta: string, g: Guardada, ficha: Ficha): void {
		const onde = join(this.#minhas, pasta);
		mkdirSync(onde, { recursive: true });
		for (const [nome, vista] of Object.entries(DESENHOS)) writeFileSync(join(onde, `${nome}.png`), paraPng(desenhar(g.projeto, vista)));
		gravar(join(onde, FICHA), JSON.stringify(ficha, null, "\t"));
		// Por último: é ele que põe a construção na lista.
		gravar(join(onde, ARQUIVO), escreverGuardada(g));
	}

	/** "chalé mudado", "chalé mudado 2". O Golem acha pelo nome, então não pode repetir. */
	#nomeLivre(nome: string): string {
		const limpo = nome.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
		const certo = pastaDe(limpo) ? limpo[0]!.toUpperCase() + limpo.slice(1) : "Construção";
		for (let n = 1; ; n++) {
			const este = n === 1 ? certo : `${certo} ${n}`;
			if (!existsSync(join(this.#minhas, pastaDe(este))) && !CATALOGO.some((c) => c.id === pastaDe(este))) return este;
		}
	}

	#mudou(id: string): void {
		this.#projetos.delete(id);
		for (const v of Object.keys(DESENHOS)) this.#desenhos.delete(`${id} ${v}`);
		// As fotos guardadas são da versão que saiu.
		const onde = join(this.#minhas, id.slice("minhas/".length));
		if (existsSync(join(onde, ARQUIVO))) for (const [nome, vista] of Object.entries(DESENHOS)) writeFileSync(join(onde, `${nome}.png`), paraPng(desenhar(this.#projeto(id), vista)));
	}

	#conferirLivre(id: string): void {
		if (this.#trabalho?.id === id && !this.#trabalho.fim) throw new Error("a IA está mexendo nesta: espere terminar");
	}

	#pronta(id: string): DoCatalogo | undefined { return CATALOGO.find((c) => c.id === id); }

	/** O nome da pasta, só se ela existe: o que vem da tela nunca vira caminho. */
	#pastaDaMinha(id: string): string {
		const [, pasta] = /^minhas\/([a-z0-9-]+)$/.exec(id) ?? [];
		if (!pasta || !existsSync(join(this.#minhas, pasta, ARQUIVO))) throw new Error("essa construção não existe mais");
		return pasta;
	}

	#ficha(pasta: string): Ficha { return JSON.parse(readFileSync(join(this.#minhas, pasta, FICHA), "utf8")) as Ficha; }
	#nome(id: string): string { return this.#pronta(id)?.nome ?? this.#ficha(this.#pastaDaMinha(id)).nome; }

	#guardada(id: string): Guardada {
		const pronta = this.#pronta(id);
		if (!pronta) return lerGuardada(readFileSync(join(this.#minhas, this.#pastaDaMinha(id), ARQUIVO), "utf8"));
		return { projeto: this.#projeto(id), ...(pronta.planta ? { planta: pronta.planta() } : {}) };
	}

	#projeto(id: string): Projeto {
		let p = this.#projetos.get(id);
		if (!p) this.#projetos.set(id, p = this.#pronta(id)?.projeto() ?? this.#guardada(id).projeto);
		return p;
	}

	#anteriores(pasta: string): number[] {
		return readdirSync(join(this.#minhas, pasta)).flatMap((a) => /^antes-(\d+)\.json$/.exec(a)?.[1] ?? []).map(Number).sort((a, b) => a - b);
	}

	#foto(id: string, vista: string): string | undefined {
		if (!Object.hasOwn(VISTAS_DA_FOTO, vista)) return undefined;
		const pronta = this.#pronta(id);
		const arquivo = pronta ? join(this.#o.pasta, pronta.grupo, id, `${vista}.jpg`) : join(this.#minhas, this.#pastaDaMinha(id), `${vista}.png`);
		return existsSync(arquivo) ? arquivo : undefined;
	}

	#vistas(id: string): { id: string; titulo: string }[] {
		const titulos = Object.entries(VISTAS_DA_FOTO);
		const tem = titulos.filter(([v]) => this.#foto(id, v));
		return (tem.length > 0 ? tem : titulos.filter(([v]) => DESENHOS[v])).map(([v, titulo]) => ({ id: v, titulo }));
	}
}

function porque(e: unknown): string {
	if (!(e instanceof SemIA)) return (e as Error).message;
	if (e.motivo === "teto") return `chegou ao ${e.message.replace("teto", "limite").replace(/\d+\.\d+/, (n) => n.replace(".", ","))}, que se muda na aba IA`;
	return PORQUE[e.motivo] ?? e.motivo;
}

function oQueImpede(p: Projeto): string | undefined {
	const [problema] = validar(p);
	return problema && `Os Golems ainda não conseguem erguer esta: ${problema}.`;
}
