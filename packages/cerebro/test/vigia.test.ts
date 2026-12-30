import assert from "node:assert/strict";
import { test } from "node:test";
import { type Apontamento, comProva, contas, diarioLimpo, enxugar, fila, oQueInteressa, type PedidoDeVigia, SemIA, separar, type Visto } from "../src/index.ts";
import { certo, criar, erro, servidor } from "./falso.ts";

const hora = (s: number) => new Date(Date.UTC(2026, 0, 1, 14, 0, s)).toISOString().slice(11, 19);
const linha = (s: number, quem: string, oque: string) => ` ${(100 + s).toFixed(1)}  [${quem}] ${hora(s)}  ${oque}`;
const RECUSA = "não vou de /tp até Golem2: morri ali perto há pouco";
const suspeita = (mais: Partial<Apontamento> = {}): Apontamento => ({ golem: "Golem3", caso: "repetindo", erro: "repete a recusa", prova: `[Golem3] ${hora(0)}  ${RECUSA}`, gravidade: 2, conhecido: "", ...mais });
const pedido = (diario: string[]): PedidoDeVigia => ({ vila: "210", estado: [], contas: contas(diario), notas: "", ja: [], diario: enxugar(diario) });

test("enxugar: um laço de dois que se alternam vira duas linhas, com a conta e a hora da última", () => {
	const laco = Array.from({ length: 200 }, (_, i) => linha(Math.floor(i / 10), "Golem3", i % 2 ? RECUSA : RECUSA.replace("Golem2", "Golem4")));
	const e = enxugar([...laco, linha(30, "Golem", "dormindo")]);
	// Sem os números, "Golem2" e "Golem4" são a mesma linha.
	assert.deepEqual(e, [`[Golem3] ${hora(0)}  ${RECUSA.replace("Golem2", "Golem4")} (×200 até ${hora(19)})`, `[Golem] ${hora(30)}  dormindo`]);
});

test("enxugar: não junta Golems diferentes nem o que voltou depois de muita coisa", () => {
	const outras = ["a", "b", "c", "d", "e", "f"].map((x, i) => linha(i + 1, "chefe", `coisa ${x}`));
	const e = enxugar([linha(0, "Golem", "dormindo"), ...outras, linha(9, "Golem", "dormindo"), linha(9, "Golem2", "dormindo")]);
	assert.equal(e.length, 8 + 1);
	assert.ok(e.every((l) => !l.includes("×")));
});

test("diarioLimpo: tira o servidor e a saudação, e deixa os casos medidos", () => {
	const caso = " 402.7  CASO parado: Golem2 há 63 s em dormir";
	assert.deepEqual(diarioLimpo([" 1.0  servidor: Done", " 1.0  [Golem] IA ligada: até US$ 1 por hora", " 2.0  [chefe] 14:03:02  IA (estrategista): US$ 0.0521, 9.0 s", "", caso, linha(1, "Golem", "dormindo")]), [caso, linha(1, "Golem", "dormindo")]);
});

