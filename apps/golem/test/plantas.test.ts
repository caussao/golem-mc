import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { escreverGuardada } from "@golem/construcao";
import { Plantas } from "../src/plantas.ts";
import { comGerente, donos } from "./mundo.ts";

const cadeia = (t: string) => { const b = Buffer.from(t); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
const campo = (tipo: number, nome: string, valor: Buffer) => Buffer.concat([Buffer.from([tipo]), cadeia(nome), valor]);
const int = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const curto = (n: number) => int(n).subarray(2);
/** Um cubo de `lado` blocos iguais, no formato Sponge v2. */
function schem(bloco: string, lado: number): Buffer {
	const fim = Buffer.from([0]);
	return gzipSync(Buffer.concat([
		Buffer.from([10]), cadeia("Schematic"), campo(3, "Version", int(2)), campo(2, "Width", curto(lado)), campo(2, "Height", curto(lado)), campo(2, "Length", curto(lado)),
		campo(10, "Palette", Buffer.concat([campo(3, `minecraft:${bloco}`, int(0)), fim])), campo(7, "BlockData", Buffer.concat([int(lado ** 3), Buffer.alloc(lado ** 3)])), fim,
	]));
}
async function comPasta(roteiro: (pasta: string) => Promise<void>) {
	const pasta = await mkdtemp(join(tmpdir(), "golem-plantas-"));
	try {
		await writeFile(join(pasta, "Forte do João.schem"), schem("dirt", 3));
		await writeFile(join(pasta, "impossivel.schem"), schem("quartz_block", 3));
		await writeFile(join(pasta, "leia-me.txt"), "não é planta");
		await roteiro(pasta);
	} finally {
		await rm(pasta, { recursive: true, force: true });
	}
}

test("acha a planta pelo nome falado, e o nome nunca vira caminho", () => comPasta(async (pasta) => {
	const p = new Plantas(pasta);
	assert.deepEqual(await p.nomes(), ["Forte do João", "impossivel"]);
	assert.equal(await p.achar("forte do joao"), "Forte do João");
	assert.equal((await p.abrir("forte do joao")).blocos.length, 27);
	assert.equal(await p.achar("../impossivel"), "impossivel");
	for (const outro of ["leia-me", "leia-me.txt", ""]) assert.equal(await p.achar(outro), undefined, outro);
	await assert.rejects(p.abrir("castelo"), /castelo\.schem.*Tenho: Forte do João/);
	assert.deepEqual(await new Plantas(join(pasta, "nada")).nomes(), []);
	// As pedidas no programa: uma pasta para cada, e só com o arquivo dela dentro.
	const minhas = join(pasta, "minhas"), muro = { nome: "Muro", estilo: "rustico", tamanho: { x: 1, y: 1, z: 1 }, blocos: [{ x: 0, y: 0, z: 0, estado: "stone" }], vazios: [], entrada: { x: 0, y: 1, z: -1, rumo: "south" } } as const;
	await mkdir(join(minhas, "chale-mudado"), { recursive: true });
	await mkdir(join(minhas, "vazia"));
	await writeFile(join(minhas, "chale-mudado", "construcao.json"), escreverGuardada({ projeto: { ...muro, blocos: [...muro.blocos], vazios: [] } }));
	const q = new Plantas(join(pasta, "nada"), minhas);
	assert.deepEqual(await q.nomes(), ["chale-mudado"]);
	assert.deepEqual(await q.abrir("chalé mudado"), muro);
}));

test("um dono pede a planta guardada; a que não existe ou não dá para fazer é recusada com o motivo", () => comPasta(async (pasta) => {
	const ditos: string[] = [];
	await comGerente("ajudante", 0, async (_, g) => {
		g.avisos((a) => { if (a.tipo === "fala") ditos.push(a.texto); });
		const [ana] = donos as [typeof donos[0]];
		assert.match(await g.pedir(ana, "constrói a planta castelo"), /não achei a planta castelo/);
		assert.equal(g.fila.itens.length, 0);
		await g.pedir(ana, "constrói a planta forte do joão");
		for (let i = 0; i < 100 && (await g.retrato()).obras[0]?.fase !== "pronta"; i++) await dormir(30);
		assert.equal((await g.retrato()).obras[0]?.nome, "forte do joão");
		await g.pedir(ana, "constrói a planta impossivel");
		for (let i = 0; i < 100 && !ditos.some((t) => /não sei conseguir/.test(t)); i++) await dormir(30);
		assert.ok(ditos.some((t) => /não sei conseguir/.test(t)), ditos.join("\n"));
	}, { plantas: pasta, obras: {
		validar: () => [],
		escolherTerreno: async (_, p, perto) => ({ projeto: p, origem: perto, alicerce: [], chao: { x: 0, z: 0, largura: 1, alturas: [64] } }),
		avancarObra: async (ctx, obra, meios) => { await ctx.respirar(10); obra.total = obra.certos = 27; meios.salvar(); return "pronto"; },
	} });
}));
