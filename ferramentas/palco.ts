/**
 * O palco de uma cena: um ponto salvo aberto numa vaga, com o chefe e os Golems de verdade, do retrato que se quer provar.
 * Enquanto o palco é montado o tempo não corre e nada nasce; a partir de `comecar`, o console só mede.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Vila } from "@golem/construcao";
import { CorpoMcpFabric, Ponte, type Pos } from "@golem/corpo";
import type { Memoria } from "@golem/memoria";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { darNome, lerPonto, type Ponto, pastaDoGolem, porNaVaga } from "./pontos.ts";
import { RAIZ } from "./servidor.ts";

export interface Entrega { chave: string; golem: string; tipo: string; texto: string; lote?: number; item?: string; parte?: number }
/** Só o que as cenas leem ou arrumam do que o chefe guarda. */
export interface EstadoDoChefe {
	fase: string; vila: string; entregas: Entrega[]; obras: Record<number, { certos: number; total: number; limpo: boolean; comecou?: number }>;
	escura?: boolean; abrigoClaro?: string; luz?: { faltam: number[]; prontos: number; vistos?: number[] }; cuidados?: Record<number, number>; arrumou?: number; primeiro?: number[];
	vistorias?: Record<number, { quando: number; erros: number; amostra: string[]; vezes: number }>;
	[outro: string]: unknown;
}
/** Os pacotes do retrato: quem monta a cena usa as mesmas contas de quem vai ser provado. */
export interface Codigo {
	construcao: typeof import("@golem/construcao");
	memoria: typeof import("@golem/memoria");
	baus: typeof import("../packages/habilidades/src/baus.ts");
	lavoura: typeof import("../packages/habilidades/src/lavoura.ts");
	preparo: typeof import("../apps/chefe/src/preparo.ts");
}
export interface Linha { t: number; quem: string; texto: string }
export type Itens = Readonly<Record<string, number>>;

const texto = (p: Pos) => `${p.x} ${p.y} ${p.z}`;
const chaveDe = (p: Pos) => `${p.x},${p.y},${p.z}`;
const ARMADURA = { head: "helmet", chest: "chestplate", legs: "leggings", feet: "boots" } as const;
export const DE_PEDRA: Itens = { stone_pickaxe: 1, stone_axe: 1, stone_shovel: 1, stone_sword: 1, cooked_beef: 16, torch: 8 };
export const DE_FERRO: Itens = { iron_pickaxe: 1, iron_axe: 1, iron_shovel: 1, iron_sword: 1, cooked_beef: 16, torch: 8 };
/** Quantos cabem num espaço do baú. */
const PILHA = (item: string) => (/_(?:pickaxe|axe|shovel|sword|hoe|bed|helmet|chestplate|leggings|boots|bucket)$/.test(item) ? 1 : /^(?:egg|ender_pearl|snowball|\w+_sign)$/.test(item) ? 16 : 64);

/** O que cada fala abre ou fecha. A primeira que servir. */
const ATIVIDADES: readonly (readonly [string, RegExp])[] = [
	["perigo e noite", /^(?:perdi \d|recuando|morri|renasci|escureceu|fechado em|abrigo cavado|parado há|amanheceu|só \d+ de vida)/],
	["fabricar", /: (?:fabricar|fundir) |^fiz \d|no fogo|fornada|fornalha esquenta/],
	["baús", /: pegar |^esvaziei|^deixei \d|^pus um baú|arrumar os baús/],
	["juntar", /: (?:coletar|caçar) |^indo até|^juntando|^árvore|^a copa|^replantei|^colhi|^procurando|^explorando|^caçando|^lembro de|^no caminho|^comida:|^da outra vez|^sem ferramenta/],
	["pôr bloco", /^obra |^não deu para (?:pôr|quebrar)|^ainda vai nesta obra/],
];
/** Mais que isto em um segundo é caminhada, e não ajeitar o corpo na obra. */
const ANDA = 2;

