import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type DecisaoDoChefe, type QuadroDaEquipe, type Ronda, SemIA } from "@golem/cerebro";
import { E_NOITE } from "@golem/habilidades";
import { lerTarefa, type TarefaDeEquipe } from "../../golem/src/equipe.ts";
import { areaDaVila, deFrente } from "@golem/construcao";
import { camasDaCasa } from "../src/preparo.ts";
import { ana, comPreparo, comTudo, type GolemDeMentira, oque } from "./mentira.ts";

const ARMADURA = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots"];
const FERRAMENTAS = ["iron_pickaxe", "iron_axe", "iron_shovel"];
const nome = (g: GolemDeMentira) => (g.atual?.tipo === "erguer" ? g.atual.obra.nome : oque(g));
const noite = (gs: readonly GolemDeMentira[], e: boolean, falta = e ? 0 : 8 * 60_000) => { for (const g of gs) g.mais = { ...g.mais, hora: { noite: e, falta } }; };

test("primeiro dia: o dormitório sai antes de tudo, com gente trazendo o material dele, e os outros dois atrás das camas", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
	const feitos = m.golems.map(nome);
	assert.equal(feitos.filter((x) => x === "dormitório").length, 1, feitos.join());
	assert.equal(feitos.filter((x) => /_log|cobblestone/.test(x)).length, 1, `${feitos.join()}: um traz a madeira ou a pedra dele`);
	// O ferro se busca de noite; a ovelha, só de dia.
	assert.equal(feitos.filter((x) => x === "white_bed 4").length, 2, feitos.join());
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
	assert.equal(quadros.length, 0, "com todos fechados não há o que decidir");
	// Um deles tem a armadura toda e segue acordado: aí ela olha.
	const acordado = m.golems.find((g) => g !== m.quem)!;
	acordado.tem = { ...acordado.tem!, semFerro: FERRAMENTAS };
	acordado.mais = { ...acordado.mais, fechado: false };
	for (let i = 0; i < 60 && quadros.length === 0; i++) { acordado.andar(); await m.passar(m.chefe, 4000); await new Promise((r) => setImmediate(r)); }
	for (let i = 0; i < 3; i++) { acordado.andar(); await m.passar(m.chefe, 4000); }
	assert.ok(quadros.length > 0, "houve ronda");
	for (const q of quadros) {
		for (const g of q.golems.filter((x) => x.nome !== acordado.id)) {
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
	const carregado = m.golems.find((g) => /^white_bed/.test(oque(g)))!;
	carregado.mais = { ...carregado.mais, leva: { coal: 50, white_bed: 4 } };
	noite(m.golems, false);
	await m.passar(m.chefe);
	assert.equal(nome(m.quem), "dormitório", "ele já tem o material");
	assert.match(oque(carregado), /^white_bed/);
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

test("o armazém espera duas casas, e então vira mutirão: um na madeira, outro na pedra, e nunca três na mesma coisa", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l) => l.tipo !== "casa");
	for (const k of Object.keys(m.bau)) if (/_log|cobblestone/.test(k)) delete m.bau[k];
	const vistos: string[] = [];
	for (let i = 0; i < 40 && !vistos.includes("armazém"); i++) {
		await m.passar(m.outro);
		for (const g of m.golems) if (nome(g) !== vistos.at(-1)) vistos.push(nome(g));
		const juntam = m.golems.flatMap((g) => (g.atual?.tipo === "juntar" ? [g.atual.item] : []));
		for (const x of juntam) assert.ok(juntam.filter((y) => y === x).length <= 2, juntam.join());
		if (!vistos.includes("armazém")) for (const g of m.golems) if (g.atual) m.acabar(g);
	}
	const casas = m.outro.vila!.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio && l.estado === "pronto").length;
	assert.ok(vistos.includes("armazém") && casas >= 2, `${casas} casas; ${vistos.join()}`);
	// Quem já tinha saído volta de mãos vazias.
	for (const g of m.golems) if (g.atual?.tipo === "juntar") g.acabar();
	for (const k of Object.keys(m.bau)) if (/_log|cobblestone/.test(k)) delete m.bau[k];
	for (let i = 0; i < 3; i++) { await m.passar(m.outro); for (const g of m.golems) if (g.atual && !["erguer", "juntar"].includes(g.atual.tipo)) m.acabar(g); }
	const juntam = m.golems.flatMap((g) => (g.atual?.tipo === "juntar" ? [g.atual.item] : []));
	assert.ok(juntam.some((x) => /_log/.test(x)) && juntam.includes("cobblestone"), m.golems.map(nome).join());
});

test("deitar cedo: pouco antes de escurecer todos vão para a cama no dormitório, e quem dorme espera a noite passar", async () => {
	/** `mexer`: o que há de errado nessa tarde. */
	let casa: any;
	const tarde = async (mexer: (gs: GolemDeMentira[]) => void = () => {}, falta = 80_000, mudou = false) => {
		casa = undefined;
		const m = await comTudo(["G1", "G2", "G3"], (l) => mudou && l.tipo === "casa" && !l.dormitorio && (casa ??= l) === l);
		m.bau.iron_ingot = 0;
		for (const g of m.golems) { g.dorme = true; g.tem = { ...g.tem!, semFerro: ARMADURA }; g.mais = { corpo: { vida: 20, fome: 20 } }; g.onde = { ...g.tem!.cama!, x: g.tem!.cama!.x + 200, dimensao: "overworld" }; }
		noite(m.golems, false, 5 * 60_000);
		for (let i = 0; i < 2; i++) await m.passar(m.outro);
		assert.ok(!m.golems.some((g) => g.atual?.tipo === "dormir"), "ainda é cedo");
		mexer(m.golems);
		noite(m.golems, false, falta);
		await m.passar(m.outro);
		return { ...m, dormem: () => m.golems.filter((g) => g.atual?.tipo === "dormir").length };
	};
	const m = await tarde();
	assert.equal(m.dormem(), 3, m.golems.map(nome).join());
	// A espera ao lado da cama não conta; a da noite, só depois dos três minutos que cada um fica deitado.
	for (let i = 0; i < 20; i++) await m.passar(m.outro, 4000);
	noite(m.golems, true);
	for (let i = 0; i < 50; i++) await m.passar(m.outro, 4000);
	assert.equal(m.dormem(), 3, "200 s de noite");
	for (let i = 0; i < 12; i++) await m.passar(m.outro, 4000);
	assert.equal(m.dormem(), 0, "a noite não passou: desiste");

	const naoVao: Record<string, (gs: GolemDeMentira[]) => void> = {
		"alguém apanhando": (gs) => { gs[1]!.mais = { ...gs[1]!.mais, corpo: { vida: 14, fome: 20 } }; },
		"um sem cama": (gs) => { const { cama, ...resto } = gs[1]!.tem!; gs[1]!.tem = resto; },
		"a cama de um fora do dormitório": (gs) => { gs[1]!.tem = { ...gs[1]!.tem!, cama: { x: 900, y: 64, z: 900 } }; },
		"um longe demais": (gs) => { gs[1]!.onde = { ...gs[1]!.onde, x: gs[1]!.onde.x + 200 }; },
		"todos de armadura": (gs) => { for (const g of gs) g.tem = { ...g.tem!, semFerro: [] }; },
	};
	for (const [porque, mexer] of Object.entries(naoVao)) assert.equal((await tarde(mexer)).dormem(), 0, porque);
	// Um deles já se mudou: a cama na casa dele, pronta, vale igual.
	const naCasa = (gs: GolemDeMentira[]) => {
		const [cama] = camasDaCasa(casa) as [{ x: number; y: number; z: number }];
		gs[1]!.tem = { ...gs[1]!.tem!, cama };
		gs[1]!.onde = { ...gs[1]!.onde, x: cama.x + 30, z: cama.z };
	};
	assert.equal((await tarde(naCasa, 80_000, true)).dormem(), 3, "casa própria");
	// Passada a briga, vão.
	const n = await tarde(naoVao["alguém apanhando"]);
	for (let i = 0; i < 12; i++) await n.passar(n.outro);
	assert.equal(n.dormem(), 3);
});

