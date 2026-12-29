import type { Pos } from "@golem/corpo";

/**
 * Estado de bloco como o jogo escreve, sem `minecraft:` e só com as propriedades que importam:
 * `oak_planks`, `oak_stairs[facing=east,half=bottom]`. As que o jogo decide sozinho ficam de fora:
 * ligação de cerca e vidraça, `shape` de escada, `open` de porta, `waterlogged`.
 */
export type Estado = string;
export type Rumo = "north" | "east" | "south" | "west";

export interface BlocoDoProjeto extends Pos { estado: Estado }

/**
 * Uma obra desenhada bloco a bloco, em coordenadas próprias: x cresce para leste, z para o sul.
 * A camada y=0 é o piso e fica no lugar da camada de cima do chão: quem está no gramado entra sem degrau.
 * Ao sair de `gerar`, a frente é o norte (z=0) e o lado de fora fica em z negativo.
 */
export interface Projeto {
	nome: string;
	estilo: string;
	/** Todos os blocos ficam entre 0 e `tamanho` - 1. */
	tamanho: Pos;
	/** Uma entrada por célula. Porta e cama ocupam duas, com `half=lower`/`half=upper` e `part=foot`/`part=head`. */
	blocos: BlocoDoProjeto[];
	/** Células que precisam ficar livres: o ar de dentro dos cômodos e o vão diante das portas. */
	vazios: Pos[];
	/** Célula do lado de fora onde se fica de pé diante da porta (y=1), e o rumo de quem entra. */
	entrada: Pos & { rumo: Rumo };
}

export const ESTILOS = ["cabana", "campo", "pedra", "moderna", "torre", "deserto", "rustico"] as const;
export type Estilo = (typeof ESTILOS)[number];
export const TAMANHOS = ["pequena", "media", "grande"] as const;
export type Tamanho = (typeof TAMANHOS)[number];

/** As casas prontas do estilo rústico. */
export const MODELOS = ["lenhador", "pastor", "fazenda", "chale", "celeiro", "estalagem", "armazem"] as const;
export type Modelo = (typeof MODELOS)[number];

/** Lugar de trabalho, de que ele cuida depois de pronto: `plantacao` dá comida, `cercado` cria bichos, `bosque` dá madeira e `mina`, com casa em cima, dá minério. */
export const TIPOS_DE_CAMPO = ["plantacao", "cercado", "bosque", "mina"] as const;
export type TipoDeCampo = (typeof TIPOS_DE_CAMPO)[number];

/** Onde a obra fica: `agua`, na beira de lago, rio ou mar; `alto`, no topo de um morro. */
export const LUGARES = ["agua", "alto"] as const;
export type Lugar = (typeof LUGARES)[number];

/** O que quem pediu escolheu. O que faltar, `completar` decide. */
export interface PedidoDeObra {
	estilo?: Estilo;
	tamanho?: Tamanho;
	/** Espécie da madeira: `oak`, `spruce`, `birch`... */
	madeira?: string;
	/** Material das paredes: `planks`, `log`, `cobblestone`, `stone_bricks`, `sandstone`, `bricks`... */
	parede?: string;
	andares?: number;
	lugar?: Lugar;
	/** Qual das casas rústicas. Cada uma tem o seu tamanho, os seus andares e as suas paredes. */
	modelo?: Modelo;
	/** Lugar de trabalho em vez de casa. Com ele, só valem `tamanho`, `madeira` e `bicho`. */
	campo?: TipoDeCampo;
	/** Que bicho criar no cercado: `cow`, `sheep`, `chicken`, `pig`. */
	bicho?: string;
	/** Serviço no terreno em vez de casa: tochas até não sobrar ponto escuro, ou deixar o chão plano. */
	terreno?: "luz" | "plano";
	/** Só com `terreno`: o tamanho da área, em blocos. */
	largura?: number;
	fundo?: number;
	/** Nome de um arquivo `.schem` que a pessoa guardou. Com ele, o resto não vale. */
	arquivo?: string;
}

/** Quanto falta para o mundo ficar igual ao projeto. */
export interface Conferencia {
	total: number;
	certos: number;
	/** Blocos do projeto que não estão lá. */
	faltam: BlocoDoProjeto[];
	/** Células com o bloco errado, ou ocupadas quando deviam estar livres. */
	sobram: Pos[];
}

export type FaseDaObra = "projetando" | "esperando-ok" | "erguendo" | "pronta";

/** Um pedaço de uma obra grande demais para ser vista de uma vez. Coordenadas do projeto. */
export interface ParteDaObra {
	x: number;
	z: number;
	largura: number;
	fundo: number;
	limpo?: boolean;
	pronta?: boolean;
	certos?: number;
	total?: number;
}

/** Uma construção na memória, da primeira frase até os reparos. */
export interface Obra {
	id: number;
	/** UUID do dono que pediu. */
	dono: string;
	nomeDoDono: string;
	/** Como ela é chamada: "cabana de carvalho". */
	nome: string;
	pedido: PedidoDeObra;
	fase: FaseDaObra;
	/** De onde veio o desenho. */
	desenho: "estilo" | "arquiteto" | "arquivo";
	/** Onde pediram, para procurar o terreno em volta. */
	perto: Pos;
	dimensao: string;
	/** Já girado para o terreno. Ausente enquanto a fase é `projetando`. */
	projeto?: Projeto;
	/** Posição no mundo da célula (0, 0, 0) do projeto. Ausente até haver terreno escolhido. */
	origem?: Pos;
	/** Blocos de apoio embaixo do piso, onde o terreno afunda. Coordenadas do projeto, y negativo. */
	alicerce?: Pos[];
	/** Terra do morro a tirar em volta das paredes. Coordenadas do projeto, fora dele. Só sai o que for terreno natural. */
	volta?: Pos[];
	/** O terreno já foi limpo: dali em diante, terra ou pedra fora do projeto é andaime. */
	limpo?: boolean;
	/** Altura do chão em volta antes de começar, coluna a coluna (x primeiro). O que for posto acima disso e não for do projeto é andaime. */
	chao?: { x: number; z: number; largura: number; alturas: number[] };
	/** Só nas obras com mais de 64 blocos de lado: uma parte é erguida depois da outra. */
	partes?: ParteDaObra[];
	comecou?: number;
	terminou?: number;
	/** Não havia ovelhas por perto, e ela ficou pronta sem a cama. */
	semCama?: boolean;
	/** Última conferência, para o painel. */
	certos?: number;
	total?: number;
}
