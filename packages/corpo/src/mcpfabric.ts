import { lerChamado, lerPedidoDoServidor } from "./chamado.ts";
import type {
	Bloco, Corpo, Entidade, Especie, Estado, Fala, Janela, Navegacao, OpcoesIr, Pilha, Pos, Varredura,
} from "./corpo.ts";
import { ErroDaPonte, type Evento, type Ponte } from "./ponte.ts";

const curto = (id: string) => id.replace(/^minecraft:/, "");
const completo = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);
const xyz = (p: Pos) => ({ x: p.x, y: p.y, z: p.z });
type Bruto = Record<string, any>;
const LEITURA = /^(player\.get|perception\.|nav\.status|container\.state|session\.)/;

const CORES = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
const MOBILIA = ["crafting_table", ...CORES.map((c) => `${c}_bed`)];

/** O corpo do Golem através do mod MCPFabric. */
const FERAS = new Set(["polar_bear"]);

export class CorpoMcpFabric implements Corpo {
	readonly #ponte: Ponte;
	readonly #nomes: readonly string[] | undefined;
	#ultimoEvento = -1;

	/** `nomes`: por quais ele atende no chat, depois do `@`. */
	constructor(ponte: Ponte, nomes?: readonly string[]) {
		this.#ponte = ponte;
		this.#nomes = nomes;
	}

