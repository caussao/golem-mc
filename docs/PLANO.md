# Golem: plano do projeto

Versão 1, 28/12/2026. Este plano descreve a versão completa, sem limitar por recursos. A seção 11 mostra o que cortar primeiro, se for preciso.

## 1. O que é

Golem é um jogador autônomo de Minecraft. Ele entra no servidor com personagem próprio, joga em sobrevivência e faz o que você pedir em linguagem natural: "faz uma casa de carvalho perto do rio", "monta uma plantação de trigo", "começa uma vila aqui". Sem ordens, ele tem vida própria: sobrevive, melhora a base e escolhe seus projetos.

O projeto deu certo quando:

- você pede uma casa em uma frase e ela aparece pronta, habitável e feita só com material coletado por ele;
- uma ordem sua interrompe qualquer coisa que ele esteja fazendo, e o trabalho interrompido é retomado depois;
- ele passa horas sozinho sem ficar preso, sem morrer em sequência e sem estragar o que é dos outros;
- outra pessoa consegue instalar e dar a primeira ordem seguindo só o README.

## 2. Regras do jogo

| Regra | Como é garantida |
|---|---|
| Modo sobrevivência | O Golem nunca recebe OP. |
| `/kill` só nele mesmo | O mod de servidor `golem-guard` aceita apenas `/kill` sem alvo ou com ele próprio como alvo. |
| `/tp` só até outro jogador | O `golem-guard` aceita apenas `/tp <jogador online>`. Coordenadas, seletores (`@a`, `@e`) e mover outras pessoas são recusados. |
| Manter inventário | Regra de jogo ligada no servidor. |
| Visão de raio-X | Ligada no início. O modo justo entra na fase 7. |
| Suas ordens têm prioridade | Uma ordem do dono sempre passa na frente da vida própria. |

A permissão fica **no servidor**, não no prompt. Se o modelo errar ou alguém tentar enganá-lo pelo chat, o comando proibido continua não funcionando.

Uso previsto dos comandos: `/kill` só quando ele estiver preso e as alternativas falharem; `/tp` para atender a um chamado ou voltar para perto de alguém. Os dois têm intervalo mínimo e ficam registrados.

## 3. O que já existe

Verificado em 28/12/2026:

- Minecraft 26.4.1 com Fabric e `mcpfabric-1.2.0+26.4.1`, com a ponte ativa.
- PC de desenvolvimento com folga para testar servidor e dois clientes juntos.
- Faltam: Node.js 22.16 ou mais novo, JDK 25 e GitHub CLI.

### O que o MCPFabric entrega

Andar com desvio de obstáculos, cavar, colocar blocos, coletar, fabricar itens, usar baús, atacar, ver o mundo ao redor, tirar screenshot, montar e conferir construções, importar `.schem` (até 64×64×64), memória e metas em SQLite. A licença é MIT.

### O que não encontramos na documentação dele

| Lacuna | Nossa resposta |
|---|---|
| Plantar, fundir, dormir, comer e negociar como tarefas prontas | Habilidades próprias (fase 1 e fase 4) |
| Andaime automático e coleta do material que falta na obra | Módulo de construção próprio (fase 3) |
| Pontes, nado submerso, saltos com corrida e diagonal | Contornar no início; resolver no mod próprio |
| Ordens vindas de outro jogador. O canal pronto só aceita mensagens do próprio personagem | Leitura e autenticação do chat no nosso programa (fase 2) |
| Limitar a visão ao que é visível | Filtro próprio (fase 7) |

O Baritone seria um bom apoio para navegação, mas a versão oficial mais nova que encontramos é para 26.3. Ele fica como opção futura, não como dependência.

## 4. Arquitetura

```
 Você: chat do jogo, painel web, voz
                 |
         +-------v--------+
         |  Interlocutor  |  entende a ordem, confirma, informa
         +-------+--------+
                 |
 +---------------v----------------+     +-------------------+
 |       Gerente de objetivos     |<----|   Vida própria    |
 |  fila, prioridade, pausa       |     | necessidades/ideias|
 +---------------+----------------+     +-------------------+
                 |
     +-----------v-----------+     +-----------------------+
     |       Executivo       |<--->|       Arquiteto       |
     | decide o próximo passo|     | projeta casas e vilas |
     +-----------+-----------+     +-----------------------+
                 |
     +-----------v-----------+     +-----------------------+
     |      Habilidades      |<--->|   Memória do mundo    |
     | código, sem modelo    |     | SQLite                |
     +-----------+-----------+     +-----------------------+
                 |
     +-----------v-----------+
     |   Reflexos (código)   |  comer, fugir, defender, destravar
     +-----------+-----------+
                 |
        interface "Corpo"  -->  MCPFabric hoje, mod próprio depois
                 |
      Cliente Minecraft do Golem  -->  Servidor + golem-guard
```

