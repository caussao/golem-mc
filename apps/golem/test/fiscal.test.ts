import assert from "node:assert/strict";
import { test } from "node:test";
import { type Bloco, type Corpo, CorpoJusto, type Pos, type Vista } from "@golem/corpo";
import { Fiscal } from "../../../ferramentas/fiscal.ts";

/** Um corredor na pedra: ferro na parede em (5,65,1) e outro escondido em (5,65,3). */
function mundo() {
	const ferro = new Set(["5,65,1", "5,65,3"]);
	const ditos: string[] = [];
	const corpo = {
		estado: async () => ({ x: 0.5, y: 64, z: 0.5, dimensao: "overworld" }),
		blocos: async (ps: readonly Pos[]) => ps.map((p) => {
			const id = ferro.has(`${p.x},${p.y},${p.z}`) ? "iron_ore" : p.z === 0 && p.x >= 0 && p.x <= 10 && (p.y === 64 || p.y === 65) ? "air" : "stone";
			return { ...p, carregado: true, id, estado: id, ar: id === "air", altura: id === "air" ? 0 : 1, dureza: 1.5 } as Bloco;
		}),
		quebrar: async () => {}, falar: async (t: string) => void ditos.push(t),
	} as unknown as Corpo;
	return corpo;
}

test("o fiscal aprova o que dá para ver, e separa o que saiu às cegas do que foi escolhido escondido", async () => {
	const f = new Fiscal(mundo());
	const c = new CorpoJusto(f, { percepcao: "justo", aoVer: f.aoVer });
	f.filtrado = c;
	await c.blocos([{ x: 5, y: 65, z: 1 }, { x: 5, y: 65, z: 3 }]);
	f.lerDiario("indo até iron_ore em (5 65 1) (faltam 1 raw_iron)");
	await c.quebrar({ x: 5, y: 65, z: 1 });
	await c.quebrar({ x: 5, y: 65, z: 3 });
	await f.terminar();
	assert.deepEqual([f.aprovadas, f.reprovadas, f.escolhas, f.escolhasRuins], [1, [], 1, []]);
	assert.deepEqual(f.escavados.map((e) => e.como), ["visto", "às cegas"]);
});

test("o fiscal pega quem trapaceia", async () => {
	const f = new Fiscal(mundo());
	// Um corpo que não filtra nada e jura que viu.
	f.filtrado = f;
	const mentira: Vista = { x: 5, y: 65, z: 3, id: "iron_ore", dimensao: "overworld", olhos: { x: 0.5, y: 65.62, z: 0.5 }, ponto: { x: 5.5, y: 65.5, z: 2.99 } };
	f.aoVer(mentira);
	f.lerDiario("indo até iron_ore em (9 60 9) (faltam 1 raw_iron)");
	await f.quebrar({ x: 5, y: 65, z: 3 });
	await f.falar("/kill");
	await f.terminar();
	assert.match(f.reprovadas[0]!, /stone em .* tapa a vista/);
	assert.equal(f.escolhasRuins.length, 1);
	assert.deepEqual([f.escavados[0]!.como, f.comandos], ["ESCONDIDO", ["/kill"]]);
});
