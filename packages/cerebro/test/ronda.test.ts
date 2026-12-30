import assert from "node:assert/strict";
import { test } from "node:test";
import { type QuadroDaEquipe, SemIA } from "../src/index.ts";
import { certo, criar, servidor } from "./falso.ts";

const quadro: QuadroDaEquipe = {
	motivo: "ronda de sempre", hora: "noite", vila: "2 de 20 obras prontas", metas: [{ meta: "cama e teto para todos", falta: "" }], problemas: ["Golem2 falhou duas vezes na mesma coisa"],
	golems: [{ nome: "Golem", fazendo: "nada" }, { nome: "Golem2", fazendo: "juntar ferro" }], estoque: { bread: 3 }, lotes: ["4: casa 1, por começar"],
	servicos: [{ id: "erguer 4", oque: "casa 1" }, { id: "arrumar", oque: "esvaziar a mochila" }], decisoes: [], pedidos: [], anotacoes: [], conversa: [],
};
const ronda = (...decisoes: object[]) => certo({ leitura: "tudo em ordem", decisoes });

test("a ronda manda o quadro inteiro e só devolve o que existe: Golem, serviço oferecido e item do jogo", async (t) => {
	const s = await servidor(t, ronda(
		{ tipo: "mandar", golem: "golem2", servico: "arrumar", motivo: "está cheio" },
		{ tipo: "mandar", golem: "Golem2", servico: "erguer 4", motivo: "duas ordens para o mesmo" },
		{ tipo: "mandar", golem: "Golem9", servico: "arrumar", motivo: "não existe" },
		{ tipo: "mandar", golem: "Golem", servico: "erguer 77", motivo: "não foi oferecido" },
		{ tipo: "estocar", item: "pedra filosofal", quantidade: 5, motivo: "não existe" },
		{ tipo: "anotar", texto: "o rio fica ao sul" },
		{ tipo: "evitar", servico: "juntar minecraft:iron_ingot", motivo: "dois não acharam" },
		{ tipo: "evitar", servico: "erguer 77", motivo: "não foi oferecido" },
	));
	const r = await criar(s.baseURL).conduzir(quadro);
	assert.deepEqual(r.decisoes, [{ tipo: "mandar", golem: "Golem2", servico: "arrumar", motivo: "está cheio" }, { tipo: "anotar", texto: "o rio fica ao sul" }, { tipo: "evitar", servico: "juntar iron_ingot", motivo: "dois não acharam" }]);
	const enviado = JSON.stringify(s.pedidos[0]);
	assert.match(enviado, /falhou duas vezes na mesma coisa/);
	assert.match(enviado, /por_comecar[\\":]+4: casa 1/);
});

test("cancelada, a ronda vira SemIA e não trava ninguém", async (t) => {
	const s = await servidor(t, ronda());
	await assert.rejects(criar(s.baseURL).conduzir(quadro, AbortSignal.abort()), (e: unknown) => e instanceof SemIA);
});

test("o mapa da equipe chega à ronda, e no pior caso não passa de umas seiscentas fichas", async (t) => {
	const s = await servidor(t, ronda());
	await criar(s.baseURL).conduzir({ ...quadro, mapa: ["no chão, o mais perto: sand 120 a leste (120, 0)", ...Array.from({ length: 9 }, () => "x".repeat(3000))] });
	const enviado = JSON.stringify(s.pedidos[0]);
	assert.match(enviado, /sand 120 a leste/);
	assert.ok((enviado.match(/x{20,}/g) ?? []).join("").length <= 1200, "três linhas cortadas");
});
