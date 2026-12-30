import assert from "node:assert/strict";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import { bausDoProjeto, completar, gerar, girar, materiais, outraMetade, type Obra, plantaDoEstilo, type Projeto, projetoDoDormitorio, terraEmVolta, vagasDeCama } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { avancarObra, esperaODia, chave, conferirObra, cruza, escolherTerreno, lerColuna, proximoLote } from "../src/index.ts";
import { Canteiro, type Tarefinha } from "../src/canteiro.ts";
import { Freio } from "../src/queda.ts";
import { cabana } from "./cabana.ts";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("ergue uma cabana inteira, com telhado e móveis, e não deixa andaime", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, cabana());
	const resumo = `${ctx.diario.join("\n")}\n${m.recusas.slice(0, 10).join("\n")}\n${obra.certos}/${obra.total} postos ${m.postos} passos ${m.passos} soltou ${m.soltou}`;
	assert.equal(r, "pronto", resumo);
	assert.equal(obra.certos, obra.total, resumo);
	assert.equal(m.soltou, 0, resumo);
	assert.ok(m.recusas.length < 10, resumo);
	const o = obra.origem!;
	for (const [c, e] of m.mundo) {
		const [x, y, z] = c.split(",").map(Number) as [number, number, number];
		if (/dirt|cobblestone/.test(e) && y > 63) assert.ok(obra.projeto!.blocos.some((b) => b.x + o.x === x && b.y + o.y === y && b.z + o.z === z), `andaime em ${c}`);
	}
});

test("ergue o armazém com as próprias mãos: os baús se juntam aos pares, nenhum fica simples e nenhum é refeito", async () => {
	for (const giro of [0, 1] as const) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const { r, obra, ctx } = await erguer(m, girar(gerar(plantaDoEstilo(completar({ modelo: "armazem" }))), giro));
		const resumo = `${ctx.diario.join("\n")}\n${m.recusas.slice(0, 10).join("\n")}\n${obra.certos}/${obra.total}`;
		assert.deepEqual([r, obra.certos], ["pronto", obra.total], resumo);
		const o = obra.origem!, baus = [...m.mundo].filter(([, e]) => e.startsWith("chest"));
		assert.equal(baus.length, 28);
		assert.ok(baus.every(([, e]) => /type=(left|right)/.test(e)), resumo);
		for (const b of bausDoProjeto(obra.projeto!)) assert.deepEqual(outraMetade(b, m.estado({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z })), b.outra);
		assert.equal(m.recusas.filter((x) => x.startsWith("chest")).length, 0, resumo);
	}
});

test("dois baús que ficaram simples lado a lado: a conferência conta um certo e refaz só o outro", () => {
	const metades = [{ x: 1, y: 1, z: 1, estado: "chest[facing=south,type=right]" }, { x: 2, y: 1, z: 1, estado: "chest[facing=south,type=left]" }];
	const projeto: Projeto = { nome: "p", estilo: "x", tamanho: { x: 4, y: 3, z: 4 }, blocos: metades, vazios: [], entrada: { x: 0, y: 1, z: 0, rumo: "south" } };
	const obra = { id: 1, projeto, origem: { x: 0, y: 63, z: 0 }, limpo: true, chao: { x: 0, z: 0, largura: 4, alturas: Array.from({ length: 16 }, () => 63) } } as unknown as Obra;
	const conferir = (a: string, b: string) => {
		const c = new Canteiro(obra);
		for (const p of c.celulas()) { const e = p.y !== 64 || p.z !== 1 || p.x < 1 || p.x > 2 ? "air" : p.x === 1 ? a : b; c.anotar({ ...p, carregado: true, id: e.split("[")[0]!, estado: e, ar: e === "air", altura: e === "air" ? 0 : 1, dureza: 1 } as never); }
		const { mobilia } = c.pendencias();
		return [c.conferir().certos, mobilia.map((t) => `${t.fazer} ${t.x}`)];
	};
	const s = "chest[facing=south,type=single]";
	assert.deepEqual(conferir(metades[0]!.estado, metades[1]!.estado), [2, []]);
	assert.deepEqual(conferir(s, "air"), [1, ["por 2"]], "o primeiro espera o segundo");
	assert.deepEqual(conferir("air", s), [1, ["por 1"]]);
	assert.deepEqual(conferir(s, s), [1, ["tirar 2"]]);
	assert.deepEqual(conferir("chest[facing=east,type=single]", s), [1, ["tirar 1"]], "virado para outro lado não serve");
});

test("em terreno torto nivela, põe alicerce e ainda fecha tudo", async () => {
	const m = new MundoFalso({ x: 0.5, y: 65, z: 0.5 }, (x, z) => 63 + Math.round(Math.sin(x / 5) * 1.2 + Math.cos(z / 6)));
	const { r, obra, ctx } = await erguer(m, girar(cabana(), 1));
	assert.equal(r, "pronto", ctx.diario.join("\n"));
	assert.equal(obra.certos, obra.total);
});

test("sem lugar seco e plano, avisa em vez de construir torto", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, (x) => 63 + ((x % 2) + 2) % 2 * 8);
	await assert.rejects(escolherTerreno(m.contexto(), cabana(), m.eu), /não achei/);
});

