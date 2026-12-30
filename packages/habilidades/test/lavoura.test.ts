import assert from "node:assert/strict";
import { test } from "node:test";
import { girar, itemDe, projetoDoCampo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import type { Lugar } from "@golem/memoria";
import { type Campo, celulasDe, cercado, cercaDe, chave, cuidarDaLavoura, lavouraDe, mais, pocos, temFileira } from "../src/index.ts";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

const contar = (m: MundoFalso, regra: RegExp) => [...m.mundo.values()].filter((e) => regra.test(e)).length;

async function plantar(giro = 0) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, girar(projetoDoCampo({ campo: "plantacao", tamanho: "media" }), giro));
	assert.equal(r, "pronto", ctx.diario.join("\n"));
	m.dar([["stone_hoe", 1], ["water_bucket", 1], ["wheat_seeds", 20], ["oak_slab", 1]]);
	const campo = obra as Campo;
	const cuidar = async (comecar: boolean) => {
		for (let i = 0; i < 6; i++) if (await cuidarDaLavoura(ctx, campo, { avancar: async () => "pronto", salvar: () => {} }, comecar) === "pronto") return;
		assert.fail(ctx.diario.join("\n"));
	};
	return { m, campo, ctx, cuidar };
}

test("a cerca fecha a volta toda, com uma porteira só, e o chão de grama já serve", async () => {
	const p = projetoDoCampo({ campo: "plantacao", tamanho: "pequena", madeira: "birch" });
	assert.deepEqual(p.tamanho, { x: 7, y: 5, z: 7 });
	const cerca = p.blocos.filter((b) => b.y === 1).map((b) => itemDe(b.estado).item);
	assert.equal(cerca.length, 24);
	assert.equal(cerca.filter((i) => i === "birch_fence_gate").length, 1);
	const { m } = await plantar();
	assert.equal(m.recusas.length, 0, m.recusas.join("\n"));
});

test("cada poço molha a terra toda em volta", () => {
	for (const [largura, fundo] of [[5, 5], [9, 9], [9, 18], [18, 9]] as const) {
		const l = { dimensao: "overworld", min: { x: 10, y: 63, z: -4 }, largura, fundo };
		const agua = pocos(l);
		const longe = (p: Pos) => Math.min(...agua.map((a) => Math.max(Math.abs(a.x - p.x), Math.abs(a.z - p.z))));
		assert.ok(celulasDe(l).every((p) => longe(p) <= 4), `${largura}×${fundo}`);
	}
});

test("de escudo ele ara agachado; terra que não ara dá erro, em vez de uma volta sem fim", async () => {
	const { m, ctx, cuidar } = await plantar();
	m.escudo = true;
	await cuidar(true);
	assert.equal(contar(m, /^farmland/), 80);
	assert.ok(contar(m, /^wheat/) >= 16);

	const outro = await plantar();
	const { usarEm } = outro.ctx.corpo;
	outro.ctx.corpo.usarEm = async (p) => { if (!outro.m.barra[outro.m.mao]?.endsWith("_hoe")) await usarEm(p); };
	await assert.rejects(outro.cuidar(true), /não consigo arar a plantação/);
	assert.equal(contar(outro.m, /^wheat/), 0);
	assert.ok(ctx.diario.every((t) => !t.includes("não araram")));
});

for (const giro of [0, 1]) test(`ara, põe água, semeia fileiras alternadas e sai fechando a porteira (giro ${giro})`, async () => {
	const { m, campo, cuidar } = await plantar(giro);
	await cuidar(true);
	const l = lavouraDe(campo);
	assert.equal(contar(m, /^farmland/), 80);
	assert.equal(m.estado(pocos(l)[0]!), "oak_slab[type=top,waterlogged=true]");
	assert.equal(contar(m, /^wheat/), 20, "todas as sementes que tinha");
	assert.ok(celulasDe(l).every((p) => m.estado(mais(p, 0, 1, 0)) === "air" || temFileira(l, p)));
	assert.equal(cercado(cercaDe(campo), m.eu), false);
	assert.ok(campo.proxima! > Date.now());
});

