import type { PedidoDeObra, Planta, Projeto, TipoDeCampo } from "@golem/construcao";

/** O que liga a IA ao resto do programa. Quem está fora deste pacote só conhece estes tipos. */

export type Modo = "autonomo" | "ajudante";

/** Trabalho que entra na fila. O código descobre como fazer; aqui só está o resultado pedido. */
export type Tarefa =
	/** `ter`: garante o total. `fazer`: consegue essa quantidade a mais. `entregar`: leva a quem pediu. */
	| { tipo: "obter"; modo: "ter" | "fazer"; item: string; quantidade: number; entregar: boolean; /** Cama ou lã que tem de ser branca. Sem isto, serve a cor que houver. */ soBranca?: boolean }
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
	/** Colher e replantar o que está maduro, alimentar os bichos do cercado ou cavar na mina. `aumentar`: só na mina, corredores mais compridos. */
	| { tipo: "cuidar"; de: TipoDeCampo; aumentar?: true; /** Qual deles, se há mais de um: o mais perto daqui. */ onde?: { x: number; y: number; z: number } }
	/** `junto`: a cama marcada para ele, as que ele arma antes, e o colega até quem ir de /tp. Só o chefe pede assim. */
	| { tipo: "dormir"; lugar?: { cama: { x: number; y: number; z: number }; armar: { x: number; y: number; z: number }[]; junto?: string } }
	/** Só do chefe da equipe: junta e deixa no estoque comum, em um dos baús combinados. `longe`: por perto já não deu, então olha terreno novo antes. */
	| { tipo: "abastecer"; item: string; quantidade: number; baus: { x: number; y: number; z: number }[]; longe?: true; rumo?: { x: number; y: number; z: number }; /** Da mesma viagem, se houver por lá. */ tambem?: { item: string; quantidade: number }[] }
	/** Só do chefe da equipe: esvazia a mochila nos baús de todos e deixa cada coisa no seu baú. `soEsvaziar`: sem mexer no que já está neles. */
	| { tipo: "arrumar"; baus: { x: number; y: number; z: number }[]; soEsvaziar?: true }
	/** Pega do estoque estas ferramentas e arma a cama em um destes lugares. */
	| { tipo: "equipar"; itens: string[]; camas: { x: number; y: number; z: number }[]; /** A cama já está armada, numa casa pronta: é só passar a dormir nela. */ pronta?: true; /** Para onde vai a cabeceira, se for ele quem a põe. */ rumo?: "north" | "east" | "south" | "west" }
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
	/** A armadura no corpo e o que leva na outra mão. Não aparecem no inventário. */
	vestido?: readonly string[];
	fila: readonly { id: number; autor: string; texto: string }[];
	/** Lugares com nome e o que ele conhece por perto, um por linha. */
	lugares: readonly string[];
	/** Bichos e monstros à vista dele agora, e quantos de cada: é a eles que "aqueles ali" se refere. */
	porPerto?: Readonly<Record<string, number>>;
	preferencias: readonly string[];
}

/** O que se pode pedir ao chefe da equipe, lido pela IA. */
export type OrdemAoChefe =
	/** `perto`: o nome do Golem em volta de quem a vila fica. `torres` são além das `casas`. `construcoes`: quais são elas, se a IA escolheu. */
	| { tipo: "vila"; construcoes?: { pedido: PedidoDeObra; vezes: number }[]; casas?: number; torres?: number; plantacao?: boolean; cercado?: boolean; uteis?: boolean; perto?: string; onde?: { x: number; z: number }; pedido?: PedidoDeObra }
	| { tipo: "acrescentar"; pedido: PedidoDeObra; vezes?: number }
	| { tipo: "trocar"; id: number; pedido: PedidoDeObra } | { tipo: "tirar"; id: number } | { tipo: "estilo"; pedido: PedidoDeObra }
	| { tipo: "para" } | { tipo: "continua" } | { tipo: "status" } | { tipo: "equipe" } | { tipo: "plano" } | { tipo: "iluminar" } | { tipo: "cancela" }
	/** Todos os outros vão até um deles, com /tp. */
	| { tipo: "reunir"; golem: string }
	/** Um pedido para um Golem, com as palavras do dono. Sem `golem`, para todos. */
	| { tipo: "recado"; golem?: string; frase: string }
	/** O que a equipe precisa juntar. Cada item vai para um Golem só, com a quantidade de todos. */
	| { tipo: "preparar"; itens: { item: string; quantidade: number }[] }
	/** Estes lotes antes dos outros, nesta ordem. */
	| { tipo: "primeiro"; lotes: number[] }
	| { tipo: "responder"; texto: string };

