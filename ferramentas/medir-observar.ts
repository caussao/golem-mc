/**
 * Quanto custa ao Golem olhar em volta (`observar` inteiro), no jogo: sem o mapa da equipe (código de antes), com o mapa e
 * sem procurar areia, e com tudo. Em cada parada as três formas olham o mesmo lugar, cada uma com a sua memória, em ordem trocada.
 *
 *   node ferramentas/medir-observar.ts --vaga 330 --antes run/ensaio/c48b7de
 */
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "330" }, semente: { type: "string", default: "401" }, antes: { type: "string", default: "run/ensaio/c48b7de" }, paradas: { type: "string", default: "36" } } });
const pasta = join(TESTE, `observar${values.vaga}`), n = "Golem", donos = [{ nome: "Ana", uuid: uuidOffline("Ana") }];
await rm(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: [n], semente: values.semente, jogadores: [], donos: [], diario: `observar-${values.semente}` });

/** O mesmo Golem, com o código e a memória de cada forma. `semAreia`: a varredura extra volta vazia na hora. */
async function forma(nome: string, codigo: string, semAreia: boolean) {
	const pacote = (f: string) => import(pathToFileURL(join(resolve(codigo), f)).href);
	const { Gerente } = await pacote("apps/golem/src/gerente.ts") as typeof import("../apps/golem/src/gerente.ts");
	const { Elos, observar } = await pacote("packages/habilidades/src/index.ts") as typeof import("@golem/habilidades");
	const { Memoria, Quadro } = await pacote("packages/memoria/src/memoria.ts") as typeof import("@golem/memoria");
	const { Jogo } = await pacote("packages/planejador/src/index.ts") as typeof import("@golem/planejador");
	const { CorpoMcpFabric, Ponte } = await pacote("packages/corpo/src/index.ts") as typeof import("@golem/corpo");
	const real = new CorpoMcpFabric(await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"))), areias: number[] = [];
	const corpo = new Proxy(real, { get: (alvo, chave) => {
		const v = Reflect.get(alvo, chave, alvo) as unknown;
		if (chave === "varrer") return async (raio: number, ids: readonly string[], limite?: number) => {
			if (ids[0] !== "sand") return alvo.varrer(raio, ids, limite);
			if (semAreia) return { achados: [] };
			const a = performance.now();
			try { return await alvo.varrer(raio, ids, limite); } finally { areias.push(performance.now() - a); }
		};
		return typeof v === "function" ? v.bind(alvo) : v;
	} });
	const g = new Gerente({ corpo, memoria: new Memoria(join(pasta, `${nome}.db`)), jogo: await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar")), donos, modo: "ajudante", nome: n, elos: new Elos(new Quadro(join(pasta, `${nome}.quadro.db`), n)), registrar: (t: string) => m.anotar(`[${nome}] ${t}`) } as never);
	const novo: number[] = [], parado: number[] = [];
	const olhar = async (onde: number[]) => { const a = performance.now(); await observar(g.ctx); onde.push(performance.now() - a); };
	return { nome, g, corpo: real, novo, parado, areias, olhar };
}
const conta = (t: number[]) => { const o = [...t].sort((a, b) => a - b); return o.length ? `mediana ${o[o.length >> 1]!.toFixed(0)} ms, p95 ${o[Math.min(o.length - 1, Math.floor(o.length * 0.95))]!.toFixed(0)} ms, pior ${o.at(-1)!.toFixed(0)} ms (${o.length} vezes)` : "nenhuma"; };

try {
	await esperar(3_000);
	m.comando("gamerule advance_time false", "gamerule advance_weather false", "time set 1000", "weather clear", "gamerule keep_inventory true", `effect give ${n} resistance infinite 4`);
	const formas = [await forma("sem-mapa", values.antes, false), await forma("sem-areia", RAIZ, true), await forma("com-areia", RAIZ, false)], p = await m.posicao(n);
	const total = Number(values.paradas), lado = Math.ceil(Math.sqrt(total));
	for (let i = 0; i < total; i++) {
		// Em zigue-zague, 48 blocos por vez: uma fileira de pedaços novos, como quem anda.
		const f = Math.floor(i / lado), c = f % 2 ? lado - 1 - (i % lado) : i % lado, x = Math.floor(p.x) + c * 48, z = Math.floor(p.z) + f * 48;
		m.comando(`forceload add ${x} ${z}`);
		await ate(30, async () => {
			m.comando(`execute positioned ${x} 64 ${z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~ ~`);
			await esperar(1_000);
			const q = await m.posicao(n);
			return Math.hypot(q.x - x, q.z - z) < 8 && (await formas[2]!.corpo.varrer(5, [], 1)).pedacos.length >= 121;
		}, 500);
		m.comando(`forceload remove ${x} ${z}`);
		await esperar(500);
		for (let k = 0; k < 3; k++) await formas[(i + k) % 3]!.olhar(formas[(i + k) % 3]!.novo);
		for (let k = 0; k < 3; k++) await formas[(i + k) % 3]!.olhar(formas[(i + k) % 3]!.parado);
	}
	for (const f of formas) console.log(`${f.nome}\n  lugar novo: ${conta(f.novo)}\n  já medido: ${conta(f.parado)}\n  só a varredura de areia: ${conta(f.areias)}`);
	const dif = (de: number, ate: number) => conta(formas[ate]!.novo.map((t, i) => t - formas[de]!.novo[i]!));
	console.log(`a mais, parada por parada\n  o mapa: ${dif(0, 1)}\n  a areia: ${dif(1, 2)}`);
	// Um minuto de vida normal com o código de hoje, para o quadro ter o que o Golem mesmo põe nele.
	const vivo = formas[2]!.g, vida = vivo.rodar();
	await esperar(60_000);
	vivo.encerrar();
	await vida.catch(() => undefined);
} finally {
	await m.fechar();
}
process.exit(0);
