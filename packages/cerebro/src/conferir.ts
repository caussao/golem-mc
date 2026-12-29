import { ESTILOS, itemDe, LUGARES, MODELOS, type PedidoDeObra, type Projeto, TAMANHOS } from "@golem/construcao";
import type { Ajustes, Ordem, PedidoDeRevisao, Tarefa } from "./contrato.ts";
import { CAMPOS, CRIAVEIS, MADEIRAS, PAREDES, TERRENOS } from "./esquemas.ts";

export interface Conhecido { conhece(item: string): boolean }

/** Inventário inteiro de um item empilhável. Mais do que isso é engano da IA. */
const MAXIMO = 36 * 64;
const MAIS_ORDENS = 10;
const limitar = (n: number, de: number, ate: number) => Math.min(ate, Math.max(de, n));

/** Itens que exigem pedido direto de um dono, e as palavras que contam como pedido. */
const PERIGOS: readonly (readonly [RegExp, RegExp])[] = [
	[/^tnt/, /\b(tnt|dinamites?|explosivos?)\b/],
	[/^lava/, /\blava\b/],
	[/^(fire|soul_fire|fire_charge|flint_and_steel)$/, /\b(fogo|isqueiro|pederneira|incendi\w+|fire_charge|flint_and_steel)\b/],
];
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const idDe = (s: string) => s.trim().toLowerCase().replace(/^minecraft:/, "").replace(/[\s-]+/g, "_");

/** Uma linha, sem nada que o chat do jogo trate como comando ou recuse. */
function limpo(texto: string, maximo: number): string {
	const t = texto.replace(/(§.|[\p{C}\s§])+/gu, " ").replace(/^[\s/]+/, "").trimEnd();
	return t.length <= maximo ? t : `${t.slice(0, maximo - 1).replace(/\p{Cs}$/u, "").trimEnd()}…`;
}

const daLista = <T extends string>(lista: readonly T[], v: unknown) => (typeof v === "string" ? lista.find((x) => x === idDe(v)) : undefined);

/** Fica só o que existe nas listas; o resto `completar` decide. */
function pedidoDeObra(p: PedidoDeObra): PedidoDeObra {
	const terreno = daLista(TERRENOS, p.terreno);
	if (terreno) {
		const lado = (n: number | undefined) => (Number.isSafeInteger(n) ? limitar(n!, 3, terreno === "luz" ? 128 : 48) : undefined);
		const [largura, fundo] = [lado(p.largura ?? p.fundo), lado(p.fundo ?? p.largura)];
		return { terreno, ...(largura === undefined ? {} : { largura, fundo: fundo! }) };
	}
	const limpo = {
		estilo: daLista(ESTILOS, p.estilo), tamanho: daLista(TAMANHOS, p.tamanho), madeira: daLista(MADEIRAS, p.madeira), parede: daLista(PAREDES, p.parede),
		andares: Number.isSafeInteger(p.andares) ? limitar(p.andares!, 1, 3) : undefined,
		lugar: daLista(LUGARES, p.lugar), modelo: daLista(MODELOS, p.modelo), campo: daLista(CAMPOS, p.campo), bicho: p.campo === "cercado" ? daLista(CRIAVEIS, p.bicho) : undefined,
	};
	return Object.fromEntries(Object.entries(limpo).filter(([, v]) => v !== undefined));
}

/** Blocos que não existem nesta versão ou que só um dono pode pedir. */
export function blocosProibidos(p: Projeto, frase: string, jogo: Conhecido): string[] {
	const filtro = new Filtro(jogo, frase);
	const recusados = [...new Set(p.blocos.map((b) => itemDe(b.estado).item))].filter((i) => !filtro.item(i));
	return recusados.length === 0 ? [] : [`não pode usar: ${recusados.slice(0, 10).join(", ")}`];
}

/** Confere nomes, quantidades e perigos. Guarda o que descartou para explicar a quem pediu. */
class Filtro {
	readonly desconhecidos = new Set<string>();
	perigoso = false;
	readonly #jogo: Conhecido;
	readonly #frase: string;

	constructor(jogo: Conhecido, frase: string) {
		this.#jogo = jogo;
		this.#frase = semAcento(frase);
	}

