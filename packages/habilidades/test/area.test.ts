import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Cena, escurosEm, type Obra, obraDeLuz, type PedidoDeObra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { avancarObra, escolherTerreno, Falha, lembrarTochasDificeis, prepararLuz, prepararPlano, proteger, protegerArea, protegidas, type Terreno } from "../src/index.ts";
import { Memoria } from "@golem/memoria";
import { pontosDificeis } from "../src/semcaminho.ts";
import { cabana } from "./cabana.ts";
import { MundoFalso } from "./mundo-falso.ts";

async function fazer(m: MundoFalso, ctx: ReturnType<MundoFalso["contexto"]>, pedido: PedidoDeObra, t: Terreno, voltas = 200) {
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "terreno", pedido, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", ...(pedido.terreno === "luz" ? { limpo: true } : {}), ...t };
	const pedidos: string[] = [];
	const avancar = async (ps: readonly { item: string; quantidade: number }[]) => {
		const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
		pedidos.push(...falta.map(([i]) => i));
		m.dar(falta);
		return falta.length === 0 ? "pronto" as const : "andou" as const;
	};
	let r = "";
	for (let i = 0; i < voltas && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar });
	return { r, obra, pedidos };
}

/** As esperas do caminho são por relógio: aqui cada olhada nele vale um décimo de segundo. */
function relogioRapido(t: TestContext): void {
	let agora = Date.now();
	t.mock.method(Date, "now", () => (agora += 100));
}

test("ilumina um campo torto: mede, põe as tochas e, medindo de novo, não sobra ponto escuro", async () => {
	const m = new MundoFalso({ x: 0.5, y: 65, z: 0.5 }, (x, z) => 63 + Math.round(Math.sin(x / 7) + Math.cos(z / 8)));
	const ctx = m.contexto();
	const area = { x: -14, z: -14, largura: 29, fundo: 29 };
	const luz = await prepararLuz(ctx, area, 64);
	assert.ok(luz.obra && luz.escuros > 700 && luz.semJeito === 0);
	const { r, obra, pedidos } = await fazer(m, ctx, { terreno: "luz" }, luz.obra);
	assert.equal(r, "pronto", ctx.diario.slice(-10).join("\n"));
	assert.equal(obra.certos, obra.total);
	assert.ok(pedidos.every((i) => i === "torch"), `só pediu tocha: ${pedidos}`);
	assert.deepEqual(protegidas(ctx, "overworld"), [], "a área iluminada continua livre para construir");
	assert.deepEqual(await prepararLuz(ctx, area, 64), { tochas: 0, escuros: 0, semJeito: 0 });
	const c = new Cena({ x: -24, y: 58, z: -24 }, { x: 49, y: 20, z: 49 });
	for (let i = 0; i < c.celulas.length; i++) c.por(c.posicao(i), m.estado(c.posicao(i)));
	assert.deepEqual(escurosEm(c, { area }), []);
});

test("tocha que não deu para pôr muda de lugar na medição seguinte, e o que nenhuma alcança não se tenta de novo", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const area = { x: -10, z: -10, largura: 21, fundo: 21 };
	const pes = (l: Awaited<ReturnType<typeof prepararLuz>>) => l.obra!.projeto.blocos.map((b) => ({ x: b.x + l.obra!.origem.x, y: b.y + l.obra!.origem.y, z: b.z + l.obra!.origem.z }));
	const antes = await prepararLuz(ctx, area, 64);
	lembrarTochasDificeis(ctx, "overworld", pes(antes));
	const depois = await prepararLuz(ctx, area, 64);
	assert.deepEqual([depois.escuros, depois.semJeito], [antes.escuros, 0], "outro lugar clareia os mesmos pontos");
	for (const a of pes(antes)) for (const d of pes(depois)) assert.ok(Math.max(Math.abs(a.x - d.x), Math.abs(a.z - d.z)) > 2, "não insiste ao lado do que falhou");
	// Tudo em volta já foi tentado.
	const chao: Pos[] = [];
	for (let x = -24; x <= 24; x++) for (let z = -24; z <= 24; z++) chao.push({ x, y: 64, z });
	const outro = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }).contexto();
	lembrarTochasDificeis(outro, "overworld", chao.filter((p) => p.x % 4 === 0 && p.z % 4 === 0));
	const nada = await prepararLuz(outro, area, 64);
	assert.deepEqual([nada.obra, nada.semJeito], [undefined, nada.escuros], "nenhuma tocha é pedida à toa");
});

