import type { Modo, Ordem, Tarefa } from "@golem/cerebro";
import { lugarComum, semAcento } from "@golem/memoria";
import type { Jogo } from "@golem/planejador";
import { type Contexto, lerAprovacao, lerObra } from "./frases-de-obra.ts";
import { lerPercepcao } from "./frases-de-percepcao.ts";
import { acharBicho, acharItem, itensComNome } from "./nomes.ts";

export type { Modo, Ordem };

const MAX_ORDENS = 10;
/** Um inventário inteiro. Acima disso é mais provável ser engano. */
const MAX_ITENS = 36 * 64;
const MAX_BICHOS = 64;

const NUMEROS = new Map(Object.entries({
	um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14,
	quinze: 15, dezesseis: 16, dezassete: 17, dezesete: 17, dezessete: 17, dezoito: 18, dezenove: 19, dezanove: 19, vinte: 20,
}));
const NUM = `(?:\\d{1,4}|${[...NUMEROS.keys()].join("|")})`;

/** Coisas que se pede sem dizer quantas. Das outras, 1 raramente é o que a pessoa quer. */
const UNICO = /_(pickaxe|axe|shovel|hoe|sword|spear|helmet|chestplate|leggings|boots|bed|boat|raft)$|^(shield|bucket|shears|bow|crossbow|fishing_rod|flint_and_steel|compass|clock|map|spyglass|saddle|crafting_table|furnace|blast_furnace|smoker|chest|barrel|anvil|stonecutter|smithing_table|enchanting_table)$/;
/** Podem ser de alguém: só com uma frase que a IA leia por inteiro. */
const NAO_CACAR = new Set(["villager", "wandering_trader", "iron_golem", "snow_golem", "wolf", "cat", "parrot", "horse", "donkey", "mule", "llama", "camel", "allay", "axolotl", "sniffer"]);

const VOCE = "(?:voce|vc|ce|tu)";
const AQUI = "(?:d?aqui|(?:d?ess?t?e) (?:lugar|ponto|local)(?: aqui)?|isso aqui)";
const PEGAR = "pega|pegue|pegar|consegue|consiga|conseguir|arruma|arrume|arrumar|arranja|arranje|arranjar|junta|junte|juntar|coleta|colete|coletar|minera|minere|minerar|corta|corte|cortar|busca|busque|buscar|cata|cate|catar|faz|faca|fazer|fabrica|fabrique|fabricar|crafta|crafte|craftar";
const TRAZER = "traz|traga|trazer";
const DAR = "da|de|dar|ve";
const ENTREGAR = "entrega|entregue|entregar|devolve|devolva|devolver|passa|passe|passar";
const PRA_MIM = "(?:pra|para) (?:mim|a gente|nos)";

