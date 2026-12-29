/**
 * Uma pessoa joga no lugar do Golem: o teclado e o mouse entram pela ponte, com o jogo escondido e sem foco.
 *   node ferramentas/prova-controle.ts --vaga 1 [--fotos pasta]
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Ponte } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "1" }, fotos: { type: "string" } } });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: "5", jogadores: ["Ana"], donos: ["Ana"], diario: `controle-${values.vaga}`, propriedades: { "level-type": "minecraft\\:flat" } });
let falhas = 0;
const linha = (certo: boolean, texto: string) => { if (!certo) falhas++; console.log(`${certo ? "✔" : "✖"} ${texto}`); m.anotar(`${certo ? "✔" : "✖"} ${texto}`); };
const memoria = new Memoria(":memory:");
const golem = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (t) => m.anotar(t) });
const rodando = golem.rodar();
try {
	const ponte = await Ponte.daConfiguracao(join(m.pastaDoCliente, "config", "mcpfabric.config.json"));
	const pedir = (acao: string, ...e: unknown[][]) => ponte.chamar<{ ligado: boolean; tela: boolean }>("golem.controle", { acao, e });
	/** Como a janela faz: um sinal de vida a cada pouco, e a renovação com o Golem. */
	const segurar = async (ms: number) => { for (const fim = Date.now() + ms; Date.now() < fim; await esperar(200)) { await pedir("usar"); void golem.assumir(true); } };
	const andou = async (de: { x: number; z: number }) => { const p = await m.posicao("Golem"); return Math.hypot(p.x - de.x, p.z - de.z); };
	const giro = async () => { const r = await m.perguntar("data get entity Golem Rotation", /Golem has the following entity data: \[([-\d.]+)f, ([-\d.]+)f\]/); return [Number(r[1]), Number(r[2])] as const; };
	const mochila = async () => (await m.corpo.inventario()).find((p) => p.item === "diamond")?.espaco;
	const foto = async (nome: string) => {
		const png = Buffer.from((await ponte.chamar<{ base64: string }>("vision.screenshot")).base64, "base64");
		if (values.fotos) writeFileSync(join(values.fotos, `${nome}.png`), png);
		return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
	};
	const antes = await foto("antes");
	m.comando("gamerule spawn_mobs false", "give Golem diamond 3", "tp Ana 200 -60 0");
	await esperar(3_000);

	// Ele está ocupado, indo até Ana, quando a pessoa assume.
	m.jogador("Ana").falar("@golem segue eu");
	await esperar(2_500);
	const inicio = Date.now();
	await golem.assumir(true);
	await pedir("assumir");
	linha(golem.atividade === "com você no controle", `largou o que fazia em ${Date.now() - inicio} ms`);
	await segurar(1_200);
	let p = await m.posicao("Golem");
	await segurar(1_500);
	linha(await andou(p) < 0.1, `parado enquanto ninguém mexe: ${(await andou(p)).toFixed(2)} blocos`);

	p = await m.posicao("Golem");
	await pedir("usar", ["tecla", "KeyW", 1, 0]);
	await segurar(1_500);
	await pedir("usar", ["tecla", "KeyW", 0, 0]);
	const reto = await andou(p);
	linha(reto > 4, `W por 1,5 s: ${reto.toFixed(1)} blocos`);
	await segurar(600);
	p = await m.posicao("Golem");
	await segurar(600);
	linha(await andou(p) < 0.1, "soltou a tecla: parou");

	const [g0, v0] = await giro();
	for (let i = 0; i < 10; i++) { await pedir("usar", ["vira", 60, 0]); await esperar(20); }
	await segurar(400);
	const [g1] = await giro();
	linha(Math.abs(((g1 - g0 + 540) % 360) - 180) > 45, `mouse para o lado: girou de ${g0} para ${g1}`);
	for (let i = 0; i < 20; i++) { await pedir("usar", ["vira", 0, 60]); await esperar(20); }
	await segurar(400);
	const [, v1] = await giro();
	linha(v1 > 80, `mouse para baixo: de ${v0} para ${v1}`);

	// No meio de um bloco: na beirada, o vizinho o seguraria.
	m.comando("execute as Golem at @s run tp @s 20.5 -60 20.5 0 90");
	await segurar(600);
	const chao = await m.posicao("Golem");
	await pedir("usar", ["botao", 0, 1, 0]);
	await segurar(1_600);
	await pedir("usar", ["botao", 0, 0, 0]);
	await segurar(500);
	linha((await m.posicao("Golem")).y < chao.y - 0.9, `botão esquerdo: quebrou o chão e desceu de ${chao.y} para ${(await m.posicao("Golem")).y}`);

	let r = await pedir("usar", ["tecla", "KeyT", 1, 0], ["tecla", "KeyT", 0, 0], ["tecla", "Slash", 1, 0], ["tecla", "Escape", 1, 0], ["tecla", "KeyK", 1, 0]);
	await segurar(300);
	r = await pedir("usar");
	linha(!r.tela, "T, /, Esc e K: nem o chat nem o menu abriram");

	await pedir("usar", ["tecla", "KeyE", 1, 0], ["tecla", "KeyE", 0, 0]);
	await segurar(500);
	r = await pedir("usar");
	linha(r.tela, "E: abriu a mochila");
	// O primeiro espaço da barra, na mochila que o jogo desenha no meio da tela, em escala 3.
	const espaco = [(1280 / 3 / 2 - 88 + 16) / (1280 / 3), (120 - 83 + 150) / 240];
	const de = await mochila();
	await pedir("usar", ["aponta", ...espaco]);
	await segurar(300);
	const grande = await foto("mochila");
	await pedir("usar", ["tecla", "ShiftLeft", 1, 1], ["botao", 0, 1, 1], ["botao", 0, 0, 1], ["tecla", "ShiftLeft", 0, 0]);
	await segurar(700);
	const para = await mochila();
	linha(de !== undefined && de < 9 && para !== undefined && para >= 9, `Shift+clique: os diamantes foram do espaço ${de} para o ${para}`);
	await pedir("usar", ["tecla", "Escape", 1, 0], ["tecla", "Escape", 0, 0]);
	await segurar(300);
	linha(!(await pedir("usar")).tela, "Esc: fechou a mochila");
	linha(antes === "640x360" && grande === "1280x720", `imagem de ${antes} para ${grande}`);

	// Pôr bloco e bater: olhando para baixo, com pedra na mão; depois de frente para um porco parado.
	m.comando("clear Golem", "give Golem cobblestone 5", "tp Golem 40.5 -60 40.5 0 45");
	await segurar(900);
	await pedir("usar", ["tecla", "Digit1", 1, 0], ["tecla", "Digit1", 0, 0], ["botao", 2, 1, 0], ["botao", 2, 0, 0]);
	await segurar(700);
	const pedras = (await m.corpo.inventario()).find((p) => p.item === "cobblestone")?.quantidade;
	linha(pedras === 4, `botão direito: pôs 1 bloco, sobraram ${pedras} de 5`);
	m.comando("tp Golem 50.5 -60 50.5 0 20", "summon pig 50.5 -60 52.5 {NoAI:1b,Tags:[\"alvo\"]}");
	await segurar(900);
	for (let i = 0; i < 3; i++) { await pedir("usar", ["botao", 0, 1, 0], ["botao", 0, 0, 0]); await segurar(700); }
	const vida = Number((await m.perguntar("data get entity @e[type=pig,tag=alvo,limit=1] Health", /entity data: ([\d.]+)f/))[1]);
	linha(vida < 10, `clique em um bicho: a vida dele foi de 10 para ${vida}`);

	m.comando("tp Golem 60.5 -60 60.5 0 0");
	await segurar(800);
	p = await m.posicao("Golem");
	// A janela some com a tecla apertada.
	await pedir("usar", ["tecla", "KeyW", 1, 0]);
	await esperar(2_500);
	const solto = await m.posicao("Golem");
	await esperar(2_000);
	linha(await andou(p) > 2 && await andou(solto) < 0.3, `a janela sumiu com W apertado: andou ${(await andou(p)).toFixed(1)} blocos e parou sozinho`);
	const perto = Math.abs(200 - (await m.posicao("Golem")).x);
	linha(await ate(30, async () => golem.atividade !== "com você no controle" && Math.abs(200 - (await m.posicao("Golem")).x) < perto - 5, 300), `voltou sozinho ao que fazia: ${golem.atividade}`);
	linha(!(await pedir("usar")).ligado && await foto("depois") === antes, "o jogo voltou ao tamanho de antes");
} catch (e) {
	linha(false, `erro: ${(e as Error).stack}`);
} finally {
	golem.encerrar();
	await Promise.race([rodando, esperar(5_000)]);
	await m.fechar();
}
process.exit(falhas ? 1 : 0);
