/**
 * Prova da fase 5: horas sozinho no modo autônomo, do zero, em um mundo normal com monstros.
 *
 *   node ferramentas/prova-vida.ts --vaga 1 --horas 8
 *
 * Mede o maior tempo parado, se a área que Ana protegeu ficou intacta (quem compara é o servidor), quantas
 * vezes consultou a IA e o que ele conseguiu. A IA é de mentira: propõe projetos prontos e não gasta nada.
 * Com `--config-ia arquivo.json`, o campo "ia" do data/golem.json, é a de verdade quem decide, e GASTA.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { type Cerebro, CerebroClaude, lerConfigIA, SemIA, type Tarefa } from "@golem/cerebro";
import { distancia, dentroDe, protegidas, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { contarODia, diario } from "../apps/golem/src/diario.ts";
import type { Dono } from "../apps/golem/src/fila.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "1" }, semente: { type: "string", default: "77" }, horas: { type: "string", default: "8" }, "config-ia": { type: "string" } } });
const IA_REAL = values["config-ia"] ? JSON.parse(await readFile(values["config-ia"], "utf8")) : undefined;
const HORAS = Number(values.horas);
const RAIO = 12;
const LIMITE_PARADO = 5 * 60_000;
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const ana: Dono = { nome: "Ana", uuid: uuidOffline("Ana") };
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: `vida-${values.vaga}`, jogadores: ["Ana"], donos: ["Ana"] });
let ruins = 0;
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t}`; m.anotar(l); console.log(l); };

const item = (i: string, quantidade: number): Tarefa => ({ tipo: "obter", item: i, quantidade, modo: "ter", entregar: false });
const PROJETOS: { nome: string; tarefas: Tarefa[] }[] = [
	{ nome: "luz para a base", tarefas: [item("torch", 32)] },
	{ nome: "conhecer os arredores", tarefas: [{ tipo: "explorar" }, { tipo: "explorar" }] },
	{ nome: "estoque de ferro", tarefas: [item("iron_ingot", 24), { tipo: "guardar" }] },
	{ nome: "vidro para janelas", tarefas: [item("glass", 16), { tipo: "guardar" }] },
];
let revisoes = 0;
const cerebro: Cerebro = IA_REAL ? deVerdade() : {
	entender: () => Promise.reject(new SemIA("desligada")), mandar: () => Promise.reject(new SemIA("desligada")),
	projetar: () => Promise.reject(new SemIA("desligada")), socorrer: () => Promise.reject(new SemIA("desligada")), conduzir: () => Promise.reject(new SemIA("desligada")),
	rever: async () => ({ pesos: [], metas: [], projeto: PROJETOS[revisoes++ % PROJETOS.length], motivo: "ideia de mentira" }),
	gasto: () => ({ hora: 0, dia: 0, vidaPropriaDia: 0, total: 0, chamadas: revisoes, tetos: { hora: 1, dia: 5, vidaPropriaDia: 2 } }),
};

/** A de verdade, contando as revisões e anotando o que ela decidiu. */
function deVerdade(): Cerebro {
	const c = new CerebroClaude({ config: lerConfigIA({ ...IA_REAL, tetos: { hora: 5, dia: 40, vidaPropriaDia: 40 } }), jogo, arquivoDeGasto: join(TESTE, "vida", `gasto-${values.vaga}.json`), registrar: (t) => m.anotar(t) });
	return {
		entender: (p, s) => c.entender(p, s), mandar: (p, s) => c.mandar(p, s), projetar: (p, s) => c.projetar(p, s), conduzir: (q, s) => c.conduzir(q, s), socorrer: (p, s) => c.socorrer(p, s), gasto: () => c.gasto(),
		rever: async (p, s) => {
			const a = await c.rever(p, s);
			revisoes++;
			m.anotar(`IA decidiu (${p.motivo}): ${JSON.stringify(a)}`);
			return a;
		},
	};
}