/** O que se tira da pedra e do minério, com o nome do que chega à mochila. */
const DO_BLOCO: Readonly<Record<string, string>> = { stone: "cobblestone", deepslate: "cobbled_deepslate", iron_ore: "raw_iron", deepslate_iron_ore: "raw_iron", coal_ore: "coal", deepslate_coal_ore: "coal", grass_block: "dirt" };
const COMIDA = /^(?:cooked_)?(?:beef|chicken|porkchop|mutton|rabbit|cod|salmon)$|^(?:wheat|bread|apple|sweet_berries)$/;
const material = (id: string) => DO_BLOCO[id] ?? (COMIDA.test(id) ? "comida" : id);

/** Três números numa resposta do servidor, como `[I; 1, 64, -3]`. */
function lerPos(r: RegExpMatchArray): Pos | undefined {
	const [x, y, z] = [...(r[1] ?? "").replace("I;", "").matchAll(/-?\d+/g)].map(Number);
	return z === undefined ? undefined : { x: x!, y: y!, z };
}

export class Palco {
	readonly vaga: number;
	readonly pasta: string;
	readonly retrato: string;
	readonly ponto: Ponto;
	readonly codigo: Codigo;
	readonly m: MundoDeTeste;
	readonly memorias = new Map<string, Memoria>();
	readonly linhas: Linha[] = [];
	/** Quantas vezes cada um voltou para a cama pelo /kill. */
	readonly atalhos = new Map<string, number>();
	readonly passos: { t: number; onde: Map<string, Pos> }[] = [];
	vila!: Vila;
	relevo!: import("@golem/construcao").Relevo;
	chefe!: EstadoDoChefe;
	#doChefe: Memoria | undefined;
	#inicio = 0;
	readonly #programas = new Map<string, ChildProcess>();
	readonly #fecharam: string[] = [];

	private constructor(o: { vaga: number; pasta: string; retrato: string; ponto: Ponto; codigo: Codigo; m: MundoDeTeste }) {
		this.vaga = o.vaga;
		this.pasta = o.pasta;
		this.retrato = o.retrato;
		this.ponto = o.ponto;
		this.codigo = o.codigo;
		this.m = o.m;
	}

	get nomes(): readonly string[] { return this.ponto.golems; }
	/** Segundos desde que a cena começou. */
	get s(): number { return this.#inicio === 0 ? 0 : Math.round((Date.now() - this.#inicio) / 100) / 10; }

	static async abrir(o: { ponto: string; vaga: number; retrato: string; diario: string; golems?: number | undefined }): Promise<Palco> {
		const inteiro = await lerPonto(o.ponto), ponto = { ...inteiro, golems: inteiro.golems.slice(0, o.golems) }, pasta = join(TESTE, `cena-${o.vaga}`);
		const pacote = (f: string) => import(pathToFileURL(join(o.retrato, f)).href);
		const codigo = { construcao: await pacote("packages/construcao/src/index.ts"), memoria: await pacote("packages/memoria/src/memoria.ts"), baus: await pacote("packages/habilidades/src/baus.ts"), lavoura: await pacote("packages/habilidades/src/lavoura.ts"), preparo: await pacote("apps/chefe/src/preparo.ts") } as Codigo;
		await porNaVaga(ponto, o.vaga, pasta);
		const m = await MundoDeTeste.abrir({ vaga: o.vaga, golems: ponto.golems, semente: ponto.semente, diario: o.diario, jogadores: ["Ana"], donos: ["Ana"], continuar: true });
		const p = new Palco({ ...o, pasta, ponto, codigo, m });
		try {
			await p.#preparar();
			return p;
		} catch (e) {
			await m.fechar();
			throw e;
		}
	}

	async #preparar(): Promise<void> {
		const { m, nomes } = this;
		m.comando("gamerule advance_time false", "gamerule spawn_mobs false", "gamerule keep_inventory true", "gamerule players_sleeping_percentage 100", "difficulty normal", "weather clear", "time set 1000",
			"gamemode spectator Ana", "kill @e[type=item]", ...MONSTROS.map((t) => `kill @e[type=${t}]`), "scoreboard objectives add mortes deathCount", "scoreboard objectives add cena dummy",
			...nomes.flatMap((n) => [`effect give ${n} instant_health 1 5`, `effect give ${n} saturation 1 10`]));
		for (const n of nomes) {
			const ponte = await Ponte.daConfiguracao(join(m.pastas.get(n)!, "config", "mcpfabric.config.json"));
			this.memorias.set(n, new this.codigo.memoria.Memoria(await darNome(this.pasta, n, await new CorpoMcpFabric(ponte).mundo())));
		}
		const c = this.#doChefe = new this.codigo.memoria.Memoria(join(this.pasta, "chefe", "chefe.db"));
		this.vila = c.guardado<Vila>("vila")!;
		this.relevo = c.guardado<import("@golem/construcao").Relevo>("relevo")!;
		this.chefe = c.guardado<EstadoDoChefe>("chefe")!;
		const a = this.codigo.construcao.areaDaVila(this.vila, 16);
		m.comando(`forceload add ${a.x} ${a.z} ${a.x + a.largura} ${a.z + a.fundo}`);
		await esperar(3_000);
		// Quem estava tirando foto ficou no alto, sem corpo: vai para o chão antes de voltar a cair.
		this.nomes.forEach((n, i) => this.levar(n, this.vila.centro.x + i * 2 - 3, this.vila.centro.z));
		await esperar(1_000);
		m.comando(...nomes.map((n) => `gamemode survival ${n}`));
	}

