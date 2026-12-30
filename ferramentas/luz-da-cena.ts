/** Dos pontos escuros que sobraram na vila, quais são da luz e quais alguém abriu cavando depois dela. */
import type { Caixa2, Cena } from "@golem/construcao";
import type { Pos } from "@golem/corpo";

/**
 * Quem desce atrás de minério abre uma escada no chão da vila, e do terceiro degrau em diante a tocha de cima não chega:
 * uma cova nova não é tocha que faltou. Só vale fora do pedaço que a equipe clareou na cena: ali ela olhou o chão como
 * ele estava no fim. Tocha que caiu continua contando: o escuro dela está onde já era aberto. `antes`: o mundo da montagem.
 */
export function separarEscuros(escuros: readonly Pos[], antes: Pick<Cena, "cabe">, clareado: Pick<Caixa2, "x" | "largura">): { daLuz: Pos[]; abertosDepois: Pos[] } {
	const aberto = (p: Pos) => (p.x < clareado.x || p.x >= clareado.x + clareado.largura) && !(antes.cabe(p) && antes.cabe({ ...p, y: p.y + 1 }));
	return { daLuz: escuros.filter((p) => !aberto(p)), abertosDepois: escuros.filter(aberto) };
}
