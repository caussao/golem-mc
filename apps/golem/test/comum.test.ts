/** O que o chefe divide entre os Golems: camas e comida que um só junta para todos, e cada um se equipar. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tarefa } from "@golem/cerebro";
import type { Janela } from "@golem/corpo";
import { acertarRelogio, Falha } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { type Pedido, SemPlano } from "@golem/planejador";
import { MundoFalso } from "../../../packages/habilidades/test/mundo-falso.ts";
import { semFerro } from "../src/comum.ts";
import type { Andamento } from "../src/fila.ts";
import { descreverTarefa, fazerTarefa } from "../src/tarefas.ts";

/** `junta`: o que acontece quando ele vai buscar. */
function cena(tarefa: Tarefa, junta: (m: MundoFalso, p: Pedido) => void = (m, p) => { if (p.tipo === "ter") m.itens.set(p.item, p.quantidade); }) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const memoria = new Memoria(":memory:");
	const ctx = Object.assign(m.contexto(), { memoria });
	// O baú guarda a pilha em que se clica.
	let aberta = false;
	ctx.corpo.vestido = async () => [];
	ctx.corpo.varrer = async () => ({ dimensao: "overworld", raio: 6, pedacos: [], pontos: [], achados: [] });
	ctx.corpo.fechar = async () => { aberta = false; };
	ctx.corpo.abrir = async () => { aberta = true; };
	ctx.corpo.janela = async () => ({ aberta, tipo: "generic_9x3", tamanho: aberta ? 27 : 0, itens: [] }) as unknown as Janela;
	ctx.corpo.clicar = async (espaco: number) => {
		const p = (await ctx.corpo.inventario()).find((x) => 27 + (x.espaco < 9 ? 27 + x.espaco : x.espaco - 9) === espaco);
		if (p) m.dar([[p.item, -p.quantidade]]);
		return ctx.corpo.janela();
	};
	const pedidos: string[] = [];
	const buscar = async (p: Pedido) => {
		pedidos.push(p.tipo === "ter" ? `${p.item} ${p.quantidade}` : p.tipo);
		junta(m, p);
		return "pronto" as const;
	};
	const t = { tarefa, falhas: 0 } as Andamento;
	const ate = async () => {
		for (let i = 0; i < 30; i++) if (await fazerTarefa(ctx, t, undefined, { salvar: () => {}, avancar: buscar, juntar: buscar }) === "pronto") return;
		assert.fail(`não acabou: ${pedidos.join(", ")}\n${m.recusas.join("\n")}\n${ctx.diario.join("\n")}`);
	};
	return { m, ctx, pedidos, t, ate };
}
const baus = [{ x: 3, y: 64, z: 0 }];
const juntar = (item: string, quantidade: number): Tarefa => ({ tipo: "abastecer", item, quantidade, baus });

test("um só junta as camas de todos, da cor que houver, e leva tudo de uma vez ao baú comum", async () => {
	const c = cena(juntar("white_bed", 4));
	c.m.dar([["brown_wool", 3], ["chest", 1]]);
	await c.ate();
	assert.equal(c.pedidos[0], "brown_bed 1", "a lã que já tinha");
	assert.equal(c.pedidos.filter((p) => p.includes("_bed")).length, 4, "uma cama de cada vez");
	assert.equal([...c.m.itens].filter(([i, n]) => i.endsWith("_bed") && n > 0).length, 0, "nenhuma ficou com ele");
	assert.ok(c.ctx.diario.some((l) => l.includes("no estoque")), c.ctx.diario.join("\n"));
	assert.equal(descreverTarefa(juntar("white_bed", 4)), "juntar 4 camas para a equipe");
});

