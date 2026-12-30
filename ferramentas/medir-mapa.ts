/** Mede o mapa da equipe com 50 mil pedaços: bytes por pedaço, gravar, ler em volta e ler só o que mudou. */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ondeProcurar } from "@golem/habilidades";
import { LeitorDoMapa, Memoria, type PedacoNovo, Quadro } from "@golem/memoria";

const pasta = mkdtempSync(join(tmpdir(), "mapa-")), arquivo = join(pasta, "quadro.db"), LADO = 224;
let agora = Date.now();
const q = new Quadro(arquivo, "Golem1", () => agora);
const vazio = statSync(arquivo).size;
const vez = (nome: string, vezes: number, fazer: (i: number) => unknown) => {
	const t: number[] = [];
	for (let i = 0; i < vezes; i++) { const a = performance.now(); fazer(i); t.push(performance.now() - a); }
	t.sort((a, b) => a - b);
	console.log(`${nome}: mediana ${t[t.length >> 1]!.toFixed(2)} ms, 95% ${t[Math.floor(t.length * 0.95)]!.toFixed(2)} ms, pior ${t.at(-1)!.toFixed(2)} ms`);
};
const BIOMAS = ["plains", "forest", "beach", "river", "ocean", "desert", "taiga", "savanna"];
const pedaco = (cx: number, cz: number): PedacoNovo => {
	const n = Math.abs(Math.imul(cx >> 3, 73856093) ^ Math.imul(cz >> 3, 19349663)) % BIOMAS.length, b = BIOMAS[n]!;
	return { cx, cz, y: 60 + ((cx + cz) & 15), topo: n === 4 ? "water" : n === 5 || n === 2 ? "sand" : "grass_block", bioma: b,
		chao: n === 2 ? { sand: 60, water: 30 } : n === 5 ? { sand: 100 } : n === 3 ? { water: 50, gravel: 10, sand: 5 } : n === 4 ? { water: 100 } : {}, troncos: n === 1 ? { oak_log: 30 + (cx & 31), birch_log: 12 } : n === 0 ? {} : {} };
};
const volta = (cx: number, cz: number) => Array.from({ length: 121 }, (_, i) => pedaco(cx - 5 + (i % 11), cz - 5 + Math.floor(i / 11)));
const n = Math.ceil(LADO / 11);
vez("gravar 121 pedaços novos", n * n, (i) => q.mapa.anotar("overworld", volta((i % n) * 11, Math.floor(i / n) * 11), () => true));
console.log(`${q.mapa.contar()} pedaços`);
vez("olhar de novo, sem novidade", 50, () => q.mapa.anotar("overworld", volta(50, 50), () => true));
agora += 300_000;
vez("andar 24 blocos e atualizar 121", 50, (i) => q.mapa.anotar("overworld", volta(50 + i * 2, 80), () => true));
vez("ler 720 por 720 blocos em volta", 50, (i) => q.mapa.pedacos("overworld", { x0: 1000 + i, z0: 1000, x1: 1720 + i, z1: 1720 }));
vez("procurar areia no mapa inteiro", 20, () => q.mapa.comIsto("overworld", ["gravel"]));
const ctx = { memoria: new Memoria(":memory:"), equipe: { mapa: q.mapa, alheias: () => new Map() }, evitar: new Map() } as unknown as Parameters<typeof ondeProcurar>[0];
for (const [alvo, teto] of [["sheep", 360], ["sand", 360], ["sheep", 2500], ["sand", 2500]] as const) vez(`ondeProcurar ${alvo}, até ${teto}`, 20, (i) => ondeProcurar(ctx, alvo, { x: 1600 + i, y: 64, z: 1600, dimensao: "overworld" }, { teto }));
const l = new LeitorDoMapa(arquivo, () => agora);
let seq = l.ler({ dimensao: "overworld", limite: 1 }).seq;
vez("a tela lê tudo", 5, () => { let r = l.ler({ dimensao: "overworld" }), t = r.pedacos.length; while (r.mais) { r = l.ler({ dimensao: "overworld", desde: r.seq }); t += r.pedacos.length; } seq = r.seq; return t; });
vez("a tela lê o que mudou (nada)", 50, () => l.ler({ dimensao: "overworld", desde: seq }));
l.fechar();
const pedacos = q.mapa.contar();
q.fechar();
console.log(`${((statSync(arquivo).size - vazio) / pedacos).toFixed(0)} bytes por pedaço, ${(statSync(arquivo).size / 1e6).toFixed(1)} MB`);
rmSync(pasta, { recursive: true, force: true });
