import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, SemIA } from "@golem/cerebro";
import { colunaEm, MARGEM_DA_OBRA, type Relevo, seAtrapalham } from "@golem/construcao";
import { Memoria } from "@golem/memoria";
import { MARGEM } from "../../../packages/habilidades/src/canteiro.ts";
import { type EntregaDoGolem, lerTarefa, type RetratoDaEquipe, type TarefaDeEquipe } from "../../golem/src/equipe.ts";
import { Chefe, type OpcoesDoChefe } from "../src/chefe.ts";
import type { Contato } from "../src/contato.ts";

const ana = { nome: "Ana", uuid: "a" };
const CAIU = 60_000;

/** Um Golem que só diz o que o teste mandar. */
class GolemDeMentira implements Contato {
	readonly id: string;
	ligado = true;
	pausado = false;
	/** Diz que recebeu, mas não guarda. */
	surdo = false;
	onde = { x: 0, y: 64, z: 0, dimensao: "overworld" };
	readonly tarefas = new Map<string, { tarefa: TarefaDeEquipe; entrega: EntregaDoGolem }>();
	readonly historico: TarefaDeEquipe[] = [];
	readonly frases: string[] = [];
	estoque: Record<string, number> = {};

	constructor(nome: string) { this.id = nome; }
	get #ativa() { return [...this.tarefas.values()].filter((t) => t.entrega.estado === "fazendo"); }
	/** A tarefa em mãos. */
	get atual(): TarefaDeEquipe | undefined { return this.#ativa[0]?.tarefa; }
	#ver(): void { if (!this.ligado) throw new Error("fora do ar"); }

	async retrato(): Promise<RetratoDaEquipe> {
		this.#ver();
		return structuredClone({
			nome: this.id, sabe: ["erguer", "juntar", "olhar", "iluminar"], livre: this.#ativa.length === 0 && !this.pausado, pausado: this.pausado, atividade: "à toa", onde: this.onde,
			entregas: [...this.tarefas.values()].map((t) => t.entrega), estoque: this.estoque,
		});
	}
	async entregar(t: TarefaDeEquipe): Promise<void> {
		this.#ver();
		this.historico.push(t);
		if (!this.surdo) this.tarefas.set(t.chave, { tarefa: t, entrega: { chave: t.chave, estado: "fazendo", passos: 0, ...(t.tipo === "erguer" ? { obra: { certos: 0, total: 10, limpo: t.obra.limpo ?? false } } : {}) } });
	}
	async soltar(chave: string): Promise<void> {
		this.#ver();
		this.tarefas.delete(chave);
	}
	async pedir(_: unknown, frase: string): Promise<string> {
		this.#ver();
		this.frases.push(frase);
		return "indo.";
	}

	andar(certos = 1): void {
		const e = this.#ativa[0]!.entrega;
		e.passos++;
		if (e.obra) e.obra = { ...e.obra, certos: e.obra.certos + certos, limpo: true, comecou: 123 };
	}
	acabar(motivo?: string): void {
		const { tarefa, entrega } = this.#ativa[0]!;
		entrega.passos++;
		entrega.estado = motivo === undefined ? "pronto" : "falhou";
		if (motivo !== undefined) entrega.motivo = motivo;
		if (tarefa.tipo === "olhar") Object.assign(entrega, { relevo: plano(tarefa.centro, tarefa.raio), madeira: "birch" });
	}
}
function plano(c: { x: number; z: number }, raio: number): Relevo {
	const lado = raio * 2 + 1;
	return { x: c.x - raio, z: c.z - raio, largura: lado, fundo: lado, colunas: Array.from({ length: lado * lado }, () => ({ y: 63, ruim: false, arvore: 0 })) };
}

function montar(nomes: string[], extras: Partial<OpcoesDoChefe> = {}) {
	const golems = nomes.map((n) => new GolemDeMentira(n));
	const relogio = { agora: 1_000_000 };
	const memoria = extras.memoria ?? new Memoria(":memory:");
	const ditos: string[] = [];
	const novo = () => {
		const c = new Chefe({ contatos: golems, donos: [ana], memoria, agora: () => relogio.agora, prazos: { caiu: CAIU }, ...extras });
		c.avisos((a) => void ditos.push(a.texto));
		return c;
	};
	const chefe = novo();
	const passar = async (c: Chefe, ms = 2000) => { relogio.agora += ms; await c.passo(); };
	return { golems, chefe, novo, passar, relogio, memoria, ditos };
}
/** Pede a vila e leva até o plano pronto. */
async function comVila(nomes: string[], frase = "faz uma vila com 6 casas", extras: Partial<OpcoesDoChefe> = {}) {
	const m = montar(nomes, extras);
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, frase);
	await m.passar(m.chefe);
	const quem = m.golems.find((g) => g.atual?.tipo === "olhar")!;
	assert.ok(quem, "alguém olha o terreno");
	assert.equal(m.golems.filter((g) => g.atual).length, 1);
	quem.acabar();
	await m.passar(m.chefe);
	assert.equal(m.chefe.fase, "erguendo");
	await m.passar(m.chefe);
	return m;
}
const obrasEmCurso = (gs: readonly GolemDeMentira[]) => gs.flatMap((g) => (g.atual?.tipo === "erguer" ? [g.atual.obra.chave] : []));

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

