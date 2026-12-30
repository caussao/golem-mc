import { bausDoProjeto, deslocarBau, type LugarDeBau } from "./armazem.ts";
import type { Pos } from "@golem/corpo";
import type { BlocoDoProjeto, Obra, PedidoDeObra, Projeto, Rumo, Tamanho } from "./contrato.ts";
import { girar, idDe, RUMOS, virar } from "./estados.ts";
import { ladoDaMata, lugaresDasArvores, MATAS, projetoDaMata, projetoDoCampo } from "./campo.ts";
import { acabar, completar, plantaDoEstilo } from "./estilos.ts";
import { formaDe } from "./blocos.ts";
import { projetoDoDormitorio, vagasDeCama } from "./dormitorio.ts";
import { projetoDaMina } from "./mina.ts";
import { gerar } from "./planta.ts";
import { calcar, colunaEm, mediana, type Piso, type Relevo, suavizar } from "./relevo.ts";
import { validar } from "./validar.ts";
import { ATE_ONDE, CORREDOR, type Encosta, encostas, type Firme, firmesDe, moldar } from "./volta.ts";

/** Quanto se trabalha em volta de uma obra. O mesmo valor da margem do canteiro, em `habilidades`. */
export const MARGEM_DA_OBRA = 4;
/** Entre duas casas cabem as duas margens: o andaime de uma nunca fica no canteiro da outra. */
const ENTRE_CASAS = 2 * MARGEM_DA_OBRA;
/** Do meio da rua até a beirada, sem contar o meio. A rua tem 3 blocos de largura. */
const MEIA_RUA = 1;
/** Entre a rua e a casa: o caminho da porta, com um bloco de cada lado do meio. */
const RECUO = 3;
const MEIO_CAMINHO = 1;
/** Encostado na calçada o chão fica no nível dela; o corredor largo é só das casas. */
const BEIRA_DA_RUA = 1;
const MEIA_PRACA = 4;
const TRECHO = 20;
const ENTRE_POSTES = 7;
/** Com tantas casas a equipe leva horas até haver cama para todos: antes delas sobe um dormitório. */
const CASAS_PARA_DORMITORIO = 4;
/** O maior corte e o maior aterro na rua. */
const DESNIVEL_DA_RUA = 4;
const MAIOR_CORTE = 5;
const MAIOR_ATERRO = 3;
/** Quanto o centro pedido pode andar para achar terreno melhor. */
const FOLGA_DO_CENTRO = 12;
const FOLGA_LONGE = 36;
/** Até onde a mina pode ir para os lados e para trás da casa dela, por baixo da terra. */
const LADO_DA_MINA = 16;
const FUNDO_DA_MINA = 96;
/** Tamanho aproximado de um lote no sentido da rua, com o espaço até o próximo. Só para saber quanto terreno olhar. */
const PASSO_DO_LOTE: Readonly<Record<Tamanho, number>> = { pequena: 18, media: 21, grande: 24 };

export type TipoDeLote = "casa" | "rua" | "praca" | "buraco" | CampoDaVila;
/** Os que ficam ao longo da rua, com porta ou porteira para ela. */
export const deFrente = (l: Pick<Lote, "tipo" | "solto">) => !l.solto && l.tipo !== "rua" && l.tipo !== "praca" && l.tipo !== "buraco";
const ehCampo = (l: Pick<Lote, "tipo" | "solto">) => l.tipo === "plantacao" || (l.tipo === "bosque" && !l.solto) || l.tipo === "cercado";
export type EstadoDoLote = "livre" | "fazendo" | "pronto";

export interface Caixa2 { x: number; z: number; largura: number; fundo: number }

/** Um pedaço da vila: uma casa, um trecho de rua, a praça ou o lote da plantação. */
export interface Lote {
	id: number;
	tipo: TipoDeLote;
	nome: string;
	estado: EstadoDoLote;
	/** Fora da rua, no terreno como ele é: o bosque. */
	solto?: true;
	/** O que foi pedido. Nas ruas e na praça não há. */
	pedido?: PedidoDeObra;
	/** O terreno que ocupa, em coordenadas do mundo, com o caminho da porta. */
	area: Caixa2;
	/** Altura do piso no mundo. Na rua, que sobe e desce, a do ponto mais baixo. */
	y: number;
	/** Ausentes só enquanto o plano ainda está sendo feito. */
	projeto?: Projeto;
	origem?: Pos;
	/** O que se põe por baixo do piso e, em volta da obra, a terra que tapa vão e beirada. */
	alicerce?: Pos[];
	/** Só na praça, nas ruas e nos buracos tapados: a altura de cada coluna calçada, `"x,z"` → y. */
	pisos?: Record<string, number>;
	/** Só na mina: onde ela pode cavar. Nenhum outro lote fica em cima. */
	subsolo?: Caixa2[];
	/** É o abrigo em que a equipe arma as camas. Vilas de antes não têm. */
	dormitorio?: true;
	/** Só nas casas: já foi erguida sabendo da terra em volta. As de antes disso ganham uma visita. */
	volta?: true;
	/** Já estava pronta e só falta tirar a terra em volta: não gasta material, então não ocupa vaga de obra. */
	soLimpar?: true;
	/** Trecho da rua, em blocos a partir do centro. */
	trecho?: [number, number];
	/** Dá para a travessa, ou é um trecho dela. */
	travessa?: true;
}

export interface Vila {
	nome: string;
	dimensao: string;
	/** Meio da praça, no chão. */
	centro: Pos;
	/** Para onde a rua corre. */
	eixo: "x" | "z";
	/** Altura da rua em cada ponto usável, do primeiro ao último. O zero é o centro. */
	rua: { de: number; alturas: number[] };
	/** A segunda rua, que cruza a primeira na praça. Só onde uma rua reta não bastou. */
	travessa?: Vila["rua"];
	madeira: string;
	estilo?: PedidoDeObra["estilo"];
	/** Do que se calçam as ruas. */
	calcamento: string;
	lotes: Lote[];
	proximo: number;
}

export interface PedidoDeVila {
	nome?: string;
	centro: Pos;
	dimensao: string;
	/** Uma por casa. O que faltar em cada uma vem de `estilo` e `madeira`. */
	casas: readonly PedidoDeObra[];
	estilo?: PedidoDeObra["estilo"];
	madeira?: string;
	calcamento?: string;
	plantacao?: boolean;
	/** Exige o dormitório: se não couber com tantas casas, quem pede tira casas, não ele. Sem dizer, vale para vila de quatro casas ou mais. */
	dormitorio?: boolean;
	/** Se nada couber perto do centro, a praça pode ir mais longe, até onde o relevo mostra. */
	longe?: boolean;
	/** Os lugares de trabalho, depois das casas: `{ campo: "bosque" }`, `{ modelo: "armazem" }`, `{ campo: "mina" }`, `{ campo: "cercado", bicho: "cow" }`. */
	uteis?: readonly PedidoDeObra[];
}

/** O plano pedido não cabe no terreno, ou a mudança não pode ser feita. O motivo é legível. */
export class VilaInviavel extends Error {
	override name = "VilaInviavel";
}

/** Quanto terreno olhar em volta do centro para uma vila com tantas casas. */
export function raioDaVila(casas: number, tamanho: Tamanho = "pequena"): number {
	const lotes = casas + 1 + (casas >= CASAS_PARA_DORMITORIO ? 1 : 0);
	return Math.min(72, MEIA_PRACA + Math.ceil(lotes / 4) * PASSO_DO_LOTE[tamanho] + FOLGA_DO_CENTRO + MARGEM_DA_OBRA);
}

// --- casas -----------------------------------------------------------------

/** Trabalho para aldeão, que se faz só com madeira e pedra. */
const ESTACOES = ["composter", "barrel", "smoker"] as const;
const DE_TRABALHO = /^(composter|barrel|smoker|blast_furnace|cartography_table|fletching_table|smithing_table|loom|stonecutter|grindstone|lectern|brewing_stand|cauldron)$/;
const chave3 = (p: Pos) => `${p.x},${p.y},${p.z}`;

/** Toda casa da vila tem uma estação de trabalho, para um aldeão poder morar e trabalhar nela. */
export function comEstacao(projeto: Projeto, vez: number): Projeto {
	if (projeto.blocos.some((b) => DE_TRABALHO.test(idDe(b.estado)))) return projeto;
	const ocupado = new Map(projeto.blocos.map((b) => [chave3(b), b]));
	const estacao = ESTACOES[vez % ESTACOES.length]!;
	const cheio = (p: Pos) => {
		const b = ocupado.get(chave3(p));
		return b !== undefined && formaDe(b.estado) === "cheio";
	};
	for (const v of projeto.vazios) {
		if (v.y !== 1 || !cheio({ ...v, y: 0 })) continue;
		const paredes = RUMOS.filter((r) => cheio(ao(v, r)));
		if (paredes.length === 0) continue;
		// Virada para dentro da casa.
		const frente = virar(paredes[0]!, 2);
		const estado = estacao === "composter" ? estacao : `${estacao}[facing=${frente}]`;
		const novo = { ...projeto, blocos: [...projeto.blocos, { ...v, estado }], vazios: projeto.vazios.filter((w) => w !== v) };
		if (validar(novo).length === 0) return novo;
	}
	return projeto;
}

