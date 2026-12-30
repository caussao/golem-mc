import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type DecisaoDoChefe, SemIA } from "@golem/cerebro";
import { ana, comTudo, type GolemDeMentira } from "./mentira.ts";

const MIN = 60_000;
type M = Awaited<ReturnType<typeof comTudo>>;
/** Só traduz a frase: quem junta é a equipe. */
const queJunta = { mandar: async (p: { frase: string }) => (/redstone/.test(p.frase) ? [{ tipo: "preparar", itens: [{ item: "redstone", quantidade: 32 }] }] : Promise.reject(new SemIA("desligada"))), conduzir: async () => { throw new SemIA("desligada"); } } as unknown as Cerebro;
const buscas = (gs: readonly GolemDeMentira[], item: string) => gs.flatMap((g) => g.historico).sort((a, b) => Number(a.chave.split(".")[1]) - Number(b.chave.split(".")[1])).flatMap((t) => (t.tipo === "juntar" && t.item === item ? [t.longe === true ? "longe" : "perto"] : []));
/** O tempo passa, tudo dá certo, menos juntar isto. */
async function semAchar(m: M, item: string, ms: number, chefe = m.outro) {
	for (const fim = m.relogio.agora + ms; m.relogio.agora < fim;) {
		await m.passar(chefe, 5000);
		await new Promise((r) => setImmediate(r));
		for (const g of m.golems) if (g.atual?.tipo === "juntar" && g.atual.item === item) g.acabar(`não achei ${item}`); else if (g.atual) m.acabar(g);
	}
}

test("dois seguidos não acharam: o próximo procura em outro lugar; nem assim, a equipe larga isso e avisa", async () => {
	const m = await comTudo(["G1", "G2", "G3"], (l) => l.tipo === "casa", { cerebro: queJunta });
	await m.passar(m.outro);
	await m.outro.pedir(ana, "junta 32 redstone");
	await semAchar(m, "redstone", 60 * MIN);
	const idas = buscas(m.golems, "redstone");
	assert.deepEqual(idas.slice(0, 4), ["perto", "perto", "longe", "longe"]);
	assert.ok(idas.length <= 6, `${idas.length} idas em uma hora`);
	const avisos = m.ditos.filter((d) => /Deixo isso de lado/.test(d));
	assert.match(avisos[0] ?? "", /não achei redstone.*por 20 minutos/);
	// Religar o chefe não faz ninguém repetir.
	const antes = idas.length, religado = m.novo();
	await semAchar(m, "redstone", 5 * MIN, religado);
	assert.ok(buscas(m.golems, "redstone").length <= antes + 1);
	// O dono pediu de novo: ele tenta outra vez, do começo.
	for (const g of m.golems) g.historico.length = 0;
	await religado.pedir(ana, "junta 32 redstone");
	await semAchar(m, "redstone", 1 * MIN, religado);
	assert.equal(buscas(m.golems, "redstone")[0], "perto");
});

test("deu certo: esquece as falhas de antes", async () => {
	const m = await comTudo(["G1", "G2", "G3"], (l) => l.tipo === "casa", { cerebro: queJunta });
	await m.passar(m.outro);
	await m.outro.pedir(ana, "junta 32 redstone");
	for (let i = 0; i < 400 && buscas(m.golems, "redstone").length < 2; i++) await semAchar(m, "redstone", 5000);
	const terceiro = () => m.golems.find((x) => x.atual?.tipo === "juntar" && x.atual.item === "redstone");
	for (let i = 0; i < 400 && !terceiro(); i++) {
		await m.passar(m.outro, 5000);
		for (const x of m.golems) if (x.atual && x !== terceiro()) m.acabar(x);
	}
	const g = terceiro() ?? assert.fail("ninguém foi mais longe");
	assert.ok(g.atual?.tipo === "juntar" && g.atual.longe);
	m.acabar(g);
	await m.passar(m.outro);
	for (const x of m.golems) x.historico.length = 0;
	await m.outro.pedir(ana, "junta 32 redstone");
	for (let i = 0; i < 300 && buscas(m.golems, "redstone").length === 0; i++) await semAchar(m, "redstone", 5000);
	assert.equal(buscas(m.golems, "redstone")[0], "perto");
});

test("a IA diz que ali não há como: ninguém mais vai, e ela mesma não consegue mandar", async () => {
	let vez = 0;
	const respostas: DecisaoDoChefe[][] = [[{ tipo: "evitar", servico: "juntar iron_ingot", motivo: "dois não acharam ferro" }], [{ tipo: "mandar", golem: "G1", servico: "juntar iron_ingot", motivo: "tenta" }]];
	const cerebro = { mandar: async () => { throw new SemIA("desligada"); }, conduzir: async () => ({ leitura: "", decisoes: respostas[vez++] ?? [] }) } as unknown as Cerebro;
	const m = await comTudo(["G1", "G2"], () => true, { cerebro });
	m.bau.iron_ingot = 0;
	const chefe = m.outro;
	await semAchar(m, "nada", 6 * MIN, chefe);
	assert.ok(vez >= 1);
	const antes = buscas(m.golems, "iron_ingot").length;
	m.bau.iron_ingot = 0;
	await semAchar(m, "nada", 20 * MIN, chefe);
	assert.ok(vez >= 2, "ela tentou de novo");
	assert.equal(buscas(m.golems, "iron_ingot").length, antes);
	m.bau.iron_ingot = 0;
	await semAchar(m, "nada", 25 * MIN, chefe);
	assert.ok(buscas(m.golems, "iron_ingot").length > antes, "passada a meia hora, vale tentar");
});
