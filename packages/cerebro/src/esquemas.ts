import { ESTILOS, LUGARES, MODELOS, TAMANHOS, TIPOS_DE_CAMPO } from "@golem/construcao";

/** Formatos que a IA é obrigada a seguir. Cada nome aqui é um campo de `contrato.ts`. */

type Esquema = { [campo: string]: unknown };

const texto = (description: string): Esquema => ({ type: "string", description });
const inteiro = (description: string): Esquema => ({ type: "integer", description });
const lista = (items: Esquema, description: string): Esquema => ({ type: "array", items, description });
const objeto = (properties: Record<string, Esquema>, opcionais: readonly string[] = []): Esquema => ({
	type: "object", properties, required: Object.keys(properties).filter((p) => !opcionais.includes(p)), additionalProperties: false,
});
const caso = (tipo: string, campos: Record<string, Esquema> = {}, opcionais: readonly string[] = []): Esquema => objeto({ tipo: { type: "string", const: tipo }, ...campos }, opcionais);

/** O que ele pode caçar. Gente, aldeões, golens e bichos de estimação ficam de fora de propósito. */
const BICHOS = [
	"chicken", "cow", "mooshroom", "pig", "sheep", "rabbit", "goat", "cod", "salmon", "tropical_fish", "pufferfish", "squid", "glow_squid",
	"zombie", "husk", "drowned", "zombie_villager", "skeleton", "stray", "bogged", "wither_skeleton", "creeper", "spider", "cave_spider",
	"enderman", "endermite", "silverfish", "slime", "magma_cube", "witch", "phantom", "blaze", "ghast", "breeze",
	"piglin", "piglin_brute", "zombified_piglin", "hoglin", "zoglin", "guardian", "elder_guardian", "shulker",
	"pillager", "vindicator", "evoker", "vex", "ravager",
];

const item = texto("Nome do item no jogo, em inglês, como iron_ingot");
const entregar = caso("entregar", { item, quantidade: inteiro("Sem quantidade, entrega tudo o que tiver") }, ["quantidade"]);
/** Espécies que dão tábua e crescem na superfície. */
export const MADEIRAS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar"] as const;
/** `planks` e `log` usam a madeira da obra. */
export const PAREDES = ["planks", "log", "cobblestone", "stone_bricks", "sandstone", "bricks"] as const;
export const CAMPOS = TIPOS_DE_CAMPO;
export const TERRENOS = ["luz", "plano"] as const;
export const CRIAVEIS = ["cow", "sheep", "chicken", "pig"] as const;
const opcao = (valores: readonly string[], description: string): Esquema => ({ type: "string", enum: valores, description });
const construir = caso("construir", {
	pedido: objeto({
		estilo: opcao(ESTILOS, "campo serve também para medieval; deserto, para arenito"),
		modelo: opcao(MODELOS, "Casa rústica pronta, com estilo rustico. lenhador: cabana de toras, pequena. pastor: de pedra, pequena. fazenda: em L, média. chale: em A, média. celeiro. estalagem: dois andares, serve de taverna. armazem: sala de baús, para guardar tudo. Sem modelo se o dono pediu parede, andares ou detalhes que ela não tem"),
		tamanho: opcao(TAMANHOS, "Só se o dono disse"),
		madeira: opcao(MADEIRAS, "Só se o dono disse"),
		parede: opcao(PAREDES, "Só se o dono disse"),
		andares: inteiro("De 1 a 3, só se o dono disse"),
		lugar: opcao(LUGARES, "Só se o dono disse. agua: na beira de lago, rio ou mar. alto: no topo de um morro"),
		campo: opcao(CAMPOS, "plantacao: trigo. cercado: criar bichos. bosque: plantar árvores para ter madeira. Casa não tem campo"),
		bicho: opcao(CRIAVEIS, "Só com campo cercado"),
		terreno: opcao(TERRENOS, "Serviço no terreno, sem casa. luz: tochas até não sobrar ponto escuro onde nasça monstro. plano: aplaina o chão. Só aceita largura e fundo"),
		largura: inteiro("Só com terreno, se o dono disse o tamanho em blocos"),
		fundo: inteiro("Só com terreno, se o dono disse"),
	}, ["estilo", "modelo", "tamanho", "madeira", "parede", "andares", "lugar", "campo", "bicho", "terreno", "largura", "fundo"]),
	onde: texto("Só se a obra não for onde está quem falou: nome dado por um dono, vila, base ou o nome de uma obra que ele fez"),
}, ["onde"]);
const cuidar = caso("cuidar", { de: { type: "string", enum: CAMPOS } });
const reparar = caso("reparar", { nome: texto("Como o dono chamou a obra. Sem nome, a mais próxima") }, ["nome"]);

