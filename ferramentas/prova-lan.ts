/**
 * Prova da LAN: um jogo abre um mundo e o publica como o botão "Abrir para a LAN"; o Golem, sem conta, o
 * acha pelo aviso na rede, entra, obedece e sai. Uns 2 minutos cada parte.
 *
 *   node ferramentas/prova-lan.ts                 todas as partes, uma depois da outra
 *   node ferramentas/prova-lan.ts --so entrar     sem      o jogo do Golem como era antes: ele desiste sozinho
 *                                                 entrar   preparado, em um mundo sem nenhum mod nosso
 *                                                 guard    com o golem-guard no jogo de quem abriu o mundo
 *                                                 contas   um servidor que confere contas continua recusando
 *                                                 programa o programa inteiro, com dois Golems, e o mundo que fecha e volta
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { copyFile, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CorpoMcpFabric, type Ponte } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { CorpoSemGuard } from "../apps/golem/src/limites.ts";
import { comandosDe } from "../apps/golem/src/perfis.ts";
import { chamarPorta } from "../apps/golem/src/cliente.ts";
import { semEconomia } from "../apps/programa/src/economia.ts";
import { OuvinteDaLan, prepararJogoParaLan, recusado, temGuard, uuidDoDono } from "../apps/programa/src/lan.ts";
import { ate, desligar, fechar, prepararCliente, semGradle, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { ligar, preparar, RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const PARTES = ["sem", "entrar", "guard", "contas", "programa"] as const;
const { values } = parseArgs({ options: { so: { type: "string" } } });
const partes = values.so?.split(",") ?? [...PARTES];
const DONO = join(TESTE, "lan-dono");
const GOLEM = join(TESTE, "lan-golem");
const [PORTA_LAN, PONTE_DONO, PONTE_GOLEM, PORTA_CONTAS, PORTA_DE_NOVO] = [25730, 25731, 25732, 25733, 25734];
const inicio = Date.now();
const dizer = (t: string) => console.log(`${((Date.now() - inicio) / 1000).toFixed(0).padStart(4)} s  ${t}`);
const falhas: string[] = [];
const conferir = (nome: string, passou: boolean, detalhe = "") => {
	dizer(`${passou ? "✔" : "✖"} ${nome}${detalhe ? `: ${detalhe}` : ""}`);
	if (!passou) falhas.push(nome);
};

function abrir(pasta: string, nome: string, onde: { endereco: string } | { mundo: string }): ChildProcess {
	const [pronto] = semGradle(["Casa"], { pasta, nome, endereco: "endereco" in onde ? onde.endereco : "" }) ?? [];
	if (!pronto) throw new Error("ligue o programa uma vez antes, para o Gradle preparar o jogo");
	const opcoes = "mundo" in onde ? [...pronto.opcoes.slice(0, -2), "--quickPlaySingleplayer", onde.mundo] : pronto.opcoes;
	const p = spawn(pronto.java.replace(/java\.exe$/, "javaw.exe"), opcoes, { cwd: pasta, stdio: "ignore", env: { ...process.env, SDL_WINDOW_ACTIVATE_WHEN_SHOWN: "0" } });
	semEconomia(p.pid);
	return p;
}

/** Espera ele soltar os arquivos: a parte seguinte usa a mesma pasta. */
async function fecharDeVez(p: ChildProcess): Promise<void> {
	fechar(p);
	await ate(15, () => p.exitCode !== null || p.signalCode !== null);
	await esperar(500);
}

const jogador = (p: Ponte) => p.chamar<{ player: string }>("session.info").then((s) => s.player, () => undefined);

