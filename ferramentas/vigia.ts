/**
 * Uma IA assistindo aos testes. O Haiku lê o diário de cada vila de tempos em tempos e aponta erros; o Sonnet confere os
 * que são novidade. O que procede sai na tela e em `run/teste/vigia/apontamentos.jsonl`, com a causa e a regra que falta.
 *
 *   node ferramentas/vigia.ts --ia run/ia-plano.json todas         as vilas cujo diário cresceu nos últimos 5 minutos; as novas entram sozinhas
 *   node ferramentas/vigia.ts --ia run/ia-plano.json 200 210       só estas vagas
 *   node ferramentas/vigia.ts --ia run/ia-plano.json --diario run/teste/base-x.log    um teste que já acabou, de uma vez
 *   node ferramentas/vigia.ts --lista [--desde 2026-12-30T14]      a fila de trabalho: por causa, da que mais pesa para a que menos
 *
 * Diário parado não gasta. `--horas 8` espalha o teto do dia por esse tempo: gastando depressa, ela olha mais espaçado. `--sem-fiscal` e `--vigia <modelo>` são para comparar.
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { type Apontamento, type Auditoria, auditoriaDe, CerebroClaude, type Conferido, contas, diarioLimpo, enxugar, fila, type Registro, lerAuditoria, lerConfigIA, oQueInteressa, SemIA, semNumeros, semTrabalhador, separar, trabalhoEm, type Visto } from "@golem/cerebro";
import { emMovimento, instanteDe, lerPassos, type Passo, temposEntre } from "../apps/golem/src/passos.ts";
import { lerRelatorios } from "../apps/golem/src/socorro.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
	ia: { type: "string" }, diario: { type: "string", multiple: true }, lista: { type: "boolean", default: false }, desde: { type: "string", default: "" }, cada: { type: "string", default: "120" },
	horas: { type: "string", default: "8" }, vigia: { type: "string", default: "claude-haiku-5-5" }, fiscal: { type: "string", default: "claude-sonnet-5-6" }, "sem-fiscal": { type: "boolean", default: false },
	/** Outro lugar para guardar, para não misturar uma experiência com a fila de verdade. */
	pasta: { type: "string", default: "run/teste/vigia" }, linhas: { type: "string", default: "70" },
} });
const RAIZ = join(import.meta.dirname, ".."), TESTE = join(RAIZ, "run", "teste"), DIARIOS = join(TESTE, "diarios"), PASTA = resolve(RAIZ, values.pasta), ARQUIVO = join(PASTA, "apontamentos.jsonl");
const MINUTO = 60_000;
const guardados = (): Visto[] => (existsSync(ARQUIVO) ? readFileSync(ARQUIVO, "utf8").split("\n").flatMap((l) => { try { return l ? [JSON.parse(l) as Visto] : []; } catch { return []; } }) : []);
const local = (iso: string) => new Date(iso).toTimeString().slice(0, 5);

if (values.lista) {
	const todos = guardados().filter((l) => new Date(l.quando) >= new Date(values.desde || 0)), causas = fila(todos);
	console.log(`${causas.length} causas confirmadas, em ${todos.filter((l) => l.procede).length} vezes; ${todos.filter((l) => !l.procede).length} apontamentos recusados na conferência\n`);
	for (const [i, c] of causas.entries()) {
		const e = c.exemplo;
		console.log(`${i + 1}. [gravidade ${c.gravidade}] ${c.chave} (${c.caso}): ${c.vezes}× em ${c.vilas.join(", ")}, das ${local(c.primeira)} às ${local(c.ultima)}\n   ${e.golem}: ${e.erro}\n   causa: ${e.causa}\n   regra: ${e.regra}\n   prova (${e.vila}): ${e.prova.trim()}\n`);
	}
	process.exit(0);
}
if (!values.ia) throw new Error("falta --ia com a configuração da IA");
mkdirSync(PASTA, { recursive: true });
const cerebro = new CerebroClaude({
	config: lerConfigIA({ ...JSON.parse(readFileSync(resolve(values.ia), "utf8")) as object, modelos: { triagem: values.vigia, estrategista: values.fiscal }, esforco: { triagem: "low", estrategista: "low" }, prazos: { triagem: 75, estrategista: 90 } }),
	jogo: { conhece: () => true }, arquivoDeGasto: join(PASTA, "gasto.json"),
});