const ao = (p: Pos, r: Rumo): Pos => ({ x: p.x + (r === "east" ? 1 : r === "west" ? -1 : 0), y: p.y, z: p.z + (r === "south" ? 1 : r === "north" ? -1 : 0) });

/** Junta à casa, ainda com a frente para o norte, o caminho que vai da porta até a rua. */
function comCaminho(p: Projeto, calcamento: string): Projeto {
	const desce = <T extends Pos>(b: T): T => ({ ...b, z: b.z + RECUO });
	const blocos = p.blocos.map(desce);
	const vazios = p.vazios.map(desce);
	const ocupado = new Set(blocos.map(chave3));
	const livre = new Set(vazios.map(chave3));
	const entrada = desce(p.entrada);
	for (let z = 0; z <= entrada.z; z++) for (let x = entrada.x - MEIO_CAMINHO; x <= entrada.x + MEIO_CAMINHO; x++) {
		// Dos lados, só até a frente da casa: dali em diante pode haver varanda, canteiro ou parede.
		if (x !== entrada.x && (z >= RECUO || x < 0 || x >= p.tamanho.x)) continue;
		const piso = { x, y: 0, z };
		if (!ocupado.has(chave3(piso))) blocos.push({ ...piso, estado: calcamento });
		for (let y = 1; y <= 3; y++) {
			const v = { x, y, z };
			if (!ocupado.has(chave3(v)) && !livre.has(chave3(v))) vazios.push(v);
		}
	}
	return { ...p, tamanho: { ...p.tamanho, z: p.tamanho.z + RECUO }, blocos, vazios, entrada: { ...entrada, z: 0 } };
}

function desenharCasa(v: Pick<Vila, "madeira" | "estilo" | "calcamento">, pedido: PedidoDeObra, id: number): Projeto {
	const completo = completar({ ...(v.estilo ? { estilo: v.estilo } : {}), ...pedido }, v.madeira);
	return comCaminho(comEstacao(acabar(gerar(plantaDoEstilo(completo))), id), v.calcamento);
}

// --- terreno ----------------------------------------------------------------

/** Da rua para o mundo: `u` corre pela rua, `v` a atravessa. */
const noMundo = (v: Pick<Vila, "centro" | "eixo">, u: number, w: number): { x: number; z: number } =>
	v.eixo === "x" ? { x: v.centro.x + u, z: v.centro.z + w } : { x: v.centro.x + w, z: v.centro.z + u };

/** Uma das ruas: a que corre pelo eixo da vila, ou a travessa. */
type Via = Pick<Vila, "centro" | "eixo" | "rua"> & { travessa?: true };
const viasDe = (v: Vila): Via[] => [{ centro: v.centro, eixo: v.eixo, rua: v.rua }, ...(v.travessa ? [{ centro: v.centro, eixo: v.eixo === "x" ? "z" : "x", rua: v.travessa, travessa: true } as const] : [])];
const viaDe = (v: Vila, l: Pick<Lote, "travessa">): Via => viasDe(v).find((o) => o.travessa === l.travessa)!;
/** O chão que a rua toma de ponta a ponta, com o pé dos postes. */
function faixaDe(o: Via): Caixa2 {
	const canto = noMundo(o, o.rua.de, -MEIA_RUA - 1), longo = o.rua.alturas.length, largo = 2 * MEIA_RUA + 3;
	return { ...canto, ...(o.eixo === "x" ? { largura: longo, fundo: largo } : { largura: largo, fundo: longo }) };
}

const alturaDaRua = (v: Pick<Vila, "rua">, u: number): number | undefined => v.rua.alturas[u - v.rua.de];

const cruzam = (a: Caixa2, b: Caixa2, folga = 0) =>
	a.x - folga < b.x + b.largura && b.x - folga < a.x + a.largura && a.z - folga < b.z + b.fundo && b.z - folga < a.z + a.fundo;

/** A rua daqui para a frente, a partir de `de` blocos do centro e na altura `base`, até onde dá para passar. */
function esticar(relevo: Relevo, v: Pick<Vila, "centro" | "eixo">, sentido: 1 | -1, de: number, base: number): { usavel: number[]; chao: number[]; /** Parou porque ninguém olhou o que vem depois. */ beira: boolean } {
	const chao: number[] = [];
	let beira = false;
	for (let i = 1; ; i++) {
		const faixa = [-2, -1, 0, 1, 2].map((w) => noMundo(v, sentido * (de + i), w)).map((p) => colunaEm(relevo, p.x, p.z));
		beira = faixa.some((c) => !c);
		if (beira || faixa.some((c) => c!.ruim)) break;
		chao.push(mediana(faixa.map((c) => c!.y)));
	}
	// Começa na altura de onde sai e muda no máximo um bloco por passo.
	const altura = suavizar(chao).map((y, i) => Math.min(base + i + 1, Math.max(base - i - 1, y)));
	const fim = altura.findIndex((y, i) => Math.abs(y - chao[i]!) > DESNIVEL_DA_RUA);
	return { usavel: fim < 0 ? altura : altura.slice(0, fim), chao, beira: beira && fim < 0 };
}

/** De ponta a ponta. Mais que isto, um Golem passa o dia andando. */
const MAIOR_RUA = 280;
/** Quanto além da ponta se fica para olhar o que vem depois, e até onde se olha dali. */
const ALEM_DA_PONTA = 40;
export const RAIO_DA_PONTA = 48;

const pontas = (v: Vila) => viasDe(v).flatMap((via) => ([1, -1] as const).map((sentido) => ({ via, sentido, de: sentido > 0 ? via.rua.de + via.rua.alturas.length - 1 : -via.rua.de, base: via.rua.alturas.at(sentido > 0 ? -1 : 0)! })));

/** De onde olhar para a rua poder crescer: as pontas que só param porque ninguém viu o que vem depois. A mais perto da praça primeiro. */
export function pontasDaRua(v: Vila, relevo: Relevo): Pos[] {
	return pontas(v).filter((p) => p.via.rua.alturas.length < MAIOR_RUA && esticar(relevo, p.via, p.sentido, p.de, p.base).beira).sort((a, b) => a.de - b.de)
		.map((p) => ({ ...noMundo(p.via, p.sentido * (p.de + ALEM_DA_PONTA), 0), y: p.base }));
}

/** Continua a rua pelo que o relevo agora mostra. O que já estava traçado não muda. Devolve quantos blocos ganhou. */
export function alongarRua(v: Vila, relevo: Relevo): number {
	let ganhou = 0;
	for (const p of pontas(v)) {
		const qual = p.via.travessa ? "travessa" : "rua", { de, alturas } = v[qual]!;
		const mais = esticar(relevo, p.via, p.sentido, p.de, p.base).usavel.slice(0, Math.max(0, MAIOR_RUA - alturas.length));
		ganhou += mais.length;
		v[qual] = p.sentido > 0 ? { de, alturas: [...alturas, ...mais] } : { de: de - mais.length, alturas: [...mais.reverse(), ...alturas] };
	}
	return ganhou;
}

/** Altura da rua ao longo do eixo, até onde dá para passar. `undefined`: nem a praça cabe. */
function tracarRua(relevo: Relevo, v: Pick<Vila, "centro" | "eixo">): { rua: Vila["rua"]; custo: number } | undefined {
	const praca: number[] = [];
	for (let u = -MEIA_PRACA; u <= MEIA_PRACA; u++) for (let w = -MEIA_PRACA; w <= MEIA_PRACA; w++) {
		const p = noMundo(v, u, w);
		const c = colunaEm(relevo, p.x, p.z);
		if (!c || c.ruim) return undefined;
		praca.push(c.y);
	}
	const base = mediana(praca);
	if (praca.some((y) => y - base > MAIOR_CORTE || base - y > MAIOR_ATERRO)) return undefined;
	let custo = praca.reduce((s, y) => s + Math.abs(y - base), 0);
	const braco = (sentido: 1 | -1): number[] => {
		const { usavel, chao } = esticar(relevo, v, sentido, MEIA_PRACA, base);
		// Só conta o começo: uma rua que poderia ir mais longe não é pior por isso.
		custo += usavel.slice(0, 30).reduce((s, y, i) => s + Math.abs(y - chao[i]!) * 1.5, 0);
		return usavel;
	};
	const antes = braco(-1).reverse();
	const depois = braco(1);
	return { rua: { de: -MEIA_PRACA - antes.length, alturas: [...antes, ...Array<number>(2 * MEIA_PRACA + 1).fill(base), ...depois] }, custo };
}

/** O que a mina deste lote pode cavar: embaixo da casa, com um pouco para os lados, e depois dos fundos. Nunca do lado da rua. */
function subsoloDe(eixo: Vila["eixo"], area: Caixa2, lado: 1 | -1): Caixa2[] {
	// De lado, `u` corre pela rua; para o fundo, `w` se afasta dela.
	const [u, w, frente, fundo] = eixo === "x" ? [area.x, area.z, area.largura, area.fundo] : [area.z, area.x, area.fundo, area.largura];
	const caixa = (u0: number, w0: number, du: number, dw: number): Caixa2 => (eixo === "x" ? { x: u0, z: w0, largura: du, fundo: dw } : { x: w0, z: u0, largura: dw, fundo: du });
	return [
		caixa(u - MARGEM_DA_OBRA, lado > 0 ? w + MARGEM_DA_OBRA : w, frente + 2 * MARGEM_DA_OBRA, fundo - MARGEM_DA_OBRA),
		caixa(u + (frente >> 1) - LADO_DA_MINA, lado > 0 ? w + fundo : w - FUNDO_DA_MINA, 2 * LADO_DA_MINA + 1, FUNDO_DA_MINA),
	];
}

