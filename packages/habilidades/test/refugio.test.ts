import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Janela } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo, type Receita } from "@golem/planejador";
import type { Contexto } from "../src/contexto.ts";
import { noRefugio } from "../src/refugio.ts";
import { MundoFalso } from "./mundo-falso.ts";

const mesa = (resultado: string, quantidade: number, largura: number, grade: (string | null)[]): Receita =>
	({ id: resultado, onde: "mesa", resultado, quantidade, largura, grade: grade.map((i) => (i ? [i] : null)), cabeNoInventario: largura < 3 && grade.length / largura < 3 });
const forno = (resultado: string, de: string): Receita => ({ id: resultado, onde: "fornalha", resultado, quantidade: 1, largura: 1, grade: [[de]], cabeNoInventario: false });
const [PEDRA, CABO, TABUA] = ["cobblestone", "stick", "oak_planks"];
const jogo = new Jogo([
	mesa(TABUA, 4, 1, ["oak_log"]), mesa(CABO, 4, 1, [TABUA, TABUA]), mesa("crafting_table", 1, 2, [TABUA, TABUA, TABUA, TABUA]),
	mesa("stone_sword", 1, 1, [PEDRA, PEDRA, CABO]), mesa("stone_pickaxe", 1, 3, [PEDRA, PEDRA, PEDRA, null, CABO, null, null, CABO, null]),
	mesa("furnace", 1, 3, [PEDRA, PEDRA, PEDRA, PEDRA, null, PEDRA, PEDRA, PEDRA, PEDRA]), forno("cooked_beef", "beef"),
], new Map([["stone", "pickaxe"]]), new Map());

const NOITE_MS = 5 * 60_000;
/** Uma casa de 9×7×9 a oito blocos dele: mais do que o jogo lê de uma vez. Baú, bancada e fornalha têm janela, e o fogo leva o seu tempo. */
function casa(t: TestContext, itens: Record<string, number>, { bau = false, noite = NOITE_MS } = {}) {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (let x = 8; x <= 16; x++) for (let y = 63; y <= 69; y++) for (let z = -4; z <= 4; z++) if (x === 8 || x === 16 || z === -4 || z === 4 || y === 63 || y === 69) w.mundo.set(`${x},${y},${z}`, "cobblestone");
	w.mundo.set("8,64,0", "oak_door[facing=east,half=lower]");
	w.mundo.set("8,65,0", "oak_door[facing=east,half=upper]");
	if (bau) w.mundo.set("15,64,3", "chest[facing=north,type=single]");
	w.dar(Object.entries(itens));
	const real = Date.now, memoria = new Memoria(":memory:"), ctx = Object.assign(w.contexto(), { memoria, jogo });
	let salto = 0;
	t.mock.method(Date, "now", () => real() + salto);
	t.after(() => memoria.fechar());
	const comeco = Date.now();
	memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: 8, y: 63, z: -4 }, max: { x: 16, y: 69, z: 4 } }]);
	if (bau) {
		memoria.lembrar({ tipo: "bau", chave: "15,64,3", dimensao: "overworld", x: 15, y: 64, z: 3, dados: { itens: {} } });
		memoria.guardar("meus", ["15,64,3"]);
	}
	type Pilha = { item: string; n: number };
	/** O que há em cada janela, pelo lugar do bloco. */
	const cheios = new Map<string, Map<number, Pilha>>();
	let aberta: { onde: string; tipo: string; tamanho: number } | undefined, mao: Pilha | undefined, fogo = Date.now();
	const dentro = () => { const k = aberta?.onde ?? "mochila"; if (!cheios.has(k)) cheios.set(k, new Map()); return cheios.get(k)!; };
	const lado = () => (aberta ? 3 : 2), eGrade = () => !aberta || aberta.tipo === "crafting", base = () => aberta?.tamanho ?? 9;
	const sai = () => (eGrade() ? jogo.receitas.find((r) => r.onde === "mesa" && Array.from({ length: lado() ** 2 }, (_, i) => {
		const [x, y] = [i % lado(), Math.floor(i / lado())], ha = dentro().get(1 + i)?.item, quer = x < r.largura ? r.grade[y * r.largura + x] : undefined;
		return ha === undefined ? !quer : quer?.includes(ha) === true;
	}).every(Boolean)) : undefined);
	Object.assign(ctx, { respirar: async (ms: number) => {
		salto += ms;
		for (; Date.now() - fogo >= 10_000; fogo += 10_000) for (const [k, s] of cheios) if (w.mundo.get(k)?.startsWith("furnace") && s.get(0) && s.get(1)) {
			if (--s.get(0)!.n === 0) s.delete(0);
			s.set(2, { item: "cooked_beef", n: (s.get(2)?.n ?? 0) + 1 });
		}
		return false;
	} });
	Object.assign(ctx.corpo, {
		hora: async () => 18_000 + (Date.now() - comeco) / 50,
		varrer: async (_: number, ids: readonly string[] = []) => ({ dimensao: "overworld", raio: 2, pedacos: [], pontos: [], achados: [...w.mundo].filter(([, e]) => ids.includes(e.split("[")[0]!)).map(([k, e]) => { const [x, y, z] = k.split(",").map(Number); return { x, y, z, id: e.split("[")[0], exposto: true }; }) }),
		abrir: async (p: { x: number; y: number; z: number }) => {
			const id = w.estado(p).split("[")[0]!;
			aberta = { onde: `${p.x},${p.y},${p.z}`, ...(id === "chest" ? { tipo: "generic_9x3", tamanho: 27 } : id === "furnace" ? { tipo: "furnace", tamanho: 3 } : { tipo: "crafting", tamanho: 10 }) };
		},
		fechar: async () => { aberta = undefined; },
		janela: async () => {
			const r = sai();
			return { aberta: aberta !== undefined, tipo: aberta?.tipo ?? "", tamanho: aberta?.tamanho ?? 46, itens: [...(r ? [{ espaco: 0, item: r.resultado, quantidade: r.quantidade }] : []), ...[...dentro()].map(([espaco, v]) => ({ espaco, item: v.item, quantidade: v.n }))] } as unknown as Janela;
		},
		clicar: async (l: number, modo: string, botao = 0) => {
			const r = sai(), s = dentro();
			if (l >= base()) {
				const p = (await ctx.corpo.inventario()).find((x) => base() + (x.espaco < 9 ? 27 + x.espaco : x.espaco - 9) === l);
				if (mao) { w.dar([[mao.item, mao.n]]); mao = undefined; }
				else if (p) {
					w.dar([[p.item, -p.quantidade]]);
					if (modo === "mover") s.set(Array.from({ length: 27 }, (_, i) => i).find((i) => !s.has(i))!, { item: p.item, n: p.quantidade });
					else mao = { item: p.item, n: p.quantidade };
				}
			} else if (r && l === 0) {
				w.dar([[r.resultado, r.quantidade]]);
				for (const [k, v] of [...s]) if (--v.n === 0) s.delete(k);
			} else if (modo === "mover") {
				const v = s.get(l);
				if (v) { w.dar([[v.item, v.n]]); s.delete(l); }
			} else if (mao) {
				const n = botao === 1 ? 1 : mao.n;
				s.set(l, { item: mao.item, n: (s.get(l)?.n ?? 0) + n });
				if ((mao.n -= n) === 0) mao = undefined;
			}
			return ctx.corpo.janela();
		},
	});
	const marcas: boolean[] = [];
	return {
		w, diario: ctx.diario, tem: (i: string) => w.itens.get(i) ?? 0, noBau: () => new Map([...cheios.get("15,64,3")?.values() ?? []].map((p) => [p.item, p.n])), marcas,
		passou: () => Date.now() - comeco,
		naCasa: () => w.eu.x > 9 && w.eu.x < 16 && Math.abs(w.eu.z) < 4,
		ir: async () => noRefugio(ctx as unknown as Contexto, await ctx.corpo.estado(), { pode: () => Date.now() - comeco > noite, marcar: (sim) => marcas.push(sim) }),
	};
}
const semEstacao = (w: MundoFalso) => ![...w.mundo.values()].some((b) => /^(?:furnace|crafting_table)/.test(b));

