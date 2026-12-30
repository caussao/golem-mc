import assert from "node:assert/strict";
import { test } from "node:test";
import { Jogo, type Receita } from "@golem/planejador";
import { pedrasParaAfiar, refazerPicareta } from "../src/ferramenta.ts";
import { MundoFalso } from "./mundo-falso.ts";

const receita = (resultado: string, quantidade: number, largura: number, grade: (string | null)[]): Receita =>
	({ id: resultado, onde: "mesa", resultado, quantidade, largura, grade: grade.map((i) => (i ? [i] : null)), cabeNoInventario: largura < 3 });
const [PEDRA, CABO, TABUA] = ["cobblestone", "stick", "oak_planks"];
const jogo = new Jogo([
	receita("oak_planks", 4, 1, ["oak_log"]), receita("stick", 4, 1, [TABUA, TABUA]), receita("crafting_table", 1, 2, [TABUA, TABUA, TABUA, TABUA]),
	receita("wooden_pickaxe", 1, 3, [TABUA, TABUA, TABUA, null, CABO, null, null, CABO, null]),
	receita("stone_pickaxe", 1, 3, [PEDRA, PEDRA, PEDRA, null, CABO, null, null, CABO, null]),
], new Map([["stone", "pickaxe"]]), new Map());

/** O que ele fabrica com isto na mochila; cada receita sai na hora, sem janela. */
async function oficina(itens: Record<string, number>, fazer: (ctx: ReturnType<MundoFalso["contexto"]>) => Promise<boolean>) {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "crafting_table");
	w.dar(Object.entries(itens));
	const ctx = Object.assign(w.contexto(), { jogo });
	const grade = new Map<number, { item: string; n: number }>();
	let mao: { item: string; n: number } | undefined;
	let aberta = false;
	const [lado, base] = [() => (aberta ? 3 : 2), () => (aberta ? 10 : 9)];
	const pilhas = () => ctx.corpo.inventario();
	const noVao = async (l: number) => (await pilhas()).find((p) => base() + (p.espaco < 9 ? 27 + p.espaco : p.espaco - 9) === l);
	/** O que a grade dá agora. */
	const sai = () => jogo.receitas.find((r) => Array.from({ length: lado() ** 2 }, (_, i) => {
		const [x, y] = [i % lado(), Math.floor(i / lado())];
		return grade.get(1 + i)?.item === (x < r.largura ? r.grade[y * r.largura + x]?.[0] : undefined);
	}).every(Boolean));
	const guardar = (v: { item: string; n: number }) => w.dar([[v.item, v.n]]);
	Object.assign(ctx.memoria, { todos: () => [{ id: 1, tipo: "estacao", chave: "crafting_table", dimensao: "overworld", x: 2, y: 64, z: 0 }] });
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 2, pedacos: [], pontos: [], achados: [{ x: 2, y: 64, z: 0, id: "crafting_table", exposto: true }] }),
		abrir: async () => { aberta = true; }, fechar: async () => { aberta = false; },
		janela: async () => {
			const r = sai();
			return { aberta, tipo: aberta ? "crafting" : "", tamanho: aberta ? 10 : 46, itens: [...(r ? [{ espaco: 0, item: r.resultado, quantidade: r.quantidade }] : []), ...[...grade].map(([espaco, v]) => ({ espaco, item: v.item, quantidade: v.n }))] };
		},
		clicar: async (l: number, modo: string, botao = 0) => {
			const r = sai();
			if (l === 0) {
				if (!r) return;
				w.dar([[r.resultado, r.quantidade]]);
				for (const [k, v] of [...grade]) if (--v.n === 0) grade.delete(k);
			} else if (l >= base()) {
				if (mao) { guardar(mao); mao = undefined; return; }
				const p = await noVao(l);
				if (p) { mao = { item: p.item, n: p.quantidade }; w.dar([[p.item, -p.quantidade]]); }
			} else if (modo === "mover") {
				const v = grade.get(l);
				if (v) { guardar(v); grade.delete(l); }
			} else if (mao) {
				const n = botao === 1 ? 1 : mao.n;
				grade.set(l, { item: mao.item, n: (grade.get(l)?.n ?? 0) + n });
				if ((mao.n -= n) === 0) mao = undefined;
			}
		},
	});
	const andou = w.passos;
	const fez = await fazer(ctx);
	return { fez, tem: (i: string) => w.itens.get(i) ?? 0, andou: w.passos - andou };
}

test("a picareta acabou: com pedra e madeira na mochila, faz a de pedra ali mesmo", async () => {
	const o = await oficina({ cobblestone: 5, oak_log: 2 }, (ctx) => refazerPicareta(ctx));
	assert.equal(o.fez, true);
	assert.equal(o.tem("stone_pickaxe"), 1);
	assert.equal(o.tem("wooden_pickaxe"), 0);
});

test("sem o material na mochila ele não sai para buscar: quem chamou decide", async () => {
	for (const itens of [{ oak_log: 9 }, { cobblestone: 9 }] as Record<string, number>[]) {
		const o = await oficina(itens, (ctx) => refazerPicareta(ctx));
		assert.equal(o.fez, false);
		assert.equal(o.andou, 0);
	}
});

test("num serviço grande com a de madeira, bastam três pedras para trocar de picareta", async () => {
	const com = { cobblestone: 1, stick: 4, wooden_pickaxe: 1 };
	const faltam = async (itens: Record<string, number>, bloco = "stone", falta = 30) => {
		let n: number | undefined;
		await oficina(itens, async (ctx) => { n = await pedrasParaAfiar(ctx, bloco, falta); return true; });
		return n;
	};
	assert.equal(await faltam(com), 2);
	assert.equal(await faltam({ ...com, cobblestone: 7 }, "coal_ore"), 0);
	assert.equal(await faltam(com, "stone", 3), undefined, "serviço pequeno");
	assert.equal(await faltam({ ...com, cobblestone: 3 }, "stone", 8), 0, "as três já tiradas são deste serviço");
	assert.equal(await faltam({ ...com, iron_pickaxe: 1 }), undefined, "já tem melhor");
	assert.equal(await faltam({ cobblestone: 1, wooden_pickaxe: 1 }), undefined, "sem madeira para o cabo");
	assert.equal(await faltam(com, "dirt"), undefined);
});
