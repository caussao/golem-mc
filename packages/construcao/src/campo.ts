import type { BlocoDoProjeto, PedidoDeObra, Projeto, TipoDeCampo } from "./contrato.ts";

/** Lado de dentro da cerca, em blocos. Um balde de água no meio molha até 4 blocos para cada lado. */
const PLANTACAO = { pequena: [5, 5], media: [9, 9], grande: [9, 18] } as const;
const BOSQUE = { pequena: [9, 9], media: [13, 13], grande: [13, 25] } as const;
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
	const blocos: BlocoDoProjeto[] = [];
	const vazios: Projeto["vazios"] = [{ x: porta, y: 1, z: -1 }, { x: porta, y: 2, z: -1 }];
	for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) {
		// `dirt` aceita grama e terra arada: onde o chão já serve, não há o que pôr.
		blocos.push({ x, y: 0, z, estado: "dirt" });
		const canto = (x === 0 || x === X - 1) && (z === 0 || z === Z - 1);
		const borda = x === 0 || z === 0 || x === X - 1 || z === Z - 1;
		if (borda) blocos.push({ x, y: 1, z, estado: z === 0 && x === porta ? `${madeira}_fence_gate[facing=south]` : `${madeira}_fence` });
		if (canto) blocos.push({ x, y: 2, z, estado: "torch" });
		// No meio de quatro árvores: a copa faz sombra o dia inteiro.
		const clareira = campo === "bosque" && x > 1 && z > 1 && x < X - 2 && z < Z - 2 && (x - 1) % ENTRE_ARVORES === 0 && (z - 1) % ENTRE_ARVORES === 0;
		if (clareira) blocos.push({ x, y: 1, z, estado: "torch" });
		for (let y = borda ? canto ? 3 : 2 : clareira ? 2 : 1; y <= LIVRE; y++) vazios.push({ x, y, z });
	}
	return {
		nome: NOMES[campo], estilo: "campo aberto", tamanho: { x: X, y: LIVRE + 1, z: Z },
		blocos, vazios, entrada: { x: porta, y: 1, z: -1, rumo: "south" },
	};
}