test("contas: acha sem IA a repetição, o lugar sem saída, o silêncio e a obra que anda para trás", () => {
	const c = contas([
		...Array.from({ length: 30 }, (_, i) => linha(Math.floor(i / 10), "Golem3", RECUSA)),
		linha(4, "Golem", "falhou: sem caminho de (21 64 -124) até (1 2 3)"), linha(5, "Golem2", "falhou: sem caminho de (21 64 -124) até (4 5 6)"), linha(6, "Golem", "o baú em (1 2 3) fica para depois: sem caminho de (21 64 -124) até (9 9 9)"),
		...[10, 20, 12, 22, 15].map((n, i) => linha(10 + i, "Golem4", `obra ${n}/72: 1 de 1 em (1 2 3), 1.0 s`)),
		linha(19, "chefe", "Golem fica com: cuidar: bosque (já deu tempo de crescer)"), linha(20, "Golem", "não chego na árvore em (1 2 3)"), linha(280, "Golem", "dormindo"), linha(281, "Golem2", "andando em círculos perto de (1 2 3), sem chegar a (4 5 6)"),
	]).join("\n");
	assert.match(c, /^30 vezes de 14:00:00 a 14:00:02 \(Golem3\): não vou de \/tp/m);
	assert.match(c, /3 vezes sem caminho saindo de \(21 64 -124\).*\(Golem, Golem2\)/);
	assert.match(c, /^Golem sem dizer nada por 260 s, de 14:00:20 a 14:04:40; a última linha: não chego na árvore em \(1 2 3\); o serviço: cuidar: bosque/m);
	assert.match(c, /^Golem2, 14:04:41: andando em círculos/m);
	assert.match(c, /a obra de Golem4 andou para trás 2 vezes: 10, 20, 12, 22, 15 de 72/);
});

test("contas: trabalho que se repete por natureza não conta", () => {
	const s = Array.from({ length: 20 }, (_, i) => linha(i * 4, "Golem", i % 2 ? "árvore em (1 2 3), 5 troncos" : `obra ${i}/72: 1 de 1 em (1 2 3), 1.0 s`));
	assert.deepEqual(contas(s), []);
});

test("comProva: aceita a linha copiada com ou sem a conta e os segundos, e recusa a inventada e a curta demais", () => {
	const diario = enxugar([linha(0, "Golem3", RECUSA), linha(1, "Golem3", RECUSA)]);
	const certas = [diario[0]!, linha(0, "Golem3", RECUSA), RECUSA, `${diario[0]!.replace(/ \(×.*/, "")}`];
	assert.equal(comProva(certas.map((prova) => suspeita({ prova })), diario).length, 4);
	assert.deepEqual(comProva([suspeita({ prova: "[Golem3] 14:00:00  caí na lava e morri" }), suspeita({ prova: "Golem3" }), suspeita({ prova: "" })], [...diario, "curta"]), []);
});

test("oQueInteressa: em volta da prova, e só quem está envolvido e o chefe", () => {
	const diario = Array.from({ length: 300 }, (_, i) => linha(i, ["Golem", "Golem3", "chefe"][i % 3]!, `passo ${String.fromCharCode(97 + (i % 26))}${i}`));
	const fica = oQueInteressa(diario, [suspeita({ prova: diario[151]! })], 10);
	assert.equal(fica.length, 20);
	assert.ok(fica.includes(diario[151]!) && fica.every((l) => !l.includes("[Golem]")));
	// A prova que veio das contas não está em linha nenhuma: vale o fim.
	assert.ok(oQueInteressa(diario, [suspeita({ prova: "Golem3 sem dizer nada por 260 s" })], 10).includes(diario.at(-1)!));
});

test("vigiar: usa o modelo da triagem com folga para pensar, e joga fora o que não está no diário", async (t) => {
	const diario = [linha(0, "Golem3", RECUSA), linha(1, "Golem3", RECUSA)];
	const s = await servidor(t, certo({ erros: [suspeita(), suspeita({ prova: "[Golem3] 14:00:00  caí na lava e morri" })], notas: "x".repeat(2000) }));
	const r = await criar(s.baseURL).vigiar(pedido(diario));
	assert.deepEqual(r.erros, [suspeita()]);
	assert.ok(r.notas.length <= 700);
	const { corpo } = s.pedidos[0]!;
	assert.equal(corpo.model, "claude-haiku-5-5");
	// Com os 2000 da triagem o Haiku ainda estava pensando quando a resposta era cortada: toda olhada falhava.
	assert.ok(corpo.max_tokens >= 12_000);
	assert.match(corpo.messages[0]!.content, /×2 até 14:00:01/);
});

