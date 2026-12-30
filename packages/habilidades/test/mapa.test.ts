import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Bloco, Entidade, Pos, Varredura } from "@golem/corpo";
import { Memoria, type PedacoNovo, Quadro } from "@golem/memoria";
import type { Contexto } from "../src/contexto.ts";
import { ondeHa, novaExpedicao, viajar } from "../src/expedicao.ts";
import { explorar } from "../src/explorar.ts";
import { alvosDe, anotarNoMapa, ondeProcurar, resumoDoMapa, terrenoAte } from "../src/mapa.ts";
import { marcarBando } from "../src/saqueadores.ts";

/** Dois Golems num quadro só; cada um chega na hora aonde manda. */
function equipe(t: { after(f: () => void): void }, em: Pos = { x: 0.5, y: 64, z: 0.5 }) {
	const pasta = mkdtempSync(join(tmpdir(), "onde-"));
	const golem = (nome: string) => {
		const quadro = new Quadro(join(pasta, "quadro.db"), nome), memoria = new Memoria(":memory:"), ditos: string[] = [], passou: Pos[] = [];
		const e = { ...em, dimensao: "overworld", noChao: true, vida: 20, naAgua: false };
		const ctx = {
			memoria, registrar: (x: string) => ditos.push(x), respirar: async () => false, comandos: {}, evitar: new Map(), equipe: { nome, mapa: quadro.mapa, terras: [], pegar: (k: string) => quadro.pegar(k), soltar: (k: string) => quadro.soltar(k), soltarTodas: (k: string) => quadro.soltarTodas(k), alheias: () => quadro.alheias() },
			corpo: {
				estado: async () => ({ ...e }), ir: async (p: Pos, o: { alcance?: number }) => { if ((o.alcance ?? 0) >= 0) { e.x = p.x; e.z = p.z; passou.push({ ...p }); } return true; },
				navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }), parar: async () => {}, blocos: async (ps: Pos[]) => ps.map((p) => ({ ...p, id: "air", ar: true, altura: 0, carregado: true })),
				varrer: async () => ({ dimensao: "overworld", raio: 6, pedacos: [{ cx: Math.floor(e.x / 16), cz: Math.floor(e.z / 16), y: 64, contagem: {} }], pontos: [], achados: [] }), entidades: async () => [], teclas: async () => {}, inventario: async () => [],
			},
		} as unknown as Contexto;
		t.after(() => { quadro.fechar(); memoria.fechar(); });
		return { ctx, quadro, memoria, ditos, passou, e };
	};
	const r = { ana: golem("Ana"), beto: golem("Beto") };
	t.after(() => rmSync(pasta, { recursive: true, force: true }));
	return r;
}
/** Um quadrado de terreno igual, em pedaços. */
const terreno = (x0: number, z0: number, x1: number, z1: number, p: Omit<PedacoNovo, "cx" | "cz">): PedacoNovo[] => {
	const r: PedacoNovo[] = [];
	for (let cx = Math.floor(x0 / 16); cx < x1 / 16; cx++) for (let cz = Math.floor(z0 / 16); cz < z1 / 16; cz++) r.push({ cx, cz, y: 64, ...p });
	return r;
};
const aqui = (x = 0, z = 0) => ({ x, y: 64, z, dimensao: "overworld" });