test("emparedado num vão do piso, abre o teto, sai e termina a obra", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const projeto = gerar(plantaDoEstilo(completar({ estilo: "pedra", tamanho: "pequena" }, "oak")));
	const ctx = m.contexto();
	const terreno = await escolherTerreno(ctx, projeto, m.eu);
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", limpo: true, ...terreno };
	const la = (p: Pos) => ({ x: terreno.origem.x + p.x, y: terreno.origem.y + p.y, z: terreno.origem.z + p.z });
	// De pé no lugar de um bloco da parede da frente, com tudo em volta e acima já posto.
	const vao = { x: 3, y: 0, z: 2 };
	for (const v of terreno.projeto.vazios) m.mundo.set(chave(la(v)), "air");
	for (const b of terreno.projeto.blocos) if (b.y <= 3 && !(b.x === vao.x && b.z === vao.z && b.y <= 1)) m.mundo.set(chave(la(b)), b.estado);
	const p = la(vao);
	m.mundo.set(chave(p), "air");
	m.mundo.set(chave({ ...p, y: p.y + 1 }), "air");
	m.eu = { x: p.x + 0.5, y: p.y, z: p.z + 0.5 };
	m.dar(materiais(projeto.blocos));
	m.dar([["dirt", 32]]);
	let r = "";
	for (let i = 0; i < 100 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async () => "pronto" });
	assert.equal(obra.certos, obra.total, ctx.diario.slice(-8).join("\n"));
	assert.ok(ctx.diario.some((l) => l.startsWith("fiquei preso")), ctx.diario.join("\n"));
});

test("no fundo de um buraco ao lado, sobe até a obra em vez de buscar de novo o que já tem", async () => {
	// Um poço de 8 de fundo a três blocos de onde a casa vai ficar.
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const terreno = await escolherTerreno(ctx, cabana(), m.eu);
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", limpo: true, ...terreno };
	const p = { x: terreno.origem.x - 2, y: 56, z: terreno.origem.z + 2 };
	// A saída é uma rampa que se afasta da obra: pelo buraco mesmo, ninguém sobe.
	for (let i = 0; i <= 8; i++) for (let y = 56 + i; y <= Math.min(63, 59 + i); y++) m.mundo.set(chave({ ...p, x: p.x - i, y }), "air");
	m.eu = { x: p.x + 0.5, y: 56, z: p.z + 0.5 };
	m.dar([...materiais(terreno.projeto.blocos)].filter(([i]) => !i.endsWith("_bed")));
	m.dar([["dirt", 32], ["stone_axe", 1]]);
	let buscas = 0;
	for (let i = 0; i < 6 && !obra.certos; i++) await avancarObra(ctx, obra, { salvar: () => {}, avancar: async () => { buscas++; return "pronto"; } });
	assert.ok(obra.certos! > 0, ctx.diario.join("\n"));
	assert.ok(buscas <= 1, `${buscas} buscas à toa`);
});

test("bloco que o servidor desfez depois de posto é notado e reposto", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	let desfeito = false;
	const respirar = ctx.respirar;
	ctx.respirar = async (ms) => {
		// Meio segundo parado só acontece na última conferência.
		const alvo = ms === 500 && !desfeito ? [...m.mundo].find(([, e]) => e.includes("_stairs")) : undefined;
		if (alvo) {
			m.mundo.set(alvo[0], "air");
			desfeito = true;
		}
		return respirar(ms);
	};
	const { obra } = await erguer(Object.assign(m, { contexto: () => ctx }), cabana());
	assert.ok(desfeito);
	assert.equal((await conferirObra(ctx, obra)).faltam.length, 0);
});

test("um morro mais alto que a leitura não vira andaime", () => {
	const bloco = (y: number, id: string) => ({ x: 0, y, z: 0, carregado: true, id, estado: id, ar: id === "air", altura: id === "air" ? 0 : 1, dureza: 1 });
	assert.ok(lerColuna([bloco(80, "dirt"), bloco(79, "dirt")]).y > 100);
	assert.deepEqual(lerColuna([bloco(80, "air"), bloco(79, "oak_log"), bloco(78, "dirt")]), { y: 78, ruim: false, arvore: 1 });
	const cerca = (y: number) => ({ ...bloco(y, "birch_fence"), altura: 1.5 }), tocha = (y: number) => ({ ...bloco(y, "torch"), altura: 0 });
	assert.deepEqual(lerColuna([bloco(82, "air"), tocha(81), cerca(80), cerca(79), bloco(78, "dirt")]), { y: 78, ruim: true, arvore: 0, poste: true }, "poste de luz");
	assert.equal(lerColuna([bloco(81, "air"), bloco(80, "air"), cerca(79), bloco(78, "dirt")]).poste, undefined, "cerca sem tocha é de alguém");
	assert.equal(lerColuna([tocha(81), cerca(80), cerca(79), bloco(78, "oak_planks")]).poste, undefined, "em cima de uma casa também");
});

test("o lote enche a mochila sem passar do que cabe", () => {
	const falta = Array.from({ length: 3000 }, (_, i) => ({ x: i, y: Math.floor(i / 300), z: 0, fazer: "por" as const, estado: "oak_planks", item: i % 3 ? "oak_planks" : "cobblestone", peso: 1 }));
	const lote = proximoLote(falta, new Map([["iron_pickaxe", 1]]), 10, 40);
	assert.ok(lote.reduce((s, p) => s + Math.ceil(p.quantidade / 64), 0) <= 21);
	assert.deepEqual(lote.map((p) => p.item).sort(), ["cobblestone", "oak_planks"]);
});

test("percebe quando o caminho passa por uma construção", () => {
	const casa = [{ dimensao: "overworld", min: { x: 0, y: 64, z: 0 }, max: { x: 8, y: 70, z: 8 } }];
	assert.ok(cruza(casa, { x: -10, y: 64, z: 4 }, { x: 20, y: 64, z: 4 }));
	assert.ok(cruza(casa, { x: 4, y: 64, z: 4 }, { x: 40, y: 64, z: 40 }));
	assert.ok(!cruza(casa, { x: -10, y: 64, z: -20 }, { x: 20, y: 64, z: -20 }));
	assert.ok(!cruza(casa, { x: 4, y: 30, z: 4 }, { x: 5, y: 32, z: 4 }));
});

