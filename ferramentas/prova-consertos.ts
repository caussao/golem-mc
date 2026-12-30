/**
 * Prova no jogo, sem IA: o poço, o canto entre camas, a mudança para casa sem cama, os móveis longe da porta e o `/tp` curto.
 *
 *   node ferramentas/prova-consertos.ts --vaga 312 [--so poco,parede,canto,cama,mochila,nenhuma,moveis,tp]
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import { chave, conseguirSo, ContextoVivo, Falha, guardarTudo, irPara, morarEm, Reflexos, teleportar, vaoDaPorta } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "312" }, so: { type: "string", default: "poco,parede,canto,cama,mochila,nenhuma,moveis,tp" } } });
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: "321", diario: `consertos-${values.vaga}`, jogadores: ["Beto"], donos: [] });
let falhas = 0;
const dizer = (ok: boolean, linha: string) => { if (!ok) falhas++; m.anotar(`${ok ? "passou" : "FALHOU"} ${linha}`); console.log(`${ok ? "✔" : "✖"} ${new Date().toLocaleTimeString()} ${linha}`); };

const Y = 150;
/** Um quarto de 7 por 7 com a porta ao sul, em (0, 0, 3). */
const QUARTO = ["fill -3 -1 -3 3 3 3 oak_planks hollow", "setblock 0 0 3 oak_door[facing=north,half=lower]", "setblock 0 1 3 oak_door[facing=north,half=upper]"];
const CAMA_VELHA = ["setblock 9 0 1 white_bed[facing=north,part=foot]", "setblock 9 0 0 white_bed[facing=north,part=head]"];
interface Cena { blocos: string[]; onde: Pos; leva?: string[]; cama?: Pos; ir?: Pos }
const CENAS: Record<string, Cena> = {
	poco: { blocos: ["fill -2 0 -2 2 3 2 stone_bricks", "fill 0 0 0 0 3 0 air"], onde: { x: 0, y: 0, z: 0 }, ir: { x: 6, y: 0, z: 0 }, leva: ["stone_pickaxe", "cobblestone 8"] },
	// Do lado do destino há lava dentro da parede: tem de sair por outro.
	parede: { blocos: ["fill -1 0 -1 1 3 1 stone_bricks", "fill 0 0 0 0 3 0 air", "setblock 2 0 0 lava"], onde: { x: 0, y: 0, z: 0 }, ir: { x: 6, y: 0, z: 5 }, leva: ["stone_pickaxe", "cobblestone 8"] },
	canto: {
		blocos: ["fill -4 -1 -4 4 4 4 oak_planks hollow", "fill -3 2 -3 3 2 3 oak_slab[type=bottom]", "fill -3 0 4 -3 1 4 air",
			"setblock -1 0 3 white_bed[facing=north,part=foot]", "setblock -1 0 2 white_bed[facing=north,part=head]",
			"setblock 0 0 2 gray_bed[facing=north,part=foot]", "setblock 0 0 1 gray_bed[facing=north,part=head]", "setblock 1 0 3 chest[facing=west]"],
		onde: { x: 0, y: 0, z: 3 }, ir: { x: -3, y: 0, z: 7 }, cama: { x: -1, y: 0, z: 3 },
	},
	cama: { blocos: [...QUARTO, ...CAMA_VELHA], onde: { x: 6, y: 0, z: 5 }, cama: { x: 9, y: 0, z: 1 } },
	mochila: { blocos: [...QUARTO, ...CAMA_VELHA], onde: { x: 6, y: 0, z: 5 }, cama: { x: 9, y: 0, z: 1 }, leva: ["brown_bed"] },
	nenhuma: { blocos: QUARTO, onde: { x: 6, y: 0, z: 5 } },
	// De pé bem em frente à porta, com uma cama já no canto: a bancada e o baú têm de ir para outro lado.
	moveis: { blocos: [...QUARTO, "setblock 2 0 1 white_bed[facing=north,part=foot]", "setblock 2 0 0 white_bed[facing=north,part=head]"], onde: { x: 0, y: 0, z: 2 }, leva: ["oak_planks 32", "stick 8", "dirt 64", "sand 64", "cobblestone 64"] },
	tp: { blocos: [], onde: { x: 0, y: 0, z: 0 } },
};

