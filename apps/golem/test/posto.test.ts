import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Tarefa } from "@golem/cerebro";
import type { Corpo, Pos } from "@golem/corpo";
import { ContextoVivo, Elos } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { Trabalho } from "../src/fila.ts";
import { porFazer, Posto, prejuizo } from "../src/posto.ts";
import { comGerente } from "./mundo.ts";

const LONGE = { x: 700, y: 64, z: 0 };
const juntar = (item: string, quantidade: number): Tarefa => ({ tipo: "abastecer", item, quantidade, baus: [] });
const trabalho = (tarefa: Tarefa): Trabalho => ({ id: 1, autor: { nome: "Ana", uuid: "a" }, texto: "o serviço", tarefa, via: "terminal", criado: 0, falhas: 0, meta: "quantidade" in tarefa ? Number(tarefa.quantidade) : 0 });

/** Golems de mentira no mesmo mundo: o `/tp` e o `/kill` só mudam de lugar, e o quadro é o de verdade. */
function mundo() {
	const pasta = mkdtempSync(join(tmpdir(), "posto-")), todos = new Map<string, Mentira>(), chat: string[] = [], ordem: string[] = [];
	class Mentira {
		readonly nome: string;
		onde: Pos;
		readonly cama: Pos;
		vivo = true;
		mortes = 0;
		trabalho: Trabalho | undefined;
		ocupado = false;
		/** Coleta longa: a vez não recomeça. */
		numaColeta = false;
		/** Vê que há alguém, mas não lê o nome. */
		nasFolhas = false;
		/** O servidor não o leva. */
		tpFalha = false;
		/** O que acontece com os outros no instante em que ele dá /kill. */
		aoMorrer: (() => void) | undefined;
		readonly diario: string[] = [];
		readonly quadro: Quadro;
		readonly elos: Elos;
		readonly posto: Posto;
		readonly ctx: ContextoVivo;
		#rodando: Promise<void> | undefined;
		constructor(nome: string, onde: Pos, tarefa?: Tarefa, pilhas = 34, resto: { fome?: number; mais?: { espaco: number; item: string; quantidade: number; desgaste?: number; resistencia?: number }[] } = {}) {
			this.nome = nome;
			this.onde = { ...onde };
			this.cama = { x: todos.size * 3, y: 64, z: 0 };
			this.trabalho = tarefa && trabalho(tarefa);
			this.quadro = new Quadro(join(pasta, "quadro.db"), nome);
			this.elos = new Elos(this.quadro);
			const inventario = Array.from({ length: pilhas }, (_, espaco) => ({ espaco, item: "gravel", quantidade: 64 })).concat(resto.mais ?? []);
			const outros = () => [...todos.values()].filter((o) => o !== this && o.vivo).map((o) => ({ uuid: `uuid de ${o.nome}`, nome: o.nome, tipo: "player", especie: "player", ...o.onde, vida: 20, distancia: Math.hypot(o.onde.x - this.onde.x, o.onde.z - this.onde.z) }));
			const respostas: Record<string, (...a: never[]) => unknown> = {
				estado: () => ({ ...this.onde, vida: 20, vidaMaxima: 20, fome: resto.fome ?? 20, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: 0 }),
				inventario: () => inventario, vestido: () => [], blocos: (ps: Pos[]) => ps.map((p) => ({ ...p, id: "air", ar: true, altura: 0, carregado: true, dureza: 0, estado: "air" })),
				entidades: (raio: number, especies: string[]) => (especies.includes("player") ? outros().filter((o) => o.distancia <= raio) : []), nomesAVista: () => (this.nasFolhas ? [] : outros()),
				navegacao: () => ({ ativa: false }), janela: () => ({ aberta: false, itens: [] }), ir: () => false,
				falar: (t: string) => {
					const quem = /^\/tp (\w+)$/.exec(t)?.[1];
					if (quem && !this.tpFalha) this.onde = { ...todos.get(quem)!.onde, x: todos.get(quem)!.onde.x + 1 };
					ordem.push(`${nome} ${quem ? `tp ${quem}` : "fala"}`);
					if (!quem) chat.push(`${nome}: ${t}`);
				},
			};
			const corpo = new Proxy({}, { get: (_, qual: string) => async (...a: never[]) => respostas[qual]?.(...a) }) as Corpo;
			this.ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo: new Jogo([], new Map(), new Map()), registrar: (t) => void this.diario.push(t), comandos: { kill: true, tp: true }, equipe: this.elos });
			this.ctx.memoria.guardar("cama", this.cama);
			this.posto = new Posto({
				ctx: this.ctx, elos: this.elos, trabalho: () => this.trabalho, ocupado: () => this.ocupado, servico: () => ({ lugares: [], leva: () => false }), obra: () => undefined,
				camaDeVolta: () => this.cama, interromper: (x) => this.ctx.interromper(x), atividade: () => {}, salvar: () => {},
				paraCasa: async () => { this.mortes++; ordem.push(`${nome} kill, ao lado de ${outros().filter((o) => o.distancia < 5).map((o) => o.nome).join()}`); this.onde = { ...this.cama }; this.aoMorrer?.(); return true; },
			});
			todos.set(nome, this);
			this.#rodando = this.#rodar();
		}
		async #rodar(): Promise<void> {
			while (this.vivo) {
				this.elos.estou({ ...this.onde, dimensao: "overworld" });
				this.quadro.renovar();
				this.posto.olhar();
				this.ctx.liberar();
				try {
					if (!(await this.posto.vez()) && this.trabalho && !this.numaColeta) await this.posto.talvezChamar(this.trabalho);
				} catch (x) { if ((x as Error).name !== "Interrompida") throw x; }
				await dormir(20);
			}
		}
		/** O programa dele fechou: para de renovar o que tinha. */
		async cair(): Promise<void> { this.vivo = false; await this.#rodando; }
	}
	const reservas = () => [...new Set([...todos.values()].filter((g) => g.vivo).flatMap((g) => [...g.quadro.alheias()].map(([k, de]) => `${de} ${k}`)))].filter((k) => k.includes("posto:"));
	const ate = async (ms: number, pronto: () => boolean) => { for (const fim = Date.now() + ms; Date.now() < fim && !pronto(); await dormir(50)); return pronto(); };
	return { Mentira, chat, ordem, reservas, ate, fechar: async () => { for (const g of todos.values()) { await g.cair(); await dormir(20); g.quadro.fechar(); } rmSync(pasta, { recursive: true, force: true }); } };
}

