import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as esperar } from "node:timers/promises";
import { lerEndereco, montarAcoes, type Olhos } from "../src/acoes.ts";
import { Casa, explicar } from "../src/casa.ts";
import { Conversa } from "../src/conversa.ts";
import { abrirTela } from "../src/tela.ts";
import { pastas } from "./ajuda.ts";

const CHAVE = "sk-segredo-que-nao-pode-voltar";

async function abrir(t: TestContext) {
	const p = pastas(t);
	const abertos: string[] = [];
	const casa = new Casa(p);
	const escondidas: boolean[] = [];
	const olhos: Olhos = {
		cameras: {
			listar: async () => [{ id: "7", nome: "Golem", casa: true, titulo: "Golem", linha: "" }],
			foto: async (id) => (id === "7" ? Buffer.from([0xff, 0xd8, 0xff]) : undefined),
			esconder: (sim) => void escondidas.push(sim),
		},
		lan: { mundos: () => [{ nome: "Beto - Ilha", endereco: "192.168.0.9:50001", daqui: false }] },
	};
	const tela = await abrirTela(montarAcoes(casa, olhos, (url) => abertos.push(url), p.chave), 0);
	t.after(() => tela.fechar());
	const autorizado = { authorization: `Bearer ${tela.token}` };
	const chamar = async (rota: string, corpo?: unknown, headers: Record<string, string> = autorizado) => {
		const r = await fetch(tela.endereco + rota, corpo === undefined ? { headers } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(corpo) });
		return { codigo: r.status, texto: await r.text() };
	};
	return { ...p, casa, tela, autorizado, chamar, abertos, escondidas };
}

/** `fetch` não deixa trocar o `Host`. */
const comHost = (endereco: string, headers: Record<string, string>, path = "/estado") => new Promise<number>((ok, falhou) => {
	request(`${endereco}${path}`, { headers }, (r) => { r.resume(); ok(r.statusCode!); }).on("error", falhou).end();
});

test("recusa quem não tem o token, vem de outro site ou de outro nome", async (t) => {
	const { tela, autorizado, chamar } = await abrir(t);
	for (const rota of ["/estado", "/ia", "/cameras", "/camera?id=7&largura=300", "/lan", "/gastos?de=golem&periodo=tudo", "/avisos"]) assert.equal((await chamar(rota, undefined, {})).codigo, 401, rota);
	assert.equal((await chamar("/ligar", {}, { authorization: "Bearer errado" })).codigo, 401);
	assert.equal((await chamar("/estado", undefined, { ...autorizado, origin: "https://exemplo.com" })).codigo, 403);
	assert.equal(await comHost(tela.endereco, { ...autorizado, host: "exemplo.com" }), 403);
	assert.equal(await comHost(tela.endereco, { host: "exemplo.com" }, "/"), 403);
	for (const rota of ["/nada", "/constructor", "/ligar"]) assert.equal((await chamar(rota)).codigo, 404, rota);
	const semTipo = await fetch(`${tela.endereco}/ligar`, { method: "POST", headers: autorizado, body: "{}" });
	assert.equal(semTipo.status, 415);
	assert.equal((await chamar("/dono", { nome: "x".repeat(9000) })).codigo, 413);
	assert.equal((await chamar("/dono", ["Ana"])).codigo, 400);
});

test("a página só roda o que é dela", async (t) => {
	const { tela } = await abrir(t);
	const r = await fetch(tela.endereco);
	const politica = r.headers.get("content-security-policy")!;
	assert.match(politica, /default-src 'none'; script-src 'sha256-[^']+'; style-src 'sha256-[^']+'/);
	assert.match(politica, /require-trusted-types-for 'script'/);
	const html = await r.text();
	assert.ok(!html.includes(tela.token));
	assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML| style="| on\w+="/);
});

test("a chave entra e nunca volta", async (t) => {
	const { chamar, chave, dados } = await abrir(t);
	assert.match((await chamar("/ia")).texto, /"chave":false/);
	for (const ruim of ["", "curta", `${CHAVE} com espaço`, `${CHAVE}\noutra`, 12345678, null]) {
		const r = await chamar("/ia/chave", { chave: ruim });
		assert.equal(r.codigo, 400);
		assert.ok(!r.texto.includes(CHAVE));
	}
	assert.equal((await chamar("/ia/chave", { chave: ` ${CHAVE}\n` })).codigo, 200);
	assert.equal(readFileSync(chave, "utf8"), `${CHAVE}\n`);
	const servico = { endereco: "http://127.0.0.1:9", modelo: "m", preco: { entrada: 1, saida: 1 } };
	const ia = { escolha: "servico", servico };
	const respostas = [
		await chamar("/dono", { nome: "Ana" }), await chamar("/ia", { ia: { ...ia, chave: CHAVE } }), await chamar("/ia"), await chamar("/ia/acesso"), await chamar("/ia/testar", { ia }), await chamar("/estado"),
	];
	for (const r of respostas) assert.ok(!r.texto.includes(CHAVE), r.texto);
	assert.match(respostas[2]!.texto, /"chave":true/);
	assert.match(respostas[4]!.texto, /"ok":false/);
	for (const f of ["programa.json", "golem.json"]) assert.ok(!readFileSync(join(dados, f), "utf8").includes(CHAVE), f);
});