test("a lã: um abateu ovelhas a leste e sobraram; o outro vai para lá, e o diário diz por quê", async (t) => {
	const { ana, beto } = equipe(t);
	ana.quadro.mapa.anotarBichos("overworld", { x: 230, z: 30 }, 96, [{ especie: "sheep", x: 230, y: 64, z: 30, n: 7 }]);
	for (let i = 0; i < 3; i++) ana.quadro.mapa.abateu("overworld", "sheep", { x: 230, y: 64, z: 30 });
	// O pasto passa da borda entre duas regiões: continua sendo um rebanho só.
	ana.quadro.mapa.anotarBichos("overworld", { x: 230, z: 0 }, 96, [{ especie: "sheep", x: 230, y: 64, z: 30, n: 4 }, { especie: "sheep", x: 232, y: 64, z: -3, n: 1 }]);
	for (let i = 0; i < 2; i++) ana.quadro.mapa.abateu("overworld", "sheep", { x: 230, y: 64, z: 30 });
	assert.equal(ondeProcurar(beto.ctx, "sheep", aqui()).filter((d) => d.chave === "sheep").length, 1);
	await explorar(beto.ctx, [], "sheep");
	const fim = beto.passou.at(-1)!;
	assert.ok(Math.hypot(fim.x - 230, fim.z - 30) < 20, JSON.stringify(beto.passou));
	assert.match(beto.ditos[0]!, /^procurando sheep em \(230 64 30\), a 23\d blocos: Ana abateu 5 aqui agora há pouco, e ficaram 3$/);
});

test("a areia: vista por um a norte, o outro vai a ela e não à praia mais longe", async (t) => {
	const { ana, beto } = equipe(t);
	ana.quadro.mapa.anotar("overworld", [...terreno(-32, -200, 0, -184, { bioma: "plains", topo: "sand", chao: { sand: 60 } }), ...terreno(320, 0, 352, 32, { bioma: "beach", topo: "sand", chao: { sand: 100 } })]);
	const [d] = ondeProcurar(beto.ctx, "sand", aqui());
	assert.deepEqual([d!.como, d!.chave, d!.z < -180], ["visto", "sand", true]);
	assert.match(d!.motivo, /^Ana viu sand aqui/);
	await explorar(beto.ctx, ["beach", "desert"], "sand");
	assert.ok(beto.passou.at(-1)!.z < -160, JSON.stringify(beto.passou));
	assert.deepEqual(ondeHa(beto.ctx, aqui()).filter((o) => o.item === "sand").map((o) => o.longe < 220), [true], "e o chefe fica sabendo");
});

test("onde alguém olhou há pouco e não havia, ninguém volta; o rebanho que acabou volta a valer depois", async (t) => {
	const { ana, beto } = equipe(t);
	const real = Date.now;
	ana.quadro.mapa.abateu("overworld", "sheep", { x: 200, y: 64, z: 0 });
	ana.quadro.mapa.anotarBichos("overworld", { x: 210, z: 20 }, 96, []);
	// A leste tudo já foi olhado, de perto.
	ana.quadro.mapa.anotar("overworld", terreno(0, -400, 400, 400, { bioma: "plains", chao: {} }), () => true);
	const antes = ondeProcurar(beto.ctx, "sheep", aqui(), { teto: 360, limite: 50 });
	assert.ok(antes.length > 0 && antes.every((d) => d.x < 60) && antes[0]!.x < 10, JSON.stringify(antes.map((d) => [d.x, d.z])));
	t.mock.method(Date, "now", () => real() + 3 * 3_600_000);
	const depois = ondeProcurar(beto.ctx, "sheep", aqui(), { teto: 360, limite: 50 });
	assert.ok(depois.some((d) => d.como === "abate" && d.x === 200 && /Ana.* 1 aqui há 3 h|Ana.*há 180/.test(d.motivo)), JSON.stringify(depois.slice(0, 3)));
});

test("pasto que alguém viu de longe vale mais que terreno desconhecido à mesma distância, e o mar não vale nada", (t) => {
	const { ana, beto } = equipe(t);
	ana.quadro.mapa.anotar("overworld", [...terreno(-300, -300, 0, 300, { bioma: "ocean", topo: "water", chao: { water: 100 } }), ...terreno(80, -60, 240, 100, { bioma: "plains", topo: "grass_block", chao: {} })]);
	const ds = ondeProcurar(beto.ctx, "white_wool", aqui(), { teto: 300, limite: 20 });
	assert.deepEqual([ds[0]!.como, ds[0]!.chave], ["fronteira", "plains"]);
	assert.ok(ds[0]!.x > 60 && ds.every((d) => d.x > -40), JSON.stringify(ds.map((d) => [d.x, d.z])));
});

