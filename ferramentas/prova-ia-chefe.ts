/**
 * A IA de verdade lendo o que se pede ao chefe da equipe, sem abrir o jogo. GASTA: até US$ 0,70.
 *
 *   node ferramentas/prova-ia-chefe.ts --config-ia run/ia.json      um arquivo com o campo "ia" de data/golem.json
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA, type OrdemAoChefe, type PedidoAoChefe } from "@golem/cerebro";
import { Jogo } from "@golem/planejador";
import { TESTE } from "./jogo-de-teste.ts";
import { RAIZ } from "./servidor.ts";

const { values } = parseArgs({ options: { "config-ia": { type: "string" }, teto: { type: "string", default: "0.7" } } });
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
await Promise.all(Array.from({ length: 4 }, async (_, i) => {
	for (let n = i; n < FRASES.length; n += 4) {
		const [frase, situacao, serve] = FRASES[n]!;
		const comeco = performance.now();
		const ordens = await cerebro.mandar({ ...situacao, frase }).catch((e: unknown) => [{ tipo: "responder", texto: `FALHOU: ${(e as Error).message}` } as const]);
		const ok = serve(ordens);
		if (ok) certas++;
		console.log(`${ok ? "ok  " : "NÃO "} ${((performance.now() - comeco) / 1000).toFixed(1)} s  ${frase.slice(0, 90)}\n       ${JSON.stringify(ordens)}`);
	}
}));
console.log(`\n${certas} de ${FRASES.length} frases entendidas. Gasto somado: US$ ${cerebro.gasto().total.toFixed(4)}`);
process.exitCode = certas === FRASES.length ? 0 : 1;
