import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acabar, Cena, girar, type Obra, type Projeto } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { Memoria, Quadro } from "@golem/memoria";
import { luzDeBloco } from "../../construcao/src/luz.ts";
import { projetoDaMina } from "../../construcao/src/mina.ts";
import { Interrompida, mais, Morreu } from "../src/contexto.ts";
import { Elos } from "../src/equipe.ts";
import { aproveitarEspera } from "../src/espera.ts";
import { alongarMina, type Mina, trabalharNaMina } from "../src/mina.ts";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

const CHAO = 63;
const casa = (voltas = 0): Projeto => girar(acabar(projetoDaMina(["oak", "spruce"])), voltas);
const k = (x: number, y: number, z: number) => `${x},${y},${z}`;
const posicao = (c: string): Pos => { const [x, y, z] = c.split(",").map(Number); return { x: x!, y: y!, z: z! }; };

/** A casa já de pé, com o Golem na porta e as ferramentas na mão. `mundo`: o mesmo de outro Golem, já pronto. */
function pronta(projeto = casa(), mudar?: (m: MundoFalso) => void, mundo?: Map<string, string>, equipe?: Elos) {
	const m = new MundoFalso({ x: 0.5, y: CHAO + 1, z: 0.5 }, () => CHAO, mundo);
	if (!mundo) for (const b of projeto.blocos) m.mundo.set(k(b.x, CHAO + b.y, b.z), b.estado);
	const p = projeto.entrada;
	m.eu = { x: p.x + 0.5, y: CHAO + 1, z: p.z + 0.5 };
	m.dar([["stone_pickaxe", 2], ["iron_pickaxe", 1], ["torch", 64], ["stick", 8], ["crafting_table", 1], ["cobblestone", 64]]);
	mudar?.(m);
	const ctx = m.contexto();
	const bauAberto: { onde?: string } = {};
	let naMao = "";
	const baus = new Map<string, Map<string, number>>();
	const parar = ctx.corpo.blocos.bind(ctx.corpo);
	const pisados: Pos[] = [];
	Object.assign(ctx.corpo, {
		// O fundo do mundo é de rocha que não se quebra.
		blocos: async (ps: readonly Pos[]) => (await parar(ps)).map((b: Bloco) => (b.y < -60 ? { ...b, id: "bedrock", estado: "bedrock", dureza: -1 } : b)),
		teclas: async (t: { frente?: boolean }) => {
			if (!t.frente) return;
			const [x, z] = [Math.floor(m.mira.x), Math.floor(m.mira.z)];
			let y = Math.floor(m.eu.y);
			const [frente, alto] = [m.estado({ x, y, z }), m.estado({ x, y: y + 1, z })];
			if (![frente, alto].every((e) => /^air|torch/.test(e))) return;
			while (/^air|torch/.test(m.estado({ x, y: y - 1, z }))) y--;
			m.eu = { x: x + 0.5, y, z: z + 0.5 };
			pisados.push({ x, y, z });
		},
		abrir: async (p: Pos) => { bauAberto.onde = k(p.x, p.y, p.z); },
		fechar: async () => { delete bauAberto.onde; },
		janela: async () => {
			const itens = [...baus.get(bauAberto.onde ?? "") ?? []].map(([item, quantidade], espaco) => ({ espaco, item, quantidade }));
			return { aberta: bauAberto.onde !== undefined, tipo: "generic_9x3", tamanho: 27, itens };
		},
		clicar: async (espaco: number, modo: string, botao = 0) => {
			const dono = espaco - 27;
			const pilha = (await ctx.corpo.inventario()).find((x) => (x.espaco < 9 ? 27 + x.espaco : x.espaco - 9) === dono);
			// Pegar a pilha, pôr um a um no baú e devolver o resto: só o do meio muda algo.
			if (modo === "pegar" && botao === 0) return void (naMao = pilha?.item ?? naMao);
			const [item, n] = modo === "pegar" ? [naMao, 1] : [pilha!.item, pilha!.quantidade];
			const bau = baus.get(bauAberto.onde!) ?? new Map<string, number>();
			bau.set(item, (bau.get(item) ?? 0) + n);
			baus.set(bauAberto.onde!, bau);
			m.dar([[item, -n]]);
		},
		vestido: async () => [],
		largar: async (espaco: number) => { const p = (await ctx.corpo.inventario()).find((x) => x.espaco === espaco); if (p) m.dar([[p.item, -p.quantidade]]); },
		varrer: async () => ({ achados: [], pontos: [], pedacos: [], dimensao: "overworld", raio: 1 }),
	});
	Object.assign(ctx, { memoria: new Memoria(":memory:"), ...(equipe ? { equipe, respirar: async () => { await new Promise((ok) => setImmediate(ok)); return false; } } : {}) });
	const obra: Mina = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "mina", pedido: {}, fase: "pronta", desenho: "estilo", perto: m.eu, dimensao: "overworld", projeto, origem: { x: 0, y: CHAO, z: 0 } } as Obra;
	const pedidos: string[] = [];
	const meios = { salvar: () => {}, avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
		pedidos.push(...ps.map((x) => x.item));
		m.dar(ps.map((x) => [x.item, x.quantidade - (m.itens.get(x.item) ?? 0)] as const));
		return "andou" as const;
	} };
	const trabalhar = async (ate: (o: Mina) => boolean = () => false, voltas = 2000) => {
		for (let i = 0; i < voltas; i++) {
			const r = await trabalharNaMina(ctx, obra, meios, 0);
			if (r === "pronto" || ate(obra)) return r;
			// A vez do outro.
			if (equipe) await new Promise((ok) => setImmediate(ok));
		}
		return "não acabou";
	};
	return { m, ctx, obra, trabalhar, baus, pedidos, pisados };
}
const resumo = (d: string[]) => d.slice(-12).join("\n");

