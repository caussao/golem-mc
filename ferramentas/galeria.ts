/**
 * Galeria de construções: ergue exemplos prontos em um mundo criativo e plano, só para olhar. Quem põe os blocos é o
 * console do servidor; o Golem só tira as fotos.
 *
 *   npm run galeria                          fotos em run/teste/galeria
 *   npm run galeria -- --so celeiro,chale    só alguns
 *   npm run galeria -- --madeiras birch     com as árvores de outro lugar; com --simples, também sem os enfeites raros
 *   npm run galeria -- --abrir               deixa o mundo aberto em localhost:25602, em criativo, até fechar
 */
process.env.GOLEM_TELA ??= "1280x720";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { acabar, type BlocoDoProjeto, completar, gerar, girar, MODELOS, plantaDoEstilo, type Projeto, TODO_LUXO, validar } from "@golem/construcao";

const { MundoDeTeste, TESTE } = await import("./jogo-de-teste.ts");
const { values } = parseArgs({ options: { so: { type: "string" }, vaga: { type: "string", default: "2" }, madeiras: { type: "string", default: "oak,spruce,dark_oak" }, simples: { type: "boolean", default: false }, abrir: { type: "boolean", default: false } } });
const VAGA = Number(values.vaga);
const pasta = join(TESTE, "galeria");
await mkdir(pasta, { recursive: true });

/** A grama do mundo plano. O piso das casas entra no lugar dela. */
const CHAO = -61;
const ENTRE = 9;
interface Exposta { nome: string; projeto: Projeto; x: number; z: number; frente: 1 | -1 }

const nomes = values.so?.split(",") ?? [...MODELOS];
const expostas: Exposta[] = [];
const fim = [0, 0];
for (const [i, nome] of nomes.entries()) {
	const modelo = MODELOS.find((x) => x === nome);
	if (!modelo) throw new Error(`não conheço "${nome}": há ${MODELOS.join(", ")}`);
	const deCima = i % 2 === 0;
	const desenho = gerar(plantaDoEstilo(completar({ modelo }), values.madeiras.split(",")));
	for (const p of validar(desenho)) console.log(`${nome}: ${p}`);
	// As da fileira do norte ficam de frente para a rua, que passa ao sul delas.
	const projeto = acabar(deCima ? girar(desenho, 2) : desenho, values.simples ? {} : TODO_LUXO);
	const x = fim[i % 2]!;
	fim[i % 2] = x + projeto.tamanho.x + ENTRE;
	expostas.push({ nome, projeto, x, z: deCima ? -5 - projeto.tamanho.z : 6, frente: deCima ? 1 : -1 });
}
const largura = Math.max(...fim) - ENTRE;

const m = await MundoDeTeste.abrir({
	vaga: VAGA, semente: "1", diario: "galeria", jogadores: [], donos: [],
	propriedades: { "level-type": "minecraft\\:flat", "generate-structures": "false", gamemode: "creative", difficulty: "peaceful", motd: "Galeria do Golem" },
});
try {
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "time set 3000", "weather clear", "gamemode spectator Golem", `setworldspawn -6 ${CHAO + 1} 0`,
		`tp Golem ${largura / 2} ${CHAO + 40} 0 90 90`, `forceload add -32 -48 ${largura + 32} 48`);
	await esperar(5_000);
	enfeitar();
	for (const e of expostas) erguer(e);
	await esperar(6_000);
	for (const e of expostas) {
		const errados = await conferir(e);
		console.log(`${errados === 0 ? "✔" : "✖"} ${e.nome}: ${e.projeto.blocos.length} blocos, ${errados} diferentes do desenho`);
	}
	for (const e of expostas) await fotografar(e);
	await foto("rua", { x: -14, y: CHAO + 13, z: 0.5 }, { x: largura / 2, y: CHAO + 3, z: 0.5 });
	await foto("vista", { x: largura / 2 + 4, y: CHAO + 30, z: 46 }, { x: largura / 2, y: CHAO, z: -2 });
	if (values.abrir) {
		m.comando(`tp Golem -6 ${CHAO + 3} 0 -90 0`);
		console.log(`aberto em localhost:${25600 + VAGA}`);
		await new Promise<void>((ok) => { process.once("SIGINT", ok); process.once("SIGTERM", ok); });
	}
} finally {
	await m.fechar();
}
process.exit(0);

