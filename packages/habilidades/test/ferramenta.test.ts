import assert from "node:assert/strict";
import { test } from "node:test";
import { Jogo, type Receita } from "@golem/planejador";
import { pedrasParaAfiar, refazerPicareta } from "../src/ferramenta.ts";
import { coletar } from "../src/minerar.ts";
import type { MundoFalso } from "./mundo-falso.ts";
import { mundoDe, naOficina } from "./oficina-falsa.ts";

const receita = (resultado: string, quantidade: number, largura: number, grade: (string | null)[]): Receita =>
	({ id: resultado, onde: "mesa", resultado, quantidade, largura, grade: grade.map((i) => (i ? [i] : null)), cabeNoInventario: largura < 3 });
const [PEDRA, CABO, TABUA] = ["cobblestone", "stick", "oak_planks"];
const jogo = new Jogo([
	receita("oak_planks", 4, 1, ["oak_log"]), receita("stick", 4, 1, [TABUA, TABUA]), receita("crafting_table", 1, 2, [TABUA, TABUA, TABUA, TABUA]),
	receita("wooden_pickaxe", 1, 3, [TABUA, TABUA, TABUA, null, CABO, null, null, CABO, null]),
	receita("stone_pickaxe", 1, 3, [PEDRA, PEDRA, PEDRA, null, CABO, null, null, CABO, null]),
	receita("wooden_axe", 1, 2, [TABUA, TABUA, TABUA, CABO, null, CABO]), receita("stone_axe", 1, 2, [PEDRA, PEDRA, PEDRA, CABO, null, CABO]),
], new Map([["stone", "pickaxe"]]), new Map());

const oficina = (itens: Record<string, number>, fazer: (ctx: ReturnType<MundoFalso["contexto"]>) => Promise<boolean>) => naOficina(jogo, itens, fazer);

test("a picareta acabou: com pedra e madeira na mochila, faz a de pedra ali mesmo", async () => {
	const o = await oficina({ cobblestone: 5, oak_log: 2 }, (ctx) => refazerPicareta(ctx));
	assert.equal(o.fez, true);
	assert.equal(o.tem("stone_pickaxe"), 1);
	assert.equal(o.tem("wooden_pickaxe"), 0);
});

test("a bancada conhecida está longe, lá em cima: com madeira para outra, ele faz a picareta onde está", async () => {
	for (const itens of [{ cobblestone: 5, stick: 5, crafting_table: 1 }, { cobblestone: 5, oak_log: 2 }] as Record<string, number>[]) {
		const o = await oficina(itens, async (ctx) => {
			const e = await ctx.corpo.estado(), la = { x: Math.floor(e.x) - 8, y: Math.floor(e.y) + 8, z: Math.floor(e.z) };
			ctx.memoria.lembrar({ tipo: "estacao", chave: "crafting_table", dimensao: "overworld", ...la });
			const varrer = ctx.corpo.varrer.bind(ctx.corpo);
			ctx.corpo.varrer = async (...a) => { const v = await varrer(...a); return { ...v, achados: [...v.achados, { ...la, id: "crafting_table", exposto: true }] }; };
			return refazerPicareta(ctx);
		});
		assert.deepEqual([o.fez, o.tem("stone_pickaxe"), o.andou], [true, 1, 0], JSON.stringify(itens));
	}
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

test("muita madeira por cortar e nenhum machado: faz um com os primeiros troncos, e só então derruba o resto", async () => {
	const cortar = async (itens: Record<string, number>, quantos: number, atraso = 200) => {
		/** Quantos troncos tirou só com a mão. */
		let naMao = 0;
		let foiPorPedra = false;
		const o = await oficina(itens, async (ctx) => {
			const troncos = [5, 9].flatMap((x) => [64, 65, 66, 67, 68].map((y) => ({ x, y, z: 3 })));
			const dePe = new Set(troncos.map((p) => `${p.x},${p.y},${p.z}`));
			const { blocos, inventario, quebrar, varrer } = ctx.corpo;
			const caindo: number[] = [];
			const chegar = () => { while (caindo[0] !== undefined && caindo[0] <= Date.now()) { caindo.shift(); mundoDe.get(ctx)!.dar([["oak_log", 1]]); } };
			const k = (p: { x: number; y: number; z: number }) => `${p.x},${p.y},${p.z}`;
			Object.assign(ctx.corpo, {
				blocos: async (ps: typeof troncos, f?: boolean) => (await blocos(ps, f)).map((b) => (dePe.has(k(b)) ? { ...b, id: "oak_log", estado: "oak_log[axis=y]", ar: false, altura: 1 } : b)),
				varrer: async (raio: number, procurar: string[] = []) => (foiPorPedra ||= procurar.includes("stone"), procurar.includes("oak_log") ? { ...await varrer(raio), achados: troncos.filter((p) => dePe.has(k(p))).map((p) => ({ ...p, id: "oak_log", exposto: true })) } : procurar.includes("crafting_table") ? varrer(raio) : { ...await varrer(raio), achados: [] }),
				quebrar: async (p: typeof troncos[number]) => {
					if (!dePe.delete(k(p))) return quebrar(p);
					const semMachado = !(await ctx.corpo.inventario()).some((i) => i.item.endsWith("_axe"));
					naMao += Number(semMachado);
					caindo.push(Date.now() + (semMachado ? atraso : 0));
				},
				// O item só aparece um instante depois de o tronco cair, e só então vai para a mochila.
				inventario: async () => { chegar(); return inventario(); },
				entidades: async () => { chegar(); return caindo.filter((c) => c <= Date.now() + 100).map((c, i) => ({ uuid: `${c}/${i}`, tipo: "item", x: 5.5, y: 64, z: 3.5, distancia: 0.5, item: { id: "oak_log", quantidade: 1 } })); },
			});
			await coletar(ctx, "oak_log", quantos, ["oak_log"]);
			return true;
		});
		return { naMao, pedra: o.tem("stone_axe"), madeira: o.tem("wooden_axe"), foiPorPedra };
	};
	assert.deepEqual(await cortar({ cobblestone: 3 }, 8), { naMao: 2, pedra: 1, madeira: 0, foiPorPedra: false });
	assert.deepEqual(await cortar({}, 7), { naMao: 3, pedra: 0, madeira: 1, foiPorPedra: false });
	assert.deepEqual(await cortar({ wooden_pickaxe: 1 }, 7), { naMao: 3, pedra: 0, madeira: 1, foiPorPedra: false }, "por sete troncos não se vai buscar pedra");
	assert.deepEqual(await cortar({ cobblestone: 3 }, 4, 0), { naMao: 5, pedra: 0, madeira: 0, foiPorPedra: false }, "por uma árvore só não vale");
});