test("um só não consegue deitar: os outros ficam na cama, ele tenta de novo por dois minutos, e só então a noite se desfaz", async () => {
	const m = await comTudo(["G1", "G2", "G3"], () => false);
	for (const g of m.golems) { g.dorme = true; g.tem = { ...g.tem!, semFerro: [] }; g.mais = { corpo: { vida: 20, fome: 20 } }; g.onde = { ...g.tem!.cama!, dimensao: "overworld" }; }
	noite(m.golems, true);
	const dormem = () => m.golems.filter((g) => g.atual?.tipo === "dormir").map((g) => g.id);
	for (let i = 0; i < 5 && dormem().length < 3; i++) await m.passar(m.outro);
	assert.deepEqual(dormem(), ["G1", "G2", "G3"], m.golems.map(nome).join());
	const chaves = m.golems.map((g) => g.atual!.chave), quando = m.relogio.agora, passou = () => (m.relogio.agora - quando) / 1000;
	while (passou() < 130) {
		m.golems[0]!.acabar("não consegui dormir: precisa ser noite, sem monstros por perto");
		await m.passar(m.outro, 4000);
		assert.deepEqual(dormem(), ["G1", "G2", "G3"], `${passou()} s`);
	}
	assert.deepEqual(m.golems.slice(1).map((g) => g.atual!.chave), chaves.slice(1), "quem já estava na cama não foi incomodado");
	for (let i = 0; i < 10; i++) { if (m.golems[0]!.atual?.tipo === "dormir") m.golems[0]!.acabar("não consegui dormir"); await m.passar(m.outro, 4000); }
	assert.deepEqual(dormem(), [], "a noite não passou: desiste");
});

test("sem o dormitório de pé, ninguém é chamado cedo para a cama", async () => {
	const m = await comTudo(["G1", "G2"], () => false);
	const vila = m.memoria.guardado<any>("vila");
	for (const l of vila.lotes) if (l.dormitorio) l.estado = "fazendo";
	m.memoria.guardar("vila", vila);
	const chefe = m.novo();
	for (const g of m.golems) { g.dorme = true; g.tem = { ...g.tem!, semFerro: ARMADURA }; g.onde = { ...g.tem!.cama!, dimensao: "overworld" }; }
	noite(m.golems, false, 60_000);
	for (let i = 0; i < 5; i++) await m.passar(chefe);
	assert.ok(!m.golems.some((g) => g.atual?.tipo === "dormir"), m.golems.map(nome).join());
});

test("quem corta longe a madeira do dormitório está andando: a IA não o tira de lá, e com ela toda ele volta de /tp", async () => {
	const quadros: QuadroDaEquipe[] = [];
	const cerebro: Pick<Cerebro, "conduzir" | "mandar"> = {
		mandar: async () => { throw new SemIA("desligada"); },
		conduzir: async (q): Promise<Ronda> => {
			quadros.push(q);
			const dele = q.golems.find((g) => g.servico?.startsWith("erguer") && g.fazendo.startsWith("dormitório"));
			return { leitura: "o dormitório está em 0%", decisoes: dele ? [{ tipo: "mandar", golem: dele.nome, servico: "juntar cobblestone", quantidade: 16, motivo: "estava parado há 5 minutos longe da vila" }] : [] };
		},
	};
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, { cerebro: cerebro as unknown as Cerebro }, false);
	noite(m.golems, false);
	const quem = m.golems.find((g) => nome(g) === "dormitório")!, chave = quem.atual!.chave, colega = m.golems.find((g) => g !== quem)!;
	for (const g of m.golems) g.onde = g === colega ? { ...g.onde } : { ...g.onde, x: -160, z: 100 };
	// Do ensaio: 0, 5, 12, 20 e 27 troncos em cinco minutos, um passo só, a obra em 0%, e a noite chegando.
	const cortou = [0, 5, 12, 20, 27], vira = m.memoria.guardado<any>("vila").madeira;
	for (const [i, n] of cortou.entries()) {
		quem.mais = { ...quem.mais, leva: { [`${vira}_log`]: n, white_wool: 3 } };
		noite(m.golems, false, (7 - i) * 60_000);
		if (i === 3) for (const g of m.golems) g.mais = { ...g.mais, mortes: [{ quando: m.relogio.agora, como: "caiu" }] };
		for (let v = 0; v < 25; v++) { await m.passar(m.chefe, 3000); await new Promise((r) => setImmediate(r)); }
		assert.equal(quem.atual?.chave, chave, `com ${n} troncos: ${m.golems.map(nome).join()}`);
		if (n < 20) assert.deepEqual(quem.frases, [], "ainda falta madeira: ninguém o chama");
	}
	assert.ok(quadros.length > 0, "a IA olhou");
	for (const q of quadros) {
		const g = q.golems.find((x) => x.nome === quem.id)!;
		assert.match(g.fazendo, /juntando material: \d+ de \d+ troncos|já com o material/);
		assert.ok(g.sem_avanco! <= 1, JSON.stringify(g));
	}
	assert.ok(quem.frases.includes(`dá tp no ${colega.id}`), quem.frases.join());
});

