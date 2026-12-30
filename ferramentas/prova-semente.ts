/**
 * Prova da semente, no jogo: um Golem que nunca esteve ali, sem mapa e sem colega, recebe a ordem de areia, depois a de argila,
 * e outro, a de lã. Nada disso está à vista de onde começam. Conta quantos blocos cada um anda até ter o que se pediu.
 *
 *   node ferramentas/prova-semente.ts --vaga 330 --semente 77                                  o código desta pasta, com a semente
 *   node ferramentas/prova-semente.ts --vaga 330 --semente 77 --codigo run/ensaio/c48b7de      o de antes, no mesmo mundo
 *
 * O mundo é o de nascença, sem nada montado. Os pontos de partida saem do atlas (pontos-da-semente.ts) e são os mesmos para os dois.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { abrirAtlas, lerSeed } from "@golem/atlas";
import type { TarefaDeEquipe } from "../apps/golem/src/equipe.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { ALVOS, comecoPara } from "./pontos-da-semente.ts";
import { RAIZ, SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "330" }, semente: { type: "string", default: "401" }, codigo: { type: "string", default: RAIZ }, minutos: { type: "string", default: "7" }, sem: { type: "boolean", default: false }, so: { type: "string", default: "sand,clay_ball,white_wool" }, nome: { type: "string", default: "novo" } } });
const pacote = (f: string) => import(pathToFileURL(join(resolve(values.codigo), f)).href), antigo = resolve(values.codigo) !== resolve(RAIZ);
const { Gerente } = await pacote("apps/golem/src/gerente.ts") as typeof import("../apps/golem/src/gerente.ts");
const { Elos } = await pacote("packages/habilidades/src/index.ts") as typeof import("@golem/habilidades");
const { Memoria, Quadro } = await pacote("packages/memoria/src/memoria.ts") as typeof import("@golem/memoria");
const { Jogo } = await pacote("packages/planejador/src/index.ts") as typeof import("@golem/planejador");
const { CorpoMcpFabric, Ponte } = await pacote("packages/corpo/src/index.ts") as typeof import("@golem/corpo");

const pasta = join(TESTE, `semente${values.vaga}`), jar = join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"), guardados = join(TESTE, `pontos-semente-${values.semente}.json`);
await rm(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const atlas = (await abrirAtlas({ seed: lerSeed(values.semente)!, pasta: join(TESTE, `atlas-mapa${values.vaga}`), jar, registrar: (t) => console.log(t) }))!;
if (!existsSync(guardados)) {
	if (!await atlas.esperar({ x: 0, z: 0, dimensao: "overworld" }, 2500, 600_000)) throw new Error("o atlas não ficou pronto");
	writeFileSync(guardados, JSON.stringify(Object.fromEntries(ALVOS.map(([i]) => [i, comecoPara(atlas, i, 2000) ?? comecoPara(atlas, i, 2000, 160)]))));
}
const comecos = JSON.parse(readFileSync(guardados, "utf8")) as Record<string, { x: number; z: number; ate: number } | undefined>;
const jogo = await Jogo.doJar(jar);
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), golems: ["Golem", "Golem2"], semente: values.semente, jogadores: [], donos: [], diario: `semente-${values.semente}-${values.nome}` });
const linha = (t: string) => { console.log(t); m.anotar(t); };

async function buscar(n: string, item: string, quantidade: number): Promise<void> {
	if (!values.so.split(",").includes(item)) return;
	const c = comecos[item];
	if (!c) return linha(`– ${item}: nesta semente não há ponto de partida que sirva`);
	m.comando(`clear ${n}`, ...["stone_sword", "stone_shovel", "stone_axe", "stone_pickaxe", "cooked_beef 32", "cobblestone 32"].map((i) => `give ${n} ${i}`), `forceload add ${c.x} ${c.z}`);
	const chegou = await ate(90, async () => {
		m.comando(`execute positioned ${c.x} 64 ${c.z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~ ~`);
		await esperar(1_000);
		const q = await m.posicao(n);
		return Math.hypot(q.x - c.x, q.z - c.z) < 8 && q.y > 40;
	}, 1_000);
	m.comando(`forceload remove ${c.x} ${c.z}`);
	if (!chegou) throw new Error(`${n} não chegou a ${c.x} ${c.z}`);
	await esperar(12_000);
	// Cada busca é a primeira da vida dele: sem lembrança nenhuma, e sem ninguém que lhe conte.
	const nome = `${n}-${item}`, de = await m.posicao(n), q = new Quadro(join(pasta, `${nome}.quadro.db`), n), memoria = new Memoria(join(pasta, `${nome}.db`));
	const bau = { x: Math.floor(de.x), y: Math.floor(de.y), z: Math.floor(de.z) + 2 };
	m.comando(`setblock ${bau.x} ${bau.y} ${bau.z} chest`);
	memoria.guardar("meus", [`${bau.x},${bau.y},${bau.z}`]);
	memoria.guardar("estoque da equipe", [bau]);
	memoria.guardar("base", { ...bau, dimensao: "overworld" });
	const g = new Gerente({
		corpo: new CorpoMcpFabric(await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"))), memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", nome: n, elos: new Elos(q),
		...(antigo || values.sem ? {} : { atlas }), registrar: (t: string) => m.anotar(`[${n}] ${t}`),
	});
	g.rodar().catch((x: unknown) => linha(`✖ ${n} parou: ${(x as Error).message}`));
	await esperar(6_000);
	const desde = Date.now(), limite = desde + Number(values.minutos) * 60_000, chave = `semente-${item}`;
	g.equipe.receber({ tipo: "juntar", texto: `juntar ${quantidade} ${item}`, item, quantidade, baus: [bau], chave } as unknown as TarefaDeEquipe);
	let antes = await m.posicao(n), andou = 0, tem = 0, longe = 0, fim = "acabou o prazo";
	while (Date.now() < limite) {
		await esperar(700);
		const p = await m.posicao(n).catch(() => antes), passo = Math.hypot(p.x - antes.x, p.z - antes.z);
		if (passo < 25) andou += passo;
		antes = p;
		longe = Math.max(longe, Math.hypot(p.x - de.x, p.z - de.z));
		tem = await m.quantos(n, item === "white_wool" ? "#wool" : item).catch(() => tem);
		if (tem >= quantidade) { fim = "achou"; break; }
		const e = (await g.equipe.retrato()).entregas.find((x) => x.chave === chave);
		if (e && e.estado !== "fazendo" && e.estado !== "pronto") { fim = `desistiu: ${JSON.stringify(e)}`; break; }
	}
	linha(`${tem >= quantidade ? "✔" : "✖"} ${item} (o bioma mais perto a ${c.ate}): ${tem} de ${quantidade}, andou ${Math.round(andou)} blocos em ${Math.round((Date.now() - desde) / 1000)} s, até ${Math.round(longe)} de onde saiu; ${fim}`);
	g.encerrar();
	await esperar(3_000);
}

try {
	await esperar(3_000);
	// Sem monstros, mas com os bichos de nascença: `spawn_mobs` tiraria os dois.
	m.comando("difficulty peaceful", "gamerule advance_time false", "gamerule advance_weather false", "time set 1000", "weather clear", "gamerule keep_inventory true");
	// Cada um no seu canto do mundo: um não vê nem lê o outro.
	const r = await Promise.allSettled([buscar("Golem", ...ALVOS[0]).then(() => buscar("Golem", ...ALVOS[1])), buscar("Golem2", ...ALVOS[2])]);
	for (const x of r) if (x.status === "rejected") linha(`✖ ${(x.reason as Error).stack}`);
	linha("fim da prova");
} finally {
	await m.fechar();
	atlas.fechar();
}
process.exit(0);
