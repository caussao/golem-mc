import { ESTILOS, itemDe, LUGARES, MODELOS, type PedidoDeObra, type Projeto, TAMANHOS } from "@golem/construcao";
import type { Ajustes, DecisaoDoChefe, Gesto, Ordem, OrdemAoChefe, PedidoDeRevisao, PedidoDeSocorro, QuadroDaEquipe, Ronda, Socorro, Tarefa } from "./contrato.ts";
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
	const { campo, tamanho, madeira } = limpo;
	// A casa da mina é sempre a mesma: só muda de tamanho e de madeira.
	return Object.fromEntries(Object.entries(campo === "mina" ? { campo, tamanho, madeira } : limpo).filter(([, v]) => v !== undefined));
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
			case "cuidar": {
				const de = daLista(CAMPOS, t.de);
				return de && { tipo: "cuidar", de, ...(de === "mina" && t.aumentar === true ? { aumentar: true } : {}) };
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

const MAX_CASAS = 24;

function acharGolem(golems: readonly string[], n: string | undefined): string | undefined {
	const s = limpo(n ?? "", 20).toLowerCase();
	const numero = Number(/^golem ?#?(\d{1,2})$/.exec(s)?.[1]);
	return s ? golems.find((g) => g.toLowerCase() === s.replaceAll(" ", "")) ?? golems[numero - 1] : undefined;
}

/** `golems`: os nomes que existem. A IA pode ter escrito "golem1" para o primeiro. */
export function conferirChefe(brutas: readonly OrdemAoChefe[], golems: readonly string[], frase: string, jogo: Conhecido): OrdemAoChefe[] {
	const achar = (n: string | undefined) => acharGolem(golems, n);
	const ordens = brutas.slice(0, MAIS_ORDENS).flatMap((o): OrdemAoChefe[] => {
		switch (o.tipo) {
			case "vila": {
				const { casas, torres, perto, onde, pedido, construcoes, ...resto } = o;
				const centro = achar(perto);
				return [{
					...resto, ...(casas === undefined ? {} : { casas: limitar(casas, 1, MAX_CASAS) }), ...(torres === undefined ? {} : { torres: limitar(torres, 0, 8) }),
					...(construcoes?.length ? { construcoes: construcoes.slice(0, MAX_CASAS).map((c) => ({ pedido: pedidoDeObra(c.pedido), vezes: limitar(c.vezes, 1, MAX_CASAS) })) } : {}),
					...(centro ? { perto: centro } : onde ? { onde: { x: Math.round(onde.x), z: Math.round(onde.z) } } : {}), ...(pedido ? { pedido: pedidoDeObra(pedido) } : {}),
				}];
			}
			case "acrescentar": return [{ ...o, pedido: pedidoDeObra(o.pedido), vezes: limitar(o.vezes ?? 1, 1, MAX_CASAS) }];
			case "trocar":
			case "estilo": return [{ ...o, pedido: pedidoDeObra(o.pedido) }];
			case "preparar": {
				const filtro = new Filtro(jogo, frase);
				const itens = o.itens.slice(0, 8).flatMap(({ item, quantidade }) => {
					const qual = idDe(item) === "comida" ? "comida" : filtro.item(item);
					return qual ? [{ item: qual, quantidade: limitar(Math.round(quantidade), 1, 256) }] : [];
				});
				return itens.length > 0 ? [{ tipo: "preparar", itens }] : [];
			}
			case "primeiro": {
				const lotes = [...new Set(o.lotes.map(Math.round))].slice(0, 24);
				return lotes.length > 0 ? [{ tipo: "primeiro", lotes }] : [];
			}
			case "reunir": {
				const golem = achar(o.golem);
				return golem ? [{ tipo: "reunir", golem }] : [];
			}
			case "recado": {
				const [golem, frase] = [achar(o.golem), limpo(o.frase, 200)];
				// Um nome que não existe não pode virar um recado para todos.
				if (!frase || (limpo(o.golem ?? "", 20) && !golem)) return [];
				return [{ tipo: "recado", frase, ...(golem ? { golem } : {}) }];
			}
			case "responder": {
				const texto = limpo(o.texto, 200);
				return texto ? [{ tipo: "responder", texto }] : [];
			}
			default: return [o];
		}
	});
	return ordens.length > 0 ? ordens : [{ tipo: "responder", texto: "Não entendi. Pode falar de outro jeito?" }];
}

const MAIOR_VIAGEM = 64;
const MAIOR_ESTOQUE = 128;
/** Uma ronda que muda tudo de lugar atrapalha mais do que ajuda. */
const MAIS_DECISOES = 12;

/** Só passa o que existe: Golem conhecido, serviço oferecido, item do jogo. Se ainda dá para fazer, quem diz é o chefe. */
export function conferirRonda(bruta: Ronda, q: QuadroDaEquipe, jogo: Conhecido): Ronda {
	// Sem frase de dono, nenhum item perigoso passa.
	const filtro = new Filtro(jogo, "");
	const nomes = q.golems.map((g) => g.nome), oferecidos = new Set(q.servicos.map((s) => s.id));
	const item = (nome: string) => (idDe(nome) === "comida" ? "comida" : filtro.item(nome));
	const mandados = new Set<string>();
	const acharServico = (s: string) => {
		const [verbo, ...resto] = s.trim().split(/\s+/);
		const pedido = verbo === "juntar" ? item(resto.join("_")) : undefined;
		return verbo === "juntar" ? pedido && `juntar ${pedido}` : oferecidos.has(s.trim()) ? s.trim() : undefined;
	};
	const decisoes = bruta.decisoes.slice(0, MAIS_DECISOES).flatMap((d): DecisaoDoChefe[] => {
		const motivo = "motivo" in d ? limpo(d.motivo, 160) : "";
		switch (d.tipo) {
			case "mandar": {
				const golem = acharGolem(nomes, d.golem), servico = acharServico(d.servico);
				if (!golem || mandados.has(golem) || !servico) return [];
				mandados.add(golem);
				return [{ tipo: "mandar", golem, servico, ...(servico.startsWith("juntar ") && d.quantidade !== undefined ? { quantidade: limitar(d.quantidade, 1, MAIOR_VIAGEM) } : {}), ...(d.depois === true ? { depois: true } : {}), motivo }];
			}
			case "parar": {
				const golem = acharGolem(nomes, d.golem);
				if (!golem || mandados.has(golem)) return [];
				return [{ tipo: "parar", golem, motivo }];
			}
			case "primeiro": {
				const lotes = [...new Set(d.lotes)].slice(0, 24);
				return lotes.length > 0 ? [{ tipo: "primeiro", lotes, motivo }] : [];
			}
			case "estocar": {
				const qual = item(d.item);
				return qual ? [{ tipo: "estocar", item: qual, quantidade: limitar(d.quantidade, 1, MAIOR_ESTOQUE), motivo }] : [];
			}
			case "acrescentar": return [{ tipo: "acrescentar", pedido: pedidoDeObra(d.pedido), motivo }];
			case "clarear": return [{ tipo: "clarear", motivo }];
			case "evitar": {
				const servico = acharServico(d.servico);
				return servico ? [{ tipo: "evitar", servico, motivo }] : [];
			}
			case "avisar":
			case "anotar": {
				const texto = limpo(d.texto, d.tipo === "avisar" ? 200 : 160);
				return texto ? [{ tipo: d.tipo, texto }] : [];
			}
		}
	});
	return { leitura: limpo(bruta.leitura, 400), decisoes };
}

const PODE_POR = /^(?:cobblestone|dirt|cobbled_deepslate|andesite|diorite|granite|tuff|netherrack|\w+_planks|(?:soul_)?torch|ladder|scaffolding|\w+_bed)$/;

/** Só gestos perto dele e com o que ele tem. Um que não vale corta os seguintes: eles contavam com ele. */
export function conferirSocorro(bruto: Socorro, p: PedidoDeSocorro, jogo: Conhecido): Socorro {
	const eu = p.situacao.posicao, tem = new Map(Object.entries(p.situacao.inventario));
	const longe = (g: { x: number; y?: number; z: number }) => Math.hypot(g.x - eu.x, (g.y ?? eu.y) - eu.y, g.z - eu.z) > 48;
	const gestos: Gesto[] = [];
	for (const g of bruto.gestos.slice(0, 8)) {
		if ("x" in g && longe(g)) break;
		if (g.tipo === "esperar") gestos.push({ ...g, segundos: limitar(g.segundos, 1, 20) });
		else if (g.tipo === "por") {
			const item = idDe(g.item);
			if (!PODE_POR.test(item) || !jogo.conhece(item) || !tem.get(item)) break;
			gestos.push({ ...g, item });
		} else gestos.push(g);
	}
	// "Resolvido" com a lista cortada não resolve nada: ela precisa ver no que deu.
	const inteira = gestos.length === bruto.gestos.length;
	return { ideia: limpo(bruto.ideia, 300), gestos, depois: bruto.depois === "resolvido" && !inteira ? "continua" : bruto.depois, codigo: limpo(bruto.codigo, 600) };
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
