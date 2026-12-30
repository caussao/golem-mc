/**
 * Quantos minutos cada Golem passou em cada tipo de serviço, pelo diário de uma vila, e o que ela rendeu.
 *
 *   node ferramentas/ritmo.ts run/teste/diarios/ensaio-210.log
 *   node ferramentas/ritmo.ts antes.log depois.log          lado a lado
 *   … --de 14:22 --ate 14:48     só esse pedaço
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";

const TIPOS: readonly (readonly [RegExp, string])[] = [
	[/^dormir/, "dormir"], [/^cuidar: /, "colher"], [/^mina$/, "erguer"], [/^iluminar/, "luz"], [/^vistoriar/, "vistoria"], [/^me equipar/, "equipar"], [/^me mudar/, "mudança"], [/^olhar o terreno/, "terreno"],
	[/^(?:esvaziar|tirar os baús|deixar nos baús|levar as coisas)/, "arrumar"], [/^juntar .*(?:comida|pães|pão)/, "comida"], [/^juntar .*cama/, "cama"], [/^juntar .*ferro/, "ferro"], [/^juntar /, "material"],
];
/** O que faz a vila crescer: assentar, trazer o que a obra gasta e colher. */
const CRESCE: ReadonlySet<string> = new Set(["erguer", "material", "colher"]);

interface Ritmo { nome: string; minutos: number; por: Map<string, number>; obras: number; blocos: number; colheitas: number; interrompidas: number; vazio: number }

function medir(arquivo: string, de = "", ate = ""): Ritmo {
	const linhas = readFileSync(arquivo, "utf8").split("\n");
	const por = new Map<string, number>(), fazendo = new Map<string, { tipo: string; desde: number }>(), certos = new Map<string, number>();
	let inicio: number | undefined, fim = 0, obras = 0, blocos = 0, colheitas = 0, interrompidas = 0, vazio = 0;
	const fechar = (golem: string, agora: number) => {
		const f = fazendo.get(golem);
		if (f) por.set(f.tipo, (por.get(f.tipo) ?? 0) + (agora - f.desde) / 60);
		fazendo.delete(golem);
	};
	for (const l of linhas) {
		const m = /^\s*([\d.]+)\s+\[(\w+)\] (\d\d:\d\d):\d\d\s+(.*)$/.exec(l);
		if (!m) continue;
		const agora = Number(m[1]), [, , quem, hora, texto] = m as unknown as [string, string, string, string, string];
		if ((de && hora < de) || (ate && hora > ate)) continue;
		fim = agora;
		if (quem !== "chefe") {
			const o = /^obra (\d+)\/(\d+): /.exec(texto);
			if (o) {
				const k = `${quem} ${o[2]}`, antes = certos.get(k) ?? Number(o[1]);
				blocos += Math.max(0, Number(o[1]) - antes);
				certos.set(k, Math.max(antes, Number(o[1])));
			}
			continue;
		}
		inicio ??= agora;
		const pega = /^(\w+) fica com: (.*)$/.exec(texto);
		if (pega) {
			fechar(pega[1]!, agora);
			fazendo.set(pega[1]!, { tipo: TIPOS.find(([r]) => r.test(pega[2]!))?.[1] ?? "erguer", desde: agora });
		} else if (/^pronto: .*por \w+\. \d+ de \d+/.test(texto) || / está de pé, por /.test(texto)) obras++;
		else if (/ (?:colheu e plantou de novo|cortou o que cresceu|alimentou|cuidou d)/.test(texto)) colheitas++;
		else if (/^de volta para a fila: cuidar/.test(texto)) interrompidas++;
	}
	for (const g of [...fazendo.keys()]) fechar(g, fim);
	const minutos = (fim - (inicio ?? fim)) / 60;
	vazio = Math.max(0, minutos * 4 - [...por.values()].reduce((s, n) => s + n, 0));
	return { nome: basename(arquivo, ".log"), minutos, por, obras, blocos, colheitas, interrompidas, vazio };
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { de: { type: "string", default: "" }, ate: { type: "string", default: "" } } });
const vilas = positionals.map((a) => medir(a, values.de, values.ate));
const linha = (nome: string, de: (r: Ritmo) => string) => console.log(nome.padEnd(24) + vilas.map((r) => de(r).padStart(22)).join(""));
const total = (r: Ritmo) => [...r.por.values()].reduce((s, n) => s + n, 0) || 1;
linha("", (r) => r.nome.slice(0, 21));
linha("minutos no diário", (r) => r.minutos.toFixed(0));
for (const t of new Set([...CRESCE, ...vilas.flatMap((r) => [...r.por].sort((a, b) => b[1] - a[1]).map(([k]) => k))])) linha(`  ${t}${CRESCE.has(t) ? " *" : ""}`, (r) => `${(r.por.get(t) ?? 0).toFixed(1)} min ${String(Math.round((100 * (r.por.get(t) ?? 0)) / total(r))).padStart(3)}%`);
linha("* faz a vila crescer", (r) => `${Math.round((100 * [...r.por].reduce((s, [k, n]) => s + (CRESCE.has(k) ? n : 0), 0)) / total(r))}%`);
linha("obras prontas", (r) => `${r.obras} (${((60 * r.obras) / (r.minutos || 1)).toFixed(1)}/h)`);
linha("blocos assentados", (r) => `${r.blocos} (${(r.blocos / (r.minutos || 1)).toFixed(0)}/min)`);
linha("colheitas", (r) => `${r.colheitas}, ${r.interrompidas} largadas`);
