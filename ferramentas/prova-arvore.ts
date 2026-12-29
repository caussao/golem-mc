/**
 * Cortar madeira como gente: nenhuma árvore fica pela metade, e o machado só se gasta em tronco.
 *
 *   node ferramentas/prova-arvore.ts --vaga 5 --semente 401 --troncos 25
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { coletar, conhecerVeio, contar, ContextoVivo, Reflexos } from "@golem/habilidades";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "5" }, semente: { type: "string", default: "401" }, troncos: { type: "string", default: "25" } } });
const TRONCOS = ["oak_log", "birch_log", "spruce_log", "jungle_log", "acacia_log", "dark_oak_log", "cherry_log", "mangrove_log", "pale_oak_log"];
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, jogadores: [], donos: [], diario: `arvore-${values.vaga}` });
let ok = false;
try {
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "clear Golem", "give Golem iron_axe", "give Golem dirt 32");
	await esperar(4_000);
	const ctx = new ContextoVivo({ corpo: m.corpo, memoria: new Memoria(":memory:"), jogo: await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar")), registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	const [perto] = (await m.corpo.varrer(7, TRONCOS, 200)).achados;
	if (!perto) throw new Error("nenhuma árvore por perto");
	const antes = (await m.corpo.varrer(7, [perto.id], 200)).achados.length;
	const comeco = Date.now();
	const tem = async () => contar(await m.corpo.inventario()).get(perto.id) ?? 0;
	for (let i = 0; i < 6 && await tem() < Number(values.troncos); i++) await coletar(ctx, perto.id, Number(values.troncos) - await tem(), [perto.id]);
	const segundos = (Date.now() - comeco) / 1000;
	// Árvore cortada pela metade: um grupo de troncos sem nenhum apoiado na terra.
	const vistos = new Set<string>();
	const soltos: Pos[] = [];
	for (const t of (await m.corpo.varrer(7, [perto.id], 200)).achados) {
		if (vistos.has(`${t.x},${t.y},${t.z}`)) continue;
		const grupo = new Map<string, Pos>();
		await conhecerVeio(ctx, t, [perto.id], grupo);
		for (const c of grupo.keys()) vistos.add(c);
		const embaixo = await m.corpo.blocos([...grupo.values()].slice(0, 200).map((p) => ({ ...p, y: p.y - 1 })));
		if (!embaixo.some((b) => /dirt|grass_block|podzol|mud|moss_block/.test(b.id))) soltos.push(...grupo.values());
	}
	const machado = (await m.corpo.inventario()).find((p) => p.item === "iron_axe");
	const troncos = await tem();
	ok = soltos.length === 0 && (machado?.desgaste ?? 0) <= troncos + 3;
	const linha = `${ok ? "OK" : "RUIM"} ${troncos} ${perto.id} em ${segundos.toFixed(0)} s (${antes} à vista no começo), ${soltos.length} flutuando ${soltos.slice(0, 5).map((p) => `(${p.x} ${p.y} ${p.z})`).join(" ")}, machado gastou ${machado?.desgaste ?? 0}`;
	m.anotar(linha);
	console.log(linha);
} catch (e) {
	m.anotar(`FALHOU ${(e as Error).stack}`);
	console.log(`FALHOU ${(e as Error).message}`);
} finally {
	await m.fechar();
}
process.exit(ok ? 0 : 1);