	async #c(metodo: string, p: Record<string, unknown> = {}): Promise<Bruto> {
		try {
			return await this.#ponte.chamar<Bruto>(metodo, p);
		} catch (e) {
			// O jogo pode engasgar por alguns segundos. Só leitura é repetida: um clique em dobro faria estrago.
			if (LEITURA.test(metodo) && e instanceof ErroDaPonte && e.codigo === "inacessivel") return this.#ponte.chamar<Bruto>(metodo, p);
			throw e;
		}
	}

	async estado(): Promise<Estado> {
		const e = await this.#c("player.getState");
		return {
			x: e.x, y: e.y, z: e.z, vida: e.health, vidaMaxima: e.maxHealth, fome: e.food, ar: e.air,
			dimensao: curto(e.dimension), noChao: e.onGround, naAgua: e.inWater, usando: e.usingItem, espaco: e.selectedSlot,
		};
	}

	async inventario(): Promise<Pilha[]> {
		const i = await this.#c("player.getInventory");
		return [...i.hotbar, ...i.main].map((s: Bruto) => ({
			espaco: s.slot, item: curto(s.id), quantidade: s.count,
			...(s.maxDamage ? { desgaste: s.damage, resistencia: s.maxDamage } : {}),
		}));
	}

	async hora(): Promise<number | undefined> {
		const { clockTime } = await this.#c("session.info");
		return typeof clockTime === "number" ? clockTime : undefined;
	}

	async vestido(): Promise<(string | undefined)[]> {
		const v = await this.#c("player.getEquipment");
		return [v.helmet, v.chest, v.legs, v.boots, v.offHand].map((s: Bruto | null | undefined) => {
			const id = s?.id ? curto(s.id) : "air";
			return id === "air" ? undefined : id;
		});
	}

	async varrer(raio: number, procurar: readonly string[] = [], limite = 64): Promise<Varredura> {
		// Bancada e cama não têm dados próprios no jogo, então a ponte não as lista como pontos: vão pelo nome.
		const [r, m] = await Promise.all([
			this.#c("perception.scan", { radius: raio, find: procurar.map(completo), findLimit: limite }),
			this.#c("perception.scan", { radius: raio, find: MOBILIA.map(completo), findLimit: 100 }),
		]);
		const ja = new Set(r.pois.map((p: Bruto) => `${p.x},${p.y},${p.z}`));
		const mobilia = (m.found ?? []).filter((p: Bruto) => !ja.has(`${p.x},${p.y},${p.z}`));
		return {
			dimensao: curto(r.dimension), raio: r.radius,
			pedacos: r.chunks.map((c: Bruto) => ({
				cx: c.cx, cz: c.cz, ...(c.y === undefined ? {} : { y: c.y }), ...(c.biome ? { bioma: curto(c.biome) } : {}),
				contagem: Object.fromEntries(Object.entries(c.counts).map(([k, v]) => [curto(k), v as number])),
			})),
			pontos: [...r.pois, ...mobilia].map((p: Bruto) => ({ ...xyz(p as Pos), id: curto(p.id), recipiente: p.container === true })),
			achados: (r.found ?? []).map((p: Bruto) => ({ ...xyz(p as Pos), id: curto(p.id), exposto: p.exposed })),
		};
	}

	async blocos(posicoes: readonly Pos[], comFerramenta = false): Promise<Bloco[]> {
		const r = await this.#c("perception.blocks", { positions: posicoes.map(xyz), tool: comFerramenta });
		return r.blocks.map((b: Bruto) => ({
			...xyz(b as Pos), carregado: b.loaded, id: b.id ? curto(b.id) : "", estado: b.state ?? "", ar: b.air ?? false,
			altura: b.height ?? 0, dureza: b.hardness ?? 0,
			...(b.bestSlot === undefined ? {} : { melhorEspaco: b.bestSlot, soltaItem: b.canHarvest }),
		}));
	}

	async entidades(raio: number, especies: readonly Especie[] = []): Promise<Entidade[]> {
		// Para o jogo o urso polar é um bicho manso, e mata em quatro golpes: aqui ele anda com os monstros.
		const pede = especies.includes("hostile") && !especies.includes("passive") ? [...especies, "passive"] : especies;
		const r = await this.#c("perception.entities", { radius: raio, kinds: pede });
		return r.entities.map((e: Bruto): Entidade => ({
			...xyz(e as Pos), uuid: e.uuid, tipo: curto(e.type), especie: FERAS.has(curto(e.type)) ? "hostile" : e.kind, distancia: e.distance,
			...(e.health === undefined ? {} : { vida: e.health }),
			...(e.item ? { item: { id: curto(e.item.id), quantidade: e.item.count } } : {}),
		})).filter((e: Entidade) => especies.length === 0 || especies.includes(e.especie));
	}

	async ir(destino: Pos, o: OpcoesIr = {}): Promise<boolean> {
		try {
			await this.#c("nav.pathTo", {
				x: Math.floor(destino.x), y: Math.floor(destino.y), z: Math.floor(destino.z), reachRadius: o.alcance ?? 1,
				sprint: o.correr ?? true, timeoutSeconds: o.segundos ?? 60, allowDig: o.cavar ?? true,
				allowPillar: o.empilhar ?? true, allowSwim: o.nadar ?? true,
			});
			return true;
		} catch (e) {
			if (e instanceof ErroDaPonte && e.codigo === "not_found") return false;
			throw e;
		}
	}

	async navegacao(): Promise<Navegacao> {
		const n = await this.#c("nav.status");
		return { ativa: n.active, estado: n.state ?? "", restante: n.remainingNodes ?? 0, distancia: n.distance ?? 0, movimento: n.move ?? "" };
	}

	async parar(): Promise<void> {
		await this.#c("nav.stop");
	}

	async olhar(alvo: Pos): Promise<void> {
		await this.#c("control.lookAt", xyz(alvo));
	}

	async teclas(t: { frente?: boolean; tras?: boolean; pular?: boolean; agachar?: boolean; correr?: boolean }): Promise<void> {
		await this.#c("control.setInput", {
			forward: t.frente ?? false, back: t.tras ?? false, left: false, right: false,
			jump: t.pular ?? false, sneak: t.agachar ?? false, sprint: t.correr ?? false,
		});
	}

	async quebrar(bloco: Pos): Promise<void> {
		await this.#c("interact.breakBlock", { ...xyz(bloco), mode: "survival" });
	}

	async pararDeQuebrar(): Promise<void> {
		await this.#c("interact.stopBreaking");
	}

	async colocar(onde: Pos, estado: string): Promise<{ aceito: boolean; motivo: string }> {
		try {
			const r = await this.#c("interact.placeAt", { ...xyz(onde), state: completo(estado) });
			return { aceito: r.clicked !== undefined, motivo: String(r.result ?? "") };
		} catch (e) {
			if (!(e instanceof ErroDaPonte) || e.codigo === "inacessivel") throw e;
			return { aceito: false, motivo: e.message };
		}
	}

	async atacar(uuid: string): Promise<boolean> {
		try {
			return (await this.#c("interact.attackEntity", { uuid })).ok !== false;
		} catch (e) {
			// O alvo pode morrer ou sumir entre olhar e bater.
			if (e instanceof ErroDaPonte && e.codigo === "not_found") return false;
			throw e;
		}
	}

	async usarEm(bloco: Pos): Promise<void> {
		await this.#c("interact.placeBlock", { ...xyz(bloco), face: "up" });
	}

	async usar(): Promise<void> {
		await this.#c("interact.useItem");
	}

	async usarNaEntidade(uuid: string): Promise<boolean> {
		try {
			return (await this.#c("interact.useEntity", { uuid })).ok !== false;
		} catch (e) {
			if (e instanceof ErroDaPonte && e.codigo === "not_found") return false;
			throw e;
		}
	}

	async segurarUso(ligado: boolean): Promise<void> {
		await this.#c(ligado ? "control.startUsing" : "control.stopUsing");
	}

	async selecionar(espaco: number): Promise<void> {
		await this.#c("inventory.selectHotbar", { slot: espaco });
	}

	async trocar(a: number, b: number): Promise<void> {
		// Com uma fornalha ou um baú aberto, até por um clique sem querer, o jogo ignora a troca e responde que deu certo.
		await this.#c("container.close");
		await this.#c("inventory.swapSlots", { slotA: a, slotB: b });
	}

	async largar(espaco: number, um = false): Promise<void> {
		await this.#c("inventory.dropSlot", { slot: espaco, wholeStack: !um });
	}

	async abrir(bloco: Pos): Promise<void> {
		await this.#c("container.open", xyz(bloco));
	}

	async janela(): Promise<Janela> {
		return janela(await this.#c("container.state"));
	}

	async clicar(espaco: number, modo: "pegar" | "mover", botao: 0 | 1 = 0): Promise<Janela> {
		return janela(await this.#c("container.click", { slot: espaco, mode: modo === "pegar" ? "pickup" : "quick_move", button: botao }));
	}

	async fechar(): Promise<void> {
		await this.#c("container.close");
	}

	async renascer(): Promise<void> {
		await this.#c("screen.close");
	}

	async falar(texto: string): Promise<void> {
		await this.#c("chat.send", { message: texto });
	}

	async ouvir(): Promise<Fala[]> {
		if (this.#ultimoEvento < 0) {
			// O que foi dito antes de o programa abrir não vale como ordem.
			this.#ultimoEvento = (await this.#ponte.eventos(0, [])).ultimo;
			return [];
		}
		const tipos = ["chat", "system_message"];
		let { eventos, ultimo } = await this.#ponte.eventos(this.#ultimoEvento, tipos);
		// O jogo do Golem foi reaberto, e a contagem recomeçou do zero.
		if (ultimo < this.#ultimoEvento) ({ eventos, ultimo } = await this.#ponte.eventos(0, tipos));
		this.#ultimoEvento = ultimo;
		return eventos.flatMap((e: Evento): Fala[] => {
			if (e.type === "system_message") return [lerPedidoDoServidor(e) ?? { texto: String(e.data.text), sistema: true }];
			const chamado = lerChamado(e, this.#nomes);
			return chamado ? [{ de: chamado.de, texto: chamado.pedido, sistema: false }] : [];
		});
	}

	async mundo(): Promise<string> {
		return String((await this.#c("session.info")).worldId).replace(/[^\w-]+/g, "_");
	}

	async nomesAVista(alcance: number): Promise<{ uuid: string; tipo: string; nome: string }[]> {
		const r = await this.#c("vision.describeScene", { maxDistance: alcance, rayColumns: 1, rayRows: 1 });
		return r.entities.map((e: Bruto) => ({ uuid: e.uuid, tipo: curto(e.type), nome: e.name }));
	}
}

function janela(r: Bruto): Janela {
	return {
		aberta: r.open, tipo: r.type ? curto(r.type) : "", tamanho: r.size,
		itens: r.slots.map((s: Bruto) => ({ espaco: s.slot, item: curto(s.id), quantidade: s.count })),
	};
}
