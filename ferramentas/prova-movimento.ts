/**
 * Prova no jogo, sem IA, de que nenhum serviço insiste no lugar a que não se chega.
 *
 *   node ferramentas/prova-movimento.ts --vaga 7 [--so encosta,colega,degrau,arvore,replantio,gruta,barranco,penhasco,maos,morro,ponta]
 *
 * encosta: põe as tochas de um morro de verdade, com caminhos de terra; conta as idas que não chegaram e o tempo.
 * arvore e replantio: a árvore (ou o toco) numa ilha no ar, e outra mais longe, no chão. gruta: ferro embaixo do vazio e outro no alto.
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Obra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { anotarToco, avancarObra, coletar, ContextoVivo, Falha, irPara, prepararLuz, rastroDe, Reflexos, replantarPendentes, subirCavando, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "7" }, so: { type: "string", default: "encosta,degrau,arvore,replantio,gruta" }, nome: { type: "string", default: "movimento" }, semente: { type: "string", default: "31337" }, em: { type: "string", default: "-38,52" }, minutos: { type: "string", default: "6" }, vezes: { type: "string", default: "6" } } });
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: `${values.nome}-${values.vaga}`, jogadores: [], donos: [] });
let falhas = 0;
const dizer = (ok: boolean, linha: string) => { if (!ok) falhas++; m.anotar(`${ok ? "passou" : "FALHOU"} ${linha}`); console.log(`${ok ? "✔" : "✖"} ${new Date().toLocaleTimeString()} ${linha}`); };
const Y = 150;

try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule random_tick_speed 0", "kill @e[type=!player]");
	let n = 0;
	const daEquipe = new Memoria(":memory:");
	for (const nome of values.so.split(",")) {
		const X = 200 * n++, memoria = nome === "colega" ? daEquipe : new Memoria(":memory:"), diario: string[] = [];
		const ctx = new ContextoVivo({ corpo, memoria, jogo, registrar: (t) => { diario.push(t); m.anotar(t); console.log(`      ${t}`); } });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		const conta = (r: RegExp) => diario.filter((l) => r.test(l)).length;
		const tentar = (f: Promise<unknown>) => f.then(() => "", (x: unknown) => { if (x instanceof Falha) return x.message; throw x; });
		/** O maior tempo sem uma linha no diário. */
		let ultima = Date.now(), calado = 0;
		const vigia = setInterval(() => { if (diario.length !== vistos) { vistos = diario.length; ultima = Date.now(); } calado = Math.max(calado, Date.now() - ultima); }, 200);
		let vistos = 0;
		const comecar = () => { ultima = Date.now(); calado = 0; return Date.now(); };
		const seg = (t: number) => Math.round((Date.now() - t) / 1000);
		m.comando("clear Golem", "effect give Golem saturation 5 20");
		/** Um piso no ar, com muro de vidro em volta. */
		const piso = async (onde: Pos, outros: string[], leva: string[]) => {
			m.comando(`tp Golem ${X} ${Y + 40} 0`, "effect give Golem slow_falling 8");
			await esperar(3_000);
			m.comando(`fill ${X - 30} ${Y - 1} -20 ${X + 70} ${Y - 1} 20 smooth_stone`, ...[[-30, -20, 70, -20], [-30, 20, 70, 20], [-30, -20, -30, 20], [70, -20, 70, 20]].map(([a, b, c, d]) => `fill ${X + a!} ${Y} ${b} ${X + c!} ${Y + 3} ${d} glass`));
			for (const b of outros) {
				const [qual, ...r] = b.split(" "), k = qual === "fill" ? 6 : 3;
				m.comando([qual, ...r.slice(0, k).map((v, i) => Number(v) + [X, Y, 0][i % 3]!), ...r.slice(k)].join(" "));
			}
			for (const i of leva) m.comando(`give Golem ${i}`);
			m.comando("effect clear Golem", `tp Golem ${X + onde.x + 0.5} ${Y + onde.y} ${onde.z + 0.5}`);
			await esperar(2_500);
		};
		const ILHA = ["fill 10 17 -3 16 17 3 bedrock", "fill 11 18 -2 15 18 2 grass_block"];
		const arvore = (x: number, y: number) => [`fill ${x} ${y} 0 ${x} ${y + 3} 0 oak_log`, `fill ${x - 1} ${y + 4} -1 ${x + 1} ${y + 4} 1 oak_leaves[persistent=true]`];

		if (nome === "encosta" || nome === "colega") {
			const [x, z] = values.em.split(",").map(Number) as [number, number];
			m.comando(`tp Golem ${x} 160 ${z}`, "effect give Golem slow_falling 10");
			await esperar(6_000);
			// A segunda passada começa como a primeira, com o morro às escuras.
			for (let y = 60; y < 130; y += 10) m.comando(`fill ${x - 24} ${y} ${z - 24} ${x + 24} ${y + 9} ${z + 24} air replace torch`, `fill ${x - 24} ${y} ${z - 24} ${x + 24} ${y + 9} ${z + 24} air replace oak_fence`);
			// Metade do chão vira caminho de terra, como o da vila.
			for (let y = 60; y < 130; y += 10) m.comando(`fill ${x - 24} ${y} ${z - 24} ${x} ${y + 9} ${z + 24} dirt_path replace grass_block`);
			m.comando("effect clear Golem", `execute positioned ${x}.5 0 ${z}.5 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~`, "give Golem torch 64", "give Golem torch 64", "give Golem oak_fence 64", "give Golem stone_pickaxe", "give Golem dirt 64");
			await esperar(3_000);
			const e = await corpo.estado(), area = { x: x - 16, z: z - 16, largura: 33, fundo: 33 };
			const luz = await prepararLuz(ctx, area, Math.floor(e.y));
			if (!luz.obra) { dizer(false, `${nome}: nada a iluminar`); continue; }
			const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "tochas", pedido: { terreno: "luz" }, fase: "erguendo", desenho: "estilo", perto: e, dimensao: "overworld", limpo: true, ...luz.obra };
			const t = comecar();
			let r = "";
			while (r !== "pronto" && seg(t) < Number(values.minutos) * 60) {
				r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async (ps) => { for (const p of ps) if (p.tipo === "ter") m.comando(`give Golem ${p.item} ${p.quantidade}`); await esperar(800); return "pronto"; } });
			}
			dizer(r === "pronto", `${nome}: ${obra.certos}/${obra.total} em ${seg(t)} s, ${conta(/^não cheguei a/)} idas que não chegaram, ${conta(/^deixo a tocha/)} tochas largadas, calado por ${Math.round(calado / 1000)} s`);
		} else if (nome === "degrau") {
			await piso({ x: 0, y: 6, z: 0 }, ["fill -1 5 0 0 5 0 smooth_stone"], ["cobblestone 40", "stone_pickaxe"]);
			const t = comecar(), subiu = await subirCavando(ctx, 6, { x: X + 20, y: Y + 14, z: 0 }), e = await corpo.estado();
			dizer(subiu && e.y >= Y + 11.9, `degrau: subiu ${(e.y - Y - 6).toFixed(1)} no ar em ${seg(t)} s, ${conta(/^não deu para pôr/)} blocos recusados`);
		} else if (nome === "arvore") {
			await piso({ x: 0, y: 0, z: 0 }, [...ILHA, ...arvore(13, 19), "fill 60 -1 -3 66 -1 3 grass_block", ...arvore(63, 0)], ["stone_axe"]);
			const t = comecar(), erro = await tentar(coletar(ctx, "oak_log", 3, ["oak_log"])), tem = (await tenho(ctx)).get("oak_log") ?? 0;
			dizer(tem >= 3 && seg(t) < 90, `arvore: ${tem} troncos em ${seg(t)} s, ${conta(/círculos|sem caminho|não há por onde|demorou demais/)} desistências, calado por ${Math.round(calado / 1000)} s${erro && `; ${erro}`}`);
		} else if (nome === "replantio") {
			await piso({ x: 0, y: 0, z: 0 }, [...ILHA, "fill 60 -1 -3 66 -1 3 grass_block", "fill -29 -1 -3 -27 -1 3 grass_block"], ["oak_sapling 8"]);
			for (const [px, py, pz] of [[12, 19, 1], [14, 19, -1], [13, 19, 0], [63, 0, 0], [-28, 0, 0]]) anotarToco(ctx, "overworld", "oak_log", [{ x: X + px!, y: Y + py!, z: pz! }]);
			const t = comecar(), erro = await tentar(replantarPendentes(ctx));
			const longe = (await corpo.blocos([{ x: X + 63, y: Y, z: 0 }, { x: X - 28, y: Y, z: 0 }])).filter((b) => b.id === "oak_sapling").length;
			dizer(longe === 2 && seg(t) < 150, `replantio: ${longe} de 2 plantadas em ${seg(t)} s, calado por ${Math.round(calado / 1000)} s${erro && `; ${erro}`}`);
		} else if (nome === "gruta") {
			await piso({ x: 0, y: 0, z: 0 }, ["fill -30 -4 -20 70 -2 20 smooth_stone", "fill -4 -24 -4 6 -22 6 stone", "setblock 2 -21 2 iron_ore", "setblock 5 -21 3 iron_ore", "setblock 4 -21 5 iron_ore", "fill 60 0 -2 64 3 2 stone"], ["stone_pickaxe", "cobblestone 16"]);
			// O do alto só aparece depois que ele já escolheu um dos de baixo.
			setTimeout(() => m.comando(`setblock ${X + 60} ${Y + 1} 0 iron_ore`), 6_000);
			const t = comecar(), erro = await tentar(coletar(ctx, "raw_iron", 1, ["iron_ore"])), tem = (await tenho(ctx)).get("raw_iron") ?? 0;
			dizer(tem >= 1 && seg(t) < 90, `gruta: ${tem} de ferro em ${seg(t)} s, ${conta(/^indo até/)} alvos, ${conta(/oco ou molhado/)} vezes sem chão, calado por ${Math.round(calado / 1000)} s${erro && `; ${erro}`}`);
		}
		else if (nome === "barranco" || nome === "penhasco" || nome === "ponta") {
			// barranco: a beira de (398 90 -343), semente 31337, em que dois Golems caíram 18 blocos. penhasco: o mesmo degrau de um bloco, montado, com a escada longe.
			// ponta: a de (376 94 160), semente 777, em que ele caiu 25 blocos e morreu indo pôr uma tocha.
			const deVerdade = nome !== "penhasco", ponta = nome === "ponta";
			if (!deVerdade) await piso({ x: 0, y: 18, z: 0 }, ["fill -29 0 -19 0 17 19 stone", "fill 1 0 -19 1 16 19 stone", ...Array.from({ length: 17 }, (_, i) => `fill ${1 + i} 0 -19 ${1 + i} ${16 - i} -16 stone`)], []);
			const casos: [Pos, Pos][] = ponta ? Array.from({ length: Number(values.vezes) }, (_, i) => [{ x: 377, y: 0, z: 160 }, [{ x: 373, y: 80, z: 156 }, { x: 374, y: 67, z: 160 }, { x: 379, y: 64, z: 166 }][i % 3]!] as [Pos, Pos]) : deVerdade
				? Array.from({ length: Number(values.vezes) }, (_, i) => [[395, -344], [395, -345], [394, -346], [396, -345], [393, -348]][i % 5]!).map(([x, z]) => [{ x: x!, y: 0, z: z! }, { x: 403, y: 73, z: -336 }] as [Pos, Pos])
				: [-1, -3, -8, 0].flatMap((x) => [0, 6].map((z) => [{ x: X + x, y: Y + 18, z }, { x: X + 12, y: Y, z: z - 3 }] as [Pos, Pos]));
			if (ponta) { m.comando("effect give Golem slow_falling 10", "tp Golem 377 130 160"); await esperar(6_000); }
			else if (deVerdade) { m.comando("effect give Golem slow_falling 10", "tp Golem 395 130 -345"); await esperar(6_000); m.comando("setblock 395 90 -344 air");
				for (let z = -348; z <= -338; z++) {
					const linha: number[] = [];
					for (let x = 393; x <= 404; x++) linha.push(Math.max(0, ...(await corpo.blocos(Array.from({ length: 34 }, (_, i) => ({ x, y: 66 + i, z })))).filter((b) => b.altura > 0 && !/leaves|log$/.test(b.id)).map((b) => b.y + b.altura)));
					m.anotar(`relevo z ${z}, x 393 a 404: ${linha.join(" ")}`);
				}
			}
			const t = comecar(), quedas: number[] = [];
			let chegou = 0;
			for (const [de, ate] of casos) {
				// O que os Golems da vila 205 levavam: de mãos vazias a descida é outra.
				m.comando("clear Golem", "give Golem stone_pickaxe", "give Golem cobblestone 16", "give Golem stick 4", "give Golem oak_planks 4", "effect clear Golem", deVerdade ? `execute positioned ${de.x}.5 0 ${de.z}.5 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~` : `tp Golem ${de.x}.5 ${de.y} ${de.z}.5`, "effect give Golem instant_health 1 4", "effect give Golem saturation 1 20");
				await esperar(1_500);
				// Enquanto o pedaço do mapa carrega, o teleporte o deixa no alto: a queda da montagem não conta.
				for (let i = 0; i < 20 && !(await corpo.estado()).noChao; i++) await esperar(500);
				let pico = (await corpo.estado()).y, pior = 0;
				m.anotar(`de ${Math.floor(de.x)} ${Math.floor(pico)} ${Math.floor(de.z)} para ${ate.x} ${ate.y} ${ate.z}`);
				// Mede a queda pelo corpo, e não pela vida: a cura o esconderia.
				const olho = setInterval(() => void corpo.estado().then((e) => { if (e.noChao || e.naAgua) { if (!e.naAgua) { if (pico - e.y > 5) m.anotar(`rastro: ${rastroDe(ctx.corpo)}`); pior = Math.max(pior, pico - e.y); } pico = e.y; } else pico = Math.max(pico, e.y); }, () => {}), 50);
				const erro = await tentar(irPara(ctx, { x: ate.x + 0.5, y: ate.y, z: ate.z + 0.5 }, { alcance: 1.2, prazo: 45 }));
				await esperar(1_500);
				clearInterval(olho);
				if (!erro) chegou++;
				quedas.push(Math.round(pior));
				m.anotar(`maior queda ${pior.toFixed(1)}${erro && `; ${erro}`}`);
			}
			dizer(quedas.every((q) => q < 7) && chegou > 0, `${nome}: quedas de ${quedas.join(", ")}; chegou em ${chegou} de ${casos.length}, em ${seg(t)} s`);
		}
		else if (nome === "morro") {
			// Vila 240 (semente 777): três idas em círculos na ponta de um morro, quatro minutos cada uma, até a IA mandá-lo morrer.
			const de = { x: 396, y: 78, z: 279 }, ate = { x: 404, y: 69, z: 202 };
			m.comando("effect give Golem slow_falling 12", `tp Golem ${de.x}.5 130 ${de.z}.5`, "give Golem stone_pickaxe", "give Golem dirt 32");
			await esperar(9_000);
			m.comando("effect clear Golem", `execute positioned ${de.x}.5 0 ${de.z}.5 positioned over motion_blocking_no_leaves run tp Golem ~ ~ ~`);
			await esperar(1_500);
			for (let i = 0; i < 20 && !(await corpo.estado()).noChao; i++) await esperar(500);
			const onde = async () => { const e = await corpo.estado(); return [e.x, e.y, e.z].map(Math.floor).join(" "); };
			m.anotar(`parte de ${await onde()}`);
			const t = comecar(), erros: string[] = [];
			for (let vez = 0; vez < 3; vez++) {
				const erro = await tentar(irPara(ctx, ate, { alcance: 3, prazo: 300 }));
				if (!erro) break;
				erros.push(erro);
				m.anotar(erro);
			}
			const fim = await corpo.estado();
			dizer(Math.hypot(fim.x - ate.x, fim.z - ate.z) < 5, `morro: terminou em ${await onde()} em ${seg(t)} s, com ${erros.length} idas perdidas`);
		}
		else if (nome === "maos") {
			// Em cima de um bloco de pedra maciça, sem nada na mochila: o destino está embaixo, e não há caminho.
			await piso({ x: 0, y: 18, z: 0 }, ["fill -29 0 -19 9 17 19 stone", "fill -29 18 -19 9 21 -19 glass", "fill -29 18 19 9 21 19 glass", "fill 9 18 -19 9 21 19 glass", "fill -9 18 -19 -9 21 19 glass", "setblock 0 4 0 air", "setblock 0 5 0 air"], []);
			const conta = async () => (await corpo.blocos(Array.from({ length: 7 * 7 * 10 }, (_, i) => ({ x: X - 3 + i % 7, y: Y + 8 + Math.floor(i / 49), z: -3 + Math.floor(i / 7) % 7 })))).filter((b) => b.ar).length;
			const antes = await conta(), t = comecar(), erro = await tentar(irPara(ctx, { x: X + 0.5, y: Y + 4, z: 0.5 }, { alcance: 1.2, prazo: 90 }));
			const abriu = await conta() - antes;
			dizer(/preciso de uma picareta/.test(erro) && seg(t) < 60, `maos: devolveu "${erro}" em ${seg(t)} s, com ${abriu} blocos abertos à mão`);
		}
		clearInterval(vigia);
		await corpo.parar();
		for (const l of memoria.todos("recurso")) if (/^(?:sem-caminho|ponto-dificil)$/.test(l.chave) && nome === "encosta") daEquipe.lembrar(l);
		if (memoria !== daEquipe) memoria.fechar();
	}
	daEquipe.fechar();
	dizer(falhas === 0, `${falhas} cenas falharam`);
} finally {
	await m.fechar();
}
process.exit(falhas ? 1 : 0);
