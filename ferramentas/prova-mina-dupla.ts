/**
 * Prova de dois Golems na mesma mina, no jogo: cada um com a sua memória, ligados só pelo quadro da equipe.
 *
 *   node ferramentas/prova-mina-dupla.ts --vaga 9 --andares 40:9,16:9,-54:9 --minutos 25
 *
 * Com `--cavada`, a escada até o primeiro andar já sai pronta pelo console. Para as cenas se repetirem depressa, o console dá as ferramentas e a pressa de cavar, enche a mochila de um, mata o
 * outro, tira-o do serviço e põe lava na rocha à frente. O que se cava e se acha é tudo do mundo e deles.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { acabar, type Obra, PASSO } from "@golem/construcao";
import { type Corpo, CorpoMcpFabric, type Pos } from "@golem/corpo";
import { aproveitarEspera, ContextoVivo, Elos, escolherTerreno, passarTempo, Reflexos } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { projetoDaMina } from "../packages/construcao/src/mina.ts";
import { type Andamento, comecarMina, type Mina, trabalharNaMina } from "../packages/habilidades/src/mina.ts";
import { minaNoMundo } from "./conferir-mina.ts";
import { ate, esperarNoMundo, fechar, MundoDeTeste, prepararCliente, semGradle, TESTE } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "9" }, semente: { type: "string", default: "321" }, em: { type: "string", default: "184,257" }, andares: { type: "string", default: "40:9,16:9,-54:9" },
	minutos: { type: "string", default: "25" }, monstros: { type: "boolean", default: false }, ponte: { type: "string", default: "25649" }, cavada: { type: "boolean", default: false }, sustos: { type: "string", default: "mochila,morte,saida,lava" },
} });
const vaga = Number(values.vaga);
const NOMES = ["Golem", "Golem2"] as const;
const k = (p: Pos) => `${p.x},${p.y},${p.z}`;
const m = await MundoDeTeste.abrir({ vaga, semente: values.semente, jogadores: [], donos: [], diario: `mina-dupla-${vaga}` });
let ruins = 0;
const comeco = Date.now();
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t}`; m.anotar(l); console.log(l); };
const PASTA = join(TESTE, `mina-dupla-${vaga}`);
let segundo: ChildProcess | undefined;
const quadros: Quadro[] = [];
const relogios: NodeJS.Timeout[] = [];

/** Onde se pisa em cada passo dos túneis, como em mina.ts. */
const LADO: Record<string, readonly [number, number]> = { n: [0, -1], l: [1, 0], s: [0, 1], o: [-1, 0] };
const GIRO = "nlso";
const seguir = (p: Pos, l: string): Pos => { const [x, z] = LADO[l.toLowerCase()]!; return { x: p.x + x, y: p.y - (l === l.toLowerCase() ? 0 : 1), z: p.z + z }; };
function tuneis(topo: Pos, a: Andamento): Map<string, string> {
	const r = new Map<string, string>();
	const andar = (de: Pos, letras: string, alto: number, nome: string) => {
		const nos = [de];
		for (const l of letras) {
			const p = seguir(nos.at(-1)!, l);
			for (let y = 0; y < alto; y++) if (!r.has(k({ ...p, y: p.y + y }))) r.set(k({ ...p, y: p.y + y }), nome);
			nos.push(p);
		}
		return nos;
	};
	const escada = andar(topo, a.escada, 3, "escada");
	for (const b of a.becos ?? []) andar(topo, b, 3, "beco");
	for (const [i, g] of a.galerias.entries()) {
		if (g.saida === undefined) continue;
		const corredor = andar(escada[g.saida]!, g.letras, 2, `g${i}`);
		for (const [onde, ...lados] of g.nos) for (const [j, n] of lados.entries()) {
			andar(corredor[onde]!, GIRO[(GIRO.indexOf(a.rumo) + (j === 0 ? 3 : 1)) % 4]!.repeat(n < 0 ? -n - 1 : n), 2, `r${i}:${onde}:${j + 1}`);
		}
	}
	return r;
}

