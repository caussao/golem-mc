import assert from "node:assert/strict";
import { test } from "node:test";
import { type Bloco, type Corpo, CorpoJusto, type Entidade, type Estado, type OpcoesIr, type Percepcao, type Pilha, type Pos, type Vista } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { type Contexto, Falha, SemPicareta, SemSaida } from "../src/contexto.ts";
import { daParaGarimpar, descerCavando, garimpar, subirCavando } from "../src/galeria.ts";
import { coletar } from "../src/minerar.ts";
import { irPara, lembrarSuperficie } from "../src/mover.ts";
import { proteger, protegerDoPerfil } from "../src/protegidas.ts";

const k = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const VAZIO = /^(air|water|lava|torch)$/;
const CAI = /^(gravel|sand)$/;

/** Pedra até a altura 63 e ar acima. Tem gravidade para ele e para o cascalho, e as teclas andam de verdade. */
class Mina {
	readonly mundo = new Map<string, string>();
	eu: Pos = { x: 0.5, y: 64, z: 0.5 };
	vida = 20;
	fome = 20;
	olhar: Pos = { x: 0, y: 0, z: 0 };
	mao = 0;
	itens: (Pilha | undefined)[] = [undefined, { espaco: 1, item: "stone_pickaxe", quantidade: 1, resistencia: 131, desgaste: 0 }, { espaco: 2, item: "stone_pickaxe", quantidade: 1, resistencia: 131, desgaste: 0 }];
	/** Cada bloco que ele quebrou, e onde estava. */
	cavou: { id: string; onde: Pos; de: Pos }[] = [];
	readonly vistas: Vista[] = [];
	readonly diario: string[] = [];
	readonly memoria = new Memoria(":memory:");
	aoQuebrar: (() => void) | undefined;
	/** Ferro espalhado em volta da altura 16, para onde quer que ele vá. */
	ferro = false;