const SIMPLES: readonly (readonly [RegExp, Ordem])[] = [
	[/^(?:para|pare|parar|stop)(?: (?:para|pare|tudo|quieto|parado|imediatamente|com isso))*$/, { tipo: "para" }],
	[new RegExp(`^(?:para|pare) o que (?:${VOCE} )?(?:esta|ta) fazendo$|^(?:fica|fique) parado$`), { tipo: "para" }],
	[/^(?:continua|continue|continuar)(?: (?:trabalhando|o trabalho|o que estava fazendo))?$|^(?:volta|volte|voltar) (?:a|pro|para o|ao) trabalh(?:o|ar)$/, { tipo: "continua" }],
	[/^(?:vem|venha|vir)(?: (?:ca|aqui|pra ca|para ca|ate aqui|ate mim|(?:pra |para )?perto(?: de mim)?|pra perto de mim))?$|^(?:chega|cola|volta|volte) (?:aqui|ca|pra ca|pra mim)$/, { tipo: "vem" }],
	[/^(?:me )?(?:segue|siga|seguir|acompanha|acompanhe|acompanhar)(?: (?:eu|me|a gente))?$|^(?:vem|venha|vir) (?:comigo|junto|atras de mim|com a gente)$/, { tipo: "segue" }],
	[new RegExp(`^status$|^(?:o )?que (?:E que )?(?:${VOCE} )?(?:esta|ta) fazendo$|^(?:esta|ta) fazendo o que$|^como (?:${VOCE} )?(?:esta|ta)$|^(?:onde|aonde|cade) ${VOCE}(?: (?:esta|ta|anda))?$|^(?:esta|ta) (?:onde|aonde)$`), { tipo: "status" }],
	[/^(?:(?:mostra|mostre|ve|qual(?: E)?|como (?:esta|ta)) )?(?:a )?(?:sua )?fila(?: de (?:pedidos|tarefas))?$|^(?:o )?que tem na fila$|^(?:quais (?:sao )?|lista |liste |mostra )(?:os )?pedidos$/, { tipo: "fila" }],
	[new RegExp(`^(?:(?:mostra|mostre|conta|conte|le|leia)(?: pra mim)? )?(?:(?:o |a |seu |teu )*diario|(?:o |as )?(?:novidades|resumo do dia))$|^(?:me )?(?:(?:conta|conte|fala|fale|diz|diga) (?:pra mim )?)?(?:o )?(?:que|como) (?:foi (?:o )?(?:seu |teu )?dia|(?:E que )?(?:${VOCE} )?(?:ja )?(?:fez|andou fazendo|aprontou|construiu)(?: (?:hoje|ate agora|enquanto eu (?:dormia|estava fora)|de bom|essa noite))*)$`), { tipo: "diario" }],
	[/^(?:cancela|cancele|cancelar)(?: tudo| (?:todos )?(?:os )?meus pedidos)?$/, { tipo: "cancela" }],
	[/^(?:guarda|guarde|guardar|deposita|deposite|depositar)(?: (?:tudo|(?:as|suas) coisas|(?:os|seus) itens))(?: (?:n?o|nos|em um|num) baus?| na base)?$|^(?:poe|coloca|coloque|bota|bote) (?:tudo|(?:as|suas) coisas|(?:os|seus) itens) n?os? baus?$|^(?:esvazia|esvazie|esvaziar) (?:o|seu) inventario$/, { tipo: "trabalho", tarefa: { tipo: "guardar" } }],
	[/^(?:dorme|durma|dormir)(?: um pouco)?$|^(?:vai|va|ir) (?:pra|para a) cama$|^(?:vai )?(?:deita|deitar)$|^hora de dormir$/, { tipo: "trabalho", tarefa: { tipo: "dormir" } }],
	[/^(?:explora|explore|explorar)(?: (?:por|por ai|por aqui|por perto|o mundo|o mapa|a area|a regiao|os arredores|em volta|ao redor))?$|^(?:sai|sair|saia) explorando$|^(?:da|dar|de) uma (?:volta|explorada)(?: por ai)?$/, { tipo: "trabalho", tarefa: { tipo: "explorar" } }],
];

const NEGA = /\b(?:nao|nunca|jamais|nem|nada)\b/;
/** Aparecem em frase que continua, não em nome de lugar. */
const FORA_DE_NOME = /\b(?:E|ou|que|se|quando|enquanto|ate|pra|para|pro|com|sem|nao|mais|menos|tudo|nada|isso|isto|aquilo|voce|vc|eu|mim|comigo|ele|ela|eles|elas|agora|depois|antes|onde|aqui|ali|la|ca|perto|pedido|pedidos|ordem|tarefa|trabalho|modo|blocos?|direcao)\b/;
const COMECO_VAGO = /^(?:(?:frente|tras|cima|baixo|lado|direita|esquerda|norte|sul|leste|oeste|fora|dentro|longe|nether|end|inferno)\b|\d)/;
const INFINITIVO = /\b(?!(?:mar|bar|altar|pomar|lugar|lar|colher|mulher)\b)\w{2,}(?:ar|er|ir)\b/;
const PALAVRA_DE_LUGAR = /^(?:minha |nossa )?(?:mina|casa|casinha|fazenda|torre|ponte|castelo|horta|plantacao|caverna|loja|porto|templo|deposito|armazem|quarto|farm|cidade|ilha|acampamento|entrada|jardim|celeiro|estabulo|cabana|cabaninha|chale|sobrado|mansao|obra)\b/;

interface Contagem { n: number | undefined; resto: string; definido: boolean }