/** Tudo o que está aberto abaixo do piso, e o que há em volta. */
function conferir(m: MundoFalso, natural: (p: Pos) => boolean = () => false) {
	const abertas = [...m.mundo].filter(([c, e]) => /^air|torch/.test(e) && posicao(c).y <= CHAO).map(([c]) => posicao(c)).filter((p) => !natural(p));
	const xs = abertas.map((p) => p.x), ys = abertas.map((p) => p.y), zs = abertas.map((p) => p.z);
	const min = { x: Math.min(...xs) - 2, y: Math.min(...ys) - 2, z: Math.min(...zs) - 2 };
	const cena = new Cena(min, { x: Math.max(...xs) - min.x + 3, y: CHAO + 4 - min.y, z: Math.max(...zs) - min.z + 3 });
	for (let i = 0; i < cena.celulas.length; i++) cena.por(cena.posicao(i), m.estado(cena.posicao(i)));
	const luz = luzDeBloco(cena);
	const escuras = abertas.filter((p) => luz[cena.indice(p)] === 0);
	const furos = abertas.flatMap((p) => [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].map(([x, y, z]) => mais(p, x!, y!, z!)))
		.filter((p) => p.y <= CHAO && (natural(p) || /^(water|lava)/.test(m.estado(p))));
	return { abertas, escuras, furos, min, max: { x: Math.max(...xs), y: Math.max(...ys), z: Math.max(...zs) } };
}

/** Até onde se vai do lugar em que ele está, abaixo do piso da casa. */
function alcancadas(m: MundoFalso): Set<string> {
	const vistos = new Set([k(Math.floor(m.eu.x), Math.floor(m.eu.y), Math.floor(m.eu.z))]);
	for (const c of vistos) for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
		const v = mais(posicao(c), x!, y!, z!);
		if (v.y <= CHAO && /^air|torch/.test(m.estado(v))) vistos.add(k(v.x, v.y, v.z));
	}
	return vistos;
}

for (const voltas of [0, 1, 2, 3]) test(`virada ${voltas} vezes: escada, corredores e ramais, sem ponto escuro e sem sair do lote`, async () => {
	const { m, ctx, obra, trabalhar } = pronta(casa(voltas));
	assert.equal(await trabalhar(), "pronto", resumo(ctx.diario));
	const { galerias, escada } = obra.mina!;
	assert.deepEqual(galerias.map((g) => g.letras.length), [24, 24]);
	assert.ok(galerias.every((g) => g.nos.length === 8 && g.nos.every(([, e, d]) => e === 8 && d === 8)), JSON.stringify(galerias));
	assert.equal([...escada].filter((l) => l !== l.toLowerCase()).length, CHAO + 1 + 54);
	const { escuras, abertas } = conferir(m);
	assert.deepEqual(escuras, []);
	assert.ok(abertas.length > 900, `só ${abertas.length} células`);
	assert.equal(m.soltou, 0, "precisou do navegador para cavar");
	// Terminou de volta na casa.
	assert.ok(m.eu.y === CHAO + 1, `ficou em ${m.eu.y}`);
	alongarMina(obra, 12);
	assert.equal(await trabalhar(), "pronto");
	assert.deepEqual(obra.mina!.galerias.map((g) => g.letras.length), [36, 36]);
});

test("na vila, nada se abre fora do subsolo do lote", async () => {
	for (const voltas of [0, 1]) {
		const { m, ctx, obra, trabalhar } = pronta(casa(voltas));
		const { x: X, z: Z } = obra.projeto!.tamanho;
		// Só embaixo da casa e uma faixa estreita atrás dela.
		obra.subsolo = voltas === 0 ? [{ x: 0, z: 2, largura: X, fundo: Z - 2 }, { x: 1, z: Z, largura: 9, fundo: 40 }] : [{ x: 0, z: 0, largura: X - 2, fundo: Z }, { x: -40, z: 1, largura: 40, fundo: 9 }];
		assert.equal(await trabalhar(), "pronto", resumo(ctx.diario));
		assert.ok(obra.mina!.galerias.some((g) => g.letras.length >= 20), "ainda assim cava");
		const fora = [...m.mundo].filter(([c, e]) => /^air|torch/.test(e) && posicao(c).y <= CHAO).map(([c]) => posicao(c)).filter((p) => !obra.subsolo!.some((s) => p.x >= s.x && p.x < s.x + s.largura && p.z >= s.z && p.z < s.z + s.fundo));
		assert.deepEqual(fora.slice(0, 5), []);
	}
});

