import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type DecisaoDoChefe, type QuadroDaEquipe, type Ronda, SemIA } from "@golem/cerebro";
import { comPreparo, comTudo, type GolemDeMentira, oque } from "./mentira.ts";

const ARMADURA = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots"];
const FERRAMENTAS = ["iron_pickaxe", "iron_axe", "iron_shovel"];
const nome = (g: GolemDeMentira) => (g.atual?.tipo === "erguer" ? g.atual.obra.nome : oque(g));
const noite = (gs: readonly GolemDeMentira[], e: boolean, falta = e ? 0 : 8 * 60_000) => { for (const g of gs) g.mais = { ...g.mais, hora: { noite: e, falta } }; };

test("primeiro dia: o dormitório sai antes de tudo, com gente trazendo o material dele, camas e ferro", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
	const feitos = m.golems.map(nome);
	assert.equal(feitos.filter((x) => x === "dormitório").length, 1, feitos.join());
	assert.equal(feitos.filter((x) => /_log|cobblestone/.test(x)).length, 1, `${feitos.join()}: um traz a madeira ou a pedra dele`);
	assert.ok(feitos.includes("white_bed 4") && feitos.includes("iron_ingot 12"), feitos.join());
	assert.ok(!feitos.includes("armazém"), feitos.join());
});

/** Uma equipe sem ferro nenhum, com alguém no dormitório, na hora em que escurece. */
async function anoitecendo(extras: Parameters<typeof comPreparo>[2] = {}) {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, extras, false);
	for (const g of m.golems) { g.tem = { camaNaMao: false, semFerro: [...FERRAMENTAS, ...ARMADURA] }; g.arruma = true; }
	noite(m.golems, false);
	await m.passar(m.chefe);
	const quem = m.golems.find((g) => nome(g) === "dormitório")!;
	quem.andar(3);
	noite(m.golems, true);
	return { ...m, quem };
}

test("de noite, sem armadura, ninguém muda de serviço: cada um se fecha onde está, e a obra é retomada por quem tem o material", async () => {
	const m = await anoitecendo();
	const chaves = () => m.golems.map((g) => g.atual?.chave).join();
	const antes = chaves();
	// Uma noite inteira com a mochila cheia, no mesmo lugar e sem nada andar: nem travou, nem vai arrumar baú.
	for (const g of m.golems) { g.mais = { ...g.mais, fechado: true }; g.tem = { ...g.tem!, pilhas: 35 }; }
	for (let i = 0; i < 145; i++) await m.passar(m.chefe, 4000);
	assert.equal(chaves(), antes, m.golems.map(nome).join());
	noite(m.golems, false);
	for (const g of m.golems) g.mais = { ...g.mais, fechado: false };
	for (let i = 0; i < 3; i++) await m.passar(m.chefe);
	assert.equal(chaves(), antes, "sem nada que valha levar aos baús, cada um segue no seu");
	assert.equal(nome(m.quem), "dormitório");
	// O que se busca longe na superfície também não, até ele vestir a armadura toda.
	for (const g of m.golems) if (g.atual) g.acabar();
	noite(m.golems, true);
	await m.passar(m.chefe);
	for (let i = 0; i < 6; i++) {
		for (const g of m.golems) if (g.atual) m.acabar(g);
		await m.passar(m.chefe);
		for (const g of m.golems) if (ARMADURA.some((p) => g.tem!.semFerro.includes(p))) assert.ok(!/^erguer|^iluminar|^arrumar|_bed|_log|^nada/.test(oque(g)), m.golems.map(nome).join());
	}
});

test("de dia, quem não sai do lugar nem faz nada andar continua sendo dado por travado", async () => {
	const m = await anoitecendo();
	noite(m.golems, false);
	const antes = m.quem.atual!.chave;
	for (let i = 0; i < 300; i++) await m.passar(m.chefe, 4000);
	assert.notEqual(m.quem.atual?.chave, antes);
});

