/**
 * Prova da fase 7: ferro completo, do zero, sem raio-X e sem `/kill` nem `/tp`, em um mundo natural com monstros.
 *
 *   node ferramentas/prova-justo.ts --vaga 1 --semente 7 --minutos 90
 *   node ferramentas/prova-justo.ts --vaga 1 --com-comandos     deixa usar /kill e /tp
 *
 * Um fiscal entre o programa e o jogo refaz cada linha de visão por conta própria, confere que todo minério
 * escolhido e cavado já tinha sido visto e compara a conta com a do servidor. O navegador da ponte conhece o
 * terreno e pode cavar um minério no caminho: esses aparecem à parte, pela diferença.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { Fiscal } from "./fiscal.ts";
import { MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "1" }, semente: { type: "string", default: "7" }, minutos: { type: "string", default: "90" },
	"com-comandos": { type: "boolean", default: false },
} });
const META = ["iron_pickaxe", "iron_axe", "iron_sword"];
const FERRO = ["iron_ore", "deepslate_iron_ore"];
const nome = `justo-${values.semente}`;
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, jogadores: [], donos: [], diario: nome });
let ruins = 0;
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t}`; m.anotar(l); console.log(l); };
try {
	await mkdir(join(TESTE, "justo"), { recursive: true });
	m.comando("clear Golem");
	const placares = async () => (await Promise.all(FERRO.map((b) => m.placar("Golem", `minecraft.mined:minecraft.${b}`)))).reduce((s, n) => s + n, 0);
	await placares();
	await esperar(5_000);
	const banco = join(TESTE, "justo", `${nome}.db`);
	for (const fim of ["", "-wal", "-shm"]) await rm(banco + fim, { force: true });
	const memoria = new Memoria(banco);
	const fiscal = new Fiscal(m.corpo);
	const gerente = new Gerente({
		corpo: fiscal, memoria, jogo, donos: [{ nome: "Dono", uuid: uuidOffline("Dono") }], modo: "autonomo", percepcao: "justo", aoVer: fiscal.aoVer,
		comandos: { kill: values["com-comandos"], tp: values["com-comandos"] },
		registrar: (t) => { m.anotar(t); fiscal.lerDiario(t); },
	});
	fiscal.filtrado = gerente.ctx.corpo;
	const inicio = Date.now();
	const minutos = () => (Date.now() - inicio) / 60_000;
	const rodando = gerente.rodar();
	let tem: string[] = [];
	const marcos: Record<string, number> = {};
	try {
		while (minutos() < Number(values.minutos) && tem.length < META.length) {
			await Promise.race([esperar(1_000), rodando]);
			const itens = await tenho(gerente.ctx).catch(() => undefined);
			if (!itens) continue;
			for (const i of ["stone_pickaxe", "raw_iron", ...META]) if (itens.has(i)) marcos[i] ??= Number(minutos().toFixed(1));
			tem = META.filter((i) => itens.has(i));
		}
	} finally {
		gerente.encerrar();
		await rodando;
	}
	await fiscal.terminar();
	const doServidor = await placares();
	const ferros = fiscal.escavados.filter((e) => FERRO.includes(e.id)).length;
	const [cegos, escondidos] = (["às cegas", "ESCONDIDO"] as const).map((c) => fiscal.escavados.filter((e) => e.como === c));
	memoria.soVisto = false;
	const raioX = (["recurso", "bau", "estacao", "mob", "perigo", "estrutura"] as const).flatMap((t) => memoria.todos(t, "overworld")).filter((l) => l.origem === "raio-x");
	linha(tem.length === META.length, `${tem.join(", ") || "nada de ferro"} em ${minutos().toFixed(1)} min, ${gerente.mortes} mortes`);
	linha(fiscal.reprovadas.length === 0, `${fiscal.aprovadas} vistas de minério conferidas por fora, ${fiscal.reprovadas.length} reprovadas ${fiscal.reprovadas.slice(0, 3).join("; ")}`);
	linha(fiscal.escolhasRuins.length === 0, `${fiscal.escolhas} idas até um minério, ${fiscal.escolhasRuins.length} sem ter visto antes ${fiscal.escolhasRuins.slice(0, 3).join("; ")}`);
	linha(escondidos!.length === 0, `${fiscal.escavados.length} minérios cavados: ${cegos!.length} saíram no caminho da galeria, ${escondidos!.length} escolhidos sem ter sido vistos`);
	linha(raioX.length === 0, `${raioX.length} lembranças de raio-X`);
	linha(values["com-comandos"] || fiscal.comandos.length === 0, `comandos usados: ${fiscal.comandos.join(", ") || "nenhum"}`);
	const nota = `ferro: o servidor contou ${doServidor}, o programa pediu ${ferros}; a diferença foi cavada pelo navegador da ponte`;
	m.anotar(nota);
	console.log(nota);
	await writeFile(join(TESTE, "justo", `${nome}.json`), JSON.stringify({ semente: values.semente, minutos: minutos(), mortes: gerente.mortes, tem, marcos, doServidor, escavados: fiscal.escavados, reprovadas: fiscal.reprovadas, escolhasRuins: fiscal.escolhasRuins, comandos: fiscal.comandos }, null, "\t"));
	memoria.fechar();
} catch (e) {
	linha(false, `ERRO ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
process.exit(ruins === 0 ? 0 : 1);
