import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lugaresDasArvores, projetoDaMata, projetoDoCampo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { anotarToco, apanhar, type Campo, cercado, cercaDe, chave, cuidarDoBosque, especiesQueFaltam, lugaresDaMuda, mais, pesDoBosque, replantar, replantarPendentes, replantarTocos, tocos } from "../src/index.ts";
import { Memoria, Quadro } from "@golem/memoria";
import { erguer } from "./erguer.ts";
import { MundoFalso } from "./mundo-falso.ts";

async function fazerBosque() {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const { r, obra, ctx } = await erguer(m, projetoDoCampo({ campo: "bosque", tamanho: "media", madeira: "birch" }));
	assert.equal(r, "pronto", ctx.diario.join("\n"));
	const campo = obra as Campo;
	// Sem árvore por perto, a não ser as que o teste puser.
	Object.assign(ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
	const pedidos: string[] = [];
	const cuidar = async (comecar: boolean) => {
		for (let i = 0; i < 6; i++) {
			const fim = await cuidarDoBosque(ctx, campo, { salvar: () => {}, avancar: async (ps) => {
				for (const p of ps) if (p.tipo === "ter" && (m.itens.get(p.item) ?? 0) < p.quantidade) {
					pedidos.push(`${p.quantidade} ${p.item}`);
					m.dar([[p.item, p.quantidade - (m.itens.get(p.item) ?? 0)]]);
					return "andou";
				}
				return "pronto";
			} }, comecar);
			if (fim === "pronto") return;
		}
		assert.fail(ctx.diario.join("\n"));
	};
	return { m, campo, ctx, cuidar, pedidos };
}

test("cerca, põe luz e começa com seis mudas da madeira da cerca; as outras vagas se enchem depois", async () => {
	const { m, campo, cuidar, pedidos } = await fazerBosque();
	await cuidar(true);
	const pes = pesDoBosque(campo);
	assert.equal(pes.length, 16);
	assert.equal(pes.filter((p) => m.estado(p) === "birch_sapling").length, 6);
	assert.deepEqual(pedidos, ["6 birch_sapling"]);
	assert.equal(cercado(cercaDe(campo), m.eu), false, "saiu");
	assert.ok(campo.proxima! > Date.now());
});

test("com mudas de outras árvores na mão, cada vaga recebe a espécie que menos há no bosque, e a equipe fica sabendo das que faltam", async () => {
	const { m, campo, ctx, cuidar, pedidos } = await fazerBosque();
	Object.assign(ctx, { memoria: new Memoria(":memory:") });
	await cuidar(true);
	assert.deepEqual(especiesQueFaltam(ctx, { ...m.eu, dimensao: "overworld" }), ["oak", "spruce", "jungle", "acacia", "cherry"]);
	m.dar([["birch_sapling", 9], ["oak_sapling", 2], ["cherry_sapling", 2]]);
	await cuidar(false);
	const ha = (id: string) => pesDoBosque(campo).filter((p) => m.estado(p) === id).length;
	assert.deepEqual([ha("oak_sapling"), ha("cherry_sapling"), ha("birch_sapling")], [2, 2, 12]);
	assert.deepEqual(pedidos, ["6 birch_sapling"], "não sai atrás de muda para o que já começou");
	assert.deepEqual(especiesQueFaltam(ctx, { ...m.eu, dimensao: "overworld" }), ["spruce", "jungle", "acacia"]);
	ctx.memoria.fechar();
});

test("em todos os tamanhos o bosque é todo claro: cada muda tem luz para crescer de noite", () => {
	for (const [tamanho, quantas] of [["pequena", 9], ["media", 16], ["grande", 42]] as const) {
		const p = projetoDoCampo({ campo: "bosque", tamanho }), luzes = p.blocos.filter((b) => b.estado === "torch");
		const pes = lugaresDasArvores(p.tamanho.x - 2, p.tamanho.z - 2);
		assert.equal(pes.length, quantas);
		for (const q of pes) assert.ok(luzes.some((l) => 14 - Math.abs(l.x - q.x - 1) - Math.abs(l.z - q.z - 1) >= 9), `${tamanho}: ${q.x} ${q.z}`);
		// Cada tocha em cima de uma estaca.
		for (const l of luzes) assert.ok(p.blocos.some((b) => b.x === l.x && b.z === l.z && b.y === l.y - 1 && b.estado.endsWith("_fence")), JSON.stringify(l));
	}
});

test("corta só a árvore que cresceu, inteira, e replanta no lugar dela", async () => {
	const { m, campo, cuidar } = await fazerBosque();
	await cuidar(true);
	const [a, b, c] = pesDoBosque(campo) as [ReturnType<typeof mais>, ReturnType<typeof mais>, ReturnType<typeof mais>];
	for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(a, 0, y, 0)), "birch_log[axis=y]");
	m.dar([["birch_sapling", 1]]);
	await cuidar(false);
	assert.equal(m.itens.get("birch_log"), 5);
	assert.equal(m.estado(a), "birch_sapling");
	assert.equal(m.estado(b), "birch_sapling");
	assert.equal(m.estado(c), "birch_sapling");
});

