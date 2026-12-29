import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as esperar } from "node:timers/promises";
import type { Ponte } from "@golem/corpo";
import { uuidOffline } from "../../../ferramentas/jogo-de-teste.ts";
import { daRedeLocal, lerAviso, limparNome, motivoDaRecusa, OuvinteDaLan, type Placa, temGuard, trazerMemoria, uuidDoDono } from "../src/lan.ts";

const PLACAS: Placa[] = [{ ip: "192.168.0.5", prefixo: 24 }, { ip: "26.1.2.3", prefixo: 8 }];
const aviso = (nome: string, porta: string | number) => Buffer.from(`[MOTD]${nome}[/MOTD][AD]${porta}[/AD]`);
const pasta = mkdtempSync(join(tmpdir(), "golem-lan-"));
after(() => rmSync(pasta, { recursive: true, force: true }));

test("entende o aviso de um mundo de outro computador", () => {
	assert.deepEqual(lerAviso(aviso("Bia - Vila", 51234), "192.168.0.9", PLACAS), { nome: "Bia - Vila", endereco: "192.168.0.9:51234", daqui: false });
});

test("o mundo daqui vira 127.0.0.1, seja qual for a placa por onde o aviso veio", () => {
	for (const ip of ["192.168.0.5", "26.1.2.3", "127.0.0.1"]) assert.deepEqual(lerAviso(aviso("Ana - Casa", 4000), ip, PLACAS), { nome: "Ana - Casa", endereco: "127.0.0.1:4000", daqui: true });
});

test("só vale a rede local, incluindo a VPN que este computador tem", () => {
	for (const ip of ["10.0.0.1", "172.31.0.1", "192.168.9.9", "169.254.3.3", "26.200.1.1"]) assert.ok(daRedeLocal(ip, PLACAS), ip);
	for (const ip of ["8.8.8.8", "172.32.0.1", "27.0.0.1", "192.169.0.1", "300.1.1.1", "10.0.0", "mundo.exemplo", "::1", ""]) assert.ok(!daRedeLocal(ip, PLACAS), ip);
	assert.ok(!daRedeLocal("8.8.8.8", [{ ip: "9.9.9.9", prefixo: 0 }]), "uma placa sem rede não libera a internet");
	assert.equal(lerAviso(aviso("x", 1), "8.8.8.8", PLACAS), undefined);
});

test("recusa avisos tortos", () => {
	for (const porta of [0, 65536, 99999, "abc", "", "-1", "25565; rm", "1.5"]) assert.equal(lerAviso(aviso("x", porta), "10.0.0.1", PLACAS), undefined, String(porta));
	for (const t of ["", "oi", "[MOTD]x[/MOTD]", "[AD]25565[/AD]"]) assert.equal(lerAviso(Buffer.from(t), "10.0.0.1", PLACAS), undefined, t);
	assert.equal(lerAviso(aviso("x".repeat(2000), 25565), "10.0.0.1", PLACAS), undefined);
});

test("limpa o nome que veio da rede", () => {
	assert.equal(limparNome("§aAna§r - \u202eCasa\u0000\n §lNova"), "Ana - Casa Nova");
	assert.equal(limparNome("§a \u200b"), "Mundo sem nome");
	assert.equal([...limparNome("🏠".repeat(200))].length, 60);
});

test("ouve, mostra e esquece depois de um tempo sem aviso", async () => {
	const porta = 25790 + Math.floor(Math.random() * 100);
	// Só em 127.0.0.1: um teste não deve fazer o firewall perguntar nada.
	const o = new OuvinteDaLan({ porta, ip: "127.0.0.1", validade: 700 });
	const s = createSocket("udp4");
	try {
		await esperar(100);
		for (const [n, p] of [["Zeca", 3], ["Ana", 2], ["Ana", 2]] as const) s.send(aviso(n, p), porta, "127.0.0.1");
		s.send("lixo", porta, "127.0.0.1");
		await esperar(200);
		assert.equal(o.erro, undefined);
		assert.deepEqual(o.mundos().map((m) => `${m.nome} ${m.endereco}`), ["Ana 127.0.0.1:2", "Zeca 127.0.0.1:3"]);
		await esperar(800);
		assert.deepEqual(o.mundos(), []);
		for (let i = 1; i <= 100; i++) s.send(aviso("cheio", i), porta, "127.0.0.1");
		await esperar(200);
		assert.ok(o.mundos().length > 0 && o.mundos().length <= 32);
	} finally {
		s.close();
		o.fechar();
		o.fechar();
	}
});

