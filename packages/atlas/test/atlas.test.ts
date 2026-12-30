import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import { setTimeout as dormir } from "node:timers/promises";
import { lerPerfis } from "../../../apps/golem/src/perfis.ts";
import { abrirAtlas, type Azulejo, AtlasTardio, type BiomaDoJogo, Cache, certezasDe, type Gerador, lerSeed, seedDoMundo } from "../src/index.ts";

const RASCUNHO = mkdtempSync(join(tmpdir(), "atlas-"));
after(() => rmSync(RASCUNHO, { recursive: true, force: true, maxRetries: 5 }));
let n = 0;
const nova = () => join(RASCUNHO, String(n++));

const campo = { sheep: 12, pig: 10, chicken: 10, cow: 8 };
const BIOMAS: BiomaDoJogo[] = [{ nome: "plains", bichos: campo }, { nome: "ocean", bichos: {} }, { nome: "desert", bichos: { rabbit: 12 } }, { nome: "river", bichos: {} }, { nome: "meadow", bichos: { sheep: 2 } }];
/** Um mundo de mentira: `bioma` diz o nome em cada ponto. A lista vem em outra ordem a cada gerador, como no jogo. */
class DeMentira implements Gerador {
	calculados = 0;
	fechou = 0;
	readonly #bioma: (x: number, z: number) => string;
	readonly #lista: BiomaDoJogo[];
	readonly #ms: number;
	constructor(bioma: (x: number, z: number) => string, ao_contrario = false, ms = 1) {
		this.#bioma = bioma;
		this.#ms = ms;
		this.#lista = ao_contrario ? [...BIOMAS].reverse() : BIOMAS;
	}
	async biomas() { return this.#lista; }
	async calcular(quais: readonly { dimensao: string; tx: number; tz: number }[]): Promise<Azulejo[]> {
		await dormir(this.#ms);
		this.calculados += quais.length;
		return quais.map((q) => ({
			...q, alturas: new Int16Array(256).fill(70), vilas: q.tx === 1 && q.tz === 0 ? [[600, 48, 81]] : [],
			biomas: Uint8Array.from({ length: 1024 }, (_, i) => this.#lista.findIndex((b) => b.nome === this.#bioma(q.tx * 512 + (i % 32) * 16, q.tz * 512 + Math.floor(i / 32) * 16))),
		}));
	}
	fechar() { this.fechou++; }
}
const AQUI = { x: 0, z: 0, dimensao: "overworld" };
/** Campo, com um rio a oeste e um deserto a leste. */
const terra = (x: number) => (x < -200 && x > -260 ? "river" : x > 700 ? "desert" : "plains");

test("a primeira pergunta não trava e volta vazia; depois de calcular, a resposta vem do mais perto ao mais longe", async () => {
	const g = new DeMentira(terra), a = (await abrirAtlas({ seed: 1n, pasta: nova(), gerador: g }))!;
	assert.deepEqual(a.procurar("sand", AQUI, 1500), []);
	assert.equal(await a.esperar(AQUI, 1500), true);
	const areia = a.procurar("minecraft:sand", AQUI, 1500);
	assert.deepEqual(areia.map((l) => l.chave).filter((c, i, t) => t.indexOf(c) === i), ["river", "desert"]);
	assert.ok(areia.every((l, i) => i === 0 || Math.hypot(l.x, l.z) >= Math.hypot(areia[i - 1]!.x, areia[i - 1]!.z)));
	const [rio, deserto] = [areia.find((l) => l.chave === "river")!, areia.find((l) => l.chave === "desert")!];
	assert.ok(deserto.certeza > 0.9 && rio.certeza < 0.5);
	assert.deepEqual([deserto.y, rio.y], [70, 63]);
	assert.ok(a.procurar("sand", AQUI, 300).every((l) => l.chave === "river"), "respeita o raio");
	assert.equal(a.procurar("sand", AQUI, 1500, 2).length, 2);
	a.fechar();
});

test("com muitos rios em volta, o deserto mais longe ainda entra na lista", async () => {
	const a = (await abrirAtlas({ seed: 1n, pasta: nova(), gerador: new DeMentira((x) => (x > 900 ? "desert" : "river")) }))!;
	await a.esperar(AQUI, 1500);
	assert.ok(a.procurar("sand", AQUI, 1500, 4).some((l) => l.chave === "desert"));
	a.fechar();
});

test("o bioma em um ponto, também do lado negativo e longe do ponto calculado", async () => {
	const a = (await abrirAtlas({ seed: 1n, pasta: nova(), gerador: new DeMentira(terra) }))!;
	await a.esperar(AQUI, 1000);
	assert.deepEqual([a.biomaEm(0, 0), a.biomaEm(-230, -5), a.biomaEm(-9, 700), a.biomaEm(723, 0)], ["plains", "river", "plains", "desert"]);
	assert.equal(a.biomaEm(0, 0, "lugar_nenhum"), undefined);
	a.fechar();
});

test("lã, comida e madeira levam ao bioma do bicho e da árvore, com certeza honesta", () => {
	const bichos = new Map(BIOMAS.map((b) => [b.nome, b.bichos]));
	assert.equal(certezasDe("white_wool", bichos).get("plains"), 0.6);
	assert.ok(certezasDe("sheep", bichos).get("meadow")! < 0.3);
	assert.equal(certezasDe("beef", bichos).get("desert"), undefined);
	assert.ok(certezasDe("cherry_planks", bichos).get("cherry_grove")! > 0.9);
	assert.ok(certezasDe("clay_ball", bichos).get("river")! <= 0.5);
	assert.equal(certezasDe("desert", bichos).get("desert"), 1);
	assert.equal(certezasDe("iron_ore", bichos).size, 0);
});

test("vila é um lugar calculado, e não um bioma", async () => {
	const a = (await abrirAtlas({ seed: 1n, pasta: nova(), gerador: new DeMentira(terra) }))!;
	await a.esperar(AQUI, 1000);
	assert.deepEqual(a.procurar("vila", AQUI, 1000).map((l) => [l.x, l.y, l.z, l.chave]), [[600, 81, 48, "village"]]);
	a.fechar();
});

test("quem abre depois lê do disco: não calcula de novo, e nem precisa de Java", async () => {
	const pasta = nova(), um = (await abrirAtlas({ seed: 9n, pasta, gerador: new DeMentira(terra) }))!;
	await um.esperar(AQUI, 1000);
	um.fechar();
	const sem = (await abrirAtlas({ seed: 9n, pasta }))!;
	assert.ok(sem.procurar("sand", AQUI, 1000).length > 0);
	sem.fechar();
	assert.equal(await abrirAtlas({ seed: 10n, pasta }), undefined, "outra semente é outro mundo");
});

test("dois Golems no mesmo mundo dividem a conta, e a ordem dos biomas de cada Java não os confunde", async () => {
	const pasta = nova(), [g1, g2] = [new DeMentira(terra, false, 30), new DeMentira(terra, true, 30)];
	const [a, b] = await Promise.all([g1, g2].map(async (gerador) => (await abrirAtlas({ seed: 1n, pasta, gerador }))!));
	assert.deepEqual(await Promise.all([a!.esperar(AQUI, 2000), b!.esperar(AQUI, 2000)]), [true, true]);
	await dormir(1500);
	assert.equal(g1.calculados + g2.calculados, 144, "cada pedaço foi calculado uma vez só");
	assert.deepEqual(a!.procurar("sand", AQUI, 2000), b!.procurar("sand", AQUI, 2000));
	assert.equal(b!.biomaEm(720, 0), "desert");
	a!.fechar();
	b!.fechar();
});

test("acabada a conta o Java fecha, e um passo adiante não o abre de novo", async () => {
	const g = new DeMentira(terra), a = (await abrirAtlas({ seed: 1n, pasta: nova(), gerador: g }))!;
	await a.esperar(AQUI, 1000);
	for (let i = 0; i < 50 && g.fechou === 0; i++) await dormir(20);
	assert.equal(g.fechou, 1);
	const feitos = g.calculados;
	assert.ok(a.procurar("sand", { ...AQUI, x: 600 }, 1000).length > 0);
	await dormir(50);
	assert.equal(g.calculados, feitos);
	a.fechar();
});

test("se o cálculo quebra, ele avisa uma vez e responde vazio", async () => {
	const g = new DeMentira(terra), avisos: string[] = [];
	g.calcular = async () => { throw new Error("sem memória"); };
	const a = (await abrirAtlas({ seed: 1n, pasta: nova(), gerador: g, registrar: (t) => avisos.push(t) }))!;
	assert.equal(await a.esperar(AQUI, 500), false);
	assert.deepEqual(a.procurar("sand", AQUI, 500), []);
	assert.equal(avisos.length, 1);
	assert.match(avisos[0]!, /sem memória/);
	a.fechar();
	assert.deepEqual(a.procurar("sand", AQUI, 500), [], "fechado, também não quebra quem pergunta");
});

test("a vez de calcular é de um só, e vence sozinha se ele cair", () => {
	const arquivo = join(nova(), "x.db"), [a, b] = [new Cache(arquivo), new Cache(arquivo)];
	assert.deepEqual([a.pegarVez(1000), b.pegarVez(2000), a.pegarVez(3000), b.pegarVez(3000 + 61_000)], [true, false, true, true]);
	a.fechar();
	b.fechar();
});

test("a semente escrita segue a regra do jogo", () => {
	assert.equal(lerSeed(" 401 "), 401n);
	assert.equal(lerSeed("-4172144997902289642"), -4172144997902289642n);
	assert.equal(lerSeed("Glacier"), 1772835215n);
	assert.equal(lerSeed(""), undefined);
	assert.equal(seedDoMundo({ mundo: join(RASCUNHO, "não existe") }), undefined);
});

const texto = (t: string) => { const b = Buffer.alloc(2); b.writeUInt16BE(Buffer.byteLength(t)); return Buffer.concat([b, Buffer.from(t)]); };
const campoNbt = (tipo: number, nome: string, corpo: Buffer) => Buffer.concat([Buffer.from([tipo]), texto(nome), corpo]);
const grupo = (nome: string, ...dentro: Buffer[]) => campoNbt(10, nome, Buffer.concat([...dentro, Buffer.from([0])]));
const longo = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigInt64BE(v); return b; };
const mundoCom = (preset: string) => {
	const pasta = nova(), dados = join(pasta, "data", "minecraft");
	mkdirSync(dados, { recursive: true });
	const lista = campoNbt(9, "lista", Buffer.concat([Buffer.from([8, 0, 0, 0, 2]), texto("a"), texto("seed")]));
	writeFileSync(join(dados, "world_gen_settings.dat"), gzipSync(grupo("", grupo("data", lista, campoNbt(1, "bonus_chest", Buffer.from([0])), campoNbt(4, "seed", longo(-77n)),
		grupo("dimensions", grupo("minecraft:overworld", grupo("generator", campoNbt(8, "settings", texto(preset)), grupo("biome_source", campoNbt(8, "preset", texto(preset))))))))));
	return pasta;
};
test("a semente sai da pasta do mundo, mas só de um mundo normal; o que a pessoa escreveu vale mais", () => {
	const mundo = mundoCom("minecraft:overworld");
	assert.equal(seedDoMundo({ mundo }), -77n);
	assert.equal(seedDoMundo({ escrita: "5", mundo }), 5n);
	assert.equal(seedDoMundo({ mundo: mundoCom("minecraft:large_biomes") }), undefined);
});

test("no mundo novo a semente demora a ir para o disco: ele responde vazio e abre quando ela aparece", async () => {
	let ha = false;
	const tardio = new AtlasTardio(() => (ha ? abrirAtlas({ seed: 1n, pasta: nova(), gerador: new DeMentira(terra) }) : undefined), 0);
	assert.deepEqual(tardio.procurar("sand", AQUI, 1000), []);
	ha = true;
	for (let i = 0; i < 100 && tardio.procurar("sand", AQUI, 1000).length === 0; i++) await dormir(20);
	assert.ok(tardio.procurar("sand", AQUI, 1000).length > 0);
	tardio.fechar();
});

test("no perfil, a semente vai entre aspas: um número grande demais já chegou arredondado", () => {
	assert.deepEqual(lerPerfis('{"m":{"semente":"-4172144997902289642","atlas":false}}').get("m"), { semente: "-4172144997902289642", atlas: false });
	assert.equal(lerPerfis('{"m":{"semente":401}}').get("m")!.semente, "401");
	assert.throws(() => lerPerfis('{"m":{"semente":-4172144997902289642}}'), /entre aspas/);
});