test("carvalho-escuro volta como nasceu: quatro mudas no quadrado dos quatro troncos", () => {
	const pe = { x: 4, y: 64, z: 7 };
	const troncos = [[3, 6], [4, 6], [3, 7], [4, 7]].flatMap(([x, z]) => [64, 65, 66].map((y) => ({ x: x!, y, z: z! })));
	assert.deepEqual(lugaresDaMuda(pe, "dark_oak_log", troncos).map(chave).sort(), ["3,64,6", "3,64,7", "4,64,6", "4,64,7"]);
	assert.deepEqual(lugaresDaMuda(pe, "dark_oak_log", [pe]), [], "sozinha ela nunca cresce");
	assert.deepEqual(lugaresDaMuda(pe, "oak_log", troncos), [pe]);
});

test("cortou por madeira e não caiu muda: tira das folhas que sobraram e replanta", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const pe = { x: 4, y: 64, z: 0 };
	const folhas = Array.from({ length: 27 }, (_, i) => ({ x: 3 + i % 3, y: 66 + Math.floor(i / 9), z: -1 + Math.floor(i / 3) % 3 }));
	for (const f of folhas) m.mundo.set(chave(f), "oak_leaves");
	let tiradas = 0;
	const { quebrar } = ctx.corpo;
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: folhas.filter((f) => m.estado(f) === "oak_leaves").map((f) => ({ ...f, id: "oak_leaves", exposto: true })) }),
		quebrar: async (p: Pos) => { await quebrar(p); if (++tiradas === 5) m.dar([["oak_sapling", 1]]); },
	});
	anotarToco(ctx, "overworld", "oak_log", [pe]);
	// A próxima árvore é ali do lado: ainda há tempo de a muda cair.
	await replantarTocos(ctx, { x: 10, y: 64, z: 0 });
	assert.equal(tiradas, 0);
	await replantarTocos(ctx);
	assert.equal(m.estado(pe), "oak_sapling", ctx.diario.join("\n"));
	assert.deepEqual(tocos(ctx, { ...pe, dimensao: "overworld" }, 100), []);
	ctx.memoria.fechar();
});

test("uma árvore do bosque a que ele não chega não faz largar as outras", async () => {
	const { m, campo, ctx, cuidar } = await fazerBosque();
	await cuidar(true);
	const [a, b] = pesDoBosque(campo) as [Pos, Pos];
	for (const p of [a, b]) for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(p, 0, y, 0)), "birch_log[axis=y]");
	const { ir } = ctx.corpo;
	ctx.corpo.ir = async (p, o) => (Math.hypot(p.x - a.x - 0.5, p.z - a.z - 0.5) < 1.6 ? false : ir(p, o));
	m.eu = { x: b.x + 1.5, y: 64, z: b.z + 0.5 };
	m.dar([["birch_sapling", 1]]);
	await cuidar(false);
	assert.equal(m.estado(b), "birch_sapling", ctx.diario.join("\n"));
});

test("uma árvore cercada de folhas que voltam não o segura: em menos de um minuto larga e passa à outra", async (t) => {
	const { m, campo, ctx, cuidar } = await fazerBosque();
	await cuidar(true);
	const longe = pesDoBosque(campo)[5]!;
	for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(longe, 0, y, 0)), "birch_log[axis=y]");
	const { ir, blocos } = ctx.corpo;
	let salto = 0;
	const real = Date.now;
	t.mock.method(Date, "now", () => real() + salto);
	Object.assign(ctx.corpo, {
		// Cada ida gasta o prazo inteiro e não chega.
		ir: async (p: Pos, o: { segundos?: number }) => { if (Math.hypot(p.x - longe.x, p.z - longe.z) >= 3) return ir.call(ctx.corpo, p, o); salto += (o.segundos ?? 15) * 1000; return false; },
		blocos: async (ps: readonly Pos[]) => { const l = await blocos.call(ctx.corpo, ps); return l.map((b, i) => (i === 50 && ps.length === 98 ? { ...b, id: "birch_leaves", ar: false } : b)); },
	});
	const antes = Date.now();
	campo.proxima = 0;
	await cuidar(false).catch(() => {});
	assert.ok(ctx.diario.some((l) => l.startsWith("não chego na árvore")), ctx.diario.join("\n"));
	assert.ok(Date.now() - antes < 60_000, `${Math.round((Date.now() - antes) / 1000)} s com uma árvore`);
});

