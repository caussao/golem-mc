import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Relevo } from "@golem/construcao";
import { Elos, Falha, mapaDe, reservaDaObra } from "@golem/habilidades";
import { projetoDoCampo } from "@golem/construcao";
import { Quadro } from "@golem/memoria";
import { chamarPorta, recadoAoChefe, SemContato } from "../src/cliente.ts";
import { lerTarefa, type RetratoDaEquipe, servicoDaNoite, type TarefaDeEquipe } from "../src/equipe.ts";
import type { Gerente } from "../src/gerente.ts";
import { abrirPorta } from "../src/porta.ts";
import { comGerente } from "./mundo.ts";

const erguer = (chave = "e1", obra = "v1/3"): TarefaDeEquipe => ({
	chave, texto: "casa 3", tipo: "erguer",
	vila: { obras: [{ dimensao: "overworld", min: { x: 50, y: 60, z: 50 }, max: { x: 60, y: 70, z: 60 } }], terras: [{ dimensao: "overworld", min: { x: 0, y: 0, z: 0 }, max: { x: 99, y: 90, z: 99 } }] },
	obra: {
		chave: obra, nome: "casa 3", dimensao: "overworld", origem: { x: 10, y: 64, z: 10 }, alicerce: [{ x: 0, y: -1, z: 0 }], chao: { x: 9, z: 9, largura: 3, alturas: Array<number>(9).fill(64) }, limpo: true,
		projeto: { nome: "casinha", estilo: "vila", tamanho: { x: 1, y: 2, z: 1 }, blocos: [{ x: 0, y: 0, z: 0, estado: "cobblestone" }], vazios: [{ x: 0, y: 1, z: 0 }], entrada: { x: 0, y: 1, z: 0, rumo: "south" } },
	},
});

function pastaDe(t: TestContext): string {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));
	return pasta;
}
async function ate(oque: string, pronto: () => Promise<boolean> | boolean, ms = 20_000): Promise<void> {
	for (const fim = Date.now() + ms; !(await pronto()); await dormir(30)) assert.ok(Date.now() < fim, `esperei demais: ${oque}`);
}

test("tarefa malfeita é recusada inteira, com o motivo", () => {
	assert.deepEqual(lerTarefa(JSON.parse(JSON.stringify(erguer()))), erguer());
	const com = (mudar: (t: any) => void) => { const t = structuredClone(erguer()); mudar(t); return () => lerTarefa(t); };
	assert.throws(com((t) => { t.tipo = "explodir"; }), /não sei fazer/);
	assert.throws(com((t) => { t.obra.projeto.blocos[0].x = 9; }), /fora do tamanho/);
	assert.throws(com((t) => { t.obra.projeto.blocos[0].estado = "oak planks; rm"; }), /inválido/);
	assert.throws(com((t) => { t.obra.projeto.blocos[0].y = 0.5; }), /inteiro/);
	assert.throws(com((t) => { t.obra.projeto.tamanho.x = 500; }), /inteiro|lado/);
	assert.throws(com((t) => { t.obra.origem = null; }), /objeto/);
	assert.throws(com((t) => { t.obra.chao.alturas.pop(); }), /retângulo/);
	assert.throws(com((t) => { t.chave = ""; }), /chave/);
	assert.throws(() => lerTarefa({ chave: "a", texto: "b", tipo: "juntar", item: "../x", quantidade: 1, baus: [] }), /id do jogo/);
	assert.throws(() => lerTarefa({ chave: "a", texto: "b", tipo: "olhar", centro: { x: 0, y: 0, z: 0 }, raio: 5000 }), /raio/);
	assert.throws(() => lerTarefa(null), /objeto/);
	const mina = structuredClone(erguer()) as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
	Object.assign(mina.obra, { campo: "mina", subsolo: [{ x: 1, z: 2, largura: 17, fundo: 11 }, { x: -6, z: 13, largura: 33, fundo: 96 }] });
	assert.deepEqual(lerTarefa(JSON.parse(JSON.stringify(mina))), mina);
	const curral = structuredClone(erguer()) as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
	Object.assign(curral.obra, { campo: "cercado", bicho: "sheep" });
	assert.deepEqual(lerTarefa(JSON.parse(JSON.stringify(curral))), curral);
	assert.throws(com((t) => { t.obra.campo = "cercado"; t.obra.bicho = "creeper"; }), /bicho não se cria/);
	assert.throws(com((t) => { t.obra.campo = "cratera"; }), /campo não existe/);
	assert.throws(com((t) => { t.obra.subsolo = [{ x: 0, z: 0, largura: 9999, fundo: 1 }]; }), /largura/);
});

