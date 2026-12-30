import assert from "node:assert/strict";
import { test } from "node:test";
import { outraMetade } from "@golem/construcao";
import type { Corpo, Pos, Varredura } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { evitarLugar, serve } from "../src/contexto.ts";
import type { Contexto } from "../src/contexto.ts";
import { espacoNaJanela } from "../src/fabricar.ts";
import { pontosDePassagem } from "../src/mover.ts";
import { meusBaus } from "../src/guardar.ts";
import { observar } from "../src/observar.ts";

const pedaco = (contagem: Record<string, number>): Varredura => ({
	dimensao: "overworld", raio: 1, pedacos: [{ cx: 0, cz: 0, y: 70, bioma: "plains", contagem }], pontos: [], achados: [],
});

function contexto(varreduras: Varredura[], estados: Record<string, string> = {}) {
	const memoria = new Memoria(":memory:");
	const corpo = { varrer: async (_: number, quais: string[]) => (quais[0] === "sand" ? { achados: [] } : varreduras.shift()!), entidades: async () => [], blocos: async (ps: Pos[]) => ps.map((p) => { const estado = estados[`${p.x},${p.y},${p.z}`] ?? "chest[facing=north,type=single]"; return { ...p, carregado: true, id: "chest", estado }; }) } as unknown as Corpo;
	return { memoria, corpo, evitar: new Map(), registrar: () => {} } as unknown as Contexto;
}

test("o que foi minerado por outra pessoa fica marcado como esgotado, e volta se reaparecer", async () => {
	const ctx = contexto([pedaco({ iron_ore: 5 }), pedaco({}), pedaco({ iron_ore: 2 })]);
	const ferro = () => ctx.memoria.naCelula("overworld", "recurso", "0,0").find((l) => l.chave === "iron_ore")!;
	await observar(ctx);
	assert.equal(ferro().esgotado, false);
	await observar(ctx);
	assert.equal(ferro().esgotado, true);
	await observar(ctx);
	assert.equal(ferro().esgotado, false);
	assert.equal(ferro().quantidade, 2);
	ctx.memoria.fechar();
});

test("baú que não está mais no lugar é esquecido", async () => {
	const com = { ...pedaco({}), pontos: [{ x: 3, y: 64, z: 3, id: "chest", recipiente: true }] };
	const ctx = contexto([com, pedaco({})]);
	await observar(ctx);
	assert.equal(ctx.memoria.todos("bau", "overworld").length, 1);
	await observar(ctx);
	assert.equal(ctx.memoria.todos("bau", "overworld").length, 0);
	ctx.memoria.fechar();
});

test("do baú duplo, só uma das metades entra na memória; a que foi conhecida antes, simples, passa o que tinha para ela", async () => {
	const pontos = [3, 4].map((x) => ({ x, y: 64, z: 3, id: "chest", recipiente: true }));
	const estados: Record<string, string> = { "4,64,3": "chest[facing=north,type=single]" };
	const ctx = contexto([{ ...pedaco({}), pontos: [pontos[1]!] }, { ...pedaco({}), pontos }, { ...pedaco({}), pontos: [pontos[0]!] }], estados);
	await observar(ctx);
	ctx.memoria.guardar("meus", ["4,64,3"]);
	ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 4, y: 64, z: 3, dados: { itens: { bread: 5 } } });
	Object.assign(estados, { "3,64,3": "chest[facing=north,type=left]", "4,64,3": "chest[facing=north,type=right]" });
	assert.deepEqual(outraMetade({ x: 3, y: 64, z: 3 }, estados["3,64,3"]!), { x: 4, y: 64, z: 3 });
	await observar(ctx);
	const vivos = () => ctx.memoria.todos("bau", "overworld").filter((l) => !l.esgotado);
	assert.deepEqual(vivos().map((l) => [l.x, l.dados.itens, l.dados.outra]), [[3, { bread: 5 }, { x: 4, y: 64, z: 3 }]]);
	assert.deepEqual(meusBaus(ctx, "overworld").map((l) => l.x), [3], "e continua sendo dele");
	estados["3,64,3"] = "chest[facing=north,type=single]";
	await observar(ctx);
	assert.equal(vivos()[0]!.dados.outra, undefined, "quebraram a outra metade");
	ctx.memoria.fechar();
});