interface Encaixe { travessa?: true; subsolo?: Caixa2[]; custo: number; u: number; projeto: Projeto; origem: Pos; area: Caixa2; alicerce: Pos[] }

/** O que o lote precisa do terreno: medidas com a frente para o norte e as colunas em que há piso. */
interface Planta2 { projeto: Projeto; largura: number; fundo: number; /** Quanto o projeto começa depois da beira da rua. */ recuo?: number; mina?: boolean }

/** Morro ou buraco encostado também dá trabalho: olha-se a esta distância do lote, coluna sim, coluna não. */
const PERTO = 3;
const EM_VOLTA = 2;
const barranco = (beira: readonly number[], y: number) => beira.reduce((s, a) => s + Math.max(0, Math.abs(a - y) - 1), 0) * EM_VOLTA;
function alturasEmVolta(relevo: Relevo, { x, z, largura, fundo }: Caixa2): number[] {
	const alturas: number[] = [];
	const ver = (cx: number, cz: number) => {
		const c = colunaEm(relevo, cx, cz);
		if (c && !c.ruim) alturas.push(c.y);
	};
	for (let i = -PERTO; i < largura + PERTO; i += 2) for (const cz of [z - PERTO, z + fundo + PERTO - 1]) ver(x + i, cz);
	for (let i = -PERTO; i < fundo + PERTO; i += 2) for (const cx of [x - PERTO, x + largura + PERTO - 1]) ver(cx, z + i);
	return alturas;
}

const VEZES: Readonly<Record<"x" | "z", Readonly<Record<1 | -1, number>>>> = {
	// A frente nasce virada para o norte. Do lado sul da rua ela já olha para a rua.
	x: { 1: 0, [-1]: 2 },
	// Rua de norte a sul: a casa do leste olha para o oeste.
	z: { 1: 3, [-1]: 1 },
};

/** Quantas colunas ruins e quanta árvore há daqui até o canto do mapa: qualquer retângulo sai em quatro contas, e o plano testa milhares. */
interface Somas { ruim: Int32Array; arvore: Int32Array }
const SOMAS = new WeakMap<Relevo, Somas>();
function somasDe(r: Relevo): Somas {
	const L = r.largura + 1, ruim = new Int32Array(L * (r.fundo + 1)), arvore = new Int32Array(L * (r.fundo + 1));
	for (let z = 0; z < r.fundo; z++) for (let x = 0; x < r.largura; x++) {
		const c = r.colunas[z * r.largura + x]!, i = (z + 1) * L + x + 1;
		ruim[i] = ruim[i - 1]! + ruim[i - L]! - ruim[i - L - 1]! + (c.ruim ? 1 : 0);
		arvore[i] = arvore[i - 1]! + arvore[i - L]! - arvore[i - L - 1]! + c.arvore;
	}
	return { ruim, arvore };
}
/** As árvores de um terreno, ou `undefined` se ele tem coluna ruim ou sai do mapa. */
function arvoresEm(r: Relevo, { x, z, largura, fundo }: Caixa2): number | undefined {
	const a = x - r.x, b = z - r.z, c = a + largura, d = b + fundo, L = r.largura + 1;
	if (a < 0 || b < 0 || c > r.largura || d > r.fundo) return undefined;
	let s = SOMAS.get(r);
	if (!s) SOMAS.set(r, s = somasDe(r));
	const em = (t: Int32Array) => t[d * L + c]! - t[d * L + a]! - t[b * L + c]! + t[b * L + a]!;
	return em(s.ruim) > 0 ? undefined : em(s.arvore);
}

/** Virar um projeto custa mais que achar o lugar dele, e o plano testa o mesmo em cada centro. */
const VIRADOS = new WeakMap<Projeto, Map<number, Projeto>>();
function virado(p: Projeto, vezes: number): Projeto {
	let dele = VIRADOS.get(p);
	if (!dele) VIRADOS.set(p, dele = new Map());
	let q = dele.get(vezes);
	if (!q) dele.set(vezes, q = girar(p, vezes));
	return q;
}

const TERRA_NA_CRUZ = 3;
/** Um ponto de uma das ruas, em blocos a partir da praça. */
interface NaRua { u: number; travessa?: true }
/** Acha o melhor lugar de um lote ao longo das ruas, dos dois lados, sem encostar no que já existe. `terra`: quanto pesa ter de cavar e aterrar. */
function encaixar(v: Vila, relevo: Relevo, planta: Planta2, perto: NaRua = { u: 0 }, terra = 1): Encaixe | undefined {
	let melhor: Encaixe | undefined;
	const praca = v.lotes.find((l) => l.tipo === "praca"), soltos = v.lotes.filter((l) => l.solto);
	const calcadas = v.lotes.filter((l) => l.tipo === "rua" && l.estado !== "livre").flatMap((l) => Object.keys(l.pisos ?? {}).map((k) => k.split(",").map(Number) as [number, number]));
	// Com duas ruas há mais lugares para escolher: fica o que pede menos terra.
	if (v.travessa) terra = Math.max(terra, TERRA_NA_CRUZ);
	for (const via of viasDe(v)) for (const lado of [1, -1] as const) {
		const projeto = virado(planta.projeto, VEZES[via.eixo][lado]);
		/** De uma rua para a outra se anda até a praça. */
		const andar = (meio: number) => (perto.travessa === via.travessa ? Math.abs(meio - perto.u) : Math.abs(meio) + Math.abs(perto.u));
		// A frente fica do lado da rua; o recuo só empurra o projeto quando ela está no canto de menor coordenada.
		const recuo = lado > 0 ? planta.recuo ?? 0 : 0;
		const [rx, rz] = via.eixo === "x" ? [0, recuo] : [recuo, 0];
		// Quem está do outro lado da mesma rua já está longe; quem dá para a outra pode estar logo ali na esquina.
		const outros = v.lotes.filter((l) => deFrente(l) && (l.travessa !== via.travessa || (via.eixo === "x" ? l.area.z > v.centro.z : l.area.x > v.centro.x) === lado > 0));
		const cruzamentos = viasDe(v).filter((o) => o.travessa !== via.travessa).map(faixaDe);
		const pisos = [...new Set(projeto.blocos.filter((b) => b.y <= 1).map((b) => b.x * 1024 + b.z))].map((n) => ({ x: Math.floor(n / 1024) + rx, z: n % 1024 + rz }));
		const [X, Z] = via.eixo === "x" ? [planta.largura, planta.fundo] : [planta.fundo, planta.largura];
		const porta = via.eixo === "x" ? projeto.entrada.x : projeto.entrada.z;
		const dentro = MEIA_RUA + 1;
		// Do mais perto para o mais longe: quando só a distância já custa mais que o melhor, acabou.
		const metade = (planta.largura - 1) / 2;
		const lugares = Array.from({ length: Math.max(0, via.rua.alturas.length - planta.largura + 1) }, (_, i) => via.rua.de + i)
			.sort((a, b) => andar(a + metade) - andar(b + metade) || a - b);
		for (const u of lugares) {
			const longe = andar(u + metade) * 0.9;
			if (longe >= (melhor?.custo ?? Infinity)) break;
			const canto = noMundo(via, u, lado > 0 ? dentro : -dentro - planta.fundo + 1);
			const area: Caixa2 = { x: canto.x, z: canto.z, largura: X, fundo: Z };
			if (outros.some((o) => cruzam(area, o.area, ENTRE_CASAS)) || soltos.some((o) => cruzam(area, o.area, 1)) || (praca && cruzam(area, praca.area, 1))) continue;
			const subsolo = planta.mina ? subsoloDe(via.eixo, area, lado) : undefined;
			if (subsolo?.some((s) => cruzamentos.some((c) => cruzam(s, c)))) continue;
			// Debaixo das árvores se pode cavar.
			if (v.lotes.some((l) => l.subsolo?.some((s) => cruzam(area, s) || subsolo?.some((m) => cruzam(m, s))) || (!l.solto && subsolo?.some((s) => cruzam(l.area, s))))) continue;
			const rua = alturaDaRua(via, u + porta);
			if (rua === undefined) continue;
			const arvores = arvoresEm(relevo, area);
			if (arvores === undefined || calcadas.some(([x, z]) => x >= area.x && z >= area.z && x < area.x + X && z < area.z + Z)) continue;
			const custo = arvores * 0.7;
			const alturas = pisos.map((p) => colunaEm(relevo, area.x + p.x, area.z + p.z)!.y);
			// O caminho tem três de largura: dos lados dele a rua também não pode ficar dois blocos acima ou abaixo.
			const aoLado = [-1, 1].map((d) => alturaDaRua(via, u + porta + d) ?? rua);
			let beira: number[] | undefined;
			for (const y of [rua, rua + 1, rua - 1]) {
				if (alturas.some((a) => a - y > MAIOR_CORTE || y - a > MAIOR_ATERRO) || aoLado.some((a) => Math.abs(a - y) > 1)) continue;
				const doLote = custo + terra * alturas.reduce((s, a) => s + (a > y ? (a - y) * 1.2 : (y - a) * 1.5), 0) + Math.abs(y - rua) * 4 + longe;
				if (melhor && doLote >= melhor.custo) continue;
				beira ??= alturasEmVolta(relevo, area);
				const total = doLote + terra * barranco(beira, y);
				if (melhor && total >= melhor.custo) continue;
				melhor = { custo: total, u, projeto, origem: { x: area.x + rx, y, z: area.z + rz }, area, alicerce: [], ...(subsolo ? { subsolo } : {}), ...(via.travessa ? { travessa: true } : {}) };
			}
		}
	}
	if (melhor) {
		const { origem, projeto } = melhor;
		for (const b of projeto.blocos) if (b.y === 0) for (let y = origem.y - 1; y > colunaEm(relevo, origem.x + b.x, origem.z + b.z)!.y; y--) melhor.alicerce.push({ x: b.x, y: y - origem.y, z: b.z });
	}
	return melhor;
}
const deQualRua = (e: Encaixe) => (e.travessa ? { travessa: true as const } : {});