test("a ronda da IA vê quem trabalha fechado, com o que já juntou ali, e não o tira de lá; a ordem de um dono e a queda valem", async () => {
	const quadros: QuadroDaEquipe[] = [];
	const conduzir = async (q: QuadroDaEquipe): Promise<Ronda> => {
		quadros.push(q);
		return { leitura: "todos parados", decisoes: q.golems.flatMap((g): DecisaoDoChefe[] => [{ tipo: "mandar", golem: g.nome, servico: "arrumar", motivo: "leva muita pedra" }, { tipo: "parar", golem: g.nome, motivo: "parado" }]) };
	};
	const m = await anoitecendo({ cerebro: { mandar: async () => { throw new SemIA("desligada"); }, conduzir } as unknown as Cerebro });
	for (const g of m.golems) g.mais = { ...g.mais, fechado: true, leva: { cobblestone: 5 } };
	await m.passar(m.chefe);
	quadros.length = 0;
	const antes = m.golems.map((g) => g.atual?.chave).join();
	for (const g of m.golems) g.mais = { ...g.mais, leva: { cobblestone: 49, coal: 50 } };
	for (let i = 0; i < 140; i++) { await m.passar(m.chefe, 4000); await new Promise((r) => setImmediate(r)); }
	assert.ok(quadros.length > 0, "houve ronda");
	for (const q of quadros) {
		for (const g of q.golems) {
			assert.match(g.fazendo, /fechado debaixo da terra até clarear; já juntou ali 44 cobblestone, 50 coal/);
			assert.ok((g.sem_avanco ?? 0) < 1 && !/sem sair do lugar/.test(g.onde ?? ""), JSON.stringify(g));
		}
		assert.ok(!q.problemas.some((p) => /mesmo lugar/.test(p)), q.problemas.join("\n"));
	}
	assert.equal(m.golems.map((g) => g.atual?.chave).join(), antes, m.golems.map(nome).join());
	m.quem.pausado = true;
	const outro = m.golems.find((g) => g !== m.quem)!;
	outro.ligado = false;
	for (let i = 0; i < 40; i++) await m.passar(m.chefe, 4000);
	assert.equal(m.quem.atual, undefined, "o dono mandou parar");
	assert.ok(!m.chefe.entregas.some((e) => e.golem === outro.id), "caiu: o serviço dele fica para outro");
});

test("clareou: antes de tudo, cada um deixa nos baús o que cavou de noite, e quem tem as tábuas vai ao dormitório", async () => {
	const m = await anoitecendo();
	for (const g of m.golems) g.mais = { ...g.mais, fechado: true, leva: g === m.quem ? { cobblestone: 40, birch_slab: 60, birch_door: 3 } : { cobblestone: 49, coal: 50 } };
	for (let i = 0; i < 10; i++) await m.passar(m.chefe, 4000);
	// Um deles já tem o que foi buscar: entrega sozinho, com o resto junto.
	const carregado = m.golems.find((g) => /^iron_ingot/.test(oque(g)))!;
	carregado.mais = { ...carregado.mais, leva: { coal: 50, raw_iron: 12 } };
	noite(m.golems, false);
	await m.passar(m.chefe);
	assert.equal(nome(m.quem), "dormitório", "ele já tem o material");
	assert.match(oque(carregado), /^iron_ingot/);
	const outros = m.golems.filter((g) => g !== m.quem && g !== carregado);
	for (const g of outros) assert.ok(g.atual?.tipo === "arrumar" && g.atual.soEsvaziar, m.golems.map(nome).join());
	for (const g of outros) { g.acabar(); g.mais = { ...g.mais, leva: {} }; }
	await m.passar(m.chefe);
	for (const g of outros) assert.ok(g.atual && g.atual.tipo !== "arrumar", "uma vez só");

	// O dormitório ficou sem ninguém durante a noite: vai quem tem a madeira na mochila.
	const n = await anoitecendo();
	n.quem.ligado = false;
	for (let i = 0; i < 30; i++) await n.passar(n.chefe, 4000);
	const comMadeira = n.golems.filter((g) => g !== n.quem).at(-1)!;
	comMadeira.mais = { ...comMadeira.mais, leva: { birch_planks: 60, birch_log: 6 } };
	noite(n.golems, false);
	await n.passar(n.chefe);
	assert.equal(nome(comMadeira), "dormitório", n.golems.map(nome).join());
});

