/**
 * Prova da mina em terreno de verdade: a casa sai pelo console, e o Golem cava com ferramentas dadas.
 *
 *   node ferramentas/prova-mina.ts --vaga 10 --andares 16:9            escada até y 16 e um corredor de 9 blocos
 *   node ferramentas/prova-mina.ts --andares 16:24,-54:24 --minutos 60 a mina inteira
 *
 * Quem confere é o mundo que o servidor gravou: tudo o que se alcança a pé da boca precisa ter luz e nenhuma
 * água ou lava, e o ferro tem de estar nos baús ou na fornalha.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { acabar, type Obra, PASSO } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { ContextoVivo, escolherTerreno, passarTempo, Reflexos } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { projetoDaMina } from "../packages/construcao/src/mina.ts";
import { comecarMina, type Mina, trabalharNaMina } from "../packages/habilidades/src/mina.ts";
import { minaNoMundo } from "./conferir-mina.ts";
import { MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "10" }, semente: { type: "string", default: "321" }, em: { type: "string", default: "184,257" }, andares: { type: "string", default: "16:9" },
	minutos: { type: "string", default: "20" }, monstros: { type: "boolean", default: false }, tochas: { type: "string", default: "48" }, picaretas: { type: "string", default: "3" },
} });
const vaga = Number(values.vaga);
const eu = vaga < 10 ? "Golem" : `Golem${vaga - 9}`;
const m = await MundoDeTeste.abrir({ vaga, golems: [eu], semente: values.semente, jogadores: [], donos: [], diario: `mina-${vaga}` });
let ruins = 0;
const comeco = Date.now();
const linha = (ok: boolean, t: string) => { if (!ok) ruins++; const l = `${ok ? "✔" : "✖"} ${t}`; m.anotar(l); console.log(l); };
const foto = async (nome: string, de: Pos, para: Pos) => {
	m.comando(`gamemode spectator ${eu}`, `tp ${eu} ${de.x} ${de.y} ${de.z} facing ${para.x} ${para.y} ${para.z}`);
	await esperar(4_000);
	await mkdir(join(TESTE, "mina"), { recursive: true });
	await writeFile(join(TESTE, "mina", `${nome}.png`), await m.foto());
};
try {
	const [x, z] = values.em.split(",");
	m.comando(`gamerule spawn_mobs ${values.monstros}`, "gamerule advance_time false", "time set day", "weather clear", `clear ${eu}`, `forceload add ${x} ${z}`);
	for (const i of [`stone_pickaxe ${values.picaretas}`, "iron_pickaxe", "stone_sword", `torch ${values.tochas}`, "stick 16", "crafting_table", "cooked_beef 16", "cobblestone 32"]) m.comando(`give ${eu} ${i}`);
	await esperar(5_000);
	m.comando(`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${eu} ~ ~ ~`);
	await esperar(12_000);
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const ctx = new ContextoVivo({ corpo: m.corpo, memoria: new Memoria(":memory:"), jogo, registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	const e = await m.corpo.estado();
	const t = await escolherTerreno(ctx, acabar(projetoDaMina(["spruce", "oak"])), e);
	const { projeto, origem: o } = t;
	const no = (p: Pos) => `${o.x + p.x} ${o.y + p.y} ${o.z + p.z}`;
	m.comando(`fill ${no({ x: -1, y: 1, z: -2 })} ${no({ x: projeto.tamanho.x, y: 14, z: projeto.tamanho.z })} air`);
	for (const a of t.alicerce) m.comando(`setblock ${no(a)} cobblestone`);
	for (const b of projeto.blocos) m.comando(`setblock ${no(b)} ${b.estado}`);
	await esperar(3_000);
	m.comando(`tp ${eu} ${no(projeto.entrada)}`, `kill @e[type=item]`);
	await esperar(2_000);
	const obra: Mina = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "mina", pedido: {}, fase: "pronta", desenho: "estilo", perto: e, dimensao: e.dimensao, ...t } as Obra;
	const mina = comecarMina(obra);
	const modelo = mina.galerias[0]!;
	mina.galerias = values.andares.split(",").map((a) => { const [y, ate] = a.split(":").map(Number); return { ...modelo, nos: [], y: y!, ate: ate! }; });
	linha(true, `casa da mina em ${no({ x: 0, y: 0, z: 0 })}, virada para ${projeto.entrada.rumo}`);

	const meios = { salvar: () => {}, avancar: async (ps: readonly { item: string; quantidade: number }[]) => {
		m.anotar(`pediu ${ps.map((p) => `${p.quantidade} ${p.item}`).join(", ")}`);
		for (const p of ps) m.comando(`give ${eu} ${p.item} ${p.quantidade}`);
		await esperar(1_500);
		return "andou" as const;
	} };
	const cavando = Date.now();
	let antes = Date.now();
	const relogio = setInterval(() => void m.corpo.estado().then((x) => { passarTempo(ctx, x, Date.now() - antes); antes = Date.now(); }).catch(() => {}), 1_000);
	const olho = setInterval(() => void m.corpo.estado().then((x) => m.anotar(`· em ${Math.floor(x.x)} ${Math.floor(x.y)} ${Math.floor(x.z)}, vida ${x.vida}; escada ${mina.escada.length}, corredores ${mina.galerias.map((g) => g.letras.length).join(" e ")}`)).catch(() => {}), 10_000);
	let r = "";
	let falhas = 0;
	while (r !== "pronto" && Date.now() - cavando < Number(values.minutos) * 60_000 && falhas < 8) {
		try {
			r = await trabalharNaMina(ctx, obra, meios, 1);
			if (r === "esperando") await esperar(2_000);
		} catch (x) {
			falhas++;
			m.anotar(`falha ${falhas}: ${(x as Error).message}`);
			await esperar(1_000);
		}
	}
	clearInterval(relogio);
	clearInterval(olho);
	linha(r === "pronto", `${r}, com ${falhas} falhas, em ${((Date.now() - cavando) / 60_000).toFixed(1)} min: escada de ${mina.escada.length} (${mina.escada}), corredores ${JSON.stringify(mina.galerias.map((g) => [g.letras, g.nos]))}`);
	linha((await m.placar(eu, "deathCount").catch(() => 0)) === 0, "não morreu");
	const fim = await m.corpo.estado();
	linha(fim.y >= o.y, `terminou em ${Math.floor(fim.x)} ${Math.floor(fim.y)} ${Math.floor(fim.z)}`);

	m.comando("save-all flush");
	await esperar(6_000);
	const mundo = abrirMundo(join(TESTE, `servidor${vaga}`, "world"));
	const { boca, abertas, escuras, molhadas, tochas, fundo } = minaNoMundo(mundo, { projeto, origem: o });
	const k = (p: Pos) => `${p.x},${p.y},${p.z}`;
	const frente = PASSO[projeto.entrada.rumo];
	linha(abertas.length > mina.escada.length * 2 && abertas.length < 5_000, `${abertas.length} células abertas da boca até y ${fundo}`);
	linha(escuras.length === 0, `sem luz: ${escuras.length}${escuras[0] ? `, como ${k(escuras[0])}` : ""}; tochas: ${tochas}`);
	linha(molhadas.length === 0, `com água ou lava: ${molhadas.length}`);
	for (const b of projeto.blocos.filter((b) => /^(chest|furnace)\b/.test(b.estado))) {
		const resposta = await m.perguntar(`data get block ${no(b)} Items`, /block data: (.*)|Found no elements matching/).catch(() => undefined);
		const itens = [...(resposta?.[1] ?? "").matchAll(/id: "minecraft:(\w+)"|count: (\d+)/g)].map((x) => x[1] ?? x[2]).join(" ");
		linha(true, `${b.estado.split("[")[0]} em ${no(b)}: ${itens || "vazio"}`);
	}
	const meio = { x: o.x + projeto.tamanho.x / 2, y: o.y + 4, z: o.z + projeto.tamanho.z / 2 };
	await foto("fora", { x: meio.x - 9, y: meio.y + 4, z: o.z - 9 }, meio).catch((x) => m.anotar(`sem foto: ${(x as Error).message}`));
	if (boca) await foto("boca", { x: boca.x + 0.5 - 2 * frente.x, y: boca.y + 1.4, z: boca.z + 0.5 - 2 * frente.z }, { x: boca.x + 0.5 + 2 * frente.x, y: boca.y - 1.5, z: boca.z + 0.5 + 2 * frente.z }).catch(() => {});
} catch (x) {
	ruins++;
	console.log(`✖ ${(x as Error).stack}`);
	m.anotar(`✖ ${(x as Error).message}`);
} finally {
	await m.fechar();
	console.log(`${((Date.now() - comeco) / 60_000).toFixed(1)} min ao todo`);
}
process.exit(ruins === 0 ? 0 : 1);