test("quem já tem a madeira da obra e está indo buscar areia não é chamado de volta; a caminho de mais pedra, sim", async () => {
	for (const [busca, volta] of [["sand", false], ["cobblestone", true]] as const) {
		const m = await comPreparo(["G1", "G2", "G3", "G4"]);
		noite(m.golems, false);
		const quem = m.golems.find((g) => g.atual?.tipo === "erguer")!, colega = m.golems.find((g) => g !== quem)!;
		for (const g of m.golems) g.onde = g === colega ? { ...g.onde } : { ...g.onde, x: -160, z: 100 };
		quem.mais = { ...quem.mais, leva: { [`${m.memoria.guardado<any>("vila").madeira}_log`]: 200 }, busca };
		for (let i = 0; i < 6; i++) await m.passar(m.chefe, 3000);
		assert.equal(quem.frases.some((f) => f.startsWith("dá tp")), volta, `${busca}: ${quem.frases.join()}`);
	}
});

test("antes da primeira noite a IA não tira do dormitório quem ainda caminha até a árvore; parado de verdade, ele recomeça, e o dormitório não fica sem ninguém", async () => {
	let manda = false, veio = 0;
	const cerebro: Pick<Cerebro, "conduzir" | "mandar"> = {
		mandar: async () => { throw new SemIA("desligada"); },
		conduzir: async (q): Promise<Ronda> => {
			const dele = manda && q.golems.find((g) => g.fazendo.startsWith("dormitório"));
			if (dele) veio++;
			return { leitura: "o dormitório está em 0%", decisoes: dele ? [{ tipo: "parar", golem: dele.nome, motivo: "estava parado há 5 minutos longe da vila" }] : [] };
		},
	};
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, { cerebro: cerebro as unknown as Cerebro }, false);
	const quem = m.golems.find((g) => nome(g) === "dormitório")!, chave = quem.atual!.chave;
	const outros = () => { for (const g of m.golems) if (g !== quem && g.atual) g.andar(0); };
	const passar = async (minutos: number) => { for (let v = 0; v < minutos * 20; v++) { outros(); quem.onde = { ...quem.onde, x: quem.onde.x - 5 }; await m.passar(m.chefe, 3000); await new Promise((r) => setImmediate(r)); } };
	const morre = () => { for (const g of m.golems) g.mais = { ...g.mais, mortes: [{ quando: m.relogio.agora, como: "caiu" }] }; };
	noite(m.golems, false);
	quem.andar(0);
	await passar(3);
	manda = true;
	morre();
	await passar(0.5);
	assert.ok(veio > 0, "a IA mandou tirar");
	assert.equal(quem.atual?.chave, chave, "três minutos de caminhada não é estar parado");
	await passar(3);
	morre();
	await passar(0.5);
	manda = false;
	assert.ok(veio > 1, "a IA mandou parar de novo");
	assert.notEqual(quem.atual?.chave, chave, "sem avanço nenhum, ele larga");
	assert.equal(nome(quem), "dormitório", m.golems.map(nome).join());
});

test("quem traz a madeira do dormitório e fica livre o ergue, e não a plantação, mesmo que antes tenha falhado nele", async () => {
	const m = await comPreparo(["G1", "G2"], undefined, {}, false);
	noite(m.golems, false, 4 * 60_000);
	const quem = m.golems.find((g) => nome(g) === "dormitório")!;
	quem.acabar("sem caminho");
	await m.passar(m.chefe);
	assert.match(oque(quem), /_log 23$/, m.golems.map(nome).join());
	m.acabar(quem);
	await m.passar(m.chefe);
	assert.equal(nome(quem), "dormitório", m.golems.map(nome).join());
});

test("fim da rua: só com dormitório, cama e comida para todos e dia pela frente, uma ida por Golem, e com duas sem chegar sai do plano por um dia", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], () => true);
	const camas = m.golems.map((g) => g.tem!.cama!);
	// Falta a cama de um.
	noite(m.golems, false);
	delete m.golems[3]!.tem!.cama;
	m.bau.white_bed = 0;
	let r = "";
	for (let i = 0; i < 30 && !r.includes("A rua encheu"); i++) r = await m.outro.pedir(ana, "acrescenta uma casa pequena");
	assert.match(r, /A rua encheu/);
	const olhando = () => m.golems.filter((g) => g.atual?.tipo === "olhar");
	const espera = async (n: number) => { for (let i = 0; i < n && olhando().length === 0; i++) { for (const g of m.golems) if (g.atual) g.acabar(); await m.passar(m.outro); } return olhando(); };
	assert.equal((await espera(5)).length, 0, "um ainda dorme no chão");
	m.golems[3]!.tem!.cama = camas[3]!;
	m.bau.bread = 15;
	assert.equal((await espera(5)).length, 0, "quinze comidas não chegam");
	m.bau.bread = 16;
	noite(m.golems, false, 2.5 * 60_000);
	assert.equal((await espera(5)).length, 0, "já vai anoitecer");
	noite(m.golems, false);
	const foram: string[] = [], pontas: string[] = [];
	for (let i = 0; i < 6; i++) {
		m.bau.bread = 64;
		const [g] = await espera(6);
		if (!g) break;
		foram.push(g.id);
		const { centro } = g.atual as Extract<NonNullable<typeof g.atual>, { tipo: "olhar" }>;
		pontas.push(`${centro.x},${centro.z}`);
		g.acabar("andando em círculos, sem chegar");
	}
	const porPonta = Map.groupBy(foram.map((g, i) => ({ g, p: pontas[i]! })), (x) => x.p);
	assert.ok(porPonta.size >= 1);
	for (const [p, idas] of porPonta) { assert.equal(idas.length, 2, `${p}: ${foram.join()}`); assert.notEqual(idas[0]!.g, idas[1]!.g, "o segundo é outro"); }
	assert.equal((await espera(20)).length, 0);
	assert.doesNotMatch(await m.outro.pedir(ana, "acrescenta uma casa pequena"), /mando olhar/, "o mesmo lugar não volta no mesmo dia");
});

