import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type DecisaoDoChefe, type QuadroDaEquipe, type Ronda, SemIA } from "@golem/cerebro";
import { lerTarefa } from "../../golem/src/equipe.ts";
import { comTudo, type GolemDeMentira, oque } from "./mentira.ts";

const QUATRO = ["G1", "G2", "G3", "G4"];
const ARMADURA = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots"];
const dia = (gs: readonly GolemDeMentira[], falta = 9 * 60_000, noite = false) => { for (const g of gs) g.mais = { ...g.mais, hora: { noite, falta } }; };
const buscam = (gs: readonly GolemDeMentira[], item: string) => gs.filter((g) => g.atual?.tipo === "juntar" && g.atual.item === item).length;
const esvaziar = (bau: Record<string, number>) => { for (const k of Object.keys(bau)) if (/_log|cobblestone/.test(k)) delete bau[k]; };
const deComer = /bread|cooked|beef|pork|chicken|mutton|apple/;
/** O que não é obra nem material pesado acaba logo; a areia de todas as casas é uma viagem só. */
const rapidos = (gs: readonly GolemDeMentira[]) => { for (const g of gs) if (g.atual && g.atual.tipo !== "erguer" && !(g.atual.tipo === "juntar" && g.atual.item !== "sand")) g.acabar(); };
/** Todos trabalham sem nunca acabar. */
const trabalhar = async (m: { golems: GolemDeMentira[]; passar(c: any, ms?: number): Promise<void>; outro: any }, minutos: number, cada: () => void = () => {}) => {
	for (let i = 0; i < minutos * 20; i++) { for (const g of m.golems) if (g.atual) g.andar(0); cada(); await m.passar(m.outro, 3000); await new Promise((r) => setImmediate(r)); }
};
const ia = (decidir: (q: QuadroDaEquipe) => DecisaoDoChefe[]) => {
	const quadros: QuadroDaEquipe[] = [];
	const cerebro = { mandar: async () => { throw new SemIA("desligada"); }, conduzir: async (q: QuadroDaEquipe): Promise<Ronda> => { quadros.push(structuredClone(q)); return { leitura: "vejo", decisoes: decidir(q) }; } } as unknown as Cerebro;
	return { quadros, cerebro };
};

test("a colheita vem no prazo que a comida pede, sem ninguém livre: logo com os baús vazios, sem pressa com um dia guardado, e nunca depois de o campo todo amadurecer", async () => {
	/** Em quantos minutos alguém larga o que faz e colhe, e se quem largou erguia. */
	const colhem = async (pao: number) => {
		const m = await comTudo(QUATRO, (l) => l.tipo === "plantacao");
		for (const g of m.golems) g.cuida = true;
		esvaziar(m.bau);
		dia(m.golems);
		const comeu = () => { for (const i of Object.keys(m.bau)) if (deComer.test(i)) delete m.bau[i]; m.bau.bread = pao; };
		// O prazo conta da última colheita.
		for (let i = 0; i < 40 && !m.golems.some((g) => g.atual?.tipo === "cuidar"); i++) await trabalhar(m, 1, comeu);
		m.golems.find((g) => g.atual?.tipo === "cuidar")!.acabar();
		await m.passar(m.outro);
		const erguem = new Set<GolemDeMentira>();
		for (let minuto = 1; minuto <= 40; minuto++) {
			for (const g of m.golems) if (g.atual?.tipo === "erguer") erguem.add(g);
			await trabalhar(m, 1, comeu);
			const quem = m.golems.find((g) => g.atual?.tipo === "cuidar");
			if (quem) return { minuto, erguia: erguem.has(quem) };
		}
		return { minuto: Infinity, erguia: false };
	};
	const vazio = await colhem(0), pouco = await colhem(5), farto = await colhem(64);
	const diz = JSON.stringify({ vazio, pouco, farto });
	assert.ok(vazio.minuto <= 12, diz);
	assert.ok(vazio.minuto < pouco.minuto && pouco.minuto < farto.minuto, diz);
	assert.ok(farto.minuto >= 20 && farto.minuto <= 30, diz);
	assert.ok(!pouco.erguia && !farto.erguia, `com pão nos baús ninguém larga a obra: ${diz}`);
});

