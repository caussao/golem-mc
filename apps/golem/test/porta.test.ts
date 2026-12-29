import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate, setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Aviso, Central, Retrato } from "../src/central.ts";
import { abrirPorta, type ArquivoDaPorta } from "../src/porta.ts";

const ana = { nome: "Ana", uuid: "a" };
const beto = { nome: "Beto", uuid: "b" };

class CentralDeMentira implements Central {
	readonly donos = [ana, beto];
	readonly pedidos: string[] = [];
	readonly ouvintes = new Set<(a: Aviso) => void>();
	async retrato(): Promise<Retrato> {
		return {
			nome: "Golem", modo: "ajudante", pausado: false, atividade: "minerando iron_ore", mortes: 1,
			corpo: { vida: 17.5, fome: 14, dimensao: "overworld", x: 10.7, y: 64, z: -3.2 },
			inventario: { iron_ingot: 3 }, fila: [{ id: 1, autor: "Ana", texto: "pega 6 ferros", atual: true }], metas: {}, donos: ["Ana", "Beto"],
			obras: [{ id: 4, nome: "cabana", dono: "Ana", fase: "esperando-ok", pedido: 2, previa: "abc" }],
		};
	}
	readonly assumido: boolean[] = [];
	async assumir(sim: boolean): Promise<void> {
		this.assumido.push(sim);
	}
	previa(obra: number, vista: string): Buffer | undefined {
		return obra === 4 ? Buffer.from(`png ${vista}`) : undefined;
	}
	async pedir(dono: { nome: string }, frase: string): Promise<string> {
		this.pedidos.push(`${dono.nome}: ${frase}`);
		if (frase === "quebra") throw new Error("deu ruim");
		if (frase === "largado") return "";
		return `${dono.nome}, entendi ${frase}`;
	}
	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.ouvintes.add(ouvinte);
		return () => this.ouvintes.delete(ouvinte);
	}
	avisar(texto: string, tipo: Aviso["tipo"] = "fala"): void {
		for (const o of this.ouvintes) o({ quando: 1_700_000_000_000, tipo, texto });
	}
}

async function abrir(t: TestContext) {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	const arquivo = join(pasta, "data", "porta.json");
	const central = new CentralDeMentira();
	const ligar = async (porta = 0) => {
		const p = await abrirPorta(central, { arquivo, porta });
		t.after(() => p.fechar());
		return p;
	};
	const porta = await ligar();
	t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));
	const { token } = JSON.parse(readFileSync(arquivo, "utf8")) as ArquivoDaPorta;
	const autorizado = { authorization: `Bearer ${token}` };
	const pedir = (corpo: unknown, cabecalhos: Record<string, string> = {}) => fetch(`${porta.endereco}/pedir`, {
		method: "POST", headers: { "content-type": "application/json", ...autorizado, ...cabecalhos }, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
	});
	return { central, porta, ligar, arquivo, token, autorizado, pedir };
}

test("a prévia da obra sai em PNG, só com o token e só nas vistas que existem", async (t) => {
	const { porta, autorizado } = await abrir(t);
	const ver = (rota: string, headers: Record<string, string> = autorizado) => fetch(`${porta.endereco}${rota}`, { headers });
	const r = await ver("/obras/4/sudoeste.png");
	assert.deepEqual([r.status, r.headers.get("content-type"), await r.text()], [200, "image/png", "png sudoeste"]);
	assert.equal((await ver("/obras/4/sudoeste.png", {})).status, 401);
	for (const rota of ["/obras/5/planta.png", "/obras/4/teto.png", "/obras/4/planta.jpg", "/obras/-1/planta.png", "/obras/4/../planta.png", "/obras/4/planta.png?x=1"]) assert.equal((await ver(rota)).status, 404, rota);
});

/** `fetch` não deixa trocar o `Host`. */
const comHost = (endereco: string, headers: Record<string, string>, path = "/retrato") => new Promise<number>((ok, falhou) => {
	request(`${endereco}${path}`, { headers }, (r) => { r.resume(); ok(r.statusCode!); }).on("error", falhou).end();
});