test("casa erguida bloco a bloco, com a boca livre", async () => {
	const m = new MundoFalso({ x: 0.5, y: 65, z: 0.5 }, (x, z) => 63 + Math.round(Math.sin(x / 7) * 0.9 + Math.cos(z / 8) * 0.8));
	const { r, obra, ctx } = await erguer(m, casa(), 300);
	assert.equal(r, "pronto", resumo(ctx.diario));
	assert.equal(obra.certos, obra.total);
	assert.equal(m.soltou, 0);
});

test("leva o veio inteiro, guarda nos baús da casa quando a mochila enche e volta a cavar", async () => {
	const { ctx, obra, trabalhar, baus, m } = pronta(casa(), (m) => {
		// Um veio encostado no segundo lance, que entra três blocos na rocha.
		for (const [x, y, z] of [[1, 57, 8], [1, 57, 9], [1, 58, 10], [2, 58, 9]]) m.mundo.set(k(x!, y!, z!), "iron_ore");
		for (const i of Array.from({ length: 26 }, (_, i) => `lixo_${i}`)) m.dar([[i, 1]]);
	});
	await trabalhar((o) => o.mina!.escada.length >= 12);
	await trabalhar(() => baus.size > 0, 50);
	const tudo = new Map([...baus.values()].flatMap((b) => [...b]));
	assert.equal(tudo.get("iron_ore"), 4, resumo(ctx.diario));
	assert.ok((m.itens.get("torch") ?? 0) > 0 && (m.itens.get("stone_pickaxe") ?? 0) === 2, "guardou o que precisa levar");
	const antes = obra.mina!.escada.length;
	await trabalhar((o) => o.mina!.escada.length > antes + 3, 200);
	assert.ok(obra.mina!.escada.length > antes + 3, resumo(ctx.diario));
});

test("água no caminho do caracol e lava no do corredor: contorna sem encostar", async () => {
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		for (let x = 0; x < 3; x++) for (let y = 40; y < 44; y++) for (let z = 2; z < 9; z++) m.mundo.set(k(x, y, z), "water[level=0]");
	});
	await trabalhar((o) => o.mina!.galerias[0]!.saida !== undefined);
	const saida = m.eu;
	const [x, y, z] = [Math.floor(saida.x), Math.floor(saida.y), Math.floor(saida.z)];
	for (let a = -1; a <= 1; a++) for (let b = -1; b < 3; b++) for (let c = 9; c < 13; c++) m.mundo.set(k(x + a, y + b, z + c), "lava[level=0]");
	await trabalhar((o) => o.mina!.galerias[0]!.fim === true);
	const { furos, escuras } = conferir(m);
	assert.deepEqual(furos, [], resumo(ctx.diario));
	assert.deepEqual(escuras, []);
	assert.ok(obra.mina!.galerias[0]!.letras.length >= 20, obra.mina!.galerias[0]!.letras);
	assert.ok([...m.mundo.values()].filter((e) => e.startsWith("water")).length === 3 * 4 * 7, "mexeu na água");
});

test("interrompido no meio de um ramal: continua dali, sem fechar nem subir", async () => {
	const { m, ctx, obra, trabalhar } = pronta();
	const g = () => obra.mina!.galerias[0]!;
	await trabalhar(() => g().nos.length === 1);
	const quebrar = ctx.corpo.quebrar.bind(ctx.corpo);
	let faltam = 7;
	Object.assign(ctx.corpo, { quebrar: async (p: Pos) => {
		if (faltam-- === 0) throw new Interrompida("susto");
		return quebrar(p);
	} });
	await assert.rejects(trabalhar(), Interrompida);
	const parou = g().nos[0]![1];
	assert.ok(parou <= -3 && parou > -9, `parou em ${parou}`);
	obra.mina = JSON.parse(JSON.stringify(obra.mina));
	const alto = Math.max(m.eu.y, 0);
	let subiu = 0;
	const teclas = ctx.corpo.estado.bind(ctx.corpo);
	Object.assign(ctx.corpo, { estado: async () => { const e = await teclas(); subiu = Math.max(subiu, e.y - alto); return e; } });
	await trabalhar(() => g().nos[0]![1] >= 0);
	assert.equal(g().nos[0]![1], 8);
	assert.ok(subiu < 2, `subiu ${subiu}`);
	assert.doesNotMatch(ctx.diario.join("\n"), /conserto/);
	assert.deepEqual(conferir(m).furos, []);
});

