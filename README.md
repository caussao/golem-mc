# Golem

Um jogador autônomo de Minecraft que constrói, planta e sobrevive a partir de ordens em linguagem natural.

> "@golem faz uma casa de carvalho perto do rio"

**Estado:** fase 2 (obedecer). Do zero, ele faz ferramentas de ferro e uma base, se defende e lembra dos lugares. Atende vários donos em português, pelo chat, pelo terminal ou por um painel: `@golem pega 6 ferros e volta aqui`, `@golem onde tem ferro?`, `@golem para`. As frases comuns não usam IA; as livres usam, se você ligar. Construir, como na frase acima, chega na fase 3.

- Joga em sobrevivência, com personagem próprio.
- Obedece a um ou mais donos, em dois modos: autônomo, com vida própria, ou ajudante, que só trabalha quando alguém pede.
- Usa [MCPFabric](https://github.com/denfry/mcpfabric) como ponte com o jogo.

- [Como rodar](docs/INSTALACAO.md)
- [Plano completo, com arquitetura e fases](docs/PLANO.md)

## Licença

[MIT](LICENSE). Projeto independente, sem vínculo com a Mojang ou a Microsoft.
