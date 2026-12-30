/**
 * Prova dos percalços vistos em jogo: a bancada que não entrega, o lugar a que não se chega e a caçada que vai longe.
 *
 *   node ferramentas/prova-percalcos.ts --cena bancada    mochila cheia e servidor lento
 *   node ferramentas/prova-percalcos.ts --cena barranco   a tocha no fundo, três vezes seguidas
 *   node ferramentas/prova-percalcos.ts --cena caca       bichos em fila, cada vez mais longe de casa
 *   node ferramentas/prova-percalcos.ts --cena paredao    segundos por pedra, com cada picareta
 *   node ferramentas/prova-percalcos.ts --cena caverna    ferro exposto numa caverna cheia, e ferro enterrado (`--so funda`: caverna aberta, o bando no fundo)
 *   node ferramentas/prova-percalcos.ts --cena mesa       quanto custa cada volta na bancada
 *   node ferramentas/prova-percalcos.ts --cena inicio     do zero até o ferro, com o tempo de cada passo
 *   node ferramentas/prova-percalcos.ts --cena forno      junta comida para a equipe com uma fornada no fogo
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import { buscarFornada, coletar, comidaPronta, ContextoVivo, descrever, distancia, estacoes, executarPasso, Falha, fornadas, irPara, mesmaFornalha, noPlano, passarTempo, planoDeComida, primeiroPossivel, Reflexos, tenho, texto } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo, Planejador } from "@golem/planejador";
import { ate, MundoDeTeste } from "./jogo-de-teste.ts";
import { Perfil } from "./perfil.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "8" }, semente: { type: "string", default: "321" }, cena: { type: "string", default: "bancada" },
	detalhe: { type: "boolean", default: false }, metas: { type: "string", default: "cobblestone:35,iron_ingot:12,log:22" }, de: { type: "string", default: "-38,95,52" }, ate: { type: "string", default: "-49,72,37" }, vezes: { type: "string", default: "3" },
	em: { type: "string", default: "0,0" }, ritmos: { type: "string", default: "20,5" }, so: { type: "string", default: "terreno,poco,casa" }, quantos: { type: "string", default: "36" }, minutos: { type: "string", default: "8" },
} });
const ponto = (s: string): Pos => { const [x, y, z] = s.split(",").map(Number) as [number, number, number]; return { x, y, z }; };
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: `percalcos-${values.cena}-${values.vaga}`, jogadores: [], donos: [] });
const MADEIRAS = ["oak", "birch", "spruce", "jungle", "acacia", "dark_oak", "cherry", "mangrove", "pale_oak"].map((x) => `${x}_log`);
let falhas = 0;
const dizer = (ok: boolean | undefined, linha: string) => {
	if (ok === false) falhas++;
	const l = `${ok === undefined ? " " : ok ? "✔" : "✖"} ${linha}`;
	m.anotar(l);
	console.log(l);
};
try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const novo = () => {
		const c = new ContextoVivo({ corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => { m.anotar(t); console.log(`      ${t}`); } });
		c.usarReflexo(new Reflexos(c).agir);
		return c;
	};
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "kill @e[type=!player]");
	await esperar(3_000);
	const altura = async (x: number, z: number) => {
		// Longe do começo o pedaço ainda não está carregado, e o jogo não sabe a altura dele.
		m.comando("effect give Golem slow_falling 10", `tp Golem ${x}.5 200 ${z}.5`);
		await esperar(4_000);
		m.comando(`execute positioned ${x}.5 0 ${z}.5 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~`);
		await esperar(2_500);
		return corpo.estado();
	};

	if (values.cena === "sonda") {
		for (const p of [ponto(values.de), ponto(values.ate)]) dizer(undefined, `semente ${values.semente}: em (${p.x} ${p.z}), chão em ${(await altura(p.x, p.z)).y}`);
	}
	if (values.cena === "barranco") {
		/** Vai até lá várias vezes, como quem recebe a mesma tarefa de novo. Conta o tempo de cada uma. */
		const tentar = async (nome: string, de: Pos, alvo: Pos, caixa?: { min: Pos; max: Pos }) => {
			const ctx = novo();
			if (caixa) ctx.memoria.guardar("protegidas", [{ dimensao: "overworld", ...caixa }]);
			const tempos: number[] = [];
			let chegou = 0;
			for (let vez = 1; vez <= Number(values.vezes); vez++) {
				m.comando("clear Golem", "give Golem iron_pickaxe", "give Golem dirt 32", "give Golem cooked_beef 8", "effect give Golem saturation 3 20", "effect give Golem instant_health 1 10", `tp Golem ${de.x}.5 ${de.y} ${de.z}.5`);
				await esperar(1_500);
				const t = Date.now();
				const motivo = await irPara(ctx, { x: alvo.x + 0.5, y: alvo.y + 0.5, z: alvo.z + 0.5 }, { alcance: 3 }).then(() => "", (x: unknown) => { if (x instanceof Falha) return x.message; throw x; });
				const [e, s] = [await corpo.estado(), (Date.now() - t) / 1000];
				tempos.push(s);
				if (!motivo) chegou++;
				dizer(undefined, `${nome}, vez ${vez}: ${s.toFixed(1)} s, parou em ${texto(e)}, a ${distancia(e, alvo).toFixed(0)} de ${texto(alvo)}${motivo ? `; ${motivo}` : "; chegou"}`);
				await corpo.parar();
			}
			dizer(undefined, `${nome}: chegou ${chegou} de ${tempos.length}, ${tempos.reduce((x, y) => x + y, 0).toFixed(0)} s ao todo`);
		};
		const so = values.so.split(",");
		const [de, alvo] = [ponto(values.de), ponto(values.ate)];
		const topo = Math.floor((await altura(de.x, de.z)).y);
		if (so.includes("terreno")) await tentar("do alto ao fundo do barranco", { ...de, y: topo }, alvo);
		if (so.includes("poco")) {
			// Um poço de 3 por 3 e 20 de fundo no terreno da vila, onde ele não cava.
			const [x, z] = [de.x - 11, de.z - 15];
			const boca = Math.floor((await altura(x, z)).y);
			m.comando(`fill ${x - 6} ${boca - 26} ${z - 6} ${x + 6} ${boca - 1} ${z + 6} stone`, `fill ${x - 1} ${boca - 20} ${z - 1} ${x + 1} ${boca + 6} ${z + 1} air`, `setblock ${x} ${boca - 20} ${z} torch`);
			await tentar("poço no terreno da vila", { ...de, y: topo }, { x, y: boca - 20, z }, { min: { x: x - 14, y: boca - 40, z: z - 14 }, max: { x: x + 14, y: boca + 10, z: z + 14 } });
		}
		if (so.includes("casa")) {
			// Dentro da própria casa, de porta para fora, e o minério embaixo dela.
			const { x, z } = de;
			await altura(x, z);
			m.comando(`fill ${x - 14} ${topo} ${z - 14} ${x + 14} ${topo + 7} ${z + 14} air`, `fill ${x - 14} ${topo - 3} ${z - 14} ${x + 14} ${topo - 1} ${z + 14} dirt`, `fill ${x - 4} ${topo - 1} ${z - 4} ${x + 4} ${topo + 4} ${z + 4} oak_planks`, `fill ${x - 3} ${topo} ${z - 3} ${x + 3} ${topo + 3} ${z + 3} air`, `setblock ${x} ${topo} ${z - 4} oak_door[half=lower,facing=south]`, `setblock ${x} ${topo + 1} ${z - 4} oak_door[half=upper,facing=south]`, `setblock ${x + 1} ${topo} ${z} white_bed[part=foot,facing=east]`, `setblock ${x + 2} ${topo} ${z} white_bed[part=head,facing=east]`);
			await tentar("da casa ao minério embaixo dela", { x, y: topo, z }, { x: x - 13, y: topo - 22, z: z + 1 }, { min: { x: x - 4, y: topo - 1, z: z - 4 }, max: { x: x + 4, y: topo + 4, z: z + 4 } });
		}
	}
	if (values.cena === "bancada") {
		const planejador = new Planejador(jogo);
		const CHEIA = ["iron_pickaxe", "iron_axe", "iron_shovel", "iron_sword", "torch 20", "cooked_beef 9", "cobblestone 40", "coal 12", "raw_iron 7", "iron_ingot 5", "gold_ingot 3", "redstone 8", "lapis_lazuli 6",
			"diamond 2", "emerald", "white_wool 3", "white_bed", "furnace", "bucket", "chest 2", "crafting_table", "glass 6", "stone 12", "oak_door", "ladder 4", "wheat 9", "bread 3", "oak_log 5", "birch_log 11", "acacia_log 7", "stick 6"];
		const VESTIR = ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"];
		const encher = async (itens: readonly string[]) => {
			m.comando("clear Golem", ...["head", "chest", "legs", "feet"].map((l) => `item replace entity Golem armor.${l} with air`), "kill @e[type=item]");
			await esperar(700);
			for (const i of itens) m.comando(`give Golem ${i}`);
			await ate(20, async () => (await corpo.inventario()).length >= Math.min(36, itens.length));
			await esperar(700);
		};
		/** Faz como quem cumpre a ordem: um passo do plano por vez. Conta quantos falham até o item estar na mochila. */
		const fazer = async (nome: string, item: string, quantidade: number) => {
			const ctx = novo();
			const antes = (await tenho(ctx)).get(item) ?? 0;
			const t = Date.now();
			const ruins: string[] = [];
			let tem = antes;
			for (let i = 0; i < 6 && (tem = (await tenho(ctx)).get(item) ?? 0) < antes + quantidade; i++) {
				const [passo] = planejador.planejarVarios([{ tipo: "ter", item, quantidade: antes + quantidade }], { inventario: await tenho(ctx) });
				if (passo?.tipo !== "fabricar") { ruins.push(`o plano virou ${passo?.tipo}`); break; }
				await executarPasso(ctx, passo).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; ruins.push(x.message); });
			}
			tem = (await tenho(ctx)).get(item) ?? 0;
			dizer(tem >= antes + quantidade && ruins.length === 0, `${nome}: ${tem - antes} de ${quantidade} ${item} em ${((Date.now() - t) / 1000).toFixed(1)} s; ${(await corpo.inventario()).length} de 36 espaços${ruins.length ? `; falhou ${ruins.length} vez(es): ${ruins.join(" | ")}` : ""}`);
		};
		await altura(...(values.em.split(",").map(Number) as [number, number]));
		// Nada repetido nem de construção: não há o que ele aceite jogar fora.
		const SEM_SOBRA = [...CHEIA.filter((i) => !/_log|cobblestone/.test(i)), "sugar 2", "paper 4", "book", "apple 3", "bowl", "shears", "compass", "clock"];
		await encher([...SEM_SOBRA.slice(0, 31), ...VESTIR, "cherry_log 14"]);
		await fazer("cheia do que não se joga fora, com armadura guardada", "cherry_planks", 8);
		await encher([...SEM_SOBRA.slice(0, 35), "cherry_log 14"]);
		await fazer("cheia do que não se joga fora, sem nada a vestir", "cherry_planks", 8);
		await encher([...CHEIA, ...VESTIR, "cherry_log 14"]);
		await fazer("mochila cheia, com armadura guardada", "cherry_planks", 8);
		await encher([...CHEIA, "sugar", "paper", "book", "apple", "cherry_log 14"]);
		await fazer("mochila cheia, nada a vestir", "cherry_planks", 8);
		for (const ritmo of values.ritmos.split(",")) for (let vez = 1; vez <= Number(values.vezes); vez++) {
			m.comando("tick rate 20");
			await encher([...CHEIA.filter((i) => !i.startsWith("crafting_table")).slice(0, 28), "acacia_planks 168", "crafting_table"]);
			m.comando(`tick rate ${ritmo}`);
			await esperar(500);
			await fazer(`servidor a ${ritmo} tiques por segundo, vez ${vez}`, "acacia_stairs", 112);
			m.comando("give Golem cherry_log 14");
			await esperar(1_500);
			await fazer(`servidor a ${ritmo} tiques por segundo, na mão, vez ${vez}`, "cherry_planks", 8);
			m.comando("tick rate 20", "fill ~-3 ~ ~-3 ~3 ~2 ~3 air replace crafting_table");
		}
		m.comando("tick rate 20");
	}
	if (values.cena === "caca") {
		const [cx, cz] = values.em.split(",").map(Number) as [number, number];
		const casa = await altura(cx, cz);
		const chaoEm = (x: number, z: number, comando: string) => `execute positioned ${x}.5 0 ${z}.5 positioned over motion_blocking_no_leaves run ${comando}`;
		for (const lado of [1, -1]) for (let i = lado === 1 ? 1 : 2; i <= (lado === 1 ? 11 : 4); i++) {
			const x = cx + lado * i * 45;
			m.comando(`forceload add ${x} ${cz}`);
			await esperar(400);
			for (const z of [cz, cz + 3]) m.comando(chaoEm(x, z, "summon cow ~ ~ ~ {NoAI:1b}"));
		}
		await altura(cx, cz);
		m.comando("clear Golem", "give Golem iron_sword", "give Golem iron_pickaxe", "give Golem cooked_beef 16", "give Golem dirt 64", "effect give Golem saturation infinite 5");
		await esperar(2_000);
		const ctx = novo();
		// A vila: uma obra pronta dele, em volta de onde está.
		ctx.memoria.guardar("estoque da equipe", [{ x: cx, y: casa.y, z: cz }]);
		ctx.memoria.guardar("protegidas", [{ dimensao: "overworld", min: { x: cx - 5, y: casa.y, z: cz - 5 }, max: { x: cx + 5, y: casa.y + 5, z: cz + 5 } }]);
		let longe = 0;
		const olho = setInterval(() => void corpo.estado().then((e) => { longe = Math.max(longe, noPlano(e, casa)); }).catch(() => {}), 1_000);
		const t = Date.now();
		const quantos = Number(values.quantos);
		const tem = async () => (await tenho(ctx)).get("beef") ?? 0;
		let motivo = "";
		while (await tem() < quantos && Date.now() - t < Number(values.minutos) * 60_000 && !motivo) {
			await executarPasso(ctx, { tipo: "cacar", item: "beef", quantidade: quantos - await tem(), mobs: ["cow"] }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; motivo = x.message; });
			const e = await corpo.estado();
			m.anotar(`· ${await tem()} de ${quantos} beef, em ${texto(e)}, a ${noPlano(e, casa).toFixed(0)} de casa`);
		}
		clearInterval(olho);
		// 200 blocos no começo, e até 360 conforme procura em volta e não acha.
		dizer(longe < 360, `${await tem()} de ${quantos} beef em ${((Date.now() - t) / 1000).toFixed(0)} s; foi até ${longe.toFixed(0)} blocos de casa${motivo ? `; ${motivo}` : ""}`);
	}
	/** Cumpre um pedido do zero, um passo por vez, com o tempo de cada tipo de passo. */
	const cumprir = async (ctx: ContextoVivo, item: string, quantidade: number, minutos: number) => {
		const planejador = new Planejador(jogo);
		const passos = new Map<string, number>();
		const ruins: string[] = [];
		const t = Date.now();
		const serve = (i: string) => (item === "log" ? i.endsWith("_log") : i === item);
		const quantos = async () => [...await tenho(ctx)].reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
		while (await quantos() < quantidade && Date.now() - t < minutos * 60_000 && ruins.length < 8) {
			const [tem, e] = [await tenho(ctx), await corpo.estado()];
			const fogo = fornadas(ctx)[0];
			const contando = new Map(tem);
			for (const f of fornadas(ctx)) contando.set(f.item, (contando.get(f.item) ?? 0) + f.quantidade);
			const ha = (qual: string) => estacoes(ctx, e.dimensao).some((l) => l.chave === qual && distancia(l, e) < 20 && !fornadas(ctx).some((f) => mesmaFornalha(f.onde, l)));
			const agora = Date.now();
			let nome = "esperar o fogo";
			try {
				// De madeira serve qualquer uma: a que houver mais perto.
				const qual = item !== "log" ? item : (await corpo.varrer(4, MADEIRAS, 200)).achados[0]?.id ?? "oak_log";
				const plano = planejador.planejar({ tipo: "ter", item: qual, quantidade: item === "log" ? quantidade - await quantos() + (tem.get(qual) ?? 0) : quantidade }, { inventario: contando, estacoes: { mesa: ha("crafting_table"), fornalha: ha("furnace") } });
				const passo = fogo ? primeiroPossivel(plano, tem) : plano[0];
				if (passo) {
					nome = `${passo.tipo} ${passo.tipo === "fabricar" ? passo.receita.resultado : passo.tipo === "fundir" ? passo.entrada : passo.tipo === "bau" ? "" : passo.item}`;
					ctx.registrar(descrever(passo));
					await executarPasso(ctx, passo);
				} else if (fogo) await buscarFornada(ctx, fogo);
				else break;
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				ruins.push(x.message);
			}
			passos.set(nome, (passos.get(nome) ?? 0) + (Date.now() - agora) / 1000);
		}
		dizer(await quantos() >= quantidade, `${await quantos()} de ${quantidade} ${item} em ${((Date.now() - t) / 1000).toFixed(0)} s: ${[...passos].sort((a, b) => b[1] - a[1]).map(([n, s]) => `${n} ${s.toFixed(0)} s`).join(", ")}${ruins.length ? `; falhou: ${ruins.join(" | ")}` : ""}`);
	};
	if (values.cena === "inicio") {
		const [cx, cz] = values.em.split(",").map(Number) as [number, number];
		await altura(cx, cz);
		m.comando("clear Golem", "effect give Golem saturation infinite 5", "give Golem oak_log 10");
		await esperar(1_500);
		const vivo = novo();
		let antes = Date.now();
		let segundos = 0;
		const relogio = setInterval(() => { const agora = Date.now(); const ms = agora - antes; antes = agora; void Promise.all([corpo.estado(), corpo.navegacao()]).then(([e, n]) => {
			passarTempo(vivo, e, ms);
			if (++segundos % 5 === 0) m.anotar(`    em (${e.x.toFixed(0)} ${e.y.toFixed(0)} ${e.z.toFixed(0)})${e.naAgua ? " na água" : ""} ${n.ativa ? n.movimento : "sem trajeto"}`);
		}).catch(() => {}); }, 1_000);
		for (const meta of values.metas.split(",")) {
			const [item, n] = meta.split(":") as [string, string];
			const perfil = new Perfil(values.detalhe ? (nome, a) => { if (/^(?:ir|quebrar|colocar|abrir)$/.test(nome)) m.anotar(`      ${nome} ${JSON.stringify(a)}`); } : undefined);
			await cumprir(perfil.medir(vivo), item, Number(n), Number(values.minutos));
			for (const l of perfil.linhas(32)) { m.anotar(l); console.log(`      ${l}`); }
		}
		clearInterval(relogio);
	}
	if (values.cena === "caverna") {
		const [cx, cz0] = values.em.split(",").map(Number) as [number, number];
		m.comando("difficulty normal", "gamerule spawn_mobs false");
		for (let vez = 1; vez <= Number(values.vezes); vez++) {
			// Cada vez em um lugar: o que ele recusou na outra não conta nesta.
			const cz = cz0 + (vez - 1) * 80;
			await corpo.renascer().catch(() => undefined);
			await esperar(1_500);
			const y = Math.floor((await altura(cx, cz)).y);
			m.comando("kill @e[type=!player]");
			// Nenhum outro ferro por perto, e um morro de pedra com a caverna no meio.
			for (let b = -60; b < y; b += 12) for (const o of ["iron_ore", "deepslate_iron_ore"]) m.comando(`fill ${cx - 24} ${b} ${cz - 24} ${cx + 47} ${Math.min(y + 14, b + 11)} ${cz + 31} stone replace ${o}`);
			// `--so funda`: a boca é aberta e o bando está no fundo. De fora ele não o percebe, e entra.
			const fundo = values.so === "funda" ? 17 : 0;
			m.comando(`fill ${cx - 8} ${y} ${cz - 14} ${cx + 34 + fundo} ${y + 14} ${cz + 24} air`, `fill ${cx - 8} ${y - 3} ${cz - 14} ${cx + 34 + fundo} ${y - 1} ${cz + 24} stone`,
				`fill ${cx + 3} ${y} ${cz - 12} ${cx + 32 + fundo} ${y + 11} ${cz + 22} stone`,
				...(fundo > 0 ? [`fill ${cx + 3} ${y} ${cz - 2} ${cx + 8 + fundo} ${y + 3} ${cz + 2} cave_air`] : []),
				`fill ${cx + 8 + fundo} ${y} ${cz - 6} ${cx + 20 + fundo} ${y + 4} ${cz + 5} cave_air`, `fill ${cx + 21 + fundo} ${y} ${cz - 2} ${cx + 22 + fundo} ${y + 1} ${cz + 1} iron_ore`,
				`fill ${cx + 14} ${y} ${cz + 13} ${cx + 15} ${y + 1} ${cz + 16} iron_ore`,
				"clear Golem", "effect clear Golem", `tp Golem ${cx}.5 ${y} ${cz}.5`, "effect give Golem instant_health 1 10", "effect give Golem saturation 1 20",
				"give Golem stone_pickaxe 2", "give Golem cobblestone 24", "give Golem oak_log 4", "give Golem stick 4", "give Golem bread 6");
			await esperar(3_000);
			for (const [tipo, x, z] of [["zombie", 16, 0], ["zombie", 18, 3], ["zombie", 17, -4], ["skeleton", 19, 0], ["skeleton", 18, -2], ["spider", 15, 3], ["creeper", 14, -2]] as const) m.comando(`summon ${tipo} ${cx + x + fundo} ${y} ${cz + z}`);
			await esperar(500);
			const ctx = novo();
			let [vida, perdeu, menor] = [20, 0, 20];
			const relogio = setInterval(() => void corpo.estado().then((e) => { if (e.vida < vida) perdeu += vida - e.vida; vida = e.vida; menor = Math.min(menor, vida); passarTempo(ctx, e, 250); }).catch(() => {}), 250);
			const t = Date.now();
			const ferros = async () => (await tenho(ctx)).get("raw_iron") ?? 0;
			let fim = "";
			while (!fim && await ferros() < 12) {
				if (Date.now() - t > Number(values.minutos) * 60_000) { fim = "acabou o prazo"; break; }
				await coletar(ctx, "raw_iron", 12 - await ferros(), ["iron_ore", "deepslate_iron_ore"]).catch((x: unknown) => {
					if (x instanceof Error && x.name === "Morreu") fim = `MORREU: ${x.message}`;
					else if (x instanceof Falha) m.anotar(x.message);
					else if (!(x instanceof Error && x.name === "Interrompida")) throw x;
				});
				if ((await corpo.estado()).vida <= 0) fim ||= "MORREU";
			}
			clearInterval(relogio);
			const [n, s] = [await ferros(), (Date.now() - t) / 1000];
			dizer(!fim && n >= 12, `caverna ${vez}: ${n} ferros em ${s.toFixed(0)} s, perdeu ${perdeu.toFixed(0)} de vida (mínima ${menor.toFixed(0)}), espada: ${[...(await tenho(ctx)).keys()].find((i) => i.endsWith("_sword")) ?? "nenhuma"}${fim ? `; ${fim}` : ""}`);
			if (fim.startsWith("MORREU")) await corpo.renascer().catch(() => undefined);
		}
	}
	if (values.cena === "paredao") {
		const [cx, cz] = values.em.split(",").map(Number) as [number, number];
		const y = Math.floor((await altura(cx, cz)).y);
		/** Um paredão de pedra a três passos, e 35 pedras por tirar. */
		for (let vez = 1; vez <= Number(values.vezes); vez++) for (const [nome, itens] of [["só a de madeira", ["wooden_pickaxe"]], ["a de madeira e cabo para outra", ["wooden_pickaxe", "crafting_table", "stick 4"]], ["a de pedra", ["stone_pickaxe"]]] as const) {
			m.comando("clear Golem", "kill @e[type=item]", `fill ${cx - 8} ${y} ${cz - 8} ${cx + 12} ${y + 8} ${cz + 8} air`, `fill ${cx - 8} ${y - 3} ${cz - 8} ${cx + 12} ${y - 1} ${cz + 8} stone`,
				`fill ${cx + 3} ${y} ${cz - 6} ${cx + 10} ${y + 5} ${cz + 6} stone`, `tp Golem ${cx}.5 ${y} ${cz}.5`, ...itens.map((i) => `give Golem ${i}`));
			await esperar(2_500);
			const ctx = novo();
			const t = Date.now();
			const motivo = await coletar(ctx, "cobblestone", 35, ["stone"]).then(() => "", (x: unknown) => { if (x instanceof Falha) return x.message; throw x; });
			const [n, s] = [(await tenho(ctx)).get("cobblestone") ?? 0, (Date.now() - t) / 1000];
			dizer(n >= 35, `${nome}: ${n} pedras em ${s.toFixed(0)} s, ${(s / Math.max(1, n)).toFixed(2)} s cada${motivo ? `; ${motivo}` : ""}`);
		}
	}
	if (values.cena === "mesa") {
		const planejador = new Planejador(jogo);
		const [cx, cz] = values.em.split(",").map(Number) as [number, number];
		const chao = await altura(cx, cz);
		const y = Math.floor(chao.y);
		const perfil = new Perfil();
		/** `fundo`: dentro de um buraco de um por dois, como quem acabou de minerar. */
		for (const [nome, fundo] of [["em campo aberto", false], ["no buraco que cavou", true]] as const) for (const [ix, desvio] of [0.5, 0.25, 0.75, 0.31, 0.69].entries()) {
			m.comando("clear Golem", "kill @e[type=item]", `fill ${cx - 4} ${y} ${cz - 4} ${cx + 4} ${y + 4} ${cz + 4} ${fundo ? "stone" : "air"}`, `fill ${cx - 4} ${y - 1} ${cz - 4} ${cx + 4} ${y - 1} ${cz + 4} stone`,
				...(fundo ? [`fill ${cx} ${y} ${cz} ${cx + 1} ${y + 1} ${cz} air`] : []), `tp Golem ${cx + desvio} ${y} ${cz + (fundo ? 0.5 : desvio)}`, "give Golem crafting_table", "give Golem oak_planks 20", "give Golem stick 10", "give Golem cobblestone 20", ...(ix > 2 ? ["give Golem stone_axe"] : []), "give Golem wooden_pickaxe");
			await esperar(1_500);
			const ctx = novo();
			const medido = perfil.medir(ctx);
			for (const item of ["furnace", "stone_pickaxe"]) {
				const antes = (await tenho(ctx)).get(item) ?? 0;
				const mesa = estacoes(ctx, "overworld").some((l) => l.chave === "crafting_table");
				const passos = planejador.planejar({ tipo: "ter", item, quantidade: antes + 1 }, { inventario: await tenho(ctx), estacoes: { mesa, fornalha: false } });
				const t = Date.now();
				const motivo = await (async () => { for (const passo of passos) await executarPasso(medido, passo); return ""; })().catch((x: unknown) => { if (x instanceof Falha) return x.message; throw x; });
				dizer(((await tenho(ctx)).get(item) ?? 0) > antes && Date.now() - t < 3_000, `${nome}, a ${desvio} da beira${ix > 2 ? ", com machado" : ""}: ${item} em ${((Date.now() - t) / 1000).toFixed(1)} s${motivo ? `; ${motivo}` : ""}`);
			}
		}
		for (const l of perfil.linhas(30)) { m.anotar(l); console.log(`      ${l}`); }
	}
	if (values.cena === "forno") {
		const planejador = new Planejador(jogo);
		/** Faz como o Golem que junta comida para a equipe: um passo do plano por vez, contando com o que está no fogo. */
		const juntar = async (nome: string, frangos: number, meta: number, vacas: number) => {
			const [cx, cz] = values.em.split(",").map(Number) as [number, number];
			await altura(cx, cz);
			m.comando("clear Golem", "kill @e[type=!player]", "fill ~-6 ~ ~-6 ~6 ~3 ~6 air replace furnace", `give Golem chicken ${frangos}`, "give Golem furnace", "give Golem coal 8", "give Golem iron_sword", "give Golem iron_pickaxe", "give Golem iron_axe", "effect give Golem saturation infinite 5");
			for (let i = 0; i < vacas; i++) m.comando(`execute positioned ${cx + 24}.5 0 ${cz + i * 3}.5 positioned over motion_blocking_no_leaves run summon cow ~ ~ ~ {NoAI:1b}`);
			await esperar(2_500);
			const ctx = novo();
			let antes = await corpo.estado();
			let [parado, maior, seguidos] = [0, 0, 0];
			const olho = setInterval(() => void corpo.estado().then((e) => {
				passarTempo(ctx, e, 1_000);
				seguidos = distancia(e, antes) < 0.6 ? seguidos + 1 : 0;
				if (seguidos > 0) parado++;
				maior = Math.max(maior, seguidos);
				antes = e;
			}).catch(() => {}), 1_000);
			const t = Date.now();
			const ruins: string[] = [];
			const prontas = async () => [...await tenho(ctx)].reduce((soma, [i, n]) => soma + (comidaPronta(i) ? n : 0), 0);
			while (await prontas() < meta && Date.now() - t < Number(values.minutos) * 60_000 && ruins.length < 6) {
				try {
					const plano = await planoDeComida(ctx, { quanto: Math.min(meta - await prontas(), 8) });
					ctx.registrar(`comida: ${plano.como}`);
					if ("acao" in plano) { await plano.acao(ctx); continue; }
					const tem = await tenho(ctx);
					const contando = new Map(tem);
					for (const f of fornadas(ctx)) contando.set(f.item, (contando.get(f.item) ?? 0) + f.quantidade);
					const passo = primeiroPossivel(planejador.planejar(plano.pedido, { inventario: contando, estacoes: { mesa: false, fornalha: fornadas(ctx).length > 0 } }), tem);
					if (passo) await executarPasso(ctx, passo);
					else await ctx.respirar(1_000);
				} catch (x) {
					if (!(x instanceof Falha)) throw x;
					ruins.push(x.message);
				}
			}
			clearInterval(olho);
			const s = Math.round((Date.now() - t) / 1000);
			const veio = [...await tenho(ctx)].filter(([i]) => !/iron_|furnace/.test(i)).map(([i, n]) => `${n} ${i}`).join(", ");
			dizer(await prontas() >= meta && maior < 30 && fornadas(ctx).length === 0, `${nome}: ${await prontas()} de ${meta} comidas em ${s} s; parado ${parado} s ao todo e ${maior} s seguidos; ${fornadas(ctx).length} fornada(s) para trás; na mochila: ${veio}${ruins.length ? `; falhou: ${ruins.join(" | ")}` : ""}`);
		};
		await juntar("fornada que já basta", 8, 8, 0);
		await juntar("fornada que não basta, vacas a 24 blocos", 4, 8, 4);
	}
} catch (e) {
	falhas++;
	console.log(`✖ ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
process.exit(falhas === 0 ? 0 : 1);
