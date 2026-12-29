import type { Ordem, Tarefa } from "@golem/cerebro";
import type { Estilo, Lugar, Modelo, PedidoDeObra, Tamanho } from "@golem/construcao";
import { acharBicho, acharMadeira } from "./nomes.ts";

/** O que só se sabe fora da frase: um "ok" sozinho não diz nada, e "na mina velha" pode não ser um lugar. */
export interface Contexto {
	/** Há obra esperando a aprovação: de quem falou, ou de outro dono e quem falou é o principal. */
	espera?: "minha" | "de-outro" | undefined;
	/** Um dono batizou esse lugar? */
	lugar?: (nome: string) => boolean;
}

const OBRA = "casa|casinha|casarao|mansao|sobrado|cabana|cabaninha|chale|torre|torrezinha|celeiro|estalagem|taverna|pousada|armazem|deposito|galpao|(?:sala|casa) d[eo]s? baus?";
const LAVOURA = "plantacao|plantacaozinha|horta|fazenda|fazendinha|roca|lavoura";
const CURRAL = "cercado|cercadinho|curral|galinheiro|chiqueiro|criacao";
const ARVORES = "arvores?|madeiras?|troncos?";
const BOSQUE = `bosque|bosquezinho|florestinha|pomar|(?:plantacao|fazenda|farm) de (?:${ARVORES})`;
/** Uma mina com casa em cima. "Minera 6 ferros" é outra coisa. */
const MINA = "mina|minazinha|mineradora|casa (?:de mineracao|d[ao] (?:mina|mineradora|mineiro|minerador))";
const CAMPO = `${BOSQUE}|${LAVOURA}|${CURRAL}|${MINA}`;
/** Palavras com que uma obra pronta é chamada. */
export const NOME_DE_OBRA = new RegExp(`^(?:${OBRA}|${CAMPO}|obra|construcao)\\b`);
const TIPOS: Readonly<Record<string, PedidoDeObra>> = {
	casa: {}, casinha: { tamanho: "pequena" }, casarao: { tamanho: "grande" }, mansao: { tamanho: "grande" }, sobrado: { andares: 2 },
	cabana: { estilo: "cabana" }, cabaninha: { estilo: "cabana", tamanho: "pequena" }, chale: { modelo: "chale" },
	torre: { estilo: "torre" }, torrezinha: { estilo: "torre", tamanho: "pequena" },
	celeiro: { modelo: "celeiro" }, estalagem: { modelo: "estalagem" }, taverna: { modelo: "estalagem" }, pousada: { modelo: "estalagem" },
	armazem: { modelo: "armazem" }, deposito: { modelo: "armazem" }, galpao: { modelo: "armazem" },
};
const DE_BAUS = /^(?:sala|casa) d[eo]s? baus?$/;
const TAMANHO: readonly (readonly [RegExp, Tamanho])[] = [
	[/^(?:bem |muito )?(?:pequen(?:a|o|inha|inho)|simplesinha)(?= |$)/, "pequena"],
	[/^(?:de tamanho )?medi[ao](?= |$)/, "media"],
	[/^(?:bem |muito )?(?:grande|grandona|enorme|gigante)(?= |$)/, "grande"],
];
const ESTILO: readonly (readonly [RegExp, Estilo])[] = [
	[/^(?:(?:em|no|de) estilo )?(?:modern[ao]|modernista)(?= |$)/, "moderna"],
	[/^(?:(?:em|no|de) estilo )?medieval(?= |$)|^de campo(?= |$)/, "campo"],
	[/^(?:(?:em|no|de) estilo )?rustic[ao](?= |$)/, "rustico"],
	[/^(?:de|do|no|em estilo) deserto(?= |$)/, "deserto"],
];
const MODELO: readonly (readonly [RegExp, Modelo])[] = [
	[/^d[oe] (?:lenhador|lenhadores)(?= |$)/, "lenhador"], [/^d[oe] (?:pastor|pastores)(?= |$)/, "pastor"], [/^d[ea] fazenda(?= |$)/, "fazenda"], [/^em (?:formato de |forma de )?a(?= |$)/, "chale"],
];
/** Do nome mais longo para o mais curto: "tijolos de pedra" não é "tijolos". */
const PAREDE: readonly (readonly [RegExp, string])[] = [
	[/^de tijolos? de pedra(?= |$)/, "stone_bricks"], [/^de tijolos?(?= |$)/, "bricks"], [/^de (?:pedregulho|pedras?)(?= |$)/, "cobblestone"],
	[/^de arenito(?= |$)/, "sandstone"], [/^de (?:troncos?|toras?)(?= |$)/, "log"], [/^de (?:madeira|tabuas?)(?! de)(?= |$)/, "planks"],
];
const LUGAR: readonly (readonly [RegExp, Lugar])[] = [
	[/^(?:(?:bem )?(?:na|a|pela) (?:beira|beirada|margem|borda|orla) d[aoe]s?|(?:bem )?perto d[aoe]|(?:d|a)o lado d[aoe]|(?:em|de) frente (?:[ao]|pr?[ao]|para [ao])) (?:um |uma )?(?:agua|lago|lagoa|rio|riacho|mar|oceano|praia)(?= |$)/, "agua"],
	[/^(?:(?:bem |la )?no (?:alto|topo) d[aoe]|em cima d[aoe]) (?:um |uma )?(?:morro|montanha|colina|monte|serra)(?= |$)/, "alto"],
];
const ANDARES: Readonly<Record<string, number>> = { "1": 1, um: 1, "2": 2, dois: 2, "3": 3, tres: 3 };

