import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Janela, Pilha } from "@golem/corpo";
import type { Receita } from "@golem/planejador";
import { cabeOResultado, fabricar, recolher } from "../src/fabricar.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("sem picareta ele não quebra a fornalha: com a mão ela demora e se perde", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "furnace");
	const ctx = w.contexto();
	const ler = ctx.corpo.blocos.bind(ctx.corpo);
	let quebrou = 0;
	ctx.corpo.blocos = async (ps, detalhe) => (await ler(ps, detalhe)).map((b) => (b.id === "furnace" ? { ...b, soltaItem: false } : b));
	ctx.corpo.quebrar = async () => { quebrou++; };
	await recolher(ctx, { x: 2, y: 64, z: 0 }, "furnace");
	assert.equal(quebrou, 0);
	assert.equal(w.estado({ x: 2, y: 64, z: 0 }), "furnace");
	assert.match(ctx.diario.join(), /sem picareta/);
});

const TABUAS: Receita = { id: "cherry_planks", onde: "mesa", resultado: "cherry_planks", quantidade: 4, grade: [["cherry_log"]], largura: 1, cabeNoInventario: true };
const ESCADAS: Receita = { id: "acacia_stairs", onde: "mesa", resultado: "acacia_stairs", quantidade: 4, largura: 3, cabeNoInventario: false,
	grade: [1, 0, 0, 1, 1, 0, 1, 1, 1].map((n) => (n ? ["acacia_planks"] : null)) };
const passo = (receita: Receita, vezes: number) => ({ tipo: "fabricar" as const, receita, vezes, escolha: receita.grade.map((g) => g?.[0] ?? null), mesa: !receita.cabeNoInventario });

