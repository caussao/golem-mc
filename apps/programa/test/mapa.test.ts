import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setImmediate as respirar } from "node:timers/promises";
import type { AtlasAberto } from "@golem/atlas";
import { Quadro } from "@golem/memoria";
import { montarAcoes } from "../src/acoes.ts";
import { Casa } from "../src/casa.ts";
import { escreverConfig, lerEscolhas } from "../src/configuracao.ts";
import { acharAlvo, Mapa } from "../src/mapa.ts";
import { conferirSeed, Previsao, seedDoTeste } from "../src/previsao.ts";
import { abrirTela } from "../src/tela.ts";
import { pastas } from "./ajuda.ts";

/** A raiz também é só deste teste: os mundos de teste de verdade ficam fora. */
function cenario(t: TestContext) {
	const p = pastas(t), raiz = join(dirname(p.dados), "raiz"), teste = join(raiz, "run", "teste");
	mkdirSync(teste, { recursive: true });
	const mundo = (id: string) => { const pasta = join(teste, id); mkdirSync(join(pasta, "equipe"), { recursive: true }); return { pasta, arquivo: join(pasta, "equipe", "quadro.db") }; };
	return { ...p, raiz, teste, mundo, casa: new Casa({ ...p, raiz }) };
}
const PRAIA = { cx: 2, cz: -3, y: 63, topo: "sand", bioma: "beach", chao: { sand: 80, water: 20 }, troncos: {} };

