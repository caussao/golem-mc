import type { PedidoDeObra, Planta, TipoDeCampo } from "@golem/construcao";

/** O que liga a IA ao resto do programa. Quem está fora deste pacote só conhece estes tipos. */

export type Modo = "autonomo" | "ajudante";

/** Trabalho que entra na fila. O código descobre como fazer; aqui só está o resultado pedido. */
export type Tarefa =
	/** `ter`: garante o total. `fazer`: consegue essa quantidade a mais. `entregar`: leva a quem pediu. */
	| { tipo: "obter"; modo: "ter" | "fazer"; item: string; quantidade: number; entregar: boolean }
	/** Leva a quem pediu o que já está com ele ou nos baús dele. Sem quantidade, tudo o que tiver. */
	| { tipo: "entregar"; item: string; quantidade?: number }
	/** Lugar pelo nome dado por um dono ("mina velha") ou pelo que é (`village`, `iron_ore`, `base`). */
	| { tipo: "ir"; lugar: string }
	| { tipo: "cacar"; bicho: string; quantidade: number }
	/** Anda por terreno novo. Com `procurar`, para quando achar. */
	| { tipo: "explorar"; procurar?: string }
	/** `menos`: o que quem pediu disse para deixar com ele. */
	| { tipo: "guardar"; menos?: string[] }
	/** Voltar a quem pediu depois do resto: "pega 6 ferros e depois vem". */
	| { tipo: "vir"; seguir?: boolean }
	/** `onde`: lugar que um dono batizou. Sem ele, é onde está quem pediu. */
	| { tipo: "construir"; pedido: PedidoDeObra; onde?: string }
	/** Deixa uma obra dele igual ao projeto outra vez. Também termina a que ficou parada. Sem nome, a mais próxima. */
	| { tipo: "reparar"; nome?: string }
	/** Colher e replantar o que está maduro, ou alimentar os bichos do cercado. */
	| { tipo: "cuidar"; de: TipoDeCampo }
	| { tipo: "dormir" }
	/** Só do chefe da equipe: junta e deixa no estoque comum, em um dos baús combinados. */
	| { tipo: "abastecer"; item: string; quantidade: number; baus: { x: number; y: number; z: number }[] }
	/** Só do chefe da equipe: descreve o terreno em volta, para ele planejar. */
	| { tipo: "olhar"; centro: { x: number; y: number; z: number }; raio: number };

/** Tudo o que uma frase pode virar, venha do código (`lerOrdem`) ou da IA (`entender`). */
export type Ordem =
	| { tipo: "para" } | { tipo: "continua" } | { tipo: "vem"; quem?: string } | { tipo: "segue"; quem?: string } | { tipo: "status" } | { tipo: "fila" } | { tipo: "diario" }
	| { tipo: "cancela"; id?: number }
	/** O dono viu o projeto e deixou começar. `id` é o do pedido. Só vem do código: a IA nunca aprova. Para recusar, `cancela`. */
	| { tipo: "aprovar"; id?: number }
	| { tipo: "modo"; modo: Modo }
	| { tipo: "trabalho"; tarefa: Tarefa }
	/** Meta permanente de estoque. Quantidade 0 desfaz. */
	| { tipo: "manter"; item: string; quantidade: number }
	| { tipo: "onde"; procurar: string }
	| { tipo: "marcar"; nome: string }
	| { tipo: "esquecer"; nome: string }
	| { tipo: "preferir"; texto: string }
	/** Nada é quebrado, posto nem caçado a até `raio` blocos de quem falou. */
	| { tipo: "proteger"; raio?: number }
	/** Libera a área em volta de quem falou. Só vem do código, como aprovar. */
	| { tipo: "desproteger" }
	/** Com raio-X (`total`) ou só o que ele vê (`justo`). Só vem do código e do dono principal: a IA nunca muda isto. */
	| { tipo: "percepcao"; percepcao: "total" | "justo" }
	/** Escreve no chat do jogo, para todos, as palavras do dono. */
	| { tipo: "falar"; texto: string }
	/** Conversa, resposta a pergunta ou aviso de que ainda não sabe fazer aquilo. */
	| { tipo: "responder"; texto: string };

