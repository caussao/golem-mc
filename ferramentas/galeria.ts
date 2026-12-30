/**
 * Galeria de construções: ergue exemplos prontos em um mundo criativo e plano, só para olhar. Quem põe os blocos é o
 * console do servidor; o Golem só tira as fotos.
 *
 *   npm run galeria                          fotos em run/teste/galeria
 *   npm run galeria -- --so celeiro,chale    só alguns
 *   npm run galeria -- --madeiras birch     com as árvores de outro lugar; com --simples, também sem os enfeites raros
 *   npm run galeria -- --malucas            as construções malucas no lugar das casas; aceita --so dragao,navio
 *   npm run galeria -- --fazendas           plantação madura, bosque crescido, bichos no cercado e a casa da mina
 *   npm run galeria -- --abrir               deixa o mundo aberto em localhost:25602, em criativo, até fechar
 */
process.env.GOLEM_TELA ??= "1280x720";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { acabar, bausDoProjeto, type BlocoDoProjeto, completar, gerar, girar, MALUCAS, maluca, MODELOS, plantaDoEstilo, type Projeto, projetoDaMata, projetoDaMina, projetoDoCampo, projetoDoDormitorio, TODO_LUXO, vagasDeCama, validar } from "@golem/construcao";

const { MundoDeTeste, TESTE } = await import("./jogo-de-teste.ts");
const { values } = parseArgs({ options: { so: { type: "string" }, malucas: { type: "boolean", default: false }, fazendas: { type: "boolean", default: false }, vaga: { type: "string", default: "2" }, madeiras: { type: "string", default: "oak,spruce,dark_oak" }, simples: { type: "boolean", default: false }, abrir: { type: "boolean", default: false } } });
const VAGA = Number(values.vaga);
const pasta = join(TESTE, "galeria");
await mkdir(pasta, { recursive: true });

/** A grama do mundo plano. O piso das casas entra no lugar dela. */
const CHAO = -61;
const ENTRE = values.malucas ? 22 : 9;
/** Da rua até cada fileira. As malucas são altas: de perto, uma tapa a outra. */
const RECUO = values.malucas ? 40 : 5;
/** Cada uma com o que cresce ou mora nela. */
const FAZENDAS: Readonly<Record<string, (madeira: string) => Projeto>> = {
	plantacao: (madeira) => projetoDoCampo({ campo: "plantacao", tamanho: "media", madeira }),
	bosque: (madeira) => projetoDaMata(8, 7, madeira, () => 0)!.projeto,
	cercado: (madeira) => projetoDoCampo({ campo: "cercado", tamanho: "media", madeira }),
	mina: (madeira) => acabar(projetoDaMina([madeira]), TODO_LUXO),
};
interface Exposta { nome: string; projeto: Projeto; x: number; z: number; frente: 1 | -1 }

const nomes = values.so?.split(",") ?? [...(values.malucas ? MALUCAS : values.fazendas ? Object.keys(FAZENDAS) : [...MODELOS, "dormitorio"])];
const expostas: Exposta[] = [];
const fim = [0, 0];
for (const [i, nome] of nomes.entries()) {
	const modelo = MODELOS.find((x) => x === nome), doida = MALUCAS.find((x) => x === nome);
	const abrigo = nome === "dormitorio";
	const fazenda = FAZENDAS[nome];
	if (!modelo && !doida && !abrigo && !fazenda) throw new Error(`não conheço "${nome}": há ${[...MODELOS, "dormitorio", ...Object.keys(FAZENDAS), ...MALUCAS].join(", ")}`);
	const deCima = i % 2 === 0;
	const desenho = fazenda ? fazenda(values.madeiras.split(",")[0]!) : doida ? maluca(doida) : abrigo ? projetoDoDormitorio(values.madeiras.split(",")[0]!) : gerar(plantaDoEstilo(completar({ modelo: modelo! }), values.madeiras.split(",")));
	if (!doida && !fazenda) for (const p of validar(desenho)) console.log(`${nome}: ${p}`);
	// As da fileira do norte ficam de frente para a rua, que passa ao sul delas.
	const virado = deCima ? girar(desenho, 2) : desenho;
	const projeto = doida || abrigo || fazenda ? virado : acabar(virado, values.simples ? {} : TODO_LUXO);
	const x = fim[i % 2]!;
	fim[i % 2] = x + projeto.tamanho.x + ENTRE;
	expostas.push({ nome, projeto, x, z: deCima ? -RECUO - projeto.tamanho.z : RECUO + 1, frente: deCima ? 1 : -1 });
}
const largura = Math.max(...fim) - ENTRE;