test("baús sem comida e dois com fome: um só larga o que faz para buscar, e é quem já leva carne", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l) => l.tipo !== "casa");
	const passar = async (n: number) => { for (let i = 0; i < n; i++) { for (const g of m.golems) if (g.atual) g.andar(0); await m.passar(m.outro); } };
	const buscando = () => m.golems.filter((g) => oque(g).startsWith("comida"));
	noite(m.golems, false);
	m.bau.bread = 64;
	await passar(3);
	const antes = m.golems.map((g) => g.atual?.chave);
	m.bau.bread = 0;
	const fome = (n: number) => { for (const [i, g] of m.golems.entries()) g.mais = { ...g.mais, corpo: { vida: 20, fome: i < n ? 5 : 15 }, leva: i === 2 ? { mutton: 14 } : {} }; };
	fome(1);
	await passar(3);
	assert.deepEqual(m.golems.map((g) => g.atual?.chave), antes, "um só com fome come do que leva");
	fome(2);
	await passar(10);
	assert.deepEqual(buscando().map((g) => g.id), ["G3"], m.golems.map(nome).join());
	assert.deepEqual(m.golems.map((g) => g.atual?.chave).filter((_, i) => i !== 2), antes.filter((_, i) => i !== 2), "os outros seguem no seu");
});

test("sem as dezesseis comidas, o fim da rua espera um dia do jogo desde o dormitório, e então vai quem não tem fome, de dia", async () => {
	const m = await comTudo(["G1", "G2", "G3"], () => true);
	const estado = m.memoria.guardado<any>("chefe"), pronto = m.relogio.agora;
	m.memoria.guardar("chefe", { ...estado, abrigados: pronto });
	const chefe = m.novo(), olhando = () => m.golems.filter((g) => g.atual?.tipo === "olhar").length;
	const fome = (n: number) => { for (const g of m.golems) g.mais = { ...g.mais, corpo: { vida: 20, fome: n } }; };
	noite(m.golems, false);
	m.bau.bread = 3;
	fome(15);
	let r = "";
	for (let i = 0; i < 30 && !r.includes("A rua encheu"); i++) r = await chefe.pedir(ana, "acrescenta uma casa pequena");
	assert.match(r, /A rua encheu/);
	const livres = async (ate: number) => { while (m.relogio.agora < ate && olhando() === 0) { for (const g of m.golems) if (g.atual) g.acabar(); m.bau.bread = 3; await m.passar(chefe, 5000); } };
	await livres(pronto + 19 * 60_000);
	assert.equal(olhando(), 0, "ainda não passou um dia");
	fome(6);
	await livres(pronto + 21 * 60_000);
	assert.equal(olhando(), 0, "com fome ninguém passeia");
	fome(15);
	noite(m.golems, false, 2 * 60_000);
	await livres(pronto + 22 * 60_000);
	assert.equal(olhando(), 0, "já vai anoitecer");
	noite(m.golems, false);
	await livres(pronto + 23 * 60_000);
	assert.equal(olhando(), 1, m.golems.map(oque).join());
});

test("a casa que ficou sem a cama porque anoiteceu espera por quem a ergueu, e ele a acaba ao clarear", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], () => false);
	for (const g of m.golems) g.tem = { ...g.tem!, semFerro: ARMADURA };
	m.bau.iron_ingot = 0;
	noite(m.golems, false);
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	const dono = m.golems.find((g) => g.atual?.tipo === "erguer")!, casa = nome(dono);
	const dela = (g: GolemDeMentira) => g.atual?.tipo === "erguer" && nome(g) === casa;
	noite(m.golems, true);
	dono.acabar(E_NOITE);
	for (let i = 0; i < 10; i++) { await m.passar(m.outro, 60_000); assert.ok(!m.golems.some(dela), "de noite ninguém a pega"); }
	noite(m.golems, false);
	for (let i = 0; i < 6 && !m.golems.some(dela); i++) { for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar(); await m.passar(m.outro); }
	assert.deepEqual(m.golems.filter(dela).map((g) => g.id), [dono.id], m.golems.map(nome).join());
});

test("um só atrás de ferro, por mais armadura que falte", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], () => true);
	for (const g of m.golems) g.tem = { ...g.tem!, semFerro: [...ARMADURA] };
	m.bau.iron_ingot = 0;
	noite(m.golems, false);
	let vistos = 0;
	for (let i = 0; i < 20; i++) {
		await m.passar(m.outro);
		const n = m.golems.filter((g) => oque(g).startsWith("iron_ingot")).length;
		assert.ok(n <= 1, m.golems.map(oque).join());
		vistos += n;
		for (const g of m.golems) if (g.atual && !oque(g).startsWith("iron_ingot")) g.acabar();
	}
	assert.ok(vistos > 0);
});

/** O caso do ensaio 210: dormitório de pé, quatro camas no baú, ninguém com cama armada, e anoitece. */
async function camasNoBau(onde: number[][]) {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l) => l.tipo !== "casa");
	const vila = m.memoria.guardado<any>("vila"), [cama] = m.golems.map((g) => g.tem!.cama!) as [{ x: number; y: number; z: number }];
	for (const [i, g] of m.golems.entries()) {
		g.tem = { camaNaMao: false, semFerro: [...ARMADURA] };
		g.dorme = g.mutirao = g.arruma = true;
		g.onde = { ...g.onde, x: vila.centro.x + onde[i]![0]!, z: vila.centro.z + onde[i]![1]! };
	}
	Object.assign(m.bau, { white_bed: 0, iron_ingot: 0 });
	const passar = async (n: number, ms = 2000) => { for (let i = 0; i < n; i++) { for (const g of m.golems) if (g.atual && g.atual.tipo !== "dormir") g.andar(0); await m.passar(m.outro, ms); } };
	const lugar = (g: GolemDeMentira) => (g.atual?.tipo === "dormir" ? g.atual.lugar : undefined);
	const deitam = () => m.golems.filter((g) => g.atual?.tipo === "dormir").map((g) => g.id);
	noite(m.golems, false);
	await passar(4);
	m.bau.white_bed = 4;
	return { ...m, vila, passar, lugar, deitam, cama };
}
const chave = (p: { x: number; z: number }) => `${p.x},${p.z}`;