/** Um gerente com a porta aberta de verdade. */
async function comPorta(t: TestContext, extras: Parameters<typeof comGerente>[3], roteiro: (a: { g: Gerente; ver(): Promise<RetratoDaEquipe>; mandar(corpo: unknown): Promise<unknown>; arquivo: string; memoria: Parameters<Parameters<typeof comGerente>[2]>[2] }) => Promise<void>) {
	const arquivo = join(pastaDe(t), "porta.json");
	return comGerente("ajudante", 0, async (_, g, memoria) => {
		const porta = await abrirPorta(g, { arquivo, porta: 0 });
		try {
			await roteiro({ g, memoria, arquivo, ver: () => chamarPorta(arquivo, "GET /equipe"), mandar: (c) => chamarPorta(arquivo, "POST /equipe", c) });
		} finally {
			await porta.fechar();
		}
	}, extras);
}

test("o chefe entrega uma obra pela porta, acompanha e sabe quando ficou pronta", async (t) => {
	let vezes = 0;
	let recebida: { limpo?: boolean | undefined; origem?: unknown } = {};
	await comPorta(t, {
		obras: {
			avancarObra: async (ctx, obra) => {
				recebida = { limpo: obra.limpo, origem: obra.origem };
				await ctx.respirar(50);
				obra.certos = ++vezes;
				obra.total = 3;
				return vezes < 3 ? "andou" : "pronto";
			},
		},
	}, async ({ g, ver, mandar, memoria }) => {
		const antes = await ver();
		assert.equal(antes.livre, true);
		assert.deepEqual(antes.sabe, ["erguer", "juntar", "olhar", "iluminar", "equipar", "cuidar", "arrumar", "dormir", "vistoriar", "mutirao", "morar"]);
		await mandar({ tarefa: erguer() });
		await mandar({ tarefa: erguer() });
		assert.equal((await ver()).livre, false);
		await ate("a obra", async () => (await ver()).entregas[0]?.estado === "pronto");
		const [e] = (await ver()).entregas;
		assert.deepEqual([e!.passos, e!.obra?.certos, e!.obra?.total, e!.obra?.limpo], [3, 3, 3, true]);
		assert.deepEqual(recebida, { limpo: true, origem: { x: 10, y: 64, z: 10 } });
		assert.equal(vezes, 3, "a mesma entrega duas vezes é um pedido só");
		assert.equal((memoria.guardado<unknown[]>("protegidas") ?? []).length, 1);
		assert.equal((await ver()).livre, true);
		await mandar({ soltar: "e1" });
		assert.deepEqual((await ver()).entregas, []);
		assert.equal(g.fila.itens.length, 0);
	});
});

