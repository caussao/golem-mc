import assert from "node:assert/strict";
import { test } from "node:test";
import { gerar, plantaDoEstilo, completar, type Projeto, projetoDoDormitorio, terraEmVolta } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { escolherTerreno } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { MundoFalso } from "../../../packages/habilidades/test/mundo-falso.ts";
import type { ObraDaEquipe } from "../src/equipe.ts";
import { Obras } from "../src/obras.ts";
import { vistoriarObra } from "../src/vistoria.ts";

const chefe = { nome: "Chefe", uuid: "chefe" };
const k = (p: Pos) => `${p.x},${p.y},${p.z}`;

/** Uma casa de pedra já de pé no mundo de papel, inteira, com a terra tirada em volta. */
async function casaPronta() {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = Object.assign(m.contexto(), { memoria: new Memoria(":memory:") });
	const projeto: Projeto = gerar(plantaDoEstilo(completar({ estilo: "pedra", tamanho: "pequena" }, "oak")));
	const t = await escolherTerreno(ctx, projeto, m.eu);
	const obra: ObraDaEquipe = { chave: "v/3", nome: "casa 3", dimensao: "overworld", projeto: t.projeto, origem: t.origem, alicerce: t.alicerce ?? [], chao: t.chao!, volta: t.volta ?? [] };
	const la = (p: Pos) => ({ x: t.origem.x + p.x, y: t.origem.y + p.y, z: t.origem.z + p.z });
	for (const v of t.projeto.vazios) m.mundo.set(k(la(v)), "air");
	for (const b of t.projeto.blocos) m.mundo.set(k(la(b)), b.estado);
	for (const a of obra.alicerce) m.mundo.set(k(la(a)), "cobblestone");
	m.dar([["dirt", 32], ["stone_axe", 1], ["stone_pickaxe", 1], ["stone_shovel", 1]]);
	const obras = new Obras({ ctx, principal: undefined, acordar: () => {} });
	const pedidos: string[] = [];
	const meios = { avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
		const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
		pedidos.push(...falta.map(([i]) => i));
		m.dar(falta);
		return falta.length > 0 ? "andou" as const : "pronto" as const;
	} };
	const vistoriar = async () => {
		const o = obras.receberVistoria(chefe, obra);
		let voltas = 0;
		for (; voltas < 60 && await obras.avancar({ obra: o.id }, meios) !== "pronto"; voltas++);
		obras.concluir(o);
		return { o, voltas };
	};
	return { m, ctx, obra, la, vistoriar, pedidos };
}
const parede = (o: ObraDaEquipe) => o.projeto.blocos.filter((b) => b.y === 2 && /^(cobblestone|stone_bricks|stone|oak_planks)$/.test(b.estado));

test("casa inteira: ele olha e não mexe em nada", async () => {
	const { m, vistoriar } = await casaPronta();
	const { o } = await vistoriar();
	assert.deepEqual([o.vistoria?.erros, o.certos === o.total, m.postos, o.fase], [0, true, 0, "pronta"]);
});

test("repõe o que explodiu, tira a terra do vão e de cima do chão em volta, e deixa o que um morador trocou", async () => {
	const { m, ctx, obra, la, vistoriar } = await casaPronta();
	const [a, b, c] = parede(obra);
	assert.ok(a && b && c);
	m.mundo.set(k(la(a)), "air");
	m.mundo.set(k(la(b)), "dirt");
	m.mundo.set(k(la(c)), "glass");
	// No meio da sala, no chão: terra de andaime que ficou. E um montinho do lado de fora.
	const sala = obra.projeto.vazios.find((v) => v.y === 1 && obra.projeto.blocos.some((x) => x.x === v.x && x.z === v.z && x.y === 0) && !obra.projeto.blocos.some((x) => x.x === v.x && x.z === v.z && x.y === 1))!;
	m.mundo.set(k(la(sala)), "dirt");
	const fora = { x: obra.origem.x - 2, y: obra.origem.y + 1, z: obra.origem.z + 1 };
	m.mundo.set(k(fora), "cobblestone");
	const visto = await vistoriarObra(ctx, { id: 1, dono: "x", nomeDoDono: "x", pedido: {}, fase: "pronta", desenho: "estilo", perto: obra.origem, ...obra });
	assert.equal(visto.erros, 4, `o vidro não é erro: ${JSON.stringify(visto.amostra)}`);
	const { o } = await vistoriar();
	assert.equal(o.vistoria?.erros, 0, `${ctx.diario.join("\n")}\n${o.vistoria?.amostra?.join("; ")}`);
	assert.equal(m.estado(la(a)), a.estado);
	assert.equal(m.estado(la(b)), b.estado);
	assert.equal(m.estado(la(c)), "glass", "trocado de propósito");
	assert.equal(m.estado(la(sala)), "air");
	assert.equal(m.estado(fora), "air");
});