	constructor() {
		for (const [item, n] of [["crafting_table", 1], ["stick", 8]] as const) this.dar(item, n);
	}
	#temFerro(x: number, y: number, z: number) { return this.ferro && (y === 16 || y === 17) && x % 5 === 0 && (z + y) % 4 === 0; }
	id(p: Pos): string { return this.mundo.get(k(p)) ?? (this.#temFerro(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)) ? "iron_ore" : undefined) ?? this.#camadas.get(Math.floor(p.y)) ?? (Math.floor(p.y) > 63 ? "air" : p.y < 0 ? "deepslate" : "stone"); }
	por(id: string, x: number, y: number, z: number): void { this.mundo.set(`${x},${y},${z}`, id); }
	/** Uma camada inteira, para ele topar com ela por qualquer lado que desça. */
	readonly #camadas = new Map<number, string>();
	camada(id: string, y: number): void { this.#camadas.set(y, id); }
	#passa(p: Pos) { return VAZIO.test(this.id(p)); }
	maiorQueda = 0;
	#cair(): void {
		const de = this.eu.y;
		while (this.#passa({ ...this.eu, y: this.eu.y - 1 }) && this.eu.y > -64) this.eu = { ...this.eu, y: this.eu.y - 1 };
		this.maiorQueda = Math.max(this.maiorQueda, de - this.eu.y);
		if (/lava/.test(this.id(this.eu))) this.vida = 0;
	}
	dar(item: string, n: number): void {
		const p = this.itens.find((x) => x?.item === item);
		if (p) p.quantidade += n;
		else {
			let s = 9;
			while (this.itens[s]) s++;
			this.itens[s] = { espaco: s, item, quantidade: n };
		}
	}
	tem(item: string): number { return this.itens.reduce((s, p) => s + (p?.item === item ? p.quantidade : 0), 0); }

	#queda: { ms: number; cair: () => void } | undefined;
	#passar(ms: number): void {
		if (!this.#queda || (this.#queda.ms -= ms) > 0) return;
		this.#queda.cair();
		this.#queda = undefined;
	}
	#quebrar(p: Pos): void {
		this.#passar(1000);
		const id = this.id(p);
		if (VAZIO.test(id)) return;
		this.cavou.push({ id, onde: { ...p }, de: { ...this.eu } });
		this.mundo.set(k(p), "air");
		// Como no jogo, o cascalho de cima leva uns 300 ms para chegar.
		this.#queda = { ms: 300, cair: () => {
			for (let y = Math.floor(p.y) + 1; CAI.test(this.id({ ...p, y })); y++) {
				this.mundo.set(k({ ...p, y: y - 1 }), this.id({ ...p, y }));
				this.mundo.set(k({ ...p, y }), "air");
			}
		} };
		const f = this.itens[this.mao];
		if (f?.resistencia && ++f.desgaste! >= f.resistencia) this.itens[this.mao] = undefined;
		this.dar(id === "stone" ? "cobblestone" : /iron_ore/.test(id) ? "raw_iron" : /coal_ore/.test(id) ? "coal" : id, 1);
		this.#cair();
		this.aoQuebrar?.();
	}
	/** Anda pelo que está aberto, subindo e descendo um bloco. Não cava. */
	#ir(ate: Pos, o: OpcoesIr = {}): boolean {
		const pe = { x: Math.floor(this.eu.x), y: Math.floor(this.eu.y), z: Math.floor(this.eu.z) };
		const vistos = new Set([k(pe)]);
		for (let fila = [pe]; fila.length > 0 && vistos.size < 20_000;) {
			const nova: Pos[] = [];
			for (const p of fila) {
				if (Math.hypot(p.x + 0.5 - ate.x, p.y - ate.y, p.z + 0.5 - ate.z) <= Math.max(0.7, o.alcance ?? 0)) {
					this.eu = { x: p.x + 0.5, y: p.y, z: p.z + 0.5 };
					return true;
				}
				for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) for (const y of [0, 1, -1]) {
					const q = { x: p.x + x, y: p.y + y, z: p.z + z };
					const alto = Math.max(p.y, q.y) + 1;
					if (vistos.has(k(q)) || !this.#passa(q) || !this.#passa({ ...q, y: alto }) || !this.#passa({ ...p, y: alto }) || this.#passa({ ...q, y: q.y - 1 })) continue;
					vistos.add(k(q));
					nova.push(q);
				}
			}
			fila = nova;
		}
		return false;
	}

	contexto(percepcao: Percepcao = "justo"): Contexto {
		const bloco = (p: Pos): Bloco => {
			const id = this.id(p);
			return { x: p.x, y: p.y, z: p.z, carregado: true, id, estado: id, ar: id === "air", altura: VAZIO.test(id) ? 0 : 1, dureza: id === "bedrock" ? -1 : id === "dirt" ? 0.5 : 1.5, melhorEspaco: 1, soltaItem: true };
		};
		const dentro: Partial<Corpo> = {
			estado: async () => ({ ...this.eu, vida: this.vida, vidaMaxima: 20, fome: this.fome, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: this.mao }) as Estado,
			vestido: async () => [],
			inventario: async () => this.itens.filter((p) => p !== undefined).map((p) => ({ ...p })),
			blocos: async (ps) => { assert.ok(ps.length <= 512); return ps.map(bloco); },
			varrer: async (raio, procurar = [], limite = 64) => {
				const eu = { x: Math.floor(this.eu.x), z: Math.floor(this.eu.z) };
				for (let x = eu.x - 24; x <= eu.x + 24; x++) for (let z = eu.z - 24; z <= eu.z + 24; z++) for (const y of [16, 17]) if (!this.mundo.has(`${x},${y},${z}`) && this.#temFerro(x, y, z)) this.por("iron_ore", x, y, z);
				const achados = [...this.mundo].filter(([, id]) => procurar.includes(id)).map(([c, id]) => { const [x, y, z] = c.split(",").map(Number) as [number, number, number]; return { x, y, z, id }; })
					.filter((b) => Math.abs(b.x - this.eu.x) < raio * 16 + 8 && Math.abs(b.z - this.eu.z) < raio * 16 + 8)
					.map((b) => ({ ...b, exposto: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([x, y, z]) => VAZIO.test(this.id({ x: b.x + x!, y: b.y + y!, z: b.z + z! }))) }))
					.sort((a, b) => Math.hypot(a.x - this.eu.x, a.y - this.eu.y, a.z - this.eu.z) - Math.hypot(b.x - this.eu.x, b.y - this.eu.y, b.z - this.eu.z));
				return { dimensao: "overworld", raio, pedacos: [{ cx: 0, cz: 0, y: 64, bioma: "plains", contagem: {} }], pontos: [], achados: achados.slice(0, limite) };
			},
			entidades: async (): Promise<Entidade[]> => [],
			ir: async (p, o) => this.#ir(p, o),
			navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }),
			parar: async () => {}, pararDeQuebrar: async () => {}, fechar: async () => {}, abrir: async () => {},
			olhar: async (p) => { this.olhar = p; },
			teclas: async (t) => {
				if (!t.frente) return;
				const para = { x: Math.floor(this.olhar.x) + 0.5, y: this.eu.y, z: Math.floor(this.olhar.z) + 0.5 };
				if (t.pular && !this.#passa(para) && this.#passa({ ...this.eu, y: this.eu.y + 2 })) para.y++;
				if (this.#passa(para) && this.#passa({ ...para, y: para.y + 1 })) { this.eu = para; this.#cair(); }
			},
			quebrar: async (p) => this.#quebrar(p),
			colocar: async (p, e) => {
				const pilha = this.itens[this.mao];
				if (!this.#passa(p) || pilha?.item !== e) return { aceito: false, motivo: "não cabe" };
				if (--pilha.quantidade === 0) this.itens[this.mao] = undefined;
				this.mundo.set(k(p), e);
				return { aceito: true, motivo: "" };
			},
			selecionar: async (s) => { this.mao = s; },
			largar: async (s) => { this.itens[s] = undefined; },
			trocar: async (a, b) => {
				[this.itens[a], this.itens[b]] = [this.itens[b], this.itens[a]];
				for (const s of [a, b]) if (this.itens[s]) this.itens[s] = { ...this.itens[s], espaco: s };
			},
		};
		const corpo = new CorpoJusto(dentro as Corpo, { percepcao, aoVer: (v) => this.vistas.push(v) });
		this.memoria.soVisto = percepcao === "justo";
		return {
			corpo, memoria: this.memoria, jogo: new Jogo([], new Map(["stone", "deepslate", "iron_ore", "coal_ore"].map((b) => [b, "pickaxe"])), new Map()), evitar: new Map(), procura: { item: "", vezes: 0 },
			registrar: (t) => { this.diario.push(t); if (process.env.VER) process.stderr.write(`${Date.now() % 1e6} ${t}\n`); }, respirar: (ms = 100) => new Promise((r) => { this.#passar(ms); setImmediate(r, false); }),
		};
	}
	/** Não cavou o chão em que pisava. */
	semCavarParaBaixo(): void {
		for (const c of this.cavou) assert.ok(!(k(c.onde) === k({ ...c.de, y: c.de.y - 1 })), `cavou sob os pés em ${k(c.onde)}`);
	}
}
const FERRO = ["iron_ore", "deepslate_iron_ore"];

test("sabe o que dá para garimpar", () => {
	assert.deepEqual([daParaGarimpar("overworld", FERRO), daParaGarimpar("overworld", ["emerald_ore"]), daParaGarimpar("overworld", ["stone"]), daParaGarimpar("the_nether", FERRO)], [true, false, false, false]);
});

test("desce em escada, abre o corredor e acha o ferro que ninguém via", async () => {
	const m = new Mina();
	m.ferro = true;
	const ctx = m.contexto();
	assert.equal(await garimpar(ctx, FERRO, new Set()), true);
	m.semCavarParaBaixo();
	assert.ok(m.vistas.some((v) => v.id === "iron_ore"));
	// Achou perto do nível certo, e a escada tem uma saída a pé até em cima.
	assert.ok(m.eu.y <= 20 && m.eu.y >= 14, `altura ${m.eu.y}`);
	assert.equal(await ctx.corpo.ir({ x: 0.5, y: 64, z: 0.5 }, { cavar: false }), true);
	m.memoria.fechar();
});

test("coletar sem raio-X: só escolhe minério depois de vê-lo", async () => {
	const m = new Mina();
	m.ferro = true;
	const ctx = m.contexto();
	for (let i = 0; i < 20 && m.tem("raw_iron") < 3; i++) await coletar(ctx, "raw_iron", 3 - m.tem("raw_iron"), FERRO);
	assert.ok(m.tem("raw_iron") >= 3);
	assert.ok(m.diario.some((l) => l.includes("desço até a altura 16")));
	const escolhidos = m.diario.filter((l) => l.startsWith("indo até iron_ore")).map((l) => /\((.+?)\)/.exec(l)![1]!.replaceAll(" ", ","));
	for (const c of escolhidos) assert.ok(m.vistas.some((v) => k(v) === c), `${c} foi escolhido sem ter sido visto`);
	m.semCavarParaBaixo();
	m.memoria.fechar();
});

test("com raio-X ele vai direto, sem galeria", async () => {
	const m = new Mina();
	m.por("iron_ore", 2, 62, 0);
	const ctx = m.contexto("total");
	await coletar(ctx, "raw_iron", 1, FERRO);
	assert.equal(m.tem("raw_iron"), 1);
	assert.ok(!m.diario.some((l) => l.includes("desço")));
	m.memoria.fechar();
});

for (const liquido of ["lava", "water"]) test(`não abre parede com ${liquido} atrás`, async () => {
	const m = new Mina();
	m.camada(liquido, 40);
	m.camada("stone", 41);
	const ctx = m.contexto();
	await garimpar(ctx, FERRO, new Set(), 1_500).catch((x) => assert.ok(x instanceof SemSaida));
	assert.ok(m.cavou.length > 20);
	assert.ok(m.cavou.every((c) => c.onde.y > 41), "encostou no líquido");
	assert.equal(m.vida, 20);
	m.memoria.fechar();
});

test("tira o cascalho que cai e não cai em caverna", async () => {
	const m = new Mina();
	for (const y of [50, 51, 52]) m.camada("gravel", y);
	for (const y of [36, 37, 38, 39, 40]) m.camada("air", y);
	const ctx = m.contexto();
	m.itens[1]!.resistencia = 1e6;
	let fundo = 64;
	m.aoQuebrar = () => { fundo = Math.min(fundo, m.eu.y); };
	await garimpar(ctx, FERRO, new Set(), 1_000).catch((x) => assert.ok(x instanceof SemSaida));
	assert.ok(fundo <= 17, `só desceu até ${fundo}`);
	assert.ok(m.maiorQueda <= 1, `caiu ${m.maiorQueda}`);
	m.semCavarParaBaixo();
	m.memoria.fechar();
});

test("para com a picareta no fim e volta para cima", async () => {
	const m = new Mina();
	m.itens[1]!.desgaste = 131 - 40;
	m.itens[2]!.desgaste = 131 - 30;
	const ctx = m.contexto();
	assert.equal(await garimpar(ctx, FERRO, new Set()), false);
	assert.ok(m.itens.filter((p) => p?.item === "stone_pickaxe").length >= 1);
	assert.ok(m.eu.y > 60, `ficou em ${m.eu.y}`);
	m.memoria.fechar();
});

test("com pouca vida não insiste", async () => {
	const m = new Mina();
	m.aoQuebrar = () => { if (m.cavou.length === 30) { m.vida = 4; m.fome = 10; } };
	await assert.rejects(garimpar(m.contexto(), FERRO, new Set()), Falha);
	assert.ok(m.cavou.length < 60);
	m.memoria.fechar();
});

test("não entra em área proibida", async () => {
	const m = new Mina();
	protegerDoPerfil(m.memoria, [{ dono: "Ana", dimensao: "overworld", min: { x: 6, y: -64, z: -9999 }, max: { x: 9999, y: 320, z: 9999 } }, { dono: "Ana", dimensao: "overworld", min: { x: -9999, y: -64, z: 14 }, max: { x: 5, y: 320, z: 9999 } }]);
	// Dez blocos de folga é onde ele começa; daí em diante cada passo confere.
	m.eu = { x: -20.5, y: 64, z: -10.5 };
	await garimpar(m.contexto(), FERRO, new Set(), 3_000).catch((x) => assert.ok(x instanceof SemSaida));
	assert.ok(m.cavou.length > 20);
	assert.ok(m.cavou.every((c) => c.onde.x < 6 && c.onde.z < 14));
	m.memoria.fechar();
});

test("continua a mesma galeria na visita seguinte", async () => {
	const m = new Mina();
	m.itens[1]!.resistencia = 1e6;
	const ctx = m.contexto();
	assert.equal(await garimpar(ctx, FERRO, new Set(), 700), false);
	const parou = { ...m.eu };
	const antes = m.cavou.length;
	assert.equal(await garimpar(ctx, FERRO, new Set(), 700), false);
	assert.ok(m.diario.filter((l) => l.startsWith("desço") || l.startsWith("continuo")).length === 2);
	assert.ok(Math.hypot(m.cavou[antes]!.onde.x - parou.x, m.cavou[antes]!.onde.z - parou.z) < 10);
	m.memoria.fechar();
});

for (const recusa of [true, false]) test(`rodando por cima do minério sem descer (${recusa ? "o navegador recusa ir direto" : "diz que vai e não vai"}): em pouco tempo cava a escada até ele`, async (t) => {
	const m = new Mina();
	m.eu = { x: 0.5, y: 64, z: 0.5 };
	m.itens = [{ item: "iron_pickaxe", quantidade: 1, espaco: 0 }];
	const ctx = m.contexto();
	lembrarSuperficie("overworld", 0, 0, 64);
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
	let porCima = 0;
	const { ir } = ctx.corpo;
	let lado = 1;
	// Cada trecho dá certo, em um lugar de cima diferente, e nenhum desce.
	ctx.corpo.ir = async (p, o) => {
		// Lá de baixo ele abre sozinho o que falta de pedra.
		if (m.eu.y < 56 && p.y === 52) { m.eu = { x: p.x + 0.5, y: p.y, z: p.z + 0.5 }; return true; }
		// O degrau que ele mesmo cavou, ele desce.
		if (m.eu.y < 60 || Math.hypot(p.x - m.eu.x, p.y - m.eu.y, p.z - m.eu.z) < 3) return ir.call(ctx.corpo, p, o);
		if (p.y < 60 && recusa) return false;
		porCima++;
		t.mock.timers.tick(4000);
		m.eu = { x: 4.5 + 2 * lado, y: 64, z: 9 * (lado = -lado) + 0.5 };
		return true;
	};
	await irPara(ctx, { x: 12, y: 52, z: 0 }).catch((x) => m.diario.push(String(x)));
	assert.ok(m.diario.some((l) => l.startsWith("desço cavando de")), m.diario.join("; "));
	assert.ok(porCima <= 8, `${porCima} trechos por cima; ${m.diario.join("; ")}`);
	assert.ok(m.eu.y < 60, JSON.stringify(m.eu));
	m.memoria.fechar();
});

test("fechado no chão embaixo da própria obra: sai de lado e sobe fora dela, sem abrir o piso", async () => {
	const m = new Mina();
	m.eu = { x: 0.5, y: 60, z: 0.5 };
	m.por("air", 0, 60, 0);
	m.por("air", 0, 61, 0);
	m.itens = [];
	const ctx = m.contexto();
	proteger(ctx, { dimensao: "overworld", min: { x: -3, y: 63, z: -4 }, max: { x: 8, y: 67, z: 6 } });
	for (let x = -40; x <= 40; x += 8) for (let z = -40; z <= 40; z += 8) lembrarSuperficie("overworld", x, z, 64);
	const { ir } = ctx.corpo;
	// Embaixo da terra o navegador só anda cavando, e no mesmo nível.
	ctx.corpo.ir = async (p, o) => m.eu.y >= 63 ? ir.call(ctx.corpo, p, o) : o?.cavar !== false && Math.abs(p.y - m.eu.y) < 0.5 ? (m.eu = { x: Math.floor(p.x) + 0.5, y: m.eu.y, z: Math.floor(p.z) + 0.5 }, true) : false;
	await irPara(ctx, { x: -3.5, y: 64, z: 0.5 });
	assert.ok(m.diario.some((l) => l.startsWith("estou embaixo da obra")), m.diario.join("; "));
	assert.ok(Math.hypot(m.eu.x + 3.5, m.eu.z - 0.5) < 3 && m.eu.y >= 63, `${m.eu.x} ${m.eu.y} ${m.eu.z}`);
	assert.ok(m.cavou.length > 0 && m.cavou.every(({ onde: c }) => !(c.x >= -3 && c.x <= 8 && c.z >= -4 && c.z <= 6 && c.y >= 63)), "o piso da obra ficou inteiro");
	m.memoria.fechar();
});

test("fechado no chão ao lado de uma obra, com o caminho entrando nela: abre por cima em vez de cavar para o fundo", async () => {
	const m = new Mina();
	m.eu = { x: 0.5, y: 61, z: 0.5 };
	m.por("air", 0, 61, 0);
	m.por("air", 0, 62, 0);
	const ctx = m.contexto();
	proteger(ctx, { dimensao: "overworld", min: { x: 9, y: 64, z: -4 }, max: { x: 17, y: 68, z: 6 } });
	for (let x = -40; x <= 40; x += 8) for (let z = -40; z <= 40; z += 8) lembrarSuperficie("overworld", x, z, 64);
	const { ir } = ctx.corpo;
	// Sem poder cavar, de dentro da terra o navegador não vai a lugar nenhum.
	ctx.corpo.ir = async (p, o) => m.eu.y >= 63 ? ir.call(ctx.corpo, p, o) : false;
	await irPara(ctx, { x: 12.5, y: 64, z: 0.5 });
	assert.ok(m.diario.some((l) => l.startsWith("fechado perto de uma obra")), m.diario.join("; "));
	assert.ok(m.eu.x > 9 && m.eu.y >= 64, `${m.eu.x} ${m.eu.y} ${m.eu.z}`);
	assert.ok(m.cavou.every(({ onde: c }) => c.y >= 61), "não desceu");
	m.memoria.fechar();
});

test("no fundo do túnel o navegador não acha a saída: sobe em escada na direção do lugar, e de lá segue andando", async () => {
	const m = new Mina();
	m.eu = { x: 0.5, y: 50, z: 0.5 };
	m.por("air", 0, 50, 0);
	m.por("air", 0, 51, 0);
	m.itens = [];
	const ctx = m.contexto();
	const destino = { x: 30.5, y: 64, z: 0.5 };
	lembrarSuperficie("overworld", 0, 0, 64);
	const { ir } = ctx.corpo;
	let deBaixo = 0;
	ctx.corpo.ir = async (p, o) => m.eu.y < 63 ? (deBaixo++, false) : ir.call(ctx.corpo, p, o);
	await irPara(ctx, destino);
	assert.ok(m.diario.some((l) => l.startsWith("subo cavando de")), m.diario.join("; "));
	assert.ok(Math.hypot(m.eu.x - destino.x, m.eu.z - destino.z) < 3);
	assert.ok(m.cavou.every((c) => c.onde.x >= 0 && c.onde.x <= 16), "a escada vai para o lado do destino");
	assert.ok(deBaixo <= 40, `${deBaixo} tentativas de baixo`);
	m.memoria.fechar();
});

test("preso no fundo e sem /kill, abre uma escada para cima", async () => {
	const m = new Mina();
	m.eu = { x: 0.5, y: 20, z: 0.5 };
	m.por("air", 0, 20, 0);
	m.por("air", 0, 21, 0);
	m.itens = [];
	assert.equal(await subirCavando(m.contexto(), 12), true);
	assert.equal(m.eu.y, 32);
	m.semCavarParaBaixo();
	// Com lava dos dois lados de cima, não abre e diz que não deu.
	const l = new Mina();
	l.eu = { x: 0.5, y: 20, z: 0.5 };
	l.por("air", 0, 20, 0);
	l.por("air", 0, 21, 0);
	l.camada("lava", 23);
	assert.equal(await subirCavando(l.contexto(), 12), false);
	assert.equal(l.cavou.length, 0);
	m.memoria.fechar();
	l.memoria.fechar();
});

test("degrau no ar, sem nada ao lado: põe antes o de baixo, que se apoia no chão em que está", async () => {
	const m = new Mina();
	// Uma laje de um bloco de espessura no meio do vazio, e o degrau de cima no ar.
	for (let y = 10; y <= 40; y++) m.camada("air", y);
	m.por("stone", 0, 20, 0);
	m.eu = { x: 0.5, y: 21, z: 0.5 };
	m.dar("cobblestone", 32);
	const ctx = m.contexto(), recusas: string[] = [];
	const { colocar } = ctx.corpo;
	ctx.corpo.colocar = async (p, e) => {
		const apoio = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([x, y, z]) => m.id({ x: p.x + x!, y: p.y + y!, z: p.z + z! }) !== "air");
		if (apoio) return colocar.call(ctx.corpo, p, e);
		recusas.push(JSON.stringify(p));
		return { aceito: false, motivo: "NO_SUPPORT" };
	};
	assert.equal(await subirCavando(ctx, 5, { x: 20, y: 40, z: 0 }), true, m.diario.join("; "));
	assert.deepEqual(recusas, []);
	assert.equal(m.eu.y, 26);
	m.memoria.fechar();
});

test("sem picareta, tenta fazer uma antes de subir; depois de desviar de um vão, volta a mirar o destino", async () => {
	const m = new Mina();
	m.eu = { x: 0.5, y: 20, z: 0.5 };
	m.por("air", 0, 20, 0);
	m.por("air", 0, 21, 0);
	m.itens = m.itens.map((p) => (p?.item.endsWith("_pickaxe") ? undefined : p));
	m.dar("cobblestone", 64);
	// Lava no segundo degrau a leste: por ali não abre.
	m.por("lava", 3, 23, 0);
	const ctx = m.contexto(), pedidas: string[] = [];
	ctx.jogo.receitasDe = (item) => (pedidas.push(item), []);
	assert.equal(await subirCavando(ctx, 16, { x: 14, y: 40, z: 0 }, true), true, m.diario.join("; "));
	assert.equal(m.diario.filter((l) => /preso em .* sem picareta: abro a saída na mão/.test(l)).length, 1, "na mão, só dizendo");
	assert.deepEqual(pedidas, ["stone_pickaxe", "wooden_pickaxe"], "uma vez só: se não deu, não tenta a cada degrau");
	assert.ok(m.eu.x > 8, `parou em x ${m.eu.x}`);
	m.memoria.fechar();
});

/** Sem picareta e sem com que fazer uma. */
function deMaosVazias(y = 64): Mina {
	const m = new Mina();
	m.eu = { x: 0.5, y, z: 0.5 };
	m.itens = [];
	return m;
}

test("sem picareta não abre escada na pedra: devolve o que falta, sem dar um golpe", async () => {
	const m = deMaosVazias();
	await assert.rejects(descerCavando(m.contexto(), { x: 10, y: 40, z: 0 }), (x) => x instanceof SemPicareta && /^preciso de uma picareta para descer até \(10 40 0\)/.test(x.message));
	// Para cima, com saída por outro lado, também não.
	const s = deMaosVazias(20);
	for (let x = 0; x < 6; x++) for (const y of [20, 21]) s.por("air", x, y, 0);
	await assert.rejects(subirCavando(s.contexto(), 12, { x: 14, y: 40, z: 0 }), (x) => x instanceof SemPicareta && /para subir até/.test(x.message));
	assert.deepEqual([m.cavou.length, s.cavou.length], [0, 0]);
	m.memoria.fechar();
	s.memoria.fechar();
});

test("a escada diz a altura que falta a cada meio minuto, e larga o lado que não anda", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
	const noRelogio = (m: Mina) => {
		const ctx = m.contexto(), { respirar } = ctx;
		return Object.assign(ctx, { respirar: (ms = 100) => { t.mock.timers.tick(ms); return respirar(ms); } });
	};
	for (const sobe of [true, false]) {
		const m = new Mina(), destino = { x: 14, y: sobe ? 32 : 8, z: 0 };
		m.eu = { x: 0.5, y: 20, z: 0.5 };
		for (const y of [20, 21]) m.por("air", 0, y, 0);
		m.aoQuebrar = () => t.mock.timers.tick(6_000);
		const partiu = Date.now();
		assert.equal(sobe ? await subirCavando(noRelogio(m), 12, destino) : await descerCavando(noRelogio(m), destino), true, m.diario.join("; "));
		const contas = m.diario.filter((l) => /cavando: estou na altura \d+, faltam \d+$/.test(l));
		if (!sobe) assert.ok(Date.now() - partiu < 90_000, "quem pediu a descida tem prazo: ela volta com um minuto");
		assert.ok(contas.length >= (sobe ? 2 : 1), `${sobe}: ${m.diario.join("; ")}`);
		m.memoria.fechar();
		// Nenhum bloco cede: dois lados bastam para saber, e o alarme de quem não muda nada toca com um minuto.
		const p = new Mina(), ctx = noRelogio(p), comecou = Date.now(), golpes = new Set<string>();
		p.eu = { x: 0.5, y: 20, z: 0.5 };
		for (const y of [20, 21]) p.por("air", 0, y, 0);
		ctx.corpo.quebrar = async (b) => { golpes.add(`${b.x},${b.z}`); t.mock.timers.tick(6_000); };
		assert.equal(sobe ? await subirCavando(ctx, 12, destino) : await descerCavando(ctx, destino), false);
		assert.ok(Date.now() - comecou < 60_000, `${sobe}: ${(Date.now() - comecou) / 1000} s`);
		assert.ok(p.diario.some((l) => l.includes("sem ganhar altura há")) && golpes.size > 0, p.diario.join("; "));
		p.memoria.fechar();
	}
});

