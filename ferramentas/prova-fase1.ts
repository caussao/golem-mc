/**
 * Prova da fase 1: em mundos novos, sem nenhum modelo de IA e sem ajuda do servidor, o Golem sai do
 * zero e chega a picareta, machado e espada de ferro, com uma base fechada.
 *
 *   npm run prova:fase1                              10 sementes, 5 mundos por vez
 *   npm run prova:fase1 -- --sementes 7 --minutos 30
 *   npm run prova:fase1 -- --sementes 7 --noite     começa ao anoitecer
 *
 * O diário de cada mundo fica em run/teste/diarios.
 */
import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CorpoMcpFabric } from "@golem/corpo";
import { tenho, tocaFechada } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { abrirClientes, anotarVaga, desligar, esperarNoMundo, fechar, prepararCliente, prepararMundo, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { ligar, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	sementes: { type: "string", default: "1,2,3,4,5,6,7,8,9,10" },
	minutos: { type: "string", default: "30" },
	/** Começa ao anoitecer: o pior caso, sem ferramenta nenhuma e com monstros em volta. */
	noite: { type: "boolean", default: false },
	/** Primeira vaga, quando outra prova já usa as de baixo. */
	vaga: { type: "string", default: "1" },
} });
const sementes = values.sementes.split(",");
const prazo = Number(values.minutos) * 60_000;
const VAGAS = 5;
const PRIMEIRA = Number(values.vaga);
const META = ["iron_pickaxe", "iron_axe", "iron_sword"];

interface Resultado { semente: string; passou: boolean; minutos: number; mortes: number; tem: string[]; base: boolean; erro?: string }

async function jogar(vaga: number, semente: string, jogo: Jogo, corpo: CorpoMcpFabric): Promise<Resultado> {
	const inicio = Date.now();
	const diario = createWriteStream(join(TESTE, "diarios", `semente-${semente}.log`));
	await anotarVaga(vaga, `mundo ${semente}`, `semente-${semente}.log`);
	const banco = join(TESTE, "diarios", `semente-${semente}.db`);
	for (const fim of ["", "-wal", "-shm"]) await rm(banco + fim, { force: true });
	const memoria = new Memoria(banco);
	const minutos = () => (Date.now() - inicio) / 60_000;
	const gerente = new Gerente({
		corpo, memoria, jogo, donos: [{ nome: "Dono", uuid: uuidOffline("Dono") }], modo: "autonomo",
		registrar: (t) => diario.write(`${minutos().toFixed(2).padStart(6)}  ${t}\n`),
	});
	const rodando = gerente.rodar();
	const r: Resultado = { semente, passou: false, minutos: 0, mortes: 0, tem: [], base: false };
	try {
		while (Date.now() - inicio < prazo && !r.passou) {
			// Olha com frequência: ele abre a parede da base ao sair para buscar algo.
			await Promise.race([esperar(500), rodando]);
			const itens = await tenho(gerente.ctx);
			r.tem = META.filter((i) => (itens.get(i) ?? 0) > 0);
			const base = memoria.guardado<{ x: number; y: number; z: number }>("base");
			if (base && !r.base) r.base = await tocaFechada(gerente.ctx, base);
			r.passou = r.base && r.tem.length === META.length;
		}
	} catch (e) {
		r.erro = (e as Error).message;
	}
	gerente.encerrar();
	await rodando.catch((e) => { r.erro = (e as Error).message; });
	r.minutos = minutos();
	r.mortes = gerente.mortes;
	diario.end(`${JSON.stringify(r)}\n`);
	memoria.fechar();
	console.log(`semente ${semente} (vaga ${vaga}): ${r.passou ? "PASSOU" : "não passou"} em ${r.minutos.toFixed(1)} min; mortes ${r.mortes}; ${r.tem.join(", ") || "sem ferro"}; base ${r.base ? "fechada" : "não"}${r.erro ? `; erro: ${r.erro}` : ""}`);
	return r;
}

await mkdir(join(TESTE, "diarios"), { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const resultados: Resultado[] = [];
for (let i = 0; i < sementes.length; i += VAGAS) {
	const lote = sementes.slice(i, i + VAGAS);
	const servidores: ChildProcess[] = [];
	let clientes: ChildProcess | undefined;
	try {
		await Promise.all(lote.map(async (semente, k) => {
			const pasta = await prepararMundo(k + PRIMEIRA, semente);
			servidores.push(await ligar(pasta, () => {}));
		}));
		const pontes = await Promise.all(lote.map((_, k) => prepararCliente(join(TESTE, `mundo${k + PRIMEIRA}`), 25620 + k + PRIMEIRA, 8)));
		console.log(`mundos ${lote.join(", ")} prontos; abrindo os clientes`);
		clientes = abrirClientes(lote.map((_, k) => `Mundo${k + PRIMEIRA}`));
		// Cinco jogos carregando juntos ocupam o processador inteiro e podem derrubar a conexão: joga só depois.
		const entradas = pontes.map((p) => esperarNoMundo(p, "Golem", clientes));
		await Promise.allSettled(entradas);
		if (values.noite) for (const s of servidores) s.stdin!.write("time set 13000\n");
		await esperar(10_000);
		resultados.push(...await Promise.all(lote.map(async (semente, k) => {
			try {
				await entradas[k];
				await esperarNoMundo(pontes[k]!, "Golem", clientes);
				return await jogar(k + PRIMEIRA, semente, jogo, new CorpoMcpFabric(pontes[k]!));
			} catch (e) {
				console.log(`semente ${semente}: ${(e as Error).message}`);
				return { semente, passou: false, minutos: 0, mortes: 0, tem: [], base: false, erro: (e as Error).message };
			}
		})));
	} finally {
		if (clientes) fechar(clientes);
		await Promise.all(servidores.map(desligar));
	}
}
const passaram = resultados.filter((r) => r.passou).length;
await writeFile(join(TESTE, "diarios", "resultado.json"), JSON.stringify(resultados, null, "\t"));
console.log(`\n${passaram} de ${resultados.length} mundos`);
process.exitCode = passaram >= Math.ceil(resultados.length * 0.8) ? 0 : 1;