const FAZER = "faz|faca|fazer|constroi|construa|construir|constroe|ergue|erga|erguer|levanta|levante|levantar|monta|monte|montar";
const PRA_MIM = "(?:pra|para) (?:mim|a gente|nos)";
/** "Faz a casa" pode ser qualquer uma; "faz a casa do pastor", só uma. */
const COM_NOME = "cabana do lenhador|casa do pastor|casa d[ea] fazenda|chale|celeiro|estalagem|armazem|sala d[eo]s? baus";
const PEDE = new RegExp(`^(?:me )?(?:(?:${FAZER})|(?:eu )?(?:quero|queria|preciso de)(?: (?:${FAZER}))?)(?: me| ${PRA_MIM})? (?:uma?|outr[ao]|[ao](?= (?:${COM_NOME}))) ((?:pequen[ao]|grande|enorme) )?(${OBRA})(?: (.+))?$`);
const PLANTA = new RegExp(`^(?:me )?(?:${FAZER}|quero)(?: ${PRA_MIM})? (?:[ao] )?(?:planta|arquivo|schem|schematic) (?:d[aeo] )?(.+?)(?: schem)?(?: aqui(?: perto)?)?$`);
const REPARA = /^(?:conserta|conserte|consertar|repara|repare|reparar|arruma|arrume|arrumar|restaura|restaure|restaurar|termina|termine|terminar|acaba|acabe|continua|continue) (?:[ao]|(?:a )?minha|ess[ae]|est[ae]|aquel[ae]) (.+)$/;

