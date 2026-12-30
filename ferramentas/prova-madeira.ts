/**
 * Prova da coleta de madeira na mata de verdade: segundos por tronco em cada bioma, com o tempo repartido por etapa, e o que o
 * mundo gravado diz do que ficou para trás (tronco no ar, pé sem muda, item no chão).
 *
 *   node ferramentas/prova-madeira.ts --semente 401 --biomas forest,savanna,taiga
 *   node ferramentas/prova-madeira.ts --codigo run/teste/madeira-antes/habilidades      as mesmas cenas com outra cópia do código
 *
 * `--sozinho`: sem equipe, ele insiste nas mudas. `--com`: o que leva na mochila.
 */
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import type * as Habilidades from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { ate, MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "10" }, semente: { type: "string", default: "401" }, biomas: { type: "string", default: "forest,savanna,taiga" }, quantos: { type: "string", default: "64" },
	codigo: { type: "string" }, segundos: { type: "string", default: "420" }, sozinho: { type: "boolean", default: false }, com: { type: "string", default: "stone_axe,stone_pickaxe,cobblestone 12,cooked_beef 8" },
} });
/** A madeira que se pede em cada bioma. */
const TRONCO_DE: Readonly<Record<string, string>> = { forest: "oak_log", birch_forest: "birch_log", savanna: "acacia_log", taiga: "spruce_log", dark_forest: "dark_oak_log", jungle: "jungle_log", plains: "oak_log" };
const h = await import(values.codigo ? pathToFileURL(join(resolve(values.codigo), "src/index.ts")).href : "@golem/habilidades") as typeof Habilidades;
const quem = "Golem1";
const qual = values.codigo ? "antes" : "agora";
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: [quem], semente: values.semente, diario: `madeira-${values.semente}-${qual}`, jogadores: [], donos: [] });
const linha = (t: string) => { console.log(t); m.anotar(t); };

