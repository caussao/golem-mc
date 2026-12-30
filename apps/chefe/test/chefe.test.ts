import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type OrdemAoChefe, type PedidoAoChefe, SemIA } from "@golem/cerebro";
import { colunaEm, lugaresDasCamas, MARGEM_DA_OBRA, type Relevo, seAtrapalham } from "@golem/construcao";
import { E_NOITE } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { MARGEM } from "../../../packages/habilidades/src/canteiro.ts";
import { type EntregaDoGolem, lerTarefa, type RetratoDaEquipe, type TarefaDeEquipe } from "../../golem/src/equipe.ts";
import { Chefe, type OpcoesDoChefe } from "../src/chefe.ts";
import { ana, CAIU, comPreparo, comTudo, comVila, type GolemDeMentira, montar, obrasEmCurso, oque, plano } from "./mentira.ts";
import { lugaresDeDormir, oQuePreparar } from "../src/preparo.ts";

/** Mais que o tempo em que um serviço ainda conta como andando. */
const PARADA = 2.5 * 60_000;

test("três Golems fazem a vila inteira: nunca dois na mesma obra nem em obras que se atrapalham", async () => {
	const { golems, chefe, passar, ditos } = await comVila(["G1", "G2", "G3"]);
	assert.equal(obrasEmCurso(golems).length, 3);
	const [primeira] = golems.flatMap((g) => (g.atual?.tipo === "erguer" ? [g.atual] : []));
	assert.ok(primeira!.obra.projeto.blocos.some((b) => /birch_/.test(b.estado)), "madeira do lugar");
	assert.ok(primeira!.vila!.terras.length > 6);
	for (let i = 0; i < 80 && chefe.fase !== "pronta"; i++) {
		const chaves = obrasEmCurso(golems);
		assert.equal(new Set(chaves).size, chaves.length);
		const lotes = chefe.entregas.flatMap((e) => (e.lote === undefined ? [] : [chefe.vila!.lotes.find((l) => l.id === e.lote)!]));
		for (const a of lotes) for (const b of lotes) assert.equal(seAtrapalham(a, b), false, `${a.nome} e ${b.nome}`);
		for (const g of golems) if (g.atual) g.acabar();
		await passar(chefe);
	}
	assert.equal(chefe.fase, "pronta");
	assert.match(ditos.at(-1)!, /vila está pronta/);
	const feitas = golems.flatMap((g) => g.historico).filter((t) => t.tipo === "erguer").map((t) => t.obra.chave);
	assert.equal(new Set(feitas).size, feitas.length, "cada obra foi entregue uma vez");
	assert.equal(await chefe.pedir(ana, "status"), `a vila está pronta: ${feitas.length} obras.`);
	assert.ok(golems.every((g) => g.historico.filter((t) => t.tipo === "erguer").length >= 2), "todos trabalharam");
});

test("a equipe diminuiu: a obra de quem saiu passa a quem ficou, depois de a reserva vencer", async () => {
	const m = await comVila(["G1", "G2"]);
	const antes = obrasEmCurso([m.golems[1]!])[0];
	m.golems.pop();
	const chefe = m.novo();
	await m.passar(chefe);
	assert.equal(chefe.entregas.length, 2);
	await m.passar(chefe, CAIU + 1);
	assert.deepEqual(chefe.entregas.map((e) => e.golem), [m.golems[0]!.id]);
	for (let i = 0; i < 80 && chefe.fase !== "pronta"; i++) {
		if (m.golems[0]!.atual) m.golems[0]!.acabar();
		await m.passar(chefe);
	}
	assert.equal(chefe.fase, "pronta");
	assert.ok(m.golems[0]!.historico.some((t) => t.tipo === "erguer" && t.obra.chave === antes));
});

test("quem cai perde a tarefa; outro continua do ponto em que parou; o que volta larga a antiga", async () => {
	const { golems, chefe, passar, ditos } = await comVila(["G1", "G2"]);
	const [g1, g2] = golems as [GolemDeMentira, GolemDeMentira];
	const minha = g1.atual as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
	g1.andar(7);
	await passar(chefe);
	g1.ligado = false;
	g2.andar();
	await passar(chefe, CAIU / 2);
	assert.equal(chefe.entregas.length, 2, "um silêncio curto não é queda");
	g2.acabar();
	await passar(chefe, CAIU);
	assert.ok(ditos.some((d) => /G1 caiu/.test(d)));
	await passar(chefe);
	const outra = g2.atual as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
	assert.equal(outra.obra.chave, minha.obra.chave);
	assert.notEqual(outra.chave, minha.chave);
	assert.deepEqual([outra.obra.limpo, outra.obra.comecou], [true, 123]);
	assert.deepEqual(outra.obra.origem, minha.obra.origem);
	g1.ligado = true;
	await passar(chefe);
	assert.ok(!g1.tarefas.has(minha.chave), "a antiga foi pedida de volta");
	await passar(chefe);
	assert.ok(g1.atual && g1.atual.tipo === "erguer" && g1.atual.obra.chave !== minha.obra.chave);
	assert.ok(ditos.some((d) => /G1 voltou/.test(d)));
});

test("quem responde mas não avança, falha, ou não recebeu: a tarefa não fica com ele", async () => {
	const { golems: [g], chefe, passar, ditos } = await comVila(["G1"], "faz uma vila com 1 casa", { prazos: { caiu: CAIU, travou: 5 * 60_000, castigo: 1000 } });
	const primeira = g!.atual!.chave;
	await passar(chefe, 4 * 60_000);
	assert.equal(g!.atual?.chave, primeira);
	await passar(chefe, 2 * 60_000);
	assert.notEqual(g!.atual?.chave, primeira, "travou");
	for (let i = 0; i < 12 && !ditos.some((d) => /três vezes/.test(d)); i++) {
		if (g!.atual?.tipo === "erguer" && /casa/.test(g!.atual.texto)) g!.acabar("sem pedra");
		else if (g!.atual) g!.acabar();
		await passar(chefe, 10_000);
	}
	assert.ok(ditos.some((d) => /três vezes.*sem pedra/.test(d)), ditos.join("\n"));

	const outro = await comVila(["G2"], "faz uma vila com 1 casa");
	const g2 = outro.golems[0]!;
	g2.acabar();
	g2.surdo = true;
	await outro.passar(outro.chefe);
	await outro.passar(outro.chefe);
	const perdida = outro.chefe.entregas[0]!.chave;
	g2.surdo = false;
	await outro.passar(outro.chefe, 20_000);
	await outro.passar(outro.chefe);
	assert.ok(g2.atual && g2.atual.chave !== perdida);
});

test("tarefa que o Golem lê e recusa não volta para ele a cada dez segundos", async () => {
	const { golems: [g], chefe, passar } = await comVila(["G1"], "faz uma vila com 1 casa");
	g!.acabar();
	g!.recusa = "camas não é uma lista de até 16";
	const antes = g!.historico.length;
	for (let i = 0; i < 12; i++) await passar(chefe, 10_000);
	const vezes = Map.groupBy(g!.historico.slice(antes), (t) => t.texto);
	assert.ok([...vezes.values()].every((v) => v.length <= 3), [...vezes].map(([t, v]) => `${t}: ${v.length}`).join(", "));
	assert.ok(vezes.size > 0);
});

test("o plano muda no meio, e o que está em obra ou pronto continua igual", async () => {
	const { golems: [g], chefe, passar } = await comVila(["G1"]);
	const emCasas = () => chefe.vila!.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio && l.estado !== "livre").length;
	for (let i = 0; i < 5 && emCasas() < 2; i++) { g!.acabar(); await passar(chefe); }
	const pronta = chefe.vila!.lotes.find((l) => l.estado === "pronto" && l.tipo === "casa" && !l.dormitorio)!;
	const emObra = chefe.vila!.lotes.find((l) => l.estado === "fazendo")!;
	const antes = structuredClone([pronta, emObra]);
	assert.match(await chefe.pedir(ana, `troca a casa ${pronta.id} por uma torre`), /já está pronta/);
	assert.match(await chefe.pedir(ana, `tira a casa ${emObra.id}`), /sendo erguida/);
	const livre = chefe.vila!.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio && l.estado === "livre");
	assert.match(await chefe.pedir(ana, `troca a casa ${livre[0]!.id} por uma torre`), /trocado.*torre/);
	assert.match(await chefe.pedir(ana, `tira a casa ${livre[1]!.id}`), /tirei/);
	assert.match(await chefe.pedir(ana, "mais uma cabana"), /acrescentei/);
	assert.match(await chefe.pedir(ana, "muda o estilo para pedra"), /mudei as 4 casas/);
	assert.deepEqual([pronta.id, emObra.id].map((id) => chefe.vila!.lotes.find((l) => l.id === id)), antes);
	assert.match(await chefe.pedir(ana, "plano"), new RegExp(`${pronta.id}\\. .*pronto`));
	assert.match(await chefe.pedir(ana, "status"), /[12] de \d+ obras prontas. G1: casa/);
});

test("para, continua, cancela e recado", async () => {
	const { golems, chefe, passar } = await comVila(["G1", "G2"]);
	await chefe.pedir(ana, "para");
	assert.ok(golems.every((g) => g.atual === undefined));
	await passar(chefe);
	assert.ok(golems.every((g) => g.atual === undefined));
	const começadas = chefe.vila!.lotes.filter((l) => l.estado === "fazendo").map((l) => l.id).sort();
	assert.equal(começadas.length, 2);
	await chefe.pedir(ana, "continua");
	await passar(chefe);
	assert.deepEqual(chefe.entregas.map((e) => e.lote).sort(), começadas, "retoma o que estava pela metade");
	assert.equal(await chefe.pedir(ana, "@g2 vem"), "G2: indo.");
	assert.deepEqual(golems[1]!.frases, ["vem"]);
	assert.match(await chefe.pedir(ana, "@Zé vem"), /não entendi|não conheço/);
	assert.match(await chefe.pedir(ana, "@G9 vem"), /não conheço G9.*G1, G2/);
	assert.match(await chefe.pedir(ana, "faz uma vila"), /já há uma vila/);
	assert.match(await chefe.pedir(ana, "cancela a vila"), /deixei a vila de lado/);
	await passar(chefe);
	assert.ok(golems.every((g) => g.atual === undefined));
	assert.match(await chefe.pedir(ana, "faz uma vila com 2 casas"), /vila com 2 casas/);
	assert.match(await chefe.pedir(ana, "faz um bolo"), /não entendi/);
});

test("um dono parou um Golem: a obra passa para outro", async () => {
	const { golems: [g1, g2], chefe, passar } = await comVila(["G1", "G2"]);
	const { obra } = g1!.atual as Extract<TarefaDeEquipe, { tipo: "erguer" }>;
	g1!.pausado = true;
	await passar(chefe);
	assert.equal(g1!.atual, undefined);
	g2!.acabar();
	await passar(chefe);
	await passar(chefe);
	assert.equal((g2!.atual as Extract<TarefaDeEquipe, { tipo: "erguer" }>).obra.chave, obra.chave);
});

