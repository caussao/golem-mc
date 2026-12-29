# Golem

Um jogador autônomo de Minecraft que constrói, planta e sobrevive a partir de ordens em linguagem natural.

> "@golem faz uma casa de carvalho perto do rio"

**Estado:** o código das fases 0 a 8 está pronto; o [plano](docs/PLANO.md#8-fases) diz o que já foi provado no jogo e o que falta. Do zero, ele faz ferramentas de ferro e uma base, se defende e lembra dos lugares. Atende vários donos em português, pelo chat, pelo terminal ou por um painel: `@golem pega 6 ferros e volta aqui`, `@golem onde tem ferro?`, `@golem para`. As frases comuns não usam IA; as livres, como a de cima, usam, se você ligar.

Com uma frase, ele projeta a casa, junta o material do zero, constrói bloco a bloco e confere: `@golem faz uma cabana pequena aqui`. São seis estilos em três tamanhos, seis casas rústicas prontas (`faz um chalé`, `faz uma casa de fazenda`), e também aceita arquivos `.schem`.

Também planta, cria animais e tem vida própria quando ninguém pede nada. Com mais de um Golem, um chefe divide o trabalho: `faz uma vila com 6 casas pequenas`.

- Joga em sobrevivência, com personagem próprio.
- Obedece a um ou mais donos, em dois modos: autônomo, com vida própria, ou ajudante, que só trabalha quando alguém pede.
- Usa [MCPFabric](https://github.com/denfry/mcpfabric) como ponte com o jogo.

## Começar

Com o [Node.js 24+](https://nodejs.org) e o [JDK 25](https://adoptium.net) instalados, em um terminal na pasta do projeto:

```
npm install
npm run instalar
```

Para jogar só neste computador, `npm run atalho` põe um **Golem.exe** na área de trabalho que [liga tudo com um botão](docs/INSTALACAO.md#o-jeito-mais-fácil), sem outra conta de Minecraft. Nele você vê o que cada Golem vê, escolhe quantos jogam (de 1 a 4), conversa com eles e acompanha os tokens de entrada, cache e saída.

O assistente explica cada passo em linguagem simples e pede permissão antes de mexer no jogo. Depois, `npm run conferir` diz o que está funcionando e, no Windows, dois cliques em `Golem.cmd` ligam o Golem.

- [Instalação passo a passo, o que dizer a ele e manual completo](docs/INSTALACAO.md)
- [Plano completo, com arquitetura e fases](docs/PLANO.md)

## Licença

[MIT](LICENSE). Projeto independente, sem vínculo com a Mojang ou a Microsoft.