async function ate(condicao: () => boolean, oque: string, prazoMs = 10_000): Promise<void> {
	const limite = Date.now() + prazoMs;
	while (!condicao()) {
		if (Date.now() > limite) assert.fail(`não aconteceu a tempo: ${oque}`);
		await esperar(20);
	}
}

async function lerAvisos(r: Response, ate: string): Promise<string> {
	let tudo = "";
	const leitura = new TextDecoder();
	for await (const parte of r.body!) {
		tudo += leitura.decode(parte, { stream: true });
		if (tudo.includes(ate)) break;
	}
	return tudo;
}

test("sem o token certo só o painel vazio é entregue", async (t) => {
	const { porta, autorizado, token, pedir, central } = await abrir(t);
	for (const rota of ["/retrato", "/avisos", `/retrato?token=${token}`]) {
		assert.equal((await fetch(porta.endereco + rota)).status, 401, rota);
		assert.equal((await fetch(porta.endereco + rota, { headers: { authorization: "Bearer errado" } })).status, 401, rota);
	}
	assert.equal((await pedir({ frase: "vem" }, { authorization: "" })).status, 401);
	assert.deepEqual(central.pedidos, []);
	const r = await fetch(`${porta.endereco}/retrato`, { headers: autorizado });
	assert.equal(r.status, 200);
	assert.equal((await r.json() as Retrato).nome, "Golem");

	const painel = await fetch(`${porta.endereco}/`);
	const html = await painel.text();
	assert.equal(painel.status, 200);
	assert.ok(!html.includes(token));
	const politica = painel.headers.get("content-security-policy")!;
	assert.match(politica, /default-src 'none'; script-src 'sha256-[^ ]+'; style-src 'sha256-[^ ]+';/);
	assert.doesNotMatch(politica, /unsafe|http/);
	assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|document\.write|\sstyle="|\son\w+="/);
});

test("pedidos vindos de outros sites são recusados, mesmo com o token", async (t) => {
	const { porta, autorizado, pedir, central } = await abrir(t);
	const host = porta.endereco.slice("http://".length);
	assert.equal(await comHost(porta.endereco, { ...autorizado, host }), 200);
	assert.equal(await comHost(porta.endereco, { ...autorizado, host: "golem.exemplo.com" }), 403);
	assert.equal(await comHost(porta.endereco, { host: "golem.exemplo.com" }, "/"), 403);
	for (const origin of ["https://exemplo.com", "null", "http://127.0.0.1:1"]) assert.equal((await pedir({ frase: "vem" }, { origin })).status, 403, origin);
	assert.equal((await pedir({ frase: "vem" }, { origin: porta.endereco })).status, 200);
	assert.equal(central.pedidos.length, 1);

	const previo = await fetch(`${porta.endereco}/pedir`, { method: "OPTIONS", headers: { origin: "https://exemplo.com", "access-control-request-method": "POST" } });
	assert.equal(previo.status, 403);
	assert.equal(previo.headers.get("access-control-allow-origin"), null);
});

test("um pedido vale pelo dono informado, ou pelo principal", async (t) => {
	const { pedir, central } = await abrir(t);
	assert.deepEqual(await (await pedir({ frase: "  pega 6\nferros " })).json(), { resposta: "Ana, entendi pega 6 ferros" });
	assert.deepEqual(await (await pedir({ frase: "vem", dono: "beto" })).json(), { resposta: "Beto, entendi vem" });
	for (const dono of ["Carla", "", null, 3]) assert.equal((await pedir({ frase: "vem", dono })).status, 403, String(dono));
	assert.deepEqual(central.pedidos, ["Ana: pega 6 ferros", "Beto: vem"]);
	assert.deepEqual(await (await pedir({ frase: "largado" })).json(), { resposta: "deixei esse pedido de lado." });
	const r = await pedir({ frase: "quebra" });
	assert.equal(r.status, 500);
	assert.deepEqual(await r.json(), { erro: "deu ruim" });
});

test("assumir o corpo pede o token e um sim ou não", async (t) => {
	const { porta, autorizado, central } = await abrir(t);
	const assumir = async (corpo: unknown, headers: Record<string, string> = autorizado) => (await fetch(`${porta.endereco}/assumir`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(corpo) })).status;
	assert.equal(await assumir({ sim: true }, {}), 401);
	assert.equal(await assumir({ sim: "sim" }), 400);
	assert.deepEqual([await assumir({ sim: true }), await assumir({ sim: false })], [200, 200]);
	assert.deepEqual(central.assumido, [true, false]);
});

