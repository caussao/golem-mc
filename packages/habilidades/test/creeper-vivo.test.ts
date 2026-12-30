import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Bloco, Corpo, Entidade, Especie, Estado, Pos } from "@golem/corpo";
import type { Contexto } from "../src/contexto.ts";
import { Morreu } from "../src/contexto.ts";
import { Reflexos } from "../src/sobreviver.ts";

test.beforeEach(() => mock.timers.enable({ apis: ["Date"], now: 1_000_000 }));
test.afterEach(() => mock.timers.reset());

/** `peloCreeper`: como na mata, o único caminho que o navegador acha para quem está perto do bicho passa por ele. */
/** Um campo plano em que o tempo anda de verdade: o Golem corre, e o creeper o persegue, acende e explode como no jogo. */
function campo(itens: readonly string[], onde: Pos, hora = 1_000, peloCreeper = false, preso = false) {
	const e = { x: 0.5, y: 64, z: 0.5, vida: 20 }, c = { ...onde, vida: 20, pavio: 0, aceso: false, empurrado: 0, existe: true };
	const diario: string[] = [], cavados: Pos[] = [];
	let alvo: Pos | undefined, tras = false, frente = false, olha: Pos = { x: 0, y: 64, z: 0 }, ultimoGolpe = -Infinity, explodiu = false, menor = Infinity;
	const d = () => Math.hypot(c.x - e.x, c.y - e.y, c.z - e.z);
	const anda = (quem: Pos, para: Pos, passo: number) => {
		const l = Math.hypot(para.x - quem.x, para.z - quem.z);
		if (l < Math.abs(passo)) return;
		quem.x += (para.x - quem.x) / l * passo;
		quem.z += (para.z - quem.z) / l * passo;
	};
	const tique = () => {
		mock.timers.tick(50);
		if (alvo) {
			anda(e, alvo, 0.27);
			if (Math.hypot(alvo.x - e.x, alvo.z - e.z) < 1) alvo = undefined;
		} else if (tras) anda(e, c, -0.2);
		else if (frente) anda(e, olha, 0.27);
		if (!c.existe) return;
		menor = Math.min(menor, d());
		if (d() > 7) c.aceso = false; else if (d() < 3) c.aceso = true;
		c.pavio = Math.max(0, c.pavio + (c.aceso ? 1 : -1));
		if (c.empurrado > 0) { anda(c, e, -0.35); c.empurrado--; } else if (!c.aceso && !preso) anda(c, e, 0.125);
		if (c.pavio < 30) return;
		c.existe = false;
		explodiu = true;
		const i = Math.max(0, 1 - d() / 6);
		if (i > 0) e.vida = Math.max(0, e.vida - ((i * i + i) * 21 + 1));
	};
	const respirar = async (ms = 100) => { for (let t = 0; t < Math.max(50, ms); t += 50) tique(); return false; };
	const corpo = {
		estado: async () => ({ ...e, vidaMaxima: 20, fome: 20, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: 0 }) as Estado,
		inventario: async () => itens.map((item, espaco) => ({ item, espaco, quantidade: 1 })),
		vestido: async () => [], hora: async () => hora, selecionar: async () => {}, trocar: async () => {}, fechar: async () => {}, olhar: async (p: Pos) => { olha = p; }, pararDeQuebrar: async () => {},
		parar: async () => { alvo = undefined; },
		teclas: async (t: Parameters<Corpo["teclas"]>[0]) => { tras = t.tras ?? false; frente = t.frente ?? false; },
		ir: async (p: Pos) => { alvo = peloCreeper && c.existe && d() < 8.5 ? { x: c.x * 2 - e.x, y: 64, z: c.z * 2 - e.z } : p; return true; },
		navegacao: async () => ({ ativa: alvo !== undefined, estado: "", restante: 9, distancia: alvo ? Math.hypot(alvo.x - e.x, alvo.z - e.z) : 0, movimento: "walk" }),
		quebrar: async (p: Pos) => { cavados.push(p); },
		atacar: async () => {
			if (!c.existe || d() > 3.4) return false;
			// Antes de a arma se refazer o golpe quase não tira nada.
			c.vida -= Date.now() - ultimoGolpe >= 600 ? 5 : 1;
			ultimoGolpe = Date.now();
			c.empurrado = 5;
			if (c.vida <= 0) c.existe = false;
			return true;
		},
		varrer: async () => ({ pontos: [], achados: [], pedacos: [] }),
		entidades: async (raio: number, especies: readonly Especie[] = []) => (c.existe && d() <= raio && (especies.length === 0 || especies.includes("hostile")) ? [{ uuid: "c", tipo: "creeper", especie: "hostile", x: c.x, y: c.y, z: c.z, vida: c.vida, distancia: d() } satisfies Entidade] : []),
		blocos: async (ps: readonly Pos[]) => ps.map((p) => ({ ...p, carregado: true, id: p.y < 64 ? "dirt" : "air", estado: "", ar: p.y >= 64, altura: p.y < 64 ? 1 : 0, dureza: 0.5, soltaItem: true }) satisfies Bloco),
	};
	const guardados = new Map<string, unknown>();
	const memoria = { guardado: (n: string) => guardados.get(n), guardar: (n: string, v: unknown) => { guardados.set(n, v); }, todos: () => [], lembrar: () => {} };
	const ctx = { corpo, memoria, evitar: new Map<string, number>(), registrar: (t: string) => diario.push(t), respirar } as unknown as Contexto;
	return {
		e, c, ctx, diario, cavados, fim: () => ({ vida: e.vida, explodiu, menor, matou: !c.existe && !explodiu }),
		/** Vai até lá como `irPara`: pede o caminho de novo cada vez que um reflexo mexe no corpo. */
		viajar: async (r: Reflexos, para: Pos, segundos = 60) => {
			for (const ate = Date.now() + segundos * 1_000; Date.now() < ate && Math.hypot(para.x - e.x, para.z - e.z) > 2;) {
				if (!alvo) alvo = para;
				await respirar(200);
				if (await r.agir()) alvo = undefined;
			}
			return Math.hypot(para.x - e.x, para.z - e.z) <= 2;
		},
	};
}
const LA = { x: 40.5, y: 64, z: 0.5 }, CA = { x: 0.5, y: 64, z: 0.5 };

