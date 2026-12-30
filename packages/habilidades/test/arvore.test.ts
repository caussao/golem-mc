import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { colherDoAlto, empilhar, quantoSubir, quebrarSeguidos } from "../src/arvore.ts";
import { chave, type Contexto } from "../src/contexto.ts";
import { machadoQueFalta } from "../src/ferramenta.ts";
import { chaoSob, coletar } from "../src/minerar.ts";
import { MundoFalso } from "./mundo-falso.ts";

const mundo = (blocos: Record<string, string>) => ({
	corpo: { blocos: async (ps: { x: number; y: number; z: number }[]) => ps.map((p) => ({ ...p, id: blocos[p.y] ?? "air", altura: blocos[p.y] ? 1 : 0 })) },
}) as unknown as Pick<Contexto, "corpo">;

test("o chão de um tronco no alto do morro é o do morro, e não o de onde ele está", async () => {
	assert.equal(await chaoSob(mundo({ 107: "grass_block", 106: "dirt" }), { x: 0, y: 108, z: 0 }), 108);
});

test("folhas e troncos embaixo de um galho não são chão", async () => {
	assert.equal(await chaoSob(mundo({ 109: "oak_leaves", 108: "oak_log", 101: "grass_block" }), { x: 0, y: 110, z: 0 }), 102);
});

test("sem chão à vista, não inventa um", async () => {
	assert.equal(await chaoSob(mundo({}), { x: 0, y: 110, z: 0 }), undefined);
});

/** Uma mata de papel, com cada pedido ao corpo anotado. */
function mata(arvores: readonly (readonly [x: number, altura: number])[]) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const troncos = arvores.flatMap(([x, altura]) => Array.from({ length: altura }, (_, i) => ({ x, y: 64 + i, z: 0 })));
	for (const p of troncos) m.mundo.set(chave(p), "oak_log[axis=y]");
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const pedidos: string[] = [];
	const { quebrar, ir } = ctx.corpo;
	Object.assign(ctx.corpo, {
		quebrar: async (p: Pos) => { pedidos.push(`quebrar ${chave(p)}`); await quebrar(p); },
		ir: async (p: Pos, o: object) => { pedidos.push("ir"); return ir(p, o); },
		entidades: async () => { pedidos.push("entidades"); return []; },
		varrer: async () => ({ dimensao: "overworld", raio: 16, pedacos: [], pontos: [], achados: troncos.filter((p) => m.estado(p).startsWith("oak_log")).map((p) => ({ ...p, id: "oak_log", exposto: true })) }),
	});
	return { m, ctx, troncos, pedidos };
}

test("árvore que se alcança do chão cai inteira de um lugar só, sem ele subir nem ir atrás de item a cada tronco", async () => {
	const { m, ctx, troncos, pedidos } = mata([[6, 5]]);
	assert.deepEqual(await colherDoAlto(ctx, troncos, ["oak_log"], troncos[0]), []);
	assert.equal(m.itens.get("oak_log"), 5);
	assert.equal(m.eu.y, 64);
	assert.equal(pedidos.filter((p) => p === "ir").length, 1, pedidos.join("; "));
	assert.equal(pedidos.filter((p) => p === "entidades").length, 1, "apanha uma vez, no fim");
	ctx.memoria.fechar();
});

test("o que o servidor devolveu ou não deixou quebrar volta na lista do que ficou de pé", async () => {
	const { ctx, troncos } = mata([[2, 4]]);
	const { quebrar, blocos } = ctx.corpo;
	const teimoso = troncos[2]!;
	Object.assign(ctx.corpo, {
		quebrar: async (p: Pos) => { if (chave(p) !== chave(teimoso)) await quebrar(p); },
		blocos: async (ps: Pos[], f: boolean) => (await blocos(ps, f)).map((b) => ({ ...b, dureza: 0.01 })),
	});
	assert.deepEqual((await colherDoAlto(ctx, troncos, ["oak_log"], troncos[0])).map(chave), [chave(teimoso)]);
	ctx.memoria.fechar();
});

test("quebra em fila só o que serve, e não troca de mão sem precisar", async () => {
	const { m, ctx, troncos } = mata([[2, 4]]);
	m.mundo.set(chave(troncos[1]!), "oak_planks");
	let trocas = 0;
	const { selecionar } = ctx.corpo;
	ctx.corpo.selecionar = async (e) => { trocas++; await selecionar(e); };
	assert.deepEqual(await quebrarSeguidos(ctx, troncos, (id) => id === "oak_log"), []);
	assert.equal(m.estado(troncos[1]!), "oak_planks");
	assert.equal(m.itens.get("oak_log"), 3);
	assert.equal(trocas, 0);
	ctx.memoria.fechar();
});

