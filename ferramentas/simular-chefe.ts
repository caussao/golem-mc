// O Chefe de verdade com uma equipe de mentira e um relógio falso: horas de vila em segundos, sem abrir o jogo.
//   node ferramentas/simular-chefe.ts [--semente 7] [--horas 5] [--so 4x10] [--ver] [--notas] [--registro arquivo]
import { appendFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { itemDe, type Relevo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { E_NOITE } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Chefe } from "../apps/chefe/src/chefe.ts";
import type { Contato } from "../apps/chefe/src/contato.ts";
import { bruto } from "../apps/chefe/src/materiais.ts";
import { SemContato } from "../apps/golem/src/cliente.ts";
import { COMIDA, DE_FERRO, type DeFerro } from "../apps/golem/src/comum.ts";
import type { EntregaDoGolem, RetratoDaEquipe, TarefaDeEquipe } from "../apps/golem/src/equipe.ts";

export interface Cena { golems: number; casas: number; semente: number; horas: number; ver?: boolean; registro?: string }
export interface Medidas {
	cena: string;
	/** Em minutos desde o pedido. Ausente: não aconteceu. */
	pronta?: number; armazem?: number; luz?: number;
	colheitas: number; maiorEsperaDoCampo: number;
	/** Minutos de Golem livre, em trechos de mais de 1 minuto: com obra por fazer, e com as obras prontas mas algo faltando. */
	paradoNaObra: number; paradoDepois: number;
	/** Entregas que voltaram sem falha do Golem, e tarefas largadas no meio em menos de 3 minutos. */
	devolvidas: number; vaiEVem: number;
	/** Viagens que trazem menos do que vale a caminhada. */
	viagensCurtas: number;
	doisNoMesmo: number;
	/** O maior tempo, em minutos, de uma obra começada sem ninguém. */
	largada: number;
	/** Porcentagem do tempo de cada Golem, depois da primeira meia hora. */
	semArmadura: number; semCama: number; comFome: number;
	falasPor10: number; piorDezMinutos: number; silencio: number;
	mortes: number; quedas: number; reinicios: number;
	/** Quantas mortes o risco corrido daria em média: sem o acaso de cada sorteio, duas versões se comparam com menos sementes. */
	esperadas: number;
	/** Vezes em que alguém largou o serviço para caçar o próprio almoço. */
	cacadas: number;
	/** Com a vila já pronta uma vez: porcentagem do tempo com um dia de comida nos baús, e quantas vezes o chefe mandou alguém buscar comida, por hora. */
	fartura: number; mandouCacar: number;
	/** Porcentagem do tempo da equipe em cada tipo de serviço. */
	tempo: Record<string, number>;
	/** Quantas obras prontas, e de quantas. */
	obras: string;
	notas: string[];
}

const MIN = 60_000;
const PASSO = 4000;
const DIA = 20 * MIN;
const FERRO = Object.keys(DE_FERRO);
const PRONTA = /^(?:bread|baked_potato|cooked_\w+)$/;
const FALHOU = "andando em círculos";
/** Quanto trabalho cada coisa de ferro aguenta, em minutos. O resto: 300. */
const DURA: Readonly<Record<string, number>> = { iron_pickaxe: 60, iron_axe: 90, iron_shovel: 90, iron_sword: 150, shield: 200 };

function sorte(semente: number): () => number {
	let a = semente >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

function terreno(c: Pos, raio: number): Relevo {
	const lado = raio * 2 + 1;
	return { x: c.x - raio, z: c.z - raio, largura: lado, fundo: lado, colunas: Array.from({ length: lado * lado }, () => ({ y: 63, ruim: false, arvore: 0 })) };
}

/** Da vila 210: 44 pés por campo médio, 78 trigos em 57 minutos; e, acabada a caça de perto, uns três minutos por carne. */
const AMADURECE = 32 * MIN;
/** Minutos de cada visita, da mesma vila: nove de cada, em média 2, 4 e 8. */
const CUIDAR: Readonly<Record<string, number>> = { plantacao: 1.8, cercado: 3.8, bosque: 7.4 };
const CACA_PERTO = 64;
/** O que há de comum a todos: o relógio, os baús, as obras de pé e o acaso. */
interface Mundo {
	agora: number;
	bau: Record<string, number>;
	acaso: () => number;
	/** O meio da vila. */
	casa: Pos | undefined;
	noite(): boolean;
	ateANoite(): number;
	/** Por obra: os blocos já no lugar, e o que cada um gasta. */
	certos: Map<string, number>;
	gastos: Map<string, [string, number][]>;
	/** Quando cada plantação foi colhida pela última vez, e quanta caça já se tirou de volta da vila. */
	colhida: Map<string, number>;
	cacado: number;
}
interface Servico {
	tarefa: TarefaDeEquipe;
	entrega: EntregaDoGolem;
	/** Blocos, numa obra; minutos, no resto. */
	falta: number;
	total: number;
	/** Vai falhar quando faltar isto. */
	falha?: number;
}

class GolemSimulado implements Contato {
	readonly id: string;
	readonly #m: Mundo;
	readonly #servicos = new Map<string, Servico>();
	ligado = true;
	mortes = 0;
	esperadas = 0;
	quedas = 0;
	cacadas = 0;
	cama: Pos | undefined;
	readonly semFerro = new Set<string>(FERRO);
	readonly #uso = new Map<string, number>();
	#onde = { x: 0, y: 64, z: 0, dimensao: "overworld" };
	#religa = 0;
	#volta = 0;
	#pilhas = 6;
	#comida = 4;
	#fome = 0;
	/** O que juntou e ainda não entregou: fica na mochila até a próxima ida aos baús. */
	readonly #leva = new Map<string, number>();

	constructor(nome: string, m: Mundo) { this.id = nome; this.#m = m; }
	get #ativo(): Servico | undefined { return [...this.#servicos.values()].find((s) => s.entrega.estado === "fazendo"); }
	get livre(): boolean { return this.ligado && !this.#ativo; }
	get faminto(): boolean { return this.#comida <= 0; }
	#ver(): void { if (!this.ligado) throw new SemContato("fora do ar"); }

	async retrato(): Promise<RetratoDaEquipe> {
		this.#ver();
		return {
			nome: this.id, sabe: ["erguer", "juntar", "olhar", "iluminar", "equipar", "cuidar", "arrumar", "vistoriar"], livre: !this.#ativo, pausado: false, atividade: this.#ativo?.tarefa.texto ?? "à toa", onde: { ...this.#onde },
			entregas: [...this.#servicos.values()].map((s) => structuredClone(s.entrega)), estoque: { ...this.#m.bau },
			tem: { ...(this.cama ? { cama: { ...this.cama } } : {}), camaNaMao: false, semFerro: FERRO.filter((f) => this.semFerro.has(f)), pilhas: Math.floor(this.#pilhas) },
			hora: { noite: this.#m.noite(), falta: this.#m.ateANoite() },
		};
	}

	async entregar(t: TarefaDeEquipe): Promise<void> {
		this.#ver();
		if (this.#servicos.has(t.chave)) return;
		const { acaso, certos } = this.#m;
		const entrega: EntregaDoGolem = { chave: t.chave, estado: "fazendo", passos: 0 };
		let falta: number;
		if (t.tipo === "erguer") {
			const total = Math.max(1, t.obra.projeto.blocos.length + (t.obra.volta?.length ?? 0));
			const ja = Math.min(total, certos.get(t.obra.chave) ?? 0);
			entrega.obra = { certos: Math.floor(ja), total, limpo: t.obra.limpo ?? false };
			falta = total - ja;
		} else {
			const minutos = t.tipo === "juntar" ? 2 + t.quantidade * ({ [COMIDA]: this.#m.cacado < CACA_PERTO ? 0.3 : 3, iron_ingot: 0.35, white_bed: 2 }[t.item] ?? 0.06)
				: t.tipo === "equipar" ? 1.5 + t.itens.length * 0.3 : { iluminar: t.tipo === "iluminar" && t.luz.nome === "ronda de luz" ? 1.5 : 7, cuidar: t.tipo === "cuidar" ? CUIDAR[t.obra.campo ?? ""] ?? 4 : 4, olhar: 0.8, arrumar: 1.5, dormir: 0.7, vistoriar: 1, morar: 0.7 }[t.tipo];
			falta = minutos * (0.7 + acaso() * 0.8);
			if (t.tipo === "juntar") falta *= Math.max(0.1, 1 - (this.#leva.get(t.item) ?? 0) / t.quantidade);
		}
		this.#servicos.set(t.chave, { tarefa: t, entrega, falta, total: falta, ...(acaso() < 0.08 ? { falha: falta * acaso() } : {}) });
	}

	async soltar(chave: string): Promise<void> {
		this.#ver();
		const s = this.#servicos.get(chave);
		if (s?.tarefa.tipo === "juntar" && s.entrega.estado !== "pronto") {
			const { item, quantidade } = s.tarefa, tinha = this.#leva.get(item) ?? 0;
			this.#leva.set(item, Math.min(quantidade, tinha + Math.floor((quantidade - tinha) * (1 - s.falta / s.total))));
		}
		this.#servicos.delete(chave);
	}

	async pedir(_: unknown, frase: string): Promise<string> {
		this.#ver();
		if (frase.startsWith("dá tp") && this.#m.casa) Object.assign(this.#onde, this.#m.casa);
		return "indo.";
	}

	/** Passou um tempo no jogo dele. */
	andar(ms: number): void {
		const m = this.#m, { acaso, bau } = m;
		const porHora = (vezes: number) => acaso() < (vezes * ms) / (60 * MIN);
		if (!this.ligado) {
			this.ligado = m.agora >= this.#religa;
			return;
		}
		if (porHora(0.6)) {
			this.ligado = false;
			this.quedas++;
			this.#religa = m.agora + (10 + acaso() * 200) * 1000;
			return;
		}
		// Come mais ou menos um a cada quatro minutos. Quando acaba, pega nos baús.
		this.#fome += ms;
		if (this.#fome > 4 * MIN) {
			this.#fome = 0;
			this.#comida = Math.max(0, this.#comida - 1);
		}
		if (this.#comida <= 1) for (const i of Object.keys(bau)) while (PRONTA.test(i) && bau[i]! > 0 && this.#comida < 6) { bau[i]!--; this.#comida++; }
		const risco = (m.noite() ? 1 : 0.2) * (this.semFerro.has("iron_chestplate") ? 1.2 : 0.3) * (this.faminto ? 2 : 1);
		if (this.#volta === 0) this.esperadas += (risco * ms) / (60 * MIN);
		if (this.#volta === 0 && porHora(risco)) {
			this.mortes++;
			this.#volta = m.agora + 40_000;
			this.#onde = { ...(this.cama ?? { x: 700, y: 64, z: 700 }), dimensao: "overworld" };
		}
		if (this.#volta > m.agora) return;
		this.#volta = 0;
		// Com fome e sem nada nos baús, larga o que faz e caça para si, de dia.
		if (this.faminto && !m.noite()) {
			this.#volta = m.agora + 3 * MIN;
			this.#comida = 6;
			this.cacadas++;
			return;
		}
		const s = this.#ativo;
		if (!s) return;
		for (const f of FERRO) if (!this.semFerro.has(f)) {
			const uso = (this.#uso.get(f) ?? 0) + ms;
			this.#uso.set(f, uso);
			if (uso <= (DURA[f] ?? 300) * MIN) continue;
			this.#uso.delete(f);
			this.semFerro.add(f);
		}
		this.#trabalhar(s, ms / MIN);
	}

	#acabar(s: Servico, motivo?: string): void {
		s.entrega.passos++;
		s.entrega.estado = motivo === undefined ? "pronto" : "falhou";
		if (motivo !== undefined) s.entrega.motivo = motivo;
	}

	#trabalhar(s: Servico, minutos: number): void {
		const { tarefa: t, entrega } = s;
		const m = this.#m, { bau, acaso } = m;
		// Caça e tosquia são de dia.
		if (t.tipo === "juntar" && (t.item === COMIDA || t.item === "white_bed") && m.noite() && this.semFerro.has("iron_chestplate")) return this.#acabar(s, `${E_NOITE}: espero clarear`);
		const ritmo = (this.faminto ? 0.6 : 1) * (this.semFerro.has("iron_pickaxe") ? 0.75 : 1) * (m.noite() ? 0.8 : 1);
		if (acaso() < 0.3) entrega.passos++;
		// Perto dos baús, ele mesmo esvazia a mochila quase cheia.
		this.#pilhas += acaso() * 0.12;
		if (this.#pilhas > 31) this.#guardar();
		if (t.tipo === "erguer") {
			// Com madeira e pedra nos baús ele só assenta; sem, também tem de ir buscar.
			const material = this.#material(t);
			const blocos = Math.min(s.falta, (material ? 30 : 13) * minutos * ritmo);
			s.falta -= blocos;
			for (const [i, n] of material ?? []) bau[i] = Math.max(0, bau[i]! - n * blocos);
			const { total } = entrega.obra!;
			m.certos.set(t.obra.chave, total - s.falta);
			entrega.obra = { total, certos: Math.floor(total - s.falta), limpo: true };
			this.#onde = { ...t.obra.origem, dimensao: "overworld" };
		} else s.falta -= minutos * ritmo;
		if (s.falha !== undefined && s.falta <= s.falha) return this.#acabar(s, FALHOU);
		if (s.falta > 0) return;
		this.#colher(t, entrega);
		this.#acabar(s);
	}

	/** O que fica no mundo quando a tarefa acaba. */
	#colher(t: TarefaDeEquipe, entrega: EntregaDoGolem): void {
		const { bau } = this.#m;
		const por = (i: string, n: number) => { bau[i] = (bau[i] ?? 0) + n; };
		switch (t.tipo) {
			case "juntar":
				this.#leva.set(t.item, Math.max(t.quantidade, this.#leva.get(t.item) ?? 0));
				if (t.item === COMIDA) this.#m.cacado += t.quantidade;
				this.#guardar();
				break;
			case "equipar":
				for (const i of t.itens) {
					const custo = DE_FERRO[i as DeFerro] ?? 0;
					if ((bau[i] ?? 0) > 0) por(i, -1);
					else if ((bau.iron_ingot ?? 0) >= custo) por("iron_ingot", -custo);
					else continue;
					this.semFerro.delete(i);
				}
				if (t.camas[0] && (this.cama || (bau.white_bed ?? 0) > 0)) {
					if (!this.cama) por("white_bed", -1);
					this.cama = { ...t.camas[0] };
				}
				break;
			case "cuidar":
				if (t.obra.campo === "plantacao") {
					const { x, z } = t.obra.projeto.tamanho, pes = ((x - 2) * (z - 2) * 44) / 81, { colhida, agora } = this.#m;
					const trigo = Math.floor(pes * Math.min(1, (agora - (colhida.get(t.obra.chave) ?? agora)) / AMADURECE));
					colhida.set(t.obra.chave, agora);
					const guarda = Math.min(trigo, Math.max(0, 12 - (bau.wheat ?? 0)));
					por("wheat", guarda);
					por("bread", Math.floor((trigo - guarda) / 3));
				}
				else if (t.obra.bicho === "sheep" || t.obra.bicho === "cow") {
					por("wheat", -Math.min(6, bau.wheat ?? 0));
					// Vacas e galinhas, em cinco horas, ainda não tinham dado carne nenhuma.
					if (t.obra.bicho === "sheep") por("white_wool", 4);
				}
				break;
			case "arrumar": this.#guardar(); break;
			case "olhar":
				Object.assign(entrega, { relevo: terreno({ x: Math.floor(t.centro.x), y: 64, z: Math.floor(t.centro.z) }, t.raio), madeira: "oak" });
				break;
			case "vistoriar":
				Object.assign(entrega, { vistoria: { erros: 0, amostra: [] } });
				break;
			case "erguer":
				Object.assign(entrega, { vistoria: { erros: 0, amostra: [] } });
				if (t.obra.projeto.blocos.some((b) => /_bed\b.*part=foot/.test(b.estado)) && (bau.white_bed ?? 0) > 0) por("white_bed", -1);
		}
	}

	#guardar(): void {
		const { bau } = this.#m;
		for (const [i, n] of this.#leva) { const item = i === COMIDA ? "cooked_beef" : i; bau[item] = (bau[item] ?? 0) + n; }
		this.#leva.clear();
		this.#pilhas = Math.min(this.#pilhas, 16);
	}

	/** O material bruto que cada bloco desta obra gasta. `undefined`: os baús não têm para um tanto. */
	#material(t: Extract<TarefaDeEquipe, { tipo: "erguer" }>): [string, number][] | undefined {
		const { gastos, bau } = this.#m, { chave, projeto } = t.obra;
		let gasto = gastos.get(chave);
		if (!gasto) {
			const soma = new Map<string, number>();
			for (const b of projeto.blocos) {
				const { item, quantidade } = itemDe(b.estado);
				const x = bruto(item, "oak");
				if (x) soma.set(x[0], (soma.get(x[0]) ?? 0) + x[1] * quantidade);
			}
			gasto = [...soma].map(([i, n]) => [i, n / projeto.blocos.length]);
			gastos.set(chave, gasto);
		}
		return gasto.every(([i]) => (bau[i] ?? 0) >= 8) ? gasto : undefined;
	}
}

export async function simular(cena: Cena): Promise<Medidas> {
	const acaso = sorte(cena.semente * 1000 + cena.golems * 37 + cena.casas);
	const inicio = 1_800_000_000_000;
	const m: Mundo = { agora: inicio, bau: {}, acaso, casa: undefined, certos: new Map(), gastos: new Map(), colhida: new Map(), cacado: 0, noite: () => (m.agora - inicio) % DIA > 0.55 * DIA, ateANoite: () => Math.max(0, 0.55 * DIA - (m.agora - inicio) % DIA) };
	const golems = Array.from({ length: cena.golems }, (_, i) => new GolemSimulado(`Golem${i + 1}`, m));
	const memoria = new Memoria(":memory:");
	const ana = { nome: "Ana", uuid: "a" };
	const t0 = () => (m.agora - inicio) / MIN;
	const r: Medidas = {
		cena: `${cena.golems}x${cena.casas}`, colheitas: 0, maiorEsperaDoCampo: 0, paradoNaObra: 0, paradoDepois: 0, devolvidas: 0, vaiEVem: 0, viagensCurtas: 0, doisNoMesmo: 0, largada: 0,
		semArmadura: 0, semCama: 0, comFome: 0, falasPor10: 0, piorDezMinutos: 0, silencio: 0, mortes: 0, esperadas: 0, quedas: 0, reinicios: 0, cacadas: 0, fartura: 0, mandouCacar: 0, tempo: {}, obras: "", notas: [],
	};
	const nota = (x: string) => { if (r.notas.length < 40) r.notas.push(`${t0().toFixed(0).padStart(4)} min  ${x}`); };
	const falas: number[] = [];
	const linha = (x: string) => {
		const texto = `${t0().toFixed(1).padStart(6)}  ${x}`;
		if (cena.ver) console.log(texto);
		if (cena.registro) appendFileSync(cena.registro, `${texto}\n`);
	};
	const novo = () => {
		const c = new Chefe({
			contatos: golems, donos: [ana], memoria, agora: () => m.agora,
			registrar: (x) => { linha(x); if (x.startsWith("de volta para a fila") && ![FALHOU, "espero clarear", "caiu"].some((y) => x.includes(y))) r.devolvidas++; if (x.startsWith("a vila está pronta")) r.pronta ??= t0(); },
		});
		c.avisos((a) => { falas.push(m.agora); linha(`  » ${a.texto}`); });
		return c;
	};
	const passar = () => { m.agora += PASSO; for (const g of golems) g.andar(PASSO); };
	let chefe = novo();
	await chefe.passo();
	await chefe.pedir(ana, `faz uma vila com ${cena.casas} casas`);
	const livreDesde = new Map<string, number>(), semNinguem = new Map<number, number>(), semCuidado = new Map<number, number>();
	const comecou = new Map<string, { quando: number; oque: string }>();
	const curtas = new Set<string>();
	const pedidas = new Set<string>();
	let prontos = 0;
	let medidos = 0, proximoReinicio = inicio + (25 + acaso() * 40) * MIN, clareando = false;
	const fim = inicio + cena.horas * 60 * MIN;
	while (m.agora < fim) {
		passar();
		if (m.agora > proximoReinicio) {
			await chefe.encerrar();
			// O chefe fica um pouco fora do ar, e a equipe segue.
			for (let s = 10 + acaso() * 80; s > 0; s -= PASSO / 1000) passar();
			linha("--- o chefe reiniciou");
			chefe = novo();
			r.reinicios++;
			proximoReinicio = m.agora + (40 + acaso() * 60) * MIN;
		}
		await chefe.passo();
		const { fase, vila, entregas } = chefe;
		if (!vila) continue;
		m.casa = { ...vila.centro, y: 64 };
		const lotes = vila.lotes.filter((l) => l.projeto);
		const porFazer = fase === "erguendo" && lotes.some((l) => l.estado !== "pronto");
		if (r.pronta !== undefined) {
			prontos++;
			if (Object.entries(m.bau).reduce((n, [i, q]) => n + (PRONTA.test(i) ? q : 0), 0) >= 3 * cena.golems) r.fartura++;
			for (const e of entregas) if (e.item === COMIDA && !pedidas.has(e.chave)) { pedidas.add(e.chave); r.mandouCacar++; }
		}
		if (lotes.some((l) => l.pedido?.modelo === "armazem" && l.estado === "pronto")) r.armazem ??= t0();
		const ilumina = entregas.some((e) => e.tipo === "iluminar");
		if (clareando && !ilumina) r.luz ??= t0();
		clareando = ilumina;
		const comGente = entregas.flatMap((e) => (e.lote === undefined ? [] : [e.lote]));
		if (new Set(comGente).size < comGente.length) { r.doisNoMesmo++; nota(`dois no mesmo lote: ${comGente.join()}`); }
		for (const e of entregas) if (e.tipo === "juntar" && !curtas.has(e.chave) && e.quantidade! < (e.item === "white_bed" ? 1 : 7)) {
			curtas.add(e.chave);
			r.viagensCurtas++;
			nota(`${e.golem}: viagem por só ${e.quantidade} ${e.item}`);
		}
		for (const g of golems) {
			const e = entregas.find((x) => x.golem === g.id);
			const antes = comecou.get(g.id), oque = e && `${e.tipo} ${e.lote ?? e.item ?? e.parte ?? ""}`;
			if (antes?.oque !== oque) {
				// O que acabou depressa não foi largado.
				const acabou = () => memoria.guardado<{ feitos?: { golem: string; oque: string; fim?: string }[] }>("chefe")?.feitos?.findLast((f) => f.golem === g.id && f.oque === antes!.oque)?.fim === "pronto";
				const largou = antes && oque && m.agora - antes.quando < 3 * MIN && !/^(?:equipar|olhar|arrumar)/.test(antes.oque) && !(antes.oque.startsWith("juntar") && m.noite()) && !acabou();
				if (largou) { r.vaiEVem++; nota(`${g.id}: ${antes.oque} durou ${((m.agora - antes.quando) / 1000).toFixed(0)} s, depois ${oque}`); }
				if (oque) comecou.set(g.id, { quando: m.agora, oque }); else comecou.delete(g.id);
			}
			if (g.livre && !e) {
				const desde = livreDesde.get(g.id) ?? m.agora, n = m.agora - desde;
				livreDesde.set(g.id, desde);
				const precisa = fase === "erguendo" || g.semFerro.size > 0 || !g.cama || golems.some((x) => x.faminto);
				const minutos = n > MIN ? (n - PASSO <= MIN ? n : PASSO) / MIN : 0;
				if (porFazer) r.paradoNaObra += minutos;
				else if (precisa) r.paradoDepois += minutos;
				if (minutos > PASSO / MIN && (porFazer || precisa)) nota(`${g.id} parado (${fase}); lotes: ${lotes.filter((l) => l.estado !== "pronto").map((l) => `${l.id}${comGente.includes(l.id) ? "*" : ""}`).join() || "prontos"}; em curso: ${entregas.map((x) => x.texto).join(" | ") || "nada"}${g.semFerro.size ? `; sem ${[...g.semFerro].join()}` : ""}${g.cama ? "" : "; sem cama"}${m.noite() ? "; noite" : ""}`);
			} else livreDesde.delete(g.id);
			const em = !g.ligado ? "fora" : e?.tipo ?? "livre";
			r.tempo[em] = (r.tempo[em] ?? 0) + 1;
			if (t0() <= 30) continue;
			medidos++;
			if (g.semFerro.has("iron_chestplate")) r.semArmadura++;
			if (!g.cama) r.semCama++;
			if (g.faminto) r.comFome++;
		}
		r.obras = `${lotes.filter((l) => l.estado === "pronto").length}/${lotes.length}`;
		for (const l of lotes) {
			if (l.estado === "fazendo" && !comGente.includes(l.id)) {
				const desde = semNinguem.get(l.id) ?? m.agora;
				semNinguem.set(l.id, desde);
				r.largada = Math.max(r.largada, (m.agora - desde) / MIN);
			} else semNinguem.delete(l.id);
			if ((l.tipo !== "plantacao" && l.tipo !== "cercado") || l.estado !== "pronto") continue;
			const cuidam = entregas.some((e) => e.tipo === "cuidar" && e.lote === l.id), desde = semCuidado.get(l.id);
			if (desde !== undefined) r.maiorEsperaDoCampo = Math.max(r.maiorEsperaDoCampo, (m.agora - desde) / MIN);
			if (cuidam && desde !== undefined) { r.colheitas++; semCuidado.delete(l.id); }
			else if (!cuidam && desde === undefined) semCuidado.set(l.id, m.agora);
		}
	}
	const pct = (n: number) => Math.round((100 * n) / Math.max(1, medidos));
	Object.assign(r, { semArmadura: pct(r.semArmadura), semCama: pct(r.semCama), comFome: pct(r.comFome) });
	r.fartura = Math.round((100 * r.fartura) / Math.max(1, prontos));
	r.mandouCacar /= Math.max(PASSO, prontos * PASSO) / (60 * MIN);
	// As falas do pedido e do plano não contam.
	const contam = falas.filter((f) => f - inicio > 3 * MIN);
	r.falasPor10 = contam.length / (cena.horas * 6);
	for (const f of contam) r.piorDezMinutos = Math.max(r.piorDezMinutos, contam.filter((x) => x >= f && x < f + 10 * MIN).length);
	for (let i = 1; i < contam.length; i++) r.silencio = Math.max(r.silencio, (contam[i]! - contam[i - 1]!) / MIN);
	r.mortes = golems.reduce((s, g) => s + g.mortes, 0);
	r.esperadas = golems.reduce((s, g) => s + g.esperadas, 0);
	r.cacadas = golems.reduce((s, g) => s + g.cacadas, 0);
	r.quedas = golems.reduce((s, g) => s + g.quedas, 0);
	memoria.fechar();
	return r;
}

const inteiro = (n: number | undefined) => (n === undefined ? "-" : n.toFixed(0));
const COLUNAS: readonly [string, (r: Medidas) => string][] = [
	["cena", (r) => r.cena], ["obras", (r) => r.obras], ["erguem%", (r) => inteiro((100 * (r.tempo.erguer ?? 0)) / Object.values(r.tempo).reduce((s, n) => s + n, 0))], ["pronta", (r) => inteiro(r.pronta)], ["armazém", (r) => inteiro(r.armazem)], ["1ª luz", (r) => inteiro(r.luz)], ["colheitas", (r) => inteiro(r.colheitas)], ["campo só", (r) => inteiro(r.maiorEsperaDoCampo)],
	["parado/obra", (r) => inteiro(r.paradoNaObra)], ["parado/fim", (r) => inteiro(r.paradoDepois)], ["devolv.", (r) => inteiro(r.devolvidas)], ["vai-e-vem", (r) => inteiro(r.vaiEVem)], ["curtas", (r) => inteiro(r.viagensCurtas)], ["dois", (r) => inteiro(r.doisNoMesmo)], ["largada", (r) => inteiro(r.largada)],
	["s/armad.%", (r) => inteiro(r.semArmadura)], ["s/cama%", (r) => inteiro(r.semCama)], ["fome%", (r) => inteiro(r.comFome)], ["caçadas", (r) => inteiro(r.cacadas)], ["fartura%", (r) => (r.pronta === undefined ? "-" : inteiro(r.fartura))], ["mandou/h", (r) => (r.pronta === undefined ? "-" : r.mandouCacar.toFixed(1))], ["falas/10m", (r) => r.falasPor10.toFixed(1)], ["pior10m", (r) => inteiro(r.piorDezMinutos)], ["silêncio", (r) => inteiro(r.silencio)], ["mortes", (r) => inteiro(r.mortes)], ["esper.", (r) => r.esperadas.toFixed(1)],
];

async function principal(): Promise<void> {
	const arg = (nome: string) => { const i = process.argv.indexOf(`--${nome}`); return i < 0 ? undefined : process.argv[i + 1]; };
	const horas = Number(arg("horas") ?? 5), so = arg("so"), registro = arg("registro");
	if (registro) writeFileSync(registro, "");
	const sementes = arg("semente") ? [Number(arg("semente"))] : [1, 2];
	const tamanhos = so ? [so.split("x").map(Number)] : [[1, 3], [2, 4], [2, 6], [3, 6], [4, 10], [4, 16], [6, 12]];
	const cenas = tamanhos.flatMap(([golems, casas]) => sementes.map((semente): Cena => ({ golems: golems!, casas: casas!, semente, horas, ver: process.argv.includes("--ver"), ...(registro ? { registro } : {}) }))).sort((a, b) => b.golems * b.casas - a.golems * a.casas);
	const fila = [...cenas], feitas = new Map<Cena, Medidas>(), antes = Date.now();
	await Promise.all(Array.from({ length: Math.min(fila.length, Math.max(1, Math.floor(availableParallelism() / 2))) }, async () => {
		for (let c; (c = fila.shift());) {
			const cena = c;
			feitas.set(cena, await new Promise<Medidas>((ok, falha) => {
				new Worker(fileURLToPath(import.meta.url), { workerData: cena }).once("message", ok).once("error", falha);
			}));
		}
	}));
	const linhas = [COLUNAS.map(([n]) => n), ...cenas.map((c) => COLUNAS.map(([, f]) => f(feitas.get(c)!)))];
	const largos = COLUNAS.map((_, i) => Math.max(...linhas.map((l) => l[i]!.length)));
	for (const l of linhas) console.log(l.map((x, i) => x.padStart(largos[i]!)).join("  "));
	if (process.argv.includes("--notas")) for (const c of cenas) console.log(`\n${c.golems}x${c.casas}, semente ${c.semente}\n${JSON.stringify(feitas.get(c)!.tempo)}\n${feitas.get(c)!.notas.join("\n")}`);
	console.log(`${cenas.length} vilas de ${horas} h em ${((Date.now() - antes) / 1000).toFixed(0)} s`);
}

if (!isMainThread && workerData) parentPort!.postMessage(await simular(workerData as Cena));
else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await principal();
