import assert from "node:assert/strict";
import { test } from "node:test";
import type { Vila } from "@golem/construcao";
import { ana, comTudo, type GolemDeMentira } from "./mentira.ts";

const MIN = 60_000;
const conferindo = (gs: readonly GolemDeMentira[]) => gs.filter((g) => g.atual?.tipo === "vistoriar");
const lotesDe = (g: GolemDeMentira) => g.historico.flatMap((t) => (t.tipo === "vistoriar" ? [Number(t.obra.chave.split("/")[1])] : []));

/** A vila com tudo de pé e a luz feita: só falta alguém conferir. */
async function dePe(nomes = ["Golem1", "Golem2"], mexer: (estado: any, vila: Vila) => void = () => {}) {
	const m = await comTudo(nomes, () => true);
	for (const g of m.golems) Object.assign(g, { vistoria: true, arruma: true, cuida: true });
	const estado = m.memoria.guardado<any>("chefe"), vila = m.memoria.guardado<Vila>("vila")!;
	estado.escura = false;
	estado.arrumou = m.relogio.agora;
	estado.cuidados = Object.fromEntries(vila.lotes.map((l) => [l.id, m.relogio.agora]));
	mexer(estado, vila);
	m.memoria.guardar("chefe", estado);
	return { ...m, vila, obras: vila.lotes.filter((l) => l.projeto), outro: m.novo() };
}
/** Confere tudo o que o chefe mandar conferir, com estes erros por lote. */
async function rodar(m: Awaited<ReturnType<typeof dePe>>, ms: number, erros: (lote: number) => number = () => 0) {
	for (const fim = m.relogio.agora + ms; m.relogio.agora < fim;) {
		await m.passar(m.outro, 5000);
		for (const g of m.golems) if (g.atual?.tipo === "vistoriar") g.conferir(erros(lotesDe(g).at(-1)!)); else if (g.atual) g.acabar();
	}
}

test("a vila só fica pronta depois de cada obra ser conferida bloco a bloco, uma por vez", async () => {
	const m = await dePe();
	await m.passar(m.outro);
	assert.equal(m.outro.fase, "erguendo", "de pé, mas ninguém conferiu");
	assert.equal(conferindo(m.golems).length, 1);
	const t = conferindo(m.golems)[0]!.atual!;
	assert.ok(t.tipo === "vistoriar" && t.obra.projeto.blocos.length > 0 && t.obra.volta !== undefined, "a obra vai inteira, com a terra em volta");
	await rodar(m, 5 * MIN);
	assert.equal(m.outro.fase, "pronta");
	const vistos = m.golems.flatMap(lotesDe);
	assert.deepEqual([...vistos].sort((a, b) => a - b), m.obras.map((l) => l.id).sort((a, b) => a - b), "cada uma, uma vez");
	assert.ok(m.ditos.some((d) => /^a vila está pronta: \d+ obras em .*minutos?\.$/.test(d)), m.ditos.join("\n"));
});

test("o que não saiu no conserto é contado aos donos, e as tentativas vão ficando raras", async () => {
	const m = await dePe();
	const ruim = m.obras[0]!.id;
	await rodar(m, 5 * MIN, (l) => (l === ruim ? 3 : 0));
	assert.equal(m.outro.fase, "pronta");
	assert.ok(m.ditos.some((d) => d.includes("a vila está pronta") && d.includes("com 3 blocos a consertar em:")), m.ditos.join("\n"));
	assert.match(await m.outro.pedir(ana, "status"), /3 blocos a consertar/);
	const antes = m.golems.flatMap(lotesDe).filter((l) => l === ruim).length;
	assert.equal(antes, 1);
	await rodar(m, 180 * MIN, (l) => (l === ruim ? 3 : 0));
	const depois = m.golems.flatMap(lotesDe).filter((l) => l === ruim).length;
	assert.ok(depois >= 3 && depois <= 6, `${depois} idas em três horas`);
	assert.ok(m.ditos.filter((d) => /ainda há 3 blocos/.test(d)).length <= 1, "não repete a mesma notícia");
	await rodar(m, 70 * MIN);
	assert.doesNotMatch(await m.outro.pedir(ana, "status"), /a consertar/);
	assert.ok(m.ditos.some((d) => /consertou .*está tudo no lugar/.test(d)), m.ditos.join("\n"));
});