const relogio = () => new Date().toTimeString().slice(0, 8);
const dizer = (t: string) => console.log(`${relogio()} ${t}`);
/** Linhas enxutas por olhada. Com 80 o Haiku leva de 8 a 36 s (30/12/2026); com 200 levou 41 e deixou passar. */
const JANELA = Number(values.linhas);
/** As contas olham mais para trás do que a olhada: três minutos parado cabem em duas olhadas. */
const LINHAS_DAS_CONTAS = 10 * 60;
/** O fiscal custa dez vezes o vigia: espera juntar. */
const ENTRE_FISCAIS = 6 * MINUTO;
/** Poucas linhas novas não pagam uma olhada, a não ser que o silêncio dure. */
const POUCAS = 25;
const QUIETO = 5 * MINUTO;

/** O mesmo aperto, visto em olhadas seguidas, conta uma vez. */
const MESMA_VEZ = 10 * MINUTO;

/** Até onde cada diário já foi visto: reabrir o vigia não paga nem conta tudo outra vez. */
const POSICOES = join(PASTA, "posicoes.json");
const posicoes = ((): Record<string, { comeco: string; ate: number }> => { try { return JSON.parse(readFileSync(POSICOES, "utf8")); } catch { return {}; } })();

const segundosDaLinha = (l: string) => Number(/^\s*([\d.]+)/.exec(l)?.[1] ?? Number.NaN);
/** O fim do diário, até `segundos` antes da última linha. */
const recentes = (linhas: readonly string[], segundos: number) => { const fim = segundosDaLinha(linhas.at(-1) ?? ""); return linhas.filter((l) => !(fim - segundosDaLinha(l) > segundos)); };

/** Em pedaços que, enxutos, cabem em uma olhada. */
function pedacos(linhas: readonly string[], maximo = JANELA): string[][] {
	const saida: string[][] = [];
	for (let i = 0; i < linhas.length;) {
		let n = maximo;
		while (i + n < linhas.length && enxugar(linhas.slice(i, i + n + 20)).length <= maximo) n += 20;
		saida.push(linhas.slice(i, i += n));
	}
	return saida;
}

/** A auditoria que o mod grava de cada jogo: só o que entrou desde a última vez é lido. */
const auditorias = new Map<string, { ate: number; gestos: Registro[] }>();
function gestosDe(vaga: number): Registro[] {
	const arquivo = join(TESTE, `mundo${vaga}`, "logs", "mcpfabric-audit.jsonl"), tamanho = statSync(arquivo, { throwIfNoEntry: false })?.size ?? 0;
	let a = auditorias.get(arquivo);
	if (!a || tamanho < a.ate) auditorias.set(arquivo, a = { ate: 0, gestos: [] });
	if (tamanho > a.ate) {
		const novo = Buffer.alloc(tamanho - a.ate), f = openSync(arquivo, "r");
		try { readSync(f, novo, 0, novo.length, a.ate); } finally { closeSync(f); }
		const fim = novo.lastIndexOf(10) + 1;
		a.ate += fim;
		a.gestos.push(...lerAuditoria(novo.subarray(0, fim).toString("utf8").split("\n")));
	}
	return a.gestos;
}
const passosLidos = new Map<string, { mudou: number; passos: Passo[] }>();
function passosDe(vaga: number, golem: string): Passo[] {
	const arquivo = join(TESTE, `ensaio-${vaga}`, golem.toLowerCase(), "passos.jsonl"), mudou = statSync(arquivo, { throwIfNoEntry: false })?.mtimeMs;
	if (mudou === undefined) return [];
	let p = passosLidos.get(arquivo);
	if (p?.mudou !== mudou) passosLidos.set(arquivo, p = { mudou, passos: lerPassos(arquivo) });
	return p!.passos;
}
/** O Golem é o jogo da vaga, o Golem2 o da vaga seguinte. O diário só traz a hora: o dia é o da última escrita nele. */
function auditoriaDaVila(vila: string, arquivo: string): Auditoria {
	const vaga = Number(/(\d+)$/.exec(vila)?.[1] ?? Number.NaN);
	return (golem, de, ate) => {
		const n = /^Golem(\d*)$/.exec(golem);
		if (!n || Number.isNaN(vaga)) return undefined;
		try {
			const gestos = gestosDe(vaga + Number(n[1] || 1) - 1), fim = statSync(arquivo).mtimeMs, a = instanteDe(de, fim), b = a + (ate - de + 1) * 1000;
			const t = temposEntre(passosDe(vaga, golem), a, b), ativo = emMovimento(t);
			// Fora do que ela cobre, a falta de blocos não prova nada.
			const cobre = gestos.length > 0 && gestos[0]!.quando <= a && gestos.at(-1)!.quando >= a;
			if (!cobre && ativo === undefined) return undefined;
			return { ...trabalhoEm(cobre ? gestos : [], a, b), ...(ativo === undefined ? {} : { caminho: { andando: t.andando, esperando: t.esperando, parado: t.parado, andou: t.andou, ativo } }) };
		} catch { return undefined; }
	};
}

