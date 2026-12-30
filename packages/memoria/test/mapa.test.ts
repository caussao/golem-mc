import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { LeitorDoMapa, Memoria, Quadro } from "../src/memoria.ts";

const MIN = 60_000;
function comDois(fazer: (m: { ana: Quadro; beto: Quadro; arquivo: string; relogio: { agora: number } }) => void): void {
	const pasta = mkdtempSync(join(tmpdir(), "mapa-")), arquivo = join(pasta, "quadro.db"), relogio = { agora: 1_800_000_000_000 };
	const [ana, beto] = ["Ana", "Beto"].map((n) => new Quadro(arquivo, n, () => relogio.agora)) as [Quadro, Quadro];
	try {
		fazer({ ana, beto, arquivo, relogio });
	} finally {
		ana.fechar();
		beto.fechar();
		rmSync(pasta, { recursive: true, force: true });
	}
}

test("o que um viu no chão o outro lê na hora, e quem não mediu não apaga o que já se sabia", () => comDois(({ ana, beto, relogio }) => {
	ana.mapa.anotar("overworld", [{ cx: -3, cz: 7, y: 64, topo: "sand", bioma: "beach", chao: { sand: 80, water: 20 }, troncos: { oak_log: 12 } }]);
	const area = { x0: -48, z0: 112, x1: -33, z1: 127 };
	assert.deepEqual(beto.mapa.pedacos("overworld", area), [{ cx: -3, cz: 7, y: 64, topo: "sand", bioma: "beach", tem: { sand: 80, water: 20, oak_log: 12 }, visto: relogio.agora, de: "Ana", bichos: 0 }]);
	assert.deepEqual(beto.mapa.pedacos("the_nether", area), []);
	relogio.agora += 5 * MIN;
	// Passou de longe: só a altura e o bioma. Os troncos ele contou, e são menos.
	beto.mapa.anotar("overworld", [{ cx: -3, cz: 7, y: 64, bioma: "beach", troncos: { oak_log: 4 } }]);
	const p = ana.mapa.pedaco("overworld", { x: -40, z: 115 })!;
	assert.deepEqual([p.tem, p.topo, p.de, p.visto], [{ sand: 80, water: 20, oak_log: 4 }, "sand", "Beto", relogio.agora]);
	assert.deepEqual(beto.mapa.comIsto("overworld", ["sand"]).map((x) => x.cx), [-3]);
	assert.deepEqual(beto.mapa.comIsto("overworld", ["red_sand"]), []);
}));

test("bicho: fica lembrado depois que some, com quantos se abateram ali e quando alguém olhou e não havia", () => comDois(({ ana, beto, relogio }) => {
	const ovelhas = (n: number) => [{ especie: "sheep", x: 130, y: 70, z: 20, n }];
	ana.mapa.anotarBichos("overworld", { x: 160, z: 32 }, 96, ovelhas(4));
	ana.mapa.abateu("overworld", "sheep", { x: 131, y: 70, z: 22 });
	ana.mapa.abateu("overworld", "sheep", { x: 133, y: 70, z: 22 });
	const la = () => beto.mapa.bichos("overworld", ["sheep"])[0]!;
	assert.deepEqual([la().restam, la().abatidos, la().maior, la().de], [2, 2, 4, "Ana"]);
	// Duas horas depois ninguém passou por lá: continua valendo.
	relogio.agora += 120 * MIN;
	assert.equal(la().restam, 2);
	// De longe ele só vê um canto da região: não ver não quer dizer que acabou.
	beto.mapa.anotarBichos("overworld", { x: 60, z: 32 }, 96, []);
	assert.equal(la().restam, 2);
	beto.mapa.anotarBichos("overworld", { x: 160, z: 32 }, 96, []);
	assert.deepEqual([la().restam, la().abatidos, la().vazio], [0, 2, relogio.agora]);
	relogio.agora += 30 * MIN;
	ana.mapa.anotarBichos("overworld", { x: 160, z: 32 }, 96, ovelhas(1));
	assert.deepEqual([la().restam, la().abatidos, la().vezes], [1, 2, 2]);
	assert.deepEqual(beto.mapa.bichos("overworld", ["cow"]), []);
}));