test("o mapa sai inteiro na primeira vez e depois só o que mudou", (t) => {
	const { casa, mundo } = cenario(t), { arquivo } = mundo("ensaio-7"), mapa = new Mapa(casa);
	const q = new Quadro(arquivo, "Golem2");
	q.mapa.anotar("overworld", [PRAIA, { ...PRAIA, cx: 9 }], () => true);
	q.estou({ dimensao: "overworld", x: 40, y: 64, z: -40 });
	const a = mapa.ler({ mundo: "ensaio-7" });
	assert.ok(!("vazio" in a));
	assert.equal(a.pedacos.length, 2);
	const p = a.pedacos.find((x) => x[0] === 2)!, nome = (i: unknown) => a.nomes[i as number]!;
	assert.deepEqual(p.slice(0, 3), [2, -3, 63]);
	assert.equal(nome(p[3]).id, "sand");
	assert.deepEqual([nome(p[4]).id, nome(p[4]).nome], ["bioma:beach", "praia"]);
	assert.match(nome(p[4]).cor, /^#[0-9a-f]{6}$/);
	assert.deepEqual([a.golems[0]!.nome, a.golems[0]!.x, a.golems[0]!.agora], ["Golem2", 40, true]);
	q.mapa.anotar("overworld", [{ ...PRAIA, cx: 5 }], () => true);
	const b = mapa.ler({ mundo: "ensaio-7", desde: a.seq, nomes: a.nomes.length });
	q.fechar();
	assert.ok(!("vazio" in b));
	assert.deepEqual([b.pedacos.map((x) => x[0]), b.nomes.length, b.arquivo], [[5], 0, a.arquivo]);
});

test("o teste seguinte na mesma vaga não herda o mapa do anterior", (t) => {
	const { casa, mundo } = cenario(t), { pasta, arquivo } = mundo("ensaio-7"), mapa = new Mapa(casa);
	const nasce = () => { mundo("ensaio-7"); new Quadro(arquivo, "Golem").fechar(); const r = mapa.ler({ mundo: "ensaio-7" }); assert.ok(!("vazio" in r)); return r.arquivo; };
	const antes = nasce();
	// Só dá para mudar a pasta de lugar porque a leitura não segura o arquivo aberto.
	renameSync(pasta, `${pasta}-guardado`);
	assert.deepEqual(mapa.ler({ mundo: "ensaio-7" }), { vazio: true });
	assert.notEqual(nasce(), antes);
});

test("um mundo de antes do mapa aparece pelo que se anotou, sem inventar altura", (t) => {
	const { casa, mundo } = cenario(t), { arquivo } = mundo("ensaio-8");
	new Quadro(arquivo, "Golem").fechar();
	const db = new DatabaseSync(arquivo);
	const por = db.prepare("INSERT INTO lugar (de, tipo, chave, dimensao, celula, ultimo, corpo) VALUES ('Golem', ?, ?, 'overworld', ?, 1000, ?)");
	const corpo = (x: number, z: number, quantidade: number) => JSON.stringify({ x, y: 12, z, quantidade });
	por.run("recurso", "birch_log", "4,4", corpo(70, 70, 9));
	por.run("bioma", "birch_forest", "1,1", corpo(70, 70, 1));
	por.run("mob", "sheep", "4,5", corpo(66, 85, 3));
	db.close();
	const r = new Mapa(casa).ler({ mundo: "ensaio-8" });
	assert.ok(!("vazio" in r));
	const [p] = r.pedacos;
	assert.deepEqual([p![0], p![1], p![2], r.nomes[p![4] as number]!.id], [4, 4, null, "bioma:birch_forest"]);
	const ovelha = r.pontos.find((x) => x[1] === "bicho")!;
	assert.deepEqual([r.nomes[ovelha[2] as number]!.id, ovelha[6]], ["sheep", 3]);
});

test("os mundos se separam: o da pessoa, e os de teste com o que está jogando na frente", (t) => {
	const { casa, mundo, dados } = cenario(t), mapa = new Mapa(casa);
	assert.deepEqual(mapa.mundos(), { testes: [] });
	for (const id of ["ensaio-7", "cena-12", "base-velha"]) new Quadro(mundo(id).arquivo, "Golem").fechar();
	mkdirSync(join(dados, "equipe"), { recursive: true });
	new Quadro(join(dados, "equipe", "quadro.db"), "Golem").fechar();
	const m = mapa.mundos();
	assert.equal(m.casa?.id, "casa");
	assert.deepEqual(m.testes.map((x) => x.titulo).sort(), ["Cena 12", "Vila 7"]);
	assert.throws(() => mapa.ler({ mundo: "../../dados" }), /não conheço/);
});

test("'onde tem' entende o nome comum e procura de onde aquilo vem", () => {
	assert.deepEqual(acharAlvo("onde tem lã?")?.ids, ["sheep"]);
	assert.ok(acharAlvo("ferro")?.ids.includes("deepslate_iron_ore"));
	const areia = acharAlvo("areia")!;
	assert.ok(areia.ids.includes("sand") && areia.biomas.includes("beach"));
	assert.deepEqual(acharAlvo("floresta")?.biomas, ["forest"]);
	assert.equal(acharAlvo("blorg"), undefined);
});

test("a previsão abre um atlas só, diz quando ainda calcula, e sem seed não abre nenhum", async (t) => {
	const abertos: bigint[] = [];
	let fechados = 0, sabe = false;
	const atlas = {
		biomaEm: () => (sabe ? "desert" : undefined), esperar: async () => true, fechar: () => void fechados++,
		procurar: (chave: string) => (sabe ? [{ chave, x: 100, z: -20, certeza: 0.9 }] : []),
	} as unknown as AtlasAberto;
	const seeds: Record<string, bigint | undefined> = { a: 5n, b: 6n };
	const p = new Previsao({ pasta: "", jar: () => undefined, seedDe: (m) => seeds[m], abrir: async (s) => { abertos.push(s); return atlas; } });
	t.after(() => p.fechar());
	const ver = (m: string) => p.ver(m, "overworld", { celulas: [[0, 0]], ids: ["desert"], perto: { x: 0, z: 0 } }, (id) => ({ nome: id, cor: "#ffffff" }));
	assert.deepEqual(ver("sem"), { seed: false });
	assert.deepEqual(ver("a"), { seed: true, espera: true });
	await respirar();
	assert.deepEqual([ver("a").espera, ver("a").celulas], [true, []]);
	sabe = true;
	const r = ver("a");
	assert.deepEqual([r.espera, r.celulas, r.pontos?.length], [false, [[0, 0, "desert"]], 1]);
	ver("b");
	assert.deepEqual([abertos, fechados], [[5n, 6n], 1]);
});

test("a seed do teste vem da configuração dos Golems dele", (t) => {
	const { teste, mundo } = cenario(t), { pasta } = mundo("ensaio-7");
	assert.equal(seedDoTeste(teste, "ensaio-7"), undefined);
	mkdirSync(join(pasta, "golem"));
	writeFileSync(join(pasta, "golem", "config.json"), '{"semente":"-42"}');
	assert.equal(seedDoTeste(teste, "ensaio-7"), -42n);
});

test("a seed é de cada mundo, vai para a configuração dos Golems, e apagar volta ao que era", async (t) => {
	const { casa, dados, chave } = cenario(t);
	const tela = await abrirTela(montarAcoes(casa, { cameras: { listar: async () => [], foto: async () => undefined, esconder() {} }, lan: { mundos: () => [{ nome: "Beto - Ilha", endereco: "192.168.0.9:50001", daqui: false }] } }, () => {}, chave), 0);
	t.after(() => tela.fechar());
	const chamar = async (rota: string, corpo?: unknown, token = tela.token) => {
		const r = await fetch(tela.endereco + rota, { headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(corpo ? { method: "POST", body: JSON.stringify(corpo) } : {}) });
		return { codigo: r.status, corpo: await r.json().catch(() => undefined) as Record<string, unknown> };
	};
	const seed = async () => (await chamar("/estado")).corpo.seed;
	assert.equal(await seed(), "");
	assert.equal((await chamar("/seed", { seed: " -4172144997902289642 " })).codigo, 200);
	assert.equal(await seed(), "-4172144997902289642");
	const e = lerEscolhas(dados);
	escreverConfig(casa.pastas, { ...e, dono: "Ana" }, chave);
	// Inteira e entre aspas: como número, os últimos algarismos se perderiam.
	assert.equal(JSON.parse(readFileSync(join(dados, "golem.json"), "utf8")).semente, "-4172144997902289642");
	assert.equal((await chamar("/seed", { seed: "x".repeat(101) })).codigo, 400);
	assert.equal((await chamar("/seed", { seed: "" })).codigo, 200);
	assert.equal(await seed(), "");
	for (const rota of ["/mapa/mundos", "/mapa/ler?mundo=casa", "/mapa/alvo?frase=areia", "/socorros?de=golem"]) assert.equal((await chamar(rota, undefined, "errado")).codigo, 401, rota);
	for (const rota of ["/mapa/ler", "/mapa/ler?mundo=..", "/mapa/ler?mundo=casa&dimensao=a'b", "/mapa/alvo?frase=blorg", "/socorros?de=x"]) assert.equal((await chamar(rota)).codigo, 400, rota);
	assert.deepEqual((await chamar("/mapa/previsto", { mundo: "ensaio-1", celulas: [[0, 0]] })).corpo, { seed: false });
	assert.equal(conferirSeed("  "), undefined);
});