test("quanto subir: em cima do pé se alcança o sétimo tronco; galho a mais de quatro blocos não se alcança dali", () => {
	const pe = { x: 0, y: 65, z: 0 };
	assert.equal(quantoSubir(pe, { x: 0, y: 70, z: 0 }), 0);
	assert.equal(quantoSubir(pe, { x: 0, y: 72, z: 0 }), 2);
	assert.equal(quantoSubir(pe, { x: 3, y: 70, z: 0 }), 1);
	assert.equal(quantoSubir(pe, { x: 5, y: 66, z: 0 }), undefined);
});

test("duas árvores vizinhas: não volta para replantar entre uma e outra, e com a muda na mochila planta ao lado do pé que cortou", async () => {
	const { m, ctx, troncos } = mata([[4, 5], [9, 5]]);
	m.dar([["oak_sapling", 2]]);
	await coletar(ctx, "oak_log", 10, ["oak_log"]);
	assert.equal(m.itens.get("oak_log"), 10);
	assert.equal(m.estado(troncos[0]!), "oak_sapling");
	assert.equal(m.estado(troncos[5]!), "oak_sapling");
	ctx.memoria.fechar();
});

test("um colega guardou a mesma madeira: termina a árvore e larga o corte; a que já estava no baú não conta", async () => {
	for (const [antes, depois, cortados] of [[0, 30, 5], [30, 30, 15], [0, 4, 15]] as const) {
		const { m, ctx } = mata([[4, 5], [9, 5], [14, 5]]);
		Object.assign(ctx, { equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), pulsar() {}, terras: [], colegas: () => [] } });
		const bau = { x: -20, y: 64, z: 0 };
		const guardar = (n: number) => ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, dados: { itens: { oak_log: n } } });
		ctx.memoria.guardar("meus", [chave(bau)]);
		guardar(antes);
		const { quebrar } = ctx.corpo;
		ctx.corpo.quebrar = async (p: Pos) => { guardar(depois); await quebrar(p); };
		await coletar(ctx, "oak_log", 15, ["oak_log"]);
		assert.equal(m.itens.get("oak_log"), cortados, `${antes} e depois ${depois} no baú`);
		ctx.memoria.fechar();
	}
});

test("com pressa, em equipe, não volta dezoito blocos por uma muda no meio do serviço: segue para a próxima árvore", async (t) => {
	const { m, ctx, troncos } = mata([[4, 5], [22, 5], [60, 5]]);
	Object.assign(ctx, { equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), pulsar() {}, terras: [], colegas: () => [] } });
	const { quebrar } = ctx.corpo;
	let voltou: boolean | undefined;
	ctx.corpo.quebrar = async (p: Pos) => {
		// As mudas só aparecem na segunda árvore: a primeira fica devendo a dela.
		if (chave(p) === chave(troncos[5]!)) {
			m.dar([["oak_sapling", 2]]);
			// Meio minuto depois ele já pode olhar de novo o mesmo pé.
			const agora = Date.now;
			t.mock.method(Date, "now", () => agora() + 30_000);
		}
		if (p.x === 60) voltou ??= m.estado(troncos[0]!) === "oak_sapling";
		await quebrar(p);
	};
	await coletar(ctx, "oak_log", 15, ["oak_log"]);
	assert.equal(voltou, false);
	assert.equal(m.estado(troncos[5]!), "oak_sapling");
	ctx.memoria.fechar();
});

test("pedido grande de madeira começa pelo machado: de pedra se há pedra, de madeira se não; no pequeno, nenhum", async () => {
	const com = (itens: Record<string, number>, falta: number) => {
		const m = new MundoFalso({ x: 0, y: 64, z: 0 });
		m.dar(Object.entries(itens));
		return machadoQueFalta(m.contexto(), falta);
	};
	assert.equal(await com({ cobblestone: 3 }, 30), "stone_axe");
	assert.equal(await com({}, 30), "wooden_axe");
	assert.equal(await com({ cobblestone: 3 }, 3), undefined);
	assert.equal(await com({ stone_axe: 1, cobblestone: 9 }, 60), undefined);
	assert.equal(await com({ wooden_axe: 1, cobblestone: 9 }, 60), "stone_axe");
	assert.equal(await com({ wooden_axe: 1, cobblestone: 9 }, 10), undefined, "o de madeira ainda serve");
});