test("a configuração feita à mão só é lida", async (t) => {
	const { chamar, dados, casa } = await abrir(t);
	mkdirSync(dados, { recursive: true });
	const texto = JSON.stringify({ ponte: "x", golem: "G", donos: [], ia: { ligada: false, tetos: { dia: 3 } } });
	writeFileSync(join(dados, "golem.json"), texto);
	assert.equal(casa.propria, false);
	assert.match((await chamar("/ia", { ia: { escolha: "plano" } })).texto, /à mão/);
	const lida = JSON.parse((await chamar("/ia")).texto);
	assert.deepEqual([lida.propria, lida.ligada, lida.valores.tetos.dia], [false, false, 3]);
	assert.equal(JSON.parse((await chamar("/estado")).texto).propria, false);
	assert.equal(readFileSync(join(dados, "golem.json"), "utf8"), texto);
});

test("cada janela aberta conta, e recebe o que o Golem diz", async (t) => {
	const { tela, autorizado } = await abrir(t);
	tela.avisar({ quando: 1, tipo: "fala", texto: "antes", de: "Golem" });
	const fim = new AbortController();
	const r = await fetch(`${tela.endereco}/avisos`, { headers: autorizado, signal: fim.signal });
	assert.equal(tela.janelas(), 1);
	tela.avisar({ quando: 2, tipo: "diario", texto: "depois", de: "Golem" });
	const leitor = r.body!.pipeThrough(new TextDecoderStream()).getReader();
	let tudo = "";
	while (!tudo.includes("depois")) tudo += (await leitor.read()).value;
	assert.match(tudo, /id: 1\ndata: .*antes.*\n\nid: 2\ndata: .*depois/);
	fim.abort();
	for (let i = 0; tela.janelas() > 0 && i < 100; i++) await esperar(20);
	assert.equal(tela.janelas(), 0);
});

test("a conversa continua lá quando o programa reabre, e o diário não a empurra para fora", async (t) => {
	const { casa, dados, chamar } = await abrir(t);
	await chamar("/pedir", { frase: "faz uma casa", para: "Golem" });
	appendFileSync(join(dados, "conversa.jsonl"), '{"quando": 5, "ti');
	const depois = new Conversa(join(dados, "conversa.jsonl"));
	assert.deepEqual(depois.anteriores.map((m) => [m.tipo, m.de]), [["meu", "Golem"], ["erro", "Golem"]]);
	assert.equal(depois.anteriores[0]!.texto, "faz uma casa");
	assert.equal(casa.conversa.anteriores.length, 0);

	const tela = await abrirTela({}, 0, depois.anteriores);
	t.after(() => tela.fechar());
	for (let i = 0; i < 400; i++) tela.avisar({ quando: i, tipo: "diario", texto: `passo ${i}`, de: "Golem" });
	const fim = new AbortController();
	const r = await fetch(`${tela.endereco}/avisos`, { headers: { authorization: `Bearer ${tela.token}` }, signal: fim.signal });
	const leitor = r.body!.pipeThrough(new TextDecoderStream()).getReader();
	let tudo = "";
	while (!tudo.includes("passo 399")) tudo += (await leitor.read()).value;
	assert.ok(tudo.indexOf("faz uma casa") > 0 && tudo.indexOf("faz uma casa") < tudo.indexOf("passo"));
	fim.abort();
});

test("dá para trocar o nome e dizer quem mais manda", async (t) => {
	const { casa, chamar } = await abrir(t);
	assert.equal((await chamar("/dono", { nome: "Edu_1", amigos: ["Bia", "edu_1", "bia"] })).codigo, 200);
	assert.deepEqual([casa.escolhas.dono, casa.escolhas.amigos], ["Edu_1", ["bia"]]);
	assert.match((await chamar("/dono", { nome: "Edu_1", amigos: ["nome com espaço"] })).texto, /não é um nome do Minecraft/);
	assert.match((await chamar("/dono", { nome: "Edu_1", amigos: ["Golem2"] })).texto, /não é um nome/);
	await chamar("/dono", { nome: "Leo_2" });
	assert.deepEqual([casa.escolhas.dono, casa.escolhas.amigos], ["Leo_2", ["bia"]], "sem falar dos outros, eles ficam");
	await chamar("/dono", { nome: "Leo_2", amigos: [] });
	const { dono, amigos } = JSON.parse((await chamar("/estado")).texto);
	assert.deepEqual([dono, amigos], ["Leo_2", []]);
});

