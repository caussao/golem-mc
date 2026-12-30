import { basename, dirname } from "node:path";
import { type Cerebro, type DecisaoDoChefe, type GolemNoQuadro, type OrdemAoChefe, type QuadroDaEquipe, SemIA } from "@golem/cerebro";
import {
	acrescentar, acrescentarDormitorio, alongarRua, areaDaVila, bausDoProjeto, vagasDeBau, type Caixa2, type CampoDaVila, chaoDoLote, deFrente, descreverVila, desenhar, deslocarBau, type Lote, loteDe, type LugarDeBau, lugaresDoEstoque, mudarEstilo, paraPng, type PedidoDeObra, planejarVila, raioDaVila, type Relevo,
	colunaEm, juntarRelevos, materiais, pontasDaRua, RAIO_DA_PONTA, seAtrapalham, tirar, trocar, type Vila, VilaInviavel, type Vista, voltaDoLote,
} from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { type Caixa, CASA_SEM_CAMA, E_NOITE, PLANALTO, SEM_BICHO } from "@golem/habilidades";
import { anotarDito, type Memoria, ultimosDitos } from "@golem/memoria";
import type { Aviso, Central, Retrato, RetratoDaObra } from "../../golem/src/central.ts";
import type { EntregaDoGolem, RetratoDaEquipe, TarefaDeEquipe } from "../../golem/src/equipe.ts";
import type { Dono } from "../../golem/src/fila.ts";
import { SemContato } from "../../golem/src/cliente.ts";
import type { Contato } from "./contato.ts";
import { AJUDA, CASAS_PADRAO, falaDeVila, lerFrases, MAX_CASAS, semDuvida, type OrdemDoChefe, type PedidoDaVila } from "./frases.ts";
import { COMIDA, FERRAMENTAS, TORA } from "../../golem/src/comum.ts";
import { nomeEmPortugues } from "../../golem/src/nomes.ts";
import { contarCercado, CRIACOES, jaTem, semComidaParaOsBichos, servicoDoCercado } from "./criacao.ts";
import { bruto, brutosDasObras, emBrutos, emToras, oQueTrava } from "./materiais.ts";
import { farmsProntas, juntarLugares, materiasQueFaltam, outraMadeira, planoDeFontes, soLonge, trazerJunto, viagemDeMateria } from "./origens.ts";
import { CAMA, camasDaCasa, rumoDaCama, camasNoEstoque, comidaNoEstoque, estoqueDaEquipe, type Falta, ferroDe, LINGOTE, lugaresDeDormir, maximoErguendo, type Onde, oQuePreparar, paraEquipar, semCama, COMIDA_POUCA } from "./preparo.ts";
import { eRonda, PEDACO_DA_RONDA, pedacoDaVez, type RondaDeLuz, suspeitar, TEMPO_DE_RONDA } from "./ronda-de-luz.ts";
import { contarFeito, emMinutos, falhasRepetidas, type Feito, MAX_FEITOS, metasDaEquipe, type Problema, type Resposta, semArmadura, soDeDia } from "./ronda.ts";

/** Os prazos, em ms. Os testes encurtam. */
export interface Prazos {
	/** Sem resposta por tanto tempo, ele caiu. Maior que a vida de uma reserva: quando a obra muda de mãos, a dele já venceu. */
	caiu: number;
	/** Responde, mas nenhum passo deu certo. */
	travou: number;
	/** Uma entrega que ele diz não conhecer: pode ainda estar chegando. */
	chegada: number;
	/** Quanto quem falhou numa tarefa fica sem ela. Dobra a cada falha da mesma tarefa. */
	castigo: number;
}
/** Até insistir na luz que ninguém conseguiu terminar. */
const LUZ_DE_NOVO = 30 * 60_000;
const PRAZOS: Prazos = { caiu: 60_000, travou: 15 * 60_000, chegada: 10_000, castigo: 60_000 };
/** Havendo quem mais possa tentar, quem falhou fica sem aquela tarefa por mais tempo. */
const COM_OUTROS = 5;
const MAX_CASTIGO = 20 * 60_000;
/** Dois seguidos não acharam: o próximo procura em outro lugar. Se nem assim, ninguém vai por um tempo, que dobra. */
const OUTRO_LUGAR = 2;
const SEM_JEITO = 4;
const DEIXAR_DE_LADO = 20 * 60_000;
const MAIOR_PAUSA = 60 * 60_000;
/** Quanto vale quando é a IA que diz que não há como. */
const EVITAR_DELA = 30 * 60_000;

type Fase = "sem-vila" | "olhando" | "erguendo" | "pronta";
/** Uma tarefa nas mãos de um Golem. */
/** `dentro`: as camas estão armadas. `folga`: o guia já foi solto para usar o dia que sobrou. */
/** `armar`: as que o guia arma. As outras já estavam de pé, ou vêm com o dono. */
interface Mutirao { guia: string; camas: Map<string, Pos>; armar: Pos[]; desde: number; dentro: boolean; folga?: true }
interface Entrega {
	chave: string;
	golem: string;
	tipo: TarefaDeEquipe["tipo"];
	texto: string;
	lote?: number;
	item?: string;
	quantidade?: number;
	/** Só em `iluminar`: que pedaço da vila. */
	parte?: number;
	/** Só em `equipar`: o que do estoque já tem dono. */
	itens?: string[];
	cama?: boolean;
	/** Foi a IA que mandou, e por quê. */
	porque?: string;
	/** Só em `erguer`: quem pegou sabe da terra a tirar em volta. */
	volta?: true;
	/** Só em `juntar`: começou antes de haver plano, e ainda não tem onde entregar. */
	adiantada?: true;
	/** Só em `arrumar`: leva o estoque para este armazém. */
	mudanca?: number;
	quando: number;
	passos: number;
	/** Quando algo andou pela última vez: um passo, ou mais material na mochila. */
	mudou: number;
	/** O máximo que a mochila já teve do que este serviço pede. */
	levou?: number;
}
type ObraEmCurso = NonNullable<EntregaDoGolem["obra"]>;

interface Estado {
	fase: Fase;
	/** Muda a cada vila: a obra 3 desta não é a obra 3 da outra. */
	vila: string;
	pedido?: PedidoDaVila;
	parado: boolean;
	entregas: Entrega[];
	/** Quantas entregas já foram feitas. */
	feitas: number;
	/** Por lote, o que o último que mexeu nele contou. */
	obras: Record<number, ObraEmCurso>;
	/** Falta clarear a vila. Fica para o fim: só com tudo de pé se vê onde sobra sombra. */
	escura?: boolean;
	/** Ninguém conseguiu clarear o resto: quando mandar tentar de novo. */
	luzDeNovo?: number;
	/** A rodada de luz em curso: os pedaços que faltam, e quantas obras estavam prontas quando ela começou. */
	/** `vistos`: os que já entraram na conta. Os outros não têm obra nenhuma ainda. */
	luz?: { faltam: number[]; prontos: number; vistos?: number[] };
	/** A conferência de vez em quando do que já está claro. */
	rondaDeLuz?: RondaDeLuz;
	/** A vila em que a volta do dormitório já está clara. */
	abrigoClaro?: string;
	/** Por campo pronto, quando alguém cuidou dele pela última vez. */
	cuidados?: Record<number, number>;
	/** Quando cada plantação ficou de pé: até o primeiro trigo ela não alimenta ninguém. */
	plantado?: Record<number, number>;
	/** Por obra pronta, o que a última conferência bloco a bloco deixou errado. `vezes`: quantas seguidas não adiantaram. `suspeita`: algo explodiu ali depois dela. */
	vistorias?: Record<number, { quando: number; erros: number; amostra: string[]; vezes: number; suspeita?: true }>;
	comecou?: number;
	terminou?: number;
	/** Os meios de terreno já olhados para esta vila, e o próximo a olhar. */
	olhados?: Pos[];
	proximo?: Pos;
	/** O que os donos pediram para a equipe juntar, e quanto ainda falta. `dela`: quem pediu foi a IA. */
	pedidos?: (Falta & { dela?: true })[];
	/** O que ele já entregou e no que deu, do mais antigo ao mais novo. */
	feitos?: Feito[];
	/** Quem falhou em quê e até quando fica sem aquilo, e quantas vezes cada serviço falhou: religar não apaga. */
	castigos?: Record<string, number>;
	falhas?: Record<string, number>;
	/** O serviço que ninguém deve tentar por enquanto, porque ali não há como, e quem disse. */
	evitar?: Record<string, { ate: number; porque: string }>;
	/** O que a IA pediu para lembrar. */
	notas?: string[];
	/** Quando alguém arrumou os baús pela última vez. */
	arrumou?: number;
	/** A mudança do estoque para o armazém, que se faz uma vez: para qual deles, quantas já se tentou, e quando foi a última. */
	mudanca?: { lote: number; vezes: number; quando: number; feita?: true };
	/** Os lotes que um dono quer antes dos outros, e depois deles os que a IA quer. */
	primeiro?: number[];
	depois?: number[];
	/** Quem o chefe mandou parar, para "continua" valer para eles também. */
	mandados?: string[];
	/** Onde a equipe desta vila dorme. Sem `coberto`, é de uma versão que armava as camas ao ar livre. */
	dormitorio?: { vila: string; camas: Pos[]; coberto?: true };
	/** A vila em que não coube um armazém. */
	semArmazem?: string;
	/** A vila em que já se conferiu se falta mina, bosque ou armazém. */
	uteisVistos?: string;
	/** A obra de quem parou para se equipar. O material dela está na mochila dele, então ela o espera até esta hora. */
	guardadas?: Record<string, { lote: number; ate: number }>;
	/** O que já foi juntado antes de haver plano, e está na mochila de quem. */
	adiantado?: { golem: string; item: string; quantidade: number }[];
	/** O que não coube na rua: alguém vai olhar o terreno da ponta, para ela continuar. */
	crescer?: { pedidos: { pedido: PedidoDeObra; vezes: number }[]; ponta: Pos; vistas: string[] };
	/** Quando o dormitório ficou pronto. */
	abrigados?: number;
	/** As pontas da rua a que ninguém chegou, e até quando não se tenta de novo. */
	semCaminho?: Record<string, number>;
}
/** Sem lugar para tudo, que parte do pedido tentar, e o menor que ainda é uma vila. */
const PARTES = [1, 0.85, 0.75, 0.5, 0.35];
/** Com esta parte do pedido, o terreno serve e ninguém procura outro. */
const QUASE_INTEIRA = 0.8;
/** Daqui para cima, o raio de sempre não mostra chão para todos nem em terreno liso: olha até onde um Golem enxerga. */
const VILA_GRANDE = 14;
const RAIO_MAXIMO = 96;
const MENOR_VILA = 3;
/** Quantos terrenos olhar antes de desistir da vila. */
const TERRENOS = 8;
/** Cada terreno leva 40 s do primeiro dia, e a rua cresce depois. */
const TERRENOS_SE_CABE_METADE = 4;
/** De quem está mais longe que isto da vila, o chefe não espera a caminhada: chama com /tp. */
const LONGE = 200;
const CHAMAR_DE_NOVO = 3 * 60_000;
/** Com a madeira da obra na mão, a partir daqui também não volta a pé. */
const VOLTA_DE_TP = 100;
/** Ferramenta e bancada também saem dela: chamado com a conta justa, ele voltou à floresta por uma tora. */
const FOLGA_DE_TORAS = 3;
/** Um dia do jogo. */
const UM_DIA = 20 * 60_000;
const FOME = 6;
/** Com isto de fome, ou ferido e sem se curar, come antes de receber serviço. De perto dos baús ele mesmo come. */
const VAI_COMER = 10;
const FERIDO = 10;
const NAO_SE_CURA = 18;
const COME_SOZINHO = 48;
const COMER_DE_NOVO = 5 * 60_000;
const COMIDA_PRONTA = /^(?:bread|baked_potato|cooked_\w+|apple|golden_apple)$/;
/** Uma viagem de comida: com isto nos baús, alguém pode ir longe olhar terreno. */
const COMIDA_DO_PASSEIO = 16;
/** Comida, crua ou pronta. */
const DE_COMER = /beef|porkchop|mutton|chicken|rabbit|cod$|salmon|bread|wheat$|potato|carrot|apple/;
/** Menos terra do que isto em volta de uma casa pronta não vale a viagem. */
const POUCA_TERRA = 8;
/** O chefe não vê o relógio do jogo: pergunta de novo de tempos em tempos se já dá para caçar. */
const ATE_CLAREAR = 2 * 60_000;
const ESCURO = 4 * 60_000;
/** Faltando menos do que isto para anoitecer, uma busca longe acaba no escuro. */
const ANTES_DA_NOITE = 2 * 60_000;
/** E nem uma obra vale começar. */
const JA_ESCURECE = 60_000;
/** Com tanto na mochila, a viagem já está começada. */
const COMECADO = 4;
/** A noite do jogo dura isto. */
const NOITE = 9 * 60_000;
/** Entre uma busca e outra da mesma coisa para a equipe. */
const BUSCAR_DE_NOVO = 10 * 60_000;
/** O ferro da armadura de todos vem em várias viagens. O que cada um já veste se vê na hora, então basta esperar o baú aparecer. */
const MAIS_FERRO = 90_000;
/** De quanto em quanto tempo cada campo pede gente. O trigo leva uma meia hora: ir mais vezes não dá mais pão, só mais caminhada. O filhote leva vinte minutos para crescer, e o bosque dá tronco mais depressa que a mata. */
const CUIDAR_DE_NOVO: Readonly<Record<string, number>> = { plantacao: 12 * 60_000, cercado: 20 * 60_000, bosque: 15 * 60_000, mina: 20 * 60_000 };
/** O prazo da horta é o que a comida pede. Baús vazios: vem antes de caçar longe. */
const COLHER_COM_FOME = 7 * 60_000;
/** Com um dia guardado ninguém se apressa. Passado da hora são 27 minutos: ainda antes de o campo inteiro amadurecer e parar. */
const COLHER_COM_FARTURA = 18 * 60_000;
/** Passado tanto do prazo e sem ninguém livre, alguém larga o que faz por um minuto e colhe. */
const PASSOU_DA_HORA = 1.5;
/** Tanto tempo sem ninguém buscar ferro, e a peça que falta não vem: faz a que cabe. */
const FERRO_PAROU = 5 * 60_000;
/** O que se larga por uma colheita, do que menos custa ao que mais custa. */
const LARGA_PELA_COLHEITA: readonly Entrega["tipo"][] = ["iluminar", "vistoriar", "arrumar", "juntar", "erguer"];
/** Cuida do que já há, sem fazer a vila crescer: com obra por fazer, um só de cada vez. */
const MANUTENCAO: ReadonlySet<Entrega["tipo"]> = new Set(["iluminar", "vistoriar", "arrumar", "olhar"]);
/** Entre uma conferência e outra da mesma obra: com tudo no lugar, e com algo que ainda não saiu. */
const VISTORIAR_DE_NOVO = 60 * 60_000;
const CONSERTAR_DE_NOVO = 20 * 60_000;
/** Quem levou a cama e não conseguiu pôr não volta em seguida. */
const LEVAR_A_CAMA = 3 * 60_000;
/** Tantas idas sem conseguir conferir, e a vila não espera mais por essa obra. */
const DESISTE_DE_VER = 3;
/** Até onde de uma obra uma explosão pode ter levado blocos dela. */
const ALCANCE_DA_EXPLOSAO = 5;
/** Os campos que pedem gente de tempos em tempos. */
const DE_CUIDAR: ReadonlySet<string> = new Set(["plantacao", "cercado", "bosque"]);
/** Entre uma arrumação dos baús e outra. */
const ARRUMAR_DE_NOVO = 25 * 60_000;
/** Se não couberam todos debaixo do teto, tenta outra vez depois disto. */
const MUDAR_BAU_DE_NOVO = 10 * 60_000;
/** Interrompida tantas vezes, a mudança para o armazém fica para a arrumação de sempre. */
const MUDANCAS = 3;
/** O que não pode faltar nos baús depois de tudo pronto: abaixo da metade, quem está à toa repõe. */
const RESERVA: readonly Falta[] = [{ item: "coal", quantidade: 32 }, { item: LINGOTE, quantidade: 32 }, { item: "cobblestone", quantidade: 64 }];
const MADEIRA_DE_RESERVA = 48;
/** Tantas reservas de cada coisa já chegam, mesmo para quem está à toa. */
const FARTURA = 4;

/** De quanto em quanto tempo a IA olha a equipe, sem nada de novo: com obra por fazer ou algo errado, e com tudo em dia. */
const RONDA = 10 * 60_000;
const RONDA_CALMA = 20 * 60_000;
/** Por mais que aconteça, ela não olha de novo antes disto, nem mais vezes por hora: o teto de gastos é um só, e as frases dos donos vêm primeiro. */
const ENTRE_RONDAS = 3 * 60_000;
const RONDAS_POR_HORA = 12;
/** Faltando isto para a noite, vale olhar quem ainda está longe e sem armadura. */
const VAI_ANOITECER = 3 * 60_000;
/** O que ele conta sozinho no chat, e a IA já lê em outro lugar do quadro. */
const DE_SEMPRE = /, você: (?:resumo:|pronto:|\S+ (?:fica com|trouxe|clareou)\b)/;
/** Sem IA, ou sem dinheiro para ela, quanto esperar para tentar outra vez. */
const SEM_IA = 3 * 60_000;
const SEM_TETO = 15 * 60_000;
/** Sem sair do lugar e sem nada andar por tanto tempo, ele está preso. */
const PRESO = 4 * 60_000;
const NO_LUGAR = 6;
/** Algo andou há menos que isto: ninguém o tira do que faz, a não ser por perigo ou a pedido de um dono. */
const ANDANDO = 2 * 60_000;
/** Longe da vila, atrás de bicho ou de madeira, cabe este silêncio. */
const CALADO_NO_CAMPO = 10 * 60_000;
const ARMADURA = /_(?:helmet|chestplate|leggings|boots)$/;
/** Livre por mais que isto, algo está errado na divisão. */
const A_TOA = 45_000;
/** Obra começada que ninguém retoma. */
const LARGADA = 10 * 60_000;
/** A IA não troca o serviço do mesmo Golem outra vez antes disto. */
const TROCAR_DE_NOVO = 5 * 60_000;
/** Obra tão adiantada termina com quem está nela. */
const QUASE_PRONTA = 0.85;
/** Quanto uma ordem dela espera pelo Golem: já, ou quando ele acabar o que faz. */
const ORDEM_JA = 2 * 60_000;
const ORDEM_DEPOIS = 30 * 60_000;
/** Entre duas obras que ela põe no plano, e entre dois avisos dela aos donos. */
const OBRA_DELA = 20 * 60_000;
const AVISO_DELA = 4 * 60_000;
const MAX_NOTAS = 8;
const PEDIDOS_DELA = 3;
/** Pão e carne assada se pedem como comida: "juntar bread" o Golem não sabia conseguir. */
const E_COMIDA = /^(?:bread|baked_potato|cooked_\w+)$/;
const daIA = (servico: string) => (servico.startsWith("juntar ") && E_COMIDA.test(servico.slice(7)) ? `juntar ${COMIDA}` : servico);
/** Dois na mesma mata ainda acham árvore. Pedra há para todos. */
const DOIS_NO_MESMO = 64;
/** Medido numa vila de quatro: um campo médio dá uns 28 pães por hora, e cada Golem come 15. */
const CAMPO_MEDIO = 81;
const CAMPO_POR_GOLEM = 0.55;
/** Do plantio à primeira colheita que se sente nos baús. */
const PRIMEIRO_TRIGO = 35 * 60_000;
/** Quantos campos ou armazéns iguais ela pode ter na vila. */
const IGUAIS = 2;
/** Com tanto de uma coisa nos baús, não se busca mais. */
const JA_CHEGA = 128;
/** Quanto quem ela tirou de um serviço fica sem voltar para ele. */
const SEM_VOLTAR = 10 * 60_000;
const PERTO_DO_CENTRO = 48;
/** Já escuro, só dorme quem está a esta distância da cama. Mais fundo do que isto, está na mina. */
const PERTO_DA_CAMA = 100;
const FUNDO = 15;
/** Faltando isto para anoitecer, todos voltam: a noite são nove minutos, e com todos deitados ela dura segundos. O bastante para vir de até tão longe. */
const HORA_DE_DEITAR = 90_000;
/** O que se espera por quem está nos últimos blocos. Depois disso ainda cabe a cama de todos. */
const PARA_ACABAR = 60_000;
const LONGE_DA_CAMA = 250;
/** Para buscar as camas no baú e armá-las antes de escurecer; e o que tem de sobrar da noite para ainda valer. */
const MUTIRAO_ANTES = 2.5 * 60_000;
const RESTO_DA_NOITE = 3 * 60_000;
/** No primeiro minuto da noite a rua ainda está quase vazia. */
const NOITE_NO_COMECO = 8.5 * 60_000;
/** Do baú ao dormitório: até aqui a pé; acima disto, de /tp até quem está ao lado dele. */
const MUTIRAO_A_PE = 40;
const PERTO_DO_DORMITORIO = 8;
/** O que o guia anda, no escuro, ao todo. */
const MUTIRAO_LONGE = 100;
/** O que saiu do baú ainda aparece no estoque por uns segundos. */
const BAU_ATRASA = 10_000;
/** Quem demora mais do que isto para pegar a sua no baú não segura a noite dos outros. */
const PEGA_A_CAMA = 60_000;
/** Ir até a casa e marcar a cama leva menos de um minuto; no escuro, não se muda ninguém. */
const PARA_SE_MUDAR = 90_000;
const MUTIRAO_GUIA = 2.5 * 60_000;
const MUTIRAO_ARMAR = 60_000;
const GUIA_CHEGOU = 16;
/** O quarto fica com o dormitório. Ovelha também é carne, e o ferro se busca de noite. */
const CACADORES_DE_LA = 3;
/** Com três, tirar um da obra ou da madeira atrasaria o único teto da noite. */
const EQUIPE_COM_DOIS_NA_LA = 4;
/** Com menos dia do que isto, o segundo atrás de lã não chegaria a trazer nenhuma. */
const DA_PARA_BUSCAR_LA = 3 * 60_000;
/** A volta mais curta de quem procura. */
const RUMO_DA_LA = 100;
/** Quanto falta para escurecer quando os outros são chamados, quando o guia volta e quando ainda vale soltá-lo. */
const MUTIRAO_CHAMA = 15_000;
const MUTIRAO_GUIA_VOLTA = 45_000;
const MUTIRAO_FOLGA = 75_000;
const MUTIRAO_TODOS = 2 * 60_000;
const MUTIRAO_DE_NOVO = 60_000;
const TENTATIVAS_POR_NOITE = 2;
/** O andaime sai um pouco do lote. */
const NO_CANTEIRO = 2;
/** De mais longe que isto ninguém larga o que faz para colher. */
const VAI_COLHER = 120;
const HORTA: ReadonlySet<string> = new Set(["plantacao"]);
/** Quem perdeu vida há tão pouco ainda está na briga. */
const EM_BRIGA = 20_000;
/** Quanto se espera a noite passar: mais que os 3 min que cada um fica na cama. Se um jogador está acordado, ela não passa, e só se tenta outra noite. */
const SONO = 4 * 60_000;
const SONO_DE_NOVO = 45 * 60_000;
/** Um não conseguiu deitar: por este tempo ele tenta de novo, e os outros esperam na cama, em que cada um fica três minutos. */
const SONO_INSISTE = 150_000;
const SONO_FEITO = 10 * 60_000;
/** A mina espera por quem não tem mais nada a fazer: um turno lá leva vinte minutos. */
const DE_SOBRA: ReadonlySet<string> = new Set(["mina"]);
/** De longe ele não enxerga o chão: a vila comprida se clareia em pedaços. */
const PEDACO_DE_LUZ = 96;
/** Com monstro a 8 blocos da cama o jogo não deixa dormir: a volta do dormitório é clareada antes da vila, até esta distância. */
const VOLTA_DO_ABRIGO = 15;
/** O carvão que uma dúzia de tochas gasta, com um de sobra. */
const CARVAO_DO_ABRIGO = 4;
/** O `parte` dela, que não é nenhum dos pedaços da vila. */
const PARTE_DO_ABRIGO = -1;
/** Tantas obras novas já fazem sombra que chegue para outra rodada de tochas. */
const SOMBRA_NOVA = 4;
/** De quanto em quanto tempo ele conta aos donos como está tudo. */
const RESUMO = 10 * 60_000;
/** O mesmo aviso, sobre o mesmo Golem, não se repete antes disto. */
const REPETIR_AVISO = 10 * 60_000;
/** Quantas vezes ele conta, nesse tempo, quem foi fazer o quê. O resto está no resumo; sala de baús, luz e colheita ele sempre conta. */
const AVISOS = 3;
const SEMPRE_CONTA: ReadonlySet<Entrega["tipo"]> = new Set(["iluminar", "cuidar"]);
/** Mochila quase cheia. */
const PILHAS_DEMAIS = 32;
/** Com tantas, quem está livre as deixa nos baús antes de pegar outra coisa. */
const PILHAS_PARA_ESVAZIAR = 28;
/** Sem lugar plano conhecido, vai a esta distância em cada direção. */
const PASSO_DA_BUSCA = 110;
const VAZIO: Estado = { fase: "sem-vila", vila: "", parado: false, entregas: [], feitas: 0, obras: {} };
/** Os jeitos de casa quando ninguém escolhe um, para a vila não ficar toda igual. */
const VARIEDADE = ["campo", "cabana", "pedra"] as const;
const RUSTICAS = ["lenhador", "pastor", "fazenda", "chale"] as const;
/** Numa vila deste tamanho para cima, o plano já traz madeira e onde guardar. As menores os têm a pedido. */
const CASAS_PARA_UTEIS = 4;
/** Um Golem não aceita uma lista maior. Vila pronta tem mais camas que isto. */
const MAX_CAMAS = 16;
const UTEIS: readonly PedidoDeObra[] = [{ campo: "bosque" }, { modelo: "armazem" }];
/** Sem ninguém dizer o bicho, galinhas: só pedem sementes. Vazio, ninguém cuidaria dele. */
const CERCADO: PedidoDeObra = { campo: "cercado", bicho: "chicken" };
const uteisDe = ({ casas, uteis, mina, cercado }: PedidoDaVila): PedidoDeObra[] => {
	const vem = uteis !== false && casas >= CASAS_PARA_UTEIS;
	return [...(cercado ? [CERCADO] : []), ...(vem ? [...UTEIS, ...CRIACOES] : []), ...(mina ?? vem ? [{ campo: "mina" } as const] : [])];
};
/** Até onde da vila um poste de luz ainda é dela. */
const ONDE_HA_POSTE = 32;
/** Quanto a obra espera por quem foi se equipar. */
const GUARDADA = 8 * 60_000;
const NOITE_TODA = 12 * 60_000;
/** Por uma ferramenta ninguém larga a obra: a de pedra serve, e a de ferro ele pega quando ela acabar. */
const valeLargar = (e: { itens: string[]; cama: boolean } | undefined) => e !== undefined && (e.cama || e.itens.some((i) => !/_(?:pickaxe|shovel|axe|hoe)$/.test(i)));
const eArmazem = (l: Lote) => l.pedido?.modelo === "armazem";
/** O armazém gasta quase duzentos troncos. Antes de tantas casas, os baús do dormitório e da praça bastam, a menos que encham até tantas pilhas. */
const CASAS_ANTES_DO_ARMAZEM = 2;
const BAUS_CHEIOS = 100;
/** Quantos juntam material para a mesma obra grande: um na madeira, outro na pedra. */
const MUTIRAO = 2;
/** O que se junta enquanto alguém ainda procura o terreno: as toras são as do dormitório. */
const ANTES_DO_PLANO = { toras: 30, comida: 12, pedra: 16, carvao: 16, ferro: 12 };
/** Com tantas toras já juntas de uma árvore, é dela que se faz a vila. */
const TORAS_QUE_DECIDEM = 8;
/** A esta distância do primeiro terreno, a árvore que ele começou a cortar já não é a de perto. */
const PRACA_MUDOU = 48;
/** Isto se acha perto da vila: não segura longe quem já tem a madeira da obra. */
const HA_EM_CASA = /_log$|^(?:cobblestone|stone|dirt|coal)$/;
/** O que se cava fechado no chão, e a partir de quanto vale ir aos baús assim que clareia. */
const DA_NOITE = /^(?:cobblestone|cobbled_deepslate|coal|raw_iron|iron_ingot)$/;
const VALE_A_IDA = 32;
/** Com madeira para isto na mochila, o dormitório sem ninguém é dele. */
const TORAS_PARA_FECHAR = 8;
/** Pedra nunca sobra numa vila em obra, e se tira debaixo da terra. */
const MUITA_PEDRA = 1000;
const CARVAO = 64;
const MADEIRA = "oak";

export interface OpcoesDoChefe {
	contatos: readonly Contato[];
	donos: readonly Dono[];
	memoria: Memoria;
	registrar?: (texto: string) => void;
	/** Lê as frases que o código não entendeu e, de tempos em tempos, olha a equipe e corrige o rumo. Sem ele, tudo funciona do mesmo jeito. */
	cerebro?: Cerebro;
	prazos?: Partial<Prazos>;
	/** `false`: só ergue, sem mandar buscar cama, ferro e comida antes. */
	preparar?: boolean;
	agora?: () => number;
}

/**
 * O chefe da equipe. Não tem conta no jogo: planeja a vila, entrega uma tarefa a cada Golem livre, acompanha pela
 * porta local deles e passa adiante a de quem caiu ou travou. Tudo o que decide fica em disco antes de valer.
 */
/** Da casa mais baixa à mais alta. Acima disto cada lote pede um barranco cortado ou um paredão de terra, e a rua é uma escada. */
const ENCOSTA = 20;
function subida(vila: Vila): number {
	const ys = vila.lotes.filter((l) => l.tipo !== "rua" && l.tipo !== "buraco").map((l) => l.y);
	return Math.max(...ys) - Math.min(...ys);
}