test("sobe três de uma vez com o pulo preso, e põe de novo o bloco que o servidor recusou", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	m.dar([["cobblestone", 8]]);
	m.barra[4] = "cobblestone";
	const ctx = m.contexto();
	// Um pulo de papel: a cada olhada passa um pedaço dele, e só cai em cima do que está posto.
	const ARCO = [0, 0.42, 0.75, 1, 1.17, 1.24, 1.25, 1.18, 1.03, 0.8, 0.5];
	const postos: number[] = [];
	let [chao, passo, pulando, apertos, recusou] = [64, 0, false, 0, false];
	const { estado } = ctx.corpo;
	Object.assign(ctx.corpo, {
		teclas: async (t: { pular?: boolean }) => { pulando = t.pular === true; if (pulando) apertos++; },
		estado: async () => {
			if (passo > 0 || pulando) passo = (passo + 1) % ARCO.length;
			if (passo >= 5 && postos.includes(chao) && ARCO[passo]! <= 1.03) { chao++; passo = 0; }
			return { ...await estado(), x: 0.5, z: 0.5, y: chao + ARCO[passo]!, noChao: passo === 0 };
		},
		colocar: async (p: Pos) => {
			// O primeiro é aceito e some: o servidor devolveu.
			if (!recusou) { recusou = true; return { aceito: true, motivo: "" }; }
			postos.push(p.y);
			return { aceito: true, motivo: "" };
		},
	});
	assert.equal(await empilhar(ctx, 3, ["oak_log"]), 3);
	assert.deepEqual(postos, [64, 65, 66]);
	assert.equal(apertos, 1);
});

test("não conseguiu pôr os pés em cima do pé da árvore: tira o pé e sobe do lugar dele, em vez de largar o topo", async () => {
	const { m, ctx, troncos } = mata([[2, 9]]);
	m.dar([["dirt", 8]]);
	m.barra[4] = "dirt";
	const ARCO = [0, 0.42, 0.75, 1, 1.17, 1.24, 1.25, 1.18, 1.03, 0.8, 0.5];
	let [passo, pulando] = [0, false];
	const embaixo = () => ({ x: Math.floor(m.eu.x), y: Math.floor(m.eu.y), z: Math.floor(m.eu.z) });
	const vazio = (p: Pos) => m.estado(p) === "air";
	const { estado, ir, quebrar } = ctx.corpo;
	Object.assign(ctx.corpo, {
		// Nada o põe em cima do tronco: nem o navegador, nem o pulo.
		ir: async (p: Pos, o: object) => (p.y > 64.5 && Math.floor(p.x) === 2 ? false : ir(p, o)),
		teclas: async (t: { pular?: boolean; frente?: boolean }) => { pulando = t.pular === true && !t.frente; },
		estado: async () => {
			if (passo > 0 || pulando) passo = (passo + 1) % ARCO.length;
			if (passo >= 5 && ARCO[passo]! <= 1.03 && !vazio(embaixo())) { m.eu.y++; passo = 0; }
			return { ...await estado(), y: m.eu.y + ARCO[passo]!, noChao: passo === 0 };
		},
		colocar: async (p: Pos, item: string) => { m.mundo.set(chave(p), item); m.dar([[item, -1]]); return { aceito: true, motivo: "" }; },
		quebrar: async (p: Pos) => { await quebrar(p); while (m.eu.y > 64 && vazio({ ...embaixo(), y: embaixo().y - 1 })) m.eu.y--; },
	});
	assert.deepEqual(await colherDoAlto(ctx, troncos, ["oak_log"], troncos[0]), []);
	assert.equal(m.itens.get("oak_log"), 9);
	assert.equal(m.eu.y, 64, "desceu");
	ctx.memoria.fechar();
});

test("terminada a coleta, recolhe o que ficou no chão em volta e deixa o que parou na copa da vizinha", async () => {
	const { ctx } = mata([[4, 4]]);
	const item = (uuid: string, y: number) => ({ uuid, tipo: "item", x: 6.5, y, z: 0.5, distancia: 3, item: { id: "apple", quantidade: 1 } });
	ctx.corpo.entidades = async () => [item("chao", 64), item("copa", 67)] as unknown as Awaited<ReturnType<typeof ctx.corpo.entidades>>;
	const { ir } = ctx.corpo;
	const foi = new Set<number>();
	ctx.corpo.ir = async (p, o) => { if (p.x === 6.5) foi.add(Math.floor(p.y)); return ir(p, o); };
	await coletar(ctx, "oak_log", 4, ["oak_log"]);
	assert.deepEqual([...foi], [64]);
	ctx.memoria.fechar();
});
