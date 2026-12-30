import assert from "node:assert/strict";
import type { LugarDeBau, Relevo } from "@golem/construcao";
import { Memoria } from "@golem/memoria";
import { SemContato } from "../../golem/src/cliente.ts";
import type { EntregaDoGolem, RetratoDaEquipe, TarefaDeEquipe } from "../../golem/src/equipe.ts";
import { Chefe, type OpcoesDoChefe } from "../src/chefe.ts";
import type { Contato } from "../src/contato.ts";
import { lugaresDeDormir } from "../src/preparo.ts";

export const ana = { nome: "Ana", uuid: "a" };
export const CAIU = 60_000;

/** Um Golem que só diz o que o teste mandar. */
export class GolemDeMentira implements Contato {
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
	arruma = false;
	dorme = false;
	vistoria = false;
	mutirao = false;
	/** O que mais ele conta de si. */
	mais: Partial<RetratoDaEquipe> = {};

	constructor(nome: string) { this.id = nome; }
	get #ativa() { return [...this.tarefas.values()].filter((t) => t.entrega.estado === "fazendo"); }
	/** A tarefa em mãos. */
	get atual(): TarefaDeEquipe | undefined { return this.#ativa[0]?.tarefa; }
	/** Sabe se mudar para uma casa pronta. */
	muda = false;
	/** Lê a tarefa e não aceita. */
	recusa: string | undefined;
	#ver(): void { if (!this.ligado) throw new SemContato("fora do ar"); }

	async retrato(): Promise<RetratoDaEquipe> {
		this.#ver();
		return structuredClone({
			nome: this.id, sabe: ["erguer", "juntar", "olhar", "iluminar", ...(this.tem ? ["equipar"] : []), ...(this.cuida ? ["cuidar"] : []), ...(this.arruma ? ["arrumar"] : []), ...(this.dorme ? ["dormir"] : []), ...(this.vistoria ? ["vistoriar"] : []), ...(this.muda ? ["morar"] : []), ...(this.mutirao ? ["mutirao"] : [])], ...(this.tem ? { tem: this.tem } : {}), livre: this.#ativa.length === 0 && !this.pausado && !this.proprio, pausado: this.pausado, atividade: this.proprio ?? "à toa", onde: this.onde,
			entregas: [...this.tarefas.values()].map((t) => t.entrega), estoque: this.estoque, ...this.mais,
		});
	}
	async entregar(t: TarefaDeEquipe): Promise<void> {
		this.#ver();
		this.historico.push(t);
		if (this.recusa) throw new Error(this.recusa);
		if (!this.surdo) this.tarefas.set(t.chave, { tarefa: t, entrega: { chave: t.chave, estado: "fazendo", passos: 0, ...(t.tipo === "erguer" ? { obra: { certos: 0, total: 10, limpo: t.obra.limpo ?? false } } : {}) } });
	}
	/** Cada lista de baús que o chefe lhe contou. */
	readonly baus: LugarDeBau[][] = [];
	async mudarBaus(baus: LugarDeBau[]): Promise<void> {
		this.#ver();
		this.baus.push(baus);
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
	/** Conferiu a obra e deixou tantos blocos errados. */
	conferir(erros: number): void {
		this.#ativa[0]!.entrega.vistoria = { erros, amostra: erros > 0 ? ["falta oak_planks em 1 64 2"] : [] };
		this.acabar();
	}
	acabar(motivo?: string): void {
		const { tarefa, entrega } = this.#ativa[0]!;
		entrega.passos++;
		entrega.estado = motivo === undefined ? "pronto" : "falhou";
		if (motivo !== undefined) entrega.motivo = motivo;
		if (tarefa.tipo === "olhar") Object.assign(entrega, { relevo: plano(tarefa.centro, tarefa.raio), madeira: "birch" });
	}
}
export function plano(c: { x: number; z: number }, raio: number): Relevo {
	const lado = raio * 2 + 1;
	return { x: c.x - raio, z: c.z - raio, largura: lado, fundo: lado, colunas: Array.from({ length: lado * lado }, () => ({ y: 63, ruim: false, arvore: 0 })) };
}

export function montar(nomes: string[], extras: Partial<OpcoesDoChefe> = {}) {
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
export async function comVila(nomes: string[], frase = "faz uma vila com 6 casas", extras: Partial<OpcoesDoChefe> = {}) {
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
export const obrasEmCurso = (gs: readonly GolemDeMentira[]) => gs.flatMap((g) => (g.atual?.tipo === "erguer" ? [g.atual.obra.chave] : []));

/** Equipe nova, sem cama nem ferro. O baú é um só, e o que cada um acaba muda o mundo como mudaria no jogo. */
export async function comPreparo(nomes: string[], frase = "faz uma vila com 6 casas", extras: Partial<OpcoesDoChefe> = {}, comAbrigo = true) {
	const m = montar(nomes, extras);
	const bau: Record<string, number> = {};
	for (const g of m.golems) g.estoque = bau;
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
	// Só agora: o que se junta antes do plano tem o seu próprio teste.
	for (const g of m.golems) g.tem = { camaNaMao: false, semFerro: ["iron_pickaxe", "iron_axe", "iron_shovel"] };
	await m.passar(m.chefe);
	// O dormitório, e quem trazia o material dele: daqui em diante a vila já tem onde dormir.
	if (comAbrigo) bau.coal = 3;
	for (const g of comAbrigo ? m.golems : []) if ((g.atual?.tipo === "erguer" && g.atual.obra.nome === "dormitório") || (g.atual?.tipo === "juntar" && /_log$|^cobblestone$/.test(g.atual.item))) g.acabar();
	await m.passar(m.chefe);
	// A luz em volta dele tem o seu próprio teste.
	const claro = comAbrigo ? m.golems.find((g) => g.atual?.tipo === "iluminar") : undefined;
	if (claro) { claro.acabar(); await m.passar(m.chefe); }
	delete bau.coal;
	return { ...m, bau, acabar };
}
export const oque = (g: GolemDeMentira) => { const t = g.atual; return !t ? "nada" : t.tipo === "juntar" ? `${t.item} ${t.quantidade}` : t.tipo === "erguer" ? `erguer ${t.obra.campo ?? "casa"}` : t.tipo; };

/** A vila com estes lotes prontos, a equipe com cama e ferramentas, e o estoque cheio. */
export async function comTudo(nomes: string[], prontos: (l: any) => boolean, extras: Partial<OpcoesDoChefe> = {}) {
	const m = await comPreparo(nomes, undefined, extras);
	const vila = m.memoria.guardado<any>("vila"), estado = m.memoria.guardado<any>("chefe");
	for (const l of vila.lotes) if (l.projeto) l.estado = prontos(l) || l.dormitorio ? "pronto" : "livre";
	const camas = lugaresDeDormir(vila);
	assert.ok(camas.length >= nomes.length, "todos têm onde dormir");
	for (const [i, g] of m.golems.entries()) { g.tem = { camaNaMao: false, semFerro: [], cama: camas[i] }; g.tarefas.clear(); g.historico.length = 0; }
	Object.assign(m.bau, { bread: 200, iron_ingot: 64, white_bed: 12, birch_log: 2000, oak_log: 2000, cobblestone: 5000 });
	m.memoria.guardar("vila", vila);
	m.memoria.guardar("chefe", { ...estado, entregas: [], abrigoClaro: estado.vila, dormitorio: { vila: estado.vila, camas, coberto: true } });
	return { ...m, outro: m.novo() };
}
