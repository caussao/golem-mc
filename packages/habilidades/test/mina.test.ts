import assert from "node:assert/strict";
import { test } from "node:test";
import { acabar, Cena, girar, type Obra, type Projeto } from "@golem/construcao";
import type { Bloco, Pos } from "@golem/corpo";
import { luzDeBloco } from "../../construcao/src/luz.ts";
import { projetoDaMina } from "../../construcao/src/mina.ts";
import { Interrompida, mais } from "../src/contexto.ts";
import { alongarMina, type Mina, trabalharNaMina } from "../src/mina.ts";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

const CHAO = 63;
const casa = (voltas = 0): Projeto => girar(acabar(projetoDaMina(["oak", "spruce"])), voltas);
const k = (x: number, y: number, z: number) => `${x},${y},${z}`;
const posicao = (c: string): Pos => { const [x, y, z] = c.split(",").map(Number); return { x: x!, y: y!, z: z! }; };

/** A casa já de pé, com o Golem na porta e as ferramentas na mão. */
function pronta(projeto = casa(), mudar?: (m: MundoFalso) => void) {
	const m = new MundoFalso({ x: 0.5, y: CHAO + 1, z: 0.5 }, () => CHAO);
	for (const b of projeto.blocos) m.mundo.set(k(b.x, CHAO + b.y, b.z), b.estado);
	const p = projeto.entrada;
	m.eu = { x: p.x + 0.5, y: CHAO + 1, z: p.z + 0.5 };
	m.dar([["stone_pickaxe", 2], ["iron_pickaxe", 1], ["torch", 64], ["stick", 8], ["crafting_table", 1], ["cobblestone", 64]]);
	mudar?.(m);
	const ctx = m.contexto();
	const bauAberto: { onde?: string } = {};
	const baus = new Map<string, Map<string, number>>();
	const lugares: Record<string, unknown>[] = [];
	const guardados = new Map<string, unknown>();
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
		clicar: async (espaco: number, modo: string) => {
			assert.equal(modo, "mover");
			const dono = espaco - 27;
			const pilha = (await ctx.corpo.inventario()).find((x) => (x.espaco < 9 ? 27 + x.espaco : x.espaco - 9) === dono)!;
			const bau = baus.get(bauAberto.onde!) ?? new Map<string, number>();
			bau.set(pilha.item, (bau.get(pilha.item) ?? 0) + pilha.quantidade);
			baus.set(bauAberto.onde!, bau);
			m.dar([[pilha.item, -pilha.quantidade]]);
		},
		vestido: async () => [],
		varrer: async () => ({ achados: [], pontos: [], pedacos: [], dimensao: "overworld", raio: 1 }),
	});
	Object.assign(ctx.memoria, {
		guardado: (n: string) => guardados.get(n), guardar: (n: string, v: unknown) => void guardados.set(n, structuredClone(v)),
		todos: (tipo: string) => lugares.filter((l) => l.tipo === tipo), lembrar: (l: Record<string, unknown>) => void lugares.push({ ...l, id: lugares.length }), esquecer: () => {},
	});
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
	assert.ok(g().meio! >= 2, `meio ${g().meio}`);
	obra.mina = JSON.parse(JSON.stringify(obra.mina));
	const alto = Math.max(m.eu.y, 0);
	let subiu = 0;
	const teclas = ctx.corpo.estado.bind(ctx.corpo);
	Object.assign(ctx.corpo, { estado: async () => { const e = await teclas(); subiu = Math.max(subiu, e.y - alto); return e; } });
	await trabalhar(() => g().nos[0]![1] >= 0);
	assert.equal(g().nos[0]![1], 8);
	assert.equal(g().meio, undefined);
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
