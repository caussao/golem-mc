/**
 * Prova do socorro: a IA de verdade tira o Golem de onde o código não o tira, e deixa o relatório.
 *
 *   node ferramentas/prova-socorro.ts --ia run/ia-plano.json [--so canto,porta,poco]
 */
import { rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { lerRelatorios, Pronto } from "../apps/golem/src/socorro.ts";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import type { Pos } from "@golem/corpo";
import { ContextoVivo, distancia, Falha, irPara, pes, Reflexos, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "8" }, semente: { type: "string", default: "321" }, ia: { type: "string" }, so: { type: "string", default: "canto,porta,poco" } } });
if (!values.ia) throw new Error("falta --ia com a configuração da IA");
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: `socorro-${values.vaga}`, jogadores: [], donos: [] });
let falhas = 0;
const dizer = (ok: boolean, linha: string) => { if (!ok) falhas++; m.anotar(linha); console.log(`${ok ? "✔" : "✖"} ${linha}`); };

const Y = 150;
/** Cada armadilha numa laje de pedra no céu, para nada do terreno ajudar. `alvo`: aonde ele tem de conseguir ir depois. */
const CENAS: Record<string, { blocos: string[]; onde: Pos; alvo: Pos; cama?: Pos; leva?: string[] }> = {
	// Renasceu entre duas camas, um baú e a parede, com o teto baixo: aconteceu no dormitório da vila.
	canto: {
		blocos: [
			"fill -4 -1 -4 4 4 4 oak_planks hollow", "fill -3 2 -3 3 2 3 oak_slab[type=bottom]", "fill -3 0 4 -3 1 4 air",
			"setblock -1 0 3 white_bed[facing=north,part=foot]", "setblock -1 0 2 white_bed[facing=north,part=head]",
			"setblock 0 0 2 gray_bed[facing=north,part=foot]", "setblock 0 0 1 gray_bed[facing=north,part=head]", "setblock 1 0 3 chest[facing=west]",
		], onde: { x: 0, y: 0, z: 3 }, alvo: { x: -3, y: 0, z: 7 }, cama: { x: -1, y: 0, z: 3 },
	},
	// O chão da casa é o -1; a porta abre para um baú, e janela não há.
	porta: {
		blocos: ["fill -3 -1 -3 3 4 3 oak_planks hollow", "setblock 0 0 3 oak_door[facing=south,half=lower]", "setblock 0 1 3 oak_door[facing=south,half=upper]", "fill 0 0 4 0 1 4 cobblestone", "setblock 0 0 2 chest[facing=north]"],
		onde: { x: -1, y: 0, z: -1 }, alvo: { x: 0, y: 0, z: 7 },
	},
	poco: { blocos: ["fill -2 0 -2 2 3 2 stone_bricks", "fill 0 0 0 0 3 0 air"], onde: { x: 0, y: 0, z: 0 }, alvo: { x: 5, y: 0, z: 0 }, leva: ["stone_pickaxe", "cobblestone 8"] },
};

try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const config = lerConfigIA(JSON.parse(await readFile(resolve(values.ia), "utf8")));
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "kill @e[type=!player]");
	let n = 0;
	for (const nome of values.so.split(",")) {
		const c = CENAS[nome]!, meio = { x: 60 * n++, y: Y, z: 0 };
		const la = (p: Pos): Pos => ({ x: meio.x + p.x, y: Y + p.y, z: meio.z + p.z });
		const arquivo = join(TESTE, `socorros-${values.vaga}-${nome}.jsonl`);
		rmSync(arquivo, { force: true });
		m.comando("clear Golem", "effect give Golem saturation 5 20", `tp Golem ${meio.x} ${Y + 30} 0`, "effect give Golem slow_falling 8");
		await esperar(3_000);
		m.comando(`fill ${meio.x - 12} ${Y - 3} -12 ${meio.x + 12} ${Y - 1} 12 stone`);
		// "fill" e "setblock" com as contas a partir do meio da laje.
		for (const b of c.blocos) {
			const [qual, ...r] = b.split(" "), k = qual === "fill" ? 6 : 3;
			m.comando([qual, ...r.slice(0, k).map((v, i) => Number(v) + [meio.x, Y, meio.z][i % 3]!), ...r.slice(k)].join(" "));
		}
		for (const i of c.leva ?? []) m.comando(`give Golem ${i}`);
		const p = la(c.onde), alvo = la(c.alvo);
		m.comando("effect clear Golem", `tp Golem ${p.x + 0.5} ${p.y} ${p.z + 0.5}`);
		await esperar(2_500);
		const memoria = new Memoria(":memory:"), recentes: string[] = [];
		const ctx = new ContextoVivo({ corpo, memoria, jogo, registrar: (t) => { recentes.push(t); m.anotar(t); console.log(`      ${t}`); } });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		// Como na vila: ali o navegador não abre buraco.
		memoria.guardar("protegidas", [{ dimensao: "overworld", min: la({ x: -5, y: -2, z: -5 }), max: la({ x: 5, y: 6, z: 5 }) }]);
		if (c.cama) memoria.guardar("cama", la(c.cama));
		const ir = () => irPara(ctx, { x: alvo.x + 0.5, y: alvo.y, z: alvo.z + 0.5 }, { alcance: 1.5, prazo: 25 }).then(() => "", (x: unknown) => { if (x instanceof Falha) return x.message; throw x; });
		const sozinho = await ir();
		if (!sozinho) { dizer(false, `${nome}: o código saiu sozinho; a armadilha não prova nada`); continue; }
		const pronto = new Pronto({
			ctx, nome: "Golem", arquivo, recentes: () => recentes, paraCama: async () => false,
			cerebro: new CerebroClaude({ config, jogo, arquivoDeGasto: join(TESTE, `socorro-gasto-${values.vaga}.json`), registrar: ctx.registrar }),
			situacao: async () => {
				const e = await corpo.estado();
				return { modo: "ajudante", atividade: "indo trabalhar", vida: e.vida, fome: e.fome, dimensao: e.dimensao, posicao: pes(e), inventario: Object.fromEntries(await tenho(ctx)), fila: [], lugares: [], preferencias: [] };
			},
		});
		const t = Date.now();
		pronto.falhou(sozinho, { ja: true });
		const fim = await pronto.atender("ir trabalhar");
		const depois = await ir();
		pronto.encerrar();
		const [r] = lerRelatorios(arquivo);
		dizer(!depois, `${nome}: ${fim} em ${Math.round((Date.now() - t) / 1000)} s e ${r?.rodadas.length ?? 0} rodadas; ${depois ? `ainda não chega: ${depois}` : `chegou a ${Math.round(distancia(await corpo.estado(), alvo))} bloco(s) do alvo`}`);
		for (const x of r?.rodadas ?? []) console.log(`      · ${x.ideia}\n        ${x.gestos.map((g) => `${JSON.stringify(g.gesto)} → ${g.deu}`).join("\n        ")}`);
		console.log(`      falta no código: ${r?.codigo}`);
	}
} finally {
	await m.fechar();
}
process.exit(falhas > 0 ? 1 : 0);