test("mutirão da cama: anoiteceu com as camas no baú; quem está mais perto arma as quatro, e só então os outros vão até ele de /tp", async () => {
	const m = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, -400]]);
	const obra = m.golems.find((g) => g.atual?.tipo === "erguer"), nomeDela = obra && nome(obra);
	noite(m.golems, true);
	for (const g of m.golems) g.mais = { ...g.mais, fechado: true };
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G2"], m.golems.map(oque).join());
	for (const g of m.golems) if (g.atual && g.atual.tipo !== "dormir") g.acabar();
	await m.passar(3);
	assert.ok(!m.golems.some((g) => g.atual?.tipo === "equipar"), "ninguém disputa com ele as camas do baú");
	const guia = m.golems[1]!, seu = m.lugar(guia)!;
	assert.equal(new Set(seu.armar.map(chave)).size, 4, "as quatro");
	assert.deepEqual(seu.armar.at(-1), seu.cama, "a dele por último");
	assert.deepEqual(lerTarefa(structuredClone(guia.atual!)), guia.atual, "a porta aceita");
	await m.passar(1, 30_000);
	assert.deepEqual(m.deitam(), ["G2"], "ninguém vai antes de haver onde deitar");
	guia.andar();
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G1", "G2", "G3", "G4"]);
	const outros = m.golems.filter((g) => g !== guia).map((g) => m.lugar(g)!);
	assert.ok(outros.every((l) => l.junto === "G2" && l.armar.length === 0));
	assert.equal(new Set([seu, ...outros].map((l) => chave(l.cama))).size, 4, "cada um na sua");
	noite(m.golems, false);
	for (const g of m.golems) { g.mais = { ...g.mais, fechado: false }; g.tem = { ...g.tem!, cama: m.lugar(g)!.cama }; g.acabar(); }
	m.bau.white_bed = 0;
	for (let i = 0; i < 3; i++) await m.passar(1);
	assert.equal(m.deitam().length, 0);
	if (obra) assert.equal(nome(obra), nomeDela, "cada um retoma a sua obra");
});

test("mutirão da cama: quem mora na própria casa é mandado para a cama dele, e não para junto do guia", async () => {
	let casa: any;
	const m = await comTudo(["G1", "G2", "G3"], (l) => l.tipo === "casa" && !l.dormitorio && (casa ??= l) === l);
	const [emCasa] = camasDaCasa(casa) as [{ x: number; y: number; z: number }];
	// A casa pode ficar encostada no dormitório; aqui ela é a que ele viu do outro lado da vila.
	const dorme = m.golems[0]!.tem!.cama!;
	assert.ok(Math.hypot(emCasa.x - dorme.x, emCasa.z - dorme.z) > 16);
	for (const [i, g] of m.golems.entries()) {
		g.tem = { camaNaMao: false, semFerro: [...ARMADURA], ...(i === 0 ? {} : { cama: i === 2 ? emCasa : g.tem!.cama! }) };
		g.dorme = g.mutirao = g.arruma = true;
		g.onde = { ...g.onde, x: dorme.x + (i === 0 ? 2 : 90), z: dorme.z + 30 * i };
	}
	noite(m.golems, true);
	for (let i = 0; i < 6; i++) {
		await m.passar(m.outro);
		if (m.golems[0]!.atual?.tipo === "dormir") m.golems[0]!.andar();
	}
	const lugar = (i: number) => { const a = m.golems[i]!.atual; return a?.tipo === "dormir" ? a.lugar : undefined; };
	assert.deepEqual([lugar(1)?.junto, lugar(2)?.junto, lugar(2)?.cama], ["G1", undefined, emCasa], m.golems.map(oque).join());
});

test("mutirão da cama: o guia que já chegou ao dormitório ganha mais um pouco para armar as camas; o que ficou no caminho, não", async () => {
	for (const [x, continua] of [[4, true], [60, false]] as const) {
		const m = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, -400]]);
		noite(m.golems, true);
		await m.passar(1);
		assert.deepEqual(m.deitam(), ["G2"]);
		const guia = m.golems[1]!, antes = guia.atual!.chave;
		Object.assign(guia.onde, { x: m.cama.x + x, z: m.cama.z });
		await m.passar(6, 30_000);
		assert.equal(guia.atual?.chave === antes, continua, `a ${x} blocos: ${m.golems.map(oque).join()}`);
	}
});

test("mutirão da cama: a cama que um colega acabou de pegar não conta mais no baú", async () => {
	const m = await camasNoBau([[60, 0], [-20, 0], [0, 50], [0, -40]]);
	m.bau.white_bed = 2;
	for (const g of m.golems) if (g.atual) g.acabar();
	await m.passar(2);
	const pegam = m.golems.filter((g) => g.atual?.tipo === "equipar" && g.atual.camas.length > 0);
	assert.equal(pegam.length, 2, m.golems.map(oque).join());
	noite(m.golems, true);
	for (const g of m.golems) g.mais = { ...g.mais, fechado: true };
	await m.passar(1);
	assert.deepEqual(m.deitam(), [], "as duas já têm dono");
	// Pegaram e armaram, e o estoque ainda as mostra.
	for (const g of pegam) { const [cama] = (g.atual as Extract<TarefaDeEquipe, { tipo: "equipar" }>).camas; g.tem = { ...g.tem!, cama: cama! }; g.acabar(); }
	await m.passar(3);
	assert.deepEqual(m.deitam(), [], "o estoque ainda não soube");
	m.bau.white_bed = 0;
	await m.passar(5);
	assert.deepEqual(m.deitam(), [], "faltam duas de verdade");
	m.bau.white_bed = 2;
	await m.passar(1);
	assert.equal(m.deitam().length, 1, "chegaram mais duas");
});

test("mutirão da cama antes de escurecer: armadas as camas, o guia arruma os baús e os outros trabalham até dar para deitar; ao acordar ninguém é mandado deitar de novo", async () => {
	const m = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, 90]]);
	const [, guia] = m.golems as [GolemDeMentira, GolemDeMentira];
	noite(m.golems, false, 2.4 * 60_000);
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G2"], m.golems.map(oque).join());
	guia.andar();
	noite(m.golems, false, 100_000);
	await m.passar(1);
	assert.equal(oque(guia), "arrumar");
	// Dois com a armadura toda: a hora não os seguraria.
	for (const g of m.golems) { g.acabar(); g.tem = { ...g.tem!, semFerro: g === m.golems[0] || g === m.golems[2] ? [] : [...ARMADURA] }; }
	m.bau.bread = 0;
	noite(m.golems, false, 60_000);
	await m.passar(3);
	assert.equal(m.deitam().length, 0, "ainda há dia para trabalhar");
	assert.ok(m.golems.every((g) => g.atual?.tipo !== "juntar" || g.atual.item === "cobblestone"), `${m.golems.map(oque).join()}: nada que leve para longe`);
	noite(m.golems, false, 40_000);
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G2"], "o guia volta antes");
	noite(m.golems, false, 14_000);
	await m.passar(1);
	assert.equal(m.deitam().length, 4);
	assert.ok(m.golems.every((g) => g === guia || m.lugar(g)!.junto === "G2"));
	// Os dois minutos contam da chamada, e não de quando o guia chegou.
	noite(m.golems, true);
	await m.passar(1, 118_000);
	assert.equal(m.deitam().length, 4);
	// Acordaram, e a hora que eles contam ainda é a da noite.
	for (const g of m.golems) { g.tem = { ...g.tem!, cama: m.lugar(g)!.cama }; g.acabar(); }
	m.bau.white_bed = 0;
	await m.passar(3);
	assert.equal(m.deitam().length, 0, m.golems.map(oque).join());
});