const plantaDaCasa = (projeto: Projeto): Planta2 => ({ projeto, largura: projeto.tamanho.x, fundo: projeto.tamanho.z });
export type CampoDaVila = NonNullable<PedidoDeObra["campo"]>;
const NOME_DO_CAMPO: Readonly<Record<CampoDaVila, string>> = { plantacao: "plantação", bosque: "bosque", cercado: "cercado", mina: "mina" };
const NOME_DO_BICHO: Readonly<Record<string, string>> = { cow: "vacas", sheep: "ovelhas", chicken: "galinhas", pig: "porcos" };
const nomeDoCampo = ({ campo, bicho }: { campo: CampoDaVila; bicho?: string }) => `${NOME_DO_CAMPO[campo]}${bicho && NOME_DO_BICHO[bicho] ? ` de ${NOME_DO_BICHO[bicho]}` : ""}`;
/** O mesmo que se faz quando um dono pede um, com a porteira para a rua. */
const pedidoDoCampo = (campo: CampoDaVila, madeira: string, tamanho: Tamanho = campo === "plantacao" ? "media" : "pequena"): PedidoDeObra => ({ campo, tamanho, madeira });
function assentarCampo(v: Vila, relevo: Relevo, id: number, pedido: PedidoDeObra & { campo: CampoDaVila }): { lote: Lote; custo: number } | undefined {
	const { campo } = pedido;
	// A casa da mina traz o próprio caminho até a rua, como as outras casas.
	const projeto = campo === "mina" ? comCaminho(acabar(projetoDaMina([pedido.madeira ?? v.madeira], pedido.tamanho)), v.calcamento) : projetoDoCampo({ ...pedido, campo });
	const e = encaixar(v, relevo, campo === "mina" ? { ...plantaDaCasa(projeto), mina: true } : { projeto, largura: projeto.tamanho.x, fundo: projeto.tamanho.z + RECUO, recuo: RECUO });
	return e && { custo: e.custo, lote: { ...deQualRua(e), ...(e.subsolo ? { subsolo: e.subsolo } : {}), id, tipo: campo, nome: nomeDoCampo(pedido), estado: "livre", pedido, area: e.area, y: e.origem.y, projeto: e.projeto, origem: e.origem, alicerce: e.alicerce } };
}

function assentarCasa(v: Vila, relevo: Relevo, id: number, pedido: PedidoDeObra, perto: NaRua = { u: 0 }, casa = desenharCasa(v, pedido, id)): { lote: Lote; custo: number } | undefined {
	const e = encaixar(v, relevo, plantaDaCasa(casa), perto);
	if (!e) return undefined;
	return { custo: e.custo, lote: { ...deQualRua(e), id, tipo: "casa", nome: pedido.modelo === "armazem" ? "armazém" : `casa ${id}: ${casa.nome}`, estado: "livre", pedido, area: e.area, y: e.origem.y, projeto: e.projeto, origem: e.origem, alicerce: e.alicerce } };
}

/** Com a noite chegando, andar mais um pouco sai mais barato que mexer em terra. */
const PESO_DA_TERRA = 4;
/** O abrigo da equipe, perto da praça e onde o chão já está quase pronto. */
const desenharDormitorio = (v: Pick<Vila, "madeira" | "calcamento">) => comCaminho(projetoDoDormitorio(v.madeira), v.calcamento);
function assentarDormitorio(v: Vila, relevo: Relevo, id: number, desenho = desenharDormitorio(v)): { lote: Lote; custo: number } | undefined {
	const e = encaixar(v, relevo, plantaDaCasa(desenho), { u: 0 }, PESO_DA_TERRA);
	return e && { custo: e.custo, lote: { ...deQualRua(e), id, tipo: "casa", nome: "dormitório", dormitorio: true, estado: "livre", area: e.area, y: e.origem.y, projeto: e.projeto, origem: e.origem, alicerce: e.alicerce } };
}

/** Um dormitório para uma vila que não tem. Como o resto, só entra se couber na rua. */
export function acrescentarDormitorio(v: Vila, relevo: Relevo): Lote {
	const novo = assentarDormitorio(v, relevo, v.proximo);
	if (!novo) throw new VilaInviavel("não cabe um dormitório nesta rua");
	v.proximo++;
	v.lotes.push(novo.lote);
	refazerRuas(v, relevo);
	return novo.lote;
}

// --- ruas e praça -------------------------------------------------------------

const POSTE = (madeira: string, x: number, y: number, z: number): BlocoDoProjeto[] => [
	{ x, y: y + 1, z, estado: `${madeira}_fence` }, { x, y: y + 2, z, estado: `${madeira}_fence` }, { x, y: y + 3, z, estado: "torch" },
];

function lotePavimentado(v: Vila, relevo: Relevo, id: number, tipo: "rua" | "praca" | "buraco", nome: string, pisos: Piso[], enfeites: BlocoDoProjeto[]): Lote {
	const { projeto, origem, alicerce } = calcar(nome, pisos, enfeites, relevo);
	return {
		id, tipo, nome, estado: "livre", projeto, origem, alicerce, y: Math.min(...pisos.map((p) => p.y)),
		area: { x: origem.x, z: origem.z, largura: projeto.tamanho.x, fundo: projeto.tamanho.z },
		pisos: Object.fromEntries(pisos.map((p) => [`${p.x},${p.z}`, p.y])),
	};
}

function fazerPraca(v: Vila, relevo: Relevo, id: number): Lote {
	const y = alturaDaRua(v, 0)!;
	const pisos: Piso[] = [];
	for (let u = -MEIA_PRACA; u <= MEIA_PRACA; u++) for (let w = -MEIA_PRACA; w <= MEIA_PRACA; w++) {
		// Uma moldura de tábuas em volta do poste do meio.
		pisos.push({ ...noMundo(v, u, w), y, estado: Math.max(Math.abs(u), Math.abs(w)) === 2 ? `${v.madeira}_planks` : v.calcamento });
	}
	const enfeites = [[0, 0], [-MEIA_PRACA, -MEIA_PRACA], [MEIA_PRACA, -MEIA_PRACA], [-MEIA_PRACA, MEIA_PRACA], [MEIA_PRACA, MEIA_PRACA]].flatMap(([u, w]) => {
		const p = noMundo(v, u!, w!);
		return POSTE(v.madeira, p.x, y, p.z);
	});
	return lotePavimentado(v, relevo, id, "praca", "praça", pisos, enfeites);
}

/** Refaz os trechos de rua que ninguém começou, até a última casa de cada lado. Os prontos e os em andamento ficam. */
function refazerRuas(v: Vila, relevo: Relevo): void {
	v.lotes = v.lotes.filter((l) => (l.tipo !== "rua" && l.tipo !== "buraco") || l.estado !== "livre");
	for (const via of viasDe(v)) refazerRua(v, relevo, via);
	aterrar(v, relevo);
	taparBuracos(v, relevo);
}

