import assert from "node:assert/strict";
import { test } from "node:test";
import { SEM_BICHO } from "@golem/habilidades";
import type { Lote } from "@golem/construcao";
import { jaTem, semComidaParaOsBichos } from "../src/criacao.ts";
import { comVila } from "./mentira.ts";

const cercado = (bicho: string) => ({ id: 1, tipo: "cercado", nome: "cercado", estado: "pronto", pedido: { campo: "cercado", bicho } }) as unknown as Lote;

test("cercado de vacas não vale por cercado de ovelhas", () => {
	assert.equal(jaTem(cercado("cow"), { campo: "cercado", bicho: "sheep" }), false);
	assert.equal(jaTem(cercado("cow"), { campo: "cercado", bicho: "cow" }), true);
	assert.equal(jaTem(cercado("cow"), { campo: "cercado" }), true);
});

test("sem trigo nos baús ninguém vai buscar bicho; ovelha já criada se tosquia assim mesmo", () => {
	assert.match(semComidaParaOsBichos(cercado("cow"), {}, false)!, /não há wheat/);
	assert.match(semComidaParaOsBichos(cercado("sheep"), { wheat: 1 }, false)!, /não há wheat/);
	assert.equal(semComidaParaOsBichos(cercado("sheep"), {}, true), undefined);
	assert.equal(semComidaParaOsBichos(cercado("cow"), { wheat: 2 }, false), undefined);
	assert.equal(semComidaParaOsBichos(cercado("chicken"), {}, false), undefined);
});

test("a vila já nasce com ovelhas e vacas; pronto o cercado, alguém traz os bichos assim que há trigo, e volta depois", async () => {
	const m = await comVila(["G1", "G2"], "faz uma vila com 4 casas"), { vila } = m.chefe;
	for (const x of m.golems) { x.cuida = true; const { origem: o, projeto: p } = vila!.lotes.find((l) => l.dormitorio)!; x.tem = { camaNaMao: false, semFerro: [], cama: { x: o!.x + (p!.tamanho.x >> 1), y: o!.y + 1, z: o!.z + (p!.tamanho.z >> 1) } }; }
	m.relogio.agora += 60 * 60_000;
	const nomes = vila!.lotes.map((l) => l.nome);
	assert.ok(nomes.includes("cercado de ovelhas") && nomes.includes("cercado de vacas"), nomes.join(", "));
	const ovelhas = vila!.lotes.find((l) => l.nome === "cercado de ovelhas")!;
	const dela = () => m.golems.filter((x) => x.atual?.tipo === "cuidar" && x.atual.obra.bicho === "sheep");
	for (let i = 0; i < 400 && ovelhas.estado !== "pronto"; i++) { for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe); }
	assert.equal(ovelhas.estado, "pronto", vila!.lotes.map((l) => `${l.nome} ${l.estado}`).join("; ") + JSON.stringify(m.golems.map((x) => x.atual?.texto)));
	for (let i = 0; i < 6; i++) { assert.equal(dela().length, 0, "sem trigo não adianta ir"); for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe); }
	for (const x of m.golems) x.estoque = { wheat: 12, bread: 64 };
	let foi = 0;
	const diz: string[] = [];
	for (let i = 0; i < 12 && foi === 0; i++) { for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe); foi = dela().length; diz.push(m.golems.map((x) => x.atual?.texto ?? "nada").join(" / ")); }
	assert.equal(foi, 1, `um só, e logo: ${diz.join("; ")}`);
	dela()[0]!.acabar();
	for (const x of m.golems) x.estoque = { bread: 64 };
	let voltou = 0;
	for (let i = 0; i < 200 && voltou === 0; i++) { for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe, 30_000); voltou = dela().length; }
	assert.equal(voltou, 1, "vinte minutos depois, para tosquiar de novo");
});

test("sem vaca ao alcance, ninguém mais sai atrás dela por quarenta minutos; as ovelhas seguem", async () => {
	const m = await comVila(["G1", "G2"], "faz uma vila com 4 casas"), { vila } = m.chefe;
	for (const x of m.golems) { x.cuida = true; const { origem: o, projeto: p } = vila!.lotes.find((l) => l.dormitorio)!; x.tem = { camaNaMao: false, semFerro: [], cama: { x: o!.x + (p!.tamanho.x >> 1), y: o!.y + 1, z: o!.z + (p!.tamanho.z >> 1) } }; }
	m.relogio.agora += 60 * 60_000;
	const vacas = vila!.lotes.find((l) => l.nome === "cercado de vacas")!, dela = (b: string) => m.golems.filter((x) => x.atual?.tipo === "cuidar" && x.atual.obra.bicho === b);
	for (let i = 0; i < 400 && vacas.estado !== "pronto"; i++) { for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe); }
	for (const x of m.golems) x.estoque = { wheat: 12, bread: 64 };
	for (let i = 0; i < 40 && dela("cow").length === 0; i++) { for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe); }
	dela("cow")[0]!.acabar(`andei uns 272 blocos e olhei 4 lugares: não há cow ${SEM_BICHO}`);
	const de = m.relogio.agora;
	let voltou = 0, ovelhas = 0;
	for (let i = 0; i < 300 && voltou === 0; i++) { for (const x of m.golems) if (x.atual) x.acabar(); await m.passar(m.chefe, 30_000); ovelhas += dela("sheep").length; if (dela("cow").length > 0) voltou = m.relogio.agora - de; }
	assert.ok(voltou >= 40 * 60_000 && voltou < 60 * 60_000, `voltou depois de ${voltou / 60_000} min`);
	assert.ok(ovelhas > 0, "o resto da criação não para");
});
