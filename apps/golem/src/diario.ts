import type { Memoria } from "@golem/memoria";

/** Um acontecimento que vale contar depois. O passo a passo fica no registro do programa, não aqui. */
export interface Anotacao { quando: number; tipo: "pedido" | "obra" | "morte" | "conquista" | "projeto" | "preso"; texto: string }

const NOME = "diario";
const GUARDA = 400;
const HORA = 3_600_000;

export function anotar(m: Memoria, tipo: Anotacao["tipo"], texto: string, quando = Date.now()): void {
	m.guardar(NOME, [...diario(m), { quando, tipo, texto }].slice(-GUARDA));
}

export const diario = (m: Memoria): Anotacao[] => m.guardado<Anotacao[]>(NOME) ?? [];

const juntar = (textos: readonly string[], maximo: number) => {
	const unicos = [...new Set(textos)];
	const sobra = unicos.length - maximo;
	return unicos.slice(-maximo).join("; ") + (sobra > 0 ? ` e mais ${sobra}` : "");
};

/** O que ele fez nas últimas horas, em poucas linhas de chat. */
export function contarODia(m: Memoria, agora = Date.now(), horas = 12): string {
	const dia = diario(m).filter((a) => a.quando >= agora - horas * HORA);
	if (dia.length === 0) return "ainda não fiz nada que valha contar.";
	const de = (tipo: Anotacao["tipo"]) => dia.filter((a) => a.tipo === tipo).map((a) => a.texto);
	const partes: string[] = [];
	const parte = (titulo: string, tipo: Anotacao["tipo"], maximo: number) => { if (de(tipo).length > 0) partes.push(`${titulo}: ${juntar(de(tipo), maximo)}`); };
	parte("Construí", "obra", 4);
	parte("Atendi", "pedido", 4);
	parte("Consegui", "conquista", 6);
	parte("Projetos", "projeto", 3);
	const mortes = de("morte").length;
	if (mortes > 0) partes.push(mortes === 1 ? `Morri uma vez (${de("morte")[0]})` : `Morri ${mortes} vezes`);
	const minutos = Math.max(1, Math.round((agora - dia[0]!.quando) / 60_000));
	return `nas últimas ${minutos >= 120 ? `${Math.round(minutos / 60)} horas` : `${minutos} min`}: ${partes.join(". ") || "só cuidei da vida"}.`;
}

/** Coisas que se contam na primeira vez que ele tem. */
const MARCOS = /^(?:stone|iron|diamond|netherite)_(?:pickaxe|sword|chestplate)$|_bed$|^(?:shield|bread|diamond|bucket|bow|cooked_beef|obsidian|enchanting_table)$/;

/** Os marcos que ele tem agora e nunca tinha tido. Já deixa anotado que contou. */
export function novosMarcos(m: Memoria, itens: Iterable<string>): string[] {
	const ja = new Set(m.guardado<string[]>("marcos") ?? []);
	const novos = [...itens].filter((i) => MARCOS.test(i) && !ja.has(i));
	if (novos.length > 0) m.guardar("marcos", [...ja, ...novos]);
	return novos;
}
