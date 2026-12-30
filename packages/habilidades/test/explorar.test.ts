import assert from "node:assert/strict";
import { test } from "node:test";
import { Memoria } from "@golem/memoria";
import type { Contexto } from "../src/contexto.ts";
import { acabarBusca, explorar, matasDe } from "../src/explorar.ts";

test("atrás de madeira, procura primeiro na mata certa que ainda não visitou", async () => {
	assert.deepEqual(matasDe(["cherry_log"]), ["cherry_grove"]);
	assert.deepEqual(matasDe(["stone"]), []);
	const memoria = new Memoria(":memory:");
	const ditos: string[] = [];
	let e = { x: 0.5, y: 64, z: 0.5, dimensao: "overworld", noChao: true, vida: 20 };
	const ctx = {
		memoria, registrar: (t: string) => ditos.push(t), respirar: async () => false, comandos: {}, areas: [],
		corpo: new Proxy({}, { get: (_, nome) => async () => {
			if (nome === "estado") return e;
			// Chega na hora: o que se confere é o rumo escolhido.
			throw new Error(`parei em ${String(nome)}`);
		} }),
	} as unknown as Contexto;
	memoria.lembrar({ tipo: "bioma", chave: "cherry_grove", dimensao: "overworld", x: 120, y: 70, z: 24 });
	memoria.lembrar({ tipo: "bioma", chave: "plains", dimensao: "overworld", x: 60, y: 70, z: 24 });
	await explorar(ctx, matasDe(["cherry_log"])).catch(() => undefined);
	assert.match(ditos[0]!, /^procurando em cherry_grove, em \(120 70 24\)/);
	// Da segunda vez esse pedaço já conta como visitado.
	await explorar(ctx, matasDe(["cherry_log"])).catch(() => undefined);
	assert.match(ditos[1]!, /^explorando/);
	memoria.fechar();
});

/** Um Golem que chega na hora aonde manda; devolve por onde passou. */
function andarilho(memoria: Memoria, x = 0.5) {
	const passou: { x: number; z: number }[] = [];
	const e = { x, y: 64, z: 0.5, dimensao: "overworld", noChao: true, vida: 20, naAgua: false };
	const ctx = {
		memoria, registrar: () => {}, respirar: async () => false, comandos: {}, evitar: new Map(),
		corpo: {
			estado: async () => ({ ...e }), ir: async (p: { x: number; z: number }, o: { alcance?: number }) => { if ((o.alcance ?? 0) >= 0) { e.x = p.x; e.z = p.z; } return true; },
			navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }), parar: async () => {}, blocos: async (ps: object[]) => ps.map((p) => ({ ...p, id: "air", ar: true, altura: 0, carregado: true })),
			varrer: async () => { if (passou.at(-1)?.x !== e.x || passou.at(-1)?.z !== e.z) passou.push({ x: e.x, z: e.z }); return { dimensao: "overworld", raio: 6, pedacos: [{ cx: Math.floor(e.x / 16), cz: Math.floor(e.z / 16), y: 64, contagem: {} }], pontos: [], achados: [] }; }, entidades: async () => [], teclas: async () => {}, inventario: async () => [],
		},
	} as unknown as Contexto;
	return { ctx, passou };
}

test("procurando ovelha, dá voltas cada vez maiores em torno de casa e desiste no teto, em vez de seguir reto", async () => {
	const memoria = new Memoria(":memory:");
	const { ctx, passou } = andarilho(memoria);
	memoria.guardar("estoque da equipe", [{ x: 10, y: 64, z: 10 }]);
	memoria.guardar("rumo", 0);
	let motivo = "";
	for (let i = 0; i < 60 && !motivo; i++) await explorar(ctx, [], "sheep").catch((x: Error) => { motivo = x.message; });
	const longe = passou.slice(1).map((p) => Math.round(Math.hypot(p.x - 10, p.z - 10)));
	assert.match(motivo, /^procurei sheep em volta de \(10 64 10\), até 300 blocos, e não achei/);
	assert.ok(Math.max(...longe) <= 330, longe.join());
	assert.deepEqual(longe.map((d) => Math.round(d / 100)), [...longe.map((d) => Math.round(d / 100))].sort(), "primeiro a volta de perto");
	const lados = new Set(passou.filter((p) => Math.hypot(p.x - 10, p.z - 10) > 50).slice(0, 6).map((p) => `${Math.sign(Math.round(p.x - 10))},${Math.sign(Math.round(p.z - 10))}`));
	assert.ok(lados.size >= 5, "todos os lados da vila");
	memoria.fechar();
});

