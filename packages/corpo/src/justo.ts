import type { Bloco, Corpo, Entidade, Especie, Estado, Pos, Varredura } from "./corpo.ts";
import { CorpoEnvolto } from "./envolto.ts";
import { enxergar, pontosDoBloco } from "./visao.ts";

/** `total`: raio-X, tudo o que o jogo carregou. `justo`: só o que um jogador no lugar dele veria. */
export type Percepcao = "total" | "justo";

/** Até onde se distingue um bloco ou um bicho, em blocos. */
const VISTA = 64;
/**
 * Ninguém precisa ver a pedra para saber que ela está embaixo da terra. Destes, o que o raio-X traz até
 * esta distância continua valendo; não diz nada sobre onde há minério, baú ou caverna.
 */
const TERRENO = /^(stone|deepslate|dirt|coarse_dirt|rooted_dirt|grass_block|podzol|mycelium|mud|sand|red_sand|gravel|sandstone|red_sandstone|terracotta|snow_block|netherrack|andesite|diorite|granite|tuff)$/;
const PERTO_DO_TERRENO = 24;
/** Encostado nele, um bicho é ouvido e um item é sentido, mesmo atrás de um bloco. */
const SENTIDOS = 5;
/** Bicho que saiu de vista continua onde foi visto por este tempo; item no chão, enquanto existir. */
const MEMORIA_DE_BICHO_MS = 10_000;

/** O que se procura escavando. Em `blocos`, enquanto não for visto, aparece como a rocha em volta. */
const TESOURO = /_ore$|^ancient_debris$|^raw_\w+_block$/;
const rocha = (id: string) => (id.startsWith("deepslate_") ? "deepslate" : id === "ancient_debris" || id.startsWith("nether_") ? "netherrack" : "stone");
const DUREZA: Readonly<Record<string, number>> = { stone: 1.5, deepslate: 3, netherrack: 0.4 };

const CANDIDATOS = 160;
const VARRER = { posicoes: 6_000, ms: 300 };
const ESPIAR = { posicoes: 1_600, ms: 120 };
/** Uma negativa vale por este tempo: o mesmo bloco costuma ser lido várias vezes em seguida. */
const NAO_VI_MS = 250;
/** Procurar troncos custa uma varredura a mais. */
const ENTRE_FLORESTAS_MS = 3_000;
const MAXIMO_VISTOS = 60_000;

/** Um bloco no instante em que passou a ser conhecido, com a reta que o mostrou. */
export interface Vista extends Pos { id: string; dimensao: string; olhos: Pos; ponto: Pos }

const olhosDe = (e: Estado): Pos => ({ x: e.x, y: e.y + 1.62, z: e.z });
const meio = (p: Pos): Pos => ({ x: p.x + 0.5, y: p.y + 0.5, z: p.z + 0.5 });
const longe = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const noChao = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;

/**
 * Filtra o que o corpo de dentro percebe. No modo `total`, só repassa.
 *
 * No `justo`, `varrer` e `entidades` entregam o que está em linha de visão a partir dos olhos, para qualquer
 * lado (ele pode virar a cabeça), ou já foi visto antes. Passam sem ver:
 * - o tipo do terreno comum por perto, o relevo e o bioma, que se reconhecem de longe;
 * - bichos e itens a até 5 blocos, que se ouvem, e jogadores, cujo nome aparece através das paredes.
 *
 * `blocos` continua respondendo sobre qualquer posição, porque andar, cavar e construir dependem de saber o
 * que é firme, vazio ou líquido em volta e no caminho. A fronteira é o tesouro: minério que ele ainda não viu
 * vem disfarçado da rocha em volta, como fazem os servidores com proteção contra raio-X. Assim nenhuma
 * habilidade consegue escolher um veio escondido, nem perguntando por ele.
 *
 * O navegador da ponte fica de fora: ele conhece o terreno todo e pode cavar o que estiver na rota.
 */
export class CorpoJusto extends CorpoEnvolto {
	#percepcao: Percepcao;
	#dimensao = "";
	/** O que ele já viu, e o que era. */
	readonly #vistos = new Map<string, string>();
	/** Pedaços do mapa onde já viu um tronco daquela espécie: de longe se vê a floresta, não cada árvore. */
	readonly #florestas = new Set<string>();
	#floresta = 0;
	readonly #naoVi = new Map<string, number>();
	/** Minério que ele cava sem saber: continua disfarçado até sair, ou pareceria que o bloco mudou. */
	#cavando: { chave: string; id: string } | undefined;
	readonly #bichos = new Map<string, { quando: number; onde: Pos }>();
	readonly #aoVer: ((v: Vista) => void) | undefined;

	constructor(dentro: Corpo, o: { percepcao?: Percepcao; aoVer?: (v: Vista) => void } = {}) {
		super(dentro);
		this.#percepcao = o.percepcao ?? "total";
		this.#aoVer = o.aoVer;
	}