	// --- montar ------------------------------------------------------------------------

	/** Ninguém tem serviço: o chefe divide tudo de novo, sem castigos nem lembrança do que falhou. */
	semServico(): void {
		for (const memoria of this.memorias.values()) {
			memoria.guardar("fila", { proximo: 1, ...memoria.guardado<object>("fila"), itens: [] });
			memoria.guardar("equipe", []);
			memoria.guardar("fornadas", []);
		}
		const { pedido, dormitorio, obras, vila, fase, uteisVistos, vistorias, cuidados, arrumou, luz, escura } = this.chefe;
		this.chefe = { pedido, dormitorio, obras, vila, fase, uteisVistos: uteisVistos ?? vila, vistorias, cuidados, arrumou, luz, escura, parado: false, entregas: [], feitas: 1000, comecou: Date.now() } as EstadoDoChefe;
	}

	/** Só estas obras ficam no plano. */
	soLotes(serve: (l: Vila["lotes"][number]) => boolean): void {
		this.vila.lotes = this.vila.lotes.filter(serve);
		for (const id of Object.keys(this.chefe.obras)) if (!this.vila.lotes.some((l) => l.id === Number(id))) delete this.chefe.obras[Number(id)];
		// Sem isto o chefe poria de volta o que saiu.
		Object.assign(this.chefe, { uteisVistos: this.chefe.vila, semArmazem: this.chefe.vila });
	}
	/** Ninguém tocou nesta obra ainda. */
	porFazer(id: number): void {
		const l = this.vila.lotes.find((x) => x.id === id);
		if (!l) throw new Error(`o plano do ponto ${this.ponto.nome} não tem a obra ${id}`);
		l.estado = "livre";
		delete this.chefe.obras[id];
	}
	/** Clara, conferida e sem nada a cuidar: a equipe fica livre para o que a cena prova. */
	emDia(): void {
		const agora = Date.now(), prontos = this.vila.lotes.filter((l) => l.estado === "pronto");
		for (const l of prontos) if (l.tipo === "casa") l.volta = true;
		Object.assign(this.chefe, {
			escura: false, abrigoClaro: this.chefe.vila, luz: { faltam: [], prontos: prontos.length, vistos: Array.from({ length: 40 }, (_, i) => i) }, arrumou: agora,
			cuidados: Object.fromEntries(prontos.map((l) => [l.id, agora])), vistorias: Object.fromEntries(prontos.map((l) => [l.id, { quando: agora, erros: 0, amostra: [], vezes: 0 }])),
		});
	}