test("o chefe religa e continua de onde estava, sem repetir entrega", async () => {
	const m = await comVila(["G1", "G2"]);
	const antes = m.golems.map((g) => g.atual!.chave);
	await m.chefe.pedir(ana, "mais uma torre");
	m.relogio.agora += 10 * 60_000;
	const outro = m.novo();
	assert.equal(outro.fase, "erguendo");
	assert.deepEqual(outro.vila, m.chefe.vila);
	await m.passar(outro);
	assert.deepEqual(m.golems.map((g) => g.atual!.chave), antes, "o tempo desligado não conta contra ninguém");
	m.golems[0]!.acabar();
	await m.passar(outro);
	await m.passar(outro);
	assert.notEqual(m.golems[0]!.atual!.chave, antes[0]);
	await m.chefe.encerrar();
});

test("sem obra livre, abastece o estoque; quando abre uma, larga e vai", async () => {
	const { golems, chefe, passar } = await comVila(["G1", "G2", "G3"], "faz uma vila com 2 casas");
	// Com as duas casas em obra, a rua e a praça esperam: ficam coladas nelas.
	const [a, b] = golems.filter((g) => g.atual?.tipo === "erguer");
	const c = golems.find((g) => g !== a && g !== b)!;
	if (c.atual) {
		assert.equal(c.atual.tipo, "juntar");
		assert.ok((c.atual as Extract<TarefaDeEquipe, { tipo: "juntar" }>).baus.length > 0);
	}
	a!.acabar();
	b!.acabar();
	await passar(chefe);
	await passar(chefe);
	assert.ok(golems.filter((g) => g.atual?.tipo === "erguer").length >= 1);
	assert.ok(golems.some((g) => g.historico.some((t) => t.tipo === "juntar")));
});

test("a luz fica para o fim, com um Golem só, e dá para pedir de novo", async () => {
	const { golems, chefe, passar, ditos } = await comVila(["G1", "G2"], "faz uma vila com 2 casas");
	const luzes = () => golems.flatMap((g) => g.historico).filter((t) => t.tipo === "iluminar");
	for (let i = 0; i < 60 && luzes().length === 0; i++) {
		for (const g of golems) if (g.atual) g.acabar();
		await passar(chefe);
	}
	assert.ok(chefe.vila!.lotes.every((l) => l.estado === "pronto"));
	const [t] = luzes() as Extract<TarefaDeEquipe, { tipo: "iluminar" }>[];
	const { area, poste } = lerTarefa(JSON.parse(JSON.stringify(t))).tipo === "iluminar" ? t!.luz : assert.fail();
	assert.equal(poste, "birch");
	for (const l of chefe.vila!.lotes) assert.ok(l.area.x - 8 >= area.x && l.area.z - 8 >= area.z && l.area.x + l.area.largura + 8 <= area.x + area.largura && l.area.z + l.area.fundo + 8 <= area.z + area.fundo);
	await passar(chefe);
	assert.equal(luzes().length, 1);
	assert.equal(chefe.fase, "erguendo");
	golems.find((g) => g.atual)!.acabar();
	await passar(chefe);
	assert.equal(chefe.fase, "pronta");
	assert.ok(ditos.some((d) => d.includes("iluminada")));
	assert.match(await chefe.pedir(ana, "ilumina a vila"), /ponto escuro/);
	await passar(chefe);
	assert.equal(luzes().length, 2);
});

test("ninguém consegue iluminar: a vila é entregue assim mesmo, e ele diz", async () => {
	const { golems, chefe, passar, ditos } = await comVila(["G1"], "faz uma vila com 2 casas");
	for (let i = 0; i < 60 && chefe.fase !== "pronta"; i++) {
		if (golems[0]!.atual) golems[0]!.acabar(golems[0]!.atual.tipo === "iluminar" ? "não enxergo" : undefined);
		await passar(chefe, 30 * 60_000);
	}
	assert.equal(chefe.fase, "pronta");
	assert.ok(ditos.some((d) => d.includes("não consegui terminar de iluminar")));
	// Sem ninguém pedir, ele manda tentar de novo mais tarde.
	for (let i = 0; i < 6 && golems[0]!.atual?.tipo !== "iluminar"; i++) {
		if (golems[0]!.atual) golems[0]!.acabar();
		await passar(chefe, 30 * 60_000);
	}
	assert.equal(golems[0]!.atual?.tipo, "iluminar");
});

test("o plano reserva em volta de cada obra o mesmo que o canteiro usa", () => assert.equal(MARGEM_DA_OBRA, MARGEM));

test("terreno ruim: diz por quê e aceita outro pedido", async () => {
	const { golems: [g], chefe, passar, ditos } = montar(["G1"]);
	await passar(chefe);
	await chefe.pedir(ana, "faz uma vila com 2 casas em 100 200");
	await passar(chefe);
	const olhar = g!.atual as Extract<TarefaDeEquipe, { tipo: "olhar" }>;
	assert.deepEqual(olhar.centro, { x: 100, y: 64, z: 200 });
	g!.acabar();
	const relevo = [...g!.tarefas.values()][0]!.entrega.relevo!;
	for (const c of relevo.colunas) c.ruim = true;
	assert.ok(colunaEm(relevo, 100, 200)!.ruim);
	await passar(chefe);
	assert.equal(chefe.fase, "sem-vila");
	assert.match(ditos.at(-1)!, /não achei terreno/);
	assert.match(await chefe.pedir(ana, "status"), /não há vila/);
	assert.match(await chefe.pedir(ana, "plano"), /não há vila nenhuma/);
});

test("a IA só ajuda a ler o que o código não entendeu", async () => {
	let chamadas = 0;
	const cerebro = {
		mandar: async ({ frase }: { frase: string }) => {
			chamadas++;
			if (/teto/.test(frase)) throw new SemIA("teto");
			return /descansa/.test(frase) ? [{ tipo: "para" }] : [{ tipo: "acrescentar", pedido: { estilo: "torre" } }];
		},
	} as unknown as Cerebro;
	const memoria = new Memoria(":memory:");
	await comVila(["G1"], "faz uma vila com 2 casas", { memoria });
	const { chefe, passar } = montar(["G1"], { cerebro, memoria });
	await passar(chefe);
	for (const f of ["status", "plano", "ilumina a vila"]) await chefe.pedir(ana, f);
	assert.equal(chamadas, 0);
	assert.match(await chefe.pedir(ana, "queria também algo bem alto pra ver o mar"), /acrescentei.*torre/);
	assert.match(await chefe.pedir(ana, "bateu no teto"), /não entendi.*teto/);
	assert.match(await chefe.pedir(ana, "descansa um pouco"), /parei/);
	const r = await chefe.retrato();
	assert.equal(r.pausado, true);
	assert.ok(r.obras.length > 4 && chefe.previa(r.obras[1]!.id, "nordeste")!.length > 1000);
});

test("pela IA: reúne a equipe e faz a vila onde está o Golem dito", async () => {
	const pedidos: PedidoAoChefe[] = [];
	const cerebro = {
		mandar: async (p: PedidoAoChefe): Promise<OrdemAoChefe[]> => {
			pedidos.push(p);
			if (p.frase === "e agora?") return [{ tipo: "responder", texto: "agora é esperar." }];
			return [{ tipo: "reunir", golem: "G2" }, { tipo: "vila", casas: 8, torres: 2, cercado: true, perto: "G2" }];
		},
	} as unknown as Cerebro;
	const { chefe, golems, passar } = montar(["G1", "G2", "G3"], { cerebro });
	golems[1]!.onde = { x: 500, y: 70, z: 500, dimensao: "overworld" };
	await passar(chefe);
	const r = await chefe.pedir(ana, "voce deve dar tp para todos os outros golens no golem 2, então fazer tudo o que uma vila tem");
	assert.match(r, /^chamei G1, G3 para junto de G2\. vou fazer uma vila com 8 casas, 2 torres, cercado, plantação\./);
	assert.deepEqual(golems.map((g) => g.frases), [["dá tp no G2"], [], ["dá tp no G2"]]);
	assert.equal(pedidos[0]!.vila, "não há vila");
	assert.deepEqual(pedidos[0]!.conversa, []);
	await chefe.pedir(ana, "e agora?");
	assert.match(pedidos[1]!.conversa![0]!, /^há 0 min, Ana: voce deve dar tp/);
	assert.match(pedidos[1]!.conversa![1]!, /^há 0 min, você: chamei G1, G3/);
	assert.deepEqual(pedidos[0]!.golems.map((g) => g.nome), ["G1", "G2", "G3"]);
	await passar(chefe);
	const olhar = golems[1]!.atual as Extract<TarefaDeEquipe, { tipo: "olhar" }>;
	assert.deepEqual([olhar.tipo, olhar.centro], ["olhar", { x: 500, y: 70, z: 500 }]);
	golems[1]!.acabar();
	await passar(chefe);
	assert.ok(chefe.vila!.lotes.some((l) => l.nome === "cercado de galinhas"));
	assert.equal(chefe.vila!.lotes.filter((l) => l.tipo === "casa" && /torre/.test(l.nome)).length, 2);
	// Quem não veio é chamado outra vez, uma só, em vez de atravessar o mundo a pé.
	await passar(chefe);
	assert.deepEqual(golems[0]!.frases, ["dá tp no G2", "dá tp no G2"]);
	assert.equal(golems[1]!.atual?.tipo, "erguer");
	golems[0]!.onde = { x: 495, y: 70, z: 500, dimensao: "overworld" };
	await passar(chefe);
	assert.equal(golems[0]!.atual?.tipo, "erguer");
	assert.equal(golems[0]!.frases.length, 2);

	const sem = montar(["G1", "G2"]);
	await sem.passar(sem.chefe);
	await sem.chefe.pedir(ana, "junta todo mundo no G2, faz uma vila com 4 casas");
	await sem.passar(sem.chefe);
	assert.equal(sem.golems[1]!.atual?.tipo, "olhar");
});

test("a IA escolhe as construções; se ela não responde, ou se não cabem, sai a vila simples", async () => {
	const obra = (modelo: "estalagem" | "lenhador", vezes: number) => ({ pedido: { estilo: "rustico", modelo } as const, vezes });
	const vila = async (mandar: () => Promise<OrdemAoChefe[]>) => {
		const m = await comVila(["G1"], "faz uma vila com 4 casas", { cerebro: { mandar } as unknown as Cerebro });
		return m.chefe.vila!.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio).map((l) => l.pedido);
	};
	const escolhida = await vila(async () => [{ tipo: "vila", casas: 4, construcoes: [obra("estalagem", 1), obra("lenhador", 2), { pedido: { estilo: "torre" }, vezes: 1 }] }]);
	assert.deepEqual(escolhida.slice(0, 4).map((p) => p?.modelo ?? p?.estilo), ["estalagem", "lenhador", "lenhador", "torre"]);
	const semIA = await vila(() => Promise.reject(new SemIA("fora-do-ar")));
	assert.deepEqual(semIA.slice(0, 4).map((p) => p?.estilo), ["campo", "cabana", "pedra", "campo"]);
});

