import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { Ponte } from "@golem/corpo";
import { diagnosticar, emLinha, type Opcoes, PROIBIDOS } from "../instalacao/diagnostico.ts";
import { acessoIA, JAR_DO_SERVIDOR, MCPFABRIC, MINECRAFT } from "../instalacao/pecas.ts";
import { ANA, Bancada, escrever, GOLEM, retrato } from "./bancada.ts";

const TOKEN = "token-que-nao-pode-aparecer";

/** O arquivo de regras do mundo, com uma regra antes para não bastar olhar o começo. */
function regras(guardar: boolean): Buffer {
	const regra = (nome: string, valor: number) => Buffer.concat([Buffer.from([1, 0, nome.length]), Buffer.from(nome), Buffer.from([valor])]);
	return gzipSync(Buffer.concat([Buffer.from([10, 0, 0, 10, 0, 4]), Buffer.from("data"), regra("minecraft:pvp", 1), regra("minecraft:keep_inventory", guardar ? 1 : 0), Buffer.from([0, 0])]));
}

/** Tudo certo: jogo aberto no servidor deste projeto. Cada teste estraga uma coisa. */
async function pronto(t: TestContext) {
	const b = new Bancada(t);
	const servidor = join(b.raiz, "run", "servidor");
	b.porContas();
	escrever(join(servidor, "mods", "golem-guard-0.1.0.jar"), "x");
	escrever(join(servidor, "config", "golem-guard.json"), { golems: [GOLEM.uuid], owners: [ANA.uuid] });
	escrever(join(servidor, "ops.json"), "[]");
	escrever(join(servidor, "server.properties"), "a=b\nlevel-name=mundo\n");
	escrever(join(servidor, "mundo", "data", "minecraft", "game_rules.dat"), regras(true));
	escrever(join(servidor, ...JAR_DO_SERVIDOR), "x");
	escrever(join(b.raiz, "data", "mundos", "m.db"), "x");
	const metodos: Record<string, unknown> = {
		"info.status": { modVersion: MCPFABRIC.versao, minecraftVersion: MINECRAFT, aiPaused: false },
		"info.capabilities": { groups: { control: true, chat: true, ui: false } },
		"session.info": { player: GOLEM.nome, kind: "multiplayer" },
		"player.getState": { gameMode: "survival" },
		"events.getRecent": { events: [], lastId: 0 },
	};
	const chamados = new Set<string>();
	const http = createServer(async (req, res) => {
		let texto = "";
		for await (const parte of req) texto += parte;
		const { method } = JSON.parse(texto) as { method: string };
		chamados.add(method);
		const certo = req.headers.authorization === `Bearer ${TOKEN}`;
		res.end(JSON.stringify(certo && metodos[method] ? { ok: true, result: metodos[method] } : { ok: false, error: { code: certo ? "not_in_world" : "unauthorized", message: `x ${TOKEN}` } }));
	});
	await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
	t.after(() => { http.closeAllConnections(); http.close(); });
	const ponte = join(b.jogo, "config", "mcpfabric.config.json");
	const porta = (http.address() as AddressInfo).port;
	escrever(ponte, { port: porta, token: TOKEN });
	const config = join(b.raiz, "data", "golem.json");
	const golem = { ponte, golem: GOLEM.nome, donos: [ANA], guard: true };
	escrever(config, golem);
	const rodar = async (mais: Partial<Opcoes> = {}) => {
		const itens = await diagnosticar({ raiz: b.raiz, config, acessoIA: async () => { throw new Error("a IA está desligada"); }, ...mais });
		assert.ok(!itens.map(emLinha).join("\n").includes(TOKEN), "nenhum segredo na tela");
		return (nome: string) => itens.find((i) => i.nome.startsWith(nome))!;
	};
	return { b, servidor, metodos, chamados, ponte, porta, config, golem, http, rodar };
}

test("com tudo certo, todos os itens passam e nada é escrito", async (t) => {
	const p = await pronto(t);
	const antes = retrato(p.b.pasta);
	const itens = await diagnosticar({ raiz: p.b.raiz, config: p.config, acessoIA });
	assert.deepEqual(itens.filter((i) => i.estado !== "ok"), []);
	assert.deepEqual(itens.map((i) => i.nome), ["Configuração", "Ponte com o jogo", "Versões", "Jogador", "Permissões", "golem-guard", "Guardar o inventário ao morrer", "Receitas do jogo", "Memória", "IA"]);
	assert.ok(itens.every((i) => !emLinha(i).includes("\n")));
	assert.deepEqual(retrato(p.b.pasta), antes);
	assert.deepEqual([...p.chamados].filter((m) => !/^(info\.|session\.info|player\.getState|events\.getRecent)/.test(m)), [], "só leitura");
});

test("sem nada instalado, manda rodar o assistente e não quebra", async (t) => {
	const b = new Bancada(t);
	const itens = await diagnosticar({ raiz: b.raiz, config: join(b.raiz, "data", "golem.json"), acessoIA });
	assert.match(emLinha(itens[0]!), /^\[FALHA\] Configuração: .*Conserto: rode npm run instalar\.$/);
	assert.deepEqual(retrato(b.raiz), {});
});

