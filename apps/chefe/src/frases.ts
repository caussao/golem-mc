import type { PedidoDeObra } from "@golem/construcao";
import { semAcento } from "@golem/memoria";
import { lerObra } from "../../golem/src/frases-de-obra.ts";
import { acharMadeira } from "../../golem/src/nomes.ts";

export interface PedidoDaVila {
	casas: number;
	/** O que vale para todas as casas. */
	modelo: PedidoDeObra;
	/** Sem lugar, é onde está o Golem que for olhar o terreno. */
	onde?: { x: number; y?: number; z: number };
	/** "Perto do Golem2". */
	perto?: string;
	plantacao: boolean;
	/** `false`: sem bosque nem armazém. */
	uteis?: false;
}

/** O que se pode pedir ao chefe. */
export type OrdemDoChefe =
	| { tipo: "vila"; pedido: PedidoDaVila }
	| { tipo: "status" } | { tipo: "equipe" } | { tipo: "plano" } | { tipo: "para" } | { tipo: "continua" } | { tipo: "ajuda" }
	/** Esquece o resto do plano. O que está de pé fica. */
	| { tipo: "cancela" }
	| { tipo: "trocar"; id: number; pedido: PedidoDeObra }
	| { tipo: "tirar"; id: number }
	| { tipo: "acrescentar"; pedido: PedidoDeObra; vezes: number }
	| { tipo: "estilo"; pedido: PedidoDeObra }
	/** Olha a vila de novo e põe tocha onde houver ponto escuro. */
	| { tipo: "iluminar" }
	/** Uma ordem para um Golem só: "@Golem2 vem". */
	| { tipo: "recado"; golem: string; frase: string };

export const AJUDA = 'Peça: "faz uma vila com 6 casas de abeto", "status", "equipe", "plano", "troca a casa 3 por uma torre", "tira a casa 4", "mais uma cabana", "faz um bosque", "mais um armazém", "muda o estilo para pedra", "ilumina a vila", "para", "continua", "cancela a vila" ou "@Golem2 vem".';

const NUMEROS: Readonly<Record<string, number>> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 };
const NUMERO = `\\d{1,3}|${Object.keys(NUMEROS).join("|")}`;
const numero = (s: string) => NUMEROS[s] ?? Number(s);
export const CASAS_PADRAO = 6;
export const MAX_CASAS = 24;

/** "Uma torre de pedra", "de abeto", "moderna": a mesma leitura que o Golem faz quando pedem uma casa a ele. */
export function lerCasa(texto: string): PedidoDeObra | undefined {
	const t = semAcento(texto).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:uma?|outr[ao]) /, "").replace(/\bestilo (campo|fazenda)\b/, "de $1").replace(/\bestilo (?:de )?pedra\b/, "de pedra")
		.replace(/\b(?:em |no |de )?estilo (cabana|torre)\b/, "$1");
	if (!t) return {};
	for (const f of [t, `casa ${t}`, `casa de ${t}`]) {
		const [o] = lerObra(`faz uma ${f}`, {}, (n) => n, () => false) ?? [];
		if (o?.tipo === "trabalho" && o.tarefa.tipo === "construir" && !o.tarefa.pedido.campo && !o.tarefa.pedido.arquivo) return o.tarefa.pedido;
	}
	return undefined;
}

const FAZER = "(?:(?:pode|podem|quero|queria|vamos) )?(?:que )?(?:voces? )?(?:(?:me )?(?:faz|faca|facam|fazer|constroi|construa|construam|construir|ergue|erga|ergam|erguer|cria|crie|criem|criar|monta|monte|montem|montar|planeja|planeje|planejar) )?";
const VILA = new RegExp(`^${FAZER}(?:uma |outra |nossa |a )?(?:nova )?(pequena |grande )?(?:vila|vilarejo|aldeia)(?: nova| pequena| grande)?(?: (.*))?$`);