test("cabe tudo, mas numa encosta: olha outro lugar por perto, e fica no menos inclinado", async () => {
	/** Quantos blocos o morro sobe a cada dez, na ordem em que os lugares são olhados. */
	const escolher = async (morros: number[]) => {
		const m = montar(["G1"]), centros: { x: number; z: number }[] = [];
		await m.passar(m.chefe);
		await m.chefe.pedir(ana, "faz uma vila com 6 casas");
		for (let i = 0; i < 60 && m.chefe.fase === "olhando"; i++) {
			await m.passar(m.chefe);
			const t = [...m.golems[0]!.tarefas.values()].find((x) => x.entrega.estado === "fazendo");
			if (t?.tarefa.tipo !== "olhar") continue;
			m.golems[0]!.acabar();
			const { largura, colunas } = t.entrega.relevo!, morro = morros[Math.min(centros.length, morros.length - 1)]!;
			centros.push(t.tarefa.centro);
			// Desce na diagonal, para que a rua suba para qualquer lado que vá.
			for (const [k, c] of colunas.entries()) c.y += Math.round(((k % largura) + Math.floor(k / largura)) * morro / 10);
		}
		assert.equal(m.chefe.fase, "erguendo");
		const { centro } = m.chefe.vila!, longe = centros.map((c) => Math.hypot(c.x - centro.x, c.z - centro.z));
		return { olhou: centros.length, ficou: longe.indexOf(Math.min(...longe)) };
	};
	assert.deepEqual(await escolher([0]), { olhou: 1, ficou: 0 }, "no plano fica onde está");
	assert.deepEqual(await escolher([5, 0]), { olhou: 2, ficou: 1 });
	const morro = await escolher([5, 5, 3, 5]);
	assert.deepEqual(morro, { olhou: 4, ficou: 2 }, "tudo é morro: o que sobe menos, sem gastar o dia procurando");
});

test("sem lugar para a vila inteira, sai a maior que coube", async () => {
	const m = montar(["G1"]);
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 12 casas");
	for (let i = 0; i < 30 && m.chefe.fase === "olhando"; i++) {
		await m.passar(m.chefe);
		const t = [...m.golems[0]!.tarefas.values()].find((x) => x.entrega.estado === "fazendo");
		if (t?.tarefa.tipo !== "olhar") continue;
		m.golems[0]!.acabar();
		// Só uma faixa no meio presta.
		const { x, largura, colunas } = t.entrega.relevo!;
		for (const [k, c] of colunas.entries()) if (Math.abs((k % largura) + x - t.tarefa.centro.x) > 34 || Math.abs(Math.floor(k / largura) - largura / 2) > 34) c.ruim = true;
	}
	assert.equal(m.chefe.fase, "erguendo");
	const casas = m.chefe.vila!.lotes.filter((l) => l.tipo === "casa").length;
	assert.ok(casas >= 3 && casas < 10, `${casas} casas`);
	assert.ok(m.ditos.some((d) => /terreno daqui é apertado: em vez de 12/.test(d)));
	assert.ok(m.golems[0]!.historico.filter((t) => t.tipo === "olhar").length > 3, "procurou antes");
});

test("a IA mandou obras soltas sem haver vila: vira uma vila só, e não quatro recusas", async () => {
	const cerebro = {
		mandar: async (): Promise<OrdemAoChefe[]> => [{ tipo: "acrescentar", pedido: {}, vezes: 7 }, { tipo: "acrescentar", pedido: { estilo: "torre" } }, { tipo: "acrescentar", pedido: { campo: "plantacao" } }],
	} as unknown as Cerebro;
	const m = montar(["G1"], { cerebro });
	await m.passar(m.chefe);
	assert.match(await m.chefe.pedir(ana, "quero tudo o que uma vila tem, um pouco de cada"), /^vou fazer uma vila com 7 casas, 1 torre, plantação\. /);
	const n = montar(["G1"], { cerebro });
	await n.passar(n.chefe);
	assert.equal(await n.chefe.pedir(ana, "levanta um pouco de cada coisa"), "não deu: não há vila nenhuma.");
});

test("a mina vai para um Golem com o terreno em que pode cavar; sem mina, não vai", async () => {
	const lotes = async (frase: string) => {
		const m = await comVila(["G1"], frase);
		const obras: Extract<TarefaDeEquipe, { tipo: "erguer" }>["obra"][] = [];
		for (let i = 0; i < 300 && m.chefe.fase !== "pronta"; i++) {
			const t = m.golems[0]!.atual;
			if (t) {
				if (t.tipo === "erguer") obras.push(t.obra);
				m.golems[0]!.acabar();
			}
			await m.passar(m.chefe);
		}
		assert.equal(m.chefe.fase, "pronta");
		return obras;
	};
	const mina = (await lotes("faz uma vila com 4 casas")).filter((o) => o.campo === "mina");
	assert.equal(mina.length, 1);
	assert.equal(mina[0]!.subsolo!.length, 2);
	assert.ok(!(await lotes("faz uma vila com 4 casas sem mina")).some((o) => o.campo === "mina"));
	assert.ok(!(await lotes("faz uma vila com 1 casa")).some((o) => o.campo === "mina"), "vila pequena não ganha uma sem pedir");
	assert.ok((await lotes("faz uma vila com 1 casa e uma mina")).some((o) => o.campo === "mina"));
});

test("parar e fazer uma vila na mesma frase: começa a vila", async () => {
	const { chefe, golems, passar } = await comVila(["G1", "G2"]);
	await chefe.pedir(ana, "cancela a vila");
	golems[1]!.proprio = "pega 20 troncos";
	await passar(chefe);
	const r = await chefe.pedir(ana, "pare todos eles, vamos fazer uma vila");
	assert.match(r, /^parei o que estavam fazendo\. G2 deixou de lado: pega 20 troncos\. vou fazer uma vila com 6 casas/);
	assert.equal((await chefe.retrato()).pausado, false);
	await passar(chefe);
	assert.equal(golems[0]!.atual?.tipo, "olhar");
	assert.equal((await golems[1]!.retrato()).livre, true);
	assert.deepEqual(golems[0]!.frases, []);
});

test("parar vale também para quem está num pedido de um dono, e continuar o devolve", async () => {
	const { chefe, golems, passar } = await comVila(["G1", "G2"]);
	await chefe.pedir(ana, "cancela a vila");
	golems[1]!.proprio = "pega 20 troncos";
	await passar(chefe);
	await chefe.pedir(ana, "para");
	assert.deepEqual([golems[0]!.pausado, golems[1]!.pausado, golems[1]!.proprio], [false, true, "pega 20 troncos"]);
	await chefe.pedir(ana, "continua");
	assert.equal(golems[1]!.pausado, false);
});

test("sem terreno, procura outro antes de desistir; onde a pessoa disse, não troca de lugar", async () => {
	const ruim = (g: GolemDeMentira, planos: { x: number; y: number; z: number }[] = []) => {
		const t = [...g.tarefas.values()].find((x) => x.entrega.estado === "fazendo")!;
		assert.equal(t.tarefa.tipo, "olhar");
		g.acabar();
		for (const c of t.entrega.relevo!.colunas) c.ruim = true;
		t.entrega.planos = planos;
		return (t.tarefa as Extract<TarefaDeEquipe, { tipo: "olhar" }>).centro;
	};
	const comecar = async (frase: string) => {
		const m = montar(["G1"]);
		await m.passar(m.chefe);
		await m.chefe.pedir(ana, frase);
		await m.passar(m.chefe);
		return m;
	};
	const m = await comecar("faz uma vila com 6 casas");
	const vistos = [ruim(m.golems[0]!, [{ x: 90, y: 70, z: 5 }])];
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	vistos.push(ruim(m.golems[0]!));
	assert.deepEqual(vistos[1], { x: 90, y: 70, z: 5 });
	// Um não tem caminho: passa ao seguinte sem castigar ninguém.
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	m.golems[0]!.acabar("não achei caminho");
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.equal(m.golems[0]!.atual?.tipo, "olhar");
	m.golems[0]!.acabar();
	await m.passar(m.chefe);
	assert.equal(m.chefe.fase, "erguendo");
	assert.equal(m.ditos.filter((d) => /procurar um terreno melhor/.test(d)).length, 1);

	const sem = await comecar("faz uma vila com 6 casas");
	for (let i = 0; i < 8; i++) { ruim(sem.golems[0]!); await sem.passar(sem.chefe); await sem.passar(sem.chefe); }
	assert.equal(sem.chefe.fase, "sem-vila");
	assert.match(sem.ditos.at(-1)!, /nem em outros 7 lugares/);

	const ali = await comecar("faz uma vila com 6 casas em 300 64 300");
	ruim(ali.golems[0]!, [{ x: 90, y: 70, z: 5 }]);
	await ali.passar(ali.chefe);
	assert.equal(ali.chefe.fase, "sem-vila");
});

test("com o dormitório de pé, dois buscam as camas de todos, outro a comida, e um começa pela plantação", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"]);
	assert.deepEqual(m.golems.map(oque).sort(), ["comida 16", "erguer plantacao", "white_bed 4", "white_bed 4"]);
	const das = m.golems.find((g) => oque(g).startsWith("white_bed"))!;
	const planta = m.golems.find((g) => oque(g).startsWith("erguer"))!;
	assert.deepEqual(lerTarefa(structuredClone(das.atual)), das.atual, "a porta aceita");
	m.acabar(das);
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.equal(oque(das), "equipar", "quem trouxe já arma a sua");
	assert.equal(oque(planta), "erguer plantacao", "a obra anda: ninguém o tira dela");
	await m.passar(m.chefe, PARADA);
	assert.equal(oque(planta), "equipar", "parada, ele a larga por um instante para ter onde renascer");
	assert.deepEqual(lerTarefa(structuredClone(das.atual)), das.atual);
	const [a, b] = [das, planta].map((g) => (g.atual?.tipo === "equipar" ? g.atual.camas[0]! : undefined));
	assert.notDeepEqual(a, b, "cada um no seu lugar");
	m.acabar(planta);
	await m.passar(m.chefe);
	assert.equal(oque(planta), "erguer plantacao", "e volta para a mesma obra");
});

test("o dormitório ficou de pé: quem já estava na rua fica sabendo dos baús dele, uma vez só", async () => {
	const m = await comPreparo(["G1", "G2"]);
	const antes = m.golems.map((g) => g.baus.length);
	const vila = m.memoria.guardado<any>("vila");
	vila.lotes.push({ ...vila.lotes.find((l: any) => l.dormitorio), id: 900 });
	m.memoria.guardar("vila", vila);
	const outro = m.novo();
	for (let i = 0; i < 5; i++) await m.passar(outro);
	const dorme = vila.lotes.find((l: any) => l.dormitorio), { x, z, largura, fundo } = dorme.area;
	for (const [i, g] of m.golems.entries()) {
		assert.equal(g.baus.length, antes[i]! + 1);
		const [b] = g.baus.at(-1)!;
		assert.ok(b!.x >= x && b!.x < x + largura && b!.z >= z && b!.z < z + fundo, "o primeiro da lista é debaixo do teto");
	}
});