test("jogo fechado, token recusado e arquivo estragado têm explicações diferentes", async (t) => {
	const p = await pronto(t);
	escrever(p.ponte, { port: p.porta, token: `${TOKEN}-velho` });
	assert.match((await p.rodar())("Ponte").detalhe, /recusou o token/);
	escrever(p.ponte, `{"port": 1, "token": "${TOKEN}"`);
	assert.match((await p.rodar())("Ponte").detalhe, /estragada/);
	escrever(p.ponte, { port: p.porta });
	assert.match((await p.rodar())("Ponte").conserto!, /abra o jogo do Golem uma vez/);
	escrever(p.ponte, { port: p.porta, token: TOKEN });
	p.http.closeAllConnections();
	await new Promise((ok) => p.http.close(ok));
	const item = await p.rodar();
	assert.match(item("Ponte").detalhe, /nada respondeu/);
	assert.equal(item("Permissões").estado, "aviso");
	assert.equal(item("Guardar").estado, "ok", "o que não depende do jogo continua conferido");
});

test("versão, conta e lugar errados", async (t) => {
	const p = await pronto(t);
	p.metodos["info.status"] = { modVersion: MCPFABRIC.versao, minecraftVersion: "1.21" };
	p.metodos["session.info"] = { player: ANA.nome, kind: "multiplayer" };
	const item = await p.rodar();
	assert.equal(item("Versões").estado, "falha");
	assert.match(item("Jogador").detalhe, /é o de Ana, não o de Barro/);
	delete p.metodos["session.info"];
	assert.match((await p.rodar())("Jogador").conserto!, /entre no servidor/);
});

test("poderes proibidos são os mesmos que o programa recusa; OP e criativo viram aviso", async (t) => {
	const p = await pronto(t);
	const ponte = new Ponte(`http://127.0.0.1:${p.porta}`, TOKEN);
	for (const g of [...PROIBIDOS, "vision", "session"]) {
		p.metodos["info.capabilities"] = { groups: { control: true, [g]: true } };
		const recusou = await ponte.conferir(GOLEM.nome).then(() => false, () => true);
		assert.equal((await p.rodar())("Permissões").estado === "falha", recusou, g);
	}
	p.metodos["info.capabilities"] = { groups: { control: false } };
	assert.match((await p.rodar())("Permissões").detalhe, /desligadas \(control\)/);
	p.metodos["info.capabilities"] = { groups: { control: true } };
	p.metodos["player.getState"] = { gameMode: "creative" };
	assert.equal((await p.rodar())("Permissões").estado, "aviso");
	escrever(join(p.servidor, "ops.json"), [{ uuid: GOLEM.uuid, name: GOLEM.nome, level: 4 }]);
	assert.match((await p.rodar())("Permissões").conserto!, /deop Barro/);
});

test("golem-guard: ausente, sem o Golem, sem o dono e em outro servidor", async (t) => {
	const p = await pronto(t);
	const guard = join(p.servidor, "config", "golem-guard.json");
	escrever(guard, { golems: [GOLEM.uuid], owners: [] });
	assert.match((await p.rodar())("golem-guard").detalhe, /Ana não pode usar \/golem/);
	escrever(guard, { golems: [], owners: [ANA.uuid] });
	assert.equal((await p.rodar())("golem-guard").estado, "falha");
	escrever(p.config, { ...p.golem, jogo: "outro.jar" });
	assert.equal((await p.rodar())("golem-guard").estado, "aviso");
	p.metodos["events.getRecent"] = { events: [{ id: 1, type: "system_message", data: { text: "[golem-guard] ok: /tp Ana" } }], lastId: 1 };
	assert.equal((await p.rodar())("golem-guard").estado, "ok");
});

test("keep inventory desligado e receitas ausentes são falhas", async (t) => {
	const p = await pronto(t);
	escrever(join(p.servidor, "mundo", "data", "minecraft", "game_rules.dat"), regras(false));
	escrever(p.config, { ...p.golem, jogo: "nao-existe.jar" });
	assert.equal((await p.rodar())("Receitas").estado, "falha");
	escrever(p.config, p.golem);
	assert.match((await p.rodar())("Guardar").conserto!, /gamerule keep_inventory true/);
});

test("IA: com acesso, sem acesso e com configuração errada, sem mostrar a chave", async (t) => {
	const p = await pronto(t);
	escrever(p.config, { ...p.golem, ia: { tetos: { hora: 2 } } });
	let status = 200;
	const pedidos: string[] = [];
	const api = createServer((req, res) => {
		pedidos.push(`${req.method} ${req.url}`);
		res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(status === 200 ? { id: "x", type: "model" } : { type: "error", error: { type: "e", message: TOKEN } }));
	});
	await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok));
	const opcoes = { apiKey: TOKEN, baseURL: `http://127.0.0.1:${(api.address() as AddressInfo).port}` };
	const daqui = { acessoIA: (m: readonly string[]) => acessoIA(m, opcoes) };
	assert.match((await p.rodar(daqui))("IA").detalhe, /com acesso, até US\$ 2 por hora/);
	assert.ok(pedidos.length > 0 && pedidos.every((x) => x.startsWith("GET /v1/models/")), "nenhuma chamada que gaste");
	for (const [s, estado] of [[401, "falha"], [403, "falha"], [404, "falha"], [500, "aviso"]] as const) {
		status = s;
		assert.equal((await p.rodar(daqui))("IA").estado, estado, String(s));
	}
	api.closeAllConnections();
	await new Promise((ok) => api.close(ok));
	assert.equal((await p.rodar(daqui))("IA").estado, "aviso");
	assert.deepEqual(await acessoIA(["m"], { ...opcoes, apiKey: "quebra\nlinha" }).then((a) => a.ok), false);
	escrever(p.config, { ...p.golem, ia: { teto: 1 } });
	assert.match((await p.rodar())("IA").detalhe, /valor errado/);
});