test("a areia que alguém viu além do teto das voltas vale mais que dar voltas à toa; a mais de seiscentos blocos, não", async (t) => {
	for (const [z, vai] of [[-450, true], [-900, false]] as const) {
		const { ana, beto } = equipe(t);
		ana.quadro.mapa.anotar("overworld", terreno(-16, z, 32, z + 48, { bioma: "beach", topo: "sand", chao: { sand: 90 } }));
		await explorar(beto.ctx, [], "sand");
		assert.equal(/Ana viu sand aqui/.test(beto.ditos[0]!), vai, beto.ditos[0]);
	}
});

test("distância manda: nunca passa por 500 blocos com outra à mão a 100, em outra direção", (t) => {
	const { ana, beto } = equipe(t);
	for (const [x, n] of [[-100, 2], [500, 12]] as const) ana.quadro.mapa.anotarBichos("overworld", { x, z: 0 }, 96, [{ especie: "sheep", x, y: 64, z: 0, n }]);
	assert.equal(ondeProcurar(beto.ctx, "sheep", aqui())[0]!.x, -100);
	// Como na prova no jogo: do lado contrário, com um campo por olhar logo ali, o rebanho sabido a 330 blocos ganha.
	ana.quadro.mapa.anotar("overworld", terreno(4870, -160, 5080, 160, { bioma: "savanna", chao: {} }));
	ana.quadro.mapa.anotarBichos("overworld", { x: 5330, z: 0 }, 96, [{ especie: "sheep", x: 5330, y: 64, z: 0, n: 5 }]);
	assert.equal(ondeProcurar(beto.ctx, "sheep", aqui(5000), { casa: aqui(5100), teto: 360 })[0]!.x, 5330);
	ana.quadro.mapa.anotarBichos("overworld", { x: 10_330, z: 0 }, 96, [{ especie: "sheep", x: 10_330, y: 64, z: 0, n: 5 }]);
	// O palpite logo ali tem nota maior, mas se falhar ele volta tudo: contando a volta, anda-se menos indo direto.
	const opcoes = ondeProcurar({ ...beto.ctx, atlas: { biomaEm: () => undefined, procurar: () => [{ x: 9920, z: 0, chave: "plains", certeza: 1 }] } } as unknown as Contexto, "sheep", aqui(10_000), { teto: 360, limite: 30, aceitar: (d) => d.como === "visto" || d.como === "atlas" });
	assert.deepEqual(opcoes.map((d) => d.x), [10_330, 9920]);
	assert.ok(opcoes[1]!.nota > opcoes[0]!.nota);
});

test("o rebanho pequeno que um colega já foi buscar fica para ele, e lugar com bando não entra", (t) => {
	const { ana, beto } = equipe(t);
	ana.quadro.mapa.anotarBichos("overworld", { x: 200, z: 0 }, 96, [{ especie: "sheep", x: 200, y: 64, z: 0, n: 3 }]);
	const vai = () => ondeProcurar(beto.ctx, "sheep", aqui(), { limite: 30 }).some((d) => Math.hypot(d.x - 200, d.z) < 40);
	assert.equal(vai(), true);
	ana.quadro.pegar(`busca:overworld:sheep:200:0:${Date.now()}`);
	assert.equal(vai(), false);
	ana.quadro.soltarTodas("busca:");
	marcarBando(beto.ctx, { ...aqui(200) });
	assert.equal(vai(), false);
});