const FAZ_CAMPO = new RegExp(`^(?:me )?(?:(?:${FAZER}|cria|crie|criar|planta|plante)|(?:eu )?(?:quero|queria|preciso de)(?: (?:${FAZER}))?)(?: me| ${PRA_MIM})? (?:uma?|outr[ao]) ((?:pequen[ao]|grande) )?(${CAMPO})(?: (.+))?$`);
const PLANTA_TRIGO = /^(?:planta|plante|plantar|cultiva|cultive|cultivar)(?: (?:um pouco de|uns|umas|o|mais))? trigos?(?: (.+))?$/;
const PLANTA_ARVORE = new RegExp(`^(?:planta|plante|plantar)(?: (?:umas?|uns|algumas|alguns|mais|as))? (?:${ARVORES}|mudas?)(?: (.+))?$`);
const CORTA_BOSQUE = new RegExp(`^(?:corta|corte|cortar|colhe|colha|colher|replanta|replante|cuida|cuide|cuidar)(?: (?:as arvores|a madeira))? ?(?:o|a|d[oa]) (?:${BOSQUE})$`);
const CRIA = /^(?:cria|crie|criar|quero criar|comeca a criar)(?: (?:uma?s|algumas?|alguns|as|os))? ([a-z]+)(?: (.+))?$/;
const COLHE = new RegExp(`^(?:(?:colhe|colha|colher|replanta|replante|rega|regue)(?: (?:o|a|os|as|todo o))? (?:trigos?|${LAVOURA})|(?:cuida|cuide|cuidar) d[ao] (?:trigo|${LAVOURA}))(?: (?:pra|para) (?:mim|gente))?$`);
const ALIMENTA = new RegExp(`^(?:alimenta|alimente|alimentar|cuida d|cuide d|cuidar d|da comida pr?a|da comida para) ?[oa]s? (bichos|animais|bichinhos|${CURRAL}|[a-z]+)$`);
const ABRE_MINA = new RegExp(`^(?:me )?(?:abre|abra|abrir|cava|cave|cavar|escava|escave|escavar)(?: me| ${PRA_MIM})? (?:uma|outra) ((?:pequena|grande) )?(${MINA})(?: (.+))?$`);
const TRABALHA_NA_MINA = new RegExp(`^(?:trabalha|trabalhe|trabalhar|minera|minere|minerar|cava|cave|cavar|escava|escave|escavar|cuida|cuide|cuidar)(?: mais)?(?: um pouco)? (?:n?a|da) (?:nossa |minha |sua |tua )?(?:${MINA})(?: mais)?(?: um pouco)?$`);
const AUMENTA_MINA = new RegExp(`^(?:aumenta|aumente|aumentar|alonga|alongue|alongar|amplia|amplie|ampliar|expande|expanda|expandir|estende|estenda|estender)(?: mais)?(?: um pouco)? (?:a|os (?:corredores|tuneis) da) (?:nossa |minha |sua |tua )?(?:${MINA})(?: mais)?(?: um pouco)?$`);
/** O que a mina já é ou já dá: "rústica", "de ferro", "com uma casinha em cima", "pra ter minério sempre". */
const DA_MINA = /^(?:rustica|(?:de|pra|para|com)(?: (?:a gente |mim )?(?:ter|pegar|achar|tirar|minerar))? (?:ferro|diamantes?|carvao|ouro|cobre|redstone|pedras?|minerios?|mineracao)(?: e (?:ferro|diamantes?|carvao|ouro|cobre|redstone|pedras?|minerios?))?(?: sempre)?|com (?:um |uma )?(?:casa|casinha|cabana|telhado)(?: rustica| de madeira)?(?: (?:em|por) cima| na entrada)?)(?= |$)/;
const DE_CASA: Readonly<Record<string, string>> = { galinheiro: "chicken", chiqueiro: "pig" };

const NUMERO = "\\d{1,3}";
const LADO = new RegExp(`^(?:(?:um(?:a area)?|uma area|area|um quadrado|num raio|raio) )?(?:de |com |em )?(${NUMERO})(?: ?(?:por|x) ?(${NUMERO}))?(?: blocos?)?(?: de (?:lado|raio))?(?= |$)`);
const ILUMINA = /^(?:ilumina|ilumine|iluminar|clareia|clareie|clarear|(?:poe|ponha|por|coloca|coloque|colocar|bota|bote|botar|espalha|espalhe|espalhar) (?:umas |mais |as )?(?:tochas?|luz|luzes|iluminacao)|enche|encha|encher)(?: (.+))?$/;
const APLAINA = /^(?:aplaina|aplaine|aplainar|nivela|nivele|nivelar|planifica|planifique|planificar|alisa|alise|alisar|(?:deixa|deixe|deixar) (?:plano|reto|liso)|(?:deixa|deixe|deixar)(?= .*(?:plan[oa]|ret[oa]|lis[oa])(?: aqui)?$))(?: (.+))?$/;
const MAIOR_AREA = { luz: 128, plano: 48 } as const;