/** Abre o jogo de Ana, com um mundo dela, e o publica. */
async function abrirMundo(comGuard: boolean, porta = PORTA_LAN, continuar = false): Promise<{ jogo: ChildProcess; ponte: Ponte; comando: (c: string) => Promise<string> }> {
	const modelo = join(TESTE, "servidor", "world");
	if (!existsSync(modelo)) throw new Error(`falta um mundo de teste em ${modelo}`);
	for (const p of [...(continuar ? [] : ["saves"]), "mods", "config"]) await rm(join(DONO, p), { recursive: true, force: true });
	await mkdir(join(DONO, "saves"), { recursive: true });
	if (!continuar) await cp(modelo, join(DONO, "saves", "mundo"), { recursive: true });
	const ponte = await prepararCliente(DONO, PONTE_DONO, 6);
	if (comGuard) {
		const libs = join(RAIZ, "mods", "golem-guard", "build", "libs");
		const jar = (await readdir(libs)).find((f) => /^golem-guard-[\d.]+\.jar$/.test(f))!;
		await copyFile(join(libs, jar), join(DONO, "mods", jar));
		await writeFile(join(DONO, "config", "golem-guard.json"), JSON.stringify({ golems: [uuidOffline("Golem")], owners: [uuidOffline("Ana")], killCooldownSeconds: 0, tpCooldownSeconds: 0 }));
	}
	const jogo = abrir(DONO, "Ana", { mundo: "mundo" });
	const comando = async (c: string) => (await ponte.chamar<{ output: string[] }>("command.run", { command: c })).output.join("\n");
	if (!await ate(180, async () => await jogador(ponte) === "Ana", 500)) { fechar(jogo); throw new Error("o mundo de Ana não abriu"); }
	await comando(`publish false ${porta}`);
	for (const c of ["gamerule keep_inventory true", "gamerule spawn_mobs false", "time set day", "gamemode creative Ana"]) await comando(c);
	return { jogo, ponte, comando };
}

async function comGolem(preparado: boolean, endereco: string, depois: (ponte: Ponte, motivo: Awaited<ReturnType<typeof recusado>>) => Promise<void>): Promise<void> {
	await rm(join(GOLEM, "logs"), { recursive: true, force: true });
	for (const p of ["mods", "config"]) await rm(join(GOLEM, p), { recursive: true, force: true });
	const ponte = await prepararCliente(GOLEM, PONTE_GOLEM, 6);
	if (preparado) await prepararJogoParaLan(GOLEM);
	const jogo = abrir(GOLEM, "Golem", { endereco });
	try {
		let motivo: Awaited<ReturnType<typeof recusado>>;
		await ate(180, async () => await jogador(ponte) === "Golem" || (motivo = await recusado(ponte, GOLEM)) !== undefined, 500);
		await depois(ponte, motivo);
	} finally {
		await fecharDeVez(jogo);
	}
}

async function naLan(quais: readonly string[], comGuard: boolean): Promise<void> {
	const ouvinte = new OuvinteDaLan();
	let dono: Awaited<ReturnType<typeof abrirMundo>> | undefined;
	try {
		dono = await abrirMundo(comGuard);
		const { ponte: daAna, comando } = dono;
		await ate(10, () => ouvinte.mundos().some((m) => m.endereco.endsWith(`:${PORTA_LAN}`)));
		const mundo = ouvinte.mundos().find((m) => m.endereco.endsWith(`:${PORTA_LAN}`));
		conferir("achou o mundo pelo aviso", mundo?.endereco === `127.0.0.1:${PORTA_LAN}` && mundo.daqui, JSON.stringify(mundo));
		const endereco = mundo?.endereco ?? `127.0.0.1:${PORTA_LAN}`;
		if (quais.includes("sem")) await comGolem(false, endereco, async (p, motivo) => conferir("sem preparar, o jogo do Golem desiste", await jogador(p) === undefined && motivo !== undefined, motivo?.frase));
		if (quais.includes("entrar") || comGuard) await comGolem(true, endereco, async (p, motivo) => {
			conferir("preparado, o Golem entra", await jogador(p) === "Golem", motivo?.frase);
			if (motivo) return;
			await p.conferir("Golem");
			await comando("execute at Golem run tp Ana ~3 ~ ~");
			await esperar(2_000);
			const guard = await temGuard(p);
			conferir(comGuard ? "percebe o guard" : "percebe que não há guard", guard === comGuard);
			const uuid = await uuidDoDono(p, "Ana");
			conferir("acha o UUID do dono", uuid === uuidOffline("Ana"), uuid);
			if (comGuard) await comandos(p, comando);
			else await obedece(p, daAna, comando, uuid ?? uuidOffline("Ana"));
		});
		await ate(10, async () => /Golem left the game/.test(await readFile(join(DONO, "logs", "latest.log"), "utf8")));
		conferir("saiu do mundo", !(await comando("list")).includes("Golem"));
	} finally {
		ouvinte.fechar();
		if (dono) await fecharDeVez(dono.jogo);
	}
}