test("cercado e mina da vila: a obra acaba com a cerca ou a casa, e o serviço fica para depois", async (t) => {
	const bichos: (string | undefined)[] = [];
	const subsolos: unknown[] = [];
	await comPorta(t, { obras: {
		avancarObra: async (ctx, o) => { await ctx.respirar(20); o.total = o.certos = 1; return "pronto"; },
		cuidarDoRebanho: async (ctx, o) => { await ctx.respirar(20); bichos.push(o.pedido.bicho); return "pronto"; },
		trabalharNaMina: async (ctx, o) => { await ctx.respirar(20); subsolos.push(o.subsolo); for (const g of o.mina!.galerias) g.fim = true; return "pronto"; },
	} }, async ({ g, ver, mandar }) => {
		const curral = erguer("c1", "v1/8") as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
		Object.assign(curral.obra, { campo: "cercado", bicho: "sheep", projeto: projetoDoCampo({ campo: "cercado", tamanho: "pequena" }) });
		const mina = erguer("m1", "v1/9") as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
		Object.assign(mina.obra, { campo: "mina", nome: "mina", subsolo: [{ x: 1, z: 2, largura: 17, fundo: 11 }], origem: { x: 30, y: 64, z: 10 } });
		// A boca da mina: um vão no piso, depois da entrada.
		mina.obra.projeto = { nome: "mina", estilo: "rustico", tamanho: { x: 3, y: 2, z: 5 }, blocos: [0, 1, 2].map((z) => ({ x: 1, y: 0, z, estado: "cobblestone" })), vazios: [0, 1, 2, 3].map((z) => ({ x: 1, y: 1, z })), entrada: { x: 1, y: 1, z: 0, rumo: "south" } };
		for (const [tarefa, chave] of [[curral, "c1"], [mina, "m1"]] as const) {
			await mandar({ tarefa });
			await ate("a obra", async () => (await ver()).entregas.find((e) => e.chave === chave)?.estado === "pronto");
		}
		assert.deepEqual([bichos, subsolos], [[], []], "sem trigo nem bicho por perto, a vila não para");
		for (const f of ["alimenta as ovelhas", "trabalha na mina"]) await g.pedir(g.donos[0]!, f);
		await ate("cuidar", () => bichos.length > 0 && subsolos.length > 0);
		assert.deepEqual([bichos[0], subsolos[0]], ["sheep", mina.obra.subsolo]);
	});
});

test("obra que não dá certo e obra pedida de volta: o chefe fica sabendo", async (t) => {
	let tentativas = 0;
	await comPorta(t, { obras: { avancarObra: async (ctx) => { tentativas++; await ctx.respirar(20); throw new Falha("não há pedra"); } } }, async ({ ver, mandar }) => {
		await mandar({ tarefa: erguer() });
		await ate("desistir", async () => (await ver()).entregas[0]?.estado === "falhou", 20_000);
		assert.match((await ver()).entregas[0]!.motivo!, /não há pedra/);
		await mandar({ tarefa: erguer("e2") });
		const n = tentativas;
		await ate("recomeçar", () => tentativas > n);
		await mandar({ soltar: "e2" });
		await ate("largar", async () => (await ver()).livre);
		assert.deepEqual((await ver()).entregas.map((e) => e.chave), ["e1"]);
	});
});

test("pedido cancelado por um dono volta para o chefe", async (t) => {
	await comPorta(t, { obras: { avancarObra: async (ctx) => { await ctx.respirar(50); return "andou"; } } }, async ({ g, ver, mandar }) => {
		await mandar({ tarefa: erguer() });
		await ate("começar", async () => (await ver()).entregas[0]!.passos > 0);
		await g.pedir(g.donos[0]!, "cancela");
		assert.deepEqual((await ver()).entregas.map((e) => [e.estado, e.motivo]), [["falhou", "cancelada por um dono"]]);
	});
});

test("dois Golems nunca erguem a mesma obra: quem chega depois devolve", async (t) => {
	const arquivo = join(pastaDe(t), "equipe.db");
	const outro = new Quadro(arquivo, "Outro");
	const quadro = new Quadro(arquivo, "Eu");
	assert.ok(outro.pegar(reservaDaObra("v1/3")));
	let mexeu = 0;
	await comPorta(t, { elos: new Elos(quadro), obras: { avancarObra: async () => { mexeu++; return "pronto"; } } }, async ({ ver, mandar }) => {
		await mandar({ tarefa: erguer() });
		await ate("recusar", async () => (await ver()).entregas[0]?.estado === "falhou");
		assert.match((await ver()).entregas[0]!.motivo!, /está com Outro/);
		assert.equal(mexeu, 0);
		outro.soltar(reservaDaObra("v1/3"));
		await mandar({ tarefa: erguer("e2") });
		await ate("fazer", async () => (await ver()).entregas.at(-1)?.estado === "pronto");
		assert.equal(outro.alheias().size, 0, "a reserva sai junto com a obra pronta");
	});
	quadro.fechar();
	outro.fechar();
});

