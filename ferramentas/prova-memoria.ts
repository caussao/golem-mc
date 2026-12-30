/**
 * Prova da memória, em três mundos ao mesmo tempo:
 *  1. explora, "reinicia" (fecha e reabre o banco) e volta a 10 lugares sorteados;
 *  2. alguém esvazia um baú dele: percebe na visita, corrige a memória e usa o outro baú;
 *  3. alguém minera um veio lembrado: percebe na visita e procura em outro lugar.
 *
 *   npm run prova:memoria -- --sementes 1,2,3
 *
 * O console do servidor só entrega os itens do teste e faz o papel de "outra pessoa".
 */
import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { type Corpo, CorpoMcpFabric } from "@golem/corpo";
import {
	type Contexto, ContextoVivo, executarPasso, explorar, Falha, guardarNoBau, irPara, itensDoBau, mais, meusBaus, observar, pes, porBau, Reflexos, serve, tenho,
} from "@golem/habilidades";
import { type Lugar, Memoria } from "@golem/memoria";
import { Jogo, Planejador } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { abrirClientes, anotarVaga, desligar, esperarNoMundo, fechar, prepararCliente, prepararMundo, TESTE } from "./jogo-de-teste.ts";
import { ligar, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { sementes: { type: "string", default: "1,2,3" } } });
const sementes = values.sementes.split(",").slice(0, 3);
/** Vagas 6 a 8, para poder rodar junto com a prova da fase 1. */
const VAGA = 6;
const POLITICA = { reserva: new Map<string, number>() };

async function aindaLa(ctx: Contexto, l: Lugar): Promise<boolean> {
	const blocos = l.dados.blocos as [number, number, number][];
	const lidos = await ctx.corpo.blocos(blocos.map(([x, y, z]) => ({ x, y, z })));
	return lidos.some((b) => b.id === l.chave);
}

