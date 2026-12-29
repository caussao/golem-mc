import type { Ordem } from "@golem/cerebro";

const LIGA = "(?:liga|ligue|ligar|ativa|ative|ativar|usa|use|usar|pode usar|volta a usar|volte a usar|com)";
const DESLIGA = "(?:desliga|desligue|desligar|desativa|desative|desativar|tira|tire|para de usar|pare de usar|nao (?:usa|use|usar)(?: mais)?|sem(?: usar)?)";
const TROCA = "(?:(?:muda|mude|mudar|troca|troque|trocar|passa|passe|vai|volta|volte|entra|entre|entrar|fica|fique|ficar|ativa|ative|liga|ligue|joga|jogue|jogar)(?: (?:pra|pro|para|no|em|o|ao))* )?";
const RAIO = "(?:o |seu |teu )*(?:raio ?x|x ?ray)";

const FRASES: readonly (readonly [RegExp, "total" | "justo"])[] = [
	[new RegExp(`^${TROCA}(?:modo|percepcao) just[oa]$|^joga(?:r|ue)? (?:limpo|justo)$|^${DESLIGA} ${RAIO}$`), "justo"],
	[new RegExp(`^${TROCA}(?:modo|percepcao) (?:total|raio ?x)$|^${LIGA} ${RAIO}$|^(?:sai|saia|sair|desliga|desligue|desativa|desative) (?:d?o )?modo justo$`), "total"],
];

/** Ligar e desligar o raio-X. Só estas frases valem, inteiras: a IA nunca dá esta ordem. Recebe o texto já sem acento. */
export function lerPercepcao(f: string): Ordem[] | undefined {
	const achada = FRASES.find(([frase]) => frase.test(f));
	return achada && [{ tipo: "percepcao", percepcao: achada[1] }];
}