test("obra com mais de 64 blocos de lado sobe em partes, sem uma desmanchar a outra", async () => {
	const muro: Projeto = { ...cabana(), nome: "muralha", tamanho: { x: 100, y: 4, z: 9 }, blocos: [], vazios: [], entrada: { x: 50, y: 1, z: 2, rumo: "south" } };
	for (let x = 0; x < 100; x++) for (let y = 0; y < 4; y++) muro.blocos.push({ x, y, z: 4, estado: x % 9 ? "cobblestone" : "oak_log[axis=y]" });
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, muro, 80);
	assert.equal(r, "pronto", ctx.diario.join("\n"));
	assert.equal(obra.partes?.length, 3);
	const o = obra.origem!;
	const errados = obra.projeto!.blocos.filter((b) => m.estado({ x: b.x + o.x, y: b.y + o.y, z: b.z + o.z }) !== b.estado);
	assert.equal(errados.length, 0, JSON.stringify(errados.slice(0, 5)));
	assert.equal(obra.certos, obra.total);
});

test("só falta a cama e é noite: espera dentro de casa; de dia, vai atrás da lã", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	Object.assign(ctx.corpo, { vestido: async () => [] });
	const projeto = cabana();
	const terreno = await escolherTerreno(ctx, projeto, m.eu);
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", limpo: true, ...terreno };
	const cama = [...materiais(projeto.blocos).keys()].find((i) => i.endsWith("_bed"))!;
	assert.ok(cama, "a cabana tem cama");
	m.dar([...materiais(projeto.blocos)].filter(([i]) => i !== cama));
	m.dar([["dirt", 32]]);
	const pedidos: string[] = [];
	const meios = { salvar: () => {}, avancar: async (ps: readonly { tipo: string }[]) => { pedidos.push(JSON.stringify(ps)); return "andou" as const; } };
	ctx.memoria.guardar("amanheceu", Date.now() - 15 * 60_000);
	let r = "";
	for (let i = 0; i < 60 && r !== "esperando"; i++) r = await avancarObra(ctx, obra, meios);
	assert.equal(r, "esperando", ctx.diario.slice(-6).join("\n"));
	assert.equal(pedidos.length, 0);
	assert.ok(ctx.diario.some((l) => l.startsWith("só falta a cama")));
	assert.ok(esperaODia(ctx), "parado de propósito");
	ctx.memoria.guardar("amanheceu", Date.now());
	await avancarObra(ctx, obra, meios);
	assert.match(pedidos[0]!, /_bed/);
});

test("levado para longe no meio do trabalho, volta à obra em vez de dá-la por perdida", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const projeto = cabana();
	const terreno = await escolherTerreno(ctx, projeto, m.eu);
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", limpo: true, ...terreno };
	m.dar(materiais(projeto.blocos));
	m.dar([["dirt", 32]]);
	let fugas = 0;
	const fugindo = Object.assign(Object.create(ctx) as typeof ctx, { registrar: (l: string) => {
		ctx.registrar(l);
		if (fugas < 3 && /^obra \d+\/\d+: [1-9]/.test(l)) {
			fugas++;
			m.eu = { x: m.eu.x + 34, y: 64, z: m.eu.z };
		}
	} });
	let r = "";
	for (let i = 0; i < 100 && r !== "pronto"; i++) r = await avancarObra(fugindo, obra, { salvar: () => {}, avancar: async () => "pronto" });
	assert.equal(fugas, 3);
	assert.equal(obra.certos, obra.total, ctx.diario.slice(-8).join("\n"));
	assert.ok(!ctx.diario.some((l) => l.includes("sem lugar de onde")), ctx.diario.join("\n"));
});

test("não trabalha nem ergue andaime em cima da cama, que não é bloco inteiro", () => {
	const obra = { origem: { x: 0, y: 64, z: 0 }, projeto: { nome: "t", tamanho: { x: 5, y: 9, z: 5 }, blocos: [], vazios: [], entrada: { x: 2, y: 1, z: 0 } }, limpo: true } as unknown as Obra;
	const c = new Canteiro(obra);
	const cama = { x: 2, y: 65, z: 2 };
	for (let x = c.min.x; x < c.min.x + c.tam.x; x++) for (let y = c.min.y; y < c.min.y + c.tam.y; y++) for (let z = c.min.z; z < c.min.z + c.tam.z; z++) {
		const id = chave({ x, y, z }) === chave(cama) ? "white_bed" : y <= 64 ? "oak_planks" : "air";
		c.anotar({ x, y, z, carregado: true, id, estado: id, ar: id === "air", altura: id === "air" ? 0 : id === "white_bed" ? 0.5625 : 1, dureza: 1 } as never);
	}
	const perto: Tarefinha = { x: 2, y: 69, z: 2, fazer: "tirar", item: "", estado: "dirt", peso: 1 } as never;
	const pe = c.melhorPosto({ ...cama, y: 66 }, [perto], 0)!.pe;
	assert.notDeepEqual([pe.x, pe.z], [cama.x, cama.z], "nem trabalha de pé nela");
	const alto: Tarefinha = { x: 2, y: 73, z: 2, fazer: "tirar", item: "", estado: "dirt", peso: 1 } as never;
	const posto = c.melhorPosto({ ...cama, y: 66 }, [alto], 8)!;
	assert.ok(posto.subir > 0);
	assert.notDeepEqual([posto.pe.x, posto.pe.z], [cama.x, cama.z]);
});

test("baú posto num vão da casa pronta fica: é do estoque; na obra que ainda não acabou, sai", () => {
	for (const limpo of [true, false]) {
		const obra = { origem: { x: 0, y: 64, z: 0 }, projeto: { nome: "t", tamanho: { x: 3, y: 3, z: 3 }, blocos: [], vazios: [{ x: 1, y: 1, z: 1 }], entrada: { x: 2, y: 1, z: 0 } }, limpo } as unknown as Obra;
		const c = new Canteiro(obra);
		for (const p of c.celulas()) { const id = p.x === 1 && p.y === 65 && p.z === 1 ? "chest" : "air"; c.anotar({ ...p, carregado: true, id, estado: id, ar: id === "air", altura: id === "air" ? 0 : 0.875, dureza: 1 } as never); }
		assert.equal(c.pendencias().limpar.length, limpo ? 0 : 1);
	}
});