/** "Ilumina a vila", "aplaina 20 por 30 aqui para fazer um celeiro". `null`: é sobre isso, mas tem algo que só a IA entende. */
function lerTerreno(f: string, ctx: Contexto, comoEscrito: (nome: string) => string): { ordens: Ordem[]; depois?: string } | null | undefined {
	const luz = ILUMINA.exec(f);
	const m = luz ?? APLAINA.exec(f);
	if (!m) return undefined;
	const terreno = luz ? "luz" : "plano";
	const pedido: PedidoDeObra = { terreno };
	let onde: string | undefined;
	let resto = (m[1] ?? "").trim();
	if (/^(?:enche|encha|encher)/.test(f)) {
		if (!/(?:^| )(?:de|com) (?:tochas?|luz|luzes)$/.test(resto)) return undefined;
		resto = resto.replace(/ ?(?:de|com) (?:tochas?|luz|luzes)$/, "");
	}
	let depois: string | undefined;
	if (!luz) resto = resto.replace(/(?:^| )(?:pra|para) (?:(?:fazer|construir|por|colocar|botar) )?((?:um|uma) .+|(?:a |minha )?casa)$/, (_, obra: string) => {
		depois = `faz ${/^um/.test(obra) ? obra : "uma casa"}`;
		return "";
	}).trim();
	while (resto) {
		const antes = resto;
		resto = resto.replace(/^(?:tudo|bem|isso|isto|aqui(?: perto)?|por aqui|(?:daqui|de mim)|por perto|em volta|ao redor|d?ess?t?[ea] (?:lugar|area|parte|pedaco|terreno|chao|morro|solo)|[oa] (?:lugar|area|terreno|chao|morro|solo|regiao)|n?[oa] terreno|(?:com|de) tochas|(?:plan|ret|lis)[oa])(?= |$)/, "").trim();
		const lado = LADO.exec(resto);
		if (lado && pedido.largura === undefined) {
			const raio = /raio/.test(lado[0]);
			const [a, b] = [Number(lado[1]) * (raio ? 2 : 1), Number(lado[2] ?? lado[1]) * (raio ? 2 : 1)];
			if (Math.min(a, b) < 3 || Math.max(a, b) > MAIOR_AREA[terreno]) return null;
			pedido.largura = a;
			pedido.fundo = b;
			resto = resto.slice(lado[0].length).trim();
		}
		if (resto && resto === antes) {
			const lugar = /^(?:n[ao] |d[ao] |[ao] |em volta d[ao] |ao redor d[ao] |perto d[ao] )?(?:minha |nossa )?(.+)$/.exec(resto)![1]!;
			if (!/^(?:vila|base|casa)$/.test(lugar) && !NOME_DE_OBRA.test(lugar) && !ctx.lugar?.(lugar)) return null;
			onde = comoEscrito(lugar);
			resto = "";
		}
	}
	return { ordens: [{ tipo: "trabalho", tarefa: { tipo: "construir", pedido, ...(onde ? { onde } : {}) } }], ...(depois ? { depois } : {}) };
}