/** "um pack de ferro" → 64 e "ferro". `definido`: "o ferro", o que ele já tem. */
function contar(texto: string): Contagem | undefined {
	const artigo = /^(?:tod[oa]s? )?(?:[ao]s?|(?:o )?(?:meu|seu)s?|(?:a )?(?:minha|sua)s?) (?=\S)/.exec(texto);
	const t = (artigo ? texto.slice(artigo[0].length) : texto).replace(/^(?:(?:mais|uns|umas|so|apenas|pelo menos) )+(?=\d|\w+ \w)/, "");
	const meia = /^(?:(meia duzia)|meio (?:pack|stack)) (?:de )?(\S.*)$/.exec(t);
	if (meia) return { n: meia[1] ? 6 : 32, resto: meia[2]!, definido: false };
	const m = new RegExp(`^(${NUM}) ?x? (?:(packs?|stacks?|pilhas?|duzias?) (?:de )?)?(\\S.*)$`).exec(t);
	if (!m) return { n: undefined, resto: t, definido: artigo !== null };
	const n = (NUMEROS.get(m[1]!) ?? Number(m[1])) * (!m[2] ? 1 : m[2].startsWith("duzia") ? 12 : 64);
	const resto = m[3]!, semDe = resto.replace(/^de /, "");
	// "Dez de areia" são dez areias. "Duas de ferro" fala de algo dito antes, como picaretas; dez de ferro, ninguém pede picareta.
	const deAlgo = semDe !== resto && !/^duas$|^uma$/.test(m[1]!) && (n >= 8 || !FAZ_FERRAMENTA.test(semDe));
	return /^d[eoa]s? /.test(resto) && !deAlgo ? undefined : { n, resto: semDe, definido: artigo !== null };
}
const FAZ_FERRAMENTA = /^(?:ferro|ouro|diamante|pedra|madeira|couro|cobre|netherita?e?)s?$/;