type Vao = { item: string; n: number } | undefined;
/** Os espaços de uma janela com grade, e o que um clique faz neles. */
class Grade {
	vaos: Vao[];
	mao: Vao;
	readonly #receita: Receita;
	readonly #lado: number;
	readonly #servidor: boolean;
	constructor(receita: Receita, vaos: Vao[], servidor: boolean, mao?: Vao) {
		this.#receita = receita;
		this.#lado = receita.cabeNoInventario ? 2 : 3;
		this.vaos = vaos.map((v) => v && { ...v });
		this.#servidor = servidor;
		this.mao = mao && { ...mao };
	}
	copia(servidor: boolean): Grade { return new Grade(this.#receita, this.vaos, servidor, this.mao); }
	get mochila(): number { return this.#lado === 2 ? 9 : 10; }
	#pronto(): Vao { return this.vaos[0]; }
	/** Só o servidor sabe o que a grade dá: o jogo de quem clica espera ele dizer. */
	#calcular(): void {
		if (!this.#servidor) return;
		const { grade, largura, resultado, quantidade } = this.#receita;
		const certo = Array.from({ length: this.#lado ** 2 }, (_, i) => {
			const [x, y] = [i % this.#lado, Math.floor(i / this.#lado)];
			return (this.vaos[1 + i]?.item) === (x < largura ? grade[y * largura + x]?.[0] : undefined);
		}).every(Boolean);
		this.vaos[0] = certo ? { item: resultado, n: quantidade } : undefined;
	}
	#guardar(v: { item: string; n: number }): void {
		const lugares = Array.from({ length: 36 }, (_, i) => this.mochila + i);
		for (const l of lugares) {
			const la = this.vaos[l];
			if (la?.item !== v.item) continue;
			const passa = Math.min(v.n, 64 - la.n);
			la.n += passa;
			v.n -= passa;
		}
		const livre = lugares.find((l) => !this.vaos[l]);
		if (v.n > 0 && livre !== undefined) {
			this.vaos[livre] = { ...v };
			v.n = 0;
		}
	}
	clicar(l: number, modo: "pegar" | "mover", botao: number): void {
		const v = this.vaos[l];
		if (modo === "mover" && v && l === 0) {
			do {
				const antes = v.n;
				this.#guardar(v);
				if (v.n === antes) break;
				for (let i = 1; i <= this.#lado ** 2; i++) {
					const g = this.vaos[i];
					if (g && --g.n === 0) this.vaos[i] = undefined;
				}
				this.vaos[0] = undefined;
				this.#calcular();
				v.n = this.#pronto()?.n ?? 0;
			} while (this.#pronto());
		} else if (modo === "mover" && v) {
			this.#guardar(v);
			if (v.n === 0) this.vaos[l] = undefined;
		} else if (modo === "pegar" && !this.mao && v) {
			const leva = botao === 1 ? Math.ceil(v.n / 2) : v.n;
			this.mao = { item: v.item, n: leva };
			if ((v.n -= leva) === 0) this.vaos[l] = undefined;
		} else if (modo === "pegar" && this.mao && (!v || v.item === this.mao.item)) {
			const poe = botao === 1 ? 1 : this.mao.n;
			this.vaos[l] = { item: this.mao.item, n: (v?.n ?? 0) + poe };
			if ((this.mao.n -= poe) === 0) this.mao = undefined;
		}
		if (l > 0 && l < this.mochila) this.#calcular();
	}
}

/** Uma bancada (ou a grade da mochila) num servidor que só responde de `tique` em `tique` ms. */
function oficina(t: TestContext, receita: Receita, itens: readonly (readonly [string, number])[], tique: number) {
	let agora = 1_000_000;
	t.mock.method(Date, "now", () => agora);
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	if (!receita.cabeNoInventario) w.mundo.set("2,64,0", "crafting_table");
	const ctx = w.contexto();
	const vazia = new Grade(receita, [], true);
	const vaos: Vao[] = Array.from({ length: vazia.mochila + 36 }, () => undefined);
	itens.forEach(([item, n], i) => { vaos[vazia.mochila + i] = { item, n }; });
	const servidor = new Grade(receita, vaos, true);
	let cliente = servidor.copia(false);
	const fila: [number, "pegar" | "mover", number][] = [];
	let proximo = agora + tique;
	const passar = (ms: number) => {
		agora += ms;
		if (agora < proximo) return;
		proximo = agora + tique;
		if (fila.length === 0) return;
		for (const c of fila.splice(0)) servidor.clicar(...c);
		cliente = servidor.copia(false);
	};
	let aberta = false;
	const vestidas: string[] = [];
	const largou: string[] = [];
	const pilhas = (): Pilha[] => cliente.vaos.slice(cliente.mochila).flatMap((v, i) => (v ? [{ espaco: i < 27 ? i + 9 : i - 27, item: v.item, quantidade: v.n }] : []));
	const noVao = (espaco: number) => cliente.mochila + (espaco < 9 ? 27 + espaco : espaco - 9);
	const tirar = (espaco: number) => { const v = cliente.vaos[noVao(espaco)]; servidor.vaos[noVao(espaco)] = cliente.vaos[noVao(espaco)] = undefined; return v; };
	Object.assign(ctx, { respirar: async (ms = 100) => { passar(ms); return false; } });
	ctx.memoria.todos = () => [];
	Object.assign(ctx.corpo, {
		inventario: async () => pilhas(),
		janela: async (): Promise<Janela> => ({ aberta, tipo: aberta ? "crafting" : "", tamanho: aberta ? 10 : 46, itens: cliente.vaos.flatMap((v, espaco) => (v ? [{ espaco, item: v.item, quantidade: v.n }] : [])) }),
		clicar: async (l: number, modo: "pegar" | "mover", botao: 0 | 1 = 0) => { passar(1); cliente.clicar(l, modo, botao); fila.push([l, modo, botao]); },
		abrir: async () => { aberta = true; }, fechar: async () => { aberta = false; },
		varrer: async () => ({ dimensao: "overworld", raio: 2, pedacos: [], pontos: [], achados: [{ x: 2, y: 64, z: 0, id: "crafting_table", exposto: true }] }),
		vestido: async () => vestidas, trocar: async (a: number, b: number) => { if (a >= 36) vestidas.push(tirar(b)!.item); },
		largar: async (espaco: number) => { largou.push(tirar(espaco)!.item); },
	});
	const tem = (item: string) => servidor.vaos.reduce((s, v) => s + (v?.item === item ? v.n : 0), 0);
	return { ctx, tem, vestidas, largou };
}

// Visto em jogo: das 112 escadas pedidas vieram 64, e "a bancada não entregou acacia_stairs".
for (const tique of [50, 200, 400]) test(`com o servidor respondendo de ${tique} em ${tique} ms, a segunda leva não conta com o que a primeira já gastou`, async (t) => {
	const o = oficina(t, ESCADAS, [["acacia_planks", 64], ["acacia_planks", 64], ["acacia_planks", 40], ["torch", 9]], tique);
	await fabricar(o.ctx, passo(ESCADAS, 28));
	assert.equal(o.tem("acacia_stairs"), 112);
	assert.equal(o.tem("acacia_planks"), 0);
});

const UTEIS = ["iron_pickaxe", "iron_axe", "diamond", "emerald", "bucket", "saddle", "bow", "bread", "cooked_beef", "raw_iron", "iron_ingot", "gold_ingot", "redstone", "white_bed", "furnace", "crafting_table", "chest", "clock_of_gold", "iron_shovel", "iron_sword",
	"golden_apple", "carrot", "potato", "apple", "lapis_lazuli", "quartz", "amethyst_shard", "iron_hoe", "ender_pearl", "netherite_scrap", "water_bucket"].map((i) => [i, 1] as const);

test("mochila cheia do que serve: a armadura guardada vai para o corpo, e o resultado cabe", async (t) => {
	const o = oficina(t, TABUAS, [["cherry_log", 14], ...["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"].map((i) => [i, 1] as const), ...UTEIS], 50);
	assert.equal((await o.ctx.corpo.inventario()).length, 36);
	await fabricar(o.ctx, passo(TABUAS, 2));
	assert.equal(o.tem("cherry_planks"), 8);
	assert.equal(o.tem("cherry_log"), 12);
	assert.equal(o.vestidas.length, 4);
	assert.deepEqual(o.largou, []);
});

test("sem nada a vestir, larga o que faz menos falta; se tudo vale, diz que está cheia e não perde a tora", async (t) => {
	const o = oficina(t, TABUAS, [["cherry_log", 14], ["stone", 12], ["paper", 4], ["torch", 20], ["coal", 5], ...UTEIS], 50);
	await fabricar(o.ctx, passo(TABUAS, 2));
	assert.equal(o.tem("cherry_planks"), 8);
	assert.deepEqual(o.largou, ["paper"]);
	t.mock.restoreAll();
	const cheia = oficina(t, TABUAS, [["cherry_log", 14], ...UTEIS, ["iron_nugget", 2], ["gold_nugget", 2], ["raw_gold", 2], ["diamond_axe", 1]], 50);
	await assert.rejects(fabricar(cheia.ctx, passo(TABUAS, 2)), /a mochila está cheia: não coube cherry_planks/);
	assert.equal(cheia.tem("cherry_log"), 14);
	assert.deepEqual(cheia.largou, []);
});

test("a pilha que a receita gasta inteira já é o lugar do resultado", () => {
	const pilhas = (toras: number) => [["cherry_log", toras] as const, ...UTEIS, ...["a", "b", "c", "d"].map((i) => [i, 1] as const)].map(([item, quantidade], espaco) => ({ item, quantidade, espaco }));
	assert.equal(cabeOResultado(pilhas(2), TABUAS, ["cherry_log"], 2), true);
	assert.equal(cabeOResultado(pilhas(3), TABUAS, ["cherry_log"], 2), false);
	assert.equal(cabeOResultado([...pilhas(3).slice(0, 35), { item: "cherry_planks", quantidade: 56, espaco: 35 }], TABUAS, ["cherry_log"], 2), true);
	assert.equal(cabeOResultado([...pilhas(3).slice(0, 35), { item: "cherry_planks", quantidade: 57, espaco: 35 }], TABUAS, ["cherry_log"], 2), false, "o que não coubesse cairia no chão");
});