test("em equipe, antes do dormitório não tira folha por muda: o pé fica anotado para todos, e quem cuida dos campos replanta", async () => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-tocos-"));
	const [qa, qb] = [new Quadro(join(pasta, "q.db"), "Ana"), new Quadro(join(pasta, "q.db"), "Bia")];
	const equipe = { pegar: () => true, soltar: () => {}, soltarTodas: () => {}, alheias: () => new Map(), terras: [] };
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const base = m.contexto();
	const a = { ...base, equipe, memoria: new Memoria(":memory:") };
	const pes = [{ x: 4, y: 64, z: 0 }, { x: 12, y: 64, z: 3 }];
	let quebrou = 0;
	Object.assign(base.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: Array.from({ length: 30 }, (_, i) => ({ x: 3 + i % 3, y: 66 + i % 4, z: i % 3, id: "acacia_leaves", exposto: true })) }),
		quebrar: async () => { quebrou++; },
	});
	for (const p of pes) anotarToco(a, "overworld", "acacia_log", [p]);
	await replantarTocos(a);
	assert.equal(quebrou, 0, "o dormitório vem antes");
	assert.equal(tocos(a, { ...m.eu, dimensao: "overworld" }, 100).length, 2);

	// Já há cama e passou a primeira hora. Outro Golem cuida da horta: só tem uma muda de acácia e uma de carvalho.
	const b = { ...base, equipe, memoria: new Memoria(":memory:") };
	b.memoria.guardar("cama", { x: 0, y: 64, z: 9 });
	b.memoria.guardar("primeiro toco", Date.now() - 61 * 60_000);
	qa.trocar(a.memoria, new Set());
	qb.trocar(b.memoria, new Set());
	m.dar([["acacia_sapling", 1], ["oak_sapling", 1]]);
	Object.assign(base.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
	await replantarPendentes(b);
	assert.deepEqual(pes.map((p) => m.estado(p)).sort(), ["acacia_sapling", "oak_sapling"], base.diario.join("\n"));
	// Quem cortou fica sabendo, e ninguém vai lá de novo.
	await new Promise((r) => setTimeout(r, 5));
	qb.trocar(b.memoria, new Set());
	qa.trocar(a.memoria, new Set());
	for (const c of [a, b]) assert.equal(tocos(c, { ...m.eu, dimensao: "overworld" }, 100).length, 0);
	for (const x of [a.memoria, b.memoria, qa, qb]) x.fechar();
	rmSync(pasta, { recursive: true, force: true });
});

test("a muda parada em cima da copa vizinha fica lá: ele só vai atrás das que estão no chão", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	const pe = { x: 4, y: 64, z: 0 };
	const caidas = new Map<string, Pos>([["copa", { x: 7.5, y: 70, z: 0.5 }]]);
	const foi: Pos[] = [];
	const { ir } = ctx.corpo;
	Object.assign(ctx.corpo, {
		entidades: async (_: number, tipos: readonly string[] = []) => (tipos.includes("item") ? [...caidas].map(([uuid, p]) => ({ uuid, tipo: "item", especie: "misc", ...p, distancia: 5, item: { id: "spruce_sapling", quantidade: 1 } })) : []),
		ir: async (p: Pos, o: object) => {
			foi.push(p);
			for (const [u, c] of caidas) if (Math.hypot(c.x - p.x, c.z - p.z) < 1 && c.y < 66) { caidas.delete(u); m.dar([["spruce_sapling", 1]]); }
			return ir(p, o);
		},
	});
	anotarToco(ctx, "overworld", "spruce_log", [pe]);
	const [t] = tocos(ctx, { ...m.eu, dimensao: "overworld" }, 50);
	assert.equal(await replantar(ctx, t!, false), false);
	assert.ok(foi.every((p) => p.y < 67), JSON.stringify(foi));
	caidas.set("chao", { x: 5.5, y: 64, z: 1.5 });
	assert.equal(await replantar(ctx, t!, false), true, ctx.diario.join("\n"));
	assert.equal(m.estado(pe), "spruce_sapling");
	assert.ok(caidas.has("copa") && foi.every((p) => p.y < 67));
	ctx.memoria.fechar();
});