export class Chefe implements Central {
	readonly donos: readonly Dono[];
	readonly #contatos: readonly Contato[];
	readonly #memoria: Memoria;
	readonly #registrar: (texto: string) => void;
	readonly #cerebro: Cerebro | undefined;
	readonly #prazos: Prazos;
	readonly #comPreparo: boolean;
	/** Quando cada item chegou ao estoque pela última vez. */
	readonly #chegou = new Map<string, number>();
	readonly #agora: () => number;
	readonly #ouvintes = new Set<(a: Aviso) => void>();
	readonly #estado: Estado;
	#vila: Vila | undefined;
	#relevo: Relevo | undefined;
	/** O último retrato de cada um, e quando veio. */
	readonly #vistos = new Map<string, { retrato: RetratoDaEquipe; quando: number }>();
	/** Quem já foi dado por caído, para avisar uma vez só. */
	readonly #caidos = new Set<string>();
	/** Quem falhou em quê, e até quando fica sem aquilo. */
	readonly #castigos = new Map<string, number>();
	readonly #falhas = new Map<string, number>();
	/** O que ninguém foi buscar por ser noite, e até quando não vale tirar alguém de uma obra por isso. */
	readonly #noite = new Map<string, number>();
	/** A melhor vila menor vista enquanto se procura terreno para a inteira. */
	#menor: { vila: Vila; cabem: number; relevo: Relevo; valor: number } | undefined;
	/** Quem já foi chamado para a vila com /tp, e até quando não se chama de novo. */
	readonly #trazidos = new Map<string, number>();
	/** Quem respondeu nesta volta. */
	readonly #presentes = new Set<string>();
	/** Onde cada um está e desde quando não sai de lá, e desde quando está à toa. */
	readonly #lugares = new Map<string, Pos & { desde: number }>();
	readonly #aToa = new Map<string, number>();
	/** O que levava quem está fechado no chão, quando se fechou. */
	readonly #fechados = new Map<string, Readonly<Record<string, number>>>();
	/** O que levava quem cuida de um campo, quando começou. */
	readonly #tinha = new Map<string, Readonly<Record<string, number>>>();
	/** Quando cada um perdeu vida pela última vez. */
	readonly #ferido = new Map<string, number>();
	/** Quem passou a noite sem armadura, até clarear. */
	readonly #daNoite = new Set<string>();
	/** Desde quando uma obra começada está sem ninguém. */
	readonly #largadas = new Map<number, number>();
	/** O que a IA mandou cada um fazer, até ele ficar livre. */
	readonly #ordens = new Map<string, { servico: string; quantidade?: number; motivo: string; ate: number }>();
	/** Quando a IA tirou cada um do que fazia. */
	readonly #trocas = new Map<string, number>();
	#rondando: AbortController | undefined;
	#resposta: Resposta | undefined;
	#ultimaRonda: number;
	/** Quando foram as da última hora. */
	#rondas: number[] = [];
	#rondaDepoisDe = 0;
	/** O que aconteceu desde a última ronda e pede outra. */
	readonly #motivos = new Set<string>();
	#notados: ReadonlySet<string> = new Set();
	/** O que ela pediu e não deu, para ela saber. */
	#recusas: { quando: number; texto: string }[] = [];
	#obraDela = -Infinity;
	#avisoDela = -Infinity;
	#sonoDepoisDe = 0;
	/** Desde quando todos estão indo deitar; de dia, à espera do escuro, ainda não conta. */
	#deitamDesde = 0;
	/** A casa por onde começar, para não refazer a conta a cada volta. */
	#primeira: { chave: string; id: number | undefined } | undefined;
	/** Todos para a cama de noite: `guia` leva as camas e arma todas; com ele lá dentro, os outros vão até ele. */
	#mutirao: Mutirao | undefined;
	/** Quando alguém estava pegando a sua cama no baú pela última vez. */
	#pegavaCama = -Infinity;
	/** Quantas vezes já se tentou nesta noite. */
	#tentativas = 0;
	/** Quem já foi à frente nesta noite e não conseguiu: na outra vez vai outro, se houver. */
	readonly #naoChegou = new Set<string>();
	#semMutirao = "";
	/** Quando ninguém lê a hora: até quando vale o "é noite" que um deles disse. */
	#escuroAte = 0;
	readonly #inicio: number;
	#resumiu: number;
	#ultimoResumo = "";
	/** O que já foi dito, e quando. */
	readonly #ditos = new Map<string, number>();
	#passando: Promise<void> | undefined;
	#encerrado = false;