function lerVila(frase: string): PedidoDaVila | undefined {
	const p: PedidoDaVila = { casas: CASAS_PADRAO, modelo: {}, plantacao: true };
	// As coordenadas saem primeiro, enquanto ainda há sinal de menos.
	let f = semAcento(frase).replace(/(?:\b(?:em|no|nas coordenadas|perto de|nos?) +)\(?(-?\d+)[ ,]+(?:(-?\d+)[ ,]+)?(-?\d+)\)?/, (_, x: string, y: string | undefined, z: string) => {
		p.onde = { x: Number(x), z: Number(z), ...(y === undefined ? {} : { y: Number(y) }) };
		return " ";
	});
	f = f.replace(/\bperto (?:do|da|de) (?!mim)([a-z0-9_]{2,16})\b/, (_, nome: string) => { p.perto = nome; return " "; });
	const m = VILA.exec(f.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim());
	if (!m) return undefined;
	let resto = ` ${m[2] ?? ""} `;
	const tirar = (r: RegExp, fazer: (m: RegExpExecArray) => void = () => {}) => {
		const achou = r.exec(resto);
		if (!achou) return;
		fazer(achou);
		resto = resto.replace(achou[0], " ");
	};
	let modelo = "casa";
	tirar(new RegExp(` (?:com |de |para )?(${NUMERO}) (casas?|casinhas?|construcoes|construcao|predios?|cabanas?|chales?|torres?|sobrados?)(?= )`), (a) => {
		p.casas = numero(a[1]!);
		if (/^(cabana|chale|torre|casinha|sobrado)/.test(a[2]!)) modelo = a[2]!.replace(/s$/, "");
	});
	tirar(/ sem (?:plantacao|horta|fazenda)(?= )/, () => { p.plantacao = false; });
	tirar(/ sem (?:o )?(?:bosque|armazem|lugares uteis|predios uteis)(?: (?:e|nem) (?:o )?(?:bosque|armazem))?(?= )/, () => { p.uteis = false; });
	tirar(/ (?:e |com )?(?:com )?(?:plantacao|horta)(?= )/);
	tirar(/ (?:e |com )?(?:com )?(?:um )?bosque(?= )/);
	tirar(/ (?:e |com )?(?:com )?(?:um )?armazem(?= )/);
	tirar(/ (?:e |com )?(?:com )?(?:uma )?praca(?= )/);
	tirar(/ (?:e |com )?(?:com )?ruas?(?= )/);
	tirar(/ (?:e |com )?(?:com )?(?:luz|luzes|iluminacao)(?= )/);
	tirar(/ (?:por )?(?:aqui|ai)(?: perto)?(?= )/);
	const sobra = resto.replace(/ (?:pequenas|medias|grandes|modernas|rusticas)(?= )/g, (s) => s.slice(0, -1)).replace(/ todas?(?= )| e(?= *$)/g, " ").replace(/\s+/g, " ").trim();
	const lido = lerCasa(`${modelo} ${sobra}`.trim());
	if (!lido || !Number.isInteger(p.casas)) return undefined;
	p.modelo = lido;
	return p;
}

