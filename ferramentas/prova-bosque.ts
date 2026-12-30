/**
 * Prova do bosque da vila no jogo: o plano sai do relevo do mundo, um Golem o planta no morro, as árvores crescem, ele corta,
 * replanta e, vendo no caminho uma espécie que falta, traz a muda dela.
 *
 *   node ferramentas/prova-bosque.ts --vaga 205 --semente 401
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chaoDoLote, type Obra, planejarVila, raioDaVila } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { avancarObra, type Campo, ContextoVivo, cuidarDoBosque, irPara, lerRelevo, Oportunidades, pesDoBosque, Reflexos, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { ate, MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "205" }, semente: { type: "string", default: "401" }, em: { type: "string", default: "0,0" }, minutos: { type: "string", default: "25" }, voltas: { type: "string", default: "3" }, nova: { type: "string", default: "spruce" } } });
const pasta = join(TESTE, "bosque"), nome = `bosque-${values.semente}`;
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: nome, jogadores: [], donos: [] });
const comeco = Date.now(), fim = comeco + Number(values.minutos) * 60_000;
let falhas = 0;
const conferir = (ok: boolean, t: string) => { if (!ok) falhas++; const l = `${ok ? "✔" : "✖"} ${t} (${((Date.now() - comeco) / 60_000).toFixed(1)} min)`; console.log(l); m.anotar(l); };

try {
	await esperar(4_000);
	const [cx, cz] = values.em.split(",").map(Number) as [number, number];
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule log_admin_commands false", "time set day", "kill @e[type=!player]", `forceload add ${cx} ${cz}`);
	const levar = (x: number, z: number) => ate(60, async () => {
		m.comando(`execute positioned ${x} ~ ${z} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`);
		await esperar(1_000);
		const q = await m.posicao("Golem");
		return Math.hypot(q.x - x, q.z - z) < 8;
	}, 1_000);
	if (!await levar(cx, cz)) throw new Error(`não cheguei a ${cx} ${cz}`);
	await esperar(12_000);
	const memoria = new Memoria(":memory:");
	const ctx = new ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	const e = await m.corpo.estado(), centro = { x: Math.floor(e.x), y: Math.floor(e.y), z: Math.floor(e.z) };
	const relevo = await lerRelevo(ctx, centro, Math.max(72, raioDaVila(4)), 30, 24);
	const casas = Array.from({ length: 4 }, () => ({ estilo: "cabana" as const }));
	const vila = planejarVila({ casas, uteis: [{ modelo: "armazem" }, { campo: "plantacao" }, { campo: "bosque" }], madeira: "oak", centro, dimensao: "overworld" }, relevo);
	const l = vila.lotes.find((x) => x.tipo === "bosque");
	if (!l?.projeto || !l.origem) throw new Error("o plano saiu sem bosque");
	const alturas = l.projeto.blocos.filter((b) => b.estado === "dirt").map((b) => b.y);
	conferir(l.solto === true && alturas.length >= 12, `bosque ${l.area.largura} por ${l.area.fundo} em ${l.area.x} ${l.y} ${l.area.z}: ${alturas.length} árvores, o chão varia ${Math.max(...alturas) - Math.min(...alturas)} blocos`);
	const o = { id: l.id + 1, dono: "", nomeDoDono: "", nome: l.nome, pedido: { campo: "bosque" }, fase: "erguendo", desenho: "estilo", perto: centro, dimensao: vila.dimensao, projeto: l.projeto, origem: l.origem, alicerce: [], chao: chaoDoLote(vila, relevo, l), comecou: Date.now() } as unknown as Campo;
	const contar = async (lugares: readonly Pos[], bloco: string) => {
		m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0", ...lugares.map((p) => `execute if block ${p.x} ${p.y} ${p.z} ${bloco} run scoreboard players add conta prova 1`));
		await esperar(1_000);
		return Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
	};
	m.comando("clear Golem", ...["iron_axe", "iron_shovel", "iron_pickaxe", "cooked_beef 32", "oak_fence 64", "torch 64", "dirt 64", "oak_sapling 4", "birch_sapling 2"].map((i) => `give Golem ${i}`));
	await esperar(2_000);
	for (let r = ""; r !== "pronto" && Date.now() < fim;) try { r = await avancarObra(ctx, o as unknown as Obra, { salvar: () => {}, buscar: async () => {}, produzir: async () => { throw new Error("faltou material"); } } as never); } catch (x) { m.anotar(`obra: ${(x as Error).message}`); await esperar(1_000); }
	const luzes = o.projeto!.blocos.filter((b) => b.estado === "torch").map((b) => ({ x: o.origem!.x + b.x, y: o.origem!.y + b.y, z: o.origem!.z + b.z }));
	conferir(await contar(luzes, "torch") >= luzes.length * 0.95, `lampiões acesos: ${await contar(luzes, "torch")} de ${luzes.length}`);
	const pes = pesDoBosque(o), especies = ["oak", "birch", "spruce", "jungle", "acacia", "cherry"];
	const cuidar = async (comecando = false) => {
		for (let i = 0; i < 6 && Date.now() < fim; i++) try { if (await cuidarDoBosque(ctx, o, { salvar: () => {}, avancar: async () => { throw new Error("faltou muda"); } } as never, comecando) === "pronto") return true; } catch (x) { m.anotar(`cuidar: ${(x as Error).message}`); await esperar(1_000); }
		return false;
	};
	conferir(await cuidar(true) && await contar(pes, "#saplings") >= 6, `mudas no chão ao começar: ${await contar(pes, "#saplings")} (${await contar(pes, "oak_sapling")} de carvalho, ${await contar(pes, "birch_sapling")} de bétula)`);
	const toras = async () => { let n = 0; for (const x of especies) n += await m.quantos("Golem", `${x}_log`); return n; };
	const relevoEm = (p: { x: number; z: number }) => {
		const c = relevo.colunas[(p.z - relevo.z) * relevo.largura + p.x - relevo.x];
		return p.x >= relevo.x && p.x < relevo.x + relevo.largura ? c && c.y + 1 : undefined;
	};
	const foto = async (qual: string) => {
		const eu = await m.posicao("Golem"), c = { x: l.area.x + l.area.largura / 2, z: l.area.z + l.area.fundo / 2 };
		m.comando("time set noon", "gamemode spectator Golem", `tp Golem ${c.x + l.area.largura * 0.7} ${l.y + 26} ${c.z + l.area.fundo * 0.8} facing ${c.x} ${l.y + 3} ${c.z}`);
		await esperar(6_000);
		await writeFile(join(pasta, `${nome}-${qual}.png`), await m.foto());
		m.comando(`tp Golem ${eu.x} ${eu.y} ${eu.z}`, "gamemode survival Golem", "time set day");
		await esperar(2_000);
	};
	for (let volta = 1; volta <= Number(values.voltas) && Date.now() < fim; volta++) {
		const havia = await contar(pes, "#saplings");
		m.comando("gamerule random_tick_speed 900");
		await ate(60, async () => await contar(pes, "#logs") >= havia, 1_000).catch(() => false);
		m.comando("gamerule random_tick_speed 3");
		const [cresceram, tinha] = [await contar(pes, "#logs"), await toras()];
		await foto(`volta-${volta}`);
		const ok = await cuidar();
		const por: string[] = [];
		for (const x of especies) { const n = await contar(pes, `${x}_sapling`); if (n) por.push(`${n} ${x}`); }
		conferir(ok && cresceram > 0 && await toras() > tinha, `volta ${volta}: ${cresceram} de ${havia} cresceram, cortou deixando ${await contar(pes, "#logs")} em pé (muda nova cresce sozinha enquanto ele corta), toras ${tinha} → ${await toras()}`);
		conferir(await contar(pes, "#saplings") + await contar(pes, "#logs") >= havia, `volta ${volta}: lugares ocupados ${havia} → ${await contar(pes, "#saplings") + await contar(pes, "#logs")} de ${pes.length}; mudas (${por.join(", ")})`);
	}
	// Uma árvore de espécie que o bosque não tem, no caminho dele: ele tira duas mudas dela e as traz.
	{
		const nova = `${values.nova}_sapling`, antes = await contar(pes, nova), la = { x: l.area.x + l.area.largura + 14, z: l.area.z + 4 };
		const folhas = async () => (await m.corpo.varrer(3, [`${values.nova}_leaves`], 200)).achados;
		await irPara(ctx, { x: la.x - 8, y: relevoEm(la) ?? l.y, z: la.z }, { alcance: 5 }).catch((x) => m.anotar(`até perto: ${(x as Error).message}`));
		// Nem todo chão aceita árvore: tenta alguns.
		for (let i = 0; i < 12 && (await folhas()).length === 0; i++) {
			m.comando(`execute positioned ${la.x + (i % 4) * 3} ~ ${la.z + Math.floor(i / 4) * 4} positioned over motion_blocking_no_leaves run fill ~ ~ ~ ~ ~ ~ air replace #replaceable`,
				`execute positioned ${la.x + (i % 4) * 3} ~ ${la.z + Math.floor(i / 4) * 4} positioned over motion_blocking_no_leaves run place feature minecraft:${values.nova} ~ ~ ~`);
			await esperar(1_500);
		}
		const copa = await folhas();
		m.anotar(`árvore nova: ${copa.length} folhas, a mais baixa em y ${Math.min(...copa.map((f) => f.y))}; ele em ${JSON.stringify(await m.posicao("Golem"))}`);
		if (copa[0]) { la.x = copa[0].x; la.z = copa[0].z; }
		const y = relevoEm(la) ?? l.y, oportunidades = new Oportunidades(ctx, { pode: () => true });
		await irPara(ctx, { x: la.x + 5, y, z: la.z + 3 }, { alcance: 4 }).catch((x) => m.anotar(`até a árvore nova: ${(x as Error).message}`));
		for (let i = 0; i < 40 && await m.quantos("Golem", nova) === 0; i++) { if (await oportunidades.ver()) await oportunidades.pegar(); await esperar(1_000); }
		conferir(await m.quantos("Golem", nova) > 0, `tirou ${await m.quantos("Golem", nova)} mudas de ${values.nova} no caminho`);
		// Há lugar vago para ela.
		m.comando(...pes.slice(0, 3).map((p) => `setblock ${p.x} ${p.y} ${p.z} air`));
		await cuidar();
		conferir(await contar(pes, nova) > antes, `mudas de ${values.nova} no bosque: ${antes} → ${await contar(pes, nova)}`);
		await foto("nova");
	}
	await irPara(ctx, { x: vila.centro.x, y: vila.centro.y + 1, z: vila.centro.z }, { alcance: 4 }).catch((x) => m.anotar(`volta à praça: ${(x as Error).message}`));
	const q = await m.posicao("Golem");
	conferir(Math.hypot(q.x - vila.centro.x, q.z - vila.centro.z) < 8, `voltou andando à praça`);
	await foto("fim");
	conferir(falhas === 0, "tudo certo");
} catch (e) { conferir(false, `parou: ${(e as Error).stack}`); } finally { await m.fechar(); }
process.exit(falhas ? 1 : 0);