test("morro encostado na casa: abre um corredor em volta, e deixa baú, árvore e beira de água como estão", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const terreno = await escolherTerreno(ctx, cabana(), m.eu);
	const { origem: o, projeto: p } = terreno;
	const la = (x: number, y: number, z: number) => chave({ x: o.x + x, y: o.y + y, z: o.z + z });
	const daCasa = new Set(p.blocos.filter((b) => b.y <= 2).map((b) => `${b.x},${b.z}`));
	const perto = (x: number, z: number) => Math.min(...[...daCasa].map((c) => { const [a, b] = c.split(",").map(Number); return Math.max(Math.abs(a! - x), Math.abs(b! - z)); }));
	// Um barranco de três blocos do lado direito da casa.
	const alto = (x: number, z: number) => (x > p.tamanho.x / 2 && z >= 0 && z < p.tamanho.z && perto(x, z) > 0 ? 3 : 0);
	for (let x = 0; x < p.tamanho.x + 4; x++) for (let z = 0; z < p.tamanho.z; z++) for (let y = 1; y <= alto(x, z); y++) m.mundo.set(la(x, y, z), y === 3 ? "grass_block" : "dirt");
	const parede = Math.max(...[...daCasa].map((c) => Number(c.split(",")[0])));
	const [bau, tronco, agua] = [[parede + 1, 1, 1], [parede + 2, 4, 3], [parede + 2, 3, p.tamanho.z - 1]] as const;
	m.mundo.set(la(...bau), "chest");
	m.mundo.set(la(...tronco), "oak_log[axis=y]");
	m.mundo.set(la(...agua), "water");
	const { volta } = terraEmVolta(p, o, (x, z) => o.y + alto(x - o.x, z - o.z));
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", ...terreno, volta };
	m.dar(materiais(p.blocos));
	m.dar([["dirt", 32], ["stone_axe", 1], ["stone_pickaxe", 1], ["stone_shovel", 1]]);
	const fazer = async () => { let r = ""; for (let i = 0; i < 100 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async () => "pronto" }); return r; };
	assert.equal(await fazer(), "pronto", ctx.diario.slice(-8).join("\n"));
	assert.equal(obra.certos, obra.total);
	const sobrou = () => {
		const s: string[] = [];
		for (let x = 0; x < p.tamanho.x + 4; x++) for (let z = 0; z < p.tamanho.z; z++) for (let y = 1; y <= 3; y++) if (perto(x, z) > 0 && perto(x, z) <= 2 && /dirt|grass_block/.test(m.estado({ x: o.x + x, y: o.y + y, z: o.z + z }))) s.push(`${x},${y},${z}`);
		return s;
	};
	// Só o que segura o tronco e o que está ao lado da água, ou embaixo dela ou do baú.
	const deixa = (c: string) => [tronco, agua, bau].some(([x, , z]) => { const [a, , b] = c.split(",").map(Number); return Math.abs(a! - x) + Math.abs(b! - z) <= 1; });
	assert.deepEqual(sobrou().filter((c) => !deixa(c)), []);
	assert.equal(m.estado({ x: o.x + bau[0], y: o.y + bau[1], z: o.z + bau[2] }), "chest");
	assert.match(m.estado({ x: o.x + tronco[0], y: o.y + 3, z: o.z + tronco[2] }), /grass_block/, "a árvore não fica no ar");
	// Terra debaixo do beiral, que é da casa: sai também.
	const noChao = new Set(volta.map((v) => `${v.x},${v.y},${v.z}`));
	const beiral = p.blocos.find((b) => b.y >= 2 && !b.estado.startsWith("air") && noChao.has(`${b.x},${b.y - 1},${b.z}`) && ![tronco, agua, bau].some(([x, , z]) => Math.abs(b.x - x) + Math.abs(b.z - z) <= 1))!;
	assert.ok(beiral, "a cabana tem beiral");
	m.mundo.set(la(beiral.x, beiral.y - 1, beiral.z), "dirt");
	// Uma casa já pronta: só tira a terra, sem pedir nada.
	const limpa = [parede + 1, 1, p.tamanho.z - 3] as const;
	m.mundo.set(la(...limpa), "dirt");
	assert.equal(await fazer(), "pronto");
	assert.equal(m.estado({ x: o.x + limpa[0], y: o.y + 1, z: o.z + limpa[2] }), "air");
	assert.equal(m.estado({ x: o.x + beiral.x, y: o.y + beiral.y - 1, z: o.z + beiral.z }), "air");
});

test("num barranco, pede de uma vez as pás que a terra gasta, e num terreno limpo só uma", async () => {
	const pas = async (altura: number) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const ctx = m.contexto();
		const terreno = await escolherTerreno(ctx, cabana(), m.eu);
		const { origem: o, projeto: p } = terreno;
		for (const b of p.blocos) if (b.y > 0 && b.y <= altura) m.mundo.set(chave({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z }), "dirt");
		const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", ...terreno };
		m.dar([["stone_axe", 1], ["stone_pickaxe", 1]]);
		let lote: readonly { item?: string; quantidade?: number }[] = [];
		await avancarObra(ctx, obra, { salvar: () => {}, avancar: async (l) => { lote = l as typeof lote; return "andou"; } });
		return { terra: p.blocos.filter((b) => b.y > 0 && b.y <= altura).length, lote };
	};
	assert.deepEqual((await pas(0)).lote.map((l) => [l.item, l.quantidade]), [["stone_shovel", 1]]);
	const { terra, lote } = await pas(9);
	assert.ok(terra > 131, `só ${terra} de terra`);
	assert.deepEqual(lote.map((l) => [l.item, l.quantidade]), [["stone_shovel", Math.min(4, Math.ceil(terra / 131))]]);
});