Princípios:

1. **O modelo decide; o código executa.** Colocar 800 blocos não pode custar 800 chamadas ao modelo. Ele pede "construa o plano X" e a habilidade faz o resto.
2. **Reflexos não esperam o modelo.** Um creeper chega antes da resposta de qualquer API.
3. **Tudo pode ser pausado e retomado.** O estado de cada tarefa fica em disco. Se o programa cair, ele continua de onde parou.
4. **Nada está pronto sem conferência.** Toda habilidade verifica o resultado no mundo antes de declarar sucesso.
5. **O corpo é trocável.** O resto do sistema só conhece a interface `Corpo`. É isso que permite trocar o MCPFabric sem reescrever o projeto.

### Tecnologias

| Parte | Escolha | Motivo |
|---|---|---|
| Cérebro e habilidades | TypeScript em Node.js | O servidor MCP do MCPFabric já exige Node |
| Mods | Java 25, Fabric | Exigência do Minecraft 26.x |
| Dados | SQLite | Arquivo único, sem serviço para instalar |
| Painel | Aplicação web local | Funciona no PC e no celular da mesma rede |
| Modelo | API da Claude, com laço próprio | As ferramentas estão no seu PC e precisamos interromper o agente a qualquer momento |

### Estrutura do repositório

```
apps/golem        programa principal
apps/painel       painel web
packages/corpo    interface Corpo e adaptador do MCPFabric
packages/habilidades
packages/cerebro  executivo, arquiteto, interlocutor, vida própria
packages/construcao  projeto, validação, materiais, obra
packages/memoria
mods/golem-guard  permissões no servidor
mods/golem-corpo  mod próprio, se necessário
avaliacao/        mundos e provas de teste
docs/
```

## 5. Modelos

| Papel | Modelo | Preço por 1M de tokens (entrada / saída) | Quando roda |
|---|---|---|---|
| Arquiteto | Claude Fable 5.2 | US$ 8 / US$ 40 | Projetar construção ou vila; replanejar algo que falhou muito |
| Executivo | Claude Opus 5.6 | US$ 4 / US$ 20 | Escolher o próximo passo, lidar com imprevistos |
| Triagem | Claude Haiku 5.5 | US$ 0,10 / US$ 0,50 | Classificar mensagens, resumir registros |

Preços de tabela da API, consultados em referência de 10/12/2026.

**Ordem de grandeza do custo do executivo:** com 40 mil tokens de contexto em cache, 2 mil novos e 800 de saída, cada decisão sai por cerca de US$ 0,03. Uma decisão a cada 30 segundos dá uns US$ 4 por hora, ou perto de US$ 100 por dia se ele nunca parar. É uma estimativa a confirmar com medição na fase 2.

Por isso o programa tem, desde a fase 2: teto de gasto por hora e por dia, teto separado e menor para a vida própria, e pausa segura quando o teto chega. O modelo de cada papel é configurável.

## 6. Módulos

### Corpo
Interface única: perceber, mover, minerar, colocar, usar, inventário, baú, atacar, falar. O adaptador do MCPFabric precisa:

- mirar **sempre** a instância `golem` pelo nome. O padrão do MCPFabric é o jogo aberto mais recente, que pode ser o seu;
- rodar com `enableWorldWrite`, `enableUiControl` e `enableDevTools` desligados. `enableCommands` fica ligado, pois é o que permite enviar `/kill` e `/tp` pelo chat;
- **não** instalar o MCPFabric no servidor. Lá ele oferece ferramentas de administrador, como criar blocos e dar itens.

### Habilidades
Cada uma tem precondições, execução retomável, verificação e motivo de falha legível pelo modelo.

- **Sobreviver:** comer, dormir, abrigo de emergência, fugir, lutar, recuperar-se da morte.
- **Obter:** madeira, pedra, minérios, comida, areia, argila, lã.
- **Produzir:** fabricar com dependências, fundir, manter ferramentas, encantar.
- **Guardar:** baús organizados por categoria, inventário da base, depósito automático.
- **Cultivar:** preparar solo, irrigar, plantar, colher, replantar, criar animais.
- **Construir:** nivelar, erguer, andaime, conferir, reparar, iluminar.
- **Relacionar-se:** seguir, entregar item, ir até alguém, negociar com aldeões.