test("a muda que parou na linha da cerca: chega ao lado dela, sem tentar entrar no bloco da cerca", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	ctx.memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: 5, y: 63, z: -5 }, max: { x: 15, y: 70, z: 5 } }]);
	for (let z = -5; z <= 5; z++) m.mundo.set(`5,64,${z}`, "oak_fence");
	let caida: Pos | undefined = { x: 5.1, y: 64, z: 2.5 };
	const { ir } = ctx.corpo;
	Object.assign(ctx.corpo, {
		entidades: async (_: number, tipos: readonly string[] = []) => (caida && tipos.includes("item") ? [{ uuid: "a", tipo: "item", especie: "misc", ...caida, distancia: 5, item: { id: "oak_sapling", quantidade: 1 } }] : []),
		ir: async (p: Pos, o: object) => {
			const foi = await ir(p, o);
			if (caida && Math.hypot(caida.x - m.eu.x, caida.z - m.eu.z) < 1.3) { caida = undefined; m.dar([["oak_sapling", 1]]); }
			return foi;
		},
	});
	await apanhar(ctx, "oak_sapling", 12);
	assert.equal(m.itens.get("oak_sapling"), 1);
	assert.equal(m.estado({ x: 5, y: 64, z: 2 }), "oak_fence");
	ctx.memoria.fechar();
});

test("tocos no alto a que não se chega: depois do primeiro larga os do lado, planta os outros e diz aonde vai", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") }, { ir } = ctx.corpo;
	const altos = [0, 1, 2, 3].map((i) => ({ x: 40 + i * 3, y: 100, z: 0 })), longe = { x: 0, y: 64, z: 60 };
	for (const p of altos) m.mundo.set(chave({ ...p, y: 99 }), "dirt");
	for (const p of [...altos, longe]) anotarToco(ctx, "overworld", "oak_log", [p]);
	let caro = 0;
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
		ir: async (p: Pos, o?: object) => { if (p.y > 70) { if (p.y > 95) caro++; return false; } return ir(p, o); },
	});
	m.dar([["oak_sapling", 8]]);
	await replantarPendentes(ctx);
	assert.equal(m.estado(longe), "oak_sapling", ctx.diario.join("\n"));
	assert.equal(ctx.diario.filter((l) => l.startsWith("vou replantar em")).length, 2, ctx.diario.join("\n"));
	assert.ok(caro <= 20, `${caro} pedidos para o alto`);
	ctx.memoria.fechar();
});

test("cuidar do bosque também replanta os pés cortados fora dele", async () => {
	const { m, ctx, cuidar } = await fazerBosque();
	await cuidar(true);
	const memoria = new Memoria(":memory:");
	const { guardado, guardar } = ctx.memoria;
	Object.assign(ctx.memoria, { lembrar: memoria.lembrar.bind(memoria), buscar: memoria.buscar.bind(memoria), esgotar: memoria.esgotar.bind(memoria), guardado, guardar });
	const fora = { x: -9, y: 64, z: 0 };
	anotarToco(ctx, "overworld", "birch_log", [fora]);
	// Dez para as vagas do bosque e uma para o pé de fora.
	m.dar([["birch_sapling", 11]]);
	await cuidar(false);
	assert.equal(m.estado(fora), "birch_sapling", ctx.diario.join("\n"));
	memoria.fechar();
});

test("folhas baixas na passagem da porteira: tira as folhas e entra, sem mexer na cerca", async () => {
	const { m, campo, ctx, cuidar } = await fazerBosque();
	await cuidar(true);
	const c = cercaDe(campo);
	const cercas = [...m.mundo].filter(([, id]) => /_fence\b/.test(id)).length;
	for (const p of [c.porteira, c.dentro]) m.mundo.set(chave(mais(p, 0, 1, 0)), "birch_leaves");
	const [a] = pesDoBosque(campo) as [Pos];
	for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(a, 0, y, 0)), "birch_log[axis=y]");
	m.dar([["birch_sapling", 1]]);
	await cuidar(false);
	assert.equal(m.estado(a), "birch_sapling", ctx.diario.join("\n"));
	assert.equal([...m.mundo].filter(([, id]) => /_fence\b/.test(id)).length, cercas);
});

