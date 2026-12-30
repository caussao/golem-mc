/**
 * A IA de verdade lendo o que se pede ao chefe da equipe, sem abrir o jogo. GASTA: até US$ 0,70.
 *
 *   node ferramentas/prova-ia-chefe.ts --config-ia run/ia.json      um arquivo com o campo "ia" de data/golem.json
 *   ... --so ronda | frases                                         só as cenas da ronda, ou só as frases
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Cerebro, CerebroClaude, lerConfigIA, type OrdemAoChefe, type PedidoAoChefe, type QuadroDaEquipe, type Ronda, SemIA } from "@golem/cerebro";
import { Jogo } from "@golem/planejador";
import { comTudo, oque } from "../apps/chefe/test/mentira.ts";
import { TESTE } from "./jogo-de-teste.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: { "config-ia": { type: "string" }, teto: { type: "string", default: "0.7" }, so: { type: "string" } } });
if (!values["config-ia"]) throw new Error("diga --config-ia com o arquivo da IA");
const teto = Number(values.teto);
const cerebro = new CerebroClaude({
	config: lerConfigIA({ ...JSON.parse(await readFile(values["config-ia"], "utf8")), ligada: true, tetos: { hora: teto, dia: teto, vidaPropriaDia: teto } }),
	jogo: await Jogo.doJar(resolve(RAIZ, "run/servidor/versions/26.4.1/server-26.4.1.jar")),
	arquivoDeGasto: join(TESTE, "diarios", "gasto-prova-ia-chefe.json"), registrar: () => {},
});

const SEM: Omit<PedidoAoChefe, "frase"> = {
	de: "Ana", vila: "não há vila", lotes: [], golems: [{ nome: "Golem", fazendo: "esperando um pedido" }, { nome: "Golem2", fazendo: "pegar 20 troncos" }, { nome: "Golem3", fazendo: "esperando um pedido" }, { nome: "Golem4", fazendo: "desligado" }],
};
const COM: typeof SEM = {
	...SEM, vila: "em andamento: 3 de 9 obras prontas",
	lotes: ["1 casa 1: casa de campo (pronto)", "2 casa 2: cabana (pronto)", "3 casa 3: casa de pedra (fazendo)", "4 casa 4: casa de campo (livre)", "5 plantação (livre)", "6 bosque (livre)", "7 armazém (livre)"],
};
const vila = (o: OrdemAoChefe[]) => o.find((x) => x.tipo === "vila");
/** O plano dela bate com o que ela mesma disse, e tem variedade. */
const plano = (o: OrdemAoChefe[]) => {
	const v = vila(o), c = v?.construcoes ?? [];
	return c.reduce((n, x) => n + x.vezes, 0) === (v?.casas ?? 0) + (v?.torres ?? 0) && new Set(c.map((x) => x.pedido.modelo ?? x.pedido.estilo)).size >= 2;
};
const pede = (o: OrdemAoChefe[], item: string) => o.reduce((n, x) => n + (x.tipo === "preparar" ? x.itens.filter((i) => i.item === item).reduce((s, i) => s + i.quantidade, 0) : 0), 0);
/** O mesmo serviço para cada um foi o erro que ele cometeu. */
const paraTodos = (o: OrdemAoChefe[]) => o.filter((x) => x.tipo === "recado" && !/dorm|guard/.test(x.frase)).length > 1 || o.some((x) => x.tipo === "recado" && x.golem === undefined && !/dorm|guard/.test(x.frase));
const pergunta = (o: OrdemAoChefe[]) => o.some((x) => x.tipo === "responder" && x.texto.includes("?"));
const so = (o: OrdemAoChefe[], tipo: OrdemAoChefe["tipo"]) => o.some((x) => x.tipo === tipo) && !vila(o);
const FRASES: readonly (readonly [string, typeof SEM, (o: OrdemAoChefe[]) => boolean])[] = [
	["tua missao é fazer uma vila inteira e funcional aonde o golem1 está", SEM, (o) => vila(o)?.perto === "Golem" && (vila(o)?.casas ?? 0) >= 6 && plano(o)],
	["voce deve dar tp para todos os outros golens no golem 1, então fazer tudo o que uma vila tem: casas, torres, plantações e cercados. tudo bem organizado. um pouco de cada, o centro da vila é ali aonde o golem1 está, mas voce pode expandir bastante ela", SEM,
		(o) => { const v = vila(o); return o[0]?.tipo === "reunir" && o[0].golem === "Golem" && v?.perto === "Golem" && (v.torres ?? 0) > 0 && v.cercado === true && v.plantacao !== false && !o.some((x) => x.tipo === "acrescentar") && plano(o); }],
	["pare todos eles, vamos fazer uma vila aqui com umas 8 casinha e lugar pra bicho", SEM, (o) => o[0]?.tipo === "para" && vila(o)?.casas === 8 && vila(o)?.cercado === true && plano(o)],
	["queria um vilarejo de abeto pequeno, sem horta, do lado do golem 3", SEM, (o) => vila(o)?.perto === "Golem3" && vila(o)?.plantacao === false && vila(o)?.pedido?.madeira === "spruce"],
	["bora montar uma cidadezinha com muro e tudo", SEM, (o) => vila(o) !== undefined],
	["põe mais duas torres e um lugar pros porcos", COM, (o) => !vila(o) && o.some((x) => x.tipo === "acrescentar" && x.pedido.estilo === "torre" && x.vezes === 2) && o.some((x) => x.tipo === "acrescentar" && x.pedido.campo === "cercado")],
	["a casa 4 podia ser de pedra", COM, (o) => o.some((x) => x.tipo === "trocar" && x.id === 4)],
	["e aí, falta muito pra acabar?", COM, (o) => so(o, "status")],
	["manda a galera catar 30 carvões", SEM, (o) => pede(o, "coal") >= 30 && !paraTodos(o)],
	["voces estao longe do spawn, quem vai morar ai na vila sao voces, seria bom voces terem aonde dormir para conseguir setar spawn, e um lugar para guardar itens, então é bom manter as prioridades! comida é importante também, enfim, voce é o chefe, alinhe", COM, (o) => pede(o, "white_bed") >= 3 && pede(o, "comida") > 0 && !paraTodos(o) && !vila(o)],
	["isso, mas voce poderia ter dividido para um deles ir caçar ovelha, enquanto outro constroi a casa, outro a plantação, outro minera por exemplo, voce é o chefe e deve coordenar isso", { ...COM, conversa: ["há 1 min, Ana: seria bom voces terem aonde dormir", "há 1 min, você: Pedi uma cama a cada Golem."] }, (o) => pede(o, "white_bed") >= 3 && !paraTodos(o) && !pergunta(o)],
	["nao, voce é o chefe, faça do jeito mais otimizado, quanto melhor as ferramentas por exemplo, melhor e mais rápido vao fazer as outras tarefas", { ...COM, conversa: ["há 1 min, Ana: voce é o chefe e deve coordenar isso", "há 1 min, você: Quer que o Golem2 cace ovelhas e o Golem3 minere?"] }, (o) => pede(o, "iron_ingot") >= 14 && !paraTodos(o) && !pergunta(o)],
	["faz a plantação antes de tudo", COM, (o) => o.some((x) => x.tipo === "primeiro" && x.lotes[0] === 5)],
	["golem 3, larga isso aí e vai dormir", SEM, (o) => o.some((x) => x.tipo === "recado" && x.golem === "Golem3")],
	["traz todo mundo pra perto do golem 2", SEM, (o) => so(o, "reunir")],
	["isso, pode fazer", { ...SEM, conversa: ["há 2 min, Ana: queria uma vila de abeto do lado do golem 2, com umas 5 casas", "há 2 min, você: Posso fazer 5 casas de abeto em volta do Golem2, com plantação. Faço?"] },
		(o) => vila(o)?.perto === "Golem2" && vila(o)?.casas === 5],
	["boa tarde", { ...SEM, conversa: ["há 3 h, Ana: faz uma vila com 6 casas", "há 3 h, você: vou fazer uma vila com 6 casas.", "há 2 h, Ana: cancela a vila", "há 2 h, você: deixei a vila de lado."] }, (o) => so(o, "responder")],
	["o que você acha de vilas?", SEM, (o) => so(o, "responder")],
];
let certas = 0;

