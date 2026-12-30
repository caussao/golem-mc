import type { Planta } from "./elementos.ts";

/** Uma casinha completa, para mostrar o formato. Os testes conferem que ela passa em `validar`. */
export const EXEMPLO_DE_PLANTA: Planta = {
	nome: "casinha de pinheiro", estilo: "campo",
	paleta: [
		{ nome: "parede", bloco: "spruce_planks" }, { nome: "estrutura", bloco: "spruce_log" }, { nome: "base", bloco: "cobblestone" },
		{ nome: "telhado", bloco: "cobblestone_stairs" }, { nome: "borda", bloco: "spruce_stairs" }, { nome: "vidro", bloco: "glass_pane" },
	],
	elementos: [
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: 7, profundidade: 7, bloco: "parede", borda: "base" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 7, profundidade: 7, altura: 3, bloco: "parede", cantos: "estrutura", pilares: 2, base: "base" },
		{ tipo: "varanda", x: 2, y: 0, z: -2, largura: 3, profundidade: 2, altura: 2, piso: "base", pilares: "spruce_fence", cobertura: "spruce_slab" },
		{ tipo: "telhado", forma: "duas-aguas", x: 0, y: 4, z: 0, largura: 7, profundidade: 7, beiral: 1, bloco: "telhado", eixo: "z", empena: "parede", borda: "borda" },
		{ tipo: "porta", x: 3, y: 1, z: 0, bloco: "spruce_door" },
		{ tipo: "janela", x: 1, y: 2, z: 0, largura: 1, altura: 1, bloco: "vidro", peitoril: "borda" },
		{ tipo: "janela", x: 5, y: 2, z: 0, largura: 1, altura: 1, bloco: "vidro", peitoril: "borda" },
		{ tipo: "janela", x: 6, y: 2, z: 3, largura: 1, altura: 1, bloco: "vidro" },
		{ tipo: "chamine", x: -1, y: 1, z: 3, altura: 8, bloco: "base" },
		{ tipo: "movel", x: 1, y: 1, z: 3, bloco: "furnace", rumo: "east" },
		{ tipo: "movel", x: 1, y: 1, z: 1, bloco: "crafting_table", rumo: "east" },
		{ tipo: "movel", x: 4, y: 1, z: 5, bloco: "white_bed", rumo: "east" },
		{ tipo: "movel", x: 5, y: 1, z: 1, bloco: "chest", rumo: "west" },
		{ tipo: "luz", x: 3, y: 3, z: 5 },
	],
};