test("olha o terreno em volta e devolve a quem planeja", async () => {
	const lado = 9;
	await comGerente("ajudante", 0, async (m, g) => {
		const bloco = (y: number) => ({ x: 0, y, z: 0, carregado: true, id: y > 63 ? "air" : "grass_block", estado: "", ar: y > 63, altura: y > 63 ? 0 : 1, dureza: 1 });
		// Cada coluna vem de cima para baixo, 23 blocos por vez.
		let i = 0;
		Object.defineProperty(g.ctx, "corpo", {
			value: new Proxy(m.corpo, { get: (alvo, nome) => nome === "blocos" ? async (ps: { y: number }[]) => { i++; return ps.map((p) => bloco(p.y)); } : (alvo as never)[nome as never] }),
		});
		g.equipe.receber({ chave: "o1", texto: "olhar", tipo: "olhar", centro: { x: 0, y: 64, z: 0 }, raio: 4 });
		await ate("olhar", async () => (await g.equipe.retrato()).entregas[0]?.estado === "pronto");
		const relevo: Relevo = (await g.equipe.retrato()).entregas[0]!.relevo!;
		assert.equal(relevo.colunas.length, lado * lado);
		assert.ok(relevo.colunas.every((c) => c.y === 63 && !c.ruim));
		assert.ok(i > 0);
		g.equipe.soltar("o1");
		assert.deepEqual((await g.equipe.retrato()).entregas, []);
	});
});

test("a ordem de ir para a cama já vale antes de começar: sem isso o guia do mutirão se enterra entre uma tarefa e outra", () => {
	const arrumar = { id: 1, tarefa: { tipo: "arrumar", baus: [] } }, dormir = { id: 2, tarefa: { tipo: "dormir", lugar: { cama: { x: 0, y: 64, z: 0 }, armar: [] } } }, sesta = { id: 3, tarefa: { tipo: "dormir" } };
	const qual = (itens: object[], fazendo?: number) => servicoDaNoite(itens as never, fazendo);
	assert.equal(qual([dormir]), dormir.tarefa);
	assert.equal(qual([arrumar, dormir], 1), dormir.tarefa);
	assert.equal(qual([arrumar, sesta], 1), arrumar.tarefa);
	assert.equal(qual([arrumar]), undefined);
});

test("arrumar os baús e dormir também são tarefas da equipe", () => {
	const arrumar = { chave: "v/a1", texto: "arrumar os baús", tipo: "arrumar", baus: [{ x: 1, y: 64, z: 2 }] };
	assert.deepEqual(lerTarefa(structuredClone(arrumar)), arrumar);
	assert.deepEqual(lerTarefa({ ...arrumar, soEsvaziar: true }), { ...arrumar, soEsvaziar: true });
	assert.deepEqual(lerTarefa({ chave: "v/d1", texto: "dormir", tipo: "dormir", sobra: 1 }), { chave: "v/d1", texto: "dormir", tipo: "dormir" });
	assert.throws(() => lerTarefa({ ...arrumar, baus: "todos" }), /baús/);
});

test("a porta da equipe exige o segredo, e só ela aceita pedido grande", async (t) => {
	await comPorta(t, { obras: { avancarObra: async (ctx) => { await ctx.respirar(100); return "andou"; } } }, async ({ arquivo, mandar }) => {
		const { readFile } = await import("node:fs/promises");
		const { endereco, token } = JSON.parse(await readFile(arquivo, "utf8")) as { endereco: string; token: string };
		const tentar = (rota: string, corpo: string, segredo?: string) => fetch(endereco + rota, { method: "POST", body: corpo, headers: { "content-type": "application/json", ...(segredo ? { authorization: `Bearer ${segredo}` } : {}) } }).then((r) => r.status);
		assert.equal(await tentar("/equipe", JSON.stringify({ tarefa: erguer() })), 401);
		assert.equal((await fetch(`${endereco}/equipe`)).status, 401);
		assert.equal(await tentar("/equipe", JSON.stringify({ tarefa: { tipo: "x" } }), token), 400);
		assert.equal(await tentar("/equipe", "{}", token), 400);
		const grande = erguer() as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
		grande.obra.projeto.vazios = Array.from({ length: 2000 }, () => ({ x: 0, y: 1, z: 0 }));
		await mandar({ tarefa: grande });
		assert.equal(await tentar("/pedir", JSON.stringify({ frase: "x".repeat(5000) }), token), 413);
	});
	await assert.rejects(chamarPorta(join(pastaDe(t), "nada.json"), "GET /equipe"), SemContato);
});

