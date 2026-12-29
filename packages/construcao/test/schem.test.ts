import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import type { BlocoDoProjeto, Projeto } from "../src/contrato.ts";
import { lerSchem } from "../src/schem.ts";

// ---------------------------------------------------------------- escritor de NBT

type Valor = { tipo: number; bytes: Buffer };
const inteiro = (n: number): Valor => { const b = Buffer.alloc(4); b.writeInt32BE(n); return { tipo: 3, bytes: b }; };
const curto = (n: number): Valor => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return { tipo: 2, bytes: b }; };
const cadeia = (s: string): Valor => { const t = Buffer.from(s); return { tipo: 8, bytes: Buffer.concat([curto(t.length).bytes, t]) }; };
const bytes = (b: Uint8Array): Valor => ({ tipo: 7, bytes: Buffer.concat([inteiro(b.length).bytes, b]) });
const lista = (tipo: number, itens: Valor[], quantos = itens.length): Valor =>
	({ tipo: 9, bytes: Buffer.concat([Buffer.from([tipo]), inteiro(quantos).bytes, ...itens.map((i) => i.bytes)]) });
const composto = (campos: Record<string, Valor>): Valor => ({
	tipo: 10,
	bytes: Buffer.concat([...Object.entries(campos).flatMap(([n, v]) => [Buffer.from([v.tipo]), cadeia(n).bytes, v.bytes]), Buffer.from([0])]),
});
const arquivo = (raiz: Valor, nome = "") => gzipSync(Buffer.concat([Buffer.from([raiz.tipo]), cadeia(nome).bytes, raiz.bytes]));

function varint(n: number): number[] {
	const sai: number[] = [];
	for (; n > 127; n >>>= 7) sai.push((n & 127) | 128);
	return [...sai, n];
}

type Celulas = Record<string, string>;
/** Campos do formato a partir de `x,y,z` → estado; `deslocar` empurra os números da paleta para o varint passar de um byte. */
function campos(versao: number, [x, y, z]: [number, number, number], celulas: Celulas, deslocar = 0): Record<string, Valor> {
	const paleta = new Map([["minecraft:air", 0]]);
	const dados: number[] = [];
	for (let j = 0; j < y; j++) for (let k = 0; k < z; k++) for (let i = 0; i < x; i++) {
		const e = celulas[`${i},${j},${k}`] ?? "minecraft:air";
		if (!paleta.has(e)) paleta.set(e, paleta.size + deslocar);
		dados.push(...varint(paleta.get(e)!));
	}
	const Palette = composto(Object.fromEntries([...paleta].map(([n, i]) => [n, inteiro(i)])));
	const Data = bytes(Uint8Array.from(dados));
	const bau = composto({ Id: cadeia("minecraft:chest"), Pos: { tipo: 11, bytes: Buffer.concat([inteiro(3).bytes, Buffer.alloc(12)]) }, Itens: lista(10, [composto({ n: inteiro(1) }), composto({})]) });
	const comum = { Version: inteiro(versao), DataVersion: inteiro(4000), Metadata: composto({ Autor: cadeia("ninguém") }), Width: curto(x), Height: curto(y), Length: curto(z), Entities: lista(10, [bau]) };
	return versao === 3
		? { ...comum, Blocks: composto({ Palette, Data, BlockEntities: lista(10, [bau, bau]) }) }
		: { ...comum, PaletteMax: inteiro(paleta.size), Palette, BlockData: Data, BlockEntities: lista(10, [bau]) };
}
const v2 = (t: [number, number, number], c: Celulas, deslocar?: number) => arquivo(composto(campos(2, t, c, deslocar)), "Schematic");
const v3 = (t: [number, number, number], c: Celulas, deslocar?: number) => arquivo(composto({ Schematic: composto(campos(3, t, c, deslocar)) }));

/** Casinha 5x5 de pedra, com piso, teto e a porta no meio do lado pedido, deslocada dentro do arquivo. */
function casinha(lado: "north" | "east" | "south" | "west", d = 0): Celulas {
	const c: Celulas = {};
	for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) for (let z = 0; z < 5; z++) {
		const borda = x === 0 || z === 0 || x === 4 || z === 4;
		if (borda || y === 0 || y === 4) c[`${x + d},${y + d},${z + d}`] = "minecraft:stone";
	}
	const [x, z, facing] = { north: [2, 0, "south"], east: [4, 2, "west"], south: [2, 4, "north"], west: [0, 2, "east"] }[lado] as [number, number, string];
	for (const [y, half] of [[1, "lower"], [2, "upper"]] as const) {
		c[`${x + d},${y + d},${z + d}`] = `minecraft:oak_door[facing=${facing},half=${half},hinge=left,open=true,powered=false]`;
	}
	return c;
}
const em = (p: Projeto, x: number, y: number, z: number) => p.blocos.find((b: BlocoDoProjeto) => b.x === x && b.y === y && b.z === z)?.estado;
const chaves = (l: { x: number; y: number; z: number }[]) => l.map((c) => `${c.x},${c.y},${c.z}`).sort();

// ---------------------------------------------------------------- testes

