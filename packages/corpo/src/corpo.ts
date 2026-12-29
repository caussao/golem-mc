/** Coordenadas do mundo. Um bloco ocupa de (x, y, z) a (x+1, y+1, z+1). */
export interface Pos { x: number; y: number; z: number }

export interface Estado extends Pos {
	vida: number;
	vidaMaxima: number;
	fome: number;
	ar: number;
	dimensao: string;
	noChao: boolean;
	naAgua: boolean;
	usando: boolean;
	espaco: number;
}

/** Espaços 0–8 são a barra; 9–35, o resto do inventário. */
export interface Pilha { espaco: number; item: string; quantidade: number; desgaste?: number; resistencia?: number }

export interface Bloco extends Pos {
	carregado: boolean;
	id: string;
	estado: string;
	ar: boolean;
	/** Topo da caixa de colisão: 0 dá para atravessar, 1 é bloco inteiro. */
	altura: number;
	dureza: number;
	melhorEspaco?: number;
	soltaItem?: boolean;
}

export type Especie = "item" | "player" | "hostile" | "passive";
export interface Entidade extends Pos {
	uuid: string;
	tipo: string;
	especie: Especie;
	distancia: number;
	vida?: number;
	item?: { id: string; quantidade: number };
}

export interface Varredura {
	/** Só traz o que ele viu: o que falta aqui pode existir. Sem isto, é tudo o que há nos pedaços. */
	parcial?: boolean;
	dimensao: string;
	raio: number;
	pedacos: { cx: number; cz: number; y?: number; bioma?: string; contagem: Record<string, number> }[];
	pontos: (Pos & { id: string; recipiente: boolean })[];
	achados: (Pos & { id: string; exposto: boolean })[];
}

export interface Navegacao { ativa: boolean; estado: string; restante: number; distancia: number; movimento: string }
export interface OpcoesIr { alcance?: number; cavar?: boolean; empilhar?: boolean; nadar?: boolean; correr?: boolean; segundos?: number }
export interface Janela { aberta: boolean; tipo: string; tamanho: number; itens: { espaco: number; item: string; quantidade: number }[] }
export interface Fala {
	de?: string;
	/** Só quando o servidor conferiu quem falou, pelo `/golem`. */
	uuid?: string;
	texto: string;
	sistema: boolean;
}

/**
 * Tudo o que o Golem consegue fazer no jogo. O resto do programa só conhece esta interface: é o que
 * permite trocar o MCPFabric por um mod próprio sem reescrever o projeto.
 */
export interface Corpo {
	/** Ausente, ele percebe tudo. */
	readonly percepcao?: "total" | "justo";
	estado(): Promise<Estado>;
	inventario(): Promise<Pilha[]>;
	/** Capacete, peitoral, calças, botas e o que está na mão esquerda. Não contam no inventário. */
	vestido(): Promise<(string | undefined)[]>;
	/** Hora do mundo, de 0 (amanhecer) a 23999. Só com o golem-cliente instalado no jogo dele. */
	hora(): Promise<number | undefined>;
	varrer(raio: number, procurar?: readonly string[], limite?: number): Promise<Varredura>;
	blocos(posicoes: readonly Pos[], comFerramenta?: boolean): Promise<Bloco[]>;
	entidades(raio: number, especies?: readonly Especie[]): Promise<Entidade[]>;

	/** Começa a andar. Devolve `false` se não há caminho. */
	ir(destino: Pos, opcoes?: OpcoesIr): Promise<boolean>;
	navegacao(): Promise<Navegacao>;
	parar(): Promise<void>;
	olhar(alvo: Pos): Promise<void>;
	teclas(t: { frente?: boolean; tras?: boolean; pular?: boolean; agachar?: boolean; correr?: boolean }): Promise<void>;

	quebrar(bloco: Pos): Promise<void>;
	pararDeQuebrar(): Promise<void>;
	/** Coloca o bloco que está na mão. A confirmação é ler o bloco depois. */
	colocar(onde: Pos, estado: string): Promise<{ aceito: boolean; motivo: string }>;
	atacar(uuid: string): Promise<boolean>;
	usarEm(bloco: Pos): Promise<void>;
	/** Usa o que está na mão em quem ou no que ele olha, ou no ar: é assim que se enche e se despeja um balde. */
	usar(): Promise<void>;
	/** Usa o que está na mão num bicho: dar comida, por exemplo. `false`: longe demais ou sumiu. */
	usarNaEntidade(uuid: string): Promise<boolean>;
	segurarUso(ligado: boolean): Promise<void>;

	selecionar(espaco: number): Promise<void>;
	trocar(a: number, b: number): Promise<void>;
	/** Joga no chão a pilha inteira ou, com `um`, só um item. */
	largar(espaco: number, um?: boolean): Promise<void>;

	abrir(bloco: Pos): Promise<void>;
	janela(): Promise<Janela>;
	clicar(espaco: number, modo: "pegar" | "mover", botao?: 0 | 1): Promise<Janela>;
	fechar(): Promise<void>;
	renascer(): Promise<void>;

	falar(texto: string): Promise<void>;
	/** Mensagens novas desde a última chamada. */
	ouvir(): Promise<Fala[]>;
	/** Identifica o mundo, para separar as memórias. */
	mundo(): Promise<string>;
	/**
	 * Como se chamam os bichos e jogadores que ele enxerga à frente, sem nada no meio. Quem não ganhou
	 * nome vem com o da espécie, no idioma do jogo dele. Pesado: chame só quando precisar.
	 */
	nomesAVista(alcance: number): Promise<{ uuid: string; tipo: string; nome: string }[]>;
}