test("o plano muda no meio, e o que está em obra ou pronto continua igual", async () => {
	const { golems: [g], chefe, passar } = await comVila(["G1"]);
	g!.acabar();
	await passar(chefe);
	await passar(chefe);
	const pronta = chefe.vila!.lotes.find((l) => l.estado === "pronto")!;
	const emObra = chefe.vila!.lotes.find((l) => l.estado === "fazendo")!;
	const antes = structuredClone([pronta, emObra]);
	assert.match(await chefe.pedir(ana, `troca a casa ${pronta.id} por uma torre`), /já está pronta/);
	assert.match(await chefe.pedir(ana, `tira a casa ${emObra.id}`), /sendo erguida/);
	const livre = chefe.vila!.lotes.filter((l) => l.tipo === "casa" && l.estado === "livre");
	assert.match(await chefe.pedir(ana, `troca a casa ${livre[0]!.id} por uma torre`), /trocado.*torre/);
	assert.match(await chefe.pedir(ana, `tira a casa ${livre[1]!.id}`), /tirei/);
	assert.match(await chefe.pedir(ana, "mais uma cabana"), /acrescentei/);
	assert.match(await chefe.pedir(ana, "muda o estilo para pedra"), /mudei as 4 casas/);
	assert.deepEqual([pronta.id, emObra.id].map((id) => chefe.vila!.lotes.find((l) => l.id === id)), antes);
	assert.match(await chefe.pedir(ana, "plano"), new RegExp(`${pronta.id}\\. .*pronto`));
	assert.match(await chefe.pedir(ana, "status"), /1 de \d+ obras prontas. G1: casa/);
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
		entender: async ({ frase }: { frase: string }) => {
			chamadas++;
			if (/teto/.test(frase)) throw new SemIA("teto");
			return /descansa/.test(frase) ? [{ tipo: "para" }] : [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido: { estilo: "torre" } } }];
		},
	} as unknown as Cerebro;
	const { chefe } = await comVila(["G1"], "faz uma vila com 2 casas", { cerebro });
	await chefe.pedir(ana, "status");
	assert.equal(chamadas, 0);
	assert.match(await chefe.pedir(ana, "queria também algo bem alto pra ver o mar"), /acrescentei.*torre/);
	assert.match(await chefe.pedir(ana, "bateu no teto"), /não entendi.*teto/);
	assert.match(await chefe.pedir(ana, "descansa um pouco"), /parei/);
	const r = await chefe.retrato();
	assert.equal(r.pausado, true);
	assert.ok(r.obras.length > 4 && chefe.previa(r.obras[1]!.id, "nordeste")!.length > 1000);
});

test("parar e fazer uma vila na mesma frase: começa a vila", async () => {
	const { chefe, golems, passar } = await comVila(["G1"]);
	await chefe.pedir(ana, "cancela a vila");
	const r = await chefe.pedir(ana, "pare todos eles, vamos fazer uma vila");
	assert.match(r, /^parei o que estavam fazendo\. vou fazer uma vila com 6 casas/);
	assert.equal((await chefe.retrato()).pausado, false);
	await passar(chefe);
	assert.equal(golems[0]!.atual?.tipo, "olhar");
});