O Golem também pode compor habilidades novas a partir das existentes. Uma composição só entra na biblioteca depois de funcionar repetidas vezes, e não acessa arquivos nem rede.

### Construção
1. **Entender:** tamanho, estilo, local e material. Pergunta só o que muda o resultado.
2. **Projetar:** o Arquiteto descreve a obra em elementos (paredes, telhado, janelas, cômodos), e o código gera os blocos. Também aceita `.schem`.
3. **Validar por código:** entrada acessível, cômodos ligados, telhado fechado, luz suficiente, terreno compatível, tudo construível em sobrevivência.
4. **Revisar a imagem:** o projeto é renderizado de vários ângulos e o Arquiteto corrige o que ficou feio.
5. **Mostrar:** prévia no painel. Obras grandes esperam seu "ok"; pequenas começam direto.
6. **Abastecer:** lista de materiais menos o estoque; o resto vira tarefa de coleta.
7. **Erguer:** ordem de colocação, andaime e retirada do andaime.
8. **Conferir e reparar** até bater com o projeto.

Obras acima de 64 blocos em qualquer lado são divididas em partes.

**Vila** é um projeto de projetos: plano diretor com ruas, lotes, praça, plantações, iluminação, defesa e um estilo comum. Cada lote é uma obra independente, então você pode mudar o plano no meio.

### Vida própria
Funciona por necessidades com peso: segurança, comida, ferramentas, estoque, moradia, conforto, curiosidade. A mais urgente gera um objetivo. Com o básico resolvido, ele propõe projetos próprios.

| Pode sozinho | Precisa perguntar |
|---|---|
| Coletar, plantar, explorar, reparar, ampliar o que é dele | Construir fora da área dele |
| Obras pequenas na própria área | Obras grandes |
| Usar os próprios baús | Mexer em baú, animal ou construção de outra pessoa |

### Memória
Lugares, baús e conteúdo, construções, áreas de cada jogador, recursos vistos, preferências suas ("gosta de abeto"), lições de falhas e um diário curto. Cada fato guarda quando foi visto, porque o mundo muda.

### Conversa e controle
- **Chat do jogo:** `golem, faz uma casa aqui`. "Aqui" significa onde você está.
- **Painel:** objetivo atual, fila, mapa, inventário, prévias, gasto, diário e botão **PARAR**.
- **Voz:** falar e ouvir, com reconhecimento rodando no PC.
- **Comandos imediatos, sem passar pelo modelo:** `para`, `continua`, `vem`, `segue`, `status`.

## 7. Segurança

- Só o dono e quem ele autorizar dão ordens. A identificação é pelo UUID, não pelo nome exibido. Em servidor sem autenticação, nomes podem ser imitados, então ali é preciso outro controle, como lista de acesso.
- Mensagem de outros jogadores, placas e livros são informação, nunca ordem.
- Áreas protegidas: ele não quebra, abre nem altera o que é de outra pessoa sem autorização.
- Lava, TNT e fogo exigem ordem direta do dono.
- Chave da API e tokens ficam fora do repositório, que é público.
- Todo comando e toda ação destrutiva ficam registrados.

## 8. Fases

Cada fase termina com uma prova prática. Só avançamos quando ela passar.

### Fase 0: fundação
- Instalar ferramentas; montar o monorepo e a verificação automática no GitHub.
- Servidor Fabric 26.4.1 com lista de acesso; instância separada e leve para o Golem.
- `golem-guard` com testes para cada forma de burlar `/kill` e `/tp`.
- Testes de viabilidade no jogo real: enviar `/tp` pelo chat, ler o chat de outro jogador, medir o tempo de resposta e operar sem o MCPFabric no servidor.

**Prova:** o Golem entra, anda até você, usa `/tp` até você, e todas as tentativas proibidas falham.

### Fase 1: corpo confiável
- Interface `Corpo`, reflexos e habilidades de sobreviver, obter, produzir e guardar.
- Detector de "estou preso" com saídas em ordem: recalcular, cavar, pilar, `/kill`.

**Prova:** do zero a ferramentas de ferro e abrigo, sem nenhum modelo de IA, em 8 de 10 mundos diferentes.

### Fase 2: obedecer
- Interlocutor, gerente de objetivos, executivo, memória, tetos de gasto.
- Painel mínimo: estado, fila, gasto e PARAR.

**Prova:** 20 ordens variadas pelo chat com pelo menos 17 concluídas; `para` age em até 1 segundo; o programa é encerrado no meio de uma tarefa e a retoma.

