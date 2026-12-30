import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Bloco, Corpo, Entidade, Especie, Estado, Pos } from "@golem/corpo";
import { type Contexto, Morreu } from "../src/contexto.ts";
import { Reflexos } from "../src/sobreviver.ts";

test.beforeEach(() => mock.timers.enable({ apis: ["Date"], now: 1_000_000 }));
test.afterEach(() => mock.timers.reset());

const FERRO = ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"];
interface Bicho extends Pos { uuid: string; tipo: string; vida: number; pavio: number; aceso: boolean; empurrado: number; bateu: number }

/** Um campo plano em que o tempo anda de verdade, com vários monstros: o zumbi persegue e bate, o esqueleto atira, o creeper acende e explode. */
function campo({ itens = [], vestido = [], monstros, colega, parede = () => false, folha, terra = false }: { itens?: string[]; vestido?: string[]; monstros: [tipo: string, x: number, z: number][]; colega?: Pos; parede?: (x: number, z: number) => boolean; folha?: (x: number, y: number, z: number) => boolean; terra?: boolean }) {
	const e = { x: 0.5, y: 64, z: 0.5, vida: 20 };
	const bichos = monstros.map(([tipo, x, z], i): Bicho => ({ uuid: `${tipo}${i}`, tipo, x: x + 0.5, y: 64, z: z + 0.5, vida: tipo === "spider" ? 16 : 20, pavio: 0, aceso: false, empurrado: 0, bateu: -Infinity }));
	const diario: string[] = [], golpes: string[] = [], matou = new Map<string, number>(), cavou: number[] = [], explosoes: number[] = [];
	let alvo: Pos | undefined, tras = false, frente = false, olha: Pos = { x: 0, y: 64, z: 0 }, ultimoGolpe = -Infinity;
	const postos = new Set<string>();
	const solido = (x: number, y: number, z: number) => y < 64 || (folha?.(Math.floor(x), Math.floor(y), Math.floor(z)) ?? false) || (y < 68 && parede(Math.floor(x), Math.floor(z))) || postos.has(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`);
	/** Com a cabeça dentro de um bloco o jogo deita quem está ali, e os olhos dele ficam rente ao chão. */
	const olho = (p: Pos) => (solido(p.x, 65, p.z) ? 64.4 : 65.5);
	const seVeem = (a: Pos, b: Pos) => Array.from({ length: 30 }, (_, i) => i / 30).every((f) => !solido(a.x + (b.x - a.x) * f, olho(a) + (olho(b) - olho(a)) * f, a.z + (b.z - a.z) * f));
	const longe = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
	const anda = (quem: Pos, para: Pos, passo: number) => {
		const l = Math.hypot(para.x - quem.x, para.z - quem.z);
		if (l < Math.abs(passo)) return;
		// Encostado na parede ele ainda desliza ao longo dela.
		const x = quem.x + (para.x - quem.x) / l * passo, z = quem.z + (para.z - quem.z) / l * passo;
		if (!solido(x, 64, quem.z)) quem.x = x;
		if (!solido(quem.x, 64, z)) quem.z = z;
	};
	/** A armadura quase não segura uma explosão colada, e segura bem um soco: a conta é a do jogo. */
	const ferir = (dano: number) => { const p = vestido.length > 0 ? 15 : 0; e.vida = Math.max(0, e.vida - dano * (1 - Math.min(20, Math.max(p / 5, p - dano / 2)) / 25)); };
	const tique = () => {
		mock.timers.tick(50);
		if (alvo) {
			anda(e, alvo, 0.27);
			if (Math.hypot(alvo.x - e.x, alvo.z - e.z) < 1) alvo = undefined;
		} else if (tras) anda(e, olha, -0.2);
		else if (frente) anda(e, olha, 0.27);
		for (const b of bichos) {
			if (b.vida <= 0) continue;
			// O creeper escolhe quem está mais perto, e só apaga se este se afasta.
			const vitima = b.tipo === "creeper" && colega && longe(colega, b) < longe(e, b) ? colega : e, d = longe(b, vitima);
			if (b.empurrado > 0) { anda(b, e, -0.35); b.empurrado--; continue; }
			if (b.tipo === "creeper") {
				if (d > 7 || !seVeem(b, vitima)) b.aceso = false; else if (d < 3) b.aceso = true;
				b.pavio = Math.max(0, b.pavio + (b.aceso ? 1 : -1));
				if (!b.aceso) anda(b, vitima, 0.125);
				if (b.pavio < 30) continue;
				b.vida = 0;
				explosoes.push(longe(b, e));
				const i = Math.max(0, 1 - longe(b, e) / 6);
				if (i > 0) ferir((i * i + i) * 21 + 1);
			} else if (b.tipo === "zombie") {
				if (d > 1.4) anda(b, e, 0.115);
				else if (seVeem(b, e) && Date.now() - b.bateu > 1_000) { b.bateu = Date.now(); ferir(3); }
			} else if (b.tipo === "spider") {
				// Corre quase como ele, e morde a cada segundo.
				if (d > 1.4) anda(b, e, 0.275);
				else if (seVeem(b, e) && Date.now() - b.bateu > 1_000) { b.bateu = Date.now(); ferir(2); }
			} else if (d < 15 && seVeem(b, e) && Date.now() - b.bateu > 2_000) { b.bateu = Date.now(); ferir(3); }
		}
	};
	const respirar = async (ms = 100) => { for (let t = 0; t < Math.max(50, ms); t += 50) tique(); return false; };
	const corpo = {
		estado: async () => ({ ...e, vidaMaxima: 20, fome: 20, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: 0 }) as Estado,
		inventario: async () => itens.map((item, espaco) => ({ item, espaco, quantidade: 32 })),
		vestido: async () => vestido, hora: async () => 1_000, selecionar: async () => {}, trocar: async () => {}, fechar: async () => {}, olhar: async (p: Pos) => { olha = p; }, pararDeQuebrar: async () => {},
		parar: async () => { alvo = undefined; },
		teclas: async (t: Parameters<Corpo["teclas"]>[0]) => { tras = t.tras ?? false; frente = t.frente ?? false; },
		ir: async (p: Pos) => { alvo = p; return true; },
		navegacao: async () => ({ ativa: alvo !== undefined, estado: "", restante: 9, distancia: alvo ? Math.hypot(alvo.x - e.x, alvo.z - e.z) : 0, movimento: "walk" }),
		atacar: async (uuid: string) => {
			const b = bichos.find((x) => x.uuid === uuid);
			if (!b || b.vida <= 0 || longe(b, e) > 3.4) return false;
			golpes.push(uuid);
			b.vida -= Date.now() - ultimoGolpe >= 600 ? 6 : 1;
			ultimoGolpe = Date.now();
			if (b.vida <= 0) matou.set(b.tipo, e.vida);
			b.empurrado = 5;
			return true;
		},
		quebrar: async () => { mock.timers.tick(100); cavou.push(Math.min(...bichos.filter((b) => b.vida > 0).map((b) => longe(b, e)))); },
		colocar: async (p: Pos) => { mock.timers.tick(100); postos.add(`${p.x},${p.y},${p.z}`); return { aceito: true, motivo: "" }; },
		varrer: async () => ({ pontos: [], achados: [], pedacos: [] }),
		entidades: async (raio: number, especies: readonly Especie[] = []) => [
			...bichos.filter((b) => b.vida > 0).map((b): Entidade => ({ uuid: b.uuid, tipo: b.tipo, especie: "hostile", x: b.x, y: b.y, z: b.z, vida: b.vida, distancia: longe(b, e) })),
			...(colega ? [{ uuid: "colega", tipo: "player", especie: "player", ...colega, vida: 20, distancia: longe(colega, e) } satisfies Entidade] : []),
		].filter((x) => x.distancia <= raio && (especies.length === 0 || especies.includes(x.especie))).sort((a, b) => a.distancia - b.distancia),
		blocos: async (ps: readonly Pos[]) => ps.map((p) => { const cheio = solido(p.x, p.y, p.z); return { ...p, carregado: true, id: cheio ? "cobblestone" : "air", estado: "", ar: !cheio, altura: cheio ? 1 : 0, dureza: p.y < 64 && !terra ? -1 : 0.5, soltaItem: true } satisfies Bloco; }),
	};
	const guardados = new Map<string, unknown>();
	const memoria = { guardado: (n: string) => guardados.get(n), guardar: (n: string, v: unknown) => { guardados.set(n, v); }, todos: () => [], lembrar: () => {} };
	const alheias = new Map<string, string>();
	const equipe = { nome: "Golem", terras: [], pegar: (k: string) => !alheias.has(k), soltar: () => {}, soltarTodas: () => {}, alheias: () => alheias };
	const ctx = { corpo, memoria, equipe, evitar: new Map<string, number>(), registrar: (t: string) => diario.push(t), respirar } as unknown as Contexto;
	const r = new Reflexos(ctx);
	return {
		e, bichos, ctx, diario, golpes, matou, cavou, postos, explosoes, alheias, guardados, reflexos: r,
		/** Trabalha parado; se um reflexo o tirou do lugar, volta andando, como o serviço faria. */
		trabalhar: async (segundos: number) => {
			const aqui = { ...e };
			try {
				for (const fim = Date.now() + segundos * 1_000; Date.now() < fim;) {
					if (!alvo && longe(aqui, e) > 3) alvo = aqui;
					await respirar(200);
					if (await r.agir()) alvo = undefined;
				}
			} catch (x) {
				if (!(x instanceof Morreu)) throw x;
			}
			return `vida ${e.vida.toFixed(1)}; explosões a ${explosoes.map((d) => d.toFixed(1)).join(", ")}; vivos: ${bichos.filter((b) => b.vida > 0).map((b) => b.uuid).join(", ")}; ${diario.join("; ")}`;
		},
	};
}
const vivos = (c: ReturnType<typeof campo>, tipo: string) => c.bichos.filter((b) => b.tipo === tipo && b.vida > 0).length;

for (const [nome, monstros] of [
	["um zumbi que chega antes", [["zombie", 6, 1], ["creeper", 9, 0]]],
	["um zumbi do outro lado", [["zombie", -6, 1], ["creeper", 8, 0]]],
	["um esqueleto", [["creeper", 8, 0], ["skeleton", 9, 5]]],
	["dois zumbis já em cima dele", [["zombie", 2, 0], ["zombie", -3, 1], ["creeper", 11, 0]]],
	["outro creeper pelas costas", [["creeper", 6, 0], ["creeper", -7, 0]]],
	["outro creeper e um zumbi", [["creeper", 8, 0], ["creeper", 4, 8], ["zombie", 7, -5]]],
] as const) test(`creeper com ${nome}: de armadura e espada, mata o creeper antes de ele explodir por perto`, async () => {
	const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: monstros.map((m) => [...m]) });
	const fim = await c.trabalhar(40);
	assert.ok(c.explosoes.every((d) => d > 6) && c.e.vida > 10 && vivos(c, "creeper") === 0, fim);
});

test("o colega já enfrenta o creeper: ele fica fora do alcance da explosão, em vez de bater do outro lado", async () => {
	const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: [["creeper", 8, 0]], colega: { x: 2.5, y: 64, z: 0.5 } });
	c.alheias.set("creeper:creeper0", "Golem2");
	const fim = await c.trabalhar(6);
	assert.deepEqual(c.golpes, [], fim);
	assert.ok(c.e.vida === 20 && c.explosoes.every((d) => d > 6), fim);
});

test("creeper que o colega acendeu e largou: ele sabe que vai explodir, e não espera ao lado", async () => {
	// O colega está parado a dois blocos do creeper, que por isso não vem até ele.
	const c = campo({ itens: ["iron_sword"], monstros: [["creeper", 5, 0]], colega: { x: 7.5, y: 64, z: 0.5 } });
	const fim = await c.trabalhar(3);
	assert.ok(c.explosoes.length === 1 && c.e.vida === 20, fim);
});

test("creeper vindo com ele ao lado de uma casa: anda para o aberto antes de brigar, e não passa rente ao creeper", async () => {
	const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: [["creeper", 8, 0]] });
	const casa = { dimensao: "overworld", min: { x: -9, y: 64, z: -3 }, max: { x: -2, y: 68, z: 3 } };
	c.guardados.set("protegidas", [casa]);
	const daCasa = () => { const [x] = c.bichos; return Math.hypot(Math.max(casa.min.x - x!.x, 0, x!.x - casa.max.x - 1), Math.max(casa.min.z - x!.z, 0, x!.z - casa.max.z - 1)); };
	let menor = Infinity;
	const { respirar } = c.ctx;
	(c.ctx as { respirar: Contexto["respirar"] }).respirar = async (ms) => { const r = await respirar(ms); if (c.bichos[0]!.vida > 0) menor = Math.min(menor, daCasa()); return r; };
	const fim = await c.trabalhar(20);
	assert.ok(menor > 5.5 && c.e.vida === 20 && vivos(c, "creeper") === 0, `a ${menor.toFixed(1)} da casa; ${fim}`);
});

test("sem arma, o creeper que volta sempre ao mesmo serviço: foge até ele o perder de vista, e na terceira vez larga o serviço", async () => {
	const c = campo({ monstros: [["creeper", 8, 0]] });
	const fim = await c.trabalhar(90);
	assert.ok(c.e.vida === 20 && c.explosoes.length === 0, fim);
	assert.ok(c.reflexos.largar !== undefined, fim);
});

test("com um barranco nas costas: sai para onde dá para recuar antes de o creeper chegar, e o mata sem apanhar", async () => {
	const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: [["creeper", 8, 0]], parede: (x, z) => x < 0 || Math.abs(z) > 7 });
	const fim = await c.trabalhar(20);
	assert.ok(c.explosoes.every((d) => d > 6) && c.e.vida === 20 && vivos(c, "creeper") === 0, fim);
	assert.match(c.diario[0]!, /espero-o em/);
});

test("sem arma e contra a parede: corre logo para o lado livre, em vez de tentar primeiro o que está fechado", async () => {
	const c = campo({ monstros: [["creeper", 4, 0]], parede: (x) => x < 0 });
	const fim = await c.trabalhar(4);
	assert.ok(c.explosoes.length === 0 && c.e.vida === 20, fim);
});

test("num canto, com o creeper entre ele e a saída: não passa rente, e se ele acende põe um bloco entre os dois", async () => {
	const c = campo({ itens: ["wooden_sword", "cobblestone"], monstros: [["creeper", 6, 0]], parede: (x, z) => x < -1 || (x < 4 && Math.abs(z) > 2) });
	const fim = await c.trabalhar(20);
	assert.ok(c.e.vida > 15 && c.explosoes.every((d) => d > 5), fim);
});

test("com um barranco nas costas e zumbis no caminho do aberto: não atravessa os zumbis para chegar lá", async () => {
	const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: [["creeper", 9, 0], ["zombie", 1, 6], ["zombie", 1, -6]], parede: (x, z) => x < 0 || Math.abs(z) > 9 });
	const fim = await c.trabalhar(20);
	assert.ok(!c.diario.some((l) => /espero-o em/.test(l)) && c.e.vida > 10, fim);
});

test("fugindo sem armadura de um grupo, com a aranha colada e os outros longe: mata a aranha no caminho", async () => {
	const c = campo({ itens: ["stone_sword", "cobblestone"], monstros: [["spider", 2, 0], ["zombie", 6, 2], ["zombie", 6, -2], ["zombie", 6, 0]] });
	const fim = await c.trabalhar(20);
	// O chão de mentira não se cava: vale com quanta vida ele estava quando se livrou dela.
	assert.ok((c.matou.get("spider") ?? 0) > 12, fim);
});

test("sem espada, num canto e com o creeper na boca dele: tapa a boca em vez de correr de uma parede à outra", async () => {
	const c = campo({ itens: ["wooden_pickaxe", "cobblestone"], monstros: [["creeper", 6, 0]], parede: (x, z) => x < -1 || (x < 3 && Math.abs(z) > 1) });
	const fim = await c.trabalhar(20);
	assert.ok(c.e.vida > 15 && c.explosoes.every((d) => d > 5), fim);
});

test("de onde quer que o creeper venha, a briga ao lado da casa acontece longe dela", async () => {
	const casa = { dimensao: "overworld", min: { x: -9, y: 64, z: -3 }, max: { x: -2, y: 68, z: 3 } }, perto: string[] = [];
	for (const [x, z] of [[9, 0], [6, 6], [2, 9], [6, -6], [2, -9]] as const) {
		const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: [["creeper", x, z]] }), [b] = c.bichos;
		c.guardados.set("protegidas", [casa]);
		const { respirar } = c.ctx;
		let menor = Infinity;
		(c.ctx as { respirar: Contexto["respirar"] }).respirar = async (ms) => {
			const r = await respirar(ms);
			// Só conta onde ele pode explodir: aceso, ou a ponto de acender.
			if (b!.vida > 0 && (b!.aceso || Math.hypot(b!.x - c.e.x, b!.z - c.e.z) < 3.5)) menor = Math.min(menor, Math.hypot(Math.max(casa.min.x - b!.x, 0, b!.x - casa.max.x - 1), Math.max(casa.min.z - b!.z, 0, b!.z - casa.max.z - 1)));
			return r;
		};
		const fim = await c.trabalhar(15);
		if (menor < 5) perto.push(`de (${x} ${z}): a ${menor.toFixed(1)}; ${fim}`);
	}
	assert.deepEqual(perto, []);
});

test("com a cabeça dentro das folhas o creeper o vê por baixo: não se dá por escondido, briga antes de ele explodir", async () => {
	const c = campo({ itens: ["iron_sword"], vestido: FERRO, monstros: [["creeper", 7, 0]], folha: (x, y, z) => y === 65 && Math.abs(x) <= 1 && Math.abs(z) <= 1 });
	const fim = await c.trabalhar(20);
	assert.ok(c.explosoes.every((d) => d > 6) && c.e.vida === 20 && vivos(c, "creeper") === 0, fim);
});

const ANEL: [string, number, number][] = [["zombie", 10, 0], ["creeper", 6, 10], ["zombie", -5, 9], ["skeleton", -12, 0], ["spider", -7, -11], ["zombie", 5, -9]];
test("cercado de longe e sem armadura: enterra-se já, com o anel ainda a oito blocos, em vez de correr para cima de alguém", async () => {
	const c = campo({ itens: ["stone_sword", "stone_pickaxe", "cobblestone"], monstros: ANEL, terra: true });
	await c.trabalhar(4);
	assert.ok((c.cavou[0] ?? 0) > 8, `começou a cavar com o mais perto a ${c.cavou[0]}; ${c.diario.join("; ")}`);
	// Um bloco ao lado segura a tampa: dois de fundo bastam.
	assert.ok(c.postos.size > 0, "escora");
});

test("com armadura e espada de ferro, dois zumbis e um esqueleto ao longe não são cerco: não larga o serviço", async () => {
	const c = campo({ itens: ["iron_sword", "stone_pickaxe", "cobblestone"], vestido: FERRO, monstros: [["zombie", 11, 0], ["zombie", -11, 0], ["skeleton", 0, 13]], terra: true });
	await c.trabalhar(1);
	assert.deepEqual([c.cavou.length, c.diario.length], [0, 0]);
});