test("lago embaixo da escada: volta uns degraus e desce por outro lado", async () => {
	// Uma bacia: quem chega ao fundo tem água embaixo e dos quatro lados, e só sai por cima da borda.
	const lago = (x: number, z: number) => x >= -10 && x <= 14 && z >= -8 && z <= 17;
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		for (let x = -10; x <= 14; x++) for (let z = -8; z <= 17; z++) for (let y = 38; y < 49; y++) if (y < 42 || x < -8 || x > 12 || z < -6 || z > 15) m.mundo.set(k(x, y, z), "water[level=0]");
	});
	await trabalhar((o) => o.mina!.galerias[0]!.saida !== undefined);
	assert.equal(obra.mina!.fundo, undefined, resumo(ctx.diario));
	assert.ok((obra.mina!.becos?.length ?? 0) >= 1, "o lago o fez voltar");
	const pe = m.eu;
	assert.ok(pe.y <= 20 && !lago(pe.x, pe.z), `parou em ${pe.x} ${pe.y} ${pe.z}`);
	// O programa fecha e abre: o mapa guardado, com os becos, ainda leva para casa.
	obra.mina = JSON.parse(JSON.stringify(obra.mina));
	await trabalhar((o) => o.mina!.galerias[0]!.letras.length >= 6);
	const { furos, escuras } = conferir(m);
	assert.deepEqual(furos, []);
	assert.deepEqual(escuras, []);
});

test("caverna no caminho: fecha as paredes e segue por dentro", async () => {
	const caverna = (p: Pos) => p.x >= -30 && p.x <= 40 && p.z >= -20 && p.z <= 60 && p.y >= 46 && p.y <= 49;
	const cavada = new Set<string>();
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		for (let x = -30; x <= 40; x++) for (let z = -20; z <= 60; z++) for (let y = 46; y <= 49; y++) m.mundo.set(k(x, y, z), "air");
	});
	const r = await trabalhar((o) => o.mina!.escada.length >= 30);
	assert.notEqual(r, "não acabou", resumo(ctx.diario));
	// Do pé da escada não se chega ao resto da caverna.
	const vistos = alcancadas(m);
	for (const c of vistos) if (caverna(posicao(c))) cavada.add(c);
	assert.ok(cavada.size < 40, `alcança ${cavada.size} células da caverna: ela ficou aberta`);
	assert.ok(cavada.size > 0, `passou longe da caverna: ${JSON.stringify(obra.mina)}\n${resumo(ctx.diario)}`);
});

test("sem ferramenta nem tocha, pede antes de descer; no fundo, exige picareta de ferro", async () => {
	const { m, obra, trabalhar, pedidos } = pronta(casa(), (m) => m.itens.clear());
	m.dar([["cobblestone", 32]]);
	await trabalhar((o) => o.mina!.escada.length > 0, 20);
	assert.deepEqual([...new Set(pedidos)].sort(), ["crafting_table", "stick", "stone_pickaxe", "torch"]);
	obra.mina!.galerias[0]!.fim = true;
	m.dar([["torch", 64]]);
	await trabalhar(() => pedidos.includes("iron_pickaxe"), 300);
	assert.ok(pedidos.includes("iron_pickaxe"));
});

test("veio que passa por trás da escada: fecha os furos e repõe a tocha que caiu", async () => {
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		// Uma mancha de carvão de um andar inteiro, que encosta nos degraus de cima, da tocha e de baixo.
		for (let x = -1; x <= 9; x++) for (let z = 8; z <= 12; z++) for (let y = 55; y <= 62; y++) m.mundo.set(k(x, y, z), "coal_ore");
	});
	// Sem parede, a tocha cai.
	const quebrar = ctx.corpo.quebrar.bind(ctx.corpo);
	ctx.corpo.quebrar = async (p) => {
		await quebrar(p);
		for (const [x, z, rumo] of [[1, 0, "east"], [-1, 0, "west"], [0, 1, "south"], [0, -1, "north"]] as const) if (m.estado(mais(p, x, 0, z)) === `wall_torch[facing=${rumo}]`) m.mundo.set(k(p.x + x, p.y, p.z + z), "air");
	};
	await trabalhar((o) => o.mina!.escada.length >= 30).catch((e) => { throw new Error(`${(e as Error).stack}\n${resumo(ctx.diario)}`); });
	const dentro = alcancadas(m);
	const degraus = obra.mina!.escada.length;
	assert.ok(dentro.size > degraus * 2 && dentro.size <= degraus * 3, `${dentro.size} células em ${degraus} degraus`);
	assert.deepEqual(conferir(m).escuras.filter((p) => dentro.has(k(p.x, p.y, p.z))), [], `${JSON.stringify(obra.mina)}\n${[...m.mundo].filter(([, e]) => e.includes("torch")).join(" ")}\n${resumo(ctx.diario)}`);
	assert.ok(obra.mina!.tochas.length >= 3);
});

