import { itemDe, lerEstado, outraMetade, PASSO, type Rumo } from "@golem/construcao";
import type { Bloco, Corpo, Estado, OpcoesIr, Pilha, Pos } from "@golem/corpo";
import type { Contexto } from "../src/contexto.ts";
import { BLOCOS_COMUNS } from "../src/inventario.ts";

const k = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const PLANTA = /^(short_grass|snow|water|wheat|carrots|potatoes|beetroots)$|torch$|carpet$/;
const altura = (e: string) => {
	const { id, props } = lerEstado(e);
	if (id === "air" || PLANTA.test(id) || id === "ladder") return id === "ladder" ? 1 : 0;
	if (id.endsWith("_slab") && props.type === "bottom") return 0.5;
	return /_fence$|_wall$/.test(id) ? 1.5 : 1;
};

/** Como o jogo põe um baú: ao lado de outro simples, virado para o mesmo lado, os dois viram um duplo. `undefined`: nenhum clique dá o que se pediu. */
export function porBauNoMundo(mundo: Map<string, string>, p: Pos, estado: string): string | undefined {
	const { props } = lerEstado(estado), facing = props.facing;
	if (!facing) {
		mundo.set(k(p), estado);
		return estado;
	}
	for (const type of ["left", "right"] as const) {
		const quero: string = `chest[facing=${facing},type=${type}]`, outra: Pos = outraMetade(p, quero)!;
		if (!/^chest\[/.test(mundo.get(k(outra)) ?? "") || lerEstado(mundo.get(k(outra))!).props.facing !== facing || /type=(left|right)/.test(mundo.get(k(outra))!)) continue;
		if (props.type && props.type !== type) continue;
		mundo.set(k(p), quero);
		mundo.set(k(outra), `chest[facing=${facing},type=${type === "left" ? "right" : "left"}]`);
		return quero;
	}
	if (props.type && props.type !== "single") return undefined;
	mundo.set(k(p), `chest[facing=${facing},type=single]`);
	return mundo.get(k(p));
}
/** Sem uma das metades, a outra volta a ser um baú simples. */
export function tirarBauDoMundo(mundo: Map<string, string>, p: Pos): void {
	const outra = outraMetade(p, mundo.get(k(p)) ?? "");
	if (outra && mundo.has(k(outra))) mundo.set(k(outra), mundo.get(k(outra))!.replace(/type=\w+/, "type=single"));
	mundo.set(k(p), "air");
}

/** Um Minecraft de papel: terreno, inventário e as regras de pôr bloco que importam para erguer uma casa. */
export class MundoFalso {
	readonly mundo: Map<string, string>;
	readonly itens = new Map<string, number>();
	readonly barra: (string | undefined)[] = [];
	eu: Pos;
	mao = 0;
	/** Com escudo na outra mão, o machado só descasca agachado. */
	escudo = false;
	#agachado = false;
	/** Quantas vezes precisou cavar para sair de onde estava. */
	soltou = 0;
	postos = 0;
	passos = 0;
	recusas: string[] = [];
	/** Para onde ele olha. */
	mira: Pos = { x: 0, y: 0, z: 0 };
	readonly #chao: (x: number, z: number) => number;
	readonly #guardado = new Map<string, unknown>();

	/** Com o mesmo `mundo`, dois deles mexem no mesmo lugar. */
	constructor(eu: Pos, chao: (x: number, z: number) => number = () => 63, mundo = new Map<string, string>()) {
		this.mundo = mundo;
		this.eu = eu;
		this.#chao = chao;
	}

	estado(p: Pos): string {
		const y = this.#chao(Math.floor(p.x), Math.floor(p.z));
		return this.mundo.get(k(p)) ?? (p.y > y ? "air" : p.y === y ? "grass_block" : "dirt");
	}
	dar(itens: Iterable<readonly [string, number]>): void {
		for (const [i, n] of itens) this.itens.set(i, (this.itens.get(i) ?? 0) + n);
	}

	#passa(p: Pos) {
		const e = this.estado(p);
		return altura(e) <= 0.2 || /_door|_gate|ladder/.test(e);
	}
	#chaoEm(p: Pos) {
		const e = this.estado(p);
		return altura(e) > 0.2 && altura(e) <= 1 && !/_door|_gate|ladder/.test(e);
	}
	#fica(p: Pos) {
		return this.#passa(p) && this.#passa({ ...p, y: p.y + 1 }) && (this.#chaoEm({ ...p, y: p.y - 1 }) || this.estado(p).startsWith("ladder"));
	}

	/** Passos até o primeiro lugar a no máximo `alcance` de `ate`, e qual é. */
	#caminho(ate: Pos, alcance: number): { n: number; p: Pos } | undefined {
		const pe = { x: Math.floor(this.eu.x), y: Math.floor(this.eu.y), z: Math.floor(this.eu.z) };
		const vistos = new Map([[k(pe), 0]]);
		for (let fila = [pe]; fila.length > 0 && vistos.size < 20_000;) {
			const nova: Pos[] = [];
			for (const p of fila) {
				if (Math.hypot(p.x - ate.x, p.y - ate.y, p.z - ate.z) <= alcance) return { n: vistos.get(k(p))!, p };
				const ir = (q: Pos) => { if (!vistos.has(k(q))) { vistos.set(k(q), vistos.get(k(p))! + 1); nova.push(q); } };
				for (const dy of [1, -1]) {
					const q = { ...p, y: p.y + dy };
					if (this.estado(q).startsWith("ladder") && this.#fica(q)) ir(q);
				}
				for (const r of ["north", "south", "east", "west"] as Rumo[]) {
					const h = { x: p.x + PASSO[r].x, y: p.y, z: p.z + PASSO[r].z };
					const cima = { ...h, y: h.y + 1 };
					if (this.#fica(h)) ir(h);
					else if (this.#passa(h) && this.#passa(cima)) {
						for (let d = 1; d <= 3; d++) {
							const q = { ...h, y: h.y - d };
							if (this.#fica(q)) { ir(q); break; }
							if (!this.#passa(q)) break;
						}
					} else if (this.#passa({ ...p, y: p.y + 2 }) && this.#fica(cima)) ir(cima);
				}
			}
			fila = nova;
		}
		return undefined;
	}

	#ir(ate: Pos, o: OpcoesIr = {}): boolean {
		let pe = { x: Math.floor(ate.x), y: Math.floor(ate.y), z: Math.floor(ate.z) };
		const chegar = (n: number) => {
			this.passos += n;
			this.postos++;
			this.eu = { x: pe.x + 0.5, y: pe.y, z: pe.z + 0.5 };
			return true;
		};
		const achou = this.#caminho(pe, o.alcance && o.alcance >= 1 ? o.alcance : 0);
		if (achou && !this.estado(achou.p).startsWith("ladder")) {
			pe = achou.p;
			return chegar(achou.n);
		}
		if (o.empilhar) {
			// Sobe da coluna em que já está.
			if (Math.floor(this.eu.x) === pe.x && Math.floor(this.eu.z) === pe.z && pe.y > this.eu.y) {
				for (let y = Math.floor(this.eu.y); y < pe.y; y++) {
					const item = this.barra.find((i) => i && BLOCOS_COMUNS.includes(i) && (this.itens.get(i) ?? 0) > 0);
					if (!item || !this.#passa({ ...pe, y: y + 2 })) return false;
					this.itens.set(item, this.itens.get(item)! - 1);
					this.mundo.set(k({ ...pe, y }), item);
				}
				return chegar((pe.y - this.eu.y) * 4);
			}
		}
		if (!o.cavar) return false;
		this.soltou++;
		return chegar(20);
	}

	#por(p: Pos, estado: string): { aceito: boolean; motivo: string } {
		const nao = (motivo: string) => { this.recusas.push(`${estado} em ${k(p)}: ${motivo}`); return { aceito: false, motivo }; };
		if (/^stripped_|open=true/.test(estado)) return nao("não sai assim da mão");
		const { id, props } = lerEstado(estado);
		const { item } = itemDe(estado);
		if (this.barra[this.mao] !== item || !this.itens.get(item)) return nao(`na mão há ${this.barra[this.mao]}`);
		if (!/^(air|short_grass|snow|water)(\[|$)/.test(this.estado(p))) return nao("ocupado");
		const corpo = { x: this.eu.x, y: this.eu.y, z: this.eu.z };
		if (altura(estado) > 0 && Math.abs(p.x + 0.5 - corpo.x) < 0.8 && Math.abs(p.z + 0.5 - corpo.z) < 0.8 && p.y + 1 > corpo.y && p.y < corpo.y + 1.8) return nao("o corpo está no lugar");
		const faces = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].filter(([x, y, z]) => {
			const v = { x: p.x + x!, y: p.y + y!, z: p.z + z! };
			const e = this.estado(v);
			if (/^(air|short_grass|snow|water)$/.test(e) || /_door|_bed|chest|barrel|furnace|crafting_table|trapdoor|_gate/.test(e)) return false;
			if (Math.hypot(...(["x", "y", "z"] as const).map((c) => Math.max(v[c] - (corpo[c] + (c === "y" ? 1.62 : 0)), 0, corpo[c] + (c === "y" ? 1.62 : 0) - v[c] - 1))) > 5.5) return false;
			// Do lado de uma laje só se clica na metade em que ela está: no jogo, a de baixo não se encosta numa de cima.
			const daLaje = y === 0 && id.endsWith("_slab") ? /_slab\[.*type=(top|bottom)/.exec(e)?.[1] : undefined;
			if (daLaje) return daLaje === props.type;
			if (props.axis) return props.axis === (x ? "x" : y ? "y" : "z");
			if (props.type === "top" || (props.half === "top")) return y !== -1;
			if (props.type === "bottom" || props.half === "bottom") return y !== 1;
			if (/wall_torch|ladder|_trapdoor$/.test(id)) return x === -PASSO[props.facing as Rumo].x && z === -PASSO[props.facing as Rumo].z && y === 0;
			if (/torch|_door$|_bed$|carpet/.test(id)) return y === -1;
			return true;
		});
		if (faces.length === 0) return nao("sem apoio");
		if (id === "chest" && !porBauNoMundo(this.mundo, p, estado)) return nao("nenhum clique dá esse estado");
		this.itens.set(item, this.itens.get(item)! - 1);
		if (id === "chest") return { aceito: true, motivo: "" };
		const alagado = id.endsWith("_slab") && this.estado(p).startsWith("water");
		this.mundo.set(k(p), alagado ? estado.replace("]", ",waterlogged=true]") : estado);
		if (id.endsWith("_door")) this.mundo.set(k({ ...p, y: p.y + 1 }), estado.replace("half=lower", "half=upper"));
		if (id.endsWith("_bed")) {
			const d = PASSO[props.facing as Rumo];
			this.mundo.set(k({ x: p.x + d.x, y: p.y, z: p.z + d.z }), estado.replace("part=foot", "part=head"));
		}
		return { aceito: true, motivo: "" };
	}

	#usarEm(p: Pos): void {
		const item = this.barra[this.mao] ?? "";
		const alvo = this.estado(p);
		if (alvo.includes("_trapdoor[")) return void this.mundo.set(k(p), alvo.includes("open=true") ? alvo.replace("open=true", "open=false") : alvo.replace("open=false", "open=true"));
		if (item.endsWith("_axe") && /^[a-z_]+_log(\[|$)/.test(alvo) && !alvo.startsWith("stripped_") && (!this.escudo || this.#agachado)) return void this.mundo.set(k(p), `stripped_${alvo}`);
		const chao = this.estado(p).split("[")[0]!;
		const cima = { ...p, y: p.y + 1 };
		if (this.estado(cima) !== "air" || !this.itens.get(item)) return;
		if (item.endsWith("_hoe") && /^(dirt|grass_block)$/.test(chao) && (!this.escudo || this.#agachado)) this.mundo.set(k(p), "farmland[moisture=0]");
		const planta = ({ wheat_seeds: "wheat", carrot: "carrots", potato: "potatoes", beetroot_seeds: "beetroots" } as Record<string, string>)[item];
		if (planta && chao === "farmland") {
			this.dar([[item, -1]]);
			this.mundo.set(k(cima), `${planta}[age=0]`);
		}
	}

	#quebrar(p: Pos): void {
		const e = this.estado(p);
		if (e.startsWith("chest[")) tirarBauDoMundo(this.mundo, p);
		this.mundo.set(k(p), "air");
		if (e.startsWith("carrots[")) return this.dar([["carrot", e.includes("age=7") ? 3 : 1]]);
		if (e.startsWith("wheat[")) return this.dar(e.includes("age=7") ? [["wheat", 1], ["wheat_seeds", 2]] : [["wheat_seeds", 1]]);
		const { item } = itemDe(e);
		if (!/^(air|short_grass|snow)$/.test(item)) this.dar([[item === "grass_block" ? "dirt" : item, 1]]);
		while (this.#passa({ ...this.eu, y: this.eu.y - 1 })) this.eu = { ...this.eu, y: this.eu.y - 1 };
	}

	#inventario(): Pilha[] {
		const espacos = new Map<string, number>();
		this.barra.forEach((i, s) => { if (i && (this.itens.get(i) ?? 0) > 0) espacos.set(i, s); });
		let livre = 9;
		return [...this.itens].filter(([, n]) => n > 0).flatMap(([item, n]) => {
			const pilhas: Pilha[] = [];
			for (let resto = n, primeira = true; resto > 0; resto -= 64, primeira = false) pilhas.push({ espaco: (primeira ? espacos.get(item) : undefined) ?? livre++, item, quantidade: Math.min(64, resto) });
			return pilhas;
		});
	}

	contexto(): Contexto & { diario: string[] } {
		const diario: string[] = [];
		const corpo: Partial<Corpo> = {
			estado: async () => ({ ...this.eu, vida: 20, vidaMaxima: 20, fome: 20, ar: 300, dimensao: "overworld", noChao: true, naAgua: false, usando: false, espaco: this.mao }) as Estado,
			inventario: async () => this.#inventario(),
			blocos: async (ps) => {
				if (ps.length > 512) throw new Error("lista grande demais");
				return ps.map((p) => {
					const e = this.estado(p);
					return { x: p.x, y: p.y, z: p.z, carregado: true, id: e.split("[")[0]!, estado: e, ar: e === "air", altura: altura(e), dureza: 1 } as Bloco;
				});
			},
			entidades: async () => [],
			ir: async (p, o) => this.#ir(p, o),
			navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }),
			parar: async () => {}, olhar: async (p) => { this.mira = p; }, teclas: async (t) => { this.#agachado = t.agachar === true; }, vestido: async () => [undefined, undefined, undefined, undefined, this.escudo ? "shield" : undefined], pararDeQuebrar: async () => {}, fechar: async () => {},
			quebrar: async (p) => this.#quebrar(p),
			colocar: async (p, e) => this.#por(p, e),
			selecionar: async (s) => { this.mao = s; },
			usarEm: async (p) => this.#usarEm(p),
			usar: async () => {
				const item = this.barra[this.mao];
				const id = this.estado(this.mira).split("[")[0];
				if (item === "bucket" && id === "water") this.dar([["bucket", -1], ["water_bucket", 1]]);
				if (item === "water_bucket" && id === "air") {
					this.dar([["water_bucket", -1], ["bucket", 1]]);
					this.mundo.set(k(this.mira), "water[level=0]");
				}
			},
			trocar: async (a, b) => {
				const pilhas = this.#inventario();
				const [vem, sai] = [b, a].map((s) => pilhas.find((p) => p.espaco === s)?.item);
				for (let s = 0; s < 9; s++) if (this.barra[s] === vem) this.barra[s] = undefined;
				this.barra[a] = vem;
				if (b < 9) this.barra[b] = sai;
			},
		};
		return {
			corpo: corpo as Corpo, jogo: { classeDe: () => undefined, receitasDe: () => [] } as never, evitar: new Map(), procura: { item: "", vezes: 0 }, diario,
			memoria: { guardado: (n: string) => this.#guardado.get(n), guardar: (n: string, v: unknown) => void this.#guardado.set(n, v), todos: () => [], buscar: () => [], lembrar: () => {}, esgotar: () => {} } as never,
			registrar: (t) => void diario.push(t),
			respirar: async () => false,
		};
	}
}