/** Rua de terra batida, árvores, moitas e flores. */
function enfeitar(): void {
	m.comando(`fill -10 ${CHAO} -1 ${largura + 8} ${CHAO} 2 dirt_path`);
	for (let x = -10; x <= largura + 8; x++) for (const z of [-2, -1, 2, 3]) if (sorte(x, z) < 0.45) m.comando(`setblock ${x} ${CHAO} ${z} ${sorte(z, x) < 0.5 ? "coarse_dirt" : z === -2 || z === 3 ? "dirt_path" : "gravel"}`);
	for (const { x, z, projeto, frente } of expostas) {
		const porta = x + projeto.entrada.x;
		const [de, ate] = frente === 1 ? [z + projeto.entrada.z, -2] : [3, z + projeto.entrada.z];
		m.comando(`fill ${porta} ${CHAO} ${de} ${porta} ${CHAO} ${ate} dirt_path`);
		// Uma árvore no fundo e outra no vão entre os terrenos.
		const fundo = frente === 1 ? z - 7 : z + projeto.tamanho.z + 6;
		m.comando(`place feature minecraft:oak ${x + 2} ${CHAO + 1} ${fundo}`, `place feature minecraft:spruce ${x + projeto.tamanho.x + 4} ${CHAO + 1} ${fundo + frente * 3}`);
	}
	const livre = (x: number, z: number) => Math.abs(z) > 4 && !expostas.some((e) => x >= e.x - 2 && x < e.x + e.projeto.tamanho.x + 2 && z >= e.z - 2 && z < e.z + e.projeto.tamanho.z + 2);
	for (let x = -12; x < largura + 12; x++) for (let z = -28; z < 30; z++) {
		const s = sorte(x * 3, z * 7);
		if (s > 0.16 || !livre(x, z)) continue;
		m.comando(`setblock ${x} ${CHAO + 1} ${z} ${s < 0.012 ? "poppy" : s < 0.024 ? "oxeye_daisy" : s < 0.034 ? "cornflower" : s < 0.04 ? "oak_leaves[persistent=true]" : "short_grass"} keep`);
	}
}

function sorte(a: number, b: number): number {
	const h = Math.imul(a * 73856093 ^ b * 19349663, 1274126177);
	return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

function erguer({ projeto, x, z }: Exposta): void {
	const { tamanho, blocos } = projeto;
	m.comando(`fill ${x - 1} ${CHAO + 1} ${z - 1} ${x + tamanho.x} ${CHAO + tamanho.y} ${z + tamanho.z} air`);
	// O que se segura nos outros vem depois deles; porta e cama entram sem conferir o par que ainda falta.
	const solto = (b: BlocoDoProjeto) => /torch|lantern|flower_pot|_door|_bed|_trapdoor|ladder|pressure_plate|campfire/.test(b.estado);
	const inteiro = (b: BlocoDoProjeto) => /_door\[|_bed\[/.test(b.estado);
	for (const b of [...blocos.filter((q) => !solto(q)), ...blocos.filter(solto)]) m.comando(`setblock ${x + b.x} ${CHAO + b.y} ${z + b.z} ${b.estado}${inteiro(b) ? " strict" : ""}`);
}

async function conferir({ projeto, x, z }: Exposta): Promise<number> {
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set certos prova 0");
	for (const b of projeto.blocos) m.comando(`execute if block ${x + b.x} ${CHAO + b.y} ${z + b.z} ${b.estado} run scoreboard players add certos prova 1`);
	await esperar(1_500);
	return projeto.blocos.length - Number((await m.perguntar("scoreboard players get certos prova", /certos has (\d+) \[/))[1]);
}

/** De frente, de costas e por dentro. */
async function fotografar({ nome, projeto, x, z, frente }: Exposta): Promise<void> {
	const { tamanho, entrada } = projeto;
	const meio = { x: x + tamanho.x / 2, y: CHAO + tamanho.y * 0.42, z: z + tamanho.z / 2 };
	const longe = Math.max(tamanho.x, tamanho.z) * 0.5 + tamanho.y * 0.3;
	await foto(`${nome}-frente`, { x: meio.x - longe * 0.75, y: CHAO + tamanho.y * 0.62, z: meio.z + frente * (longe + 1.5) }, meio);
	await foto(`${nome}-fundos`, { x: meio.x + longe * 0.8, y: CHAO + tamanho.y * 0.95, z: meio.z - frente * (longe + 1) }, meio);
	const dentro = { x: x + entrada.x + 0.5, y: CHAO + 2.3, z: z + entrada.z + 0.5 - frente * 2.2 };
	await foto(`${nome}-dentro`, dentro, { x: meio.x, y: CHAO + 1.8, z: meio.z - frente * tamanho.z * 0.4 });
}

async function foto(nome: string, de: { x: number; y: number; z: number }, para: { x: number; y: number; z: number }): Promise<void> {
	m.comando(`tp Golem ${de.x.toFixed(2)} ${(de.y - 1.62).toFixed(2)} ${de.z.toFixed(2)} facing ${para.x.toFixed(2)} ${para.y.toFixed(2)} ${para.z.toFixed(2)}`);
	await esperar(2_500);
	await writeFile(join(pasta, `${nome}.png`), await m.foto());
}