test("comida para todos: a carne do bicho que ele lembra, em fornadas; sem bicho, pão", async () => {
	const c = cena(juntar("comida", 20));
	c.m.dar([["chest", 1]]);
	c.ctx.memoria.lembrar({ tipo: "mob", chave: "pig", dimensao: "overworld", x: 60, y: 64, z: 5 });
	await c.ate();
	assert.deepEqual(c.pedidos, ["cooked_porkchop 8", "cooked_porkchop 16", "cooked_porkchop 20"]);
	const pao = cena(juntar("comida", 6));
	pao.m.dar([["chest", 1], ["wheat", 18]]);
	await pao.ate();
	assert.deepEqual(pao.pedidos, ["bread 6"]);
});

test("se equipar: pega o que falta e arma a cama no primeiro lugar livre da vila, onde passa a renascer", async () => {
	const camas = [{ x: 6, y: 64, z: 6 }, { x: 12, y: 64, z: 6 }];
	const c = cena({ tipo: "equipar", itens: ["iron_pickaxe", "iron_axe"], camas });
	c.m.dar([["iron_axe", 1]]);
	// No primeiro lugar já dorme outro.
	c.m.mundo.set("6,64,6", "red_bed[facing=north,part=foot]").set("6,64,5", "red_bed[facing=north,part=head]");
	await c.ate();
	assert.deepEqual(c.pedidos, ["iron_pickaxe 1", "white_bed 1"], "o machado ele já tinha");
	const cama = c.ctx.memoria.guardado<{ x: number; z: number }>("cama");
	assert.ok(cama && Math.hypot(cama.x - 12, cama.z - 6) < 3, `${JSON.stringify(cama)}\n${c.ctx.diario.join("\n")}`);
	const corpo = ["iron_helmet", "diamond_chestplate", "iron_leggings", undefined, "shield"];
	assert.deepEqual(semFerro(new Map([["diamond_pickaxe", 1], ["iron_axe", 1]]), corpo), ["iron_shovel", "iron_boots", "iron_sword"], "a de diamante serve, e o que ele veste conta");
});

test("se equipar com a cama já armada longe das outras: desarma e leva, sem fazer outra", async () => {
	const c = cena({ tipo: "equipar", itens: [], camas: [{ x: 12, y: 64, z: 6 }] });
	c.m.mundo.set("-6,64,-4", "white_bed[facing=north,part=foot]").set("-6,64,-5", "white_bed[facing=north,part=head]");
	c.ctx.memoria.guardar("cama", { x: -6, y: 64, z: -4 });
	await c.ate();
	assert.deepEqual(c.pedidos, [], c.ctx.diario.join("\n"));
	const cama = c.ctx.memoria.guardado<{ x: number; z: number }>("cama");
	assert.ok(cama && cama.x === 12 && cama.z === 6, `${JSON.stringify(cama)}\n${c.ctx.diario.join("\n")}`);
	assert.equal(c.m.estado({ x: -6, y: 64, z: -4 }), "air");
});

test("com a mochila pesada, passa nos baús da equipe antes de sair: fica com o de uso e o que é do serviço", async () => {
	const c = cena(juntar("iron_ingot", 4));
	const peso = ["birch_log", "birch_planks", "birch_stairs", "cobblestone_slab", "sand", "dirt", "diorite", "granite", "andesite", "white_wool", "string", "bone"];
	c.m.dar([...peso.map((i) => [i, 128] as [string, number]), ["iron_pickaxe", 1], ["raw_iron", 5], ["beef", 3], ["chest", 1]]);
	const antes = (await c.ctx.corpo.inventario()).length;
	assert.ok(antes >= 22, String(antes));
	await c.ate();
	assert.match(c.ctx.diario.join("\n"), /esvaziei a mochila/);
	const tem = (i: string) => c.m.itens.get(i) ?? 0;
	assert.deepEqual(peso.filter((i) => tem(i) > 0), [], "o que só pesa ficou no baú");
	assert.deepEqual([tem("iron_pickaxe"), tem("raw_iron"), tem("beef")], [1, 5, 3]);
	const leve = cena(juntar("iron_ingot", 4));
	leve.m.dar([["birch_log", 5], ["chest", 1]]);
	await leve.ate();
	assert.doesNotMatch(leve.ctx.diario.join("\n"), /esvaziei/, "leve, ele nem passa lá");
});