test("mutirão da cama: não dá em dois minutos, tenta mais uma vez e não insiste; nem com pouca noite pela frente, nem com cama de menos", async () => {
	const m = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, 90]]);
	noite(m.golems, true);
	let vezes = 0, antes = false;
	for (let i = 0; i < 250; i++) {
		await m.passar(1);
		const g = m.golems.find((x) => (m.lugar(x)?.armar.length ?? 0) > 0);
		if (g && !antes) { vezes++; g.andar(); }
		antes = g !== undefined;
	}
	assert.equal(vezes, 2);
	assert.equal(m.deitam().length, 0, "voltam a se fechar");

	const outro = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, 90]]);
	noite(outro.golems, true);
	await outro.passar(1);
	assert.deepEqual(outro.deitam(), ["G2"]);
	outro.golems[1]!.acabar("não achei caminho");
	for (let i = 0; i < 40 && !outro.deitam().includes("G1"); i++) await outro.passar(1);
	assert.deepEqual(outro.deitam(), ["G1"], "na segunda vez vai outro à frente");

	const tarde = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, 90]]);
	noite(tarde.golems, true);
	for (const g of tarde.golems) g.mais = { ...g.mais, hora: { noite: true, falta: 0, clareia: 2.5 * 60_000 } };
	for (let i = 0; i < 5; i++) await tarde.passar(1);
	assert.equal(tarde.deitam().length, 0, "clareia logo");

	const tres = await camasNoBau([[60, 0], [-20, 0], [0, 150], [0, 90]]);
	tres.bau.white_bed = 3;
	noite(tres.golems, true);
	for (let i = 0; i < 5; i++) await tres.passar(1);
	assert.equal(tres.deitam().length, 0, "três camas para quatro não passam a noite");
});

test("mutirão da cama: longe do baú, vale o colega ao lado do dormitório; e quem falha com o guia lá dentro tenta de novo", async () => {
	const m = await camasNoBau([[60, 0], [70, 0], [0, 150], [0, 90]]);
	// O baú ficou longe: só um tem as camas, na mochila, e outro está ao lado do dormitório.
	m.bau.white_bed = 0;
	m.golems[2]!.mais = { ...m.golems[2]!.mais, leva: { white_bed: 4 } };
	m.golems[2]!.tem = { ...m.golems[2]!.tem!, camaNaMao: true };
	Object.assign(m.golems[0]!.onde, { x: m.cama.x + 3, z: m.cama.z });
	noite(m.golems, true);
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G3"], m.golems.map(oque).join());
	assert.equal(m.lugar(m.golems[2]!)!.junto, "G1");
	m.golems[2]!.andar();
	await m.passar(1);
	assert.equal(m.deitam().length, 4);
	m.golems[3]!.acabar("creeper perto demais da cama");
	await m.passar(2);
	assert.equal(m.deitam().length, 4, "os outros ficam na cama, e ele tenta de novo");
});

test("mutirão da cama: do fundo da mina, quem leva a cama vai de /tp até o colega mais perto do dormitório", async () => {
	const m = await camasNoBau([[20, 0], [70, 0], [30, 0], [0, 90]]);
	m.bau.white_bed = 0;
	m.golems[2]!.mais = { ...m.golems[2]!.mais, leva: { white_bed: 4 } };
	m.golems[2]!.tem = { ...m.golems[2]!.tem!, camaNaMao: true };
	Object.assign(m.golems[2]!.onde, { y: m.cama.y - 39 });
	noite(m.golems, true);
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G3"], m.golems.map(oque).join());
	assert.equal(m.lugar(m.golems[2]!)!.junto, "G1");
});

test("mutirão da cama: quem vinha com a sua e a guardou no baú antes de deitar é mandado armar a dele", async () => {
	const m = await camasNoBau([[60, 0], [-20, 0], [0, 50], [0, 90]]);
	const g3 = m.golems[2]!;
	m.bau.white_bed = 3;
	g3.mais = { ...g3.mais, leva: { white_bed: 1 } };
	g3.tem = { ...g3.tem!, camaNaMao: true };
	noite(m.golems, true);
	await m.passar(1);
	assert.deepEqual(m.deitam(), ["G2"], m.golems.map(oque).join());
	assert.equal(m.lugar(m.golems[1]!)!.armar.length, 3, "a quarta vem com o dono");
	g3.mais = { ...g3.mais, leva: {} };
	g3.tem = { ...g3.tem!, camaNaMao: false };
	m.bau.white_bed = 1;
	m.golems[1]!.andar();
	await m.passar(1);
	assert.equal(m.deitam().length, 4);
	assert.deepEqual(m.golems.map((g) => m.lugar(g)!.armar.length), [0, 3, 1, 0]);
	assert.deepEqual(m.lugar(g3)!.armar, [m.lugar(g3)!.cama]);
});

test("casa a que só falta a cama já conta como de pé, com a cama por consertar; faltando mais que isso, não", async () => {
	const erguida = async (falta: number) => {
		// Só uma casa por erguer: nenhuma outra pede cama.
		let uma: number | undefined;
		const m = await comTudo(["G1", "G2"], (l) => !(l.tipo === "casa" && !l.dormitorio && l.projeto.blocos.filter((b: { estado: string }) => /_bed\b/.test(b.estado)).length === 2 && (uma ??= l.id) === l.id));
		noite(m.golems, false);
		m.bau.white_bed = 0;
		const cama = (g: GolemDeMentira) => g.atual?.tipo === "erguer" && g.atual.obra.projeto?.blocos.filter((b) => /_bed\b/.test(b.estado)).length === 2;
		for (let i = 0; i < 12 && !m.golems.some(cama); i++) { for (const g of m.golems) if (g.atual) g.acabar(); await m.passar(m.outro); }
		const quem = m.golems.find(cama)!, id = Number((quem.atual as { obra: { chave: string } }).obra.chave.split("/").at(-1));
		quem.andar(10 - falta);
		quem.acabar(E_NOITE);
		await m.passar(m.outro);
		return { ...m, lote: () => m.memoria.guardado<any>("vila").lotes.find((l: any) => l.id === id), vistoria: () => m.memoria.guardado<any>("chefe").vistorias?.[id] };
	};
	const m = await erguida(2);
	assert.equal(m.lote().estado, "pronto");
	assert.equal(m.vistoria().erros, 2);
	assert.ok(m.ditos.some((d) => d.includes("só falta a cama")), m.ditos.slice(-3).join(" | "));
	const foi = () => m.golems.some((g) => oque(g).startsWith("white_bed"));
	for (let i = 0; i < 8 && !foi(); i++) { for (const g of m.golems) if (g.atual) g.acabar(); await m.passar(m.outro); }
	assert.ok(foi(), "alguém busca a cama que falta");
	const n = await erguida(3);
	assert.notEqual(n.lote().estado, "pronto", "falta um bloco da casa");
});