try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "kill @e[type=!player]");
	let n = 0;
	for (const nome of values.so.split(",")) {
		const c = CENAS[nome]!, X = 60 * n++;
		const la = (p: Pos): Pos => ({ x: X + p.x, y: Y + p.y, z: p.z });
		m.comando("clear Golem", "effect give Golem saturation 5 20", `tp Golem ${X} ${Y + 30} 0`, "effect give Golem slow_falling 8");
		await esperar(3_000);
		m.comando(`fill ${X - 14} ${Y - 3} -14 ${X + 14} ${Y - 1} 14 stone`);
		for (const b of c.blocos) {
			const [qual, ...r] = b.split(" "), k = qual === "fill" ? 6 : 3;
			m.comando([qual, ...r.slice(0, k).map((v, i) => Number(v) + [X, Y, 0][i % 3]!), ...r.slice(k)].join(" "));
		}
		for (const i of c.leva ?? []) m.comando(`give Golem ${i}`);
		const p = la(c.onde);
		m.comando("effect clear Golem", `tp Golem ${p.x + 0.5} ${p.y} ${p.z + 0.5}`);
		await esperar(2_500);
		const memoria = new Memoria(":memory:"), diario: string[] = [];
		const ctx = new ContextoVivo({ corpo, memoria, jogo, registrar: (t) => { diario.push(t); m.anotar(t); console.log(`      ${t}`); } });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		memoria.guardar("protegidas", [{ dimensao: "overworld", min: la({ x: -5, y: -2, z: -5 }), max: la({ x: 5, y: 6, z: 5 }) }]);
		if (c.cama) memoria.guardar("cama", la(c.cama));
		const id = async (q: Pos) => (await corpo.blocos([la(q)]))[0]!;
		const t = Date.now(), tempo = () => `em ${Math.round((Date.now() - t) / 1000)} s`;
		const tentar = (f: Promise<unknown>) => f.then(() => "", (x: unknown) => { if (x instanceof Falha) return x.message; throw x; });
		if (c.ir) {
			const a = la(c.ir), erro = await tentar(irPara(ctx, { x: a.x + 0.5, y: a.y, z: a.z + 0.5 }, { alcance: 1.5, prazo: 40 }));
			let resto = "";
			if (nome !== "canto") {
				const parede = await corpo.blocos([...Array(4)].flatMap((_, i) => [[1, 0], [-1, 0], [0, 1], [0, -1]].slice(i, i + 1).flatMap(([x, z]) => [0, 1].map((y) => la({ x: x!, y, z: z! })))));
				const abertos = parede.filter((b) => b.altura < 1).length;
				resto = `; ${abertos} blocos da parede abertos`;
				if (abertos > 0) { dizer(false, `${nome}: saiu${resto}`); continue; }
			}
			dizer(!erro, `${nome}: ${erro || `saiu e chegou ${tempo()}`}${resto}`);
		} else if (nome === "cama" || nome === "mochila" || nome === "nenhuma") {
			const casa = { x: -2, y: 0, z: 0 }, erro = await tentar(morarEm(ctx, la(casa), "south"));
			const [nova, velha, porta] = [await id(casa), await id({ x: 9, y: 0, z: 1 }), await id({ x: 0, y: 0, z: 2 })], minha = memoria.guardado<Pos | null>("cama");
			if (nome === "nenhuma") dizer(/ainda não tem cama/.test(erro), `nenhuma: ${erro || "mudou sem cama"}`);
			else dizer(!erro && nova.id === (nome === "cama" ? "white_bed" : "brown_bed") && nova.estado.includes("facing=south") && velha.id.endsWith("_bed") === (nome === "mochila") && porta.ar && minha?.x === la(casa).x,
				`${nome}: ${erro || `mora na casa ${tempo()}`}; nela há ${nova.estado}, no lugar da antiga ${velha.id}`);
		} else if (nome === "moveis") {
			const erro = await tentar(conseguirSo(ctx, "wooden_pickaxe", 1, "uma picareta")) || await tentar(guardarTudo(ctx, () => 0));
			const celulas = Array.from({ length: 49 }, (_, i) => la({ x: i % 7 - 3, y: 0, z: Math.floor(i / 7) - 3 }));
			const moveis = (await corpo.blocos(celulas)).filter((b) => /^(?:chest|crafting_table)$/.test(b.id));
			const daPorta = new Set(vaoDaPorta({ ...la({ x: 0, y: 0, z: 3 }), estado: "facing=north" }).map(chave));
			dizer(!erro && moveis.some((b) => b.id === "chest") && !moveis.some((b) => daPorta.has(chave(b))), `móveis: ${erro || tempo()}; ${moveis.map((b) => `${b.id} em ${b.x - X} ${b.z}`).join(", ")}`);
		} else {
			m.comando(`tp Beto ${X + 10.5} ${Y} 0.5`);
			await esperar(1_500);
			const chegou = await teleportar(ctx, { nome: "Beto", uuid: "nome:beto" });
			dizer(chegou, `tp a dez blocos: ${chegou ? "sabe que chegou" : "não percebeu que chegou"} ${tempo()}`);
		}
		memoria.fechar();
	}
} finally {
	await m.fechar();
}
process.exit(falhas > 0 ? 1 : 0);