test("dentro da casa fabrica o que falta a ele, leva a bancada e vai cavar quando acaba", async (t) => {
	const c = casa(t, { stone_pickaxe: 1, cobblestone: 2, oak_planks: 6 });
	assert.equal(await c.ir(), "nada", c.diario.join("\n"));
	assert.equal(c.tem("stone_sword"), 1, c.diario.join("\n"));
	assert.ok(c.naCasa() && semEstacao(c.w), "a bancada foi feita e recolhida lá dentro");
	assert.match(c.diario.join("; "), /passo a noite dentro da casa.*acabei o que havia/);
	assert.ok(c.passou() < 60_000, `${c.passou()} ms`);
});

test("dentro da casa assa a carne crua, espera o fogo e não deixa a fornalha", async (t) => {
	const c = casa(t, { stone_pickaxe: 1, stone_sword: 1, furnace: 1, coal: 1, beef: 6 });
	assert.equal(await c.ir(), "nada", c.diario.join("\n"));
	assert.deepEqual([c.tem("cooked_beef"), c.tem("beef")], [6, 0], c.diario.join("\n"));
	assert.ok(c.naCasa() && semEstacao(c.w) && c.tem("furnace") === 1, c.diario.join("\n"));
	assert.ok(c.passou() >= 60_000 && c.passou() < 120_000, `${c.passou()} ms`);
});

test("dentro da casa guarda no baú dela o que passa do que carrega, e fica com as ferramentas", async (t) => {
	const c = casa(t, { stone_pickaxe: 1, stone_sword: 1, sand: 40 }, { bau: true });
	assert.equal(await c.ir(), "nada", c.diario.join("\n"));
	assert.equal(c.noBau().get("sand"), 40 - c.tem("sand"), c.diario.join("\n"));
	assert.ok(c.noBau().get("sand")! >= 24, `guardou ${c.noBau().get("sand")}`);
	assert.deepEqual([c.tem("stone_pickaxe"), c.tem("stone_sword")], [1, 1]);
});

test("casa sem serviço nenhum: com picareta nem entra; sem picareta espera dentro, e diz uma vez", async (t) => {
	const c = casa(t, { stone_pickaxe: 1, stone_sword: 1 });
	assert.equal(await c.ir(), "nada");
	assert.deepEqual([c.w.eu.x, c.diario], [0.5, []], "não perde tempo indo até lá");
	const s = casa(t, {}, { noite: 3 * 60_000 });
	assert.equal(await s.ir(), "ficou", s.diario.join("\n"));
	assert.ok(s.naCasa());
	assert.equal(s.diario.filter((l) => l.startsWith("espero dentro de casa")).length, 1, s.diario.join("\n"));
	assert.ok(s.marcas.includes(true) && s.marcas.at(-1) === false, "a vigia sabe que a espera é de propósito, e só enquanto dura");
});