test("casa pronta: um deles se muda para ela, de dia, uma casa para cada um; quem já tem casa fica nela", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 12 });
	const vila = m.memoria.guardado<any>("vila"), camas = lugaresDeDormir(vila);
	const casas = vila.lotes.filter((l: any) => l.tipo === "casa" && !l.dormitorio && l.pedido?.modelo !== "armazem");
	assert.ok(casas.length >= 2);
	for (const l of casas.slice(0, 2)) l.estado = "pronto";
	m.memoria.guardar("vila", vila);
	for (const [i, g] of m.golems.entries()) { g.muda = true; if (g.atual) g.acabar(); g.tem = { cama: camas[i]!, camaNaMao: false, semFerro: [], pilhas: 3 }; g.mais = { ...g.mais, hora: { noite: true, falta: 0 } }; }
	const outro = m.novo(), foram = new Map<string, { lote: string; cama: any }[]>();
	const voltas = async (n: number) => {
		for (let i = 0; i < n; i++) {
			await m.passar(outro);
			for (const g of m.golems) {
				const t = g.atual;
				if (t?.tipo !== "morar") continue;
				assert.deepEqual(lerTarefa(structuredClone(t)), t);
				(foram.get(g.id) ?? foram.set(g.id, []).get(g.id)!).push({ lote: t.texto, cama: t.cama });
				g.tem = { ...g.tem!, cama: t.cama };
				g.acabar();
			}
			for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar();
		}
	};
	await voltas(4);
	assert.equal(foram.size, 0, "de noite ninguém se muda");
	for (const g of m.golems) g.mais = { ...g.mais, hora: { noite: false, falta: 500_000 } };
	await voltas(12);
	const idas = [...foram.values()].flat();
	assert.equal(idas.length, 2, JSON.stringify([...foram]));
	assert.equal(new Set(idas.map((x) => x.lote)).size, 2, "duas casas, dois donos");
	for (const { cama } of idas) assert.ok(casas.slice(0, 2).some((l: any) => cama.x >= l.area.x && cama.x < l.area.x + l.area.largura && cama.z >= l.area.z && cama.z < l.area.z + l.area.fundo), JSON.stringify(cama));
	assert.ok(!m.golems.some((g) => g.historico.slice(g.historico.findIndex((t) => t.tipo === "morar")).some((t) => t.tipo === "equipar" && t.camas.length > 0) && foram.has(g.id)), "a cama de casa vale: não o mandam armar outra");
});

test("casa pronta sem a cama: assim que sobra uma nos baús alguém a leva, mesmo com outras obras por fazer", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 0 });
	const vila = m.memoria.guardado<any>("vila"), camas = lugaresDeDormir(vila);
	const casa = vila.lotes.find((l: any) => l.tipo === "casa" && !l.dormitorio && l.pedido?.modelo !== "armazem");
	casa.estado = "pronto";
	m.memoria.guardar("vila", vila);
	const e = m.memoria.guardado<any>("chefe");
	(e.vistorias ??= {})[casa.id] = { quando: 0, erros: 2, amostra: ["falta white_bed em (1 64 1)", "falta white_bed em (1 64 2)"], vezes: 0 };
	m.memoria.guardar("chefe", e);
	for (const [i, g] of m.golems.entries()) { g.vistoria = true; if (g.atual) g.acabar(); g.tem = { cama: camas[i]!, camaNaMao: false, semFerro: [], pilhas: 3 }; g.mais = { ...g.mais, hora: { noite: false, falta: 500_000 } } as any; }
	const outro = m.novo();
	const foi = async (n: number) => {
		for (let i = 0; i < n; i++) {
			await m.passar(outro);
			if (m.golems.some((g) => g.atual?.tipo === "vistoriar" && g.atual.obra.nome === casa.nome)) return true;
			for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar();
		}
		return false;
	};
	assert.equal(await foi(12), false, "sem cama nos baús não há o que levar");
	m.bau.white_bed = 1;
	assert.equal(await foi(6), true);
});

test("mudança que falha por falta de cama: o chefe anota, só manda de novo quem leva uma, e a cama entra na conta do que falta fazer", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 0 });
	const vila = m.memoria.guardado<any>("vila"), camas = lugaresDeDormir(vila);
	const casa = vila.lotes.find((l: any) => l.tipo === "casa" && !l.dormitorio && l.pedido?.modelo !== "armazem");
	casa.estado = "pronto";
	m.memoria.guardar("vila", vila);
	for (const [i, g] of m.golems.entries()) { g.muda = true; if (g.atual) g.acabar(); g.tem = { cama: camas[i]!, camaNaMao: false, semFerro: [], pilhas: 3 }; g.mais = { ...g.mais, hora: { noite: false, falta: 500_000 } } as any; }
	const outro = m.novo();
	const mudando = () => m.golems.filter((g) => g.atual?.tipo === "morar");
	const passar = async (n: number) => {
		for (let i = 0; i < n && mudando().length === 0; i++) {
			await m.passar(outro);
			for (const g of m.golems) if (g.atual && !["erguer", "morar"].includes(g.atual.tipo)) g.acabar();
		}
		return mudando();
	};
	const [foi] = await passar(12);
	assert.ok(foi?.atual?.tipo === "morar" && /^(?:north|south|east|west)$/.test(foi.atual.rumo ?? ""), "vai sabendo para onde virar a cama");
	// A dele se perdeu, e ninguém mais tem uma para levar.
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [], pilhas: 3 };
	foi.acabar("a casa ainda não tem cama em (1 64 1)");
	const antes = m.golems.map((g) => g.historico.length);
	await m.passar(outro);
	// A lã que alguém trouxe há pouco não conta mais.
	m.relogio.agora += 100_000;
	await passar(12);
	assert.deepEqual(m.memoria.guardado<any>("chefe").vistorias[casa.id].amostra, ["falta a cama (white_bed)"]);
	assert.ok(!m.golems.some((g, i) => g.historico.slice(antes[i]).some((t) => t.tipo === "morar")), "de mãos vazias ninguém vai");
	assert.ok(m.golems.some((g, i) => g.historico.slice(antes[i]).some((t) => t.tipo === "juntar" && t.item === "white_bed")), "alguém vai atrás de lã");
	const dono = m.golems.find((g) => g !== foi)!;
	for (let i = 0; i < 40 && dono.atual; i++) { dono.acabar(); }
	dono.tem = { camaNaMao: true, semFerro: [], pilhas: 3 };
	const vao = await passar(12);
	assert.ok(vao.includes(dono) && dono.atual?.texto.endsWith(casa.nome), "quem tem uma na mochila a leva");
	dono.acabar();
	await m.passar(outro);
	assert.equal(m.memoria.guardado<any>("chefe").vistorias[casa.id].erros, 0);
});

test("a obra espera por quem foi se equipar: o material dela está com ele", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	const planta = m.golems.find((g) => oque(g).startsWith("erguer"))!, das = m.golems.find((g) => oque(g).startsWith("white_bed"))!;
	const sua = planta.atual?.tipo === "erguer" && planta.atual.obra.nome;
	const aSua = (g: GolemDeMentira) => g.atual?.tipo === "erguer" && g.atual.obra.nome === sua;
	m.acabar(das);
	for (let i = 0; i < 2; i++) await m.passar(m.chefe);
	await m.passar(m.chefe, PARADA);
	assert.equal(oque(planta), "equipar");
	for (let i = 0; i < 6; i++) {
		for (const g of m.golems) if (g !== planta && g.atual) m.acabar(g);
		await m.passar(m.chefe);
		assert.ok(!m.golems.some((g) => g !== planta && aSua(g)), "ninguém começa do zero o que ele já juntou");
	}
	m.acabar(planta);
	await m.passar(m.chefe);
	for (let i = 0; i < 3 && oque(planta) === "equipar"; i++) { m.acabar(planta); await m.passar(m.chefe); }
	assert.ok(aSua(planta), oque(planta));
});

test("no máximo parte da equipe ergue ao mesmo tempo, e a vila ainda assim termina", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"]);
	let mais = 0;
	for (let i = 0; i < 200 && m.chefe.fase !== "pronta"; i++) {
		mais = Math.max(mais, obrasEmCurso(m.golems).length);
		for (const g of m.golems) if (g.atual) m.acabar(g);
		await m.passar(m.chefe);
	}
	assert.equal(m.chefe.fase, "pronta");
	assert.ok(mais <= 3, `${mais} obras de uma vez`);
	const feitos = m.golems.flatMap((g) => g.historico);
	assert.equal(feitos.filter((t) => t.tipo === "juntar" && t.item === "white_bed").length, 2, "as camas são serviço de dois, uma vez cada");
	assert.equal(feitos.filter((t) => t.tipo === "equipar" && t.camas.length > 0).length, 4, "cada um armou a sua");
	// Uma pá só não vale a viagem no meio das obras: quem ficou sem a pega com a vila pronta.
	assert.ok(m.golems.every((g) => g.tem!.semFerro.length <= 1 && !g.tem!.semFerro.includes("iron_pickaxe") && g.tem!.cama));
	for (let i = 0; i < 10; i++) { for (const g of m.golems) if (g.atual) m.acabar(g); await m.passar(m.chefe); }
	assert.ok(m.golems.every((g) => g.tem!.semFerro.length === 0), m.golems.map((g) => g.tem!.semFerro.join()).join(" | "));
});

test("sozinho ou em dupla o chefe também prepara, sem parar as obras para sempre", async () => {
	for (const nomes of [["G1"], ["G1", "G2"]]) {
		const m = await comPreparo(nomes);
		assert.ok(m.golems.some((g) => oque(g) === `white_bed ${nomes.length}`), m.golems.map(oque).join());
		for (let i = 0; i < 200 && m.chefe.fase !== "pronta"; i++) {
			for (const g of m.golems) if (g.atual) m.acabar(g);
			await m.passar(m.chefe);
		}
		assert.equal(m.chefe.fase, "pronta", nomes.join());
	}
});

test("vila já em andamento com todos nas obras: solta uma para alguém ir buscar o que falta", async () => {
	const m = await comVila(["G1", "G2", "G3"]);
	assert.equal(obrasEmCurso(m.golems).length, 3);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [] };
	for (let i = 0; i < 4; i++) await m.passar(m.chefe);
	assert.equal(obrasEmCurso(m.golems).length, 3, "enquanto as obras andam, ficam");
	await m.passar(m.chefe, PARADA);
	for (let i = 0; i < 4; i++) await m.passar(m.chefe);
	assert.ok(m.golems.some((g) => /^white_bed [45]$/.test(oque(g))), `${m.golems.map(oque).join()}: uma para cada um e uma para cada casa em obra`);
	assert.ok(obrasEmCurso(m.golems).length >= 1);
});