test("vão ao lado da casa: aterra em degraus, com terra e não com pedregulho, e a terra fica quando o andaime sai", async () => {
	// O chão cai dois blocos logo depois da parede do lado de maior x.
	const plano = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { origem: o, projeto: p } = await escolherTerreno(plano.contexto(), cabana(), plano.eu);
	const borda = o.x + Math.max(...p.blocos.filter((b) => b.y <= 2).map((b) => b.x));
	// Por uma ponta dá para sair do buraco a pé.
	const chao = (x: number, z: number) => (x > borda ? 63 - Math.max(0, Math.min(2, z - o.z + 6)) : 63);
	const m = new MundoFalso({ x: o.x - 2.5, y: 64, z: o.z + 0.5 }, chao);
	const ctx = m.contexto();
	const { volta, aterro } = terraEmVolta(p, o, chao);
	assert.ok(aterro.length > 0 && volta.length === 0);
	const alto = new Map(aterro.map((a) => [`${o.x + a.x},${o.z + a.z}`, o.y + a.y]));
	const alturas: number[] = [];
	for (let z = o.z - 4; z < o.z + p.tamanho.z + 4; z++) for (let x = o.x - 4; x < o.x + p.tamanho.x + 4; x++) alturas.push(Math.max(chao(x, z), alto.get(`${x},${z}`) ?? 0));
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", projeto: p, origem: o, alicerce: aterro, volta, chao: { x: o.x - 4, z: o.z - 4, largura: p.tamanho.x + 8, alturas } };
	m.dar(materiais(p.blocos));
	m.dar([["dirt", 64], ["stone_axe", 1], ["stone_pickaxe", 1], ["stone_shovel", 1]]);
	let r = "";
	const pedidos: string[] = [];
	for (let i = 0; i < 200 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async (ps) => {
		const falta = ps.flatMap((x) => (x.tipo === "ter" && (m.itens.get(x.item) ?? 0) < x.quantidade ? [[x.item, x.quantidade - (m.itens.get(x.item) ?? 0)] as const] : []));
		pedidos.push(...falta.map(([i]) => i));
		m.dar(falta);
		return falta.length === 0 ? "pronto" : "andou";
	} });
	assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
	for (const a of aterro) assert.match(m.estado({ x: o.x + a.x, y: o.y + a.y, z: o.z + a.z }), /^(dirt|grass_block)/, `${a.x},${a.y},${a.z}`);
	assert.ok(!pedidos.includes("cobblestone") || p.blocos.some((b) => b.estado === "cobblestone"));
	const topo = (x: number, z: number) => { for (let y = 63; ; y--) if (m.estado({ x, y, z }) !== "air") return y; };
	const meio = o.z + (p.tamanho.z >> 1);
	assert.deepEqual([1, 2, 3, 4, 5].map((d) => topo(borda + d, meio)), [63, 63, 62, 61, 61]);
	assert.equal([...m.mundo].filter(([c, e]) => e === "dirt" && Number(c.split(",")[1]) > 63).length, 0, "sem andaime esquecido");
});

test("terra de baixo que o jogo recusa na primeira vez não fica oca debaixo da de cima", async () => {
	const plano = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { origem: o, projeto: p } = await escolherTerreno(plano.contexto(), cabana(), plano.eu);
	const borda = o.x + Math.max(...p.blocos.filter((b) => b.y <= 2).map((b) => b.x));
	const chao = (x: number, z: number) => (x > borda ? 63 - Math.max(0, Math.min(3, z - o.z + 6)) : 63);
	const m = new MundoFalso({ x: o.x - 2.5, y: 64, z: o.z + 0.5 }, chao), ctx = m.contexto();
	const { volta, aterro } = terraEmVolta(p, o, chao);
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", projeto: p, origem: o, alicerce: aterro, volta };
	const cobertas = new Set(aterro.filter((a) => aterro.some((b) => b.x === a.x && b.z === a.z && b.y > a.y)).map((a) => chave({ x: o.x + a.x, y: o.y + a.y, z: o.z + a.z }))), recusadas = new Set<string>();
	const por = ctx.corpo.colocar.bind(ctx.corpo);
	ctx.corpo.colocar = async (c, e) => {
		// Cercado de blocos por todos os lados, ninguém mais alcança o vão.
		if ([[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].every(([x, y, z]) => m.estado({ x: c.x + x!, y: c.y + y!, z: c.z + z! }) !== "air")) return { aceito: false, motivo: "CANNOT_PLACE" };
		if (!cobertas.has(chave(c)) || recusadas.has(chave(c))) return por(c, e);
		recusadas.add(chave(c));
		return { aceito: false, motivo: "CANNOT_PLACE" };
	};
	m.dar(materiais(p.blocos));
	m.dar([["dirt", 64], ["stone_axe", 1], ["stone_pickaxe", 1], ["stone_shovel", 1]]);
	let r = "";
	for (let i = 0; i < 300 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async (ps) => {
		const falta = ps.flatMap((x) => (x.tipo === "ter" && (m.itens.get(x.item) ?? 0) < x.quantidade ? [[x.item, x.quantidade - (m.itens.get(x.item) ?? 0)] as const] : []));
		m.dar(falta);
		return falta.length === 0 ? "pronto" : "andou";
	} });
	assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
	assert.ok(recusadas.size > 5);
	const ocas = aterro.map((a) => ({ x: o.x + a.x, y: o.y + a.y, z: o.z + a.z })).filter((a) => m.estado(a) === "air");
	assert.deepEqual(ocas, [], ctx.diario.join("\n"));
});

