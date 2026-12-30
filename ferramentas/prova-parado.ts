/**
 * Prova do Golem que não fica parado, no jogo e com a IA de verdade: o Gerente inteiro, à noite, sem armadura.
 *
 *   node ferramentas/prova-parado.ts --ia run/ia-plano.json [--vaga 295] [--so lotes,casa,trava]
 *
 * `lotes`: no meio dos lotes da vila e com um barranco de um lado, o caso da vila 205. `casa`: uma casa fechada a dez blocos, com dois blocos
 * por pôr. `trava`: de dia, um serviço que nunca avança; da primeira vez volta ao chefe, da segunda a IA é chamada.
 */
import { rmSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CerebroClaude, lerConfigIA } from "@golem/cerebro";
import type { Pos } from "@golem/corpo";
import { acabarPorDentro, contar, distancia, Elos } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { lerRelatorios } from "../apps/golem/src/socorro.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "295" }, ia: { type: "string" }, so: { type: "string", default: "lotes,casa,trava" } } });
if (!values.ia) throw new Error("falta --ia com a configuração da IA");
const NOITE_S = 150, ana = { nome: "Ana", uuid: uuidOffline("Ana") };
const pasta = join(TESTE, `parado${values.vaga}`);
rmSync(pasta, { recursive: true, force: true });
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const config = lerConfigIA(JSON.parse(await readFile(resolve(values.ia), "utf8")));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: "401", jogadores: [], donos: [], diario: `parado-${values.vaga}` });
const linha = (t: string) => { console.log(`${new Date().toLocaleTimeString()} ${t}`); m.anotar(t); };
let falhas = 0;
const conferir = (ok: boolean, t: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${t}`); };
const Y = 120, F = 28;

/** O maior tempo no mesmo lugar e com a mesma mochila. */
async function vigiar(segundos: number, acabou: () => boolean = () => false): Promise<number> {
	let onde: Pos = { x: 0, y: -999, z: 0 }, itens = "", desde = Date.now(), maior = 0;
	for (const fim = Date.now() + segundos * 1000; Date.now() < fim && !acabou(); await esperar(1_000)) {
		const e = await m.corpo.estado(), i = JSON.stringify((await m.corpo.inventario()).map((x) => [x.item, x.quantidade]));
		if (distancia(e, onde) > 0.8 || i !== itens) { onde = { x: e.x, y: e.y, z: e.z }; itens = i; desde = Date.now(); }
		maior = Math.max(maior, Date.now() - desde);
	}
	return Math.round(maior / 1000);
}

try {
	await esperar(3_000);
	let n = 0;
	for (const cena of values.so.split(",")) {
		const X = 200 * ++n, dia = cena === "trava", diario: string[] = [], socorros = join(pasta, `${cena}.jsonl`);
		m.comando("gamerule spawn_mobs false", "gamerule advance_time true", "kill @e[type=!player]", "difficulty normal", "weather clear", "clear Golem", dia ? "time set 1000" : "time set 11000", `forceload add ${X - F} ${-F} ${X + F} ${F}`);
		await esperar(3_000);
		for (let y = Y - 40; y < Y; y++) m.comando(`fill ${X - F} ${y} ${-F} ${X + F} ${y} ${F} ${y < Y - 4 ? "stone" : "dirt"}`);
		for (let y = Y; y < Y + 8; y++) m.comando(`fill ${X - F} ${y} ${-F} ${X + F} ${y} ${F} air`);
		if (cena === "lotes") for (let y = Y - 25; y < Y; y++) m.comando(`fill ${X + 3} ${y} ${-F} ${X + F} ${y} ${F} air`);
		const C = { min: { x: X + 10, y: Y - 1, z: -3 }, max: { x: X + 16, y: Y + 4, z: 3 } };
		if (cena === "casa") m.comando(`fill ${C.min.x} ${C.min.y} ${C.min.z} ${C.max.x} ${C.max.y} ${C.max.z} cobblestone hollow`, `setblock ${C.min.x} ${Y} 0 oak_door[facing=east,half=lower]`, `setblock ${C.min.x} ${Y + 1} 0 oak_door[facing=east,half=upper]`, `setblock ${X + 13} ${Y + 3} 0 lantern[hanging=true]`);
		m.comando(`tp Golem ${X + 0.5} ${Y} 0.5`, "effect give Golem saturation 5 10", "effect give Golem instant_health 1 5", "give Golem stone_pickaxe", "give Golem cooked_beef 8", "give Golem cobblestone 24", ...(cena === "casa" ? ["give Golem oak_planks 2"] : []));
		await esperar(3_000);
		const memoria = new Memoria(":memory:");
		if (cena === "casa") memoria.guardar("protegidas", [{ dimensao: "overworld", ...C }]);
		const g = new Gerente({
			corpo: m.corpo, memoria, jogo, donos: [ana], modo: "ajudante", nome: "Golem", elos: new Elos(new Quadro(join(pasta, `${cena}.db`), "Golem")), socorros,
			cerebro: new CerebroClaude({ config, jogo, arquivoDeGasto: join(pasta, "gasto.json"), registrar: (t) => m.anotar(t) }),
			registrar: (t) => { diario.push(t); m.anotar(`[Golem] ${t}`); console.log(`      ${t}`); },
			...(dia ? { obras: { avancarObra: async (ctx) => { for (;;) await ctx.respirar(200); } } } : {}),
		});
		const lote = (x0: number, z0: number, x1: number, z1: number) => ({ dimensao: "overworld", min: { x: X + x0, y: -64, z: z0 }, max: { x: X + x1, y: 319, z: z1 } });
		const terras = cena === "lotes" ? [lote(2, -9, 12, 9), lote(-20, -9, -2, 9), lote(-20, 2, 12, 20), lote(-20, -20, 12, -2)] : [];
		const faltam = [{ x: X + 12, y: Y, z: 2 }, { x: X + 14, y: Y, z: 2 }];
		if (cena === "casa") acabarPorDentro(g.ctx, () => faltam.map((p) => ({ ...p, item: "oak_planks", estado: "oak_planks" })));
		const mandar = (chave: string) => g.equipe.receber({
			chave, texto: "casa longe", tipo: "erguer", vila: { obras: cena === "casa" ? [{ dimensao: "overworld", ...C }] : [], terras },
			obra: { chave: `v1/${chave}`, nome: "casa longe", dimensao: "overworld", origem: { x: X - 20, y: Y, z: 24 }, alicerce: [], chao: { x: X - 20, z: 24, largura: 3, alturas: Array<number>(9).fill(Y) }, limpo: true,
				projeto: { nome: "casinha", estilo: "vila", tamanho: { x: 3, y: 1, z: 3 }, blocos: [{ x: 1, y: 0, z: 1, estado: "cobblestone" }], vazios: [], entrada: { x: 0, y: 0, z: 0, rumo: "south" } } },
		});
		const como = async (chave: string) => (await g.equipe.retrato()).entregas.find((x) => x.chave === chave);
		linha(`— ${cena}`);
		if (!dia) m.comando("time set 13500");
		await esperar(1_500);
		const rodando = g.rodar().catch((x: unknown) => linha(`✖ parou: ${(x as Error).message}`));
		mandar("a");
		if (dia) {
			const t = Date.now();
			await ate(100, async () => (await como("a"))?.estado === "falhou", 500);
			const a = await como("a");
			conferir(a?.estado === "falhou", `trava: devolveu em ${Math.round((Date.now() - t) / 1000)} s: ${a?.motivo}`);
			conferir(lerRelatorios(socorros).length === 0, "trava: da primeira vez não chamou a IA");
			mandar("b");
			const t2 = Date.now();
			await ate(300, () => lerRelatorios(socorros).length > 0, 500);
			const [r] = lerRelatorios(socorros);
			conferir((r?.rodadas.length ?? 0) > 0, `trava: a IA foi chamada e respondeu em ${Math.round((Date.now() - t2) / 1000)} s: ${JSON.stringify(r)?.slice(0, 700)}`);
		} else {
			const parado = await vigiar(NOITE_S), tem = Object.fromEntries(contar(await m.corpo.inventario()));
			conferir(parado <= 30, `${cena}: em ${NOITE_S} s de noite, no máximo ${parado} s parado; mochila ${JSON.stringify(tem)}`);
			conferir(diario.some((l) => /mais \d+ (?:cobblestone|dirt)/.test(l)), `${cena}: conta o que cava`);
			if (cena === "casa") {
				const ids = (await m.corpo.blocos(faltam)).map((b) => b.id);
				conferir(ids.every((i) => i === "oak_planks"), `casa: nos dois lugares há ${ids.join(" e ")}`);
			}
		}
		g.encerrar();
		m.comando("time set 1000");
		await Promise.race([rodando, esperar(20_000)]);
	}
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
linha(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