test("sem picareta desce pela terra, e para onde ela vira pedra", async () => {
	const m = deMaosVazias();
	for (let y = 56; y <= 63; y++) m.camada("dirt", y);
	assert.equal(await descerCavando(m.contexto(), { x: 10, y: 58, z: 0 }), true, m.diario.join("; "));
	assert.equal(m.eu.y, 58);
	await assert.rejects(descerCavando(m.contexto(), { x: 10, y: 40, z: 0 }), SemPicareta);
	assert.ok(m.cavou.every((c) => c.id === "dirt"), "não bateu na pedra");
	m.memoria.fechar();
	// Terra funda: daqui não se vê a pedra que está dez degraus abaixo.
	const f = deMaosVazias();
	for (let y = 52; y <= 63; y++) f.camada("dirt", y);
	await assert.rejects(descerCavando(f.contexto(), { x: 20, y: 40, z: 0 }), SemPicareta);
	assert.ok(f.eu.y < 56 && f.cavou.every((c) => c.id === "dirt"), `parou em ${f.eu.y}`);
	f.memoria.fechar();
	// Em cima da pedra, com terra ao lado: anda até ela.
	const l = deMaosVazias();
	for (let x = -30; x <= 30; x++) for (let z = 3; z <= 30; z++) for (let y = 50; y <= 63; y++) l.por("dirt", x, y, z);
	assert.equal(await descerCavando(l.contexto(), { x: 10, y: 58, z: 0 }), true, l.diario.join("; "));
	assert.ok(l.eu.y <= 60 && l.cavou.every((c) => c.id === "dirt"));
	l.memoria.fechar();
});