test("a cama que alguém armou num cômodo pronto não é tirada quando se confere a obra", async () => {
	const p = projetoDoDormitorio("oak");
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, p);
	assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
	assert.equal(obra.certos, obra.total);
	const [vaga] = vagasDeCama(obra.projeto!);
	const la = { x: obra.origem!.x + vaga!.x, y: obra.origem!.y + 1, z: obra.origem!.z + vaga!.z };
	m.mundo.set(chave(la), "white_bed[facing=north,part=foot]");
	m.mundo.set(chave({ ...la, z: la.z - 1 }), "white_bed[facing=north,part=head]");
	for (let i = 0; i < 5; i++) await avancarObra(ctx, obra, { salvar: () => {}, avancar: async () => "pronto" });
	assert.match(m.estado(la), /white_bed/);
});

test("com escudo na outra mão, agacha para descascar a tora", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	m.escudo = true;
	const casa = cabana();
	const tora = casa.blocos.findIndex((b) => b.estado.includes("_log[axis=y]"));
	const projeto = { ...casa, blocos: casa.blocos.map((b, i) => (i === tora ? { ...b, estado: `stripped_${b.estado}` } : b)) };
	const { r, obra, ctx } = await erguer(m, projeto);
	assert.equal(r, "pronto", ctx.diario.slice(-5).join("\n"));
	assert.equal(obra.certos, obra.total, ctx.diario.slice(-5).join("\n"));
});

test("buraco fundo ao lado da casa: a terra do fundo não se alcança, e a de cima não fica esperando por ela para sempre", async () => {
	const plano = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { origem: o, projeto: p } = await escolherTerreno(plano.contexto(), cabana(), plano.eu);
	const buraco = { x: o.x - 1, z: o.z + 2 }, FUNDURA = 9;
	const m = new MundoFalso({ x: o.x - 4.5, y: 64, z: o.z + 0.5 }, (x, z) => (x === buraco.x && z === buraco.z ? 63 - FUNDURA : 63)), ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const coluna = Array.from({ length: FUNDURA }, (_, i) => ({ x: -1, y: i - FUNDURA + (64 - o.y), z: 2 }));
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "casa", pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", projeto: p, origem: o, alicerce: coluna };
	m.dar(materiais(p.blocos));
	m.dar([["dirt", 128], ["stone_axe", 1], ["stone_pickaxe", 1], ["stone_shovel", 1]]);
	let r = "";
	for (let i = 0; i < 200 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async (ps) => {
		const falta = ps.flatMap((x) => (x.tipo === "ter" && (m.itens.get(x.item) ?? 0) < x.quantidade ? [[x.item, x.quantidade - (m.itens.get(x.item) ?? 0)] as const] : []));
		m.dar(falta);
		return falta.length === 0 ? "pronto" : "andou";
	} });
	assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
	const semRender = ctx.diario.filter((l) => l.includes("sem render"));
	assert.ok(semRender.length <= 2, `${semRender.length} vezes\n${semRender.join("\n")}`);
	assert.notEqual(m.estado({ x: buraco.x, y: 63, z: buraco.z }), "air", `ficou um buraco ao lado da casa\n${ctx.diario.slice(-8).join("\n")}`);
	// Na rua 84 da vila 240 ele andou por 44 posições em menos de um minuto sem pôr nada, e a cada vistoria outra vez.
	const aToa = (de = 0) => ctx.diario.slice(de).filter((l) => /^obra .*: 0 de/.test(l)).length;
	assert.ok(aToa() <= 6, `${aToa()} posições sem pôr nada\n${ctx.diario.join("\n")}`);
	const linhas = ctx.diario.length;
	const { partes: _, certos: _c, total: _t, ...resto } = obra;
	r = "";
	for (let i = 0; i < 50 && r !== "pronto"; i++) r = await avancarObra(ctx, { ...resto, fase: "erguendo", limpo: true }, { salvar: () => {}, avancar: async () => "pronto" });
	assert.equal(r, "pronto");
	assert.ok(ctx.diario.slice(linhas).some((l) => l.includes("esperam algo mudar em volta")), ctx.diario.slice(linhas).join("\n"));
	assert.equal(aToa(linhas), 0, ctx.diario.slice(linhas).join("\n"));
	assert.ok(!ctx.diario.slice(linhas).some((l) => /, sem lugar de onde|sem render|não há de onde/.test(l)), ctx.diario.slice(linhas).join("\n"));
});

test("um lugar a que ele não chega não custa os blocos que dali se alcançariam", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const contexto = m.contexto.bind(m);
	const ruins = new Set<string>();
	m.contexto = () => {
		const ctx = contexto();
		const { ir } = ctx.corpo;
		// Os primeiros lugares que ele escolher: a conta diz que dá, e o corpo nunca chega.
		ctx.corpo.ir = async (p, o) => {
			if (o?.alcance === 0.6 && !o.empilhar && (ruins.has(chave(p)) || ruins.size < 5)) { ruins.add(chave(p)); return false; }
			return ir(p, o);
		};
		return ctx;
	};
	const { r, obra, ctx } = await erguer(m, cabana(), 120);
	assert.ok(ruins.size > 0);
	assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
	assert.equal(obra.certos, obra.total, ctx.diario.slice(-8).join("\n"));
});

