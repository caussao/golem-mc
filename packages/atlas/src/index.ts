import { mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as dormir } from "node:timers/promises";
import { type Bichos, certezasDe, VILA } from "./alvos.ts";
import { alturaEm, type Azulejo, Cache, LADO, PASSO, POR_LADO } from "./cache.ts";
import { acharJavaDoAtlas, caminhosDoJogo, type Gerador, GeradorDoJogo } from "./gerador.ts";

export { certezasDe, VILA } from "./alvos.ts";
export { alturaEm, type Azulejo, type BiomaDoJogo, Cache } from "./cache.ts";
export { type Gerador, GeradorDoJogo } from "./gerador.ts";
export { AtlasTardio } from "./tardio.ts";
export { lerSeed, seedDaPasta, seedDoMundo } from "./seed.ts";

export interface LugarProvavel { x: number; z: number; /** Mais ou menos onde ele pisaria: a altura é a de até uns 20 blocos dali. */ y?: number; /** O bioma, ou `village`. */ chave: string; certeza: number }

export interface Atlas {
	/** Lugares prováveis, do mais perto ao mais longe; certeza de 0 a 1. Nunca trava: o que ainda não calculou volta vazio e fica pronto depois. */
	procurar(alvo: string, perto: { x: number; z: number; dimensao: string }, raio: number, limite?: number): LugarProvavel[];
	biomaEm(x: number, z: number, dimensao?: string): string | undefined;
}
export interface AtlasAberto extends Atlas {
	/** Espera o mapa em volta ficar calculado. `false`: não deu, ou não coube no prazo. */
	esperar(perto: { x: number; z: number; dimensao: string }, raio: number, prazoMs?: number): Promise<boolean>;
	fechar(): void;
}

export interface OpcoesDoAtlas {
	seed: bigint;
	/** Pasta comum dos Golems deste computador. Cada semente tem o seu arquivo. */
	pasta: string;
	registrar?: (t: string) => void;
	/** O jar do servidor oficial, já baixado. Sem ele, só responde o que já estiver no cache. */
	jar?: string;
	gerador?: Gerador;
}

/** Mais longe que isto não se vai a pé procurar nada, e a memória tem de ter um teto. */
const RAIO_MAXIMO = 4096;
/** Ao calcular, já deixa pronta esta margem: abrir o Java a cada passo custaria caro. */
const MARGEM = 1024;
const POR_LOTE = 8;
/** Dois lugares mais juntos que isto são o mesmo lugar. */
const SEPARADOS = 96, QUADRA = 128;
const MAR = 63;
const DEPOIS_DE_FALHAR = 10 * 60_000, RELER = 1000;
const DIMENSOES = ["overworld", "the_nether", "the_end"];

const versaoDo = (jar: string | undefined) => (jar ? basename(dirname(jar)) : "26.4.1");

export async function abrirAtlas(o: OpcoesDoAtlas): Promise<AtlasAberto | undefined> {
	const dizer = o.registrar ?? (() => {});
	try {
		mkdirSync(o.pasta, { recursive: true });
		const caminhos = o.gerador || !o.jar ? undefined : caminhosDoJogo(o.jar);
		const java = caminhos && await acharJavaDoAtlas();
		const gerador = o.gerador ?? (java ? new GeradorDoJogo({ java, caminhos, seed: o.seed, pasta: o.pasta }) : undefined);
		// O mapa muda com a versão do jogo: cada uma tem o seu arquivo.
		const cache = new Cache(join(o.pasta, `${versaoDo(o.jar)}_${o.seed}.db`));
		if (!gerador && cache.biomas().nomes.size === 0) {
			cache.fechar();
			dizer("sem o mapa pela semente: falta o Java completo ou o jogo baixado");
			return undefined;
		}
		return new AtlasDoMundo(cache, gerador, dizer);
	} catch (e) {
		dizer(`sem o mapa pela semente: ${(e as Error).message}`);
		return undefined;
	}
}