test("cava a rocha com a picareta de pedra e só usa a de ferro no minério que a pede", async () => {
	const { m, ctx, trabalhar } = pronta(casa(), (m) => m.mundo.set(k(6, 60, 10), "gold_ore"));
	const blocos = ctx.corpo.blocos.bind(ctx.corpo);
	const naBarra = async () => (await ctx.corpo.inventario()).filter((p) => p.espaco < 9 && p.item.endsWith("_pickaxe")).map((p) => p.item);
	ctx.corpo.blocos = async (ps, com) => {
		const barra = com ? await naBarra() : [];
		return (await blocos(ps)).map((b) => (com && b.id === "gold_ore" ? { ...b, soltaItem: barra.includes("iron_pickaxe") } : b));
	};
	const usadas = new Map<string, Set<string>>();
	const quebrar = ctx.corpo.quebrar.bind(ctx.corpo);
	ctx.corpo.quebrar = async (p) => {
		const id = m.estado(p);
		usadas.set(id, new Set([...usadas.get(id) ?? [], ...await naBarra()]));
		await quebrar(p);
	};
	await trabalhar((o) => o.mina!.escada.length >= 12);
	assert.deepEqual([...usadas.get("dirt")!], ["stone_pickaxe"]);
	assert.ok(usadas.get("gold_ore")?.has("iron_pickaxe"), resumo(ctx.diario));
});

test("cascalho com um lago em cima: não mexe nele, e fecha o vão que uma queda deixar", async () => {
	const lago = (p: Pos) => p.y >= 58 && p.y <= 60;
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		for (let x = -10; x <= -4; x++) for (let z = 3; z <= 14; z++) for (let y = 54; y <= 60; y++) m.mundo.set(k(x, y, z), y < 58 ? "gravel" : "water[level=0]");
	});
	await trabalhar((o) => o.mina!.escada.length >= 24);
	const { furos } = conferir(m);
	assert.deepEqual(furos, [], resumo(ctx.diario));
	assert.equal([...m.mundo].filter(([c, e]) => lago(posicao(c)) && e.startsWith("water")).length, 7 * 12 * 3);
	// Um pedaço da parede some, como em uma explosão, e entra água.
	const meio = [...alcancadas(m)].map(posicao).find((p) => p.y < 50 && !/^air|torch/.test(m.estado(mais(p, 1, 0, 0))))!;
	const vao = mais(meio, 1, 0, 0);
	m.mundo.set(k(vao.x, vao.y, vao.z), "water[level=0]");
	await trabalhar((o) => o.mina!.galerias[0]!.letras.length >= 2);
	assert.doesNotMatch(m.estado(vao), /water|air/, resumo(ctx.diario));
	assert.deepEqual(conferir(m).furos, []);
	assert.ok(obra.mina!.galerias[0]!.letras.length >= 2);
});

test("cascalho: o do teto sai na hora, e o que fechar o túnel depois não o prende lá embaixo", async () => {
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		for (let x = 0; x <= 8; x++) for (let z = 3; z <= 11; z++) for (const y of [55, 56, 57]) m.mundo.set(k(x, y, z), "gravel");
	});
	await trabalhar((o) => o.mina!.escada.length >= 30);
	const passos = [...obra.mina!.escada].length;
	assert.ok(passos >= 30, resumo(ctx.diario));
	for (const c of alcancadas(m)) assert.notEqual(m.estado(mais(posicao(c), 0, 1, 0)), "gravel", `teto de cascalho em ${c}`);
	// O meio da escada desaba inteiro.
	const { y } = m.eu;
	const meio = [...alcancadas(m)].map(posicao).filter((p) => p.y > y + 8 && p.y < y + 14);
	assert.ok(meio.length > 5);
	for (const p of meio) m.mundo.set(k(p.x, p.y, p.z), "gravel");
	for (const g of obra.mina!.galerias) g.fim = true;
	assert.equal(await trabalhar(), "pronto", resumo(ctx.diario));
	assert.equal(m.eu.y, CHAO + 1);
	assert.equal(m.soltou, 0);
});

test("corredores prontos com ferro no fogo: espera a fornada em vez de dar a mina por acabada", async () => {
	const { ctx, obra, trabalhar } = pronta();
	await trabalhar((o) => o.mina!.escada.length >= 2);
	for (const g of obra.mina!.galerias) g.fim = true;
	const f = casa().blocos.find((b) => /^furnace/.test(b.estado))!;
	ctx.memoria.guardar("fornadas", [{ onde: { x: f.x, y: CHAO + f.y, z: f.z }, dimensao: "overworld", item: "iron_ingot", quantidade: 8, faltaMs: 60_000, pus: false, falhas: 0 }]);
	assert.equal(await trabalharNaMina(ctx, obra, { salvar: () => {}, avancar: async () => "andou" }, 0), "esperando");
	ctx.memoria.guardar("fornadas", []);
	assert.equal(await trabalhar(), "pronto");
});