test("não acha o resto: entrega o que já juntou se for metade ou mais; com menos, segue tentando", async () => {
	const com = (tem: number) => cena(juntar("birch_log", 40), (m, p) => {
		if (p.tipo === "ter" && p.item === "birch_log") { m.itens.set("birch_log", tem); throw new Falha("explorei bastante e não achei birch_log"); }
		if (p.tipo === "ter") m.itens.set(p.item, p.quantidade);
	});
	const boa = com(25);
	boa.m.dar([["chest", 1]]);
	await boa.ate();
	assert.equal(boa.m.itens.get("birch_log") ?? 0, 0);
	assert.match(boa.ctx.diario.join("\n"), /entrego 25 de 40 birch_log.*\n(?:.*\n)*.*deixei 25 birch_log no estoque/);
	const pouca = com(9);
	await assert.rejects(pouca.ate(), /explorei bastante/);
	assert.equal(pouca.m.itens.get("birch_log"), 9);
});

test("por perto já não acharam: olha terreno novo antes de juntar; de minério, só duas vezes", async () => {
	const c = cena({ ...juntar("raw_iron", 8), longe: true } as Tarefa);
	c.m.dar([["chest", 1]]);
	await c.ate();
	const diario = c.ctx.diario.join("\n");
	assert.equal(diario.match(/olho terreno novo/g)?.length, 2, diario);
	assert.match(diario, /explorando na direção/);
	assert.match(diario, /deixei 8 raw_iron no estoque/);
});

test("viagem: vai direto ao bioma de que a equipe se lembra, por longe que seja, e não ao que já olharam perto de casa", async () => {
	const c = cena({ ...juntar("birch_log", 8), longe: true } as Tarefa), onde: number[] = [];
	const { memoria } = c.ctx;
	memoria.guardar("base", { x: 0, y: 64, z: 0, dimensao: "overworld" });
	for (const [chave, x] of [["birch_forest", 90], ["desert", 400], ["birch_forest", 700]] as const) memoria.lembrar({ tipo: "bioma", chave, dimensao: "overworld", x, y: 64, z: 10 });
	c.m.dar([["chest", 1]]);
	const antes = c.pedidos.push.bind(c.pedidos);
	c.pedidos.push = (...p) => { onde.push(Math.round(c.m.eu.x)); return antes(...p); };
	await c.ate();
	const diario = c.ctx.diario.join("\n");
	assert.match(diario, /viagem atrás de birch_log: vou a birch_forest, em \(700 /);
	assert.doesNotMatch(diario, /olho terreno novo/);
	assert.ok(memoria.guardado<{ de: { x: number } }>("busca:birch_log")!.de.x > 600, "se faltar, as voltas são em torno dali, e não de casa");
	assert.ok(Math.abs(onde[0]! - 700) <= 24, `começou a juntar em x=${onde[0]}\n${diario}`);
});

test("viagem: ninguém conhece o bioma, e ele não anda para sempre atrás dele", async () => {
	const c = cena({ ...juntar("cherry_log", 8), longe: true } as Tarefa);
	await assert.rejects(c.ate(), /não achei nenhum bioma com cherry_log/);
	const vezes = c.ctx.diario.join("\n").match(/olho terreno novo/g)?.length ?? 0;
	assert.ok(vezes >= 2 && vezes <= 14, `${vezes} vezes`);
	assert.ok(Math.hypot(c.m.eu.x, c.m.eu.z) <= 720, "cada ida longe conta por todas as caminhadas que poupa");
	assert.deepEqual(c.pedidos, []);
});

test("camas: consegue duas de três, falta lã para a última: entrega as duas", async () => {
	const c = cena(juntar("white_bed", 3), (m, p) => {
		if (p.tipo !== "ter") return;
		if (p.item.endsWith("_bed") && (m.itens.get(p.item) ?? 0) >= 2) throw new Falha("não achei sheep para caçar");
		m.itens.set(p.item, p.quantidade);
	});
	c.m.dar([["chest", 1]]);
	await c.ate();
	assert.equal(c.m.itens.get("white_bed") ?? 0, 0);
	assert.match(c.ctx.diario.join("\n"), /entrego 2 de 3 white_bed/);
	assert.equal(c.pedidos[0], "white_wool 3", "a lã vem antes da madeira: a ovelha é que pode estar longe");
});

test("camas: o colega que achou lã no caminho já tem a sua, e ele junta uma a menos", async () => {
	let sem = 3;
	const c = cena(juntar("white_bed", 4), (m, p) => {
		if (p.tipo !== "ter") return;
		m.itens.set(p.item, p.quantidade);
		// Enquanto ele fazia a primeira, um colega juntou três lãs.
		if (p.item.endsWith("_bed")) sem = 2;
	});
	const conta = (camas: number, las = {}) => [{ chave: "camas-da-equipe", dados: { conta: JSON.stringify({ camas, las }) } }];
	const { memoria } = c.ctx;
	const naCelula = memoria.naCelula.bind(memoria);
	memoria.naCelula = ((d: string, tipo: "recurso", nome: string) => (nome === "Bia" ? sem === 3 ? [] : conta(0, { white_wool: 3 }) : naCelula(d, tipo, nome))) as typeof memoria.naCelula;
	Object.assign(c.ctx, { equipe: { nome: "Ana", pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), terras: [], colegas: () => ["Bia", "Caio", "Duda"].map((nome) => ({ nome })) } });
	c.m.dar([["chest", 1]]);
	await c.ate();
	assert.equal(c.pedidos.filter((p) => p.includes("_bed")).length, 3, c.pedidos.join(", "));
	assert.match(c.ctx.diario.join("\n"), /1 colega\(s\) já têm cama ou lã/);
});

