import assert from "node:assert/strict";
import { test } from "node:test";
import { type Cerebro, type OrdemAoChefe, type PedidoAoChefe, SemIA } from "@golem/cerebro";
import { colunaEm, lugaresDasCamas, MARGEM_DA_OBRA, type Relevo, seAtrapalham } from "@golem/construcao";
import { E_NOITE } from "@golem/habilidades";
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
	/** Um pedido que um dono fez direto a ele. */
	proprio: string | undefined;
	/** Diz que recebeu, mas não guarda. */
	surdo = false;
	onde = { x: 0, y: 64, z: 0, dimensao: "overworld" };
	readonly tarefas = new Map<string, { tarefa: TarefaDeEquipe; entrega: EntregaDoGolem }>();
	readonly historico: TarefaDeEquipe[] = [];
	readonly frases: string[] = [];
	estoque: Record<string, number> = {};
	/** Só quem é da versão nova se equipa. */
	tem: RetratoDaEquipe["tem"];
	cuida = false;

	constructor(nome: string) { this.id = nome; }
	get #ativa() { return [...this.tarefas.values()].filter((t) => t.entrega.estado === "fazendo"); }
	/** A tarefa em mãos. */
	get atual(): TarefaDeEquipe | undefined { return this.#ativa[0]?.tarefa; }
	#ver(): void { if (!this.ligado) throw new Error("fora do ar"); }

	async retrato(): Promise<RetratoDaEquipe> {
		this.#ver();
		return structuredClone({
			nome: this.id, sabe: ["erguer", "juntar", "olhar", "iluminar", ...(this.tem ? ["equipar"] : []), ...(this.cuida ? ["cuidar"] : [])], ...(this.tem ? { tem: this.tem } : {}), livre: this.#ativa.length === 0 && !this.pausado && !this.proprio, pausado: this.pausado, atividade: this.proprio ?? "à toa", onde: this.onde,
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
		if (frase === "para" || frase === "continua") this.pausado = frase === "para";
		if (frase === "cancela tudo") this.proprio = undefined;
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
		return m.chefe.vila!.lotes.filter((l) => l.tipo === "casa").map((l) => l.pedido);
	};
	const escolhida = await vila(async () => [{ tipo: "vila", casas: 4, construcoes: [obra("estalagem", 1), obra("lenhador", 2), { pedido: { estilo: "torre" }, vezes: 1 }] }]);
	assert.deepEqual(escolhida.slice(0, 4).map((p) => p?.modelo ?? p?.estilo), ["estalagem", "lenhador", "lenhador", "torre"]);
	const semIA = await vila(() => Promise.reject(new SemIA("fora-do-ar")));
	assert.deepEqual(semIA.slice(0, 4).map((p) => p?.estilo), ["campo", "cabana", "pedra", "campo"]);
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

/** Equipe nova, sem cama nem ferro. O baú é um só, e o que cada um acaba muda o mundo como mudaria no jogo. */
async function comPreparo(nomes: string[], frase = "faz uma vila com 6 casas", extras: Partial<OpcoesDoChefe> = {}) {
	const m = montar(nomes, extras);
	const bau: Record<string, number> = {};
	for (const g of m.golems) {
		g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe", "iron_axe", "iron_shovel"] };
		g.estoque = bau;
	}
	const acabar = (g: GolemDeMentira) => {
		const t = g.atual!;
		if (t.tipo === "juntar") { const i = t.item === "comida" ? "bread" : t.item; bau[i] = (bau[i] ?? 0) + t.quantidade; }
		if (t.tipo === "equipar") {
			bau.iron_ingot = (bau.iron_ingot ?? 0) - (t.itens.length === 3 ? 7 : 0);
			if (t.camas.length > 0) bau.white_bed!--;
			g.tem = { camaNaMao: false, semFerro: g.tem!.semFerro.filter((f) => !t.itens.includes(f)), ...(t.camas[0] ? { cama: t.camas[0] } : g.tem!.cama ? { cama: g.tem!.cama } : {}) };
		}
		g.acabar();
	};
	await m.passar(m.chefe);
	await m.chefe.pedir(ana, frase);
	await m.passar(m.chefe);
	m.golems.find((g) => g.atual?.tipo === "olhar")!.acabar();
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	return { ...m, bau, acabar };
}
const oque = (g: GolemDeMentira) => { const t = g.atual; return !t ? "nada" : t.tipo === "juntar" ? `${t.item} ${t.quantidade}` : t.tipo === "erguer" ? `erguer ${t.obra.campo ?? "casa"}` : t.tipo; };

test("antes de se espalhar pelas obras, um busca as camas de todos, outro o ferro, outro a comida, e um começa pelo armazém", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"]);
	assert.deepEqual(m.golems.map(oque).sort(), ["comida 32", "erguer casa", "iron_ingot 28", "white_bed 4"]);
	const das = m.golems.find((g) => oque(g).startsWith("white_bed"))!;
	const planta = m.golems.find((g) => oque(g).startsWith("erguer"))!;
	assert.equal(planta.atual?.tipo === "erguer" && planta.atual.obra.nome, "armazém");
	assert.deepEqual(lerTarefa(structuredClone(das.atual)), das.atual, "a porta aceita");
	m.acabar(das);
	await m.passar(m.chefe);
	await m.passar(m.chefe);
	assert.equal(oque(das), "equipar", "quem trouxe já arma a sua");
	assert.equal(oque(planta), "equipar", "quem ergue larga por um instante para ter onde renascer");
	assert.deepEqual(lerTarefa(structuredClone(das.atual)), das.atual);
	const [a, b] = [das, planta].map((g) => (g.atual?.tipo === "equipar" ? g.atual.camas[0]! : undefined));
	assert.notDeepEqual(a, b, "cada um no seu lugar");
	m.acabar(planta);
	await m.passar(m.chefe);
	assert.equal(planta.atual?.tipo === "erguer" && planta.atual.obra.nome, "armazém", "e volta para a mesma obra");
});

test("a obra espera por quem foi se equipar: o material dela está com ele", async () => {
	const m = await comPreparo(["G1", "G2", "G3"]);
	const planta = m.golems.find((g) => oque(g).startsWith("erguer"))!, das = m.golems.find((g) => oque(g).startsWith("white_bed"))!;
	const armazem = (g: GolemDeMentira) => g.atual?.tipo === "erguer" && g.atual.obra.nome === "armazém";
	m.acabar(das);
	for (let i = 0; i < 2; i++) await m.passar(m.chefe);
	assert.equal(oque(planta), "equipar");
	for (let i = 0; i < 6; i++) {
		for (const g of m.golems) if (g !== planta && g.atual) m.acabar(g);
		await m.passar(m.chefe);
		assert.ok(!m.golems.some((g) => g !== planta && armazem(g)), "ninguém começa do zero o que ele já juntou");
	}
	m.acabar(planta);
	await m.passar(m.chefe);
	if (oque(planta) === "equipar") { m.acabar(planta); await m.passar(m.chefe); }
	assert.ok(armazem(planta), oque(planta));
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
	assert.equal(feitos.filter((t) => t.tipo === "juntar" && t.item === "white_bed").length, 1, "as camas são serviço de um só");
	assert.equal(feitos.filter((t) => t.tipo === "equipar" && t.camas.length > 0).length, 4, "cada um armou a sua");
	assert.ok(m.golems.every((g) => g.tem!.semFerro.length === 0 && g.tem!.cama));
});

test("sozinho ou em dupla o chefe também prepara, sem parar as obras para sempre", async () => {
	for (const nomes of [["G1"], ["G1", "G2"]]) {
		const m = await comPreparo(nomes);
		assert.equal(oque(m.golems[0]!), `white_bed ${nomes.length}`);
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
	assert.ok(m.golems.some((g) => oque(g) === "white_bed 5"), `${m.golems.map(oque).join()}: uma para cada um e uma para cada casa em obra`);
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
	const prontas = m.chefe.vila!.lotes.filter((l) => l.tipo === "casa" && l.estado === "pronto").length;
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

test("vila antiga sem armazém: o chefe arruma lugar para um, e ele passa na frente das obras em curso", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"], "faz uma vila com 6 casas sem lugares uteis");
	const nome = (g: GolemDeMentira) => (g.atual?.tipo === "erguer" ? g.atual.obra.nome : undefined);
	const vila = m.memoria.guardado<any>("vila");
	assert.ok(!vila.lotes.some((l: any) => l.nome === "armazém"));
	const estado = m.memoria.guardado<any>("chefe");
	delete estado.pedido.uteis;
	m.memoria.guardar("chefe", estado);
	m.memoria.guardar("vila", vila);
	const antes = vila.lotes.filter((l: any) => l.tipo === "casa").length;
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [] };
	const outro = m.novo();
	for (let i = 0; i < 12 && !m.golems.some((g) => nome(g) === "armazém"); i++) await m.passar(outro);
	assert.ok(m.golems.some((g) => nome(g) === "armazém"), m.golems.map((g) => nome(g) ?? oque(g)).join());
	const lotes = m.memoria.guardado<any>("vila").lotes;
	assert.equal(lotes.filter((l: any) => l.nome === "armazém").length, 1);
	assert.ok(lotes.filter((l: any) => l.tipo === "casa").length - antes <= 1);
	assert.equal(m.ditos.filter((d) => /armazém.*com \d+ baús/.test(d)).length, 1, m.ditos.slice(-4).join(" | "));
});

test("armadura: depois das ferramentas e da comida o ferro é para ela, e cada um a veste de uma vez só", async () => {
	const m = await comPreparo(["G1", "G2"]);
	const armadura = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots", "iron_sword", "shield"];
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: [...armadura] };
	Object.assign(m.bau, { white_bed: 8, bread: 64, iron_ingot: 26 });
	const outro = m.novo();
	for (const g of m.golems) if (g.atual) g.acabar();
	for (let i = 0; i < 6; i++) {
		await m.passar(outro);
		for (const g of m.golems) if (g.atual?.tipo === "iluminar") g.acabar(); else if (g.atual?.tipo === "equipar" && g.atual.camas.length > 0) { assert.deepEqual(g.atual.itens, [], "com 26 não dá a armadura toda"); g.tem = { ...g.tem!, cama: g.atual.camas[0]! }; g.acabar(); }
	}
	assert.ok(m.golems.some((g) => oque(g).startsWith("iron_ingot")), `${m.golems.map(oque).join()}: ainda falta para os dois`);
	m.bau.iron_ingot = 27;
	for (let i = 0; i < 3; i++) await m.passar(outro);
	const seu = m.golems.find((g) => g.atual?.tipo === "equipar" && g.atual.itens.length > 0)?.atual;
	assert.ok(seu?.tipo === "equipar", m.golems.map(oque).join());
	assert.deepEqual(seu.itens, armadura, "a armadura inteira");
	assert.deepEqual(lerTarefa(structuredClone(seu)), seu, "a porta aceita");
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
	m.memoria.guardar("vila", vila);
	const outro = m.novo();
	for (let i = 0; i < 6; i++) {
		await m.passar(outro);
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
	for (let i = 0; i < 10; i++) await m.passar(terceiro);
	assert.ok(m.golems.every((g, i) => g.historico.length - antes[i]! <= 2), `${m.golems.map((g, i) => g.historico.length - antes[i]!).join()} tarefas em 10 voltas`);
});

test("sem ninguém pedir: clareia a vila antes de acabar as obras, colhe o trigo de tempos em tempos, e conta o que faz", async () => {
	const m = await comPreparo(["G1", "G2", "G3", "G4"]);
	for (const g of m.golems) { g.cuida = true; g.tem = { camaNaMao: false, semFerro: [], pilhas: 35 }; if (g.atual) g.acabar(); }
	await m.passar(m.chefe);
	Object.assign(m.bau, { bread: 64, iron_ingot: 64, white_bed: 12 });
	const vila = m.memoria.guardado<any>("vila");
	const campo = vila.lotes.find((l: any) => l.tipo === "plantacao");
	campo.estado = "pronto";
	vila.lotes.find((l: any) => l.tipo === "casa" && l.nome !== "armazém").estado = "pronto";
	m.memoria.guardar("vila", vila);
	const outro = m.novo();
	const luzes: any[] = [], colheitas: number[] = [];
	for (let i = 0; i < 1400; i++) {
		await m.passar(outro);
		for (const g of m.golems) {
			const t = g.atual;
			if (t?.tipo === "equipar" && t.camas[0]) g.tem = { ...g.tem!, cama: t.camas[0] };
			if (t?.tipo === "iluminar") { assert.deepEqual(lerTarefa(structuredClone(t)), t); luzes.push(t.luz.area); }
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
	assert.equal(colheitas.length, 3, "em 47 minutos: logo de cara e a cada 20");
	assert.ok(m.ditos.some((d) => /fica com: iluminar a vila.*monstro/.test(d)) && m.ditos.some((d) => /colheu e plantou/.test(d)), m.ditos.slice(0, 12).join(" | "));
	const resumos = m.ditos.filter((d) => d.startsWith("resumo:"));
	assert.equal(new Set(resumos).size, resumos.length, "não repete o que não mudou");
	m.bau.iron_ingot = 51;
	await m.passar(outro, 11 * 60_000);
	assert.match(m.ditos.filter((d) => d.startsWith("resumo:")).at(-1)!, /51 ferros/);
	assert.match(resumos[0]!, /Ainda falta resolver: mochila cheia: G1, G2, G3, G4/);
});

/** A vila com estes lotes prontos, a equipe com cama e ferramentas, e o estoque cheio. */
async function comTudo(nomes: string[], prontos: (l: any) => boolean, extras: Partial<OpcoesDoChefe> = {}) {
	const m = await comPreparo(nomes, undefined, extras);
	const vila = m.memoria.guardado<any>("vila"), estado = m.memoria.guardado<any>("chefe");
	const camas = lugaresDasCamas(vila, m.memoria.guardado<any>("relevo"), nomes.length + 4);
	for (const [i, g] of m.golems.entries()) { g.tem = { camaNaMao: false, semFerro: [], cama: camas[i] }; g.tarefas.clear(); g.historico.length = 0; }
	Object.assign(m.bau, { bread: 200, iron_ingot: 64, white_bed: 12, birch_log: 2000, oak_log: 2000, cobblestone: 5000 });
	for (const l of vila.lotes) if (l.projeto) l.estado = prontos(l) ? "pronto" : "livre";
	m.memoria.guardar("vila", vila);
	m.memoria.guardar("chefe", { ...estado, entregas: [], dormitorio: { vila: estado.vila, camas } });
	return { ...m, outro: m.novo() };
}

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
	assert.deepEqual(ferro, [16], m.golems.map(oque).join());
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
	await m.passar(outro);
	assert.equal(naMina().length, 1, "de novo, passado o tempo");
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

test("ninguém larga a obra por uma pá; por uma picareta, sim", async () => {
	const m = await comTudo(["G1", "G2"], () => false);
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	const g = m.golems.find((x) => x.atual?.tipo === "erguer")!;
	g.tem!.semFerro = ["iron_shovel"];
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	assert.equal(g.atual?.tipo, "erguer");
	g.tem!.semFerro = ["iron_shovel", "iron_pickaxe"];
	for (let i = 0; i < 3; i++) await m.passar(m.outro);
	assert.equal(g.atual?.tipo, "equipar");
});