const guardar = (vs: readonly Visto[]) => { if (vs.length > 0) appendFileSync(ARQUIVO, vs.map((v) => `${JSON.stringify(v)}\n`).join("")); };
const contar = (vs: readonly Visto[]) => { for (const v of vs) dizer(v.procede ? `ERRO [${v.gravidade}] ${v.vila} ${v.golem}, ${v.caso} (${v.chave}): ${v.erro}\n    causa: ${v.causa}\n    regra: ${v.regra}` : `recusado ${v.vila} ${v.golem}, ${v.caso}: ${v.erro} (${v.causa})`); };
const visto = (c: Conferido, vila: string): Visto => ({ ...c, quando: new Date().toISOString(), vila });
/** Sem quem confira, o que o vigia disse fica valendo. */
const semConferir = ({ conhecido, ...a }: Apontamento): Conferido => ({ ...a, procede: true, chave: conhecido || `${a.caso}: ${a.erro.slice(0, 50)}`, causa: "", regra: "" });
/** O mesmo caso do mesmo Golem em pedaços vizinhos é a mesma história: vai só a pior. */
const semRepetir = (suspeitas: readonly Apontamento[]) => [...Map.groupBy(suspeitas, (s) => `${s.caso} ${s.golem.split(",")[0]}`).values()].map((g) => g.toSorted((a, b) => b.gravidade - a.gravidade)[0]!);
const conferir = async (vila: string, estado: readonly string[], linhas: readonly string[], suspeitas: readonly Apontamento[], auditoria: Auditoria) => {
	if (values["sem-fiscal"]) return suspeitas.map((s) => visto(semConferir(s), vila));
	const chaves = fila(guardados()).map((c) => c.chave).slice(0, 40);
	return (await cerebro.conferirVigia({ vila, estado, contas: contas(linhas, auditoria), chaves, diario: oQueInteressa(enxugar(linhas), suspeitas), auditoria: suspeitas.map((s) => auditoriaDe(s, linhas, auditoria)) }, suspeitas)).map((c) => visto(c, vila));
};