test("camas: uma é da casa em obra, que não é de nenhum colega: quando todos têm a sua, ele ainda busca essa", async () => {
	let bia = 0;
	const c = cena(juntar("white_bed", 2), (m, p) => { if (p.tipo === "ter") m.itens.set(p.item, p.quantidade); });
	c.ctx.memoria.guardar("cama", { x: 9, y: 64, z: 9 });
	const { memoria } = c.ctx, naCelula = memoria.naCelula.bind(memoria);
	memoria.naCelula = ((d: string, tipo: "recurso", nome: string) => (nome === "Bia" ? [{ chave: "camas-da-equipe", dados: { conta: JSON.stringify({ camas: bia, las: {} }) } }] : naCelula(d, tipo, nome))) as typeof memoria.naCelula;
	Object.assign(c.ctx, { equipe: { nome: "Ana", pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), terras: [], colegas: () => [{ nome: "Bia" }] } });
	c.m.dar([["chest", 1]]);
	const meios = { salvar: () => {}, avancar: async () => "andou" as const, juntar: async () => "andou" as const };
	await fazerTarefa(c.ctx, c.t, undefined, meios);
	bia = 1;
	await c.ate();
	assert.equal(c.pedidos.filter((p) => p.includes("_bed")).length, 1, c.pedidos.join(", "));
	assert.equal(c.t.entregando, true);
});