test("o que falha não tranca: com as camas dando errado, os outros seguem e quem falhou faz outra coisa", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	const das = m.golems.find((g) => oque(g).startsWith("white_bed"))!;
	das.acabar("não achei sheep");
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.ok(das.atual && !oque(das).startsWith("white_bed"), oque(das));
});

test("casa feita antes de ele limpar em volta: pede a limpeza uma vez só", async () => {
	const m = await comVila(["G1", "G2"], "faz uma vila com 2 casas");
	for (let i = 0; i < 40 && !m.ditos.some((d) => /a vila está pronta/.test(d)); i++) {
		for (const g of m.golems) if (g.atual) g.acabar();
		await m.passar(m.chefe);
	}
	const vila = m.memoria.guardado<any>("vila");
	const relevo = m.memoria.guardado<any>("relevo");
	const casa = vila.lotes.find((l: any) => l.tipo === "casa");
	assert.equal(casa.estado, "pronto");
	assert.equal(casa.volta, true, "as novas já nascem sabendo");
	// Como o chefe antigo a deixou, com um morro do lado.
	delete casa.volta;
	for (const [i, c] of relevo.colunas.entries()) if (relevo.x + (i % relevo.largura) >= casa.area.x + casa.area.largura - 2) c.y = casa.y + 3;
	m.memoria.guardar("vila", vila);
	m.memoria.guardar("relevo", relevo);
	const outro = m.novo();
	for (let i = 0; i < 6; i++) await m.passar(outro);
	const dele = m.golems.find((g) => g.atual?.tipo === "erguer")?.atual;
	assert.ok(dele?.tipo === "erguer" && dele.obra.volta!.length > 8, m.golems.map(oque).join());
	assert.equal(m.ditos.filter((d) => /terra encostada/.test(d)).length, 1, m.ditos.slice(-4).join(" | "));
	m.golems.find((g) => g.atual?.tipo === "erguer")!.acabar();
	for (let i = 0; i < 6; i++) await m.passar(outro);
	assert.equal(m.memoria.guardado<any>("vila").lotes.find((l: any) => l.id === casa.id).estado, "pronto");
	assert.equal(m.ditos.filter((d) => /terra encostada/.test(d)).length, 1);
});

test("à noite quem ia caçar recebe outra coisa, sem contar como falha, e de dia a caça volta", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	for (let vez = 0; vez < 4; vez++) {
		for (const g of m.golems) if (/^(white_bed|comida)/.test(oque(g))) g.acabar(`não consegui: ${E_NOITE}`);
		await m.passar(m.chefe);
		await m.passar(m.chefe);
	}
	assert.ok(m.golems.every((g) => g.atual), m.golems.map(oque).join());
	assert.ok(m.golems.every((g) => !/^(white_bed|comida)/.test(oque(g))), m.golems.map(oque).join());
	await m.passar(m.chefe, 130_000);
	for (let i = 0; i < 4 && !m.golems.some((g) => oque(g).startsWith("white_bed")); i++) {
		for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") m.acabar(g);
		await m.passar(m.chefe);
	}
	assert.ok(m.golems.some((g) => oque(g).startsWith("white_bed")), m.golems.map(oque).join());
});

test("a IA divide um pedido de itens entre os Golems, e põe um lote na frente", async () => {
	const pedidos: PedidoAoChefe[] = [];
	let resposta: OrdemAoChefe[] = [{ tipo: "preparar", itens: [{ item: "coal", quantidade: 30 }] }];
	const cerebro = { mandar: async (p: PedidoAoChefe) => { pedidos.push(p); return resposta; } } as unknown as Cerebro;
	const sem = montar(["G1", "G2"], { cerebro });
	await sem.passar(sem.chefe);
	resposta = [{ tipo: "preparar", itens: [{ item: "white_bed", quantidade: 2 }, { item: "iron_ingot", quantidade: 14 }] }];
	assert.match(await sem.chefe.pedir(ana, "quero camas e ferro pra todo mundo"), /^dividi: G1: 2 camas; G2: 14 /);
	assert.deepEqual(sem.golems.map((g) => g.frases.length), [1, 1], "cada um só recebeu o seu");

	resposta = [{ tipo: "vila", casas: 6 }];
	const m = await comPreparo(["G1", "G2", "G3", "G4"], "queria um lugar bonito pra gente morar", { cerebro });
	resposta = [{ tipo: "preparar", itens: [{ item: "coal", quantidade: 30 }] }];
	assert.match(await m.chefe.pedir(ana, "ta escuro, a gente precisa de carvao"), /um Golem em cada: 30 carv.*baú da praça/);
	m.acabar(m.golems.find((g) => oque(g).startsWith("comida"))!);
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.equal(m.golems.filter((g) => oque(g) === "coal 30").length, 1);
	assert.ok(pedidos.at(-1)!.estoque);
	const torre = m.chefe.vila!.lotes.filter((l) => l.tipo === "casa" && l.estado === "livre").at(-1)!;
	resposta = [{ tipo: "primeiro", lotes: [torre.id] }];
	assert.match(await m.chefe.pedir(ana, "essa ultima casa eu quero antes"), /^primeiro: /);
	for (let i = 0; i < 12 && !m.chefe.entregas.some((e) => e.lote === torre.id); i++) {
		for (const g of m.golems) if (g.atual) m.acabar(g);
		await m.passar(m.chefe);
	}
	const prontas = m.chefe.vila!.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio && l.estado === "pronto").length;
	assert.ok(m.chefe.entregas.some((e) => e.lote === torre.id) && prontas <= 1, `${prontas} casas antes dela`);
});

test("limpar em volta de uma casa pronta não espera a obra dos outros", async () => {
	const m = await comPreparo(["G1", "G2"]);
	const lotes = () => m.memoria.guardado<any>("vila").lotes as any[];
	const daCasa = (g: GolemDeMentira) => (g.atual?.tipo === "erguer" ? g.atual.obra.nome : undefined);
	for (let i = 0; i < 80 && !lotes().some((l) => l.tipo === "casa" && l.estado === "pronto"); i++) {
		for (const g of m.golems) if (g.atual) m.acabar(g);
		await m.passar(m.chefe);
	}
	const vila = m.memoria.guardado<any>("vila"), relevo = m.memoria.guardado<any>("relevo");
	const casa = vila.lotes.find((l: any) => l.tipo === "casa" && l.estado === "pronto");
	delete casa.volta;
	for (const [i, c] of relevo.colunas.entries()) if (relevo.x + (i % relevo.largura) >= casa.area.x + casa.area.largura - 2) c.y = casa.y + 3;
	m.memoria.guardar("vila", vila);
	m.memoria.guardar("relevo", relevo);
	const outro = m.novo();
	let juntos = false;
	for (let i = 0; i < 30 && !juntos; i++) {
		await m.passar(outro);
		const nomes = m.golems.map(daCasa);
		juntos = nomes.includes(casa.nome) && nomes.every(Boolean);
		// Só o que não é obra acaba: as obras seguem em andamento.
		if (!juntos) for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") m.acabar(g);
	}
	assert.ok(juntos, m.golems.map(oque).join());
	m.golems.find((g) => daCasa(g) === casa.nome)!.acabar();
	await m.passar(outro);
	const depois = lotes().find((l) => l.id === casa.id);
	assert.deepEqual([depois.estado, depois.soLimpar], ["pronto", undefined]);
});

test("vila antiga sem armazém: o chefe arruma lugar para um, e com duas casas de pé ele passa na frente das obras em curso", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], "faz uma vila com 6 casas sem lugares uteis");
	const nome = (g: GolemDeMentira) => (g.atual?.tipo === "erguer" ? g.atual.obra.nome : undefined);
	const vila = m.memoria.guardado<any>("vila");
	assert.ok(!vila.lotes.some((l: any) => l.nome === "armazém"));
	const estado = m.memoria.guardado<any>("chefe");
	delete estado.pedido.uteis;
	m.memoria.guardar("chefe", estado);
	for (const l of vila.lotes.filter((x: any) => x.tipo === "casa" && !x.dormitorio && x.estado === "livre").slice(-2)) l.estado = "pronto";
	m.memoria.guardar("vila", vila);
	const antes = vila.lotes.filter((l: any) => l.tipo === "casa").length;
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [] };
	const outro = m.novo();
	await m.passar(outro);
	await m.passar(outro, PARADA);
	for (let i = 0; i < 12 && !m.golems.some((g) => nome(g) === "armazém"); i++) await m.passar(outro);
	assert.ok(m.golems.some((g) => nome(g) === "armazém"), m.golems.map((g) => nome(g) ?? oque(g)).join());
	const lotes = m.memoria.guardado<any>("vila").lotes;
	assert.equal(lotes.filter((l: any) => l.nome === "armazém").length, 1);
	assert.ok(lotes.filter((l: any) => l.tipo === "casa").length - antes <= 1);
	assert.equal(m.ditos.filter((d) => /armazém.*com \d+ baús/.test(d)).length, 1, m.ditos.slice(-4).join(" | "));
});

test("armadura: depois das ferramentas e da comida o ferro é para ela; quem está livre veste o que der, e com ferro de sobra ela vai inteira", async () => {
	const m = await comPreparo(["G1", "G2"]);
	const armadura = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots", "iron_sword", "shield"];
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [...armadura] };
	Object.assign(m.bau, { white_bed: 8, bread: 64, iron_ingot: 3 });
	const outro = m.novo();
	for (const g of m.golems) if (g.atual) g.acabar();
	for (let i = 0; i < 6; i++) {
		await m.passar(outro);
		for (const g of m.golems) if (g.atual?.tipo === "iluminar") g.acabar(); else if (g.atual?.tipo === "equipar" && g.atual.camas.length > 0) { assert.deepEqual(g.atual.itens, [], "só pela espada e pelo escudo ele não vai"); g.tem = { ...g.tem!, cama: g.atual.camas[0]! }; g.acabar(); }
	}
	assert.ok(m.golems.some((g) => oque(g).startsWith("iron_ingot")), `${m.golems.map(oque).join()}: ainda falta para os dois`);
	const vestindo = () => m.golems.find((g) => g.atual?.tipo === "equipar" && g.atual.itens.length > 0)?.atual;
	m.bau.iron_ingot = 20;
	const [livre] = m.golems.filter((g) => oque(g).startsWith("iron_ingot"));
	livre!.acabar();
	for (let i = 0; i < 2; i++) await m.passar(outro);
	const parte = vestindo();
	assert.ok(parte?.tipo === "equipar", m.golems.map(oque).join());
	assert.deepEqual(parte.itens, ["iron_chestplate", "iron_leggings", "iron_helmet"], "20 barras no baú não protegem ninguém");
	assert.equal(livre!.atual, parte, "quem ergue não larga a obra por parte dela");
	for (const g of m.golems) if (g.atual) g.acabar();
	m.bau.iron_ingot = 27;
	for (let i = 0; i < 3; i++) await m.passar(outro);
	const seu = vestindo();
	assert.ok(seu?.tipo === "equipar", m.golems.map(oque).join());
	assert.deepEqual(seu.itens, armadura, "a armadura inteira");
	assert.deepEqual(lerTarefa(structuredClone(seu)), seu, "a porta aceita");
});