	/** Mochila nova. `armadura`: já vestida, com o escudo: sem ele o chefe ainda o manda se equipar. */
	vestir(n: string, itens: Itens, armadura = false): void {
		this.m.comando(`clear ${n}`, ...(armadura ? Object.entries(ARMADURA).map(([onde, peca]) => `item replace entity ${n} armor.${onde} with iron_${peca}`).concat(`item replace entity ${n} weapon.offhand with shield`) : []), ...Object.entries(itens).map(([i, q]) => `give ${n} ${i} ${q}`));
	}
	levar(n: string, x: number, z: number): void {
		this.m.comando(`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run tp ${n} ~ ~1 ~`);
	}

	/** Os baús da equipe na ordem do chefe: os do armazém, os do dormitório e os da praça. */
	baus(): Pos[] {
		const { bausDoProjeto, lugaresDoEstoque } = this.codigo.construcao;
		const dele = this.vila.lotes.filter((l) => l.dormitorio && l.estado === "pronto" && l.projeto && l.origem).flatMap((l) => bausDoProjeto(l.projeto!).map((b) => ({ x: l.origem!.x + b.x, y: l.origem!.y + b.y, z: l.origem!.z + b.z })));
		return [...lugaresDoEstoque(this.vila, this.relevo), ...dele];
	}
	/** Só estes baús, cada um com exatamente isto, e todos sabendo. Os outros que a equipe tinha somem do mundo, da memória e do quadro. */
	encher(baus: readonly (readonly [Pos, Itens])[], arrumados = true): void {
		const { m, vila } = this, ficam = new Set(baus.map(([p]) => chaveDe(p)));
		const quadro = new DatabaseSync(join(this.pasta, "equipe", "quadro.db"));
		quadro.exec("DELETE FROM lugar WHERE tipo = 'bau'");
		quadro.close();
		const meus = new Set([...this.memorias.values()].flatMap((x) => x.guardado<string[]>("meus") ?? []));
		for (const memoria of this.memorias.values()) {
			for (const l of memoria.todos("bau").filter((b) => meus.has(chaveDe(b)))) {
				if (!ficam.has(chaveDe(l))) m.comando(`data modify block ${texto(l)} Items set value []`, `setblock ${texto(l)} air`);
				memoria.esquecer(l.id);
			}
		}
		for (const [p, itens] of baus) {
			const pilhas = Object.entries(itens).flatMap(([i, n]) => Array.from({ length: Math.ceil(n / PILHA(i)) }, (_, k) => [i, Math.min(PILHA(i), n - k * PILHA(i))] as const));
			if (pilhas.length > 27) throw new Error(`não cabe tudo no baú de ${texto(p)}`);
			m.comando(`execute unless block ${texto(p)} chest unless block ${texto(p)} barrel run setblock ${texto(p)} chest`, `data modify block ${texto(p)} Items set value []`, ...pilhas.map(([i, n], k) => `item replace block ${texto(p)} container.${k} with ${i} ${n}`));
			const dados = { itens, livres: 27 - pilhas.length, ...(arrumados ? { emOrdem: true } : {}) };
			for (const memoria of this.memorias.values()) memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: vila.dimensao, ...p, dados });
		}
		for (const memoria of this.memorias.values()) memoria.guardar("meus", baus.map(([p]) => chaveDe(p)));
	}

	/** Os lugares de cama do dormitório, um por Golem. */
	camas(): Pos[] {
		const estado = this.vila.lotes.map((l) => l.estado);
		for (const l of this.vila.lotes) if (l.dormitorio) l.estado = "pronto";
		const r = this.codigo.preparo.lugaresDeDormir(this.vila);
		this.vila.lotes.forEach((l, i) => { l.estado = estado[i]!; });
		return r;
	}
	/** Com `armadas`, cada um já tem a sua; sem, não há cama nenhuma de pé e ninguém lembra de uma. */
	porCamas(armadas: boolean): void {
		const lugares = this.camas(), { m } = this;
		m.comando(...lugares.flatMap((c) => [c, { ...c, z: c.z - 1 }]).map((c) => `execute if block ${texto(c)} #beds run setblock ${texto(c)} air`), "kill @e[type=item]");
		for (const [i, n] of this.nomes.entries()) {
			const c = lugares[i]!;
			if (armadas) m.comando(`setblock ${texto(c)} white_bed[facing=north,part=foot]`, `setblock ${c.x} ${c.y} ${c.z - 1} white_bed[facing=north,part=head]`, `spawnpoint ${n} ${texto(c)}`);
			this.memorias.get(n)!.guardar("cama", armadas ? c : null);
		}
	}

	/** Ergue pelo console, como o plano desenhou: primeiro o vão, depois a terra de baixo e os blocos. `falta`: os que ficam por pôr. */
	erguer(lotes: readonly Vila["lotes"][number][], falta: (b: Pos & { estado: string }) => boolean = () => false): void {
		const { m } = this;
		for (const l of lotes) {
			const o = l.origem!, projeto = l.projeto!, em = (b: Pos) => ({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z });
			const vaos = projeto.vazios.map(em).sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
			// De fila em fila: um comando por célula seriam dezenas de milhares.
			for (let i = 0, j = 0; i < vaos.length; i = j) {
				for (j = i + 1; j < vaos.length && vaos[j]!.y === vaos[i]!.y && vaos[j]!.z === vaos[i]!.z && vaos[j]!.x === vaos[j - 1]!.x + 1; ) j++;
				m.comando(`fill ${texto(vaos[i]!)} ${texto(vaos[j - 1]!)} air`);
			}
			m.comando(...(l.alicerce ?? []).map((a) => `setblock ${texto(em(a))} dirt`));
			const fragil = (b: { estado: string }) => Number(/torch|door|bed\b|lantern|ladder|wheat|sapling|carpet|water/.test(b.estado));
			m.comando(...[...projeto.blocos].sort((a, b) => fragil(a) - fragil(b) || a.y - b.y).map((b) => `setblock ${texto(em(b))} ${falta(b) ? "air" : b.estado}`));
			l.estado = "pronto";
		}
		m.comando("kill @e[type=item]");
	}

	// --- a cena ------------------------------------------------------------------------

	/** Grava o que a montagem mudou, liga os programas de verdade e solta o tempo a partir de `hora`. */
	async comecar(hora: number, ia: unknown): Promise<void> {
		const { m, nomes, pasta, retrato } = this;
		this.#doChefe!.guardar("chefe", this.chefe);
		this.#doChefe!.guardar("vila", this.vila);
		this.#doChefe!.fechar();
		this.#doChefe = undefined;
		for (const memoria of this.memorias.values()) memoria.fechar();
		const donos = [{ nome: "Ana", uuid: uuidOffline("Ana") }], de = (quem: string) => join(pasta, pastaDoGolem(quem)), comIA = ia ? { ia } : {};
		for (const n of nomes) await writeFile(join(de(n), "config.json"), JSON.stringify({ ponte: join(m.pastas.get(n)!, "config", "mcpfabric.config.json"), golem: n, donos, guard: true, passos: true, pasta: de(n), semente: this.ponto.semente, porta: 0, equipe: de("equipe"), chefe: join(de("chefe"), "porta.json"), ...comIA }));
		await mkdir(de("chefe"), { recursive: true });
		await writeFile(join(de("chefe"), "config.json"), JSON.stringify({ donos, golems: nomes.map((n) => join(de(n), "porta.json")), pasta: de("chefe"), porta: 0, ...comIA }));
		m.comando(`time set ${hora}`);
		await Promise.all(nomes.map((n) => this.#ligar(n, [join(retrato, "apps/golem/src/main.ts"), "--config", join(de(n), "config.json"), "--modo", "ajudante"], /no modo/)));
		m.ouvir((l) => {
			const n = /PERMITIDO (\w+): \/kill/.exec(l)?.[1];
			if (n) this.atalhos.set(n, (this.atalhos.get(n) ?? 0) + 1);
		});
		this.#inicio = Date.now();
		m.comando(`time set ${hora}`, ...nomes.map((n) => `scoreboard players set ${n} mortes 0`), "gamerule advance_time true", "gamerule spawn_mobs true");
		await this.#ligar("chefe", [join(retrato, "apps/chefe/src/main.ts"), "--config", join(de("chefe"), "config.json")], /Chefe ligado/);
	}
	async #ligar(quem: string, args: string[], pronto: RegExp): Promise<void> {
		const p = spawn(process.execPath, args, { cwd: this.retrato, stdio: ["ignore", "pipe", "pipe"] });
		this.#programas.set(quem, p);
		const ouvir = (texto: string) => { this.m.anotar(`[${quem}] ${texto}`); this.linhas.push({ t: this.s, quem, texto: texto.replace(/^\d\d:\d\d:\d\d\s+/, "") }); };
		createInterface({ input: p.stderr! }).on("line", (l) => ouvir(`ERRO ${l}`));
		await new Promise<void>((ok, falha) => {
			p.once("exit", (c) => { if (this.#programas.get(quem) === p) this.#fecharam.push(`${quem} fechou sozinho (código ${c})`); falha(new Error(`${quem} fechou sozinho (código ${c})`)); });
			createInterface({ input: p.stdout! }).on("line", (l) => { ouvir(l); if (pronto.test(l)) ok(); });
		});
	}
	get caiu(): string | undefined { return this.#fecharam[0]; }

	#ler<T>(chave: string): T | undefined {
		const arquivo = join(this.pasta, "chefe", "chefe.db");
		if (!existsSync(arquivo)) return undefined;
		const db = new DatabaseSync(arquivo, { readOnly: true, timeout: 2000 });
		try {
			const l = db.prepare("SELECT valor FROM estado WHERE chave = ?").get(chave);
			return l && (JSON.parse(String(l.valor)) as T | null) || undefined;
		} finally {
			db.close();
		}
	}
	/** O que o chefe gravou, agora. */
	estado(): EstadoDoChefe { return this.#ler<EstadoDoChefe>("chefe")!; }
	lote(id: number): Vila["lotes"][number] { return this.#ler<Vila>("vila")!.lotes.find((l) => l.id === id)!; }
	quem(e: Pick<Entrega, "golem">): string { return this.nomes.find((n) => new RegExp(`[\\\\/]${n}[\\\\/]porta\\.json$`, "i").test(e.golem)) ?? e.golem; }

	/** Onde está cada um. Também é daqui que sai quanto andaram. */
	async olharOnde(): Promise<Map<string, Pos>> {
		const onde = new Map(await Promise.all(this.nomes.map(async (n) => [n, await this.m.posicao(n)] as const)));
		this.passos.push({ t: this.s, onde });
		return onde;
	}
	async hora(): Promise<number> {
		return Number((await this.m.perguntar("time query day", /day is at (\d+)|time is (\d+)|(\d+) tick/i)).slice(1).find(Boolean)) % 24_000;
	}
	async conta(nome: string, objetivo = "cena"): Promise<number> {
		return Number((await this.m.perguntar(`scoreboard players get ${nome} ${objetivo}`, new RegExp(`${nome} has (-?\\d+) \\[|Can't get value .*${nome}`)))[1] ?? 0);
	}
	/** Quem morreu sem querer. O /kill que ele dá em si mesmo, para voltar à cama, é atalho: fica em `atalhos`. */
	async mortes(): Promise<string[]> {
		const n = (await Promise.all(this.nomes.map((x) => this.conta(x, "mortes")))).map((k, i) => k - (this.atalhos.get(this.nomes[i]!) ?? 0));
		return this.nomes.flatMap((x, i) => (n[i]! > 0 ? [`${x}${n[i]! > 1 ? ` ${n[i]} vezes` : ""}`] : []));
	}
	/** O bloco da cama em que ele está deitado agora. */
	async deitadoEm(n: string): Promise<Pos | undefined> {
		return lerPos(await this.m.perguntar(`data get entity ${n} sleeping_pos`, new RegExp(`${n} has the following entity data: (.*)|Found no elements matching sleeping_pos`)));
	}
	async deitado(n: string): Promise<boolean> { return await this.deitadoEm(n) !== undefined; }
	/** Onde o servidor o faria renascer. */
	async renasce(n: string): Promise<Pos | undefined> {
		return lerPos(await this.m.perguntar(`data get entity ${n} respawn.pos`, new RegExp(`${n} has the following entity data: (.*)|Found no elements matching respawn`)));
	}
	/** Quantas peças de ferro ou melhor ele veste. */
	async armadura(n: string): Promise<number> {
		const veste = (await this.m.perguntar(`data get entity ${n} equipment`, new RegExp(`${n} has the following entity data: (\\{.*)|Found no elements matching equipment`)))[1] ?? "";
		return Object.values(ARMADURA).filter((q) => new RegExp(`(?:iron|diamond|netherite)_${q}`).test(veste)).length;
	}
	async noBau(p: Pos): Promise<string[]> {
		const r = await this.m.perguntar(`data get block ${texto(p)} Items`, /has the following block data: (\[.*)|Found no elements|is not a block entity/);
		return [...(r[1] ?? "").matchAll(/id: "minecraft:(\w+)"/g)].map((x) => x[1]!);
	}

	/** Dois Golems com o mesmo serviço. Buscar o mesmo item não conta quando o próprio chefe manda dois: ferro e cama. */
	repetidas(): string[] {
		const chaves = new Map<string, string[]>();
		for (const e of this.estado().entregas) {
			if (e.tipo === "dormir" || e.tipo === "equipar" || (e.tipo === "arrumar" && /de noite/.test(e.texto)) || /iron_ingot|_bed$/.test(e.item ?? "")) continue;
			const k = `${e.tipo === "cuidar" || e.tipo === "vistoriar" ? "erguer" : e.tipo} ${e.lote ?? e.item ?? e.parte ?? ""}`;
			chaves.set(k, [...chaves.get(k) ?? [], `${this.quem(e)}: ${e.texto}`]);
		}
		return [...chaves.values()].filter((v) => v.length > 1).map((v) => v.join(" e "));
	}

	/** A linha do diário que explica uma falha: a última que serve ao primeiro padrão que achar alguma. */
	culpa(...padroes: RegExp[]): string | undefined {
		for (const r of padroes) {
			const l = this.linhas.findLast((x) => r.test(`[${x.quem}] ${x.texto}`));
			if (l) return `${l.t} s [${l.quem}] ${l.texto}`;
		}
		return undefined;
	}

	/** Em segundos, no que foi o tempo deste Golem: o que ele disse que fazia, e o quanto saiu do lugar enquanto isso. */
	tempoDe(quem: string, de: number, fim: number): Record<string, number> {
		const n = Math.max(1, Math.ceil(fim - de)), em: string[] = Array.from({ length: n }, () => "outros");
		const marcar = (a: number, b: number, o: string) => { for (let i = Math.max(0, Math.round(a - de)); i < Math.min(n, Math.round(b - de)); i++) em[i] = o; };
		const falas = this.linhas.filter((l) => l.quem === quem && l.t <= fim);
		for (const [i, l] of falas.entries()) marcar(l.t, falas[i + 1]?.t ?? fim, ATIVIDADES.find(([, r]) => r.test(l.texto))?.[0] ?? "outros");
		for (const [i, p] of this.passos.entries()) {
			const antes = this.passos[i - 1], a = antes?.onde.get(quem), b = p.onde.get(quem);
			if (!antes || !a || !b || p.t <= antes.t) continue;
			// Mais rápido que uma corrida é /tp.
			const v = Math.hypot(a.x - b.x, a.z - b.z) / (p.t - antes.t);
			if (v > ANDA && v < 12 && em[Math.round(antes.t - de)] !== "perigo e noite") marcar(antes.t, p.t, "andar");
		}
		// A linha de uma leva sai quando ela acaba, e diz quanto levou.
		for (const l of falas) {
			const levou = /^obra .*?([\d.]+) s$/.exec(l.texto)?.[1];
			if (levou) marcar(l.t - Number(levou), l.t, "pôr bloco");
		}
		const soma: Record<string, number> = {};
		for (const o of em) soma[o] = (soma[o] ?? 0) + 1;
		return Object.fromEntries(Object.entries(soma).sort((a, b) => b[1] - a[1]));
	}
	/**
	 * Por material, na equipe toda: quantos segundos foram buscá-lo no mundo e em quantas idas, e quantas vezes alguém foi pegá-lo no baú.
	 * Um desvio no caminho conta para o que ele pegou, e a volta dele ao que fazia não é outra ida.
	 */
	materiais(fim: number): Record<string, { s: number; idas: number; baú: number }> {
		const r: Record<string, { s: number; idas: number; baú: number }> = {}, de = (item: string) => (r[item] ??= { s: 0, idas: 0, baú: 0 });
		for (const n of this.nomes) {
			const falas = this.linhas.filter((l) => l.quem === n && l.t <= fim);
			let item: string | undefined, antes: string | undefined, bau: string | undefined;
			for (const [i, { t, texto }] of falas.entries()) {
				const pega = /: pegar \d+ (\w+) no baú/.exec(texto)?.[1], desvio = /^no caminho: (?:\d+ )?(\w+)/.exec(texto)?.[1];
				if (pega && pega !== bau) de(pega).baú++;
				if (!/^(?:falhou|perdi|no caminho|o desvio)/.test(texto)) bau = pega;
				if (desvio) {
					antes = item;
					item = material(desvio);
					de(item).idas++;
				} else if (/^o desvio rendeu/.test(texto)) item = antes;
				else {
					const busca = /: (?:coletar|caçar para) \d+ (\w+)|\(faltam? \d+ (\w+)\)|^juntando (\w+)/.exec(texto)?.slice(1).find(Boolean) ?? (/^comida: (?:colher|caçar|procurar)|^procurando comida/.test(texto) ? "comida" : undefined);
					if (busca) {
						if (material(busca) !== item) de(material(busca)).idas++;
						item = material(busca);
					} else if (/: (?:pegar|fabricar|fundir) |^obra |^deixei|^falhou|^esvaziei|^entrego|^dormindo/.test(texto)) item = undefined;
				}
				if (item) de(item).s += (falas[i + 1]?.t ?? fim) - t;
			}
		}
		return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { ...v, s: Math.round(v.s) }] as const).sort((a, b) => b[1].s - a[1].s || b[1].baú - a[1].baú));
	}
	gastoComIA(): number {
		return Math.round(1000 * this.linhas.reduce((s, l) => s + Number(/^IA \(.*?\): US\$ ([\d.]+)/.exec(l.texto)?.[1] ?? 0), 0)) / 1000;
	}

	async fechar(): Promise<void> {
		for (const memoria of this.memorias.values()) try { memoria.fechar(); } catch { /* já fechada quando a cena começou */ }
		const ps = [...this.#programas.values()];
		this.#programas.clear();
		await Promise.all(ps.map((p) => { if (p.exitCode !== null) return undefined; const fim = new Promise((ok) => p.once("exit", ok)); p.kill(); return fim; }));
		await this.m.fechar();
	}
}
const MONSTROS = ["zombie", "skeleton", "creeper", "spider", "witch", "enderman", "zombie_villager", "husk", "stray", "drowned", "slime", "phantom"];

export const lerIA = async (arquivo = join(RAIZ, "run", "ia-plano.json")): Promise<unknown> => JSON.parse(await readFile(arquivo, "utf8"));
export { ate, chaveDe, texto };