for (const arma of ["stone_sword", "stone_axe"]) test(`creeper no caminho, com ${arma}: mata-o sem deixar acender por perto, e a ida e volta termina inteira`, async () => {
	const c = campo([arma], { x: 20.5, y: 64, z: 0.5 }), r = new Reflexos(c.ctx);
	assert.ok(await c.viajar(r, LA) && await c.viajar(r, CA), c.diario.join("; "));
	const f = c.fim();
	assert.ok(f.matou && f.vida === 20, `${JSON.stringify(f)} ${c.diario.join("; ")}`);
});

test("creeper que não sai do lugar, preso num cercado ou num buraco: vai até ele e o mata, em vez de fugir e voltar até de manhã", async () => {
	const c = campo(["iron_sword"], { x: 8.5, y: 64, z: 0.5 }, 1_000, false, true), r = new Reflexos(c.ctx);
	for (const fim = Date.now() + 40_000; Date.now() < fim && c.c.existe;) { await c.ctx.respirar(200); await r.agir(); }
	const f = c.fim();
	assert.ok(f.matou && f.vida === 20, `${JSON.stringify(f)} ${c.diario.join("; ")}`);
});

test("creeper no caminho e nada na mão: passa ao largo na ida e na volta", async () => {
	const c = campo([], { x: 20.5, y: 64, z: 0.5 }), r = new Reflexos(c.ctx);
	assert.ok(await c.viajar(r, LA) && await c.viajar(r, CA), c.diario.join("; "));
	const f = c.fim();
	assert.ok(f.menor > 3 && f.vida === 20, JSON.stringify(f));
});

test("de noite, com um creeper à vista, primeiro cuida dele: não começa a cavar para ele explodir em cima", async () => {
	const c = campo(["stone_sword"], { x: 10.5, y: 64, z: 0.5 }, 18_000);
	c.ctx.memoria.guardar("amanheceu", Date.now() - 18_000 * 50);
	const r = new Reflexos(c.ctx, { noiteNaTerra: () => true });
	await c.ctx.respirar(250);
	await r.agir().catch((x: unknown) => { if (!(x instanceof Morreu)) throw x; });
	assert.deepEqual(c.cavados, [], c.diario.join("; "));
	assert.ok(c.fim().matou, `${JSON.stringify(c.fim())} ${c.diario.join("; ")}`);
});

test("sem arma, o creeper que ele já evitou uma vez continua sendo evitado: não espera vinte segundos para fugir de novo", async () => {
	const c = campo([], { x: 6.5, y: 64, z: 0.5 }), r = new Reflexos(c.ctx);
	// Parado no serviço: foge, o creeper vem atrás, e a cada vez que chega perto ele sai de novo.
	for (const fim = Date.now() + 40_000; Date.now() < fim;) {
		await c.ctx.respirar(200);
		await r.agir();
	}
	const f = c.fim();
	assert.ok(f.vida === 20 && f.menor > 4.5, JSON.stringify(f));
});

test("sem arma, com o caminho da fuga passando pelo creeper: larga esse caminho e corre para o outro lado", async () => {
	const c = campo([], { x: 9, y: 64, z: 0.5 }, 1_000, true), r = new Reflexos(c.ctx);
	await c.viajar(r, LA, 12);
	const f = c.fim();
	assert.ok(f.vida === 20 && f.menor > 3, JSON.stringify(f));
});

test("de noite, o creeper que o seguia e sumiu atrás de um tronco ainda vem: não é hora de cavar", async () => {
	const c = campo(["wooden_pickaxe"], { x: 10.5, y: 64, z: 0.5 }, 18_000);
	c.ctx.memoria.guardar("amanheceu", Date.now() - 18_000 * 50);
	const r = new Reflexos(c.ctx, { noiteNaTerra: () => true });
	await r.agir();
	const livre = c.ctx.corpo.blocos;
	c.ctx.corpo.blocos = async (ps) => (await livre(ps)).map((b) => (Math.abs(b.x - Math.floor((c.e.x + c.c.x) / 2)) <= 1 && b.y < 68 ? { ...b, id: "oak_log", ar: false, altura: 1 } : b));
	await c.ctx.respirar(250);
	await r.agir();
	assert.ok(!c.diario.some((l) => l.includes("entro no chão")), c.diario.join("; "));
});