test("sem chegar ao meio da área, mas enxergando-a toda, mede de onde está", async (t) => {
	relogioRapido(t);
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	// Fechado em rocha que não se quebra: daqui ele não sai.
	for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = 63; y <= 67; y++) if (Math.max(Math.abs(x), Math.abs(z)) === 2 || y === 63 || y === 67) m.mundo.set(`${x},${y},${z}`, "bedrock");
	const luz = await prepararLuz(m.contexto(), { x: 30, z: -10, largura: 21, fundo: 21 }, 64);
	assert.ok(luz.obra && luz.escuros > 300, `${luz.escuros} escuros`);
});

test("a área que um dono protegeu não ganha tocha", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	protegerArea(ctx, "overworld", { x: 0, y: 64, z: 0 }, 40, "Ana");
	assert.deepEqual(await prepararLuz(ctx, { x: -10, z: -10, largura: 21, fundo: 21 }, 64), { tochas: 0, escuros: 0, semJeito: 0 });
});

test("aplaina uma ladeira, sem deixar andaime, e a casa cabe ali", async () => {
	const ladeira = (x: number, z: number) => 63 + Math.floor(Math.max(-12, Math.min(12, x)) / 3) + (z > 40 ? 1 : 0);
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, ladeira);
	const ctx = m.contexto();
	const area = { x: -8, z: -8, largura: 17, fundo: 17 };
	const { recado, ...t } = await prepararPlano(ctx, area, 64);
	assert.match(recado, /tirar \d+ blocos e pôr \d+/);
	const { r, obra, pedidos } = await fazer(m, ctx, { terreno: "plano" }, t);
	assert.equal(r, "pronto", ctx.diario.slice(-10).join("\n"));
	assert.ok(!pedidos.includes("cobblestone"), `no aterro vai o que saiu do morro: ${pedidos}`);
	assert.equal(obra.certos, obra.total);
	const topo = (x: number, z: number) => { for (let y = 80; ; y--) if (m.estado({ x, y, z }) !== "air") return y; };
	const y = topo(0, 0);
	for (let z = area.z; z < area.z + 17; z++) for (let x = area.x; x < area.x + 17; x++) assert.equal(topo(x, z), y, `${x},${z}`);
	for (let x = -13; x < 13; x++) assert.ok(Math.abs(topo(x, 0) - topo(x + 1, 0)) <= 1, `degrau em ${x}`);
	const casa = await escolherTerreno({ ...ctx, memoria: new MundoFalso(m.eu).contexto().memoria }, cabana(), m.eu, undefined, area);
	assert.ok(casa.origem.x >= area.x - 1 && casa.origem.z >= area.z - 1 && casa.origem.y === y);
});

test("não aplaina por cima de uma obra nem dentro d'água", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	const ctx = m.contexto();
	const area = { x: -8, z: -8, largura: 16, fundo: 16 };
	proteger(ctx, { dimensao: "overworld", min: { x: 4, y: 60, z: 4 }, max: { x: 12, y: 70, z: 12 } });
	await assert.rejects(prepararPlano(ctx, area, 64), /já há uma construção/);
	const lago = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	for (let x = -8; x < 8; x++) for (let z = -8; z < 0; z++) lago.mundo.set(`${x},63,${z}`, "water");
	await assert.rejects(prepararPlano(lago.contexto(), area, 64), /tem água/);
});

test("na luz, um poste no fundo de um poço não o leva para baixo nem custa as outras tochas", async (t) => {
	relogioRapido(t);
	const poco = (x: number, z: number) => Math.abs(x) <= 1 && Math.abs(z) <= 1;
	const m = new MundoFalso({ x: 80.5, y: 64, z: 0.5 }, (x, z) => (poco(x, z) ? 38 : 63));
	const ctx = m.contexto();
	const de = [[-44, -20], [-40, 22], [43, -21], [42, 20], [10, 3], [-9, 12]] as const;
	const { projeto, origem } = obraDeLuz([{ x: 0, y: 39, z: 0, estado: "torch" }, ...de.map(([x, z]) => ({ x, y: 64, z, estado: "torch" }))]);
	assert.equal(origem.y + projeto.entrada.y, 39, "a entrada do projeto é o fundo do poço");
	const chao = { x: origem.x - 6, z: origem.z - 6, largura: projeto.tamanho.x + 12, alturas: [] as number[] };
	for (let z = 0; z < projeto.tamanho.z + 12; z++) for (let x = 0; x < chao.largura; x++) chao.alturas.push(poco(chao.x + x, chao.z + z) ? 38 : 63);
	let fundo = 64;
	const { ir } = ctx.corpo;
	ctx.corpo.ir = async (p, o) => { const foi = await ir(p, o); fundo = Math.min(fundo, m.eu.y); return foi; };
	const { r, obra } = await fazer(m, ctx, { terreno: "luz" }, { projeto, origem, alicerce: [], chao });
	assert.equal(r, "pronto", ctx.diario.slice(-10).join("\n"));
	assert.ok(fundo > 50, `desceu até ${fundo}`);
	assert.equal(obra.certos, de.length, ctx.diario.slice(-10).join("\n"));
	assert.ok(ctx.diario.filter((l) => l.includes("sem lugar de onde")).length < 3, ctx.diario.join("\n"));
});

