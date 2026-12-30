/**
 * Prova da luta, no jogo de verdade: cenas curtas que começam com o monstro já perto, e contam mortes, vida perdida e tempo.
 *
 *   node ferramentas/prova-combate.ts --vaga 305 [--cenas zumbi,esqueleto,dois,vila,semarma,cercado,dupla,real] [--vezes 10] [--antes run/ensaio/8479ceb] [--golems 2]
 *
 * Com `--antes`, cada vez roda duas vezes no mesmo lugar: com os reflexos daquele retrato e com os desta pasta. Dois Golems dividem as cenas,
 * cada um no seu canto do mapa; `dupla` junta os dois. Numa vez ele trabalha parado, na outra atravessa o lugar em que os monstros estão.
 * `--outras nome=pasta,…` põe na mesma rodada outras versões de packages/habilidades. `--continuar` aproveita o mundo da última vez, já gerado. A explosão não estraga o terreno, para todas as vezes serem iguais; no corpo dele ela dói como sempre. O diário traz tudo a cada 200 ms.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CorpoMcpFabric, type Entidade, Ponte, type Pos } from "@golem/corpo";
import * as deAgora from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "305" }, semente: { type: "string", default: "2026" }, cenas: { type: "string", default: "zumbi,esqueleto,dois,vila,semarma,cercado,dupla,real" }, vezes: { type: "string", default: "10" }, desde: { type: "string", default: "0" },
	antes: { type: "string", default: "" }, "so-antes": { type: "boolean", default: false }, golems: { type: "string", default: "2" }, continuar: { type: "boolean", default: false }, nome: { type: "string", default: "combate" }, outras: { type: "string", default: "" },
} });
type Codigo = typeof deAgora;
const versoes = new Map<string, Codigo>();
if (values.antes) versoes.set("antes", await import(pathToFileURL(join(resolve(values.antes), "packages/habilidades/src/index.ts")).href) as Codigo);
// Ideias a comparar com as duas: `--outras pilar=run/teste/x`, cada uma uma cópia de packages/habilidades.
for (const [n, onde] of values.outras.split(",").filter(Boolean).map((x) => x.split("="))) versoes.set(n!, await import(pathToFileURL(join(resolve(onde!), "src/index.ts")).href) as Codigo);
if (!values["so-antes"]) versoes.set("agora", deAgora);

const FERRO = ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"], ONDE = ["head", "chest", "legs", "feet"];
/** `graus` a partir do rumo da viagem, e a que distância. */
interface Monstro { tipo: string; graus: number; longe: number }
interface Cena { itens: string[]; vestido: boolean; monstros: Monstro[]; segundos: number; noite?: boolean; casa?: boolean; folha?: boolean; ondas?: { cada: number; quem: Monstro[][] }; so?: "parado" | "viagem" }
const COMUM = ["cobblestone 32", "cooked_beef 8"];
const CENAS: Record<string, Cena> = {
	creeper: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 11 }], segundos: 40 },
	zumbi: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 10 }, { tipo: "zombie", graus: 35, longe: 9 }], segundos: 40 },
	esqueleto: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 10 }, { tipo: "skeleton", graus: 40, longe: 12 }], segundos: 45 },
	dois: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 9 }, { tipo: "creeper", graus: 60, longe: 11 }, { tipo: "zombie", graus: -40, longe: 9 }], segundos: 45 },
	vila: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 10 }], segundos: 40, casa: true, so: "parado" },
	semarma: { itens: [], vestido: false, monstros: [{ tipo: "creeper", graus: 0, longe: 10 }], segundos: 40 },
	cercado: { itens: ["stone_sword", "stone_pickaxe", ...COMUM], vestido: false, monstros: [{ tipo: "zombie", graus: 0, longe: 10 }, { tipo: "creeper", graus: 60, longe: 12 }, { tipo: "zombie", graus: 120, longe: 10 }, { tipo: "skeleton", graus: 180, longe: 12 }, { tipo: "zombie", graus: 240, longe: 10 }, { tipo: "spider", graus: 300, longe: 11 }], segundos: 75, noite: true, so: "parado" },
	dupla: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 10 }], segundos: 40, so: "parado" },
	// A cabeça dentro das folhas de uma árvore baixa: parece escondido, e o creeper o vê por baixo.
	folha: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [{ tipo: "creeper", graus: 0, longe: 8 }], segundos: 30, folha: true, so: "parado" },
	// Onde o Golem2 da vila 210 morreu: um barranco com caverna, dois creepers e um zumbi, de passagem.
	real: { itens: ["iron_sword", ...COMUM], vestido: true, monstros: [], segundos: 45, so: "viagem" },
};
// O mesmo cerco, já fechado: seis blocos de cada um.
CENAS.anel = { ...CENAS.cercado!, monstros: CENAS.cercado!.monstros.map((x) => ({ ...x, longe: 6 })) };
// Uma noite de jogo num lugar comum, com um ou dois de cada vez: aqui ele não tem por que se fechar.
CENAS.comum = { itens: ["stone_sword", "stone_pickaxe", ...COMUM], vestido: false, monstros: [], segundos: 600, ondas: { cada: 50, quem: [
	[{ tipo: "zombie", graus: 0, longe: 12 }], [{ tipo: "zombie", graus: 0, longe: 11 }, { tipo: "skeleton", graus: 90, longe: 13 }], [{ tipo: "spider", graus: 180, longe: 12 }],
	[{ tipo: "zombie", graus: 45, longe: 10 }, { tipo: "zombie", graus: 200, longe: 12 }], [{ tipo: "skeleton", graus: 270, longe: 13 }], [{ tipo: "creeper", graus: 120, longe: 12 }, { tipo: "zombie", graus: 300, longe: 12 }],
] } };
const REAL = { de: [18, -100], ate: [-13, -151], monstros: [["creeper", 2, -117], ["creeper", 8, -113], ["zombie", 1, -121]] } as const;
const CASA = { largura: 7, alto: 4, longe: 3 };