### Fase 3: construir
- Todo o fluxo de construção, de casas pequenas a grandes.

**Prova:** cinco casas de estilos diferentes, cada uma pedida em uma frase, com 98% dos blocos corretos e sem ajuda.

### Fase 4: cultivar
- Plantações irrigadas, colheita contínua, animais, estoque de comida.

**Prova:** uma fazenda se mantém por 10 dias do jogo e sobra comida.

### Fase 5: vida própria
- Necessidades, projetos próprios, diário, regras do que exige permissão.

**Prova:** 8 horas sozinho, sem ficar preso por mais de 5 minutos, sem tocar em área protegida e dentro do teto de gasto.

### Fase 6: vila
- Plano diretor, obras em sequência, estilo comum, aldeões.

**Prova:** uma vila com 6 construções, ruas, luz e plantação, com uma mudança de plano pedida no meio.

### Fase 7: modo justo e servidor do seu amigo
- **Modo justo:** a percepção passa por um filtro que só entrega o que esteve na linha de visão ou está na memória. Uma chave alterna entre `total` e `justo`.
- **Mundo do amigo:** perfil próprio por servidor, com memória, áreas e regras separadas. Se o amigo instalar o `golem-guard`, `/kill` e `/tp` funcionam. Se não, o Golem joga sem eles; ninguém deve dar OP a ele como atalho.
- Combinar antes com o amigo se o raio-X é aceito.

**Prova:** as provas das fases 2 e 3 repetidas no modo justo e no mundo do amigo.

### Fase 8: acabamento
- Voz, instalação guiada, documentação, demonstração em vídeo, primeira versão pública.
- Opcional: vários Golems com papéis diferentes na mesma vila.

**Prova:** alguém de fora instala e recebe a primeira casa sem ajuda.

## 9. Quando fazer nosso próprio mod

Começamos com o MCPFabric. O `golem-corpo` começa a ser feito se, depois da fase 1, acontecer um destes casos:

- mais de 10% das falhas vierem de movimento ou colocação de blocos;
- os reflexos demorarem demais por estarem fora do jogo;
- faltar algo essencial que o projeto original não aceite incluir;
- uma atualização do Minecraft ficar bloqueada esperando por ele.

A troca é gradual, uma função por vez, atrás da interface `Corpo`. Correções úteis a todos serão oferecidas primeiro ao MCPFabric.

## 10. Testes e riscos

**Testes:** testes de unidade para planejamento, materiais e validação; testes de integração em servidor descartável; provas repetidas em mundos com semente fixa. Cada execução grava taxa de sucesso, tempo, mortes, chamadas ao modelo e custo, para comparar versões.

| Risco | Resposta |
|---|---|
| Atualização do Minecraft quebra os mods | Versão fixa em 26.4.1; atualizar só de propósito |
| MCPFabric é um projeto pequeno e pode parar | Interface `Corpo`; a licença MIT permite manter uma cópia |
| Navegação falha em terreno difícil | Detector de travamento na fase 1; mod próprio se persistir |
| Construções corretas, mas feias | Revisão por imagem, biblioteca de estilos e suas avaliações |
| Custo foge do controle | Tetos desde a fase 2, cache e habilidades em código |
| Vida própria irrita outros jogadores | Áreas protegidas e tabela de permissões |

## 11. O que cortar primeiro

Do mais fácil de perder ao mais caro:

1. Vários Golems e voz.
2. Arquiteto no Fable 5.2: usar Opus 5.6 também para projetar.
3. Vida própria contínua: ligar só em horários definidos ou reduzir o teto.
4. Executivo no Opus 5.6: testar Sonnet 5.6 (US$ 2 / US$ 10), que custa metade por token.
5. Painel completo: ficar com chat e a tela mínima da fase 2.
6. Vila: ficar com casas e plantações.

**Não cortar:** `golem-guard`, reflexos, botão de parar, tetos de gasto e verificação de resultado.

## 12. O que depende de você

- **Conta para o Golem.** Ele entra ao mesmo tempo que você, então precisa de uma conta própria do Minecraft em servidores que exigem autenticação.
- **Acesso à API da Claude**, a partir da fase 2.
- **Login no GitHub**, para publicar este repositório.
- **Conversa com seu amigo**, antes da fase 7, sobre o mod e o raio-X.

## Fontes

- [MCPFabric no GitHub](https://github.com/denfry/mcpfabric) e [documentação do agente](https://github.com/denfry/mcpfabric/blob/main/docs/AGENT.md)
- [Versões do Baritone](https://github.com/cabaletta/baritone/releases)