test("armadura para os dois: o ferro que o colega já tirou do baú não se desconta de novo, e quem ergue sem nenhuma para e se veste", async () => {
	const vestir = async (lingotes: number, leva: number, dela = 4) => {
		const m = await comPreparo(["G1", "G2"]);
		const armadura = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots"], cama = { x: 1, y: 64, z: 1 };
		const ergue = m.golems.find((g) => oque(g).startsWith("erguer"))!, outro = m.golems.find((g) => g !== ergue)!;
		Object.assign(m.bau, { bread: 64, white_bed: 0 });
		ergue.tem = { camaNaMao: false, semFerro: [], cama };
		outro.tem = { camaNaMao: false, semFerro: [...armadura], cama: { ...cama, x: 3 } };
		outro.acabar();
		m.bau.iron_ingot = 24;
		for (let i = 0; i < 3 && oque(outro) !== "equipar"; i++) await m.passar(m.chefe);
		assert.deepEqual(outro.atual?.tipo === "equipar" && outro.atual.itens, armadura);
		assert.equal(outro.atual?.tipo === "equipar" && outro.atual.camas.length, 4, "a quinta vaga fica entre um baú e a parede");
		ergue.tem = { ...ergue.tem, semFerro: armadura.slice(0, dela) };
		m.bau.iron_ingot = lingotes;
		outro.mais = { leva: { iron_ingot: leva } };
		await m.passar(m.chefe);
		return oque(ergue);
	};
	assert.equal(await vestir(24, 24), "equipar", "o que há no baú é dele");
	assert.match(await vestir(24, 0), /^erguer/, "o colega ainda vai buscar esse");
	assert.match(await vestir(24, 24, 3), /^erguer/, "por parte dela a obra não para");
});

test("camas da equipe: uma ao lado da outra, e quem armou a sua longe a leva para junto sem ninguém buscar lã", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	const { x, y, z } = m.memoria.guardado<any>("vila").centro;
	for (const [i, g] of m.golems.entries()) { g.tem = { camaNaMao: false, semFerro: [], cama: { x: x + 40 + 20 * i, y, z } }; if (g.atual) g.acabar(); }
	Object.assign(m.bau, { bread: 64, iron_ingot: 64 });
	const outro = m.novo();
	const mudou = new Map<number, { x: number; z: number }>();
	for (let i = 0; i < 12; i++) {
		await m.passar(outro);
		for (const [n, g] of m.golems.entries()) if (g.atual?.tipo === "equipar") { mudou.set(n, g.atual.camas[0]!); g.tem = { ...g.tem!, cama: g.atual.camas[0]! }; g.acabar(); }
	}
	assert.equal(mudou.size, 3, [...mudou.keys()].join());
	const [a, b, c] = [...mudou.values()];
	for (const [p, q] of [[a, b], [b, c], [a, c]]) assert.ok(Math.hypot(p!.x - q!.x, p!.z - q!.z) <= 8, JSON.stringify([...mudou.values()]));
});

test("a cama que a casa em obra pede não faz a obra ir e voltar do mesmo Golem", async () => {
	const m = await comPreparo(["G1", "G2"]);
	for (const g of m.golems) if (g.atual) g.acabar();
	await m.passar(m.chefe);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 8 });
	const vila = m.memoria.guardado<any>("vila");
	for (const l of vila.lotes) if (l.nome === "armazém") l.estado = "livre"; else if (l.tipo === "plantacao" || l.tipo === "bosque" || l.tipo === "mina") l.estado = "pronto";
	for (const l of vila.lotes.filter((x: any) => x.tipo === "casa" && !x.dormitorio && x.nome !== "armazém" && x.estado === "livre").slice(-2)) l.estado = "pronto";
	m.memoria.guardar("vila", vila);
	const outro = m.novo();
	for (let i = 0; i < 6; i++) {
		await m.passar(outro, PARADA);
		for (const g of m.golems) { if (g.atual?.tipo === "equipar" && g.atual.camas[0]) g.tem = { camaNaMao: false, semFerro: [], cama: g.atual.camas[0]! }; if (g.atual && g.atual.tipo !== "erguer") g.acabar(); }
	}
	assert.ok(m.golems.every((g) => g.tem?.cama), "os dois já têm a sua");
	assert.ok(m.golems.every((g) => g.atual?.tipo === "erguer"), m.golems.map(oque).join());
	const comCama = (g: GolemDeMentira) => g.atual?.tipo === "erguer" && g.atual.obra.projeto.blocos.some((b) => /_bed\b/.test(b.estado));
	assert.equal(m.golems.filter(comCama).length, 1, `um no armazém, que não pede cama, e o outro numa casa, que pede: ${m.golems.map((g) => (g.atual?.tipo === "erguer" ? g.atual.obra.nome : oque(g))).join()}`);
	// Sem cama no baú, e um chefe que não se lembra de ter recebido uma há pouco.
	for (const k of Object.keys(m.bau)) if (k.endsWith("_bed")) delete m.bau[k];
	const terceiro = m.novo();
	m.golems.find((g) => !comCama(g))!.andar(5);
	const antes = m.golems.map((g) => g.historico.length);
	await m.passar(outro);
	// A lã que alguém trouxe há pouco não conta mais.
	m.relogio.agora += 100_000;
	for (let i = 0; i < 10; i++) await m.passar(terceiro, i === 1 ? PARADA : undefined);
	assert.ok(m.golems.every((g, i) => g.historico.length - antes[i]! <= 2), `${m.golems.map((g, i) => g.historico.length - antes[i]!).join()} tarefas em 10 voltas`);
});

test("baú da equipe no mato: com o dormitório de pé, manda tirar de lá, e os lugares com teto vêm antes dos da praça", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"]);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 12 });
	for (const g of m.golems) { g.cuida = g.arruma = true; if (g.atual) g.acabar(); g.tem = { camaNaMao: true, semFerro: [], pilhas: 3, relento: 2 }; }
	const vila = m.memoria.guardado<any>("vila");
	vila.lotes.find((l: any) => l.dormitorio).estado = "pronto";
	m.memoria.guardar("vila", vila);
	const outro = m.novo(), ordens: Extract<TarefaDeEquipe, { tipo: "arrumar" }>[] = [];
	for (let i = 0; i < 60; i++) {
		await m.passar(outro);
		if (m.golems.some((g) => g.atual?.tipo === "arrumar" && /mato/.test(g.atual.texto))) assert.ok(m.golems.every((g) => g.atual?.tipo !== "equipar"), "quem vai buscar a cama no baú não pode achá-lo fora do lugar");
		for (const g of m.golems) { if (g.atual?.tipo === "equipar" && g.atual.camas[0]) g.tem = { ...g.tem!, cama: g.atual.camas[0], camaNaMao: false }; if (g.atual?.tipo === "arrumar" && /mato/.test(g.atual.texto)) ordens.push(g.atual); if (g.atual && g.atual.tipo !== "erguer") g.acabar(); }
	}
	assert.equal(ordens.length, 1, `uma vez só, e não a cada volta: ${m.golems.map((g) => g.historico.map((t) => t.texto).join("; ")).join("\n")}`);
	const dorme = m.memoria.guardado<any>("vila").lotes.find((l: any) => l.dormitorio), { x, z, largura, fundo } = dorme.area;
	const dentro = ordens[0]!.baus.map((b) => b.x >= x && b.x < x + largura && b.z >= z && b.z < z + fundo);
	assert.ok(dentro.filter(Boolean).length >= 6 && dentro.lastIndexOf(true) < dentro.filter(Boolean).length, JSON.stringify(dentro));
});

test("sem ninguém pedir: clareia a vila antes de acabar as obras, colhe o trigo de tempos em tempos, e conta o que faz", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"]);
	for (const g of m.golems) { g.cuida = true; g.tem = { camaNaMao: false, semFerro: [], pilhas: 35 }; if (g.atual) g.acabar(); }
	await m.passar(m.chefe);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 12 });
	const vila = m.memoria.guardado<any>("vila");
	const campo = vila.lotes.find((l: any) => l.tipo === "plantacao");
	campo.estado = "pronto";
	vila.lotes.find((l: any) => l.tipo === "casa" && l.nome !== "armazém" && !l.dormitorio).estado = "pronto";
	m.memoria.guardar("vila", vila);
	const outro = m.novo();
	const luzes: any[] = [], colheitas: number[] = [];
	for (let i = 0; i < 1400; i++) {
		await m.passar(outro);
		for (const g of m.golems) {
			const t = g.atual;
			if (t?.tipo === "equipar" && t.camas[0]) g.tem = { ...g.tem!, cama: t.camas[0] };
			if (t?.tipo === "iluminar") { assert.deepEqual(lerTarefa(structuredClone(t)), t); if (t.luz.nome !== "ronda de luz") luzes.push(t.luz.area); }
			if (t?.tipo === "cuidar") { assert.deepEqual(lerTarefa(structuredClone(t)), t); assert.equal(t.obra.campo, "plantacao"); colheitas.push(m.relogio.agora); }
			if (t && t.tipo !== "erguer") g.acabar();
			else if (t) g.andar(0);
		}
	}
	assert.equal(outro.fase, "erguendo", "as obras não acabaram");
	assert.ok(luzes.length > 0, "clareou");
	assert.ok(luzes.every((a) => a.largura <= 96 && a.fundo <= 96), JSON.stringify(luzes));
	const xs = luzes.reduce((s, a) => s + a.largura * a.fundo, 0), lados = { x: Math.max(...luzes.map((a) => a.x + a.largura)) - Math.min(...luzes.map((a) => a.x)), z: Math.max(...luzes.map((a) => a.z + a.fundo)) - Math.min(...luzes.map((a) => a.z)) };
	assert.equal(xs, lados.x * lados.z, "os pedaços cobrem a vila toda, sem repetir");
	const minutos = colheitas.map((c, i) => Math.round((c - (colheitas[i - 1] ?? 1_000_000)) / 60_000));
	assert.deepEqual(minutos, [18, 18], "em 47 minutos, com pão guardado para mais de um dia: sem pressa, a contar de quando foi plantado");
	assert.ok(m.ditos.some((d) => /fica com: iluminar a vila.*monstro/.test(d)) && m.ditos.some((d) => /colheu e plantou/.test(d)), m.ditos.slice(0, 12).join(" | "));
	const resumos = m.ditos.filter((d) => d.startsWith("resumo:"));
	assert.equal(new Set(resumos).size, resumos.length, "não repete o que não mudou");
	m.bau.iron_ingot = 51;
	await m.passar(outro, 11 * 60_000);
	assert.match(m.ditos.filter((d) => d.startsWith("resumo:")).at(-1)!, /51 ferros/);
	assert.match(resumos[0]!, /Ainda falta resolver: .*mochila cheia: G1, G2, G3, G4/);
});

