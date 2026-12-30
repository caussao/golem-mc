import assert from "node:assert/strict";
import { test } from "node:test";
import { MundoFalso } from "../../../packages/habilidades/test/mundo-falso.ts";
import { mudar } from "../src/comum.ts";
import { lerTarefa } from "../src/equipe.ts";

test("mudança para casa sem cama: pega a que sobra no estoque; se um colega ainda está sem nenhuma, leva a sua", async () => {
	const casa = { x: 0, y: 64, z: 0 }, antiga = { x: 9, y: 64, z: 9 };
	for (const semCama of [false, true]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto(), pedidos: unknown[] = [];
		m.mundo.set("9,64,9", "white_bed[facing=north,part=foot]").set("9,64,8", "white_bed[facing=north,part=head]");
		ctx.memoria.guardar("cama", antiga);
		ctx.memoria.guardar("meus", ["20,64,20"]);
		Object.assign(ctx.memoria, {
			todos: (tipo: string) => (tipo === "bau" ? [{ id: 1, tipo: "bau", chave: "chest", dimensao: "overworld", x: 20, y: 64, z: 20, dados: { itens: { red_bed: 1 } } }] : []),
			naCelula: (_: string, __: string, nome: string) => [{ chave: "camas-da-equipe", dados: { conta: JSON.stringify({ camas: nome === "G2" && semCama ? 0 : 1, las: {} }) } }],
		});
		Object.assign(ctx, { equipe: { nome: "G1", colegas: () => [{ nome: "G2", x: 0, y: 64, z: 0, dimensao: "overworld" }], alheias: () => new Map(), terras: [] }, comandos: { tp: false } });
		const r = await mudar(ctx, casa, "south", { avancar: async (p: unknown) => { pedidos.push(p); return "pronto"; } } as never);
		if (semCama) {
			assert.equal(r, "pronto", ctx.diario.join("\n"));
			assert.deepEqual(pedidos, []);
			assert.match(m.estado(casa), /^white_bed\[.*facing=south/);
		} else {
			assert.equal(r, "andou");
			assert.deepEqual(pedidos, [{ tipo: "ter", item: "red_bed", quantidade: 1 }]);
			assert.match(m.estado(antiga), /_bed/);
		}
	}
});

test("a tarefa de morar traz o rumo da cabeceira, e um rumo que não existe é recusado", () => {
	const t = { chave: "a-1", texto: "me mudar", tipo: "morar", cama: { x: 1, y: 64, z: 1 }, rumo: "south" };
	assert.deepEqual(lerTarefa(t), t);
	assert.throws(() => lerTarefa({ ...t, rumo: "cima" }), /rumo/);
});