test("camas: com uma pronta e a noite chegando, entrega o que tem em vez de ir longe atrás de outra", async () => {
	const com = async (faltam: number, la = 0) => {
		const c = cena(juntar("white_bed", 4), (m, p) => {
			if (p.tipo !== "ter") return;
			if (p.item.endsWith("_bed")) m.itens.delete("white_wool");
			m.itens.set(p.item, p.quantidade);
		});
		c.m.dar([["chest", 1], ["white_bed", 1], ["white_wool", la]]);
		// O dia dele tem dez minutos e meio de luz.
		c.ctx.memoria.guardar("amanheceu", Date.now() - 10.5 * 60_000 + faltam * 60_000);
		await c.ate();
		return c;
	};
	const tarde = await com(1.5);
	assert.deepEqual(tarde.pedidos.filter((p) => /wool|bed/.test(p)), []);
	assert.match(tarde.ctx.diario.join("\n"), /entrego 1 de 4 white_bed: a noite vem aí/);
	const comLa = await com(1.5, 3);
	assert.deepEqual(comLa.pedidos.filter((p) => /wool|bed/.test(p)), ["white_bed 2"], "a lã de mais uma já está com ele");
	assert.match(comLa.ctx.diario.join("\n"), /entrego 2 de 4/);
	assert.ok((await com(6)).pedidos.some((p) => p.includes("_bed")), "com dia pela frente, segue juntando");
});

test("carne crua e a fornalha que ele lembrava já não está lá: faz a sua e assa", async () => {
	const pedidos: string[] = [];
	const c = cena(juntar("comida", 4), (m, p) => {
		if (p.tipo !== "ter") return;
		pedidos.push(p.item);
		if (p.item === "cooked_beef" && !m.itens.has("furnace")) throw new Falha("não tenho furnace");
		m.itens.set(p.item, p.quantidade);
		if (p.item === "cooked_beef") m.itens.delete("beef");
	});
	c.m.dar([["chest", 1], ["beef", 6]]);
	await c.ate();
	assert.deepEqual(pedidos.slice(0, 3), ["cooked_beef", "furnace", "cooked_beef"]);
	assert.match(c.ctx.diario.join("\n"), /cooked_beef no estoque/);
});

test("de noite e sem armadura não sobe para entregar: segue rendendo onde está", async () => {
	for (const [item, quantidade] of [["raw_iron", 12], ["comida", 8]] as const) for (const noite of [true, false]) {
		const c = cena({ tipo: "abastecer", item, quantidade, baus: [{ x: 30, y: 64, z: 0 }] });
		c.m.dar([["chest", 1], ["raw_iron", 12], ["bread", 12], ["stone_pickaxe", 1], ["cobblestone", 20]]);
		Object.assign(c.ctx, { equipe: { terras: [], pegar: () => true, soltar: () => {}, soltarTodas: () => {}, alheias: () => new Map() } });
		c.ctx.corpo.hora = async () => undefined as unknown as number;
		// Falta um segundo e meio para clarear.
		c.ctx.memoria.guardar("amanheceu", Date.now() - (noite ? 20 * 60_000 - 1_500 : 60_000));
		if (!noite) {
			await c.ate();
			assert.match(c.ctx.diario.join("\n"), /no estoque/, "de dia, entrega");
			continue;
		}
		assert.equal(await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: async () => "pronto", juntar: async () => "pronto" }), "andou", "conta como andando");
		assert.ok(Math.abs((await c.ctx.corpo.estado()).x) < 15);
		assert.doesNotMatch(c.ctx.diario.join("\n"), /no estoque/);
		assert.equal(c.m.itens.get("raw_iron"), 12);
	}
});

test("toras antes do plano: da árvore mais perto com mais de um pé, e não da floresta maior adiante; a escolha não muda no caminho", async () => {
	const c = cena(juntar("log", 30));
	const floresta = (chave: string, x: number, quantidade: number) => c.ctx.memoria.lembrar({ tipo: "recurso", chave, dimensao: "overworld", celula: `${x >> 4},0`, x, y: 64, z: 0, quantidade, origem: "visto" });
	floresta("cherry_log", 4, 5);
	floresta("birch_log", 20, 40);
	floresta("oak_log", 60, 400);
	c.m.dar([["chest", 1]]);
	await c.ate();
	assert.equal(c.t.tarefa.tipo === "abastecer" && c.t.tarefa.item, "birch_log");
	assert.match(c.pedidos[0]!, /^birch_log 3\d$/);
});