test("corpo grande, de outro tipo ou malformado é recusado", async (t) => {
	const { pedir, central } = await abrir(t);
	assert.equal((await pedir({ frase: "a".repeat(5000) })).status, 413);
	assert.equal((await pedir({ frase: "a".repeat(1_000_000) })).status, 413);
	assert.equal((await pedir({ frase: "vem" }, { "content-type": "text/plain" })).status, 415);
	for (const corpo of ["{", "null", "[]", "{}", '{"frase":" "}', '{"frase":1}']) assert.equal((await pedir(corpo)).status, 400, corpo);
	assert.deepEqual(central.pedidos, []);
});

test("quem chega recebe os últimos avisos; quem volta, só o que perdeu", async (t) => {
	const { central, porta, autorizado } = await abrir(t);
	central.avisar("fala antiga");
	for (let i = 1; i <= 60; i++) central.avisar(`passo ${i};`, "diario");
	const primeira = await fetch(`${porta.endereco}/avisos`, { headers: autorizado });
	assert.match(primeira.headers.get("content-type")!, /^text\/event-stream/);
	const tudo = await lerAvisos(primeira, "event: pronto");
	assert.equal(tudo.match(/^data: .*passo/gm)?.length, 50);
	assert.ok(tudo.includes("fala antiga") && tudo.includes("passo 11;") && !tudo.includes("passo 10;"));

	const volta = await fetch(`${porta.endereco}/avisos`, { headers: { ...autorizado, "last-event-id": "60" } });
	central.avisar("linha 1\n\nlinha 2");
	const perdido = await lerAvisos(volta, "linha 2");
	assert.equal(perdido.match(/^data: \{"quando/gm)?.length, 2);
	assert.ok(perdido.includes("passo 60;") && perdido.includes(String.raw`linha 1\n\nlinha 2`));
});

test("quem não lê é desligado e não atrapalha os outros", async (t) => {
	const { central, porta, token, pedir } = await abrir(t);
	const { port, host } = new URL(porta.endereco);
	const morto = connect(Number(port), "127.0.0.1");
	morto.on("error", () => undefined);
	t.after(() => morto.destroy());
	let caiu = false;
	morto.on("close", () => { caiu = true; });
	morto.write(`GET /avisos HTTP/1.1\r\nHost: ${host}\r\nAuthorization: Bearer ${token}\r\n\r\n`);
	morto.pause();
	const bom = await fetch(`${porta.endereco}/avisos`, { headers: { authorization: `Bearer ${token}` } });
	const recebido = (async () => {
		for await (const parte of bom.body!) if (Buffer.from(parte).includes("o último")) return true;
		return false;
	})();

	const texto = "x".repeat(64 * 1024);
	let maiorEspera = 0;
	for (let i = 0; i < 500; i++) {
		const t0 = performance.now();
		central.avisar(texto, "diario");
		maiorEspera = Math.max(maiorEspera, performance.now() - t0);
		await setImmediate();
	}
	central.avisar("o último");
	assert.ok(await recebido);
	assert.ok(maiorEspera < 200, `um aviso segurou o Golem por ${maiorEspera} ms`);
	assert.equal((await pedir({ frase: "vem" })).status, 200);

	// Dos 32 MB, só pode ter ficado guardado para ele o que cabe no sistema e no limite da porta.
	let guardado = 0;
	morto.on("data", (d: Buffer) => { guardado += d.length; });
	morto.resume();
	await ate(() => caiu, "o cliente parado ser desligado");
	assert.ok(guardado < 5 * 1024 * 1024, `ficaram ${guardado} bytes à espera`);
});

test("fechar solta a central e apaga o arquivo; porta ocupada vira outra", async (t) => {
	const { central, porta, ligar, arquivo, autorizado } = await abrir(t);
	assert.match(porta.endereco, /^http:\/\/127\.0\.0\.1:\d+$/);
	const outra = await ligar(Number(new URL(porta.endereco).port));
	assert.notEqual(outra.endereco, porta.endereco);

	// O arquivo agora é da segunda porta: fechar a primeira não pode apagá-lo.
	const aberta = await fetch(`${porta.endereco}/avisos`, { headers: autorizado });
	await porta.fechar();
	await assert.rejects(aberta.text());
	assert.ok(existsSync(arquivo));
	assert.equal(central.ouvintes.size, 1);
	await outra.fechar();
	await outra.fechar();
	assert.ok(!existsSync(arquivo));
	assert.equal(central.ouvintes.size, 0);
	await assert.rejects(fetch(outra.endereco));
});

/* O programa de verdade, contra a central de mentira. */

const PROGRAMA = join(import.meta.dirname, "../src/conversar.ts");

function rodar(t: TestContext, argumentos: string[], opcoes: { antes?: string } = {}) {
	const p: ChildProcessWithoutNullStreams = spawn(process.execPath, [...(opcoes.antes ? ["--import", opcoes.antes] : []), PROGRAMA, "--sem-abrir", ...argumentos], {
		env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined, NODE_DISABLE_COLORS: undefined },
	});
	t.after(() => p.kill());
	const c = { saida: "", erro: "", codigo: undefined as number | null | undefined, escrever: (s: string) => p.stdin.write(s), acabar: () => p.stdin.end(), fim: Promise.resolve() };
	p.stdout.setEncoding("utf8").on("data", (d: string) => { c.saida += d; });
	p.stderr.setEncoding("utf8").on("data", (d: string) => { c.erro += d; });
	c.fim = new Promise((ok) => p.on("close", (codigo) => { c.codigo = codigo; ok(); }));
	return c;
}

test("conversar com uma frase mostra a resposta e sai", async (t) => {
	const { arquivo, central, porta } = await abrir(t);
	const c = rodar(t, ["--arquivo", arquivo, "--como", "Beto", "pega", "6 ferros"]);
	await c.fim;
	assert.deepEqual([c.codigo, c.saida, c.erro], [0, "Beto, entendi pega 6 ferros\n", ""]);
	assert.deepEqual(central.pedidos, ["Beto: pega 6 ferros"]);

	const estranho = rodar(t, ["--arquivo", arquivo, "--como", "Carla", "vem"]);
	await estranho.fim;
	assert.equal(estranho.codigo, 1);
	assert.match(estranho.erro, /não está na lista de donos/);

	// Um Golem que caiu deixa o arquivo para trás.
	const velho = readFileSync(arquivo, "utf8");
	await porta.fechar();
	for (const sobra of [false, true]) {
		if (sobra) writeFileSync(arquivo, velho);
		for (const frase of [[], ["vem"]]) {
			const desligado = rodar(t, ["--arquivo", arquivo, ...frase]);
			await desligado.fim;
			assert.equal(desligado.codigo, 1);
			assert.match(desligado.erro, /^O Golem está desligado\.[^]*npm start/);
			assert.doesNotMatch(desligado.erro, /at .*\.ts/);
		}
	}
});

test("a conversa pede, ouve, liga o diário e volta sozinha depois de uma queda", async (t) => {
	const { arquivo, central, porta, ligar } = await abrir(t);
	central.avisar("coisa de antes");
	const c = rodar(t, ["--arquivo", arquivo]);
	await ate(() => c.saida.includes("/sair"), "abrir");
	assert.match(c.saida, /^Golem · modo ajudante · minerando iron_ore · vida 18, fome 14 · em 10 64 -4 · 1 pedido na fila\n/);
	c.escrever("vem\n");
	await ate(() => c.saida.includes("Golem> Ana, entendi vem"), "resposta");
	await esperar(300);
	central.avisar("passo escondido", "diario");
	central.avisar("cheguei\u001b[2J\u0007!");
	await ate(() => c.saida.includes("cheguei"), "fala");
	assert.ok(c.saida.includes("Golem> cheguei [2J !") && !c.saida.includes("\u001b"));
	c.escrever("/diario\n");
	await ate(() => c.saida.includes("Diário ligado"), "diário ligado");
	central.avisar("passo à vista", "diario");
	await ate(() => c.saida.includes("passo à vista"), "diário");
	assert.ok(!c.saida.includes("passo escondido") && !c.saida.includes("coisa de antes"));
	c.escrever("/painel\n");
	await ate(() => c.saida.includes(`Painel: ${porta.endereco}/#`), "painel");

	await porta.fechar();
	await ate(() => c.saida.includes("Perdi o contato"), "queda");
	c.escrever("fila\n");
	await ate(() => c.saida.includes("não chegou"), "pedido sem contato");
	await ligar();
	await ate(() => c.saida.includes("Voltou."), "volta");
	c.escrever("status\n");
	await ate(() => c.saida.includes("entendi status"), "pedido depois da volta");
	assert.deepEqual(central.pedidos, ["Ana: vem", "Ana: status"]);
	c.escrever("/sair\n");
	await c.fim;
	assert.deepEqual([c.codigo, c.erro], [0, ""]);
});

test("frases vindas de outro programa esperam a resposta antes de sair", async (t) => {
	const { arquivo } = await abrir(t);
	const c = rodar(t, ["--arquivo", arquivo]);
	c.escrever("status\nfila\n");
	c.acabar();
	await c.fim;
	assert.equal(c.codigo, 0);
	assert.ok(c.saida.includes("entendi status") && c.saida.includes("entendi fila"), c.saida);
});

/** Tela de terminal mínima: só o que o `readline` usa. */
function tela(saida: string, colunas: number): string[] {
	const linhas: string[][] = [[]];
	let x = 0;
	let y = 0;
	for (const [parte, , n, comando] of saida.matchAll(/(\u001b\[(\d*)([A-Zm]))|[^]/g)) {
		const passos = Number(n || 1);
		if (comando === "m") continue;
		if (comando === "A") y = Math.max(0, y - passos);
		else if (comando === "B") y += passos;
		else if (comando === "C") x += passos;
		else if (comando === "D") x = Math.max(0, x - passos);
		else if (comando === "G") x = passos - 1;
		else if (comando === "J") { linhas.length = y + 1; linhas[y]!.length = Math.min(linhas[y]!.length, x); }
		else if (comando === "K") linhas[y]!.length = Math.min(linhas[y]!.length, x);
		else if (parte === "\n") { y++; x = 0; }
		else if (parte === "\r") x = 0;
		else {
			if (x === colunas) { x = 0; y++; }
			while (linhas.length <= y) linhas.push([]);
			linhas[y]![x++] = parte;
		}
		while (linhas.length <= y) linhas.push([]);
	}
	return linhas.map((l) => Array.from(l, (c) => c ?? " ").join("").trimEnd());
}

test("uma fala que chega no meio da digitação não a estraga", async (t) => {
	const { arquivo, central } = await abrir(t);
	const fingir = join(arquivo, "../terminal.mjs");
	writeFileSync(fingir, `
		for (const s of [process.stdin, process.stdout]) Object.defineProperty(s, "isTTY", { value: true });
		Object.assign(process.stdout, { columns: 30, rows: 40 });
		process.stdin.setRawMode = () => process.stdin;
	`);
	const c = rodar(t, ["--arquivo", arquivo], { antes: pathToFileURL(fingir).href });
	await ate(() => c.saida.includes("você> "), "prompt");
	await esperar(500);
	c.escrever("pega 6 ferros e leva para a mina velha");
	await ate(() => tela(c.saida, 30).join("").includes("mina velha"), "digitação");
	central.avisar("achei uma vila");
	central.avisar("está de noite");
	await ate(() => c.saida.includes("está de noite"), "falas");
	await esperar(100);
	const agora = tela(c.saida, 30);
	const i = agora.indexOf("Golem> achei uma vila");
	assert.ok(i > 0, agora.join("\n"));
	assert.equal(agora[i + 1], "Golem> está de noite");
	assert.equal(agora.slice(i + 2).join(""), "você> pega 6 ferros e leva para a mina velha");
	c.escrever(" agora\r");
	await ate(() => central.pedidos.length > 0, "pedido");
	assert.deepEqual(central.pedidos, ["Ana: pega 6 ferros e leva para a mina velha agora"]);
	c.escrever("/sair\r");
	await c.fim;
	assert.equal(c.codigo, 0);
});