test("quem busca o ferro do peitoral não larga a mina pela colheita enquanto há pão; sem pão, larga", async () => {
	for (const pao of [true, false]) {
		const m = await comTudo(["G1"], (l) => l.tipo === "plantacao"), g = m.golems[0]!;
		g.cuida = true;
		g.tem = { ...g.tem!, semFerro: [...ARMADURA] };
		esvaziar(m.bau);
		Object.assign(m.bau, { iron_ingot: 0, bread: 64 });
		dia(m.golems);
		for (let i = 0; i < 20 && buscam(m.golems, "iron_ingot") === 0; i++) { if (g.atual) g.acabar(); await m.passar(m.outro); }
		assert.equal(oque(g).split(" ")[0], "iron_ingot", oque(g));
		if (!pao) for (const i of Object.keys(m.bau)) if (/bread|cooked|beef|pork|chicken|mutton|apple/.test(i)) m.bau[i] = 0;
		let largou = false;
		await trabalhar(m, 12, () => { largou ||= g.atual?.tipo === "cuidar"; });
		assert.equal(largou, !pao, `pão: ${pao}; ${oque(g)}`);
	}
});

test("sem pão nenhum, colhe a plantação antes de caçar longe", async () => {
	const m = await comTudo(["G1"], (l) => l.tipo === "plantacao" || l.nome === "armazém"), g = m.golems[0]!;
	g.cuida = true;
	m.bau.bread = 0;
	dia(m.golems);
	const feitos: string[] = [];
	for (let i = 0; i < 200 && feitos.length < 3; i++) { await m.passar(m.outro, 3000); if (g.atual) { feitos.push(oque(g)); if (g.atual.tipo === "cuidar") break; g.acabar(); } m.relogio.agora += 60_000; }
	const colheu = feitos.indexOf("cuidar"), cacou = feitos.findIndex((x) => x.startsWith("comida"));
	assert.ok(colheu >= 0 && (cacou < 0 || colheu < cacou), feitos.join());
});

test("baús vazios: dois erguem e dois trazem o que falta; com os baús cheios ninguém vai buscar", async () => {
	const m = await comTudo(QUATRO, () => false);
	esvaziar(m.bau);
	dia(m.golems);
	let mais = 0;
	for (let i = 0; i < 40; i++) {
		await m.passar(m.outro);
		mais = Math.max(mais, buscam(m.golems, "birch_log") + buscam(m.golems, "cobblestone"));
		rapidos(m.golems);
	}
	assert.equal(mais, 2, m.golems.map(oque).join());
	assert.equal(m.golems.filter((g) => g.atual?.tipo === "erguer").length, 2, m.golems.map(oque).join());
	// Com os baús cheios ninguém vai.
	const n = await comTudo(QUATRO, () => false);
	dia(n.golems);
	for (let i = 0; i < 10; i++) await n.passar(n.outro);
	assert.equal(buscam(n.golems, "birch_log") + buscam(n.golems, "cobblestone"), 0, n.golems.map(oque).join());
});

test("a madeira que o construtor já foi cortar para a obra dele ninguém busca outra vez", async () => {
	for (const busca of [undefined, "birch_log"]) {
		let casa: any;
		const m = await comTudo(["G1", "G2", "G3"], (l) => !(l.tipo === "casa" && !l.dormitorio && l.nome !== "armazém" && (casa ??= l) === l));
		m.bau.birch_log = 0;
		dia(m.golems);
		m.golems[0]!.mais = { ...m.golems[0]!.mais, ...(busca ? { busca } : {}) };
		let foram = 0;
		for (let i = 0; i < 12; i++) {
			await m.passar(m.outro);
			assert.ok(m.golems[0]!.atual?.tipo === "erguer" || i === 0, m.golems.map(oque).join());
			foram = Math.max(foram, buscam(m.golems, "birch_log"));
			for (const g of m.golems) if (g.atual && !["erguer", "juntar"].includes(g.atual.tipo)) g.acabar();
		}
		assert.equal(foram > 0, busca === undefined, `${busca}: ${m.golems.map(oque).join()}`);
	}
});

test("com fome e longe dos baús, vai comer antes de receber serviço; de barriga cheia, não", async () => {
	for (const [fome, vai] of [[8, true], [18, false]] as const) {
		const m = await comTudo(["G1", "G2"], () => false), g = m.golems[0]!;
		for (const x of m.golems) { x.arruma = true; x.mais = { ...x.mais, corpo: { vida: 20, fome } }; }
		dia(m.golems);
		g.onde = { ...g.onde, x: g.onde.x + 90 };
		await m.passar(m.outro);
		assert.equal(g.historico[0]?.texto === "passar nos baús para comer", vai, `${fome}: ${g.historico[0]?.texto}`);
	}
});