export interface PedidoAoChefe {
	de: string;
	frase: string;
	/** Como está a vila, em uma frase. */
	vila: string;
	/** Os lotes do plano, um por linha. */
	lotes: readonly string[];
	golems: readonly { nome: string; fazendo: string }[];
	/** O que há nos baús da equipe. */
	estoque?: Readonly<Record<string, number>>;
	conversa?: readonly string[];
}

/** Um Golem na ronda do chefe. Os tempos são em minutos. */
export interface GolemNoQuadro {
	nome: string;
	fazendo: string;
	/** O id do serviço que o chefe deu a ele. Sem isto, está à toa ou num pedido de um dono. */
	servico?: string;
	ha?: number;
	/** Desde a última vez que algo andou. */
	sem_avanco?: number;
	onde?: string;
	vida?: number;
	fome?: number;
	/** De 36 pilhas. */
	mochila?: number;
	leva?: Readonly<Record<string, number>>;
	/** Ferramentas e armadura de ferro que ele não tem. */
	falta?: readonly string[];
	cama?: string;
	mortes?: string;
	/** Serviços que ele não pode pegar agora, e por quê. */
	nao_pode?: readonly string[];
}

/** Tudo o que o chefe sabe, já resumido, para a IA dizer o que mudar. */
export interface QuadroDaEquipe {
	/** O que fez o chefe olhar agora. */
	motivo: string;
	hora: string;
	vila: string;
	/** Do mais urgente ao menos. `falta` vazia: já está feito. */
	metas: readonly { meta: string; falta: string }[];
	/** O que o código já viu de errado. */
	problemas: readonly string[];
	golems: readonly GolemNoQuadro[];
	estoque: Readonly<Record<string, number>>;
	/** O que as obras ainda vão gastar e não há nos baús, e de onde vem. */
	fontes?: readonly string[];
	/** O que a equipe já viu em volta da vila: o mais perto de cada coisa, com distância e rumo. */
	mapa?: readonly string[];
	lotes: readonly string[];
	/** O que dá para mandar fazer agora. */
	servicos: readonly { id: string; oque: string }[];
	/** As últimas entregas e no que deram, da mais antiga para a mais nova. */
	decisoes: readonly string[];
	pedidos: readonly string[];
	/** O que ela mesma pediu para lembrar. */
	anotacoes: readonly string[];
	conversa: readonly string[];
}

/** O que a IA pode mudar numa ronda. O código confere tudo de novo na hora de fazer. */
export type DecisaoDoChefe =
	/** `servico`: um id de `servicos`, ou `juntar` com qualquer item. `depois`: só quando ele acabar o que faz. */
	| { tipo: "mandar"; golem: string; servico: string; quantidade?: number; depois?: boolean; motivo: string }
	/** Larga o que não rende. O chefe dá outra coisa a ele. */
	| { tipo: "parar"; golem: string; motivo: string }
	| { tipo: "primeiro"; lotes: number[]; motivo: string }
	/** Alguém junta isto para os baús da equipe assim que der. */
	| { tipo: "estocar"; item: string; quantidade: number; motivo: string }
	/** Uma obra útil a mais no plano. */
	| { tipo: "acrescentar"; pedido: PedidoDeObra; motivo: string }
	| { tipo: "clarear"; motivo: string }
	/** Ninguém mais tenta este serviço por um bom tempo: aqui ele não tem como dar certo. */
	| { tipo: "evitar"; servico: string; motivo: string }
	/** Para os donos, no chat. */
	| { tipo: "avisar"; texto: string }
	/** Para ela mesma, na próxima ronda. */
	| { tipo: "anotar"; texto: string };

/** `leitura`: o que ela entendeu da situação, em poucas palavras. */
export interface Ronda { leitura: string; decisoes: DecisaoDoChefe[] }

