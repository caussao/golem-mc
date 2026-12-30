import assert from "node:assert/strict";
import { test } from "node:test";
import type { Janela } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { reservadoNaBase } from "../src/fabricar.ts";
import { guardarNoBau, tirarDoBau } from "../src/guardar.ts";
import { guardarTudo } from "../src/passeios.ts";
import { MundoFalso } from "./mundo-falso.ts";

/** O baú só abre na vez marcada, e guarda qualquer pilha em que se clica. */
function comBau(w: MundoFalso, abreNaVez: number) {
	const memoria = new Memoria(":memory:");
	const ctx = { ...w.contexto(), memoria };
	const conta = { vezes: 0 };
	let aberta = false;
	ctx.corpo.fechar = async () => { aberta = false; };
	ctx.corpo.abrir = async () => { aberta = ++conta.vezes >= abreNaVez; };
	ctx.corpo.janela = async () => ({ aberta, tipo: "generic_9x3", tamanho: aberta ? 27 : 0, itens: [] }) as unknown as Janela;
	ctx.corpo.clicar = async (espaco: number) => {
		const p = (await ctx.corpo.inventario()).find((x) => 27 + (x.espaco < 9 ? 27 + x.espaco : x.espaco - 9) === espaco);
		if (p) w.dar([[p.item, -p.quantidade]]);
		return ctx.corpo.janela();
	};
	// No mundo de papel as teclas não movem ninguém.
	ctx.corpo.teclas = async (t) => { if (t.frente) w.eu = { x: Math.floor(w.mira.x) + 0.5, y: w.eu.y, z: Math.floor(w.mira.z) + 0.5 }; };
	return { ctx, memoria, conta };
}

test("baú que não abre de primeira: tenta de novo, e diz o que há em cima se não abrir", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "chest");
	w.dar([["dirt", 40]]);
	const a = comBau(w, 2);
	await guardarNoBau(a.ctx, { x: 2, y: 64, z: 0 }, new Map(), () => false);
	assert.deepEqual([a.conta.vezes, w.itens.get("dirt")], [2, 0]);
	w.mundo.set("2,65,0", "stone");
	const b = comBau(w, 99);
	await assert.rejects(guardarNoBau(b.ctx, { x: 2, y: 64, z: 0 }, new Map(), () => false), /não abriu: há stone em cima/);
	assert.equal(b.conta.vezes, 3);
	// O baú não é dele: a pedra de cima fica.
	assert.equal(w.estado({ x: 2, y: 65, z: 0 }), "stone");
	a.memoria.fechar();
	b.memoria.fechar();
});

test("na base mobiliada, o baú novo não vai para o meio, para o lugar da cama nem para cima da tocha", async () => {
	// Sala 3×2×3 no subsolo com os móveis de sempre. Ele está ao lado do meio, como no diário.
	const w = new MundoFalso({ x: 11.5, y: 50, z: 10.5 });
	for (let x = 9; x <= 11; x++) for (const y of [50, 51]) for (let z = 9; z <= 11; z++) w.mundo.set(`${x},${y},${z}`, "air");
	for (const [p, b] of [["11,50,11", "crafting_table"], ["11,50,9", "furnace"], ["9,50,11", "chest"], ["10,50,9", "torch"]] as const) w.mundo.set(p, b);
	w.dar([["chest", 1], ["dirt", 64]]);
	const { ctx, memoria } = comBau(w, 1);
	memoria.guardar("base", { x: 10, y: 50, z: 10, dimensao: "overworld" });
	await guardarTudo(ctx, () => 0);
	const novos = [...w.mundo].filter(([p, b]) => b.startsWith("chest") && p !== "9,50,11").map(([p]) => p);
	assert.deepEqual(novos, ["11,50,10"], ctx.diario.join("\n"));
	const [x, y, z] = novos[0]!.split(",").map(Number) as [number, number, number];
	assert.equal(reservadoNaBase(ctx, "overworld", { x, y, z }), false);
	memoria.fechar();
});

test("baú dele com pedra em cima: tira a pedra e segue", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "chest");
	w.mundo.set("2,65,0", "cobblestone");
	w.dar([["dirt", 40]]);
	const { ctx, memoria } = comBau(w, 1);
	memoria.guardar("meus", ["2,64,0"]);
	let aberta = false;
	ctx.corpo.fechar = async () => { aberta = false; };
	ctx.corpo.abrir = async () => { aberta = w.estado({ x: 2, y: 65, z: 0 }) === "air"; };
	ctx.corpo.janela = async () => ({ aberta, tipo: "generic_9x3", tamanho: aberta ? 27 : 0, itens: [] }) as unknown as Janela;
	await guardarNoBau(ctx, { x: 2, y: 64, z: 0 }, new Map(), () => false);
	assert.deepEqual([w.itens.get("dirt"), w.estado({ x: 2, y: 65, z: 0 })], [0, "air"]);
	memoria.fechar();
});

