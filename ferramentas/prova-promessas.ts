/**
 * Prova no jogo, sem IA, dos baús da equipe: o que um vai buscar o outro não conta; o baú que esvaziou no caminho não derruba a
 * tarefa; as coisas iguais se juntam; duas toras longe não pagam a viagem; com a noite chegando, só o que está à mão.
 *
 *   node ferramentas/prova-promessas.ts --vaga 312
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Pos } from "@golem/corpo";
import { arrumarBaus, chave, ContextoVivo, distancia, Elos, executarPasso, itensDoBau, itensLivres, meusBaus, prometidos, Reflexos, tenho, type TipoDeBau } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "312" } } });
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: "321", diario: `baus-${values.vaga}`, jogadores: [], donos: [] });
let falhas = 0;
const dizer = (ok: boolean, linha: string) => { if (!ok) falhas++; m.anotar(`${ok ? "passou" : "FALHOU"} ${linha}`); console.log(`${ok ? "✔" : "✖"} ${new Date().toLocaleTimeString()} ${linha}`); };

const Y = 150;
type Itens = Record<string, number>;
const pilhas = (itens: Itens) => Object.entries(itens).flatMap(([i, n]) => Array.from({ length: Math.ceil(n / 64) }, (_, k) => [i, Math.min(64, n - 64 * k)] as const));

try {
	const { corpo } = m;
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	m.comando("time set day", "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "kill @e[type=!player]");
	const pasta = mkdtempSync(join(tmpdir(), "baus-"));
	let n = 0;
	/** Um corredor de pedra com teto na ponta de cá, os baús pedidos, e o Golem na ponta de lá. */
	const cena = async (eu: number, baus: { x: number; z?: number; tipo: TipoDeBau; itens: Itens }[]) => {
		const Z = 40 * n++, la = (x: number, z = 0): Pos => ({ x, y: Y, z: Z + z });
		m.comando("clear Golem", "effect give Golem saturation 5 20", `tp Golem ${eu} ${Y + 20} ${Z}`, "effect give Golem slow_falling 8");
		await esperar(3_000);
		m.comando(`fill -10 ${Y - 1} ${Z - 6} 110 ${Y - 1} ${Z + 6} stone`, `fill -10 ${Y + 4} ${Z - 6} 110 ${Y + 4} ${Z + 6} stone`);
		const memoria = new Memoria(":memory:"), diario: string[] = [], quadro = new Quadro(join(pasta, `q${n}.db`), "Golem"), colega = new Quadro(join(pasta, `q${n}.db`), "Beto");
		for (const b of baus) {
			const p = la(b.x, b.z ?? 3);
			m.comando(`setblock ${p.x} ${p.y} ${p.z} chest[facing=north]`);
			pilhas(b.itens).forEach(([i, q], k) => m.comando(`item replace block ${p.x} ${p.y} ${p.z} container.${k} with ${i} ${q}`));
			memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...p, dados: { itens: b.itens, livres: 27 - pilhas(b.itens).length, emOrdem: true, relento: false, tipo: b.tipo } });
		}
		const lugares = baus.map((b) => la(b.x, b.z ?? 3));
		memoria.guardar("meus", lugares.map(chave));
		m.comando("effect clear Golem", `tp Golem ${eu + 0.5} ${Y} ${Z + 0.5}`);
		await esperar(2_500);
		const ctx = new ContextoVivo({ corpo, memoria, jogo, registrar: (t) => { diario.push(t); m.anotar(t); console.log(`      ${t}`); }, equipe: new Elos(quadro) });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		const conteudo = () => meusBaus(ctx, "overworld").map((b) => Object.fromEntries(itensDoBau(b)));
		const fim = () => { memoria.fechar(); quadro.fechar(); colega.fechar(); };
		return { ctx, memoria, diario, lugares, conteudo, fim, doColega: { equipe: new Elos(colega) } };
	};
	const t0 = () => { const t = Date.now(); return () => `${Math.round((Date.now() - t) / 1000)} s`; };

	{
		const c = await cena(30, [{ x: 0, tipo: "madeiras", itens: { oak_planks: 16 } }]), [bau] = meusBaus(c.ctx, "overworld");
		const livre = () => itensLivres(bau!, prometidos(c.doColega, "overworld")).get("oak_planks") ?? 0;
		const antes = livre(), indo = executarPasso(c.ctx, { tipo: "bau", bau: chave(c.lugares[0]!), item: "oak_planks", quantidade: 16 });
		await esperar(1_500);
		const durante = livre();
		await indo;
		dizer(antes === 16 && durante === 0 && (await tenho(c.ctx)).get("oak_planks") === 16 && prometidos(c.doColega, "overworld")(c.lugares[0]!, "oak_planks") === 0, `promessa: o colega via ${antes} tábuas livres; com o Golem a caminho, ${durante}`);
		c.fim();
	}
	{
		const c = await cena(30, [{ x: 0, tipo: "madeiras", itens: { oak_planks: 16 } }]), p = c.lugares[0]!;
		const indo = executarPasso(c.ctx, { tipo: "bau", bau: chave(p), item: "oak_planks", quantidade: 16 }).then(() => "", (x: Error) => x.message);
		m.comando(`item replace block ${p.x} ${p.y} ${p.z} container.0 with air`);
		const erro = await indo;
		dizer(!erro && c.diario.some((l) => l.includes("refaço a conta")) && !c.conteudo()[0]?.oak_planks, `esvaziaram no caminho: ${erro || "refez a conta, e sabe que não há"}`);
		c.fim();
	}
	{
		const c = await cena(4, [{ x: 0, tipo: "madeiras", itens: { oak_planks: 40, oak_log: 10 } }, { x: 3, tipo: "pedras", itens: { cobblestone: 64 } }, { x: 6, tipo: "madeiras", itens: { oak_planks: 12, oak_log: 90, stick: 5 } }, { x: 98, tipo: "pedras", itens: { cobblestone: 64, oak_log: 2 } }]);
		const tempo = t0();
		let longe = 0, r = "";
		const olho = setInterval(() => void corpo.estado().then((e) => { longe = Math.max(longe, e.x); }, () => {}), 500);
		for (let i = 0; i < 6 && r !== "pronto"; i++) r = await arrumarBaus(c.ctx, c.lugares);
		clearInterval(olho);
		const baus = c.conteudo(), com = (i: string) => baus.filter((b) => b[i]).map((b) => b[i]);
		dizer(r === "pronto" && longe < 40 && com("oak_planks").join() === "52" && com("oak_log").sort().join() === "100,2" && !c.diario.some((l) => l.includes(`(98 `)), `iguais juntos em ${tempo()}: tábuas ${com("oak_planks")}, toras ${com("oak_log")} (as 2 de longe ficam); foi até x ${Math.round(longe)}`);
		c.fim();
	}
	{
		const c = await cena(4, [{ x: 0, tipo: "madeiras", itens: { oak_log: 10 } }, { x: 3, tipo: "pedras", itens: { cobblestone: 64 } }, { x: 98, tipo: "pedras", itens: { cobblestone: 64, oak_log: 640 } }]);
		// Faltam noventa segundos para a noite.
		c.memoria.guardar("amanheceu", Date.now());
		const dia = (await import("@golem/habilidades")).faltaParaNoite(c.ctx)!;
		c.memoria.guardar("amanheceu", Date.now() - dia + 90_000);
		const tempo = t0();
		let longe = 0;
		const olho = setInterval(() => void corpo.estado().then((e) => { longe = Math.max(longe, distancia(e, c.lugares[0]!)); }, () => {}), 500);
		const r = await arrumarBaus(c.ctx, c.lugares);
		clearInterval(olho);
		dizer(r === "pronto" && longe < 30, `noite chegando: ${r} em ${tempo()}, sem passar de ${Math.round(longe)} blocos dos baús; as 640 toras de longe esperam a manhã`);
		c.fim();
	}
} finally {
	await m.fechar();
}
process.exit(falhas > 0 ? 1 : 0);