test("a primeira casa é a que dá menos trabalho, com a terra contada, e não a mais perto", async () => {
	const m = await comTudo(["G1", "G2"], (l) => l.tipo !== "casa");
	const vila = m.memoria.guardado<any>("vila");
	const casas = vila.lotes.filter((l: any) => l.tipo === "casa" && !l.dormitorio && l.projeto && !/armaz/.test(l.nome));
	// Terra por fazer em todas menos numa das pequenas, que fica longe de quem escolhe.
	const menor = Math.min(...casas.map((l: any) => l.projeto.blocos.length)), leve = casas.filter((l: any) => l.projeto.blocos.length === menor).at(-1);
	assert.notEqual(leve, casas[0]);
	const p = casas[0].area, aterro = Array.from({ length: 300 }, (_, i) => ({ x: p.x + i % 9, y: casas[0].y - 1 - Math.floor(i / 81), z: p.z + Math.floor(i / 9) % 9 }));
	for (const l of casas) l.alicerce = l === leve ? [] : aterro;
	m.memoria.guardar("vila", vila);
	const chefe = m.novo(), obra = (g: GolemDeMentira) => (g.atual?.tipo === "erguer" ? Number(g.atual.obra.chave.split("/").at(-1)) : undefined);
	for (const g of m.golems) g.onde = { ...g.onde, x: p.x, z: p.z };
	noite(m.golems, false);
	await m.passar(chefe);
	assert.ok(m.golems.map(obra).includes(leve.id), m.golems.map(nome).join());
});

test("quem volta de manhã com uma cama só das quatro: dois minutos depois alguém já busca as que faltam", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l) => l.tipo === "casa");
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [] };
	m.bau.white_bed = 0;
	noite(m.golems, false);
	await m.passar(m.outro);
	const das = m.golems.find((g) => oque(g) === "white_bed 4")!;
	assert.ok(das, m.golems.map(oque).join());
	m.bau.white_bed = 1;
	for (const g of m.golems) if (oque(g) === "white_bed 4") g.acabar();
	const buscam = () => m.golems.filter((g) => oque(g).startsWith("white_bed")).map(oque).join();
	await m.passar(m.outro, 1000);
	assert.equal(buscam(), "", "o baú ainda pode não mostrar tudo o que chegou");
	// Dois minutos, com cada um acabando o que faz.
	for (let i = 0; i < 12; i++) { for (const g of m.golems) if (g.atual && !oque(g).startsWith("white_bed")) g.acabar(); await m.passar(m.outro, 10_000); }
	assert.match(buscam(), /^white_bed [23]/, m.golems.map(oque).join());
});

test("lã no primeiro dia: o segundo só sai com quatro na equipe, teto encaminhado, duas camas por buscar e dia pela frente, e o ferro fica para a noite", async () => {
	const quem = async (falta: number, leva: Record<string, number>, nomes = ["G1", "G2", "G3", "G4"], semFerro: string[] = []) => {
		// Sem casa por erguer, nenhuma outra cama é pedida.
		const m = await comTudo(nomes, (l) => l.tipo === "casa");
		for (const g of m.golems) { g.tem = { camaNaMao: false, semFerro }; g.mais = { ...g.mais, leva }; }
		m.bau.white_bed = m.bau.iron_ingot = 0;
		noite(m.golems, false, falta);
		for (let i = 0; i < 2; i++) await m.passar(m.outro);
		return m.golems.filter((g) => oque(g).startsWith("white_bed")).map(oque).join();
	};
	assert.equal(await quem(8 * 60_000, {}), "white_bed 4,white_bed 4", "dos outros, um clareia e um ergue");
	assert.equal(await quem(8 * 60_000, {}, ["G1", "G2", "G3"]), "white_bed 3");
	assert.equal(await quem(2.5 * 60_000, {}), "white_bed 4", "o segundo já não traria nenhuma");
	assert.equal(await quem(8 * 60_000, { white_wool: 9 }), "white_bed 4", "ao primeiro só falta uma");
	assert.equal(await quem(8 * 60_000, {}, undefined, [...FERRAMENTAS, ...ARMADURA]), "white_bed 4,white_bed 4", "falta ferro, e ele se busca de noite");
});

test("de noite, quem volta da lã retoma o ferro: metade da equipe na mina enquanto faltar armadura, e as tochas primeiro", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], () => true);
	for (const g of m.golems) g.tem = { ...g.tem!, semFerro: [...ARMADURA] };
	m.bau.iron_ingot = m.bau.coal = m.bau.cobblestone = 0;
	noite(m.golems, true);
	for (let i = 0; i < 4; i++) { for (const g of m.golems) if (g.atual?.tipo === "equipar") m.acabar(g); await m.passar(m.outro); }
	const feitos = m.golems.map(oque);
	assert.equal(feitos.filter((x) => x.startsWith("iron_ingot")).length, 2, feitos.join());
	assert.ok(feitos.includes("coal 32"), feitos.join());
});

test("dormitório de pé: antes do campo e das casas, um só clareia a volta dele, e nunca quem busca cama ou comida; uma vez por vila", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
	const luz = () => m.golems.flatMap((g) => (g.atual?.tipo === "iluminar" ? [{ g, luz: g.atual.luz }] : []));
	assert.equal(luz().length, 0, "sem dormitório não há o que clarear");
	const cama = m.golems.find((g) => oque(g).startsWith("white_bed"))!;
	m.golems.find((g) => nome(g) === "dormitório")!.acabar();
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	// Sem carvão nenhum, primeiro o vegetal: atrás de um só, ele cavaria catorze blocos.
	assert.equal(luz().length, 0);
	const queima = m.golems.filter((g) => oque(g) === "charcoal 4");
	assert.equal(queima.length, 1, m.golems.map(oque).join());
	assert.doesNotThrow(() => lerTarefa(structuredClone(queima[0]!.atual!)));
	m.acabar(queima[0]!);
	await m.passar(m.chefe);
	assert.equal(luz().length, 1, m.golems.map(oque).join());
	assert.match(oque(cama), /^white_bed/, "a busca de cama segue");
	assert.ok(!m.golems.some((g) => /plantacao|casa/.test(oque(g))), m.golems.map(oque).join());
	const { g, luz: { area } } = luz()[0]!;
	assert.deepEqual(lerTarefa(structuredClone(g.atual!)), g.atual, "a porta aceita");
	const d = m.memoria.guardado<any>("vila").lotes.find((l: any) => l.dormitorio).area;
	assert.deepEqual([d.x - area.x, d.z - area.z, area.largura - d.largura, area.fundo - d.fundo], [15, 15, 30, 30], "pequena, e em volta dele");
	g.acabar();
	for (let i = 0; i < 4; i++) { await m.passar(m.chefe); assert.equal(luz().length, 0, "uma vez basta"); }
	assert.ok(m.golems.some((x) => /plantacao|casa/.test(oque(x))), "e agora vem o campo");
	assert.ok(m.ditos.some((x) => /volta do dormitório está clara/.test(x)));
});