test("o de menor prejuízo segura o lugar, quem chamou só morre depois de vê-lo, volta até ele, e o colega retoma a tarefa que tinha", async () => {
	const m = mundo();
	try {
		const erguendo = { tipo: "construir", pedido: {} } as Tarefa;
		const b = new m.Mentira("Bia", { x: 10, y: 64, z: 0 }, { tipo: "arrumar", baus: [] }), c = new m.Mentira("Caio", { x: 10, y: 64, z: 5 }, erguendo);
		await dormir(100);
		const dela = b.trabalho, a = new m.Mentira("Alba", LONGE, juntar("oak_log", 64));
		assert.ok(await m.ate(25_000, () => b.mortes === 1 && b.posto.retrato() === undefined && a.posto.retrato() === undefined && m.reservas().length === 0), JSON.stringify([m.ordem, a.diario, b.diario, m.reservas()]));
		assert.deepEqual(m.ordem.filter((x) => !x.endsWith("fala")), ["Bia tp Alba", "Alba kill, ao lado de Bia", "Alba tp Bia", "Bia kill, ao lado de Alba"]);
		assert.ok(a.onde.x > 690 && b.onde.x < 10, JSON.stringify([a.onde, b.onde]));
		assert.equal(b.trabalho, dela);
		assert.equal(c.mortes, 0);
		assert.match(m.chat.join("\n"), /Alba: .*segura meu lugar\?[\s\S]*Bia: eu vou, Alba[\s\S]*Bia: cheguei[\s\S]*Alba: obrigado, Bia[\s\S]*Alba: voltei/);
	} finally { await m.fechar(); }
});

test("sem ninguém livre em casa, segue o serviço e não deixa chamado aberto", async () => {
	const m = mundo();
	try {
		const b = new m.Mentira("Bia", { x: 10, y: 64, z: 0 }, { tipo: "dormir" });
		await dormir(100);
		const a = new m.Mentira("Alba", LONGE, juntar("oak_log", 64));
		assert.ok(await m.ate(3_000, () => a.posto.esperando), "chamou");
		assert.equal(a.posto.ocupa, false, "enquanto espera, o corpo é do serviço");
		assert.ok(await m.ate(9_000, () => a.diario.some((l) => /ninguém livre/.test(l))));
		await dormir(1_500);
		assert.deepEqual([a.mortes, b.mortes, m.reservas().length, a.posto.esperando], [0, 0, 0, false]);
	} finally { await m.fechar(); }
});

