import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Corpo } from "@golem/corpo";
import { protegerDoPerfil } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { lerPercepcao } from "../src/frases-de-percepcao.ts";
import { Gerente } from "../src/gerente.ts";
import { CorpoLimitado, CorpoSemGuard } from "../src/limites.ts";
import { lerOrdem } from "../src/ordens.ts";
import { acharPerfil, comandosDe, lerPerfis } from "../src/perfis.ts";
import { cerebroFalso, comGerente, donos, mundoVazio } from "./mundo.ts";

const jogo = { conhece: () => false } as unknown as Jogo;
const [ana, beto] = donos as [(typeof donos)[number], (typeof donos)[number]];
const SEM = { kill: false, tp: false };

test("frases que ligam e desligam o raio-X", () => {
	const quais = (fs: string[], percepcao: string) => { for (const f of fs) assert.deepEqual(lerOrdem(f, jogo), [{ tipo: "percepcao", percepcao }], f); };
	quais(["modo justo", "Golem, entra no modo justo", "desliga o raio-x", "não usa raio-X", "sem raio x", "joga limpo", "para de usar o raio-x", "desativa seu x-ray"], "justo");
	quais(["modo total", "liga o raio-x", "ativa o raio x", "pode usar raio-x", "sai do modo justo", "modo raio-x"], "total");
	for (const f of ["modo ajudante", "acha ferro sem raio x por perto", "o que e raio x"]) assert.equal(lerPercepcao(f), undefined, f);
	assert.deepEqual(lerOrdem("modo ajudante", jogo), [{ tipo: "modo", modo: "ajudante" }]);
});

test("só o dono principal troca; a troca vale na hora, aparece no status e fica na memória", async () => {
	await comGerente("ajudante", 0, async (_, g, memoria) => {
		assert.match(await g.pedir(ana, "status"), /com raio-X\.$/);
		assert.match(await g.pedir(beto, "modo justo"), /só Ana pode/);
		assert.equal(g.percepcao, "total");
		assert.match(await g.pedir(ana, "modo justo"), /só vale o que eu vejo/);
		assert.deepEqual([g.percepcao, g.ctx.corpo.percepcao, memoria.soVisto], ["justo", "justo", true]);
		assert.match(await g.pedir(ana, "status"), /sem raio-X \(modo justo\)\.$/);
		assert.equal((await g.retrato()).percepcao, "justo");
		await g.pedir(ana, "liga o raio-x");
		assert.deepEqual([g.percepcao, memoria.soVisto], ["total", false]);
	});
});

test("a IA nunca troca a percepção", async () => {
	const { cerebro } = cerebroFalso(async () => [{ tipo: "percepcao", percepcao: "total" }]);
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "será que você podia enxergar melhor as coisas");
		assert.equal(g.percepcao, "justo");
	}, { cerebro, percepcao: "justo" });
});

test("a ordem do dono sobrevive a religar, até alguém mudar o arquivo", () => {
	const memoria = new Memoria(":memory:");
	const abrir = (o: object) => new Gerente({ corpo: mundoVazio().corpo, memoria, jogo: new Jogo([], new Map(), new Map()), donos, ...o }).percepcao;
	assert.equal(abrir({}), "total");
	assert.equal(abrir({ percepcaoPadrao: "justo" }), "justo");
	memoria.guardar("percepcao", { valor: "total", padrao: "justo" });
	assert.equal(abrir({ percepcaoPadrao: "justo" }), "total");
	assert.equal(abrir({ percepcaoPadrao: "total" }), "total");
	assert.equal(abrir({ percepcaoPadrao: "justo" }), "justo");
	assert.equal(abrir({ percepcaoPadrao: "justo", percepcao: "total" }), "total");
	memoria.fechar();
});

test("sem /kill nem /tp: diz que só chega andando, e nenhum comando chega ao servidor", async () => {
	const { mundo, diario } = await (async () => {
		const diario: string[] = [];
		const mundo = await comGerente("ajudante", 0, async (m, g) => {
			await g.pedir(ana, "vem");
			await new Promise((ok) => setTimeout(ok, 1_500));
			await g.ctx.corpo.falar("/kill");
			await g.ctx.corpo.falar("/op Golem");
			assert.match(await g.pedir(ana, "status"), /Vida 20/);
			assert.ok(m.ditos.some((d) => /não vejo Ana daqui, e neste servidor só chego andando; estou em \(0 64 0\)/.test(d)), m.ditos.join("|"));
		}, { comandos: SEM, registrar: (t) => void diario.push(t) });
		return { mundo, diario };
	})();
	assert.deepEqual(mundo.ditos.filter((d) => d.startsWith("/")), []);
	assert.ok(diario.some((l) => l.includes("/op não vale")));
});

