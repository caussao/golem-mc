/**
 * O mapa pela semente contra o jogo de verdade: só um servidor, sem nenhum jogo aberto. O console diz o bioma, a altura
 * e a vila mais perto; o atlas tem de ter dito o mesmo antes.
 *
 *   node ferramentas/prova-atlas.ts --vaga 300 --sementes 401,77 --pontos 150
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { abrirAtlas, alturaEm, Cache, seedDaPasta, seedDoMundo, VILA } from "@golem/atlas";
import { desligar, prepararMundo, TESTE } from "./jogo-de-teste.ts";
import { ligar } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "300" }, sementes: { type: "string", default: "401,77" }, pontos: { type: "string", default: "150" }, raio: { type: "string", default: "2500" } } });
const [quantos, raio, vaga] = [Number(values.pontos), Number(values.raio), Number(values.vaga)];
const porCento = (a: number, b: number) => `${a} de ${b} (${((100 * a) / Math.max(1, b)).toFixed(1)}%)`;
let reprovou = false;

for (const semente of values.sementes.split(",")) {
	const pastaDoAtlas = join(TESTE, "atlas", String(process.pid));
	await mkdir(pastaDoAtlas, { recursive: true });
	const servidor = await prepararMundo(vaga, semente, { "pause-when-empty-seconds": "0" });
	const ouvintes = new Set<(l: string) => void>();
	const p = await ligar(servidor, (l) => { for (const o of ouvintes) o(l); });
	try {
		const comando = (c: string) => p.stdin!.write(`${c}\n`);
		const perguntar = (c: string, r: RegExp, prazo = 60_000) => new Promise<RegExpExecArray>((ok, falha) => {
			const fim = setTimeout(() => { ouvintes.delete(ouvir); falha(new Error(`sem resposta: ${c}`)); }, prazo);
			const ouvir = (l: string) => { const m = r.exec(l); if (m) { clearTimeout(fim); ouvintes.delete(ouvir); ok(m); } };
			ouvintes.add(ouvir);
			comando(c);
		});
		const vale = async (c: string) => (await perguntar(c, /\]: (?:System chat: )?(Test passed|Test failed|That position is not loaded)/))[1]!;

		await perguntar("save-all flush", /Saved the game/);
		const seed = seedDoMundo({ escrita: semente })!, daPasta = seedDaPasta(join(servidor, "world"));
		console.log(`semente ${semente}: ${seed}; na pasta do mundo está ${daPasta}`);
		if (daPasta !== seed) reprovou = true;
		const atlas = (await abrirAtlas({ seed, pasta: pastaDoAtlas, jar: join(servidor, "versions/26.4.1/server-26.4.1.jar"), registrar: (t) => console.log(`  ${t}`) }))!;
		const origem = { x: 0, z: 0, dimensao: "overworld" };
		if (!await atlas.esperar(origem, raio + 64, 120_000)) throw new Error("o atlas não ficou pronto");

		let sorte = 7;
		const sortear = () => { sorte = (Math.imul(sorte, 1103515245) + 12345) & 0x7fffffff; return (sorte / 0x7fffffff) * 2 - 1; };
		const lista = Array.from({ length: quantos }, () => ({ x: Math.round((sortear() * raio) / 64) * 64, z: Math.round((sortear() * raio) / 64) * 64, fora: { x: Math.floor(sortear() * 8), z: Math.floor(sortear() * 8) } }));
		const conta = { ceu: 0, chao: 0, solto: 0, total: 0, alturas: [] as number[] };
		const cache = new Cache(join(pastaDoAtlas, `26.4.1_${seed}.db`));
		for (const { x, z, fora } of lista) {
			const s = { x: x + fora.x, z: z + fora.z };
			comando(`forceload add ${x} ${z}`);
			comando(`forceload add ${s.x} ${s.z}`);
			const diz = atlas.biomaEm(x, z)!;
			let r = "";
			for (const fim = Date.now() + 60_000; Date.now() < fim && (r = await vale(`execute if biome ${x} 312 ${z} minecraft:${diz}`)).startsWith("That"); ) await new Promise((ok) => setTimeout(ok, 100));
			conta.total++;
			if (r === "Test passed") conta.ceu++;
			else console.log(`  errou em ${x} ${z}: disse ${diz}, e o jogo respondeu ${r}`);
			const noChao = await vale(`execute positioned ${x} 0 ${z} positioned over ocean_floor if biome ~ ~ ~ minecraft:${diz}`) === "Test passed";
			if (noChao) conta.chao++;
			for (const fim = Date.now() + 30_000; Date.now() < fim && (r = await vale(`execute positioned ${s.x} 0 ${s.z} positioned over ocean_floor if biome ~ ~ ~ minecraft:${atlas.biomaEm(s.x, s.z)}`)).startsWith("That"); ) await new Promise((ok) => setTimeout(ok, 100));
			if (r === "Test passed") conta.solto++;
			// O /locate devolve a altura de onde saiu quando o bioma é o dali. Uma entidade serviria, mas demora a aparecer em chunk novo.
			const [, lx, ly, lz] = noChao ? await perguntar(`execute positioned ${x} 0 ${z} positioned over ocean_floor run locate biome minecraft:${diz}`, /nearest .*? at \[(-?\d+), (-?\d+), (-?\d+)\]/) : [];
			const [tx, tz] = [Math.floor(x / 512), Math.floor(z / 512)], a = cache.ler("overworld", { tx, tz }, { tx, tz })[0]!;
			if (Number(lx) === x && Number(lz) === z) conta.alturas.push(Math.abs(Number(ly) - alturaEm(a, x, z)!));
			comando("forceload remove all");
			if (conta.total % 20 === 0) console.log(`  ${conta.total} pontos, ${conta.ceu} certos`);
		}
		cache.fechar();
		conta.alturas.sort((a, b) => a - b);
		console.log(`  bioma no ponto: ${porCento(conta.ceu, conta.total)}; no chão do mesmo ponto: ${porCento(conta.chao, conta.total)}; num bloco qualquer ali perto: ${porCento(conta.solto, conta.total)}`);
		console.log(`  altura: ${porCento(conta.alturas.filter((d) => d <= 2).length, conta.alturas.length)} a até 2 blocos; a mediana erra ${conta.alturas[conta.alturas.length >> 1]}, a pior ${conta.alturas.at(-1)}`);
		if (conta.ceu < conta.total * 0.98) reprovou = true;

		// Cada vila que o atlas diz, o jogo tem de achar no mesmo lugar; e a que o jogo acha, o atlas tem de ter dito.
		const minhas = atlas.procurar(VILA, origem, raio, 100), achar = async (x: number, z: number) => {
			const [, vx, vz] = await perguntar(`execute positioned ${x} 64 ${z} run locate structure #minecraft:village`, /nearest .*? at \[(-?\d+), ~, (-?\d+)\]/);
			return { x: Number(vx), z: Number(vz) };
		};
		let certas = 0, conhecidas = 0, dentro = 0;
		for (const v of minhas) { const r = await achar(v.x, v.z); if (Math.hypot(r.x - v.x, r.z - v.z) < 32) certas++; else console.log(`  a vila de ${v.x} ${v.z} não existe; a mais perto é ${r.x} ${r.z}`); }
		for (let i = 0; i < 25; i++) {
			const r = await achar(Math.round(sortear() * raio * 0.7), Math.round(sortear() * raio * 0.7));
			if (Math.hypot(r.x, r.z) > raio) continue;
			dentro++;
			if (minhas.some((v) => Math.hypot(r.x - v.x, r.z - v.z) < 32)) conhecidas++;
			else console.log(`  o jogo achou uma vila em ${r.x} ${r.z} que o atlas não disse`);
		}
		console.log(`  vilas ditas que existem: ${porCento(certas, minhas.length)}; achadas pelo jogo que o atlas disse: ${porCento(conhecidas, dentro)}`);
		atlas.fechar();
	} finally {
		await desligar(p);
		await rm(pastaDoAtlas, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
	}
}
console.log(reprovou ? "REPROVADO" : "APROVADO");
process.exit(reprovou ? 1 : 0);