test("lê as versões 2 e 3 e descarta o vazio em volta", () => {
	for (const ler of [v2, v3]) for (const deslocar of [0, 300]) {
		const p = lerSchem(ler([9, 9, 9], casinha("north", 2), deslocar), "casa");
		assert.deepEqual(p.tamanho, { x: 5, y: 5, z: 5 });
		assert.equal(p.nome, "casa");
		assert.equal(p.blocos.length, 125 - 27);
		assert.equal(em(p, 0, 0, 0), "stone");
		assert.equal(em(p, 2, 1, 0), "oak_door[facing=south,half=lower,hinge=left]");
	}
});

test("a frente fica no norte, esteja a porta onde estiver", () => {
	for (const lado of ["north", "east", "south", "west"] as const) {
		const p = lerSchem(v3([5, 5, 5], casinha(lado)), "casa");
		assert.deepEqual(p.entrada, { x: 2, y: 1, z: -1, rumo: "south" }, lado);
		assert.equal(em(p, 2, 1, 0), "oak_door[facing=south,half=lower,hinge=left]", lado);
	}
});

test("vazios são o interior e o vão da porta", () => {
	const p = lerSchem(v2([5, 5, 5], casinha("west")), "casa");
	const dentro: string[] = [];
	for (let x = 1; x < 4; x++) for (let y = 1; y < 4; y++) for (let z = 1; z < 4; z++) dentro.push(`${x},${y},${z}`);
	assert.deepEqual(chaves(p.vazios), [...dentro, "2,1,-1", "2,2,-1"].sort());
	// Um buraco no teto liga o interior ao lado de fora, e só sobra o vão da porta.
	const furada = casinha("north");
	delete furada["2,4,2"];
	assert.deepEqual(chaves(lerSchem(v2([5, 5, 5], furada), "casa").vazios), ["2,1,-1", "2,1,1", "2,2,-1", "2,2,1"]);
});

test("entre várias portas, a mais baixa que dá para fora", () => {
	const c = casinha("east");
	c["2,1,2"] = "minecraft:birch_door[facing=north,half=lower]";
	c["2,2,2"] = "minecraft:birch_door[facing=north,half=upper]";
	c["2,3,0"] = "minecraft:iron_door[facing=south,half=lower]";
	assert.match(em(lerSchem(v2([5, 5, 5], c), "casa"), 2, 1, 0)!, /^oak_door/);
});

test("porta alta: a entrada fica antes dos degraus", () => {
	const c: Celulas = {};
	for (let x = 0; x < 3; x++) for (let z = 2; z < 5; z++) { c[`${x},0,${z}`] = "minecraft:stone"; c[`${x},1,${z}`] = "minecraft:stone"; }
	c["1,2,2"] = "minecraft:oak_door[facing=south,half=lower]";
	c["1,3,2"] = "minecraft:oak_door[facing=south,half=upper]";
	c["1,1,1"] = "minecraft:stone_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]";
	assert.deepEqual(lerSchem(v2([3, 4, 5], c), "casa").entrada, { x: 1, y: 1, z: -1, rumo: "south" });
});

test("arquivo sem piso: a porta fica em cima do gramado", () => {
	const c = Object.fromEntries(Object.entries(casinha("south")).filter(([k]) => k.split(",")[1] !== "0"));
	const p = lerSchem(v2([5, 5, 5], c), "casa");
	assert.deepEqual(p.tamanho, { x: 5, y: 5, z: 5 });
	assert.equal(p.blocos.some((b) => b.y === 0), false);
	assert.match(em(p, 2, 1, 0)!, /^oak_door/);
});

test("sem porta, a abertura do perímetro; sem abertura, o meio da fachada", () => {
	const c = casinha("north");
	for (const k of ["2,1,0", "2,2,0"]) c[k] = "minecraft:stone";
	assert.deepEqual(lerSchem(v2([5, 5, 5], c), "caixa").entrada, { x: 2, y: 1, z: -1, rumo: "south" });
	delete c["4,1,3"];
	delete c["4,2,3"];
	const p = lerSchem(v2([5, 5, 5], c), "caixa");
	assert.deepEqual(p.entrada, { x: 3, y: 1, z: -1, rumo: "south" });
	assert.equal(em(p, 3, 1, 0), undefined);
	assert.equal(em(p, 2, 1, 0), "stone");
});

