/**
 * Prova das criações da vila: um Golem ergue o cercado com o material dos baús, traz os bichos, cuida deles mais de uma
 * vez, e a lã, o couro e a carne aparecem no baú. Quem conta é o servidor.
 *
 *   node ferramentas/prova-farms.ts --vaga 312                  ovelhas e vacas
 *   node ferramentas/prova-farms.ts --vaga 312 --so ovelhas     só uma
 *
 * O que é acelerado, só no preparo entre uma visita e outra: os filhotes crescem (`Age:0`) e, nas vacas, o relógio do
 * programa pula os 21 minutos em que ele espera para abater. A lã não: volta quando a ovelha come grama, no tempo do jogo.
 */
process.env.GOLEM_TELA ??= "1280x720";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { itemDe, materiais, projetoDoCampo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { Gerente } from "../apps/golem/src/gerente.ts";

const { ate, MundoDeTeste, TESTE, uuidOffline } = await import("./jogo-de-teste.ts");
const { SERVIDOR_REAL } = await import("./servidor.ts");
const { values } = parseArgs({ options: { vaga: { type: "string", default: "312" }, so: { type: "string", default: "ovelhas,vacas" }, visitas: { type: "string", default: "3" } } });
const cenas = values.so.split(",");
/** Chão na altura de um mundo comum: tronco a -60 ele toma por escora de mina. */
const PLANO = JSON.stringify({ biome: "minecraft:plains", layers: [["bedrock", 1], ["stone", 120], ["dirt", 3], ["grass_block", 1]].map(([block, height]) => ({ block: `minecraft:${block}`, height })) });
const Y = 61;
const comeco = Date.now(), agoraMesmo = Date.now.bind(Date);
let pulo = 0;
Date.now = () => agoraMesmo() + pulo;
const m = await MundoDeTeste.abrir({
	vaga: Number(values.vaga), semente: "5", jogadores: [], donos: [], diario: `farms-${values.vaga}-${cenas.join("-")}`,
	propriedades: { "level-type": "minecraft:flat", "generator-settings": PLANO, "generate-structures": "false" },
});
let falhas = 0;
const conferir = (nome: string, ok: boolean, detalhe = "") => {
	if (!ok) falhas++;
	const l = `${ok ? "✔" : "✖"} ${nome}${detalhe ? `: ${detalhe}` : ""} (${((agoraMesmo() - comeco) / 60_000).toFixed(1)} min)`;
	m.anotar(l);
	console.log(l);
};
const p3 = (p: Pos) => `${p.x} ${p.y} ${p.z}`;
const contar = async (...cs: string[]): Promise<number> => {
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set conta prova 0", ...cs.map((c) => `${c} run scoreboard players add conta prova 1`));
	await esperar(700);
	return Number((await m.perguntar("scoreboard players get conta prova", /conta has (\d+) \[/))[1]);
};
/** O que o servidor diz que há num baú. */
const noBau = async (p: Pos): Promise<Map<string, number>> => {
	const r = await m.perguntar(`data get block ${p3(p)} Items`, /has the following block data: (\[.*\])|Found no elements|not a block entity/);
	const s = new Map<string, number>();
	for (const x of (r[1] ?? "").matchAll(/\{[^{}]*\}/g)) {
		const id = /id: "minecraft:(\w+)"/.exec(x[0])?.[1];
		if (id) s.set(id, (s.get(id) ?? 0) + Number(/count: (\d+)/.exec(x[0])?.[1] ?? 1));
	}
	return s;
};

try {
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "time set 1000", "kill @e[type=!player]", "clear Golem", "effect give Golem saturation infinite 5 true");
	await esperar(3_000);
	const memoria = new Memoria(":memory:");
	const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (t) => m.anotar(t) });
	const rodando = gerente.rodar();
	let vezes = 0;
	/** Entrega uma tarefa como o chefe faria e espera o fim. */
	const mandar = async (t: Record<string, unknown> & { tipo: string; texto: string }, segundos: number) => {
		const chave = `prova${++vezes}`, desde = agoraMesmo();
		m.anotar(`>> ${t.texto}`);
		gerente.equipe.receber({ ...t, chave } as unknown as TarefaDeEquipe);
		const entrega = async () => (await gerente.equipe.retrato()).entregas.find((x) => x.chave === chave);
		await ate(segundos, async () => (await entrega())?.estado !== "fazendo", 500);
		const e = await entrega();
		gerente.equipe.soltar(chave);
		return { pronto: e?.estado === "pronto", como: `${e?.estado ?? "sumiu"} em ${((agoraMesmo() - desde) / 1000).toFixed(0)} s${e?.motivo ? ` (${e.motivo})` : ""}` };
	};
	const foto = async (nome: string, de: Pos, para: Pos) => {
		await mkdir(join(TESTE, "galeria"), { recursive: true });
		m.comando("gamemode spectator Golem", `tp Golem ${de.x} ${de.y} ${de.z} facing ${para.x} ${para.y} ${para.z}`);
		// As linhas do chat somem sozinhas em dez segundos.
		await esperar(11_000);
		await writeFile(join(TESTE, "galeria", `${nome}.png`), await m.foto());
	};

	for (const [i, cena] of cenas.entries()) {
		m.anotar(`==== ${cena}`);
		const [bicho, nome] = cena === "ovelhas" ? ["sheep", "criacao-de-ovelhas"] as const : ["cow", "criacao-de-vacas"] as const;
		const o = { x: (i + 1) * 200, y: Y, z: 0 };
		// O tamanho que a vila usa.
		const projeto = projetoDoCampo({ campo: "cercado", bicho, tamanho: "pequena", madeira: "oak" }), { x: X, z: Z } = projeto.tamanho;
		const origem = { x: o.x + 14, y: Y - 1, z: o.z + 5 }, porta = { x: origem.x + projeto.entrada.x, z: origem.z - 1 };
		const caixa = { dimensao: "overworld", min: origem, max: { x: origem.x + X - 1, y: origem.y + projeto.tamanho.y - 1, z: origem.z + Z - 1 } };
		const baus = [0, 1, 2].map((k) => ({ x: o.x - 6 + k * 3, y: Y, z: o.z - 4 }));
		const obra = { chave: `prova/${cena}`, nome: `cercado de ${cena}`, dimensao: "overworld", projeto, origem, alicerce: [], chao: { x: origem.x, z: origem.z, largura: X, alturas: Array.from({ length: X * Z }, () => origem.y) }, campo: "cercado", bicho };
		const vila = (feita: boolean) => ({ obras: feita ? [caixa] : [], terras: [{ ...caixa, min: { ...caixa.min, y: -64 }, max: { ...caixa.max, y: 320 } }], baus });
		memoria.guardar("base", { ...o, dimensao: "overworld" });
		memoria.guardar("estoque da equipe", baus);
		m.comando("gamemode survival Golem", "clear Golem", `tp Golem ${o.x}.5 ${Y} ${o.z}.5`, `forceload add ${o.x - 16} ${-32} ${o.x + 48} 32`);
		// Num pedaço ainda por carregar o servidor não põe bloco nenhum.
		await esperar(3_500);
		m.comando(...baus.map((b) => `setblock ${p3(b)} chest`));
		await esperar(500);
		// O material está nos baús, como o chefe o teria juntado: madeira em tora, trigo, dois ferros para a tesoura.
		const estoque: [string, number][] = [["oak_log", 64], ["coal", 8], ["wheat", 64], ["iron_ingot", 2], ["crafting_table", 1]];
		m.comando(...["iron_axe", "iron_pickaxe", "iron_shovel", "iron_sword"].map((x) => `give Golem ${x}`), ...estoque.map(([item, n], k) => `item replace block ${p3(baus[0]!)} container.${k} with ${item} ${n}`));
		memoria.guardar("meus", [...(memoria.guardado<string[]>("meus") ?? []), ...baus.map((b) => `${b.x},${b.y},${b.z}`)]);
		// Uma olhada começada antes de os baús existirem apagaria a lembrança: vale quando ela dura.
		const sabe = () => memoria.todos("bau").some((l) => l.x === baus[0]!.x && l.z === baus[0]!.z && (l.dados.itens as Record<string, number> | undefined)?.oak_log === 64);
		for (let k = 0, firme = 0; k < 20 && firme < 4; k++) {
			firme = sabe() ? firme + 1 : 0;
			if (firme === 0) memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...baus[0]!, origem: "visto", dados: { itens: Object.fromEntries(estoque) } });
			await esperar(1_000);
		}
		m.anotar(`sabe do baú: ${sabe()}`);
		for (const [dx, dz] of [[34, -14], [36, -12], [-24, 16], [-22, 18]]) m.comando(`summon ${bicho} ${o.x + dx!} ${Y} ${o.z + dz!} {PersistenceRequired:1b${bicho === "sheep" ? ",Color:0b" : ""}}`);
		m.anotar(`material do projeto: ${[...materiais(projeto.blocos)].map(([x, n]) => `${n} ${x}`).join(", ")}`);

		const ergueu = await mandar({ tipo: "erguer", texto: obra.nome, obra, vila: vila(false) }, 900);
		const pedidos = projeto.blocos.filter((b) => b.y > 0);
		const certos = await contar(...pedidos.map((b) => `execute if block ${origem.x + b.x} ${origem.y + b.y} ${origem.z + b.z} ${itemDe(b.estado).item === "torch" ? b.estado.split("[")[0] : b.estado.replace(/\[facing=south\]/, "")}`));
		conferir(`${cena}: ergueu o cercado com o que havia nos baús`, ergueu.pronto && certos === pedidos.length, `${ergueu.como}; ${certos} de ${pedidos.length} blocos certos`);

		const dentro = `@e[type=${bicho},x=${origem.x + 1},y=${Y},z=${origem.z + 1},dx=${X - 3},dy=2,dz=${Z - 3}]`;
		const quantos = () => contar(`execute as ${dentro}`);
		const tudo = async () => { const s = new Map<string, number>(); for (const b of baus) for (const [k, n] of await noBau(b)) s.set(k, (s.get(k) ?? 0) + n); return s; };
		const colheita = bicho === "sheep" ? /_wool$/ : /^(?:beef|leather)$/;
		const deu = async () => [...await tudo()].filter(([k]) => colheita.test(k));
		const soma = (l: [string, number][]) => l.reduce((s, [, n]) => s + n, 0);
		const cuidar = () => mandar({ tipo: "cuidar", texto: `cuidar: ${obra.nome}`, obra, vila: vila(true) }, 900);
		let colheitas = 0, voltas = 0;
		for (; colheitas < Number(values.visitas) && voltas < 9; voltas++) {
			const antes = await deu(), havia = await quantos();
			const r = await cuidar();
			const agora = await deu(), ficaram = await quantos();
			const comEle = await contar(...["white_wool", "leather", "beef"].map((k) => `execute if items entity Golem container.* ${k}`));
			const colheu = soma(agora) > soma(antes);
			conferir(`${cena}, visita ${voltas + 1}`, r.pronto && ficaram >= 2 && comEle === 0, `${r.como}; ${havia} bichos antes, ${ficaram} depois; no baú ${agora.map(([k, n]) => `${n} ${k}`).join(", ") || "nada ainda"}`);
			if (colheu) colheitas++;
			if (!r.pronto) break;
			if (voltas === 1) {
				const meio = { x: origem.x + X / 2, y: Y, z: origem.z + Z / 2 };
				await foto(`${nome}-frente`, { x: meio.x - 6, y: Y + 2.5, z: origem.z - 8 }, { ...meio, y: Y + 1 });
				await foto(`${nome}-cima`, { x: meio.x + 5, y: Y + 9, z: origem.z - 5 }, meio);
				m.comando(`tp Golem ${o.x}.5 ${Y} ${o.z}.5`, "gamemode survival Golem");
				await esperar(2_000);
			}
			if (bicho === "sheep") {
				// A lã volta sozinha: é a grama do cercado que a faz crescer.
				const desde = agoraMesmo();
				await ate(420, async () => await contar(`execute as ${dentro.replace("]", ",nbt={Sheared:1b}]")}`) === 0, 5_000);
				m.anotar(`lã de volta em ${((agoraMesmo() - desde) / 1000).toFixed(0)} s`);
			}
			// O filhote nasce uns segundos depois da última comida: antes disso ele ficaria pequeno, e o relógio diria que cresceu.
			await esperar(6_000);
			m.comando(`execute as ${dentro} run data merge entity @s {Age:0,InLove:0}`);
			if (bicho === "cow") pulo += 22 * 60_000;
			await esperar(1_500);
		}
		conferir(`${cena}: colheu mais de uma vez, e o rebanho continua`, colheitas >= 2 && await quantos() >= 2, `${colheitas} colheitas em ${voltas} visitas; ${await quantos()} bichos; porteira ${await contar(`execute if block ${porta.x} ${Y} ${porta.z + 1} oak_fence_gate[open=false]`) === 1 ? "fechada" : "ABERTA"}; no baú ${(await deu()).map(([k, n]) => `${n} ${k}`).join(", ")}`);
	}
	await gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	falhas++;
	console.log(`ERRO ${(e as Error).stack}`);
	m.anotar(`ERRO ${(e as Error).stack}`);
} finally {
	await m.fechar();
}
console.log(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
