/**
 * Junta os relatórios de todas as vezes em que a IA tirou um Golem de um aperto, por causa, da mais comum para a mais
 * rara: é a lista do que falta no código. `node ferramentas/socorros.ts [pasta...] [--desde 2026-12-30] [--tudo]`
 */
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { lerRelatorios, type Relatorio } from "../apps/golem/src/socorro.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { desde: { type: "string" }, tudo: { type: "boolean", default: false } } });
const RAIZ = join(import.meta.dirname, "..");
const FUNDO = 6;

function* arquivos(pasta: string, fundo = 0): Generator<string> {
	for (const e of readdirSync(pasta, { withFileTypes: true })) {
		const c = join(pasta, e.name);
		if (e.isFile() && e.name === "socorros.jsonl") yield c;
		// Os retratos do projeto são cópias, e os mundos têm milhares de arquivos.
		else if (e.isDirectory() && fundo < FUNDO && !/^(?:node_modules|ensaio|region|mods|versions|libraries|assets|copias)$/.test(e.name)) yield* arquivos(c, fundo + 1);
	}
}

const pastas = positionals.length > 0 ? positionals.map((p) => resolve(p)) : [join(RAIZ, "data"), join(RAIZ, "run", "teste"), join(RAIZ, "run", "amigo")];
const todos: (Relatorio & { arquivo: string })[] = [];
for (const p of pastas) if (statSync(p, { throwIfNoEntry: false })) for (const a of arquivos(p)) todos.push(...lerRelatorios(a).map((r) => ({ ...r, arquivo: a })));
const vale = todos.filter((r) => !values.desde || r.quando >= values.desde);
const causas = Map.groupBy(vale, (r) => r.causa);
console.log(`${vale.length} socorros, ${causas.size} causas\n`);
for (const [causa, rs] of [...causas].sort((a, b) => b[1].length - a[1].length)) {
	const fim = Map.groupBy(rs, (r) => r.desfecho);
	console.log(`## ${rs.length}× ${causa}\n${[...fim].map(([d, x]) => `${x.length} ${d}`).join(", ")}; em média ${Math.round(rs.reduce((n, r) => n + r.segundos, 0) / rs.length)} s`);
	for (const r of values.tudo ? rs : rs.slice(-3)) {
		console.log(`- ${r.quando.slice(0, 16)} ${r.golem} em (${r.onde.x} ${r.onde.y} ${r.onde.z}), ${r.servico.slice(0, 80)}: ${r.desfecho}`);
		for (const x of r.rodadas) console.log(`  · ${x.ideia}\n    ${x.gestos.map((g) => `${g.gesto.tipo}${"x" in g.gesto ? ` ${g.gesto.x},${"y" in g.gesto ? `${g.gesto.y},` : ""}${g.gesto.z}` : ""} → ${g.deu}`).join("; ")}`);
		if (r.codigo) console.log(`  **falta no código:** ${r.codigo}`);
	}
	console.log();
}