test("com as obras prontas, dois clareiam partes diferentes da vila; com obra por fazer, um só", async () => {
	const partes = (gs: readonly GolemDeMentira[]) => gs.flatMap((g) => (g.atual?.tipo === "iluminar" ? [g.atual.luz.chave] : []));
	const m = await comTudo(["G1", "G2", "G3"], () => true);
	for (let i = 0; i < 4; i++) await m.passar(m.outro);
	assert.equal(partes(m.golems).length, 2, m.golems.map(oque).join());
	assert.equal(new Set(partes(m.golems)).size, 2, "cada um na sua parte");
	const n = await comTudo(["G1", "G2", "G3"], (l) => l.nome === "armazém" || l.id % 2 === 0);
	for (let i = 0; i < 4; i++) await n.passar(n.outro);
	assert.equal(partes(n.golems).length, 1, n.golems.map(oque).join());
	assert.ok(n.golems.some((g) => g.atual?.tipo === "erguer"), n.golems.map(oque).join());
});

test("ninguém desce à mina por um ferro só", async () => {
	const m = await comTudo(["G1", "G2"], () => false);
	m.bau.iron_ingot = 0;
	m.golems[0]!.tem!.semFerro = ["iron_shovel"];
	for (let i = 0; i < 4; i++) await m.passar(m.outro);
	const ferro = m.golems.flatMap((g) => (g.atual?.tipo === "juntar" && g.atual.item === "iron_ingot" ? [g.atual.quantidade] : []));
	assert.deepEqual(ferro, [24], m.golems.map(oque).join());
});

test("de noite: quem também está sem armadura não ouve o mesmo pedido, e ninguém larga a obra pelo que só se busca de dia", async () => {
	const m = await comTudo(["G1", "G2", "G3", "G4"], () => false);
	delete m.bau.bread;
	const couraca = ["iron_chestplate"];
	m.bau.iron_ingot = 0;
	for (const g of m.golems) g.tem!.semFerro = couraca;
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	const recusar = () => { for (const g of m.golems) if (g.atual?.tipo === "juntar" && g.atual.item === "comida") g.acabar(`${E_NOITE}: espero clarear`); };
	const pedidos = () => m.golems.flatMap((g) => g.historico).filter((t) => t.tipo === "juntar" && t.item === "comida").length;
	assert.equal(pedidos(), 1);
	for (const g of m.golems) if (g.atual?.tipo === "juntar" && g.atual.item !== "comida") g.andar();
	recusar();
	for (let i = 0; i < 20; i++) { await m.passar(m.outro); recusar(); }
	assert.equal(pedidos(), 1, "em 40 segundos ninguém mais é mandado");
	// Todos ocupados, dois deles em obras a mais: a noite inteira sem tirar ninguém de lá pela comida.
	Object.assign(m.bau, { iron_ingot: 64 });
	for (const g of m.golems) g.tem!.semFerro = [];
	for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar();
	for (let i = 0; i < 6 && !m.golems.every((g) => g.atual?.tipo === "erguer"); i++) { await m.passar(m.outro); recusar(); for (const g of m.golems) if (g.atual && g.atual.tipo !== "erguer") g.acabar(); }
	const antes = pedidos();
	for (let i = 0; i < 100; i++) { await m.passar(m.outro); for (const g of m.golems) if (g.atual?.tipo === "erguer") g.andar(0); recusar(); }
	assert.ok(pedidos() - antes <= 2, `${pedidos() - antes} pedidos em 3 minutos de noite`);
});

test("vila pronta: a equipe continua com comida e ferramentas", async () => {
	const m = await comTudo(["G1", "G2"], () => true);
	for (let i = 0; i < 12 && m.outro.fase !== "pronta"; i++) { await m.passar(m.outro); for (const g of m.golems) if (g.atual) g.acabar(); }
	assert.equal(m.outro.fase, "pronta");
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	assert.ok(m.golems.every((g) => !g.atual), "com tudo em dia, ninguém inventa serviço");
	delete m.bau.bread;
	m.golems[1]!.tem!.semFerro = ["iron_pickaxe"];
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	assert.deepEqual(m.golems.map(oque).sort(), ["comida 16", "equipar"]);
});

test("vila pronta e reserva no mínimo: quem está à toa busca o que há menos; com fartura de tudo, descansa", async () => {
	const com = async (vezes: number) => {
		const m = await comTudo(["G1", "G2"], () => true);
		for (let i = 0; i < 12 && m.outro.fase !== "pronta"; i++) { await m.passar(m.outro); for (const g of m.golems) if (g.atual) g.acabar(); }
		const { madeira } = m.memoria.guardado<any>("vila");
		Object.assign(m.bau, { bread: 400, cooked_beef: 200, coal: 32 * vezes, iron_ingot: 40 * vezes, cobblestone: 100 * vezes, [`${madeira}_log`]: 100 * vezes });
		// O que acabou de chegar aos baús não se pede de novo tão cedo.
		await m.passar(m.outro);
		await m.passar(m.outro, 30 * 60_000);
		for (let i = 0; i < 2; i++) await m.passar(m.outro);
		return m.golems.map(oque).filter((x) => /coal|iron_ingot|cobblestone|_log/.test(x));
	};
	assert.ok((await com(1)).some((x) => x.startsWith("coal")), "o carvão é o que há menos");
	assert.deepEqual(await com(5), []);
});

test("a obra que já começou também recebe madeira e pedra de quem está sem obra", async () => {
	const m = await comTudo(["G1", "G2"], (l) => l.nome !== "armazém");
	Object.assign(m.bau, { birch_log: 0, oak_log: 0, cobblestone: 0 });
	m.memoria.guardar("chefe", { ...m.memoria.guardado<any>("chefe"), escura: false });
	const outro = m.novo();
	for (let i = 0; i < 2; i++) await m.passar(outro);
	const ergue = m.golems.find((g) => g.atual?.tipo === "erguer")!;
	assert.ok(ergue, m.golems.map(oque).join());
	ergue.andar(2);
	for (const g of m.golems) if (g !== ergue && g.atual) g.acabar();
	for (let i = 0; i < 3; i++) await m.passar(outro);
	const ajuda = m.golems.find((g) => g !== ergue)!;
	assert.match(oque(ajuda), /_log|cobblestone/);
});

test("vila grande em chão liso sai inteira, no primeiro terreno olhado", async () => {
	for (const casas of [16, 20]) {
		const m = await comVila(["G1", "G2"], `faz uma vila com ${casas} casas`);
		assert.equal(m.golems.flatMap((g) => g.historico).filter((t) => t.tipo === "olhar" && t.texto.includes("da vila")).length, 1);
		assert.ok(m.chefe.vila!.lotes.filter((l) => l.tipo === "casa").length >= casas);
		assert.doesNotThrow(() => lerTarefa(structuredClone(m.golems.flatMap((g) => g.historico).find((t) => t.tipo === "olhar")!)));
	}
});

test("a mina pronta fica para quem não tem mais nada a fazer, um de cada vez e com folga entre os turnos", async () => {
	const m = await comTudo(["G1", "G2"], () => true);
	const vila = m.memoria.guardado<any>("vila");
	if (!vila.lotes.some((l: any) => l.tipo === "mina")) vila.lotes.find((l: any) => l.tipo === "casa" && l.nome !== "armazém").tipo = "mina";
	m.memoria.guardar("vila", vila);
	for (const g of m.golems) g.cuida = true;
	const outro = m.novo();
	m.relogio.agora += 60 * 60_000;
	const naMina = () => m.golems.filter((g) => g.atual?.tipo === "cuidar" && g.atual.obra.campo === "mina");
	for (let i = 0; i < 40 && naMina().length === 0; i++) {
		await m.passar(outro);
		for (const g of m.golems) if (g.atual && !naMina().includes(g)) g.acabar();
	}
	const luz = m.golems.flatMap((g) => g.historico).some((t) => t.tipo === "iluminar");
	assert.ok(luz, "a luz veio antes");
	for (let i = 0; i < 12; i++) {
		await m.passar(outro);
		assert.equal(naMina().length, 1, m.golems.map(oque).join());
		for (const g of m.golems) if (g.atual && !naMina().includes(g)) g.acabar();
	}
	assert.equal(outro.fase, "pronta", "quem está na mina não segura a entrega da vila");
	naMina()[0]!.acabar();
	for (let i = 0; i < 5; i++) { await m.passar(outro); for (const g of m.golems) if (g.atual && !naMina().includes(g)) g.acabar(); }
	assert.equal(naMina().length, 0, "acabou de sair de lá");
	assert.ok(m.ditos.some((d) => d.includes("fez um turno na mina")), m.ditos.slice(-6).join(" | "));
	await m.passar(outro, 21 * 60_000);
	// Antes, a plantação e o bosque.
	for (let i = 0; i < 4 && naMina().length === 0; i++) { for (const g of m.golems) if (g.atual) g.acabar(); await m.passar(outro); }
	assert.equal(naMina().length, 1, "de novo, passado o tempo");
	const bosque = vila.lotes.find((l: any) => l.tipo === "bosque")?.id;
	assert.ok(m.golems.some((g) => g.historico.some((t) => t.tipo === "cuidar" && t.obra.campo === "bosque")), `o bosque ${bosque} também se corta e se replanta`);
});

test("rua cheia: o chefe manda olhar a ponta e põe lá o que não coube; se ninguém chega, avisa e não insiste para sempre", async () => {
	const encher = async () => {
		const m = await comTudo(["G1", "G2"], () => true);
		let r = "";
		for (let i = 0; i < 30 && !r.includes("A rua encheu"); i++) r = await m.outro.pedir(ana, "acrescenta uma casa pequena");
		assert.match(r, /A rua encheu/);
		return m;
	};
	const olhando = (m: Awaited<ReturnType<typeof comTudo>>) => m.golems.filter((g) => g.atual?.tipo === "olhar");
	const casas = (m: Awaited<ReturnType<typeof comTudo>>) => m.memoria.guardado<any>("vila").lotes.filter((l: any) => l.tipo === "casa").length;
	const m = await encher();
	const antes = casas(m);
	for (let i = 0; i < 6 && olhando(m).length === 0; i++) { for (const g of m.golems) if (g.atual) g.acabar(); await m.passar(m.outro); }
	assert.equal(olhando(m).length, 1, m.golems.map(oque).join());
	assert.deepEqual(lerTarefa(structuredClone(olhando(m)[0]!.atual!)), olhando(m)[0]!.atual);
	olhando(m)[0]!.acabar();
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	assert.equal(casas(m), antes + 1);
	assert.ok(m.ditos.some((d) => d.includes("a rua cresceu")), m.ditos.slice(-4).join(" | "));
	assert.equal(olhando(m).length, 0);
	const n = await encher();
	let idas = 0;
	for (let i = 0; i < 400; i++) { await n.passar(n.outro, 60_000); for (const g of n.golems) if (g.atual?.tipo === "olhar") { idas++; g.acabar("não achei caminho"); } else if (g.atual) g.acabar(); }
	assert.ok(idas >= 3 && idas <= 6, `${idas} idas`);
	assert.ok(n.ditos.some((d) => d.includes("não achei terreno")), n.ditos.slice(-4).join(" | "));
});

