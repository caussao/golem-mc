import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { conseguirSo } from "../src/passeios.ts";
import { MundoFalso } from "./mundo-falso.ts";

const JAR = join(import.meta.dirname, "../../../run/servidor/versions/26.4.1/server-26.4.1.jar");

/** O que ele vai buscar no mundo para conseguir o item, só com a bancada na mochila. */
async function vaiAtrasDe(item: string, prepara: (m: Memoria) => void): Promise<string> {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), memoria = new Memoria(":memory:"), ctx = { ...w.contexto(), memoria, jogo: await Jogo.doJar(JAR) };
	w.dar([["crafting_table", 1]]);
	prepara(memoria);
	const procurou: string[] = [];
	ctx.corpo.varrer = async (_, procurar = []) => { procurou.push(...procurar); return { dimensao: "overworld", raio: 6, pedacos: [], pontos: [], achados: [] }; };
	ctx.corpo.abrir = async (p) => { procurou.push(`baú ${p.x}`); throw new Error("chega"); };
	ctx.corpo.ir = async (p) => { procurou.push(`ir ${Math.round(p.x)}`); throw new Error("chega"); };
	await conseguirSo(ctx as never, item, 1, "isso", 1).catch(() => undefined);
	return procurou[0] ?? "";
}

test("por uma enxada ou um baú ele vai à árvore de que se lembra, e não atrás de bambu", { skip: !existsSync(JAR) && "sem o jar do Minecraft" }, async () => {
	for (const item of ["wooden_hoe", "chest"]) for (const lembra of [true, false]) {
		const foi = await vaiAtrasDe(item, (m) => { if (lembra) m.lembrar({ tipo: "recurso", chave: "oak_log", dimensao: "overworld", x: 60, y: 64, z: 0 }); });
		assert.match(foi, /_log$/, item);
	}
});