test("diz por que não entrou", () => {
	assert.equal(motivoDaRecusa(join(pasta, "nada")), undefined);
	mkdirSync(join(pasta, "logs"));
	const com = (...linhas: string[]) => { writeFileSync(join(pasta, "logs", "latest.log"), linhas.join("\r\n")); return motivoDaRecusa(pasta); };
	assert.equal(com("[09:00:00] [Render thread/INFO] (Minecraft) Setting user: Golem"), undefined);
	const conta = com("[x] (golem-guard) NÃO ENTROU [multiplayer.disconnect.unverified_username] Failed to verify username!");
	assert.ok(conta?.conta && /conta do Minecraft/.test(conta.frase));
	const versao = com("[x] (golem-guard) NÃO ENTROU [multiplayer.disconnect.unverified_username] a", "[x] (golem-guard) NÃO ENTROU [multiplayer.disconnect.incompatible] b");
	assert.ok(versao && !versao.conta && /outra versão/.test(versao.frase), "vale a última");
	assert.match(com("[x] (Minecraft) Couldn't connect to server", "java.net.ConnectException: Connection refused")!.frase, /Não consegui chegar/);
	assert.equal(com("[x] (golem-guard) NÃO ENTROU [] §cVocê foi banido")!.frase, "O mundo não deixou o Golem entrar: Você foi banido");
});

test("acha o UUID de quem está por perto e percebe o guard pela resposta", async () => {
	const ponte = (texto?: string) => {
		let falou = false;
		return {
			chamar: async (m: string) => { if (m === "chat.send") falou = true; return { entities: [{ name: "Ana", uuid: "vaca", type: "minecraft:cow" }, { name: "Bia", uuid: "b", type: "minecraft:player" }, { name: "Zé", uuid: uuidOffline("Caio"), type: "minecraft:player" }, { name: "Ana", uuid: "a", type: "minecraft:player" }] }; },
			eventos: async () => ({ eventos: falou && texto ? [{ id: 1, type: "system_message", data: { text: texto } }] : [], ultimo: 0 }),
		} as unknown as Ponte;
	};
	assert.equal(await uuidDoDono(ponte(), "Ana"), "a");
	assert.equal(await uuidDoDono(ponte(), "Caio"), uuidOffline("Caio"), "sem conta, o UUID sai do nome");
	assert.equal(await uuidDoDono(ponte(), "ana"), undefined);
	assert.equal(await temGuard(ponte("[golem-guard] negado: comando não permitido")), true);
	assert.equal(await temGuard(ponte("Unknown or incomplete command. See below for error\ngolem<--[HERE]")), false);
});

test("a memória acompanha o mundo quando a porta muda", async () => {
	const golem = join(pasta, "golem");
	const mundos = join(golem, "mundos");
	mkdirSync(mundos, { recursive: true });
	const em = (id: string) => ({ chamar: async () => ({ worldId: id }) }) as unknown as Ponte;
	const ler = (f: string) => readFileSync(join(mundos, f), "utf8");
	assert.equal(await trazerMemoria(em("mp:aaa"), golem, "Ana - Casa"), false);
	writeFileSync(join(mundos, "mp_aaa.db"), "casa da Ana");
	writeFileSync(join(mundos, "mp_aaa.db-wal"), "resto");
	assert.equal(await trazerMemoria(em("mp:aaa"), golem, "Ana - Casa"), false, "mesma porta");
	assert.equal(await trazerMemoria(em("mp:bbb"), golem, "Ana - Casa"), true);
	assert.deepEqual([ler("mp_bbb.db"), ler("mp_bbb.db-wal")], ["casa da Ana", "resto"]);
	// O mundo da Bia cai na porta que foi da Ana: não pode herdar a memória dela, nem apagá-la.
	assert.equal(await trazerMemoria(em("mp:bbb"), golem, "Bia - Vila"), false);
	assert.ok(!readdirSync(mundos).includes("mp_bbb.db"));
	writeFileSync(join(mundos, "mp_bbb.db"), "vila da Bia");
	assert.equal(await trazerMemoria(em("mp:bbb"), golem, "Ana - Casa"), true);
	assert.deepEqual([ler("mp_bbb.db"), ler("mp_bbb.db-wal")], ["casa da Ana", "resto"]);
	assert.equal(await trazerMemoria(em("mp:ccc"), golem, "Bia - Vila"), true);
	assert.equal(ler("mp_ccc.db"), "vila da Bia");
	assert.equal(await trazerMemoria(em("mp:ddd"), golem, "constructor"), false);
});