test("num servidor sem guard: usa /tp até em outro Golem, e desiste se o servidor recusar", async () => {
	const mundo = await comGerente("ajudante", 0, async (m, g) => {
		assert.equal(await g.pedir(ana, "dá um tp no Golem2"), "indo.");
		for (let i = 0; i < 60 && !m.ditos.includes("/tp Golem2"); i++) await new Promise((ok) => setTimeout(ok, 100));
		assert.ok(m.ditos.includes("/tp Golem2"), m.ditos.join("|"));
		m.avisar("Unknown or incomplete command. See below for error");
		await new Promise((ok) => setTimeout(ok, 1_500));
		assert.deepEqual([g.ctx.comandos?.tp, g.ctx.comandos?.kill], [false, true]);
		assert.match(await g.pedir(ana, "tp 0 200 0"), /ainda não entendo/);
	}, { comandos: { kill: true, tp: true, incerto: true } });
	assert.deepEqual(mundo.ditos.filter((d) => d.startsWith("/")), ["/tp Golem2"]);
});

test("nem com os comandos liberados sai outro além de /kill e /tp", async () => {
	const m = mundoVazio();
	const memoria = new Memoria(":memory:");
	const c = new CorpoLimitado(m.corpo, { memoria, comandos: { kill: true, tp: true }, recusei: () => {} });
	for (const t of ["/kill", "/tp Ana", "/kill @e", "/op Golem", "/gamemode creative", "/tp Ana 0 0 0", "/tp @p", "/tp 100", "/kill Ana", "/kill Golem2", "/tp Ana Beto", "/tp ~ ~ ~", "/tp 00000000-0000-3000-8000-000000000001", "/kill\n", "/minecraft:kill @a", "/tp Golem2", "oi"]) await c.falar(t);
	assert.deepEqual(m.ditos, ["/kill", "/tp Ana", "/tp Golem2", "oi"]);
	memoria.fechar();
});

test("na área de um dono não quebra, não põe, não abre, e por perto só anda", async () => {
	const m = mundoVazio();
	const idas: unknown[] = [];
	const memoria = new Memoria(":memory:");
	const dentro = new Proxy(m.corpo, { get: (alvo, nome: keyof Corpo) => (nome === "ir" ? async (_: unknown, o: unknown) => { idas.push(o); return true; } : alvo[nome]) });
	const c = new CorpoLimitado(dentro, { memoria, comandos: SEM, recusei: () => {} });
	await c.ir({ x: 30, y: 64, z: 0 }, { cavar: true });
	protegerDoPerfil(memoria, [{ dono: "vila", dimensao: "overworld", min: { x: 10, y: -64, z: -10 }, max: { x: 20, y: 320, z: 10 } }]);
	await c.ir({ x: 30, y: 64, z: 0 }, { cavar: true, alcance: 2 });
	await c.ir({ x: -30, y: 64, z: 0 }, { cavar: true });
	assert.deepEqual(idas, [{ cavar: true }, { cavar: false, empilhar: false, alcance: 2 }, { cavar: true }]);
	await c.quebrar({ x: 15, y: 64, z: 0 });
	assert.equal((await c.colocar({ x: 15, y: 64, z: 0 }, "dirt")).aceito, false);
	assert.deepEqual(m.acoes, []);
	await c.quebrar({ x: 5, y: 64, z: 0 });
	assert.deepEqual(m.acoes, ["quebrar"]);
	memoria.fechar();
});

test("área do arquivo não é liberada por frase", async () => {
	await comGerente("ajudante", 0, async (_, g, memoria) => {
		protegerDoPerfil(memoria, [{ dono: "vila do amigo", dimensao: "overworld", min: { x: -5, y: -64, z: -5 }, max: { x: 5, y: 320, z: 5 } }]);
		assert.match(await g.pedir(ana, "desprotege aqui"), /"vila do amigo", do arquivo de perfis/);
	});
});

test("sem o golem-guard, pedido com UUID é descartado", async () => {
	const m = mundoVazio();
	m.dizer("Ana", "vem");
	m.dizer("Ana", "vem", "a");
	assert.equal((await new CorpoSemGuard(m.corpo).ouvir()).length, 1);
});

