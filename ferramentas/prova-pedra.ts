/**
 * Quanto demora juntar pedra em terreno de verdade, e onde vai o tempo.
 *
 *   node ferramentas/prova-pedra.ts --vaga 2 --semente 321 --em 184,257 --pedras 68
 *   node ferramentas/prova-pedra.ts --noite        com monstros
 *   node ferramentas/prova-pedra.ts --gasta        a picareta de pedra quebra logo, e o planejador faz a próxima
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Corpo } from "@golem/corpo";
import { coletar, contar, ContextoVivo, executarPasso, Reflexos, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo, Planejador } from "@golem/planejador";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "2" }, semente: { type: "string", default: "321" }, em: { type: "string", default: "184,257" }, pedras: { type: "string", default: "68" }, noite: { type: "boolean", default: false }, picareta: { type: "string", default: "stone_pickaxe" }, gasta: { type: "boolean", default: false } } });
// Da vaga 10 em diante o jogo de teste entra com o nome da equipe.
const eu = Number(values.vaga) < 10 ? "Golem" : `Golem${Number(values.vaga) - 9}`;
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: [eu], semente: values.semente, jogadores: [], donos: [], diario: `pedra-${values.vaga}` });
let ok = false;
try {
	const [x, z] = values.em.split(",");
	m.comando(`gamerule spawn_mobs ${values.noite}`, "gamerule advance_time false", `time set ${values.noite ? "midnight" : "day"}`, `clear ${eu}`, ...(values.gasta ? ["stone_pickaxe[damage=100]", "cobblestone 10", "oak_planks 32", "stick 8", "crafting_table"].map((i) => `give ${eu} ${i}`) : [`give ${eu} ${values.picareta} 3`]), `give ${eu} dirt 16`, `give ${eu} stone_sword`, `give ${eu} cooked_beef 8`, ...(values.noite ? ["head iron_helmet", "chest iron_chestplate", "legs iron_leggings", "feet iron_boots"].map((p) => `item replace entity ${eu} armor.${p}`) : []), `forceload add ${x} ${z}`);
	await esperar(5_000);
	m.comando(`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${eu} ~ ~ ~`);
	await esperar(15_000);
	// O tempo de cada chamada ao jogo. As que correm juntas contam cada uma o seu.
	const passos: { quando: number; nome: string }[] = [];
	const gastos = new Map<string, { vezes: number; ms: number }>();
	const corpo = new Proxy(m.corpo, { get(alvo, nome) {
		const v = Reflect.get(alvo, nome, alvo) as unknown;
		if (typeof v !== "function") return v;
		return (...a: unknown[]) => {
			const comeco = Date.now();
			if (nome === "quebrar" || nome === "ir" || nome === "varrer") passos.push({ quando: comeco, nome });
			const r = (v as (...a: unknown[]) => unknown).apply(alvo, a);
			if (!(r instanceof Promise)) return r;
			const chave = nome === "varrer" ? `varrer ${String(a[0])}` : String(nome);
			return r.finally(() => {
				const g = gastos.get(chave) ?? { vezes: 0, ms: 0 };
				gastos.set(chave, { vezes: g.vezes + 1, ms: g.ms + Date.now() - comeco });
			});
		};
	} }) as Corpo;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	const quantas = Number(values.pedras);
	const tem = async () => contar(await m.corpo.inventario()).get("cobblestone") ?? 0;
	let antes = 0;
	const olho = setInterval(() => void Promise.all([tem(), m.corpo.estado(), m.corpo.navegacao()]).then(([n, e, nav]) => {
		m.anotar(`· ${n} pedras (+${n - antes}), em ${Math.floor(e.x)} ${Math.floor(e.y)} ${Math.floor(e.z)}${nav.ativa ? `, andando: ${nav.movimento}` : ""}`);
		antes = n;
	}).catch(() => {}), 2_000);
	const comeco = Date.now();
	if (values.gasta) {
		const planejador = new Planejador(jogo);
		for (;;) {
			const [passo] = planejador.planejarVarios([{ tipo: "ter", item: "cobblestone", quantidade: quantas }], { inventario: await tenho(ctx) });
			if (!passo) break;
			m.anotar(`passo: ${passo.tipo} ${passo.tipo === "fabricar" ? passo.receita.resultado : "item" in passo ? `${passo.quantidade} ${passo.item}` : ""}`);
			await executarPasso(ctx, passo);
		}
	} else await coletar(ctx, "cobblestone", quantas, ["stone"]);
	clearInterval(olho);
	const s = (Date.now() - comeco) / 1000;
	const n = await tem();
	ok = n >= quantas;
	const linha = `${ok ? "✔" : "✖"} ${n} de ${quantas} pedras em ${s.toFixed(0)} s: ${(s / Math.max(1, n)).toFixed(2)} s por pedra`;
	console.log(linha);
	for (const [nome, g] of [...gastos].sort((a, b) => b[1].ms - a[1].ms)) console.log(`   ${nome}: ${g.vezes} vezes, ${(g.ms / 1000).toFixed(1)} s, ${(g.ms / g.vezes).toFixed(0)} ms cada`);
	// Do começo de cada passo até o seguinte: quebrar, ir apanhar o que caiu, escolher o próximo.
	for (const nome of ["quebrar", "ir", "varrer"]) {
		const ms = passos.flatMap((p, i) => (p.nome === nome && passos[i + 1] ? [passos[i + 1]!.quando - p.quando] : [])).sort((a, b) => a - b);
		if (ms.length > 0) console.log(`   depois de ${nome}: ${ms.length} vezes, ${(ms.reduce((a, b) => a + b, 0) / 1000).toFixed(1)} s, o do meio ${ms[ms.length >> 1]} ms, o maior ${ms.at(-1)} ms`);
	}
	m.anotar(linha);
} catch (e) {
	console.log(`✖ ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
process.exit(ok ? 0 : 1);