test("a volta do dormitório espera pelo que um dono pediu", async () => {
	let resposta: unknown[] = [{ tipo: "vila", casas: 6 }];
	const m = await comPreparo(["G1", "G2", "G3", "G4"], "queria um lugar bonito pra gente morar", { cerebro: { mandar: async () => resposta } as unknown as Cerebro }, false);
	for (const g of m.golems) if (nome(g) === "dormitório" || oque(g).startsWith("birch_log")) m.acabar(g);
	await m.passar(m.chefe);
	resposta = [{ tipo: "preparar", itens: [{ item: "coal", quantidade: 30 }] }];
	await m.chefe.pedir(ana, "ta escuro, a gente precisa de carvao");
	// Com o campo já na mão de um, quem acaba o carvão das tochas ainda ia à luz.
	const g = m.golems.find((x) => oque(x) === "charcoal 4");
	assert.ok(g && m.golems.some((x) => x.atual?.tipo === "erguer"), m.golems.map(oque).join());
	m.acabar(g);
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.equal(oque(g), "coal 30");
});

test("luz da vila: a ponta da rua sem obra fica de fora, e a primeira obra que sobe lá traz a luz na hora; vai antes onde há mais obras prontas", async () => {
	const m = await comTudo(["G1"], () => false), g = m.golems[0]!;
	const vila = m.memoria.guardado<any>("vila"), a = areaDaVila(vila, 16), [eixo, lado] = a.largura >= a.fundo ? ["x", "largura"] as const : ["z", "fundo"] as const;
	assert.ok(a[lado] > 96 && a[lado] <= 192, `dois pedaços: ${a[lado]}`);
	const parte = (area: any) => Number(area[eixo] + area[lado] / 2 >= a[eixo] + Math.ceil(a[lado] / 2));
	const obras = vila.lotes.filter((l: any) => l.projeto && deFrente(l)), dormitorio = obras.find((l: any) => l.dormitorio), cheio = parte(dormitorio.area);
	// Um Golem só vai à luz com o armazém de pé: fica do lado do dormitório.
	obras.find((l: any) => l.nome === "armazém").area = { ...dormitorio.area };
	const guardar = (pronto: (l: any) => boolean) => {
		for (const l of vila.lotes) if (l.projeto) l.estado = pronto(l) ? "pronto" : "livre";
		m.memoria.guardar("vila", vila);
		const { luz, ...estado } = m.memoria.guardado<any>("chefe");
		m.memoria.guardar("chefe", { ...estado, entregas: [], escura: true });
	};
	guardar((l) => !deFrente(l) || parte(l.area) === cheio);
	const feitos: string[] = [];
	const rodar = async (n: number) => { const chefe = m.novo(); for (let i = 0; i < n; i++) { await m.passar(chefe); const t = g.atual; if (t?.tipo === "iluminar") feitos.push(`luz ${parte(t.luz.area)}`); else if (t?.tipo === "erguer") feitos.push(`obra ${parte({ ...t.obra.origem, largura: 0, fundo: 0 })}`); if (t) g.acabar(); } };
	await rodar(12);
	const outro = 1 - cheio;
	assert.deepEqual(feitos.slice(0, 3), [`luz ${cheio}`, `obra ${outro}`, `luz ${outro}`], feitos.join());
	// Os dois têm obra, e o segundo tem mais.
	feitos.length = 0;
	const poucas = new Set(obras.filter((l: any) => parte(l.area) === cheio && !l.dormitorio && l.nome !== "armazém").map((l: any) => l.id));
	guardar((l) => !poucas.has(l.id));
	await rodar(1);
	assert.deepEqual([cheio, ...feitos], [0, "luz 1"]);
});

test("no segundo dia, sem cama nenhuma: a lã vem antes de tirar o baú do mato, e são dois atrás dela com alguém já erguendo", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], (l) => l.tipo !== "casa");
	for (const g of m.golems) { g.tem = { camaNaMao: false, semFerro: [], relento: 1 } as typeof g.tem; g.arruma = true; }
	m.bau.white_bed = 0;
	m.relogio.agora += 21 * 60_000;
	noite(m.golems, false);
	await m.passar(m.outro);
	const feitos = m.golems.map(oque);
	assert.ok(feitos[0]!.startsWith("white_bed"), feitos.join());
	assert.equal(feitos.filter((x) => x.startsWith("white_bed")).length, 2, feitos.join());
	assert.ok(m.golems.some((g) => g.atual?.tipo === "erguer") && m.golems.some((g) => g.atual?.tipo === "arrumar"), feitos.join());
});

test("no primeiro dia, com a madeira do dormitório já trazida, o quarto também sai atrás de lã, para outro lado", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], undefined, {}, false);
	const [abrigo, madeira] = [m.golems.find((g) => nome(g) === "dormitório")!, m.golems.find((g) => /_log|cobblestone/.test(oque(g)))!], atras = m.golems.filter((g) => /^white_bed/.test(oque(g)));
	assert.equal(atras.length, 2);
	noite(m.golems, false, 5 * 60_000);
	const [a, b] = atras as [GolemDeMentira, GolemDeMentira];
	a.onde = { ...a.onde, x: a.onde.x + 100 };
	b.onde = { ...b.onde, x: b.onde.x - 100 };
	Object.assign(m.bau, { birch_log: 64, cobblestone: 64 });
	m.acabar(madeira);
	await m.passar(m.chefe);
	assert.match(oque(madeira), /^white_bed/, m.golems.map(oque).join());
	assert.equal(nome(abrigo), "dormitório");
	const { rumo } = madeira.atual as unknown as { rumo?: { x: number; z: number } };
	assert.ok(rumo && Math.abs(rumo.z - abrigo.onde.z) > Math.abs(rumo.x - abrigo.onde.x), JSON.stringify(rumo));
});