try {
	await rm(join(PASTA, "quadro.db"), { force: true });
	const ponte2 = await prepararCliente(join(PASTA, "jogo"), Number(values.ponte));
	const [jogo2] = semGradle(["Casa"], { pasta: join(PASTA, "jogo"), nome: NOMES[1], endereco: `127.0.0.1:${25600 + vaga}` }) ?? [];
	if (!jogo2) throw new Error("abra o programa uma vez antes, para o Gradle preparar o jogo");
	segundo = spawn(jogo2.java.replace(/java\.exe$/, "javaw.exe"), jogo2.opcoes, { cwd: jogo2.pasta, stdio: "ignore", env: { ...process.env, SDL_WINDOW_ACTIVATE_WHEN_SHOWN: "0" } });
	await esperarNoMundo(ponte2, NOMES[1], segundo);
	const corpos: Corpo[] = [m.corpo, new CorpoMcpFabric(ponte2)];

	const [x, z] = values.em.split(",");
	m.comando(`gamerule spawn_mobs ${values.monstros}`, "gamerule advance_time false", "gamerule keep_inventory true", "time set day", "weather clear", `forceload add ${x} ${z}`);
	for (const n of NOMES) for (const c of [`clear ${n}`, ...["stone_pickaxe 5", "iron_pickaxe 2", "stone_sword", "torch 64", "stick 16", "crafting_table", "cooked_beef 32", "cobblestone 64"].map((i) => `give ${n} ${i}`)]) m.comando(c);
	await esperar(4_000);
	for (const n of NOMES) m.comando(`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~ ~`);
	await esperar(12_000);
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const ouvido = (i: number) => (t: string) => m.anotar(`[${i + 1}] ${t}`);
	const elos = NOMES.map((n) => { const q = new Quadro(join(PASTA, "quadro.db"), n); quadros.push(q); return new Elos(q); });

	/** Cada bloco que um tirou, e cada pedra que pôs. */
	const tirados = new Map<string, number[]>();
	const postos: { p: Pos; i: number; quando: number }[] = [];
	const ctxs = corpos.map((corpo, i) => {
		const [quebrar, colocar] = [corpo.quebrar.bind(corpo), corpo.colocar.bind(corpo)];
		corpo.quebrar = async (p, ...resto) => {
			const quem = tirados.get(k(p)) ?? [];
			if (quem.at(-1) !== i) tirados.set(k(p), [...quem, i]);
			return quebrar(p, ...resto);
		};
		corpo.colocar = async (p, estado, ...resto) => { if (!estado.includes("torch")) postos.push({ p: { x: p.x, y: p.y, z: p.z }, i, quando: Date.now() }); return colocar(p, estado, ...resto); };
		const ctx = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: ouvido(i), equipe: elos[i] });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		return ctx;
	});
	const e = await m.corpo.estado();
	const t = await escolherTerreno(ctxs[0]!, acabar(projetoDaMina(["spruce", "oak"])), e);
	const { projeto, origem: o } = t;
	const no = (p: Pos) => `${o.x + p.x} ${o.y + p.y} ${o.z + p.z}`;
	m.comando(`fill ${no({ x: -1, y: 1, z: -2 })} ${no({ x: projeto.tamanho.x, y: 14, z: projeto.tamanho.z })} air`);
	for (const a of t.alicerce) m.comando(`setblock ${no(a)} cobblestone`);
	for (const b of projeto.blocos) m.comando(`setblock ${no(b)} ${b.estado}`);
	// O estoque da vila: dois baús ao ar livre, em frente à casa.
	const frente = PASSO[projeto.entrada.rumo];
	const estoque = [0, 2].map((d) => ({ x: o.x + projeto.entrada.x - 7 * frente.x + d * frente.z, y: o.y + 1, z: o.z + projeto.entrada.z - 7 * frente.z + d * frente.x }));
	for (const p of estoque) m.comando(`fill ${p.x - 2} ${p.y} ${p.z - 2} ${p.x + 2} ${p.y + 5} ${p.z + 2} air`, `fill ${p.x - 2} ${p.y - 1} ${p.z - 2} ${p.x + 2} ${p.y - 1} ${p.z + 2} grass_block`);
	for (const p of estoque) m.comando(`setblock ${p.x} ${p.y} ${p.z} chest`);
	await esperar(3_000);
	for (const n of NOMES) m.comando(`tp ${n} ${no(projeto.entrada)}`, `spawnpoint ${n} ${no(projeto.entrada)}`, `effect give ${n} haste infinite 1 true`);
	m.comando("kill @e[type=item]");
	await esperar(2_000);
	const obras = NOMES.map(() => ({ id: 1, dono: "x", nomeDoDono: "Ana", nome: "mina", pedido: {}, fase: "pronta", desenho: "estilo", perto: e, dimensao: e.dimensao, ...structuredClone(t) }) as unknown as Mina & Obra);
	for (const [i, obra] of obras.entries()) {
		const mina = comecarMina(obra);
		const modelo = mina.galerias[0]!;
		mina.galerias = values.andares.split(",").map((a) => { const [y, comprido] = a.split(":").map(Number); return { ...modelo, nos: [], y: y!, ate: comprido! }; });
		const { memoria } = ctxs[i]!;
		memoria.guardar("estoque da equipe", estoque);
		memoria.guardar("meus", estoque.map(k));
		for (const p of estoque) memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: e.dimensao, ...p, dados: { itens: {} } });
	}
	linha(true, `casa da mina em ${no({ x: 0, y: 0, z: 0 })}, virada para ${projeto.entrada.rumo}; dois Golems, com pressa II e ferramentas dadas`);

	const cavando = Date.now();
	const segundos = () => Math.round((Date.now() - cavando) / 1000);
	const acaba = cavando + Number(values.minutos) * 60_000;
	/** Um golpe do console por vez, no Golem que está no meio de um ramal, e o que se espera depois. */
	const sustos: { tipo: string; i: number; ramal: string; em: number; voltou?: string }[] = [];
	const deFora = [0, 0];
	const mortes = [0, 0];
	const pausa = [0, 0];
	const abertosDe = (i: number, ramal: string) => {
		const [, g, onde, lado] = /^r(\d+):(\d+):(\d)$/.exec(ramal)!.map(Number);
		return obras[i]!.mina!.galerias[g!]!.nos.find((n) => n[0] === onde)?.[lado as 1 | 2] ?? -1;
	};
	const fila = values.sustos.split(",").filter(Boolean);
	const paraFazer = Array.from({ length: 4 }, () => fila).flat();
	const olhar = () => {
		for (const [i, obra] of obras.entries()) {
			const ramal = obra.mina!.minha ?? "";
			for (const s of sustos) {
				if (s.voltou || Date.now() - s.em < 3_000) continue;
				const n = Math.max(...obras.map((_, j) => abertosDe(j, s.ramal)));
				if (n >= 0) {
					const quem = [...tirados].findLast(([c]) => tuneis(topo, obras[0]!.mina!).get(c) === s.ramal)?.[1].at(-1);
					s.voltou = `Golem ${quem === undefined ? "?" : quem + 1} acabou o ramal, com ${n} blocos, ${Math.round((Date.now() - s.em) / 1000)} s depois`;
				}
			}
			if (!ramal.startsWith("r") || !elos[1 - i]!.alheias().has(`${nome}/${ramal}`) || sustos.some((s) => !s.voltou) || Date.now() - (sustos.at(-1)?.em ?? cavando) < 25_000) continue;
			const n = abertosDe(i, ramal);
			if (n > -4 || n < -6 || paraFazer.length === 0) continue;
			const tipo = paraFazer.shift()!;
			sustos.push({ tipo, i, ramal, em: Date.now() });
			m.anotar(`! ${tipo} no Golem ${i + 1}, em ${ramal} com ${-n - 1} blocos`);
			if (tipo === "mochila") for (const item of ENTULHO) m.comando(`give ${NOMES[i]} ${item}`);
			else if (tipo === "morte") m.comando(`kill ${NOMES[i]}`);
			else if (tipo === "saida") { pausa[i] = Date.now() + 40_000; ctxs[i]!.interromper("o dono chamou"); }
			else {
				// Na rocha, três blocos à frente de quem cava.
				const [ponta, antes] = [...tuneis(topo, obra.mina!)].filter(([, r]) => r === ramal).map(([c]) => c.split(",").map(Number)).filter(([, y]) => y === Math.min(...[...tuneis(topo, obra.mina!)].filter(([, r]) => r === ramal).map(([c]) => Number(c.split(",")[1])))).slice(-2).reverse();
				const [dx, dz] = [ponta![0]! - antes![0]!, ponta![2]! - antes![2]!];
				const p = { x: ponta![0]! + 3 * dx, y: ponta![1]!, z: ponta![2]! + 3 * dz };
				m.comando(`fill ${p.x - Math.abs(dz)} ${p.y} ${p.z - Math.abs(dx)} ${p.x + Math.abs(dz)} ${p.y + 1} ${p.z + Math.abs(dx)} lava replace #base_stone_overworld`);
			}
			return;
		}
	};
	const ENTULHO = ["feather", "bone", "string", "leather", "paper", "egg", "sugar", "flint", "clay_ball", "brick", "slime_ball", "gunpowder", "glowstone_dust", "ink_sac", "cocoa_beans", "red_dye", "blue_dye", "white_dye", "honeycomb", "rabbit_hide", "nether_wart", "blaze_rod", "quartz", "prismarine_shard", "emerald", "amethyst_shard", "echo_shard", "spider_eye"];
	const { entrada, vazios, blocos } = projeto;
	const piso = new Set(blocos.filter((b) => b.y === 0).map(k));
	const longe = (p: Pos) => (p.x - entrada.x) * frente.x + (p.z - entrada.z) * frente.z;
	const [boca] = vazios.filter((v) => v.y === 1 && longe(v) >= 2 && !piso.has(k({ ...v, y: 0 }))).sort((a, b) => longe(a) - longe(b));
	const topo = { x: o.x + boca!.x - frente.x, y: o.y + 1, z: o.z + boca!.z - frente.z };
	const nome = `mina:${e.dimensao}:${k(topo)}`;

	if (values.cavada) {
		const rumo = [...GIRO].find((l) => LADO[l]![0] === frente.x && LADO[l]![1] === frente.z)!;
		const virada = (l: string, v: number) => GIRO[(GIRO.indexOf(l) + v + 4) % 4]!;
		const [lx, lz] = LADO[virada(rumo, 1)]!;
		const giro = ((projeto.tamanho.x - 1) / 2 - boca!.x) * lx + ((projeto.tamanho.z - 1) / 2 - boca!.z) * lz >= 0 ? 1 : -1;
		let letras = rumo.toUpperCase().repeat(5);
		for (let l = rumo; letras.length < topo.y - obras[0]!.mina!.galerias[0]!.y;) letras += (l = virada(l, giro)).toUpperCase().repeat(4);
		letras = letras.slice(0, topo.y - obras[0]!.mina!.galerias[0]!.y);
		const degraus: Pos[] = [];
		for (const l of letras) degraus.push(seguir(degraus.at(-1) ?? topo, l));
		for (const p of degraus) if (p.y + 3 < o.y) m.comando(`fill ${p.x - 1} ${p.y - 1} ${p.z - 1} ${p.x + 1} ${p.y + 3} ${p.z + 1} stone`);
		for (const p of degraus) m.comando(`fill ${k(p).replaceAll(",", " ")} ${p.x} ${Math.min(p.y + 2, o.y)} ${p.z} air`);
		const tochas = degraus.filter((_, i) => i % 5 === 3);
		for (const p of tochas) m.comando(`setblock ${k(p).replaceAll(",", " ")} torch`);
		for (const obra of obras) Object.assign(obra.mina!, { escada: letras, luz: letras.length, tochas: structuredClone(tochas) });
		await esperar(2_000);
	}
	const rs = ["", ""];
	const falhas = [0, 0];
	/** Quanto tempo cada um passou cavando, esperando a vez ou fora. */
	const parados = [0, 0];
	const cavar = async (i: number) => {
		const ctx = ctxs[i]!;
		const meios = { salvar: () => {}, avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
			m.anotar(`[${i + 1}] pediu ${ps.map((p) => `${p.quantidade} ${p.item}`).join(", ")}`);
			for (const p of ps) m.comando(`give ${NOMES[i]} ${p.item} ${p.quantidade}`);
			await esperar(1_500);
			return "andou" as const;
		} };
		while (rs[i] !== "pronto" && Date.now() < acaba && falhas[i]! < 15) {
			try {
				if (pausa[i]! > Date.now()) { await esperar(500); deFora[i]! += 500; continue; }
				ctx.liberar();
				rs[i] = await trabalharNaMina(ctx, obras[i]!, meios, 1);
				if (rs[i] === "esperando") { await esperar(4_000); parados[i]! += 4_000; }
			} catch (x) {
				const morto = (await corpos[i]!.estado().catch(() => undefined))?.vida;
				m.anotar(`[${i + 1}] falha: ${(x as Error).name}: ${(x as Error).message}`);
				if (morto === undefined || morto <= 0 || (x as Error).name === "Morreu") {
					mortes[i]!++;
					await corpos[i]!.renascer().catch(() => undefined);
					await ate(15, async () => (await corpos[i]!.estado()).vida > 0, 500);
					m.comando(`effect give ${NOMES[i]} haste infinite 1 true`);
					await esperar(3_000);
				} else if ((x as Error).name !== "Interrompida") falhas[i]!++;
				await esperar(1_000);
			}
		}
	};
	const antes = [Date.now(), Date.now()];
	for (const [i, ctx] of ctxs.entries()) {
		relogios.push(setInterval(() => void corpos[i]!.estado().then((s) => { passarTempo(ctx, s, Date.now() - antes[i]!); antes[i] = Date.now(); elos[i]!.estou(s); }).catch(() => {}), 1_000));
		relogios.push(setInterval(() => { try { elos[i]!.pulsar(ctx); } catch (x) { m.anotar(`quadro: ${(x as Error).message}`); } }, 1_000));
		relogios.push(setInterval(() => void corpos[i]!.estado().then((s) => m.anotar(`[${i + 1}] · em ${Math.floor(s.x)} ${Math.floor(s.y)} ${Math.floor(s.z)}, vida ${s.vida}; ${obras[i]!.mina!.minha}; escada ${obras[i]!.mina!.escada.length}, corredores ${obras[i]!.mina!.galerias.map((g) => g.letras.length).join(" ")}`)).catch(() => {}), 10_000));
	}
	relogios.push(setInterval(() => { try { olhar(); } catch (x) { m.anotar(`olhar: ${(x as Error).stack}`); } }, 300));
	await Promise.all([cavar(0), cavar(1)]);
	for (const r of relogios.splice(0)) clearInterval(r);
	const mina = obras[0]!.mina!;
	linha(rs.every((r) => r === "pronto"), `${rs.join(" e ")}, falhas ${falhas.join(" e ")}, em ${(segundos() / 60).toFixed(1)} min; fora do serviço ${parados.map((x) => Math.round(x / 1000)).join(" e ")} s`);
	m.anotar(`escada ${mina.escada} becos ${JSON.stringify(mina.becos ?? [])} ${JSON.stringify(mina.galerias.map((g) => [g.letras, g.nos]))}`);
	linha(JSON.stringify(mina.galerias.map((g) => [g.letras, g.nos])) === JSON.stringify(obras[1]!.mina!.galerias.map((g) => [g.letras, g.nos])), `os dois contam a mesma mina: corredores ${mina.galerias.map((g) => g.letras.length).join(" ")}, ramais ${mina.galerias.map((g) => g.nos.flatMap(([, a, b]) => [a, b]).join("/")).join(" ")}`);
	for (const s of sustos) linha(s.voltou !== undefined, `${s.tipo} no Golem ${s.i + 1} em ${s.ramal}: ${s.voltou ?? "o ramal ficou por fazer"}`);
	const provocadas = [0, 1].map((i) => sustos.filter((s) => s.tipo === "morte" && s.i === i).length);
	const contadas = await Promise.all(NOMES.map((n) => m.placar(n, "deathCount").catch(() => 0)));
	linha(mortes.every((n, i) => n <= provocadas[i]!), `mortes: ${mortes.join(" e ")}, das quais ${provocadas.join(" e ")} pelo console${contadas.some(Boolean) ? ` (placar ${contadas.join(" e ")})` : ""}`);
	const onde = await Promise.all(corpos.map((c) => c.estado()));
	linha(onde.every((s) => s.y >= o.y), `terminaram em ${onde.map((s) => `${Math.floor(s.x)} ${Math.floor(s.y)} ${Math.floor(s.z)}`).join(" e ")}`);

	const mapa = tuneis(topo, mina);
	// A espera da fornalha, da casa e de dentro da mina, sem pedra nem carvão na mochila: a parede do túnel está logo ali.
	const naParede = new Set([...mapa.keys()].flatMap((c) => { const [a, b, d] = c.split(",").map(Number) as [number, number, number]; return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([dx, dy, dz]) => k({ x: a + dx!, y: b + dy!, z: d + dz! })); }).filter((c) => !mapa.has(c)));
	const tudo = async (i: number) => (await corpos[i]!.inventario()).reduce((s, p) => s + (/coal|cobble|raw_|_log/.test(p.item) ? p.quantidade : 0), 0);
	const comum = async (i: number, rodada: number) => {
		const dentro = (rodada + i) % 2 === 0;
		const corredor = [...mapa].filter(([, r]) => r === "g0").map(([c]) => c.split(",").map(Number) as [number, number, number]);
		const [x0, y0, z0] = corredor[Math.max(0, corredor.length - 1 - 4 * i)]!;
		const y1 = Math.min(...corredor.map(([, y]) => y));
		m.comando(`clear ${NOMES[i]} #coals`, `clear ${NOMES[i]} cobblestone`, dentro ? `tp ${NOMES[i]} ${x0} ${y1} ${z0}` : `tp ${NOMES[i]} ${no(projeto.entrada)}`);
		await esperar(2_500);
		// Um carvão que ele vê da parede, posto pelo console: este ele pode levar.
		const ao = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: x0 + dx!, y: y1 + 1, z: z0 + dz! })).find((p) => naParede.has(k(p)));
		if (dentro && rodada > 0) m.comando(`give ${NOMES[i]} cobblestone 16`);
		if (dentro && ao) m.comando(`setblock ${ao.x} ${ao.y} ${ao.z} coal_ore`);
		await esperar(500);
		const s = await corpos[i]!.estado();
		const antes = await tudo(i);
		const quebrados = new Set(tirados.keys());
		const r = await aproveitarEspera(ctxs[i]!, { onde: dentro ? { x: x0, y: y1, z: z0 } : { x: o.x + projeto.entrada.x, y: o.y + 1, z: o.z + projeto.entrada.z }, dimensao: s.dimensao, item: "iron_ingot", quantidade: 16, faltaMs: 150_000, pus: true, falhas: 0 }, new Map()).catch((x) => (x as Error).message);
		const furou = [...tirados].filter(([c, quem]) => !quebrados.has(c) && naParede.has(c) && quem.at(-1) === i).map(([c]) => c);
		const pedras = furou.filter((c) => !postos.some(({ p }) => k(p) === c));
		linha(pedras.length === 0, `espera ${dentro ? "dentro da mina" : "na casa"}, Golem ${i + 1}: ${r}, juntou ${await tudo(i) - antes}; blocos da parede tirados ${furou.length}, sem pedra de volta ${pedras.length}${pedras[0] ? `, como ${pedras[0]}` : ""}`);
	};
	for (let rodada = 0; rodada < 2; rodada++) await Promise.all([comum(0, rodada), comum(1, rodada)]);
	const cada = [0, 1].map((i) => [...tirados].filter(([c, quem]) => mapa.has(c) && quem.includes(i)).length);
	linha(Math.min(...cada) > mapa.size / 10, `células dos túneis abertas por cada um: ${cada.join(" e ")}`);
	// Quem herda um ramal acaba o bloco que o outro deixou começado.
	const herdados = new Set(sustos.filter((s) => s.tipo === "morte" || s.tipo === "saida").map((s) => s.ramal));
	const juntos = [...tirados].filter(([c, quem]) => mapa.has(c) && !herdados.has(mapa.get(c)!) && new Set(quem).size > 1);
	linha(juntos.length === 0, `blocos dos túneis cavados pelos dois: ${juntos.length}${juntos[0] ? `, como ${juntos.slice(0, 4).map(([c]) => `${c} (${mapa.get(c)})`).join(" ")}` : ""}`);
	const fechou = postos.filter(({ p, i }) => mapa.has(k(p)) && (tirados.get(k(p)) ?? []).some((q) => q !== i));
	linha(fechou.length === 0, `pedra posta por um no túnel que o outro abriu: ${fechou.length}${fechou[0] ? `, como ${k(fechou[0].p)} (${mapa.get(k(fechou[0].p))})` : ""}`);

	m.comando("save-all flush");
	await esperar(6_000);
	const { abertas, escuras, molhadas, tochas, fundo } = minaNoMundo(abrirMundo(join(TESTE, `servidor${vaga}`, "world")), { projeto, origem: o });
	const alem = abertas.filter((p) => p.y < o.y && !mapa.has(k(p)));
	linha(alem.length === 0, `${abertas.length} células abertas da boca até y ${fundo}; fora dos túneis, por furo na parede: ${alem.length}${alem[0] ? `, como ${alem.slice(0, 4).map(k).join(" ")}` : ""}`);
	const alcancadas = new Set(abertas.map(k));
	const fechadas = [...mapa].filter(([c, r]) => r !== "beco" && Number(c.split(",")[1]) < o.y && !alcancadas.has(c));
	linha(fechadas.length === 0, `células dos túneis que ficaram fechadas: ${fechadas.length}${fechadas[0] ? `, como ${fechadas.slice(0, 4).map(([c, r]) => `${c} (${r})`).join(" ")}` : ""}`);
	linha(escuras.length === 0, `sem luz: ${escuras.length}${escuras[0] ? `, como ${escuras.slice(0, 4).map((p) => `${k(p)} (${mapa.get(k(p))})`).join(" ")}` : ""}; tochas: ${tochas}`);
	linha(molhadas.length === 0, `com água ou lava: ${molhadas.length}`);
	const conteudo = async (p: string) => [...((await m.perguntar(`data get block ${p} Items`, /block data: (.*)|Found no elements matching/).catch(() => undefined))?.[1] ?? "").matchAll(/id: "minecraft:(\w+)"|count: (\d+)/g)].map((r) => r[1] ?? r[2]).join(" ");
	const minerios: Record<string, number> = {};
	for (const n of NOMES) for (const i of ["raw_iron", "raw_copper", "raw_gold", "coal", "diamond", "redstone", "lapis_lazuli"]) minerios[i] = (minerios[i] ?? 0) + await m.quantos(n, i);
	linha(true, `na mochila dos dois: ${Object.entries(minerios).map(([i, n]) => `${n} ${i}`).join(", ")}`);
	for (const p of estoque) linha(true, `estoque da vila em ${k(p)}: ${await conteudo(`${p.x} ${p.y} ${p.z}`) || "vazio"}`);
	for (const b of blocos.filter((b) => /^(chest|furnace)\b/.test(b.estado))) linha(true, `${b.estado.split("[")[0]} da casa em ${no(b)}: ${await conteudo(no(b)) || "vazio"}`);
} catch (x) {
	ruins++;
	console.log(`✖ ${(x as Error).stack}`);
	m.anotar(`✖ ${(x as Error).message}`);
} finally {
	for (const r of relogios) clearInterval(r);
	if (segundo) fechar(segundo);
	await m.fechar();
	for (const q of quadros) q.fechar();
	console.log(`${((Date.now() - comeco) / 60_000).toFixed(1)} min ao todo`);
}
process.exit(ruins === 0 ? 0 : 1);