test("um lugar que não serviu é ignorado só para aquele bloco", () => {
	const ctx = contexto([]);
	evitarLugar(ctx, "dark_oak_log", { x: 5, z: 5 });
	assert.equal(serve(ctx, { chave: "dark_oak_log", x: 12, z: 1 }), false);
	assert.equal(serve(ctx, { chave: "oak_log", x: 12, z: 1 }), true);
	assert.equal(serve(ctx, { chave: "dark_oak_log", x: 40, z: 1 }), true);
	ctx.memoria.fechar();
});

test("acha o espaço do inventário em cada janela", () => {
	const mesa = { aberta: true, tipo: "crafting", tamanho: 10 };
	assert.deepEqual([espacoNaJanela(mesa, 9), espacoNaJanela(mesa, 0), espacoNaJanela(mesa, 8)], [10, 37, 45]);
	const nenhuma = { aberta: false, tipo: "", tamanho: 0 };
	assert.deepEqual([espacoNaJanela(nenhuma, 9), espacoNaJanela(nenhuma, 0)], [9, 36]);
});

test("viagem longa vai por trechos; destino perto é tentado direto", () => {
	const e = { x: 0, y: 64, z: 0, dimensao: "teste" };
	const longe = pontosDePassagem(e, { x: 500, y: 64, z: 0 }, 2, 0);
	assert.ok(longe.every((c) => Math.hypot(c.p.x, c.p.z) <= 40.01));
	assert.ok(longe[0]!.p.x > 30);
	assert.deepEqual(pontosDePassagem(e, { x: 10, y: 64, z: 0 }, 2, 0)[0], { p: { x: 10, y: 64, z: 0 }, alcance: 2 });
});

const parcial = (achados: { x: number; y: number; z: number; id: string }[], contagem = {}): Varredura => ({ ...pedaco(contagem), parcial: true, achados: achados.map((a) => ({ ...a, exposto: true })) });
function justo(varreduras: Varredura[], blocos: Record<string, string>, eu = { x: 5, y: 64, z: 5 }) {
	const ctx = contexto(varreduras);
	Object.assign(ctx.corpo, {
		percepcao: "justo", estado: async () => ({ ...eu, dimensao: "overworld" }),
		blocos: async (ps: Pos[]) => ps.map((p) => ({ ...p, carregado: true, id: blocos[`${p.x},${p.y},${p.z}`] ?? "stone" })),
	});
	ctx.memoria.soVisto = true;
	return ctx;
}
const FERRO = { x: 6, y: 60, z: 6, id: "iron_ore" };
const lembrado = (ctx: Contexto, chave: string) => ctx.memoria.naCelula("overworld", "recurso", "0,0").find((l) => l.chave === chave);

test("com raio-X ligado, minério nunca é gravado como visto", async () => {
	const ctx = contexto([{ ...pedaco({ iron_ore: 1 }), achados: [{ ...FERRO, exposto: true }] }]);
	await observar(ctx);
	assert.equal(lembrado(ctx, "iron_ore")?.origem, "raio-x");
	ctx.memoria.fechar();
});

test("sem raio-X, tudo é visto, e não aparecer não quer dizer que acabou", async () => {
	const blocos = { "6,60,6": "iron_ore" } as Record<string, string>;
	const ctx = justo([parcial([FERRO]), parcial([]), parcial([])], blocos);
	await observar(ctx);
	assert.equal(lembrado(ctx, "iron_ore")?.origem, "visto");
	await observar(ctx);
	assert.equal(lembrado(ctx, "iron_ore")?.esgotado, false);
	blocos["6,60,6"] = "air";
	await observar(ctx);
	assert.equal(lembrado(ctx, "iron_ore")?.esgotado, true);
	ctx.memoria.fechar();
});

test("sem raio-X, o que está longe não é dado por acabado nem esquecido", async () => {
	const ctx = justo([parcial([])], {}, { x: 5, y: 100, z: 5 });
	ctx.memoria.lembrar({ tipo: "recurso", chave: "iron_ore", dimensao: "overworld", x: 6, y: 60, z: 6, celula: "0,0", dados: { blocos: [[6, 60, 6]] } });
	ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 6, y: 60, z: 7 });
	await observar(ctx);
	assert.equal(lembrado(ctx, "iron_ore")?.esgotado, false);
	assert.equal(ctx.memoria.todos("bau", "overworld").length, 1);
	ctx.memoria.fechar();
});