test("com madeira na mochila e nenhum pedregulho, faz a de madeira antes de descer", async () => {
	const m = deMaosVazias(), ctx = m.contexto();
	m.dar("oak_planks", 3);
	const pedidas: string[] = [];
	ctx.jogo.receitasDe = (item) => (pedidas.push(item), []);
	await assert.rejects(descerCavando(ctx, { x: 10, y: 40, z: 0 }), SemPicareta);
	assert.deepEqual(pedidas, ["stone_pickaxe", "wooden_pickaxe"]);
	m.memoria.fechar();
});

test("sem picareta, quem vai a pé diz o que faltou; preso na pedra, aí sim abre na mão", async () => {
	const m = deMaosVazias();
	await assert.rejects(irPara(m.contexto(), { x: 10.5, y: 40, z: 0.5 }, { alcance: 1.2, prazo: 20 }), (x) => x instanceof SemPicareta && /preciso de uma picareta/.test(x.message));
	assert.equal(m.cavou.length, 0);
	assert.equal(m.diario.filter((l) => l.includes("tento chegar andando")).length, 1, m.diario.join("; "));
	const p = deMaosVazias(20);
	for (const y of [20, 21]) p.por("air", 0, y, 0);
	lembrarSuperficie("overworld", 0, 0, 64);
	await irPara(p.contexto(), { x: 14.5, y: 32, z: 0.5 }, { alcance: 16, prazo: 60 }).catch(() => {});
	assert.ok(p.cavou.length > 0 && p.diario.some((l) => l.includes("abro a saída na mão")), p.diario.join("; "));
	m.memoria.fechar();
	p.memoria.fechar();
});