function refazerRua(v: Vila, relevo: Relevo, via: Via): void {
	const dela = v.lotes.filter((l) => l.travessa === via.travessa);
	const noEixo = (a: Caixa2): [number, number] => via.eixo === "x" ? [a.x - v.centro.x, a.x + a.largura - 1 - v.centro.x] : [a.z - v.centro.z, a.z + a.fundo - 1 - v.centro.z];
	const vizinhos = dela.filter(deFrente).map((l) => noEixo(l.area));
	const ruas = dela.filter((l) => l.tipo === "rua").map((l) => l.trecho!);
	const noTrecho = (l: Lote) => (via.eixo === "x" ? l.origem!.x + l.projeto!.entrada.x - v.centro.x : l.origem!.z + l.projeto!.entrada.z - v.centro.z);
	const ladoDe = (l: Lote) => Math.sign(via.eixo === "x" ? l.area.z - v.centro.z : l.area.x - v.centro.x);
	/** Onde o caminho de alguém desemboca na rua: ali, e encostado nele, não vai poste. Em ladeira o pé do poste faria um degrau. */
	const portas = new Set(dela.filter(deFrente).flatMap((l) => [-2, -1, 0, 1, 2].map((d) => `${ladoDe(l)},${noTrecho(l) + d}`)));
	for (const sentido of [1, -1] as const) {
		const fim = Math.max(0, ...vizinhos.map(([a, b]) => (sentido > 0 ? b : -a)));
		let de = Math.max(MEIA_PRACA, ...ruas.map(([a, b]) => (sentido > 0 ? b : -a))) + 1;
		while (de <= fim) {
			// Um resto pequeno vai junto com o trecho.
			const ate = fim - de + 1 <= TRECHO * 1.4 ? fim : de + TRECHO - 1;
			const pisos: Piso[] = [];
			const enfeites: BlocoDoProjeto[] = [];
			for (let i = de; i <= ate; i++) for (let w = -MEIA_RUA; w <= MEIA_RUA; w++) pisos.push({ ...noMundo(via, sentido * i, w), y: alturaDaRua(via, sentido * i)!, estado: v.calcamento });
			for (let i = de + 2, lado = 1; i <= ate; i += ENTRE_POSTES, lado = -lado) {
				const onde = [0, 1, -1, 2, -2, 3].map((d) => sentido * (i + d)).find((u) => !portas.has(`${lado},${u}`) && Math.abs(u) >= de && Math.abs(u) <= ate);
				if (onde === undefined) continue;
				const p = noMundo(via, onde, lado * (MEIA_RUA + 1));
				const y = alturaDaRua(via, onde)!;
				pisos.push({ ...p, y, estado: v.calcamento });
				enfeites.push(...POSTE(v.madeira, p.x, y, p.z));
			}
			// A casa traz o próprio caminho; até a porteira, quem calça é a rua.
			for (const l of dela.filter(ehCampo)) {
				const u = noTrecho(l);
				if (u * sentido < de || u * sentido > ate) continue;
				for (let w = MEIA_RUA + 1; w <= MEIA_RUA + RECUO; w++) for (let d = -MEIO_CAMINHO; d <= MEIO_CAMINHO; d++) pisos.push({ ...noMundo(via, u + d, ladoDe(l) * w), y: l.y, estado: v.calcamento });
			}
			const id = v.proximo++;
			const lote = lotePavimentado(v, relevo, id, "rua", `rua ${id}`, pisos, enfeites);
			lote.trecho = sentido > 0 ? [de, ate] : [-ate, -de];
			if (via.travessa) lote.travessa = true;
			v.lotes.push(lote);
			de = ate + 1;
		}
	}
}

// --- buracos da natureza ------------------------------------------------------------

/** Mais largo que isto não é buraco, é vale. */
const MAIOR_BURACO = 150;
/** Da grossura da tampa: com dois blocos, cada degrau dela encosta no do lado. Encher até o fundo levaria dez vezes mais terra. */
const TAMPA = 2;
/** Mais fundo que isto, e aberto para o lado, é paredão. Encher até a base levava centenas de blocos: fica só uma beirada em volta da obra. */
const PAREDAO = 5;

/** Cada coluna de buraco, `"x,z"` → a altura em que se tapa, e a que buraco pertence. */
type Buracos = Map<string, { y: number; qual: number }>;
const BURACOS = new WeakMap<Relevo, Buracos>();
/**
 * Onde se cai e não se sai andando. Tapa-se na altura da beirada mais baixa, subindo em degraus até as mais altas; paredão
 * fica como está. Poça e lago não são buraco.
 */
function buracosDe(relevo: Relevo): Buracos {
	const feitos = BURACOS.get(relevo);
	if (feitos) return feitos;
	const saida: Buracos = new Map();
	const { largura, fundo, colunas } = relevo;
	const vizinhas = (i: number) => [i % largura > 0 ? i - 1 : -1, i % largura < largura - 1 ? i + 1 : -1, i - largura, i + largura].filter((j) => j >= 0 && j < colunas.length);
	// De fora para dentro: de onde se sobe um bloco por vez até a beira do mapa, se sai.
	const visto = new Set(colunas.keys().filter((i) => i % largura === 0 || i % largura === largura - 1 || i < largura || i >= largura * (fundo - 1)));
	for (const daqui of visto) for (const i of vizinhas(daqui)) if (colunas[daqui]!.y - colunas[i]!.y <= 1) visto.add(i);
	for (const i of colunas.keys()) {
		if (visto.has(i)) continue;
		const buraco = new Set([i]);
		for (const daqui of buraco) for (const j of vizinhas(daqui)) if (!visto.has(j)) buraco.add(j);
		for (const j of buraco) visto.add(j);
		if (buraco.size > MAIOR_BURACO || [...buraco].some((j) => colunas[j]!.agua)) continue;
		const y = Math.min(...[...buraco].flatMap(vizinhas).filter((j) => !buraco.has(j)).map((j) => colunas[j]!.y));
		const alturas = new Map([...buraco].map((j) => [j, y]));
		for (const daqui of buraco) for (const j of vizinhas(daqui)) if (!buraco.has(j) && !colunas[j]!.ruim && colunas[j]!.y <= y + MAIOR_ATERRO) alturas.set(daqui, Math.max(alturas.get(daqui)!, colunas[j]!.y - 1));
		for (const _ of Array(MAIOR_ATERRO)) for (const daqui of buraco) for (const j of vizinhas(daqui)) if (buraco.has(j)) alturas.set(daqui, Math.max(alturas.get(daqui)!, alturas.get(j)! - 1));
		for (const [j, h] of alturas) if (colunas[j]!.y < h) saida.set(`${relevo.x + j % largura},${relevo.z + Math.floor(j / largura)}`, { y: h, qual: i });
	}
	BURACOS.set(relevo, saida);
	return saida;
}

/** O que os vizinhos não taparam ao acertar a terra em volta deles. Um lote por buraco; os que ninguém começou se refazem com as ruas. */
function taparBuracos(v: Vila, relevo: Relevo): void {
	const buracos = buracosDe(relevo);
	if (buracos.size === 0) return;
	const area = areaDaVila(v, 2 * ATE_ONDE);
	const ocupada = new Set(v.lotes.flatMap((l) => [...Object.keys(l.pisos ?? {}), ...(l.alicerce ?? []).map((a) => `${l.origem!.x + a.x},${l.origem!.z + a.z}`)]));
	/** Ao lado de casa e de rua, a altura que a encosta delas pede. */
	const pedidas = new Map(v.lotes.filter((l) => l.tipo !== "buraco").flatMap((l) => encostasDe(v, relevo, l).filter((e) => e.dono === l.id).map((e) => [`${e.x},${e.z}` as string, e.para] as const)));
	const lotes = Map.groupBy([...buracos].flatMap(([k, { y, qual }]) => {
		const [x, z] = k.split(",").map(Number) as [number, number], coluna = { x, z, largura: 1, fundo: 1 };
		return ocupada.has(k) || !cruzam(coluna, area) || v.lotes.some((l) => (deFrente(l) || l.solto) && cruzam(coluna, l.area)) ? [] : [{ x, z, y: pedidas.get(k) ?? y, estado: "dirt", qual }];
	}), (p) => p.qual);
	for (const pisos of lotes.values()) {
		const id = v.proximo++;
		const lote = lotePavimentado(v, relevo, id, "buraco", `buraco ${id}`, pisos, []);
		const { origem: o, pisos: alturas } = lote;
		lote.alicerce = lote.alicerce!.filter((a) => o!.y + a.y > alturas![`${o!.x + a.x},${o!.z + a.z}`]! - TAMPA);
		v.lotes.push(lote);
	}
}

// --- o terreno em volta -----------------------------------------------------------

const vizinhoDe = (a: Lote, b: Lote) => cruzam(a.area, b.area, 2 * ATE_ONDE);

/** Como fica o terreno em volta deste lote, com os vizinhos já contados: cada coluna é de quem está mais perto dela. */
function encostasDe(v: Vila, relevo: Relevo, l: Lote): Encosta[] {
	if (l.solto) return [];
	const firmes = v.lotes.filter((o) => o.projeto && o.origem && !o.solto && o.tipo !== "buraco" && (o === l || vizinhoDe(l, o))).flatMap((o): Firme[] => (o.pisos
		? Object.entries(o.pisos).map(([k, y]) => {
			const [x, z] = k.split(",").map(Number);
			return { x: x!, z: z!, y, folga: BEIRA_DA_RUA, dono: o.id };
		}) : firmesDe(o.projeto!, o.origem!, ehCampo(o) ? BEIRA_DA_RUA : CORREDOR, o.id)));
	const { x, z, largura, fundo } = l.area;
	const buracos = buracosDe(relevo);
	return encostas(firmes, { x: x - ATE_ONDE, z: z - ATE_ONDE, largura: largura + 2 * ATE_ONDE, fundo: fundo + 2 * ATE_ONDE }, (cx, cz) => {
		const c = colunaEm(relevo, cx, cz);
		return buracos.get(`${cx},${cz}`)?.y ?? (!c || c.ruim ? undefined : c.y);
		// Em buraco fundo basta a tampa.
	}).flatMap((e) => {
		const tampa = { ...e, de: Math.max(colunaEm(relevo, e.x, e.z)?.y ?? e.de, e.para - TAMPA) };
		if (buracos.has(`${e.x},${e.z}`)) return tampa;
		return e.para - e.de <= PAREDAO ? e : e.d <= 1 ? tampa : [];
	});
}

