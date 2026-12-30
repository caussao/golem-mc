/**
 * Prova da viagem a um bioma longe, num mundo comum: por perto já procuraram, e o Golem vai buscar.
 *
 *   node ferramentas/prova-viagem.ts --vaga 316 --so lembrada     um colega já viu o bioma: vai direto, e traz o resto da lista
 *   node ferramentas/prova-viagem.ts --vaga 316 --so terreno      ninguém conhece: olha terreno novo até achar
 *
 * O servidor diz onde fica o bioma e conta o que chegou ao baú. Os outros biomas iguais, mais perto, o Golem não recebe.
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "316" }, so: { type: "string", default: "lembrada,terreno" }, semente: { type: "string", default: "5" } } });
const cenas = values.so.split(",");
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, jogadores: [], donos: [], diario: `viagem-${values.vaga}-${cenas.join("-")}` });
const comeco = Date.now();
let falhas = 0;
const conferir = (nome: string, ok: boolean, detalhe = "") => {
	if (!ok) falhas++;
	const l = `${ok ? "✔" : "✖"} ${nome}${detalhe ? `: ${detalhe}` : ""} (${((Date.now() - comeco) / 60_000).toFixed(1)} min)`;
	m.anotar(l);
	console.log(l);
};
const p3 = (p: Pos) => `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`;
const plano = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.z - b.z);
const noBau = async (p: Pos): Promise<Map<string, number>> => {
	const r = await m.perguntar(`data get block ${p3(p)} Items`, /has the following block data: (\[.*\])|Found no elements|not a block entity|not loaded/);
	const s = new Map<string, number>();
	for (const x of (r[1] ?? "").matchAll(/\{[^{}]*\}/g)) {
		const id = /id: "minecraft:(\w+)"/.exec(x[0])?.[1];
		if (id) s.set(id, (s.get(id) ?? 0) + Number(/count: (\d+)/.exec(x[0])?.[1] ?? 1));
	}
	return s;
};
/** O bioma mais perto deste ponto, segundo o servidor. */
const achar = async (bioma: string, de: Pos): Promise<Pos | undefined> => {
	const r = await m.perguntar(`execute positioned ${de.x} 64 ${de.z} run locate biome minecraft:${bioma}`, new RegExp(`nearest minecraft:${bioma} is at \\[(-?\\d+), (-?\\d+|~), (-?\\d+)\\]|Could not find`));
	return r[1] ? { x: Number(r[1]), y: 64, z: Number(r[3]) } : undefined;
};

try {
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("difficulty peaceful", "gamerule advance_time false", "gamerule advance_weather false", "gamerule keep_inventory true", "time set 1000");
	await esperar(2_000);
	for (const [i, cena] of cenas.entries()) {
		m.anotar(`==== ${cena}`);
		// Cada cena longe da outra, em planície, com o rio mais perto a uma boa distância.
		let base: Pos | undefined, rio: Pos | undefined;
		for (let k = 0; k < 60 && !base; k++) {
			const de = { x: (i * 24 + k) * 1500 + 700, y: 64, z: 3000 + i * 5000 }, chao = await achar("plains", de) ?? de, la = await achar("river", chao);
			m.anotar(`de ${p3(de)}: planície em ${p3(chao)}, rio ${la ? `a ${plano(la, chao).toFixed(0)}` : "nenhum"}`);
			if (la && plano(la, chao) > 250 && plano(la, chao) < 900) { base = chao; rio = la; }
		}
		if (!base || !rio) { conferir(cena, false, "não achei cenário neste mundo"); continue; }
		m.comando("clear Golem", `tp Golem ${base.x} 160 ${base.z}`, "effect give Golem slow_falling 30 1 true");
		await esperar(6_000);
		m.comando(`spreadplayers ${base.x} ${base.z} 0 24 false Golem`);
		await esperar(6_000);
		m.comando("effect give Golem saturation infinite 1 true", ...["iron_shovel", "iron_axe", "iron_pickaxe", "iron_sword", "cooked_beef 16"].map((x) => `give Golem ${x}`));
		const e = await m.corpo.estado(), eu = { x: Math.floor(e.x), y: Math.floor(e.y), z: Math.floor(e.z) }, bau = { x: eu.x - 2, y: eu.y, z: eu.z };
		m.comando(`setblock ${p3(bau)} chest`, `spawnpoint Golem ${p3(eu)}`, `setworldspawn ${p3(eu)}`, `forceload add ${bau.x} ${bau.z}`);
		await esperar(1_500);
		// Memória nova: nada do que se viu na cena anterior ajuda.
		const memoria = new Memoria(":memory:");
		memoria.guardar("base", { ...eu, dimensao: "overworld" });
		if (cena === "lembrada") memoria.lembrar({ tipo: "bioma", chave: "river", dimensao: "overworld", ...rio });
		const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (t) => m.anotar(t) });
		const rodando = gerente.rodar();
		let longe = 0, andou = 0, antes: Pos = eu;
		const olho = setInterval(() => void m.corpo.estado().then((x) => { longe = Math.max(longe, plano(x, eu)); if (plano(x, antes) < 60) andou += plano(x, antes); antes = x; }).catch(() => {}), 1_000);
		const desde = Date.now();
		const tarefa = { chave: `viagem${i}`, tipo: "juntar", texto: "juntar 40 areias para a vila", item: "sand", quantidade: 40, baus: [bau], longe: true, tambem: [{ item: "clay_ball", quantidade: 12 }] };
		m.anotar(`o rio fica em ${p3(rio)}, a ${plano(rio, eu).toFixed(0)} blocos`);
		gerente.equipe.receber(tarefa as unknown as TarefaDeEquipe);
		const entrega = async () => (await gerente.equipe.retrato()).entregas.find((x) => x.chave === tarefa.chave);
		await ate(cena === "terreno" ? 1500 : 900, async () => (await entrega())?.estado !== "fazendo", 1_000);
		clearInterval(olho);
		const fim = await entrega(), ha = await noBau(bau);
		const fontes = (await gerente.equipe.retrato()).fontes?.filter((f) => f.item === "sand" || f.item === "clay_ball").map((f) => `${f.item} em ${f.chave} a ${f.longe}`).join(", ");
		conferir(`${cena}: areia de um bioma a ${plano(rio, eu).toFixed(0)} blocos`, fim?.estado === "pronto" && (ha.get("sand") ?? 0) >= 40, `${fim?.estado}${fim?.motivo ? ` (${fim.motivo})` : ""} em ${((Date.now() - desde) / 60_000).toFixed(1)} min; no baú ${[...ha].map(([k, n]) => `${n} ${k}`).join(", ") || "nada"}; foi até ${longe.toFixed(0)} blocos, andou ${andou.toFixed(0)}; ao chefe ele conta: ${fontes}`);
		if (cena === "lembrada") conferir("lembrada: a argila veio na mesma viagem", (ha.get("clay_ball") ?? 0) > 0, `${ha.get("clay_ball") ?? 0} de 12`);
		await gerente.encerrar();
		await rodando;
		memoria.fechar();
	}
} catch (x) {
	falhas++;
	console.log(`ERRO ${(x as Error).stack}`);
	m.anotar(`ERRO ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
console.log(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
