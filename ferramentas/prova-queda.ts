/**
 * Prova das quedas em montanha: idas e voltas por um penhasco de verdade, medindo quanto ele cai de cada vez.
 * O rastro antes de cada queda grande vai para o diário.
 *
 *   node ferramentas/prova-queda.ts --vaga 215 --semente 2026
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { ContextoVivo, Falha, irPara, Reflexos } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { ate, MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "215" }, semente: { type: "string", default: "2026" }, prazo: { type: "string", default: "70" }, rotas: { type: "string", default: "-30,10>88,-2;58,3>88,-2;88,-2>40,10;40,-30>88,-2;88,-2>-30,10;60,20>88,-10" } } });
const GRANDE = 7;
const rotas = values.rotas.split(";").map((r) => r.split(">").map((p) => p.split(",").map(Number) as [number, number]) as [[number, number], [number, number]]);
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: `queda-${values.semente}`, jogadores: [], donos: [] });
let grandes = 0, mortes = 0;
try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule keep_inventory true", "kill @e[type=!player]");
	const levar = async (x: number, z: number) => {
		await ate(60, async () => {
			m.comando(`execute positioned ${x}.5 0 ${z}.5 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~`);
			await esperar(1_500);
			const e = await corpo.estado();
			return e.noChao && Math.hypot(e.x - x, e.z - z) < 3;
		}, 500);
		return corpo.estado();
	};
	for (const [i, [de, para]] of rotas.entries()) {
		const fim = await levar(...para), inicio = await levar(...de);
		m.comando("clear Golem", "give Golem iron_pickaxe", "give Golem dirt 32", "effect give Golem instant_health 1 10", "effect give Golem saturation 3 20");
		await esperar(1_000);
		const rastro: string[] = [];
		let pico = inicio.y, caindo = false, maior = 0, lendo = false;
		const t0 = Date.now();
		const vigia = setInterval(() => {
			if (lendo) return;
			lendo = true;
			void Promise.all([corpo.estado(), corpo.navegacao()]).then(([e, n]) => {
				rastro.push(`${((Date.now() - t0) / 1000).toFixed(2)} ${e.x.toFixed(2)} ${e.y.toFixed(2)} ${e.z.toFixed(2)} ${e.noChao ? "chão" : "ar"} vida ${e.vida} ${n.ativa ? n.movimento : `parado:${n.estado}`}`);
				if (rastro.length > 70) rastro.shift();
				if (e.vida <= 0) return;
				if (!e.noChao && !e.naAgua) { pico = caindo ? Math.max(pico, e.y) : e.y; caindo = true; return; }
				const caiu = caindo ? pico - e.y : 0;
				caindo = false;
				maior = Math.max(maior, caiu);
				if (caiu < GRANDE) return;
				grandes++;
				m.anotar(`QUEDA de ${caiu.toFixed(1)} blocos na rota ${i + 1}:`);
				for (const l of rastro) m.anotar(`   ${l}`);
			}).catch(() => undefined).finally(() => { lendo = false; });
		}, 50);
		let motivo = "chegou";
		try {
			await irPara(ctx, fim, { alcance: 2.5, prazo: Number(values.prazo) });
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			motivo = x.message;
			if (/morri/.test(motivo)) mortes++;
		}
		clearInterval(vigia);
		await corpo.parar();
		const l = `rota ${i + 1}, de y ${inicio.y.toFixed(0)} a y ${fim.y.toFixed(0)}: maior queda ${maior.toFixed(1)}; ${((Date.now() - t0) / 1000).toFixed(0)} s; ${motivo}`;
		console.log(l);
		m.anotar(`== ${l}`);
	}
	console.log(`${grandes} quedas de ${GRANDE} blocos ou mais; ${mortes} mortes`);
} finally {
	await m.fechar();
}
process.exitCode = grandes === 0 ? 0 : 1;