test("o que caiu dentro da cerca ele junta de dentro, e o que caiu fora, depois de sair", async () => {
	const { m, campo, ctx, cuidar } = await fazerBosque();
	await cuidar(true);
	const c = cercaDe(campo);
	const [a] = pesDoBosque(campo) as [Pos];
	for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(a, 0, y, 0)), "birch_log[axis=y]");
	m.dar([["birch_sapling", 1]]);
	const chao = new Map([["dentro", mais(c.dentro, 0.5, 0, 2.5)], ["fora", { ...c.fora, x: c.max.x + 2.5, z: c.fora.z + 0.5 }]]);
	const errados: string[] = [];
	const { ir } = ctx.corpo;
	Object.assign(ctx.corpo, {
		entidades: async (raio: number, tipos: readonly string[] = []) => (tipos.includes("item") && [...m.mundo.values()].every((id) => !id.startsWith("birch_log")) ? [...chao] : [])
			.map(([uuid, p]) => ({ uuid, tipo: "item", ...p, distancia: Math.hypot(p.x - m.eu.x, p.z - m.eu.z), item: { id: "birch_sapling", quantidade: 1 } })).filter((x) => x.distancia <= raio),
		ir: async (p: Pos, o: Parameters<typeof ir>[1]) => {
			const alvo = [...chao].find(([, q]) => q.x === p.x && q.z === p.z);
			if (!alvo) return ir(p, o);
			if (cercado(c, m.eu) === (alvo[0] === "dentro")) chao.delete(alvo[0]); else errados.push(alvo[0]);
			return true;
		},
	});
	await cuidar(false);
	assert.deepEqual([[...chao.keys()], errados], [[], []], ctx.diario.join("\n"));
});

test("bosque da vila, sem cerca e em morro: planta no chão de cada árvore, corta a que cresceu e replanta", async () => {
	const alto = (x: number, z: number) => 63 + Math.floor((x + z) / 7);
	const m = new MundoFalso({ x: -3.5, y: 64, z: 0.5 }, alto);
	const mata = projetoDaMata(5, 4, "oak", alto)!;
	assert.equal(mata.arvores, 20);
	const o = { id: 1, dono: "", nomeDoDono: "", nome: "bosque", pedido: { campo: "bosque" }, fase: "pronta", desenho: "estilo", perto: m.eu, dimensao: "overworld", projeto: mata.projeto, origem: { x: 0, y: mata.base, z: 0 }, alicerce: [], comecou: 0 } as unknown as Campo;
	const ctx = m.contexto();
	Object.assign(ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) });
	const pes = pesDoBosque(o);
	for (const p of pes) assert.equal(p.y, alto(p.x, p.z) + 1);
	const meios = { salvar: () => {}, avancar: async () => { m.dar([["oak_sapling", 6]]); return "andou" as const; } };
	assert.equal(await cuidarDoBosque(ctx, o, meios, true), "andou");
	assert.equal(await cuidarDoBosque(ctx, o, meios, true), "pronto", ctx.diario.join("\n"));
	assert.equal(pes.filter((p) => m.estado(p) === "oak_sapling").length, 6);
	const pe = pes.find((p) => m.estado(p) === "oak_sapling")!;
	for (let y = 0; y < 5; y++) m.mundo.set(chave(mais(pe, 0, y, 0)), "oak_log[axis=y]");
	m.dar([["birch_sapling", 1]]);
	await cuidarDoBosque(ctx, o, meios);
	assert.equal(m.itens.get("oak_log"), 5, ctx.diario.join("\n"));
	assert.equal(m.estado(pe).endsWith("_sapling") || pes.filter((p) => m.estado(p).endsWith("_sapling")).length === 6, true);
});

test("replantio sem muda: diz quantos pés ficaram e segue, em vez de calar", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = { ...m.contexto(), memoria: new Memoria(":memory:") };
	Object.assign(ctx.corpo, { varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }), entidades: async () => [] });
	for (const x of [4, 8, 12]) anotarToco(ctx, "overworld", "oak_log", [{ x, y: 64, z: 0 }]);
	await replantarPendentes(ctx);
	assert.deepEqual(ctx.diario, ["3 árvores cortadas esperam muda: vou replantar", "não tenho muda nem folha por perto de onde tirá-la: as 3 árvores ficam anotadas"]);
	m.dar([["oak_sapling", 1]]);
	await replantarPendentes(ctx);
	assert.equal(ctx.diario.at(-1), "replantei 1 de 3; para 2 faltou muda, e ficam anotadas", ctx.diario.join("\n"));
	assert.equal(tocos(ctx, { ...m.eu, dimensao: "overworld" }, 100).length, 2);
	ctx.memoria.fechar();
});