/** Quem está no caminho da chamada diz em que etapa o tempo foi gasto: a primeira destas que aparecer. */
const ETAPAS: readonly [string, RegExp][] = [
	["replantar: mudas no chão", /\bapanhar\b[^]*\breplantar\b/], ["replantar: folhas", /\b(juntarMudas|desfolharDoAlto)\b/], ["replantar: andar", /\birPara\b[^]*\breplantar\b/], ["replantar", /\b(replantarTocos|replantar)\b/], ["apanhar", /\b(apanhar|apanharSeCompensa)\b/], ["fabricar", /\b(afiar|fabricar)\b/], ["mochila", /\b(arrumarBarra|abrirEspaco)\b/],
	["quebrar", /\bquebrar\b/], ["quebrar", /\bquebrarSeguidos\b/], ["subir e descer", /\b(subirMesmo|descerUm)\b/], ["andar", /\b(irPara|aguardarTrajeto|centralizar)\b/], ["andar", /\bchegarPerto\b/],
	["escolher", /\b(escolherBloco|restoDoVeio|conhecerArvore|peDaArvore)\b/], ["no alto", /\bcolherDoAlto\b/],
];
Error.stackTraceLimit = 60;
class Relogio {
	readonly tempos = new Map<string, number>();
	readonly chamadas = new Map<string, number>();
	/** Quantas caminhadas em cada etapa, e o tempo com o navegador andando de fato. */
	readonly idas = new Map<string, { vezes: number; ms: number }>();
	#ida: { etapa: string; desde: number } | undefined;
	#ativas: string[] = [];
	#ultimo = performance.now();
	#anotar(): void {
		const agora = performance.now();
		const etapa = this.#ativas.at(-1) ?? "programa";
		this.tempos.set(etapa, (this.tempos.get(etapa) ?? 0) + agora - this.#ultimo);
		this.#ultimo = agora;
	}
	#medir<T>(nome: string, fazer: () => T): T {
		const pilha = (new Error().stack ?? "").split("\n").filter((l) => /habilidades/.test(l)).join("\n");
		const etapa = ETAPAS.find(([, r]) => r.test(pilha.replace(/\(.*$/gm, "")))?.[0] ?? "outros";
		this.#anotar();
		this.#ativas.push(etapa);
		this.chamadas.set(`${etapa}: ${nome}`, (this.chamadas.get(`${etapa}: ${nome}`) ?? 0) + 1);
		const fim = () => { this.#anotar(); this.#ativas.splice(this.#ativas.indexOf(etapa), 1); };
		const r = fazer();
		if (nome === "ir") {
			this.#ida = { etapa, desde: performance.now() };
			this.idas.set(etapa, { vezes: (this.idas.get(etapa)?.vezes ?? 0) + 1, ms: this.idas.get(etapa)?.ms ?? 0 });
		} else if (nome === "navegacao" && r instanceof Promise) r.then((n: { ativa: boolean }) => {
			if (n.ativa || !this.#ida) return;
			this.idas.get(this.#ida.etapa)!.ms += performance.now() - this.#ida.desde;
			this.#ida = undefined;
		}, () => {});
		if (r instanceof Promise) r.then(fim, fim);
		else fim();
		return r;
	}
	/** O mesmo contexto, com cada pedido ao corpo e cada espera na conta da sua etapa. */
	medir(ctx: Habilidades.ContextoVivo): Habilidades.ContextoVivo {
		const corpo = new Proxy(ctx.corpo, { get: (alvo, nome) => {
			const v: unknown = Reflect.get(alvo, nome, alvo);
			return typeof v === "function" ? (...a: unknown[]) => this.#medir(String(nome), () => (v as (...x: unknown[]) => unknown).apply(alvo, a)) : v;
		} });
		return new Proxy(ctx, {
			get: (alvo, nome) => {
				if (nome === "corpo") return corpo;
				if (nome === "respirar") return (ms: number) => this.#medir("respirar", () => alvo.respirar(ms));
				const v: unknown = Reflect.get(alvo, nome, alvo);
				return typeof v === "function" ? v.bind(alvo) : v;
			},
			set: (alvo, nome, v) => Reflect.set(alvo, nome, v, alvo),
		});
	}
	/** A etapa de agora mesmo. */
	get agora(): string { return this.#ativas.at(-1) ?? "programa"; }
	zerar(): void { this.#anotar(); this.tempos.clear(); this.chamadas.clear(); this.idas.clear(); }
	texto(): string {
		this.#anotar();
		return [...this.tempos].sort((a, b) => b[1] - a[1]).map(([e, ms]) => `${e} ${(ms / 1000).toFixed(0)}`).join(", ");
	}
	maisChamadas(n: number): string { return [...this.chamadas].sort((a, b) => b[1] - a[1]).slice(0, n).map(([e, x]) => `${e} ${x}`).join(", "); }
}

const chaveDe = (p: Pos) => `${p.x},${p.y},${p.z}`;
const RAIO = 72;
/** Os troncos do pedaço de mapa em volta, juntos por árvore. `solta`: nenhum deles está apoiado em terra. */
function arvores(w: ReturnType<typeof abrirMundo>, centro: Pos): Map<string, { troncos: Pos[]; solta: boolean }> {
	const todos = new Map<string, Pos>();
	for (let x = centro.x - RAIO; x <= centro.x + RAIO; x++) for (let z = centro.z - RAIO; z <= centro.z + RAIO; z++) for (let y = centro.y - 24; y < centro.y + 48; y++) {
		if (/_log(\[|$)/.test(w.estado({ x, y, z }) ?? "")) todos.set(`${x},${y},${z}`, { x, y, z });
	}
	const saida = new Map<string, { troncos: Pos[]; solta: boolean }>();
	for (const [k, inicio] of todos) {
		if (!todos.delete(k)) continue;
		const troncos = [inicio];
		for (const t of troncos) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
			const v = { x: t.x + dx, y: t.y + dy, z: t.z + dz };
			if (todos.delete(chaveDe(v))) troncos.push(v);
		}
		const solta = !troncos.some((t) => /^(dirt|grass_block|podzol|coarse_dirt|rooted_dirt|mud|moss_block|stone|sand)/.test(w.estado({ ...t, y: t.y - 1 }) ?? ""));
		saida.set(k, { troncos, solta });
	}
	return saida;
}

const quadro: string[] = [];
try {
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "time set 1000", "kill @e[type=!player]", `effect give ${quem} saturation infinite 5 true`);
	const gravado = async () => {
		await m.perguntar("save-all flush", /Saved the game/);
		return abrirMundo(join(TESTE, `servidor${values.vaga}`, "world"));
	};
	for (const bioma of values.biomas.split(",")) {
		const item = TRONCO_DE[bioma]!;
		const onde = await m.perguntar(`locate biome minecraft:${bioma}`, /is at \[(-?\d+), [^,]+, (-?\d+)\]|Could not find/);
		if (onde[1] === undefined) { linha(`${bioma}: não há por perto`); continue; }
		const [x, z] = [Number(onde[1]), Number(onde[2])];
		// Num pedaço que o servidor não carregou, o `over` falha calado e ele fica onde estava.
		m.comando(`clear ${quem}`, "kill @e[type=!player]", `forceload add ${x} ${z}`);
		await esperar(8_000);
		m.comando(`execute positioned ${x}.5 0 ${z}.5 positioned over motion_blocking_no_leaves run tp ${quem} ~ ~ ~`, `forceload remove ${x} ${z}`);
		if (!await ate(40, async () => Math.hypot((await m.corpo.estado()).x - x, (await m.corpo.estado()).z - z) < 3, 500)) { linha(`${bioma}: não cheguei a ${x} ${z}`); continue; }
		await esperar(12_000);
		m.comando(...values.com.split(",").filter(Boolean).map((i) => `give ${quem} ${i}`), "kill @e[type=item]");
		await esperar(1_500);
		const inicio = await m.corpo.estado();
		const centro = { x: Math.floor(inicio.x), y: Math.floor(inicio.y), z: Math.floor(inicio.z) };
		const antes = arvores(await gravado(), centro);
		const haviaTronco = new Set([...antes.values()].flatMap((a) => a.troncos.map(chaveDe)));
		const soltasAntes = new Set([...antes.values()].filter((a) => a.solta).flatMap((a) => a.troncos.map(chaveDe)));

		const memoria = new Memoria(":memory:");
		let falas = 0;
		const elos = { pegar: () => true, soltar: () => {}, soltarTodas: () => {}, alheias: () => new Map<string, string>(), terras: [] as never[] };
		const ctx = new h.ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar: (t) => { falas++; m.anotar(/^perdi|queda/.test(t) ? `${t} [em ${relogio.agora}, perto de ${Math.floor(ultimo.x)} ${Math.floor(ultimo.y)} ${Math.floor(ultimo.z)}]` : t); }, ...(values.sozinho ? {} : { equipe: elos }) });
		ctx.usarReflexo(new h.Reflexos(ctx).agir);
		const relogio = new Relogio();
		const medido = relogio.medir(ctx);
		const quantos = Number(values.quantos);
		const tem = async () => (await h.tenho(ctx)).get(item) ?? 0;
		let vidaMinima = 20;
		let andado = 0;
		let ultimo: Pos = inicio;
		const vigia = setInterval(() => void m.corpo.estado().then((e) => { vidaMinima = Math.min(vidaMinima, e.vida); andado += Math.hypot(e.x - ultimo.x, e.z - ultimo.z); ultimo = e; }).catch(() => {}), 1_000);
		linha(`${bioma} em ${x} ${z}: ${quantos} ${item} (${qual})`);
		relogio.zerar();
		const comeco = Date.now();
		const prazo = setTimeout(() => ctx.interromper("acabou o tempo da prova"), Number(values.segundos) * 1000);
		let fim = "";
		try {
			while (await tem() < quantos) await h.executarPasso(medido, { tipo: "coletar", item, quantidade: quantos - await tem(), blocos: [item] });
		} catch (e) { fim = ` [${(e as Error).message}]`; }
		clearTimeout(prazo);
		clearInterval(vigia);
		ctx.liberar();
		const s = (Date.now() - comeco) / 1000;
		const etapas = relogio.texto();
		const colheu = await tem();
		await m.corpo.parar();
		await esperar(1_500);
		const w = await gravado();
		const depois = arvores(w, centro);
		// Uma árvore nascida depois, na beira do mapa que ele abriu andando, não é obra dele.
		const soltas = [...depois.values()].filter((a) => a.solta && a.troncos.some((t) => haviaTronco.has(chaveDe(t)) && !soltasAntes.has(chaveDe(t))));
		// Um pé é o tronco mais baixo de uma árvore plantada que ele cortou.
		const havia = new Map([...antes.values()].filter((a) => !a.solta).map((a) => [a, a.troncos.reduce((p, t) => (t.y < p.y ? t : p))]));
		const cortadas = [...havia].filter(([a]) => a.troncos.some((t) => !/_log/.test(w.estado(t) ?? "")));
		const plantadas = cortadas.filter(([a, pe]) => /_sapling/.test(w.estado(pe) ?? "") || a.troncos.some((t) => /_sapling/.test(w.estado(t) ?? "")));
		const pela = cortadas.filter(([a]) => a.troncos.some((t) => /_log/.test(w.estado(t) ?? "")));
		const e = await m.corpo.estado();
		const chao = (await m.corpo.entidades(48, ["item"])).filter((i) => /_log$|_sapling$/.test(i.item?.id ?? ""));
		const noChao = (r: RegExp) => chao.filter((i) => r.test(i.item!.id)).reduce((n, i) => n + i.item!.quantidade, 0);
		const machado = (await m.corpo.inventario()).filter((p) => p.item.endsWith("_axe")).map((p) => `${p.item} gasto ${p.desgaste}`).join(", ");
		const resumo = `${bioma} ${item} ${qual}: ${colheu} em ${s.toFixed(0)} s = ${(s / Math.max(1, colheu)).toFixed(2)} s por tronco${fim}`;
		quadro.push(resumo);
		linha(resumo);
		linha(`  etapas (s): ${etapas}`);
		linha(`  caminhadas: ${[...relogio.idas].map(([e, i]) => `${e} ${i.vezes} em ${(i.ms / 1000).toFixed(0)} s`).join(", ")}`);
		linha(`  mais pedidos: ${relogio.maisChamadas(14)}`);
		linha(`  ${cortadas.length} árvores cortadas, ${pela.length} pela metade, ${soltas.length} grupos de tronco no ar (${soltas.reduce((n, a) => n + a.troncos.length, 0)} troncos${soltas.length > 0 ? `, como ${chaveDe(soltas[0]!.troncos[0]!)}` : ""}); ${plantadas.length} pés com muda, ${h.tocos(ctx, e, 500).length} anotados`);
		for (const a of [...antes.values()].filter((x) => x.troncos.some((p) => soltas.some((s) => s.troncos.some((q) => chaveDe(p) === chaveDe(q)))))) {
			linha(`  ficou no ar: ${a.troncos.map((p) => `${chaveDe(p)}${/_log/.test(w.estado(p) ?? "") ? "" : " (tirou)"}`).join("; ")}`);
		}
		linha(`  no chão: ${noChao(/_log$/)} troncos, ${noChao(/_sapling$/)} mudas; vida mínima ${vidaMinima}; andou ${andado.toFixed(0)}; ${machado}; ${falas} falas`);
	}
} catch (x) {
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
for (const q of quadro) console.log(q);
process.exit(0);