test("o que é para o chefe vai para o chefe, e só isso", async () => {
	for (const [frase, recado] of [
		["chefe, status", "status"], ["Chefe: faz uma vila com 6 casas", "faz uma vila com 6 casas"], ["o chefe para", "para"], ["chefe", "status"],
		["faz uma vila com 6 casas de abeto", "faz uma vila com 6 casas de abeto"], ["quero uma aldeia grande", "quero uma aldeia grande"], ["façam uma vila", "façam uma vila"],
		["faz uma casa perto da vila", undefined], ["vai pra vila", undefined], ["pega 6 ferros", undefined], ["chefes de cozinha", undefined],
	] as const) assert.equal(recadoAoChefe(frase), recado, frase);
	const levados: string[] = [];
	const m = await comGerente("ajudante", 300, async (mundo, g) => {
		mundo.dizer("Ana", "chefe, status");
		mundo.dizer("Intruso", "chefe, para");
		await ate("responder", () => mundo.ditos.length > 0);
		assert.equal(await g.pedir(g.donos[1]!, "faz uma vila com 2 casas"), "Beto: faz uma vila com 2 casas");
	}, { chefe: async (dono, frase) => { levados.push(frase); return `${dono.nome}: ${frase}`; } });
	assert.deepEqual(levados, ["status", "faz uma vila com 2 casas"]);
	assert.match(m.ditos[0]!, /Ana: status/);
});

test("os baús mudaram com ele na rua: a busca em curso já entrega no lugar novo", async (t) => {
	await comPorta(t, { obras: {} }, async ({ g, mandar, memoria }) => {
		await mandar({ tarefa: { chave: "j1", texto: "juntar carvão", tipo: "juntar", item: "coal", quantidade: 3, baus: [{ x: 5, y: 64, z: 5 }] } });
		const novos = [{ x: 40, y: 64, z: 5, outra: { x: 41, y: 64, z: 5 }, frente: "south" }, { x: 5, y: 64, z: 5 }];
		await mandar({ baus: novos });
		const t = g.fila.itens.find((x) => x.equipe === "j1")!.tarefa;
		assert.deepEqual(t.tipo === "abastecer" && t.baus, novos);
		assert.deepEqual(memoria.guardado("estoque da equipe"), novos);
	});
});

test("cuidar da plantação da vila: serve para quem não a fez, e volta como pronta", async (t) => {
	const cuidadas: (string | undefined)[] = [];
	await comPorta(t, { obras: { cuidarDaLavoura: async (ctx, o) => { await ctx.respirar(20); cuidadas.push(o.nome); return "pronto"; } } }, async ({ ver, mandar, memoria }) => {
		const base = erguer("p1", "v1/13") as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
		const tarefa = { chave: "p1", texto: "cuidar: plantação", tipo: "cuidar", vila: { ...base.vila!, baus: [{ x: 5, y: 64, z: 5 }] }, obra: { ...base.obra, nome: "plantação", campo: "plantacao", projeto: projetoDoCampo({ campo: "plantacao", tamanho: "media" }) } };
		assert.deepEqual(lerTarefa(JSON.parse(JSON.stringify(tarefa))), tarefa);
		await mandar({ tarefa });
		await ate("a colheita", async () => (await ver()).entregas[0]?.estado === "pronto");
		assert.deepEqual(cuidadas, ["plantação"]);
		assert.deepEqual(memoria.guardado("estoque da equipe"), [{ x: 5, y: 64, z: 5 }]);
		await mandar({ soltar: "p1" });
		await mandar({ tarefa: { ...tarefa, chave: "p2" } });
		await ate("a segunda", async () => (await ver()).entregas[0]?.estado === "pronto");
		assert.equal(cuidadas.length, 2);
	});
});