test("vila de antes, sem mina nem bosque: o chefe percebe sozinho e põe no plano, uma vez só", async () => {
	const m = await comTudo(["G1", "G2"], () => true);
	const vila = m.memoria.guardado<any>("vila"), { uteisVistos: _, ...estado } = m.memoria.guardado<any>("chefe");
	vila.lotes = vila.lotes.filter((l: any) => l.tipo !== "mina" && l.tipo !== "bosque");
	m.memoria.guardar("vila", vila);
	m.memoria.guardar("chefe", estado);
	const outro = m.novo();
	for (let i = 0; i < 6; i++) await m.passar(outro);
	const tipos = () => m.memoria.guardado<any>("vila").lotes.map((l: any) => l.tipo);
	for (const t of ["mina", "bosque"]) assert.equal(tipos().filter((x: string) => x === t).length, 1, t);
	assert.equal(outro.fase, "erguendo");
	assert.equal(m.ditos.filter((d) => d.includes("faltava na vila")).length, 1);
});

test("ninguém larga a obra por uma ferramenta; por armadura, só a que parou", async () => {
	const m = await comTudo(["G1", "G2"], () => false);
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	const g = m.golems.find((x) => x.atual?.tipo === "erguer")!;
	g.tem!.semFerro = ["iron_shovel", "iron_pickaxe"];
	await m.passar(m.outro, PARADA);
	assert.equal(g.atual?.tipo, "erguer", "a de pedra serve");
	g.andar();
	g.tem!.semFerro = ["iron_chestplate"];
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	assert.equal(g.atual?.tipo, "erguer", "a obra anda");
	await m.passar(m.outro, PARADA);
	assert.equal(g.atual?.tipo, "equipar");
});

test("enquanto um procura o terreno, os outros já juntam cama, pedra e comida; saiu o plano, levam ao baú e um ergue o dormitório", async () => {
	const m = montar(["A", "B", "C", "D"]);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe"] };
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 6 casas");
	await m.passar(m.chefe);
	const itens = () => m.golems.map((g) => (g.atual?.tipo === "juntar" ? g.atual.item : g.atual?.tipo));
	assert.deepEqual(itens(), ["olhar", "white_bed", "white_bed", "comida"]);
	assert.deepEqual((m.golems[1]!.atual as Extract<TarefaDeEquipe, { tipo: "juntar" }>).baus, [], "ainda não há onde deixar");
	assert.doesNotThrow(() => lerTarefa(structuredClone(m.golems[1]!.atual!)));
	const rumo = (m.golems[2]!.atual as Extract<TarefaDeEquipe, { tipo: "juntar" }>).rumo!, eu = m.golems[2]!.onde;
	assert.ok(rumo.x < eu.x - 90 && !("rumo" in m.golems[1]!.atual!), "o segundo começa pelo lado contrário");
	assert.deepEqual(lerTarefa(structuredClone(m.golems[2]!.atual!)), m.golems[2]!.atual, "a porta aceita o rumo");
	// Quem buscava toras acabou antes do plano: elas esperam na mochila dele, e ninguém vai buscar outras.
	m.golems[3]!.acabar();
	await m.passar(m.chefe);
	assert.deepEqual(itens(), ["olhar", "white_bed", "white_bed", "log"]);
	m.golems[3]!.acabar();
	m.golems[3]!.mais = { leva: { spruce_log: 30 } };
	await m.passar(m.chefe);
	assert.deepEqual(itens().map((i) => i ?? "nada"), ["olhar", "white_bed", "white_bed", "cobblestone"]);
	m.golems[0]!.acabar();
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.equal(m.chefe.fase, "erguendo");
	const cama = m.golems[1]!.atual as Extract<TarefaDeEquipe, { tipo: "juntar" }>, toras = m.golems[3]!.atual as typeof cama;
	assert.deepEqual([cama.item, cama.quantidade, toras.item], ["white_bed", 4, "spruce_log"]);
	assert.equal(m.chefe.vila!.madeira, "spruce", "a vila é da árvore que já está cortada, e não da que quem olhou o terreno viu");
	assert.ok(cama.baus.length > 0 && toras.baus.length > 0, "agora há baú");
	assert.equal(m.golems.filter((g) => g.atual?.tipo === "erguer").length, 1);
	assert.ok(m.golems.every((g) => g.atual), "ninguém parado");
});

test("saiu o plano com dois longe, atrás de lã: os dois continuam onde há ovelha, e ninguém os traz de volta para outro serviço", async () => {
	const m = montar(["A", "B", "C", "D"]);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe"] };
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 6 casas");
	await m.passar(m.chefe);
	for (const i of [1, 2]) Object.assign(m.golems[i]!.onde, { x: m.golems[0]!.onde.x + (i === 1 ? 400 : -400) });
	m.golems[0]!.acabar();
	for (let i = 0; i < 3; i++) await m.passar(m.chefe);
	assert.equal(m.chefe.fase, "erguendo");
	assert.deepEqual([1, 2].map((i) => { const t = m.golems[i]!.atual; return t?.tipo === "juntar" ? t.item : t?.tipo; }), ["white_bed", "white_bed"], m.golems.map(oque).join());
});

test("a vila mudou de lugar: a madeira é a de perto da praça nova, e não a que já cortavam no lugar velho", async () => {
	const m = montar(["A", "B", "C", "D"]);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe"] };
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 6 casas");
	await m.passar(m.chefe);
	m.golems[2]!.mais = { leva: { spruce_log: 19 } };
	const t = [...m.golems[0]!.tarefas.values()].find((x) => x.entrega.estado === "fazendo")!;
	m.golems[0]!.acabar();
	for (const c of t.entrega.relevo!.colunas) c.ruim = true;
	t.entrega.planos = [{ x: 90, y: 70, z: 5 }];
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	m.golems.find((g) => g.atual?.tipo === "olhar")!.acabar();
	await m.passar(m.chefe);
	assert.equal(m.chefe.fase, "erguendo");
	assert.equal(m.chefe.vila!.madeira, "birch");
});

test("no alto da montanha olha antes a planície que conhece; se lá não couber, fica no alto mesmo", async () => {
	for (const cabeEmbaixo of [true, false]) {
		const m = montar(["A", "B"]);
		await m.passar(m.chefe);
		await m.chefe.pedir(ana, "faz uma vila com 4 casas");
		await m.passar(m.chefe);
		const olha = () => m.golems.find((g) => g.atual?.tipo === "olhar")!, entrega = (g: GolemDeMentira) => [...g.tarefas.values()].find((x) => x.entrega.estado === "fazendo" && x.tarefa.tipo === "olhar")!.entrega;
		let g = olha();
		const e = entrega(g);
		g.acabar();
		for (const c of e.relevo!.colunas) c.y += 60;
		e.planos = [{ x: 90, y: 118, z: 5 }, { x: 10, y: 68, z: 120 }];
		await m.passar(m.chefe);
		await m.passar(m.chefe);
		g = olha();
		assert.deepEqual((g.atual as Extract<TarefaDeEquipe, { tipo: "olhar" }>).centro, { x: 10, y: 68, z: 120 });
		const outra = entrega(g);
		g.acabar();
		if (!cabeEmbaixo) for (const c of outra.relevo!.colunas) c.ruim = true;
		outra.planos = [];
		for (let i = 0; i < 40 && m.chefe.fase !== "erguendo"; i++) {
			await m.passar(m.chefe);
			const h = m.golems.find((x) => x.atual?.tipo === "olhar");
			if (!h || h === undefined) continue;
			const de = entrega(h);
			h.acabar();
			for (const c of de.relevo!.colunas) c.ruim = true;
		}
		assert.equal(m.chefe.fase, "erguendo");
		assert.equal(m.chefe.vila!.centro.y > 100, !cabeEmbaixo, `${m.chefe.vila!.centro.y}`);
	}
});

test("terreno demorado: depois da madeira e da pedra vêm carvão e ferro, e quem morreu a caminho de um lugar vai olhar outro", async () => {
	const m = montar(["A", "B", "C", "D"]);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe"] };
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 6 casas");
	await m.passar(m.chefe);
	const itens: (string | undefined)[] = [];
	for (let i = 0; i < 5; i++) {
		const a = m.golems[3]!.atual;
		itens.push(a?.tipo === "juntar" ? a.item : a?.tipo);
		m.golems[3]!.acabar();
		await m.passar(m.chefe);
	}
	assert.deepEqual(itens, ["comida", "log", "cobblestone", "coal", "iron_ingot"]);
	const batedor = m.golems[0]!, onde = () => (batedor.atual as Extract<TarefaDeEquipe, { tipo: "olhar" }>).centro;
	const t = [...batedor.tarefas.values()].find((x) => x.entrega.estado === "fazendo")!;
	batedor.acabar();
	for (const c of t.entrega.relevo!.colunas) c.ruim = true;
	t.entrega.planos = [{ x: 90, y: 70, z: 5 }];
	const olha = async () => { for (let i = 0; i < 4; i++) await m.passar(m.chefe); return m.golems.find((g) => g.atual?.tipo === "olhar")!; };
	assert.equal(await olha(), batedor);
	assert.deepEqual(onde(), { x: 90, y: 70, z: 5 });
	batedor.mais = { mortes: [{ quando: m.relogio.agora, como: "perto de polar_bear" }] };
	const novo = (await olha()).atual as Extract<TarefaDeEquipe, { tipo: "olhar" }>;
	assert.notDeepEqual(novo.centro, { x: 90, y: 70, z: 5 });
	const fica = structuredClone(novo.centro);
	assert.deepEqual(((await olha()).atual as typeof novo).centro, fica, "a morte antiga não o tira do lugar novo");
});

test("só falta quem olhe o terreno, e todos já juntam: um larga para olhar", async () => {
	const m = montar(["A", "B"]);
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe"] };
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, "faz uma vila com 6 casas");
	await m.passar(m.chefe);
	assert.deepEqual(m.golems.map((g) => g.atual?.tipo), ["olhar", "juntar"]);
	m.golems[0]!.ligado = false;
	for (let i = 0; i < 40 && m.golems[1]!.atual?.tipo !== "olhar"; i++) await m.passar(m.chefe, 10_000);
	assert.equal(m.golems[1]!.atual?.tipo, "olhar");
});

test("sem nada de comer nos baús, a comida vem antes do ferro das ferramentas; com alguma, depois", () => {
	const r = { nome: "G1", livre: true, tarefas: [], sabe: [], tem: { camaNaMao: true, semFerro: ["iron_pickaxe"] } } as any, onde = { junto: () => true, perto: () => true };
	assert.deepEqual(oQuePreparar([r], {}, {}, onde).map((f) => f.item).slice(0, 2), ["comida", "iron_ingot"]);
	assert.deepEqual(oQuePreparar([r], { bread: 1 }, {}, onde).map((f) => f.item).slice(0, 2), ["iron_ingot", "comida"]);
});
