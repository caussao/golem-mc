/** Lãs de cores diferentes também fazem uma cama: com flor por perto, osso ou linha. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pos } from "@golem/corpo";
import { Jogo, type Receita } from "@golem/planejador";
import { completarCor } from "../src/tingir.ts";
import { mundoDe, naOficina } from "./oficina-falsa.ts";

const receita = (resultado: string, quantidade: number, largura: number, grade: string[][]): Receita => ({ id: resultado, onde: "mesa", resultado, quantidade, largura, grade, cabeNoInventario: true });
const CORES = ["white", "yellow", "red", "black", "brown"];
const tingir = CORES.map((c) => receita(`${c}_wool`, 1, 2, [[`${c}_dye`], CORES.filter((o) => o !== c).map((o) => `${o}_wool`)]));
// Como no jogo: qualquer lã aceita qualquer outra cor.
const todas = [...tingir, receita("yellow_dye", 1, 1, [["dandelion"]]), receita("red_dye", 1, 1, [["poppy"]]), receita("white_dye", 1, 1, [["bone_meal"]]),
	receita("bone_meal", 3, 1, [["bone"]]), receita("white_wool", 1, 2, [["string"], ["string"], ["string"], ["string"]])];
const jogo = new Jogo(todas, new Map(), new Map());

const rodar = (itens: Record<string, number>, flores: (Pos & { id: string })[] = []) => naOficina(jogo, itens, async (ctx) => {
	const w = mundoDe.get(ctx)!;
	const { quebrar } = ctx.corpo;
	const k = (p: Pos) => `${p.x},${p.y},${p.z}`;
	for (const f of flores) w.mundo.set(k(f), f.id);
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 3, pedacos: [], pontos: [], achados: flores.filter((f) => w.estado(f) === f.id).map((f) => ({ ...f, exposto: true })) }),
		quebrar: async (p: Pos) => { const f = flores.find((x) => k(x) === k(p) && w.estado(x) === x.id); if (!f) return quebrar(p); w.mundo.set(k(p), "air"); w.dar([[f.id, 1]]); },
	});
	return completarCor(ctx);
}, todas);
const flor = (id: string, x: number, z = 0) => ({ id, x, y: 64, z });

test("três lãs de três cores e flores ali perto: pinta duas e fecha uma cor", async () => {
	const tres = { white_wool: 1, black_wool: 1, brown_wool: 1 };
	const o = await rodar(tres, [flor("poppy", 20), flor("dandelion", 4), flor("dandelion", 6), flor("dandelion", 8)]);
	assert.equal(o.fez, true);
	assert.equal(o.tem("yellow_wool"), 3);
	const longe = await rodar(tres, [flor("dandelion", 50), flor("dandelion", 52), flor("dandelion", 54)]);
	assert.equal(longe.fez, false, "flor longe custa mais que a próxima ovelha");
	assert.equal((await rodar(tres, [flor("dandelion", 4), flor("poppy", 5)])).fez, false, "uma de cada não fecha cor nenhuma");
});

test("duas brancas e uma preta, com um osso: a farinha pinta a que falta de branco", async () => {
	const o = await rodar({ white_wool: 2, black_wool: 1, bone: 1 });
	assert.equal(o.tem("white_wool"), 3);
	assert.equal(o.tem("black_wool"), 0);
});

test("quatro linhas viram uma lã branca; com três da mesma cor não mexe em nada", async () => {
	assert.equal((await rodar({ white_wool: 2, string: 9 })).tem("white_wool"), 4);
	const pronta = await rodar({ white_wool: 3, black_wool: 1, string: 8, bone: 2 });
	assert.equal(pronta.fez, false);
	assert.equal(pronta.tem("string"), 8);
	assert.equal((await rodar({ white_wool: 1, black_wool: 1 }, [1, 2, 3].map((x) => flor("dandelion", x + 2)))).fez, false, "duas lãs não fazem cama");
});