for (const soEsvaziar of [false, true]) test(`${soEsvaziar ? "esvaziando a mochila ao clarear" : "arrumando os baús"}, falta um baú: as tábuas que ele pega para fazê-lo não voltam para o estoque`, async () => {
	const c = cena({ tipo: "arrumar", baus, ...(soEsvaziar ? { soEsvaziar } : {}) });
	// O primeiro baú já está lá, e o que ele leva é de outro tipo.
	c.m.dar([["cobblestone", 200]]);
	let passos = 0;
	const buscar = async () => {
		passos++;
		if (passos < 4) { c.m.dar([["oak_planks", 3]]); return "andou" as const; }
		assert.equal(c.m.itens.get("oak_planks"), 9, `passo ${passos}: as tábuas continuam com ele`);
		c.m.dar([["oak_planks", -8], ["chest", 1]]);
		return "pronto" as const;
	};
	for (let i = 0; i < 12; i++) if (await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: buscar, juntar: buscar }) === "pronto") {
		assert.equal(passos, 4);
		assert.equal(c.t.faltaBau, undefined);
		return;
	}
	assert.fail(`não acabou em ${passos} passos\n${c.ctx.diario.join("\n")}`);
});

test("falta um baú para arrumar, e ele está longe: vai até lá antes de fazê-lo", async () => {
	const c = cena({ tipo: "arrumar", baus: [{ x: 60, y: 64, z: 0 }] });
	c.t.faltaBau = true;
	const onde: number[] = [];
	const avancar = async () => { onde.push((await c.ctx.corpo.estado()).x); return "andou" as const; };
	for (let i = 0; i < 4; i++) await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar, juntar: avancar });
	assert.ok(onde.length > 0 && onde.every((x) => x > 28), String(onde));
});

test("ordem de superfície no meio da noite, sem armadura: espera fechado em vez de subir; de dia vai", async () => {
	const casos = [{ tipo: "arrumar", baus: [{ x: 30, y: 64, z: 0 }] }, { tipo: "cuidar", de: "plantacao" }, { tipo: "reparar" }, { tipo: "olhar", centro: { x: 40, y: 64, z: 0 }, raio: 8 }] as const;
	for (const tarefa of casos) for (const noite of [true, false]) {
		const c = cena(tarefa as never);
		c.m.dar([["stone_pickaxe", 1], ["cobblestone", 20]]);
		Object.assign(c.ctx, { equipe: { terras: [], pegar: () => true, soltar: () => {}, soltarTodas: () => {}, alheias: () => new Map() } });
		c.ctx.corpo.hora = async () => undefined as unknown as number;
		c.ctx.memoria.guardar("amanheceu", Date.now() - (noite ? 20 * 60_000 - 1_500 : 60_000));
		let foi = false;
		const ir = async () => { foi = true; return "pronto" as const; };
		const { ir: andar } = c.ctx.corpo;
		c.ctx.corpo.ir = async (p, o) => { if (p.x > 15) foi = true; return andar.call(c.ctx.corpo, p, o); };
		const r = await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: ir, juntar: ir, cuidar: ir, obra: ir }).catch(() => undefined);
		if (noite) assert.equal(r, "andou", `${tarefa.tipo}: conta como andando`);
		if (noite || tarefa.tipo !== "olhar") assert.equal(foi, !noite, `${tarefa.tipo}, ${noite ? "noite" : "dia"}`);
	}
});

test("mutirão: o guia que já está ao lado da cama conta um passo antes de deitar, e é por ele que o chefe chama os outros", async () => {
	const c = cena({ tipo: "dormir", lugar: { cama: { x: 1, y: 64, z: 0 }, armar: [] } }), { memoria, corpo } = c.ctx;
	for (const [k, parte] of [["1,64,0", "head"], ["2,64,0", "foot"]] as const) c.m.mundo.set(k, `white_bed[facing=west,part=${parte}]`);
	memoria.guardar("cama", { x: 1, y: 64, z: 0 });
	let clicou = 0;
	Object.assign(corpo, { hora: async () => 13_000, usarEm: async () => { clicou++; } });
	const r = await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: async () => "pronto", juntar: async () => "pronto" });
	assert.deepEqual([r, clicou], ["andou", 0], c.ctx.diario.join("\n"));
});