test("conferirVigia: junta a cada apontamento a chave, a causa e a regra, e aceita o que faltou se houver prova", async (t) => {
	const { conhecido: _, ...falta } = suspeita({ golem: "Golem", caso: "noite", prova: linha(3, "Golem", "o mutirão da cama não deu certo") });
	const laudo = { chave: "tp-em-laco", causa: "tenta sem pausa", regra: "recusou, vai a pé" };
	const s = await servidor(t, certo({ conferidos: [{ procede: true, ...laudo }, { procede: false, chave: "nada", causa: "é normal", regra: "" }], faltou: [{ ...falta, ...laudo }, { ...falta, ...laudo, prova: "linha que não existe em lugar nenhum" }] }));
	const p = pedido([linha(0, "Golem3", RECUSA), linha(3, "Golem", "o mutirão da cama não deu certo")]);
	const r = await criar(s.baseURL).conferirVigia({ ...p, chaves: ["tp-em-laco"] }, [suspeita(), suspeita({ erro: "outro" })]);
	assert.deepEqual(r.map((c) => [c.golem, c.procede, c.chave]), [["Golem3", true, "tp-em-laco"], ["Golem3", false, "nada"], ["Golem", true, "tp-em-laco"]]);
	assert.ok(!("conhecido" in r[0]!));
	assert.notEqual(s.pedidos[0]!.corpo.model, "claude-haiku-5-5");
	assert.match(s.pedidos[0]!.corpo.messages[0]!.content, /"chaves":\["tp-em-laco"\]/);
});

test("vigiar: a queda da IA vira SemIA com o que o servidor disse, e não uma lista vazia", async (t) => {
	const s = await servidor(t, erro(500, "api_error", { "x-should-retry": "false" }));
	await assert.rejects(criar(s.baseURL).vigiar(pedido([linha(0, "Golem", "dormindo")])), (e: unknown) => e instanceof SemIA && e.motivo === "fora-do-ar" && /500 api_error: não deu/.test(e.message));
});

test("separar: só é o mesmo erro com a mesma chave e o mesmo caso; o resto vai para o fiscal", () => {
	const { conhecido: _, ...base } = suspeita();
	const causas = fila([{ ...base, chave: "tp-em-laco", vila: "200", procede: true, causa: "", regra: "", quando: "2026-12-30T17:00:00Z" }]);
	const e = (erro: string, mais: Partial<Apontamento>) => suspeita({ erro, ...mais });
	const r = separar([
		e("igual", { conhecido: "tp-em-laco" }), e("outro caso", { conhecido: "tp-em-laco", caso: "obra" }), e("chave que não existe", { conhecido: "inventada" }),
		e("novo", {}), e("na mão do fiscal", { conhecido: "em-conferencia" }), e("já recusado", { conhecido: "nao-e-erro" }),
	], causas);
	assert.deepEqual(r.novos.map((x) => x.erro), ["outro caso", "chave que não existe", "novo"]);
	assert.deepEqual(r.deNovo.map((x) => [x.erro.erro, x.causa.chave]), [["igual", "tp-em-laco"]]);
});

test("fila: junta a mesma causa de vilas diferentes e põe na frente a que mais pesa", () => {
	const { conhecido: _, ...base } = suspeita();
	const v = (chave: string, vila: string, gravidade: 1 | 2 | 3, procede = true): Visto => ({ ...base, chave, vila, gravidade, procede, causa: "", regra: "", quando: `2026-12-30T17:0${gravidade}:00Z` });
	const f = fila([v("feio", "200", 1), v("feio", "200", 1), v("preso", "200", 2), v("preso", "210", 3), v("so-uma", "240", 3), v("engano", "240", 3, false)]);
	assert.deepEqual(f.map((c) => [c.chave, c.vezes, c.vilas, c.gravidade]), [["preso", 2, ["200", "210"], 3], ["so-uma", 1, ["240"], 3], ["feio", 2, ["200"], 1]]);
	assert.equal(f[0]!.exemplo.vila, "210");
});