/** A um passo vale o degrau que ele cavou; mais longe, o que o caso manda. */
const comNavegador = (m: Mina, ctx: Contexto, longe: (p: Pos) => boolean) => {
	const { ir } = ctx.corpo;
	ctx.corpo.ir = async (p, o) => (Math.hypot(p.x - m.eu.x, p.y - m.eu.y, p.z - m.eu.z) < 2 ? ir.call(ctx.corpo, p, o) : longe(p));
};

test("fornalha quatro blocos abaixo, e do pé da escada não se chega a ela: não abre a mesma escada cinco vezes", async () => {
	const m = new Mina(), ctx = m.contexto(), forno = { x: 2, y: 60, z: 0 };
	// O navegador acha o caminho de volta para cima, e nunca o da fornalha.
	comNavegador(m, ctx, () => { m.eu = { x: 0.5, y: 64, z: 0.5 }; return false; });
	const escadas = () => m.diario.filter((l) => l.startsWith("desço cavando de")).length;
	await assert.rejects(irPara(ctx, forno, { alcance: 0.5, prazo: 100 }), /já desci cavando/);
	assert.equal(escadas(), 1, m.diario.join("\n"));
	// A ida seguinte lembra.
	await assert.rejects(irPara(ctx, forno, { alcance: 0.5, prazo: 100 }), SemSaida);
	assert.equal(escadas(), 1, m.diario.join("\n"));
	m.memoria.fechar();
});