test("a tela lê tudo uma vez e, depois, só o que mudou: pedaços, pontos e onde está cada Golem", () => comDois(({ ana, arquivo, relogio }) => {
	const m = new Memoria(":memory:", () => relogio.agora), l = new LeitorDoMapa(arquivo, () => relogio.agora);
	try { lerAosPoucos(); } finally { l.fechar(); m.fechar(); }
	function lerAosPoucos() {
	ana.estou({ dimensao: "overworld", x: 5, y: 64, z: 5 });
	ana.mapa.anotar("overworld", Array.from({ length: 30 }, (_, cx) => ({ cx, cz: 0, y: 64, bioma: "plains", chao: {} })));
	ana.mapa.anotar("the_nether", [{ cx: 0, cz: 0, bioma: "nether_wastes" }]);
	ana.mapa.abateu("overworld", "sheep", { x: 100, y: 64, z: 3 });
	m.lembrar({ tipo: "estacao", chave: "bed", dimensao: "overworld", x: 8, y: 64, z: 8 });
	m.lembrar({ tipo: "bioma", chave: "plains", dimensao: "overworld", x: 8, y: 64, z: 8 });
	ana.trocar(m, new Set());
	const a = l.ler({ dimensao: "overworld" });
	assert.equal(a.pedacos.length, 30);
	assert.deepEqual(a.pedacos[0], { cx: 0, cz: 0, y: 64, bioma: "plains", tem: {}, visto: relogio.agora, de: "Ana" });
	assert.deepEqual(a.pontos.map((p) => [p.tipo, p.chave, p.n, p.abatidos, p.acabou]), [["cama", "bed", 1, undefined, undefined], ["bicho", "sheep", 0, 1, true]]);
	assert.deepEqual(a.golems, [{ nome: "Ana", x: 5, y: 64, z: 5, quando: relogio.agora, agora: true }]);
	const b = l.ler({ dimensao: "overworld", desde: a.seq });
	assert.deepEqual([b.pedacos, b.pontos, b.mais, b.seq], [[], [], false, a.seq]);
	ana.mapa.anotar("overworld", [{ cx: 3, cz: 0, y: 64, bioma: "plains", chao: { sand: 40 } }]);
	assert.deepEqual(l.ler({ dimensao: "overworld", desde: a.seq }).pedacos.map((p) => [p.cx, p.tem]), [[3, { sand: 40 }]]);
	// Aos poucos, sem perder nem repetir.
	const vistos: number[] = [];
	for (let r = l.ler({ dimensao: "overworld", limite: 7 }); ; r = l.ler({ dimensao: "overworld", limite: 7, desde: r.seq })) {
		vistos.push(...r.pedacos.map((p) => p.cx));
		if (!r.mais) break;
	}
	assert.deepEqual(vistos.sort((x, y) => x - y), Array.from({ length: 30 }, (_, i) => i));
	assert.deepEqual(l.ler({ dimensao: "overworld", area: { x0: 0, z0: 0, x1: 30, z1: 30 } }).pedacos.map((p) => p.cx).sort(), [0, 1]);
	}
}));

test("50 mil pedaços: até 100 bytes por pedaço, e olhar em volta não trava ninguém", () => comDois(({ ana, beto }) => {
	for (let i = 0; i < 50; i++) ana.mapa.anotar("overworld", Array.from({ length: 1000 }, (_, k) => ({ cx: k % 250, cz: i * 4 + Math.floor(k / 250), y: 64 + (k % 9), topo: "grass_block", bioma: "forest", chao: { water: 20 }, troncos: { oak_log: 30, birch_log: 9 } })));
	assert.equal(beto.mapa.contar(), 50_000);
	const t = performance.now();
	const perto = beto.mapa.pedacos("overworld", { x0: 1000, z0: 1000, x1: 1720, z1: 1720 });
	assert.ok(perto.length > 2000 && performance.now() - t < 100, `${performance.now() - t} ms`);
}));

test("uma linha estragada não derruba nem a tela nem a troca entre os Golems: as outras chegam", () => comDois(({ ana, beto, arquivo, relogio }) => {
	const m = new Memoria(":memory:", () => relogio.agora), n = new Memoria(":memory:", () => relogio.agora);
	m.lembrar({ tipo: "estacao", chave: "bed", dimensao: "overworld", x: 8, y: 64, z: 8 });
	m.lembrar({ tipo: "estacao", chave: "furnace", dimensao: "overworld", x: 40, y: 64, z: 8 });
	ana.trocar(m, new Set());
	const db = new DatabaseSync(arquivo);
	assert.equal(db.prepare("UPDATE lugar SET corpo = '{\"x\":508.1603209948078.255}' WHERE chave = 'bed'").run().changes, 1);
	db.close();
	const l = new LeitorDoMapa(arquivo, () => relogio.agora);
	try {
		assert.deepEqual(l.ler({ dimensao: "overworld" }).pontos.map((p) => p.chave), ["furnace"]);
		beto.trocar(n, new Set());
		assert.deepEqual(["bed", "furnace"].map((c) => n.todos("estacao").filter((x) => x.chave === c).length), [0, 1]);
	} finally {
		l.fechar();
		m.fechar();
		n.fechar();
	}
}));