/** O que ainda não começou ganha terra nos vãos em volta. Refaz-se a conta sempre que o plano muda, porque os vizinhos mudam. */
function aterrar(v: Vila, relevo: Relevo): void {
	const buracos = buracosDe(relevo);
	for (const l of v.lotes) {
		if (l.estado !== "livre" || l.solto || !l.projeto || !l.origem) continue;
		const { x, y, z } = l.origem, comPiso = new Set(l.pisos ? Object.keys(l.pisos) : l.projeto.blocos.filter((b) => b.y === 0).map((b) => `${x + b.x},${z + b.z}`));
		const apoio = (l.alicerce ?? []).filter((a) => {
			const k = `${x + a.x},${z + a.z}`;
			// Encher um buraco fundo por baixo da praça custa caro, e quem enche cai nele.
			return comPiso.has(k) && (!buracos.has(k) || y + a.y > (l.pisos?.[k] ?? y) - TAMPA);
		});
		l.alicerce = [...apoio, ...moldar(encostasDe(v, relevo, l).filter((e) => e.dono === l.id), l.projeto, l.origem).aterro];
	}
}

// --- o plano --------------------------------------------------------------------

/** Escolhe lugar antes das casas, mas os números delas começam em 1. */
const SEM_NUMERO = -1;

/** O que não depende do lugar: faz-se uma vez só. */
interface Desenhos { base: Pick<Vila, "madeira" | "estilo" | "calcamento">; casas: Projeto[]; dormitorio?: Projeto; /** Quanto de frente para a rua tudo pede, com o espaço entre um lote e outro. */ frente: number }
function desenharTudo(p: PedidoDeVila): Desenhos {
	const base = { madeira: p.madeira ?? "oak", ...(p.estilo ? { estilo: p.estilo } : {}), calcamento: p.calcamento ?? "cobblestone" };
	const casas = p.casas.map((pedido, i) => desenharCasa(base, pedido, i + 1));
	const dormitorio = p.dormitorio ?? p.casas.length >= CASAS_PARA_DORMITORIO ? desenharDormitorio(base) : undefined;
	const larguras = [...casas, ...(dormitorio ? [dormitorio] : []), ...(p.plantacao === false ? [] : [projetoDoCampo({ ...pedidoDoCampo("plantacao", base.madeira), campo: "plantacao" })])].map((d) => d.tamanho.x);
	return { base, casas, ...(dormitorio ? { dormitorio } : {}), frente: larguras.reduce((s, l) => s + l + ENTRE_CASAS, 0) };
}
/** O mais que cabe de frente para estas ruas, em chão perfeito: dos dois lados de cada braço, da praça até a ponta. */
const frenteDe = (v: Vila) => pontas(v).reduce((s, { de }) => s + (de > MEIA_PRACA + 1 ? 2 * (de - MEIA_PRACA - 1 + ENTRE_CASAS) : 0), 0);

/** `teto`: o que já se achou custa isto, e daí para cima não interessa. */
function tentar(p: PedidoDeVila, relevo: Relevo, centro: { x: number; z: number }, eixo: "x" | "z", desenhos: Desenhos, cruz: boolean, teto: number): { vila: Vila; custo: number } | undefined {
	const chao = colunaEm(relevo, centro.x, centro.z);
	if (!chao) return undefined;
	const lugar = { centro: { ...centro, y: chao.y }, eixo };
	const rua = tracarRua(relevo, lugar);
	if (!rua) return undefined;
	const vila: Vila = {
		nome: p.nome ?? "vila", dimensao: p.dimensao, ...lugar, rua: rua.rua, ...desenhos.base, lotes: [], proximo: 1,
	};
	vila.centro.y = alturaDaRua(vila, 0)!;
	let custo = rua.custo;
	if (cruz) {
		const outra = tracarRua(relevo, { ...lugar, eixo: eixo === "x" ? "z" : "x" })!;
		vila.travessa = outra.rua;
		custo += outra.custo;
	}
	if (frenteDe(vila) < desenhos.frente) return undefined;
	// A praça só reserva o lugar por enquanto: as ruas ainda dependem de onde as casas vão ficar.
	const canto = noMundo(vila, -MEIA_PRACA, -MEIA_PRACA);
	const lado = 2 * MEIA_PRACA + 1;
	vila.lotes.push({ id: 0, tipo: "praca", nome: "praça", estado: "livre", area: { x: canto.x, z: canto.z, largura: lado, fundo: lado }, y: vila.centro.y });
	const dormitorio = desenhos.dormitorio && assentarDormitorio(vila, relevo, SEM_NUMERO, desenhos.dormitorio);
	if (desenhos.dormitorio && !dormitorio) return undefined;
	if (dormitorio) {
		vila.lotes.push(dormitorio.lote);
		custo += dormitorio.custo;
	}
	for (const [i, pedido] of p.casas.entries()) {
		const casa = assentarCasa(vila, relevo, vila.proximo, pedido, { u: 0 }, desenhos.casas[i]);
		if (!casa) return undefined;
		vila.proximo++;
		vila.lotes.push(casa.lote);
		custo += casa.custo;
		if (custo >= teto) return undefined;
	}
	if (p.plantacao !== false) {
		const horta = assentarCampo(vila, relevo, vila.proximo, pedidoDoCampo("plantacao", vila.madeira) as PedidoDeObra & { campo: CampoDaVila });
		if (!horta) return undefined;
		vila.proximo++;
		vila.lotes.push(horta.lote);
		custo += horta.custo;
	}
	if (dormitorio) dormitorio.lote.id = vila.proximo++;
	return { vila, custo };
}

/**
 * O plano diretor: praça no meio, uma rua que a atravessa, casas dos dois lados com a porta para a rua,
 * postes de luz e uma plantação cercada. Com o mesmo pedido e o mesmo terreno, sai sempre igual.
 */
export function planejarVila(p: PedidoDeVila, relevo: Relevo): Vila {
	if (p.casas.length === 0) throw new VilaInviavel("a vila precisa de pelo menos uma casa");
	const desenhos = desenharTudo(p);
	const c = { x: Math.floor(p.centro.x), z: Math.floor(p.centro.z) };
	const procurar = (cruz: boolean, ate: number, passo: number, desde = -1) => {
		let melhor: { vila: Vila; custo: number } | undefined;
		for (let dz = -ate; dz <= ate; dz += passo) for (let dx = -ate; dx <= ate; dx += passo) for (const eixo of cruz ? ["x"] as const : ["x", "z"] as const) {
			if (Math.max(Math.abs(dx), Math.abs(dz)) <= desde) continue;
			const longe = Math.hypot(dx, dz) * 1.5, t = tentar(p, relevo, { x: c.x + dx, z: c.z + dz }, eixo, desenhos, cruz, (melhor?.custo ?? Infinity) - longe);
			if (!t) continue;
			t.custo += longe;
			if (!melhor || t.custo < melhor.custo) melhor = t;
		}
		return melhor;
	};
	// Onde a água ou o barranco corta a rua reta, uma travessa na praça dobra os lugares de frente para a rua.
	const melhor = procurar(false, FOLGA_DO_CENTRO, 6) ?? procurar(true, FOLGA_DO_CENTRO, 6) ?? (p.longe ? procurar(true, FOLGA_LONGE, 12, FOLGA_DO_CENTRO) : undefined);
	if (!melhor) throw new VilaInviavel(`não achei terreno seco e plano para ${p.casas.length} casas, uma praça e uma rua perto de (${c.x} ${c.z})`);
	const { vila } = melhor;
	// Sem lugar para eles, a vila sai do mesmo jeito; dá para pedir depois.
	// O bosque é o maior de todos: fica com o que sobrar, para não tirar o lugar dos outros.
	for (const pedido of [...p.uteis ?? []].sort((a, b) => Number(a.campo === "bosque") - Number(b.campo === "bosque"))) {
		const util = assentar(vila, relevo, pedido);
		if (util) vila.lotes.push(util);
	}
	vila.lotes[0] = fazerPraca(vila, relevo, 0);
	refazerRuas(vila, relevo);
	return vila;
}

export const loteDe = (v: Vila, id: number): Lote | undefined => v.lotes.find((l) => l.id === id);

function mexivel(v: Vila, id: number): Lote {
	const l = loteDe(v, id);
	if (!l) throw new VilaInviavel(`não há lote ${id}`);
	if (l.tipo !== "casa" || l.dormitorio) throw new VilaInviavel(`o lote ${id} é ${l.nome}; só casas podem ser mudadas`);
	if (l.estado !== "livre") throw new VilaInviavel(`a ${l.nome} já ${l.estado === "pronto" ? "está pronta" : "está sendo erguida"}`);
	return l;
}