	override get percepcao(): Percepcao { return this.#percepcao; }
	override set percepcao(p: Percepcao) {
		this.#percepcao = p;
		this.#naoVi.clear();
		this.#cavando = undefined;
	}

	/** Lugares que ele viu em outra ocasião e ainda lembra. */
	conhecer(dimensao: string, blocos: Iterable<Pos & { id: string }>): void {
		for (const b of blocos) this.#guardar(`${dimensao}:${noChao(b)}`, b.id);
	}

	/** Ele já viu este bloco, sendo o que é? */
	viu(dimensao: string, b: Pos & { id: string }): boolean {
		return this.#vistos.get(`${dimensao}:${noChao(b)}`) === b.id;
	}

	#guardar(chave: string, id: string): void {
		this.#vistos.delete(chave);
		this.#vistos.set(chave, id);
		if (this.#vistos.size > MAXIMO_VISTOS) for (const [velha] of this.#vistos) {
			this.#vistos.delete(velha);
			if (this.#vistos.size <= MAXIMO_VISTOS * 0.9) break;
		}
	}

	/** Testa cada bloco e guarda os que dá para ver. */
	async #olhar(olhos: Pos, blocos: readonly (Pos & { id: string })[], orcamento: typeof VARRER): Promise<void> {
		const dimensao = this.#dimensao;
		const pontos = await enxergar((ps) => this.dentro.blocos(ps), olhos, blocos.map((b) => pontosDoBloco(olhos, b)), orcamento);
		pontos.forEach((ponto, i) => {
			if (!ponto) return;
			const { x, y, z, id } = blocos[i]!;
			this.#guardar(`${dimensao}:${x},${y},${z}`, id);
			this.#aoVer?.({ x, y, z, id, dimensao, olhos, ponto });
		});
	}

	override async estado(): Promise<Estado> {
		const e = await this.dentro.estado();
		this.#dimensao = e.dimensao;
		return e;
	}

