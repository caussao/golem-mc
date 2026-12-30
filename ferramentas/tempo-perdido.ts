/**
 * Soma, por Golem e por causa, onde foi o tempo de um ensaio.
 *
 *   node ferramentas/tempo-perdido.ts run/teste/diarios/ensaio-200.log [outros…] [--ate 1500]
 *
 * O intervalo entre duas linhas do diário é da linha que o abre: é ela que diz o que ele começou a fazer. Quando um
 * percurso termina sem chegar, o tempo dele inteiro passa para "caminho que não chegou".
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { ate: { type: "string", default: "Infinity" }, maiores: { type: "string", default: "0" } } });

/** Na ordem: vale a primeira que servir. */
const CAUSAS: readonly (readonly [causa: string, abre: RegExp])[] = [
	["sem serviço", /^IA ligada|^Em equipe:|^Mundo:/],
	["luta, fuga e cura", /^perdi \d+ de vida|^recuando|^só \d+ de vida|^sem comida para me curar|^morri|^renasci|^recuperado/],
	["noite no abrigo", /^escureceu|^fechado em|^abrigo cavado|^parado há|^amanheceu/],
	["bloco recusado", /^não deu para (?:pôr|quebrar)/],
	["bancada: pôr, usar e levar", /: fabricar \d+ (?!\w*(?:planks|stick|crafting_table|torch)\b)/],
	["muda no alto da copa", /^a copa ficou alta/],
	["cortar árvore", /^árvore (?:alta )?em|^replantei|^colhi|^no caminho: \d+ \w+_sapling|^indo até \w+_log |: coletar \d+ \w+_log/],
	["esperar ou aproveitar o fogo", /^enquanto a fornalha|^deixei .* no fogo|^lembrete|: aproveitar enquanto/],
	["caminho que não chegou", /^da outra vez não cheguei/],
	["caçar", /^caçando|^lembro de \w+ em|: caçar |^comida:/],
	["procurar", /^procurando|^explorando|^lembro de/],
	["minerar", /^indo até \w+_ore|^indo até (?:stone|deepslate|sand|dirt)|^juntando|^no caminho: \w+_ore|^sem ferramenta|^fiz \d+ \w+_pickaxe|a picareta acabou|: coletar \d+ (?:cobblestone|coal|raw_\w+)/],
	["baús", /^deixei|: pegar |^pus um baú|^esvaziei|^recolhi/],
	["obra", /^obra /],
];
const NAO_CHEGOU = /andando em círculos|demorou demais para chegar|^(?:falhou: )?sem caminho|não há por onde chegar|já tentei \d+ caminhos/;
const PERCURSO = /^indo até|^da outra vez|^lembro de|^procurando|: coletar|: pegar/;
const normal = (s: string) => s.replace(/\(-?\d+ -?\d+ -?\d+\)/g, "P").replace(/\d+/g, "N");
/** O que mostra que algo andou. */
const RENDEU = /^(?:fiz|colhi|replantei|busquei|obra|deixei \d+ \w+ no (?:estoque|fogo)|juntando)/;

interface Golem { t: number; causa: string; linha: string; somas: Map<string, number>; vistas: { t: number; l: string }[]; piores: [duracao: number, quando: number, linha: string][] }
const total = new Map<string, number>();
for (const arquivo of positionals) {
	const quem = new Map<string, Golem>();
	for (const linha of readFileSync(arquivo, "utf8").split("\n")) {
		const m = /^ *([\d.]+) {2}\[(Golem\d*)\] (?:\d\d:\d\d:\d\d {2})?(.*)$/.exec(linha);
		if (!m || Number(m[1]) > Number(values.ate)) continue;
		const [t, nome, texto] = [Number(m[1]), m[2]!, m[3]!];
		const g: Golem = quem.get(nome) ?? { t, causa: "sem serviço", linha: texto, somas: new Map(), vistas: [], piores: [] };
		quem.set(nome, g);
		const d = t - g.t;
		const causa = NAO_CHEGOU.test(texto) && (PERCURSO.test(g.linha) || g.causa === "minerar") ? "caminho que não chegou" : g.causa;
		g.somas.set(causa, (g.somas.get(causa) ?? 0) + d);
		if (d >= 20) g.piores.push([d, g.t, `${causa}: ${g.linha}`]);
		// A mesma linha pela quarta vez em um minuto, sem nada que rendesse no meio: está dando voltas.
		if (RENDEU.test(texto)) g.vistas = [];
		const l = normal(texto);
		g.vistas = [...g.vistas.filter((v) => t - v.t < 60), { t, l }];
		const repete = g.vistas.filter((v) => v.l === l).length >= 4;
		g.causa = repete ? "a mesma coisa sem parar" : CAUSAS.find(([, r]) => r.test(texto))?.[0] ?? "outros";
		g.t = t;
		g.linha = texto;
	}
	console.log(`\n${arquivo}`);
	const nomes = [...quem.keys()].sort();
	const causas = [...new Set([...quem.values()].flatMap((g) => [...g.somas.keys()]))].map((c) => [c, nomes.map((n) => quem.get(n)!.somas.get(c) ?? 0)] as const).sort((a, b) => soma(b[1]) - soma(a[1]));
	console.log(`${"".padEnd(30)}${nomes.map((n) => n.padStart(8)).join("")}   total`);
	for (const [c, v] of causas) {
		console.log(`${c.padEnd(30)}${v.map((x) => x.toFixed(0).padStart(8)).join("")}${soma(v).toFixed(0).padStart(8)}`);
		total.set(c, (total.get(c) ?? 0) + soma(v));
	}
	for (const [d, t, l] of nomes.flatMap((n) => quem.get(n)!.piores.map((p) => [p[0], p[1], `${n} ${p[2]}`] as const)).sort((a, b) => b[0] - a[0]).slice(0, Number(values.maiores))) console.log(`  ${d.toFixed(0).padStart(4)} s em ${t.toFixed(0)}  ${l.slice(0, 140)}`);
}
if (positionals.length > 1) {
	const tudo = soma([...total.values()]);
	console.log("\nno total");
	for (const [c, s] of [...total].sort((a, b) => b[1] - a[1])) console.log(`${c.padEnd(30)}${s.toFixed(0).padStart(8)} s ${((100 * s) / tudo).toFixed(0).padStart(4)}%`);
}

function soma(v: readonly number[]): number {
	return v.reduce((a, b) => a + b, 0);
}