test("entre as fileiras de trigo planta o que tiver, uma de cada, e nunca duas iguais lado a lado", async () => {
	const { m, campo, cuidar } = await plantar();
	m.dar([["wheat_seeds", 40], ["carrot", 9], ["potato", 3]]);
	await cuidar(true);
	const l = lavouraDe(campo);
	const planta = (x: number, z: number) => m.estado({ x, y: l.min.y + 1, z }).split("[")[0]!;
	const fileira = (z: number) => new Set(Array.from({ length: l.largura }, (_, i) => planta(l.min.x + i, l.min.z + z)).filter((p) => p !== "air" && !p.includes("slab")));
	for (let z = 0; z < l.fundo; z += 2) assert.deepEqual([...fileira(z)], ["wheat"], `fileira ${z}`);
	assert.deepEqual([1, 3].map((z) => [...fileira(z)]).flat().sort(), ["carrots", "potatoes"]);
	assert.equal(contar(m, /^carrots/), 9);
	assert.equal(contar(m, /^potatoes/), 3);
	// A cenoura rende: o que vem dela completa outra fileira, e a da batata continua sendo de batata.
	for (const [c, e] of m.mundo) if (e.startsWith("carrots")) m.mundo.set(c, "carrots[age=7]");
	await cuidar(false);
	assert.equal(contar(m, /^carrots/), 27, "a de antes e as duas que estavam vazias");
	for (let z = 1; z < l.fundo; z += 2) assert.ok(fileira(z).size <= 1 && !fileira(z).has("wheat"), `fileira ${z}`);
});

test("colhe só o que está maduro e replanta com as sementes que vieram", async () => {
	const { m, campo, cuidar } = await plantar();
	await cuidar(true);
	const pes = celulasDe(lavouraDe(campo)).map((p) => chave(mais(p, 0, 1, 0))).filter((c) => m.mundo.get(c)?.startsWith("wheat"));
	for (const c of pes.slice(0, 12)) m.mundo.set(c, "wheat[age=7]");
	await cuidar(false);
	assert.equal(m.itens.get("wheat"), 12);
	assert.equal(contar(m, /^wheat/), 8 + 24);
	assert.equal(contar(m, /age=7/), 0);
});

test("terra vazia e sementes no baú da vila: leva as que cabem, e não mais", async () => {
	const { m, campo, ctx, cuidar } = await plantar();
	await cuidar(true);
	const vazios = celulasDe(lavouraDe(campo)).filter((p) => temFileira(lavouraDe(campo), p)).length - 20;
	assert.ok(vazios > 0);
	for (const [ha, pede] of [[vazios + 30, vazios], [3, 3], [0, undefined]] as const) {
		ctx.memoria.todos = (tipo) => (tipo === "bau" ? [{ esgotado: false, dados: { itens: { wheat_seeds: ha } } } as unknown as Lugar] : []);
		const pedidos: string[] = [];
		await cuidarDaLavoura(ctx, campo, { salvar: () => {}, avancar: async (ps) => {
			pedidos.push(...ps.map((p) => `${p.item} ${p.quantidade}`));
			return "andou";
		} });
		assert.deepEqual(pedidos, pede ? [`wheat_seeds ${pede}`] : [], `com ${ha} no baú`);
	}
});

test("o navegador recusa a terra arada: ele anda reto dentro da cerca, colhe e replanta tudo", async () => {
	const { m, ctx, campo, cuidar } = await plantar();
	await cuidar(true);
	const l = lavouraDe(campo);
	const pes = celulasDe(l).map((p) => chave(mais(p, 0, 1, 0))).filter((c) => m.mundo.get(c)?.startsWith("wheat"));
	for (const c of pes.slice(0, 12)) m.mundo.set(c, "wheat[age=7]");
	const { ir, teclas } = ctx.corpo;
	let recusou = 0;
	const naTerra = () => m.eu.x > l.min.x && m.eu.x < l.min.x + l.largura && m.eu.z > l.min.z && m.eu.z < l.min.z + l.fundo;
	ctx.corpo.ir = async (p, o) => (naTerra() && o?.cavar === false ? (recusou++, false) : ir.call(ctx.corpo, p, o));
	ctx.corpo.teclas = async (t) => {
		await teclas.call(ctx.corpo, t);
		const [dx, dz] = [m.mira.x - m.eu.x, m.mira.z - m.eu.z], d = Math.hypot(dx, dz);
		if (t.frente && d > 0) m.eu = { ...m.eu, x: m.eu.x + (dx / d) * Math.min(d, 0.9), z: m.eu.z + (dz / d) * Math.min(d, 0.9) };
	};
	await cuidar(false);
	assert.ok(recusou > 0);
	assert.equal(m.itens.get("wheat"), 12);
	assert.equal(contar(m, /^wheat/), 8 + 24);
	assert.equal(contar(m, /age=7/), 0);
});