/** Uma ordem só, já em minúsculas e sem acento. */
function lerParte(f: string, jogo: Jogo, comoEscrito: (nome: string) => string, ctx: Contexto): Ordem[] | undefined {
	const tarefa = (t: Tarefa): Ordem[] => [{ tipo: "trabalho", tarefa: t }];
	let m: RegExpExecArray | null;

	if ((m = /^(?:nao precisa(?: mais)?(?: de)? (?:manter|ter sempre)|nao (?:mantem|mantenha)(?: mais)?|(?:para|pare|parar|deixa) de manter|(?:cancela|tira|remove) a meta d[eoa]s?) (?:mais )?(.+)$/.exec(f))) {
		const item = acharItem(contar(m[1]!)?.resto ?? "", jogo);
		return item ? [{ tipo: "manter", item, quantidade: 0 }] : undefined;
	}
	if ((m = /^(?:(?:lembra|lembre|lembrar|anota|anote|saiba|nao esquece|nao esqueca)(?: de)? que )(?:eu )?((?:nao )?(?:prefiro|gosto|adoro|odeio|detesto) .+)$/.exec(f))) {
		return [{ tipo: "preferir", texto: comoEscrito(m[1]!) }];
	}
	if ((m = /^(?:eu )?((?:prefiro|(?:nao )?gosto (?:mais |muito )?de|adoro|odeio|detesto) (.+))$/.exec(f))) {
		const sobre = m[2]!;
		return itensComNome(sobre).length > 0 || acharItem(sobre, jogo) || acharBicho(sobre) || lugarComum(sobre) ? [{ tipo: "preferir", texto: comoEscrito(m[1]!) }] : undefined;
	}
	const percepcao = lerPercepcao(f);
	if (percepcao) return percepcao;
	if (NEGA.test(f)) return undefined;

	for (const [frase, ordem] of SIMPLES) if (frase.test(f)) return [ordem];
	if ((m = /^(?:cancela|cancele|cancelar) (?:[oa] )?(?:(?:pedido|ordem|tarefa|trabalho) )?(?:numero )?#? ?(\d{1,6})$/.exec(f))) return [{ tipo: "cancela", id: Number(m[1]) }];
	if ((m = /^(?:(?:muda|mude|mudar|troca|troque|trocar|passa|passe|vai|volta|volte|entra|entre|entrar|fica|fique|ficar|ativa|ative|liga|ligue)(?: (?:pra|pro|para|no|em|o|ao))* )?modo (?:de )?(autonomo|ajudante)$|^(?:vira|vire|seja) (?:um )?(autonomo|ajudante)$/.exec(f))) return [{ tipo: "modo", modo: (m[1] ?? m[2]) as Modo }];

	const nomeLivre = (n: string) => n.split(" ").length <= 5 && /[a-z]{2}/.test(n) && !FORA_DE_NOME.test(n) && !COMECO_VAGO.test(n) && !INFINITIVO.test(n);
	const conhecido = (n: string) => itensComNome(n).length > 0 || acharItem(n, jogo) !== undefined || acharBicho(n) !== undefined;
	const semArtigo = (n: string) => n.replace(/^(?:[ao]s?) (?=\S)/, "");
	// "A casa" pode ser a base ou uma casa que ele construiu: quem decide é quem conhece as obras.
	const chaveDoLugar = (n: string) => (n === "casa" ? n : lugarComum(n)?.chave);

	const obra = lerObra(f, ctx, comoEscrito, nomeLivre);
	if (obra) return obra;

	if ((m = new RegExp(`^(?:lembra|lembre|lembrar|marca|marque|marcar|salva|salve|salvar|guarda|guarde|grava|grave|anota|anote)(?: (?:se )?de)? ${AQUI} (?:como(?: sendo)? )?(.+)$`).exec(f)
		?? new RegExp(`^(?:chama|chame|chamar) ${AQUI} de (.+)$`).exec(f)
		?? new RegExp(`^(?:lembra|lembre|lembrar)(?: de)? que ${AQUI} (?:E|eh|fica) [oa] (.+)$`).exec(f))) {
		const nome = semArtigo(m[1]!);
		return nomeLivre(nome) ? [{ tipo: "marcar", nome: comoEscrito(nome) }] : undefined;
	}
	if ((m = /^(?:esquece|esqueca|esquecer|desmarca|desmarque|apaga|apague|remove)(?: d[eoa])? (?:[oa] )?(lugar |local |ponto |marcacao )?(?:chamad[oa] )?(.+)$/.exec(f))) {
		const nome = semArtigo(m[2]!);
		if (!nomeLivre(nome) || /^(?:apag|remove)/.test(f) && !m[1]) return undefined;
		// "Esquece o ferro" pode ser desistir de um pedido.
		return m[1] || !conhecido(nome) ? [{ tipo: "esquecer", nome: comoEscrito(nome) }] : undefined;
	}

	const AREA = `(?:${AQUI}|(?:ess?t?a |a )?(?:area|regiao|construcao|casa|vila)(?: (?:toda|inteira))?(?: aqui)?|tudo aqui)`;
	if ((m = new RegExp(`^(?:protege|proteja|proteger|preserva|preserve) ${AREA}(?: (?:em|num raio de|com|de|ate) (\\d{1,3})(?: blocos)?)?$`).exec(f))) {
		const raio = m[1] === undefined ? undefined : Number(m[1]);
		return raio === undefined ? [{ tipo: "proteger" }] : raio >= 1 && raio <= 128 ? [{ tipo: "proteger", raio }] : undefined;
	}
	if (new RegExp(`^(?:desprotege|desproteja|desproteger|libera|libere|liberar|pode mexer(?: n)?) ?${AREA}$`).test(f)) return [{ tipo: "desproteger" }];

	const maisPerto = "(?: mais (?:perto|proxim[oa]))?(?: daqui)?";
	if ((m = new RegExp(`^(?:(?:me )?(?:sabe|diz|diga|fala|mostra) )?(?:onde|aonde|cade|kd) (?:(?:E )?(?:que )?(?:(tem|fica|ficam|E|eh|esta|estao|ta|tao|existe)|(?:eu |a gente )?(?:acho|encontro|consigo|pego)) )?(?:mais )?(?:(?:algum|alguma|uma?|[ao]s?) )?(.+?)${maisPerto}(?: por aqui| por perto| aqui perto| aqui)?$`).exec(f)
		?? new RegExp(`^(qual)(?: E)? [ao] (.+) mais (?:perto|proxim[oa])$`).exec(f)
		?? /^(tem) (?:algum|alguma|uma?) (.+) (?:por aqui|por perto|aqui perto)$/.exec(f))) {
		const alvo = m[2]!;
		if (/^(?:madeira|arvore|tronco)s?$/.test(alvo)) return [{ tipo: "onde", procurar: "log" }];
		const chave = chaveDoLugar(alvo) ?? acharItem(alvo, jogo) ?? acharBicho(alvo);
		if (chave) return [{ tipo: "onde", procurar: chave }];
		return nomeLivre(alvo) && (/^(?:fica|E|eh)$/.test(m[1] ?? "") || PALAVRA_DE_LUGAR.test(alvo)) ? [{ tipo: "onde", procurar: comoEscrito(alvo) }] : undefined;
	}

	if ((m = new RegExp(`^(?:me )?(?:procura|procure|procurar|acha|ache|achar|encontra|encontre|encontrar)(?: por| ${PRA_MIM})? (?:(?:algum|alguma|uns|umas|uma?|[ao]s?) )?(.+?)${maisPerto}(?: ${PRA_MIM}| por aqui| por)?$`).exec(f))) {
		const l = lugarComum(m[1]!);
		const procurar = l ? (/^(?:recurso|estrutura|bioma)$/.test(l.tipo) ? l.chave : undefined) : acharBicho(m[1]!);
		return procurar ? tarefa({ tipo: "explorar", procurar }) : undefined;
	}

	if ((m = new RegExp(`^(?:vai|va|ir|volta|volte|voltar|retorna|retorne|retornar|corre|corra)(?: la)?(?: de volta)? (?:pra|pro|para|ate|na|no|a|ao)(?: (?:uma?|[ao]))? (.+?)${maisPerto}$`).exec(f))) {
		const chave = chaveDoLugar(m[1]!);
		if (chave) return tarefa({ tipo: "ir", lugar: chave });
		return nomeLivre(m[1]!) && !conhecido(m[1]!) ? tarefa({ tipo: "ir", lugar: comoEscrito(m[1]!) }) : undefined;
	}

	if ((m = new RegExp(`^(?:mata|mate|matar|caca|cace|cacar)(?: mais)? (?:(${NUM})|([oa])) (.+)$`).exec(f))) {
		const bicho = acharBicho(m[3]!);
		const quantidade = m[2] ? 1 : (NUMEROS.get(m[1]!) ?? Number(m[1]));
		// "Mata o zumbi" é um; "mata as vacas" não diz quantas.
		return bicho && !NAO_CACAR.has(bicho) && quantidade > 0 && quantidade <= MAX_BICHOS ? tarefa({ tipo: "cacar", bicho, quantidade }) : undefined;
	}

	if ((m = /^(?:mantem|mantenha|manter|(?:deixa|deixe|tenha|ter|tem) sempre|sempre (?:tenha|ter|mantem|mantenha))(?: sempre| pelo menos| no minimo)* (.+?)(?: sempre| em estoque| no estoque| no inventario| com voce)*$/.exec(f))) {
		const c = contar(m[1]!);
		const item = c && acharItem(c.resto, jogo);
		return item && c.n !== undefined && c.n <= MAX_ITENS ? [{ tipo: "manter", item, quantidade: c.n }] : undefined;
	}

	/** O item e quantos, só quando a frase deixa os dois claros. */
	const itens = (texto: string): { item: string; quantidade: number }[] | undefined => {
		const c = contar(texto);
		if (!c || c.definido || (c.n !== undefined && (c.n < 1 || c.n > MAX_ITENS))) return undefined;
		const conjunto = /^(?:armadura|conjunto de armadura)(?: completa)? (de \w+?)(?: completa)?$/.exec(c.resto);
		if (conjunto) {
			const pecas = ["capacete", "peitoral", "calcas", "botas"].map((p) => acharItem(`${p} ${conjunto[1]}`, jogo));
			return pecas.every((p) => p !== undefined) ? pecas.map((item) => ({ item, quantidade: c.n ?? 1 })) : undefined;
		}
		const item = acharItem(c.resto, jogo);
		if (!item) return undefined;
		const variasSemDizer = c.n === undefined && (!UNICO.test(item) || (/^\w+s\b/.test(c.resto) && !/_(?:leggings|boots)$|^shears$/.test(item)));
		return variasSemDizer ? undefined : [{ item, quantidade: c.n ?? 1 }];
	};
	const obter = (texto: string, modo: "ter" | "fazer", entregar: boolean) =>
		itens(texto)?.map((i): Ordem => ({ tipo: "trabalho", tarefa: { tipo: "obter", modo, ...i, entregar } }));

	if ((m = /^(?:tenha|ter|garante|garanta) (.+?)(?: com voce| no inventario)?$/.exec(f))) return obter(m[1]!, "ter", false);

	// "Me entrega 6 ferros", "me dá o ferro": o que já tem. "Me dá 6 ferros": consegue e leva.
	const quem = new RegExp(`^(me )?(?:(${ENTREGAR})|(${DAR}))( me)? (.+?)( ${PRA_MIM})?$`).exec(f);
	if (quem) {
		const pessoal = quem[1] ?? quem[4] ?? quem[6];
		const c = contar(quem[5]!);
		if (!c || (!pessoal && !quem[2]?.startsWith("entreg"))) return undefined;
		if (quem[3] && !c.definido) return obter(quem[5]!, "fazer", true);
		const item = acharItem(c.resto, jogo);
		if (!item || (c.n !== undefined && (c.n < 1 || c.n > MAX_ITENS))) return undefined;
		return tarefa({ tipo: "entregar", item, ...(c.n === undefined ? {} : { quantidade: c.n }) });
	}

	if ((m = new RegExp(`^(?:eu )?(?:quero|(?:to |estou )?precisando de|preciso de) (.+)$`).exec(f))) return obter(m[1]!, "fazer", true);
	if ((m = new RegExp(`^(me )?(?:(${TRAZER})|${PEGAR})( me| ${PRA_MIM})? (.+?)( ${PRA_MIM}| aqui)?$`).exec(f))) return obter(m[4]!, "fazer", Boolean(m[1] ?? m[2] ?? m[3] ?? m[5]));
	return undefined;
}

const CORTESIA = "por favor|por gentileza|pfv|pfvr|pf|cara|mano|golem|beleza|blz|ok|ta bom";
const ANTES = new RegExp(`^(?:(?:${CORTESIA}|e ai|ei|oi|ola|opa|agora|entao|ai|certo|primeiro|tambem|${VOCE})(?= |$) ?)+`);
const DEPOIS = new RegExp(`(?:^| )(?:${CORTESIA}|(?<!por )ai|ae|agora|ja|logo|rapido|rapidinho|valeu|vlw|obrigad[oa]|tambem|viu)$`);

function limpar(parte: string): string {
	let p = parte.trim();
	// "Você tá onde?" e "onde tá você?" precisam continuar inteiras.
	p = p.replace(ANTES, "");
	for (let antes = ""; antes !== p;) p = (antes = p).replace(DEPOIS, "").trim();
	return p
		.replace(new RegExp(`^(?:quero|queria|gostaria) que (?:${VOCE} )?`), "")
		.replace(/^(?:pode|podia|poderia|consegue|da pra|da para)(?: (?:por favor|ja))? (?=(?:me )?\w+[aei]r\b)/, "")
		.replace(/^(?:vai|va)(?: la| logo)? (?=(?:me )?\w{2,}[aei]r\b)/, "")
		// O motivo de iluminar não muda o pedido, e o "não" dele não nega nada.
		.replace(/^((?:ilumin|clare|poe|bota|coloca|espalha|enche).*?)(?: que e)? (?:pra|para)(?: que)? nao (?:mais )?(?:nasc|spawn|aparec|ter|vir|surg)\w*(?: mais)?(?: (?:nenhum |os )?(?:monstros?|mobs?|bichos?|zumbis?|creepers?|nada))?(?: (?:aqui|ali|la|na vila|perto|por perto))?$/, "$1")
		.trim();
}

/** Só completam a parte anterior: "pega 6 ferros e me traz". */
const ME_TRAZ = new RegExp(`^(?:me (?:${TRAZER}|${ENTREGAR}|${DAR})|(?:${TRAZER}|entrega|entregar)(?: aqui| ${PRA_MIM}))(?: tudo)?$`);
const VERBO = new RegExp(`^(?:me |eu )?(?:quero|preciso de|${PEGAR}|${TRAZER}|${DAR}|${ENTREGAR}|mata|mate|matar|caca|cace|cacar|mantem|mantenha|manter|tenha)(?: me| ${PRA_MIM})?(?= )`);
/** Valem na hora em que chegam. Depois de um trabalho, sairiam na ordem errada. `vem` o gerente põe na fila. */
const FALA = "(?:manda|mande|mandar|envia|envie|escreve|escreva|escrever|fala|fale|falar|diz|diga|posta|poste|avisa|avise)";
const NO_CHAT = "(?:no|pelo) chat(?: do jogo)?(?! do jogo)";
const RECADO = "(?:(?:uma? )?(?:mensagem|msg|recado) )?";
/** "Manda no chat: bom dia", 'fala "oi" no chat': o texto, como a pessoa escreveu. */
export function lerFala(frase: string): string | undefined {
	const f = frase.normalize("NFC").trim();
	const m = new RegExp(`^${FALA} (?:${RECADO}${NO_CHAT}|${NO_CHAT}(?: (?:uma? )?(?:mensagem|msg|recado))?)(?: ?[:,]| (?:que|um|uma|assim|dizendo(?: que)?|escrito))*(?: ?:)? ?(\\S.*)$`, "isu").exec(f)
		?? new RegExp(`^${FALA} ${RECADO}(["“'].+["”'])(?: ${NO_CHAT})$`, "isu").exec(f);
	const texto = m?.[1]!.replace(/^["“'](.*)["”'][.!]?$/s, "$1").trim();
	return texto || undefined;
}

/** "Vai até o Beto", "segue o Beto", "dá tp no Beto". Só o código não sabe se o nome é de um jogador ou de um lugar: isso se vê no mundo. */
export function pedeJogador(frase: string): { tipo: "vem" | "segue"; quem: string } | undefined {
	const f = semAcento(frase.trim()).toLowerCase().replace(/[.!?]+$/, "");
	const m = /^(?:(?:da|de|dar|faz|faca|usa|use) )?(?:so )?(?:um |o )?\/?(?:tp|teleporte?|teleporta) (?:n[oa]|em|pr[oa]|para(?: [oa])?|ate(?: [oa])?) (\w{3,16})$|^(?:vai|va|ir|corre|anda) (?:ate|pr[oa]|para|n[oa]|(?:pra |para )?(?:perto|junto) d[eoa])(?: [oa])? (\w{3,16})$/.exec(f);
	// O nome como a pessoa escreveu.
	const nome = (n: string) => { const i = frase.toLowerCase().lastIndexOf(n); return i < 0 ? n : frase.slice(i, i + n.length); };
	if (m) return { tipo: "vem", quem: nome((m[1] ?? m[2])!) };
	const s = /^(?:segue|siga|seguir|acompanha|acompanhe)(?: [oa])? (\w{3,16})$|^vai (?:com|atras d[eoa])(?: [oa])? (\w{3,16})$/.exec(f);
	return s ? { tipo: "segue", quem: nome((s[1] ?? s[2])!) } : undefined;
}

/** "Dá tp em mim", "da um /tp no Beto", dito por ele mesmo: é um "vem". */
export function pedeTp(frase: string, quemPede: string): boolean {
	const m = /^(?:(?:me )?(?:da|de|dar|faz|faca|usa|use) )?(?:so )?(?:um |o )?\/?(?:tp|teleporte?|teleporta)(?: (?:aqui|ca|(?:em|pra|para|ate) mim|(?:n[oa]|em|pr[oa]|para(?: [oa])?|ate(?: [oa])?) (\w{4,16})))$/.exec(semAcento(frase.trim()).toLowerCase().replace(/[.!?]+$/, ""));
	return m !== null && (m[1] === undefined || quemPede.toLowerCase().startsWith(m[1]));
}

const NA_HORA = new Set<Ordem["tipo"]>(["para", "continua", "segue", "marcar", "cancela"]);

/**
 * O que a frase manda fazer, sem IA. `undefined`: não deu para ter certeza, e aí a IA lê a frase.
 * Frase com várias ordens só vale se todas forem entendidas.
 */
export function lerOrdem(frase: string, jogo: Jogo, ctx: Contexto = {}): Ordem[] | undefined {
	const fala = lerFala(frase);
	if (fala) return [{ tipo: "falar", texto: fala }];
	const original = frase.normalize("NFC").trim();
	// Conta, porcentagem, número quebrado ou negativo e comando com barra não são frase comum.
	if (original.length > 200 || /[%+*=<>$\\/]|\d[.,]\d|(?:^|\s)-\d/.test(original)) return undefined;
	const aprova = lerAprovacao(semAcento(original), ctx);
	if (aprova) return aprova;
	// Troca letra por letra, para achar depois o nome como foi escrito. "É" sozinho vira "E", que não se confunde com o "e" que junta duas ordens.
	const texto = [...original].map((c) => { const s = semAcento(c); return s.length === 1 ? s : " "; }).join("")
		.replace(/\be\b/g, (s, i: number) => (/é/i.test(original[i]!) ? "E" : s))
		.replace(/[.;!?\n]+(?= |$)/g, (s) => ",".padEnd(s.length)).replace(/[^a-z0-9_#,E]/g, " ");
	const comoEscrito = (nome: string) => {
		const i = texto.lastIndexOf(nome);
		return i < 0 || original.length !== texto.length ? nome : original.slice(i, i + nome.length);
	};
	const partes = texto.replace(/ +/g, " ").split(/ ?,[ ,]*(?:e )?(?:(?:depois|entao|tambem) (?:disso )?)?| e (?:(?:ai|depois|entao|tambem) (?:disso )?)?| depois (?:disso )?/);

	const ordens: Ordem[] = [];
	/** De onde vem o verbo que "e 3 madeiras" repete. */
	let serie: { verbo: string; desde: number } | undefined;
	const entregarSerie = (): boolean => {
		const alvo = serie ? ordens.slice(serie.desde) : [];
		const obtidos = alvo.flatMap((o) => (o.tipo === "trabalho" && o.tarefa.tipo === "obter" && o.tarefa.modo === "fazer" ? [o.tarefa] : []));
		if (obtidos.length === 0 || obtidos.length < alvo.length) return false;
		for (const o of obtidos) o.entregar = true;
		return true;
	};
	for (const crua of partes) {
		const parte = limpar(crua);
		if (!parte) continue;
		if (serie && ME_TRAZ.test(parte)) {
			if (!entregarSerie()) return undefined;
			continue;
		}
		const verbo = VERBO.exec(parte)?.[0];
		const repete = !verbo && serie && new RegExp(`^(?:${NUM}|mei[oa]) `).test(parte);
		const novas = lerParte(repete ? `${serie!.verbo} ${parte}` : parte, jogo, comoEscrito, ctx);
		if (!novas) return undefined;
		if (!repete) serie = verbo ? { verbo, desde: ordens.length } : undefined;
		const trabalhou = ordens.some((o) => o.tipo === "trabalho");
		if (trabalhou && novas.some((o) => NA_HORA.has(o.tipo))) return undefined;
		if (ordens.some((o) => o.tipo === "para") && novas.some((o) => o.tipo === "continua")) return undefined;
		// "Para! Para!"
		if (Object.keys(novas[0]!).length > 1 || novas[0]!.tipo !== ordens.at(-1)?.tipo) ordens.push(...novas);
		// "Pega 6 ferros e 3 madeiras pra mim": quer os dois.
		if (repete && novas.some((o) => o.tipo === "trabalho" && o.tarefa.tipo === "obter" && o.tarefa.entregar) && !entregarSerie()) return undefined;
	}
	// "Faz uma casa aqui e aplaina o terreno": o chão vem antes da casa.
	const obraDe = (o: Ordem | undefined) => (o?.tipo === "trabalho" && o.tarefa.tipo === "construir" ? o.tarefa : undefined);
	for (let i = 1; i < ordens.length; i++) {
		const [casa, chao] = [obraDe(ordens[i - 1]), obraDe(ordens[i])];
		if (chao?.pedido.terreno === "plano" && chao.onde === undefined && casa && !casa.pedido.terreno) [ordens[i - 1], ordens[i]] = [ordens[i]!, ordens[i - 1]!];
	}
	return ordens.length > 0 && ordens.length <= MAX_ORDENS ? structuredClone(ordens) : undefined;
}