test("parou no meio da encosta, levou um susto, ou o navegador deu por feito três blocos acima: pede de novo e desce até o lugar", async (t) => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const contexto = m.contexto.bind(m);
	const usados = { freio: 0, susto: 0, alto: 0 };
	let freando = false;
	t.mock.method(Freio.prototype, "ver", async () => { const f = freando; freando = false; return f; });
	m.contexto = () => {
		const ctx = contexto(), { ir, teclas, navegacao } = ctx.corpo;
		let n = 0, assustado = false, noAlto = false;
		ctx.respirar = async () => { const a = assustado; assustado = false; return a; };
		ctx.corpo.navegacao = async () => (assustado || freando ? { ativa: true, estado: "following", restante: 5, distancia: 5, movimento: "walk" } : navegacao());
		ctx.corpo.ir = async (p, o) => {
			if (o?.alcance !== 0.6 || o.empilhar) return ir(p, o);
			const antes = m.eu;
			if (!(await ir(p, o))) return false;
			// Três vezes em cada quatro não acaba de primeira.
			if (++n % 4 === 3) { usados.freio++; m.eu = antes; freando = true; } else if (n % 4 === 1) { usados.susto++; m.eu = antes; assustado = true; } else if (n % 4 === 2 && m.estado({ ...m.eu, y: m.eu.y + 3 }) === "air") { usados.alto++; m.eu = { ...m.eu, x: m.eu.x + 0.6, y: m.eu.y + 3 }; noAlto = true; }
			return true;
		};
		ctx.corpo.teclas = async (t) => {
			if (noAlto && t.frente && !t.agachar) { m.eu = { ...m.eu, x: m.eu.x - 0.6, y: m.eu.y - 3 }; noAlto = false; }
			return teclas(t);
		};
		return ctx;
	};
	const { r, obra, ctx } = await erguer(m, cabana(), 120);
	assert.ok(usados.susto >= 3 && usados.freio >= 3 && usados.alto >= 3, JSON.stringify(usados));
	assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
	assert.equal(obra.certos, obra.total);
	assert.deepEqual(ctx.diario.filter((l) => l.startsWith("não cheguei")), []);
});

/** O dormitório da vila, do zero: guarda cada pedido e quanto da casca faltava quando foi feito. `minutos`: há quanto amanheceu. */
async function dormitorioDoZero(minutos: number, carvao = { ha: true }, antes: (m: MundoFalso, origem: Pos) => void = () => {}, equipe?: object) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	if (equipe) Object.assign(ctx, { equipe });
	ctx.memoria.guardar("amanheceu", Date.now() - minutos * 60_000);
	const projeto = projetoDoDormitorio("oak");
	const terreno = await escolherTerreno(ctx, projeto, m.eu);
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: projeto.nome, pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", ...terreno };
	antes(m, terreno.origem);
	const casca = projeto.blocos.filter((b) => b.y > 0 && !/torch|chest/.test(b.estado));
	const aberta = () => casca.filter((b) => (m.mundo.get(chave({ x: terreno.origem.x + b.x, y: terreno.origem.y + b.y, z: terreno.origem.z + b.z })) ?? "air") === "air").length;
	const pedidos: { itens: string[]; aberta: number }[] = [];
	const meios = {
		salvar: () => {},
		avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
			const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
			if (falta.length === 0) return "pronto" as const;
			pedidos.push({ itens: falta.map(([i]) => i), aberta: aberta() });
			if (carvao.ha || !falta.some(([i]) => i === "torch")) m.dar(falta);
			return "andou" as const;
		},
	};
	const tocar = async (o: Obra) => {
		for (let i = 0; i < 60; i++) if (await avancarObra(ctx, o, meios) === "pronto") return true;
		return false;
	};
	return { pronto: await tocar(obra), obra, pedidos, aberta, ctx, tocar };
}

test("dormitório: uma viagem só, de madeira, e só depois de fechar ele pede tocha e pedra", async () => {
	const { pronto, obra, pedidos, aberta, ctx } = await dormitorioDoZero(0);
	assert.ok(pronto, ctx.diario.join("\n"));
	assert.equal(aberta(), 0);
	assert.equal(obra.certos, obra.total, "com o dia pela frente, sai tudo");
	const antes = pedidos.filter((p) => p.aberta > 0);
	assert.equal(antes.length, 1, JSON.stringify(pedidos));
	assert.ok(antes[0]!.itens.every((i) => /^(?:oak_|chest$|wooden_)/.test(i)), JSON.stringify(antes));
});

test("dormitório fechado com a noite chegando: dá-se por pronto sem sair atrás de carvão, e o conserto põe o resto", async () => {
	const carvao = { ha: false };
	const { pronto, obra, pedidos, aberta, ctx, tocar } = await dormitorioDoZero(8.5, carvao);
	assert.ok(pronto, ctx.diario.join("\n"));
	assert.equal(aberta(), 0, "paredes, teto e porta de pé");
	assert.ok(obra.certos! < obra.total!, "falta acabamento, e a conta diz");
	assert.ok(!pedidos.some((p) => p.itens.includes("torch")), JSON.stringify(pedidos));
	// No dia seguinte a vistoria manda consertar.
	ctx.memoria.guardar("amanheceu", Date.now());
	carvao.ha = true;
	const conserto: Obra = { ...obra, id: 2, limpo: true };
	assert.ok(await tocar(conserto));
	assert.equal(conserto.certos, conserto.total, ctx.diario.slice(-6).join("\n"));
});

test("dormitório em equipe, com o dia pela frente e sem carvão: fecha e entrega; só quem vem consertar vai atrás das tochas", async () => {
	const carvao = { ha: false };
	const { pronto, obra, pedidos, aberta, ctx, tocar } = await dormitorioDoZero(0, carvao, undefined, { colegas: () => [], alheias: () => new Map(), pegar: () => true, soltar() {} });
	assert.ok(pronto, ctx.diario.join("\n"));
	assert.equal(aberta(), 0, "paredes, teto e porta de pé");
	assert.ok(!pedidos.some((p) => p.itens.includes("torch")), JSON.stringify(pedidos));
	carvao.ha = true;
	const conserto: Obra = { ...obra, id: 2, limpo: true };
	assert.ok(await tocar(conserto));
	assert.ok(pedidos.some((p) => p.itens.includes("torch")), JSON.stringify(pedidos));
	assert.equal(conserto.certos, conserto.total, ctx.diario.slice(-6).join("\n"));
});

