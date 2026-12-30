import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Estado } from "@golem/corpo";
import { cacaDeDia, type Contexto, horaDeVoltar, indefesoNoEscuro, lembrarSuperficie, passoArriscado } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import type { Passo } from "@golem/planejador";
import { ABRIGAR_SE, ESPERAR_O_DIA, necessidades } from "../src/necessidades.ts";
import { comGerente, mundoVazio } from "./mundo.ts";

const MIN = 60_000;
const ate = async (pronto: () => boolean, ms: number) => {
	for (const fim = Date.now() + ms; Date.now() < fim && !pronto();) await dormir(50);
};
const FERRO = ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"];
const TUDO = { stone_pickaxe: 1, stone_sword: 1, stone_axe: 1, stone_shovel: 1, torch: 16, cobblestone: 64, coal: 16, oak_log: 8 };

/** A base fica em 0,60,0 com a superfície em 70. */
function cena() {
	for (let x = -20; x <= 20; x++) for (let z = -2; z <= 2; z++) lembrarSuperficie("overworld", x, z, 70);
	const memoria = new Memoria(":memory:");
	memoria.guardar("base", { x: 0, y: 60, z: 0, dimensao: "overworld" });
	const estado = { x: 0, y: 70, z: 0, vida: 20, vidaMaxima: 20, fome: 18, dimensao: "overworld" } as unknown as Estado;
	let vestido: string[] = [];
	let itens: Record<string, number> = { ...TUDO, cooked_beef: 8 };
	const ctx = { memoria, corpo: {
		inventario: async () => Object.entries(itens).map(([item, quantidade], espaco) => ({ item, espaco, quantidade })), vestido: async () => vestido, estado: async () => estado, entidades: async () => [],
	} } as unknown as Contexto;
	const vontades = async (o: { minuto: number; x: number; y?: number; vida?: number; fome?: number; armadura?: boolean; itens?: Record<string, number>; cama?: boolean }) => {
		memoria.guardar("amanheceu", Date.now() - o.minuto * MIN);
		memoria.guardar("cama", o.cama === false ? null : { x: -1, y: 60, z: 0 });
		Object.assign(estado, { x: o.x, y: o.y ?? 70, vida: o.vida ?? 20, fome: o.fome ?? 18 });
		vestido = o.armadura ? FERRO : [];
		itens = o.itens ?? { ...TUDO, cooked_beef: 8 };
		return (await necessidades(ctx, estado)).map((v) => v.nome);
	};
	return { memoria, ctx, vontades };
}

test("à noite, longe de casa e sem armadura, abriga-se onde está em vez de voltar pela superfície", async () => {
	const { vontades, memoria } = cena();
	const longe = await vontades({ minuto: 15, x: 130 });
	assert.equal(longe[0], ABRIGAR_SE);
	assert.ok(!longe.includes("dormir") && !longe.includes("curiosidade") && !longe.includes("comida"));
	assert.equal((await vontades({ minuto: 15, x: 30 }))[0], "dormir", "perto, vai para a cama");
	assert.equal((await vontades({ minuto: 15, x: 130, armadura: true }))[0], "dormir", "com a armadura inteira, volta");
	const fundo = await vontades({ minuto: 15, x: 130, y: 30 });
	assert.ok(fundo.indexOf(ABRIGAR_SE) > fundo.indexOf("ferro"), "debaixo da terra, continua a minerar");
	assert.ok(!(await vontades({ minuto: 5, x: 130 })).includes(ABRIGAR_SE), "de dia, não");
	assert.ok((await vontades({ minuto: 15, x: 5, cama: false })).includes(ESPERAR_O_DIA));
	memoria.fechar();
});

test("sai para casa a tempo de chegar antes da noite, contando a distância", async () => {
	const { vontades, memoria, ctx } = cena();
	assert.ok(!(await vontades({ minuto: 8, x: 130 })).includes("voltar antes da noite"), "ainda há tempo");
	assert.equal((await vontades({ minuto: 9, x: 130 }))[0], "voltar antes da noite");
	assert.ok(!(await vontades({ minuto: 9, x: 30 })).includes("voltar antes da noite"), "já está perto");
	assert.ok(!(await vontades({ minuto: 9, x: 130, armadura: true })).includes("voltar antes da noite"));
	memoria.guardar("amanheceu", Date.now() - 8 * MIN);
	assert.deepEqual([130, 300].map((d) => horaDeVoltar(ctx, d)), [false, true], "de mais longe, sai mais cedo");
	memoria.fechar();
});

