import assert from "node:assert/strict";
import { test } from "node:test";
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

test("de noite, sem armadura e no escuro, ninguém fica a céu aberto: a obra espera por ele até clarear", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [...FERRAMENTAS, ...ARMADURA] };
	noite(m.golems, false);
	await m.passar(m.chefe);
	const quem = m.golems.find((g) => nome(g) === "dormitório")!;
	quem.andar(3);
	noite(m.golems, true);
	for (let i = 0; i < 3; i++) await m.passar(m.chefe);
	for (const g of m.golems) assert.ok(g.atual && !["erguer", "cuidar", "iluminar"].includes(g.atual.tipo), m.golems.map(nome).join());
	noite(m.golems, false);
	for (let i = 0; i < 2; i++) { for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar(); await m.passar(m.chefe); }
	assert.equal(nome(quem), "dormitório", `${m.golems.map(nome).join()}: volta para a mesma obra`);
	// O que se busca longe na superfície também não, até ele vestir a armadura toda.
	noite(m.golems, true);
	await m.passar(m.chefe);
	for (let i = 0; i < 6; i++) {
		for (const g of m.golems) if (g.atual) m.acabar(g);
		await m.passar(m.chefe);
		for (const g of m.golems) if (ARMADURA.some((p) => g.tem!.semFerro.includes(p))) assert.ok(!/^erguer|^iluminar|_bed|_log|^nada/.test(oque(g)), m.golems.map(nome).join());
	}
});

test("anoiteceu com ele no dormitório, quase fechado e com as tábuas na mochila: fecha em vez de ir à mina", async () => {
	const cena = async (certos: number, leva: Record<string, number>, longe = 0) => {
		const m = await comPreparo(["G1", "G2"], undefined, {}, false);
		for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [...FERRAMENTAS, ...ARMADURA] };
		const quem = m.golems.find((g) => nome(g) === "dormitório")!, l = m.chefe.vila!.lotes.find((x) => x.dormitorio)!;
		const { obra } = [...quem.tarefas.values()][0]!.entrega;
		Object.assign(obra!, { total: 160, certos: 0 });
		quem.andar(160 * certos);
		noite(m.golems, true);
		quem.mais = { ...quem.mais, leva, onde: { x: l.area.x + 2 + longe, y: 64, z: l.area.z + 2, dimensao: "overworld" } };
		for (let i = 0; i < 3; i++) await m.passar(m.chefe);
		return nome(quem);
	};
	assert.equal(await cena(0.7, { birch_planks: 60, birch_log: 6 }), "dormitório");
	assert.notEqual(await cena(0.7, { birch_planks: 8 }), "dormitório", "sem material ele ainda teria de sair no escuro");
	assert.notEqual(await cena(0.2, { birch_log: 64 }), "dormitório", "mal começado, a noite o pega de fora");
	assert.notEqual(await cena(0.7, { birch_log: 64 }, 40), "dormitório", "longe dali, teria de voltar no escuro");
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