test("consertar a cerca não arranca o trigo nem tapa o poço", async () => {
	const { m, campo, ctx, cuidar } = await plantar();
	await cuidar(true);
	const antes = contar(m, /^wheat/);
	const { avancarObra } = await import("../src/index.ts");
	assert.equal(await avancarObra(ctx, campo, { avancar: async () => "pronto", salvar: () => {} }), "pronto");
	assert.equal(contar(m, /^wheat/), antes);
	assert.equal(m.estado(pocos(lavouraDe(campo))[0]!), "oak_slab[type=top,waterlogged=true]");
});

test("na equipe, o trigo vira pão e a colheita não fica na mochila; sem serviço, nem abre a porteira", async () => {
	const { m, campo, ctx, cuidar } = await plantar();
	await cuidar(true);
	ctx.memoria.guardar("estoque da equipe", [{ x: 5, y: 64, z: -400 }]);
	m.dar([["wheat", 24], ["crafting_table", 1]]);
	const pedidos: string[] = [];
	const meios = { salvar: () => {}, avancar: async (ps: readonly { tipo: string; item: string; quantidade: number }[]) => {
		for (const p of ps) pedidos.push(`${p.tipo} ${p.quantidade} ${p.item}`);
		m.dar([["wheat", -12], ["bread", 4]]);
		return "andou" as const;
	} };
	const antes = m.postos;
	assert.equal(await cuidarDaLavoura(ctx, campo, meios), "andou");
	assert.deepEqual(pedidos, ["fazer 4 bread"], "sobram doze trigos para as ovelhas e as vacas");
	assert.equal(await cuidarDaLavoura(ctx, campo, meios), "pronto");
	assert.equal(pedidos.length, 1);
	assert.equal(m.postos, antes, "nada a colher: não entrou");
});

test("colheu: o pão e o trigo vão para os baús antes de qualquer muda, e a muda longe do campo não é deste serviço", async () => {
	for (const [longe, replanta] of [[30, true], [130, false]] as const) {
		const { m, campo, ctx, cuidar } = await plantar();
		await cuidar(true);
		const l = lavouraDe(campo);
		const pes = celulasDe(l).map((p) => chave(mais(p, 0, 1, 0))).filter((c) => m.mundo.get(c)?.startsWith("wheat"));
		for (const c of pes.slice(0, 13)) m.mundo.set(c, "wheat[age=7]");
		// Já passou a primeira hora, há cama, e uma árvore cortada espera muda.
		ctx.memoria.guardar("cama", { x: 0, y: 64, z: 9 });
		ctx.memoria.guardar("primeiro toco", Date.now() - 61 * 60_000);
		ctx.memoria.guardar("estoque da equipe", [{ x: 5, y: 64, z: -400 }]);
		ctx.memoria.todos = (tipo) => (tipo === "bau" ? [{ esgotado: false, dados: { itens: { wheat: 40 } } } as unknown as Lugar] : []);
		ctx.memoria.buscar = (({ raio }: { raio?: number }) => ((raio ?? Infinity) < longe ? [] : [{ id: 1, dimensao: "overworld", dados: { toco: JSON.stringify({ madeira: "oak", pes: [{ x: longe, y: 64, z: 0 }] }) } }])) as unknown as typeof ctx.memoria.buscar;
		Object.assign(ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
		m.dar([["crafting_table", 1]]);
		const paes: number[] = [];
		assert.equal(await cuidarDaLavoura(ctx, campo, { salvar: () => {}, avancar: async (ps) => {
			assert.ok(!ctx.diario.some((t) => /esperam muda/.test(t)), "o pão vem antes da muda");
			for (const p of ps) if (p.item === "bread") paes.push(p.quantidade);
			return "pronto";
		} }), "pronto");
		assert.deepEqual(paes, [4], "treze trigos, com o dos bichos já guardado, são quatro pães");
		assert.equal(ctx.diario.some((t) => /esperam muda/.test(t)), replanta, `a ${longe} blocos: ${ctx.diario.join("\n")}`);
	}
});