/** Vários Golems, cada um com o seu programa e a sua memória, na mesma mina. `tirados` e `postos`: quantas vezes, por célula. */
async function naMesmaMina(quantos: number, fazer: (gs: ReturnType<typeof pronta>[], conta: { tirados: Map<string, string[]>; postos: Map<string, string> }) => Promise<void>, mudar?: (m: MundoFalso) => void) {
	const pasta = mkdtempSync(join(tmpdir(), "golem-mina-"));
	const quadros = Array.from({ length: quantos }, (_, i) => new Quadro(join(pasta, "quadro.db"), `Golem${i + 1}`));
	try {
		const gs: ReturnType<typeof pronta>[] = [];
		const conta = { tirados: new Map<string, string[]>(), postos: new Map<string, string>() };
		for (const q of quadros) {
			const g = pronta(casa(), gs.length === 0 ? mudar : undefined, gs[0]?.m.mundo, new Elos(q));
			gs.push(g);
			const { corpo } = g.ctx;
			const [quebrar, colocar] = [corpo.quebrar.bind(corpo), corpo.colocar.bind(corpo)];
			Object.assign(corpo, {
				quebrar: async (p: Pos) => {
					const onde = k(p.x, p.y, p.z);
					conta.tirados.set(onde, [...conta.tirados.get(onde) ?? [], q.nome]);
					// Tirar um bloco leva tempo: nesse meio o outro anda.
					await new Promise((ok) => setImmediate(ok));
					await quebrar(p);
				},
				colocar: async (p: Pos, estado: string) => {
					if (!estado.includes("torch")) conta.postos.set(k(p.x, p.y, p.z), estado);
					return colocar(p, estado);
				},
			});
		}
		await fazer(gs, conta);
	} finally {
		for (const q of quadros) q.fechar();
		rmSync(pasta, { recursive: true, force: true });
	}
}
const inteira = (o: Mina) => o.mina!.galerias.every((g) => g.letras.length === 24 && g.nos.length === 8 && g.nos.every(([, e, d]) => e === 8 && d === 8));

for (const quantos of [2, 3]) test(`${quantos} Golems na mesma mina: cada um no seu ramal, nada cavado duas vezes nem fechado`, async () => {
	await naMesmaMina(quantos, async (gs, { tirados, postos }) => {
		const rs = await Promise.all(gs.map((g) => g.trabalhar(undefined, 20_000)));
		const diario = () => gs.map((g) => resumo(g.ctx.diario)).join("\n--\n");
		assert.deepEqual(rs, gs.map(() => "pronto"), diario());
		for (const g of gs) {
			assert.ok(inteira(g.obra), JSON.stringify(g.obra.mina!.galerias));
			assert.equal(g.m.eu.y, CHAO + 1, "ficou lá embaixo");
			assert.equal(g.m.soltou, 0, "precisou cavar para sair");
			assert.doesNotMatch(g.ctx.diario.join("\n"), /conserto/);
		}
		assert.deepEqual([...tirados].filter(([, quem]) => quem.length > 1), []);
		assert.deepEqual([...postos], [], "fechou um túnel do outro");
		const { escuras, abertas } = conferir(gs[0]!.m);
		assert.deepEqual(escuras, []);
		assert.ok(abertas.length > 900);
		const cada = gs.map((_, i) => [...tirados.values()].filter(([quem]) => quem === `Golem${i + 1}`).length);
		assert.ok(Math.min(...cada) > 100, `um deles quase não cavou: ${cada}`);
	});
});

test("um morre no meio do ramal: o outro continua dali, e a mina fica inteira", async () => {
	await naMesmaMina(2, async ([a, b], { tirados, postos }) => {
		const quebrar = a!.ctx.corpo.quebrar.bind(a!.ctx.corpo);
		let onde: string | undefined;
		Object.assign(a!.ctx.corpo, { quebrar: async (p: Pos) => {
			const g = a!.obra.mina!.galerias[0]!;
			const no = g.nos.find((n) => n.some((x) => x <= -4));
			if (no && a!.obra.mina!.minha?.startsWith("r")) {
				onde = a!.obra.mina!.minha;
				throw new Morreu("caiu");
			}
			return quebrar(p);
		} });
		const [morto, r] = await Promise.all([a!.trabalhar(undefined, 20_000).catch((x: unknown) => x), b!.trabalhar(undefined, 20_000)]);
		assert.ok(morto instanceof Morreu && onde, String(morto));
		assert.equal(r, "pronto", resumo(b!.ctx.diario));
		assert.ok(inteira(b!.obra), JSON.stringify(b!.obra.mina!.galerias));
		assert.deepEqual([...tirados].filter(([, quem]) => quem.length > 1), []);
		assert.deepEqual([...postos], []);
		assert.deepEqual(conferir(b!.m).escuras, []);
	});
});

/** O que a varredura mostra em volta dele, como no jogo. */
function comVarredura({ m, ctx }: ReturnType<typeof pronta>): void {
	Object.assign(ctx.corpo, { varrer: async (_: number, ids: readonly string[]) => {
		const achados = [];
		for (let x = -20; x <= 28; x++) for (let z = -20; z <= 28; z++) for (let y = 40; y <= CHAO; y++) {
			const id = m.estado({ x, y, z }).split("[")[0]!;
			if (!ids.includes(id)) continue;
			const exposto = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].some(([a, b, c]) => /^air|torch/.test(m.estado({ x: x + a!, y: y + b!, z: z + c! })));
			achados.push({ x, y, z, id, exposto });
		}
		return { achados, pontos: [], pedacos: [], dimensao: "overworld", raio: 1 };
	} });
}