test("mutirão: quem já dorme lá volta para a sua cama pelo atalho, com a cama que falta na mochila ou de noite; quem não dorme lá vai a pé", async () => {
	for (const [armar, hora, minha, vale] of [
		[[{ x: 104, y: 64, z: 0 }], 11_800, { x: 100, y: 64, z: 0 }, true], [[], 13_000, { x: 100, y: 64, z: 0 }, true],
		[[], 11_800, { x: 100, y: 64, z: 0 }, false], [[{ x: 104, y: 64, z: 0 }], 13_000, { x: 300, y: 64, z: 0 }, false],
	] as const) {
		const c = cena({ tipo: "dormir", lugar: { cama: { x: 100, y: 64, z: 0 }, armar: [...armar] } });
		c.ctx.memoria.guardar("cama", minha);
		Object.assign(c.ctx.corpo, { hora: async () => hora });
		await acertarRelogio(c.ctx, true);
		let passos = 0;
		Object.assign(c.ctx, { respirar: async () => { if (++passos > 20) throw new Falha("chega"); return false; } });
		const pediu: (number | undefined)[] = [];
		await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: async () => "pronto", juntar: async () => "pronto", paraCasa: async (_, desde) => { pediu.push(desde); throw new Error("foi"); } }).catch(() => undefined);
		assert.deepEqual(pediu, vale ? [32] : [], JSON.stringify([armar, hora, minha]));
	}
});

test("cada um para a sua cama: de noite e longe dela, vai pelo atalho; antes de escurecer, a pé", async () => {
	for (const hora of [13_000, 11_800]) {
		const c = cena({ tipo: "dormir" }), cama = { x: 100, y: 64, z: 0 }, pediu: unknown[] = [];
		c.ctx.memoria.guardar("cama", cama);
		Object.assign(c.ctx.corpo, { hora: async () => hora });
		await acertarRelogio(c.ctx, true);
		let passos = 0;
		Object.assign(c.ctx, { respirar: async () => { if (++passos > 20) throw new Falha("chega"); return false; } });
		await fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: async () => "pronto", juntar: async () => "pronto", paraCasa: async (onde, desde) => { pediu.push([onde, desde]); throw new Error("foi"); } }).catch(() => undefined);
		assert.deepEqual(pediu, hora === 13_000 ? [[cama, 32]] : []);
	}
});

test("chamado antes de escurecer, vai para o lado da cama, espera, e só deita quando já é noite", async () => {
	const c = cena({ tipo: "dormir" }), cama = { x: 9, y: 64, z: 0 }, { memoria, corpo } = c.ctx;
	c.m.mundo.set("9,64,0", "white_bed[facing=east,part=head]");
	c.m.mundo.set("8,64,0", "white_bed[facing=east,part=foot]");
	memoria.guardar("cama", cama);
	let noite = false, deitou = 0, deitado = false;
	const hora = () => (noite ? 13_000 : 11_800);
	const estado = corpo.estado.bind(corpo), respirou: number[] = [];
	Object.assign(corpo, {
		hora: async () => hora(), varrer: async () => ({ dimensao: "overworld", raio: 2, pedacos: [], achados: [], pontos: [{ ...cama, id: "white_bed" }] }),
		estado: async () => ({ ...await estado(), ...(deitado ? { x: 9.5, y: 64.5625, z: 0.5 } : {}) }),
		usarEm: async () => { if (noite) { deitou++; deitado = true; } },
	});
	Object.assign(c.ctx, { equipe: { terras: [], pegar: () => true, soltar: () => {}, alheias: () => new Map() }, respirar: async (ms = 100) => { respirou.push(ms); if (deitado) { deitado = false; noite = false; memoria.guardar("amanheceu", Date.now()); } return false; } });
	const passo = () => fazerTarefa(c.ctx, c.t, undefined, { salvar: () => {}, avancar: async () => "pronto", juntar: async () => "pronto" });
	memoria.guardar("amanheceu", Date.now() - 9.5 * 60_000);
	for (let i = 0; i < 3; i++) assert.equal(await passo(), "andou", c.ctx.diario.join("\n"));
	const e = await corpo.estado();
	assert.ok(Math.hypot(e.x - cama.x, e.z - cama.z) < 4, "ao lado dela");
	assert.equal(deitou, 0);
	assert.ok(respirou.some((ms) => ms >= 2000), "espera");
	noite = true;
	memoria.guardar("amanheceu", Date.now() - 11 * 60_000);
	assert.equal(await passo(), "pronto", c.ctx.diario.join("\n"));
	assert.equal(deitou, 1);
});