test("de noite, com a armadura toda ou num lote já claro, a obra segue", async () => {
	const { golems, outro, passar, memoria } = await comTudo(["G1", "G2"], () => false);
	noite(golems, true);
	for (let i = 0; i < 2; i++) await passar(outro);
	assert.ok(golems.some((g) => g.atual?.tipo === "erguer"), `${golems.map(nome).join()}: com armadura`);

	const n = await comTudo(["G1", "G2"], () => false);
	for (const g of n.golems) g.tem = { ...g.tem!, semFerro: ARMADURA };
	n.bau.iron_ingot = 0;
	noite(n.golems, true);
	for (let i = 0; i < 2; i++) await n.passar(n.outro);
	assert.ok(!n.golems.some((g) => g.atual?.tipo === "erguer"), `${n.golems.map(nome).join()}: no escuro, sem armadura`);
	assert.ok(memoria);
});

test("ninguém arma cama ao ar livre: sem o dormitório de pé, ela fica na mochila", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
	m.bau.white_bed = 4;
	for (const g of m.golems) g.tem = { camaNaMao: true, semFerro: [] };
	const dorm = () => m.golems.find((g) => nome(g) === "dormitório");
	for (let i = 0; i < 6; i++) { for (const g of m.golems) if (g.atual && g !== dorm()) m.acabar(g); await m.passar(m.chefe); }
	const comCama = () => m.golems.flatMap((g) => g.historico).filter((t) => t.tipo === "equipar" && t.camas.length > 0);
	assert.equal(comCama().length, 0);
	dorm()!.acabar();
	// Quem ergue acaba a obra primeiro.
	for (let i = 0; i < 4; i++) { await m.passar(m.chefe); for (const g of m.golems) if (g.atual) m.acabar(g); }
	assert.equal(comCama().length, 4, "com teto, cada um arma a sua");
	const l = m.chefe.vila!.lotes.find((x) => x.dormitorio)!;
	for (const t of comCama()) if (t.tipo === "equipar") for (const c of t.camas) assert.ok(c.x > l.area.x && c.x < l.area.x + l.area.largura - 1 && c.z > l.area.z && c.z < l.area.z + l.area.fundo - 1, "dentro dele");
});

test("o armazém espera duas casas, e então vira mutirão: um na madeira, outro na pedra, nunca dois na mesma coisa", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l) => l.tipo !== "casa");
	for (const k of Object.keys(m.bau)) if (/_log|cobblestone/.test(k)) delete m.bau[k];
	const vistos: string[] = [];
	for (let i = 0; i < 40 && !vistos.includes("armazém"); i++) {
		await m.passar(m.outro);
		for (const g of m.golems) if (nome(g) !== vistos.at(-1)) vistos.push(nome(g));
		const juntam = m.golems.flatMap((g) => (g.atual?.tipo === "juntar" ? [g.atual.item] : []));
		assert.equal(new Set(juntam).size, juntam.length, juntam.join());
		if (!vistos.includes("armazém")) for (const g of m.golems) if (g.atual) m.acabar(g);
	}
	const casas = m.outro.vila!.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio && l.estado === "pronto").length;
	assert.ok(vistos.includes("armazém") && casas >= 2, `${casas} casas; ${vistos.join()}`);
	for (const k of Object.keys(m.bau)) if (/_log|cobblestone/.test(k)) delete m.bau[k];
	for (let i = 0; i < 3; i++) { await m.passar(m.outro); for (const g of m.golems) if (g.atual && !["erguer", "juntar"].includes(g.atual.tipo)) m.acabar(g); }
	const juntam = m.golems.flatMap((g) => (g.atual?.tipo === "juntar" ? [g.atual.item] : []));
	assert.ok(juntam.some((x) => /_log/.test(x)) && juntam.includes("cobblestone"), m.golems.map(nome).join());
});