test("na espera da fornalha, a pedra e o minério da parede da mina não servem de estoque; lá dentro, só o minério à vista", async () => {
	const g = pronta(casa(), (m) => {
		for (let x = -4; x <= 14; x++) for (let z = -4; z <= 16; z++) for (let y = 40; y <= 62; y++) m.mundo.set(k(x, y, z), "stone");
	});
	const { m, ctx, obra, trabalhar } = g;
	await trabalhar((o) => o.mina!.escada.length >= 17);
	comVarredura(g);
	m.itens.delete("cobblestone");
	m.dar([["cobblestone", 20], ["coal", 64], ["iron_ingot", 64], ["oak_log", 32]]);
	const f = casa().blocos.find((b) => /^furnace/.test(b.estado))!;
	const fogo = { onde: { x: f.x, y: CHAO + f.y, z: f.z }, dimensao: "overworld", item: "iron_ingot", quantidade: 8, faltaMs: 150_000, pus: false, falhas: 0 };
	const abertas = () => [...m.mundo].filter(([, e]) => /^air|torch/.test(e)).map(([c]) => c).sort();
	const antes = abertas();
	const pe = { ...m.eu };
	const parado = async (onde: Pos) => { m.eu = { ...onde }; return aproveitarEspera(ctx, fogo, new Map()); };
	const p = obra.projeto!.entrada;
	// Na casa e no pé da escada, a pedra mais perto é a parede.
	assert.equal(await parado({ x: p.x + 0.5, y: CHAO + 1, z: p.z + 0.5 }), false, resumo(ctx.diario));
	assert.equal(await parado(pe), false, resumo(ctx.diario));
	assert.deepEqual(abertas(), antes, "furou a mina");
	// Um veio que apareceu na parede ele leva, e deixa pedra no lugar.
	m.itens.delete("coal");
	const pes = { x: Math.floor(pe.x), y: Math.floor(pe.y), z: Math.floor(pe.z) };
	const [dx, dz] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([x, z]) => m.estado(mais(pes, x!, 1, z!)) === "stone" && m.estado(mais(pes, 2 * x!, 1, 2 * z!)) === "stone")!;
	for (const i of [1, 2]) m.mundo.set(k(pes.x + i * dx!, pes.y + 1, pes.z + i * dz!), "coal_ore");
	const comPedra = [...m.itens].filter(([i]) => /^(cobble|stone$|dirt|cobbled)/.test(i));
	for (const [i] of comPedra) m.itens.delete(i);
	assert.equal(await parado(pe), false, "sem pedra, o buraco ficaria aberto");
	assert.deepEqual(abertas(), antes);
	m.dar(comPedra);
	assert.equal(await parado(pe), true, resumo(ctx.diario));
	assert.equal(m.itens.get("coal_ore"), 2);
	assert.equal(m.estado(mais(pes, dx!, 1, dz!)), "cobblestone");
	assert.deepEqual([Math.floor(m.eu.x), Math.floor(m.eu.y), Math.floor(m.eu.z)], [pes.x, pes.y, pes.z]);
});

test("mochila cheia no meio de um ramal: guarda no estoque da vila e volta ao mesmo ramal", async () => {
	await naMesmaMina(2, async ([a]) => {
		const { m, ctx, obra, trabalhar, baus } = a!;
		const bau = { x: 20, y: CHAO + 1, z: 4 };
		m.mundo.set(k(bau.x, bau.y, bau.z), "chest[facing=north]");
		ctx.memoria.guardar("estoque da equipe", [bau]);
		ctx.memoria.guardar("meus", [k(bau.x, bau.y, bau.z)]);
		ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, dados: { itens: {} } });
		const g = () => obra.mina!.galerias[0]!;
		await trabalhar(() => g().nos.length === 1 && g().nos[0]!.includes(8));
		const quebrar = ctx.corpo.quebrar.bind(ctx.corpo);
		let parou: string | undefined;
		Object.assign(ctx.corpo, { quebrar: async (p: Pos) => {
			if (!parou && g().nos[0]!.some((n) => n <= -4)) {
				parou = obra.mina!.minha;
				m.dar(Array.from({ length: 30 }, (_, i) => [`lixo_${i}`, 1] as const));
			}
			return quebrar(p);
		} });
		await trabalhar(() => parou !== undefined && baus.size > 0, 50);
		assert.match(parou!, /^r0:3:/);
		assert.equal(baus.get(k(bau.x, bau.y, bau.z))?.get("lixo_7"), 1, resumo(ctx.diario));
		assert.equal((m.itens.get("torch") ?? 0) > 0 && m.itens.get("stone_pickaxe"), 2);
		await trabalhar(() => g().nos[0]!.every((n) => n >= 0), 50);
		assert.deepEqual(g().nos, [[3, 8, 8]], resumo(ctx.diario));
		assert.deepEqual(conferir(m).furos, []);
	});
});