const NOMES = ["Golem", "Golem2"].slice(0, Number(values.golems)), CANTOS = [[60, -230], [-230, -60]] as const;
const QUADRO = join(TESTE, `combate-${values.vaga}.db`);
/** Achar os lugares leva um minuto: o mundo é o mesmo, e eles também. */
const LUGARES = join(TESTE, `combate-${values.vaga}.json`);
const PARAR = join(TESTE, "diarios", `parar-${values.vaga}`);
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: NOMES, semente: values.semente, diario: `${values.nome}-${values.vaga}`, jogadores: [], donos: [], continuar: values.continuar });
const dizer = (t: string) => { m.anotar(t); console.log(t); };
interface Vez { cena: string; versao: string; quem: string; morreu: boolean; perdeu: number; tempo: number; explosoes: number; colada: number; mortos: number; sobraram: number; perto: number; fechou: number; dentro: number }
const vezes: Vez[] = [];
const graus = (g: number) => g * Math.PI / 180;

try {
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const corpos = new Map<string, CorpoMcpFabric>();
	for (const n of NOMES) corpos.set(n, new CorpoMcpFabric(await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"))));
	// Cada canto é um jogo à parte: só na dupla um sabe do outro.
	for (const f of ["", "-wal", "-shm"]) rmSync(QUADRO + f, { force: true });
	const elos = new Map(NOMES.map((n) => [n, new deAgora.Elos(new Quadro(QUADRO, n))]));
	m.comando("weather clear", "difficulty normal", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule mob_griefing false", "gamerule keep_inventory true", "gamerule immediate_respawn false", "time set 14000", "kill @e[type=!player]");
	let sonda = 0;
	const chao = async (x: number, z: number): Promise<Pos> => {
		const s = `s${++sonda}`;
		m.comando(`execute positioned ${Math.floor(x)}.5 0 ${Math.floor(z)}.5 positioned over motion_blocking_no_leaves run summon marker ~ ~ ~ {Tags:["${s}"]}`);
		const r = await m.perguntar(`data get entity @e[tag=${s},limit=1] Pos`, /entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/);
		m.comando(`kill @e[tag=${s}]`);
		return { x: Number(r[1]), y: Number(r[2]), z: Number(r[3]) };
	};
	const carregar = async (x: number, z: number, raio: number) => {
		m.comando(`forceload add ${x - raio} ${z - raio} ${x + raio} ${z + raio}`);
		for (let i = 0; i < 90; i++) {
			await esperar(1_000);
			// Gerando terreno, o servidor passa mais de dez segundos sem responder.
			if (/passed/i.test((await m.perguntar(`execute if loaded ${x - raio} 64 ${z - raio} if loaded ${x + raio} 64 ${z + raio} if loaded ${x} 64 ${z}`, /Test (passed|failed)/i).catch(() => [""]))[0]!)) return;
		}
		throw new Error(`o terreno em ${x} ${z} não carregou`);
	};
	/** Lugares secos e sem barranco, com chão para onde correr. */
	const lugares = async ([cx, cz]: readonly [number, number]): Promise<Pos[]> => {
		const bons: Pos[] = [];
		for (let i = 0; i < 40 && bons.length < 5; i++) {
			const x = cx + (i % 6) * 22 - 55, z = cz + Math.floor(i / 6) * 22 - 55, p = await chao(x, z);
			let ruim = false;
			for (let a = 0; a < 8 && !ruim; a++) for (const d of [6, 12]) {
				const q = await chao(x + Math.cos(a * Math.PI / 4) * d, z + Math.sin(a * Math.PI / 4) * d);
				const agua = /passed/i.test((await m.perguntar(`execute if block ${Math.floor(q.x)} ${Math.ceil(q.y) - 1} ${Math.floor(q.z)} #minecraft:beacon_base_blocks`, /Test (passed|failed)/i))[0]!) || /passed/i.test((await m.perguntar(`execute if block ${Math.floor(q.x)} ${Math.ceil(q.y) - 1} ${Math.floor(q.z)} water`, /Test (passed|failed)/i))[0]!);
				if (agua || Math.abs(q.y - p.y) > (d === 6 ? 3 : 5)) { ruim = true; break; }
			}
			if (!ruim) bons.push(p);
		}
		return bons;
	};

	/** O terreno de cada lugar, guardado no Fim: buraco, túnel e muro de uma vez não ficam para a seguinte. */
	const terreno = (p: Pos, guardar = false): string[] => {
		const [x, y, z] = [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)], [de, ate] = guardar ? ["overworld", "the_end"] : ["the_end", "overworld"];
		return [-24, 0].flatMap((a) => [-24, 0].map((b) => `clone from ${de} ${x + a} ${y - 14} ${z + b} ${x + a + 23} ${y + 11} ${z + b + 23} to ${ate} ${x + a} ${y - 14} ${z + b}`));
	};

	/** Uma vez de uma cena, com um Golem ou com os dois. */
	const rodar = async (nome: string, vez: number, versao: string, quem: readonly string[], onde: Pos): Promise<void> => {
		const cena = CENAS[nome]!, codigo = versoes.get(versao)!, etiqueta = `m_${quem[0]}`, rumo = graus(vez * 45 + 20);
		const viaja = cena.so ? cena.so === "viagem" : vez % 2 === 1;
		const inicio = nome === "real" ? await chao(...REAL.de) : onde, fim = nome === "real" ? await chao(...REAL.ate) : await chao(onde.x + Math.cos(rumo) * 26, onde.z + Math.sin(rumo) * 26);
		const casa = cena.casa ? { x: Math.floor(inicio.x - Math.cos(rumo) * (CASA.longe + CASA.largura / 2) - CASA.largura / 2), y: Math.floor(inicio.y), z: Math.floor(inicio.z - Math.sin(rumo) * (CASA.longe + CASA.largura / 2) - CASA.largura / 2) } : undefined;
		const caixa = casa && { min: casa, max: { x: casa.x + CASA.largura - 1, y: casa.y + CASA.alto - 1, z: casa.z + CASA.largura - 1 } };
		const estar = quem.map((_, i) => ({ x: inicio.x - Math.sin(rumo) * i * 4, y: inicio.y, z: inicio.z + Math.cos(rumo) * i * 4 }));
		if (caixa) m.comando(`fill ${caixa.min.x} ${caixa.min.y} ${caixa.min.z} ${caixa.max.x} ${caixa.max.y} ${caixa.max.z} oak_planks hollow`);
		for (const [i, n] of quem.entries()) {
			await corpos.get(n)!.renascer().catch(() => undefined);
			// O caminho da vez anterior ainda o levaria embora daqui.
			await corpos.get(n)!.parar();
			await corpos.get(n)!.teclas({});
			const p = i === 0 ? estar[0]! : await chao(estar[i]!.x, estar[i]!.z);
			estar[i] = p;
			m.comando(`execute positioned ${p.x} ${p.y} ${p.z} run kill @e[type=!player,distance=..70]`, `clear ${n}`, `effect clear ${n}`, `tp ${n} ${p.x} ${p.y} ${p.z}`, `effect give ${n} instant_health 1 10`, `effect give ${n} saturation 1 20`,
				...cena.itens.map((x) => `give ${n} ${x}`), ...(cena.vestido ? FERRO.map((x, k) => `item replace entity ${n} armor.${ONDE[k]} with ${x}`) : []));
		}
		const copa = (bloco: string) => { const [x, y, z] = [Math.floor(inicio.x), Math.floor(inicio.y) + 1, Math.floor(inicio.z)]; m.comando(`fill ${x - 1} ${y} ${z - 1} ${x + 1} ${y} ${z + 1} ${bloco}`); };
		if (cena.folha) copa("oak_leaves[persistent=true]");
		await esperar(2_200);
		// Ao renascer, o jogo às vezes o devolve ao ponto de partida depois do /tp: a cena correria sem ele.
		for (const [i, n] of quem.entries()) for (let k = 0; k < 10; k++) {
			const e = await corpos.get(n)!.estado().catch(() => undefined);
			if (e && e.vida > 0 && codigo.noPlano(e, estar[i]!) < 3) break;
			await corpos.get(n)!.renascer().catch(() => undefined);
			m.comando(`tp ${n} ${estar[i]!.x} ${estar[i]!.y} ${estar[i]!.z}`);
			await esperar(1_000);
		}
		const ctxs = quem.map((n) => {
			const ctx = new codigo.ContextoVivo({ corpo: corpos.get(n)!, memoria: new Memoria(":memory:"), jogo, equipe: elos.get(n)!, registrar: (t) => m.anotar(`  [${n}] ${t}`) });
			if (caixa) codigo.proteger(ctx, { dimensao: "overworld", ...caixa });
			ctx.usarReflexo(new codigo.Reflexos(ctx, cena.noite ? { noiteNaTerra: () => true } : {}).agir);
			return ctx;
		});
		let fechou = false;
		const servico = async (i: number): Promise<string> => {
			const ctx = ctxs[i]!, corpo = corpos.get(quem[i]!)!;
			let alvo = fim, ida = true;
			for (;;) {
				try {
					if (viaja) {
						await codigo.irPara(ctx, alvo, { alcance: 2, prazo: 60 });
						ida = !ida;
						alvo = ida ? fim : inicio;
					} else if (codigo.noPlano(await corpo.estado(), estar[i]!) > 3) await codigo.irPara(ctx, estar[i]!, { alcance: 1, prazo: 20 });
					else await ctx.respirar(100);
				} catch (x) {
					if (x instanceof codigo.Interrompida) return "";
					if (x instanceof codigo.Morreu) return "morreu";
					// Trocando de mundo ao renascer, o jogo fica um instante sem jogador.
					if (!(x instanceof codigo.Falha)) { m.anotar(`  [${quem[i]}] ponte: ${(x as Error).message}`); await esperar(500); if (fechou) return ""; }
					m.anotar(`  [${quem[i]}] serviço: ${(x as Error).message}`);
				}
			}
		};
		dizer(`--- ${nome} ${vez + 1}, ${versao}, ${quem.join(" e ")}, ${viaja ? "de viagem" : "parado"}, em ${codigo.texto(inicio)}`);
		const por = async (tipo: string, x: number, z: number) => { const p = await chao(x, z); m.comando(`summon ${tipo} ${p.x} ${p.y} ${p.z} {PersistenceRequired:1b,IsBaby:0b,Tags:["${etiqueta}"]}`); };
		if (nome === "real") for (const [t, x, z] of REAL.monstros) await por(t, x, z);
		else for (const x of cena.monstros) await por(x.tipo, inicio.x + Math.cos(rumo + graus(x.graus)) * x.longe, inicio.z + Math.sin(rumo + graus(x.graus)) * x.longe);
		await esperar(300);
		const abatidos = async () => { let s = 0; for (const n of quem) s += await m.placar(n, "minecraft.killed:minecraft.creeper"); return s; };
		const caidos = () => Promise.all(quem.map((n) => m.placar(n, "deathCount"))), morriam = await caidos();
		const antes = await abatidos(), t = Date.now(), s = () => (Date.now() - t) / 1000;
		const conta = new Map(quem.map((n) => [n, { vida: 20, perdeu: 0, morreu: false, perto: Infinity, fechou: 0, dentro: 0, fechado: false, olhei: Date.now() }])), creepers = new Map<string, { onde: Pos; quando: number; longe: number }>(), sumidos: (Pos & { longe: number })[] = [];
		let vivos = Infinity, livre = 0, longe = 0;
		const olhar = async () => {
			const vistos = new Map<string, Entidade>();
			for (const n of quem) {
				const c = conta.get(n)!, corpo = corpos.get(n)!, [e, deles, nav] = await Promise.all([corpo.estado(), corpo.entidades(40, ["hostile"]), corpo.navegacao()]);
				if (e.vida < c.vida - 0.05) c.perdeu += c.vida - e.vida;
				c.vida = e.vida;
				if (e.vida <= 0) c.morreu = true;
				// Num túnel há vãos em volta: o que diz que ele está enfiado na terra ou no muro é ter bloco por cima.
				const pe = codigo.pes(e), fechado = (await corpo.blocos([2, 3, 4, 5, 6, 7].map((y) => ({ ...pe, y: pe.y + y })))).some((b) => b.altura > 0 && !/leaves|_log/.test(b.id)), hora = Date.now();
				if (c.fechado) c.dentro += hora - c.olhei;
				if (fechado && !c.fechado) c.fechou++;
				c.fechado = fechado;
				c.olhei = hora;
				const vivosDele = deles.filter((x) => (x.vida ?? 1) > 0), colado = vivosDele.find((x) => x.tipo === "creeper" && x.distancia < 3.4);
				// O que há entre os olhos dos dois: é disso que depende ele acender.
				if (colado) {
					const linha = Array.from({ length: 21 }, (_, k) => ({ x: Math.floor(e.x + (colado.x - e.x) * k / 20), y: Math.floor(e.y + 1.62 + (colado.y + 1.45 - e.y - 1.62) * k / 20), z: Math.floor(e.z + (colado.z - e.z) * k / 20) }));
					const nela = (await corpo.blocos([...new Map(linha.map((p) => [codigo.texto(p), p])).values()])).filter((b) => !b.ar);
					if (nela.length > 0) m.anotar(`    entre os olhos: ${nela.map((b) => `${b.id} ${b.altura} em ${codigo.texto(b)}`).join(", ")}`);
				}
				for (const x of vivosDele) { vistos.set(x.uuid, x); if (x.tipo === "creeper") c.perto = Math.min(c.perto, x.distancia); }
				m.anotar(`    · ${s().toFixed(2)} ${n} vida ${e.vida.toFixed(1)} em ${e.x.toFixed(1)} ${e.y.toFixed(1)} ${e.z.toFixed(1)}${e.noChao ? "" : " no ar"} ${nav.ativa ? nav.movimento : "-"}; ${vivosDele.map((x) => `${x.tipo} ${x.distancia.toFixed(1)} em ${x.x.toFixed(1)} ${x.y.toFixed(1)} ${x.z.toFixed(1)} (${x.vida?.toFixed(0)})`).join(", ")}`);
			}
			for (const x of vistos.values()) if (x.tipo === "creeper") creepers.set(x.uuid, { onde: { x: x.x, y: x.y, z: x.z }, quando: Date.now(), longe: x.distancia });
			for (const [id, c] of creepers) if (!vistos.has(id) && Date.now() - c.quando > 500) { sumidos.push({ ...c.onde, longe: c.longe }); creepers.delete(id); }
			vivos = vistos.size;
			longe = vistos.size > 0 && [...vistos.values()].every((x) => x.distancia > 22) ? longe + 1 : 0;
		};
		const servicos = quem.map((_, i) => servico(i));
		let acabou = 0, onda = -1;
		while (s() < cena.segundos) {
			await olhar().catch((x: unknown) => m.anotar(`leitura falhou: ${(x as Error).message}`));
			if (cena.ondas && Math.floor(s() / cena.ondas.cada) > onda && s() < cena.segundos - 20) {
				onda = Math.floor(s() / cena.ondas.cada);
				m.comando(`kill @e[tag=${etiqueta}]`);
				const aqui = await corpos.get(quem[0]!)!.estado().catch(() => ({ ...inicio, vida: 0 }));
				for (const x of cena.ondas.quem[onda % cena.ondas.quem.length]!) await por(x.tipo, aqui.x + Math.cos(graus(x.graus)) * x.longe, aqui.z + Math.sin(graus(x.graus)) * x.longe);
			}
			livre = vivos === 0 && !cena.ondas ? livre + 1 : 0;
			if (livre === 1) acabou = s();
			if (livre > 8 || (longe > 15 && !cena.ondas) || quem.every((n) => conta.get(n)!.morreu)) break;
			await esperar(200);
		}
		fechou = true;
		for (const c of ctxs) c.interromper("fim da vez");
		const comos = await Promise.race([Promise.all(servicos), esperar(20_000, quem.map(() => "não parou"))]);
		const morreram = await caidos();
		comos.forEach((x, i) => { if (x === "morreu" || morreram[i]! > morriam[i]!) conta.get(quem[i]!)!.morreu = true; });
		const mortos = await abatidos() - antes, explosoes = Math.max(0, sumidos.length - mortos);
		// Qual sumiu explodindo não se sabe quando houve os dois: vale o mais perto da casa.
		const daCasa = (p: Pos) => caixa ? Math.hypot(Math.max(caixa.min.x - p.x, 0, p.x - caixa.max.x - 1), Math.max(caixa.min.z - p.z, 0, p.z - caixa.max.z - 1)) : Infinity;
		const colada = explosoes > 0 ? sumidos.filter((p) => daCasa(p) < 5).length : 0;
		for (const n of quem) {
			const c = conta.get(n)!;
			if (c.morreu) c.perdeu = Math.max(c.perdeu, 20);
			vezes.push({ cena: nome, versao, quem: n, morreu: c.morreu, perdeu: c.perdeu, tempo: livre > 0 ? acabou : s(), explosoes: n === quem[0] ? explosoes : 0, colada: n === quem[0] ? colada : 0, mortos: n === quem[0] ? mortos : 0, sobraram: vivos, perto: c.perto, fechou: c.fechou, dentro: c.dentro / 1000 });
			dizer(`${c.morreu ? "✖ morreu" : "✔ vivo"} ${n}, ${nome} ${versao}: perdeu ${c.perdeu.toFixed(1)}, ${(livre > 0 ? acabou : s()).toFixed(0)} s, ${mortos} creepers mortos, ${explosoes} explosões${explosoes ? ` (sumiram a ${sumidos.map((p) => p.longe.toFixed(1)).join(" e ")})` : ""}${colada ? " (colada na casa)" : ""}, sobraram ${vivos}, menor distância ${c.perto.toFixed(1)}; fechou-se ${c.fechou} vezes, ${(c.dentro / 1000).toFixed(0)} s dentro`);
		}
		if (caixa) m.comando(`fill ${caixa.min.x} ${caixa.min.y} ${caixa.min.z} ${caixa.max.x} ${caixa.max.y} ${caixa.max.z} air`);
		if (cena.folha) copa("air");
		m.comando(`kill @e[tag=${etiqueta}]`);
		// O bloco que ele pôs ou tirou não pode mudar a vez seguinte: o terreno volta a ser o que era.
		if (nome !== "real" && !caixa) m.comando(...terreno(onde));
		for (const p of estar) m.comando(...[0, 1, 2, 3, 4].map((k) => `fill ${Math.floor(p.x) - 12} ${Math.floor(p.y) - 3 + k * 2} ${Math.floor(p.z) - 12} ${Math.floor(p.x) + 12} ${Math.floor(p.y) - 2 + k * 2} ${Math.floor(p.z) + 12} air replace cobblestone`));
	};

	const cantos: Pos[][] = [], guardados: Record<string, Pos[]> = existsSync(LUGARES) ? JSON.parse(readFileSync(LUGARES, "utf8")) : {};
	for (const [i, n] of NOMES.entries()) {
		const [x, z] = CANTOS[i]!;
		m.comando(`effect give ${n} slow_falling 40`, `tp ${n} ${x} 200 ${z}`);
		await carregar(x, z, 64);
		cantos.push(values.continuar && guardados[n] ? guardados[n] : await lugares([x, z]));
		writeFileSync(LUGARES, JSON.stringify({ ...guardados, [n]: cantos[i] }));
		guardados[n] = cantos[i]!;
		for (const p of cantos[i]!) m.comando(`execute in the_end run forceload add ${Math.floor(p.x) - 24} ${Math.floor(p.z) - 24} ${Math.floor(p.x) + 23} ${Math.floor(p.z) + 23}`);
		await esperar(8_000);
		for (const p of cantos[i]!) for (const c of terreno(p, true)) dizer(`terreno guardado: ${(await m.perguntar(c, /(Successfully cloned.*|No blocks were cloned|.*not loaded.*|.*error.*)/i).catch(() => ["sem resposta"]))[0]}`);
		dizer(`${n}: ${cantos[i]!.map((p) => deAgora.texto(p)).join(" ")}`);
	}
	const pedidas = values.cenas.split(",");
	if (pedidas.includes("real")) await carregar(0, -120, 64);
	const fila = pedidas.filter((c) => c !== "dupla").flatMap((c) => Array.from({ length: Number(values.vezes) }, (_, v) => ({ c, v: v + Number(values.desde) })));
	const ocupado = { real: false };
	await Promise.all(NOMES.map(async (n, i) => {
		for (;;) {
			if (existsSync(PARAR)) break;
			const k = fila.findIndex((x) => x.c !== "real" || !ocupado.real);
			if (k < 0) break;
			const [{ c, v }] = fila.splice(k, 1) as [{ c: string; v: number }];
			if (c === "real") ocupado.real = true;
			for (const versao of versoes.keys()) await rodar(c, v, versao, [n], cantos[i]![v % cantos[i]!.length]!).catch((x: unknown) => dizer(`✖ a vez não rodou: ${(x as Error).message}`));
			if (c === "real") ocupado.real = false;
		}
	}));
	if (pedidas.includes("dupla") && NOMES.length > 1) for (let v = 0; v < Number(values.vezes) && !existsSync(PARAR); v++) for (const versao of versoes.keys()) await rodar("dupla", v, versao, NOMES, cantos[0]![v % cantos[0]!.length]!).catch((x: unknown) => dizer(`✖ a vez não rodou: ${(x as Error).message}`));

	dizer("");
	for (const c of pedidas) for (const versao of versoes.keys()) {
		const v = vezes.filter((x) => x.cena === c && x.versao === versao), soma = (f: (x: Vez) => number) => v.reduce((s, x) => s + f(x), 0);
		if (v.length > 0) dizer(`${c.padEnd(10)} ${versao.padEnd(6)} ${String(v.length).padStart(2)} vezes: ${soma((x) => +x.morreu)} mortes, perdeu em média ${(soma((x) => x.perdeu) / v.length).toFixed(1)}, pior ${Math.max(...v.map((x) => x.perdeu)).toFixed(0)}; ${soma((x) => x.explosoes)} explosões${CENAS[c]!.casa ? ` (${soma((x) => x.colada)} coladas na casa)` : ""}, ${soma((x) => x.mortos)} creepers mortos; ${(soma((x) => x.tempo) / v.length).toFixed(0)} s em média, pior ${Math.max(...v.map((x) => x.tempo)).toFixed(0)} s; fechou-se ${soma((x) => x.fechou)} vezes, ${(soma((x) => x.dentro) / v.length).toFixed(0)} s dentro em média`);
	}
} catch (x) {
	dizer(`✖ ${(x as Error).stack}`);
	process.exitCode = 1;
} finally {
	await m.fechar();
}
process.exit();
