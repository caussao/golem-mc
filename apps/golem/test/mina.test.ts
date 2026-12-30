import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Ordem } from "@golem/cerebro";
import type { PedidoDeObra } from "@golem/construcao";
import { comecarMina, minaAcabada } from "@golem/habilidades";
import type { Jogo } from "@golem/planejador";
import { combinaComObra } from "../src/lugares.ts";
import { nomeDaObra } from "../src/nomes.ts";
import type { Ferramentas } from "../src/obras.ts";
import { lerOrdem } from "../src/ordens.ts";
import { descreverTarefa } from "../src/tarefas.ts";
import { comGerente, donos } from "./mundo.ts";

const jogo = { conhece: (i: string) => ["raw_iron", "iron_ore", "iron_ingot", "coal", "diamond"].includes(i) } as unknown as Jogo;
const [ana] = donos as [typeof donos[0]];
const fazer = (pedido: PedidoDeObra): Ordem[] => [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido } }];
const CUIDAR: Ordem[] = [{ tipo: "trabalho", tarefa: { tipo: "cuidar", de: "mina" } }];
const AUMENTAR: Ordem[] = [{ tipo: "trabalho", tarefa: { tipo: "cuidar", de: "mina", aumentar: true } }];

test("fazer, trabalhar e aumentar a mina em português comum", () => {
	for (const [frase, pedido] of [
		["faz uma mina", {}], ["faz uma mineradora", {}], ["constrói uma mina rústica", {}], ["quero uma mina aqui", {}], ["Golem, faz uma mina pra mim, por favor", {}],
		["faz uma mina de ferro", {}], ["cava uma mina aqui perto", {}], ["abre uma mina pra ter ferro sempre", {}], ["faz uma mina com uma casinha rústica em cima", {}],
		["faz uma mina grande de abeto", { tamanho: "grande", madeira: "spruce" }], ["faz uma minazinha", { tamanho: "pequena" }], ["constrói uma pequena mina", { tamanho: "pequena" }],
	] as [string, PedidoDeObra][]) assert.deepEqual(lerOrdem(frase, jogo), fazer({ campo: "mina", ...pedido }), frase);
	for (const f of ["trabalha na mina", "vai trabalhar na mina", "vai minerar na mina", "minera na mina", "cava na mina", "cuida da mina", "cuida da nossa mineradora", "trabalha um pouco na mina"]) assert.deepEqual(lerOrdem(f, jogo), CUIDAR, f);
	for (const f of ["aumenta a mina", "aumenta mais a mina", "alonga os corredores da mina", "amplia a mineradora"]) assert.deepEqual(lerOrdem(f, jogo), AUMENTAR, f);
	assert.deepEqual(lerOrdem("conserta a mina", jogo), [{ tipo: "trabalho", tarefa: { tipo: "reparar", nome: "mina" } }]);
});

test("a mina não rouba as frases de minério nem de lugar", () => {
	const obter = lerOrdem("minera 6 ferros", jogo)?.[0];
	assert.ok(obter?.tipo === "trabalho" && obter.tarefa.tipo === "obter" && obter.tarefa.quantidade === 6);
	assert.deepEqual(lerOrdem("vai pra mina", jogo), [{ tipo: "trabalho", tarefa: { tipo: "ir", lugar: "mina" } }]);
	assert.deepEqual(lerOrdem("lembra daqui como mina velha", jogo), [{ tipo: "marcar", nome: "mina velha" }]);
	assert.deepEqual(lerOrdem("esquece a mina velha", jogo), [{ tipo: "esquecer", nome: "mina velha" }]);
	// Sem dizer o quê, ou sobre a mina de outro nome, é assunto para a IA.
	for (const f of ["vai minerar", "minera", "trabalha na mina velha", "faz uma mina de chocolate", "faz uma mina no fundo do mar", "aumenta a casa"]) assert.equal(lerOrdem(f, jogo), undefined, f);
	for (const [termo, vale] of [["mina", true], ["mineradora", true], ["mina velha", false], ["casa", false]] as const) assert.equal(combinaComObra(termo, "mina", "Ana"), vale, termo);
});

test("nomes no painel e no diário", () => {
	assert.equal(nomeDaObra({ campo: "mina", madeira: "oak" }), "mina");
	assert.deepEqual([fazer({ campo: "mina", tamanho: "grande" }), CUIDAR, AUMENTAR].map(([o]) => (o!.tipo === "trabalho" ? descreverTarefa(o!.tarefa) : "")), ["construir uma mina grande", "trabalhar na mina", "aumentar a mina"]);
});