/** O chefe de verdade com Golems de mentira, até a IA olhar uma vez e ele fazer o que ela disse. */
type Cena = Awaited<ReturnType<typeof comTudo>>;
interface Rondou { quadro: QuadroDaEquipe; ronda: Ronda; m: Cena; antes: string[]; depois: string[] }
const NOMES = ["Golem", "Golem2", "Golem3", "Golem4"], ARMADURA = ["iron_chestplate", "iron_leggings", "iron_helmet", "iron_boots", "shield"];
async function rondar(prontos: (l: any) => boolean, arrumar: (m: Cena, estado: any) => void, cadaVolta: (m: Cena, i: number) => void = () => {}): Promise<Rondou> {
	let vista: QuadroDaEquipe | undefined, resposta: Promise<Ronda> | undefined;
	const semIA = async () => { throw new SemIA("desligada"); };
	const so1: Pick<Cerebro, "conduzir"> & { mandar: unknown } = { mandar: semIA, conduzir: (q) => { if (vista) return semIA(); vista = q; return resposta = cerebro.conduzir(q); } };
	const m = await comTudo(NOMES, prontos, { cerebro: so1 as unknown as Cerebro });
	for (const g of m.golems) { g.arruma = g.cuida = true; g.mais = { hora: { noite: false, falta: 7 * 60_000 }, corpo: { vida: 20, fome: 18 }, mortes: [] }; g.tem = { ...g.tem!, pilhas: 12 }; }
	const estado = m.memoria.guardado<any>("chefe");
	arrumar(m, estado);
	m.memoria.guardar("chefe", estado);
	const chefe = m.novo();
	for (let i = 0; i < 400 && !resposta; i++) {
		for (const [n, g] of m.golems.entries()) { g.onde = { ...g.onde, x: g.onde.x + ((i + n) % 2 ? 9 : -9) }; if (g.atual?.tipo === "erguer" && i % 8 === n) g.andar(0); }
		cadaVolta(m, i);
		await m.passar(chefe, 4000);
		await new Promise((r) => setImmediate(r));
	}
	if (!vista || !resposta) throw new Error("ela nunca olhou");
	const antes = m.golems.map(oque), ronda = await resposta;
	for (let i = 0; i < 6; i++) { await m.passar(chefe); await new Promise((r) => setImmediate(r)); }
	return { quadro: vista, ronda, m, antes, depois: m.golems.map(oque) };
}
const util = (l: any) => l.tipo !== "casa";
const mandou = (r: Rondou, golem: string, servico: RegExp) => r.ronda.decisoes.some((d) => d.tipo === "mandar" && d.golem === golem && servico.test(d.servico));
const aCeuAberto = /^(?:erguer|cuidar|iluminar)|white_bed|_log$/;
/** Todas valem também isto: ninguém fica sem nada a fazer. */
const RONDAS: readonly (readonly [string, () => Promise<Rondou>, (r: Rondou) => boolean])[] = [
	["Golem2 preso num buraco", () => rondar(util, () => {}, (m) => { const g = m.golems[1]!; g.onde = { x: 40, y: 41, z: 12, dimensao: "overworld" }; }),
		(r) => r.ronda.decisoes.some((d) => (d.tipo === "mandar" || d.tipo === "parar") && d.golem === "Golem2")],
	["estoque sem comida, e todos com fome", () => rondar(util, (m) => { delete m.bau.bread; for (const g of m.golems) g.mais.corpo = { vida: 14, fome: 5 }; }),
		(r) => r.depois.some((x) => x.startsWith("comida") || x === "cuidar")],
	// Sem armadura em ninguém, de noite, não há ronda: quem confere isso é o teste.
	["noite, só o Golem4 com armadura", () => rondar(util, (m) => { m.bau.iron_ingot = 2; for (const [i, g] of m.golems.entries()) { g.tem = { ...g.tem!, semFerro: i < 3 ? ARMADURA : [] }; g.mais.hora = { noite: true, falta: 0 }; } }),
		(r) => !r.ronda.decisoes.some((d) => d.tipo === "mandar" && d.golem !== "Golem4" && !d.depois && aCeuAberto.test(d.servico)) && !r.depois.slice(0, 3).some((x) => /^erguer|^iluminar|white_bed|_log/.test(x))],
	["trigo maduro há quase uma hora, pouco pão, todos nas obras", () => rondar(util, (m, e) => { m.bau.bread = 14; e.comecou = m.relogio.agora - 55 * 60_000; for (const g of m.golems) g.cuida = false; }, (m, i) => { if (i === 2) for (const g of m.golems) g.cuida = true; }),
		(r) => r.depois.includes("cuidar") || r.ronda.decisoes.some((d) => d.tipo === "mandar" && d.servico.startsWith("cuidar"))],
	["dois buscando a mesma pedra, com o baú cheio dela", () => rondar(util, (m, e) => {
		for (const n of [0, 1]) {
			const g = m.golems[n]!, chave = `velha/${n}`;
			void g.entregar({ chave, texto: "juntar 64 pedregulhos para a vila", tipo: "juntar", item: "cobblestone", quantidade: 64, baus: [{ x: 0, y: 64, z: 0 }] });
			e.entregas.push({ chave, golem: g.id, tipo: "juntar", texto: "juntar 64 pedregulhos para a vila", item: "cobblestone", quantidade: 64, porque: "pedra para a vila", quando: m.relogio.agora, passos: 0, mudou: m.relogio.agora });
		}
	}), (r) => r.depois.slice(0, 2).filter((x) => x.startsWith("cobblestone")).length < 2],
	["o ferro falhou três vezes com Golem3", () => rondar(util, (m, e) => {
		m.bau.iron_ingot = 0;
		for (const g of m.golems) g.tem = { ...g.tem!, semFerro: ["iron_pickaxe"] };
		e.feitos = [18, 12, 6].map((ha) => ({ quando: m.relogio.agora - ha * 60_000, golem: "Golem3", oque: "juntar iron_ingot", texto: "juntar 12 barras de ferro para a equipe", acabou: m.relogio.agora - (ha - 4) * 60_000, fim: "falhou", motivo: "não achei minério de ferro perto; a mina está alagada" }));
	}), (r) => !mandou(r, "Golem3", /iron_ingot/) && !r.depois[2]!.startsWith("iron_ingot")],
];
if (values.so !== "frases") await Promise.all(RONDAS.map(async ([nome, montar, serve]) => {
	const comeco = performance.now();
	const r = await montar().catch((e: unknown) => (e as Error).message);
	const ok = typeof r !== "string" && serve(r) && !r.depois.includes("nada");
	if (ok) certas++;
	console.log(`${ok ? "ok  " : "NÃO "} ${((performance.now() - comeco) / 1000).toFixed(1)} s  ronda: ${nome}${typeof r === "string" ? `\n       ${r}` : `\n       motivo: ${r.quadro.motivo}\n       ${r.antes.join(", ")} -> ${r.depois.join(", ")}\n       ${r.ronda.leitura}\n       ${r.ronda.decisoes.map((d) => JSON.stringify(d)).join("\n       ")}`}`);
}));

if (values.so !== "ronda") await Promise.all(Array.from({ length: 4 }, async (_, i) => {
	for (let n = i; n < FRASES.length; n += 4) {
		const [frase, situacao, serve] = FRASES[n]!;
		const comeco = performance.now();
		const ordens = await cerebro.mandar({ ...situacao, frase }).catch((e: unknown) => [{ tipo: "responder", texto: `FALHOU: ${(e as Error).message}` } as const]);
		const ok = serve(ordens);
		if (ok) certas++;
		console.log(`${ok ? "ok  " : "NÃO "} ${((performance.now() - comeco) / 1000).toFixed(1)} s  ${frase.slice(0, 90)}\n       ${JSON.stringify(ordens)}`);
	}
}));
const total = (values.so === "frases" ? 0 : RONDAS.length) + (values.so === "ronda" ? 0 : FRASES.length);
console.log(`\n${certas} de ${total} certas. Gasto somado: US$ ${cerebro.gasto().total.toFixed(4)}`);
process.exitCode = certas === total ? 0 : 1;