test("quem corta o bosque calado está andando, e a IA vê o que ele já juntou; de mãos paradas, vê que parou", async () => {
	for (const corta of [true, false]) {
		const { quadros, cerebro } = ia(() => []);
		const m = await comTudo(["G1", "G2"], () => true, { cerebro });
		for (const g of m.golems) { g.cuida = true; g.mais = { ...g.mais, leva: {} }; }
		dia(m.golems);
		m.relogio.agora += 25 * 60_000;
		let toras = 0, quem: GolemDeMentira | undefined;
		for (let i = 0; i < 160; i++) {
			await m.passar(m.outro, 3000);
			await new Promise((r) => setImmediate(r));
			quem ??= m.golems.find((g) => g.atual?.tipo === "cuidar" && g.atual.obra.campo === "bosque");
			for (const g of m.golems) if (g !== quem && g.atual) g.acabar();
			if (corta && quem && i % 10 === 0) quem.mais = { ...quem.mais, leva: { birch_log: toras += 5 } };
			// Alguma coisa muda, para ela olhar de novo.
			if (i % 40 === 39) for (const g of m.golems) g.mais = { ...g.mais, mortes: [{ quando: m.relogio.agora, como: "caiu" }] };
		}
		assert.ok(quem, "alguém cuida do bosque");
		const dele = quadros.flatMap((q) => q.golems.filter((x) => x.nome === quem!.id && x.servico?.startsWith("cuidar")));
		const ultimo = dele.at(-1)!;
		assert.ok(ultimo && ultimo.ha! >= 4, JSON.stringify(dele));
		if (corta) { assert.equal(ultimo.sem_avanco, 0); assert.match(ultimo.fazendo, /neste serviço já juntou \d+ birch_log/); }
		else assert.ok(ultimo.sem_avanco! >= 3, JSON.stringify(ultimo));
	}
});