interface Resultado { minutos: number; obras: string; mortes: Record<string, number>; armadura: string; monstrosNaVila: { ultimaMeiaHora: number }; itensLargados: { agora: number }; mochilaCheia: string; devolvidas: Record<string, number>; baus: { misturados: number; espalhados: unknown[] }; camas: string[] }
/** O que o diário não traz: a medida que o ensaio grava a cada cinco minutos e os relatórios da IA de socorro. */
function andamento(vaga: string, desde: number): string[] {
	const pasta = join(TESTE, `ensaio-${vaga}`), saida: string[] = [];
	try {
		const a = join(pasta, "resultado.json"), r = JSON.parse(readFileSync(a, "utf8")) as Resultado;
		if (Date.now() - statSync(a).mtimeMs < 10 * MINUTO) saida.push(`medido aos ${r.minutos} minutos: ${r.obras} obras; armadura ${r.armadura}; mortes ${JSON.stringify(r.mortes)}; monstros na vila ${r.monstrosNaVila.ultimaMeiaHora}; itens no chão ${r.itensLargados.agora}; mochila cheia ${r.mochilaCheia} do tempo; baús misturados ${r.baus.misturados}, espalhados ${r.baus.espalhados.length}; camas: ${r.camas.join(", ")}; serviços devolvidos: ${Object.entries(r.devolvidas).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([s, n]) => `${s} ${n}×`).join(", ")}`);
	} catch { /* Ainda não mediu, ou está gravando. */ }
	for (const golem of existsSync(pasta) ? readdirSync(pasta).filter((p) => /^golem\d*$/.test(p)) : []) {
		for (const r of lerRelatorios(join(pasta, golem, "socorros.jsonl")).filter((x) => Date.parse(x.quando) >= desde).slice(-3)) {
			saida.push(`socorro da IA, ${local(r.quando)}, ${r.golem} em "${r.servico.slice(0, 80)}": ${r.problema.slice(0, 120)}. Fez: ${r.rodadas.flatMap((x) => x.gestos.map((g) => `${g.gesto.tipo} (${g.deu.slice(0, 40)})`)).slice(0, 8).join(", ") || "nada"}. Fim: ${r.desfecho}, ${r.segundos} s. Ela diz que falta no código: ${r.codigo.slice(0, 260)}`);
		}
	}
	return saida;
}
const servicos = (linhas: readonly string[]) => [...Map.groupBy(linhas.filter((l) => /\[chefe\].* fica com: /.test(l)), (l) => /(\S+) fica com/.exec(l)![1]!).values()].map((g) => g.at(-1)!.replace(/^.*\[chefe\]\s*/, ""));

/** Quem trabalhava calado não é acusado: sai na tela e não na fila. */
function tirarTrabalhador(vila: string, erros: readonly Apontamento[], linhas: readonly string[], auditoria: Auditoria): { ficam: Apontamento[]; faltouDizer: Apontamento[] } {
	const r = semTrabalhador(erros, linhas, auditoria);
	for (const e of r.faltouDizer) dizer(`${vila} ${e.golem}: faltou dizer no diário, mas trabalhava (${auditoriaDe(e, linhas, auditoria)}): ${e.erro}`);
	return r;
}