test("ficam só as propriedades que quem constrói escolhe", () => {
	const quer: Record<string, string | undefined> = {
		"minecraft:oak_stairs[facing=east,half=top,shape=inner_left,waterlogged=true]": "oak_stairs[facing=east,half=top]",
		"minecraft:oak_fence[east=true,north=false,south=false,waterlogged=false,west=true]": "oak_fence",
		"minecraft:cobblestone_wall[east=low,north=none,south=none,up=true,waterlogged=false,west=tall]": "cobblestone_wall",
		"minecraft:stone_slab[type=double,waterlogged=false]": "stone_slab[type=double]",
		"minecraft:chest[facing=west,type=left,waterlogged=false]": "chest[facing=west]",
		"minecraft:oak_leaves[distance=1,persistent=true,waterlogged=false]": "oak_leaves",
		"minecraft:oak_trapdoor[facing=north,half=top,open=true,powered=false,waterlogged=false]": "oak_trapdoor[facing=north,half=top,open=true]",
		"minecraft:oak_trapdoor[facing=north,half=top,open=false]": "oak_trapdoor[facing=north,half=top]",
		"minecraft:vine[east=true,north=false,south=false,up=false,west=false]": "vine[east=true]",
		"minecraft:furnace[facing=north,lit=true]": "furnace[facing=north]",
		stone: "stone",
		"minecraft:water[level=0]": undefined, "minecraft:lava[level=0]": undefined, "minecraft:structure_void": undefined, "minecraft:cave_air": undefined,
	};
	const c: Celulas = { "0,0,0": "minecraft:dirt" };
	Object.keys(quer).forEach((e, i) => { c[`${i + 1},0,0`] = e; });
	const p = lerSchem(v2([20, 1, 1], c), "amostra");
	Object.values(quer).forEach((e, i) => assert.equal(em(p, i + 1, 0, 0), e));
});

test("arquivo ruim ou hostil dá erro que se entende", () => {
	const base = campos(2, [2, 1, 1], { "0,0,0": "minecraft:stone" });
	const com = (mais: Record<string, Valor>) => arquivo(composto({ ...base, ...mais }));
	const sem = (nome: string) => { const { [nome]: _, ...resto } = base; return arquivo(composto(resto)); };
	let fundo = composto({});
	for (let i = 0; i < 5000; i++) fundo = { tipo: 10, bytes: Buffer.concat([Buffer.from([10, 0, 0]), fundo.bytes, Buffer.from([0])]) };
	let listas: Valor = lista(9, []);
	for (let i = 0; i < 5000; i++) listas = lista(9, [listas]);
	const casos: [string, Uint8Array, RegExp][] = [
		["vazio", new Uint8Array(), /gzip/],
		["texto", Buffer.from("oi, tudo bem?"), /gzip/],
		["gzip cortado", v2([5, 5, 5], casinha("north")).subarray(0, 60), /descomprimir/],
		["bomba", gzipSync(Buffer.alloc(65 * 1024 * 1024)), /grande demais/],
		["NBT cortado", gzipSync(Buffer.from([10, 0, 0, 3, 0, 9, 86])), /acaba no meio/],
		["outra raiz", arquivo(inteiro(3)), /não é um arquivo .schem/],
		["sem versão", sem("Version"), /falta a versão/],
		["antigo", arquivo(composto({ Materials: cadeia("Alpha"), Blocks: bytes(new Uint8Array(3)) })), /antigo/],
		["versão nova", com({ Version: inteiro(9) }), /versão 9/],
		["sem tamanho", sem("Width"), /tamanho/],
		["lado enorme", com({ Width: curto(257) }), /limite é 256/],
		["volume enorme", com({ Width: curto(256), Height: curto(256), Length: curto(256) }), /1 milhão/],
		["sem blocos", sem("BlockData"), /não achei os blocos/],
		["faltam blocos", com({ Width: curto(3) }), /faltam blocos/],
		["sobram blocos", com({ Width: curto(1) }), /sobram blocos/],
		["varint sem fim", com({ BlockData: bytes(new Uint8Array(20).fill(255)) }), /número de bloco inválido/],
		["fora da paleta", com({ BlockData: bytes(Uint8Array.from([0, 7])) }), /paleta/],
		["tamanho negativo", com({ BlockData: { tipo: 7, bytes: inteiro(-5).bytes } }), /acaba no meio/],
		["só ar", com({ BlockData: bytes(new Uint8Array(2)) }), /nenhum bloco/],
		["bloco de mod", v2([1, 1, 1], { "0,0,0": "create:cogwheel[axis=y]" }), /bloco de mod: create:cogwheel/],
		["estado inválido", v2([1, 1, 1], { "0,0,0": "minecraft:stone[<b>=1]" }), /bloco inválido/],
		["compostos aninhados", com({ Metadata: fundo }), /aninhados demais/],
		["listas aninhadas", com({ Metadata: listas }), /aninhados demais/],
		["lista infinita", com({ Metadata: lista(0, [], 2 ** 31 - 1) }), /lista sem tipo/],
		["tipo inventado", com({ Metadata: { tipo: 99, bytes: Buffer.alloc(0) } }), /desconhecido/],
	];
	for (const [nome, dados, erro] of casos) assert.throws(() => lerSchem(dados, nome), (x: Error) => (assert.match(x.message, erro, nome), true));
});

test("um milhão de células em poucos segundos", () => {
	const dados = Buffer.alloc(100 ** 3, 1);
	const cubo = arquivo(composto({ Version: inteiro(2), Width: curto(100), Height: curto(100), Length: curto(100), Palette: composto({ "minecraft:stone": inteiro(1) }), BlockData: bytes(dados) }));
	const antes = performance.now();
	assert.equal(lerSchem(cubo, "cubo").blocos.length, 100 ** 3);
	assert.ok(performance.now() - antes < 10_000);
});