	constructor(o: OpcoesDoChefe) {
		this.donos = o.donos;
		this.#contatos = o.contatos;
		this.#memoria = o.memoria;
		this.#registrar = o.registrar ?? (() => {});
		this.#cerebro = o.cerebro;
		this.#prazos = { ...PRAZOS, ...o.prazos };
		this.#agora = o.agora ?? Date.now;
		this.#comPreparo = o.preparar ?? true;
		this.#inicio = this.#resumiu = this.#ultimaRonda = this.#agora();
		this.#estado = { ...structuredClone(VAZIO), ...o.memoria.guardado<Estado>("chefe") };
		for (const [k, ate] of Object.entries(this.#estado.castigos ?? {})) this.#castigos.set(k, ate);
		for (const [k, n] of Object.entries(this.#estado.falhas ?? {})) this.#falhas.set(k, n);
		this.#vila = o.memoria.guardado<Vila | null>("vila") ?? undefined;
		this.#relevo = o.memoria.guardado<Relevo | null>("relevo") ?? undefined;
		// O tempo em que o próprio chefe ficou desligado não conta contra ninguém.
		for (const e of this.#estado.entregas) e.mudou = this.#inicio;
	}

	get fase(): Fase { return this.#estado.fase; }
	get vila(): Vila | undefined { return this.#vila; }
	get entregas(): readonly Readonly<Entrega>[] { return this.#estado.entregas; }

	// --- a volta ------------------------------------------------------------------

	/** Olha a equipe, recolhe o que terminou e entrega o que falta. Chamadas juntas viram uma só. */
	passo(): Promise<void> {
		if (this.#encerrado) return Promise.resolve();
		return this.#passando ??= this.#dar().finally(() => { this.#passando = undefined; });
	}

	/** Não entrega mais nada e espera a volta em curso. Os Golems seguem com o que têm. */
	async encerrar(): Promise<void> {
		this.#encerrado = true;
		this.#rondando?.abort();
		await this.#passando?.catch(() => undefined);
	}

	async #dar(): Promise<void> {
		this.#presentes.clear();
		await Promise.all(this.#contatos.map(async (c) => {
			try {
				const retrato = await c.retrato(), antes = this.#vistos.get(c.id)?.retrato.corpo?.vida;
				if (antes !== undefined && retrato.corpo && retrato.corpo.vida < antes) this.#ferido.set(c.id, this.#agora());
				this.#vistos.set(c.id, { retrato, quando: this.#agora() });
				this.#presentes.add(c.id);
				if (this.#caidos.delete(c.id)) this.#falar(`${this.#nome(c.id)} voltou.`);
			} catch { /* o tempo sem resposta decide */ }
		}));
		for (const c of this.#contatos) if (this.#respondeu(c.id)) await this.#recolher(c);
		this.#cobrarSumidos();
		this.#garantirUteis();
		this.#garantirArmazem();
		this.#limparEmVolta();
		this.#conferirFim();
		this.#observar();
		if (this.#estado.parado) return;
		await this.#depoisDoPlano();
		await this.#contarDosBaus();
		await this.#seguirRonda();
		this.#maisCampo();
		await this.#matarAFome();
		await this.#colherMaduro();
		await this.#dormirJuntos();
		await this.#mutiraoDaCama();
		await this.#aoClarear();
		await this.#voltarComMaterial();
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id);
			if (!r) continue;
			const dele = this.#estado.entregas.find((e) => e.golem === c.id);
			// Ele e um colega combinaram um posto: em um ou dois minutos os dois voltam ao que faziam.
			if (r.posto) continue;
			if (!dele && r.livre) await this.#entregarA(c, r, this.#comerAntes(c, r));
			// De noite e sem armadura ele se fecha no chão com o serviço que tem, e volta a ele quando clareia: outro só o faria sair no escuro.
			else if (!dele || this.#exposto(r) || (this.#anda(dele) && !(dele.tipo === "erguer" && this.#vestirJa(dele, r, this.#paraEquipar(c, r)))) || (dele.porque !== undefined && dele.tipo === "juntar")) continue;
			else if (dele?.tipo === "juntar" && !(this.#prepara(r) && !this.#deMaterial(dele))) {
				// Abriu uma obra: ela vale mais que o estoque, e o que ele já juntou vai na mochila. Só se, livre, ele iria mesmo para ela.
				const outra = (this.#cabeMaisUm(r) ? this.#proximoLote(c, r) : this.#proximoLote(c, r, true)) && this.#seLivre(c, r, dele);
				if (outra?.tarefa.tipo !== "erguer") continue;

				this.#devolver(dele, "apareceu uma obra", false);
				await c.soltar(dele.chave).catch(() => undefined);
				await this.#entregarA(c, r, outra);
			} else if (dele?.tipo === "erguer" && valeLargar(this.#paraEquipar(c, r))) {
				// A obra espera por ele: com ferro na mão e onde renascer, ela anda mais do que o que ele perde indo buscar.
				(this.#estado.guardadas ??= {})[c.id] = { lote: dele.lote!, ate: this.#agora() + GUARDADA };
				this.#devolver(dele, `${r.nome} vai se equipar`, false);
				await c.soltar(dele.chave).catch(() => undefined);
				// Já: na volta seguinte o ferro podia ser de outro, e a obra teria parado à toa.
				await this.#entregarA(c, r);
			}
		}
		await this.#abrirMaos();
		this.#resumir();
		this.#rondar();
	}

	// --- o que ele conta sem ninguém perguntar ---------------------------------------------

	/** Só com a equipe da versão nova: os donos ficam sabendo do que ele viu e do que mandou fazer. */
	#avisar(assunto: string, texto: string, sempre: boolean): void {
		const agora = this.#agora();
		for (const [k, q] of this.#ditos) if (q + REPETIR_AVISO <= agora) this.#ditos.delete(k);
		if (this.#equipados().length === 0 || this.#ditos.has(assunto) || (!sempre && this.#ditos.size >= AVISOS)) return this.#registrar(texto);
		this.#ditos.set(assunto, agora);
		this.#falar(texto);
	}

	/** Por que este serviço, agora. */
	#motivo(t: SemChave): string {
		switch (t.tipo) {
			case "erguer": return t.texto === "armazém" ? "a equipe precisa de uma sala de baús" : t.texto === "dormitório" ? "cama e teto para todos antes de tudo" : "";
			case "iluminar": return "vila escura enche de monstro";
			case "cuidar": return t.obra.campo === "mina" ? "minério nunca sobra" : t.obra.campo === "cercado" ? "faz tempo que ninguém alimenta os bichos" : "já deu tempo de crescer";
			case "dormir": return "com todos na cama a noite passa";
			case "vistoriar": return "conferir bloco a bloco e consertar o que estiver errado";
			case "equipar": return [...(t.itens.length > 0 ? [`falta a ele: ${t.itens.map((i) => nomeEmPortugues(i)).join(", ")}`] : []), ...(t.camas.length > 0 ? ["a cama vai para junto das outras"] : [])].join("; ");
			case "juntar": {
				const semPeito = this.#equipados().filter((x) => x.tem?.semFerro.includes("iron_chestplate")).length;
				if (t.item === LINGOTE) return semPeito > 0 && !this.#equipados().some((x) => x.tem?.semFerro.some((f) => f in FERRAMENTAS)) ? `${semPeito} sem armadura` : "ferramentas da equipe";
				if (t.item === CAMA) return "há quem não tenha cama";
				return t.item === COMIDA ? "o estoque de comida está baixo" : "as obras vão precisar";
			}
			default: return "";
		}
	}

	/** Um retrato curto da vila e do que está errado nela. */
	#resumir(): void {
		const { fase } = this.#estado;
		const equipe = this.#equipados();
		if (equipe.length === 0 || (fase !== "erguendo" && fase !== "pronta") || this.#agora() - this.#resumiu < RESUMO) return;
		this.#resumiu = this.#agora();
		const [prontos, total] = this.#contagem();
		const estoque = this.#estoque();
		const comida = comidaNoEstoque(estoque);
		const quem = (serve: (r: RetratoDaEquipe) => boolean) => equipe.filter(serve).map((r) => r.nome).join(", ");
		const semPeito = quem((r) => r.tem?.semFerro.includes("iron_chestplate") === true), cheios = quem((r) => (r.tem?.pilhas ?? 0) >= PILHAS_DEMAIS);
		const problemas = [
			...(this.#aConsertar() > 0 ? [this.#consertos()] : []),
			...(this.#lotes().some((l) => eArmazem(l) && l.estado !== "pronto") ? ["a sala de baús ainda não está pronta"] : []),
			...(semPeito ? [`sem armadura: ${semPeito}`] : []), ...(cheios ? [`mochila cheia: ${cheios}`] : []), ...(this.#estado.luz?.faltam.length ? ["a vila ainda tem partes escuras"] : []),
		];
		const resumo = `resumo: ${prontos} de ${total} obras prontas. ${this.#equipe()} No estoque: ${estoque[LINGOTE] ?? 0} ferros e ${comida} comidas.${problemas.length > 0 ? ` Ainda falta resolver: ${problemas.join("; ")}.` : ""}`;
		// Nada mudou desde o último: repetir só enche a conversa.
		if (resumo === this.#ultimoResumo) return;
		this.#ultimoResumo = resumo;
		this.#falar(resumo);
	}

	// --- a ronda: a IA olha a equipe e corrige o rumo -------------------------------------

	/** Onde cada um está e há quanto tempo, e o que há de errado. Um problema novo faz a IA olhar antes da hora. */
	#observar(): void {
		const agora = this.#agora(), { entregas, fase } = this.#estado;
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id), antes = this.#lugares.get(c.id);
			if (this.#caidos.has(c.id)) this.#lugares.delete(c.id);
			if (!r) continue;
			if (r.onde && (!antes || r.fechado || r.posto || Math.hypot(r.onde.x - antes.x, r.onde.y - antes.y, r.onde.z - antes.z) > NO_LUGAR)) this.#lugares.set(c.id, { x: r.onde.x, y: r.onde.y, z: r.onde.z, desde: agora });
			if (!r.fechado) this.#fechados.delete(c.id);
			else if (!this.#fechados.has(c.id)) this.#fechados.set(c.id, r.leva ?? {});
			if (!r.livre || entregas.some((e) => e.golem === c.id)) this.#aToa.delete(c.id);
			else if (!this.#aToa.has(c.id)) this.#aToa.set(c.id, agora);
		}
		if (fase !== "erguendo" && fase !== "pronta") return;
		if (this.#vila) suspeitar(this.#rondaDeLuz(), this.#pedacosDeLuz(), this.#vila.centro.y, this.#contatos.flatMap((c) => { const r = this.#respondeu(c.id); return [...r?.mortes ?? [], ...r?.explosoes ?? []]; }));
		for (const m of this.#contatos.flatMap((c) => this.#respondeu(c.id)?.mortes ?? [])) if (m.onde && /creeper/i.test(m.como)) for (const l of this.#lotes()) {
			const v = this.#estado.vistorias?.[l.id];
			if (v && v.quando < m.quando && Math.max(l.area.x - m.onde.x, m.onde.x - l.area.x - l.area.largura, l.area.z - m.onde.z, m.onde.z - l.area.z - l.area.fundo) <= ALCANCE_DA_EXPLOSAO) v.suspeita = true;
		}
		for (const l of this.#lotes()) {
			if (l.estado !== "fazendo" || entregas.some((e) => e.lote === l.id)) this.#largadas.delete(l.id);
			else if (!this.#largadas.has(l.id)) this.#largadas.set(l.id, agora);
		}
		const problemas = this.#problemas();
		for (const p of problemas) if (p.ja && !this.#notados.has(p.chave)) this.#motivos.add(p.texto);
		this.#notados = new Set(problemas.map((p) => p.chave));
	}
	/** No meio de um serviço que rende: trocar agora perderia a caminhada e o que já juntou. */
	#anda(e: Entrega): boolean { return this.#agora() - e.mudou < ANDANDO; }
	/** Quem conduz um bicho ou procura ao longe fica minutos sem que a tarefa ande nem a mochila mude: só está parado quem não sai do lugar, ou quem passou do prazo. */
	#rende(e: Entrega): boolean {
		const calado = this.#agora() - e.mudou;
		return calado < ANDANDO || ((e.tipo === "cuidar" || e.tipo === "juntar") && calado < CALADO_NO_CAMPO && !(calado >= PRESO && this.#parado(e.golem) >= PRESO));
	}
	/** Há quanto tempo ele não sai do lugar. */
	#parado(golem: string): number {
		const l = this.#lugares.get(golem);
		return l ? this.#agora() - l.desde : 0;
	}
	#longeDaVila(r: RetratoDaEquipe): number {
		const v = this.#vila;
		return !v || !r.onde ? 0 : r.onde.dimensao !== v.dimensao ? Infinity : Math.hypot(r.onde.x - v.centro.x, r.onde.z - v.centro.z);
	}

	/** O que o código já vê de errado, sem decidir nada. */
	#problemas(): Problema[] {
		const agora = this.#agora(), noite = this.#eNoite() === true;
		const { entregas, feitos = [], luz, comecou = agora } = this.#estado;
		const vistos: Problema[] = [];
		/** `ja`: a IA olha em seguida. O resto espera a próxima ronda, porque o código já cuida. */
		const ver = (chave: string, texto: string, ja = false) => void vistos.push({ chave, texto, ja });
		const expostos: string[] = [];
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id), e = entregas.find((x) => x.golem === c.id);
			if (!r || r.pausado) continue;
			if (e && e.tipo !== "dormir" && this.#parado(c.id) >= PRESO && agora - e.mudou >= PRESO)
				ver(`preso ${e.chave}`, `${r.nome} está há ${emMinutos(this.#parado(c.id))} min no mesmo lugar, em "${e.texto}", e nada andou`, true);
			if (agora - (this.#aToa.get(c.id) ?? agora) > A_TOA) ver(`à toa ${c.id}`, `${r.nome} está à toa`, true);
			if ((r.tem?.pilhas ?? 0) >= PILHAS_DEMAIS) ver(`mochila ${c.id}`, `a mochila de ${r.nome} está cheia: ${r.tem!.pilhas} de 36 pilhas`);
			const morte = r.mortes?.at(-1);
			if (morte) ver(`morte ${c.id} ${morte.quando}`, `${r.nome} morreu ${r.mortes!.length === 1 ? "uma vez" : `${r.mortes!.length} vezes`} na última meia hora; a última há ${emMinutos(agora - morte.quando)} min, ${morte.como}`, true);
			if (r.corpo && r.corpo.fome <= FOME) ver(`fome ${c.id}`, `${r.nome} está com fome: ${r.corpo.fome} de 20`);
			if (semArmadura(r)) expostos.push(r.nome);
		}
		if (noite && expostos.length > 0) ver("noite", `é noite, e estão sem a armadura completa: ${expostos.join(", ")}`);
		const falta = this.#faltaParaNoite();
		if (!noite && falta < VAI_ANOITECER && expostos.length > 0) ver("anoitecer", `anoitece em ${emMinutos(falta)} min, e estão sem a armadura completa: ${expostos.join(", ")}`, true);
		for (const f of falhasRepetidas(feitos, agora)) ver(`falha ${f.oque} ${f.vezes}`, `"${f.texto}" falhou ${f.vezes} vezes há pouco, com ${f.golems.map((g) => this.#nome(g)).join(" e ")}. O último motivo: ${f.motivo}`, true);
		const busca = Map.groupBy(entregas.filter((e) => e.tipo === "juntar"), (e) => e.item!);
		for (const [item, l] of busca) if (l.length > 1 && !(item === LINGOTE && expostos.length > 1)) ver(`dois ${item}`, `${l.map((e) => this.#nome(e.golem)).join(" e ")} buscam a mesma coisa: ${item}`);
		for (const l of this.#lotes()) {
			if (!DE_CUIDAR.has(l.tipo) || l.estado !== "pronto" || entregas.some((e) => e.lote === l.id)) continue;
			const ha = agora - (this.#estado.cuidados?.[l.id] ?? comecou);
			if (ha > CUIDAR_DE_NOVO[l.tipo]! * 2 && !this.#semIsca(l)) ver(`campo ${l.id}`, `ninguém termina de cuidar de "${l.nome}" (cuidar ${l.id}) há ${emMinutos(ha)} min`);
		}
		const comida = comidaNoEstoque(this.#estoque());
		if (comida < COMIDA_POUCA * this.#equipados().length && !busca.has(COMIDA)) ver("comida", `há só ${comida} comidas prontas nos baús, e ninguém está buscando mais`);
		for (const [id, desde] of this.#largadas) if (agora - desde > LARGADA) ver(`largada ${id}`, `"${loteDe(this.#vila!, id)?.nome}" (erguer ${id}) começou e está sem ninguém há ${emMinutos(agora - desde)} min`);
		for (const l of this.#lotes()) {
			const v = this.#estado.vistorias?.[l.id];
			if (l.estado === "pronto" && v && v.erros > 0 && !entregas.some((e) => e.lote === l.id)) ver(`conserto ${l.id}`, `"${l.nome}" está de pé com ${blocos(v.erros)} a consertar: ${v.amostra.join("; ")}`);
		}
		if (this.#estado.escura && luz && luz.faltam.length > 0 && !entregas.some((e) => e.tipo === "iluminar")) ver("luz", "a vila tem partes escuras, e ninguém está clareando");
		return vistos;
	}

	/** Chama a IA sem esperar por ela: a equipe segue, e a resposta entra na volta seguinte à que ela chegar. */
	#rondar(): void {
		const agora = this.#agora(), { fase, vila, entregas } = this.#estado;
		if (!this.#cerebro?.conduzir || this.#rondando || this.#resposta || !this.#vila || !this.#relevo || (fase !== "erguendo" && fase !== "pronta") || this.#equipados().length === 0 || agora < this.#rondaDepoisDe) return;
		// De noite, com todos fechados no chão ou na cama, não há o que decidir; o que passou até ali envelhece.
		if (!this.#contatos.some((c) => { const r = this.#respondeu(c.id); return r && !r.pausado && !r.fechado && !this.#exposto(r) && !entregas.some((e) => e.golem === c.id && e.tipo === "dormir"); })) return this.#motivos.clear();
		const passou = agora - this.#ultimaRonda;
		this.#rondas = this.#rondas.filter((q) => q > agora - 60 * 60_000);
		if (passou < ENTRE_RONDAS || this.#rondas.length >= RONDAS_POR_HORA || (this.#motivos.size === 0 && passou < (fase === "pronta" && this.#notados.size === 0 ? RONDA_CALMA : RONDA))) return;
		const motivo = [...this.#motivos].slice(0, 3).join("; ") || "de tempos em tempos";
		this.#motivos.clear();
		this.#ultimaRonda = agora;
		this.#rondas.push(agora);
		const maos = new Map(this.#contatos.map((c) => [c.id, entregas.find((e) => e.golem === c.id)?.chave]));
		const corte = this.#rondando = new AbortController();
		// Dentro da promessa: um erro ao montar o quadro também não para a volta.
		Promise.resolve().then(() => this.#cerebro!.conduzir(this.#quadro(motivo), corte.signal)).then(
			(r) => { this.#resposta = { vila, maos, ...r }; },
			(e: unknown) => {
				const teto = e instanceof SemIA && (e.motivo === "teto" || e.motivo === "desligada");
				this.#rondaDepoisDe = this.#agora() + (teto ? SEM_TETO : SEM_IA);
				if (!this.#encerrado) this.#registrar(`ronda sem a IA: ${(e as Error).message}`);
			},
		).finally(() => { this.#rondando = undefined; });
	}

	/** Tudo o que a IA precisa para decidir, já resumido. */
	#quadro(motivo: string): QuadroDaEquipe {
		const agora = this.#agora(), { entregas, fase, feitos = [], pedidos = [], obras } = this.#estado;
		const equipe = this.#equipados(), estoque = this.#estoque(), [prontos, total] = this.#contagem();
		const noite = this.#eNoite(), falta = this.#faltaParaNoite();
		return {
			motivo, hora: noite === undefined ? "ninguém sabe" : noite ? "noite" : `dia, faltam ${emMinutos(falta)} min para anoitecer`,
			vila: `${prontos} de ${total} obras prontas${fase === "pronta" ? ": a vila está pronta, e agora é manter" : ""}`,
			metas: metasDaEquipe({ equipe, onde: this.#onde, estoque, lotes: this.#lotes(), escura: this.#estado.escura === true }),
			problemas: this.#problemas().map((p) => p.texto),
			golems: this.#contatos.map((c) => this.#noQuadro(c)),
			estoque, fontes: this.#fontes(), mapa: this.#contatos.map((c) => this.#respondeu(c.id)?.mapa).find((m) => m && m.length > 0) ?? [],
			// As casas prontas não pedem mais nada.
			lotes: this.#lotes().filter((l) => l.estado !== "pronto" || DE_CUIDAR.has(l.tipo) || DE_SOBRA.has(l.tipo)).map((l) => {
				const com = entregas.find((e) => e.lote === l.id), o = obras[l.id], cuidado = this.#estado.cuidados?.[l.id];
				const estado = l.estado === "pronto" ? (cuidado === undefined ? "pronto" : `pronto, cuidado há ${emMinutos(agora - cuidado)} min`) : `${l.estado === "livre" ? "por começar" : "começado"}${o?.total ? `, ${Math.floor((100 * o.certos) / o.total)}%` : ""}`;
				return `${l.id}: ${l.nome}, ${estado}${com ? `, com ${this.#nome(com.golem)}` : ""}`;
			}),
			servicos: this.#servicos(),
			// O que está em andamento já está em golems, e o que deu certo ou só esperou a noite não pede nada.
			decisoes: [...feitos.slice(-24).filter((f) => f.fim !== undefined && (f.fim === "falhou" || f.porque !== undefined)).slice(-10).map((f) => contarFeito(f, this.#nome(f.golem), agora)), ...this.#recusas.map((x) => `há ${emMinutos(agora - x.quando)} min, não deu para fazer o que você pediu: ${x.texto}`)],
			pedidos: pedidos.map((p) => `juntar ${p.quantidade} ${p.item}, ${p.dela ? "pedido por você" : "pedido por um dono"}`),
			anotacoes: this.#estado.notas ?? [], conversa: ultimosDitos(this.#memoria, 40).filter((d) => !DE_SEMPRE.test(d)).slice(-6),
		};
	}
	/** Quanto do que este serviço pede há nestes itens: para uma obra, tudo o que ela gasta, com a madeira contada em troncos. */
	#paraEle(e: Entrega, itens: Readonly<Record<string, number>>): number {
		const conta = (serve: (i: string) => boolean) => Object.entries(itens).reduce((s, [i, n]) => s + (serve(i) ? n : 0), 0);
		if (e.tipo === "juntar") return conta(e.item === COMIDA ? (i) => DE_COMER.test(i) : e.item === CAMA ? (i) => /_(?:bed|wool)$/.test(i) : (i) => i === e.item || (e.item === LINGOTE && i === "raw_iron"));
		const l = e.tipo === "erguer" && this.#vila ? loteDe(this.#vila, e.lote!) : undefined;
		if (!l?.projeto) return 0;
		const madeira = l.pedido?.madeira ?? this.#vila!.madeira, gasta = materiais(l.projeto.blocos);
		return emToras(Object.entries(itens), madeira) + conta((i) => gasta.has(i) && bruto(i, madeira)?.[0] !== `${madeira}_log`);
	}
	/** Os troncos e as pedras que esta obra ainda gasta. */
	#materialQueFalta(l: Lote): { toras: number; pedras: number } {
		const o = this.#estado.obras[l.id], resta = o?.total ? 1 - o.certos / o.total : 1, madeira = l.pedido?.madeira ?? this.#vila!.madeira;
		const gasta = [...materiais(l.projeto?.blocos ?? [])];
		return { toras: Math.ceil(emToras(gasta, madeira) * resta), pedras: Math.ceil(gasta.reduce((s, [i, n]) => { const b = bruto(i, madeira); return s + (b?.[0] === "cobblestone" ? n * b[1] : 0); }, 0) * resta) };
	}
	/** Quem ergue colhe antes de assentar: a obra em 0% com troncos na mochila está andando. */
	#juntando(e: Entrega, r: RetratoDaEquipe): string {
		if (e.tipo === "cuidar") {
			const antes = this.#tinha.get(e.chave) ?? {}, ganhou = Object.entries(r.leva ?? {}).map(([i, n]): [string, number] => [i, n - (antes[i] ?? 0)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
			return ganhou.length > 0 ? `; neste serviço já juntou ${ganhou.map(([i, n]) => `${n} ${i}`).join(", ")}` : "";
		}
		const l = e.tipo === "erguer" && this.#vila ? loteDe(this.#vila, e.lote!) : undefined;
		if (!l || !r.leva) return "";
		const { toras, pedras } = this.#materialQueFalta(l), tem = Math.floor(emToras(Object.entries(r.leva), l.pedido?.madeira ?? this.#vila!.madeira)), pedra = r.leva.cobblestone ?? 0;
		const falta = [...(tem < toras ? [`${tem} de ${toras} troncos`] : []), ...(pedra < pedras ? [`${pedra} de ${pedras} pedras`] : [])];
		return falta.length > 0 ? `; juntando material: ${falta.join(", ")}` : "; já com o material na mochila";
	}
	#noQuadro(c: Contato): GolemNoQuadro {
		const r = this.#respondeu(c.id), agora = this.#agora(), nome = this.#nome(c.id);
		if (!r) return { nome, fazendo: "desligado" };
		const e = this.#estado.entregas.find((x) => x.golem === c.id), longe = Math.round(this.#longeDaVila(r));
		const fundo = r.onde && this.#vila ? this.#vila.centro.y - r.onde.y : 0;
		const evitar = Object.entries(this.#estado.evitar ?? {}).filter(([, x]) => x.ate > agora).map(([k, x]) => `${k}, ninguém por mais ${emMinutos(x.ate - agora)} min`);
		const antes = this.#fechados.get(c.id);
		const juntou = antes && Object.entries(r.leva ?? {}).flatMap(([i, n]) => (n > (antes[i] ?? 0) ? [`${n - (antes[i] ?? 0)} ${i}`] : [])).join(", ");
		const naoPode = [...evitar, ...[...this.#castigos].flatMap(([k, ate]) => (k.startsWith(`${c.id} `) && ate > agora ? [`${k.slice(c.id.length + 1).trim()}, por mais ${emMinutos(ate - agora)} min`] : []))];
		return {
			nome, fazendo: r.pausado ? "parado por um dono" : antes && this.#exposto(r) ? `trabalhando fechado debaixo da terra até clarear${juntou ? `; já juntou ali ${juntou}` : ""}${e ? `. Quando clarear, volta a: ${e.texto}` : ""}` : e ? `${e.texto}${r.atividade && r.atividade !== e.texto ? ` (${r.atividade})` : ""}${this.#juntando(e, r)}` : r.livre ? "nada" : `pedido de um dono: ${r.atividade}`,
			...(e ? { servico: this.#oque(e).trim(), ha: emMinutos(agora - e.quando), sem_avanco: this.#rende(e) ? 0 : emMinutos(agora - e.mudou) } : {}),
			...(r.onde ? { onde: `${r.onde.dimensao !== this.#vila?.dimensao ? `em outra dimensão: ${r.onde.dimensao}` : longe < PERTO_DO_CENTRO ? "na vila" : `a ${longe} blocos da vila`}${fundo > FUNDO ? `, ${Math.round(fundo)} blocos abaixo do chão` : ""}${!antes && this.#parado(c.id) >= PRESO ? `, sem sair do lugar há ${emMinutos(this.#parado(c.id))} min` : ""}` } : {}),
			...(r.corpo ?? {}), ...(r.tem?.pilhas === undefined ? {} : { mochila: r.tem.pilhas }),
			...(r.leva ? { leva: Object.fromEntries(Object.entries(r.leva).sort((a, b) => b[1] - a[1]).slice(0, 10)) } : {}),
			...(r.tem ? { falta: r.tem.semFerro, cama: semCama(r, this.#onde) ? (r.tem.camaNaMao ? "na mochila, sem armar na vila" : "não tem na vila") : "na vila" } : {}),
			...(r.mortes?.length ? { mortes: r.mortes.map((m) => `há ${emMinutos(agora - m.quando)} min, ${m.como}`).join("; ") } : {}),
			...(naoPode.length > 0 ? { nao_pode: naoPode } : {}),
		};
	}

	/** O que dá para mandar fazer agora, com o mesmo nome que o código usa. */
	#servicos(): { id: string; oque: string }[] {
		const { entregas, luz } = this.#estado, vila = this.#vila!;
		const ocupados = entregas.flatMap((e) => (e.lote === undefined ? [] : loteDe(vila, e.lote) ?? []));
		const livre = (l: Lote) => !ocupados.some((o) => o.id === l.id || seAtrapalham(l, o));
		const vai = this.#contatos.flatMap((c) => { const r = this.#respondeu(c.id); return r && !r.pausado ? [{ c, r }] : []; });
		const lista = [
			...this.#lotes().filter((l) => l.estado !== "pronto" && livre(l)).sort((a, b) => Number(b.estado === "fazendo") - Number(a.estado === "fazendo") || Number(eArmazem(b)) - Number(eArmazem(a)) || Number(deFrente(b)) - Number(deFrente(a))).slice(0, 14).map((l) => ({ id: `erguer ${l.id}`, oque: `${l.nome}${l.estado === "fazendo" ? ", já começado" : ""}` })),
			...this.#lotes().filter((l) => (DE_CUIDAR.has(l.tipo) || DE_SOBRA.has(l.tipo)) && l.estado === "pronto" && this.#semCuidado(l) > CUIDAR_DE_NOVO[l.tipo]! / 2 && !this.#semIsca(l) && livre(l)).map((l) => ({ id: `cuidar ${l.id}`, oque: { plantacao: "colher e plantar de novo", bosque: "cortar o que cresceu e replantar", cercado: servicoDoCercado(l.pedido?.bicho), mina: "um turno de mineração" }[l.tipo as CampoDaVila] })),
			...(vai.some(({ r }) => r.sabe.includes("vistoriar")) ? this.#lotes().filter((l) => l.estado === "pronto" && (this.#pedeVistoria(l) || (this.#estado.vistorias?.[l.id]?.erros ?? 0) > 0) && this.#podeConferir(l) && livre(l)).slice(0, 6).map((l) => ({ id: `vistoriar ${l.id}`, oque: `conferir ${l.nome} bloco a bloco e consertar` })) : []),
			...(this.#estado.escura ? (luz?.faltam ?? []).filter((p) => !entregas.some((e) => e.tipo === "iluminar" && e.parte === p)).map((p) => ({ id: `iluminar ${p}`, oque: "pôr tochas onde está escuro" })) : []),
			...[...new Set([...this.#tudoQueFalta(), ...RESERVA].map((f) => f.item))].filter((i) => !this.#jaBuscam(i) && !((this.#estado.evitar?.[`juntar ${i}`]?.ate ?? 0) > this.#agora())).map((i) => ({ id: `juntar ${i}`, oque: "trazer para os baús" })),
		];
		const quem = vai.filter(({ c, r }) => this.#equiparPara(c, r)).map(({ r }) => r.nome);
		if (quem.length > 0) lista.push({ id: "equipar", oque: `pegar nos baús o que falta e vestir; já há o que pegar para ${quem.join(", ")}` });
		if (vai.some(({ r }) => r.sabe.includes("arrumar"))) lista.push({ id: "arrumar", oque: "esvaziar a mochila e pôr os baús em ordem" });
		return lista;
	}

	/** O serviço com este nome, se ele pode fazê-lo agora. Um texto diz por que não. */
	#fazer(c: Contato, r: RetratoDaEquipe, servico: string, quantidade?: number): Escolha | string {
		const [tipo, qual = ""] = daIA(servico).split(" "), vila = this.#vila;
		if (!vila || !this.#relevo) return "não há vila";
		if (!r.sabe.includes(tipo as Entrega["tipo"])) return "ele não sabe fazer isso";
		const evitar = this.#estado.evitar?.[`${tipo} ${qual}`];
		if (evitar && evitar.ate > this.#agora()) return `ninguém tenta isso por mais ${emMinutos(evitar.ate - this.#agora())} min: ${evitar.porque}`;
		if (this.#castigado(c.id, `${tipo} ${qual}`)) {
			const deu = this.#estado.feitos?.findLast((f) => f.golem === c.id && f.oque === `${tipo} ${qual}` && f.fim !== "pronto")?.motivo;
			return `acabou de dar errado com ele${deu ? ` (${deu})` : ""}: fica sem isso por mais ${emMinutos(this.#castigos.get(`${c.id} ${tipo} ${qual}`)! - this.#agora())} min`;
		}
		const outros = this.#estado.entregas.filter((e) => e.golem !== c.id);
		const lote = tipo === "erguer" || tipo === "cuidar" || tipo === "vistoriar" ? this.#lotes().find((l) => l.id === Number(qual)) : undefined;
		const ocupado = lote && outros.find((e) => { const o = e.lote === undefined ? undefined : loteDe(vila, e.lote); return o && (o.id === lote.id || seAtrapalham(lote, o)); });
		if (ocupado) return `${ocupado.lote === lote!.id ? "já está com" : "encosta na obra de"} ${this.#nome(ocupado.golem)}${ocupado.lote === lote!.id ? "" : `: ${ocupado.texto}`}`;
		switch (tipo) {
			case "erguer":
				if (!lote || lote.estado === "pronto" || this.#estado.fase !== "erguendo") return lote?.estado === "pronto" ? "essa obra já está pronta" : "essa obra não está por fazer";
				for (const o of this.#contatos) if (o !== c && this.#guardada(o.id) === lote.id) return `está guardada para ${this.#nome(o.id)} por mais ${emMinutos(this.#estado.guardadas![o.id]!.ate - this.#agora())} min: o material dela está com ele`;
				if (this.#exposto(r, lote)) return "é noite, a obra é a céu aberto e no escuro, e ele está sem a armadura completa";
				return { lote: lote.id, tarefa: { ...this.#obra(lote), vila: this.#cercas() } };
			case "cuidar":
				if (!lote || lote.estado !== "pronto" || !(DE_CUIDAR.has(lote.tipo) || DE_SOBRA.has(lote.tipo))) return "esse campo ainda não está pronto";
				if (this.#exposto(r, lote)) return "é noite, o campo é escuro, e ele está sem a armadura completa";
				return this.#semIsca(lote) ?? (this.#semCuidado(lote) > CUIDAR_DE_NOVO[lote.tipo]! / 2 ? this.#cuidar(lote) : `cuidaram dele há ${emMinutos(this.#semCuidado(lote))} min: ainda não há o que colher por mais ${Math.ceil((CUIDAR_DE_NOVO[lote.tipo]! / 2 - this.#semCuidado(lote)) / 60_000)} min`);
			case "vistoriar":
				if (!lote || lote.estado !== "pronto") return "essa obra ainda não está de pé";
				if (this.#exposto(r, lote)) return "é noite, ali é escuro, e ele está sem a armadura completa";
				return this.#podeConferir(lote) ? this.#vistoriar(lote) : `conferida há ${emMinutos(this.#agora() - this.#estado.vistorias![lote.id]!.quando)} min, com ${blocos(this.#estado.vistorias![lote.id]!.erros)} a consertar`;
			case "iluminar": return this.#exposto(r) ? "é noite, e ele está sem a armadura completa" : this.#luzPara(c, r, true) ?? "não há parte escura sem alguém";
			case "equipar": return this.#equiparPara(c, r) ?? this.#porQueNaoEquipar(r);
			case "arrumar": {
				if (this.#exposto(r)) return "é noite, e ele está sem a armadura completa: leva aos baús quando clarear";
				const baus = this.#baus();
				return baus.length > 0 ? this.#arrumar(baus) : "ainda não há baús da equipe";
			}
			case "juntar": {
				const baus = this.#baus();
				if (baus.length === 0 || !this.#prepara(r)) return "ainda não há baús da equipe";
				if (this.#noEscuro(c, qual)) return "é noite, e ele está sem a armadura completa";
				const buscam = this.#jaBuscam(qual, c), chega = this.#jaChega(qual);
				if (buscam ?? chega) return (buscam ?? chega)!;
				// A vila não sobe com todos atrás de ferro e comida.
				if (qual !== CAMA && outros.filter((e) => e.tipo === "juntar").length >= Math.ceil(this.#equipados().length / 2) && outros.every((e) => e.tipo !== "erguer") && this.#proximoLote(c, r)) return "metade da equipe já junta coisas, e ninguém ergue: ele é preciso numa obra";
				const maximo = qual === CAMA ? Math.max(1, this.#equipados().filter((x) => semCama(x, this.#onde)).length) : qual === LINGOTE || qual === COMIDA ? 32 : qual === "cobblestone" ? 128 : 64;
				return this.#juntar({ item: qual, quantidade: Math.min(maximo, quantidade ?? 16) }, baus);
			}
			default: return "isso não se manda";
		}
	}

	/** Troncos e pedras que as obras por fazer ainda gastam, sem descontar o que há. */
	#vaoGastar(item: string): number {
		return /_log$|^cobblestone$/.test(item) && this.#vila ? Math.ceil(brutosDasObras(this.#vila, this.#lotes().filter((l) => l.estado !== "pronto"), this.#resta).get(item) ?? 0) : 0;
	}
	/** Já há bastante disto, contado o que as obras ainda pedem: trezentas pedras não são bastante quando faltam mil. */
	#jaChega(item: string): string | undefined {
		const ha = this.#estoque()[item] ?? 0, gastam = this.#vaoGastar(item);
		return ha >= JA_CHEGA && ha >= gastam ? `já há ${ha} nos baús, e as obras só gastam mais ${gastam}` : undefined;
	}
	/** Quem já foi buscar isto, se não cabe mais ninguém. Numa falta grande das obras vão dois, e na de pedra meia equipe. */
	#jaBuscam(item: string, c?: Contato): string | undefined {
		const deles = this.#estado.entregas.filter((e) => e.tipo === "juntar" && e.item === item && e.golem !== c?.id);
		if (deles.length === 0) return undefined;
		const vem = deles.reduce((s, e) => s + e.quantidade!, 0), falta = this.#vaoGastar(item) - (emBrutos(this.#estoque())[item] ?? 0) - vem;
		const cabem = falta < DOIS_NO_MESMO ? 1 : item === "cobblestone" ? Math.max(MUTIRAO, Math.floor(this.#equipados().length / 2)) : MUTIRAO;
		return deles.length < cabem ? undefined : `${deles.map((e) => this.#nome(e.golem)).join(" e ")} já ${deles.length === 1 ? "foi" : "foram"} buscar ${vem}${falta > 0 ? `, e depois disso faltam ${Math.ceil(falta)}` : ""}`;
	}
	#porQueNaoEquipar(r: RetratoDaEquipe): string {
		const estoque = this.#estoque(), falta = r.tem?.semFerro ?? [], prometido = this.#estado.entregas.filter((e) => e.tipo === "equipar" && e.golem !== r.nome).reduce((s, e) => s + this.#ferroQueFalta(e), 0);
		const semSua = semCama(r, this.#onde);
		if (falta.length === 0 && !semSua) return "não falta nada a ele";
		return [...(falta.length > 0 ? [`para ${falta.join(", ")} vão ${ferroDe(falta)} ferros, e há ${estoque[LINGOTE] ?? 0} nos baús${prometido > 0 ? `, ${prometido} deles de um colega` : ""}`] : []),
			...(semSua ? [this.#dormitorio().length === 0 ? "ainda não há onde armar a cama dele" : `há ${camasNoEstoque(estoque)} camas nos baús`] : [])].join("; ");
	}

	/** A ordem que a IA deixou para quando ele ficasse livre. */
	#ordem(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const o = this.#ordens.get(c.id);
		if (!o) return undefined;
		this.#ordens.delete(c.id);
		if (o.ate < this.#agora()) {
			this.#recusar(`${r.nome} em ${o.servico}`, "ele só ficou livre agora, e a ordem já tinha vencido");
			return undefined;
		}
		const escolha = this.#fazer(c, r, o.servico, o.quantidade);
		if (typeof escolha !== "string") return { ...escolha, porque: o.motivo };
		this.#recusar(`${r.nome} em ${o.servico}`, escolha);
		return undefined;
	}
	#recusar(oque: string, porque: string): void {
		this.#registrar(`a IA pediu ${oque}, e não deu: ${porque}`);
		this.#recusas = [...this.#recusas, { quando: this.#agora(), texto: `${oque} (${porque})` }].slice(-5);
	}

	/** Faz o que a IA decidiu, conferindo tudo de novo: ela viu a equipe como estava, e já se passaram alguns segundos. */
	async #seguirRonda(): Promise<void> {
		const s = this.#resposta;
		this.#resposta = undefined;
		if (!s) return;
		if (s.vila !== this.#estado.vila || (this.#estado.fase !== "erguendo" && this.#estado.fase !== "pronta")) return this.#registrar("a vila mudou enquanto a IA pensava: deixo de lado o que ela disse");
		this.#registrar(`ronda: ${s.leitura || "sem comentário"}${s.decisoes.length === 0 ? " Nada a mudar." : ""}`);
		for (const d of s.decisoes) await this.#seguir(d, s);
		this.#salvar();
	}
	async #seguir(d: DecisaoDoChefe, s: Resposta): Promise<void> {
		const agora = this.#agora(), estado = this.#estado;
		switch (d.tipo) {
			case "mandar":
			case "parar": {
				const c = this.#contatos.find((x) => this.#nome(x.id) === d.golem), r = c && this.#respondeu(c.id);
				const oque = d.tipo === "mandar" ? `${d.golem} em ${d.servico}` : `parar ${d.golem}`;
				if (!c || !r) return this.#recusar(oque, "ele está desligado");
				const dele = estado.entregas.find((e) => e.golem === c.id);
				if (r.posto) return this.#recusar(oque, `ele ${r.posto.papel === "guarda" ? `segura o lugar de ${r.posto.com}` : `foi em casa, e ${r.posto.com} segura o lugar dele`} por um ou dois minutos`);
				if (r.pausado || (!dele && !r.livre)) return this.#recusar(oque, "ele está com um pedido de um dono");
				if (s.maos.get(c.id) !== dele?.chave) return this.#recusar(oque, `enquanto você pensava ele mudou de serviço, e agora ${dele ? `faz: ${dele.texto}` : "está livre"}`);
				if (dele && d.tipo === "mandar" && this.#oque(dele).trim() === d.servico) return;
				// O que está quase no fim, o dormitório, e quem foi pegar a própria armadura, ninguém interrompe.
				const o = dele?.lote === undefined ? undefined : estado.obras[dele.lote];
				const acabando = dele && (dele.tipo === "equipar" || dele.tipo === "dormir" || (dele.tipo === "erguer" && ((o?.total && o.certos / o.total >= QUASE_PRONTA) || dele.lote === this.#semAbrigo()?.id))) && agora - dele.mudou < PRESO;
				if (d.tipo === "mandar") {
					const depois = dele !== undefined && (d.depois === true || acabando === true || this.#rende(dele));
					const pode = this.#fazer(c, r, d.servico, d.quantidade);
					if (!depois && typeof pode === "string") return this.#recusar(oque, pode);
					this.#ordens.set(c.id, { servico: d.servico, ...(d.quantidade === undefined ? {} : { quantidade: d.quantidade }), motivo: d.motivo, ate: agora + (depois ? ORDEM_DEPOIS : ORDEM_JA) });
					if (depois) return;
				} else if (!dele || acabando) return;
				else if (this.#rende(dele)) return this.#recusar(oque, "o serviço dele está andando: ele acaba primeiro");
				if (dele) {
					if (agora - (this.#trocas.get(c.id) ?? -Infinity) < TROCAR_DE_NOVO) {
						this.#ordens.delete(c.id);
						return this.#recusar(oque, "ele acabou de ser trocado de serviço");
					}
					this.#trocas.set(c.id, agora);
					// Andava bem: a obra o espera, porque o material dela está na mochila dele. Parado, é melhor que vá outro.
					if (dele.tipo === "erguer" && agora - dele.mudou < PRESO && d.tipo === "mandar") (estado.guardadas ??= {})[c.id] = { lote: dele.lote!, ate: agora + GUARDADA };
					// O dormitório sem ninguém é a noite ao relento: na falta de outro, ele mesmo recomeça.
					else if (dele.lote === undefined || dele.lote !== this.#semAbrigo()?.id) this.#castigos.set(`${c.id} ${this.#oque(dele)}`, agora + SEM_VOLTAR);
					this.#devolver(dele, d.motivo || "a IA achou melhor trocar", false);
					await c.soltar(dele.chave).catch(() => undefined);
				}
				return this.#entregarA(c, r);
			}
			case "primeiro": {
				const lotes = d.lotes.filter((id) => this.#lotes().some((l) => l.id === id && l.estado !== "pronto"));
				if (lotes.length > 0) estado.depois = lotes;
				return;
			}
			case "estocar": {
				const pedidos = estado.pedidos ?? [];
				if (pedidos.some((p) => p.item === d.item && !p.dela)) return;
				const chega = this.#jaChega(d.item);
				if (chega) return this.#recusar(`estocar ${d.item}`, chega);
				estado.pedidos = [...pedidos.filter((p) => !p.dela), ...[...pedidos.filter((p) => p.dela && p.item !== d.item), { item: d.item, quantidade: d.quantidade, dela: true as const }].slice(-PEDIDOS_DELA)];
				return this.#registrar(`a IA pediu ${d.quantidade} ${d.item} para os baús: ${d.motivo}`);
			}
			case "acrescentar": {
				const pedido: PedidoDeObra = d.pedido.campo === "cercado" ? { ...CERCADO, ...d.pedido } : d.pedido.campo ? { campo: d.pedido.campo } : { estilo: "rustico", modelo: "armazem" };
				const oque = `acrescentar ${pedido.campo ?? "armazém"}`;
				if (!d.pedido.campo && d.pedido.modelo !== "armazem") return this.#recusar("acrescentar uma casa", "quantas casas são é o dono que diz");
				const iguais = this.#lotes().filter((l) => (pedido.campo ? jaTem(l, pedido) : eArmazem(l)));
				if (iguais.some((l) => l.estado !== "pronto") || iguais.length >= IGUAIS) return this.#recusar(oque, "já há o bastante no plano");
				if (agora - this.#obraDela < OBRA_DELA || estado.crescer) return this.#recusar(oque, "o plano mudou há pouco");
				try {
					const nova = acrescentar(this.#vila!, this.#relevo!, pedido);
					this.#obraDela = agora;
					return this.#falar(this.#mudou(`pus no plano: ${nova.nome}. ${d.motivo}`));
				} catch (e) {
					if (!(e instanceof VilaInviavel)) throw e;
					return this.#recusar(oque, e.message);
				}
			}
			case "clarear": {
				const recente = estado.feitos?.some((f) => f.oque.startsWith("iluminar ") && agora - (f.acabou ?? agora) < OBRA_DELA);
				if (estado.luz?.faltam.length || recente || !this.#lotes().some((l) => l.tipo === "casa" && l.estado === "pronto")) return this.#recusar("clarear a vila", "a luz já está sendo vista, ou acabou de ser");
				estado.escura = true;
				delete estado.luz;
				return this.#registrar(`a IA mandou olhar a luz de novo: ${d.motivo}`);
			}
			case "evitar":
				if (estado.pedidos?.some((p) => !p.dela && `juntar ${p.item}` === d.servico)) return this.#recusar(`evitar ${d.servico}`, "foi um dono que pediu");
				(estado.evitar ??= {})[d.servico] = { ate: agora + EVITAR_DELA, porque: d.motivo };
				for (const e of estado.entregas.filter((x) => this.#oque(x) === d.servico && agora - x.mudou > PRESO)) {
					this.#devolver(e, d.motivo || "a IA viu que aqui não há como", false);
					await this.#contatos.find((c) => c.id === e.golem)?.soltar(e.chave).catch(() => undefined);
				}
				return this.#registrar(`a IA deixou de lado por meia hora: ${d.servico} (${d.motivo})`);
			case "avisar":
				if (agora - this.#avisoDela < AVISO_DELA) return this.#registrar(`(não disse, para não encher: ${d.texto})`);
				this.#avisoDela = agora;
				return this.#falar(d.texto);
			case "anotar": estado.notas = [...(estado.notas ?? []).filter((n) => n !== d.texto), d.texto].slice(-MAX_NOTAS);
		}
	}

	/** Baús sem comida e dois ou mais com fome: buscar passa na frente de tudo, para um só, e de preferência para quem já leva carne. */
	async #matarAFome(): Promise<void> {
		const { entregas, fase } = this.#estado, comida = (r: RetratoDaEquipe) => Object.entries(r.leva ?? {}).reduce((s, [i, n]) => s + (DE_COMER.test(i) ? n : 0), 0);
		if ((fase !== "erguendo" && fase !== "pronta") || comidaNoEstoque(this.#estoque()) > 0 || entregas.some((e) => e.item === COMIDA) || this.#equipados().filter((r) => (r.corpo?.fome ?? 20) <= FOME).length < 2) return;
		const baus = this.#baus();
		if (baus.length === 0) return;
		const pode = this.#contatos.flatMap((c) => {
			const r = this.#respondeu(c.id), e = entregas.find((x) => x.golem === c.id);
			if (!r || r.pausado || r.posto || r.fechado || !(r.livre || e) || !this.#prepara(r) || !r.sabe.includes("juntar") || this.#exposto(r) || this.#noEscuro(c, COMIDA) || this.#castigado(c.id, `juntar ${COMIDA}`)) return [];
			if (e && (e.tipo === "equipar" || e.tipo === "dormir" || e.item === CAMA || e.lote === this.#semAbrigo()?.id && e.lote !== undefined || this.#estado.pedidos?.some((p) => p.item === e.item && !p.dela))) return [];
			return [{ c, r, e }];
		});
		const [quem] = pode.sort((a, b) => Number(Boolean(a.e)) - Number(Boolean(b.e)) || comida(b.r) - comida(a.r) || Number(a.e?.tipo === "erguer") - Number(b.e?.tipo === "erguer") || (b.r.corpo?.fome ?? 0) - (a.r.corpo?.fome ?? 0));
		if (!quem) return;
		const { c, r, e } = quem;
		if (e) {
			if (e.tipo === "erguer") (this.#estado.guardadas ??= {})[c.id] = { lote: e.lote!, ate: this.#agora() + GUARDADA };
			this.#devolver(e, "a equipe está com fome, e não há comida nos baús", false);
			await c.soltar(e.chave).catch(() => undefined);
		}
		// O que está maduro em casa é a comida mais perto que há.
		await this.#entregarA(c, r, this.#campoPara(c, r, HORTA) ?? this.#juntar({ item: COMIDA, quantidade: COMIDA_DO_PASSEIO }, baus));
	}
	/** Quantos campos médios de trigo há no plano, e quantos esta equipe come. */
	#campos(quais: (l: Lote) => boolean = () => true): number { return this.#lotes().reduce((n, l) => n + (l.tipo === "plantacao" && quais(l) ? ((l.projeto!.tamanho.x - 2) * (l.projeto!.tamanho.z - 2)) / CAMPO_MEDIO : 0), 0); }
	#comeCampos(): number { return Math.ceil(this.#equipados().length * CAMPO_POR_GOLEM); }
	/** Vila de pé, fora os campos que ainda sobem. */
	#soFaltaCampo(): boolean { return this.#lotes().every((l) => l.estado === "pronto" || l.tipo === "plantacao" || !deFrente(l)); }
	/** Trigo para todos, e já dando: a comida sai de casa, e caçar é só para quem ficaria sem nada. Até lá alguém ainda caça. */
	#viveDoCampo(): boolean {
		const da = (l: Lote) => l.estado === "pronto" && this.#agora() - (this.#estado.plantado?.[l.id] ?? 0) > PRIMEIRO_TRIGO;
		return this.#campos(da) >= this.#comeCampos() && this.#soFaltaCampo();
	}
	/** Vila pronta e baús sem um dia de comida: um campo só dá metade do que quatro comem, por mais que o colham. Ergue outro em vez de caçar para sempre. */
	#maisCampo(): void {
		const { fase, crescer } = this.#estado, agora = this.#agora(), campos = this.#lotes().filter((l) => l.tipo === "plantacao");
		if (fase !== "pronta" || crescer || !this.#vila || !this.#relevo || !this.#poucaComida() || agora - this.#obraDela < OBRA_DELA) return;
		// Sem campo nenhum foi o dono que quis a vila assim.
		const falta = this.#comeCampos() - this.#campos();
		if (falta <= 0 || campos.length === 0 || campos.some((l) => l.estado !== "pronto")) return;
		this.#obraDela = agora;
		const porque = "a plantação que há não dá comida para todos";
		for (const tamanho of falta > 1 ? ["grande", "media"] as const : ["media"] as const) {
			try {
				const nova = acrescentar(this.#vila, this.#relevo, { campo: "plantacao", tamanho });
				return this.#falar(this.#mudou(`pus no plano mais uma ${nova.nome}: ${porque}.`));
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
			}
		}
		if (this.#crescer([{ pedido: { campo: "plantacao", tamanho: "media" }, vezes: 1 }])) this.#registrar(`${porque}, e não cabe outra na rua: mando olhar o terreno na ponta dela.`);
	}
	#poucaComida(): boolean { return comidaNoEstoque(this.#estoque()) < COMIDA_POUCA * this.#equipados().length; }
	/** Com fome e longe dos baús, vai lá comer antes de receber serviço: mandado direto à mata, ele chegava fraco e apanhava. */
	#comerAntes(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const { corpo, onde } = r;
		if (!corpo || !onde || !this.#vila || !this.#relevo || !r.sabe.includes("arrumar") || !(corpo.fome <= VAI_COMER || (corpo.vida <= FERIDO && corpo.fome < NAO_SE_CURA))) return undefined;
		if (comidaNoEstoque(this.#estoque()) === 0 || Object.keys(r.leva ?? {}).some((i) => COMIDA_PRONTA.test(i)) || this.#exposto(r)) return undefined;
		const baus = this.#baus(), foi = this.#estado.feitos?.findLast((f) => f.golem === c.id && f.oque === "arrumar ");
		if (baus.length === 0 || baus.some((b) => Math.hypot(b.x - onde.x, b.z - onde.z) <= COME_SOZINHO) || this.#agora() - (foi?.quando ?? -Infinity) < COMER_DE_NOVO) return undefined;
		return { porque: `está com ${corpo.fome} de fome e ${corpo.vida} de vida, e há comida lá`, tarefa: { tipo: "arrumar", texto: "passar nos baús para comer", baus, soEsvaziar: true, vila: this.#cercas() } };
	}
	/** Um campo passou da hora e ninguém está livre: quem faz o que menos aperta larga por um minuto, colhe, e a obra dele o espera. */
	async #colherMaduro(): Promise<void> {
		const { entregas, fase } = this.#estado, agora = this.#agora();
		if ((fase !== "erguendo" && fase !== "pronta") || this.#semAbrigo() || this.#mutirao || this.#eNoite() === true || this.#faltaParaNoite() < ANTES_DA_NOITE) return;
		if (this.#contatos.some((c) => this.#respondeu(c.id)?.livre && !entregas.some((e) => e.golem === c.id))) return;
		const semPeitoral = this.#equipados().some((r) => r.tem?.semFerro.includes("iron_chestplate"));
		const [campo] = this.#lotes().filter((l) => (l.tipo === "plantacao" || l.tipo === "cercado") && l.estado === "pronto" && !entregas.some((e) => e.lote === l.id) && !this.#semIsca(l) && this.#semCuidado(l) > this.#prazoDoCampo(l) * PASSOU_DA_HORA)
			.sort((a, b) => Number(b.tipo === "plantacao") - Number(a.tipo === "plantacao") || this.#semCuidado(b) - this.#semCuidado(a));
		if (!campo) return;
		const { x, z, largura, fundo } = campo.area;
		const [quem] = this.#contatos.flatMap((c) => {
			const r = this.#respondeu(c.id), e = entregas.find((y) => y.golem === c.id);
			if (!r?.onde || !e || r.pausado || r.posto || r.fechado || !r.sabe.includes("cuidar") || !this.#prepara(r) || this.#exposto(r, campo) || this.#castigado(c.id, `cuidar ${campo.id}`) || agora - (this.#ferido.get(c.id) ?? -Infinity) < EM_BRIGA) return [];
			const custo = LARGA_PELA_COLHEITA.indexOf(e.tipo), o = e.lote === undefined ? undefined : this.#estado.obras[e.lote];
			// Lã, comida, o que um dono ou a IA pediu e a obra quase pronta não esperam; por qualquer obra, só com os baús vazios; pelo ferro do peitoral, só sem nenhuma.
			// A luz só espera pelo pão: cercado não enche barriga, e a vila escura enche de monstro.
			if (custo < 0 || (e.tipo === "iluminar" && campo.tipo !== "plantacao") || e.porque !== undefined || e.item === CAMA || e.item === COMIDA || (e.item === LINGOTE && semPeitoral && comidaNoEstoque(this.#estoque()) > 0) || this.#estado.pedidos?.some((p) => p.item === e.item && !p.dela)) return [];
			if (e.tipo === "erguer" && (comidaNoEstoque(this.#estoque()) > 0 || (o?.total && o.certos / o.total >= QUASE_PRONTA))) return [];
			const longe = Math.hypot(x + largura / 2 - r.onde.x, z + fundo / 2 - r.onde.z);
			return longe > VAI_COLHER ? [] : [{ c, r, e, custo, longe }];
		}).sort((a, b) => a.custo - b.custo || a.longe - b.longe);
		if (!quem) return;
		if (quem.e.tipo === "erguer") (this.#estado.guardadas ??= {})[quem.c.id] = { lote: quem.e.lote!, ate: agora + GUARDADA };
		this.#devolver(quem.e, `${campo.nome} passou da hora de colher`, false);
		await quem.c.soltar(quem.e.chave).catch(() => undefined);
		await this.#entregarA(quem.c, quem.r, this.#cuidar(campo));
	}

	/**
	 * A noite em claro custa a cada um dez minutos fechado no chão; com todos na cama, passa em segundos. Quem está mais perto pega nos
	 * baús as camas que faltam e arma todas no dormitório; com ele lá dentro, os outros vão até ele de /tp, de qualquer buraco, sem andar no escuro.
	 */
	async #mutiraoDaCama(): Promise<void> {
		const agora = this.#agora(), { entregas, fase } = this.#estado, noite = this.#eNoite() === true, falta = this.#faltaParaNoite();
		if (this.#mutirao) return this.#seguirMutirao(this.#mutirao, noite);
		if (!noite && falta > MUTIRAO_ANTES) {
			this.#tentativas = 0;
			this.#naoChegou.clear();
			this.#semMutirao = "";
			return;
		}
		const clareia = Math.min(...this.#contatos.flatMap((c) => this.#respondeu(c.id)?.hora?.clareia ?? []));
		if (agora < this.#sonoDepoisDe || (fase !== "erguendo" && fase !== "pronta") || (noite && clareia < RESTO_DA_NOITE) || entregas.some((e) => e.tipo === "dormir")) return;
		const plano = this.#planejarMutirao(noite, clareia);
		if (typeof plano === "string") {
			// Só a distância mudou: é a mesma notícia.
			const mesma = plano.replace(/\d+/g, "");
			if (plano && mesma !== this.#semMutirao) this.#registrar(`a noite não vai passar na cama: ${plano}`);
			this.#semMutirao = mesma;
			return;
		}
		const { guia, camas, armar, junto } = plano;
		this.#tentativas++;
		this.#mutirao = { guia: guia.id, camas, armar, desde: agora, dentro: false };
		await this.#mandarDormir(guia, { cama: camas.get(guia.id)!, armar, ...(junto ? { junto } : {}) }, armar.length > 0 ? `leva ${armar.length === 1 ? "a cama que falta" : `as ${armar.length} camas que faltam`} ao dormitório; os outros vão até ele` : "vai na frente; os outros vão até ele");
	}
	/** Um texto: por que não dá. Vazio: ainda não é preciso. */
	#planejarMutirao(noite: boolean, clareia: number): { guia: Contato; camas: Map<string, Pos>; armar: Pos[]; junto?: string } | string {
		const vila = this.#vila, lugares = this.#dormitorio();
		if (!vila || this.#semAbrigo() || lugares.length === 0) return "o dormitório ainda não está de pé";
		const equipe = this.#contatos.filter((c) => this.#vistos.has(c.id) && !this.#caidos.has(c.id)).map((c) => ({ c, r: this.#respondeu(c.id)! }));
		// Quem não respondeu nesta volta responde na outra.
		if (equipe.length === 0 || equipe.some(({ r }) => !r)) return "";
		for (const { c, r } of equipe) {
			// O de um minuto acaba logo; o da noite inteira não vale a cama de todos.
			if (r.posto && !r.posto.noite) return "";
			if (r.pausado || !(r.livre || r.posto || this.#estado.entregas.some((e) => e.golem === c.id))) return `${r.nome} está com um dono`;
			if (!r.sabe.includes("mutirao") || !r.onde || r.onde.dimensao !== vila.dimensao) return `${r.nome} não pode vir`;
		}
		// Quem está indo pegar a sua ainda a deixa contada no baú: o guia foi atrás de duas que já tinham saído.
		if (this.#estado.entregas.some((e) => e.tipo === "equipar" && e.cama && this.#agora() - e.quando < PEGA_A_CAMA)) this.#pegavaCama = this.#agora();
		if (this.#agora() - this.#pegavaCama < BAU_ATRASA) return "";
		const camas = new Map<string, Pos>();
		for (const { c, r } of equipe) if (r.tem?.cama && !semCama(r, this.#onde)) camas.set(c.id, r.tem.cama);
		const sem = equipe.filter(({ c }) => !camas.has(c.id));
		// Antes de escurecer, com as camas armadas, "deitar cedo" chama a todos; e quem tem armadura ainda trabalha no escuro.
		if (!noite && (sem.length === 0 || equipe.filter(({ r }) => semArmadura(r)).length * 3 < equipe.length)) return "";
		const livres = lugares.filter((p) => ![...camas.values()].some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 1.5));
		if (livres.length < sem.length) return "não há lugar para todas as camas no dormitório";
		for (const [i, { c }] of sem.entries()) camas.set(c.id, livres[i]!);
		const naMao = (r: RetratoDaEquipe) => Object.entries(r.leva ?? {}).reduce((s, [i, n]) => s + (i.endsWith("_bed") ? n : 0), 0);
		const semNada = sem.filter(({ r }) => naMao(r) === 0), noBau = camasNoEstoque(this.#estoque()), baus = this.#baus(), [la] = lugares;
		// Do fundo da mina, 40 blocos abaixo do dormitório, ele parecia ao lado: subir custa mais do que andar.
		const ate = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.z - b.z) + 2 * Math.max(0, Math.abs(a.y - b.y) - 4);
		const [melhor] = equipe.flatMap(({ c, r }) => {
			const onde = r.onde!, precisa = sem.some((x) => x.c === c), doBau = Math.max(0, semNada.length - Math.max(0, naMao(r) - Number(precisa)));
			if (doBau > noBau || (doBau > 0 && baus.length === 0)) return [];
			const bau = doBau > 0 ? [...baus].sort((a, b) => ate(a, onde) - ate(b, onde))[0]! : undefined, resto = ate(bau ?? onde, la!);
			// Ninguém ao lado do dormitório: serve quem está bem mais perto dele, e o resto vai a pé.
			const [perto] = resto > MUTIRAO_A_PE ? equipe.filter((o) => o.c !== c).map((o) => ({ ...o, falta: ate(o.r.onde!, la!) })).sort((a, b) => a.falta - b.falta) : [];
			const colega = perto && perto.falta <= Math.min(MUTIRAO_A_PE, resto / 2) ? perto : undefined;
			return [{ c, r, precisa, colega, anda: (bau ? ate(bau, onde) : 0) + (colega ? Math.max(PERTO_DO_DORMITORIO, colega.falta) : resto) }];
		}).sort((a, b) => Number(this.#naoChegou.has(a.c.id)) - Number(this.#naoChegou.has(b.c.id)) || Number(this.#noFimDaObra(this.#estado.entregas.find((e) => e.golem === a.c.id))) - Number(this.#noFimDaObra(this.#estado.entregas.find((e) => e.golem === b.c.id))) || a.anda - b.anda);
		if (!melhor) return `faltam camas: ${semNada.length} sem nenhuma, e ${noBau} nos baús`;
		if (melhor.anda > (noite && clareia < NOITE_NO_COMECO ? MUTIRAO_LONGE : MUTIRAO_LONGE * 1.5)) return `o mais perto, ${melhor.r.nome}, teria de andar ${Math.round(melhor.anda)} blocos no escuro`;
		// A dele por último: armada antes, ela diria que já acabou.
		const armar = semNada.filter((x) => x.c !== melhor.c).map((x) => camas.get(x.c.id)!);
		if (melhor.precisa) armar.push(camas.get(melhor.c.id)!);
		return { guia: melhor.c, camas, armar, ...(melhor.colega ? { junto: melhor.colega.r.nome } : {}) };
	}
	async #seguirMutirao(m: Mutirao, noite: boolean): Promise<void> {
		const agora = this.#agora(), { entregas } = this.#estado, sua = entregas.find((e) => e.golem === m.guia && e.tipo === "dormir");
		if (!m.dentro) {
			if (!sua) return this.#desfazerMutirao(`${this.#nome(m.guia)} parou no caminho`);
			// O primeiro passo dele só termina com as camas armadas e ele ao lado da sua.
			if ((this.#respondeu(m.guia)?.entregas.find((d) => d.chave === sua.chave)?.passos ?? 0) === 0) {
				// Já ao lado do dormitório, com as camas indo para o lugar, ele ganha mais um pouco: recomeçar custaria o caminho todo outra vez.
				const onde = this.#respondeu(m.guia)?.onde, cama = m.camas.get(m.guia);
				const chegou = onde !== undefined && cama !== undefined && Math.hypot(cama.x - onde.x, cama.z - onde.z) < GUIA_CHEGOU;
				if (agora - m.desde > MUTIRAO_GUIA + (chegou ? MUTIRAO_ARMAR : 0)) await this.#desfazerMutirao(`${this.#nome(m.guia)} não chegou ao dormitório`);
				return;
			}
			m.dentro = true;
			m.desde = agora;
		}
		if (!noite) {
			// Todos já acordaram, ou ainda não escureceu e eles esperam ao lado da cama.
			if (this.#faltaParaNoite() > MUTIRAO_ANTES) { this.#mutirao = undefined; return; }
			m.desde = agora;
			// Com as camas armadas e dia pela frente, o guia põe os baús em ordem em vez de esperar parado.
			const guia = this.#contatos.find((c) => c.id === m.guia)!, r = this.#respondeu(guia.id), baus = this.#baus();
			if (sua && r && !m.folga && this.#faltaParaNoite() > MUTIRAO_FOLGA && baus.length > 0 && r.sabe.includes("arrumar")) {
				m.folga = true;
				this.#devolver(sua, "as camas estão armadas, e ainda não dá para deitar", false);
				await guia.soltar(sua.chave).catch(() => undefined);
				await this.#entregarA(guia, r, this.#arrumar(baus));
				return;
			}
		} else if (agora - m.desde > MUTIRAO_TODOS) return this.#desfazerMutirao("em dois minutos não estavam todos na cama");
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id), cama = m.camas.get(c.id);
			// De /tp eles chegam em segundos: chamados antes, ficariam parados ao lado da cama. O guia volta a pé, e antes deles.
			if (!noite && this.#faltaParaNoite() > (c.id === m.guia ? MUTIRAO_GUIA_VOLTA : MUTIRAO_CHAMA)) continue;
			if (!r || !cama || r.pausado || entregas.some((e) => e.golem === c.id && e.tipo === "dormir")) continue;
			if (this.#deixaAcabar(entregas.find((e) => e.golem === c.id))) continue;
			const armada = r.tem?.cama && Math.hypot(r.tem.cama.x - cama.x, r.tem.cama.z - cama.z) < 1.5;
			// Mesmo que ela já não esteja na mão: guardou no baú, deitou na do colega, e o colega ficou sem.
			// Quem se mudou dorme na casa dele: ao lado do guia ele ficava longe da própria cama, e a noite não passava para ninguém.
			const doGuia = m.camas.get(m.guia), emCasa = c.id !== m.guia && armada && doGuia !== undefined && Math.hypot(doGuia.x - cama.x, doGuia.z - cama.z) > PERTO_DO_DORMITORIO * 2;
			await this.#mandarDormir(c, { cama, armar: !armada && !m.armar.includes(cama) ? [cama] : [], ...(c.id === m.guia || emCasa ? {} : { junto: this.#nome(m.guia) }) }, emCasa ? "todos já vão deitar: a dele é em casa" : `${this.#nome(m.guia)} já está no dormitório: vai até ele`);
		}
	}
	/** Faltam só uns blocos: uma volta a menos amanhã. */
	#noFimDaObra(e: Entrega | undefined): boolean {
		const o = e?.tipo === "erguer" ? this.#estado.obras[e.lote!] : undefined;
		return o !== undefined && o.total > 0 && o.total - o.certos <= Math.max(3, o.total * 0.03) && this.#agora() - e!.mudou < ANDANDO;
	}
	/** Quem está no fim acaba antes de deitar, se for coisa de um minuto: a obra ficava a 99% a noite toda, por uma cama que ele já tinha ido buscar. */
	#deixaAcabar(e: Entrega | undefined): boolean {
		if (!this.#noFimDaObra(e)) return false;
		const desde = this.#acabam.get(e!.chave) ?? this.#agora();
		this.#acabam.set(e!.chave, desde);
		return this.#agora() - desde < PARA_ACABAR;
	}
	/** Desde quando se espera por cada um destes. Cada noite dá uma chave nova à entrega. */
	readonly #acabam = new Map<string, number>();
	async #mandarDormir(c: Contato, lugar: { cama: Pos; armar: Pos[]; junto?: string }, porque: string): Promise<void> {
		const r = this.#respondeu(c.id)!, e = this.#estado.entregas.find((x) => x.golem === c.id);
		if (e) {
			if (e.tipo === "erguer") (this.#estado.guardadas ??= {})[c.id] = { lote: e.lote!, ate: this.#agora() + NOITE_TODA };
			this.#devolver(e, "é noite: todos vão dormir", false);
			await c.soltar(e.chave).catch(() => undefined);
		}
		await this.#entregarA(c, r, { porque, tarefa: { tipo: "dormir", texto: "dormir até amanhecer", lugar, vila: this.#cercas() } });
	}
	/** Quem ficou de fora volta a se fechar. Duas tentativas por noite chegam. */
	async #desfazerMutirao(porque: string): Promise<void> {
		if (this.#mutirao && !this.#mutirao.dentro) this.#naoChegou.add(this.#mutirao.guia);
		this.#mutirao = undefined;
		this.#sonoDepoisDe = this.#agora() + (this.#tentativas < TENTATIVAS_POR_NOITE ? MUTIRAO_DE_NOVO : NOITE_TODA);
		this.#registrar(`o mutirão da cama não deu certo: ${porque}`);
		for (const e of this.#estado.entregas.filter((x) => x.tipo === "dormir")) {
			this.#devolver(e, porque, false);
			await this.#contatos.find((x) => x.id === e.golem)?.soltar(e.chave).catch(() => undefined);
		}
	}

	/** Com cama para todos e todos por perto, a noite passa em segundos em vez de dez minutos de monstro. */
	async #dormirJuntos(): Promise<void> {
		const agora = this.#agora(), { entregas, fase } = this.#estado;
		const noite = this.#eNoite() === true, falta = this.#faltaParaNoite();
		if (agora < this.#sonoDepoisDe || (fase !== "erguendo" && fase !== "pronta") || !(noite || falta < HORA_DE_DEITAR) || entregas.some((e) => e.tipo === "dormir")) return;
		// Vir de longe custa a todos uns dois minutos: só vale por quem, sem armadura, perderia a noite inteira fechado no chão.
		if (!noite && this.#equipados().filter(semArmadura).length * 3 < this.#equipados().length) return;
		// A casa de cada um também é abrigo.
		const abrigos = this.#lotes().filter((l) => (l.dormitorio || l.tipo === "casa") && l.estado === "pronto").map((l) => l.area);
		const dentro = ({ x, z }: Pos) => abrigos.some((a) => x >= a.x && x < a.x + a.largura && z >= a.z && z < a.z + a.fundo);
		const equipe = this.#contatos.filter((c) => this.#vistos.has(c.id) && !this.#caidos.has(c.id)).map((c) => ({ c, r: this.#respondeu(c.id), e: entregas.find((x) => x.golem === c.id) }));
		const pode = ({ c, r, e }: (typeof equipe)[number]) => {
			const cama = r?.tem?.cama;
			return r !== undefined && !r.pausado && !r.posto && !r.fechado && agora - (this.#ferido.get(c.id) ?? -Infinity) > EM_BRIGA && (noite || (cama !== undefined && dentro(cama))) && this.#prepara(r) && r.sabe.includes("dormir") && (r.livre || e !== undefined) && cama !== undefined && r.onde !== undefined && this.#longeDaVila(r) !== Infinity
				&& this.#onde.junto(cama) && Math.hypot(cama.x - r.onde.x, cama.z - r.onde.z) <= (noite ? PERTO_DA_CAMA : LONGE_DA_CAMA) && cama.y - r.onde.y < (noite ? FUNDO : FUNDO * 2);
		};
		if (equipe.length === 0 || !equipe.every(pode) || equipe.some(({ e }) => this.#deixaAcabar(e))) return;
		this.#deitamDesde = agora;
		for (const { c, r, e } of equipe) {
			if (e) {
				if (e.tipo === "erguer") (this.#estado.guardadas ??= {})[c.id] = { lote: e.lote!, ate: agora + GUARDADA };
				this.#devolver(e, "é noite: todos vão dormir", false);
				await c.soltar(e.chave).catch(() => undefined);
			}
			await this.#entregarA(c, r!, { tarefa: { tipo: "dormir", texto: "dormir até amanhecer" } });
		}
	}

	// --- luz e campos -----------------------------------------------------------------

	/** A vila em pedaços que dá para enxergar de uma vez, com uma faixa em volta. */
	#pedacosDeLuz(): Caixa2[] {
		const a = areaDaVila(this.#vila!, 16);
		const cortar = (de: number, quanto: number) => {
			const n = Math.ceil(quanto / PEDACO_DE_LUZ), lado = Math.ceil(quanto / n);
			return Array.from({ length: n }, (_, i): [number, number] => [de + i * lado, Math.min(lado, quanto - i * lado)]);
		};
		// Vila com travessa é larga também.
		return cortar(a.z, a.fundo).flatMap(([z, fundo]) => cortar(a.x, a.largura).map(([x, largura]) => ({ x, z, largura, fundo })));
	}

	#pedacoDe(l: Lote): number {
		const x = l.area.x + l.area.largura / 2, z = l.area.z + l.area.fundo / 2;
		return this.#pedacosDeLuz().findIndex((a) => x >= a.x && x < a.x + a.largura && z >= a.z && z < a.z + a.fundo);
	}
	/** Os que têm obra pronta ou subindo, primeiro os de mais obras prontas: a ponta vazia da rua não vale a caminhada. Com a vila pronta, todos. */
	#pedacosComObra(): number[] {
		const [prontos, total] = this.#contagem(), conta = new Map<number, number>(prontos === total ? this.#pedacosDeLuz().map((_, i) => [i, 0]) : []);
		for (const l of this.#lotes()) if (deFrente(l) && (l.estado === "pronto" || l.estado === "fazendo")) {
			const p = this.#pedacoDe(l);
			if (p >= 0) conta.set(p, (conta.get(p) ?? 0) + Number(l.estado === "pronto"));
		}
		return [...conta].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([p]) => p);
	}

	/**
	 * O pedaço da vila a clarear agora. Não espera a última casa: até lá, os monstros já mataram a equipe várias vezes.
	 * `sobrou`: ele não tem mais nada a fazer. Só assim entra um segundo na luz, em outro pedaço.
	 */
	#luzPara(c: Contato, r: RetratoDaEquipe, sobrou = false): { parte: number; tarefa: SemChave } | undefined {
		const s = this.#estado;
		if (!s.escura && (s.luzDeNovo === undefined ? s.luz?.faltam.length : this.#agora() >= s.luzDeNovo)) {
			s.escura = true;
			delete s.luzDeNovo;
		}
		if (!s.escura || !r.sabe.includes("iluminar") || this.#exposto(r)) return undefined;
		// Só com o dormitório de pé ainda não há vila para clarear, e a porta dele já tem tochas.
		const casas = this.#lotes().filter((l) => l.tipo === "casa" && !l.dormitorio && l.estado === "pronto").length;
		const [prontos, total] = this.#contagem();
		// Dois Golems só: antes da luz, a sala de baús.
		if (this.#equipados().length < 3 && this.#semArmazem()) return undefined;
		if (!s.luz || (s.luz.faltam.length === 0 && (prontos - s.luz.prontos >= SOMBRA_NOVA || (prontos === total && s.luz.prontos < total)))) {
			if (casas === 0) return undefined;
			s.luz = { faltam: [], vistos: [], prontos };
		}
		const { luz } = s, comObra = this.#pedacosComObra();
		// Estado guardado antes disto: o que não falta já foi clareado.
		if (!luz.vistos) {
			luz.vistos = this.#pedacosDeLuz().map((_, i) => i).filter((p) => !luz.faltam.includes(p));
			luz.faltam = [];
		}
		// Obra nova num pedaço que tinha ficado de fora entra na hora, sem esperar as outras.
		const novos = comObra.filter((p) => !luz.vistos!.includes(p));
		luz.vistos.push(...novos);
		luz.faltam.push(...novos);
		const emCurso = s.entregas.filter((e) => e.tipo === "iluminar");
		if (emCurso.length > 0 && !sobrou) return undefined;
		const parte = s.luz.faltam.find((p) => !emCurso.some((e) => e.parte === p) && !this.#castigado(c.id, `iluminar ${p}`));
		const area = parte === undefined ? undefined : this.#pedacosDeLuz()[parte];
		if (parte === undefined || !area) return undefined;
		const vila = this.#vila!, partes = this.#pedacosDeLuz().length;
		return { parte, tarefa: {
			tipo: "iluminar", texto: partes > 1 ? `iluminar a vila, parte ${parte + 1} de ${partes}` : "iluminar a vila",
			luz: { chave: `${s.vila}/luz${parte}`, nome: "luz da vila", dimensao: vila.dimensao, area, y: vila.centro.y, poste: vila.madeira, ...this.#canteiros() }, vila: this.#cercas(),
		} };
	}

	#rondaDeLuz(): RondaDeLuz {
		const s = this.#estado;
		return s.rondaDeLuz?.vila === s.vila ? s.rondaDeLuz : (s.rondaDeLuz = { vila: s.vila, partes: {} });
	}
	/** Um pedaço já claro, para conferir: tocha cai, creeper abre cova. Sem ponto escuro, custa só a medida. Um por vez, de dia. */
	#rondaPara(c: Contato, r: RetratoDaEquipe): { parte: number; tarefa: SemChave } | undefined {
		const s = this.#estado, vila = this.#vila!;
		if (!s.luz || !r.sabe.includes("iluminar") || this.#eNoite() === true || (r.hora?.falta ?? Infinity) < TEMPO_DE_RONDA || this.#exposto(r) || s.entregas.some((e) => e.tipo === "iluminar")) return undefined;
		// Como na luz: dois Golems só, primeiro a sala de baús.
		if (this.#equipados().length < 3 && this.#semArmazem()) return undefined;
		const { faltam, vistos } = s.luz, partes = this.#pedacosDeLuz();
		const parte = pedacoDaVez(this.#rondaDeLuz(), partes.map((_, i) => i).filter((p) => !faltam.includes(p) && (vistos?.includes(p) ?? true)), this.#agora());
		if (parte === undefined || this.#castigado(c.id, `iluminar ${PEDACO_DA_RONDA + parte}`)) return undefined;
		return { parte: PEDACO_DA_RONDA + parte, tarefa: {
			tipo: "iluminar", texto: `conferir a luz da vila${partes.length > 1 ? `, parte ${parte + 1} de ${partes.length}` : ""}`,
			luz: { chave: `${s.vila}/ronda${parte}`, nome: "ronda de luz", dimensao: vila.dimensao, area: partes[parte]!, y: vila.centro.y, poste: vila.madeira, ...this.#canteiros() }, vila: this.#cercas(),
		} };
	}

	/** Onde ainda vai subir obra: ali a luz e a casa desfaziam uma à outra. Pronta ela, o pedaço é visto de novo. */
	#canteiros(): { canteiros?: Caixa2[] } {
		const areas = this.#lotes().filter((l) => l.projeto && l.estado !== "pronto" && !l.soLimpar).map(({ area: a }) => ({ x: a.x - NO_CANTEIRO, z: a.z - NO_CANTEIRO, largura: a.largura + 2 * NO_CANTEIRO, fundo: a.fundo + 2 * NO_CANTEIRO }));
		return areas.length > 0 ? { canteiros: areas } : {};
	}
	/** Uma dúzia de tochas em volta do dormitório, assim que ele está de pé. */
	#luzDoAbrigo(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const s = this.#estado, vila = this.#vila!, l = this.#lotes().find((x) => x.dormitorio && x.estado === "pronto");
		if (!l || s.luz || s.abrigoClaro === s.vila || !r.sabe.includes("iluminar") || this.#exposto(r, undefined, ANTES_DA_NOITE)) return undefined;
		if (s.entregas.some((e) => e.tipo === "iluminar") || this.#castigado(c.id, `iluminar ${PARTE_DO_ABRIGO}`)) return undefined;
		// Sem carvão ele cavaria até o minério mais perto: por UM, foram quatro minutos do primeiro dia. O vegetal sai da madeira em menos de um.
		const falta = { item: "charcoal", quantidade: CARVAO_DO_ABRIGO }, baus = this.#baus(), { leva = {} } = r, estoque = this.#estoque();
		const tochas = [estoque, leva].reduce((t, de) => t + (de.torch ?? 0) + 4 * ((de.coal ?? 0) + (de.charcoal ?? 0)), 0);
		if (tochas < 4 * (CARVAO_DO_ABRIGO - 1) && baus.length > 0 && r.sabe.includes("juntar") && !this.#castigado(c.id, "juntar charcoal"))
			return s.entregas.some((e) => e.item === falta.item) ? undefined : this.#juntar(falta, baus);
		const n = VOLTA_DO_ABRIGO, { x, z, largura, fundo } = l.area;
		return { parte: PARTE_DO_ABRIGO, tarefa: {
			tipo: "iluminar", texto: "iluminar em volta do dormitório",
			luz: { chave: `${s.vila}/luz-abrigo`, nome: "luz do dormitório", dimensao: vila.dimensao, area: { x: x - n, z: z - n, largura: largura + 2 * n, fundo: fundo + 2 * n }, y: vila.centro.y, poste: vila.madeira }, vila: this.#cercas(),
		} };
	}

	/** O campo pronto que já está há tempo sem ninguém: trigo maduro que ninguém colhe não vira pão. */
	#campoPara(c: Contato, r: RetratoDaEquipe, quais = DE_CUIDAR): Escolha | undefined {
		if (!r.sabe.includes("cuidar")) return undefined;
		// Com trigo e bosque esperando, primeiro o que se come.
		const l = this.#lotes().filter((x) => quais.has(x.tipo) && x.estado === "pronto" && this.#semCuidado(x) > this.#prazoDoCampo(x) && !this.#exposto(r, x)
			&& !this.#estado.entregas.some((e) => e.lote === x.id) && !this.#castigado(c.id, `cuidar ${x.id}`) && !this.#semIsca(x)).sort((a, b) => Number(a.tipo === "bosque") - Number(b.tipo === "bosque"))[0];
		return l && this.#cuidar(l);
	}
	#prazoDoCampo(l: Lote): number {
		if (l.tipo !== "plantacao") return CUIDAR_DE_NOVO[l.tipo]!;
		return comidaNoEstoque(this.#estoque()) === 0 ? COLHER_COM_FOME : this.#poucaComida() ? CUIDAR_DE_NOVO.plantacao! : COLHER_COM_FARTURA;
	}
	/** Há quanto tempo ninguém cuida deste campo. */
	#semCuidado(l: Lote): number { return this.#agora() - (this.#estado.cuidados?.[l.id] ?? 0); }
	#semIsca(l: Lote): string | undefined { return semComidaParaOsBichos(l, this.#estoque(), this.#estado.cuidados?.[l.id] !== undefined); }
	#cuidar(l: Lote): Escolha {
		const { obra } = this.#obra(l);
		return { lote: l.id, tarefa: { tipo: "cuidar", texto: `cuidar: ${l.nome}`, obra: { ...obra, campo: obra.campo! }, vila: this.#cercas() } };
	}

	// --- conferir e consertar o que já está de pé ---------------------------------------

	/** Hora de alguém olhar esta obra pronta bloco a bloco. O que não saiu espera cada vez mais, para ninguém ficar nisso sem fim. */
	#pedeVistoria(l: Lote): boolean {
		const v = this.#estado.vistorias?.[l.id];
		return !v || v.suspeita === true || this.#chegouACama(l) || this.#agora() - v.quando > (v.erros > 0 ? Math.min(VISTORIAR_DE_NOVO, CONSERTAR_DE_NOVO * 2 ** v.vezes) : VISTORIAR_DE_NOVO);
	}
	#podeConferir(l: Lote): boolean { return this.#agora() - (this.#estado.vistorias?.[l.id]?.quando ?? -Infinity) > CONSERTAR_DE_NOVO / 2; }
	/** À casa só falta a cama, pelo que se sabe dela. */
	#soSemCama(l: Lote): boolean {
		const v = this.#estado.vistorias?.[l.id];
		return !!v && v.erros > 0 && v.erros <= 2 && v.amostra.length > 0 && v.amostra.every((a) => /_bed\b/.test(a));
	}
	/** Há nos baús uma cama que não é de quem ainda dorme sem. */
	#sobraCama(): boolean { return camasNoEstoque(this.#estoque()) > this.#equipados().filter((r) => semCama(r, this.#onde) && !r.tem?.camaNaMao).length; }
	/** À casa só falta a cama, e agora há uma: alguém a leva já. */
	#chegouACama(l: Lote): boolean { return this.#soSemCama(l) && this.#agora() - this.#estado.vistorias![l.id]!.quando > LEVAR_A_CAMA && this.#sobraCama(); }
	/** Um por vez. Primeiro o que ninguém conferiu, onde algo explodiu ou a que chegou a cama; o resto só com `sobra`, por quem não tem mais nada a fazer. */
	#vistoriaPara(c: Contato, r: RetratoDaEquipe, sobra = false): Escolha | undefined {
		const { entregas, vistorias } = this.#estado, vila = this.#vila!;
		if (!this.#prepara(r) || !r.sabe.includes("vistoriar") || entregas.some((e) => e.tipo === "vistoriar")) return undefined;
		const ocupados = entregas.flatMap((e) => (e.lote === undefined ? [] : loteDe(vila, e.lote) ?? []));
		const vez = (l: Lote) => { const v = vistorias?.[l.id]; return !v ? 0 : v.suspeita || this.#chegouACama(l) ? 1 : v.quando; };
		const l = this.#lotes().filter((x) => x.estado === "pronto" && this.#pedeVistoria(x) && (sobra || vez(x) <= 1) && !this.#exposto(r, x) && !ocupados.some((o) => o.id === x.id || seAtrapalham(x, o)) && !this.#castigado(c.id, `vistoriar ${x.id}`) && (this.#falhas.get(`vistoriar ${x.id}`) ?? 0) < DESISTE_DE_VER)
			.sort((a, b) => vez(a) - vez(b))[0];
		return l && this.#vistoriar(l);
	}
	#vistoriar(l: Lote): Escolha { return { lote: l.id, tarefa: { ...this.#obra(l), tipo: "vistoriar", texto: `vistoriar: ${l.nome}`, vila: this.#cercas() } }; }
	#anotarVistoria(l: Lote, v: NonNullable<EntregaDoGolem["vistoria"]>): void {
		const antes = this.#estado.vistorias?.[l.id];
		(this.#estado.vistorias ??= {})[l.id] = { quando: this.#agora(), erros: v.erros, amostra: v.amostra, vezes: v.erros > 0 && antes && v.erros >= antes.erros && antes.erros > 0 ? antes.vezes + 1 : 0 };
	}
	/** Paredes, teto e porta prontos: já se mora ali, e a cama fica como conserto. Quantos blocos dela faltam; 0 se falta outra coisa. */
	#soFaltaACama(e: Entrega, d: EntregaDoGolem): number {
		const l = e.tipo === "erguer" && this.#vila ? loteDe(this.#vila, e.lote!) : undefined, falta = (d.obra?.total ?? 0) - (d.obra?.certos ?? 0);
		return l?.tipo === "casa" && !l.dormitorio && falta > 0 && falta <= l.projeto!.blocos.filter((b) => /_bed\b/.test(b.estado)).length ? falta : 0;
	}
	#comErro(): Lote[] { return this.#lotes().filter((l) => l.estado === "pronto" && (this.#estado.vistorias?.[l.id]?.erros ?? 0) > 0); }
	#aConsertar(): number { return this.#comErro().reduce((s, l) => s + this.#estado.vistorias![l.id]!.erros, 0); }
	#consertos(): string { return `${blocos(this.#aConsertar())} a consertar em: ${this.#comErro().map((l) => l.nome).join(", ")}`; }

	/** Todos erguendo e ninguém buscando cama, ferro ou comida: a obra mais no começo espera. */
	async #abrirMaos(): Promise<void> {
		const equipe = this.#equipados();
		if (this.#estado.fase !== "erguendo" || equipe.length < 2 || this.#contatos.some((c) => this.#respondeu(c.id)?.livre)) return;
		const obras = this.#erguendo().filter((e) => this.#respondeu(e.golem) && !this.#respondeu(e.golem)!.posto && !this.#anda(e));
		const certos = (e: Entrega) => this.#estado.obras[e.lote!]?.certos ?? 0;
		const maximo = maximoErguendo(equipe.length, true);
		const urgente = this.#semAbrigo() ?? this.#semArmazem();
		if (urgente && !obras.some((e) => e.lote === urgente.id)) {
			for (const e of obras.sort((a, b) => certos(a) - certos(b))) {
				const c = this.#contatos.find((x) => x.id === e.golem)!;
				if (this.#proximoLote(c, this.#respondeu(c.id)!)?.id !== urgente.id) continue;
				this.#devolver(e, `primeiro o ${urgente.nome}`, false);
				await c.soltar(e.chave).catch(() => undefined);
				return;
			}
		}
		if (this.#erguendo().length <= maximo) return;
		for (const e of obras.sort((a, b) => certos(a) - certos(b))) {
			const c = this.#contatos.find((x) => x.id === e.golem)!;
			// A cama que a própria casa pede não conta: sem ele na obra ela deixa de faltar, e a obra voltaria para ele em seguida.
			// E o que só se busca de dia não tira ninguém da obra de noite.
			if (!this.#falta(c, e, true)) continue;
			this.#devolver(e, "primeiro o que falta à equipe", false);
			await c.soltar(e.chave).catch(() => undefined);
			return;
		}
	}

	// --- preparar a equipe ------------------------------------------------------------

	/** Golem de uma versão antiga não sabe se equipar: com ele o chefe só ergue e abastece. */
	#prepara(r: RetratoDaEquipe): boolean { return this.#comPreparo && r.sabe.includes("equipar"); }
	#equipados(): RetratoDaEquipe[] {
		return this.#contatos.flatMap((c) => { const r = this.#respondeu(c.id); return r && !r.pausado && this.#prepara(r) ? [r] : []; });
	}
	#deMaterial(e: Entrega): boolean { return /_log$|^cobblestone$/.test(e.item ?? "") && !this.#estado.pedidos?.some((p) => p.item === e.item); }
	readonly #onde: Onde = {
		perto: (p) => this.#vila !== undefined && Math.hypot(p.x - this.#vila.centro.x, p.z - this.#vila.centro.z) < LONGE,
		junto: (p) => [...this.#dormitorio(), ...this.#lotes().flatMap(camasDaCasa)].some((c) => Math.hypot(p.x - c.x, p.z - c.z) < 1.5),
		// Dois deitaram na mesma, e cada um a marcou como sua: fica com o primeiro, e o outro ganha a dele.
		deOutro: (r) => {
			const cama = r.tem?.cama, eu = this.#contatos.findIndex((c) => this.#respondeu(c.id)?.nome === r.nome);
			return cama !== undefined && this.#contatos.slice(0, Math.max(0, eu)).some((c) => { const o = this.#respondeu(c.id)?.tem?.cama; return o !== undefined && o.x === cama.x && o.y === cama.y && o.z === cama.z; });
		},
	};
	/** Onde cada um mora, pela última vez que ele disse. */
	readonly #moram = new Map<string, Pos>();
	/** Casa pronta e sem dono: um deles passa a morar nela. O dormitório é da primeira noite; quem já tem casa não troca. */
	#casaPara(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		if (!r.sabe.includes("morar") || !this.#vila || this.#semAbrigo() || this.#mutirao || r.hora?.noite !== false || this.#faltaParaNoite() < PARA_SE_MUDAR) return undefined;
		const mesma = (a: Pos, b: Pos) => Math.hypot(a.x - b.x, a.z - b.z) < 1.5 && Math.abs(a.y - b.y) < 2;
		for (const o of this.#contatos) { const cama = this.#respondeu(o.id)?.tem?.cama; if (cama) this.#moram.set(o.id, cama); }
		const casas = this.#lotes().filter((l) => camasDaCasa(l).length > 0);
		const minha = r.tem?.cama;
		const repetida = this.#onde.deOutro!(r);
		if (minha && !repetida && casas.some((l) => camasDaCasa(l).some((p) => mesma(p, minha)))) return undefined;
		const deOutro = (p: Pos) => [...this.#moram].some(([id, cama]) => id !== c.id && mesma(cama, p));
		// À casa sem cama só vai quem leva uma: a da mochila, a que sobra no estoque ou a em que ele já dorme.
		const levaCama = r.tem?.camaNaMao === true || (minha !== undefined && !repetida && this.#onde.perto(minha)) || this.#sobraCama();
		// Uma casa para cada um; dividir, só quando não vem mais nenhuma.
		const vemMais = this.#lotes().some((l) => l.tipo === "casa" && !l.dormitorio && !eArmazem(l) && l.estado !== "pronto");
		for (const l of casas) {
			if (this.#estado.entregas.some((e) => e.lote === l.id) || ((this.#estado.vistorias?.[l.id]?.erros ?? 0) > 0 && !(levaCama && this.#soSemCama(l))) || this.#castigado(c.id, `morar ${l.id}`)) continue;
			const camas = camasDaCasa(l), livre = camas.find((p) => !deOutro(p));
			const rumo = livre && rumoDaCama(l, livre);
			if (livre && (!vemMais || !camas.some(deOutro))) return { lote: l.id, tarefa: { tipo: "morar", texto: `me mudar para a minha casa: ${l.nome}`, cama: livre, ...(rumo ? { rumo } : {}), vila: this.#cercas() } };
		}
		return undefined;
	}

	/** Onde a equipe dorme. Decidido uma vez só, com teto para todos: se mudasse a cada casa nova, eles passariam o dia mudando a cama. */
	#dormitorio(): Pos[] {
		const { dormitorio, vila } = this.#estado;
		const antes = dormitorio?.vila === vila ? dormitorio.camas : [];
		// Os baús do dormitório contam só com estas: a quinta cama ficou entre um deles e a parede, e quem renascia ali não saía mais.
		const servem = Math.max(4, this.#contatos.length);
		if (!this.#vila || (antes.length > 0 && dormitorio?.coberto)) return antes.slice(0, servem);
		const camas = lugaresDeDormir(this.#vila);
		// Com pouco lugar, espera a próxima casa; com todas prontas, vale o que houver.
		if (camas.length === 0 || (camas.length < this.#contatos.length && this.#lotes().some((l) => l.tipo === "casa" && l.estado !== "pronto"))) return antes;
		this.#estado.dormitorio = { vila, camas, coberto: true };
		this.#salvar();
		return camas.slice(0, servem);
	}

	/** O que toda vila deste tamanho tem e a planta deixou de fora, por falta de lugar ou por ser de antes. Uma vez por vila. */
	#garantirUteis(): void {
		const { fase, pedido, vila, uteisVistos, crescer } = this.#estado;
		if ((fase !== "erguendo" && fase !== "pronta") || !pedido || !this.#vila || !this.#relevo || uteisVistos === vila || crescer || this.#equipados().length === 0) return;
		this.#estado.uteisVistos = vila;
		const novas: Lote[] = [], semLugar: PedidoDeObra[] = [];
		// Vila de antes de haver dormitório: se couber, ganha um.
		if (fase === "erguendo" && pedido.casas >= CASAS_PARA_UTEIS && !this.#lotes().some((l) => l.dormitorio)) try {
			novas.push(acrescentarDormitorio(this.#vila, this.#relevo));
		} catch (x) {
			if (!(x instanceof VilaInviavel)) throw x;
		}
		for (const u of uteisDe(pedido)) {
			if (this.#lotes().some((l) => jaTem(l, u))) continue;
			try {
				novas.push(acrescentar(this.#vila, this.#relevo, u));
			} catch (x) {
				if (!(x instanceof VilaInviavel)) throw x;
				semLugar.push(u);
			}
		}
		if (novas.length > 0) this.#falar(this.#mudou(`faltava na vila, e pus no plano: ${novas.map((l) => l.nome).join(", ")}.`));
		if (semLugar.length > 0 && this.#crescer(semLugar.map((u) => ({ pedido: u, vezes: 1 }))))
			this.#falar(`falta lugar na rua para ${semLugar.map((u) => (u.modelo ? "o armazém" : u.campo === "mina" ? "a mina" : `o ${u.campo}${u.bicho ? ` de ${nomeEmPortugues(u.bicho, 2)}` : ""}`)).join(" e ")}: mando olhar o terreno na ponta dela.`);
		this.#salvar();
	}

	/** A rua cresceu o que dava e ainda não há armazém: vai no lugar de uma casa que ninguém começou. Sem ele não há onde guardar nada. */
	#garantirArmazem(): void {
		const { fase, pedido, semArmazem, vila, primeiro, uteisVistos, crescer } = this.#estado;
		if (fase !== "erguendo" || !this.#vila || !this.#relevo || semArmazem === vila || uteisVistos !== vila || crescer || pedido?.uteis === false || this.#equipados().length === 0) return;
		const casas = this.#lotes().filter((l) => l.tipo === "casa" && !l.dormitorio);
		if (casas.length < CASAS_PARA_UTEIS || casas.some(eArmazem)) return;
		const armazem: PedidoDeObra = { estilo: "rustico", modelo: "armazem" };
		const { centro } = this.#vila;
		const longe = (l: Lote) => Math.hypot(l.area.x + l.area.largura / 2 - centro.x, l.area.z + l.area.fundo / 2 - centro.z);
		const livres = casas.filter((l) => l.estado === "livre" && !primeiro?.includes(l.id)).sort((a, b) => longe(a) - longe(b));
		const tentar = (faz: () => Lote, frase: string) => {
			try {
				const l = faz();
				this.#falar(`${frase}, com ${bausDoProjeto(l.projeto!).length} baús: a equipe não tinha onde guardar as coisas. Ele vem antes das casas.`);
				return true;
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
				return false;
			}
		};
		if (tentar(() => acrescentar(this.#vila!, this.#relevo!, armazem), "pus um armazém no plano") || livres.some((l) => tentar(() => trocar(this.#vila!, this.#relevo!, l.id, armazem), `a ${l.nome} vira um armazém`))) this.#salvarVila();
		else {
			this.#estado.semArmazem = vila;
			this.#falar("não achei lugar para um armazém nesta vila: as coisas ficam nos baús da praça.");
		}
		this.#salvar();
	}

	/** O que a equipe ainda não tem e ninguém foi buscar, que este Golem possa buscar agora. */
	#falta(c: Contato, sem?: Entrega, agoraMesmo = false): Falta | undefined {
		// Metade da equipe na mina já é muito: o resto da vila também anda.
		const basta = this.#estado.entregas.filter((e) => e.item === LINGOTE && e.golem !== c.id).length >= Math.max(1, Math.floor(this.#equipados().length / 2));
		const pode = this.#tudoQueFalta(sem).filter((f) => !this.#castigado(c.id, `juntar ${f.item}`) && !(agoraMesmo && (this.#noite.get(f.item) ?? 0) > this.#agora()) && !this.#noEscuro(c, f.item) && !(basta && f.item === LINGOTE));
		// O que ele já leva de uma viagem que ficou pela metade.
		const { leva = {} } = this.#respondeu(c.id) ?? {};
		const comeco = pode.find((f) => (leva[f.item] ?? 0) + (f.item === LINGOTE ? leva.raw_iron ?? 0 : 0) >= COMECADO);
		if (comeco) return comeco;
		// O que um dono pediu vem antes. O ferro espera: ele se busca de noite, debaixo da terra, e ovelha só de dia.
		const pedida = this.#estado.pedidos?.some((p) => p.item === pode[0]?.item), la = pedida ? undefined : this.#segundaLa(c);
		const comida = !pedida && !this.#semAbrigo() && (la || this.#estado.entregas.filter((e) => e.item === CAMA).length > 1) ? pode.find((f) => f.item === COMIDA) : undefined;
		if (comida ?? la) return comida ?? la;
		// Havendo mais gente livre para o resto, cada um segue no que já sabe onde fica.
		const ultimo = this.#estado.feitos?.findLast((f) => f.golem === c.id && f.fim === "pronto" && f.oque.startsWith("juntar "))?.oque;
		const livres = this.#contatos.filter((o) => this.#respondeu(o.id)?.livre && !this.#estado.entregas.some((e) => e.golem === o.id)).length;
		return (livres > 1 ? pode.find((f) => `juntar ${f.item}` === ultimo) : undefined) ?? pode[0];
	}
	/** É noite, ou já vai ser, isto fica na superfície e longe, e ele não tem armadura. */
	#noEscuro(c: Contato, item: string): boolean {
		const r = this.#respondeu(c.id);
		// Daqui a pouco todos vão para a cama: só o que há por perto.
		if (this.#mutirao && item !== "cobblestone") return true;
		if (!r || !semArmadura(r) || !(soDeDia(item, this.#estoque()) || this.#longe(item).longe)) return false;
		return this.#eNoite() === true || (r.hora !== undefined && !r.hora.noite && r.hora.falta < ANTES_DA_NOITE);
	}
	/** Pela hora que os Golems leem no jogo ou, sem ela, porque um acabou de voltar dizendo que é noite. Ausente: ninguém sabe. */
	#eNoite(): boolean | undefined {
		const horas = this.#contatos.flatMap((c) => this.#respondeu(c.id)?.hora ?? []);
		return horas.length === 0 ? this.#agora() < this.#escuroAte || undefined : horas.filter((h) => h.noite).length * 2 > horas.length;
	}
	#faltaParaNoite(): number { return Math.min(...this.#contatos.flatMap((c) => this.#respondeu(c.id)?.hora?.falta ?? [])); }
	/** `sem`: como se esta entrega não existisse. */
	#tudoQueFalta(sem?: Entrega): Falta[] {
		const equipe = this.#equipados();
		if (equipe.length === 0) return [];
		const vindo: Record<string, number> = {};
		for (const e of this.#estado.entregas) if (e.tipo === "juntar") vindo[e.item!] = (vindo[e.item!] ?? 0) + e.quantidade!;
		// Acabou de chegar e o baú não mostra: alguém já usou, ou a notícia não veio. Buscar de novo em seguida não teria fim.
		const agora = this.#agora(), dono = (item: string) => this.#estado.pedidos?.some((p) => p.item === item);
		const faltas = oQuePreparar(equipe, this.#estoque(), vindo, this.#onde, this.#estado.pedidos, this.#camasDasCasas(sem));
		if (this.#estado.crescer && !this.#temObraParaTodos() && !vindo[COMIDA] && comidaNoEstoque(this.#estoque()) < COMIDA_DO_PASSEIO && !faltas.some((f) => f.item === COMIDA)) faltas.push({ item: COMIDA, quantidade: COMIDA_DO_PASSEIO });
		const deCasa = comidaNoEstoque(this.#estoque()) >= equipe.length && this.#viveDoCampo();
		return faltas.filter((f) => dono(f.item) || (!(f.item === COMIDA && deCasa) && (this.#chegou.get(f.item) ?? -Infinity) + (f.item === LINGOTE || f.item === CAMA ? MAIS_FERRO : BUSCAR_DE_NOVO) < agora));
	}
	#camasDasCasas(sem?: Entrega): number {
		return this.#estado.entregas.filter((e) => e !== sem && e.tipo === "erguer" && loteDe(this.#vila!, e.lote!)?.projeto?.blocos.some((b) => /_bed\b.*part=foot/.test(b.estado))).length
			+ this.#comErro().filter((l) => this.#estado.vistorias![l.id]!.amostra.some((a) => /falta .*_bed\b/.test(a))).length;
	}
	/** Todos dividem a memória dos baús, mas a novidade leva uns segundos: de cada baú vale a visita mais nova. */
	#estoque(): Record<string, number> {
		return estoqueDaEquipe(this.#contatos.flatMap((c) => this.#respondeu(c.id) ?? []));
	}
	/** O que quem se equipa ainda vai tirar do baú: nem o que ele já fez, nem os lingotes que já estão com ele. */
	#ferroQueFalta(e: Entrega): number {
		const r = this.#respondeu(e.golem), falta = r?.tem ? (e.itens ?? []).filter((i) => r.tem!.semFerro.includes(i)) : e.itens ?? [];
		return Math.max(0, ferroDe(falta) - (r?.leva?.[LINGOTE] ?? 0));
	}
	/** Há armadura inteira para quem ergue sem nenhuma, e a obra ainda vai longe: vestido ele também trabalha de noite. */
	#vestirJa(e: Entrega, r: RetratoDaEquipe, seu: { itens: string[] } | undefined): boolean {
		const o = this.#estado.obras[e.lote!], falta = r.tem?.semFerro.filter((i) => ARMADURA.test(i)) ?? [];
		return falta.length === 4 && falta.every((i) => seu?.itens.includes(i)) && e.lote !== this.#semAbrigo()?.id && !(o?.total && o.certos / o.total >= QUASE_PRONTA);
	}
	/** Alguém busca ferro, ou parou há pouco: entre uma viagem e outra, sete ferros viravam calça e o peitoral esperava de novo. */
	#vemFerro(): boolean {
		if (this.#ferroVem === undefined || this.#estado.entregas.some((e) => e.item === LINGOTE)) this.#ferroVem = this.#agora();
		return this.#agora() - this.#ferroVem < FERRO_PAROU;
	}
	#ferroVem: number | undefined;
	#paraEquipar(c: Contato, r: RetratoDaEquipe, sobrando = this.#estado.fase === "pronta"): { itens: string[]; cama: boolean } | undefined {
		if (!this.#prepara(r) || !this.#vila || !this.#relevo || this.#castigado(c.id, "equipar ")) return undefined;
		const outros = this.#estado.entregas.filter((e) => e.tipo === "equipar" && e.golem !== c.id);
		const livre = !this.#estado.entregas.some((e) => e.golem === c.id);
		const seu = paraEquipar(r, this.#estoque(), this.#onde, { camas: outros.filter((e) => e.cama).length, ferro: outros.reduce((s, e) => s + this.#ferroQueFalta(e), 0), vem: this.#vemFerro() }, livre, sobrando);
		// Sem teto ainda, a cama espera na mochila ou no baú.
		// No mutirão as camas do baú são do guia: outro que fosse buscar a sua deixaria uma de menos para ele.
		if (seu?.cama && (this.#mutirao || this.#dormitorio().length === 0)) seu.cama = false;
		return seu && (seu.cama || seu.itens.length > 0) ? seu : undefined;
	}
	/** É noite, ele não tem a armadura toda e ali ainda é escuro: serviço a céu aberto acaba em morte. Sem lote: a vila toda. `antes`: ou anoitece em tão pouco. */
	#exposto(r: RetratoDaEquipe, l?: Lote, antes = 0): boolean {
		if (!r.hora || (!r.hora.noite && r.hora.falta >= antes) || !r.tem || !semArmadura(r) || (l?.tipo === "mina" && l.estado === "pronto")) return false;
		const { luz } = this.#estado;
		if (!l || !luz) return true;
		const parte = this.#pedacoDe(l);
		return parte < 0 || luz.faltam.includes(parte) || (luz.vistos !== undefined && !luz.vistos.includes(parte));
	}
	/** Se mais um pode ir para as obras sem deixar a equipe sem quem busque material. */
	#cabeMaisUm(r: RetratoDaEquipe, l?: Lote): boolean {
		if (!this.#prepara(r)) return true;
		// O material dela já está nos baús: ninguém precisa juntar por mais este.
		if (l && this.#erguendo().length < Math.floor(this.#equipados().length * 0.75) && this.#faltaMaterial(l) <= 0) return true;
		// Baús vazios e dois já erguendo: um terceiro só dividiria a mesma falta por três canteiros. Primeiro alguém traz.
		if (l && this.#erguendo().length >= 2 && this.#faltaMaterial(l, true) >= DOIS_NO_MESMO) return false;
		const preparando = this.#tudoQueFalta().length > 0 || this.#estado.entregas.some((e) => e.tipo === "juntar" && !this.#deMaterial(e));
		return this.#erguendo().length < maximoErguendo(this.#equipados().length, preparando);
	}

	/** Quanto falta de madeira ou de pedra, do que mais falta, para esta obra e as que estão com alguém. `vem`: já conta o que foram buscar. */
	#faltaMaterial(l: Lote, vem = false): number {
		const madeira = `${l.pedido?.madeira ?? this.#vila!.madeira}_log`, ha = this.#comQuemErgue(emBrutos(this.#estoque()));
		const pede = brutosDasObras(this.#vila!, [l, ...this.#erguendo().flatMap((e) => loteDe(this.#vila!, e.lote!) ?? [])], this.#resta);
		if (vem) for (const e of this.#estado.entregas) if (e.tipo === "juntar") ha[e.item!] = (ha[e.item!] ?? 0) + e.quantidade!;
		return Math.max(...[madeira, "cobblestone"].map((i) => (pede.get(i) ?? 0) - (ha[i] ?? 0)));
	}
	/** Soma ao que há a madeira e a pedra que já estão na mochila de quem ergue, e as que ele mesmo saiu a buscar para a obra dele. */
	#comQuemErgue(ha: Record<string, number>): Record<string, number> {
		for (const e of this.#erguendo()) {
			const r = this.#respondeu(e.golem), l = loteDe(this.#vila!, e.lote!), leva = emBrutos(r?.leva ?? {});
			for (const [i, n] of Object.entries(leva)) if (/_log$|^cobblestone$/.test(i)) ha[i] = (ha[i] ?? 0) + n;
			// O construtor cortava setenta troncos, e um colega ia cortar outros sessenta para a mesma casa. No dormitório os dois correm contra a noite.
			if (r?.busca && l && !l.dormitorio) ha[r.busca] = (ha[r.busca] ?? 0) + Math.max(0, (brutosDasObras(this.#vila!, [l], this.#resta).get(r.busca) ?? 0) - (leva[r.busca] ?? 0));
		}
		return ha;
	}

	/** As obras com alguém, sem contar quem só limpa em volta de uma casa pronta. */
	#erguendo(): Entrega[] {
		const limpar = new Set(this.#lotes().filter((l) => l.soLimpar).map((l) => l.id));
		return this.#estado.entregas.filter((e) => e.tipo === "erguer" && !limpar.has(e.lote!));
	}

	/** O retrato desta volta. Ausente em quem não respondeu agora. */
	#respondeu(id: string): RetratoDaEquipe | undefined {
		return this.#presentes.has(id) ? this.#vistos.get(id)?.retrato : undefined;
	}

	#nome(id: string): string {
		// Quem nunca respondeu ainda não disse o nome: vale o da pasta dele.
		return this.#vistos.get(id)?.retrato.nome ?? basename(dirname(id));
	}

	async #recolher(c: Contato): Promise<void> {
		const r = this.#respondeu(c.id)!;
		const soltar = (chave: string) => c.soltar(chave).catch((e: unknown) => this.#registrar(`${r.nome} não soltou ${chave}: ${(e as Error).message}`));
		// O que ele ainda tem de antes de cair, e já foi passado a outro.
		for (const d of r.entregas) if (!this.#estado.entregas.some((e) => e.chave === d.chave)) await soltar(d.chave);
		for (const e of this.#estado.entregas.filter((x) => x.golem === c.id)) {
			const d = r.entregas.find((x) => x.chave === e.chave);
			if (!d) {
				if (this.#agora() - e.quando > this.#prazos.chegada) this.#devolver(e, `${r.nome} não ficou com a tarefa`, false);
				continue;
			}
			if (e.tipo === "erguer" && d.obra) this.#estado.obras[e.lote!] = d.obra;
			if (d.passos !== e.passos) {
				e.passos = d.passos;
				e.mudou = this.#agora();
				this.#salvar();
			}
			// Cortar vinte e cinco troncos é um passo só, de cinco minutos: o que entra na mochila também é avanço.
			const tem = this.#paraEle(e, r.leva ?? {});
			if (tem > (e.levou ?? 0) + 0.5) {
				if (e.levou !== undefined) e.mudou = this.#agora();
				e.levou = tem;
				this.#salvar();
			}
			// Quem corta, colhe ou planta muda o que leva, mesmo sem dizer nada: vinte árvores são um passo só, de oito minutos.
			if (e.tipo === "cuidar" && r.leva) {
				if (!this.#tinha.has(e.chave)) {
					for (const k of this.#tinha.keys()) if (!this.#estado.entregas.some((x) => x.chave === k)) this.#tinha.delete(k);
					this.#tinha.set(e.chave, r.leva);
				}
				const leva = Object.values(r.leva).reduce((s, n) => s + n, 0);
				if (e.levou !== undefined && leva !== e.levou) e.mudou = this.#agora();
				e.levou = leva;
			}
			// Fechado no chão ele cava sem que a tarefa ande: isso não é estar parado, e de noite, sem armadura, ninguém o troca. Na cama, espera escurecer.
			if (e.item === LINGOTE) this.#ferroVem = this.#agora();
			if (e.tipo === "dormir" ? r.hora?.noite === false : r.fechado || r.posto || this.#exposto(r)) e.mudou = this.#agora();
			if (e.tipo === "dormir" && r.hora?.noite === false) this.#deitamDesde = this.#agora();
			const parado = r.hora?.noite === false && this.#parado(c.id) > this.#prazos.travou / 2;
			const semCamaDaCasa = d.estado === "falhou" ? this.#soFaltaACama(e, d) : 0;
			if (d.estado === "pronto" || semCamaDaCasa > 0) {
				this.#concluir(e, semCamaDaCasa > 0 ? { ...d, vistoria: { erros: semCamaDaCasa, amostra: ["falta a cama (white_bed)"] } } : d, r);
				await soltar(e.chave);
			} else if (e.tipo === "dormir" && this.#mutirao && d.estado === "falhou") {
				// Com o guia lá dentro, quem não conseguiu tenta de novo enquanto houver tempo.
				if (this.#mutirao.dentro) {
					this.#devolver(e, `${r.nome}: ${d.motivo ?? "não deitou"}`, false);
					await soltar(e.chave);
				} else await this.#desfazerMutirao(`${r.nome}: ${d.motivo ?? "não chegou à cama"}`);
			} else if (e.tipo === "dormir" && d.estado === "falhou" && !r.pausado && this.#agora() - this.#deitamDesde < SONO_INSISTE) {
				// Um creeper perto da cama de um só desfazia a noite dos quatro em vinte segundos.
				this.#devolver(e, `${r.nome} não deitou, e tenta de novo: os outros esperam na cama`, false);
				await soltar(e.chave);
				await this.#entregarA(c, r, { tarefa: { tipo: "dormir", texto: "dormir até amanhecer" } });
			} else if (e.tipo === "dormir" && (d.estado === "falhou" || this.#agora() - e.mudou > SONO)) {
				// Um jogador acordado, ou monstro por perto: a noite não passa, e a equipe volta ao trabalho.
				this.#sonoDepoisDe = this.#agora() + SONO_DE_NOVO;
				for (const o of this.#estado.entregas.filter((x) => x.tipo === "dormir")) {
					this.#devolver(o, "a noite não passou", false);
					await this.#contatos.find((x) => x.id === o.golem)?.soltar(o.chave).catch(() => undefined);
				}
			} else if (d.estado === "falhou") {
				const noite = d.motivo?.includes(E_NOITE) === true;
				// Ninguém mais vai morar ali de mãos vazias: a cama entra na conta do que falta fazer, e quem a tiver a leva.
				const semCamaNela = e.tipo === "morar" && d.motivo?.includes(CASA_SEM_CAMA) ? loteDe(this.#vila!, e.lote!) : undefined;
				if (semCamaNela) this.#anotarVistoria(semCamaNela, { erros: 1, amostra: ["falta a cama (white_bed)"] });
				this.#devolver(e, `${r.nome}: ${d.motivo ?? "não deu certo"}`, !noite);
				// A noite é a mesma para todos os que não têm armadura: mandar o próximo seria ouvir o mesmo não.
				if (noite) this.#escuroAte = this.#agora() + ESCURO;
				// Faltava só a cama da casa, e lã é coisa de dia: a obra é de quem a trouxe até ali, e ele a acaba ao clarear.
				if (noite && e.tipo === "erguer") (this.#estado.guardadas ??= {})[c.id] = { lote: e.lote!, ate: this.#agora() + NOITE_TODA };
				if (noite && e.item && (this.#noite.get(e.item) ?? 0) < this.#agora()) this.#noite.set(e.item, this.#agora() + NOITE);
				if (noite) for (const o of this.#contatos) if (o === c || this.#respondeu(o.id)?.tem?.semFerro.includes("iron_chestplate")) this.#castigos.set(`${o.id} ${this.#oque(e)}`, this.#agora() + ATE_CLAREAR);
				await soltar(e.chave);
			} else if (r.pausado) {
				// Um dono mandou este Golem parar. Outro pode seguir com a obra.
				this.#devolver(e, `${r.nome} está parado`, false);
				await soltar(e.chave);
			} else if (e.tipo === "olhar" && this.#estado.fase === "olhando" && this.#estado.proximo && r.mortes?.some((m) => m.quando > e.quando)) {
				// Um urso matou o mesmo batedor três vezes, sempre a caminho do mesmo lugar.
				this.#devolver(e, `${r.nome} morreu indo para lá`);
				await soltar(e.chave);
			} else if (this.#agora() - e.mudou > (parado ? this.#prazos.travou / 2 : this.#prazos.travou)) {
				// De dia, quem não sai do lugar nem faz nada andar não está esperando nada.
				this.#devolver(e, `${r.nome} travou`);
				await soltar(e.chave);
			}
		}
	}

	#cobrarSumidos(): void {
		const agora = this.#agora();
		for (const c of this.#contatos) {
			const visto = this.#vistos.get(c.id)?.quando ?? this.#inicio;
			const dele = this.#estado.entregas.filter((x) => x.golem === c.id);
			// Quem nunca apareceu e não deve nada não faz falta a ninguém.
			if (agora - visto <= this.#prazos.caiu || (dele.length === 0 && !this.#vistos.has(c.id))) continue;
			if (!this.#caidos.has(c.id)) this.#falar(`${this.#nome(c.id)} caiu.${dele.length > 0 ? ` Passo adiante: ${dele.map((e) => e.texto).join(", ")}.` : ""}`);
			this.#caidos.add(c.id);
			for (const e of dele) this.#devolver(e, "o Golem caiu", false);
		}
		// A equipe diminuiu enquanto o chefe estava desligado. As reservas de quem saiu também precisam vencer.
		if (agora - this.#inicio <= this.#prazos.caiu) return;
		for (const e of this.#estado.entregas.filter((x) => !this.#contatos.some((c) => c.id === x.golem))) this.#devolver(e, `${this.#nome(e.golem)} saiu da equipe`, false);
	}

	/** A tarefa volta para a fila. O lote continua começado: quem pegar segue do ponto em que parou. */
	#devolver(e: Entrega, motivo: string, castigar = true): void {
		this.#estado.entregas = this.#estado.entregas.filter((x) => x !== e);
		this.#anotarFim(e, castigar ? "falhou" : "largou", motivo.replace(`${this.#nome(e.golem)}: `, ""));
		this.#registrar(`de volta para a fila: ${e.texto} (${motivo})`);
		// Não chegou a esse terreno: o próximo pode ter caminho.
		if (castigar && e.tipo === "olhar" && this.#estado.proximo && this.#outroTerreno({}, this.#estado.proximo)) castigar = false;
		// Não deu hoje, fica para a ronda de amanhã.
		if (castigar && eRonda(e)) this.#rondaDeLuz().partes[e.parte - PEDACO_DA_RONDA] = { quando: this.#agora() };
		if (castigar) {
			const oque = this.#oque(e);
			const n = (this.#falhas.get(oque) ?? 0) + 1;
			this.#falhas.set(oque, n);
			// Duas idas e ninguém chegou a essa ponta: vale tentar a outra. Quem já foi não volta lá.
			if (e.tipo === "olhar" && this.#estado.crescer && n >= 2) {
				const { ponta } = this.#estado.crescer;
				this.#falhas.delete(oque);
				for (const c of this.#contatos) this.#castigos.delete(`${c.id} ${oque}`);
				(this.#estado.semCaminho ??= {})[`${ponta.x},${ponta.z}`] = this.#agora() + UM_DIA;
				this.#cresceu({});
				return;
			}
			const outros = this.#contatos.some((c) => c.id !== e.golem && this.#respondeu(c.id)?.pausado === false);
			this.#castigos.set(`${e.golem} ${oque}`, this.#agora() + (e.tipo === "olhar" && this.#estado.crescer ? UM_DIA : Math.min(MAX_CASTIGO, this.#prazos.castigo * (outros ? COM_OUTROS : 1) * 2 ** (n - 1))));
			this.#motivos.add(`${e.texto} voltou para a fila: ${motivo}`);
			// Não há essa espécie por perto, para ninguém: três Golems andaram 270 blocos cada um, um depois do outro, atrás da mesma vaca.
			if (motivo.includes(SEM_BICHO)) (this.#estado.evitar ??= {})[oque] = { ate: this.#agora() + Math.min(MAIOR_PAUSA, DEIXAR_DE_LADO * 2 ** n), porque: motivo };
			if (e.tipo === "juntar") {
				if (n < SEM_JEITO) return this.#salvar();
				const espera = Math.min(MAIOR_PAUSA, DEIXAR_DE_LADO * 2 ** (n - SEM_JEITO));
				(this.#estado.evitar ??= {})[oque] = { ate: this.#agora() + espera, porque: motivo };
				this.#avisar(`sem ${e.item}`, `ninguém está conseguindo ${e.texto}, nem mais longe. O último motivo: ${motivo}. Deixo isso de lado por ${emMinutos(espera)} minutos, e a equipe segue com o resto.`, true);
			} else if (n === 3) this.#falar(`${e.texto} já deu errado três vezes. O último motivo: ${motivo}. ${e.tipo === "erguer" ? "Continuo tentando; você também pode trocar ou tirar esse lote se ele ainda não começou." : e.tipo === "vistoriar" ? "Deixo essa obra como está." : "Continuo tentando."}`);
		}
		this.#salvar();
	}
	readonly #oque = (e: Pick<Entrega, "tipo" | "lote" | "item" | "parte">) => `${e.tipo} ${e.lote ?? e.item ?? e.parte ?? ""}`;
	readonly #castigado = (golem: string, oque: string) => Math.max(this.#castigos.get(`${golem} ${oque}`) ?? 0, this.#estado.evitar?.[oque]?.ate ?? 0) > this.#agora();
	/** Por perto dois seguidos já não acharam; ou um só, e tudo o que a equipe conhece fica longe. */
	#longe(item: string): { longe?: true } {
		const n = this.#falhas.get(`juntar ${item}`) ?? 0;
		return n >= OUTRO_LUGAR || (n > 0 && soLonge(item, this.#ondeHa())) ? { longe: true } : {};
	}
	#ondeHa() { return juntarLugares(this.#contatos.map((c) => this.#respondeu(c.id)?.fontes)); }
	readonly #resta = (l: Lote): number => { const o = this.#estado.obras[l.id]; return o?.total ? 1 - o.certos / o.total : 1; };
	/** Areia, lã e barro que a vila ainda vai gastar, sem o que já há ou está vindo. */
	#materias(): Record<string, number> {
		const ha = this.#estoque();
		for (const e of this.#estado.entregas) if (e.tipo === "juntar") ha[e.item!] = (ha[e.item!] ?? 0) + e.quantidade!;
		return materiasQueFaltam(this.#lotes().filter((l) => l.estado !== "pronto"), ha, this.#resta);
	}
	#oQueSabe() { return { baus: this.#estoque(), farms: farmsProntas(this.#lotes()), lugares: this.#ondeHa() }; }
	/** De onde vem cada coisa que as obras ainda gastam. */
	#fontes(): string[] {
		const ha = this.#estoque(), brutos = brutosDasObras(this.#vila!, this.#lotes().filter((l) => l.estado !== "pronto"), this.#resta);
		return planoDeFontes({ ...Object.fromEntries([...brutos].map(([i, n]) => [i, n - (ha[i] ?? 0)])), ...this.#materias() }, this.#oQueSabe());
	}
	/** A madeira da vila acabou por perto, e outra há: o que ainda não começou passa a ser dela, em vez de alguém cruzar o mundo por tronco. */
	#trocarMadeira(item: string): boolean {
		const vila = this.#vila!, outra = item === `${vila.madeira}_log` && this.#relevo && this.#longe(item).longe ? outraMadeira(item, this.#oQueSabe()) : undefined;
		if (!outra || this.#longe(`${outra}_log`).longe) return false;
		const mudadas = mudarEstilo(vila, this.#relevo!, { madeira: outra });
		if (mudadas.length > 0) this.#avisar("madeira", `${nomeEmPortugues(item, 2)} não há mais por perto. ${mudadas.length === 1 ? "A obra que ainda não começou vai ser" : `As ${mudadas.length} obras que ainda não começaram vão ser`} de ${nomeEmPortugues(`${outra}_log`, 2)}, que há aqui.`, true);
		this.#salvar();
		return mudadas.length > 0;
	}

	#anotarFim(e: Entrega, fim: NonNullable<Feito["fim"]>, motivo?: string): void {
		const f = this.#estado.feitos?.findLast((x) => x.quando === e.quando && x.golem === e.golem);
		if (f) Object.assign(f, { fim, acabou: this.#agora(), ...(motivo ? { motivo: motivo.slice(0, 160) } : {}) });
	}

	#concluir(e: Entrega, d: EntregaDoGolem, r: RetratoDaEquipe): void {
		this.#estado.entregas = this.#estado.entregas.filter((x) => x !== e);
		this.#anotarFim(e, "pronto");
		this.#falhas.delete(this.#oque(e));
		delete this.#estado.evitar?.[this.#oque(e)];
		if (e.tipo === "olhar") {
			if (this.#estado.fase === "olhando") this.#planejar(d, r);
			else this.#cresceu(d);
		} else if (e.tipo === "erguer") {
			const l = this.#vila && loteDe(this.#vila, e.lote!);
			if (l) {
				l.estado = "pronto";
				// Acabou de ser semeado: a primeira colheita ainda demora.
				// O cercado nasce vazio: alguém traz os bichos assim que houver trigo.
				if (l.tipo === "plantacao") (this.#estado.plantado ??= {})[l.id] = this.#agora();
				if ((DE_CUIDAR.has(l.tipo) && l.tipo !== "cercado") || DE_SOBRA.has(l.tipo)) (this.#estado.cuidados ??= {})[l.id] = this.#agora();
				if (l.dormitorio) this.#estado.abrigados = this.#agora();
				if (e.volta) l.volta = true;
				delete l.soLimpar;
				this.#salvarVila();
				delete this.#estado.vistorias?.[l.id];
				if (d.vistoria) this.#anotarVistoria(l, d.vistoria);
				const [prontos, total] = this.#contagem();
				this.#falar(d.estado === "falhou" ? `${l.nome} já dá para morar, por ${r.nome}: só falta a cama, que alguém põe depois. ${prontos} de ${total}.` : d.vistoria?.erros ? `${l.nome} está de pé, por ${r.nome}, com ${blocos(d.vistoria.erros)} a consertar. ${prontos} de ${total}.` : `pronto: ${l.nome}, por ${r.nome}. ${prontos} de ${total}.`);
				if (deFrente(l)) this.#motivos.add(`ficou pronto: ${l.nome}`);
			}
		} else if (e.tipo === "iluminar" && e.parte === PARTE_DO_ABRIGO) {
			this.#estado.abrigoClaro = this.#estado.vila;
			this.#falar(`a volta do dormitório está clara, por ${r.nome}: monstro perto da cama não deixa ninguém dormir.`);
		} else if (eRonda(e)) {
			this.#rondaDeLuz().partes[e.parte - PEDACO_DA_RONDA] = { quando: this.#agora() };
			this.#registrar(`${r.nome} conferiu a luz da vila, parte ${e.parte - PEDACO_DA_RONDA + 1}`);
		} else if (e.tipo === "iluminar") {
			const { luz } = this.#estado;
			if (e.parte !== undefined) this.#rondaDeLuz().partes[e.parte] = { quando: this.#agora() };
			if (e.parte !== undefined && luz) luz.faltam = luz.faltam.filter((p) => p !== e.parte);
			const [prontos, total] = this.#contagem();
			const acabou = e.parte === undefined || !luz || luz.faltam.length === 0;
			// Com obra por fazer ainda vem sombra: a luz volta a ser olhada mais tarde.
			if (acabou && (prontos === total || e.parte === undefined) && (luz?.prontos ?? total) >= prontos) this.#estado.escura = false;
			this.#falar(acabou ? `${prontos === total || e.parte === undefined ? "a vila está iluminada" : "o que já há da vila está iluminado"}, por ${r.nome}.${this.#estado.escura && prontos === total ? " Teve obra que ficou pronta depois; mando conferir se ela fez sombra." : ""}` : `${r.nome} clareou uma parte da vila. ${luz.faltam.length === 1 ? "Falta mais uma" : `Faltam mais ${luz.faltam.length}`}.`);
		} else if (e.tipo === "cuidar") {
			(this.#estado.cuidados ??= {})[e.lote!] = this.#agora();
			const campo = this.#vila && loteDe(this.#vila, e.lote!);
			this.#falar(`${r.nome} ${campo?.tipo === "mina" ? "fez um turno na mina" : campo?.tipo === "cercado" ? contarCercado(campo.pedido?.bicho) : campo?.tipo === "bosque" ? "cortou o que cresceu e replantou" : "colheu e plantou de novo"}: ${campo?.nome}.`);
		} else if (e.tipo === "vistoriar") {
			const l = this.#vila && loteDe(this.#vila, e.lote!), antes = this.#estado.vistorias?.[e.lote!]?.erros ?? 0;
			if (l) {
				this.#anotarVistoria(l, d.vistoria ?? { erros: 0, amostra: [] });
				const { erros, vezes } = this.#estado.vistorias![l.id]!;
				if (erros > 0 && vezes === 0) this.#falar(`${r.nome} conferiu ${l.nome}: ainda há ${blocos(erros)} a consertar (${d.vistoria!.amostra[0] ?? "sem detalhe"}). Mando alguém de novo mais tarde.`);
				else if (erros === 0 && antes > 0) this.#falar(`${r.nome} consertou ${l.nome}: está tudo no lugar.`);
				else this.#registrar(`${r.nome} conferiu ${l.nome}: ${erros === 0 ? "tudo no lugar" : `${blocos(erros)} continuam sem sair`}`);
			}
		} else if (e.tipo === "equipar") {
			const falta = r.tem?.semFerro ?? [];
			this.#registrar(falta.length === 0 ? `${r.nome} está equipado, com a armadura toda` : `${r.nome} pegou o que havia; ainda falta: ${falta.map((i) => nomeEmPortugues(i)).join(", ")}`);
		} else if (e.tipo === "morar") {
			const casa = this.#vila && loteDe(this.#vila, e.lote!);
			if (casa && this.#soSemCama(casa)) this.#anotarVistoria(casa, { erros: 0, amostra: [] });
			this.#falar(`${r.nome} agora mora em ${(this.#vila && loteDe(this.#vila, e.lote!)?.nome) ?? "uma casa"}: dorme e renasce lá.`);
		} else if (e.tipo === "arrumar") {
			this.#estado.arrumou = this.#agora();
			if (e.mudanca !== undefined && this.#estado.mudanca) this.#estado.mudanca.feita = true;
			this.#registrar(e.mudanca === undefined ? `${r.nome} arrumou os baús` : `${r.nome} levou o estoque para o armazém`);
		} else if (e.tipo === "dormir") {
			this.#sonoDepoisDe = this.#agora() + SONO_FEITO;
			// A hora que os outros contam ainda é a de antes: sem isto, ele os mandaria deitar outra vez.
			this.#mutirao = undefined;
		}
		else {
			if (e.adiantada) (this.#estado.adiantado ??= []).push({ golem: e.golem, item: e.item!, quantidade: e.quantidade! });
			else this.#chegou.set(e.item!, this.#agora());
			for (const p of this.#estado.pedidos ?? []) if (p.item === e.item) p.quantidade -= e.quantidade!;
			if (this.#estado.pedidos) this.#estado.pedidos = this.#estado.pedidos.filter((p) => p.quantidade > 0);
			this.#registrar(`${r.nome} deixou nos baús o que juntou (o pedido era ${e.quantidade} ${e.item})`);
			// Quem trouxe a madeira do dormitório o ergue, mesmo que antes o tenham tirado dele.
			const abrigo = this.#semAbrigo();
			if (abrigo && /_log$|^cobblestone$/.test(e.item!)) this.#castigos.delete(`${e.golem} erguer ${abrigo.id}`);
		}
		this.#salvar();
	}

	#planejar(d: EntregaDoGolem, r: RetratoDaEquipe): void {
		const { pedido } = this.#estado;
		if (!pedido || !d.relevo) {
			this.#estado.fase = "sem-vila";
			this.#falar("não consegui ver o terreno. Peça a vila de novo.");
			return;
		}
		let { relevo } = d;
		const centro = { x: relevo.x + Math.floor(relevo.largura / 2), y: 0, z: relevo.z + Math.floor(relevo.fundo / 2) };
		const plano = this.#caber(pedido, relevo, { centro, dimensao: r.onde?.dimensao ?? "overworld", madeira: this.#jaCortada(centro) ?? d.madeira });
		const quer = pedido.casas + (pedido.torres ?? 0);
		// Quem disse o lugar quer ali: um pouco menor serve. Sem lugar, só vale quase inteira, e fora de encosta enquanto há outro para olhar.
		const mandou = pedido.perto || pedido.onde, coube = plano.cabem >= quer * (mandou ? 0.5 : QUASE_INTEIRA), sobe = plano.vila ? subida(plano.vila) : 0;
		// No alto da montanha cada viagem por areia, água e bicho desce e sobe tudo de novo: antes, olha o que se conhece lá embaixo.
		const alto = !mandou && (plano.vila?.centro.y ?? 0) > PLANALTO + 10 && (d.planos ?? []).some((p) => p.y <= PLANALTO && [...this.#estado.olhados ?? [], centro].every((o) => Math.hypot(o.x - p.x, o.z - p.z) >= 40));
		if (plano.vila && coube && (mandou || (sobe <= ENCOSTA && !alto))) {
			this.#vila = plano.vila;
			if (plano.cabem < quer) this.#falar(`aqui cabem ${plano.cabem} das ${quer} casas e torres. Faço essas primeiro; dá para pedir mais depois.`);
		} else {
			// Aqui não cabe tudo. Se nenhum outro lugar servir, vale o em que coube mais.
			const valor = plano.cabem / quer - Math.max(0, sobe - ENCOSTA) / 100;
			if (plano.vila && valor > (this.#menor?.valor ?? -Infinity)) this.#menor = { vila: plano.vila, cabem: plano.cabem, relevo, valor };
			const planos = alto ? d.planos!.filter((p) => p.y <= PLANALTO) : d.planos;
			const outro = this.#outroTerreno({ ...d, ...(planos ? { planos } : {}) }, { ...centro, y: r.onde?.y ?? 64 });
			if (outro) {
				if (this.#estado.olhados!.length === 1) this.#falar(`${alto ? "aqui é no alto da montanha, longe de areia, água e bicho" : coube ? "aqui é encosta demais para uma vila" : "aqui não cabe a vila inteira"}. Vou procurar um terreno melhor por perto.`);
				this.#registrar(`${plano.motivo ?? (alto ? `a vila ficaria a ${plano.vila!.centro.y} de altura` : coube ? `a vila subiria ${sobe} blocos` : `cabem só ${plano.cabem} de ${quer}`)}; próximo terreno: (${outro.x} ${outro.z})`);
				return;
			}
			const menor = this.#menor;
			this.#menor = undefined;
			if (!menor) {
				this.#estado.fase = "sem-vila";
				this.#falar(`${plano.motivo}${(this.#estado.olhados?.length ?? 0) > 1 ? `, nem em outros ${this.#estado.olhados!.length - 1} lugares em volta` : ""}. Leve um Golem para outro lugar, ou diga as coordenadas.`);
				return;
			}
			this.#vila = menor.vila;
			relevo = menor.relevo;
			if (menor.cabem < quer) this.#falar(`o terreno daqui é apertado: em vez de ${quer} casas e torres, começo com ${menor.cabem}. Dá para pedir mais depois.`);
		}
		this.#menor = undefined;
		this.#relevo = relevo;
		this.#memoria.guardar("relevo", relevo);
		this.#estado.fase = "erguendo";
		this.#estado.escura = true;
		this.#estado.comecou = this.#agora();
		this.#salvarVila();
		const { x, y, z } = this.#vila.centro;
		this.#falar(`plano pronto: ${this.#lotes().filter((l) => l.tipo === "casa" && !eArmazem(l) && !l.dormitorio).length} casas e torres em volta da praça em (${x} ${y} ${z}), ${this.#contagem()[1]} obras ao todo. Diga "plano" para ver cada lote.`);
	}

	/** Guarda o que não coube e escolhe a ponta da rua que alguém vai olhar. `false`: a rua não tem para onde ir. */
	/** As pontas que valem olhar: sem as que ninguém alcançou no último dia. */
	#pontas(): Pos[] {
		return pontasDaRua(this.#vila!, this.#relevo!).filter((p) => (this.#estado.semCaminho?.[`${p.x},${p.z}`] ?? 0) < this.#agora());
	}
	/** Com obra para todos, a rua não precisa crescer ainda. */
	#temObraParaTodos(): boolean {
		return this.#estado.fase === "erguendo" && this.#lotes().filter((l) => (deFrente(l) || l.solto) && l.estado === "livre").length > this.#equipados().length;
	}
	/** Olhar o fim da rua é passeio: só com cama e comida para todos, e com dia pela frente. Um dia depois do dormitório basta ninguém ter fome: o armazém e a mina não esperam para sempre. */
	#podePassear(): boolean {
		if (this.#temObraParaTodos() || this.#eNoite() === true || this.#faltaParaNoite() < VAI_ANOITECER) return false;
		const equipe = this.#equipados();
		if (equipe.length === 0) return true;
		if (this.#semAbrigo()) return false;
		return (equipe.every((r) => !semCama(r, this.#onde)) && comidaNoEstoque(this.#estoque()) >= COMIDA_DO_PASSEIO)
			|| (this.#agora() - (this.#estado.abrigados ?? this.#estado.comecou ?? 0) >= UM_DIA && equipe.every((r) => (r.corpo?.fome ?? 20) > FOME));
	}
	#crescer(pedidos: { pedido: PedidoDeObra; vezes: number }[]): boolean {
		const { crescer } = this.#estado;
		if (crescer) crescer.pedidos.push(...pedidos);
		else {
			const ponta = this.#pontas()[0];
			if (!ponta) return false;
			this.#estado.crescer = { pedidos, ponta, vistas: [] };
		}
		this.#salvar();
		return true;
	}

	/** Alguém olhou a ponta da rua, ou não chegou lá: a rua vai até onde der e recebe o que esperava. */
	#cresceu(d: Pick<EntregaDoGolem, "relevo">): void {
		const c = this.#estado.crescer;
		delete this.#estado.crescer;
		if (!c || !this.#vila || !this.#relevo || this.#estado.fase === "sem-vila") return;
		if (d.relevo) {
			this.#relevo = juntarRelevos(this.#relevo, d.relevo, areaDaVila(this.#vila, ONDE_HA_POSTE));
			this.#memoria.guardar("relevo", this.#relevo);
			alongarRua(this.#vila, this.#relevo);
		}
		const novas: Lote[] = [], faltam: typeof c.pedidos = [];
		for (const { pedido, vezes } of c.pedidos) {
			let n = 0;
			try {
				for (; n < vezes; n++) novas.push(acrescentar(this.#vila, this.#relevo, pedido));
			} catch (x) {
				if (!(x instanceof VilaInviavel)) throw x;
				faltam.push({ pedido, vezes: vezes - n });
			}
		}
		const vistas = [...c.vistas, `${c.ponta.x},${c.ponta.z}`];
		const ponta = faltam.length === 0 ? undefined : this.#pontas().find((p) => !vistas.includes(`${p.x},${p.z}`));
		if (ponta) this.#estado.crescer = { pedidos: faltam, ponta, vistas };
		const nomes = novas.map((l) => l.nome).join(", ");
		if (nomes) this.#falar(this.#mudou(`a rua cresceu, e coube: ${nomes}.`));
		if (faltam.length > 0 && !ponta) this.#falar("olhei as pontas da rua e não achei terreno para o resto do que você pediu. A vila fica como está.");
		this.#salvarVila();
		this.#salvar();
	}

	/** A maior parte do pedido que cabe neste terreno. As construções vêm da mais importante para a menos. */
	#caber(pedido: PedidoDaVila, relevo: Relevo, { centro, dimensao, madeira }: { centro: Pos; dimensao: string; madeira: string | undefined }): { vila?: Vila; cabem: number; motivo?: string } {
		const { modelo, plantacao } = pedido;
		const simples = casasSimples(pedido), mandou = pedido.onde || pedido.perto;
		let motivo: string | undefined, ingreme: { vila: Vila; cabem: number } | undefined;
		for (const parte of PARTES) for (const todas of pedido.obras ? [pedido.obras, simples] : [simples]) {
			const torres = todas.filter((o) => o.estilo === "torre" && modelo.estilo !== "torre"), casas = todas.filter((o) => !torres.includes(o));
			const n = Math.ceil(casas.length * parte);
			if (parte < 1 && n < MENOR_VILA) continue;
			const estas = [...casas.slice(0, n), ...torres.slice(0, Math.ceil(torres.length * parte))], quase = estas.length >= todas.length * QUASE_INTEIRA;
			if (ingreme && !quase) break;
			try {
				const vila = planejarVila({ centro, dimensao, madeira: modelo.madeira ?? madeira ?? MADEIRA, ...(modelo.estilo ? { estilo: modelo.estilo } : {}), plantacao, uteis: uteisDe(pedido), casas: estas, dormitorio: todas.length >= CASAS_PARA_UTEIS, longe: !mandou && quase }, relevo);
				const sobe = subida(vila);
				if (mandou || !quase || sobe <= ENCOSTA) return { vila, cabem: estas.length };
				// Numa encosta, casas menores ou uma a menos talvez fiquem todas embaixo. Numa serra, não.
				ingreme ??= { vila, cabem: estas.length };
				if (sobe > 2 * ENCOSTA) return ingreme;
			} catch (x) {
				if (!(x instanceof VilaInviavel)) throw x;
				motivo ??= x.message;
			}
		}
		return ingreme ?? { cabem: 0, ...(motivo ? { motivo } : {}) };
	}

	/** O Golem que a pessoa chamou por um nome ou por um número: "golem 1" é o primeiro da lista. */
	#chamado(nome: string): Contato | undefined {
		const n = nome.toLowerCase().replaceAll(" ", "");
		const numero = Number(/^golem(\d{1,2})$/.exec(n)?.[1]);
		return this.#contatos.find((c) => this.#nome(c.id).toLowerCase() === n) ?? this.#contatos[numero - 1];
	}

	/** Onde olhar em seguida. Quem deu coordenadas quer ali. Perto de um Golem, só o que é mesmo perto. */
	#outroTerreno(d: Pick<EntregaDoGolem, "planos">, aqui: Pos): Pos | undefined {
		const s = this.#estado;
		delete s.proximo;
		if (!s.pedido || s.pedido.onde) return undefined;
		const ate = s.pedido.perto ? PASSO_DA_BUSCA : Infinity;
		const olhados = s.olhados ??= [];
		olhados.push(aqui);
		if (olhados.length >= ((this.#menor?.valor ?? 0) >= 0.5 ? TERRENOS_SE_CABE_METADE : TERRENOS)) return undefined;
		const [casa] = olhados;
		const novo = (p: Pos) => Math.hypot(casa!.x - p.x, casa!.z - p.z) <= ate && olhados.every((o) => Math.hypot(o.x - p.x, o.z - p.z) >= 40);
		const emVolta = [1, 2].flatMap((n) => ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const).map(([x, z]) => ({ x: casa!.x + x * n * PASSO_DA_BUSCA, y: casa!.y, z: casa!.z + z * n * PASSO_DA_BUSCA })));
		const p = [...(d.planos ?? []), ...emVolta].find(novo);
		if (p) s.proximo = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
		return s.proximo;
	}

	/** Casa erguida antes de ele saber limpar em volta: volta para a fila, e quem pegar só tira a terra encostada nela. */
	#limparEmVolta(): void {
		if (!this.#vila || !this.#relevo || (this.#estado.fase !== "erguendo" && this.#estado.fase !== "pronta")) return;
		const cheias = this.#lotes().filter((l) => l.tipo === "casa" && l.estado === "pronto" && !l.volta);
		if (cheias.length === 0) return;
		for (const l of cheias) {
			l.volta = true;
			if (voltaDoLote(this.#vila, this.#relevo, l).length < POUCA_TERRA) continue;
			l.estado = "fazendo";
			l.soLimpar = true;
			this.#estado.fase = "erguendo";
			this.#falar(`a ${l.nome} ficou com terra encostada nas paredes: vou mandar limpar em volta.`);
		}
		this.#salvarVila();
		this.#salvar();
	}

	#conferirFim(): void {
		if (this.#estado.fase !== "erguendo" || this.#lotes().some((l) => l.estado !== "pronto")) return;
		// Pronta é a que alguém conferiu de perto, havendo quem saiba.
		if (this.#equipados().some((r) => r.sabe.includes("vistoriar")) && this.#lotes().some((l) => !this.#estado.vistorias?.[l.id] && (this.#falhas.get(`vistoriar ${l.id}`) ?? 0) < DESISTE_DE_VER)) return;
		if (this.#estado.escura) {
			// Sem ninguém que consiga, a vila não fica esperando para sempre.
			if (Math.max(0, ...[...this.#falhas].filter(([k]) => k.startsWith("iluminar ")).map(([, n]) => n)) < 4) return;
			this.#estado.escura = false;
			this.#estado.luzDeNovo = this.#agora() + LUZ_DE_NOVO;
			this.#falar("não consegui terminar de iluminar a vila. Vou mandar tentar de novo daqui a meia hora.");
		}
		this.#estado.fase = "pronta";
		this.#estado.terminou = this.#agora();
		this.#salvar();
		this.#falar(`a vila está pronta: ${this.#contagem()[1]} obras em ${minutos(this.#estado.terminou - (this.#estado.comecou ?? this.#estado.terminou))}${this.#aConsertar() > 0 ? `, com ${this.#consertos()}` : ""}.`);
	}

	/** O que se ergue. */
	#lotes(): Lote[] {
		return this.#vila?.lotes.filter((l) => l.projeto) ?? [];
	}
	#contagem(): [number, number] {
		const todos = this.#lotes();
		return [todos.filter((l) => l.estado === "pronto").length, todos.length];
	}

	// --- entregar -----------------------------------------------------------------

	async #entregarA(c: Contato, r: RetratoDaEquipe, escolha = this.#ordem(c, r) ?? this.#escolher(c, r)): Promise<void> {
		if (!escolha) return;
		const { tarefa, ...resto } = escolha;
		const agora = this.#agora();
		// Quem já anda atrás de lã está onde há ovelha: trazido de volta, ele largava a caça no meio e recebia outro serviço.
		const naLa = tarefa.tipo === "juntar" && tarefa.item === CAMA;
		if (tarefa.tipo !== "olhar" && !naLa && !(tarefa.tipo === "dormir" && tarefa.lugar) && this.#vila && await this.#trazer(c, r)) return;
		// O relógio na chave: se o estado do chefe se perder, ela não repete a de uma entrega antiga.
		const chave = `${agora.toString(36)}.${++this.#estado.feitas}`;
		const e: Entrega = { ...resto, chave, golem: c.id, tipo: tarefa.tipo, texto: tarefa.texto, quando: agora, passos: 0, mudou: agora, ...(tarefa.tipo === "erguer" && tarefa.obra.volta ? { volta: true as const } : {}) };
		// Em disco antes de sair: se o chefe cair agora, ao voltar ele sabe com quem ela está.
		this.#estado.entregas.push(e);
		this.#estado.feitos = [...this.#estado.feitos ?? [], { quando: agora, golem: c.id, oque: this.#oque(e), texto: e.texto, ...(e.porque === undefined ? {} : { porque: e.porque }) }].slice(-MAX_FEITOS);
		if (e.tipo === "erguer") delete this.#estado.guardadas?.[c.id];
		if (e.mudanca !== undefined) this.#estado.mudanca = { lote: e.mudanca, vezes: this.#mudancas(e.mudanca) + 1, quando: agora };
		const lote = e.lote === undefined ? undefined : loteDe(this.#vila!, e.lote);
		if (lote?.estado === "livre") {
			lote.estado = "fazendo";
			this.#salvarVila();
		}
		this.#salvar();
		const motivo = e.porque || this.#motivo(tarefa);
		this.#avisar(this.#oque(e), `${r.nome} fica com: ${tarefa.texto}${motivo ? ` (${motivo})` : ""}`, SEMPRE_CONTA.has(e.tipo) || (lote !== undefined && eArmazem(lote)));
		try {
			await c.entregar({ ...tarefa, chave } as TarefaDeEquipe);
		} catch (x) {
			this.#registrar(`entrega para ${r.nome}: ${(x as Error).message}`);
			// Ele leu e recusou: mandar o mesmo daqui a dez segundos daria no mesmo, para sempre. Sem contato, pode ter chegado ou não, e o próximo retrato diz.
			if (!(x instanceof SemContato)) this.#devolver(e, `${r.nome} recusou: ${(x as Error).message}`);
		}
	}

	/** Está longe da vila, e há outro Golem lá: vai até ele com /tp antes de receber trabalho. */
	async #trazer(c: Contato, r: RetratoDaEquipe): Promise<boolean> {
		const vila = this.#vila!;
		const longe = (o: RetratoDaEquipe["onde"]) => (!o || o.dimensao !== vila.dimensao ? Infinity : Math.hypot(o.x - vila.centro.x, o.z - vila.centro.z));
		if (!r.onde || longe(r.onde) < LONGE || this.donos.length === 0 || (this.#trazidos.get(c.id) ?? 0) > this.#agora()) return false;
		const la = this.#contatos.find((o) => o !== c && longe(this.#respondeu(o.id)?.onde) < LONGE);
		if (!la) return false;
		this.#trazidos.set(c.id, this.#agora() + CHAMAR_DE_NOVO);
		this.#registrar(`${r.nome} está longe da vila: vai até ${this.#nome(la.id)}`);
		return c.pedir(this.donos[0]!, `dá tp no ${this.#nome(la.id)}`).then(() => true, () => false);
	}

	/** Quem foi longe buscar a madeira da obra e já a tem, na mochila ou nos baús, volta com /tp até um colega que esteja nela. */
	async #voltarComMaterial(): Promise<void> {
		const vila = this.#vila;
		if (!vila || this.donos.length === 0) return;
		for (const e of this.#estado.entregas.filter((x) => x.tipo === "erguer")) {
			const c = this.#contatos.find((x) => x.id === e.golem), r = c && this.#respondeu(c.id), l = loteDe(vila, e.lote!);
			// Com a madeira toda, ele pode estar a caminho da areia: chamado, faria a mesma viagem outra vez.
			if (!c || !r?.onde || !l || r.pausado || r.posto || r.fechado || (r.busca && !HA_EM_CASA.test(r.busca)) || this.#exposto(r) || (this.#trazidos.get(c.id) ?? 0) > this.#agora()) continue;
			const longe = (o: RetratoDaEquipe["onde"]) => (!o || o.dimensao !== vila.dimensao ? Infinity : Math.hypot(o.x - l.area.x - l.area.largura / 2, o.z - l.area.z - l.area.fundo / 2));
			// Já está pegando o resto nos baús: chamado dali, ele faria o mesmo caminho outra vez.
			if (/ baú\b/.test(r.atividade)) continue;
			const { toras } = this.#materialQueFalta(l), madeira = l.pedido?.madeira ?? vila.madeira;
			if (toras === 0 || longe(r.onde) <= VOLTA_DE_TP || longe(r.onde) === Infinity || emToras([...Object.entries(r.leva ?? {}), ...Object.entries(this.#estoque())], madeira) < toras + FOLGA_DE_TORAS) continue;
			const la = this.#contatos.find((o) => { const x = this.#respondeu(o.id); return o !== c && x?.onde && longe(x.onde) < PERTO_DO_CENTRO && Math.abs(x.onde.y - vila.centro.y) < FUNDO; });
			if (!la) continue;
			this.#trazidos.set(c.id, this.#agora() + CHAMAR_DE_NOVO);
			this.#registrar(`${r.nome} já tem a madeira para ${l.nome} e está longe: vai até ${this.#nome(la.id)}`);
			await c.pedir(this.donos[0]!, `dá tp no ${this.#nome(la.id)}`).catch(() => undefined);
		}
	}

	/** Clareou: o que cada um cavou de noite vai para os baús antes de qualquer outra coisa. Quem ergue tem o material na mochila, e volta direto à obra. */
	async #aoClarear(): Promise<void> {
		for (const c of this.#contatos) {
			const r = this.#respondeu(c.id);
			if (r && this.#exposto(r)) this.#daNoite.add(c.id);
			if (r?.hora?.noite !== false || r.posto || !this.#daNoite.delete(c.id) || !this.#vila || !this.#relevo || r.pausado) continue;
			const dele = this.#estado.entregas.find((e) => e.golem === c.id), leva = r.leva ?? {};
			// Já tem quase tudo o que foi buscar: ele mesmo leva, com o resto junto.
			if (dele ? dele.tipo !== "juntar" || ((leva[dele.item!] ?? 0) + (dele.item === LINGOTE ? leva.raw_iron ?? 0 : 0)) * 2 >= dele.quantidade! : !r.livre) continue;
			const abrigo = this.#semAbrigo();
			const fecha = abrigo && !this.#estado.entregas.some((e) => e.lote === abrigo.id) && emToras(Object.entries(leva), this.#vila.madeira) >= TORAS_PARA_FECHAR ? this.#fazer(c, r, `erguer ${abrigo.id}`) : undefined;
			const cavou = Object.entries(leva).reduce((s, [i, n]) => s + (DA_NOITE.test(i) ? n : 0), 0), baus = this.#baus();
			const primeiro = typeof fecha === "object" ? fecha : cavou >= VALE_A_IDA && baus.length > 0 && r.sabe.includes("arrumar") ? this.#arrumar(baus, true) : undefined;
			if (!primeiro) continue;
			if (dele) {
				this.#devolver(dele, "clareou", false);
				await c.soltar(dele.chave).catch(() => undefined);
			}
			await this.#entregarA(c, r, primeiro);
		}
	}
	/** O dormitório que ainda não está de pé. Até lá, tudo o que não é cama, ferramenta e comida é para ele. */
	#semAbrigo(): Lote | undefined { return this.#lotes().find((l) => l.dormitorio && l.estado !== "pronto"); }
	/** Enquanto não há casa nenhuma, a que dá menos trabalho, com a terra contada: num morro a mais perto levou um dia inteiro só de terra. */
	#primeiraCasa(): number | undefined {
		const vila = this.#vila!, relevo = this.#relevo!, casas = this.#lotes().filter((l) => l.tipo === "casa" && !l.dormitorio && !eArmazem(l) && l.projeto);
		if (casas.some((l) => l.estado !== "livre")) return undefined;
		const chave = `${this.#estado.vila} ${casas.map((l) => l.id)}`;
		if (this.#primeira?.chave === chave) return this.#primeira.id;
		const trabalho = (l: Lote) => {
			const { x, z, largura, fundo } = l.area;
			let terra = (l.alicerce?.length ?? 0) + voltaDoLote(vila, relevo, l).length;
			for (let i = 0; i < largura * fundo; i++) terra += Math.max(0, (colunaEm(relevo, x + i % largura, z + Math.floor(i / largura))?.y ?? l.y) - l.y);
			return terra + l.projeto!.blocos.length;
		};
		const id = casas.map((l) => ({ id: l.id, n: trabalho(l) })).sort((a, b) => a.n - b.n || a.id - b.id)[0]?.id;
		this.#primeira = { chave, id };
		return id;
	}
	/** O armazém que já faz falta e ainda não está de pé. */
	#semArmazem(): Lote | undefined {
		const l = this.#lotes().find((x) => eArmazem(x) && x.estado !== "pronto");
		if (!l || l.estado === "fazendo" || !this.#lotes().some((x) => x.dormitorio)) return l;
		const casas = this.#lotes().filter((x) => x.tipo === "casa" && !x.dormitorio && !eArmazem(x));
		const pilhas = Object.values(this.#estoque()).reduce((s, n) => s + Math.ceil(n / 64), 0);
		return pilhas >= BAUS_CHEIOS || casas.filter((x) => x.estado === "pronto").length >= Math.min(CASAS_ANTES_DO_ARMAZEM, casas.length) ? l : undefined;
	}
	/** Os baús da equipe: os do armazém e da praça, e os que o dormitório tiver. */
	#baus(): LugarDeBau[] {
		const lugares = lugaresDoEstoque(this.#vila!, this.#relevo!);
		// Os do dormitório, e onde ainda cabem outros debaixo do teto dele: na praça é o mato, e só vai para lá o que não couber.
		const dele = this.#lotes().filter((l) => l.dormitorio && l.estado === "pronto").flatMap((l) => [...bausDoProjeto(l.projeto!), ...vagasDeBau(l.projeto!, Math.max(4, this.#contatos.length))].map((b) => deslocarBau(b, l.origem!)));
		const novos = dele.filter((d) => !lugares.some((p) => p.x === d.x && p.y === d.y && p.z === d.z));
		return this.#lotes().some((l) => eArmazem(l) && l.estado === "pronto") ? [...lugares, ...novos] : [...novos, ...lugares];
	}
	readonly #bausQueSabem = new Map<string, string>();
	/** Quem saiu antes de o dormitório ou o armazém ficar de pé ainda voltaria com tudo para a praça: diz a cada um onde é agora. */
	async #contarDosBaus(): Promise<void> {
		if (!this.#vila || !this.#relevo) return;
		const ondeE = `${this.#estado.vila} ${this.#lotes().filter((l) => (l.dormitorio || eArmazem(l)) && l.estado === "pronto").map((l) => l.id)}`;
		await Promise.all(this.#contatos.map(async (c) => {
			if (!c.mudarBaus || !this.#presentes.has(c.id) || this.#bausQueSabem.get(c.id) === ondeE) return;
			try {
				await c.mudarBaus(this.#baus());
				this.#bausQueSabem.set(c.id, ondeE);
			} catch { /* na próxima volta */ }
		}));
	}
	/** O lote que espera por este Golem. */
	#guardada(golem: string): number | undefined {
		const g = this.#estado.guardadas?.[golem];
		return g && g.ate > this.#agora() ? g.lote : undefined;
	}

	/** A obra que este Golem pode pegar agora. */
	#proximoLote(c: Contato, r: RetratoDaEquipe, soLimpar = false): Lote | undefined {
		const vila = this.#vila;
		if (this.#estado.fase !== "erguendo" || !vila || !r.sabe.includes("erguer")) return undefined;
		const comAlguem = this.#estado.entregas.flatMap((e) => (e.lote === undefined ? [] : loteDe(vila, e.lote) ?? []));
		const longe = (l: Lote) => (r.onde ? Math.hypot(l.area.x + l.area.largura / 2 - r.onde.x, l.area.z + l.area.fundo / 2 - r.onde.z) : 0);
		// Primeiro o que alguém largou no meio; depois as casas e a plantação. A praça e as ruas, quando não há mais andaime por perto:
		// o trecho com tudo pronto dos lados vai logo, senão as casas passam horas soltas no mato.
		const sua = this.#guardada(c.id);
		// Uma resposta que não veio nesta volta não é queda: a obra ainda é dele.
		const dosOutros = new Set(this.#contatos.flatMap((o) => (o === c || this.#caidos.has(o.id) ? [] : this.#guardada(o.id) ?? [])));
		// Ao lado da obra de quem foi se equipar, só sem outra: ela trancaria a dele na volta.
		const guardados = this.#lotes().filter((l) => dosOutros.has(l.id));
		const aoLado = (l: Lote) => Number(guardados.some((o) => seAtrapalham(l, o)));
		const armazem = this.#semArmazem()?.id, primeira = this.#prepara(r) ? this.#primeiraCasa() : undefined;
		const vez = (l: Lote) => {
			if (l.id === sua) return -2;
			if (this.#prepara(r) && l.dormitorio) return -1.5;
			if (this.#prepara(r) && l.id === armazem) return -1;
			if (l.estado === "fazendo") return 0;
			const pedido = [...this.#estado.primeiro ?? [], ...this.#estado.depois ?? []].indexOf(l.id);
			if (pedido >= 0) return 0.1 + pedido / 1000;
			if (!deFrente(l) && !l.solto) {
				const lados = vila.lotes.filter((o) => deFrente(o) && seAtrapalham(l, o));
				return l.tipo !== "buraco" && lados.length > 0 && lados.every((o) => o.estado === "pronto") ? 0.9 : 2;
			}
			if (this.#prepara(r) && eArmazem(l)) return 1.5;
			if (l.id === primeira) return 0.6;
			// O trigo cresce enquanto o resto sobe, e o armazém guarda o que os outros trazem.
			// Os bichos só vêm com trigo nos baús, e a mina serve à vila já de pé: os dois esperam as casas.
			return !this.#prepara(r) ? 1 : l.tipo === "plantacao" ? 0.5 : l.tipo === "cercado" || l.tipo === "mina" ? 1.2 : 1;
		};
		return this.#lotes().filter((l) => l.estado !== "pronto" && (!soLimpar || l.soLimpar) && !dosOutros.has(l.id) && !this.#exposto(r, l, l.dormitorio ? 0 : JA_ESCURECE) && !comAlguem.some((o) => o.id === l.id || seAtrapalham(l, o)) && !this.#castigado(c.id, `erguer ${l.id}`))
			.sort((a, b) => vez(a) - vez(b) || aoLado(a) - aoLado(b) || longe(a) - longe(b) || a.id - b.id)[0];
	}

	/** Os lugares de cama na ordem dele: cada um começa por um, para dois não disputarem o mesmo. */
	#camasPara(c: Contato): Pos[] {
		// Cama com dono não é lugar para a dele.
		const dos = this.#contatos.flatMap((o) => (o === c ? [] : this.#respondeu(o.id)?.tem?.cama ?? []));
		const lugares = this.#dormitorio().filter((p) => !dos.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 1));
		const vez = this.#contatos.indexOf(c) % Math.max(1, lugares.length);
		return [...lugares.slice(vez), ...lugares.slice(0, vez)].slice(0, MAX_CAMAS);
	}

	/** O que já há nos baús para ele: ferramentas, armadura e cama. */
	#equiparPara(c: Contato, r: RetratoDaEquipe, sobrando?: boolean): Escolha | undefined {
		const seu = this.#paraEquipar(c, r, sobrando);
		const camas = seu?.cama ? this.#camasPara(c) : [];
		if (!seu || (seu.itens.length === 0 && camas.length === 0)) return undefined;
		return { itens: seu.itens, cama: camas.length > 0, tarefa: { tipo: "equipar", texto: "me equipar para a vila", itens: seu.itens, camas, ...(camas.length > 0 && this.#onde.deOutro!(r) ? { nova: true } : {}), vila: this.#cercas() } };
	}
	/** O que falta à equipe e ele pode ir buscar. */
	#juntarPara(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const baus = r.sabe.includes("juntar") ? this.#baus() : [];
		const falta = baus.length > 0 ? this.#falta(c) : undefined;
		return falta && this.#juntar(falta, baus, c);
	}
	/** Os colegas que já estão atrás de cama. */
	#atrasDeLa(c: Contato): { golem: string; quantidade?: number }[] {
		return [...this.#estado.entregas, ...this.#estado.adiantado ?? []].filter((e) => e.item === CAMA && e.golem !== c.id);
	}
	/** Achar doze lãs a tempo é sorte demais para um só: enquanto faltarem duas camas, um segundo procura do outro lado e, já com plano, um terceiro. */
	#segundaLa(c: Contato): Falta | undefined {
		const eles = this.#atrasDeLa(c);
		if (eles.length === 0 || eles.length >= (this.#vila ? CACADORES_DE_LA : 2) || this.#equipados().length < EQUIPE_COM_DOIS_NA_LA || !this.#abrigoAndando(c) || this.#eNoite() === true || this.#faltaParaNoite() < DA_PARA_BUSCAR_LA || (this.#chegou.get(CAMA) ?? -Infinity) + MAIS_FERRO > this.#agora() || this.#castigado(c.id, `juntar ${CAMA}`) || this.#noEscuro(c, CAMA)) return undefined;
		const leva = eles.flatMap((um) => Object.entries(this.#respondeu(um.golem)?.leva ?? {})).reduce((n, [i, q]) => n + (i.endsWith("_bed") ? q : i.endsWith("_wool") ? q / 3 : 0), 0);
		const faltam = this.#equipados().filter((r) => !r.tem?.cama && !r.tem?.camaNaMao).length - camasNoEstoque(this.#estoque()) - Math.floor(leva);
		return faltam >= 2 ? { item: CAMA, quantidade: Math.min(eles[0]!.quantidade!, faltam) } : undefined;
	}
	/** Já há plano sem teto por começar: o dormitório está de pé ou nas mãos de alguém. Antes do plano, ainda não há o que erguer. */
	#abrigoAndando(c: Contato): boolean {
		const abrigo = this.#semAbrigo();
		return !abrigo || this.#estado.entregas.some((e) => e.lote === abrigo.id && e.golem !== c.id);
	}
	/** Para que lado mandar mais um: o contrário de onde os outros estão. No começo estão todos juntos, e quem procura sozinho começa pelo leste. */
	#rumoDaLa(c: Contato): { rumo?: Pos } {
		const eu = this.#respondeu(c.id)?.onde, de = this.#vila?.centro ?? eu, las = this.#atrasDeLa(c).flatMap((e) => this.#respondeu(e.golem)?.onde ?? []);
		if (!de || las.length === 0) return {};
		const lados = las.map((la) => { const x = la.x - de.x, z = la.z - de.z, n = Math.hypot(x, z); return n < 24 ? [1, 0] as const : [x / n, z / n] as const; });
		const x = lados.reduce((s, [a]) => s + a, 0), z = lados.reduce((s, [, b]) => s + b, 0), n = Math.hypot(x, z);
		// Um para cada lado oposto: sobra o través.
		const [dx, dz] = n < 0.5 ? [-lados[0]![1], lados[0]![0]] : [x / n, z / n];
		return { rumo: { x: Math.round(de.x - dx * RUMO_DA_LA), y: Math.round(de.y), z: Math.round(de.z - dz * RUMO_DA_LA) } };
	}
	#juntar(falta: Falta, baus: LugarDeBau[], c?: Contato): Escolha {
		const { item } = falta, quantidade = Math.ceil(falta.quantidade);
		return { item, quantidade, tarefa: { tipo: "juntar", texto: textoDeJuntar(falta), item, quantidade, baus, ...this.#longe(item), ...trazerJunto(item, this.#longe(item).longe === true, this.#materias()), ...(c && item === CAMA ? this.#rumoDaLa(c) : {}), vila: this.#cercas() } };
	}

	/** Quando mandou, pela última vez, tirar os baús do mato. */
	#mudouBau = -Infinity;
	/** A mochila cheia não pega mais nada do chão, e baú bagunçado ninguém acha nada. `sempre`: ele não tem mais o que fazer. */
	#arrumarPara(c: Contato, r: RetratoDaEquipe, sempre = false): Escolha | undefined {
		const baus = this.#prepara(r) && r.sabe.includes("arrumar") ? this.#baus() : [];
		if (baus.length === 0 || this.#castigado(c.id, "arrumar ")) return undefined;
		const cheio = (r.tem?.pilhas ?? 0) >= PILHAS_PARA_ESVAZIAR;
		const ultima = this.#estado.arrumou ?? this.#estado.comecou ?? 0;
		const hora = this.#agora() - ultima > ARRUMAR_DE_NOVO && !this.#estado.entregas.some((e) => e.tipo === "arrumar");
		// Acabou de arrumar e a mochila continua cheia: é coisa que fica com ele, e ir de novo não mudaria nada.
		const jaFoi = this.#estado.feitos?.findLast((f) => f.golem === c.id && f.oque === "arrumar " && f.fim === "pronto");
		// Baú no mato, já havendo teto: não espera a hora de arrumar, só que os colegas acabem de pegar nele o que vestem e a cama.
		const mato = (r.tem?.relento ?? 0) > 0 && this.#eNoite() !== true && this.#lotes().some((l) => (l.dormitorio || eArmazem(l)) && l.estado === "pronto")
			&& this.#agora() - this.#mudouBau > MUDAR_BAU_DE_NOVO && !this.#estado.entregas.some((e) => e.tipo === "arrumar" || e.tipo === "equipar")
			&& !this.#contatos.some((o) => { const x = o === c ? undefined : this.#respondeu(o.id); return x && this.#equiparPara(o, x); })
			// Mudar baú de lugar não ergue nada: antes, alguém vai para a obra que espera.
			&& (this.#erguendo().length > 0 || !this.#proximoLote(c, r));
		if (!mato && !(cheio && this.#agora() - (jaFoi?.acabou ?? -Infinity) > ARRUMAR_DE_NOVO / 2) && !(hora && sempre)) return undefined;
		if (mato) this.#mudouBau = this.#agora();
		return this.#arrumar(baus, false, mato);
	}
	#mudancas(lote: number): number {
		const { mudanca } = this.#estado;
		return mudanca?.lote === lote ? mudanca.vezes : 0;
	}
	/** O armazém ficou de pé: o que estava nos baús do dormitório vai todo para lá, uma vez. A cama que falta vem antes. */
	#mudancaPara(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const armazem = this.#lotes().find((l) => eArmazem(l) && l.estado === "pronto"), { mudanca, entregas } = this.#estado;
		if (!armazem || !this.#prepara(r) || !r.sabe.includes("arrumar") || this.#castigado(c.id, "arrumar ") || this.#eNoite() === true) return undefined;
		if (mudanca?.lote === armazem.id && (mudanca.feita || mudanca.vezes >= MUDANCAS || this.#agora() - mudanca.quando < MUDAR_BAU_DE_NOVO)) return undefined;
		if (entregas.some((e) => e.tipo === "arrumar") || !Object.values(this.#estoque()).some((n) => n > 0)) return undefined;
		if (entregas.every((e) => e.item !== CAMA) && this.#juntarPara(c, r)?.item === CAMA) return undefined;
		return { mudanca: armazem.id, tarefa: { tipo: "arrumar", texto: "levar as coisas do dormitório para o armazém", baus: this.#baus(), vila: this.#cercas() } };
	}
	#arrumar(baus: LugarDeBau[], soEsvaziar = false, mato = false): Escolha {
		return { tarefa: { tipo: "arrumar", texto: mato ? "tirar os baús do mato e arrumar tudo" : soEsvaziar ? "deixar nos baús o que juntou de noite" : "esvaziar a mochila e arrumar os baús", baus, ...(soEsvaziar ? { soEsvaziar } : {}), vila: this.#cercas() } };
	}

	/** Nada mais a fazer: baús em ordem, um turno na mina, e o que mais se gasta não pode faltar. */
	#deSobra(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const seu = this.#equiparPara(c, r, true) ?? this.#arrumarPara(c, r, true) ?? this.#vistoriaPara(c, r, true) ?? this.#campoPara(c, r, DE_SOBRA);
		if (seu || !this.#prepara(r) || !r.sabe.includes("juntar")) return seu;
		const estoque = this.#estoque(), agora = this.#agora();
		const tem = ({ item, quantidade }: Falta) => (estoque[item] ?? 0) / quantidade;
		// Com tudo em dia, o que há menos ainda rende: ninguém fica olhando os outros até a IA reparar.
		const reserva = [...RESERVA, { item: `${this.#vila!.madeira}_log`, quantidade: MADEIRA_DE_RESERVA }];
		const falta = [...reserva.filter((f) => tem(f) < 0.5), ...reserva.filter((f) => tem(f) >= 0.5 && tem(f) < FARTURA).sort((a, b) => tem(a) - tem(b))].find(({ item }) => (this.#chegou.get(item) ?? -Infinity) + BUSCAR_DE_NOVO < agora
			&& !this.#estado.entregas.some((e) => e.item === item || (e.tipo === "erguer" && this.#respondeu(e.golem)?.busca === item)) && !this.#castigado(c.id, `juntar ${item}`) && !this.#noEscuro(c, item));
		const baus = falta ? this.#baus() : [];
		return falta && baus.length > 0 ? this.#juntar({ item: falta.item, quantidade: Math.max(Math.ceil(falta.quantidade / 2), falta.quantidade - (estoque[falta.item] ?? 0)) }, baus) : undefined;
	}

	/** De noite, sem armadura: o que se faz debaixo da terra ou junto dos baús. */
	#deNoite(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const seu = this.#equiparPara(c, r) ?? this.#juntarPara(c, r);
		if (seu) return seu;
		const lote = this.#cabeMaisUm(r) ? this.#proximoLote(c, r) : undefined;
		if (lote) return { lote: lote.id, tarefa: { ...this.#obra(lote), vila: this.#cercas() } };
		return this.#campoPara(c, r, DE_SOBRA) ?? this.#debaixoDaTerra(c, r);
	}
	#debaixoDaTerra(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		if (!this.#prepara(r) || !r.sabe.includes("juntar")) return undefined;
		const estoque = this.#estoque(), baus = this.#baus();
		// Quem volta da lã de noite retoma o ferro: com um só na mina, a equipe passava o dia seguinte sem armadura.
		const naMina = this.#estado.entregas.filter((e) => e.item === LINGOTE && e.golem !== c.id), equipe = this.#equipados();
		const ferro = naMina.length < Math.floor(equipe.length / 2) ? ferroDe(equipe.flatMap((x) => x.tem?.semFerro ?? [])) - naMina.reduce((n, e) => n + e.quantidade!, 0) : 0;
		const falta = [{ item: "coal", quantidade: 32, chega: CARVAO }, { item: LINGOTE, quantidade: 12, chega: ferro }, { item: "cobblestone", quantidade: 64, chega: MUITA_PEDRA }, { item: LINGOTE, quantidade: 12, chega: JA_CHEGA }]
			.find(({ item, chega }) => (estoque[item] ?? 0) < chega && !this.#castigado(c.id, `juntar ${item}`) && (item !== "coal" || !this.#estado.entregas.some((e) => e.item === item)));
		return falta && baus.length > 0 ? this.#juntar({ item: falta.item, quantidade: falta.quantidade }, baus) : undefined;
	}

	/** Achar o terreno leva minutos, e o primeiro dia tem dez: os outros já juntam o que toda vila pede. Fica na mochila até haver baú. */
	#adiantar(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		if (!this.#prepara(r) || !r.sabe.includes("juntar")) return undefined;
		const semCama = this.#equipados().filter((x) => !x.tem?.cama && !x.tem?.camaNaMao).length;
		const dois = this.#equipados().length >= EQUIPE_COM_DOIS_NA_LA && semCama >= 2;
		const toras = { item: TORA, quantidade: ANTES_DO_PLANO.toras }, comida = { item: COMIDA, quantidade: ANTES_DO_PLANO.comida };
		// O segundo atrás de lã sai da madeira, e não da comida.
		const falta = this.#segundaLa(c) ?? [{ item: CAMA, quantidade: semCama }, ...(dois ? [comida, toras] : [toras, comida]), { item: "cobblestone", quantidade: ANTES_DO_PLANO.pedra },
			// Terreno difícil leva cinco minutos: sem isto, quem já trouxe madeira e pedra ficava parado, e a armadura começa por aqui.
			{ item: "coal", quantidade: ANTES_DO_PLANO.carvao }, { item: LINGOTE, quantidade: ANTES_DO_PLANO.ferro }]
			.find(({ item, quantidade }) => quantidade > 0 && ![...this.#estado.entregas, ...this.#estado.adiantado ?? []].some((e) => e.item === item) && !this.#castigado(c.id, `juntar ${item}`) && !(semArmadura(r) && this.#eNoite() === true && soDeDia(item, {})));
		if (!falta) return undefined;
		return { ...falta, adiantada: true, tarefa: { tipo: "juntar", texto: textoDeJuntar(falta), ...falta, baus: [], ...(falta.item === CAMA ? this.#rumoDaLa(c) : {}) } };
	}
	/** Saiu o plano: quem adiantava cama ou pedra segue com ela, agora com baú onde deixar; os outros recebem obra, com o que juntaram na mochila. */
	async #depoisDoPlano(): Promise<void> {
		const { fase } = this.#estado;
		const adiantadas = this.#estado.entregas.filter((e) => e.adiantada), prontas = fase === "olhando" ? [] : this.#estado.adiantado ?? [];
		if (adiantadas.length + prontas.length === 0) return;
		const livre = (c: Contato) => this.#respondeu(c.id)?.livre === true && !this.#estado.entregas.some((e) => e.golem === c.id);
		// Falta alguém para olhar o terreno: isso vem antes.
		const largar = fase !== "olhando" ? adiantadas.filter((e) => { const r = this.#respondeu(e.golem); return !r || !this.#exposto(r); }) : this.#estado.entregas.some((e) => e.tipo === "olhar") || this.#contatos.some(livre) ? [] : adiantadas.slice(-1);
		for (const e of largar) {
			const c = this.#contatos.find((x) => x.id === e.golem), r = c && this.#respondeu(c.id);
			if (!c || !r) continue;
			this.#devolver(e, fase === "olhando" ? "falta quem olhe o terreno" : "saiu o plano", false);
			await c.soltar(e.chave).catch(() => undefined);
			if (fase !== "olhando") prontas.push({ golem: e.golem, item: e.item!, quantidade: e.quantidade! });
		}
		if (fase === "olhando") return;
		delete this.#estado.adiantado;
		if (fase !== "erguendo" || !this.#vila || !this.#relevo) return;
		for (const { golem, item, quantidade } of prontas) {
			const c = this.#contatos.find((x) => x.id === golem), r = c && this.#respondeu(c.id);
			if (c && r && item !== COMIDA && !this.#estado.entregas.some((e) => e.golem === golem)) await this.#entregarA(c, r, this.#juntar({ item: item === TORA ? `${this.#vila.madeira}_log` : item, quantidade }, this.#baus()));
		}
	}

	/** A árvore que quem adiantava as toras já está cortando. Se a vila mudou de lugar, aquela árvore ficou longe: vale a de lá. */
	#jaCortada(centro: Pos): string | undefined {
		const [primeiro] = this.#estado.olhados ?? [];
		if (primeiro && Math.hypot(primeiro.x - centro.x, primeiro.z - centro.z) > PRACA_MUDOU) return undefined;
		const quem = [...this.#estado.entregas.filter((e) => e.adiantada), ...this.#estado.adiantado ?? []].find((e) => e.item === TORA)?.golem;
		const leva = Object.entries((quem === undefined ? undefined : this.#respondeu(quem))?.leva ?? {}).filter(([i, n]) => i.endsWith("_log") && n >= TORAS_QUE_DECIDEM);
		return leva.sort((a, b) => b[1] - a[1])[0]?.[0].replace(/_log$/, "");
	}

	/** O que ele receberia se não estivesse com isto nas mãos. */
	#seLivre(c: Contato, r: RetratoDaEquipe, dele: Entrega): Escolha | undefined {
		const { entregas } = this.#estado;
		this.#estado.entregas = entregas.filter((e) => e !== dele);
		try {
			return this.#escolher(c, r);
		} finally {
			this.#estado.entregas = entregas;
		}
	}

	#escolher(c: Contato, r: RetratoDaEquipe): Escolha | undefined {
		const { fase, pedido, entregas } = this.#estado;
		if (fase === "olhando" && pedido) {
			if (entregas.some((e) => e.tipo === "olhar")) return this.#adiantar(c, r);
			if (!r.onde || !r.sabe.includes("olhar") || this.#castigado(c.id, "olhar ")) return undefined;
			const perto = pedido.perto === undefined ? undefined : this.#chamado(pedido.perto);
			if (perto && perto !== c && this.#respondeu(perto.id)) return undefined;
			const centro = this.#estado.proximo ?? (pedido.onde ? { x: pedido.onde.x, y: pedido.onde.y ?? r.onde.y, z: pedido.onde.z } : { x: r.onde.x, y: r.onde.y, z: r.onde.z });
			return { tarefa: { tipo: "olhar", texto: "olhar o terreno da vila", centro, raio: pedido.casas + (pedido.torres ?? 0) > VILA_GRANDE ? RAIO_MAXIMO : raioDaVila(pedido.casas + (pedido.torres ?? 0) + 2 + uteisDe(pedido).length, maiorDe(pedido)) } };
		}
		if (!this.#vila || !this.#relevo) return undefined;
		const { crescer } = this.#estado;
		if (crescer && (fase === "erguendo" || fase === "pronta") && r.sabe.includes("olhar") && !entregas.some((e) => e.tipo === "olhar") && !this.#castigado(c.id, "olhar ") && this.#podePassear())
			return { tarefa: { tipo: "olhar", texto: "olhar o terreno no fim da rua", centro: crescer.ponta, raio: RAIO_DA_PONTA } };
		// Vila pronta também tem trigo para colher, e gente que come e gasta ferramenta.
		if (fase === "pronta") return this.#casaPara(c, r) ?? this.#mudancaPara(c, r) ?? this.#arrumarPara(c, r) ?? this.#campoPara(c, r) ?? (this.#prepara(r) ? this.#equiparPara(c, r) : undefined) ?? this.#luzPara(c, r, true) ?? this.#rondaPara(c, r) ?? this.#vistoriaPara(c, r) ?? (this.#prepara(r) ? this.#juntarPara(c, r) : undefined) ?? this.#deSobra(c, r);
		if (fase !== "erguendo") return undefined;
		if (this.#prepara(r) && this.#exposto(r)) return this.#deNoite(c, r);
		const vila = this.#vila;
		const darLote = (l: Lote | undefined) => l && { lote: l.id, tarefa: { ...this.#obra(l), vila: this.#cercas() } };
		const erguer = darLote(this.#proximoLote(c, r));
		if (this.#prepara(r)) {
			// A cama da casa já está feita: quem ainda não tinha uma não precisa de outra.
			const equipar = this.#casaPara(c, r) ?? this.#equiparPara(c, r);
			if (equipar) return equipar;
			// O dormitório vem antes de tudo: é o único lugar em que a primeira noite não mata ninguém.
			if (erguer && (erguer.lote === this.#guardada(c.id) || loteDe(vila, erguer.lote)!.dormitorio)) return erguer;
			const falta = this.#juntarPara(c, r);
			const ninguemErgue = this.#erguendo().length === 0, alguemBusca = entregas.some((e) => e.tipo === "juntar");
			// O campo que falta para todos comerem vem antes de mais uma caçada; com o baú vazio ou alguém com fome, não. O próximo livre caça.
			if (erguer && ninguemErgue && falta?.item === COMIDA && loteDe(vila, erguer.lote)!.tipo === "plantacao" && this.#soFaltaCampo() && comidaNoEstoque(this.#estoque()) > 0 && !this.#equipados().some((x) => (x.corpo?.fome ?? 20) <= FOME)) return erguer;
			// Falta cama, e a noite não passa para ninguém: antes de arrumar baú e de abrir outra obra. O segundo só vai com alguém já erguendo.
			const quantos = falta?.item === CAMA ? this.#atrasDeLa(c).length : 0, teto = this.#semAbrigo();
			// Sem a madeira dele, o dormitório não fecha a tempo, e as camas ficam sem teto: o terceiro só vai depois dela.
			const semMaterial = quantos > 1 && teto && !entregas.some((e) => e.tipo === "juntar" && this.#deMaterial(e)) ? this.#materialPara(c, r, [teto]) : undefined;
			if (semMaterial) return semMaterial;
			// Com teto e obra à espera, dois atrás de lã chegam.
			const demais = quantos > 1 && !teto && erguer !== undefined;
			if (falta?.item === CAMA && (r.tem?.pilhas ?? 0) < PILHAS_PARA_ESVAZIAR && !demais && !(erguer && ninguemErgue && quantos > 0)) return falta;
			const cheia = (falta?.item === CAMA ? undefined : this.#mudancaPara(c, r)) ?? this.#arrumarPara(c, r);
			if (cheia) return cheia;
			// Cama, comida e o que um dono pediu ainda vêm antes; o campo, o ferro e as casas esperam estes dois minutos.
			const passaNaFrente = falta?.item === COMIDA || this.#estado.pedidos?.some((p) => p.item === falta?.item);
			const claro = falta?.item === CAMA || (passaNaFrente && !(erguer && ninguemErgue && alguemBusca)) ? undefined : this.#luzDoAbrigo(c, r);
			if (claro) return claro;
			// Enquanto um levanta o dormitório, outro traz a madeira e a pedra dele: a noite chega em dez minutos. Depois, o mesmo com o armazém.
			const abrigo = this.#semAbrigo(), armazem = this.#semArmazem(), urgente = abrigo ?? (armazem?.estado === "fazendo" ? armazem : undefined);
			const dele = urgente && falta?.item !== CAMA && (abrigo || falta?.item !== COMIDA) && entregas.filter((e) => e.tipo === "juntar" && this.#deMaterial(e)).length < (abrigo ? 1 : MUTIRAO) ? this.#materialPara(c, r, [urgente]) : undefined;
			// Colher é rápido, e quem carrega madeira também come.
			if (dele) return (abrigo ? undefined : this.#campoPara(c, r)) ?? dele;
			// A sala de baús sai na frente do campo e da luz; o resto pode esperar por eles.
			const oArmazem = erguer && erguer.lote === armazem?.id;
			// Tocha e conferência não fazem a vila crescer: um de cada vez, e só com alguém já erguendo.
			const sobra = !erguer || this.#equipados().length < 3 || (!ninguemErgue && !entregas.some((e) => MANUTENCAO.has(e.tipo)));
			const antes = oArmazem ? undefined : this.#campoPara(c, r) ?? (sobra ? this.#luzPara(c, r) ?? this.#rondaPara(c, r) ?? this.#vistoriaPara(c, r) : undefined);
			if (antes) return antes;
			// Só falta armadura, e ninguém traz madeira nem pedra: primeiro o que segura a obra começada.
			const soArmadura = falta?.item === LINGOTE && !passaNaFrente && !this.#equipados().some((x) => x.tem?.semFerro.some((f) => f in FERRAMENTAS));
			const trava = soArmadura && !entregas.some((e) => e.tipo === "juntar" && this.#deMaterial(e)) ? this.#materialPara(c, r, this.#lotes().filter((l) => l.estado === "fazendo" && !l.soLimpar)) : undefined;
			if (trava) return trava;
			// O mais urgente sai na frente; depois um já ergue, enquanto os outros buscam o resto.
			const guardar = oArmazem && !abrigo && alguemBusca && this.#cabeMaisUm(r);
			if (falta && !guardar && !demais && !(erguer && ninguemErgue && alguemBusca)) return falta;
		}
		if (erguer && this.#cabeMaisUm(r, loteDe(vila, erguer.lote))) return erguer;
		const limpar = darLote(this.#proximoLote(c, r, true));
		if (limpar) return limpar;
		// Tudo o que falta já tem gente: em vez de olhar um colega clarear a vila, ele clareia outro pedaço.
		const luz = !erguer && this.#prepara(r) ? this.#luzPara(c, r, true) : undefined;
		if (luz) return luz;
		const { escura } = this.#estado;
		if (escura && !this.#prepara(r) && this.#lotes().every((l) => l.estado === "pronto")) {
			if (entregas.some((e) => e.tipo === "iluminar") || !r.sabe.includes("iluminar") || this.#castigado(c.id, "iluminar ")) return undefined;
			return { tarefa: { tipo: "iluminar", texto: "iluminar a vila", luz: { chave: `${this.#estado.vila}/luz`, nome: "luz da vila", dimensao: vila.dimensao, area: areaDaVila(vila), y: vila.centro.y, poste: vila.madeira }, vila: this.#cercas() } };
		}
		// Ninguém mais cabe nas obras agora: abastece quem está nelas.
		const casas = this.#lotes().filter((l) => l.estado === "livre" || (this.#prepara(r) && l.estado === "fazendo" && !l.soLimpar));
		// Nada a buscar: mais um nas obras não tira material de ninguém.
		return this.#materialPara(c, r, casas) ?? erguer ?? this.#deSobra(c, r) ?? (this.#eNoite() ? this.#debaixoDaTerra(c, r) : undefined);
	}

	/** O que estas obras ainda vão gastar e não há nos baús nem a caminho. */
	#materialPara(c: Contato, r: RetratoDaEquipe, obras: Lote[]): Escolha | undefined {
		const vila = this.#vila!;
		const resta = this.#resta;
		// De todos: cada um só sabe na hora do baú que ele mesmo abriu, e dois traziam a mesma pedra.
		const ha = this.#comQuemErgue(emBrutos(this.#estoque()));
		for (const e of this.#estado.entregas) if (e.tipo === "juntar") ha[e.item!] = (ha[e.item!] ?? 0) + e.quantidade!;
		// O que segura a obra mais adiantada vem antes do que falta para as que nem começaram.
		const comecadas = obras.filter((l) => l.estado === "fazendo").sort((a, b) => resta(a) - resta(b)), vem = this.#estado.entregas.flatMap((e) => (e.tipo === "juntar" && e.item ? [e.item] : [])), oQue = () => oQueTrava(vila, comecadas, obras, ha, resta, vem);
		let juntar = r.sabe.includes("juntar") ? oQue() : undefined;
		if (juntar && this.#trocarMadeira(juntar.item)) juntar = oQue();
		// Isto ele não pode buscar agora, ou já há gente que chegue nisso: vê o que mais falta.
		while (juntar && (this.#castigado(c.id, `juntar ${juntar.item}`) || this.#noEscuro(c, juntar.item) || this.#jaBuscam(juntar.item, c))) {
			ha[juntar.item] = Infinity;
			juntar = oQue();
		}
		// Com um já na madeira ou na pedra, outro vai uma vez só pela areia de todas as casas: sem isso, cada um que ergue faz a sua viagem ao rio.
		const materia = obras.length > 1 && r.sabe.includes("juntar") && (!juntar || this.#estado.entregas.some((e) => e.tipo === "juntar" && this.#deMaterial(e))) ? viagemDeMateria(this.#materias()) : undefined;
		if (materia && !this.#estado.entregas.some((e) => e.item === materia.item) && (this.#chegou.get(materia.item) ?? -Infinity) + BUSCAR_DE_NOVO < this.#agora() && !this.#castigado(c.id, `juntar ${materia.item}`) && !this.#noEscuro(c, materia.item)) juntar = materia;
		const baus = juntar ? this.#baus() : [];
		if (!juntar || baus.length === 0) return undefined;
		return { ...juntar, tarefa: { tipo: "juntar", texto: `juntar ${juntar.quantidade} ${nomeEmPortugues(juntar.item, juntar.quantidade)} para a vila`, ...juntar, baus, ...this.#longe(juntar.item), ...trazerJunto(juntar.item, this.#longe(juntar.item).longe === true, this.#materias()), vila: this.#cercas() } };
	}

	#obra(l: Lote): Extract<SemChave, { tipo: "erguer" }> {
		const antes = this.#estado.obras[l.id];
		return {
			tipo: "erguer", texto: l.nome,
			obra: {
				chave: `${this.#estado.vila}/${l.id}`, nome: l.nome, dimensao: this.#vila!.dimensao, projeto: l.projeto!, origem: l.origem!, alicerce: l.alicerce ?? [], chao: chaoDoLote(this.#vila!, this.#relevo!, l), volta: voltaDoLote(this.#vila!, this.#relevo!, l),
				...(l.tipo !== "casa" && (deFrente(l) || l.solto) ? { campo: l.tipo as CampoDaVila } : {}), ...(l.pedido?.campo && l.pedido.bicho ? { bicho: l.pedido.bicho } : {}), ...(l.subsolo ? { subsolo: l.subsolo } : {}), ...(antes?.limpo ? { limpo: true } : {}), ...(antes?.comecou ? { comecou: antes.comecou } : {}),
			},
		};
	}

	/** O que ninguém pode atravessar cavando, e o terreno de onde não se tira material. */
	#cercas(): { obras: Caixa[]; terras: Caixa[]; baus: LugarDeBau[] } {
		const { dimensao, lotes } = this.#vila!;
		const obras = lotes.filter((l) => l.projeto && l.estado !== "livre").map((l): Caixa => {
			const { tamanho: t } = l.projeto!;
			return { dimensao, min: l.origem!, max: { x: l.origem!.x + t.x - 1, y: l.origem!.y + t.y - 1, z: l.origem!.z + t.z - 1 } };
		});
		const terras = lotes.map((l): Caixa => ({ dimensao, min: { x: l.area.x, y: -64, z: l.area.z }, max: { x: l.area.x + l.area.largura - 1, y: 320, z: l.area.z + l.area.fundo - 1 } }));
		return { obras, terras, baus: this.#baus() };
	}

	// --- o que os donos pedem ----------------------------------------------------------

	async pedir(dono: Dono, frase: string): Promise<string> {
		const conversa = ultimosDitos(this.#memoria);
		anotarDito(this.#memoria, frase, dono.nome);
		const r = await this.#atender(dono, frase, conversa);
		anotarDito(this.#memoria, r);
		return r;
	}

	async #atender(dono: Dono, frase: string, conversa: readonly string[]): Promise<string> {
		let ordens = lerFrases(frase);
		if (this.#cerebro && !(ordens && semDuvida(ordens))) {
			const lidas = await this.#perguntar(dono, frase, conversa);
			// Com a IA fora do ar, vale o que o código entendeu.
			if (typeof lidas !== "string") ordens = lidas;
			else if (!ordens) return lidas;
		}
		if (!ordens) return `não entendi. ${AJUDA}`;
		// "Junta todos no Golem2 e faz uma vila": é lá que ela fica.
		const reunir = ordens.find((o) => o.tipo === "reunir");
		if (reunir) ordens = ordens.map((o) => (o.tipo === "vila" && !o.pedido.perto && !o.pedido.onde ? { ...o, pedido: { ...o.pedido, perto: reunir.golem } } : o));
		this.#registrar(`${dono.nome} pediu: ${frase} → ${ordens.map((o) => o.tipo).join(", ")}`);
		const respostas: string[] = [];
		for (const o of ordens) {
			try {
				respostas.push(await this.#cumprir(dono, o, ordens.slice(ordens.indexOf(o) + 1).some((x) => x.tipo === "vila")));
			} catch (e) {
				if (!(e instanceof VilaInviavel)) throw e;
				respostas.push(`não deu: ${e.message}.`);
			}
		}
		void this.passo().catch((e: unknown) => this.#registrar(`problema: ${(e as Error).message}`));
		// Várias ordens que esbarram na mesma coisa são um aviso só.
		return [...new Set(respostas)].join(" ");
	}

	/** A IA só traduz a frase para o que o código já sabe fazer. */
	async #perguntar(dono: Dono, frase: string, conversa: readonly string[]): Promise<OrdemDoChefe[] | string> {
		const { fase, parado } = this.#estado;
		const [prontos, total] = this.#contagem();
		let lidas: OrdemAoChefe[];
		try {
			lidas = await this.#cerebro!.mandar({
				de: dono.nome, frase, conversa,
				vila: { "sem-vila": "não há vila", olhando: "em andamento: ainda olhando o terreno", erguendo: `em andamento: ${prontos} de ${total} obras prontas`, pronta: `pronta, com ${total} obras` }[fase] + (parado ? "; a equipe está parada" : ""),
				lotes: this.#vila && fase !== "sem-vila" ? descreverVila(this.#vila) : [],
				golems: this.#contatos.map((c) => ({ nome: this.#nome(c.id), fazendo: this.#presentes.has(c.id) ? this.#vistos.get(c.id)!.retrato.atividade : "desligado" })), estoque: this.#estoque(),
			});
		} catch (e) {
			if (!(e instanceof SemIA)) throw e;
			return `não entendi, e a IA não ajudou (${e.motivo}). ${AJUDA}`;
		}
		const ordens = lidas.map((o): OrdemDoChefe => {
			if (o.tipo === "acrescentar") return { ...o, vezes: o.vezes ?? 1 };
			if (o.tipo !== "vila") return o;
			const obras = (o.construcoes ?? []).flatMap((c) => Array.from({ length: c.vezes }, () => c.pedido)).slice(0, MAX_CASAS);
			const torres = obras.length > 0 ? obras.filter((x) => x.estilo === "torre").length : o.torres;
			return { tipo: "vila", pedido: {
				casas: obras.length > 0 ? obras.length - torres! : o.casas ?? CASAS_PADRAO, modelo: o.pedido ?? {}, plantacao: o.plantacao !== false, ...(obras.length > 0 ? { obras } : {}), ...(torres ? { torres } : {}), ...(o.cercado ? { cercado: true } : {}),
				...(o.uteis === false ? { uteis: false } : {}), ...(o.perto ? { perto: o.perto } : {}), ...(o.onde ? { onde: o.onde } : {}),
			} };
		});
		return fase === "sem-vila" && falaDeVila(frase) ? juntarEmVila(ordens) : ordens;
	}

	/** O plano em andamento, para mudar. */
	#aberta(): { vila: Vila; relevo: Relevo } {
		if (!this.#vila || !this.#relevo || (this.#estado.fase !== "erguendo" && this.#estado.fase !== "pronta")) throw new VilaInviavel(this.#estado.fase === "olhando" ? "ainda estou fazendo o plano" : "não há vila nenhuma");
		return { vila: this.#vila, relevo: this.#relevo };
	}

	/**
	 * Quem está num pedido que não veio do chefe. Parar guarda o pedido; se a mesma frase já dá outro trabalho a todos,
	 * o pedido sai da fila, senão ele não teria mãos para o novo.
	 */
	async #pararOsOcupados(dono: Dono, largar: boolean): Promise<string> {
		const falas = await Promise.all(this.#contatos.filter((c) => !this.#estado.entregas.some((e) => e.golem === c.id)).map(async (c) => {
			// O retrato da última volta pode ser de antes do pedido dele.
			const r = await c.retrato().catch(() => undefined);
			if (!r || r.livre || r.pausado) return;
			try {
				await c.pedir(dono, "para");
				if (!largar) return void (this.#estado.mandados = [...new Set([...this.#estado.mandados ?? [], c.id])]);
				await c.pedir(dono, "cancela tudo");
				await c.pedir(dono, "continua");
				return ` ${this.#nome(c.id)} deixou de lado: ${r.atividade}.`;
			} catch (e) {
				return ` ${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
			}
		}));
		this.#salvar();
		return falas.filter(Boolean).join("");
	}

	/** `vemVila`: a mesma frase ainda pede uma vila. */
	async #cumprir(dono: Dono, o: OrdemDoChefe, vemVila = false): Promise<string> {
		switch (o.tipo) {
			case "ajuda": return AJUDA;
			case "vila": return this.#comecar(o.pedido);
			case "status": return this.#status();
			case "equipe": return this.#equipe();
			case "plano": {
				const { vila } = this.#aberta();
				return `${descreverVila(vila).join("; ")}.`;
			}
			case "para": {
				this.#estado.parado = true;
				const ocupados = await this.#pararOsOcupados(dono, vemVila);
				await this.#recolherTudo();
				return (vemVila ? "parei o que estavam fazendo." : PAREI) + ocupados;
			}
			case "continua":
				this.#estado.parado = false;
				for (const c of this.#contatos) if (this.#estado.mandados?.includes(c.id)) await c.pedir(dono, "continua").catch(() => undefined);
				delete this.#estado.mandados;
				this.#salvar();
				return this.#estado.fase === "erguendo" || this.#estado.fase === "olhando" ? "continuando." : "pode pedir: não há vila em andamento.";
			case "cancela": {
				if (this.#estado.fase !== "erguendo" && this.#estado.fase !== "olhando") return "não há vila em andamento.";
				await this.#recolherTudo();
				const [prontos, total] = this.#contagem();
				const olhava = this.#estado.fase === "olhando";
				this.#estado.fase = "sem-vila";
				this.#salvar();
				return olhava ? "deixei a vila de lado." : `deixei a vila de lado, com ${prontos} de ${total} obras prontas. O que está de pé fica.`;
			}
			case "trocar": {
				const { vila, relevo } = this.#aberta();
				const nova = trocar(vila, relevo, o.id, o.pedido);
				return this.#mudou(`trocado: o lote ${nova.id} vai ser ${semNumero(nova.nome)}, em (${nova.area.x} ${nova.y} ${nova.area.z}).`);
			}
			case "tirar": {
				const { vila, relevo } = this.#aberta();
				return this.#mudou(`tirei ${tirar(vila, relevo, o.id).nome}.`);
			}
			case "acrescentar": {
				const { vila, relevo } = this.#aberta();
				if (!o.pedido.campo && vila.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio).length + o.vezes > MAX_CASAS) return `uma vila vai até ${MAX_CASAS} casas.`;
				const novas: Lote[] = [];
				try {
					for (let i = 0; i < o.vezes; i++) novas.push(acrescentar(vila, relevo, o.pedido.campo === "cercado" ? { ...CERCADO, ...o.pedido } : o.pedido));
				} catch (e) {
					if (!(e instanceof VilaInviavel)) throw e;
					const pedido = o.pedido.campo === "cercado" ? { ...CERCADO, ...o.pedido } : o.pedido;
					if (this.#crescer([{ pedido, vezes: o.vezes - novas.length }])) {
						const espera = "A rua encheu: mando olhar o terreno na ponta dela, para continuar de lá.";
						return novas.length === 0 ? espera : this.#mudou(`acrescentei ${novas.map((l) => l.nome).join(", ")}. ${espera}`);
					}
					if (novas.length === 0) throw e;
				}
				return this.#mudou(`acrescentei ${novas.map((l) => l.nome).join(", ")}${novas.length < o.vezes ? `; as outras ${o.vezes - novas.length} não couberam` : ""}.`);
			}
			case "estilo": {
				const { vila, relevo } = this.#aberta();
				const mudadas = mudarEstilo(vila, relevo, o.pedido);
				return this.#mudou(mudadas.length === 0 ? "todas as casas já começaram; vale para as próximas que você pedir." : `mudei ${mudadas.length === 1 ? "a casa que ainda não tinha começado" : `as ${mudadas.length} casas que ainda não tinham começado`}. O que já está de pé fica como está.`);
			}
			case "iluminar": {
				this.#aberta();
				this.#estado.escura = true;
				delete this.#estado.luz;
				for (const k of [...this.#falhas.keys(), ...this.#castigos.keys()]) if (/(?:^| )iluminar /.test(k)) { this.#falhas.delete(k); this.#castigos.delete(k); }
				const falta = this.#lotes().some((l) => l.estado !== "pronto");
				this.#estado.fase = "erguendo";
				this.#salvar();
				if (this.#equipados().length > 0) return "o próximo que ficar livre vai pôr tocha em todo ponto escuro da vila, sem esperar as obras.";
				return falta ? "a vila vai ser toda iluminada assim que as obras acabarem." : "vou mandar olhar a vila e pôr tocha em todo ponto escuro.";
			}
			case "responder": return o.texto;
			case "preparar": return this.#preparar(dono, o.itens);
			case "primeiro": {
				const { vila } = this.#aberta();
				const lotes = o.lotes.flatMap((id) => { const l = loteDe(vila, id); return l?.projeto && l.estado !== "pronto" ? [l] : []; });
				if (lotes.length === 0) return "esses lotes já estão prontos ou não existem.";
				this.#estado.primeiro = lotes.map((l) => l.id);
				this.#salvar();
				return `primeiro: ${lotes.map((l) => l.nome).join(", ")}.`;
			}
			case "reunir": {
				const alvo = this.#chamado(o.golem);
				if (!alvo || !this.#respondeu(alvo.id)) return alvo ? `${this.#nome(alvo.id)} está desligado.` : `não conheço ${o.golem}. Na equipe: ${this.#contatos.map((c) => this.#nome(c.id)).join(", ") || "ninguém ainda"}.`;
				const nome = this.#nome(alvo.id);
				const outros = this.#contatos.filter((c) => c !== alvo && this.#respondeu(c.id));
				if (outros.length === 0) return `só ${nome} está ligado: não há quem chamar.`;
				const ditos = await Promise.all(outros.map(async (c) => {
					try {
						const r = await c.pedir(dono, `dá tp no ${nome}`);
						return r === "indo." ? "" : ` ${this.#nome(c.id)}: ${r}`;
					} catch (e) {
						return ` ${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
					}
				}));
				return `chamei ${outros.map((c) => this.#nome(c.id)).join(", ")} para junto de ${nome}.${ditos.join("")}`;
			}
			case "recado": {
				if (o.golem === undefined) return (await Promise.all(this.#contatos.filter((x) => this.#respondeu(x.id)).map((x) => this.#cumprir(dono, { ...o, golem: this.#nome(x.id) })))).join(" ") || "nenhum Golem está ligado agora.";
				const c = this.#chamado(o.golem);
				if (!c) return `não conheço ${o.golem}. Na equipe: ${[...this.#vistos.values()].map((v) => v.retrato.nome).join(", ") || "ninguém ainda"}.`;
				try {
					return `${this.#nome(c.id)}: ${await c.pedir(dono, o.frase)}`;
				} catch (e) {
					return `${this.#nome(c.id)} não respondeu: ${(e as Error).message}.`;
				}
			}
		}
	}

	/** Cada item vira serviço de um Golem só. Com vila, quem ficar livre busca e deixa no baú da praça; sem ela, cada um já recebe o seu. */
	async #preparar(dono: Dono, itens: readonly Falta[]): Promise<string> {
		const lista = itens.map((f) => textoDeJuntar(f).replace(/^juntar | para a equipe$/g, ""));
		// Quem pede pode saber de um lugar novo: vale tentar outra vez.
		for (const f of itens) {
			this.#falhas.delete(`juntar ${f.item}`);
			delete this.#estado.evitar?.[`juntar ${f.item}`];
		}
		if (this.#estado.fase === "erguendo") {
			const outros = (this.#estado.pedidos ?? []).filter((p) => !itens.some((f) => f.item === p.item));
			this.#estado.pedidos = [...outros, ...itens.map((f) => ({ ...f }))];
			this.#salvar();
			return `vou pôr um Golem em cada: ${lista.join("; ")}. Tudo vai para o baú da praça.`;
		}
		const vivos = this.#contatos.filter((c) => this.#respondeu(c.id) && !this.#respondeu(c.id)!.pausado).sort((a, b) => Number(this.#respondeu(b.id)!.livre) - Number(this.#respondeu(a.id)!.livre));
		if (vivos.length === 0) return "nenhum Golem está ligado agora.";
		const ditos = await Promise.all(itens.map(async (f, i) => {
			const c = vivos[i % vivos.length]!;
			const frase = f.item === COMIDA ? `consegue ${f.quantidade} pães` : `consegue ${lista[i]}`;
			return c.pedir(dono, frase).then(() => `${this.#nome(c.id)}: ${lista[i]}`, (e: unknown) => `${this.#nome(c.id)} não respondeu: ${(e as Error).message}`);
		}));
		return `dividi: ${ditos.join("; ")}.`;
	}

	#comecar(pedido: PedidoDaVila): string {
		if (this.#estado.fase === "erguendo" || this.#estado.fase === "olhando") return `já há uma vila em andamento. ${this.#estado.parado ? 'Diga "continua" para seguir com ela, ' : "Mude o plano dela, "}ou "cancela a vila" para fazer outra.`;
		if (pedido.casas + (pedido.torres ?? 0) < 1 || pedido.casas > MAX_CASAS) return `uma vila tem de 1 a ${MAX_CASAS} casas.`;
		this.#vila = undefined;
		this.#relevo = undefined;
		this.#memoria.guardar("relevo", null);
		this.#memoria.guardar("vila", null);
		this.#falhas.clear();
		this.#castigos.clear();
		const { feitas } = this.#estado;
		delete this.#estado.comecou;
		delete this.#estado.terminou;
		delete this.#estado.olhados;
		delete this.#estado.pedidos;
		delete this.#estado.primeiro;
		delete this.#estado.depois;
		delete this.#estado.feitos;
		delete this.#estado.notas;
		delete this.#estado.arrumou;
		delete this.#estado.mudanca;
		delete this.#estado.guardadas;
		this.#ordens.clear();
		this.#recusas = [];
		delete this.#estado.luz;
		delete this.#estado.cuidados;
		delete this.#estado.plantado;
		delete this.#estado.vistorias;
		delete this.#estado.evitar;
		delete this.#estado.crescer;
		this.#menor = undefined;
		delete this.#estado.proximo;
		Object.assign(this.#estado, structuredClone(VAZIO), { feitas, fase: "olhando", vila: `v${this.#agora().toString(36)}`, pedido });
		this.#salvar();
		const vivos = this.#contatos.filter((c) => this.#respondeu(c.id)).length;
		const extras = [...(pedido.torres ? [`${pedido.torres} ${pedido.torres === 1 ? "torre" : "torres"}`] : []), ...(pedido.cercado ? ["cercado"] : []), ...(pedido.plantacao && (pedido.torres || pedido.cercado) ? ["plantação"] : [])];
		return `vou fazer uma vila com ${pedido.casas} ${pedido.casas === 1 ? "casa" : "casas"}${extras.map((e) => `, ${e}`).join("")}. ${vivos === 0 ? "Nenhum Golem está ligado agora; começo assim que um aparecer." : "Primeiro um Golem olha o terreno, e eu faço o plano."}`;
	}

	#mudou(resposta: string): string {
		if (this.#estado.fase === "pronta" && this.#lotes().some((l) => l.estado !== "pronto")) {
			this.#estado.fase = "erguendo";
			// O que entra agora faz sombra nova.
			this.#estado.escura = true;
		}
		this.#salvarVila();
		this.#salvar();
		return resposta;
	}

	/** Pede de volta tudo o que está com os Golems. O andamento das obras já está anotado. */
	async #recolherTudo(): Promise<void> {
		const todas = this.#estado.entregas;
		this.#estado.entregas = [];
		this.#salvar();
		// Se alguém não responder agora, a volta seguinte vê que ele tem algo que não é mais dele.
		await Promise.all(todas.map((e) => this.#contatos.find((c) => c.id === e.golem)?.soltar(e.chave).catch(() => undefined)));
	}

	#status(): string {
		const { fase, parado } = this.#estado;
		if (fase === "sem-vila") return `não há vila em andamento. ${this.#equipe()}`;
		if (fase === "olhando") return `fazendo o plano da vila. ${this.#equipe()}`;
		const [prontos, total] = this.#contagem();
		const conserto = this.#aConsertar() > 0 ? `, com ${this.#consertos()}` : "";
		if (fase === "pronta") return `a vila está pronta: ${total} obras${conserto}.`;
		return `${parado ? "parada: " : ""}${prontos} de ${total} obras prontas${conserto}. ${this.#equipe()}`;
	}

	#equipe(): string {
		if (this.#contatos.length === 0) return "não há nenhum Golem na equipe.";
		return `${this.#contatos.map((c) => {
			const visto = this.#vistos.get(c.id);
			if (!visto || this.#caidos.has(c.id) || this.#agora() - visto.quando > this.#prazos.caiu) return `${this.#nome(c.id)}: desligado`;
			const e = this.#estado.entregas.find((x) => x.golem === c.id);
			const o = e?.lote === undefined ? undefined : this.#estado.obras[e.lote];
			return `${this.#nome(c.id)}: ${e ? `${e.texto}${o?.total && e?.tipo === "erguer" ? ` (${Math.floor((100 * o.certos) / o.total)}%)` : ""}` : visto.retrato.livre ? "livre" : visto.retrato.atividade}`;
		}).join("; ")}.`;
	}

	// --- para o terminal e o painel ------------------------------------------------------

	async retrato(): Promise<Retrato> {
		const { entregas, fase, parado, obras } = this.#estado;
		const [prontos, total] = this.#contagem();
		return {
			nome: "Chefe", modo: "ajudante", pausado: parado, mortes: 0, metas: {}, donos: this.donos.map((d) => d.nome),
			atividade: { "sem-vila": "esperando um pedido", olhando: "planejando a vila", erguendo: prontos === total ? "iluminando a vila" : `vila: ${prontos} de ${total} obras prontas`, pronta: "a vila está pronta" }[fase],
			inventario: { ...[...this.#vistos.values()].sort((a, b) => b.quando - a.quando)[0]?.retrato.estoque },
			fila: entregas.map((e, i) => ({ id: i + 1, autor: this.#nome(e.golem), texto: e.texto, atual: true })),
			obras: this.#lotes().map((l): RetratoDaObra => {
				const com = entregas.find((e) => e.lote === l.id);
				const o = obras[l.id];
				return {
					id: l.id, nome: l.nome, dono: com ? this.#nome(com.golem) : "", fase: l.estado === "pronto" ? "pronta" : com ? "erguendo" : l.estado === "fazendo" ? "parada" : "projetando",
					...(o?.total ? { porcento: Math.floor((100 * o.certos) / o.total) } : {}), previa: `${l.nome}-${l.projeto!.blocos.length}-${l.area.x}-${l.area.z}`,
				};
			}),
		};
	}

	previa(obra: number, vista: Vista): Buffer | undefined {
		const projeto = this.#vila && loteDe(this.#vila, obra)?.projeto;
		return projeto && paraPng(desenhar(projeto, vista));
	}

	avisos(ouvinte: (a: Aviso) => void): () => void {
		this.#ouvintes.add(ouvinte);
		return () => void this.#ouvintes.delete(ouvinte);
	}

	#falar(texto: string): void {
		this.#registrar(texto);
		anotarDito(this.#memoria, texto);
		for (const o of this.#ouvintes) o({ quando: Date.now(), tipo: "fala", texto });
	}

	#salvar(): void {
		const agora = this.#agora();
		this.#estado.castigos = Object.fromEntries([...this.#castigos].filter(([, ate]) => ate > agora));
		this.#estado.falhas = Object.fromEntries(this.#falhas);
		this.#memoria.guardar("chefe", this.#estado);
	}
	/** O plano é grande: só vai para o disco quando muda. */
	#salvarVila(): void {
		this.#memoria.guardar("vila", this.#vila ?? null);
	}
}

/** A vila sem escolha da IA: um jeito de casa depois do outro, e as torres. */
const casasSimples = ({ casas, torres = 0, modelo }: PedidoDaVila): PedidoDeObra[] => [
	...Array.from({ length: casas }, (_, i): PedidoDeObra => ({ ...modelo, estilo: modelo.estilo ?? VARIEDADE[i % VARIEDADE.length]!, ...(modelo.estilo === "rustico" && !modelo.modelo ? { modelo: RUSTICAS[i % RUSTICAS.length]! } : {}) })),
	...Array.from({ length: torres }, (): PedidoDeObra => ({ ...(modelo.madeira ? { madeira: modelo.madeira } : {}), estilo: "torre" })),
];
/** O tamanho da maior casa: diz quanto terreno olhar. */
function maiorDe({ modelo, obras = [] }: PedidoDaVila): PedidoDeObra["tamanho"] {
	const todas = [modelo, ...obras];
	if (todas.some((o) => o.tamanho === "grande" || o.modelo === "celeiro" || o.modelo === "estalagem")) return "grande";
	return todas.some((o) => o.tamanho === "media" || o.modelo === "fazenda" || o.modelo === "chale") ? "media" : "pequena";
}

/** A IA picou o pedido em obras soltas, e não há vila onde pôr: tudo isso é o pedido de uma. */
function juntarEmVila(ordens: OrdemDoChefe[]): OrdemDoChefe[] {
	const soltas = ordens.flatMap((o) => (o.tipo === "acrescentar" ? [o] : []));
	if (soltas.length === 0) return ordens;
	const soma = (serve: (p: PedidoDeObra) => boolean) => soltas.reduce((n, o) => n + (serve(o.pedido) ? o.vezes : 0), 0);
	const torres = soma((p) => !p.campo && p.estilo === "torre");
	const casas = soma((p) => !p.campo && p.estilo !== "torre" && p.modelo !== "armazem");
	const cercado = soltas.some((o) => o.pedido.campo === "cercado");
	const resto = ordens.filter((o) => o.tipo !== "acrescentar");
	if (resto.some((o) => o.tipo === "vila")) return resto;
	return [...resto, { tipo: "vila", pedido: { casas: Math.min(MAX_CASAS, Math.max(casas, CASAS_PADRAO)), modelo: {}, plantacao: true, ...(torres ? { torres } : {}), ...(cercado ? { cercado } : {}) } }];
}

const textoDeJuntar = ({ item, quantidade: n }: Falta) => `juntar ${n} ${item === CAMA ? (n === 1 ? "cama" : "camas") : nomeEmPortugues(item, n)} para a equipe`;
interface Escolha { tarefa: SemChave; adiantada?: true; mudanca?: number; lote?: number; parte?: number; item?: string; quantidade?: number; itens?: string[]; cama?: boolean; porque?: string }
type SemChave = TarefaDeEquipe extends infer T ? (T extends TarefaDeEquipe ? Omit<T, "chave"> : never) : never;
const PAREI = 'parei a equipe. O que está pela metade fica guardado; diga "continua" para seguir.';
const blocos = (n: number) => (n === 1 ? "1 bloco" : `${n} blocos`);
const semNumero = (nome: string) => nome.replace(/^casa \d+: /, "");
const minutos = (ms: number) => { const m = Math.round(ms / 60_000); return m === 1 ? "1 minuto" : `${m} minutos`; };