	item(nome: string, desfazer = false): string | undefined {
		const id = idDe(nome);
		if (!this.#jogo.conhece(id)) {
			this.desconhecidos.add(limpo(nome, 30));
			return undefined;
		}
		if (!desfazer && PERIGOS.some(([item, pedido]) => item.test(id) && !pedido.test(this.#frase))) {
			this.perigoso = true;
			return undefined;
		}
		return id;
	}

	tarefa(t: Tarefa): Tarefa | undefined {
		switch (t.tipo) {
			case "obter":
			case "entregar": {
				const item = this.item(t.item);
				if (!item) return undefined;
				return t.quantidade === undefined ? { ...t, item } : { ...t, item, quantidade: limitar(t.quantidade, 1, MAXIMO) } as Tarefa;
			}
			case "guardar": {
				const menos = (t.menos ?? []).slice(0, 20).map((i) => this.item(i, true)).filter((i) => i !== undefined);
				return menos.length > 0 ? { tipo: "guardar", menos } : { tipo: "guardar" };
			}
			case "ir": {
				const lugar = limpo(t.lugar, 60);
				return lugar ? { ...t, lugar } : undefined;
			}
			case "explorar": {
				const procurar = limpo(t.procurar ?? "", 60);
				return procurar ? { tipo: "explorar", procurar } : { tipo: "explorar" };
			}
			case "construir": {
				const onde = limpo(t.onde ?? "", 60);
				return { tipo: "construir", pedido: pedidoDeObra(t.pedido), ...(onde ? { onde } : {}) };
			}
			case "reparar": {
				const nome = limpo(t.nome ?? "", 60);
				return nome ? { tipo: "reparar", nome } : { tipo: "reparar" };
			}
			case "cacar": return { ...t, quantidade: limitar(t.quantidade, 1, 64) };
			default: return t;
		}
	}
}

export function conferirOrdens(brutas: readonly Ordem[], frase: string, jogo: Conhecido): Ordem[] {
	const filtro = new Filtro(jogo, frase);
	const ordens = brutas.slice(0, MAIS_ORDENS).flatMap((o): Ordem[] => {
		switch (o.tipo) {
			case "trabalho": {
				const tarefa = filtro.tarefa(o.tarefa);
				return tarefa ? [{ ...o, tarefa }] : [];
			}
			case "manter": {
				const item = filtro.item(o.item, o.quantidade <= 0);
				return item ? [{ ...o, item, quantidade: limitar(o.quantidade, 0, MAXIMO) }] : [];
			}
			case "onde": {
				const procurar = limpo(o.procurar, 60);
				return procurar ? [{ ...o, procurar }] : [];
			}
			case "vem":
			case "segue": {
				const quem = limpo(o.quem ?? "", 16);
				return [{ tipo: o.tipo, ...(quem ? { quem } : {}) }];
			}
			case "marcar":
			case "esquecer": {
				const nome = limpo(o.nome, 60);
				return nome ? [{ ...o, nome }] : [];
			}
			case "preferir":
			case "falar":
			case "responder": {
				const texto = limpo(o.texto, 200);
				return texto ? [{ ...o, texto }] : [];
			}
			// O esquema já não deixa. Se um dia deixar, aprovar uma obra continua sendo só do dono.
			case "aprovar":
			case "percepcao":
			case "desproteger": return [];
			case "proteger": return [{ tipo: "proteger", ...(o.raio === undefined ? {} : { raio: limitar(o.raio, 1, 128) }) }];
			default: return [o];
		}
	});
	const dizer = (texto: string) => ordens.push({ tipo: "responder", texto: limpo(texto, 200) });
	if (brutas.length > MAIS_ORDENS) dizer(`Foi muita coisa de uma vez: anotei só as ${MAIS_ORDENS} primeiras. Peça o resto depois.`);
	if (filtro.perigoso) dizer("Só mexo com TNT, lava ou fogo se um dono pedir isso com todas as letras.");
	if (filtro.desconhecidos.size > 0) dizer(`Não conheço ${[...filtro.desconhecidos].slice(0, 3).map((n) => `"${n}"`).join(", ")}. Pode explicar melhor?`);
	if (ordens.length === 0) dizer("Não entendi. Pode falar de outro jeito?");
	return ordens;
}

export function conferirAjustes(bruto: Ajustes, p: PedidoDeRevisao, jogo: Conhecido): Ajustes {
	// Sem frase de dono, nenhum item perigoso passa.
	const filtro = new Filtro(jogo, "");
	const nomes = new Set(p.necessidades.map((n) => n.nome));
	const pesos = new Map(bruto.pesos.filter((x) => nomes.has(x.necessidade)).map((x) => [x.necessidade, limitar(x.fator, 0.5, 1.5)]));
	const metas = new Map<string, number>();
	for (const m of bruto.metas) {
		const item = filtro.item(m.item, m.quantidade <= 0);
		if (item) metas.set(item, limitar(m.quantidade, 0, 256));
	}
	const tarefas = p.situacao.modo === "autonomo"
		? (bruto.projeto?.tarefas ?? []).filter((t) => t.tipo !== "construir" && t.tipo !== "reparar").map((t) => filtro.tarefa(t.tipo === "obter" ? { ...t, entregar: false } : t)).filter((t) => t !== undefined).slice(0, 5)
		: [];
	return {
		pesos: [...pesos].map(([necessidade, fator]) => ({ necessidade, fator })),
		metas: [...metas].map(([item, quantidade]) => ({ item, quantidade })),
		...(tarefas.length > 0 ? { projeto: { nome: limpo(bruto.projeto!.nome, 60) || "projeto", tarefas } } : {}),
		motivo: limpo(bruto.motivo, 200),
	};
}