test("ligar sem nome explica o que falta, e os erros viram frases claras", async (t) => {
	const { casa, chamar } = await abrir(t);
	await assert.rejects(casa.ligar(), /falta o seu nome/);
	assert.match((await chamar("/dono", { nome: "Golem" })).texto, /não pode ser Golem/);
	assert.match((await chamar("/pedir", { frase: "oi" })).texto, /desligado/);
	assert.match(explicar("spawn C:\\java\\bin\\java ENOENT"), /Java 25/);
	assert.match(explicar("o jogo fechou antes de entrar no mundo"), /jogo do Golem fechou/);
	assert.equal(explicar("algo novo\nna pilha"), "Deu errado: algo novo");
});

test("as câmeras chegam como imagem, e quem não existe não derruba nada", async (t) => {
	const { tela, autorizado, chamar, escondidas, casa } = await abrir(t);
	const r = await fetch(`${tela.endereco}/camera?id=7&largura=300`, { headers: autorizado });
	assert.deepEqual([r.headers.get("content-type"), (await r.arrayBuffer()).byteLength], ["image/jpeg", 3]);
	assert.equal((await chamar("/camera?id=8&largura=300")).codigo, 400);
	assert.match((await chamar("/cameras")).texto, /"casa":true/);
	await chamar("/esconder", { sim: false });
	assert.deepEqual([escondidas, casa.escolhas.esconder], [[true, false], false]);
	assert.equal(casa.escolhas.modpack, true);
	await chamar("/modpack", { sim: false });
	assert.deepEqual([casa.escolhas.modpack, casa.escolhas.esconder], [false, false]);
});

test("só se assume um Golem com o jogo aberto, e só com teclas bem formadas", async (t) => {
	const { chamar } = await abrir(t);
	assert.equal((await chamar("/assumir", { nome: "Golem", sim: true }, {})).codigo, 401);
	assert.match((await chamar("/assumir", { nome: "Golem", sim: true })).texto, /não está aberto por este programa/);
	assert.match((await chamar("/usar", { nome: "Ninguém", e: [] })).texto, /não está aberto por este programa/);
	for (const e of [undefined, "KeyW", Array(201).fill(["solta"])]) assert.match((await chamar("/usar", { nome: "Golem", e })).texto, /não entendi essas teclas/);
});

test("escolhe quantos Golems e um mundo da rede, e volta para o de casa", async (t) => {
	const { chamar, casa } = await abrir(t);
	assert.match((await chamar("/lan")).texto, /Beto - Ilha/);
	await chamar("/golems", { quantos: 3 });
	const estado = JSON.parse((await chamar("/estado")).texto) as { golems: { nome: string }[]; chefe?: object };
	assert.deepEqual([estado.golems.map((g) => g.nome), estado.chefe !== undefined], [["Golem", "Golem2", "Golem3"], true]);
	for (const quantos of [0, 5, 1.5, "x"]) assert.equal((await chamar("/golems", { quantos })).codigo, 400);
	await chamar("/lugar", { lan: { nome: "Beto - Ilha", endereco: "192.168.0.9:50001" } });
	assert.deepEqual(casa.escolhas.lan, { nome: "Beto - Ilha", endereco: "192.168.0.9:50001" });
	assert.equal((await chamar("/lugar", { lan: { nome: "x", endereco: "192.168.0.9:1 --outro" } })).codigo, 400);
	await chamar("/lugar", {});
	assert.deepEqual([casa.escolhas.lan, casa.escolhas.golems], [undefined, 3]);
	for (const ruim of ["exemplo.com:25565", "1.2.3:4", "300.1.1.1:5", "1.1.1.1:0", "1.1.1.1:70000", "1.1.1.1", null]) assert.throws(() => lerEndereco(ruim), /endereço com a porta/);
	assert.equal(lerEndereco(" 10.0.0.2:25565 "), "10.0.0.2:25565");
});

test("o painel abre em outra janela, e o segredo do Golem não passa pela tela", async (t) => {
	const { chamar, dados, abertos } = await abrir(t);
	mkdirSync(dados, { recursive: true });
	writeFileSync(join(dados, "porta.json"), JSON.stringify({ endereco: "http://127.0.0.1:9", token: "segredo-do-golem" }));
	const r = await chamar("/painel", {});
	assert.deepEqual([r.codigo, r.texto, abertos], [200, "{}", ["http://127.0.0.1:9/#segredo-do-golem"]]);
	assert.ok(!(await chamar("/estado")).texto.includes("segredo-do-golem"));
});

test("na página, cada id aparece uma vez só", () => {
	const ids = [...readFileSync(new URL("../src/tela.html", import.meta.url), "utf8").matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
	assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});