const onde = async (comando: (c: string) => Promise<string>, quem: string) => (/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/.exec(await comando(`data get entity ${quem} Pos`)) ?? []).slice(1).map(Number);
const longe = async (comando: (c: string) => Promise<string>) => { const [a, b] = [await onde(comando, "Ana"), await onde(comando, "Golem")]; return Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!); };

async function obedece(p: Ponte, daAna: Ponte, comando: (c: string) => Promise<string>, uuid: string): Promise<void> {
	const memoria = new Memoria(":memory:");
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const gerente = new Gerente({ corpo: new CorpoSemGuard(new CorpoMcpFabric(p)), memoria, jogo, donos: [{ nome: "Ana", uuid }], modo: "ajudante", comandos: comandosDe(false), registrar: () => undefined });
	gerente.avisos((a) => { if (a.tipo === "fala") dizer(`  Golem: ${a.texto}`); });
	const rodando = gerente.rodar();
	const pedir = (frase: string) => { dizer(`  Ana: ${frase}`); return daAna.chamar("chat.send", { message: `@golem ${frase}` }); };
	try {
		await esperar(1_500);
		// O mundo copiado traz o inventário de outras provas.
		await comando("clear Golem");
		await comando("execute at Golem positioned ~18 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
		await esperar(1_000);
		const antes = await longe(comando);
		await pedir("vem");
		conferir("obedece \"vem\"", await ate(45, async () => await longe(comando) < 5, 500) && antes > 10, `de ${antes.toFixed(0)} para ${(await longe(comando)).toFixed(0)} blocos`);
		const terras = async () => Number(/Found (\d+)/.exec(await comando("clear Golem minecraft:dirt 0"))?.[1] ?? 0);
		await comando("clear Golem");
		conferir("começa sem terra", await terras() === 0);
		await pedir("pega 3 terras");
		conferir("obedece \"pega 3 terras\"", await ate(60, async () => await terras() >= 3, 500), `${await terras()} terras`);
	} finally {
		await gerente.encerrar();
		await rodando;
		memoria.fechar();
	}
}

/** As mesmas travas do servidor valem no mundo aberto pelo jogo. */
async function comandos(p: Ponte, comando: (c: string) => Promise<string>): Promise<void> {
	const resposta = async (c: string) => {
		const { ultimo } = await p.eventos(0, []);
		await p.chamar("chat.send", { message: c });
		let texto = "";
		await ate(5, async () => (texto = (await p.eventos(ultimo, ["system_message"])).eventos.map((e) => String(e.data.text)).filter((t) => t.startsWith("[golem-guard]")).join(" ")) !== "");
		return texto;
	};
	await comando("execute at Golem positioned ~40 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
	const tp = await resposta("/tp Ana");
	conferir("/tp até o dono", /ok: \/tp Ana/.test(tp) && await longe(comando) < 3, tp);
	for (const c of ["/tp 0 100 0", "/kill Ana", "/gamemode creative", "/give Golem diamond"]) {
		const r = await resposta(c);
		conferir(`${c} é negado`, /negado/.test(r), r);
	}
	// Quem acabou de entrar fica protegido por um instante.
	await esperar(3_000);
	const kill = await resposta("/kill");
	conferir("/kill nele mesmo", /ok: \/kill/.test(kill), kill);
}

/** O que liberamos é só o jogo do Golem tentar: um servidor que confere contas não muda. */
async function contas(): Promise<void> {
	const pasta = join(TESTE, "lan-servidor");
	const modelo = join(TESTE, "servidor");
	await mkdir(pasta, { recursive: true });
	for (const p of ["versions", "libraries", ".fabric"]) if (!existsSync(join(pasta, p)) && existsSync(join(modelo, p))) await cp(join(modelo, p), join(pasta, p), { recursive: true });
	await rm(join(pasta, "server.properties"), { force: true });
	await preparar({ pasta, golems: [], propriedades: { ...SERVIDOR_REAL.propriedades, "online-mode": "true", "white-list": "false", "enforce-whitelist": "false", "server-port": String(PORTA_CONTAS), "level-type": "minecraft:flat", "view-distance": "4" } });
	await copyFile(join(SERVIDOR_REAL.pasta, "eula.txt"), join(pasta, "eula.txt"));
	const servidor = await ligar(pasta, () => undefined, semEconomia);
	try {
		await comGolem(true, `127.0.0.1:${PORTA_CONTAS}`, async (p, motivo) => conferir("um servidor que confere contas recusa", await jogador(p) === undefined && motivo?.conta === true, motivo?.frase));
	} finally {
		await desligar(servidor);
	}
}

/** O que a pessoa faz na janela, pela mesma porta que ela usa. */
async function programa(): Promise<void> {
	const pasta = join(TESTE, "lan-programa");
	await rm(pasta, { recursive: true, force: true });
	const arquivo = join(pasta, "dados", "programa-porta.json");
	type Luz = { estado: string; texto: string };
	type EstadoDaCasa = { mudando?: string; mundo: Luz; golems: { nome: string; jogo: Luz; golem: Luz }[]; chefe?: Luz };
	const pedir = <T = unknown>(rota: `GET /${string}` | `POST /${string}`, corpo?: unknown) => chamarPorta<T>(arquivo, rota, corpo, 60_000);
	const estado = () => pedir<EstadoDaCasa>("GET /estado");
	const resumo = (e: EstadoDaCasa) => e.golems.map((g) => `${g.nome}: jogo ${g.jogo.estado}, golem ${g.golem.estado}${g.jogo.estado === "erro" ? ` (${g.jogo.texto})` : ""}${g.golem.estado === "erro" ? ` (${g.golem.texto})` : ""}`).join("; ");
	const ligarTudo = async () => {
		await pedir("POST /ligar", {});
		await esperar(1_000);
		await ate(420, async () => (await estado()).mudando === undefined, 1_000);
		const e = await estado();
		conferir("os dois Golems ligaram", e.golems.length === 2 && e.golems.every((g) => g.jogo.estado === "ligado" && g.golem.estado === "ligado"), resumo(e));
	};
	let dono = await abrirMundo(false);
	const p = spawn(process.execPath, [join(RAIZ, "apps/programa/src/main.ts"), "--sem-janela", "--dados", join(pasta, "dados"), "--casa", join(pasta, "casa")], { cwd: RAIZ, stdio: ["ignore", "ignore", "inherit"] });
	const falas: { de: string; texto: string }[] = [];
	let lido = 0;
	const ouvir = async () => {
		const { eventos, ultimo } = await dono.ponte.eventos(lido, ["chat"]);
		lido = ultimo;
		for (const e of eventos) if (/^Golem2?$/.test(String(e.data.sender))) { falas.push({ de: String(e.data.sender), texto: String(e.data.text) }); dizer(`  ${e.data.sender}: ${e.data.text}`); }
	};
	const disse = (de: string, r: RegExp) => ate(30, async () => { await ouvir(); return falas.some((f) => f.de === de && r.test(f.texto)); }, 300);
	const ana = async (frase: string) => { dizer(`  Ana: ${frase}`); await dono.ponte.chamar("chat.send", { message: frase }); };
	try {
		if (!await ate(30, async () => Boolean(await estado()))) throw new Error("o programa não abriu");
		await pedir("POST /dono", { nome: "Ana" });
		await pedir("POST /esconder", { sim: true });
		type Lista = { mundos: { nome: string; endereco: string }[] };
		const achar = async (porta: number) => (await pedir<Lista>("GET /lan")).mundos.find((m) => m.endereco === `127.0.0.1:${porta}`);
		conferir("o mundo aparece sozinho no programa", await ate(15, async () => Boolean(await achar(PORTA_LAN))));
		const mundo = (await achar(PORTA_LAN))!;
		await pedir("POST /lugar", { lan: { nome: mundo.nome, endereco: mundo.endereco } });
		await pedir("POST /golems", { quantos: 2 });
		await ligarTudo();
		for (const n of ["Golem", "Golem2"]) await dono.comando(`clear ${n}`);
		await dono.comando("execute at Golem run tp Ana ~2 ~ ~");
		await dono.comando("execute at Golem run tp Golem2 ~ ~ ~");
		for (const [x, z] of [[6, 0], [0, 6], [-6, 0]]) await dono.comando(`execute at Golem positioned ~${x} ~ ~${z} positioned over motion_blocking_no_leaves run place feature minecraft:oak ~ ~ ~`);
		await esperar(2_000);
		await ouvir();
		await ana("@golem marca aqui como mirante");
		conferir("guardou um lugar", await disse("Golem", /mirante/i));
		falas.length = 0;
		await ana("@golem pega 2 troncos");
		const troncos = async (quem: string) => Number(/Found (\d+)/.exec(await dono.comando(`clear ${quem} #minecraft:logs 0`))?.[1] ?? 0);
		conferir("o primeiro pegou 2 troncos", await ate(150, async () => { await ouvir(); return await troncos("Golem") >= 2; }, 1_000), `Golem ${await troncos("Golem")}, Golem2 ${await troncos("Golem2")}`);
		conferir("o segundo não atendeu ao pedido do primeiro", await troncos("Golem2") === 0 && !falas.some((f) => f.de === "Golem2"));
		await esperar(4_000);
		await ouvir();
		falas.length = 0;
		await dono.comando("execute at Golem2 positioned ~15 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~");
		await ana("@golem2 vem");
		const perto = async () => { const [a, b] = [await onde(dono.comando, "Ana"), await onde(dono.comando, "Golem2")]; return Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!); };
		conferir("o segundo veio", await ate(60, async () => { await ouvir(); return await perto() < 5; }, 500), `a ${(await perto()).toFixed(0)} blocos`);
		conferir("o primeiro não atendeu ao pedido do segundo", !falas.some((f) => f.de === "Golem"));

		// Fecha a janela, como a pessoa faria. À força, só se ela não responder.
		dizer("fechando o mundo de Ana");
		const fechou = Date.now();
		spawnSync("taskkill", ["/PID", String(dono.jogo.pid)], { stdio: "ignore" });
		const avisou = await ate(40, async () => (await estado()).golems.every((g) => g.jogo.estado === "erro"), 500);
		conferir("o programa percebe que o mundo fechou", avisou && (await estado()).golems.every((g) => /fechado/.test(g.jogo.texto)), `em ${((Date.now() - fechou) / 1000).toFixed(0)} s. ${resumo(await estado())}`);
		await ate(30, () => dono.jogo.exitCode !== null);
		await fecharDeVez(dono.jogo);

		dono = await abrirMundo(false, PORTA_DE_NOVO, true);
		lido = 0;
		conferir("o mundo volta em outra porta com o mesmo nome", await ate(15, async () => Boolean(await achar(PORTA_DE_NOVO))) && (await achar(PORTA_DE_NOVO))!.nome === mundo.nome);
		await ligarTudo();
		await ouvir();
		falas.length = 0;
		await ana("@golem onde fica o mirante?");
		conferir("lembra do lugar de antes", await disse("Golem", /mirante.*-?\d+/i));
	} finally {
		await pedir("POST /desligar", {}).catch(() => undefined);
		await ate(60, async () => { const e = await estado(); return e.mudando === undefined && e.golems.every((g) => g.jogo.estado !== "ligado"); }, 1_000);
		await fecharDeVez(p);
		await fecharDeVez(dono.jogo);
	}
}

try {
	for (const p of partes) if (!PARTES.includes(p as never)) throw new Error(`--so aceita ${PARTES.join(", ")}`);
	const normais = partes.filter((p) => p === "sem" || p === "entrar");
	if (normais.length > 0) await naLan(normais, false);
	if (partes.includes("guard")) await naLan([], true);
	if (partes.includes("contas")) await contas();
	if (partes.includes("programa")) await programa();
} catch (e) {
	conferir("a prova chegou ao fim", false, (e as Error).stack);
}
console.log(falhas.length === 0 ? "\n✔ Tudo certo" : `\n✖ Falhou: ${falhas.join("; ")}`);
process.exit(falhas.length === 0 ? 0 : 1);