interface Vao { dimensao: string; de: { tx: number; tz: number }; ate: { tx: number; tz: number } }
const chaveDe = (dimensao: string, tx: number, tz: number) => `${dimensao} ${tx} ${tz}`;
const vaoDe = (dimensao: string, x: number, z: number, raio: number): Vao => ({
	dimensao, de: { tx: Math.floor((x - raio) / LADO), tz: Math.floor((z - raio) / LADO) }, ate: { tx: Math.floor((x + raio) / LADO), tz: Math.floor((z + raio) / LADO) },
});
function* azulejosDe({ dimensao, de, ate }: Vao): Generator<{ dimensao: string; tx: number; tz: number }> {
	for (let tx = de.tx; tx <= ate.tx; tx++) for (let tz = de.tz; tz <= ate.tz; tz++) yield { dimensao, tx, tz };
}

class AtlasDoMundo implements AtlasAberto {
	readonly #cache: Cache;
	readonly #gerador: Gerador | undefined;
	readonly #dizer: (t: string) => void;
	readonly #azulejos = new Map<string, Azulejo>();
	/** O que falta calcular, com a distância de quem pediu: o de perto sai primeiro. */
	readonly #faltam = new Map<string, { dimensao: string; tx: number; tz: number; longe: number }>();
	#nomes = new Map<number, string>();
	#bichos: Bichos = new Map();
	#trabalho: Promise<void> | undefined;
	#lidoEm = 0;
	#descansaAte = 0;
	#fechado = false;

	constructor(cache: Cache, gerador: Gerador | undefined, dizer: (t: string) => void) {
		this.#cache = cache;
		this.#gerador = gerador;
		this.#dizer = dizer;
		this.#lerBiomas();
	}

