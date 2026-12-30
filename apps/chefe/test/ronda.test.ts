import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type DecisaoDoChefe, type QuadroDaEquipe, type Ronda, SemIA } from "@golem/cerebro";
import { comTudo, obrasEmCurso, oque } from "./mentira.ts";

const casa = (l: any) => l.tipo === "casa";
const MORTE = { mortes: [{ quando: 1_000_000, como: "morri para um creeper" }] };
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
		return [{ tipo: "mandar", golem: "G1", servico: "juntar coal", quantidade: 20, motivo: "sem carvão a vila fica no escuro" }, { tipo: "avisar", texto: "falta carvão, G1 vai buscar" }];
	});
	const m = await comTudo(["G1", "G2", "G3"], casa, { cerebro });
	for (const g of m.golems) g.mais = { corpo: { vida: 18, fome: 15 }, hora: { noite: false, falta: 6 * 60_000 }, leva: { cobblestone: 12 }, mapa: g.id === "G1" ? [] : ["no chão, o mais perto: sand 120 a leste (120, 0)"], mortes: [{ quando: 1_000_000, como: "morri para um creeper" }] };
	for (let i = 0; i < 100; i++) { for (const g of m.golems) if (g.atual?.tipo === "erguer") g.andar(0); await voltas(m, 1); }
	const q = quadros[0]!;
	assert.equal(q.golems.length, 3);
	assert.match(q.golems[0]!.mortes!, /creeper/);
	assert.deepEqual(q.mapa, ["no chão, o mais perto: sand 120 a leste (120, 0)"], "de quem já tem o que contar");
	assert.match(q.hora, /dia, faltam \d+ min/);
	assert.ok(q.metas.length >= 6 && q.servicos.length > 0 && q.lotes.length > 0);
	const g2 = m.golems[0]!;
	assert.equal(g2.atual?.tipo, "erguer", "a obra anda: ele acaba primeiro");
	g2.acabar();
	await voltas(m, 3);
	assert.ok(g2.historico.some((t) => t.tipo === "juntar" && t.item === "coal" && t.quantidade === 20), g2.historico.map((t) => t.texto).join());
	assert.equal(m.ditos.filter((d) => d === "falta carvão, G1 vai buscar").length, 1);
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
	// Só com um de armadura há o que decidir de noite. A morte faz a IA olhar logo.
	for (const [i, g] of m.golems.entries()) { g.tem = { ...g.tem!, semFerro: i < 2 ? ["iron_chestplate"] : [] }; g.mais = { hora: { noite: true, falta: 0 }, ...MORTE }; }
	m.bau.iron_ingot = 0;
	await voltas(m, 100);
	assert.ok(quadros.length >= 1);
	assert.ok(m.golems.slice(0, 2).every((g) => !g.historico.some((t) => t.tipo === "erguer")), m.golems.map(oque).join());
	assert.equal(m.outro.vila!.lotes.length, total);
	assert.ok(m.golems.every((g) => g.atual));
	await voltas(m, 1, 6 * 60_000);
	await voltas(m, 3);
	assert.ok(quadros.at(-1)!.decisoes.some((d) => /não deu para fazer/.test(d)), "e ela fica sabendo");
});

test("as rondas cabem na hora: poucas quando nada muda, no máximo doze com tudo dando errado, nenhuma com todos fechados de noite", async () => {
	const hora = async (cada: (m: Awaited<ReturnType<typeof comTudo>>, i: number) => void) => {
		const { quadros, cerebro } = ia(() => []);
		const m = await comTudo(["G1", "G2", "G3"], casa, { cerebro });
		for (let i = 0; i < 900; i++) { cada(m, i); await voltas(m, 1, 4000); }
		return quadros;
	};
	const calma = await hora((m) => { for (const g of m.golems) if (g.atual) g.andar(0); });
	assert.ok(calma.length >= 3 && calma.length <= 7, `${calma.length} numa hora calma`);
	const ruim = await hora((m, i) => { for (const g of m.golems) g.mais = { mortes: [{ quando: 1_000_000 + Math.floor(i / 20) * 80_000, como: "morri para um creeper" }] }; });
	assert.ok(ruim.length >= 8 && ruim.length <= 12, `${ruim.length} numa hora ruim`);
	assert.ok(ruim.some((q) => /morreu/.test(q.motivo)), ruim.map((q) => q.motivo).join("\n"));
	const noite = await hora((m, i) => { for (const g of m.golems) { g.tem = { ...g.tem!, semFerro: ["iron_chestplate"] }; g.mais = { fechado: true, hora: { noite: true, falta: 0 }, mortes: [{ quando: 1_000_000 + i * 4000, como: "caí" }] }; } });
	assert.equal(noite.length, 0);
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

test("a IA não tira ninguém de um serviço que anda: nem mandando, nem parando; do que parou, sim", async () => {
	let decide: DecisaoDoChefe[] = [];
	const { quadros, cerebro } = ia(() => decide.splice(0));
	const m = await comTudo(["G1", "G2"], casa, { cerebro });
	await voltas(m, 3);
	const g1 = m.golems.find((g) => g.atual?.tipo === "erguer")!;
	const golem = g1 === m.golems[0] ? "G1" : "G2", obra = g1.atual!;
	decide = [{ tipo: "parar", golem, motivo: "x" }];
	for (let i = 0; i < 400 && decide.length > 0; i++) { g1.andar(0); await voltas(m, 1); }
	assert.ok(quadros.length > 0 && decide.length === 0, "a IA decidiu");
	for (let i = 0; i < 3; i++) { g1.andar(0); await voltas(m, 1); }
	assert.equal(g1.atual, obra, "anda: fica");
	decide = [{ tipo: "parar", golem, motivo: "não sai do lugar" }];
	for (let i = 0; i < 400 && g1.atual === obra; i++) await voltas(m, 1);
	assert.equal(decide.length, 0, "foi ela");
	assert.notEqual(g1.atual, obra, "parado: troca");
});

test("com metade da equipe juntando e ninguém numa obra, a IA não manda mais um juntar", async () => {
	let mandou = false;
	const { cerebro } = ia((q) => {
		if (mandou) return [];
		mandou = true;
		return q.golems.map((g, i) => ({ tipo: "mandar" as const, golem: g.nome, servico: `juntar ${["coal", "comida", "iron_ingot", "oak_log"][i]}`, motivo: "falta" }));
	});
	const m = await comTudo(["G1", "G2", "G3", "G4"], casa, { cerebro });
	for (const k of ["bread", "iron_ingot", "birch_log", "oak_log", "coal"]) delete m.bau[k];
	for (const g of m.golems) g.mais = MORTE;
	await voltas(m, 100);
	assert.ok(mandou);
	for (const g of m.golems) if (g.atual) m.acabar(g);
	await voltas(m, 3);
	assert.ok(obrasEmCurso(m.golems).length >= 1, m.golems.map(oque).join());
});
