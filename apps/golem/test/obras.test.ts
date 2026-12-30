import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { type Ordem, SemIA } from "@golem/cerebro";
import type { Planta, Projeto } from "@golem/construcao";
import { Falha, Morreu } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import type { Gerente } from "../src/gerente.ts";
import type { Ferramentas } from "../src/obras.ts";
import { cerebroFalso, comGerente, donos } from "./mundo.ts";

const [ana, beto] = donos as [typeof donos[0], typeof donos[0]];
const projeto = (nome: string, lado = 3): Projeto => ({
	nome, estilo: "cabana", tamanho: { x: lado, y: 3, z: 3 }, vazios: [], entrada: { x: 1, y: 0, z: 0, rumo: "north" },
	blocos: Array.from({ length: 10 }, (_, x) => ({ x, y: 0, z: 0, estado: "oak_planks" })),
});
const planta = (nome: string): Planta => ({ nome, estilo: "cabana", paleta: {}, elementos: [] });

/** Uma obra de 10 blocos que põe um por vez. A de tamanho médio sai larga e precisa de aprovação. */
function ferramentas(extras: Partial<Ferramentas> = {}, ms = 30) {
	const anotado = { passos: 0, terrenos: 0 };
	const f: Partial<Ferramentas> = {
		plantaDoEstilo: (p) => planta(p.tamanho === "media" ? "larga" : "do estilo"),
		gerar: (p) => projeto(p.nome, p.nome === "larga" ? 25 : 3), validar: () => [],
		escolherTerreno: async (_, p, perto) => { anotado.terrenos++; return { projeto: p, origem: { x: perto.x + 5, y: perto.y, z: perto.z }, alicerce: [], chao: { x: 0, z: 0, largura: 1, alturas: [64] } }; },
		avancarObra: async (ctx, obra, meios) => {
			anotado.passos++;
			await ctx.respirar(ms);
			obra.total = 10;
			obra.certos = Math.min(10, (obra.certos ?? 0) + 1);
			meios.salvar();
			return obra.certos === 10 ? "pronto" : "andou";
		},
		...extras,
	};
	return { obras: f, anotado };
}
async function ate(condicao: () => boolean | Promise<boolean>, oque: string, prazo = 8000): Promise<void> {
	for (const fim = Date.now() + prazo; !(await condicao()); await dormir(30)) if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oque}`);
}
const fase = async (g: Gerente, i = 0) => (await g.retrato()).obras[i]?.fase;
const LIVRE = "ô xablau, aquilo lá";

test("o lugar pedido chega ao terreno, e quem pediu fica sabendo quando não há", async () => {
	const pedidos: unknown[] = [];
	const avisos: string[] = [];
	const { obras } = ferramentas();
	const escolher = obras.escolherTerreno!;
	obras.escolherTerreno = async (c, p, perto, lugar) => { pedidos.push(lugar); return { ...await escolher(c, p, perto, lugar), semLugar: true }; };
	await comGerente("ajudante", 0, async (_, g) => {
		g.avisos((a) => { if (a.tipo === "fala") avisos.push(a.texto); });
		assert.match(await g.pedir(ana, "faz uma cabana na beira do lago"), /projeto/);
		await ate(async () => await fase(g) === "pronta", "terminar");
		await ate(() => avisos.some((a) => a.includes("não achei onde pôr a obra na beira da água")), "avisar");
		assert.equal(avisos.filter((a) => a.includes("não achei onde pôr")).length, 1, avisos.join("\n"));
		assert.deepEqual(pedidos, ["agua"]);
	}, { obras });
});

test("rústico: a casa pronta não passa pela IA, e duas seguidas saem diferentes", async () => {
	const pedidos: (string | undefined)[] = [];
	const { obras } = ferramentas({ plantaDoEstilo: (p) => { pedidos.push(p.modelo); return planta("do estilo"); } });
	const { cerebro } = cerebroFalso(async () => [], undefined, async () => assert.fail("não devia chamar a IA"));
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "faz uma casa rústica");
		await ate(async () => await fase(g) === "pronta", "terminar a primeira");
		await g.pedir(ana, "faz uma casa rústica");
		await ate(async () => (await g.retrato()).obras.filter((o) => o.fase === "pronta").length === 2, "terminar a segunda");
		assert.deepEqual(pedidos, ["lenhador", "pastor"]);
	}, { obras, cerebro });
});

test("sem IA: projeta pelo estilo, ergue, avisa e lembra onde ficou", async () => {
	const { obras } = ferramentas();
	const avisos: string[] = [];
	await comGerente("ajudante", 0, async (_, g, memoria) => {
		g.avisos((a) => { if (a.tipo === "fala") avisos.push(a.texto); });
		assert.match(await g.pedir(ana, "faz uma cabana de carvalho"), /projeto/);
		await ate(async () => (await g.retrato()).obras[0]?.porcento !== undefined, "erguer");
		assert.match(await g.pedir(ana, "status"), /cabana de carvalho: erguendo \(\d+%\)/);
		await ate(async () => await fase(g) === "pronta", "terminar");
		const [o] = (await g.retrato()).obras;
		assert.deepEqual([o!.nome, o!.dono, o!.porcento, o!.pedido], ["cabana de carvalho", "Ana", 100, undefined]);
		assert.ok(avisos.some((a) => a.startsWith("pronto: faz uma cabana de carvalho.") && a.includes("100%")), avisos.join("\n"));
		assert.match(await g.pedir(beto, "onde fica a cabana?"), /cabana de carvalho: em \(6 64 0\)/);
		assert.match(await g.pedir(beto, "onde fica a casa?"), /cabana de carvalho/);
		assert.equal(memoria.todos("construcao").length, 1);
		assert.equal(g.fila.itens.length, 0);
	}, { obras });
});

test("sem nenhuma árvore na memória, olha em volta antes de escolher a madeira", async () => {
	let madeira: string | undefined;
	const { obras } = ferramentas({ completar: (p, m) => { madeira = m; return { estilo: "cabana", tamanho: "pequena", madeira: m!, parede: "planks", andares: 1, ...p }; } });
	await comGerente("ajudante", 0, async (mundo, g) => {
		const abeto = (x: number) => ({ x, y: 64, z: 3, id: "spruce_log", exposto: true });
		mundo.trocar.varrer = () => ({ dimensao: "overworld", raio: 7, pedacos: [], pontos: [], achados: [abeto(3), abeto(9), { ...abeto(4), id: "oak_log" }] });
		await g.pedir(ana, "faz uma cabana");
		await ate(() => madeira !== undefined, "projetar");
		assert.equal(madeira, "spruce");
	}, { obras });
});

test("obra grande espera a palavra de quem pediu; os outros pedidos andam", async () => {
	const { obras, anotado } = ferramentas();
	const m = await comGerente("ajudante", 0, async (mundo, g) => {
		await g.pedir(beto, "marca aqui como mina");
		mundo.dizer("Beto", "faz uma torre média");
		await ate(async () => await fase(g) === "esperando-ok", "esperar a aprovação");
		assert.equal(anotado.passos, 0);
		// A fala sai no chat um pouco depois.
		await ate(() => mundo.ditos.some((d) => d.startsWith("Beto, o projeto está pronto")), "avisar o Beto");
		await g.pedir(ana, "vai pra mina");
		await ate(() => g.fila.itens.length === 1, "o pedido de Ana passar na frente");
		assert.match(await g.pedir(ana, "fila"), /esperando aprovação/);
		const [o] = (await g.retrato()).obras;
		assert.deepEqual(o!.faltam, { oak_planks: 10 });
		assert.ok(o!.previa);
		// Um "ok" solto da Ana não vale para a obra do Beto; o número vale, porque ela é a principal.
		await g.pedir(ana, "ok");
		assert.equal(await fase(g), "esperando-ok");
		assert.match(await g.pedir(ana, `aprova ${o!.pedido}`), /aprovada: torre/);
		await ate(async () => await fase(g) === "pronta", "terminar");
	}, { obras });
	assert.ok(m.ditos.some((d) => d.startsWith("Beto, o projeto está pronto: torre, 25 por 3") && d.includes("10 tábuas de carvalho")), m.ditos.join("\n"));
});

test("o projeto grande é mostrado e aprovado enquanto outra obra sobe", async () => {
	const { obras, anotado } = ferramentas({}, 250);
	const m = await comGerente("ajudante", 0, async (mundo, g) => {
		await g.pedir(ana, "faz uma cabana");
		await ate(() => anotado.passos >= 1, "erguer a primeira");
		mundo.dizer("Beto", "faz uma torre média");
		await ate(() => mundo.ditos.some((d) => d.startsWith("Beto, o projeto está pronto")), "avisar o Beto");
		const deBeto = async () => (await g.retrato()).obras.find((o) => o.dono === "Beto");
		assert.equal((await deBeto())!.fase, "esperando-ok");
		assert.equal(anotado.terrenos, 1);
		assert.match(await g.pedir(beto, "pode construir"), /aprovada: torre\. Começo depois do pedido de Ana/);
		assert.equal((await g.retrato()).obras.find((o) => o.dono === "Ana")!.fase, "erguendo");
		await ate(async () => (await deBeto())!.fase === "pronta", "terminar as duas", 15_000);
		assert.equal(anotado.terrenos, 2);
	}, { obras });
	assert.equal(m.ditos.filter((d) => d.includes("o projeto está pronto")).length, 1);
});

test("aprovada e cancelada antes de ter lugar, é esquecida", async () => {
	const { obras, anotado } = ferramentas({}, 250);
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "faz uma cabana");
		await ate(() => anotado.passos >= 1, "erguer a primeira");
		await g.pedir(beto, "faz uma torre média");
		await ate(async () => (await g.retrato()).obras.some((o) => o.fase === "esperando-ok"), "projeto");
		await g.pedir(beto, "pode construir");
		assert.equal(await g.pedir(beto, "cancela 2"), "cancelei #2.");
		assert.equal((await g.retrato()).obras.length, 1);
	}, { obras });
});

test("o aviso que não saiu, ou que o programa fechou antes de dar, sai uma vez só", async () => {
	const memoria = new Memoria(":memory:");
	const { obras } = ferramentas();
	// O corpo não consegue falar na primeira vez.
	const mudo = await comGerente("ajudante", 0, async (mundo, g) => {
		mundo.trocar.falar = () => { throw new Error("sem chat"); };
		mundo.dizer("Beto", "faz uma torre média");
		await ate(async () => await fase(g) === "esperando-ok", "projeto");
		await dormir(500);
	}, { obras, memoria });
	assert.equal(mudo.ditos.length, 0);
	const contar = async () => (await comGerente("ajudante", 1500, async () => {}, { obras, memoria })).ditos.filter((d) => d.startsWith("Beto, o projeto está pronto")).length;
	assert.deepEqual([await contar(), await contar()], [1, 0]);
	memoria.fechar();
});

test("uma obra salva pela versão anterior, já com terreno, não é avisada de novo e pode ser aprovada", async () => {
	const memoria = new Memoria(":memory:");
	const { obras, anotado } = ferramentas();
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "faz uma torre média");
		await ate(() => memoria.guardado<{ avisada?: boolean }>("obra:1")?.avisada === true, "avisar");
	}, { obras, memoria });
	const { avisada: _, ...velha } = memoria.guardado<Record<string, unknown>>("obra:1")!;
	memoria.guardar("obra:1", { ...velha, origem: { x: 9, y: 64, z: 9 } });
	const m = await comGerente("ajudante", 0, async (__, g) => {
		await dormir(800);
		assert.match(await g.pedir(ana, "pode construir"), /Começando/);
		await ate(async () => await fase(g) === "pronta", "terminar");
	}, { obras, memoria });
	assert.ok(!m.ditos.some((d) => d.includes("o projeto está pronto")));
	assert.equal(anotado.terrenos, 0);
	memoria.fechar();
});

test("só o dono da obra ou o principal aprova, e só obra que espera", async () => {
	const { obras, anotado } = ferramentas();
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "faz uma torre média");
		await ate(async () => await fase(g) === "esperando-ok", "esperar");
		assert.match(await g.pedir(beto, "aprova 1"), /essa obra é de Ana/);
		await g.pedir(beto, "pode construir");
		assert.equal(await fase(g), "esperando-ok");
		assert.match(await g.pedir(ana, "aprova 7"), /não é uma obra/);
		await g.pedir(beto, "faz uma casa média");
		await ate(async () => (await g.retrato()).obras.filter((o) => o.fase === "esperando-ok").length === 2, "as duas");
		assert.match(await g.pedir(ana, "ok"), /aprovada: torre/);
		assert.match(await g.pedir(ana, "aprova 1"), /já foi aprovada/);
		await ate(() => anotado.passos > 0, "começar");
	}, { obras });
});

test("a IA projeta sem travar o corpo, e a palavra dela não aprova nada", async () => {
	const { obras } = ferramentas();
	let frase = "";
	const { cerebro } = cerebroFalso(async () => [{ tipo: "aprovar" }] as Ordem[], undefined, async (p) => { frase = p.frase; await dormir(900); return planta("larga"); });
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "marca aqui como mina");
		await g.pedir(ana, "faz uma cabana");
		await g.pedir(beto, "vai pra mina");
		await ate(() => g.fila.itens.length === 1, "o outro pedido andar", 800);
		assert.equal(await fase(g), "projetando");
		await ate(async () => await fase(g) === "esperando-ok", "projeto");
		assert.equal(frase, "faz uma cabana");
		await g.pedir(ana, LIVRE);
		assert.equal(await fase(g), "esperando-ok");
	}, { obras, cerebro });
});

test("IA fora do ar ou com projeto ruim: o estilo pronto assume", async () => {
	for (const projetar of [async () => { throw new SemIA("teto"); }, async () => planta("torta")]) {
		const { obras } = ferramentas({ validar: (p) => (p.nome === "torta" ? ["sem porta"] : []) });
		const { cerebro } = cerebroFalso(async () => [], undefined, projetar);
		await comGerente("ajudante", 0, async (_, g, memoria) => {
			await g.pedir(ana, "faz uma cabana");
			await ate(async () => await fase(g) === "pronta", "terminar");
			assert.equal(memoria.guardado<{ desenho: string }>("obra:1")!.desenho, "estilo");
		}, { obras, cerebro });
	}
});

test("nenhum projeto serve: avisa e larga, sem tentar para sempre", async () => {
	const { obras } = ferramentas({ validar: () => ["sem telhado"] });
	const m = await comGerente("ajudante", 0, async (mundo, g) => {
		mundo.dizer("Ana", "faz uma cabana");
		await ate(() => mundo.ditos.some((d) => d.includes("sem telhado")), "avisar");
		assert.equal((await g.retrato()).obras.length, 0);
	}, { obras });
	assert.ok(m.ditos.some((d) => /^Ana, não consegui/.test(d)));
});

test("cancelar no meio deixa a obra parada, e ela pode ser retomada pelo nome", async () => {
	const { obras, anotado } = ferramentas({}, 200);
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "faz uma cabana");
		await ate(() => anotado.passos >= 3, "erguer um pouco");
		assert.match(await g.pedir(ana, "cancela"), /cancelei #1\. A obra \(cabana\) ficou parada em \d+%.*"termina a cabana"/);
		assert.equal(await fase(g), "parada");
		assert.match(await g.pedir(beto, "termina a cabana"), /é de Ana/);
		assert.match(await g.pedir(ana, "conserta a torre"), /não lembro/);
		await g.pedir(ana, "termina a cabana");
		assert.match(await g.pedir(ana, "conserta a cabana"), /já está na fila/);
		await ate(async () => await fase(g) === "pronta", "terminar");
		assert.equal(anotado.terrenos, 1);
		// Reparo cancelado não vira obra parada.
		await g.pedir(ana, "conserta a casa");
		await g.pedir(ana, "cancela");
		assert.equal(await fase(g), "pronta");
	}, { obras });
});

test("cancelar antes de começar esquece a obra e corta a IA", async () => {
	const { obras } = ferramentas();
	let chamada = false;
	let cortada = false;
	const { cerebro } = cerebroFalso(async () => [], undefined, (_, sinal) => new Promise((__, falha) => { chamada = true; sinal!.addEventListener("abort", () => { cortada = true; falha(new SemIA("prazo")); }); }));
	await comGerente("ajudante", 100, async (_, g, memoria) => {
		await g.pedir(ana, "faz uma cabana");
		await ate(() => chamada, "a IA começar o projeto");
		assert.equal(await g.pedir(ana, "cancela 1"), "cancelei #1.");
		assert.equal((await g.retrato()).obras.length, 0);
		assert.equal(memoria.guardado("obra:1"), null);
	}, { obras, cerebro });
	assert.ok(cortada);
});

test("fechar o programa no meio não perde a obra nem paga outro projeto", async () => {
	const memoria = new Memoria(":memory:");
	const { obras, anotado } = ferramentas({}, 100);
	let projetos = 0;
	const { cerebro } = cerebroFalso(async () => [], undefined, async () => { projetos++; return planta("larga"); });
	const opcoes = { obras, cerebro, memoria };
	try {
		await comGerente("ajudante", 0, async (_, g) => {
			await g.pedir(ana, "faz uma cabana");
			await ate(async () => await fase(g) === "esperando-ok", "projeto");
		}, opcoes);
		await comGerente("ajudante", 0, async (_, g) => {
			assert.equal(await fase(g), "esperando-ok");
			await g.pedir(ana, "pode construir");
			await ate(() => anotado.passos >= 3, "erguer um pouco");
		}, opcoes);
		await comGerente("ajudante", 0, async (_, g) => {
			await ate(async () => await fase(g) === "pronta", "terminar");
		}, opcoes);
	} finally {
		memoria.fechar();
	}
	assert.deepEqual([projetos, anotado.terrenos], [1, 1]);
});

test("obra aguenta vários tropeços seguidos, mas não infinitos", async () => {
	let vez = 0;
	const aosTropecos = ferramentas({
		avancarObra: async (_, obra) => {
			vez++;
			if (vez === 3) throw new Morreu("morri");
			if (vez % 6 !== 0) throw new Falha("escorreguei");
			obra.total = 2;
			obra.certos = vez / 6;
			return obra.certos === 2 ? "pronto" : "andou";
		},
	});
	await comGerente("ajudante", 0, async (_, g) => {
		await g.pedir(ana, "faz uma cabana");
		await ate(async () => await fase(g) === "pronta", "terminar", 15_000);
	}, { obras: aosTropecos.obras });

	const semSaida = ferramentas({ avancarObra: async () => { throw new Falha("não dá"); } });
	const m = await comGerente("ajudante", 0, async (mundo, g) => {
		mundo.dizer("Ana", "faz uma cabana");
		await ate(() => g.fila.itens.length === 1, "entrar");
		await ate(() => g.fila.itens.length === 0, "desistir", 15_000);
		assert.equal(await fase(g), "parada");
		await dormir(200);
	}, { obras: semSaida.obras });
	assert.ok(m.ditos.some((d) => /não consegui: faz uma cabana\. Motivo: não dá\. A obra \(cabana\) ficou parada/.test(d)), m.ditos.join("\n"));
});

test("com fome e sem comida, procura o que comer sem culpar a obra", async () => {
	const { obras, anotado } = ferramentas();
	await comGerente("ajudante", 0, async (mundo, g) => {
		mundo.trocar.estado = () => ({ ...mundo.fixos.estado as object, fome: 8 });
		await g.pedir(ana, "faz uma cabana");
		await ate(() => mundo.acoes.length > 0, "sair para caçar");
		assert.equal(anotado.passos, 0);
		assert.equal(g.fila.itens[0]!.falhas, 0);
		// Não há comida em lugar nenhum: a obra continua mesmo assim.
		await ate(async () => await fase(g) === "pronta", "terminar", 60_000);
	}, { obras });
});

test("lugar pedido que ele não conhece é recusado na hora", async () => {
	const { obras } = ferramentas();
	const { cerebro } = cerebroFalso(async () => [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido: {}, onde: "clareira" } }]);
	await comGerente("ajudante", 0, async (_, g) => {
		assert.match(await g.pedir(ana, LIVRE), /não sei onde fica clareira/);
		assert.equal(g.fila.itens.length, 0);
		await g.pedir(ana, "marca aqui como clareira");
		await g.pedir(ana, "faz uma cabana na clareira");
		assert.equal(g.fila.itens.length, 1);
	}, { obras, cerebro });
});

test("com os estilos e o desenho de verdade, há prévia", async () => {
	const { obras } = ferramentas();
	const { plantaDoEstilo: _, gerar: __, validar: ___, ...resto } = obras;
	await comGerente("ajudante", 0, async (____, g) => {
		await g.pedir(ana, "faz uma cabana pequena");
		await ate(async () => (await g.retrato()).obras[0]?.previa !== undefined, "projeto");
		const png = g.previa(1, "nordeste")!;
		assert.equal(png.toString("latin1", 1, 4), "PNG");
		assert.equal(g.previa(1, "nordeste"), png, "a mesma imagem, sem desenhar de novo");
		assert.equal(g.previa(9, "planta"), undefined);
	}, { obras: resto });
});

test("luz: volta que não rendeu nada não se repete, e a que rendeu entrega dizendo o que sobrou", async () => {
	for (const [certos, medidas, esperado] of [[0, 2, "parada"], [9, 5, "pronta"]] as const) {
		let mediu = 0;
		const { obras } = ferramentas({
			prepararLuz: async () => {
				mediu++;
				const p = projeto("tochas");
				return { tochas: 10, escuros: 40, semJeito: 0, obra: { projeto: { ...p, blocos: p.blocos.map((b) => ({ ...b, estado: "torch" })) }, origem: { x: 0, y: 64, z: 0 }, alicerce: [], chao: { x: 0, z: 0, largura: 1, alturas: [64] } } };
			},
			avancarObra: async (ctx, obra) => { await ctx.respirar(5); obra.total = 10; obra.certos = certos; return "pronto"; },
		});
		const avisos: string[] = [];
		const m = await comGerente("ajudante", 0, async (_, g) => {
			g.avisos((a) => { if (a.tipo === "fala") avisos.push(a.texto); });
			await g.pedir(ana, "ilumina aqui");
			await ate(async () => await fase(g) === esperado, `ficar ${esperado}`, 20_000);
		}, { obras });
		if (esperado === "pronta") {
			assert.equal(mediu, medidas);
			assert.ok([...avisos, ...m.ditos].some((d) => /sobram 40 pontos escuros/.test(d)), [...avisos, ...m.ditos].join("\n"));
		} else {
			assert.ok([...avisos, ...m.ditos].some((d) => /não consegui chegar a nenhum dos 10 lugares/.test(d)), `${mediu}: ${[...avisos, ...m.ditos].join("\n")}`);
		}
	}
});
