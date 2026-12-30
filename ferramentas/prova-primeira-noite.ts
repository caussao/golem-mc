/**
 * Prova da primeira noite, no jogo de verdade e em sobrevivência normal, com monstros.
 *
 *   node ferramentas/prova-primeira-noite.ts --vaga 3 --semente 401                    do zero: um Golem, nada na mochila, ergue o dormitório
 *   node ferramentas/prova-primeira-noite.ts --vaga 240 --parte dormir --semente 401   quatro Golems dormem nele, com monstros em volta
 *   node ferramentas/prova-primeira-noite.ts --vaga 290 --parte camas --semente 401   do zero: um junta as camas dos quatro, os outros buscam madeira e comida
 *   node ferramentas/prova-primeira-noite.ts --vaga 290 --parte la                      três camas prontas, uma lã no baú e duas com quem está a 300 blocos: a quarta tem de sair antes da noite
 *   node ferramentas/prova-primeira-noite.ts --vaga 3 --parte buraco --semente 401     ergue a praça e tapa os buracos da natureza dentro da vila
 *
 *   Com --dois, na parte camas: o quarto também procura lã, para o lado contrário.
 *
 * Os Golems recebem as mesmas tarefas que o chefe daria. Quem mede são o relógio, o placar de mortes e o mundo gravado pelo servidor.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { areaDaVila, chaoDoLote, colunaEm, lugaresDasCamas, type Lote, planejarVila, raioDaVila, type Relevo, type Vila, voltaDoLote } from "@golem/construcao";
import { CorpoMcpFabric, Ponte, type Pos } from "@golem/corpo";
import { Elos } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "3" }, semente: { type: "string", default: "401" }, parte: { type: "string", default: "erguer" }, minutos: { type: "string", default: "15" }, em: { type: "string" }, dois: { type: "boolean", default: false }, noites: { type: "string", default: "cedo,natural,cercada" } } });
const dormir = values.parte === "dormir", repartida = values.parte === "la", equipe = dormir || repartida || values.parte === "camas";
const nomes = equipe ? ["Golem", "Golem2", "Golem3", "Golem4"] : ["Golem"];
const pasta = join(TESTE, "primeira-noite");
const nome = `${values.parte}-${values.semente}${values.em ? `-${values.em.replace(/[^\d-]+/g, "_")}` : ""}`;
await mkdir(pasta, { recursive: true });
/** O que os quatro combinam entre si, como os programas de verdade: vazio a cada rodada, e só desta vaga. */
const quadro = join(pasta, `equipe${values.vaga}`, "quadro.db");
await rm(join(pasta, `equipe${values.vaga}`), { recursive: true, force: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: nomes, semente: values.semente, jogadores: [], donos: [], diario: `noite-${nome}` });
const linha = (t: string) => { console.log(t); m.anotar(t); };
let falhas = 0;
const conferir = (oque: string, ok: boolean, detalhe: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${oque}: ${detalhe}`); };
const segundos = (desde: number) => Math.round((Date.now() - desde) / 1000);
/** A hora do servidor, de 0 a 23999. Anoitece perto de 13000. */
const hora = async () => Number((await m.perguntar("time query day", /day is at (\d+)|time is (\d+)|(\d+) tick/i)).slice(1).find(Boolean)) % 24_000;
const mortes = async (quem: string) => Number((await m.perguntar(`scoreboard players get ${quem} mortes`, new RegExp(`${quem} has (\\d+) \\[|Can't get value`)))[1] ?? 0);
const gravado = async () => {
	await m.perguntar("save-all flush", /Saved the game/);
	return abrirMundo(join(TESTE, `servidor${values.vaga}`, "world"));
};

/** Colunas da vila de onde quem cai não sai andando, contadas do terreno olhado, sem saber o que o plano fez. */
function semSaida(r: Relevo, v: Vila): string[] {
	const salvas = new Set<string>(), fila: [number, number][] = [], a = areaDaVila(v, 16);
	const salvar = (x: number, z: number) => { if (!salvas.has(`${x},${z}`)) { salvas.add(`${x},${z}`); fila.push([x, z]); } };
	for (let x = r.x; x < r.x + r.largura; x++) for (let z = r.z; z < r.z + r.fundo; z++) if (x === r.x || z === r.z || x === r.x + r.largura - 1 || z === r.z + r.fundo - 1 || colunaEm(r, x, z)!.agua) salvar(x, z);
	for (let f; (f = fila.pop()); ) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
		const deLa = colunaEm(r, f[0] + dx, f[1] + dz);
		if (deLa && colunaEm(r, ...f)!.y - deLa.y <= 1) salvar(f[0] + dx, f[1] + dz);
	}
	const presas: string[] = [];
	for (let x = a.x; x < a.x + a.largura; x++) for (let z = a.z; z < a.z + a.fundo; z++) if (colunaEm(r, x, z) && !salvas.has(`${x},${z}`)) presas.push(`${x} ${colunaEm(r, x, z)!.y} ${z}`);
	return presas;
}

const gerentes = new Map<string, Gerente>();
const memorias: Memoria[] = [];
let vezes = 0;
/** Entrega uma tarefa como o chefe faria e espera o fim. */
async function mandar(quem: string, t: Record<string, unknown> & { tipo: string; texto: string }, prazo: number) {
	const g = gerentes.get(quem)!, chave = `noite${++vezes}`, desde = Date.now();
	g.equipe.receber({ ...t, chave } as unknown as TarefaDeEquipe);
	const entrega = async () => (await g.equipe.retrato()).entregas.find((x) => x.chave === chave);
	await ate(prazo, async () => (await entrega())?.estado !== "fazendo", 500);
	const e = await entrega();
	g.equipe.soltar(chave);
	return { pronto: e?.estado === "pronto", e, como: `${e?.estado ?? "sumiu"} em ${segundos(desde)} s${e?.motivo ? ` (${e.motivo})` : ""}` };
}

try {
	await esperar(4_000);
	// O arnês deixa um só pular a noite; aqui todos têm de estar na cama, como numa partida.
	m.comando("gamerule players_sleeping_percentage 100", "difficulty normal", "scoreboard objectives add mortes deathCount", ...nomes.flatMap((n) => [`scoreboard players set ${n} mortes 0`, `clear ${n}`]), "time set 0", "weather clear");
	const [ex, ez] = (values.em ?? "0,0").split(",").map(Number) as [number, number];
	if (values.em) {
		m.comando(`forceload add ${ex} ${ez}`);
		// Onde o mapa ainda não carregou, o teleporte falha calado.
		if (!await ate(60, async () => {
			m.comando(`execute positioned ${ex} ~ ${ez} positioned over motion_blocking_no_leaves run tp @a ~ ~1 ~`);
			await esperar(1_000);
			const q = await m.posicao("Golem");
			return Math.hypot(q.x - ex, q.z - ez) < 8;
		}, 1_000)) throw new Error(`não cheguei a ${ex} ${ez}`);
		m.comando("forceload remove all");
	}
	await esperar(10_000);
	for (const n of nomes) {
		const ponte = await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"));
		const g = new Gerente({ corpo: new CorpoMcpFabric(ponte), memoria: memorias[memorias.push(new Memoria(":memory:")) - 1]!, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", ...(equipe ? { elos: new Elos(new Quadro(quadro, n)) } : {}), registrar: (t) => m.anotar(`[${n}] ${t}`) });
		gerentes.set(n, g);
		g.rodar().catch((x: unknown) => linha(`✖ ${n} parou: ${(x as Error).message}`));
	}
	if (values.parte === "camas" || repartida) {
		const p = await m.posicao("Golem"), centro = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }, inicio = Date.now();
		const { relevo, madeira = "oak" } = (await mandar("Golem", { tipo: "olhar", texto: "olhar o terreno", centro, raio: 40 }, 120)).e as { relevo: Relevo; madeira?: string };
		// Um baú na praça, como o dormitório deixa. Tudo o mais eles conseguem.
		// No chão: numa mata fechada eles nascem em cima das copas.
		const chao = Array.from({ length: relevo.largura * relevo.fundo }, (_, i) => ({ x: relevo.x + i % relevo.largura, z: relevo.z + Math.floor(i / relevo.largura) }))
			.map((c) => ({ ...c, c: colunaEm(relevo, c.x, c.z) })).filter(({ c }) => c && !c.ruim && !c.agua).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0]!;
		const bau = { x: chao.x, y: chao.c!.y + 1, z: chao.z };
		m.comando(`setblock ${bau.x} ${bau.y - 1} ${bau.z} dirt`, `setblock ${bau.x} ${bau.y} ${bau.z} chest`, `setblock ${bau.x} ${bau.y + 1} ${bau.z} air`);
		for (const x of memorias) { x.guardar("meus", [`${bau.x},${bau.y},${bau.z}`]); x.guardar("estoque da equipe", [bau]); }
		/** Contado no servidor: camas prontas, e as que a lã de cada mochila já dá. */
		const contar = async () => {
			const textos = [(await m.perguntar(`data get block ${bau.x} ${bau.y} ${bau.z} Items`, /has the following block data: (.*)|Found no elements|is not a block entity/))[1] ?? ""];
			for (const n of nomes) textos.push((await m.perguntar(`data get entity ${n} Inventory`, new RegExp(`${n} has the following entity data: (.*)`)))[1] ?? "");
			let camas = 0, las = 0;
			const cada = textos.map((t) => {
				const soma = new Map<string, number>();
				for (const [pilha] of t.matchAll(/\{[^{}]*\}/g)) {
					const id = /id: "minecraft:(\w+_(?:bed|wool))"/.exec(pilha)?.[1];
					if (id) soma.set(id, (soma.get(id) ?? 0) + Number(/count: (\d+)/.exec(pilha)?.[1] ?? 1));
				}
				for (const [i, q] of soma) if (i.endsWith("_bed")) camas += q; else las += Math.floor(q / 3);
				return [...soma].map(([i, q]) => `${q} ${i}`).join(" ") || "-";
			});
			return { camas, las, cada };
		};
		if (repartida) {
			m.comando(...["white_bed", "white_bed", "white_bed", "white_wool", "oak_log 16"].map((i, n) => `item replace block ${bau.x} ${bau.y} ${bau.z} container.${n} with ${i}`), `forceload add ${bau.x + 300} ${bau.z}`);
			m.comando("time set 8500");
			for (const x of memorias) x.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, origem: "visto", dados: { itens: { white_bed: 3, white_wool: 1, oak_log: 16 } } });
			await esperar(15_000);
		}
		const serve = { baus: [bau] };
		const tarefas = [
			{ tipo: "juntar", texto: "juntar 32 toras", item: `${madeira}_log`, quantidade: 32, ...serve }, repartida ? { tipo: "juntar", texto: "juntar 32 pedras", item: "cobblestone", quantidade: 32, ...serve } : { tipo: "juntar", texto: "juntar 4 camas", item: "white_bed", quantidade: 4, ...serve },
			{ tipo: "juntar", texto: "juntar comida", item: "comida", quantidade: 24, ...serve },
			// Como o chefe faz no primeiro dia: o segundo começa pelo lado contrário.
			values.dois ? { tipo: "juntar", texto: "juntar 4 camas", item: "white_bed", quantidade: 4, rumo: { ...bau, x: bau.x - 100 }, ...serve } : { tipo: "juntar", texto: "juntar 32 toras", item: `${madeira}_log`, quantidade: 32, ...serve },
		];
		const fins = nomes.map(async (n, i) => linha(`  ${n}, ${tarefas[i]!.texto}: ${(await mandar(n, tarefas[i]!, Number(values.minutos) * 60)).como}`));
		if (repartida) {
			// Só depois de começar: ao receber a tarefa com os baús longe, ele já iria de /tp até eles.
			await esperar(8_000);
			m.comando(`execute positioned ${bau.x + 300} ~ ${bau.z} positioned over motion_blocking_no_leaves run tp Golem3 ~ ~1 ~`, "forceload remove all");
			await esperar(1_500);
			const q = await m.posicao("Golem3");
			m.comando("give Golem3 white_wool 2");
			linha(`  Golem3 recebeu 2 lãs a ${Math.round(Math.hypot(q.x - bau.x, q.z - bau.z))} blocos do baú, aos ${segundos(inicio)} s`);
		}
		let feitas = { camas: 0, las: 0, cada: [] as string[] }, antes = "", todas: number | undefined;
		while (segundos(inicio) < Number(values.minutos) * 60 && await hora() < 12_500) {
			feitas = await contar();
			if (feitas.cada.join() !== antes) linha(`  ${segundos(inicio)} s: ${feitas.camas} camas e lã para mais ${feitas.las}; baú ${feitas.cada.join(" | ")}`);
			antes = feitas.cada.join();
			if (feitas.camas >= 4) { todas = segundos(inicio); break; }
			await esperar(5_000);
		}
		conferir("quatro camas antes da primeira noite", todas !== undefined, `${feitas.camas} camas e lã para mais ${feitas.las} em ${todas ?? segundos(inicio)} s, hora ${await hora()}; mortes ${(await Promise.all(nomes.map(mortes)).catch(() => [])).join(" ")}`);
		await Promise.race([Promise.all(fins), esperar(120_000)]);
		feitas = await contar();
		linha(`  no fim: baú ${feitas.cada.join(" | ")}`);
		await m.fechar();
		process.exit(falhas === 0 ? 0 : 1);
	}
	const casas = (["cabana", "campo", "pedra", "cabana", "campo", "pedra"] as const).map((estilo) => ({ estilo }));
	const p = await m.posicao("Golem");
	const centro = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
	const inicio = Date.now();
	const olhou = await mandar("Golem", { tipo: "olhar", texto: "olhar o terreno", centro, raio: raioDaVila(casas.length + 2) }, 120);
	const { relevo, madeira = "oak" } = olhou.e as { relevo: Relevo; madeira?: string };
	// Se não houver plano, é por este chão que se descobre por quê.
	await writeFile(join(pasta, `${nome}.json`), JSON.stringify({ centro, relevo }));
	linha(`olhei de ${centro.x} ${centro.y} ${centro.z}: ${relevo.colunas.filter((c) => c.ruim).length} de ${relevo.colunas.length} colunas não servem`);
	let vila: Vila | undefined;
	for (let n = casas.length; !vila; n--) try { vila = planejarVila({ centro, dimensao: "overworld", madeira, casas: casas.slice(0, n), dormitorio: true }, relevo); } catch (x) { if (n <= 1) throw x; }
	const l = vila.lotes.find((x) => x.dormitorio) as Required<Lote>;
	const volta = voltaDoLote(vila, relevo, l), o = l.origem;
	await writeFile(join(pasta, `${nome}.json`), JSON.stringify({ vila, relevo }));
	const conta = new Map<string, number>();
	for (const b of l.projeto.blocos) { const id = b.estado.replace(/\[.*/, ""); conta.set(id, (conta.get(id) ?? 0) + 1); }
	linha(`terreno olhado em ${segundos(inicio)} s, madeira ${madeira}, praça em ${vila.centro.x} ${vila.centro.y} ${vila.centro.z}; dormitório em ${o.x} ${o.y} ${o.z}, terra em volta: tirar ${volta.length}, pôr ${l.alicerce.length}; ${[...conta].map(([i, n]) => `${n} ${i}`).join(", ")}`);
	const entregar = (x: Required<Lote>) => ({ chave: `noite/${x.id}`, nome: x.nome, dimensao: "overworld", projeto: x.projeto, origem: x.origem, alicerce: x.alicerce, chao: chaoDoLote(vila!, relevo, x), volta: voltaDoLote(vila!, relevo, x) });
	if (values.parte === "buraco") {
		const buracos = (v: Vila) => v.lotes.filter((x) => x.tipo === "buraco") as Required<Lote>[];
		const antes = buracos(vila);
		linha(`${antes.length} buracos no plano: ${antes.map((b) => `${b.projeto.blocos.length} colunas em ${b.origem.x} ${b.y} ${b.origem.z}, fundo de ${Math.max(...b.projeto.blocos.map((c) => b.origem.y + c.y - colunaEm(relevo, b.origem.x + c.x, b.origem.z + c.z)!.y))}`).join("; ")}`);
		// A praça vem com o material dado, para dividir o buraco com ela como na vila; a terra do buraco ele cava.
		m.comando(...["iron_shovel", "iron_pickaxe", "iron_axe", "cobblestone 64", "cobblestone 64", `${madeira}_planks 32`, `${madeira}_fence 16`, "torch 16", "cooked_beef 16"].map((i) => `give Golem ${i}`));
		await esperar(2_000);
		linha(`  praça: ${(await mandar("Golem", { tipo: "erguer", texto: "praça", obra: entregar(vila.lotes[0] as Required<Lote>) }, 900)).como}`);
		for (const b of antes) {
			const r = await mandar("Golem", { tipo: "erguer", texto: b.nome, obra: entregar(b) }, 600), w = await gravado();
			const postos = b.projeto.blocos.filter((c) => /dirt|grass_block/.test(w.estado({ x: b.origem.x + c.x, y: b.origem.y + c.y, z: b.origem.z + c.z }) ?? "")).length;
			conferir(b.nome, r.pronto && postos === b.projeto.blocos.length, `${r.como}; ${postos} de ${b.projeto.blocos.length} colunas tapadas no mundo gravado`);
			m.comando("gamemode spectator Golem", `tp Golem ${b.origem.x - 6} ${b.y + 10} ${b.origem.z - 6} facing ${b.origem.x + 2} ${b.y} ${b.origem.z + 2}`);
			await esperar(4_000);
			await writeFile(join(pasta, `${nome}-${b.id}.png`), await m.foto());
			m.comando("gamemode survival Golem", `execute positioned ${vila.centro.x + 2} ~ ${vila.centro.z + 2} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`);
			await esperar(2_000);
		}
		// O terreno olhado de novo diz se ainda há onde cair. O que fica encostado em casa se tapa quando ela for erguida.
		const novo = (await mandar("Golem", { tipo: "olhar", texto: "olhar de novo", centro: vila.centro, raio: raioDaVila(casas.length + 2) }, 120)).e!.relevo!;
		const [havia, sobram] = [semSaida(relevo, vila), semSaida(novo, vila)];
		conferir("buracos sem saída na vila", havia.length > 0 && sobram.length === 0 && await mortes("Golem") === 0, `${havia.length} colunas antes, ${sobram.length} depois${sobram.length > 0 ? ` (${sobram.slice(0, 5).join("; ")})` : ""}; ${await mortes("Golem")} mortes`);
	}
	if (dormir) {
		// O que esta parte mede é a noite: o material vem pronto.
		m.comando("effect give Golem haste 600 2", ...["iron_axe", "iron_pickaxe", "iron_shovel", "cooked_beef 16", "dirt 64", "chest 4", "torch 8", `${madeira}_door`, `${madeira}_planks 64`, `${madeira}_slab 64`, `${madeira}_log 16`, "cobblestone 32"].map((i) => `give Golem ${i}`));
		await esperar(2_000);
	}
	if (values.parte !== "buraco") {
		const comeco = Date.now(), horaDoComeco = await hora(), obra = entregar(l);
		const r = await mandar("Golem", { tipo: "erguer", texto: "dormitório", obra }, Number(values.minutos) * 60);
		const noFim = await hora();
		const morreu = await mortes("Golem");
		conferir("dormitório pronto antes da noite", r.pronto && noFim < 13_000, `${r.como}; da hora ${horaDoComeco} à ${noFim}; ${segundos(comeco)} s; ${r.e?.obra?.certos}/${r.e?.obra?.total} blocos; ${morreu} mortes`);
		const w = await gravado();
		const no = (x: number, y: number, z: number) => w.estado({ x: o.x + x, y: o.y + y, z: o.z + z }) ?? "?";
		const casca = l.projeto.blocos.filter((b) => b.y > 0 && !/torch|chest/.test(b.estado)), abertos = casca.filter((b) => /^(air|cave_air|\?)/.test(no(b.x, b.y, b.z)));
		conferir("casca fechada no mundo gravado", abertos.length === 0, `${casca.length - abertos.length} de ${casca.length} blocos de parede, teto e porta`);
		linha(`  tochas ${l.projeto.blocos.filter((b) => /torch/.test(b.estado) && /torch/.test(no(b.x, b.y, b.z))).length} de 4, baús ${l.projeto.blocos.filter((b) => /chest/.test(b.estado) && /chest/.test(no(b.x, b.y, b.z))).length} de 2`);
		const porta = { x: o.x + l.projeto.entrada.x, z: o.z + l.projeto.entrada.z };
		const fotografar = async (qual: string) => {
			m.comando("gamemode spectator Golem", `tp Golem ${o.x - 5} ${o.y + 9} ${o.z - 5} facing ${o.x + 4} ${o.y + 1} ${o.z + 4}`);
			await esperar(4_000);
			await writeFile(join(pasta, `${nome}-${qual}.png`), await m.foto());
		};
		if (!dormir) await fotografar("pronto");
		else if (r.pronto) {
			const camas = lugaresDasCamas(vila, relevo, nomes.length);
			conferir("uma cama para cada", camas.length === nomes.length, `${camas.length} lugares`);
			for (const n of nomes) {
				m.comando(`give ${n} white_bed`, `give ${n} cooked_beef 16`);
				if (n !== "Golem") m.comando(`execute positioned ${porta.x} ~ ${porta.z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~1 ~`);
			}
			await esperar(3_000);
			for (const n of nomes) linha(`  ${n} arma a cama: ${(await mandar(n, { tipo: "equipar", texto: "armar a cama", itens: [], camas }, 180)).como}`);
			const armadas = await gravado();
			conferir("camas armadas", camas.every((c) => /_bed/.test(armadas.estado(c) ?? "")), `${camas.filter((c) => /_bed/.test(armadas.estado(c) ?? "")).length} de ${camas.length}`);
			const monstros = async () => {
				m.comando("scoreboard objectives add conta dummy", "scoreboard players set monstros conta 0", ...["zombie", "skeleton", "creeper", "spider", "enderman", "witch"].map((t) => `execute positioned ${o.x} ${o.y} ${o.z} as @e[type=${t},distance=..48] run scoreboard players add monstros conta 1`));
				return Number((await m.perguntar("scoreboard players get monstros conta", /monstros has (\d+) \[/))[1]);
			};
			/** Um ponto da rua, a mais de vinte blocos do dormitório. */
			const longe = (vila.eixo === "x" ? o.x > vila.centro.x : o.z > vila.centro.z) ? -20 : 20;
			const deitado = async (n: string) => /following/.test((await m.perguntar(`data get entity ${n} sleeping_pos`, new RegExp(`${n} has the following|Found no elements matching sleeping_pos`)))[0]);
			for (const [vez, noite] of values.noites.split(",").entries()) {
				if (noite === "cedo") {
					// O chefe chama noventa segundos antes de escurecer, e cada um está para um lado, longe.
					m.comando("time set 9500", ...nomes.map((n, i) => `execute positioned ${o.x + [110, -110, 0, 0][i]!} ~ ${o.z + [0, 0, 110, -110][i]!} positioned over motion_blocking_no_leaves run tp ${n} ~ ~1 ~`));
					// Eles acertam o relógio uma vez por minuto; numa partida ninguém mexe nele.
					await esperar(65_000);
				} else {
					m.comando("time set 13500");
					await esperar(20_000);
				}
				// Perto o bastante para verem os Golems, longe o bastante para o jogo deixar deitar.
				if (noite === "cercada") m.comando("kill @e[type=!player,type=!item]", ...["zombie", "zombie", "zombie", "skeleton", "creeper", "spider"].map((t, i) => `execute positioned ${o.x + (i % 2 ? 22 : -14)} ~ ${o.z + (i - 2) * 6} positioned over motion_blocking_no_leaves run summon ${t} ~ ~1 ~`));
				await esperar(1_000);
				const antes = await Promise.all(nomes.map(mortes)).catch(() => []), perto = await monstros(), foi = Date.now();
				let acabou = false;
				const deitaram: string[] = [];
				const olhando = (async () => {
					for (const falta = new Set(nomes); falta.size > 0 && !acabou; await esperar(1_000)) for (const n of falta) if (await deitado(n)) {
						falta.delete(n);
						deitaram.push(`${n} às ${await hora()}, ${segundos(foi)} s`);
					}
				})();
				const deitar = await Promise.all(nomes.map(async (n) => `${n} ${(await mandar(n, { tipo: "dormir", texto: "dormir até amanhecer" }, 240)).como}`));
				acabou = true;
				await olhando;
				const h = await hora();
				linha(`noite ${vez + 1}, ${noite}: deitaram ${deitaram.join("; ") || "nenhum"}`);
				const depois: number[] = [];
				for (const n of nomes) depois.push(await mortes(n));
				conferir(`noite ${noite}: a noite passa com todos na cama`, h < 12_000, `${perto} monstros a menos de 48 blocos; hora ${h} depois de ${segundos(foi)} s; ${deitar.join("; ")}`);
				conferir(`noite ${noite}: ninguém morre`, depois.every((n, i) => n === (antes[i] ?? 0)), `mortes ${depois.join(" ")}`);
				// Acordados, cada um sai pela porta. De perto ele olharia sem dar um passo.
				await Promise.all(nomes.map((n, i) => mandar(n, { tipo: "olhar", texto: "olhar a rua", centro: { x: vila!.centro.x + (vila!.eixo === "x" ? longe : i), y: vila!.centro.y, z: vila!.centro.z + (vila!.eixo === "z" ? longe : i) }, raio: 1 }, 120)));
				await esperar(1_000);
				const fora: string[] = [];
				for (const n of nomes) { const q: Pos = await m.posicao(n); const dentro = q.x > o.x && q.x < o.x + l.projeto.tamanho.x && q.z > o.z && q.z < o.z + l.projeto.tamanho.z; fora.push(`${n} ${dentro ? "dentro" : "fora"} (${Math.round(q.x)} ${Math.round(q.y)} ${Math.round(q.z)})`); }
				conferir(`noite ${noite}: acordam e saem`, fora.every((f) => / fora /.test(f)), fora.join("; "));
			}
			// O Golem4 nunca vem: os outros não podem ficar presos na cama, nem quem apanha.
			m.comando("kill @e[type=!player,type=!item]", "gamerule spawn_mobs false", "time set 13500");
			await esperar(3_000);
			const foi = Date.now(), tarde = nomes.slice(0, 3).map(async (n) => ({ n, r: await mandar(n, { tipo: "dormir", texto: "dormir até amanhecer" }, 400), s: segundos(foi) }));
			await ate(90, async () => await deitado("Golem2"), 500);
			await esperar(8_000);
			const estava = await deitado("Golem2"), bateu = Date.now();
			m.comando("damage Golem2 3");
			const levantou = await ate(20, async () => !(await deitado("Golem2")), 200);
			conferir("quem apanha na cama levanta", estava && levantou, `estava deitado: ${estava}; em pé ${((Date.now() - bateu) / 1000).toFixed(1)} s depois do golpe`);
			const voltas = await Promise.all(tarde);
			const presos: string[] = [];
			for (const { n } of voltas) if (await deitado(n)) presos.push(n);
			conferir("a noite não passa e ninguém fica preso na cama", presos.length === 0, `${voltas.map((v) => `${v.n} ${v.r.como}`).join("; ")}; deitados no fim: ${presos.join(" ") || "nenhum"}`);
			await fotografar("depois-das-noites");
		}
	}
	linha(`fotos em ${pasta}`);
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
linha(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