	#lerBiomas(): void {
		const { nomes, bichos } = this.#cache.biomas();
		this.#nomes = nomes;
		this.#bichos = bichos;
	}

	/** Traz do disco o que falta deste pedaço e diz se está completo. O disco só é relido de tempo em tempo. */
	#trazer(vao: Vao): boolean {
		const falta = () => [...azulejosDe(vao)].some((a) => !this.#azulejos.has(chaveDe(a.dimensao, a.tx, a.tz)));
		if (!falta()) return true;
		if (Date.now() - this.#lidoEm < RELER && this.#trabalho) return false;
		this.#lidoEm = Date.now();
		if (this.#nomes.size === 0) this.#lerBiomas();
		for (const a of this.#cache.ler(vao.dimensao, vao.de, vao.ate)) this.#azulejos.set(chaveDe(a.dimensao, a.tx, a.tz), a);
		return !falta();
	}

	/** Nunca lança: quem pergunta está no meio de um serviço, e um mapa quebrado não pode derrubá-lo. */
	#preparar(dimensao: string, x: number, z: number, raio: number): boolean {
		if (this.#fechado || !DIMENSOES.includes(dimensao) || !Number.isFinite(x + z)) return false;
		try {
			if (this.#trazer(vaoDe(dimensao, x, z, raio))) return true;
			this.#pedir(dimensao, x, z, raio + MARGEM);
		} catch (e) {
			this.#falhou(e as Error);
		}
		return false;
	}

	#pedir(dimensao: string, x: number, z: number, raio: number): void {
		if (!this.#gerador || Date.now() < this.#descansaAte) return;
		for (const a of azulejosDe(vaoDe(dimensao, x, z, raio))) {
			const c = chaveDe(a.dimensao, a.tx, a.tz);
			if (!this.#azulejos.has(c)) this.#faltam.set(c, { ...a, longe: Math.hypot((a.tx + 0.5) * LADO - x, (a.tz + 0.5) * LADO - z) });
		}
		this.#trabalho ??= this.#trabalhar(this.#gerador).catch((e: Error) => this.#falhou(e)).finally(() => {
			this.#trabalho = undefined;
			this.#faltam.clear();
		});
	}

	#falhou(e: Error): void {
		if (this.#fechado) return;
		if (Date.now() >= this.#descansaAte) this.#dizer(`o mapa pela semente falhou, e tento de novo mais tarde: ${e.message}`);
		this.#descansaAte = Date.now() + DEPOIS_DE_FALHAR;
	}

	/** Um só programa calcula por vez, os outros esperam e leem o que ele gravou. No fim o Java fecha. */
	async #trabalhar(gerador: Gerador): Promise<void> {
		const inicio = Date.now();
		let feitos = 0, tenhoVez = false;
		// O Java demora a abrir numa máquina cheia: a vez não pode vencer enquanto ele trabalha.
		const renovar = setInterval(() => { if (tenhoVez && !this.#fechado) try { this.#cache.pegarVez(); } catch { /* o laço tenta de novo */ } }, 15_000);
		renovar.unref();
		try {
			while (!this.#fechado) {
				tenhoVez = this.#cache.pegarVez();
				// Depois de pegar a vez: quem a tinha pode ter acabado de gravar justo isto.
				this.#tirarOsProntos();
				const lote = [...this.#faltam].sort((a, b) => a[1].longe - b[1].longe).slice(0, POR_LOTE);
				if (lote.length === 0) break;
				if (!tenhoVez) { await dormir(500); continue; }
				const lista = await gerador.biomas();
				if (this.#nomes.size < lista.length) { this.#cache.guardarBiomas(lista); this.#lerBiomas(); }
				const numeros = new Map([...this.#nomes].map(([n, nome]) => [nome, n]));
				const prontos = (await gerador.calcular(lote.map(([, a]) => ({ dimensao: a.dimensao, tx: a.tx, tz: a.tz })))).map((a) => ({ ...a, biomas: a.biomas.map((b) => numeros.get(lista[b]!.nome)!) }));
				if (this.#fechado) return;
				this.#cache.guardar(prontos);
				for (const a of prontos) { const c = chaveDe(a.dimensao, a.tx, a.tz); this.#azulejos.set(c, a); this.#faltam.delete(c); }
				feitos += prontos.length;
			}
		} finally {
			clearInterval(renovar);
			gerador.fechar();
			if (!this.#fechado) this.#cache.soltarVez();
		}
		if (feitos > 0) this.#dizer(`mapa pela semente: ${feitos} pedaços de ${LADO} blocos em ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
	}

	#tirarOsProntos(): void {
		const todos = [...this.#faltam.values()];
		for (const dimensao of new Set(todos.map((f) => f.dimensao))) {
			const deles = todos.filter((f) => f.dimensao === dimensao), xs = deles.map((f) => f.tx), zs = deles.map((f) => f.tz);
			for (const a of this.#cache.ler(dimensao, { tx: Math.min(...xs), tz: Math.min(...zs) }, { tx: Math.max(...xs), tz: Math.max(...zs) })) {
				const c = chaveDe(dimensao, a.tx, a.tz);
				if (this.#faltam.delete(c)) this.#azulejos.set(c, a);
			}
		}
		if (this.#nomes.size === 0) this.#lerBiomas();
	}

	biomaEm(x: number, z: number, dimensao = "overworld"): string | undefined {
		// O ponto calculado mais perto, que pode ser do azulejo vizinho.
		const [px, pz] = [Math.floor((x + PASSO / 2) / PASSO), Math.floor((z + PASSO / 2) / PASSO)];
		const [tx, tz] = [Math.floor(px / POR_LADO), Math.floor(pz / POR_LADO)];
		const chave = chaveDe(dimensao, tx, tz);
		if (!this.#azulejos.has(chave)) this.#preparar(dimensao, px * PASSO, pz * PASSO, 0);
		const a = this.#azulejos.get(chave);
		return a && this.#nomes.get(a.biomas[(pz - tz * POR_LADO) * POR_LADO + (px - tx * POR_LADO)]!);
	}

	procurar(alvo: string, perto: { x: number; z: number; dimensao: string }, raio: number, limite = 8): LugarProvavel[] {
		const alcance = Math.min(raio, RAIO_MAXIMO);
		if (!(alcance > 0) || limite <= 0) return [];
		// O que já se sabe serve, mesmo com o resto ainda por calcular.
		this.#preparar(perto.dimensao, perto.x, perto.z, alcance);
		const certezas = certezasDe(alvo, this.#bichos);
		if (certezas.size === 0) return [];
		const porNumero = new Float64Array(256);
		for (const [n, nome] of this.#nomes) porNumero[n] = certezas.get(nome) ?? 0;

		/** Um candidato por quadra e bioma: o ponto mais perto, e quantos pontos daquele bioma há ali. */
		const quadras = new Map<string, LugarProvavel & { longe: number; pontos: number }>();
		for (const { tx, tz } of azulejosDe(vaoDe(perto.dimensao, perto.x, perto.z, alcance))) {
			const a = this.#azulejos.get(chaveDe(perto.dimensao, tx, tz));
			if (!a) continue;
			for (const [x, z, y] of certezas.has(VILA) ? a.vilas : []) {
				const longe = Math.hypot(x - perto.x, z - perto.z);
				if (longe <= alcance) quadras.set(`v ${x} ${z}`, { x, z, y, chave: VILA, certeza: certezas.get(VILA)!, longe, pontos: 99 });
			}
			for (let i = 0; i < a.biomas.length; i++) {
				const certeza = porNumero[a.biomas[i]!]!;
				if (certeza === 0) continue;
				const x = tx * LADO + (i % POR_LADO) * PASSO, z = tz * LADO + Math.floor(i / POR_LADO) * PASSO, longe = Math.hypot(x - perto.x, z - perto.z);
				if (longe > alcance) continue;
				const c = `${a.biomas[i]} ${Math.floor(x / QUADRA)} ${Math.floor(z / QUADRA)}`, q = quadras.get(c);
				if (!q) quadras.set(c, { x, z, chave: this.#nomes.get(a.biomas[i]!)!, certeza, longe, pontos: 1 });
				else {
					q.pontos++;
					if (longe < q.longe) Object.assign(q, { x, z, longe });
				}
			}
		}
		// Uma nesga de bioma às vezes não tem o que ele promete.
		const candidatos = [...quadras.values()].map((q) => ({ ...q, certeza: q.pontos < 3 ? q.certeza * 0.7 : q.certeza }));
		candidatos.sort((a, b) => (a.longe + QUADRA) / a.certeza - (b.longe + QUADRA) / b.certeza);
		// Metade da lista é do melhor lugar de cada bioma: sem isto, dez rios perto esconderiam o deserto.
		const melhores = candidatos.filter((c, i) => candidatos.findIndex((o) => o.chave === c.chave) === i).slice(0, Math.ceil(limite / 2));
		const escolhidos: typeof candidatos = [];
		for (const c of [...melhores, ...candidatos]) {
			if (escolhidos.length >= limite) break;
			if (escolhidos.every((e) => Math.hypot(e.x - c.x, e.z - c.z) >= SEPARADOS)) escolhidos.push(c);
		}
		return escolhidos.sort((a, b) => a.longe - b.longe).map(({ x, z, y: dela, chave, certeza }) => {
			const y = dela ?? this.#altura(perto.dimensao, x, z, chave);
			return { x, z, ...(y === undefined ? {} : { y }), chave, certeza: Math.round(certeza * 100) / 100 };
		});
	}

	/** No mar e no rio, a flor da água. */
	#altura(dimensao: string, x: number, z: number, bioma: string): number | undefined {
		if (/river|ocean/.test(bioma)) return MAR;
		const a = this.#azulejos.get(chaveDe(dimensao, Math.floor(x / LADO), Math.floor(z / LADO))), y = a && alturaEm(a, x, z);
		return y === undefined ? undefined : Math.max(MAR, y);
	}

	async esperar(perto: { x: number; z: number; dimensao: string }, raio: number, prazoMs = 60_000): Promise<boolean> {
		for (const fim = Date.now() + prazoMs; Date.now() < fim && !this.#fechado; await dormir(100)) {
			if (this.#preparar(perto.dimensao, perto.x, perto.z, Math.min(raio, RAIO_MAXIMO))) return true;
			if (!this.#trabalho) return false;
		}
		return false;
	}

	fechar(): void {
		if (this.#fechado) return;
		this.#fechado = true;
		this.#gerador?.fechar();
		this.#cache.fechar();
	}
}