/** Plantações, cercados e o cuidado com eles. `null`: é sobre isso, mas tem algo que só a IA entende. */
function lerCampo(f: string): Ordem[] | null | undefined {
	const tarefa = (t: Tarefa): Ordem[] => [{ tipo: "trabalho", tarefa: t }];
	if (COLHE.test(f)) return tarefa({ tipo: "cuidar", de: "plantacao" });
	if (CORTA_BOSQUE.test(f)) return tarefa({ tipo: "cuidar", de: "bosque" });
	if (TRABALHA_NA_MINA.test(f)) return tarefa({ tipo: "cuidar", de: "mina" });
	if (AUMENTA_MINA.test(f)) return tarefa({ tipo: "cuidar", de: "mina", aumentar: true });
	const quem = ALIMENTA.exec(f)?.[1];
	if (quem && (/^(?:bichos|animais|bichinhos)$/.test(quem) || new RegExp(`^(?:${CURRAL})$`).test(quem) || criavel(quem))) return tarefa({ tipo: "cuidar", de: "cercado" });
	const pedido: PedidoDeObra = {};
	let resto = "";
	let m = FAZ_CAMPO.exec(f) ?? ABRE_MINA.exec(f);
	if (m) {
		const palavra = m[2]!;
		// "Plantação de carvalho" é de árvore; "de trigo", não.
		const especie = /^(?:plantacao|fazenda) de (?:carvalho (?:escuro|palido)|[a-z]+)/.exec(`${palavra} ${m[3] ?? ""}`)?.[0].replace(/^\w+ de /, "");
		pedido.campo = new RegExp(`^(?:${MINA})$`).test(palavra) ? "mina" : new RegExp(`^(?:${BOSQUE})$`).test(palavra) || (especie && acharMadeira(especie)) ? "bosque" : new RegExp(`^(?:${LAVOURA})$`).test(palavra) ? "plantacao" : "cercado";
		if (DE_CASA[palavra]) pedido.bicho = DE_CASA[palavra];
		if (/inh[ao]$/.test(palavra)) pedido.tamanho = "pequena";
		resto = `${m[1] ?? ""}${m[3] ?? ""}`.trim();
	} else if ((m = PLANTA_TRIGO.exec(f))) {
		pedido.campo = "plantacao";
		resto = m[1] ?? "";
	} else if ((m = PLANTA_ARVORE.exec(f))) {
		pedido.campo = "bosque";
		resto = m[1] ?? "";
	} else if ((m = CRIA.exec(f)) && criavel(m[1]!)) {
		pedido.campo = "cercado";
		pedido.bicho = criavel(m[1]!)!;
		resto = m[2] ?? "";
	} else return undefined;
	while (resto) {
		const antes = resto;
		resto = resto.replace(new RegExp(`^(?:aqui(?: perto)?|por aqui|perto (?:daqui|de mim)|${PRA_MIM})(?= |$)`), "").trim();
		for (const [r, t] of TAMANHO) if (r.test(resto)) {
			pedido.tamanho = t;
			resto = resto.replace(r, "").trim();
		}
		if (pedido.campo === "plantacao") resto = resto.replace(/^(?:de|com|pra|para) trigo(?= |$)/, "").trim();
		else if (pedido.campo === "bosque" || pedido.campo === "mina") {
			resto = pedido.campo === "mina" ? resto.replace(DA_MINA, "").trim() : resto.replace(new RegExp(`^(?:de|com|pra|para)(?: (?:ter|dar|pegar))? (?:${ARVORES})(?= |$)`), "").trim();
			const e = /^de (carvalho (?:escuro|palido)|[a-z]+)(?= |$)/.exec(resto);
			const especie = e && acharMadeira(e[1]!);
			if (especie && pedido.madeira === undefined) {
				pedido.madeira = especie;
				resto = resto.slice(e[0].length).trim();
			}
		} else {
			const b = /^(?:de|com|pra|para|pras|pros)(?: (?:as|os|umas|uns|criar))? ([a-z]+)(?= |$)/.exec(resto);
			const id = b && criavel(b[1]!);
			if (id && (pedido.bicho === undefined || pedido.bicho === id)) {
				pedido.bicho = id;
				resto = resto.slice(b[0].length).trim();
			}
		}
		if (resto === antes) return null;
	}
	return tarefa({ tipo: "construir", pedido });
}
const criavel = (nome: string): string | undefined => {
	const id = acharBicho(nome);
	return id && /^(?:cow|sheep|chicken|pig)$/.test(id) ? id : undefined;
};

