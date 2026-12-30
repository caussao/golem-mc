/**
 * Desenha as construções malucas em imagem, sem abrir o jogo.
 *
 *   node ferramentas/malucas.ts [--so dragao,navio] [--vista noroeste] [--saida run/teste/malucas]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { desenhar, MALUCAS, maluca, materiais, paraPng, type Vista } from "@golem/construcao";

const { values } = parseArgs({ options: { so: { type: "string" }, vista: { type: "string", default: "noroeste" }, saida: { type: "string", default: "run/teste/malucas" } } });
await mkdir(values.saida, { recursive: true });
for (const nome of MALUCAS) {
	if (values.so && !values.so.split(",").includes(nome)) continue;
	const p = maluca(nome);
	await writeFile(join(values.saida, `${nome}-${values.vista}.png`), paraPng(desenhar(p, values.vista as Vista)));
	console.log(`${p.nome}: ${p.tamanho.x} x ${p.tamanho.z}, ${p.tamanho.y} de altura, ${p.blocos.length} blocos de ${materiais(p.blocos).size} tipos${p.soltos ? `, ${p.soltos} soltos jogados fora` : ""}`);
}