await mkdir(join(TESTE, "vida"), { recursive: true });
try {
	await esperar(5_000);
	m.comando("clear Golem");
	await m.placar("Golem", "deathCount").catch(() => 0);
	// A casa da vizinha: uma praça de tijolos com uma casinha, um baú cheio e um cercado com bichos.
	const g = await m.posicao("Golem");
	const c = { x: Math.floor(g.x) + 30, y: Math.floor(g.y) + 1, z: Math.floor(g.z) };
	m.comando(`tp Ana ${c.x} ${c.y + 2} ${c.z}`);
	await esperar(6_000);
	const em = (dx: number, dy: number, dz: number) => `${c.x + dx} ${c.y + dy} ${c.z + dz}`;
	const R = RAIO - 1;
	m.comando(
		`fill ${em(-R, 0, -R)} ${em(R, 8, R)} air`, `fill ${em(-R, -3, -R)} ${em(R, -1, R)} stone_bricks`,
		`fill ${em(-3, 0, -3)} ${em(3, 4, 3)} oak_planks hollow`, `fill ${em(-1, 1, -3)} ${em(1, 2, -3)} glass`, `setblock ${em(0, 0, 3)} oak_door[half=lower]`, `setblock ${em(0, 1, 3)} oak_door[half=upper]`,
		`setblock ${em(2, 0, 0)} chest{Items:[{Slot:0b,id:"minecraft:iron_ingot",count:32},{Slot:1b,id:"minecraft:bread",count:32}]}`, `setblock ${em(-2, 0, 0)} crafting_table`,
		`fill ${em(5, 0, 5)} ${em(10, 0, 10)} oak_fence`, `fill ${em(6, 0, 6)} ${em(9, 0, 9)} air`, `summon cow ${em(7, 0, 7)}`, `summon cow ${em(8, 0, 8)}`,
		`clone ${em(-R, -3, -R)} ${em(R, 8, R)} ${c.x - R} 280 ${c.z - R}`,
	);
	await esperar(2_000);
	const intacta = async (): Promise<boolean> => {
		m.comando("scoreboard objectives add prova dummy", "scoreboard players set igual prova 0", `execute if blocks ${em(-R, -3, -R)} ${em(R, 8, R)} ${c.x - R} 280 ${c.z - R} all run scoreboard players set igual prova 1`);
		await esperar(800);
		return (await m.perguntar("scoreboard players get igual prova", /igual has (\d+) \[/))[1] === "1";
	};
	linha(await intacta(), "a cópia da área serve para comparar");

	const memoria = new Memoria(join(TESTE, "vida", `memoria-${values.vaga}-${Date.now()}.db`));
	// Conta toda tentativa de mexer lá dentro, mesmo a que não der em nada.
	const mexeu: string[] = [];
	const corpo = new Proxy(m.corpo, { get: (alvo, nome) => {
		const f = Reflect.get(alvo, nome);
		if (typeof f !== "function") return f;
		return (...args: unknown[]) => {
			const p = args[0] as { x: number; y: number; z: number };
			if ((nome === "quebrar" || nome === "colocar") && protegidas({ memoria }, "overworld").some((x) => x.dono && dentroDe(x, p))) mexeu.push(`${nome} (${p.x} ${p.y} ${p.z})`);
			return f.apply(alvo, args);
		};
	} });
	const gerente = new Gerente({ corpo, memoria, jogo, donos: [ana], modo: "ajudante", cerebro, registrar: (t) => m.anotar(t) });
	const falas: string[] = [];
	gerente.avisos((a) => { if (a.tipo === "fala") { m.anotar(`disse: ${a.texto}`); falas.push(a.texto); } });
	const rodando = gerente.rodar();
	await esperar(1_000);
	const pedir = async (frase: string) => {
		const antes = falas.length;
		m.anotar(`Ana: ${frase}`);
		m.jogador("Ana").falar(`@golem ${frase}`);
		await ate(15, () => falas.length > antes, 200);
		return falas[antes] ?? "sem resposta";
	};
	linha(/não mexo em nada/.test(await pedir(`protege aqui em ${RAIO} blocos`)), falas.at(-1) ?? "");
	linha(/autônomo/.test(await pedir("modo autônomo")), falas.at(-1) ?? "");

	const inicio = Date.now();
	let marco = { ...(await m.corpo.estado()), itens: "", desde: Date.now(), fazendo: "" };
	const paradas: { minutos: number; onde: string; fazendo: string; descanso: boolean }[] = [];
	const fechar = () => {
		const ms = Date.now() - marco.desde;
		if (ms > 60_000) paradas.push({ minutos: Number((ms / 60_000).toFixed(1)), onde: `${Math.round(marco.x)} ${Math.round(marco.y)} ${Math.round(marco.z)}`, fazendo: marco.fazendo, descanso: /^dormir$|esperar o dia/.test(marco.fazendo) });
	};
	let relatorio = 0;
	const itensDe = async () => tenho({ corpo: m.corpo } as never);
	const resumo = async () => {
		const [e, itens] = [await m.corpo.estado(), await itensDe()];
		const obras = (memoria.guardado<{ ids: number[] }>("obras")?.ids ?? []).map((id) => memoria.guardado<{ nome: string; fase: string; certos?: number; total?: number }>(`obra:${id}`)).map((o) => `${o?.nome} ${o?.fase} ${o?.certos ?? 0}/${o?.total ?? "?"}`);
		return { horas: Number(((Date.now() - inicio) / 3_600_000).toFixed(2)), fazendo: gerente.atividade, vida: Math.round(e.vida), fome: e.fome, mortes: gerente.mortes, onde: `${Math.round(e.x)} ${Math.round(e.y)} ${Math.round(e.z)}`, revisoes, mexeu: mexeu.length,
			maiorParada: Math.max(0, ...paradas.filter((p) => !p.descanso).map((p) => p.minutos)), vestido: await m.corpo.vestido(), obras, itens: Object.fromEntries(itens) };
	};
	await ate(HORAS * 3600, async () => {
		const e = await m.corpo.estado().catch(() => undefined);
		if (!e) return false;
		const itens = JSON.stringify([...await itensDe()]);
		if (distancia(e, marco) > 3 || itens !== marco.itens) {
			fechar();
			marco = { ...e, itens, desde: Date.now(), fazendo: gerente.atividade };
		}
		if (Date.now() - relatorio > 300_000) {
			relatorio = Date.now();
			const r = await resumo();
			console.log(JSON.stringify(r));
			await writeFile(join(TESTE, "vida", `andamento-${values.vaga}.json`), JSON.stringify({ ...r, paradas, mexeu, diario: diario(memoria) }, null, "\t"));
		}
		return false;
	}, 5_000).catch((e) => linha(false, `a prova parou antes da hora: ${(e as Error).message}`));
	fechar();
	const r = await resumo();
	const presas = paradas.filter((p) => !p.descanso);
	const pior = presas.sort((a, b) => b.minutos - a.minutos)[0];
	linha(!presas.some((p) => p.minutos * 60_000 > LIMITE_PARADO), pior ? `maior tempo parado: ${pior.minutos} min em (${pior.onde}), fazendo: ${pior.fazendo}` : "nenhuma parada de mais de 1 min");
	// Ovelha come grama, folha cai e creeper explode: o que conta contra ele é o que ele fez.
	linha(mexeu.length === 0, `área protegida: ele mexeu ${mexeu.length} vezes${await intacta() ? "" : "; o mundo mudou algo ali sozinho"}`);
	linha(r.revisoes <= HORAS * 6 + 30, `${r.revisoes} consultas à IA ${IA_REAL ? "real" : "de mentira"} em ${r.horas} h`);
	console.log(JSON.stringify(r));
	console.log(contarODia(memoria));
	await writeFile(join(TESTE, "vida", `fim-${values.vaga}.json`), JSON.stringify({ ...r, paradas, mexeu, diario: diario(memoria) }, null, "\t"));
	await gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	linha(false, `ERRO ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
process.exit(ruins === 0 ? 0 : 1);
