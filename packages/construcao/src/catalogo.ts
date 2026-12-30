import { projetoDaMata, projetoDoCampo } from "./campo.ts";
import { type Modelo, MODELOS, type Projeto } from "./contrato.ts";
import { projetoDoDormitorio } from "./dormitorio.ts";
import type { Planta } from "./elementos.ts";
import { acabar, completar, plantaDoEstilo } from "./estilos.ts";
import { type Maluca, MALUCAS, maluca } from "./malucas.ts";
import { projetoDaMina } from "./mina.ts";
import { gerar } from "./planta.ts";
import { TODO_LUXO } from "./rustico.ts";

/** Uma pasta para cada, com o título na tela. */
export const GRUPOS = { casas: "Casas", dormitorio: "Dormitório", armazem: "Armazém", fazendas: "Fazendas", malucas: "Malucas" } as const;
export type Grupo = keyof typeof GRUPOS;
export const VISTAS_DA_FOTO = { frente: "De frente", fundos: "De trás", dentro: "Por dentro", cima: "De cima" } as const;

/** Uma construção que já vem pronta. */
export interface DoCatalogo {
	/** O nome da pasta dela. */
	id: string;
	grupo: Grupo;
	nome: string;
	texto: string;
	/** Como a foto dela se chama na galeria. */
	galeria: string;
	/** A frase que faz um Golem erguer. Sem ela, eles ainda não sabem. */
	frase?: string;
	/** Os elementos de que ela é feita. As outras são desenhadas bloco a bloco pelo código. */
	planta?(): Planta;
	projeto(): Projeto;
}

const CASAS: Readonly<Record<Modelo, readonly [nome: string, texto: string, frase: string]>> = {
	lenhador: ["Cabana do lenhador", "Toras deitadas que se cruzam nos cantos, com varanda de ponta a ponta.", "faz uma cabana do lenhador"],
	pastor: ["Cabana do pastor", "Pedra gasta embaixo, telhado a pique e telheiro de lenha encostado.", "faz uma cabana do pastor"],
	fazenda: ["Casa de fazenda", "Casa em L, de pedra e tábua, com alpendre no canto.", "faz uma casa de fazenda"],
	chale: ["Chalé", "O telhado desce até o chão: é a mais barata para o tamanho.", "faz um chalé"],
	celeiro: ["Celeiro", "Telhado quebrado, portão alto com travas em X, feno e baias.", "faz um celeiro"],
	estalagem: ["Estalagem", "Térreo de pedra, andar de cima que avança sobre a rua, sacada e ala lateral.", "faz uma estalagem"],
	armazem: ["Armazém", "A sala de baús da vila: um tipo de coisa por baú, com corredor no meio.", "faz um armazém"],
};
const DOIDAS: Readonly<Record<Maluca, readonly [nome: string, texto: string]>> = {
	dragao: ["Dragão", "Enrolado numa torre em ruínas, de asas abertas e cuspindo fogo."],
	navio: ["Navio voador", "Navio de madeira pendurado num balão listrado, preso pela âncora."],
	cogumelo: ["Castelo no cogumelo", "Um castelo em cima do chapéu de um cogumelo gigante. Sobe-se por dentro do pé."],
	polvo: ["Polvo de cartola", "Um tentáculo ergue um barquinho, e outro segura um lampião."],
	bule: ["Casa no bule", "Dois andares dentro de um bule, que serve chá numa xícara."],
	golem: ["Golem gigante", "O golem de ferro do jogo em tamanho enorme, com porta no pé e salas no peito e na cabeça."],
	ilha: ["Ilha flutuante", "Casinha, cerejeira, cristais por baixo e uma cachoeira por onde se sobe."],
	foguete: ["Foguete", "Saindo do chão, com a torre de lançamento ao lado."],
	avesso: ["Estalagem do avesso", "Caiu do céu de telhado para baixo. Até a árvore do quintal está ao contrário."],
	arvore: ["Vila na árvore", "Casinhas redondas nos galhos, com escada em volta do tronco e pontes."],
};

/** De um nome para uma pasta: `Chalé do Zé` vira `chale-do-ze`. */
export const pastaDe = (nome: string): string => nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");

const uma = (grupo: Grupo, galeria: string, nome: string, texto: string, projeto: () => Projeto, frase?: string, planta?: () => Planta): DoCatalogo =>
	({ id: pastaDe(nome), grupo, nome, texto, galeria, projeto, ...(frase ? { frase } : {}), ...(planta ? { planta } : {}) });

export const CATALOGO: readonly DoCatalogo[] = [
	...MODELOS.map((m) => {
		const planta = () => plantaDoEstilo(completar({ modelo: m }), ["oak", "spruce", "dark_oak"]);
		return uma(m === "armazem" ? "armazem" : "casas", m, CASAS[m][0], CASAS[m][1], () => acabar(gerar(planta()), TODO_LUXO), CASAS[m][2], planta);
	}),
	uma("dormitorio", "dormitorio", "Dormitório", "O primeiro teto da vila: cama para todos, baús e lugar para fabricar.", () => projetoDoDormitorio("oak")),
	uma("fazendas", "plantacao", "Plantação", "Trigo, cenoura, batata e beterraba em fileiras, com água no meio.", () => projetoDoCampo({ campo: "plantacao" }), "faz uma plantação"),
	uma("fazendas", "bosque", "Bosque", "Madeira perto de casa, até 56 árvores, com um lampião em cada vão. Segue o terreno, sem cerca. Começa com seis mudas e enche com as espécies que os Golems trazem.", () => projetoDaMata(8, 7, "oak", () => 0)!.projeto, "faz um bosque"),
	uma("fazendas", "criacao-de-ovelhas", "Criação de ovelhas", "Dá a lã das camas, sem matar nenhuma: o Golem alimenta, tosquia e leva a lã ao baú. Telheiro no fundo e luz para a noite.", () => projetoDoCampo({ campo: "cercado", bicho: "sheep", tamanho: "pequena" }), "faz um cercado de ovelhas"),
	uma("fazendas", "criacao-de-vacas", "Criação de vacas", "Dá carne e couro. Só se abate o que passa do rebanho que se mantém.", () => projetoDoCampo({ campo: "cercado", bicho: "cow", tamanho: "pequena" }), "faz um cercado de vacas"),
	uma("fazendas", "cercado", "Criação de bichos", "O mesmo cercado para porco ou galinha: um tipo em cada.", () => projetoDoCampo({ campo: "cercado" }), "faz um cercado de galinhas"),
	uma("fazendas", "mina", "Mina", "A casa por onde se desce para a pedra e os minérios.", () => acabar(projetoDaMina(["oak"]), TODO_LUXO), "faz uma mina"),
	...MALUCAS.map((m) => uma("malucas", m, DOIDAS[m][0], DOIDAS[m][1], () => maluca(m))),
];