	override async varrer(raio: number, procurar: readonly string[] = [], limite = 64): Promise<Varredura> {
		if (this.#percepcao === "total") return this.dentro.varrer(raio, procurar, limite);
		// Quase tudo o que vem está enterrado: pede o máximo, para o que está à vista não ficar de fora.
		const [v, e] = await Promise.all([this.dentro.varrer(raio, procurar, 500), this.estado()]);
		const olhos = olhosDe(e);
		const perto = <T extends Pos>(b: T) => longe(olhos, meio(b));
		const testar = (b: Pos & { id: string }) => perto(b) <= VISTA && !this.viu(v.dimensao, b);
		const comum = (b: Pos & { id: string }) => TERRENO.test(b.id) && perto(b) <= PERTO_DO_TERRENO;

		const candidatos = [...v.pontos.filter(testar), ...v.achados.filter((a) => a.exposto && !comum(a) && testar(a))];
		await this.#olhar(olhos, alternar(candidatos, perto).slice(0, CANDIDATOS), VARRER);
		await this.#verFlorestas(v, olhos, raio);
		return {
			...v, parcial: true,
			pedacos: v.pedacos.map((p) => ({ ...p, contagem: Object.fromEntries(Object.entries(p.contagem).filter(([id]) => this.#florestas.has(`${v.dimensao}:${p.cx},${p.cz}:${id}`))) })),
			pontos: v.pontos.filter((p) => this.viu(v.dimensao, p)),
			achados: v.achados.filter((a) => comum(a) || this.viu(v.dimensao, a)).slice(0, limite),
		};
	}

	/** Um tronco visto basta para saber que ali há árvores. */
	async #verFlorestas(v: Varredura, olhos: Pos, raio: number): Promise<void> {
		const nome = (cx: number, cz: number, id: string) => `${v.dimensao}:${cx},${cz}:${id}`;
		const anotar = (troncos: readonly (Pos & { id: string })[]) => {
			for (const t of troncos) if (this.viu(v.dimensao, t)) this.#florestas.add(nome(Math.floor(t.x / 16), Math.floor(t.z / 16), t.id));
		};
		anotar(v.achados.filter((a) => !TESOURO.test(a.id)));
		const faltam = v.pedacos.flatMap((p) => Object.keys(p.contagem).filter((id) => !TESOURO.test(id) && !this.#florestas.has(nome(p.cx, p.cz, id))));
		if (faltam.length === 0 || Date.now() - this.#floresta < ENTRE_FLORESTAS_MS) return;
		const { achados } = await this.dentro.varrer(raio, [...new Set(faltam)], 500);
		const porPedaco = new Map<string, number>();
		const alguns = achados.filter((a) => {
			const n = nome(Math.floor(a.x / 16), Math.floor(a.z / 16), a.id);
			if (!a.exposto || this.#florestas.has(n) || longe(olhos, meio(a)) > VISTA) return false;
			porPedaco.set(n, (porPedaco.get(n) ?? 0) + 1);
			return porPedaco.get(n)! <= 4;
		});
		await this.#olhar(olhos, alguns.slice(0, CANDIDATOS), VARRER);
		anotar(alguns);
		this.#floresta = Date.now();
	}

	override async blocos(posicoes: readonly Pos[], comFerramenta?: boolean): Promise<Bloco[]> {
		const r = await this.dentro.blocos(posicoes, comFerramenta);
		if (this.#percepcao === "total" || !r.some((b) => TESOURO.test(b.id))) return r;
		if (!this.#dimensao) await this.estado();
		const escondido = (b: Bloco) => TESOURO.test(b.id) && (this.#eOCavado(b) || !this.viu(this.#dimensao, b));
		const agora = Date.now();
		const testar = r.filter((b) => escondido(b) && !this.#eOCavado(b) && (this.#naoVi.get(noChao(b)) ?? 0) < agora);
		if (testar.length > 0) {
			const olhos = olhosDe(await this.estado());
			const aoAlcance = testar.filter((b) => longe(olhos, meio(b)) <= VISTA).sort((a, b) => longe(olhos, meio(a)) - longe(olhos, meio(b))).slice(0, CANDIDATOS);
			await this.#olhar(olhos, aoAlcance, ESPIAR);
			if (this.#naoVi.size > 5_000) this.#naoVi.clear();
			for (const b of testar) if (escondido(b)) this.#naoVi.set(noChao(b), Date.now() + NAO_VI_MS);
		}
		return r.map((b) => (escondido(b) ? disfarcar(b) : b));
	}

	#eOCavado(b: Bloco): boolean {
		return this.#cavando?.chave === noChao(b) && this.#cavando.id === b.id;
	}

	override async quebrar(bloco: Pos): Promise<void> {
		if (this.#percepcao === "justo") {
			const [b] = await this.dentro.blocos([bloco]);
			this.#cavando = b && TESOURO.test(b.id) && !this.viu(this.#dimensao, b) ? { chave: noChao(bloco), id: b.id } : undefined;
		}
		await this.dentro.quebrar(bloco);
	}

	override async pararDeQuebrar(): Promise<void> {
		this.#cavando = undefined;
		await this.dentro.pararDeQuebrar();
	}

	/** O que ele mesmo põe, ele sabe onde está. */
	override async colocar(onde: Pos, estado: string): Promise<{ aceito: boolean; motivo: string }> {
		const r = await this.dentro.colocar(onde, estado);
		if (r.aceito && this.#dimensao) this.#guardar(`${this.#dimensao}:${noChao(onde)}`, estado.split("[")[0]!.replace(/^minecraft:/, ""));
		return r;
	}

	override async entidades(raio: number, especies?: readonly Especie[]): Promise<Entidade[]> {
		const todas = await this.dentro.entidades(raio, especies);
		if (this.#percepcao === "total" || todas.length === 0) return todas;
		const duvida = todas.filter((x) => x.especie !== "player" && x.distancia > SENTIDOS);
		const agora = Date.now();
		const aVista = new Set(todas.filter((x) => !duvida.includes(x)).map((x) => x.uuid));
		const e = duvida.length > 0 ? await this.estado() : undefined;
		if (e) {
			const olhos = olhosDe(e);
			const testar = duvida.filter((x) => x.distancia <= VISTA).slice(0, CANDIDATOS);
			// Pés, tronco e cabeça: basta um deles aparecer.
			const alturas = (x: Entidade) => (x.especie === "item" ? [0.25] : [0.3, 0.9, 1.6]);
			const pontos = await enxergar((ps) => this.dentro.blocos(ps), olhos, testar.map((x) => alturas(x).map((y) => ({ x: x.x, y: x.y + y, z: x.z }))), ESPIAR);
			testar.forEach((x, i) => { if (pontos[i]) aVista.add(x.uuid); });
		}
		for (const [id, b] of this.#bichos) if (agora - b.quando > 300_000) this.#bichos.delete(id);
		return todas.flatMap((x) => {
			if (aVista.has(x.uuid)) {
				this.#bichos.set(x.uuid, { quando: agora, onde: { x: x.x, y: x.y, z: x.z } });
				return [x];
			}
			const antes = this.#bichos.get(x.uuid);
			if (!antes || !e) return [];
			// Item no chão não sai andando: vale enquanto existir. Do bicho só se sabe onde ele estava.
			if (x.especie === "item") return [x];
			const distancia = longe(e, antes.onde);
			return agora - antes.quando < MEMORIA_DE_BICHO_MS && distancia > 2 ? [{ ...x, ...antes.onde, distancia }] : [];
		}).sort((a, b) => a.distancia - b.distancia);
	}
}

function disfarcar(b: Bloco): Bloco {
	const id = rocha(b.id);
	return { ...b, id, estado: id, dureza: DUREZA[id]!, ...(b.soltaItem === undefined ? {} : { soltaItem: true }) };
}

/** Um de cada tipo por vez, do mais perto ao mais longe: cem abóboras não podem esconder um sino. */
function alternar<T extends { id: string }>(blocos: readonly T[], distancia: (b: T) => number): T[] {
	const vez = new Map<string, number>();
	return [...blocos].sort((a, b) => distancia(a) - distancia(b))
		.map((b) => { const n = vez.get(b.id) ?? 0; vez.set(b.id, n + 1); return { b, n }; })
		.sort((x, y) => x.n - y.n).map((x) => x.b);
}