/** `undefined`: não é nada que o chefe conheça. */
export function lerFrase(frase: string): OrdemDoChefe | undefined {
	const recado = /^\s*@([A-Za-z0-9_]{2,16})[\s,:]+(\S.*)$/su.exec(frase);
	if (recado) return { tipo: "recado", golem: recado[1]!, frase: recado[2]!.trim() };
	const f = semAcento(frase).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:o )?chefe /, "").replace(/ por favor$/, "");
	if (/^(?:(?:a |nossa )?vila|status|como (?:esta|ta|vai|estao)(?: .*)?|andamento|situacao)$/.test(f)) return { tipo: "status" };
	if (/^(?:a )?(?:equipe|golens|golems|quem (?:esta|ta) .*)$/.test(f)) return { tipo: "equipe" };
	if (/^(?:(?:mostra|mostre|ver|qual e) )?(?:o )?(?:plano|lotes|mapa)(?: da vila)?$/.test(f)) return { tipo: "plano" };
	if (/^(?:(?:para|pare|parem|pausa|pausem|espera|esperem)(?: (?:tudo|todos|todo mundo|(?:todos )?(?:eles|os go?lems?|os golens)|a equipe(?: toda)?|o que (?:esta|estao|voces estao) fazendo|agora|um pouco))*|(?:manda|mande) (?:todos|todo mundo|eles|a equipe) parar(?:em)?)$/.test(f)) return { tipo: "para" };
	if (/^(?:continua|continue|continuem|volta|voltem|segue|retoma|pode continuar)(?: (?:a vila|o trabalho))?$/.test(f)) return { tipo: "continua" };
	if (/^(?:ajuda|help|o que (?:voce )?(?:sabe|pode) fazer)$/.test(f)) return { tipo: "ajuda" };
	if (/^(?:cancela|cancele|esquece|esqueca|desiste|desista)(?: d?[ao])? ?(?:vila|plano|resto|tudo)$/.test(f)) return { tipo: "cancela" };

	if (/^(?:ilumina|ilumine|iluminem|iluminar|clareia|clareie)(?: (?:tudo|(?:toda )?a vila(?: (?:toda|inteira))?))?$|^(?:(?:poe|ponham|coloca|coloquem|bota|botem) )?mais (?:luz|luzes|tochas?)(?: na vila)?$/.test(f)) return { tipo: "iluminar" };

	const LOTE = "(?:a |o )?(?:casa |lote |obra |construcao |numero )*(\\d{1,4})";
	const troca = new RegExp(`^(?:troca|troque|trocar|muda|mude|mudar) ${LOTE} (?:por|para|pra) (.+)$`).exec(f);
	if (troca) {
		const pedido = lerCasa(troca[2]!);
		return pedido && { tipo: "trocar", id: Number(troca[1]), pedido };
	}
	const tira = new RegExp(`^(?:tira|tire|tirar|remove|remova|cancela|cancele|apaga) ${LOTE}$`).exec(f);
	if (tira) return { tipo: "tirar", id: Number(tira[1]) };
	const mais = new RegExp(`^(?:(?:acrescenta|acrescente|adiciona|adicione|coloca|coloque|poe|bota) )?(?:mais )?(${NUMERO}) ((?:casa|casinha|casarao|cabana|chale|torre|sobrado|construcao|construcoe|predio)s?\\b.*)$`).exec(f);
	if (mais && /^(?:acrescent|adicion|coloc|poe|bota|mais)/.test(f)) {
		const pedido = lerCasa(mais[2]!.replace(/^(?:construcao|construcoes|predios?)/, "casa").replace(/^(\w+?)s\b/, "$1"));
		return pedido && { tipo: "acrescentar", pedido, vezes: numero(mais[1]!) };
	}
	const util = new RegExp(`^(?:(?:acrescenta|acrescente|adiciona|adicione|coloca|coloque|poe|bota|faz|faca|facam|constroi|construam|quero|precisamos de) )?(?:mais )?(${NUMERO}|outr[ao]) (.+?)(?: na vila| pr?a vila)?$`).exec(f);
	if (util) {
		const [t] = lerObra(`faz uma ${util[2]!.replace(/^plantacoes\b/, "plantacao").replace(/^(armazen|bosque|deposito)s\b/, (_, p: string) => (p === "armazen" ? "armazem" : p))}`, {}, (n) => n, () => false) ?? [];
		const pedido = t?.tipo === "trabalho" && t.tarefa.tipo === "construir" ? t.tarefa.pedido : undefined;
		if (pedido && (pedido.campo === "bosque" || pedido.campo === "plantacao" || pedido.modelo === "armazem")) return { tipo: "acrescentar", pedido, vezes: /^outr/.test(util[1]!) ? 1 : numero(util[1]!) };
	}
	const estilo = /^(?:muda|mude|mudar|troca|troque) (?:o |a )?(?:estilo|resto|madeira|material)(?: d[aeo]s? (?:vila|casas|resto))?(?: (?:que falta|todo))? (?:para|pra|por) (.+)$/.exec(f);
	if (estilo) {
		const especie = acharMadeira(estilo[1]!.replace(/^(?:madeira de|de) /, ""));
		const pedido = especie ? { madeira: especie } : lerCasa(estilo[1]!);
		return pedido && Object.keys(pedido).length > 0 ? { tipo: "estilo", pedido } : undefined;
	}
	const pedido = lerVila(frase.replace(/^\s*(?:o\s+)?chefe[\s,:]+/iu, ""));
	return pedido && { tipo: "vila", pedido };
}

const ENCHE = /^(?:e|ai|agora|entao|depois|ok|beleza|certo|bom|bem|gente|pessoal|galera|chefe|por favor)$/;
const COMECO = /^(?:(?:e|ai|agora|entao|depois|ok|beleza|certo|bom|bem|gente|pessoal|galera) )+/i;

/** Uma frase com várias ordens: "pare todos eles, vamos fazer uma vila". Só vale se todas forem entendidas. */
export function lerFrases(frase: string): OrdemDoChefe[] | undefined {
	const inteira = lerFrase(frase);
	if (inteira) return [inteira];
	// Um recado é para o Golem ler inteiro.
	if (/^\s*@/.test(frase)) return undefined;
	const pedacos = frase.split(/([,;.!?\n]+|\s(?:e|depois|então|entao)\s)/iu);
	const ordens: OrdemDoChefe[] = [];
	for (let i = 0; i < pedacos.length;) {
		if (!pedacos[i]!.trim() || ENCHE.test(semAcento(pedacos[i]!).trim())) {
			i += 2;
			continue;
		}
		// O pedaço mais comprido que faz sentido: a vírgula também separa "6 casas, praça e ruas".
		let fim = pedacos.length - (pedacos.length % 2 === 0 ? 2 : 1), ordem: OrdemDoChefe | undefined;
		for (; fim >= i && !ordem; fim -= 2) ordem = lerFrase(pedacos.slice(i, fim + 1).join("").trim().replace(COMECO, "").replace(/^então /iu, ""));
		if (!ordem) return undefined;
		ordens.push(ordem);
		i = fim + 4;
	}
	return ordens.length > 0 ? ordens : undefined;
}

/** Pede uma vila em algum pedaço da frase, mesmo que o resto não se entenda. */
export const falaDeVila = (frase: string): boolean => frase.split(/[,;.!?\n]+|\se\s/u).some((p) => lerFrase(p.trim())?.tipo === "vila");