test("creeper que matou alguém junto de uma obra manda conferir essa obra logo", async () => {
	const m = await dePe();
	await rodar(m, 5 * MIN);
	for (const g of m.golems) g.historico.length = 0;
	const l = m.obras.find((x) => x.tipo === "casa")!;
	const morte = { quando: m.relogio.agora, como: "perto de creeper", onde: { x: l.area.x - 2, y: l.y, z: l.area.z + 1 } };
	m.golems[0]!.mais = { mortes: [morte] };
	await rodar(m, 1 * MIN);
	const vistos = m.golems.flatMap(lotesDe);
	assert.ok(vistos.includes(l.id), "a que estava ali");
	const { x, z } = morte.onde, longe = m.obras.filter((o) => x < o.area.x - 8 || z < o.area.z - 8 || x > o.area.x + o.area.largura + 8 || z > o.area.z + o.area.fundo + 8).map((o) => o.id);
	assert.ok(longe.length > m.obras.length / 2 && !vistos.some((id) => longe.includes(id)), `só as de perto: ${vistos.join(" ")}`);
	assert.equal(new Set(vistos).size, vistos.length, "uma vez cada, embora a morte continue no retrato");
	// Zumbi não quebra parede.
	m.golems[0]!.mais = { mortes: [morte, { ...morte, quando: m.relogio.agora, como: "perto de zumbi" }] };
	await rodar(m, 1 * MIN);
	assert.equal(m.golems.flatMap(lotesDe).length, vistos.length);
});

test("quem não consegue conferir uma obra não prende a vila para sempre", async () => {
	const m = await dePe(["Golem1"]);
	const ruim = m.obras[0]!.id;
	for (let i = 0; i < 2000 && m.outro.fase !== "pronta"; i++) {
		await m.passar(m.outro, 5000);
		const [g] = m.golems;
		if (g!.atual?.tipo === "vistoriar" && lotesDe(g!).at(-1) === ruim) g!.acabar("não cheguei lá");
		else if (g!.atual?.tipo === "vistoriar") g!.conferir(0);
		else if (g!.atual) g!.acabar();
	}
	assert.equal(m.outro.fase, "pronta");
	assert.equal(lotesDe(m.golems[0]!).filter((l) => l === ruim).length, 3);
});

test("equipe de uma versão que não sabe conferir termina a vila como antes", async () => {
	const m = await dePe();
	for (const g of m.golems) g.vistoria = false;
	await rodar(m, 1 * MIN);
	assert.equal(m.outro.fase, "pronta");
});

test("quem ergue já conta o que conferiu, e a obra não pede outra ida", async () => {
	const m = await comTudo(["Golem1"], (l) => l.id !== 3);
	const [g] = m.golems;
	Object.assign(g!, { vistoria: true, arruma: true });
	const vila = m.memoria.guardado<Vila>("vila")!, estado = m.memoria.guardado<any>("chefe");
	const agora = m.relogio.agora, feita = vila.lotes.find((l) => l.id === 3)!;
	m.memoria.guardar("chefe", { ...estado, escura: false, arrumou: agora, mudanca: { lote: vila.lotes.find((l) => l.pedido?.modelo === "armazem")?.id, vezes: 1, quando: agora, feita: true }, vistorias: Object.fromEntries(vila.lotes.filter((l) => l.id !== 3).map((l) => [l.id, { quando: agora, erros: 0, amostra: [], vezes: 0 }])) });
	const c = m.novo();
	await m.passar(c);
	assert.equal(g!.atual?.tipo, "erguer");
	g!.conferir(2);
	await m.passar(c);
	assert.ok(m.ditos.some((d) => d.includes(`${feita.nome} está de pé, por Golem1, com 2 blocos a consertar`)), m.ditos.join("\n"));
	assert.notEqual(g!.atual?.tipo, "vistoriar", "acabou de tentar: só mais tarde");
});