/**
 * Casa pronta não muda de parede nem de andares. "Cabana rústica" é a do lenhador; "de pedra", a do pastor.
 * `undefined`: o pedido mistura coisas que nenhuma delas tem.
 */
function fecharRustico({ estilo, modelo, ...p }: PedidoDeObra, rustico: boolean): PedidoDeObra | undefined {
	if (!modelo && !rustico) return { ...(estilo ? { estilo } : {}), ...p };
	const { andares, ...semAndares } = p;
	if (p.parede !== undefined || (estilo && !["cabana", "pedra", "rustico"].includes(estilo))) return undefined;
	const qual = modelo ?? (estilo === "cabana" ? "lenhador" : estilo === "pedra" ? "pastor" : andares === 2 ? "estalagem" : undefined);
	if (andares !== undefined && andares !== (qual === "estalagem" ? 2 : 1)) return undefined;
	return { estilo: "rustico", ...(qual ? { modelo: qual } : {}), ...semAndares };
}

/** `undefined`: não é frase de obra, ou tem algo que só a IA entende. */
export function lerObra(f: string, ctx: Contexto, comoEscrito: (nome: string) => string, nomeLivre: (nome: string) => boolean): Ordem[] | undefined {
	const tarefa = (t: Tarefa): Ordem[] => [{ tipo: "trabalho", tarefa: t }];
	const reparo = REPARA.exec(f)?.[1];
	if (reparo && NOME_DE_OBRA.test(reparo)) {
		if (/^(?:obra|construcao)$/.test(reparo)) return tarefa({ tipo: "reparar" });
		return nomeLivre(reparo) ? tarefa({ tipo: "reparar", nome: comoEscrito(reparo) }) : undefined;
	}
	const chao = lerTerreno(f, ctx, comoEscrito);
	if (chao === null) return undefined;
	if (chao) {
		const casa = chao.depois === undefined ? [] : lerObra(chao.depois, ctx, comoEscrito, nomeLivre);
		return casa && [...chao.ordens, ...casa];
	}
	const campo = lerCampo(f);
	if (campo !== undefined) return campo ?? undefined;
	const planta = PLANTA.exec(f)?.[1];
	if (planta) return tarefa({ tipo: "construir", pedido: { arquivo: comoEscrito(planta) } });
	const m = PEDE.exec(f);
	if (!m) return undefined;
	// "Faz uma casa aqui com o terreno plano".
	const plano = /^(.+?) (?:com|em|num|no) (?:o |um )?(?:terreno|chao|lugar) (?:bem )?(?:plano|aplainado|nivelado|reto)$/.exec(f)?.[1];
	if (plano) {
		const casa = lerObra(plano, ctx, comoEscrito, nomeLivre);
		return casa && [...tarefa({ tipo: "construir", pedido: { terreno: "plano" } }), ...casa];
	}
	const pedido: PedidoDeObra = { ...TIPOS[DE_BAUS.test(m[2]!) ? "armazem" : m[2]!] };
	let onde: string | undefined;
	let rustico = false;
	let resto = `${m[1] ?? ""}${m[3] ?? ""}`.trim();
	/** Dizer duas vezes a mesma coisa, de jeitos diferentes, é assunto para a IA. */
	const por = <C extends keyof PedidoDeObra>(campo: C, valor: PedidoDeObra[C]) => {
		if (pedido[campo] !== undefined && pedido[campo] !== valor) return false;
		pedido[campo] = valor;
		return true;
	};
	const comer = (regra: RegExp) => {
		const achou = regra.exec(resto);
		if (achou) resto = resto.slice(achou[0].length).trim();
		return achou;
	};
	while (resto) {
		if (comer(new RegExp(`^(?:aqui(?: perto)?|por aqui|perto (?:daqui|de mim)|n?ess?t?e lugar|${PRA_MIM})(?= |$)`))) continue;
		const tamanho = TAMANHO.find(([r]) => comer(r));
		if (tamanho) {
			if (!por("tamanho", tamanho[1])) return undefined;
			continue;
		}
		const lado = LUGAR.find(([r]) => comer(r));
		if (lado) {
			if (!por("lugar", lado[1])) return undefined;
			continue;
		}
		const modelo = MODELO.find(([r]) => comer(r));
		if (modelo) {
			if (!por("modelo", modelo[1])) return undefined;
			continue;
		}
		const estilo = ESTILO.find(([r]) => comer(r));
		if (estilo?.[1] === "rustico") {
			rustico = true;
			continue;
		}
		if (estilo) {
			if (!por("estilo", estilo[1])) return undefined;
			continue;
		}
		const andares = comer(/^(?:de|com) (\d|um|dois|tres) (?:andar(?:es)?|pisos?|pavimentos?)(?= |$)/);
		if (andares) {
			const n = ANDARES[andares[1]!];
			if (n === undefined || !por("andares", n)) return undefined;
			continue;
		}
		if (comer(/^terrea(?= |$)/)) {
			if (!por("andares", 1)) return undefined;
			continue;
		}
		const parede = PAREDE.find(([r]) => comer(r))?.[1];
		if (parede) {
			// Casa de pedra e casa de arenito são estilos prontos; cabana e torre só mudam a parede.
			const deEstilo = pedido.estilo ? undefined : parede === "cobblestone" ? "pedra" : parede === "sandstone" ? "deserto" : undefined;
			if (!(deEstilo ? por("estilo", deEstilo) : por("parede", parede))) return undefined;
			continue;
		}
		const madeira = comer(/^(?:de|em) (?:madeira de )?(carvalho (?:escuro|palido)|\w+)(?= |$)/);
		const especie = madeira && acharMadeira(madeira[1]!);
		if (especie) {
			if (!por("madeira", especie)) return undefined;
			continue;
		}
		const lugar = madeira ? undefined : /^(?:na|no|em|la na|la no|perto d[ao]|[ad]o lado d[ao]) (.+)$/.exec(resto)?.[1];
		if (!lugar || !ctx.lugar?.(lugar)) return undefined;
		onde = comoEscrito(lugar);
		resto = "";
	}
	const fechado = fecharRustico(pedido, rustico);
	return fechado && tarefa({ tipo: "construir", pedido: fechado, ...(onde ? { onde } : {}) });
}