/** Quanto trabalho de terra cada árvore vale, na mesma conta do lugar dos lotes. */
const TERRA_POR_ARVORE = 9;
/** Dali para a rua é lugar de casa, mesmo onde ela ainda não chegou. */
const RESERVA_DA_RUA = 20;
/** Abaixo disto não vale um lote. */
const POUCAS_ARVORES = 12;
/** O bosque atrás das casas, subindo e descendo com o terreno: o maior que couber, no lugar em que mais árvores vingam. */
function assentarMata(v: Vila, relevo: Relevo, madeira: string): Lote | undefined {
	let melhor: { valor: number; area: Caixa2; mata: NonNullable<ReturnType<typeof projetoDaMata>> } | undefined;
	const vias = viasDe(v), daRua = (a: Caixa2) => vias.some((o) => o.eixo === "x" ? a.z <= v.centro.z + RESERVA_DA_RUA && a.z + a.fundo > v.centro.z - RESERVA_DA_RUA : a.x <= v.centro.x + RESERVA_DA_RUA && a.x + a.largura > v.centro.x - RESERVA_DA_RUA);
	for (const [colunas, filas] of MATAS) {
		for (const [n, m] of [[colunas, filas], [filas, colunas]] as const) {
			const [largura, fundo] = [ladoDaMata(n), ladoDaMata(m)];
			for (let z = relevo.z + 1; z + fundo < relevo.z + relevo.fundo; z += 3) for (let x = relevo.x + 1; x + largura < relevo.x + relevo.largura; x += 3) {
				const area = { x, z, largura, fundo };
				if (daRua(area) || v.lotes.some((l) => cruzam(area, l.area, ENTRE_CASAS))) continue;
				const longe = Math.hypot(x + largura / 2 - v.centro.x, z + fundo / 2 - v.centro.z);
				// Nem com todas as árvores passaria do que já se achou.
				if (n * m - longe * POR_PASSO <= (melhor?.valor ?? -Infinity)) continue;
				const mata = projetoDaMata(n, m, madeira, (cx, cz) => { const c = colunaEm(relevo, x + cx, z + cz); return !c || c.ruim ? undefined : c.y; });
				if (!mata || mata.arvores < POUCAS_ARVORES) continue;
				// Dentro de uma mata que já existe, as copas dela abafam as mudas.
				const abafadas = mata.projeto.blocos.filter((b) => b.estado === "dirt" && colunaEm(relevo, x + b.x, z + b.z)?.arvore).length;
				const valor = mata.arvores - abafadas - longe * POR_PASSO;
				if (valor > (melhor?.valor ?? -Infinity)) melhor = { valor, area, mata };
			}
		}
		if (melhor) break;
	}
	if (!melhor) return undefined;
	const { area, mata } = melhor;
	return { id: v.proximo++, tipo: "bosque", nome: NOME_DO_CAMPO.bosque, estado: "livre", solto: true, pedido: { campo: "bosque", madeira }, area, y: mata.base, projeto: mata.projeto, origem: { x: area.x, y: mata.base, z: area.z }, alicerce: [] };
}
/** Uma árvore a mais vale andar isto. */
const POR_PASSO = 0.25;

/** Só onde nem solto ele coube: cercado, na rua, o maior que o terreno deixa sem obra demais. */
function assentarBosque(v: Vila, relevo: Relevo, pedido: Omit<PedidoDeObra, "campo">): Lote | undefined {
	let melhor: { lote: Lote; custo: number } | undefined;
	for (const tamanho of ["grande", "media", "pequena"] as const) {
		const e = assentarCampo(v, relevo, v.proximo, { ...pedidoDoCampo("bosque", pedido.madeira ?? v.madeira, tamanho), campo: "bosque" });
		if (!e) continue;
		if (!melhor || e.custo < melhor.custo) melhor = e;
		const { x, z } = e.lote.projeto!.tamanho;
		if (e.custo <= lugaresDasArvores(x - 2, z - 2).length * TERRA_POR_ARVORE) { melhor = e; break; }
	}
	if (melhor) v.proximo++;
	return melhor?.lote;
}

/** O lote pronto para entrar na vila, no melhor lugar que sobrou. */
function assentar(v: Vila, relevo: Relevo, { campo, ...pedido }: PedidoDeObra): Lote | undefined {
	if (campo === "bosque" && !pedido.tamanho) return assentarMata(v, relevo, pedido.madeira ?? v.madeira) ?? assentarBosque(v, relevo, pedido);
	const novo = campo ? assentarCampo(v, relevo, v.proximo, { ...pedidoDoCampo(campo, pedido.madeira ?? v.madeira, pedido.tamanho), campo, ...(campo === "cercado" && pedido.bicho ? { bicho: pedido.bicho } : {}) }) : assentarCasa(v, relevo, v.proximo, pedido);
	if (novo) v.proximo++;
	return novo?.lote;
}

/** Mais uma casa, ou outro lugar de trabalho. A rua cresce se for preciso. */
export function acrescentar(v: Vila, relevo: Relevo, pedido: PedidoDeObra): Lote {
	const lote = assentar(v, relevo, pedido);
	if (!lote) throw new VilaInviavel(`não cabe mais ${pedido.campo === "mina" ? "uma mina" : pedido.campo ? `um lote de ${NOME_DO_CAMPO[pedido.campo as CampoDaVila]}` : pedido.modelo === "armazem" ? "um armazém" : "nenhuma casa"} nesta rua`);
	v.lotes.push(lote);
	refazerRuas(v, relevo);
	return lote;
}

/** Tira do plano uma casa que ninguém começou. */
export function tirar(v: Vila, relevo: Relevo, id: number): Lote {
	const l = mexivel(v, id);
	v.lotes = v.lotes.filter((x) => x !== l);
	refazerRuas(v, relevo);
	return l;
}

/** Troca o desenho de uma casa que ninguém começou. Ela fica no mesmo lugar, ou no mais perto em que a nova couber. */
export function trocar(v: Vila, relevo: Relevo, id: number, pedido: PedidoDeObra): Lote {
	const l = mexivel(v, id);
	const antes = v.lotes;
	v.lotes = antes.filter((x) => x !== l);
	const { area } = l;
	const u = viaDe(v, l).eixo === "x" ? area.x + (area.largura - 1) / 2 - v.centro.x : area.z + (area.fundo - 1) / 2 - v.centro.z;
	const nova = assentarCasa(v, relevo, id, pedido, { u, ...(l.travessa ? { travessa: true } : {}) });
	if (!nova) {
		v.lotes = antes;
		throw new VilaInviavel(`a casa nova não cabe no lugar da ${l.nome}`);
	}
	v.lotes = antes.map((x) => (x === l ? nova.lote : x));
	refazerRuas(v, relevo);
	return nova.lote;
}

/** Muda o estilo, a madeira ou o tamanho de tudo o que ainda não começou. Devolve o que mudou. */
export function mudarEstilo(v: Vila, relevo: Relevo, novo: PedidoDeObra): Lote[] {
	const { madeira } = v;
	if (novo.madeira) v.madeira = novo.madeira;
	if (novo.estilo) v.estilo = novo.estilo;
	const mudadas: Lote[] = [];
	for (const l of v.lotes.filter((x) => x.tipo === "casa" && !x.dormitorio && x.estado === "livre" && (x.pedido?.modelo !== "armazem" || novo.madeira))) {
		// O armazém só troca de madeira.
		if (l.pedido?.modelo === "armazem") {
			try {
				mudadas.push(trocar(v, relevo, l.id, { ...l.pedido, madeira: novo.madeira! }));
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
			}
			continue;
		}
		// Parede e andares combinam com um estilo; num outro, valem os dele.
		const { parede, andares, modelo, ...resto } = l.pedido ?? {};
		const base = novo.estilo && novo.estilo !== l.pedido?.estilo ? resto : { ...resto, ...(parede ? { parede } : {}), ...(andares ? { andares } : {}), ...(modelo ? { modelo } : {}) };
		try {
			mudadas.push(trocar(v, relevo, l.id, { ...base, ...novo }));
		} catch (e) {
			if (!(e instanceof VilaInviavel)) throw e;
		}
	}
	for (const l of v.lotes.filter((x) => (ehCampo(x) || x.solto || x.tipo === "mina" || x.dormitorio) && x.estado === "livre")) {
		if (l.pedido) l.pedido = { ...l.pedido, madeira: v.madeira };
		l.projeto = { ...l.projeto!, blocos: l.projeto!.blocos.map((b) => ({ ...b, estado: b.estado.replace(new RegExp(`^(stripped_)?${madeira}(?=_)`), (_, s = "") => `${s}${v.madeira}`) })) };
	}
	// A praça e as ruas livres levam a madeira nova nos postes.
	v.lotes = v.lotes.map((l) => (l.tipo === "praca" && l.estado === "livre" ? { ...fazerPraca(v, relevo, l.id) } : l));
	refazerRuas(v, relevo);
	return mudadas;
}