class Vila {
	readonly nome: string;
	readonly #arquivo: string;
	#lido = 0;
	/** A primeira linha: diz se ainda é o mesmo teste. */
	#comeco = "";
	#notas = "";
	/** O diário já lido, para as contas e para o fiscal. */
	#tudo: string[] = [];
	#novas: string[] = [];
	#suspeitas: Apontamento[] = [];
	#recusadas: string[] = [];
	#fiscal = 0;
	#olhada = Date.now();
	readonly #auditoria: Auditoria;
	constructor(nome: string, arquivo: string) { this.nome = nome; this.#arquivo = arquivo; this.#auditoria = auditoriaDaVila(nome, arquivo); }

	/** Só o que entrou desde a última vez. */
	ler(): void {
		const tamanho = statSync(this.#arquivo, { throwIfNoEntry: false })?.size ?? 0;
		// O teste recomeçou: o diário é outro.
		if (tamanho < this.#lido) [this.#lido, this.#notas, this.#novas, this.#tudo, this.#suspeitas] = [0, "O teste acabou de ser reaberto.", [], [], []];
		if (tamanho === this.#lido) return;
		const inteiro = readFileSync(this.#arquivo).subarray(0, tamanho);
		if (this.#lido === 0) {
			this.#comeco = inteiro.subarray(0, 300).toString("latin1").split("\n")[0]!;
			const antes = posicoes[this.nome];
			if (antes?.comeco === this.#comeco && antes.ate <= tamanho) {
				this.#lido = antes.ate;
				this.#tudo = diarioLimpo(inteiro.subarray(0, antes.ate).toString("utf8").split("\n"));
			}
		}
		// Em bytes: a letra acentuada partida ao meio fica para a próxima, com a linha dela.
		const novo = inteiro.subarray(this.#lido), fim = novo.lastIndexOf(10) + 1;
		this.#lido += fim;
		this.#novas.push(...diarioLimpo(novo.subarray(0, fim).toString("utf8").split("\n")));
	}

	/** Diário parado não gasta; poucas linhas esperam juntar. */
	get temOQueVer(): boolean {
		return this.#novas.length > 0 && (enxugar(this.#novas).length >= POUCAS || Date.now() - this.#olhada > QUIETO);
	}

	async olhar(): Promise<void> {
		const desde = this.#olhada, novas = this.#novas, ate = this.#lido;
		// Chegou atrasada a um diário comprido: o começo só entra como passado.
		const partes = pedacos(novas), ver = partes.slice(-2);
		this.#tudo.push(...partes.slice(0, -2).flat());
		this.#novas = [];
		this.#olhada = Date.now();
		for (const [i, parte] of ver.entries()) {
			try {
				await this.#olharParte(parte, andamento(this.nome, desde - 5 * MINUTO));
			} catch (e) {
				// O que não foi visto volta: a IA pode ter caído só por um instante.
				this.#novas = [...ver.slice(i).flat(), ...this.#novas];
				throw e;
			}
		}
		posicoes[this.nome] = { comeco: this.#comeco, ate };
		writeFileSync(POSICOES, JSON.stringify(posicoes));
	}

	async #olharParte(parte: readonly string[], medido: readonly string[]): Promise<void> {
		const comeco = Date.now(), tudo = [...this.#tudo, ...parte], antes = guardados(), causas = fila(antes).slice(0, 25), diario = enxugar(parte);
		const estado = [...servicos(tudo), ...tudo.filter((l) => l.includes("resumo: ")).slice(-1), ...medido];
		const ja = [...causas.map((c) => `${c.chave}: ${semNumeros(c.exemplo.erro)}`), ...this.#suspeitas.map((s) => `em-conferencia: ${s.erro}`), ...this.#recusadas.slice(-8).map((t) => `nao-e-erro: ${t}`)];
		const r = await cerebro.vigiar({ vila: this.nome, estado, contas: contas(recentes(tudo, LINHAS_DAS_CONTAS), this.#auditoria), notas: this.#notas, ja, diario });
		this.#notas = r.notas;
		this.#tudo = tudo.slice(-4000);
		const { ficam, faltouDizer } = tirarTrabalhador(this.nome, r.erros, tudo, this.#auditoria);
		this.#recusadas.push(...faltouDizer.map((e) => e.erro));
		const { novos, deNovo: vistas } = separar(ficam, causas);
		const deNovo = vistas.filter(({ causa: c }) => !antes.some((a) => a.chave === c.chave && a.vila === this.nome && comeco - Date.parse(a.quando) < MESMA_VEZ))
			.map(({ erro }) => erro);
		// O já conhecido também passa pelo fiscal: a causa copiada do exemplo era de outra vila e de outra hora.
		this.#suspeitas.push(...novos, ...deNovo);
		dizer(`${this.nome}: ${diario.length} linhas em ${((Date.now() - comeco) / 1000).toFixed(0)} s; ${novos.length === 0 ? "nada novo" : `${novos.length} a conferir: ${novos.map((n) => `${n.golem}, ${n.caso}`).join("; ")}`}${deNovo.length > 0 ? `; de novo: ${deNovo.map((d) => d.conhecido).join(", ")}` : ""}`);
	}

	async fiscalizar(): Promise<void> {
		if (this.#suspeitas.length === 0 || Date.now() - this.#fiscal < ENTRE_FISCAIS) return;
		this.#fiscal = Date.now();
		const conferidos = await conferir(this.nome, [...servicos(this.#tudo), ...andamento(this.nome, Date.now() - 20 * MINUTO)], recentes(this.#tudo, 20 * 60), semRepetir(this.#suspeitas), this.#auditoria);
		this.#suspeitas = [];
		this.#recusadas.push(...conferidos.filter((c) => !c.procede && !c.semTrecho).map((c) => `${c.erro} (${c.causa})`));
		guardar(conferidos);
		contar(conferidos);
	}
}
const gasto = () => { const g = cerebro.gasto(); return `US$ ${g.hora.toFixed(3)} nesta hora, ${g.vidaPropriaDia.toFixed(3)} de ${g.tetos.vidaPropriaDia} no dia, ${g.chamadas} chamadas`; };

if (values.diario) {
	for (const arquivo of values.diario) {
		const vila = basename(arquivo, ".log"), linhas = diarioLimpo(readFileSync(resolve(arquivo), "utf8").split("\n")), partes = pedacos(linhas), achados: Apontamento[] = [], comeco = Date.now(), auditoria = auditoriaDaVila(vila, resolve(arquivo));
		dizer(`${vila}: ${enxugar(linhas).length} linhas enxutas em ${partes.length} pedaços`);
		// Aos pedaços e três de cada vez: aqui ninguém espera o jogo andar.
		let proximo = 0;
		await Promise.all([1, 2, 3].map(async () => {
			while (proximo < partes.length) {
				const i = proximo++, t = Date.now(), ate = partes.slice(0, i + 1).flat();
				try {
					const r = await cerebro.vigiar({ vila, estado: servicos(ate), contas: contas(recentes(ate, LINHAS_DAS_CONTAS), auditoria), notas: "", ja: [], diario: enxugar(partes[i]!) });
					achados.push(...tirarTrabalhador(vila, r.erros, ate, auditoria).ficam);
					dizer(`${vila}, pedaço ${i + 1}: ${((Date.now() - t) / 1000).toFixed(0)} s, ${r.erros.length} apontados`);
				} catch (e) {
					dizer(`${vila}, pedaço ${i + 1}: sem IA: ${(e as Error).message}`);
				}
			}
		}));
		const vistos = achados.length > 0 ? await conferir(vila, [], linhas, semRepetir(achados), auditoria) : [];
		guardar(vistos);
		contar(vistos);
		dizer(`${vila}: ${vistos.filter((v) => v.procede).length} procedem de ${vistos.length}, em ${((Date.now() - comeco) / 1000).toFixed(0)} s; ${gasto()}`);
	}
	process.exit(0);
}

const vilas = new Map<string, Vila>();
const vagas = () => (positionals.includes("todas")
	? readdirSync(DIARIOS).flatMap((a) => { const m = /^ensaio-(\d+)\.log$/.exec(a); return m && Date.now() - statSync(join(DIARIOS, a)).mtimeMs < 5 * MINUTO ? [m[1]!] : []; }) : positionals);
const PORHORA = cerebro.gasto().tetos.vidaPropriaDia / Number(values.horas);
let aviso = "";
const avisar = (t: string) => { if (t && t !== aviso) dizer(t); aviso = t; };
if (positionals.length === 0) throw new Error("diga as vagas, ou `todas`");
dizer(`vigiando ${positionals.join(", ")}; perto de US$ ${PORHORA.toFixed(2)} por hora`);
for (let volta = 1; ; volta++) {
	if (volta % 15 === 0) dizer(gasto());
	for (const n of vagas()) if (!vilas.has(n)) { vilas.set(n, new Vila(n, join(DIARIOS, `ensaio-${n}.log`))); dizer(`${n}: começo a olhar`); }
	const erros = (await Promise.all([...vilas.values()].map(async (v) => {
		try {
			v.ler();
			if (v.temOQueVer) await v.olhar();
			await v.fiscalizar();
			return "";
		} catch (e) {
			// Um arquivo preso ou a IA fora do ar não podem acabar com uma vigia de horas.
			return e instanceof SemIA ? `vigia sem IA: ${e.motivo} (${e.message})` : `vigia tropeçou em ${v.nome}: ${(e as Error).message}`;
		}
	}))).filter(Boolean);
	// Perto do que cabe por hora ela olha mais espaçado, em vez de ficar cega até a hora virar. Quem corta mesmo é o teto.
	const calma = Math.max(1, Math.min(3, 4 * cerebro.gasto().hora / PORHORA - 2));
	avisar(erros[0] ?? "");
	await esperar(Number(values.cada) * 1000 * calma);
}