test("camas: dois atrás de lã, o segundo começa pelo seu lado, uma vez só, e volta assim que a equipe tem para todos", async () => {
	let dela = 0, meio: { x: number; z: number } | undefined;
	const c = cena({ ...juntar("white_bed", 4), rumo: { x: -100, y: 64, z: 0 } } as Tarefa, (m, p) => {
		if (p.tipo !== "ter") return;
		meio ??= { x: m.eu.x, z: m.eu.z };
		if (p.item.endsWith("_bed")) { m.itens.delete("white_wool"); dela = 3; }
		m.itens.set(p.item, p.quantidade);
	});
	const { memoria } = c.ctx, naCelula = memoria.naCelula.bind(memoria);
	memoria.naCelula = ((d: string, tipo: "recurso", nome: string) => (nome === "Bia" ? [{ chave: "camas-da-equipe", dados: { conta: JSON.stringify({ camas: dela, las: {} }) } }] : naCelula(d, tipo, nome))) as typeof memoria.naCelula;
	Object.assign(c.ctx, { equipe: { nome: "Ana", pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), terras: [], colegas: () => ["Bia", "Caio", "Duda"].map((nome) => ({ nome })) } });
	c.m.dar([["chest", 1]]);
	await c.ate();
	assert.ok(meio!.x < -80, `procurou a partir de ${meio!.x}`);
	assert.deepEqual(c.pedidos.filter((p) => /wool|_bed/.test(p)), ["white_wool 3", "white_bed 1"], "com as três da Bia, a dele chega");
	assert.equal(c.ctx.diario.filter((l) => l.includes("começo por")).length, 1);
	assert.equal([...c.m.itens].filter(([i, n]) => i.endsWith("_bed") && n > 0).length, 0, "a que fez vai para o baú");
});

test("pedem pão e não há trigo: em vez de falhar ou sair atrás de pão pronto, traz comida que renda o mesmo", async () => {
	for (const longe of [false, true]) {
		const c = cena({ ...juntar("bread", 10), ...(longe ? { longe } : {}) } as Tarefa, (m, p) => {
			if (p.tipo !== "ter") return;
			if (p.item === "bread") throw new SemPlano("não sei como conseguir bread");
			m.itens.set(p.item, p.quantidade);
		});
		c.m.dar([["chest", 1]]);
		c.ctx.memoria.lembrar({ tipo: "mob", chave: "pig", dimensao: "overworld", x: 60, y: 64, z: 5 });
		await c.ate();
		assert.deepEqual(c.pedidos, ["bread 10", "cooked_porkchop 8", "cooked_porkchop 10"], c.ctx.diario.join("\n"));
		assert.doesNotMatch(c.ctx.diario.join("\n"), /olho terreno novo|explorando/);
		assert.match(c.ctx.diario.join("\n"), /não tenho com que fazer.*pães/);
	}
	// Com trigo na mochila, pão mesmo.
	const c = cena(juntar("bread", 4));
	c.m.dar([["chest", 1]]);
	await c.ate();
	assert.deepEqual(c.pedidos, ["bread 4"]);
});