async function provar(vaga: number, semente: string, corpo: Corpo, jogo: Jogo, console_: (c: string) => void): Promise<string[]> {
	const erros: string[] = [];
	const diario = createWriteStream(join(TESTE, "diarios", `memoria-${semente}.log`));
	await anotarVaga(vaga, `memória, mundo ${semente}`, `memoria-${semente}.log`);
	const inicio = Date.now();
	const registrar = (t: string) => void diario.write(`${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}  ${t}\n`);
	const dizer = (t: string) => {
		registrar(`== ${t}`);
		console.log(`semente ${semente}: ${t}`);
	};
	const banco = join(TESTE, "diarios", `memoria-${semente}.db`);
	for (const fim of ["", "-wal", "-shm"]) await rm(banco + fim, { force: true });
	let memoria = new Memoria(banco);
	const vivo = () => {
		const c = new ContextoVivo({ corpo, memoria, jogo, registrar });
		c.usarReflexo(new Reflexos(c).agir);
		return c;
	};
	let ctx = vivo();
	// Na vida real ele só explora longe depois de ter picareta. Sem ela, não alcançaria os minérios.
	console_("give Golem minecraft:stone_pickaxe 2");
	await observar(ctx, 6);
	const { dimensao } = await corpo.estado();
	const alcancaveis = () => memoria.todos("recurso", dimensao).filter((l) => !l.esgotado && serve(ctx, l) && ((l.dados.blocos as unknown[]) ?? []).length > 0);
	// Região de muita água tem poucos lugares: anda mais até haver o que sortear.
	for (let i = 0; i < 5 || (i < 15 && alcancaveis().length < 15); i++) await explorar(ctx).catch((e) => { if (!(e instanceof Falha)) throw e; });
	memoria.fechar();

	memoria = new Memoria(banco);
	ctx = vivo();
	const candidatos = alcancaveis();
	dizer(`reabriu a memória com ${memoria.contar()} registros; ${candidatos.length} lugares para sortear`);
	const sorteados = candidatos.map((l) => ({ l, s: Math.random() })).sort((a, b) => a.s - b.s).slice(0, 10).map((x) => x.l);
	let voltou = 0;
	for (const l of sorteados) {
		const daqui = await corpo.estado();
		const longe = Math.hypot(l.x - daqui.x, l.y - daqui.y, l.z - daqui.z);
		registrar(`voltando a ${l.chave} em ${l.x} ${l.y} ${l.z}, a ${Math.round(longe)} blocos`);
		try {
			await irPara(ctx, l, { alcance: 4, prazo: 120 + longe });
			if (await aindaLa(ctx, l)) voltou++;
			else dizer(`${l.chave} não estava em ${l.x} ${l.y} ${l.z}`);
		} catch (e) {
			if (!(e instanceof Falha)) throw e;
			dizer(`${l.chave}: ${e.message}`);
		}
	}
	dizer(`voltou a ${voltou} de ${sorteados.length} lugares`);
	if (voltou < Math.ceil(sorteados.length * 0.9) || sorteados.length < 10) erros.push(`lugares: ${voltou}/${sorteados.length}`);

	// Baú: dois com ferro; o mais perto é esvaziado por outra pessoa.
	console_("spreadplayers ~ ~ 0 1 false Golem");
	await esperar(3000);
	for (const item of ["chest 2", "iron_ingot 20", "stone_pickaxe 1"]) console_(`give Golem minecraft:${item}`);
	await esperar(1000);
	const p = pes(await corpo.estado());
	const lados = [mais(p, 2, 0, 0), mais(p, -2, 0, 0)];
	for (const l of lados) {
		console_(`setblock ${l.x} ${l.y - 1} ${l.z} minecraft:stone`);
		for (const h of [0, 1]) console_(`setblock ${l.x} ${l.y + h} ${l.z} minecraft:air`);
	}
	await esperar(800);
	for (const [i, l] of lados.entries()) {
		await porBau(ctx, l);
		await guardarNoBau(ctx, l, new Map([["iron_ingot", i === 0 ? 10 : 0]]), (item) => item !== "iron_ingot");
	}
	const cheios = meusBaus(ctx, dimensao).filter((b) => itensDoBau(b).get("iron_ingot") === 10).length;
	if (cheios !== 2) erros.push(`baús guardados: ${cheios}/2`);
	const [vazio] = lados;
	for (let i = 0; i < 27; i++) console_(`item replace block ${vazio!.x} ${vazio!.y} ${vazio!.z} container.${i} with minecraft:air`);
	await irPara(ctx, mais(vazio!, 0, 0, 1), { alcance: 1 }).catch(() => undefined);
	await esperar(500);
	const gerente = new Gerente({ corpo, memoria, jogo, donos: [], modo: "ajudante" });
	const planejador = new Planejador(jogo);
	const pedido = { tipo: "ter", item: "iron_ingot", quantidade: 3 } as const;
	const visitados: string[] = [];
	for (let i = 0; i < 4 && ((await tenho(ctx)).get("iron_ingot") ?? 0) < 3; i++) {
		const [passo] = planejador.planejar(pedido, await gerente.situacao(), POLITICA);
		if (passo?.tipo !== "bau") { erros.push(`plano sem baú: ${passo?.tipo}`); break; }
		visitados.push(passo.bau);
		await executarPasso(ctx, passo).catch((e) => { if (!(e instanceof Falha)) throw e; });
	}
	const achado = meusBaus(ctx, dimensao).find((b) => b.x === vazio!.x && b.z === vazio!.z);
	const corrigiu = achado !== undefined && !itensDoBau(achado).has("iron_ingot");
	const pegou = ((await tenho(ctx)).get("iron_ingot") ?? 0) >= 3;
	dizer(`baú esvaziado: visitou ${visitados.length}, corrigiu ${corrigiu ? "sim" : "não"}, pegou no outro ${pegou ? "sim" : "não"}`);
	if (visitados.length !== 2 || !corrigiu || !pegou) erros.push("baú esvaziado");

	// Veio: alguém tira todo o carvão do pedaço lembrado.
	await observar(ctx, 6);
	const e = await corpo.estado();
	const veio = memoria.buscar({ tipo: "recurso", chaves: ["coal_ore"], perto: e, limite: 5 }).find((l) => ((l.dados.blocos as unknown[]) ?? []).length > 0);
	if (!veio) return [...erros, "nenhum carvão lembrado"];
	const cx = Math.floor(veio.x / 16) * 16;
	const cz = Math.floor(veio.z / 16) * 16;
	for (let y = -64; y < 192; y += 64) console_(`fill ${cx} ${y} ${cz} ${cx + 15} ${y + 63} ${cz + 15} minecraft:stone replace minecraft:coal_ore`);
	await esperar(1500);
	await irPara(ctx, veio, { alcance: 12, prazo: 120 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	await observar(ctx, 3);
	const celula = (l: { x: number; z: number }) => `${Math.floor(l.x / 16)},${Math.floor(l.z / 16)}`;
	const depois = memoria.naCelula(dimensao, "recurso", celula(veio)).find((l) => l.chave === "coal_ore");
	const outra = memoria.buscar({ tipo: "recurso", chaves: ["coal_ore"], perto: veio, limite: 1 })[0];
	const marcou = depois?.esgotado === true && outra !== undefined && celula(outra) !== celula(veio);
	await executarPasso(ctx, { tipo: "coletar", item: "coal", quantidade: 1, blocos: ["coal_ore", "deepslate_coal_ore"] });
	const minerou = ((await tenho(ctx)).get("coal") ?? 0) >= 1;
	dizer(`veio minerado por outro: marcou ${marcou ? "sim" : "não"}, minerou em outro lugar ${minerou ? "sim" : "não"}`);
	if (!marcou || !minerou) erros.push("veio minerado");
	memoria.fechar();
	return erros;
}

await mkdir(join(TESTE, "diarios"), { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const servidores: ChildProcess[] = [];
let clientes: ChildProcess | undefined;
let falhas = 0;
try {
	const meus = await Promise.all(sementes.map(async (s, k) => {
		const servidor = await ligar(await prepararMundo(k + VAGA, s, { difficulty: "peaceful" }), () => {});
		servidores.push(servidor);
		return servidor;
	}));
	const pontes = await Promise.all(sementes.map((_, k) => prepararCliente(join(TESTE, `mundo${k + VAGA}`), 25620 + k + VAGA, 8)));
	clientes = abrirClientes(sementes.map((_, k) => `Mundo${k + VAGA}`));
	await Promise.all(sementes.map(async (s, k) => {
		let erros: string[];
		try {
			await esperarNoMundo(pontes[k]!, "Golem", clientes);
			await esperar(3_000);
			erros = await provar(k + VAGA, s, new CorpoMcpFabric(pontes[k]!), jogo, (c) => meus[k]!.stdin!.write(`${c}\n`));
		} catch (e) {
			erros = [(e as Error).message];
		}
		if (erros.length > 0) falhas++;
		console.log(`semente ${s}: ${erros.length === 0 ? "PASSOU" : `FALHOU (${erros.join("; ")})`}`);
	}));
} finally {
	if (clientes) fechar(clientes);
	await Promise.all(servidores.map(desligar));
}
process.exitCode = falhas === 0 ? 0 : 1;