test("dois Golems e veios que passam de um ramal ao outro: ninguém disputa o minério, e as paredes ficam inteiras", async () => {
	const veios = (m: MundoFalso) => {
		for (let i = 0; i < 60; i++) {
			const [x, y, z] = [((i * 37) % 41) - 18, (i % 2 ? 16 : -54) + (i % 3) - 1, 8 + ((i * 23) % 34)];
			for (const [a, b] of [[0, 0], [1, 0], [2, 0], [1, 1], [2, 1]]) m.mundo.set(k(x + a!, y + (i % 2), z + b!), "iron_ore");
		}
	};
	await naMesmaMina(2, async (gs, { tirados }) => {
		assert.deepEqual(await Promise.all(gs.map((g) => g.trabalhar(undefined, 20_000))), ["pronto", "pronto"], gs.map((g) => resumo(g.ctx.diario)).join("\n--\n"));
		const { mundo } = gs[0]!.m;
		const minerios = [...tirados].filter(([, quem]) => quem.length > 1 && new Set(quem).size > 1).map(([c]) => c);
		// O que se tira de novo é só a pedra que tapou um vão, onde depois passou um ramal.
		assert.ok(minerios.length < 12, `disputaram ${minerios.length}`);
		const levaram = gs.reduce((s, g) => s + (g.m.itens.get("iron_ore") ?? 0) + [...g.baus.values()].reduce((n, b) => n + (b.get("iron_ore") ?? 0), 0), 0);
		assert.ok(levaram > 40, `só ${levaram} de ferro`);
		const { galerias, escada } = gs[0]!.obra.mina!;
		assert.ok(galerias.every((g) => g.letras.length >= 21), JSON.stringify(galerias));
		const tuneis = escada.length * 3 + galerias.reduce((s, g) => s + 2 * (g.letras.length + g.nos.reduce((n, [, e, d]) => n + e + d, 0)), 0);
		// Só os túneis e o miolo dos veios, fechado atrás da parede.
		gs[0]!.m.eu = [...mundo].filter(([c, e]) => /torch/.test(e) && posicao(c).y < CHAO).map(([c]) => posicao(c))[0]!;
		const alcanca = alcancadas(gs[0]!.m);
		assert.ok(alcanca.size <= tuneis && alcanca.size > tuneis * 0.95, `alcança ${alcanca.size} células, e os túneis têm ${tuneis}`);
		assert.deepEqual(conferir(gs[0]!.m).escuras.filter((p) => alcanca.has(k(p.x, p.y, p.z))), []);
	}, veios);
});

test("levado dali no meio de um ramal, volta e o termina; o passo aberto pela metade não é furo", async () => {
	const { m, ctx, obra, trabalhar } = pronta();
	const g = () => obra.mina!.galerias[0]!;
	await trabalhar(() => g().nos.length === 1);
	const quebrar = ctx.corpo.quebrar.bind(ctx.corpo);
	const casaDele = { x: obra.projeto!.entrada.x + 0.5, y: CHAO + 1, z: obra.projeto!.entrada.z + 0.5 };
	let vezes = 0;
	Object.assign(ctx.corpo, { quebrar: async (p: Pos) => {
		vezes++;
		// Renasceu em casa: de lá, o bloco não sai.
		if (vezes === 8) m.eu = { ...casaDele };
		if (Math.abs(m.eu.y - p.y) > 6) return;
		await quebrar(p);
	} });
	await trabalhar(() => g().nos[0]!.every((n) => n >= 0), 60);
	assert.deepEqual(g().nos[0], [3, 8, 8], resumo(ctx.diario));
	assert.doesNotMatch(ctx.diario.join("\n"), /conserto/);
	assert.deepEqual(conferir(m).furos, []);
});

test("veia de sculk onde devia haver parede: sai, e a pedra entra no lugar", async () => {
	const veia = (p: Pos) => p.y >= 50 && p.y <= 54 && p.x >= -2 && p.x <= 9 && p.z >= 3 && p.z <= 12;
	const { m, ctx, obra, trabalhar } = pronta(casa(), (m) => {
		for (let x = -2; x <= 9; x++) for (let z = 3; z <= 12; z++) for (let y = 50; y <= 54; y++) if ((x + 2 * z + 3 * y) % 11 === 0) m.mundo.set(k(x, y, z), "sculk_vein");
	});
	const blocos = ctx.corpo.blocos.bind(ctx.corpo);
	ctx.corpo.blocos = async (ps, com) => (await blocos(ps, com)).map((b) => (b.id === "sculk_vein" ? { ...b, altura: 0 } : b));
	await trabalhar((o) => o.mina!.escada.length >= 22);
	assert.ok([...alcancadas(m)].some((c) => veia(posicao(c))), "a escada passou longe");
	// Por uma veia se passa: a que ficasse na parede levaria à rocha de trás.
	for (const [c, e] of m.mundo) if (e === "sculk_vein") m.mundo.set(c, "air");
	const [dentro, degraus] = [alcancadas(m).size, obra.mina!.escada.length];
	assert.ok(dentro <= degraus * 3, `${dentro} células em ${degraus} degraus: ${resumo(ctx.diario)}`);
});