test("a seed entra como palpite: ganha do terreno desconhecido, perde do que se viu, e cai onde já se olhou", (t) => {
	const { ana, beto } = equipe(t);
	const atlas = { procurar: () => [{ x: 0, z: 150, chave: "beach", certeza: 0.9 }], biomaEm: (x: number) => (x < -100 ? "desert" : "plains") };
	assert.equal(ondeProcurar(beto.ctx, "sand", aqui())[0]!.como, "novo", "sem seed também funciona");
	const ctx = { ...beto.ctx, atlas } as unknown as Contexto, melhor = () => ondeProcurar(ctx, "sand", aqui(), { limite: 9 });
	assert.deepEqual([melhor()[0]!.como, melhor()[0]!.z], ["atlas", 150]);
	assert.ok(melhor().some((d) => d.como === "fronteira" && d.chave === "desert" && d.x < -60));
	ana.quadro.mapa.anotar("overworld", terreno(140, 0, 156, 16, { bioma: "river", topo: "sand", chao: { sand: 80 } }));
	assert.equal(melhor()[0]!.como, "visto");
	ana.quadro.mapa.anotar("overworld", terreno(-40, 110, 40, 190, { bioma: "plains", chao: {} }));
	assert.ok(melhor().every((d) => d.como !== "atlas"));
	// O campo ao lado a seed garante; a ovelha, não. O rebanho que alguém viu vale a caminhada.
	ana.quadro.mapa.anotarBichos("overworld", { x: 300, z: 0 }, 96, [{ especie: "sheep", x: 300, y: 64, z: 0, n: 5 }]);
	assert.equal(ondeProcurar({ ...ctx, atlas: { ...atlas, procurar: () => [{ x: 0, z: 70, chave: "plains", certeza: 0.6 }] } } as unknown as Contexto, "sheep", aqui())[0]!.x, 300);
});

test("viagem: vai à areia que um colega viu longe, e não a terreno novo", async (t) => {
	const { ana, beto } = equipe(t);
	ana.quadro.mapa.anotar("overworld", terreno(-900, 100, -880, 120, { bioma: "desert", topo: "sand", chao: { sand: 100 } }));
	assert.equal(await viajar(beto.ctx, "sand", novaExpedicao(), () => {}), "chegou");
	assert.match(beto.ditos[0]!, /^viagem atrás de sand: vou a sand, em \(-8\d\d 64 \d+\), a \d+ blocos: Ana viu sand/);
});

test("ao passar, ele mede o chão por amostras uma vez por pedaço, e anota os bichos soltos", async (t) => {
	const { ana, beto } = equipe(t);
	let lidos = 0;
	const v: Varredura = { dimensao: "overworld", raio: 1, pontos: [], achados: [], pedacos: [
		{ cx: 0, cz: 0, y: 65, bioma: "beach", contagem: { oak_log: 9, iron_ore: 4 } }, { cx: 1, cz: 0, bioma: "river", contagem: {} }, { cx: 0, cz: 1, y: 65, bioma: "snowy_plains", contagem: {} }] };
	const chao = (p: Pos): string => {
		if (p.x >= 16) return p.y <= 62 ? "water" : "air";
		if (p.z >= 16) return p.y === 65 ? "snow" : p.y < 65 ? "grass_block" : "air";
		return p.y >= 65 ? "air" : p.x < 8 ? "sand" : "grass_block";
	};
	const corpo = { ...beto.ctx.corpo, blocos: async (ps: Pos[]) => { lidos += ps.length; return ps.map((p) => { const id = chao(p); return { ...p, id, ar: id === "air", altura: /air|snow|water/.test(id) ? 0 : 1, carregado: true } as Bloco; }); }, varrer: async () => ({ ...v, achados: [] }) };
	const ctx = { ...beto.ctx, corpo } as unknown as Contexto;
	const bicho = (tipo: string, especie: string, x: number) => ({ uuid: `${tipo}${x}`, tipo, especie, x, y: 65, z: 4, distancia: x }) as Entidade;
	await anotarNoMapa(ctx, v, [bicho("cow", "passive", 5), bicho("cow", "passive", 9), bicho("zombie", "hostile", 5)]);
	const [praia, rio, neve] = [[8, 8], [24, 8], [8, 24]].map(([x, z]) => ana.quadro.mapa.pedaco("overworld", { x: x!, z: z! })!);
	assert.deepEqual([praia!.topo, praia!.tem], ["grass_block", { sand: 40, oak_log: 9 }]);
	assert.deepEqual([rio!.topo, rio!.tem, rio!.y], ["water", { water: 100 }, undefined]);
	assert.deepEqual(neve!.tem, { snow: 100 });
	assert.deepEqual(ana.quadro.mapa.bichos("overworld").map((b) => [b.especie, b.restam]), [["cow", 2]]);
	const antes = lidos;
	await anotarNoMapa(ctx, v, []);
	assert.equal(lidos, antes, "parado no mesmo lugar, não pergunta de novo");
});

