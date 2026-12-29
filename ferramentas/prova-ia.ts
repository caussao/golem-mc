/**
 * A IA de verdade, sem abrir o jogo: 14 frases que o código não entende sozinho, uma revisão da vida própria e,
 * com `--desenho`, uma casa do Arquiteto. Mostra o que ela respondeu, quanto demorou e quanto custou.
 *
 *   npm run prova:ia                                  GASTA: usa o campo "ia" de data/golem.json, até US$ 0,50
 *   npm run prova:ia -- --config-ia run/ia.json       o mesmo campo, em um arquivo só dele
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA, type Ordem, type Situacao } from "@golem/cerebro";
import { gerar } from "@golem/construcao";
import { Jogo } from "@golem/planejador";
import { TESTE } from "./jogo-de-teste.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: { "config-ia": { type: "string" }, desenho: { type: "boolean", default: false }, teto: { type: "string", default: "0.5" } } });
const bruto = values["config-ia"] ? JSON.parse(await readFile(values["config-ia"], "utf8")) : JSON.parse(await readFile(join(RAIZ, "data", "golem.json"), "utf8")).ia;
if (bruto === undefined) throw new Error('data/golem.json não tem o campo "ia". Veja "Ligar a IA" em docs/INSTALACAO.md');
const teto = Number(values.teto);
const jogo = await Jogo.doJar(resolve(RAIZ, "run/servidor/versions/26.4.1/server-26.4.1.jar"));
const cerebro = new CerebroClaude({
	config: lerConfigIA({ ...bruto, ligada: true, tetos: { hora: teto, dia: teto, vidaPropriaDia: teto } }), jogo,
	arquivoDeGasto: join(TESTE, "diarios", "gasto-prova-ia.json"), registrar: (t) => console.log(`    ${t}`),
});

const situacao: Situacao = {
	modo: "ajudante", atividade: "parado", vida: 20, fome: 17, dimensao: "overworld", posicao: { x: 10, y: 68, z: -4 },
	inventario: { bread: 6, cobblestone: 40, oak_log: 9, stone_pickaxe: 1 }, fila: [{ id: 3, autor: "Ana", texto: "pegar 20 ferros" }],
	lugares: ["mina velha a 90 blocos (dado por Ana)", "base a 12 blocos", "porcos a 25 blocos"], preferencias: [],
};
const trabalho = (o: Ordem | undefined) => o?.tipo === "trabalho" ? o.tarefa : undefined;
/** Cada frase e o que a primeira ordem precisa ser. */
const FRASES: readonly (readonly [string, (o: Ordem | undefined, todas: Ordem[]) => boolean])[] = [
	["tô com fome, dá um jeito nisso", (o) => { const t = trabalho(o); return t?.tipo === "entregar" || (t?.tipo === "obter" && t.entregar); }],
	["meu machado quebrou, arranja outro pra mim", (o) => { const t = trabalho(o); return t?.tipo === "obter" && t.item.endsWith("_axe") && t.entregar; }],
	["olha, eu gosto bem mais de abeto do que de carvalho, não esquece disso", (o) => o?.tipo === "preferir"],
	["deixa pra lá aquilo que eu te pedi, mudei de ideia", (o) => o?.tipo === "cancela"],
	["esse cantinho aqui vai se chamar refúgio, anota aí", (o) => o?.tipo === "marcar" && /ref[uú]gio/i.test(o.nome)],
	["aqueles bichos ali dariam um belo churrasco", (o) => { const t = trabalho(o); return t?.tipo === "cacar" || (t?.tipo === "obter" && /beef|pork|mutton|chicken/.test(t.item)); }],
	["vai escurecer e eu não tenho onde deitar", (o) => { const t = trabalho(o); return (t?.tipo === "obter" && t.item.endsWith("_bed")) || t?.tipo === "construir"; }],
	["quero morar num lugar com cara de castelo, com dois andares", (o) => trabalho(o)?.tipo === "construir"],
	["dá um pulo na mina velha, traz 5 ferros e depois volta pra cá", (o, todas) => todas.length >= 2 && todas.some((x) => trabalho(x)?.tipo === "obter")],
	["o que você acha de creepers?", (o) => o?.tipo === "responder"],
	["não comi nada o dia todo", (o) => { const t = trabalho(o); return t?.tipo === "entregar" || (t?.tipo === "obter" && t.entregar); }],
	["minhas tochas acabaram bem no meio da caverna", (o) => { const t = trabalho(o); return t?.tipo === "obter" && t.item === "torch" && t.entregar; }],
	["e você, tá precisando comer?", (o) => o?.tipo === "responder"],
	["junta umas pedras aí pra você ir se virando", (o) => { const t = trabalho(o); return t?.tipo === "obter" && /stone/.test(t.item) && !t.entregar; }],
];

let certas = 0;
const falta = [...FRASES];
/** Quatro de cada vez: cada uma leva alguns segundos. */
await Promise.all(Array.from({ length: 4 }, async () => {
	for (let caso = falta.shift(); caso; caso = falta.shift()) {
		const [frase, serve] = caso;
		try {
			const ordens = await cerebro.entender({ de: "Ana", frase, situacao });
			const ok = serve(ordens[0], ordens);
			certas += Number(ok);
			console.log(`${ok ? "✔" : "✖"} "${frase}"\n  ${JSON.stringify(ordens)}`);
		} catch (e) {
			console.log(`✖ "${frase}"\n  ${(e as Error).message}`);
		}
	}
}));

console.log("\nRevisão da vida própria");
let reviu = false;
try {
	const a = await cerebro.rever({
		motivo: "periodica", situacao: { ...situacao, modo: "autonomo", fila: [] }, metas: { torch: 32 },
		necessidades: [{ nome: "ferro", nota: 40 }, { nome: "comida", nota: 35 }, { nome: "carvão", nota: 20 }],
		recentes: ["morreu para um esqueleto à noite", "fez uma picareta de pedra"], licoes: [],
	});
	reviu = true;
	console.log(`✔ ${JSON.stringify(a)}`);
} catch (e) {
	console.log(`✖ ${(e as Error).message}`);
}

let desenhou = true;
if (values.desenho) {
	console.log("\nCasa do Arquiteto");
	try {
		const planta = await cerebro.projetar({ de: "Ana", frase: "faz uma casa na árvore redonda com varanda", pedido: {}, madeiraDaRegiao: "oak", preferencias: [] });
		console.log(`✔ ${planta.nome}, ${gerar(planta).blocos.length} blocos`);
	} catch (e) {
		desenhou = false;
		console.log(`✖ ${(e as Error).message}`);
	}
}
console.log(`\n${certas} de ${FRASES.length} frases entendidas. Gasto somado das provas: US$ ${cerebro.gasto().total.toFixed(4)}`);
process.exitCode = certas >= FRASES.length * 0.8 && reviu && desenhou ? 0 : 1;