const ANTES = "(?:(?:golem|sim|ok|okay|ta bom|beleza|blz|perfeito|gostei|legal|certo|fechado) )*";
const SO_OK = /^(?=.*(?:ok|sim|pode|ta bom))(?:(?:ok|okay|sim|pode|pode sim|ta bom|por favor|golem)(?: |$))+$/;
const LIBERA = new RegExp(`^${ANTES}(?:(?:pode|podem) (?:construir|comecar|erguer|levantar|fazer)(?: (?:a|essa|esta|minha) (?:${OBRA}|obra|construcao))?(?: (?:sim|agora|ja))?|(?:esta |ta )?aprovad[ao]|aprovo|aprova|aprove|manda ver)(?: por favor| golem)?$`);
const LIBERA_NUMERO = /^(?:pode (?:construir|comecar)|aprova|aprovo|aprove|aprovad[ao])(?: [oa])?(?: (?:pedido|obra|projeto))?(?: numero)? ?#? ?(\d{1,6})$/;

/** `frase` inteira, já em minúsculas, sem acento e sem pontuação. Pergunta não aprova nada. */
export function lerAprovacao(frase: string, ctx: Contexto): Ordem[] | undefined {
	if (frase.includes("?")) return undefined;
	const f = frase.replace(/[^a-z0-9# ]+/g, " ").replace(/ +/g, " ").trim();
	const numero = LIBERA_NUMERO.exec(f)?.[1];
	if (numero) return [{ tipo: "aprovar", id: Number(numero) }];
	const vale = ctx.espera === "minha" ? SO_OK.test(f) || LIBERA.test(f) : ctx.espera === "de-outro" && LIBERA.test(f);
	return vale ? [{ tipo: "aprovar" }] : undefined;
}