test("um atalho do serviço trouxe para casa quem esperava: não dá /kill à toa", async () => {
	const m = mundo();
	try {
		const b = new m.Mentira("Bia", { x: 10, y: 64, z: 0 });
		await dormir(100);
		const a = new m.Mentira("Alba", LONGE, juntar("oak_log", 64));
		assert.ok(await m.ate(3_000, () => a.posto.esperando));
		a.onde = { x: 12, y: 64, z: 3 };
		assert.ok(await m.ate(15_000, () => !a.posto.esperando && b.posto.retrato() === undefined && m.reservas().length === 0), JSON.stringify([a.diario, b.diario, m.reservas()]));
		assert.equal(a.mortes, 0, m.ordem.join());
	} finally { await m.fechar(); }
});

test("quem não tem motivo, ou já está perto, ou quase acabou, não chama ninguém", async () => {
	const m = mundo();
	try {
		new m.Mentira("Bia", { x: 10, y: 64, z: 0 });
		await dormir(100);
		new m.Mentira("Leve", LONGE, juntar("oak_log", 64), 3);
		new m.Mentira("Perto", { x: 150, y: 64, z: 0 }, juntar("oak_log", 64));
		new m.Mentira("Fim", LONGE, juntar("oak_log", 5));
		await dormir(3_000);
		assert.deepEqual(m.ordem, []);
	} finally { await m.fechar(); }
});

/** Leva os dois até o meio: Bia no lugar, Alba em casa e ainda ocupada nos baús. */
async function noMeio(m: ReturnType<typeof mundo>, entao?: (b: InstanceType<ReturnType<typeof mundo>["Mentira"]>, a: InstanceType<ReturnType<typeof mundo>["Mentira"]>) => void) {
	const b = new m.Mentira("Bia", { x: 10, y: 64, z: 0 }, { tipo: "arrumar", baus: [] });
	await dormir(100);
	const a = new m.Mentira("Alba", LONGE, juntar("oak_log", 64));
	a.numaColeta = true;
	a.nasFolhas = true;
	if (entao) a.aoMorrer = () => entao(b, a);
	assert.ok(await m.ate(15_000, () => a.mortes === 1));
	return { a, b };
}

test("ferramenta no fim, só se em casa há outra e ali não há com que fazer; e fome sem comida: também chama", async () => {
	const m = mundo();
	try {
		new m.Mentira("Bia", { x: 10, y: 64, z: 0 }, { tipo: "dormir" });
		await dormir(100);
		const gasta = { espaco: 1, item: "stone_pickaxe", quantidade: 1, desgaste: 125, resistencia: 131 }, pedra = juntar("cobblestone", 64);
		const golem = (nome: string, resto: ConstructorParameters<typeof m.Mentira>[4], bau: boolean) => {
			const g = new m.Mentira(nome, LONGE, undefined, 2, resto);
			if (bau) {
				g.ctx.memoria.guardar("meus", ["3,64,3"]);
				g.ctx.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 3, y: 64, z: 3, dados: { itens: { iron_pickaxe: 1 } } });
			}
			g.trabalho = trabalho(pedra);
			return g;
		};
		const todos = [golem("Gasta", { mais: [gasta] }, true), golem("SemOutra", { mais: [gasta] }, false), golem("ComMadeira", { mais: [gasta, { espaco: 2, item: "oak_log", quantidade: 3 }] }, true), golem("Nova", { mais: [{ ...gasta, desgaste: 5 }] }, true), golem("Fome", { fome: 6, mais: [{ ...gasta, desgaste: 5 }] }, true)];
		await dormir(3_500);
		assert.deepEqual(todos.map((g) => /minha \w+ acabou|fiquei sem comida/.exec(g.diario.join())?.[0]), ["minha ferramenta acabou", undefined, undefined, undefined, "fiquei sem comida"]);
	} finally { await m.fechar(); }
});

test("quem segurava o lugar morre: quem foi em casa percebe, segue por conta própria, e nada fica reservado", async () => {
	const m = mundo();
	try {
		const { a, b } = await noMeio(m, (b) => { b.onde = { ...b.cama }; assert.equal(b.posto.morri(), true, "renasce em casa, e é lá que ele fica"); });
		assert.ok(await m.ate(10_000, () => !a.posto.ocupa && m.reservas().length === 0), JSON.stringify([a.diario, m.reservas()]));
		assert.ok(!m.ordem.includes("Alba tp Bia"), "não vai até quem já não está lá");
		assert.equal(b.posto.retrato(), undefined);
	} finally { await m.fechar(); }
});