test("logo depois do /tp, com o terreno por chegar, ele não apaga rebanho e mede o chão quando ele chega", async (t) => {
	const { ana, beto } = equipe(t);
	ana.quadro.mapa.anotarBichos("overworld", { x: 32, z: 32 }, 96, [{ especie: "sheep", x: 32, y: 64, z: 32, n: 5 }]);
	const quadrado = (r: number) => Array.from({ length: (2 * r + 1) ** 2 }, (_, i) => ({ cx: (i % (2 * r + 1)) - r, cz: Math.floor(i / (2 * r + 1)) - r, y: 65, bioma: "plains", contagem: {} }));
	const v = (r: number): Varredura => ({ dimensao: "overworld", raio: 5, pontos: [], achados: [], pedacos: quadrado(r) });
	assert.deepEqual([terrenoAte(v(5), aqui()), terrenoAte(v(0), aqui()), terrenoAte({ ...v(0), pedacos: [] }, aqui())], [80, 0, 0]);
	let carregado = false;
	const corpo = { ...beto.ctx.corpo, blocos: async (ps: Pos[]) => ps.map((p) => ({ ...p, id: p.y >= 65 ? "air" : "sand", ar: p.y >= 65, altura: p.y >= 65 ? 0 : 1, carregado }) as Bloco), varrer: async () => ({ ...v(0), achados: [] }) };
	const ctx = { ...beto.ctx, corpo } as unknown as Contexto, restam = () => ana.quadro.mapa.bichos("overworld", ["sheep"])[0]!.restam;
	await anotarNoMapa(ctx, v(0), []);
	assert.equal(restam(), 5, "o que não chegou não prova que acabou");
	carregado = true;
	await anotarNoMapa(ctx, v(5), []);
	assert.equal(restam(), 0);
	assert.equal(ana.quadro.mapa.pedaco("overworld", { x: 8, z: 8 })!.topo, "sand");
});

test("o resumo para a IA diz, em poucas linhas, o que há, a que distância e para que lado", (t) => {
	const { ana, beto } = equipe(t);
	assert.deepEqual(resumoDoMapa(beto.ctx, aqui()), []);
	ana.quadro.mapa.anotar("overworld", [...terreno(-64, -64, 64, 64, { bioma: "plains", chao: {}, troncos: { oak_log: 0 } }), ...terreno(0, -160, 16, -144, { bioma: "beach", chao: { sand: 90 } })]);
	ana.quadro.mapa.anotarBichos("overworld", { x: 100, z: 5 }, 96, [{ especie: "sheep", x: 100, y: 64, z: 5, n: 4 }]);
	const r = resumoDoMapa(beto.ctx, aqui());
	assert.match(r.join("\n"), /sand a 152 ao norte \(8, -152\)/);
	assert.match(r.join("\n"), /bichos soltos: sheep a 100 ao leste \(100, 5\): 4 agora há pouco/);
	assert.ok(r.length <= 4 && r.join("\n").length < 700, r.join("\n"));
});

test("cada pedido vira bicho ou bloco", () => {
	assert.deepEqual(alvosDe("white_wool"), { bichos: ["sheep"], blocos: [] });
	assert.deepEqual(alvosDe("sheep"), { bichos: ["sheep"], blocos: [] });
	assert.deepEqual(alvosDe("sand"), { bichos: [], blocos: ["sand"] });
	assert.deepEqual(alvosDe("clay_ball"), { bichos: [], blocos: ["clay"] });
	assert.ok(alvosDe("comida").bichos.includes("cow"));
});