test("a IA manda buscar pedra: com 300 no baú e mil por gastar, vale; com o que chega, volta o número", async () => {
	for (const [ha, vale] of [[300, true], [9000, false]] as const) {
		let mandou = false;
		const { quadros, cerebro } = ia(() => (mandou ? [] : (mandou = true, [{ tipo: "mandar", golem: "G2", servico: "juntar cobblestone", motivo: "falta pedra" }])));
		const m = await comTudo(["G1", "G2", "G3"], () => false, { cerebro });
		Object.assign(m.bau, { cobblestone: ha });
		dia(m.golems);
		const g = m.golems[1]!;
		for (let i = 0; i < 240; i++) {
			await m.passar(m.outro, 3000);
			await new Promise((r) => setImmediate(r));
			if (g.atual && mandou && i % 10 === 9) g.acabar();
			if (mandou && i % 20 === 0) for (const x of m.golems) x.mais = { ...x.mais, mortes: [{ quando: m.relogio.agora, como: "caiu" }] };
		}
		const tudo = JSON.stringify(quadros) + m.ditos.join();
		assert.ok(mandou && quadros.length > 1);
		assert.equal(!/cobblestone \(já há/.test(tudo), vale, m.ditos.filter((d) => /pedregulho|cobblestone/.test(d)).join(" | "));
		if (!vale) assert.match(JSON.stringify(quadros), /já há 9000 nos baús, e as obras só gastam mais \d+/);
	}
});

test("oito ferros no baú já são um peitoral; com sete espera o oitavo se alguém está atrás de ferro, e sem ninguém faz a peça que cabe", async () => {
	for (const [ferro, falta, pecas] of [[7, ARMADURA, []], [8, ARMADURA, ["iron_chestplate"]], [15, ARMADURA, ARMADURA.slice(0, 2)], [7, ARMADURA.slice(1), ["iron_leggings"]]] as const) {
		const m = await comTudo(["G1", "G2", "G3"], () => false);
		for (const [i, g] of m.golems.entries()) g.tem = { ...g.tem!, semFerro: i === 0 ? [...falta] : [] };
		m.bau.iron_ingot = ferro;
		dia(m.golems);
		await m.passar(m.outro);
		const t = m.golems[0]!.atual;
		assert.deepEqual(t?.tipo === "equipar" ? t.itens : [], pecas, `${ferro}: ${oque(m.golems[0]!)}`);
	}
	// Ninguém acha ferro: passados cinco minutos sem busca nenhuma, os sete viram calças.
	const um = await comTudo(["G1"], () => false), g1 = um.golems[0]!;
	g1.tem = { ...g1.tem!, semFerro: [...ARMADURA] };
	um.bau.iron_ingot = 7;
	dia(um.golems);
	let buscou = 0, fez: number | undefined;
	for (let i = 0; i < 80 && fez === undefined; i++) {
		await um.passar(um.outro, 15_000);
		const t = g1.atual;
		if (t?.tipo === "juntar" && t.item === "iron_ingot") { buscou = um.relogio.agora; g1.acabar("não achei ferro por aqui"); }
		else if (t?.tipo === "equipar") { assert.deepEqual(t.itens, ["iron_leggings"]); fez = um.relogio.agora; }
		else if (t) g1.acabar();
	}
	assert.ok(buscou > 0 && fez !== undefined && fez - buscou >= 5 * 60_000, `buscou ${buscou}, fez ${fez}`);
	const m = await comTudo(["G1", "G2", "G3"], () => false);
	for (const g of m.golems) g.tem = { ...g.tem!, semFerro: [...ARMADURA] };
	m.bau.iron_ingot = 0;
	dia(m.golems);
	for (let i = 0; i < 12 && buscam(m.golems, "iron_ingot") === 0; i++) { const g = m.golems.find((x) => x.atual); g?.acabar(); await m.passar(m.outro); }
	assert.equal(buscam(m.golems, "iron_ingot"), 1, m.golems.map(oque).join());
	m.bau.iron_ingot = 7;
	for (const g of m.golems) if (g.atual && !(g.atual.tipo === "juntar" && g.atual.item === "iron_ingot")) g.acabar();
	await m.passar(m.outro);
	assert.ok(!m.golems.some((g) => g.atual?.tipo === "equipar"), m.golems.map(oque).join());
});

test("dois com a mesma cama: ela fica com o primeiro, e o outro arma uma nova num lugar sem dono", async () => {
	const m = await comTudo(["G1", "G2", "G3"], () => false), [a, b] = m.golems as [GolemDeMentira, GolemDeMentira];
	b.tem = { ...b.tem!, cama: { ...a.tem!.cama! } };
	dia(m.golems);
	await m.passar(m.outro);
	assert.notEqual(a.atual?.tipo, "equipar");
	const t = b.atual;
	assert.ok(t?.tipo === "equipar" && t.nova, oque(b));
	assert.deepEqual(lerTarefa(structuredClone(t)), t);
	const donos = m.golems.filter((g) => g !== b).map((g) => g.tem!.cama!);
	assert.ok(t.camas.length > 0 && t.camas.every((c) => !donos.some((d) => d.x === c.x && d.z === c.z)), JSON.stringify([t.camas, donos]));
});

test("a luz da vila não entra onde ainda vai subir obra: uma desfazia a outra", async () => {
	const casas = new Set<number>();
	const m = await comTudo(QUATRO, (l) => l.nome === "armazém" || (l.tipo === "casa" && !l.dormitorio && casas.size < 2 && Boolean(casas.add(l.id))));
	dia(m.golems);
	let luz: any;
	for (let i = 0; i < 10 && !luz; i++) { await m.passar(m.outro); const t = m.golems.find((g) => g.atual?.tipo === "iluminar")?.atual; if (t?.tipo === "iluminar") luz = t; }
	assert.ok(luz, m.golems.map(oque).join());
	assert.deepEqual(lerTarefa(structuredClone(luz)), luz);
	const vila = m.outro.vila!, cobre = (l: any) => (luz.luz.canteiros ?? []).some((c: any) => c.x < l.area.x && c.z < l.area.z && c.x + c.largura > l.area.x + l.area.largura && c.z + c.fundo > l.area.z + l.area.fundo);
	for (const l of vila.lotes) if (l.projeto) assert.equal(cobre(l), l.estado !== "pronto", l.nome);
});

test("a noite espera um minuto por quem está nos últimos blocos, e não mais que isso", async () => {
	for (const [certos, espera] of [[9.9, true], [5, false]] as const) {
		const m = await comTudo(["G1", "G2", "G3"], () => false);
		for (const g of m.golems) { g.dorme = true; g.onde = { ...g.tem!.cama!, dimensao: "overworld" }; g.tem = { ...g.tem!, semFerro: [...ARMADURA] }; }
		m.bau.iron_ingot = 0;
		dia(m.golems);
		await m.passar(m.outro);
		const quem = m.golems.find((g) => g.atual?.tipo === "erguer")!;
		quem.tarefas.get(quem.atual!.chave)!.entrega.obra = { certos: certos * 10, total: 100, limpo: true };
		await m.passar(m.outro);
		dia(m.golems, 80_000);
		await m.passar(m.outro);
		assert.equal(quem.atual?.tipo === "erguer", espera, `${certos}: ${m.golems.map(oque).join()}`);
		await m.passar(m.outro, 65_000);
		await m.passar(m.outro);
		assert.equal(quem.atual?.tipo, "dormir", m.golems.map(oque).join());
	}
});

test("só falta pedra, e muita: dois vão a ela; falta pouca: vai um só", async () => {
	for (const [ha, vao] of [[0, 2], [600, 1]] as const) {
		const m = await comTudo(QUATRO, () => false);
		m.bau.cobblestone = ha;
		dia(m.golems);
		let mais = 0;
		for (let i = 0; i < 20; i++) {
			await m.passar(m.outro);
			mais = Math.max(mais, buscam(m.golems, "cobblestone"));
			rapidos(m.golems);
		}
		assert.ok(ha === 0 ? mais === vao : mais <= vao, `${ha}: ${mais}`);
	}
});

test("a IA não puxa de volta quem ainda conduz bicho longe ou corta o bosque; quem não sai do lugar, de mãos paradas, ela troca", async () => {
	for (const [campo, faz] of [["cercado", "anda"], ["bosque", "corta"], ["bosque", "nada"]] as const) {
		let quem: GolemDeMentira | undefined, desde = 0;
		const trocas: number[] = [], sem: number[] = [];
		const { cerebro } = ia((q) => {
			const g = q.golems.find((x) => x.nome === quem?.id);
			if (!quem || !g?.servico?.startsWith("cuidar")) return [];
			sem.push(g.sem_avanco!);
			return [{ tipo: "mandar", golem: quem.id, servico: "arrumar", motivo: "estava parado longe da vila" }];
		});
		const m = await comTudo(["G1", "G2"], () => true, { cerebro });
		for (const g of m.golems) { g.cuida = true; g.arruma = true; g.mais = { ...g.mais, leva: {} }; }
		m.bau.wheat = m.bau.wheat_seeds = m.bau.carrot = 64;
		dia(m.golems);
		m.relogio.agora += 25 * 60_000;
		for (let i = 0, toras = 0; i < 190; i++) {
			await m.passar(m.outro, 3000);
			await new Promise((r) => setImmediate(r));
			const novo = m.golems.find((g) => g.atual?.tipo === "cuidar" && g.atual.obra.campo === campo);
			if (!quem && novo) { quem = novo; desde = m.relogio.agora; }
			for (const g of m.golems) if (g !== quem && g.atual) g.acabar();
			if (!quem) continue;
			if (quem.atual?.tipo !== "cuidar") { trocas.push((m.relogio.agora - desde) / 60_000); break; }
			// O bicho vem devagar, e a tarefa fica calada o tempo todo.
			if (faz === "anda" && i % 10 === 0) quem.onde = { ...quem.onde, x: quem.onde.x + (i % 20 === 0 ? 12 : -9) };
			if (faz === "corta" && i % 10 === 0) quem.mais = { ...quem.mais, leva: { birch_log: toras += 5 } };
			if (i % 40 === 39) for (const g of m.golems) g.mais = { ...g.mais, mortes: [{ quando: m.relogio.agora, como: "caiu" }] };
		}
		assert.ok(quem && sem.length > 0, `${campo}: a IA pediu a troca`);
		if (faz === "nada") assert.ok(trocas[0]! >= 4 && trocas[0]! < 10, `${campo}: ${trocas}`);
		else assert.deepEqual([trocas, Math.max(...sem)], [[], 0], `${campo}, ${faz}`);
	}
});

/** Vila de pé, com tantos pães nos baús, e o chefe já escolheu o que cada um faz. Ninguém acaba nada. */
const vilaPronta = async (nomes: string[], pao: number, fome = 20) => {
	const m = await comTudo(nomes, () => true);
	for (const g of m.golems) { g.cuida = true; g.mais = { ...g.mais, corpo: { vida: 20, fome } as never }; }
	const comida = (n: number) => { for (const i of Object.keys(m.bau)) if (deComer.test(i)) delete m.bau[i]; m.bau.bread = n; };
	dia(m.golems);
	for (let i = 0; i < 12 && m.outro.fase !== "pronta"; i++) { await m.passar(m.outro); for (const g of m.golems) if (g.atual) g.acabar(); }
	const campos = () => m.outro.vila!.lotes.filter((l) => l.tipo === "plantacao");
	const antes = campos().length;
	// Os campos que já há acabaram de ser colhidos.
	for (let i = 0; i < 6; i++) { await m.passar(m.outro); rapidos(m.golems); comida(pao); }
	for (let i = 0; i < 4; i++) await m.passar(m.outro);
	const ergue = () => m.golems.filter((g) => g.atual?.tipo === "erguer" && campos().some((l) => g.atual!.tipo === "erguer" && (g.atual as any).obra.chave.endsWith(`/${l.id}`)));
	return { m, antes, campos, comida, ergue };
};

test("vila pronta e baús sem um dia de comida: quatro ganham mais um campo grande no plano; com pão de sobra ou um Golem só, não", async () => {
	const { m, antes, campos } = await vilaPronta(QUATRO, 3);
	assert.ok(antes > 0, "a vila tem plantação");
	assert.equal(campos().length, antes + 1, m.ditos.slice(-6).join("\n"));
	assert.equal(campos().at(-1)!.pedido?.tamanho, "grande");
	assert.equal(m.ditos.filter((d) => /não dá comida para todos/.test(d)).length, 1);
	for (const [nomes, pao] of [[QUATRO, 64], [["G1"], 0]] as const) {
		const v = await vilaPronta([...nomes], pao);
		assert.equal(v.campos().length, v.antes, `${nomes.length} Golems, ${pao} pães`);
	}
});

test("enquanto o campo novo sobe e até ele dar trigo, alguém ainda busca comida; depois, com um pão para cada um, ninguém caça", async () => {
	const { m, ergue, comida, campos } = await vilaPronta(QUATRO, 4);
	assert.equal(ergue().length, 1, m.golems.map(oque).join());
	assert.equal(buscam(m.golems, "comida"), 1, m.golems.map(oque).join());
	ergue()[0]!.acabar();
	await m.passar(m.outro);
	assert.equal(campos().at(-1)!.estado, "pronto");
	const cacaram = async (minutos: number) => {
		let n = 0;
		for (let i = 0; i < minutos * 2; i++) { comida(4); await m.passar(m.outro, 30_000); n += buscam(m.golems, "comida"); for (const g of m.golems) if (g.atual) g.acabar(); }
		return n;
	};
	// A caçada que já ia em curso não conta.
	await cacaram(1);
	assert.ok(await cacaram(29) > 0, "o trigo ainda é verde");
	await cacaram(8);
	assert.equal(await cacaram(20), 0, "o campo já dá para todos");
});

test("baú vazio ou alguém com fome: um Golem só livre busca comida antes de erguer o campo", async () => {
	for (const [pao, fome, primeiro] of [[0, 20, "comida"], [3, 5, "comida"], [3, 20, "erguer"]] as const) {
		const { m, comida } = await vilaPronta(QUATRO, pao, fome);
		// Todos largam o que têm; os outros três ficam com um pedido do dono, e só um volta a ficar livre.
		for (const g of m.golems) g.tarefas.clear();
		for (const g of m.golems.slice(1)) g.proprio = "cava um buraco";
		comida(pao);
		m.relogio.agora += 11 * 60_000;
		for (let i = 0; i < 40 && !/^(comida|erguer)/.test(oque(m.golems[0]!)); i++) { if (m.golems[0]!.atual) m.golems[0]!.acabar(); comida(pao); await m.passar(m.outro); }
		assert.match(oque(m.golems[0]!), new RegExp(`^${primeiro}`), `${pao} pães, fome ${fome}`);
	}
});

test("a ronda de luz para pelo trigo maduro, e não pelo cercado", async () => {
	for (const tipo of ["plantacao", "cercado"]) {
		const m = await comTudo(["G1"], (l) => l.tipo === tipo), g = m.golems[0]!;
		g.cuida = true;
		m.bau.wheat = 64;
		dia(m.golems);
		for (let i = 0; i < 30 && g.atual?.tipo !== "iluminar"; i++) { if (g.atual) g.acabar(); await m.passar(m.outro); }
		assert.equal(g.atual?.tipo, "iluminar", oque(g));
		let largou = false;
		await trabalhar(m, 25, () => { largou ||= g.atual?.tipo === "cuidar"; });
		assert.equal(largou, tipo === "plantacao", tipo);
	}
});
