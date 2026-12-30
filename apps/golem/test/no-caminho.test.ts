import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import type { Bloco, Corpo, OpcoesIr, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../src/gerente.ts";
import { donos, mundoVazio } from "./mundo.ts";

const chave = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const jogo = new Jogo(
	[{ id: "raw_iron_block", onde: "mesa", resultado: "raw_iron_block", quantidade: 1, largura: 1, grade: [["raw_iron"]], cabeNoInventario: true }],
	new Map([["iron_ore", "pickaxe"], ["deepslate_iron_ore", "pickaxe"]]), new Map(),
);

/** Um chão liso com ferros em cima. Cada um que ele quebra vai direto para a mochila. */
function comFerros(ferros: readonly Pos[]) {
	const m = mundoVazio();
	const restam = new Map(ferros.map((p) => [chave(p), p]));
	let onde: Pos = { x: 0.5, y: 64, z: 0.5 };
	const mapa: Partial<Corpo> = {
		estado: async () => ({ ...(m.fixos.estado as object), ...onde }) as never,
		inventario: async () => [
			{ espaco: 0, item: "stone_pickaxe", quantidade: 1 },
			...(restam.size < ferros.length ? [{ espaco: 1, item: "raw_iron", quantidade: ferros.length - restam.size }] : []),
		] as never,
		blocos: async (ps) => ps.map((p) => {
			const id = restam.has(chave(p)) ? "iron_ore" : p.y < 64 ? "stone" : "air";
			return { ...p, id, estado: id, ar: id === "air", carregado: true, altura: id === "air" ? 0 : 1, dureza: 1, soltaItem: true } as Bloco;
		}),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [...restam.values()].map((p) => ({ ...p, id: "iron_ore", exposto: true })) }),
		quebrar: async (p) => void restam.delete(chave(p)),
		ir: async (p: Pos, o?: OpcoesIr) => { onde = { x: p.x - (o?.alcance ?? 0) * 0.9, y: 64, z: p.z }; return true; },
		navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }),
	};
	const corpo = new Proxy(m.corpo, { get: (b, nome) => Reflect.get(mapa, nome) ?? Reflect.get(b, nome) });
	return { ...m, corpo, sobrou: () => [...restam.keys()] };
}

test("o que ele pega no caminho conta no pedido: leva o veio inteiro e não vai atrás de outro", async () => {
	const veio = [[2, 64, 0], [3, 64, 0], [3, 65, 0], [2, 65, 1], [3, 66, 1]].map(([x, y, z]) => ({ x: x!, y: y!, z: z! }));
	const m = comFerros([...veio, { x: 20, y: 64, z: 0 }]);
	const diario: string[] = [];
	const memoria = new Memoria(":memory:");
	const g = new Gerente({ corpo: m.corpo, memoria, jogo, donos, modo: "ajudante", registrar: (t) => void diario.push(t) });
	const rodando = g.rodar();
	const pronto = () => m.ditos.some((d) => d.startsWith("Ana, pronto"));
	try {
		await dormir(100);
		m.dizer("Ana", "pega 2 raw_iron");
		for (let i = 0; i < 150 && !pronto(); i++) await dormir(100);
	} finally {
		g.encerrar();
		await rodando;
		memoria.fechar();
	}
	const tudo = [...diario, ...m.ditos].join("\n");
	assert.ok(pronto(), tudo);
	assert.ok(diario.some((d) => d.startsWith("no caminho: iron_ore")), tudo);
	assert.deepEqual(m.sobrou(), ["20,64,0"], tudo);
});

test("o passo parou na pedra por falta de picareta: ela entra no plano antes do resto", async () => {
	const m = mundoVazio(), areia = { x: 6, y: 44, z: 0 }, diario: string[] = [], memoria = new Memoria(":memory:");
	const mapa: Partial<Corpo> = {
		blocos: async (ps) => ps.map((p) => {
			const id = chave(p) === chave(areia) ? "sand" : p.y < 64 ? "stone" : "air";
			return { ...p, id, estado: id, ar: id === "air", carregado: true, altura: id === "air" ? 0 : 1, dureza: 1.5, soltaItem: true } as Bloco;
		}),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [{ ...areia, id: "sand", exposto: true }] }),
	};
	const corpo = new Proxy(m.corpo, { get: (b, nome) => Reflect.get(mapa, nome) ?? Reflect.get(b, nome) });
	const comPicareta = new Jogo([{ id: "wooden_pickaxe", onde: "mesa", resultado: "wooden_pickaxe", quantidade: 1, largura: 1, grade: [["oak_log"]], cabeNoInventario: true }, { id: "sandstone", onde: "mesa", resultado: "sandstone", quantidade: 1, largura: 1, grade: [["sand"]], cabeNoInventario: true }], new Map([["stone", "pickaxe"], ["sand", "shovel"], ["oak_log", "axe"]]), new Map());
	const g = new Gerente({ corpo, memoria, jogo: comPicareta, donos, modo: "ajudante", registrar: (t) => void diario.push(t) });
	const rodando = g.rodar(), achou = () => diario.findIndex((d) => /preciso de uma picareta .* Faço uma antes de continuar/.test(d));
	try {
		await dormir(100);
		m.dizer("Ana", "pega 2 sand");
		for (let i = 0; i < 600 && !(achou() >= 0 && diario.length > achou() + 1); i++) await dormir(100);
	} finally {
		g.encerrar();
		await rodando;
		memoria.fechar();
	}
	assert.ok(achou() >= 0 && diario.slice(achou()).some((d) => d.includes("oak_log")), [...diario, ...m.ditos].join("\n"));
	assert.deepEqual(m.acoes.filter((a) => a === "quebrar"), [], "não bateu na pedra com a mão");
});