test("mochila quase cheia: antes de seguir o serviço ele vai aos baús da equipe; lotada, de mais longe", async () => {
	const foi = async (pilhas: number, longe: number) => {
		let guardando = false;
		await comGerente("ajudante", 0, async (m, g, memoria) => {
			memoria.guardar("estoque da equipe", [{ x: longe, y: 64, z: 0 }]);
			m.fixos.inventario = Array.from({ length: pilhas }, (_, espaco) => ({ espaco, item: "granite", quantidade: 64 }));
			// Andar leva tempo: dá para ver o que ele foi fazer.
			m.trocar.ir = () => dormir(100, false);
			await g.equipe.receber(lerTarefa({ chave: "j1", texto: "juntar carvão", tipo: "juntar", item: "coal", quantidade: 3, baus: [{ x: longe, y: 64, z: 0 }] }));
			for (let i = 0; i < 40 && !guardando; i++, await dormir(15)) guardando = (await g.equipe.retrato()).atividade === "guardando nos baús";
		});
		return guardando;
	};
	assert.deepEqual(await Promise.all([foi(31, 60), foi(12, 60), foi(31, 100), foi(35, 100), foi(35, 300)]), [true, false, false, true, false]);
});

test("serviço que gira sem mudar nada volta para o chefe com o motivo", async (t) => {
	await comPorta(t, { semProgresso: 300, obras: { cuidarDaLavoura: async (ctx) => { await ctx.respirar(20); ctx.registrar("arando de novo"); return "andou"; } } }, async ({ ver, mandar }) => {
		const base = erguer("p1", "v1/13") as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
		await mandar({ tarefa: { chave: "p1", texto: "cuidar: plantação", tipo: "cuidar", vila: { ...base.vila!, baus: [] }, obra: { ...base.obra, nome: "plantação", campo: "plantacao", projeto: projetoDoCampo({ campo: "plantacao", tamanho: "pequena" }) } } });
		await ate("a devolução", async () => (await ver()).entregas[0]?.estado === "falhou");
		assert.match((await ver()).entregas[0]!.motivo!, /sem mudar nada; o último: arando de novo/);
	});
});

test("bicho a mais no cercado é avanço: a viagem do segundo não volta para o chefe por demorar", async (t) => {
	let dentro = 0, voltas = 0;
	const cuidarDoRebanho: typeof import("@golem/habilidades").cuidarDoRebanho = async (ctx, o) => {
		await ctx.respirar(100);
		if (++voltas % 2 === 0) (o.bichos ??= {})[`b${++dentro}`] = 0;
		return dentro < 10 ? "andou" : "pronto";
	};
	await comPorta(t, { semProgresso: 1_500, obras: { cuidarDoRebanho } }, async ({ ver, mandar }) => {
		const base = erguer("p1", "v1/13") as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
		await mandar({ tarefa: { chave: "p1", texto: "cuidar: cercado", tipo: "cuidar", vila: { ...base.vila!, baus: [] }, obra: { ...base.obra, nome: "cercado", campo: "cercado", bicho: "cow", projeto: projetoDoCampo({ campo: "cercado", tamanho: "pequena" }) } } });
		await ate("o fim", async () => (await ver()).entregas[0]?.estado !== "fazendo");
		assert.equal((await ver()).entregas[0]!.estado, "pronto", (await ver()).entregas[0]!.motivo);
	});
});

test("o retrato leva ao chefe o que a equipe já viu em volta", async (t) => {
	await comPorta(t, {}, async ({ g, ver, memoria }) => {
		mapaDe(g.ctx).anotar("overworld", [{ cx: 4, cz: 0, y: 64, bioma: "beach", chao: { sand: 90 } }]);
		memoria.lembrar({ tipo: "acontecimento", chave: "explosao", dimensao: "overworld", x: 7.5, y: 64, z: -2.5 });
		assert.deepEqual((await ver()).explosoes?.map((x) => x.onde), [{ x: 7, y: 64, z: -3 }]);
		assert.match((await ver()).mapa!.join("\n"), /no chão, o mais perto: sand .*\nbiomas: beach/s);
	});
});
