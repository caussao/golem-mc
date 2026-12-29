/**
 * Prova dos caminhos: rotas curtas em terreno natural, sem picareta, medindo se ele chega e por quanto
 * tempo fica pulando no mesmo lugar. As rotas dependem só da semente: servem para comparar versões.
 *
 *   npm run prova:caminho -- --vaga 9 --semente 321 --rotas 12
 *   npm run prova:caminho -- --morro      a encosta da semente 321 em que ele passava um minuto pulando
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Estado, Pos } from "@golem/corpo";
import { ContextoVivo, Falha, irPara, PuloInutil, Reflexos } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "9" }, semente: { type: "string", default: "321" }, rotas: { type: "string", default: "12" }, morro: { type: "boolean", default: false } } });
/** Pular mais que isto sem sair do lugar é estar preso. No morro, conta também o tempo até ele perceber e cavar. */
const LIMITE_MS = values.morro ? 5_000 : 3_000;
/** No morro ele abre pedra com a mão, a uns 8 s por bloco. */
const PRAZO = values.morro ? 100 : 60;
/** Beiradas ao pé da encosta: dali o navegador escorrega para um buraco e pula contra uma parede de 2 blocos. */
const MORRO = { alvo: { x: 107.5, y: 76.5, z: 149.5 }, saidas: [[99.5, 69, 151.5], [100.5, 66, 152.5], [99.5, 69, 149.5]] } as const;
const ROTAS = values.morro ? MORRO.saidas.length : Number(values.rotas);

let sorte = Number(values.semente) || 1;
/** Sorteio repetível, de 0 a 1. */
const sortear = () => ((sorte = (sorte * 48271) % 2147483647) / 2147483647);

const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.morro ? "321" : values.semente, diario: `caminho-${values.vaga}`, jogadores: [], donos: [] });
let falhas = 0;
try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false");
	await esperar(3_000);
	const inicio = await corpo.estado();
	const levar = async (x: number, z: number) => {
		m.comando(`execute positioned ${Math.floor(x)}.5 0 ${Math.floor(z)}.5 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~`);
		await esperar(1_500);
		return corpo.estado();
	};
	/** Uma rota natural sorteada, ou uma das saídas do morro, sempre com o terreno como era. */
	const preparar = async (rota: number): Promise<{ de: Estado; alvo: Pos } | undefined> => {
		if (values.morro) {
			const [x, y, z] = MORRO.saidas[rota - 1]!;
			m.comando("clear Golem", rota === 1 ? "tp Golem 101.5 72 151.5" : "clone 90 200 140 115 230 165 90 60 140");
			if (rota === 1) {
				await esperar(2_500);
				m.comando("clone 90 60 140 115 90 165 90 200 140");
			}
			m.comando(`tp Golem ${x} ${y} ${z}`);
			await esperar(800);
			return { de: await corpo.estado(), alvo: MORRO.alvo };
		}
		const [x, z, a] = [inicio.x + (sortear() - 0.5) * 100, inicio.z + (sortear() - 0.5) * 100, sortear() * Math.PI * 2];
		const fim = await levar(x + Math.cos(a) * 22, z + Math.sin(a) * 22);
		const de = await levar(x, z);
		return fim.naAgua || de.naAgua ? undefined : { de, alvo: { x: fim.x, y: fim.y, z: fim.z } };
	};
	const tempos: number[] = [];
	const piores: number[] = [];
	for (let rota = 1; rota <= ROTAS; ) {
		const r = await preparar(rota);
		if (!r) continue;
		const { de, alvo } = r;
		m.comando("kill @e[type=!player]", "clear Golem", "effect give Golem instant_health 1 10", "effect give Golem saturation 3 20");
		let pior = 0;
		let contou = false;
		const pulo = new PuloInutil();
		const vigia = setInterval(() => void Promise.all([corpo.estado(), corpo.navegacao()]).then(async ([e, n]) => {
			const ms = pulo.ver(e);
			pior = Math.max(pior, ms);
			if (ms === 0) contou = false;
			if (ms < 1_200 || contou) return;
			contou = true;
			const [px, py, pz] = [Math.floor(e.x), Math.floor(e.y), Math.floor(e.z)];
			m.anotar(`pulando parado em ${e.x.toFixed(2)} ${e.y.toFixed(2)} ${e.z.toFixed(2)}; ${JSON.stringify(n)}`);
			for (let dy = 2; dy >= -2; dy--) {
				const b = await corpo.blocos([-1, 0, 1].flatMap((dz) => [-1, 0, 1].map((dx) => ({ x: px + dx, y: py + dy, z: pz + dz }))), true);
				m.anotar(`  y ${py + dy}: ${b.map((q) => (q.ar ? "." : q.id)).join(" ")}`);
			}
		}).catch(() => undefined), 200);
		const t = Date.now();
		let motivo = "";
		try {
			await irPara(ctx, alvo, { alcance: 2.5, prazo: PRAZO });
		} catch (e) {
			if (!(e instanceof Falha)) throw e;
			motivo = e.message;
		}
		clearInterval(vigia);
		await corpo.parar();
		const s = (Date.now() - t) / 1000;
		tempos.push(s);
		piores.push(pior);
		const passou = !motivo && pior <= LIMITE_MS;
		if (!passou) falhas++;
		const texto = `rota ${rota} (subida ${(alvo.y - de.y).toFixed(0)}): ${s.toFixed(0)} s; ${(pior / 1000).toFixed(1)} s pulando parado${motivo ? `; ${motivo}` : ""}`;
		m.anotar(`== ${texto}`);
		console.log(`${passou ? "✔" : "✖"} ${texto}`);
		rota++;
	}
	console.log(`\n${tempos.length - falhas} de ${tempos.length} rotas; ${tempos.reduce((x, y) => x + y, 0).toFixed(0)} s no total; no pior caso, ${(Math.max(...piores) / 1000).toFixed(1)} s pulando parado`);
} finally {
	await m.fechar();
}
process.exitCode = falhas === 0 ? 0 : 1;