test("na luz, só faltando a tocha do fundo do barranco, ele entrega o resto em vez de falhar", async (t) => {
	relogioRapido(t);
	const m = new MundoFalso({ x: 40.5, y: 64, z: 0.5 }, (x, z) => (Math.abs(x) <= 1 && Math.abs(z) <= 1 ? 38 : 63));
	const ctx = m.contexto();
	const { projeto, origem } = obraDeLuz([{ x: 0, y: 39, z: 0, estado: "torch" }]);
	const { ir } = ctx.corpo;
	ctx.corpo.ir = async (p, o) => { if (p.y < 50) throw new Falha("andando em círculos"); return ir(p, o); };
	const { r, obra } = await fazer(m, ctx, { terreno: "luz" }, { projeto, origem, alicerce: [], chao: { x: origem.x, z: origem.z, largura: 1, alturas: [63] } });
	assert.equal(r, "pronto", ctx.diario.slice(-10).join("\n"));
	assert.equal(obra.certos, 0);
});

test("tocha a que não se chega: tenta de mais de uma posição, marca, e o colega nem vai até lá", async (t) => {
	relogioRapido(t);
	const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), memoria = new Memoria(":memory:");
	const longe = { x: 30, y: 64, z: 0 };
	const servico = async () => {
		const ctx = { ...m.contexto(), memoria }, idas = new Set<string>(), { ir } = ctx.corpo;
		m.eu = { x: 0.5, y: 64, z: 0.5 };
		// Há um penhasco no caminho: o navegador diz que chegou, e ele está doze blocos antes.
		ctx.corpo.ir = async (p, o) => {
			if (p.x < 20) return ir(p, o);
			idas.add(`${Math.floor(p.x)},${Math.floor(p.z)}`);
			return ir({ x: 18.5, y: 64, z: 0.5 }, o);
		};
		const { projeto, origem } = obraDeLuz([{ x: 3, y: 64, z: 3, estado: "torch" }, { ...longe, estado: "torch" }]);
		const { r, obra } = await fazer(m, ctx, { terreno: "luz" }, { projeto, origem, alicerce: [], chao: { x: origem.x, z: origem.z, largura: 1, alturas: [63] } });
		assert.equal(r, "pronto", ctx.diario.slice(-8).join("\n"));
		return { idas, obra, diario: ctx.diario };
	};
	const a = await servico();
	assert.ok(a.idas.size >= 2, `tentou de ${[...a.idas].join(" e ")}`);
	assert.equal(a.obra.certos, 1);
	assert.deepEqual(pontosDificeis({ memoria }, { ...longe, dimensao: "overworld" }).map((p) => p.x), [longe.x]);
	const b = await servico();
	assert.deepEqual([...b.idas], [], b.diario.join("\n"));
	assert.equal(pontosDificeis({ memoria }, { ...longe, dimensao: "overworld" }, undefined, Date.now() + 40 * 60_000).length, 0, "meia hora depois vale tentar de novo");
	memoria.fechar();
});

test("luz em vários pedaços, com duas tochas na mão: uma ida ao baú traz tudo, e não uma por pedaço", async (t) => {
	relogioRapido(t);
	// Do começo, e retomada depois de já ter posto alguma.
	for (const retomada of [false, true]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const ctx = m.contexto();
		const luz = await prepararLuz(ctx, { x: -45, z: -10, largura: 90, fundo: 20 }, 64);
		m.dar([["torch", 2]]);
		const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: "luz", pedido: { terreno: "luz" }, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", limpo: true, ...(retomada ? { certos: 1 } : {}), ...luz.obra! };
		let idas = 0, r = "", antes = -1;
		const avancar = async (ps: readonly { item: string; quantidade: number }[]) => {
			const falta = ps.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
			if (falta.length === 0) return "pronto" as const;
			if (idas++ === 0) antes = [...m.mundo.values()].filter((e) => String(e) === "torch").length;
			m.dar(falta);
			return "andou" as const;
		};
		for (let i = 0; i < 60 && r !== "pronto"; i++) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar });
		assert.equal(r, "pronto", ctx.diario.slice(-6).join("\n"));
		assert.ok(obra.partes!.length >= 2 && luz.tochas > 4, `${obra.partes?.length} pedaços, ${luz.tochas} tochas`);
		assert.equal(obra.certos, obra.total);
		if (!retomada) assert.equal(antes, 0, "vai ao baú antes de pôr a primeira");
		assert.equal(idas, 1, `foi ${idas} vezes ao baú`);
	}
});
