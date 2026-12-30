import { CERTEZAS, FONTES } from "@golem/planejador";

/** O bioma e quanto se pode confiar nele para achar o alvo, de 0 a 1. */
export type Certezas = ReadonlyMap<string, number>;
/** Os bichos que cada bioma faz nascer, e o peso de cada um. Vem do próprio jogo, junto com o mapa. */
export type Bichos = ReadonlyMap<string, Readonly<Record<string, number>>>;
/** O alvo que não é bioma: os lugares vêm calculados um a um. */
export const VILA = "village";

/** O nome que a pessoa ou a receita usa, e o bloco ou bicho que resolve. O que está nas FONTES não precisa vir aqui. */
const TROCAS: readonly (readonly [RegExp, string])[] = [
	[/^(?:vila|aldeia)$/, VILA], [/^(?:glass|glass_pane)$/, "sand"], [/^(?:bricks?|terracotta_ball)$/, "clay"], [/^egg$/, "chicken"],
	[/_wool$|_bed$|_carpet$/, "sheep"], [/^(?:stripped_)?(\w+?)_(?:log|wood|leaves|sapling|propagule|planks)$/, "$1_log"],
];

/** Peso 12 (ovelha no campo) dá 0,6; peso 2 (ovelha no prado) dá 0,27. Nunca é certo: alguém pode já ter caçado ali. */
const doPeso = (peso: number) => Math.min(0.6, 0.2 + peso / 30);

/** Em que biomas procurar isto. Vazio: não é coisa que o mapa diga (minério, por exemplo). */
export function certezasDe(alvo: string, bichos: Bichos): Certezas {
	const pedido = alvo.replace(/^minecraft:/, "").toLowerCase();
	const direto = um(pedido, bichos);
	if (direto.size > 0) return direto;
	const troca = TROCAS.find(([de]) => de.test(pedido));
	const outros = [...(troca ? [pedido.replace(troca[0], troca[1])] : []), ...(FONTES.find((f) => f.item === pedido)?.de ?? [])];
	const m = new Map<string, number>();
	for (const o of outros) for (const [b, c] of um(o, bichos)) m.set(b, Math.max(c, m.get(b) ?? 0));
	return m;
}

function um(alvo: string, bichos: Bichos): Map<string, number> {
	if (bichos.has(alvo)) return new Map([[alvo, 1]]);
	// O jogo diz o que nasce em cada bioma: vale mais que a tabela.
	const nascem = new Map([...bichos].flatMap(([bioma, tem]) => (tem[alvo] ? [[bioma, doPeso(tem[alvo])] as const] : [])));
	return nascem.size > 0 ? nascem : new Map(Object.entries(CERTEZAS[alvo] ?? {}));
}