test("com a armadura inteira, mas com pouca vida ou sem comida, a noite é para dormir ou se abrigar", async () => {
	const { vontades, memoria, ctx } = cena();
	const semNada = { ...TUDO, iron_pickaxe: 1, iron_sword: 1, iron_axe: 1 };
	const jantado = { ...semNada, cooked_beef: 8 };
	for (const o of [{ vida: 9, itens: jantado }, { fome: 12, itens: semNada }]) {
		const longe = await vontades({ minuto: 15, x: 130, armadura: true, ...o });
		assert.equal(longe[0], ABRIGAR_SE, longe.join(", "));
		assert.ok(!["comida", "curiosidade", "dormir"].some((v) => longe.includes(v)), longe.join(", "));
		assert.equal(await indefesoNoEscuro(ctx), true);
		assert.equal((await vontades({ minuto: 15, x: 20, armadura: true, ...o }))[0], "dormir", "perto da cama, dorme");
		assert.ok((await vontades({ minuto: 15, x: 20, armadura: true, cama: false, ...o })).includes(ESPERAR_O_DIA));
		assert.ok((await vontades({ minuto: 9, x: 130, armadura: true, ...o })).includes("voltar antes da noite"));
		assert.ok(!(await vontades({ minuto: 5, x: 130, armadura: true, ...o })).includes(ABRIGAR_SE), "de dia, segue a vida");
	}
	assert.ok(!(await vontades({ minuto: 15, x: 130, armadura: true, vida: 9, fome: 2, itens: semNada })).includes("comida"), "ferido, não caça no escuro nem com a fome no fim");
	assert.ok(!(await vontades({ minuto: 15, x: 130, armadura: true, itens: jantado })).includes(ABRIGAR_SE), "inteiro e com comida, continua");
	assert.equal(await indefesoNoEscuro(ctx), false);
	memoria.fechar();
});

test("com a cama na mochila e longe de casa à noite, dorme ali mesmo", async () => {
	const { vontades, memoria } = cena();
	const itens = { ...TUDO, cooked_beef: 8, black_bed: 1 };
	for (const armadura of [true, false]) {
		assert.equal((await vontades({ minuto: 15, x: 130, cama: false, itens, armadura }))[0], "dormir aqui");
		assert.ok(!(await vontades({ minuto: 5, x: 130, cama: false, itens, armadura })).includes("dormir aqui"), "de dia, não");
		assert.ok(!(await vontades({ minuto: 15, x: 20, cama: false, itens, armadura })).includes("dormir aqui"), "perto de casa, põe a cama no lugar");
	}
	memoria.guardar("tentouDormir", Date.now());
	assert.equal((await vontades({ minuto: 15, x: 130, cama: false, itens }))[0], ABRIGAR_SE, "não deu: abriga-se antes de tentar de novo");
	memoria.fechar();
});

test("com fome no escuro: primeiro o que há no baú; caçar, só com a fome no fim", async () => {
	const { vontades, memoria } = cena();
	const semNada = { ...TUDO };
	assert.ok(!(await vontades({ minuto: 15, x: 5, fome: 7, itens: semNada })).includes("comida"));
	assert.equal((await vontades({ minuto: 15, x: 5, fome: 3, itens: semNada }))[0], "comida");
	assert.equal((await vontades({ minuto: 5, x: 5, fome: 7, itens: semNada }))[0], "comida", "de dia, caça");
	memoria.guardar("meus", ["2,60,0"]);
	memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 2, y: 60, z: 0, dados: { itens: { cooked_beef: 5 } } });
	for (const minuto of [5, 15]) assert.equal((await vontades({ minuto, x: 5, fome: 7, itens: semNada }))[0], "comida do baú", `minuto ${minuto}`);
	memoria.fechar();
});