const m = await MundoDeTeste.abrir({
	vaga: VAGA, semente: "1", diario: "galeria", jogadores: [], donos: [],
	propriedades: { "level-type": "minecraft\\:flat", "generate-structures": "false", gamemode: "creative", difficulty: "peaceful", motd: "Galeria do Golem" },
});
try {
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "time set 3000", "weather clear", "gamemode spectator Golem", `setworldspawn -6 ${CHAO + 1} 0`,
		`tp Golem ${largura / 2} ${CHAO + 40} 0 90 90`, ...[-1, 0, 1, 2, 3].map((k) => `forceload add ${Math.round((k + 1) * (largura + 64) / 5) - 32} ${-RECUO - 72} ${Math.round((k + 2) * (largura + 64) / 5) - 32} ${RECUO + 72}`));
	await esperar(5_000);
	enfeitar();
	for (const e of expostas) erguer(e);
	await esperar(6_000);
	for (const e of expostas) {
		const errados = await conferir(e);
		console.log(`${errados === 0 ? "✔" : "✖"} ${e.nome}: ${e.projeto.blocos.length} blocos, ${errados} diferentes do desenho`);
	}
	for (const e of expostas) povoar(e);
	// As linhas do chat somem sozinhas em dez segundos.
	await esperar(10_000);
	for (const e of expostas) await fotografar(e);
	await foto("rua", { x: -14, y: CHAO + 13, z: 0.5 }, { x: largura / 2, y: CHAO + 3, z: 0.5 });
	await foto("vista", { x: largura / 2 + 4, y: CHAO + 30 + RECUO, z: 41 + RECUO }, { x: largura / 2, y: CHAO, z: -2 });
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
	// O jogo não aceita encher mais de 32768 blocos de uma vez.
	for (let y = 1; y <= tamanho.y; y += 6) m.comando(`fill ${x - 1} ${CHAO + y} ${z - 1} ${x + tamanho.x} ${CHAO + Math.min(tamanho.y, y + 5)} ${z + tamanho.z} air`);
	// O que se segura nos outros vem depois deles; porta e cama entram sem conferir o par que ainda falta.
	const solto = (b: BlocoDoProjeto) => /^water$|_cluster|_button|^lever|short_grass|poppy|daisy|cornflower|torch|lantern|flower_pot|_door|_bed|_trapdoor|ladder|pressure_plate|campfire/.test(b.estado);
	const inteiro = (b: BlocoDoProjeto) => /_door\[|_bed\[/.test(b.estado);
	for (const b of [...blocos.filter((q) => !solto(q)), ...blocos.filter(solto)]) m.comando(`setblock ${x + b.x} ${CHAO + b.y} ${z + b.z} ${b.estado}${inteiro(b) ? " strict" : ""}`);
}

/** O que os Golems plantariam e criariam ali, já crescido. */
function povoar({ nome, projeto, x, z }: Exposta): void {
	const dentro = { x: x + 1, z: z + 1, largura: projeto.tamanho.x - 2, fundo: projeto.tamanho.z - 2 };
	if (nome === "dormitorio") {
		const cores = ["white", "light_blue", "yellow", "lime", "red"];
		for (const [i, p] of vagasDeCama(projeto).entries()) for (const [parte, z2] of [["foot", p.z], ["head", p.z - 1]] as const) m.comando(`setblock ${x + p.x} ${CHAO + p.y} ${z + z2} ${cores[i % cores.length]}_bed[facing=north,part=${parte}] strict`);
	} else if (nome === "bosque") {
		const especies = ["oak", "birch", "spruce", "acacia", "cherry", "oak", "jungle_tree_no_vine", "birch"];
		for (const [i, p] of projeto.blocos.filter((b) => b.estado === "dirt").entries()) m.comando(`setblock ${x + p.x} ${CHAO} ${z + p.z} grass_block`, `place feature minecraft:${especies[(i * 3 + Math.floor(i / 7)) % especies.length]} ${x + p.x} ${CHAO + 1} ${z + p.z}`);
	} else if (nome === "plantacao") {
		const meio = [dentro.largura >> 1, dentro.fundo >> 1];
		const cultivos = ["wheat[age=7]", "carrots[age=7]", "wheat[age=7]", "potatoes[age=7]", "wheat[age=7]", "beetroots[age=3]"];
		m.comando(`fill ${dentro.x} ${CHAO} ${dentro.z} ${dentro.x + dentro.largura - 1} ${CHAO} ${dentro.z + dentro.fundo - 1} farmland[moisture=7]`);
		for (let i = 0; i < dentro.largura; i++) for (let k = 0; k < dentro.fundo; k++) if (i !== meio[0] || k !== meio[1]) m.comando(`setblock ${dentro.x + i} ${CHAO + 1} ${dentro.z + k} ${cultivos[i % cultivos.length]}`);
		m.comando(`setblock ${dentro.x + meio[0]!} ${CHAO} ${dentro.z + meio[1]!} water`);
	} else if (nome === "cercado") for (let i = 0; i < 6; i++) m.comando(`summon ${i % 2 === 0 ? "cow" : "sheep"} ${dentro.x + 1.5 + sorte(i, 7) * (dentro.largura - 3)} ${CHAO + 1} ${dentro.z + 1.5 + sorte(7, i) * (dentro.fundo - 3)}`);
}

async function conferir({ projeto, x, z }: Exposta): Promise<number> {
	m.comando("scoreboard objectives add prova dummy", "scoreboard players set certos prova 0");
	for (const b of projeto.blocos) m.comando(`execute if block ${x + b.x} ${CHAO + b.y} ${z + b.z} ${b.estado} run scoreboard players add certos prova 1`, `execute unless block ${x + b.x} ${CHAO + b.y} ${z + b.z} ${b.estado} run say diferente: ${b.estado} em ${b.x} ${b.y} ${b.z}`);
	await esperar(1_500);
	return projeto.blocos.length - Number((await m.perguntar("scoreboard players get certos prova", /certos has (\d+) \[/))[1]);
}

/** De frente, de costas e por dentro. */
async function fotografar({ nome, projeto, x, z, frente }: Exposta): Promise<void> {
	const { tamanho, entrada } = projeto;
	const meio = { x: x + tamanho.x / 2, y: CHAO + tamanho.y * 0.42, z: z + tamanho.z / 2 };
	const longe = values.malucas ? Math.max(tamanho.x, tamanho.z) * 0.52 + tamanho.y * 0.32 : Math.max(tamanho.x, tamanho.z) * 0.5 + tamanho.y * 0.3;
	await foto(`${nome}-frente`, { x: meio.x - longe * (values.malucas ? 0.5 : 0.75), y: CHAO + tamanho.y * 0.62, z: meio.z + frente * (longe + 1.5) }, meio);
	await foto(`${nome}-fundos`, { x: meio.x + longe * 0.8, y: CHAO + tamanho.y * 0.95, z: meio.z - frente * (longe + 1) }, meio);
	if (values.malucas) return;
	if (nome in FAZENDAS && nome !== "mina") {
		const alto = nome === "bosque" ? 14 : 0;
		return foto(`${nome}-cima`, { x: meio.x - 0.5, y: CHAO + alto + Math.max(tamanho.x, tamanho.z) * 0.95, z: meio.z + frente * tamanho.z * 0.45 }, { x: meio.x, y: CHAO, z: meio.z });
	}
	const [bau] = nome === "dormitorio" ? bausDoProjeto(projeto) : [];
	if (bau) {
		// Na sala baixa e cheia de camas, só do canto oposto se vê o baú inteiro.
		const livres = projeto.vazios.filter((p) => p.y === 2 && projeto.blocos.some((b) => b.x === p.x && b.z === p.z && b.y > 2)), longeDele = (p: { x: number; z: number }) => Math.hypot(p.x - bau.x, p.z - bau.z);
		const canto = livres.reduce((a, b) => (longeDele(b) > longeDele(a) ? b : a));
		return foto(`${nome}-dentro`, { x: x + canto.x + 0.5, y: CHAO + 2.8, z: z + canto.z + 0.5 }, { x: x + bau.x + 0.5, y: CHAO + 1.2, z: z + bau.z + 0.5 });
	}
	const dentro = { x: x + entrada.x + 0.5, y: CHAO + 2.3, z: z + entrada.z + 0.5 - frente * 2.2 };
	await foto(`${nome}-dentro`, dentro, { x: meio.x, y: CHAO + 1.8, z: meio.z - frente * tamanho.z * 0.4 });
}

async function foto(nome: string, de: { x: number; y: number; z: number }, para: { x: number; y: number; z: number }): Promise<void> {
	m.comando(`tp Golem ${de.x.toFixed(2)} ${(de.y - 1.62).toFixed(2)} ${de.z.toFixed(2)} facing ${para.x.toFixed(2)} ${para.y.toFixed(2)} ${para.z.toFixed(2)}`);
	await esperar(values.malucas ? 5_000 : 2_500);
	await writeFile(join(pasta, `${nome}.png`), await m.foto());
}
