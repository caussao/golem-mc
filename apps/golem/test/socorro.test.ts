import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Cerebro, type PedidoDeSocorro, SemIA, type Socorro } from "@golem/cerebro";
import { mapaDe } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { MundoFalso } from "../../../packages/habilidades/test/mundo-falso.ts";
import { emVolta, lerRelatorios, Pronto } from "../src/socorro.ts";

const situacao = async () => ({ modo: "ajudante" as const, atividade: "", vida: 20, fome: 20, dimensao: "overworld", posicao: { x: 0, y: 64, z: 0 }, inventario: {}, fila: [], lugares: [], preferencias: [] });

function cena(respostas: (Partial<Socorro> | SemIA)[]) {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), pedidos: PedidoDeSocorro[] = [];
	const relogio = { agora: 1_000_000 };
	const arquivo = join(mkdtempSync(join(tmpdir(), "socorro-")), "socorros.jsonl");
	const cerebro = {
		socorrer: async (p: PedidoDeSocorro) => {
			pedidos.push(structuredClone(p));
			const r = respostas.shift() ?? {};
			if (r instanceof SemIA) throw r;
			return { ideia: "tirar a tábua", gestos: [], depois: "resolvido", codigo: "abrir o que tapa a porta", ...r } as Socorro;
		},
	} as unknown as Cerebro;
	const novo = () => new Pronto({ ctx, cerebro, nome: "Golem", arquivo, situacao, recentes: () => ["falhou"], paraCama: async () => false, agora: () => relogio.agora });
	return { m, ctx, pedidos, relogio, arquivo, novo };
}
const FALHA = (x: number) => `sem caminho de (0 64 0) até (${x} 64 0)`;

test("a terceira falha igual, em qualquer lugar, chama a IA; o que é do mundo não chama nunca", () => {
	const { novo, relogio } = cena([]), p = novo();
	assert.equal(p.falhou(FALHA(5)), false);
	assert.equal(p.falhou("faltou cobblestone para furnace"), false);
	assert.equal(p.falhou(FALHA(9)), false);
	assert.equal(p.falhou(FALHA(7)), true);
	assert.equal(p.espera, true);
	const q = novo();
	for (let i = 0; i < 5; i++) assert.equal(q.falhou("é noite, e sem armadura eu não vou caçar longe", { ja: true }), false);
	for (let i = 0; i < 5; i++, relogio.agora += 6 * 60_000) assert.equal(q.falhou(FALHA(1)), false, "espaçadas não contam");
});

test("ela vê o que há em volta e no que deu cada gesto, quebra o que prende, e o relatório só diz que resolveu depois de conferir", async () => {
	const { m, ctx, novo, pedidos, relogio, arquivo } = cena([
		{ gestos: [{ tipo: "quebrar", x: 1, y: 64, z: 0 }, { tipo: "quebrar", x: 9, y: 64, z: 0 }], depois: "resolvido" },
		{ gestos: [], depois: "resolvido" },
	]);
	m.mundo.set("1,64,0", "oak_planks").set("0,64,1", "chest[facing=north]");
	Object.assign(ctx.memoria, { mapa: new Memoria(":memory:").mapa });
	mapaDe(ctx).anotar("overworld", [{ cx: 4, cz: 0, y: 64, bioma: "beach", chao: { sand: 90 } }]);
	const p = novo();
	p.falhou(FALHA(5), { ja: true });
	assert.equal(await p.atender("dormir"), "resolveu");
	assert.equal(m.estado({ x: 1, y: 64, z: 0 }), "air");
	assert.equal(pedidos.length, 2, "um gesto falhou: ela olha de novo, mesmo tendo dito que resolvia");
	assert.deepEqual(pedidos[0]!.destino, { x: 5, y: 64, z: 0 });
	assert.match(pedidos[0]!.mapa!.join(), /sand a 72 ao leste/, "o que se viu por perto vai junto");
	const letra = Object.entries(pedidos[0]!.volta.legenda).find(([, id]) => id === "oak_planks")![0];
	assert.equal(pedidos[0]!.volta.camadas.find((c) => c.y === 64)!.linhas[7]![8], letra, "um a leste dele");
	assert.deepEqual(pedidos[1]!.tentativas[0]!.gestos.map((g) => g.deu.slice(0, 3)), ["ok", "não"]);
	assert.equal(lerRelatorios(arquivo).length, 0);
	relogio.agora += 4 * 60_000;
	p.conferir();
	const [r] = lerRelatorios(arquivo);
	assert.equal(r!.desfecho, "resolveu");
	assert.equal(r!.codigo, "abrir o que tapa a porta");
	assert.equal(r!.causa, "sem caminho de até");
	// Outro dia, o mesmo problema: ela recebe o que já resolveu.
	const q = novo();
	q.falhou(FALHA(3), { ja: true });
	await q.atender("dormir");
	assert.match(pedidos[2]!.antes[0]!, /^resolveu: tirar a tábua/);
});

test("baú, fornalha e o que tem lava encostada ela não quebra; se a mesma falha volta, o relatório diz", async () => {
	const gestos = [{ tipo: "quebrar" as const, x: 1, y: 64, z: 0 }], { m, novo, pedidos, arquivo } = cena([{ gestos }, { gestos: [{ tipo: "quebrar", x: -1, y: 64, z: 0 }] }, { gestos: [], depois: "resolvido" }]);
	m.mundo.set("1,64,0", "chest[facing=west]").set("-1,64,0", "stone").set("-2,64,0", "lava");
	const p = novo();
	p.falhou(FALHA(5), { ja: true });
	await p.atender("dormir");
	assert.match(m.estado({ x: 1, y: 64, z: 0 }), /chest/);
	assert.equal(m.estado({ x: -1, y: 64, z: 0 }), "stone");
	assert.match(pedidos[2]!.tentativas.map((t) => t.gestos[0]!.deu).join(), /chest fica como está.*lava encostada/);
	p.falhou(FALHA(8));
	assert.equal(lerRelatorios(arquivo)[0]!.desfecho, "voltou");
});

test("sem IA ele segue com as saídas do código, e não insiste em seguida", async () => {
	const { novo, arquivo } = cena([new SemIA("teto")]), p = novo();
	assert.equal(p.falhou(FALHA(5), { ja: true }), true);
	assert.equal(await p.atender("dormir"), "sem IA");
	assert.equal(p.falhou(FALHA(5), { ja: true }), false);
	assert.equal(lerRelatorios(arquivo)[0]!.desfecho, "sem IA");
});

test("cama, porta e escada saem com o lado para onde olham", async () => {
	const { m, ctx } = cena([]);
	m.mundo.set("1,64,0", "white_bed[facing=north,occupied=false,part=foot]");
	assert.ok(Object.values((await emVolta(ctx, await ctx.corpo.estado())).legenda).includes("white_bed[facing=north,part=foot]"));
});