/** `propria`: tarefa que ele mesmo inventou, sem ninguém para receber. */
const tarefa = (propria: boolean): Esquema => ({
	anyOf: [
		caso("obter", {
			modo: { type: "string", enum: ["ter", "fazer"], description: "ter: garante o total. fazer: consegue essa quantidade a mais" },
			item, quantidade: inteiro("1 ou mais"),
			...(propria ? {} : { entregar: { type: "boolean", description: "true se quem pediu quer receber" } }),
		}),
		...(propria ? [] : [entregar, construir, reparar, cuidar]),
		caso("ir", { lugar: texto("Nome dado por um dono, ou o tipo em inglês: village, iron_ore, base") }),
		caso("cacar", { bicho: { type: "string", enum: BICHOS }, quantidade: inteiro("1 ou mais") }),
		caso("explorar", { procurar: texto("Tipo de lugar, bloco ou bicho em inglês") }, ["procurar"]),
		caso("guardar", { menos: lista(item, "O que o dono disse para não guardar") }, ["menos"]),
		caso("dormir"),
	],
});

const ordens = lista({
	anyOf: [
		...["para", "continua", "status", "fila", "diario"].map((t) => caso(t)),
		...["vem", "segue"].map((t) => caso(t, { quem: texto("Nome de outro jogador, só se não for quem falou") }, ["quem"])),
		caso("cancela", { id: inteiro("Número do pedido na fila. Sem número, cancela todos os de quem falou") }, ["id"]),
		caso("modo", { modo: { type: "string", enum: ["autonomo", "ajudante"] } }),
		caso("trabalho", { tarefa: tarefa(false) }),
		caso("manter", { item, quantidade: inteiro("0 desfaz a meta") }),
		caso("onde", { procurar: texto("Tipo de lugar, bloco ou bicho em inglês, ou o nome dado por um dono") }),
		caso("marcar", { nome: texto("Nome do lugar, como o dono disse") }),
		caso("esquecer", { nome: texto("Nome do lugar, como o dono disse") }),
		caso("proteger", { raio: inteiro("Em blocos, de 1 a 128. Sem ele, 16") }, ["raio"]),
		caso("preferir", { texto: texto("A preferência, em uma frase curta") }),
		caso("falar", { texto: texto("As palavras do dono, sem mudar nada, até 200 caracteres") }),
		caso("responder", { texto: texto("Até 200 caracteres, em português simples") }),
	],
}, "Na sequência em que devem valer");

export const ESQUEMA_TRIAGEM = objeto({ complexa: { type: "boolean", description: "true se a frase precisa de um modelo mais capaz; então ordens fica vazia" }, ordens });
export const ESQUEMA_ORDENS = objeto({ ordens });
export const ESQUEMA_AJUSTES = objeto({
	pesos: lista(objeto({ necessidade: texto("Um dos nomes recebidos"), fator: { type: "number", description: "De 0.5 a 1.5" } }), "Vazia se nada muda"),
	metas: lista(objeto({ item, quantidade: inteiro("De 0 a 256. 0 desfaz a meta") }), "Vazia se nada muda"),
	projeto: objeto({ nome: texto("Curto, em português"), tarefas: lista(tarefa(true), "De 1 a 5, em ordem") }),
	motivo: texto("Uma frase curta em português"),
}, ["projeto"]);

/** O que o Arquiteto diz depois de ver as imagens. O `$defs` da planta sobe para a raiz, onde os `$ref` o procuram. */
export function esquemaDaVisita({ $defs, ...planta }: Esquema): Esquema {
	return {
		...objeto({ boa: { type: "boolean", description: "true se a obra já está bonita e completa; então não mande planta" }, planta }, ["planta"]),
		...($defs === undefined ? {} : { $defs }),
	};
}

/** Confere a resposta contra o esquema. Entende só o que os esquemas acima usam. */
export function segue(e: Esquema, v: unknown): boolean {
	if (Array.isArray(e.anyOf)) return e.anyOf.some((x) => segue(x as Esquema, v));
	if ("const" in e && v !== e.const) return false;
	if (Array.isArray(e.enum) && !e.enum.includes(v)) return false;
	switch (e.type) {
		case "string": return typeof v === "string";
		case "boolean": return typeof v === "boolean";
		case "integer": return Number.isSafeInteger(v);
		case "number": return Number.isFinite(v);
		case "array": return Array.isArray(v) && v.every((x) => segue(e.items as Esquema, x));
		case "object": {
			if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
			const campos = e.properties as Record<string, Esquema>;
			return (e.required as string[]).every((c) => Object.hasOwn(v, c))
				&& Object.entries(v).every(([c, x]) => Object.hasOwn(campos, c) && segue(campos[c]!, x));
		}
		default: return false;
	}
}