/** Onde ficam os baús do estoque comum: no armazém, se já houver um, e dos dois lados da praça, fora de qualquer lote. */
export function lugaresDoEstoque(v: Vila, relevo: Relevo): LugarDeBau[] {
	const armazens = v.lotes.filter((l) => l.pedido?.modelo === "armazem" && l.estado === "pronto" && l.projeto && l.origem);
	const guardados = armazens.flatMap((l) => bausDoProjeto(l.projeto!).map((b): LugarDeBau => ({ ...deslocarBau(b, l.origem!), armazem: true })));
	// Com travessa, a rua sai dos quatro lados da praça: os baús ficam dos lados de cada saída.
	const beira: [number, number][] = v.travessa ? [-1, 1].flatMap((a) => [-1, 1].flatMap((b): [number, number][] => [[a * (MEIA_PRACA + 1), b * 3], [a * 3, b * (MEIA_PRACA + 1)]]))
		: [-1, 1].flatMap((lado) => [-3, -1, 1, 3].map((u): [number, number] => [u, lado * (MEIA_PRACA + 3)]));
	return [...guardados, ...beira.flatMap(([u, w]) => {
		const p = noMundo(v, u, w);
		const c = colunaEm(relevo, p.x, p.z);
		// Encostado na praça a terra é acertada com ela: mais alto ou mais baixo que um bloco, o baú ficaria enterrado ou no ar.
		return !c || c.ruim || c.arvore > 0 || (v.travessa && Math.abs(c.y - v.centro.y) > 1) || v.lotes.some((l) => cruzam({ ...p, largura: 1, fundo: 1 }, l.area)) ? [] : [{ ...p, y: c.y + 1 }];
	})];
}

const vagasEm = (l: Lote): Pos[] => vagasDeCama(l.projeto!).map((p) => ({ x: l.origem!.x + p.x, y: l.origem!.y + p.y, z: l.origem!.z + p.z }));

/** Já dá para armar cama nos lugares de `lugaresDasCamas`? Antes de o dormitório ficar pronto ali é um canteiro de obra. */
export const dormitorioPronto = (v: Vila): boolean => !v.lotes.some((l) => l.dormitorio && l.estado !== "pronto");

/**
 * Onde a equipe dorme: dentro do dormitório, em lugares que não mudam mais. Vila de antes, sem ele: numa casa pronta.
 * Cada lugar é o pé da cama; a cabeceira fica ao norte e o vão para descer, a leste.
 */
export function lugaresDasCamas(v: Vila, relevo: Relevo, quantos: number): Pos[] {
	const abrigo = v.lotes.find((l) => l.dormitorio && l.projeto && l.origem);
	const nasCasas = v.lotes.filter((l) => l.tipo === "casa" && l.estado === "pronto" && !l.dormitorio && l.pedido?.modelo !== "armazem" && l.projeto && l.origem).flatMap(vagasEm);
	// Equipe maior que o dormitório: os últimos dormem nas casas, à medida que ficam prontas.
	if (abrigo) return [...vagasEm(abrigo), ...nasCasas].slice(0, quantos);
	return nasCasas.length > 0 ? nasCasas.slice(0, quantos) : camasAoRelento(v, relevo, quantos);
}

/** Sem dormitório e sem casa pronta: todas juntas, em fileira, perto do centro, em chão plano e longe dos andaimes. */
function camasAoRelento(v: Vila, relevo: Relevo, quantos: number): Pos[] {
	const { x: x0, z: z0, largura, fundo } = areaDaVila(v, 12);
	const candidatos: Pos[] = [];
	for (let x = x0; x < x0 + largura; x++) for (let z = z0 + 1; z < z0 + fundo; z++) {
		const partes = [[0, 0], [0, -1], [1, 0], [1, -1]].map(([dx, dz]) => colunaEm(relevo, x + dx!, z + dz!));
		const y = partes[0]?.y;
		if (y === undefined || partes.some((c) => !c || c.ruim || c.arvore > 0 || c.y !== y)) continue;
		if (v.lotes.some((l) => cruzam({ x, z: z - 1, largura: 2, fundo: 2 }, l.area, 3))) continue;
		candidatos.push({ x, y: y + 1, z });
	}
	const longe = (p: Pos) => Math.hypot(p.x - v.centro.x, p.z - v.centro.z);
	candidatos.sort((a, b) => longe(a) - longe(b));
	// Em volta de cada começo possível, as camas mais juntas que cabem. Na mesma fileira conta como mais perto.
	const juntas = (p: Pos) => {
		const daqui = (o: Pos) => Math.abs(o.x - p.x) + 2 * Math.abs(o.z - p.z) + 2 * Math.abs(o.y - p.y);
		const grupo: Pos[] = [];
		for (const c of candidatos.filter((o) => daqui(o) <= 4 * quantos).sort((a, b) => daqui(a) - daqui(b))) {
			if (grupo.length >= quantos) break;
			if (grupo.every((o) => Math.abs(o.x - c.x) >= 2 && (o.x - c.x) % 2 === 0 || Math.abs(o.z - c.z) >= 3)) grupo.push(c);
		}
		return { grupo, nota: grupo.reduce((s, o) => s + daqui(o), 0) / 2 + longe(p) + (quantos - grupo.length) * 50 };
	};
	return candidatos.filter((_, i) => i < 60 || i % 25 === 0).slice(0, 200).map(juntas).sort((a, b) => a.nota - b.nota)[0]?.grupo ?? [];
}

/** A vila toda, com um pouco em volta: é o que precisa ficar claro à noite. */
export function areaDaVila(v: Vila, folga = 8): Caixa2 {
	// Buraco tapado na beirada não estica a vila, nem o bosque lá atrás, que tem a luz dele.
	const areas = v.lotes.filter((l) => l.tipo !== "buraco" && !l.solto).map((l) => l.area);
	const x = Math.min(...areas.map((a) => a.x)) - folga;
	const z = Math.min(...areas.map((a) => a.z)) - folga;
	return { x, z, largura: Math.max(...areas.map((a) => a.x + a.largura)) + folga - x, fundo: Math.max(...areas.map((a) => a.z + a.fundo)) + folga - z };
}

/** Dois lotes que não podem ser feitos ao mesmo tempo: o andaime de um cairia no canteiro do outro. */
export const seAtrapalham = (a: Lote, b: Lote): boolean =>
	// As casas já nascem com espaço entre elas, e nenhuma mexe do outro lado da rua.
	a.id !== b.id && !(a.tipo === "casa" && b.tipo === "casa") && cruzam(a.area, b.area, MARGEM_DA_OBRA);

/**
 * O que quem ergue precisa saber além do projeto: a altura do chão em volta, com os vizinhos já contados.
 * Sem isso, a rua de pedra ou a parede do lado passariam por andaime esquecido.
 */
export function chaoDoLote(v: Vila, relevo: Relevo, l: Lote): NonNullable<Obra["chao"]> {
	const { x, z, largura, fundo } = l.area;
	const chao = { x: x - MARGEM_DA_OBRA, z: z - MARGEM_DA_OBRA, largura: largura + 2 * MARGEM_DA_OBRA, alturas: [] as number[] };
	const outros = v.lotes.filter((o) => o.id !== l.id && cruzam(l.area, o.area, MARGEM_DA_OBRA));
	// A terra posta em volta fica: não é andaime.
	const fica = new Map(encostasDe(v, relevo, l).map((e) => [`${e.x},${e.z}`, e.para]));
	const { eixo } = viaDe(v, l);
	const ladoDaRua = (p: { x: number; z: number }) => Math.sign(eixo === "x" ? p.z - v.centro.z : p.x - v.centro.x);
	const meuLado = ladoDaRua({ x: x + (largura - 1) / 2, z: z + (fundo - 1) / 2 });
	/** Ali nada é andaime meu: a rua só cuida do que calça, e a casa não mexe do outro lado da rua. */
	const alheia = (p: { x: number; z: number }) => (l.pisos ? l.pisos[`${p.x},${p.z}`] === undefined && !fica.has(`${p.x},${p.z}`) : ladoDaRua(p) !== meuLado);
	for (let dz = 0; dz < fundo + 2 * MARGEM_DA_OBRA; dz++) for (let dx = 0; dx < chao.largura; dx++) {
		const p = { x: chao.x + dx, z: chao.z + dz };
		const terreno = colunaEm(relevo, p.x, p.z);
		let y = terreno && !terreno.ruim && !alheia(p) ? Math.max(terreno.y, fica.get(`${p.x},${p.z}`) ?? terreno.y) : l.y + 64;
		for (const o of outros) {
			const piso = o.pisos?.[`${p.x},${p.z}`];
			if (piso !== undefined) y = Math.max(y, piso);
			else if ((deFrente(o) || o.solto) && cruzam({ ...p, largura: 1, fundo: 1 }, o.area)) y = l.y + 64;
		}
		chao.alturas.push(y);
	}
	return chao;
}

/** A terra a tirar em volta deste lote. O que é de outro lote fica como está. */
export function voltaDoLote(v: Vila, relevo: Relevo, l: Lote): Pos[] {
	if (!l.projeto || !l.origem) return [];
	return moldar(encostasDe(v, relevo, l).filter((e) => e.dono === l.id), l.projeto, l.origem).volta;
}

/** Uma linha por lote, para mostrar no terminal. */
export function descreverVila(v: Vila): string[] {
	const estados = { livre: "na fila", fazendo: "em obra", pronto: "pronto" } as const;
	return [...v.lotes].sort((a, b) => a.id - b.id).map((l) => `${l.id}. ${l.nome.replace(/^casa \d+: /, "")} em (${l.area.x} ${l.y} ${l.area.z}), ${l.area.largura}×${l.area.fundo}: ${estados[l.estado]}`);
}