test("no escuro, o que leva para longe ou para a superfície é arriscado; pedra e minério ao lado, não", () => {
	const { memoria } = cena();
	const e = { x: 0, y: 60, z: 0, dimensao: "overworld" };
	const coletar = (...blocos: string[]): Passo => ({ tipo: "coletar", item: "x", quantidade: 1, blocos });
	const arrisca = (p: Passo) => passoArriscado({ memoria }, p, e);
	const lembrar = (chave: string, x: number, y: number) => memoria.lembrar({ tipo: "recurso", chave, dimensao: "overworld", x, y, z: 0 });
	lembrar("iron_ore", 35, 40);
	lembrar("coal_ore", 35, 66);
	lembrar("gold_ore", 60, 40);
	assert.deepEqual([coletar("iron_ore"), coletar("coal_ore"), coletar("gold_ore"), coletar("diamond_ore"), coletar("oak_log"), coletar("stone")].map(arrisca), [false, true, true, true, true, false]);
	assert.equal(arrisca({ tipo: "cacar", item: "beef", quantidade: 1, mobs: ["cow"] }), true);
	assert.deepEqual(["10,60,0", "90,60,0"].map((bau) => arrisca({ tipo: "bau", bau, item: "x", quantidade: 1 })), [false, true]);
	memoria.fechar();
});

test("em serviço da equipe, caçar no escuro e sem armadura espera o dia; bicho ao lado, armadura ou fome no fim, não", async () => {
	const { memoria, ctx, vontades } = cena();
	const caca = (mobs: string[]) => cacaDeDia(ctx, { tipo: "cacar", item: "wool", quantidade: 3, mobs }, 6);
	await vontades({ minuto: 12, x: 5 });
	assert.equal(await caca(["sheep"]), true);
	assert.equal(await cacaDeDia(ctx, { tipo: "coletar", item: "cobblestone", quantidade: 3, blocos: ["stone"] }, 6), false);
	ctx.corpo.entidades = async () => [{ tipo: "sheep" }] as never;
	assert.deepEqual([await caca(["sheep"]), await caca(["pig"])], [false, true]);
	ctx.corpo.entidades = async () => [];
	await vontades({ minuto: 12, x: 5, fome: 5 });
	assert.equal(await caca(["sheep"]), true, "com fome, mas com bife pronto na mochila: come, em vez de sair");
	await vontades({ minuto: 12, x: 5, fome: 5, itens: {} });
	assert.equal(await caca(["sheep"]), false, "com a fome no fim e sem nada, ele vai");
	await vontades({ minuto: 12, x: 5, armadura: true });
	assert.equal(await caca(["sheep"]), false);
	await vontades({ minuto: 3, x: 5 });
	assert.equal(await caca(["sheep"]), false, "de dia");
	memoria.fechar();
});

test("quem foge no escuro larga o que fazia por conta própria; de dia, retoma", async () => {
	for (const minutos of [12, 2]) {
		const memoria = new Memoria(":memory:");
		memoria.guardar("amanheceu", Date.now() - minutos * MIN);
		const mundo = mundoVazio();
		mundo.fixos.estado = { ...(mundo.fixos.estado as object), vida: 20, fome: 3 };
		mundo.fixos.entidades = [{ uuid: "z", tipo: "zombie", especie: "hostile", distancia: 3, x: 3, y: 64, z: 0.5, vida: 20 }];
		mundo.fixos.blocos = [{ x: 0, y: 64, z: 0, id: "air", estado: "air", carregado: true, ar: true, altura: 0, dureza: 0 }];
		const diario: string[] = [];
		await comGerente("autonomo", 0, async () => { await ate(() => diario.some((l) => l.startsWith("fugi no escuro")), minutos === 12 ? 25_000 : 12_000); }, { corpo: mundo.corpo, memoria, registrar: (t) => {
			diario.push(t);
			// Saiu inteiro para caçar com a fome no fim, e apanhou no caminho.
			if (t === "vontade: comida") mundo.fixos.estado = { ...(mundo.fixos.estado as object), vida: 6 };
		} });
		assert.ok(diario.some((l) => l.startsWith("recuando")), diario.join("\n"));
		assert.equal(diario.some((l) => l.startsWith("fugi no escuro")), minutos === 12, diario.join("\n"));
		memoria.fechar();
	}
});

test("cama que sumiu é esquecida, para ele pôr outra; a que está lá, não", async () => {
	for (const id of ["air", "white_bed"]) {
		const memoria = new Memoria(":memory:");
		memoria.guardar("cama", { x: 1, y: 64, z: 0 });
		const mundo = mundoVazio();
		mundo.trocar.blocos = () => [{ x: 1, y: 64, z: 0, id, carregado: true, altura: 0 }];
		await comGerente("autonomo", 0, async () => {
			await ate(() => memoria.guardado("cama") === null, id === "air" ? 10_000 : 1_500);
			assert.equal(memoria.guardado("cama") === null, id === "air", id);
		}, { corpo: mundo.corpo, memoria });
		memoria.fechar();
	}
});
