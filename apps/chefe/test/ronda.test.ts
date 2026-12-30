import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type DecisaoDoChefe, type QuadroDaEquipe, type Ronda, SemIA } from "@golem/cerebro";
import { comTudo, oque } from "./mentira.ts";

const casa = (l: any) => l.tipo === "casa";
/** Uma IA que responde o que o teste mandar, na hora em que ele mandar. */
function ia(responde: (q: QuadroDaEquipe) => DecisaoDoChefe[] | Promise<DecisaoDoChefe[]>) {
	const quadros: QuadroDaEquipe[] = [];
	const conduzir = async (q: QuadroDaEquipe): Promise<Ronda> => { quadros.push(q); return { leitura: "vi", decisoes: await responde(q) }; };
	return { quadros, cerebro: { mandar, conduzir } as unknown as Cerebro };
}
const mandar = async () => { throw new SemIA("desligada"); };
const voltas = async (m: { passar(c: any, ms?: number): Promise<void>; outro: any }, n = 3, ms?: number) => { for (let i = 0; i < n; i++) { await m.passar(m.outro, ms); await new Promise((r) => setImmediate(r)); } };

test("a ronda recebe a situação toda, e o que ela manda chega ao Golem com o motivo", async () => {
	let mandou = false;
	const { quadros, cerebro } = ia((q) => {
		if (mandou) return [];
		mandou = true;
		return [{ tipo: "mandar", golem: "G2", servico: "juntar coal", quantidade: 20, motivo: "sem carvão a vila fica no escuro" }, { tipo: "avisar", texto: "falta carvão, G2 vai buscar" }];
	});
	const m = await comTudo(["G1", "G2", "G3"], casa, { cerebro });
	for (const g of m.golems) g.mais = { corpo: { vida: 18, fome: 15 }, hora: { noite: false, falta: 6 * 60_000 }, leva: { cobblestone: 12 }, mortes: [{ quando: 1_000_000, como: "morri para um creeper" }] };
	await voltas(m, 80);
	const q = quadros[0]!;
	assert.equal(q.golems.length, 3);
	assert.match(q.golems[0]!.mortes!, /creeper/);
	assert.match(q.hora, /dia, faltam \d+ min/);
	assert.ok(q.metas.length >= 6 && q.servicos.length > 0 && q.lotes.length > 0);
	const g2 = m.golems[1]!;
	assert.ok(g2.historico.some((t) => t.tipo === "juntar" && t.item === "coal" && t.quantidade === 20), g2.historico.map((t) => t.texto).join());
	assert.equal(m.ditos.filter((d) => d === "falta carvão, G2 vai buscar").length, 1);
});

test("a IA lenta não segura a equipe, e o que ela disser de quem já mudou de serviço não vale mais", async () => {
	let solta = (_: DecisaoDoChefe[]) => {};
	const { quadros, cerebro } = ia(() => new Promise((r) => { solta = r; }));
	const m = await comTudo(["G1", "G2", "G3"], casa, { cerebro });
	await voltas(m, 100, 4000);
	assert.equal(quadros.length, 1, "uma de cada vez");
	assert.ok(m.golems.every((g) => g.atual), "todos trabalham enquanto ela pensa");
	const g1 = m.golems[0]!;
	m.acabar(g1);
	await voltas(m, 2);
	const antes = g1.historico.length;
	solta([{ tipo: "mandar", golem: "G1", servico: "juntar coal", motivo: "x" }]);
	await voltas(m, 3);
	assert.equal(g1.historico.length, antes, `${oque(g1)}: fica no que pegou`);
});

test("sem IA, no teto ou de uma versão sem ronda, a equipe trabalha do mesmo jeito", async () => {
	const semRonda = { mandar } as unknown as Cerebro;
	const noTeto = { mandar, conduzir: async () => { throw new SemIA("teto"); } } as unknown as Cerebro;
	const quebrada = { mandar, conduzir: () => { throw new Error("quebrou"); } } as unknown as Cerebro;
	const historicos: string[] = [];
	for (const cerebro of [undefined, semRonda, noTeto, quebrada]) {
		const m = await comTudo(["G1", "G2"], casa, cerebro ? { cerebro } : {});
		await voltas(m, 100, 4000);
		historicos.push(m.golems.map((g) => g.historico.map((t) => t.texto).join()).join(" | "));
	}
	assert.equal(new Set(historicos).size, 1, historicos.join("\n"));
});

test("o código continua dono do que é possível: obra no escuro, serviço repetido e coisa que não existe são recusados", async () => {
	let vez = 0;
	const { quadros, cerebro } = ia((q) => {
		if (vez++ > 0) return [];
		const erguer = q.servicos.find((s) => s.id.startsWith("erguer"))?.id ?? "erguer 1";
		return [
			{ tipo: "mandar", golem: "G1", servico: erguer, motivo: "anda" }, { tipo: "mandar", golem: "G2", servico: "erguer 999", motivo: "x" },
			{ tipo: "mandar", golem: "Fulano", servico: "arrumar", motivo: "x" }, { tipo: "acrescentar", pedido: { estilo: "moderna" }, motivo: "mais uma" }, { tipo: "primeiro", lotes: [999], motivo: "x" },
		];
	});
	const m = await comTudo(["G1", "G2", "G3"], (l) => casa(l) && l.id % 2 === 0, { cerebro });
	const total = m.outro.vila!.lotes.length;
	for (const g of m.golems) { g.tem = { ...g.tem!, semFerro: ["iron_chestplate"] }; g.mais = { hora: { noite: true, falta: 0 } }; }
	m.bau.iron_ingot = 0;
	await voltas(m, 80);
	assert.ok(quadros.length >= 1);
	assert.ok(m.golems.every((g) => !g.historico.some((t) => t.tipo === "erguer")), m.golems.map(oque).join());
	assert.equal(m.outro.vila!.lotes.length, total);
	assert.ok(m.golems.every((g) => g.atual));
	await voltas(m, 1, 6 * 60_000);
	await voltas(m, 3);
	assert.ok(quadros.at(-1)!.decisoes.some((d) => /não deu para fazer/.test(d)), "e ela fica sabendo");
});

test("quem falhou não recebe de novo a mesma coisa enquanto outro pode, nem depois de o chefe reiniciar", async () => {
	const m = await comTudo(["G1", "G2", "G3"], casa);
	await voltas(m, 2);
	const g = m.golems.find((x) => x.atual?.tipo === "erguer")!, lote = g.atual!.tipo === "erguer" ? (g.atual as any).obra.chave : "";
	g.acabar("não consegui: sem caminho");
	const outro = m.novo();
	for (let i = 0; i < 60; i++) await m.passar(outro);
	assert.equal(g.historico.filter((t) => t.tipo === "erguer" && t.obra.chave === lote).length, 1, g.historico.map((t) => t.texto).join());
	assert.ok(m.golems.every((x) => x.atual), "ninguém parado");
});