test("o exemplo de perfis é válido", () => {
	const [[mundo, p]] = [...lerPerfis(readFileSync(join(import.meta.dirname, "../../../docs/perfis.exemplo.json"), "utf8"))] as [[string, NonNullable<ReturnType<typeof acharPerfil>>]];
	assert.deepEqual([p.percepcao, p.guard, p.comandos], ["justo", false, SEM]);
	assert.deepEqual(p.areas![0], { dono: "vila do amigo", dimensao: "overworld", min: { x: 100, y: -64, z: -40 }, max: { x: 180, y: 320, z: 60 } });
	assert.deepEqual(p.areas![1]!.min, { x: -20, y: 10, z: 0 });
	const perfis = new Map([[mundo, p]]);
	assert.equal(acharPerfil(perfis, mundo), p);
	assert.equal(acharPerfil(perfis, "outro"), undefined);
	assert.equal(acharPerfil(perfis, "outro", "Servidor do Amigo"), p);
	assert.throws(() => acharPerfil(perfis, "outro", "nenhum"), /não há perfil/);
});

test("erro no arquivo de perfis diz onde está", () => {
	const erro = (perfil: unknown, qual: RegExp) => assert.throws(() => lerPerfis(JSON.stringify({ m: perfil })), qual);
	erro({ percepçao: "justo" }, /m: não conheço "percepçao"/);
	erro({ percepcao: "raio-x" }, /m\.percepcao: use "total" ou "justo"/);
	erro({ comandos: { op: true } }, /m\.comandos: não conheço "op"/);
	erro({ guard: "não" }, /m\.guard: use true ou false/);
	erro({ donos: [] }, /pelo menos um dono/);
	erro({ donos: [{ nome: "Ana", uuid: "123" }] }, /donos\[0\]\.uuid/);
	erro({ areas: [{ nome: "a", de: [1, 2], ate: [1, 2, 3] }] }, /areas\[0\]/);
	erro({ areas: [{ nome: "a", de: [1.5, 2], ate: [1, 2] }] }, /areas\[0\]\.de/);
	erro({ areas: [{ nome: "a", dimensao: "nether", de: [1, 2], ate: [1, 2] }] }, /dimensao/);
	assert.throws(() => lerPerfis("{"), /JSON válido/);
});

test("os dois comandos valem com ou sem guard, a não ser que o perfil diga", () => {
	assert.deepEqual(comandosDe(true), { kill: true, tp: true });
	assert.deepEqual(comandosDe(false), { kill: true, tp: true, incerto: true });
	assert.deepEqual(comandosDe(false, { comandos: { kill: false } }), { kill: false, tp: true, incerto: true });
	assert.deepEqual(comandosDe(true, { comandos: { kill: false } }), { kill: false, tp: true });
});

test("parado demais e sem /kill, tenta sair cavando; com /kill, usa o comando", async (t) => {
	for (const kill of [false, true]) {
		const diario: string[] = [];
		let salto = 0;
		const real = Date.now;
		t.mock.method(Date, "now", () => real() + salto);
		const mundo = await comGerente("autonomo", 0, async (m) => {
			m.trocar.varrer = () => new Promise((ok) => setTimeout(() => ok({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }), 40));
			for (let i = 0; i < 90 && !diario.some((l) => l.startsWith("sem outra saída")); i++) {
				// Devagar o bastante para ele tentar os quatro lados entre um alarme e outro.
				salto += 6_000;
				await dormir(250);
			}
		}, { registrar: (l) => void diario.push(l), comandos: { kill, tp: kill } });
		t.mock.restoreAll();
		assert.ok(diario.includes(kill ? "sem outra saída: /kill" : "sem outra saída: cavando uma escada para cima"), diario.join("\n"));
		assert.equal(mundo.ditos.includes("/kill"), kill);
	}
});

test("onde a morte pode custar o inventário, cava antes; se já viu que não custa, usa o /kill", async (t) => {
	for (const perde of [undefined, false]) {
		const diario: string[] = [];
		let salto = 0;
		const real = Date.now;
		t.mock.method(Date, "now", () => real() + salto);
		await comGerente("autonomo", 0, async (m, g) => {
			if (perde !== undefined) g.ctx.memoria.guardar("perde-tudo-ao-morrer", perde);
			m.trocar.varrer = () => new Promise((ok) => setTimeout(() => ok({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }), 40));
			for (let i = 0; i < 90 && !diario.some((l) => l.startsWith("sem outra saída")); i++) {
				salto += 6_000;
				await dormir(250);
			}
		}, { registrar: (l) => void diario.push(l), comandos: { kill: true, tp: true, incerto: true } });
		t.mock.restoreAll();
		assert.equal(diario.find((l) => l.startsWith("sem outra saída")), perde === false ? "sem outra saída: /kill" : "sem outra saída: cavando uma escada para cima");
	}
});