/** A obra sai na hora e cada chamada de trabalho cava um pouco. */
function deMentira(trabalho: () => "pronto" | "andou" | "esperando") {
	const chamadas: string[] = [];
	const obras: Partial<Ferramentas> = {
		escolherTerreno: async (_, p, perto) => ({ projeto: p, origem: { x: perto.x + 5, y: perto.y, z: perto.z }, alicerce: [], chao: { x: 0, z: 0, largura: 1, alturas: [64] } }),
		avancarObra: async (ctx, obra) => { chamadas.push("obra"); await ctx.respirar(20); obra.total = obra.certos = obra.projeto!.blocos.length; return "pronto"; },
		trabalharNaMina: async (ctx, o) => {
			await ctx.respirar(20);
			chamadas.push(`cavar até ${comecarMina(o).galerias.map((g) => g.ate).join(" e ")}`);
			const r = trabalho();
			if (r === "pronto") for (const g of o.mina!.galerias) g.fim = true;
			return r;
		},
		voltarDaMina: async () => { chamadas.push("voltar"); },
	};
	return { chamadas, obras };
}
const vazia = async (g: { fila: { itens: readonly unknown[] } }) => { for (let i = 0; i < 300 && g.fila.itens.length > 0; i++) await dormir(30); };

test("a casa pronta é a mina feita; trabalhar cava, e só o pedido de aumentar ou a mina acabada a alongam", async () => {
	const respostas: ("pronto" | "andou")[] = ["andou", "andou", "pronto", "pronto", "andou", "pronto"];
	const { chamadas, obras } = deMentira(() => respostas.shift() ?? "pronto");
	await comGerente("ajudante", 0, async (_, g, memoria) => {
		const ditos: string[] = [];
		g.avisos((a) => { if (a.tipo === "fala") ditos.push(a.texto); });
		await g.pedir(ana, "trabalha na mina");
		await vazia(g);
		assert.deepEqual(chamadas, [], "sem mina não há onde cavar");
		assert.ok(ditos.some((d) => /ainda não tenho mina/.test(d)), ditos.join("\n"));

		await g.pedir(ana, "faz uma mina");
		await vazia(g);
		assert.deepEqual(chamadas, ["obra"], "ele não passa horas cavando antes de dizer que está pronto");
		const { obras: [vista] } = await g.retrato();
		assert.deepEqual([vista!.nome, vista!.fase], ["mina", "pronta"]);
		const guardada = () => memoria.guardado<{ mina: Parameters<typeof minaAcabada>[0]["mina"] }>(`obra:${vista!.id}`)!;
		assert.ok(guardada().mina, "o andamento da mina já está gravado");

		await g.pedir(ana, "vai minerar na mina");
		await vazia(g);
		assert.deepEqual(chamadas.splice(0), ["obra", "cavar até 24 e 24", "cavar até 24 e 24", "cavar até 24 e 24"]);
		assert.ok(ditos.some((d) => /pronto: .*A escada ainda não começou.*completos/.test(d)), ditos.join("\n"));

		await g.pedir(ana, "trabalha na mina");
		await vazia(g);
		assert.deepEqual(chamadas.splice(0), ["cavar até 48 e 48"], "acabada, trabalhar nela pede mais corredor");
		await g.pedir(ana, "aumenta a mina");
		await vazia(g);
		assert.deepEqual(chamadas.splice(0), ["cavar até 72 e 72", "cavar até 72 e 72"], "alonga uma vez só por pedido");
	}, { obras });
});

test("baús cheios: conta a quem pediu em vez de ficar parado", async () => {
	const { chamadas, obras } = deMentira(() => "esperando");
	const cavar = obras.trabalharNaMina!;
	obras.trabalharNaMina = async (ctx, o, meios) => { const r = await cavar(ctx, o, meios); o.mina!.cheia = true; return r; };
	await comGerente("ajudante", 0, async (_, g) => {
		const ditos: string[] = [];
		g.avisos((a) => { if (a.tipo === "fala") ditos.push(a.texto); });
		await g.pedir(ana, "faz uma mina");
		await vazia(g);
		await g.pedir(ana, "trabalha na mina");
		await vazia(g);
		assert.equal(chamadas.filter((c) => c.startsWith("cavar")).length, 1);
		assert.ok(ditos.some((d) => /baús da mina estão cheios/.test(d)), ditos.join("\n"));
	}, { obras });
});
test("o que fica pronto na fornalha da casa espera ele subir da mina", async () => {
	const respostas: ("pronto" | "andou")[] = ["andou", "andou", "pronto"];
	const { obras } = deMentira(() => respostas.shift() ?? "pronto");
	const cavar = obras.trabalharNaMina!;
	let fundo = 0;
	const diario: string[] = [];
	obras.trabalharNaMina = async (ctx, o, meios) => {
		if (fundo === 0) ctx.memoria.guardar("fornadas", [{ onde: { x: 6, y: 64, z: 0 }, dimensao: "overworld", item: "iron_ingot", quantidade: 3, faltaMs: 0, pus: false, falhas: 0 }]);
		fundo = 40;
		diario.push("cavou");
		return cavar(ctx, o, meios);
	};
	await comGerente("ajudante", 0, async (m, g) => {
		m.trocar.estado = () => ({ ...m.fixos.estado as object, y: 64 - fundo });
		await g.pedir(ana, "faz uma mina");
		await vazia(g);
		await g.pedir(ana, "trabalha na mina");
		await vazia(g);
	}, { obras, registrar: (t) => diario.push(t) });
	const cavadas = diario.slice(diario.indexOf("cavou"), diario.lastIndexOf("cavou") + 1);
	assert.deepEqual(cavadas, ["cavou", "cavou", "cavou"], "largou a mina para ir à fornalha");
});