/** `conversa`: as últimas mensagens antes desta, da mais antiga para a mais nova. */
export interface PedidoDeFala { de: string; frase: string; situacao: Situacao; conversa?: readonly string[] }

/** O que o Arquiteto recebe para desenhar uma obra. */
export interface PedidoDeProjeto {
	de: string;
	/** Como a pessoa pediu: pode trazer detalhes que não cabem em `pedido`. */
	frase: string;
	pedido: PedidoDeObra;
	/** Espécie de árvore mais comum por perto. */
	madeiraDaRegiao: string;
	preferencias: readonly string[];
	/** Mudar uma obra que já existe: em `planta`, os elementos dela; em `pronta`, a que foi desenhada bloco a bloco. */
	atual?: { planta: Planta } | { pronta: Projeto };
	/** Pode não ser uma casa: fonte, ponte, estátua. */
	livre?: boolean;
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

/** O que a IA faz com o corpo enquanto ele está com ela. Um de cada vez, na ordem. */
export type Gesto =
	/** Pelo navegador, que abre caminho sozinho. */
	| { tipo: "andar"; x: number; y: number; z: number }
	/** Reto para lá por um segundo, na tecla: para o vão em que o navegador não entra. */
	| { tipo: "passo"; x: number; z: number; pular: boolean }
	| { tipo: "quebrar"; x: number; y: number; z: number }
	| { tipo: "por"; item: string; x: number; y: number; z: number }
	| { tipo: "esperar"; segundos: number }
	/** Renasce na cama dele. */
	| { tipo: "cama" };

/** Uma vez que ela já tentou: o que fez e no que deu. */
export interface Tentativa { ideia: string; gestos: readonly { gesto: Gesto; deu: string }[] }

/** Ele travou, ou falha sempre igual: a IA assume o corpo até resolver. */
export interface PedidoDeSocorro {
	problema: string;
	/** Quantas vezes seguidas deu nisso. */
	vezes: number;
	situacao: Situacao;
	destino?: { x: number; y: number; z: number };
	cama?: { x: number; y: number; z: number };
	/** Os blocos em volta dele, em camadas de letras. */
	volta: { oeste: number; norte: number; legenda: Readonly<Record<string, string>>; camadas: readonly { y: number; linhas: readonly string[] }[] };
	recentes: readonly string[];
	/** O que a equipe já viu em volta dele. */
	mapa?: readonly string[];
	/** Neste socorro, da primeira à última. */
	tentativas: readonly Tentativa[];
	/** O que já resolveu, ou não, este mesmo problema em outras vezes. */
	antes: readonly string[];
}

export interface Socorro {
	/** O que ela entendeu e vai fazer. */
	ideia: string;
	gestos: Gesto[];
	/** `continua`: quer ver o resultado e seguir. `resolvido`: ele pode voltar ao serviço. `desisto`: daqui não sai, ou o serviço não dá. */
	depois: "continua" | "resolvido" | "desisto";
	/** Para quem conserta o código: por que o Golem não se virou sozinho, e a regra que faltou. */
	codigo: string;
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
	/** O mesmo, para o chefe da equipe: ele planeja vilas e manda nos Golems. Rejeita com `SemIA`. */
	mandar(p: PedidoAoChefe, sinal?: AbortSignal): Promise<OrdemAoChefe[]>;
	/** O chefe mostra como está tudo, e ela diz o que mudar. Gasta do teto da vida própria. Rejeita com `SemIA`. */
	conduzir(q: QuadroDaEquipe, sinal?: AbortSignal): Promise<Ronda>;
	/** Revisão em segundo plano. Gasta do teto da vida própria. Rejeita com `SemIA`. */
	rever(p: PedidoDeRevisao, sinal?: AbortSignal): Promise<Ajustes>;
	/** Assume um Golem travado: diz os próximos gestos dele. Gasta do teto da vida própria. Rejeita com `SemIA`. */
	socorrer(p: PedidoDeSocorro, sinal?: AbortSignal): Promise<Socorro>;
	/** Desenha uma obra. A planta volta já conferida: gera blocos e passa em `validar`. Demora minutos. Rejeita com `SemIA`. */
	projetar(p: PedidoDeProjeto, sinal?: AbortSignal): Promise<Planta>;
	gasto(): Gasto;
}
