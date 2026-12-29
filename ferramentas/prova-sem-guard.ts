/**
 * /kill e /tp num mundo sem o golem-guard, como o de um amigo aberto na LAN com comandos liberados. Confere pelo servidor
 * que só valem nele mesmo e até jogadores, e que ele desiste quando o mundo recusa.
 *   node ferramentas/prova-sem-guard.ts --vaga 1
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { comandosDe } from "../apps/golem/src/perfis.ts";
import { ate, MundoDeTeste, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "1" } } });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: "5", jogadores: ["Ana", "Beto"], donos: ["Ana"], diario: "sem-guard", semGuard: true, propriedades: { "level-type": "minecraft\\:flat" } });
let falhas = 0;
const linha = (certo: boolean, texto: string) => { if (!certo) falhas++; console.log(`${certo ? "✔" : "✖"} ${texto}`); m.anotar(`${certo ? "✔" : "✖"} ${texto}`); };
const memoria = new Memoria(":memory:");
const golem = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (t) => m.anotar(t), comandos: comandosDe(false) });
const rodando = golem.rodar();
try {
	const falar = golem.ctx.corpo.falar.bind(golem.ctx.corpo);
	const longe = async (quem: string) => { const [a, b] = [await m.posicao("Golem"), await m.posicao(quem)]; return Math.hypot(a.x - b.x, a.z - b.z); };
	const perdeTudo = () => memoria.guardado<boolean>("perde-tudo-ao-morrer");
	const morrer = async () => { await falar("/kill"); await ate(15, async () => (await m.corpo.estado()).vida <= 0, 50); await ate(20, async () => (await m.corpo.estado()).vida > 0); await esperar(5_000); };
	// No mundo do amigo quem abre a LAN libera os comandos para todos; aqui, o console libera para ele.
	m.comando("gamerule spawn_mobs false", "op Golem", "tp Ana 300 -60 0", "tp Beto 0 -60 300", "give Golem diamond 3");
	// O bastante para ele olhar a própria mochila.
	await esperar(6_000);

	m.jogador("Ana").falar("@golem vem");
	linha(await ate(40, async () => await longe("Ana") < 6, 500), `/tp até Ana, a 300 blocos: ficou a ${(await longe("Ana")).toFixed(1)}`);
	m.jogador("Ana").falar("@golem dá tp no Beto");
	linha(await ate(40, async () => await longe("Beto") < 6, 500), `/tp até Beto: ficou a ${(await longe("Beto")).toFixed(1)}`);

	const antes = { golem: await m.posicao("Golem"), ana: await m.posicao("Ana") };
	for (const c of ["/kill Ana", "/kill @a", "/kill @e", "/tp 0 200 0", "/tp @r", "/tp Ana Beto", "/tp Ana 0 0 0", "/gamemode creative", "/op Ana"]) await falar(c);
	await esperar(2_000);
	const depois = { golem: await m.posicao("Golem"), ana: await m.posicao("Ana") };
	linha(JSON.stringify(antes) === JSON.stringify(depois), "nove comandos proibidos, com o servidor aceitando tudo dele: nada mudou");

	await morrer();
	linha(perdeTudo() === false && (await m.corpo.inventario()).some((p) => p.item === "diamond"), "/kill nele mesmo: renasceu com os itens");
	// De volta para casa: a cama marcada como ponto de renascer, e ele a 400 blocos dela.
	m.comando("setblock 40 -60 41 white_bed[facing=south,part=foot]", "setblock 40 -60 42 white_bed[facing=south,part=head]", "spawnpoint Golem 41 -60 41");
	memoria.guardar("cama", { x: 40, y: -60, z: 41 });
	memoria.guardar("base", { x: 41, y: -60, z: 41, dimensao: "overworld" });
	const mortes = golem.mortes;
	const irParaCasa = async () => {
		m.comando("tp Golem 440 -60 41");
		await esperar(1_500);
		const inicio = Date.now();
		m.jogador("Ana").falar("@golem volta pra base");
		const chegou = await ate(25, async () => { const p = await m.posicao("Golem"); return Math.hypot(p.x - 41, p.z - 41) < 6 && (await m.corpo.estado()).vida > 0; }, 300);
		return { chegou, segundos: (Date.now() - inicio) / 1000 };
	};
	const volta = await irParaCasa();
	linha(volta.chegou && golem.mortes === mortes && (await m.corpo.inventario()).some((p) => p.item === "diamond"), `400 blocos até em casa pelo atalho: ${volta.segundos.toFixed(1)} s, com os itens`);

	// Logo depois de renascer, o jogo ainda não aceita outro comando.
	await esperar(6_000);
	m.comando("gamerule keep_inventory false");
	await morrer();
	linha(perdeTudo() === true, "sem keep inventory: percebeu que ali a morte custa os itens");
	m.comando("tp Golem 440 -60 41");
	await esperar(1_500);
	m.jogador("Ana").falar("@golem volta pra base");
	await esperar(6_000);
	linha((await m.posicao("Golem")).x > 100, "sem keep inventory: volta andando, sem o atalho");
	m.jogador("Ana").falar("@golem para");
	linha(await longe("Ana") > 100 && !(await m.perguntar("data get entity Ana Health", /Ana has the following entity data: ([\d.]+)f/))[1]!.startsWith("0"), "Ana continua viva e no lugar");

	m.comando("deop Golem");
	await esperar(1_000);
	m.jogador("Ana").falar("@golem dá tp em mim");
	linha(await ate(15, () => golem.ctx.comandos?.tp === false), "mundo que recusa /tp: desistiu dele");
	await falar("/kill");
	linha(await ate(8, () => golem.ctx.comandos?.kill === false), "mundo que recusa /kill: desistiu dele");
} catch (e) {
	linha(false, `Error: ${(e as Error).message}`);
} finally {
	golem.encerrar();
	await Promise.race([rodando, esperar(5_000)]);
	await m.fechar();
}
process.exit(falhas === 0 ? 0 : 1);