test("bloco que não sai de jeito nenhum: uma tentativa de conserto, e ele conta quantos ficaram", async () => {
	const { m, ctx, obra, la, vistoriar } = await casaPronta();
	const [a] = parede(obra);
	const lugar = k(la(a!));
	m.mundo.set(lugar, "air");
	// O servidor desfaz sempre este.
	const set = m.mundo.set.bind(m.mundo);
	m.mundo.set = (c, e) => (c === lugar ? m.mundo : set(c, e));
	const { o, voltas } = await vistoriar();
	assert.equal(o.vistoria?.erros, 1, ctx.diario.join("\n"));
	assert.ok(voltas < 60, "acabou sozinho");
	assert.equal(ctx.diario.filter((l) => l.startsWith("vistoria:")).length, 1, "consertou uma vez só");
});

test("dormitório da equipe fechado sem carvão: entrega na hora, com as tochas por consertar; a vistoria que vem depois vai atrás delas", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const equipe = { colegas: () => [], alheias: () => new Map(), pegar: () => true, soltar() {} };
	const ctx = Object.assign(m.contexto(), { memoria: new Memoria(":memory:"), equipe: equipe as never });
	const t = await escolherTerreno(ctx, projetoDoDormitorio("oak"), m.eu);
	const obra: ObraDaEquipe = { chave: "v/0", nome: "dormitório", dimensao: "overworld", projeto: t.projeto, origem: t.origem, alicerce: t.alicerce ?? [], chao: t.chao!, volta: t.volta ?? [] };
	m.dar([["stone_axe", 1], ["stone_pickaxe", 1], ["stone_shovel", 1]]);
	const obras = new Obras({ ctx, principal: undefined, acordar: () => {} });
	const pedidos = new Set<string>();
	const meios = { avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
		const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
		for (const [i] of falta) pedidos.add(i);
		m.dar(falta);
		return falta.length > 0 ? "andou" as const : "pronto" as const;
	} };
	const tocar = async (o: ReturnType<Obras["receber"]>) => {
		let voltas = 0;
		for (; voltas < 300 && await obras.avancar({ obra: o.id }, meios) !== "pronto"; voltas++);
		assert.ok(voltas < 300, ctx.diario.slice(-8).join("\n"));
		obras.concluir(o);
		return o;
	};
	const erguida = await tocar(obras.receber(chefe, obra));
	assert.ok(!pedidos.has("torch"), [...pedidos].join());
	assert.ok(erguida.vistoria?.acabou && erguida.vistoria.erros! > 0, JSON.stringify(erguida.vistoria));
	const depois = await tocar(obras.receberVistoria(chefe, obra));
	assert.ok(pedidos.has("torch"), [...pedidos].join());
	assert.equal(depois.vistoria?.erros, 0, depois.vistoria?.amostra?.join("; "));
});

test("encosta longe da parede não é erro da casa; encostada nela, é; e pedregulho largado também", async () => {
	const { m, ctx, obra, la } = await casaPronta();
	const { x: L } = obra.projeto.tamanho, z = 1;
	// A grama que já estava lá e o vão fundo do lado, como no dormitório da vila 210.
	const grama = [{ x: -3, y: 1, z }, { x: -4, y: 1, z }], vao = [{ x: L + 4, y: -1, z }, { x: L + 5, y: -1, z }];
	for (const p of grama) m.mundo.set(k(la(p)), "grass_block");
	for (const p of vao) m.mundo.set(k(la(p)), "air");
	const ver = async (volta: Pos[]) => vistoriarObra(ctx, { id: 1, dono: "x", nomeDoDono: "x", pedido: {}, fase: "pronta", desenho: "estilo", perto: obra.origem, ...obra, volta, alicerce: [...obra.alicerce, ...vao] });
	const longe = await ver(grama);
	assert.deepEqual([longe.erros, longe.terra], [0, 4], longe.amostra.join("; "));
	assert.ok(longe.conserto, "quem veio conferir ainda ajeita a terra");
	const colada = { x: -1, y: 1, z };
	m.mundo.set(k(la(colada)), "grass_block");
	m.mundo.set(k(la(grama[0]!)), "cobblestone");
	const perto = await ver([...grama, colada]);
	assert.deepEqual([perto.erros, perto.terra], [2, 3], perto.amostra.join("; "));
});