test("dormitório sob uma copa: a madeira das células com folha entra na primeira viagem", async () => {
	const { pronto, pedidos, ctx } = await dormitorioDoZero(0, { ha: true }, (m, o) => {
		for (let x = 0; x < 4; x++) m.mundo.set(chave({ x: o.x + x, y: o.y + 3, z: o.z }), "oak_leaves");
	});
	assert.ok(pronto, ctx.diario.join("\n"));
	assert.equal(pedidos.filter((p) => p.itens.some((i) => i.startsWith("oak_"))).length, 1, JSON.stringify(pedidos));
});

test("tampa de um buraco fundo: fecha andando por cima do que já pôs, sem encher o buraco nem cair nele", async () => {
	const noBuraco = (x: number, z: number) => x >= 6 && x < 11 && z >= 2 && z < 6;
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, (x, z) => (noBuraco(x, z) ? 52 : 63));
	const ctx = m.contexto();
	const pisos: Projeto["blocos"] = [];
	for (let z = 0; z < 4; z++) for (let x = 0; x < 5; x++) pisos.push({ x, y: 0, z, estado: "dirt" });
	const projeto: Projeto = { nome: "buraco 9", estilo: "vila", tamanho: { x: 5, y: 4, z: 4 }, blocos: pisos, vazios: pisos.flatMap((b) => [1, 2, 3].map((y) => ({ x: b.x, y, z: b.z }))), entrada: { x: 2, y: 1, z: 2, rumo: "south" } };
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: projeto.nome, pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", projeto, origem: { x: 6, y: 63, z: 2 }, alicerce: [], chao: { x: 2, z: -2, largura: 13, alturas: Array.from({ length: 13 * 12 }, () => 127) } };
	let r = "", menor = 99;
	const meios = { salvar: () => {}, avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
		const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
		m.dar(falta);
		return falta.length === 0 ? "pronto" as const : "andou" as const;
	} };
	for (let i = 0; i < 40 && r !== "pronto"; i++) {
		r = await avancarObra(ctx, obra, meios);
		menor = Math.min(menor, m.eu.y);
	}
	assert.equal(r, "pronto", ctx.diario.join("\n"));
	assert.equal(obra.certos, 20);
	assert.ok(menor >= 63, `desceu a ${menor}`);
	const [emCima, embaixo] = [63, 62].map((y) => pisos.filter((b) => (m.mundo.get(chave({ x: b.x + 6, y, z: b.z + 2 })) ?? "air") !== "air").length);
	assert.deepEqual([emCima, embaixo], [20, 0]);
});

test("em equipe, a casa não espera pela cama: sem nenhuma nos baús fica de pé sem ela; com a lã na mochila, põe", async () => {
	for (const la of [0, 3]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto();
		Object.assign(ctx, { equipe: { nome: "Ana", pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), terras: [], colegas: () => [{ nome: "Bia" }] } });
		m.contexto = () => ctx;
		if (la) m.dar([["red_wool", la]]);
		const { r, obra } = await erguer(m, cabana());
		assert.equal(r, "pronto");
		const camas = [...m.mundo.values()].filter((e) => String(e).includes("_bed")).length;
		assert.equal(camas, la ? 2 : 0, ctx.diario.slice(-6).join("\n"));
		assert.equal(obra.semCama ?? false, la === 0);
	}
});

/** Um baú lembrado, a dez passos, com estes itens. */
function comBau(ctx: ReturnType<MundoFalso["contexto"]>, itens: Record<string, number>) {
	const bau = { id: 1, tipo: "bau", chave: "bau", dimensao: "overworld", x: 10, y: 64, z: 0, quando: Date.now(), dados: { itens } };
	const { guardado } = ctx.memoria;
	Object.assign(ctx.memoria, { todos: (t: string) => (t === "bau" ? [bau] : []), guardado: (n: string) => (n === "meus" ? ["10,64,0"] : guardado(n)) });
	return bau;
}

test("com a cama pronta no baú, ela vem na viagem do material; se um colega a levou antes, o resto vem sem ela", async () => {
	const nome = [...materiais(cabana().blocos).keys()].find((i) => i.endsWith("_bed"))!;
	for (const levaram of [false, true]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), bau = comBau(ctx, { [nome]: 1 });
		const projeto = cabana(), t = await escolherTerreno(ctx, projeto, m.eu);
		const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: projeto.nome, pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", ...t };
		const viagens: string[][] = [];
		const avancar = async (ps: readonly { item: string; quantidade: number }[]) => {
			const falta = ps.filter((p) => (m.itens.get(p.item) ?? 0) < p.quantidade);
			if (falta.length === 0) return "pronto" as const;
			if (falta.some((p) => p.item === nome) && levaram && viagens.some((v) => v.includes(nome))) bau.dados.itens = {};
			viagens.push(falta.map((p) => p.item));
			// Com a cama no pedido e o baú já vazio, ele iria caçar: aqui só conta que foi pedido.
			m.dar(falta.filter((p) => p.item !== nome || !levaram).map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const));
			return "andou" as const;
		};
		let r = "";
		for (let i = 0; i < 40 && r !== "pronto" && viagens.length < 12; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar });
		const comCama = viagens.filter((v) => v.includes(nome)), so = comCama.filter((v) => v.length === 1);
		if (!levaram) {
			assert.equal(r, "pronto", ctx.diario.slice(-5).join("\n"));
			assert.equal(so.length, 0, "não faz uma viagem só pela cama");
			assert.equal(comCama.length, 1);
		} else assert.ok(obra.certos! > obra.total! * 0.9, "a casa subiu sem esperar pela cama");
	}
});
