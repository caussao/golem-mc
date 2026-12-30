import type { BlocoDoProjeto, PedidoDeObra, Projeto, TipoDeCampo } from "./contrato.ts";
import { enfeitesDoCurral } from "./curral.ts";

/** Lado de dentro da cerca, em blocos. Um balde de água no meio molha até 4 blocos para cada lado. */
const PLANTACAO = { pequena: [5, 5], media: [9, 9], grande: [9, 18] } as const;
const BOSQUE = { pequena: [13, 13], media: [17, 17], grande: [25, 29] } as const;
/** Entre dois pés sobram três blocos: as copas se encostam, mas cada tronco cresce livre. */
const ENTRE_ARVORES = 4;
const CERCADO = { pequena: [6, 6], media: [9, 9], grande: [13, 13] } as const;
/** Até onde o ar fica livre: a plantação precisa de céu, e galho baixo atrapalha andar. */
const LIVRE = 4;

/** Onde vai cada muda, a partir do canto de dentro da cerca. */
export const lugaresDasArvores = (largura: number, fundo: number): { x: number; z: number }[] => {
	const fila = (n: number) => Array.from({ length: Math.floor((n - 1) / ENTRE_ARVORES) }, (_, i) => 2 + i * ENTRE_ARVORES);
	return fila(fundo).flatMap((z) => fila(largura).map((x) => ({ x, z })));
};

/** Os que são terra com cerca em volta. A mina tem casa. */
type Cercado = Exclude<TipoDeCampo, "mina">;
const DE_DENTRO: Readonly<Record<Cercado, typeof PLANTACAO | typeof CERCADO | typeof BOSQUE>> = { plantacao: PLANTACAO, cercado: CERCADO, bosque: BOSQUE };
const NOMES: Readonly<Record<Cercado, string>> = { plantacao: "plantação", cercado: "cercado", bosque: "bosque" };

/** Terra cercada, com porteira ao norte e tochas nos cantos. Arar, molhar, plantar e trazer os bichos vem depois. */
export function projetoDoCampo({ campo = "plantacao", tamanho = "media", madeira = "oak" }: PedidoDeObra & { campo?: Cercado }): Projeto {
	const [largura, fundo] = DE_DENTRO[campo][tamanho];
	const X = largura + 2;
	const Z = fundo + 2;
	const porta = X >> 1;
	const blocos: BlocoDoProjeto[] = campo === "cercado" ? enfeitesDoCurral(X, Z, porta, madeira) : [];
	const lugar = (p: { x: number; y: number; z: number }) => `${p.x},${p.y},${p.z}`, enfeitados = new Set(blocos.map(lugar));
	/** No vão entre quatro árvores e, na cerca, na mesma linha: ali a muda cresce até de noite, e nada nasce no escuro da copa. */
	const naLinha = (n: number, lado: number) => campo === "bosque" && n > 1 && n < lado - 2 && (n - 1) % ENTRE_ARVORES === 0;
	const vazios: Projeto["vazios"] = [{ x: porta, y: 1, z: -1 }, { x: porta, y: 2, z: -1 }];
	for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) {
		// `dirt` aceita grama e terra arada: onde o chão já serve, não há o que pôr.
		blocos.push({ x, y: 0, z, estado: "dirt" });
		const canto = (x === 0 || x === X - 1) && (z === 0 || z === Z - 1);
		const borda = x === 0 || z === 0 || x === X - 1 || z === Z - 1;
		if (borda && !enfeitados.has(lugar({ x, y: 1, z }))) blocos.push({ x, y: 1, z, estado: z === 0 && x === porta ? `${madeira}_fence_gate[facing=south]` : `${madeira}_fence` });
		const clareira = !borda && naLinha(x, X) && naLinha(z, Z);
		if (clareira) blocos.push({ x, y: 1, z, estado: `${madeira}_fence` });
		// Em cima da porteira a tocha não se segura.
		const luz = (canto && campo !== "cercado") || clareira || (borda && !(z === 0 && x === porta) && (naLinha(x, X) || naLinha(z, Z)));
		if (luz) blocos.push({ x, y: 2, z, estado: "torch" });
		for (let y = luz ? 3 : canto ? 3 : borda ? 2 : 1; y <= LIVRE; y++) if (!enfeitados.has(lugar({ x, y, z }))) vazios.push({ x, y, z });
	}
	return {
		nome: NOMES[campo], estilo: campo === "cercado" ? "rustico" : "campo aberto", tamanho: { x: X, y: LIVRE + 1, z: Z },
		blocos, vazios, entrada: { x: porta, y: 1, z: -1, rumo: "south" },
	};
}

/** Quantas árvores de frente e de fundo tem o bosque da vila, do que se quer ao que se aceita. */
export const MATAS = [[8, 7], [6, 6], [5, 4]] as const;
const ENTRE_PES = 5;
/** Da árvore até a lanterna do vão: assim cada muda fica a quatro passos de uma. */
const ATE_A_LUZ = 2;
export const ladoDaMata = (arvores: number) => arvores * ENTRE_PES - 1;

/**
 * O bosque da vila: árvores e lampiões no chão como ele é, sem cerca nem terra nivelada. `chao`: a altura do bloco de cima
 * em cada coluna; sem ela, ali não vai nada. O pé de cada árvore é o único bloco de terra do desenho.
 */
export function projetoDaMata(colunas: number, filas: number, madeira: string, chao: (x: number, z: number) => number | undefined): { projeto: Projeto; base: number; arvores: number } | undefined {
	const X = ladoDaMata(colunas), Z = ladoDaMata(filas);
	/** Dali se chega e se sai andando, e a copa não nasce enterrada no barranco. */
	const bom = (x: number, z: number) => {
		const y = chao(x, z);
		return y !== undefined && [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => Math.abs((chao(x + a!, z + b!) ?? 999) - y) <= 1).length >= 3 ? y : undefined;
	};
	const pes: { x: number; y: number; z: number }[] = [], luzes: typeof pes = [];
	for (let i = 0; i < colunas; i++) for (let k = 0; k < filas; k++) {
		const [x, z] = [ENTRE_PES * i + 1, ENTRE_PES * k + 1], y = bom(x, z);
		if (y !== undefined) pes.push({ x, y, z });
		const [a, b] = [x + ATE_A_LUZ, z + ATE_A_LUZ], h = a < X && b < Z ? bom(a, b) : undefined;
		if (h !== undefined) luzes.push({ x: a, y: h, z: b });
	}
	if (pes.length === 0) return undefined;
	const base = Math.min(...[...pes, ...luzes].map((p) => p.y)), alto = Math.max(...[...pes, ...luzes].map((p) => p.y)) - base;
	const blocos: BlocoDoProjeto[] = [], vazios: Projeto["vazios"] = [];
	for (const p of pes) {
		blocos.push({ x: p.x, y: p.y - base, z: p.z, estado: "dirt" });
		for (let y = 1; y <= LIVRE; y++) vazios.push({ x: p.x, y: p.y - base + y, z: p.z });
	}
	for (const p of luzes) blocos.push({ x: p.x, y: p.y - base + 1, z: p.z, estado: `${madeira}_fence` }, { x: p.x, y: p.y - base + 2, z: p.z, estado: "torch" });
	const [e] = pes;
	return {
		base, arvores: pes.length,
		projeto: {
			nome: NOMES.bosque, estilo: "campo aberto", tamanho: { x: X, y: alto + LIVRE + 1, z: Z }, blocos, vazios,
			entrada: { x: e!.x + 1, y: e!.y - base + 1, z: e!.z, rumo: "south" },
		},
	};
}