test("achou uma ovelha e quer outra: não volta aonde já olhou; minutos depois, volta", async (t) => {
	const memoria = new Memoria(":memory:");
	const { ctx, passou } = andarilho(memoria);
	memoria.guardar("estoque da equipe", [{ x: 10, y: 64, z: 10 }]);
	for (let i = 0; i < 4; i++) await explorar(ctx, [], "sheep");
	const antes = passou.slice(1);
	const repetiu = () => { const p = passou.at(-1)!; return antes.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 40); };
	acabarBusca(ctx, "sheep");
	await explorar(ctx, [], "sheep");
	assert.equal(repetiu(), false);
	const real = Date.now;
	let passaram = 4;
	t.mock.method(Date, "now", () => real() + passaram * 60_000);
	acabarBusca(ctx, "sheep");
	passaram = 7;
	await explorar(ctx, [], "sheep");
	assert.equal(repetiu(), false, "conta da última que achou, e não da primeira");
	passaram = 10;
	antes.push(...passou);
	await explorar(ctx, [], "sheep");
	assert.equal(repetiu(), true);
	memoria.fechar();
});

test("achou uma ovelha longe, do lado de lá: a próxima ele procura por ali, e não do outro lado da vila", async () => {
	const memoria = new Memoria(":memory:");
	const { ctx, passou } = andarilho(memoria);
	memoria.guardar("estoque da equipe", [{ x: 10, y: 64, z: 10 }]);
	for (let i = 0; i < 2; i++) await explorar(ctx, [], "sheep");
	await ctx.corpo.ir({ x: 40, y: 64, z: 240 }, {});
	acabarBusca(ctx, "sheep");
	await explorar(ctx, [], "sheep");
	const p = passou.at(-1)!;
	assert.ok(Math.hypot(p.x - 40, p.z - 240) < 110, JSON.stringify(p));
	memoria.fechar();
});

test("minério e árvore: não volta aonde ele ou um colega já passou os olhos", async () => {
	const memoria = new Memoria(":memory:");
	const { ctx, passou } = andarilho(memoria);
	// Um colega andou pelo leste inteiro.
	for (let x = 0; x <= 8; x++) for (let z = -8; z <= 8; z++) memoria.lembrar({ tipo: "bioma", chave: "plains", dimensao: "overworld", x: x * 64 + 8, y: 70, z: z * 64 + 8, celula: `${x},${z}` });
	for (let i = 0; i < 3; i++) await explorar(ctx, [], "oak_log");
	assert.ok(passou.length >= 3 && passou.every((p) => p.x < 40), JSON.stringify(passou));
	memoria.fechar();
});

test("dois atrás de ovelha: o ponto que um já olhou ou vai olhar o outro pula, até a marca ficar velha", async () => {
	const doQuadro = new Map<string, string>();
	// Longe dos outros testes: a altura do chão já visto vale para o programa todo.
	const vai = async (nome: string, daqui = 5000) => {
		const memoria = new Memoria(":memory:"), a = andarilho(memoria, daqui);
		const alheias = () => new Map([...doQuadro].filter(([, de]) => de !== nome));
		Object.assign(a.ctx, { equipe: { colegas: () => [], alheias, soltarTodas() {}, pegar: (k: string) => { doQuadro.set(k, nome); return true; } } });
		await explorar(a.ctx, [], "sheep").catch(() => undefined);
		memoria.fechar();
		const { x, z } = a.passou.at(-1)!;
		return { x: Math.round(x - daqui), z: Math.round(z) };
	};
	const bia = await vai("Bia"), caio = await vai("Caio");
	assert.ok(Math.hypot(bia.x - caio.x, bia.z - caio.z) > 60, JSON.stringify({ bia, caio }));
	const marca = (quando: number, daqui: number) => { doQuadro.clear(); doQuadro.set(`busca:overworld:sheep:${bia.x + daqui}:${bia.z}:${quando}`, "Bia"); };
	marca(Date.now(), 9000);
	assert.notDeepEqual(await vai("Caio", 9000), bia);
	marca(Date.now() - 21 * 60_000, 13_000);
	assert.deepEqual(await vai("Caio", 13_000), bia, "a marca velha não vale mais");
});