test("na ponta de um morro, rodando sem se aproximar: desce por dentro dele, em vez de voltar sempre ao mesmo ponto", async () => {
	const m = new Mina(), ctx = m.contexto(), longe = { x: 8, y: 52, z: -77 };
	let voltas = 0;
	comNavegador(m, ctx, (p) => {
		// Do alto, cada trecho dá certo e o deixa em outro ponto da mesma ponta.
		m.eu = m.eu.y < 58 ? { ...p } : { x: 0.5 + (++voltas % 2) * 3, y: 64, z: 0.5 };
		return true;
	});
	await irPara(ctx, longe);
	assert.ok(Math.hypot(m.eu.x - longe.x, m.eu.z - longe.z) < 4);
	assert.equal(m.diario.filter((l) => l.includes("desço por dentro do morro")).length, 1, m.diario.join("\n"));
	m.memoria.fechar();
});

test("destino enterrado e nenhuma picareta: o navegador não sai abrindo pedra com a mão", async () => {
	const m = deMaosVazias(), ctx = m.contexto(), { ir } = ctx.corpo;
	for (let x = -40; x <= 40; x += 8) for (let z = -40; z <= 40; z += 8) lembrarSuperficie("overworld", x, z, 64);
	let naMao = 0;
	ctx.corpo.ir = async (p, o) => { if (o?.cavar !== false && Math.hypot(p.x - m.eu.x, p.y - m.eu.y, p.z - m.eu.z) >= 2) naMao++; return ir.call(ctx.corpo, p, o); };
	await assert.rejects(irPara(ctx, { x: 0.5, y: 50, z: 4.5 }, { prazo: 30 }), SemPicareta);
	assert.equal(naMao, 0);
	assert.equal(m.cavou.filter((c) => c.id === "stone").length, 0);
	m.memoria.fechar();
});