test("quem foi em casa cai e não volta: o colega espera as reservas vencerem, e volta para casa", async (t) => {
	const m = mundo();
	let salto = 0;
	const real = Date.now;
	t.mock.method(Date, "now", () => real() + salto);
	try {
		const { a, b } = await noMeio(m);
		await a.cair();
		assert.notEqual(b.posto.retrato(), undefined);
		await dormir(600);
		assert.equal(b.mortes, 0, "um instante sem notícia não basta");
		for (let i = 0; i < 6; i++) { salto += 10_000; await dormir(200); }
		assert.ok(await m.ate(10_000, () => b.mortes === 1 && b.posto.retrato() === undefined), JSON.stringify(b.diario));
		assert.match(b.diario.join("\n"), /Alba não volta mais/);
	} finally { t.mock.restoreAll(); await m.fechar(); }
});

test("o chefe chama para a cama quem já ia voltar: ele fica, e o colega volta para dormir também", async () => {
	const m = mundo();
	try {
		const { a, b } = await noMeio(m, (_, a) => { a.tpFalha = true; });
		assert.ok(await m.ate(5_000, () => a.diario.some((l) => l.startsWith("em casa:"))));
		await dormir(500);
		assert.equal(a.posto.retrato()?.papel, "fora", "tenta voltar");
		a.trabalho = trabalho({ tipo: "dormir" });
		assert.ok(await m.ate(10_000, () => b.mortes === 1 && m.reservas().length === 0), JSON.stringify([a.diario, b.diario]));
		assert.deepEqual([a.posto.retrato(), a.onde.x < 20, m.ordem.includes("Alba tp Bia")], [undefined, true, true]);
	} finally { await m.fechar(); }
});

test("um dono chama no meio: larga o combinado na hora", async () => {
	const m = mundo();
	try {
		const { a, b } = await noMeio(m);
		b.ocupado = true;
		assert.ok(await m.ate(10_000, () => b.posto.retrato() === undefined && a.posto.retrato() === undefined && m.reservas().length === 0));
		assert.equal(b.mortes, 0);
	} finally { await m.fechar(); }
});

test("quem leva camas, vai dormir, ergue o dormitório ou está entregando não sai; o que falta conta o que já tem", () => {
	const sem = [juntar("white_bed", 2), { tipo: "dormir" }, { tipo: "equipar", itens: [], camas: [{ x: 0, y: 0, z: 0 }] }] as Tarefa[];
	for (const tarefa of sem) assert.equal(prejuizo({ tarefa }), undefined, tarefa.tipo);
	assert.equal(prejuizo({ tarefa: { tipo: "construir", pedido: {} }, texto: "dormitório" }), undefined);
	assert.equal(prejuizo({ tarefa: juntar("oak_log", 9), entregando: true }), undefined);
	assert.ok(prejuizo(undefined)! < prejuizo({ tarefa: juntar("oak_log", 9) })!);
	assert.equal(porFazer({ tarefa: juntar("oak_log", 100), meta: 110 }, new Map([["oak_log", 60]])), 50);
	assert.equal(porFazer({ tarefa: juntar("oak_log", 100), meta: 110, entregando: true }, new Map()), 0);
});

test("juntou tudo longe de casa: volta pelo /kill de sempre, sem chamar ninguém; no meio do serviço, não", async () => {
	for (const entregando of [true, false]) {
		const mundo = await comGerente("ajudante", 0, async (m, g) => {
			g.ctx.memoria.guardar("cama", { x: 500, y: 64, z: 0 });
			m.fixos.inventario = [{ espaco: 0, item: "oak_log", quantidade: entregando ? 40 : 4 }];
			g.equipe.receber({ chave: "a", tipo: "juntar", texto: "juntar madeira", item: "oak_log", quantidade: 32, baus: [{ x: 500, y: 64, z: 3 }] });
			for (let i = 0; i < 20 && !m.ditos.includes("/kill"); i++) await dormir(100);
		}, { comandos: { kill: true, tp: true } });
		assert.equal(mundo.ditos.includes("/kill"), entregando);
	}
});
