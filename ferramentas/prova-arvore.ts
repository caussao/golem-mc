/**
 * Cortar madeira como gente: nenhuma árvore fica pela metade, e o machado só se gasta em tronco.
 *
 *   node ferramentas/prova-arvore.ts --vaga 5 --semente 401 --troncos 25
 *   node ferramentas/prova-arvore.ts --vaga 5 --semente 12 --em 13,74,-13 --troncos 7   uma árvore certa do mapa
 *   node ferramentas/prova-arvore.ts --vaga 5 --altas                                   árvores altas, com e sem terra na mochila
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

const { values } = parseArgs({ options: { vaga: { type: "string", default: "5" }, semente: { type: "string", default: "401" }, troncos: { type: "string", default: "25" }, em: { type: "string" }, altas: { type: "boolean", default: false } } });
const TRONCOS = ["oak_log", "birch_log", "spruce_log", "jungle_log", "acacia_log", "dark_oak_log", "cherry_log", "mangrove_log", "pale_oak_log"];
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, jogadores: [], donos: [], diario: `arvore-${values.vaga}` });
let ok = false;
try {
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "clear Golem", "give Golem iron_axe", "give Golem dirt 32");
	await esperar(4_000);
	const ctx = new ContextoVivo({ corpo: m.corpo, memoria: new Memoria(":memory:"), jogo: await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar")), registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	if (values.em) {
		m.comando("clear Golem dirt", `tp Golem ${values.em.replaceAll(",", " ")}`);
		await esperar(6_000);
	}
	if (values.altas) {
		const p = { x: 0, y: 200, z: 0 };
		const linhas: string[] = [];
		for (const [nome, altura, terra] of [["reta, sem nada na mochila", 9, 0], ["com galhos, sem nada", 8, 0], ["com galhos e terra", 11, 16]] as const) {
			m.comando(`fill -12 ${p.y - 4} -12 12 ${p.y - 1} 12 dirt`, `fill -12 ${p.y} -12 12 ${p.y + 14} 12 air`, "kill @e[type=item]", "clear Golem", `tp Golem 6 ${p.y} 6`);
			if (terra) m.comando(`give Golem dirt ${terra}`);
			m.comando(`fill -2 ${p.y + altura - 3} -2 2 ${p.y + altura} 2 oak_leaves[persistent=true]`, `fill 0 ${p.y} 0 0 ${p.y + altura - 1} 0 oak_log`);
			if (nome.startsWith("com")) m.comando(`fill 1 ${p.y + altura - 2} 0 3 ${p.y + altura - 2} 0 oak_log[axis=x]`, `fill 0 ${p.y + altura - 1} -2 0 ${p.y + altura - 1} -1 oak_log[axis=z]`);
			// Com a máquina cheia, o jogo demora a mostrar a árvore; sem ela, ele iria cortar outra lá embaixo.
			for (let i = 0; i < 60 && (await m.corpo.varrer(1, ["oak_log"], 500)).achados.filter((b) => b.y >= p.y).length < altura; i++) await esperar(500);
			await esperar(2_000);
			const comeco = Date.now();
			const menor = { vida: 20 };
			let onde = "";
			const olho = setInterval(() => void m.corpo.estado().then((e) => {
				menor.vida = Math.min(menor.vida, e.vida);
				const agora = `${Math.floor(e.x)} ${Math.floor(e.y)} ${Math.floor(e.z)}`;
				if (agora !== onde) m.anotar(`· em ${onde = agora}`);
			}).catch(() => {}), 300);
			await coletar(ctx, "oak_log", 3, ["oak_log"]);
			clearInterval(olho);
			const todos = (await m.corpo.varrer(1, ["oak_log"], 500)).achados.filter((b) => b.y >= p.y).length;
			const colheu = contar(await m.corpo.inventario()).get("oak_log") ?? 0;
			const total = altura + (nome.startsWith("com") ? 5 : 0);
			const pilha = (await m.corpo.blocos(Array.from({ length: 14 }, (_, i) => ({ x: 0, y: p.y + i, z: 0 })))).filter((b) => b.altura > 0 && !b.id.endsWith("leaves")).length;
			const certo = todos === 0 && pilha === 0 && colheu >= total - 1 && menor.vida >= 20;
			linhas.push(`${certo ? "✔" : "✖"} ${nome}: ${colheu} de ${total} troncos em ${((Date.now() - comeco) / 1000).toFixed(0)} s, ${todos} em pé, ${pilha} da pilha esquecidos, menor vida ${menor.vida}`);
			m.anotar(linhas.at(-1)!);
			console.log(linhas.at(-1));
		}
		await m.fechar();
		process.exit(linhas.every((l) => l.startsWith("✔")) ? 0 : 1);
	}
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