/** Explicação dos elementos para o prompt do Arquiteto. */
export const GUIA_DA_PLANTA = `# Coordenadas
x cresce para leste, z para o sul, y para cima; tudo inteiro. y=0 é a camada do piso, no nível do gramado: quem está fora entra sem degrau. Paredes começam em y=1. A frente, com a porta de entrada, fica no norte (z menor). x, y, z de um elemento são sempre o canto de menor valor; largura é em x, profundidade em z, altura em y. Valores negativos de x e z são permitidos, para varanda e chaminé.

# Paleta
Dê nome aos materiais e use o nome em todo campo de bloco. Também vale o id do jogo direto, com estado quando faz diferença: oak_slab[type=top], oak_stairs[facing=south,half=top], oak_log[axis=x]. Tora sem axis fica em pé nas colunas e deitada nas paredes. O código cuida de ligação de cerca e vidraça, metades de porta e cama e quinas de escada.

# Elementos
Valem na ordem da lista: o que vem depois cobre o que veio antes. Ordem que funciona: pisos, paredes, divisórias, varandas, telhados, chaminé, vazios, portas e janelas, escadas, móveis, luzes.
- piso: retângulo de uma camada. y=0 é o térreo, e deve cobrir também o que fica debaixo das paredes; borda é o material da volta. Para o andar de cima, um piso só por dentro das paredes.
- paredes: caixa oca sem chão nem teto. cantos: material das quatro colunas. pilares: distância entre colunas do mesmo material ao longo da parede. base e topo: materiais da primeira e da última fiadas.
- divisoria: parede interna de um bloco de espessura. Abra a passagem com vazio de 1 de largura e 2 de altura.
- telhado: x, z, largura e profundidade são os das paredes que ele cobre, sem o beiral; y é a camada logo acima da última fiada. beiral: quanto passa da parede (1 é o normal, até 2 nos inclinados).
  - duas-aguas: sobe 1 por bloco até a cumeeira. eixo é a direção da cumeeira: com z, o triângulo aparece na frente; com x, a água do telhado desce para a frente. avanco: quanto passa na ponta da frente (z menor, ou x menor), para cobrir varanda. empena: material do triângulo. borda: arremate das pontas, em outro material. Altura: metade do vão.
  - quatro-aguas: pirâmide, sem triângulos. Bom para torre e casa quadrada.
  - plano: uma camada; borda é a mureta em volta, uma camada acima.
  bloco, empena e borda aceitam qualquer peça do material; o código escolhe escada, laje ou bloco inteiro.
- porta: célula de baixo da porta, no meio de uma parede (bloco dos dois lados). Entrada em y=1. O código descobre para que lado ela abre.
- janela: troca blocos da parede. Corre ao longo da parede: largura é a medida deitada, mesmo nas paredes leste e oeste. Vidraça (glass_pane) é barata; cerca no lugar do vidro também serve. Buraco aberto não: entra monstro. peitoril: material dos degraus virados sob a janela, por fora.
- escada: o primeiro degrau fica em x, y, z e ela avança um bloco por degrau para o rumo, abrindo sozinha o piso de cima. altura é a diferença entre os andares: de piso em y=0 para piso em y=4 são 4 degraus, de y=1 a y=4. Encoste-a numa parede e deixe uma célula livre antes do primeiro degrau e outra depois do último. Com bloco "ladder" ela sobe reta, e rumo aponta para a parede que a segura. Precisa vir depois do piso de cima.
- pilar: coluna de um bloco.
- chamine: coluna que atravessa o telhado e termina em muro. Encoste por fora da parede e passe da cumeeira em 1 ou 2.
- varanda: piso na camada y, pilares nos cantos com esta altura, cobertura logo acima deles e guarda (cerca) na volta, com passagem na frente da porta. Nunca cobre o que já existe. No andar de cima vira sacada: y é a camada do piso daquele andar.
- movel: crafting_table, furnace, chest, barrel, white_bed... rumo é para onde a frente aponta. Na cama, x, y, z são os pés, e o rumo vai dos pés à cabeceira.
- luz: tocha. Ela se prende sozinha na parede ao lado ou no bloco de baixo.
- bloco: um bloco, ou uma caixa cheia com largura, altura e profundidade. Serve para vigas, contrafortes e detalhes.
  Paredes redondas ou em outro formato são feitas com ele: um anel de caixas de 1 de espessura, fechado em toda a altura, com os cantos encostando de lado e não só na diagonal, antes das portas e janelas. O telhado delas são camadas de caixas cada vez menores.
- vazio: apaga uma caixa.
- trocar: dentro da caixa, todo bloco de um tipo (de) vira outro (para), no mesmo lugar e virado para o mesmo lado. É o jeito de mudar a cor ou o material de algo que já existe; troque escada por escada e laje por laje.

# Regras
O desenho é conferido por código e volta com a lista de defeitos se algo falhar:
- cada bloco encosta em outro da mesma camada ou da camada de baixo, porque é erguido à mão, de baixo para cima. Nada flutua;
- dá para andar da rua até todos os cômodos e andares: 2 de altura livre, degraus de 1. Pé-direito de 3 é o ideal: pisos em y=0, 4 e 8;
- telhado sem furo e interior fechado, com portas nas saídas;
- uma tocha a cada 8 blocos, mais ou menos, em todo cômodo e andar, no alto das paredes. O vão do telhado faz parte do cômodo: não o feche com forro, vira um buraco escuro;
- só materiais que se consegue em sobrevivência, e baratos: tábuas, toras, lajes, escadas e cercas de uma madeira só, ou duas; pedregulho e derivados. stone, stone_bricks, bricks e glass passam pela fornalha: use pouco, a menos que a pessoa peça. Cada arenito são 4 areias. Evite lã além da cama, folhas, ferro, lanterna, estante, vaso e corante;
- pelo menos uma cama, um baú, uma bancada e uma fornalha, sem bloquear a passagem.
Referência de blocos: casa pequena, 7 por 7, 150 a 350; média, 9 por 9 a 11 por 9, 350 a 700; grande, 13 por 11 ou mais, com 2 andares e cômodos, 700 a 1800.

# O que faz uma casa bonita
- Três materiais com papéis claros e contraste: estrutura escura (tora), parede mais clara, base de pedra. O telhado contrasta com a parede.
- Profundidade. Parede lisa é o erro mais comum: use colunas, beiral, base, peitoris, contrafortes, varanda, um andar de cima que avança 1 bloco sobre o de baixo.
- Silhueta. Telhado inclinado com beiral e borda de outro material, chaminé, uma ala mais baixa com o próprio telhado cruzando o principal. Duas caixas de alturas diferentes valem mais que uma grande.
- Ritmo. Janelas alinhadas entre os andares, uma em cada vão entre colunas, simétricas em torno da porta. Janelas pequenas e várias, não uma parede de vidro, salvo na casa moderna.
- Medidas ímpares na fachada, para a porta e a cumeeira caírem no centro.
- Entrada marcada: alpendre, tochas dos dois lados, degraus ou portal.

# Exemplo
${JSON.stringify(EXEMPLO_DE_PLANTA)}`;
