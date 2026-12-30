import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { CorpoMcpFabric } from "../src/mcpfabric.ts";
import { ErroDaPonte, Ponte } from "../src/ponte.ts";

type Tratador = (params: Record<string, unknown>) => unknown;
const TOKEN = "segredo";
let servidor: Server;
let porta: number;
let metodos: Record<string, Tratador>;

before(async () => {
	servidor = createServer(async (req, res) => {
		let texto = "";
		for await (const parte of req) texto += parte;
		if (req.headers.authorization !== `Bearer ${TOKEN}`) {
			res.writeHead(401).end(JSON.stringify({ ok: false, error: { code: "unauthorized", message: "token" } }));
			return;
		}
		const { method, params } = JSON.parse(texto) as { method: string; params: Record<string, unknown> };
		const tratador = metodos[method];
		if (method === "trava") return;
		res.end(JSON.stringify(tratador
			? { ok: true, result: tratador(params) }
			: { ok: false, error: { code: "unknown_method", message: method } }));
	});
	await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
	porta = (servidor.address() as AddressInfo).port;
});
after(() => {
	servidor.closeAllConnections();
	servidor.close();
});
beforeEach(() => {
	metodos = {
		"info.capabilities": () => ({ groups: { control: true, world_write: false, command: false } }),
		"session.info": () => ({ player: "Golem", kind: "multiplayer" }),
	};
});
const ponte = (token = TOKEN, prazo?: number) => new Ponte(`http://127.0.0.1:${porta}`, token, prazo);

test("chama um método e devolve o resultado", async () => {
	metodos["eco"] = (p) => p;
	assert.deepEqual(await ponte().chamar("eco", { x: 1 }), { x: 1 });
});

test("erros da ponte viram ErroDaPonte com código", async () => {
	await assert.rejects(ponte().chamar("nao.existe"), (e: ErroDaPonte) => e.codigo === "unknown_method");
	await assert.rejects(ponte("errado").chamar("eco"), (e: ErroDaPonte) => e.codigo === "unauthorized");
	await assert.rejects(ponte(TOKEN, 100).chamar("trava"), (e: ErroDaPonte) => e.codigo === "inacessivel");
});

test("o urso polar vem com os monstros, e não com os bichos mansos", async () => {
	const pedidos: unknown[] = [];
	const bicho = (uuid: string, type: string, kind: string) => ({ uuid, type: `minecraft:${type}`, kind, distance: 5, x: 5, y: 64, z: 0 });
	metodos["perception.entities"] = (p) => {
		pedidos.push(p["kinds"]);
		const kinds = p["kinds"] as string[];
		return { entities: [bicho("u", "polar_bear", "passive"), bicho("v", "cow", "passive"), bicho("z", "zombie", "hostile")].filter((x) => kinds.length === 0 || kinds.includes(x.kind)) };
	};
	const corpo = new CorpoMcpFabric(ponte());
	const quais = async (especies?: ("hostile" | "passive")[]) => (await corpo.entidades(14, especies)).map((x) => x.uuid);
	assert.deepEqual(await quais(["hostile"]), ["u", "z"]);
	assert.deepEqual(await quais(["passive"]), ["v"]);
	assert.deepEqual(await quais(), ["u", "v", "z"]);
});

test("aceita a instância do Golem", async () => {
	await ponte().conferir("Golem");
});

test("recusa o jogo de outro jogador, um mundo local e recursos proibidos", async () => {
	metodos["session.info"] = () => ({ player: "Dono", kind: "multiplayer" });
	await assert.rejects(ponte().conferir("Golem"), /não de Golem/);
	metodos["session.info"] = () => ({ player: "Golem", kind: "singleplayer" });
	await assert.rejects(ponte().conferir("Golem"), /servidor/);
	metodos["info.capabilities"] = () => ({ groups: { world_write: true, devtools: true } });
	await assert.rejects(ponte().conferir("Golem"), /world_write, devtools/);
});

test("eventos vêm em ordem e sem repetir", async () => {
	metodos["events.getRecent"] = () => ({ events: [{ id: 7 }, { id: 6 }, { id: 5 }], lastId: 7 });
	const r = await ponte().eventos(5, ["chat"]);
	assert.deepEqual(r.eventos.map((e) => e.id), [6, 7]);
	assert.equal(r.ultimo, 7);
});

test("lê porta e token da configuração do mod", async () => {
	const pasta = await mkdtemp(join(tmpdir(), "golem-"));
	try {
		const arquivo = join(pasta, "c.json");
		await writeFile(arquivo, JSON.stringify({ port: porta, token: TOKEN }));
		await (await Ponte.daConfiguracao(arquivo)).conferir("Golem");
		await writeFile(arquivo, JSON.stringify({ port: porta, token: "" }));
		await assert.rejects(Ponte.daConfiguracao(arquivo), /token/);
	} finally {
		await rm(pasta, { recursive: true });
	}
});

test("se o jogo do Golem reabre, ele volta a ouvir desde o começo da contagem nova", async () => {
	let bus: { id: number; type: string; data: Record<string, unknown> }[] = [{ id: 50, type: "chat", data: { message: "@golem antiga", sender: "Ana", text: "@golem antiga" } }];
	metodos["events.getRecent"] = (p) => ({ events: bus.filter((x) => x.id > Number(p.sinceId)), lastId: bus.at(-1)?.id ?? 0 });
	const corpo = new CorpoMcpFabric(ponte());
	assert.deepEqual(await corpo.ouvir(), [], "o que veio antes não vale");
	bus = [{ id: 1, type: "system_message", data: { text: "oi" } }];
	assert.deepEqual((await corpo.ouvir()).map((f) => f.texto), ["oi"]);
	assert.deepEqual(await corpo.ouvir(), []);
	bus.push({ id: 2, type: "system_message", data: { text: "de novo" } });
	assert.deepEqual((await corpo.ouvir()).map((f) => f.texto), ["de novo"]);
});

test("trocar itens de lugar fecha antes a janela que tiver ficado aberta", async () => {
	const ordem: string[] = [];
	metodos["container.close"] = () => { ordem.push("fechar"); return { ok: true }; };
	metodos["inventory.swapSlots"] = (p) => { ordem.push(`trocar ${JSON.stringify(p)}`); return { ok: true }; };
	await new CorpoMcpFabric(ponte()).trocar(8, 18);
	assert.deepEqual(ordem, ["fechar", 'trocar {"slotA":8,"slotB":18}']);
});