/** O que a IA fica sabendo ao ler uma frase. Curto de propósito: o mapa inteiro nunca vai. */
export interface Situacao {
	modo: Modo;
	atividade: string;
	vida: number;
	fome: number;
	dimensao: string;
	posicao: { x: number; y: number; z: number };
	inventario: Readonly<Record<string, number>>;
	fila: readonly { id: number; autor: string; texto: string }[];
	/** Lugares com nome e o que ele conhece por perto, um por linha. */
	lugares: readonly string[];
	/** Bichos e monstros à vista dele agora, e quantos de cada: é a eles que "aqueles ali" se refere. */
	porPerto?: Readonly<Record<string, number>>;
	preferencias: readonly string[];
}

export interface PedidoDeFala { de: string; frase: string; situacao: Situacao }

/** O que o Arquiteto recebe para desenhar uma obra. */
export interface PedidoDeProjeto {
	de: string;
	/** Como a pessoa pediu: pode trazer detalhes que não cabem em `pedido`. */
	frase: string;
	pedido: PedidoDeObra;
	/** Espécie de árvore mais comum por perto. */
	madeiraDaRegiao: string;
	preferencias: readonly string[];
}

export interface PedidoDeRevisao {
	motivo: "periodica" | "morte" | "falhou" | "terminou";
	situacao: Situacao;
	/** Nome e nota das vontades de agora, da maior para a menor. */
	necessidades: readonly { nome: string; nota: number }[];
	metas: Readonly<Record<string, number>>;
	/** Últimos acontecimentos do diário, do mais antigo ao mais novo. */
	recentes: readonly string[];
	licoes: readonly string[];
}

/** O que a revisão pode mudar. O código confere tudo antes de aplicar. */
export interface Ajustes {
	/** Multiplica a nota de uma vontade, de 0,5 a 1,5. Só vale até a próxima revisão. */
	pesos: { necessidade: string; fator: number }[];
	/** Metas de estoque dele. Quantidade 0 desfaz. Não mexe nas que um dono pediu. */
	metas: { item: string; quantidade: number }[];
	/** Projeto próprio, só no modo autônomo: tarefas em ordem. */
	projeto?: { nome: string; tarefas: Tarefa[] };
	motivo: string;
}

export type SemIAMotivo = "desligada" | "sem-acesso" | "teto" | "prazo" | "fora-do-ar" | "recusada" | "resposta-invalida";

/** A IA não respondeu. Nunca é um erro grave: o código segue com o que já tinha. */
export class SemIA extends Error {
	readonly motivo: SemIAMotivo;
	constructor(motivo: SemIAMotivo, detalhe = "") {
		super(detalhe || motivo);
		this.motivo = motivo;
	}
}

/** Valores em dólares. */
export interface Gasto {
	hora: number;
	dia: number;
	vidaPropriaDia: number;
	total: number;
	chamadas: number;
	tetos: Tetos;
}
export interface Tetos { hora: number; dia: number; vidaPropriaDia: number }

export interface Cerebro {
	/** Frase livre → ordens, na sequência em que devem valer. Rejeita com `SemIA`. */
	entender(p: PedidoDeFala, sinal?: AbortSignal): Promise<Ordem[]>;
	/** Revisão em segundo plano. Gasta do teto da vida própria. Rejeita com `SemIA`. */
	rever(p: PedidoDeRevisao, sinal?: AbortSignal): Promise<Ajustes>;
	/** Desenha uma obra. A planta volta já conferida: gera blocos e passa em `validar`. Demora minutos. Rejeita com `SemIA`. */
	projetar(p: PedidoDeProjeto, sinal?: AbortSignal): Promise<Planta>;
	gasto(): Gasto;
}