test("por dois gravetos, traz um punhado do baú; quem não pede punhado leva só os dois", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "chest");
	const { ctx, memoria } = comBau(w, 1);
	for (const [item, punhado, leva] of [["stick", true, 8], ["cherry_planks", true, 8], ["stick", false, 2], ["cobblestone", true, 2]] as const) {
		const j: ({ item: string; quantidade: number } | undefined)[] = Array.from({ length: 63 }, () => undefined);
		[j[0], j[1], j[2]] = [{ item, quantidade: 2 }, { item, quantidade: 6 }, { item, quantidade: 30 }];
		let mao: typeof j[0];
		ctx.corpo.clicar = async (s, modo) => {
			if (modo === "mover") { j[j.findIndex((x, i) => i >= 27 && !x)] = j[s]; j[s] = undefined; } else [mao, j[s]] = [j[s], mao];
			return ctx.corpo.janela();
		};
		ctx.corpo.inventario = async () => j.slice(27).flatMap((p, i) => (p ? [{ espaco: i < 27 ? i + 9 : i - 27, ...p }] : []));
		ctx.corpo.abrir = async () => {};
		ctx.corpo.janela = async () => ({ aberta: true, tipo: "generic_9x3", tamanho: 27, itens: j.slice(0, 27).flatMap((p, i) => (p ? [{ espaco: i, ...p }] : [])) }) as unknown as Janela;
		await tirarDoBau(ctx, { x: 2, y: 64, z: 0 }, item, 2, punhado);
		assert.equal(j.slice(27).reduce((s, p) => s + (p?.quantidade ?? 0), 0), leva, `${item} ${punhado}`);
	}
	memoria.fechar();
});

test("mochila cheia: deixa no baú o que não faz falta e leva o que veio buscar", async () => {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "chest");
	const { ctx, memoria } = comBau(w, 1);
	type Monte = { item: string; quantidade: number } | undefined;
	// Janela de verdade, com cursor: 27 espaços do baú, 27 da mochila e 9 da barra.
	const cheia = (obra: readonly string[]) => {
		const j: Monte[] = Array.from({ length: 63 }, () => undefined);
		for (let i = 0; i < 27; i++) j[i] = { item: "sandstone", quantidade: 64 };
		j[3] = { item: "cobblestone", quantidade: 40 };
		for (let i = 27; i < 63; i++) j[i] = { item: "iron_pickaxe", quantidade: 1 };
		obra.forEach((item, i) => { j[30 + i] = { item, quantidade: 10 + i }; });
		let mao: Monte;
		ctx.corpo.clicar = async (s) => { [mao, j[s]] = [j[s], mao]; return ctx.corpo.janela(); };
		ctx.corpo.inventario = async () => j.slice(27).flatMap((p, i) => (p ? [{ espaco: i < 27 ? i + 9 : i - 27, ...p }] : []));
		ctx.corpo.abrir = async () => {};
		ctx.corpo.janela = async () => ({ aberta: true, tipo: "generic_9x3", tamanho: 27, itens: j.slice(0, 27).flatMap((p, i) => (p ? [{ espaco: i, ...p }] : [])) }) as unknown as Janela;
		return { j, mao: () => mao, tem: (item: string) => j.slice(27).filter((p) => p?.item === item).reduce((s, p) => s + p!.quantidade, 0) };
	};
	ctx.separado = new Set(["cobblestone", "cherry_log", "cherry_planks"]);
	const a = cheia(["cherry_log", "sunflower", "raw_iron"]);
	await tirarDoBau(ctx, { x: 2, y: 64, z: 0 }, "cobblestone", 24);
	assert.deepEqual([a.tem("cobblestone"), a.tem("sunflower"), a.tem("cherry_log"), a.tem("raw_iron"), a.j[3]?.item, a.mao()], [40, 0, 10, 12, "sunflower", undefined]);
	// Só material da obra: sai um monte repetido, o menor.
	const b = cheia(["cherry_log", "cherry_planks", "cherry_planks"]);
	await tirarDoBau(ctx, { x: 2, y: 64, z: 0 }, "cobblestone", 24);
	assert.deepEqual([b.tem("cobblestone"), b.tem("cherry_planks"), b.tem("cherry_log")], [40, 12, 10]);
	// Nada para deixar: diz que é a mochila, e não o baú.
	const c = cheia(["cherry_log"]);
	await assert.rejects(tirarDoBau(ctx, { x: 2, y: 64, z: 0 }, "cobblestone", 24), /mochila está cheia/);
	assert.equal(c.tem("cherry_log"), 10);
	memoria.fechar();
});
