# Golem: plano do projeto

Versão 5, 28/12/2026. Este plano descreve a versão completa, sem limitar por recursos. A seção 11 mostra o que cortar primeiro, se for preciso.

## 1. O que é

Golem é um jogador autônomo de Minecraft. Ele entra no servidor com personagem próprio, joga em sobrevivência e faz o que você pedir em linguagem natural: "faz uma casa de carvalho perto do rio", "monta uma plantação de trigo", "começa uma vila aqui". Ele pode ser iniciado de dois jeitos: **autônomo**, com vida própria quando não há ordens, ou **ajudante**, que só trabalha quando alguém pede.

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
| `/tp` só até jogadores e outros Golems | O `golem-guard` aceita apenas `/tp <jogador online>`; um Golem também é um. Coordenadas, seletores (`@a`, `@e`) e mover outras pessoas são recusados. |
| Manter inventário | Regra de jogo ligada no servidor. |
| Visão de raio-X | Ligada no início. O modo justo entra na fase 7. |
| Ordens têm prioridade | A ordem de um dono sempre passa na frente da vida própria. |

A permissão fica **no servidor**, não no prompt. Se o modelo errar ou alguém tentar enganá-lo pelo chat, o comando proibido continua não funcionando.

Uso previsto dos comandos: `/kill` só quando ele estiver preso e as alternativas falharem; `/tp` para atender a um chamado ou voltar para perto de alguém. Os dois têm intervalo mínimo e ficam registrados.

## 3. O que já existe

Verificado em 28/12/2026:

- Minecraft 26.4.1 com Fabric e `mcpfabric-1.2.0+26.4.1`, com a ponte ativa.
- PC de desenvolvimento com folga para testar servidor e dois clientes juntos.
- Node.js 26, JDK 25 e GitHub CLI instalados.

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
 Donos: chat do jogo, painel web, voz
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
     | Planejador de tarefas |<~~~>| IA em segundo plano   |
     | código: como obter,   |     | Estrategista: revisa  |
     | quanto fazer, em que  |     | Arquiteto: projeta    |
     | ordem                 |     | casas e vilas         |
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

1. **A IA pede resultados; o código descobre como.** Ela diz "1 picareta de pedra" ou "construa o projeto X". Inventário, receitas, coleta e ordem dos passos são problema do código.
2. **O jogo nunca espera a IA.** Ela roda em segundo plano. Enquanto pensa, o Golem segue com a tarefa atual ou adianta algo útil, como juntar madeira.
3. **O código decide a rotina.** Fugir, comer, dormir, repor estoque e trocar ferramenta não passam por modelo nenhum.
4. **Resposta da IA é conferida antes de valer.** O mundo muda enquanto ela pensa. O código checa se o pedido ainda faz sentido e descarta o que ficou velho.
5. **Tudo pode ser pausado e retomado.** O estado de cada tarefa fica em disco. Se o programa cair, ele continua de onde parou.
6. **Nada está pronto sem conferência.** Toda habilidade verifica o resultado no mundo antes de declarar sucesso.
7. **O corpo é trocável.** O resto do sistema só conhece a interface `Corpo`. É isso que permite trocar o MCPFabric sem reescrever o projeto.

### Quem decide o quê

| Decisão | Quem decide |
|---|---|
| Fugir, comer, lutar, destravar | Reflexos, em código |
| O que fazer agora entre as necessidades | Gerente de objetivos, em código, por pontuação |
| Como obter um item e quantos fazer | Planejador de tarefas, em código |
| Entender uma ordem em linguagem natural | IA |
| Projetar casas e vilas | IA |
| Rever prioridades e propor projetos | IA, em segundo plano |
| Falha que o código não conseguiu contornar | IA |

### Tecnologias

| Parte | Escolha | Motivo |
|---|---|---|
| Cérebro e habilidades | TypeScript em Node.js | O servidor MCP do MCPFabric já exige Node |
| Mods | Java 25, Fabric | Exigência do Minecraft 26.x |
| Dados | SQLite | Arquivo único, sem serviço para instalar |
| Painel | Aplicação web local | Por enquanto só no próprio PC; no celular da mesma rede, mais tarde |
| Modelo | API da Claude, com laço próprio | As ferramentas estão no seu PC e precisamos interromper o agente a qualquer momento |

### Estrutura do repositório

```
apps/golem        programa principal
apps/painel       painel web
packages/corpo    interface Corpo e adaptador do MCPFabric
packages/habilidades
packages/planejador  receitas, coleta, quantidades, ordem (só código)
packages/cerebro  estrategista, arquiteto, interlocutor, vida própria
packages/construcao  projeto, validação, materiais, obra
packages/memoria
mods/golem-guard  permissões no servidor
mods/golem-corpo  mod próprio, se necessário
avaliacao/        mundos e provas de teste
docs/
```

## 5. Modelos

| Papel | Modelo | Esforço | Preço por 1M de tokens (entrada / saída) | Quando roda |
|---|---|---|---|---|
| Arquiteto | Claude Opus 5.6 | `medium` | US$ 4 / US$ 20 | Projetar construção ou vila; replanejar algo que falhou muito |
| Estrategista | Claude Opus 5.6 | `low`; `medium` em imprevistos | US$ 4 / US$ 20 | Rever prioridades, transformar ordens complexas em objetivos, resolver imprevistos |
| Triagem | Claude Haiku 5.5 | `low` | US$ 0,10 / US$ 0,50 | Entender ordens simples, classificar mensagens, resumir registros |

O Arquiteto e o Estrategista usam o mesmo modelo; o que muda é quanto ele pensa. O Arquiteto pode demorar porque trabalha em segundo plano. Os mesmos três pedidos (casa redonda, igrejinha e chalé) foram desenhados em `medium` e `high` em 29/12/2026: todos serviram nos dois, com a mesma qualidade nas imagens. Em `medium` levaram 86, 130 e 88 s; em `high`, 252, 216 e 93 s, por cerca de 1,6 vez o preço. Em `xhigh`, a casa redonda passou do prazo de 300 s e não saiu. Por isso o padrão é `medium`; o prazo continua em 300 s por chamada.

Preços de tabela da API, consultados em referência de 10/12/2026.

### Quando a IA é chamada

- Chegou uma ordem que os comandos imediatos não resolvem.
- Um objetivo grande terminou, ou falhou depois de o código tentar as alternativas dele.
- Aconteceu algo importante: morte, base danificada, descoberta rara, jogador novo por perto.
- Revisão periódica a cada 10 minutos de jogo ativo, metade de um dia do Minecraft. O intervalo é configurável.

Na revisão, ela recebe um resumo curto (estado, estoque, objetivos, falhas recentes) e pode reordenar a fila, mudar metas de estoque, cancelar algo ou propor um projeto. Se nada precisa mudar, responde isso e pronto.

**Para ela não pensar demais:** esforço baixo em ordens e revisões, alto só para projetar; resposta curta e em formato fixo; contexto enxuto; prazo máximo por chamada. Se o prazo passar, o código continua com o plano que já tinha. Ordens simples vão para o modelo mais rápido.

**Ordem de grandeza do custo do Estrategista:** com 10 mil tokens de contexto sem cache e 800 de saída, cada chamada sai por cerca de US$ 0,06. Seis revisões e umas 10 outras chamadas por hora dão perto de US$ 0,90 por hora, ou US$ 22 por dia se ele nunca parar. Projetos do Arquiteto são à parte. É uma estimativa a confirmar com medição na fase 2.

**Modelo local:** fica como opção futura, para jogar sem internet ou entender ordens curtas. Só entra se for melhor que o Haiku 5.5 em teste no próprio PC, com o jogo aberto.

Por isso o programa tem, desde a fase 2: teto de gasto por hora e por dia, teto separado e menor para a vida própria, e pausa segura quando o teto chega. O modelo de cada papel é configurável.

## 6. Módulos

### Corpo
Interface única: perceber, mover, minerar, colocar, usar, inventário, baú, atacar, falar. O adaptador do MCPFabric precisa:

- mirar **sempre** a instância `golem` pelo nome. O padrão do MCPFabric é o jogo aberto mais recente, que pode ser o seu;
- rodar com `enableWorldWrite`, `enableUiControl` e `enableDevTools` desligados. `enableCommands` fica ligado, pois é o que permite enviar `/kill` e `/tp` pelo chat;
- **não** instalar o MCPFabric no servidor. Lá ele oferece ferramentas de administrador, como criar blocos e dar itens.

### Planejador de tarefas
É código puro e resolve pedidos como "tenha 1 picareta de pedra":

1. **Já tem?** Olha o inventário e depois os baús conhecidos. Se tiver uma em bom estado, termina aqui.
2. **O que falta?** Abre a receita e as receitas dos ingredientes, até chegar ao que se coleta no mundo.
3. **De onde vem?** Consulta a memória e compara as fontes: baú, fabricar, fundir, negociar, minerar, caçar. Escolhe a mais barata em tempo e risco. Sem fonte conhecida, explora onde é mais provável achar.
4. **Quantos fazer?** Aplica a política de estoque.
5. **Em que ordem?** Junta etapas iguais e viagens próximas, e garante ferramenta e bancada antes de precisar delas.
6. **Executa e confere.** Se algo mudar no caminho, recalcula na hora.

O pedido tem três formas:

| Pedido | Significado |
|---|---|
| `ter 1 picareta de pedra` | Garante que exista uma; não faz outra se já houver |
| `fazer 3 picaretas de pedra` | Fabrica três novas |
| `manter 2 picaretas de pedra` | Meta permanente: repõe sozinho quando faltar |

**Política de estoque.** Saber quantas *podem* ser feitas não significa fazer todas. O código calcula o máximo possível, mas fabrica só o pedido mais a reserva, e não gasta material separado para uma obra ou abaixo do mínimo guardado.

Exemplo: pediram 1 picareta de pedra, e ele tem 10 pedregulhos, 4 gravetos e uma bancada perto. Cada picareta usa 3 pedregulhos e 2 gravetos, então dá para fazer 2. Com reserva de 1, ele faz as duas e fica com 4 pedregulhos. Sem reserva, faz só uma. Nenhuma chamada à IA nos dois casos.

As receitas vêm dos dados do próprio jogo, não de uma lista escrita à mão.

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
Só no modo autônomo. Funciona por necessidades com peso: segurança, comida, ferramentas, estoque, moradia, conforto, curiosidade. O código pontua cada uma e a mais urgente vira objetivo, sem consultar a IA. Nas revisões periódicas, a IA ajusta os pesos e as metas de estoque e propõe projetos novos, para a rotina não ficar repetitiva.

| Pode sozinho | Precisa perguntar |
|---|---|
| Coletar, plantar, explorar, reparar, ampliar o que é dele | Construir fora da área dele |
| Obras pequenas na própria área | Obras grandes |
| Usar os próprios baús | Mexer em baú, animal ou construção de outra pessoa |

### Memória
A memória é um mapa do mundo que o código preenche sozinho enquanto o Golem anda, sem gastar IA. Ela responde a perguntas como "onde tem ferro?", "qual a vila mais perto?" e "em que baú está o carvão?".

#### O que ele lembra

| Categoria | Exemplos | O que guarda além do lugar |
|---|---|---|
| Recursos | Veios de minério, florestas, areia, argila, água, lava | Quantidade vista, ferramenta necessária, se já esgotou |
| Biomas | Planície, deserto, taiga, cavernas | Área conhecida, o que costuma ter ali |
| Vilas e estruturas | Vilas, templos, portais, fortalezas, masmorras | O que já foi explorado e saqueado |
| Construções | Casas, pontes, fazendas, minas, a base | Dono, projeto usado, estado, reparos pendentes |
| Baús e máquinas | Baús, fornalhas, bancadas, camas | Conteúdo na última visita, dono |
| Mobs | Rebanhos, geradores de monstros, locais perigosos | Tipo, quantidade, horário |
| Aldeões | Profissão, trocas oferecidas | Preço e estoque vistos |
| Plantações | Trigo, cenoura, cana | Fase de crescimento, próxima colheita |
| Caminhos | Rotas boas, pontes, túneis, trechos ruins | Tempo gasto, onde ele já ficou preso |
| Jogadores | Áreas, permissões, preferências ("gosta de abeto") | Quem disse e quando |
| Acontecimentos | Mortes, ataques, falhas, obras concluídas | Causa e lição aprendida |

#### Como cada lembrança funciona

Todo registro tem dimensão, posição ou área, quando foi visto pela primeira e pela última vez, **origem** e **confiança**.

- **Origem:** visto por ele, visto por raio-X, contado por alguém ou deduzido. O que veio do raio-X fica marcado, para o modo justo poder ignorar.
- **A confiança cai com o tempo, conforme o tipo.** Bioma não muda. Um veio de ferro vale até alguém minerar. Conteúdo de baú compartilhado envelhece em horas. Um monstro solto, em minutos.
- **Voltar ao lugar corrige.** Se ele chega e o ferro sumiu, marca como esgotado e o planejador escolhe a próxima fonte na hora.
- **Agrupa em vez de listar.** Guarda "floresta de carvalho, cerca de 200 troncos", não 200 registros. Pedra comum só aparece no resumo da região.

#### Como é usada

- **Pelo planejador:** a busca pesa distância, quantidade, perigo e confiança. "Ferro a 40 blocos, visto há 10 minutos" ganha de "ferro a 30 blocos, visto há 5 dias perto de um gerador de monstros".
- **Quando não sabe onde tem:** usa o que conhece do jogo, como altura e bioma típicos do recurso, e explora primeiro as regiões ainda não vistas com maior chance.
- **Pela IA:** ela recebe só um resumo do que importa para a tarefa e pode consultar o resto. O mapa inteiro nunca vai para o contexto.
- **Por você:** `@golem onde tem uma vila?`, `@golem lembra daqui como mina velha`, `@golem esquece esse lugar`. No painel, tudo aparece em um mapa com filtros por categoria.

#### Como é guardada

- Banco SQLite próprio, com índice por posição, separado por mundo e por dimensão. Cópia de segurança automática.
- O MCPFabric tem uma memória simples, compartilhada entre bots do mesmo mundo. A nossa é a oficial, para não depender dele se trocarmos de mod.
- Lições de falha viram regra só depois de se repetirem. Um azar isolado não deve mudar o comportamento.

### Conversa e controle
- **Chat do jogo:** `@golem faz uma casa aqui`. "Aqui" significa onde está quem pediu.
- **Painel:** objetivo atual, fila, mapa, inventário, prévias, gasto, diário e botão **PARAR**.
- **Voz:** falar e ouvir, com reconhecimento rodando no PC.
- **Comandos imediatos, sem passar pelo modelo:** `para`, `continua`, `vem`, `segue`, `status`, `fila`, `cancela`, `modo`.

#### Como chamar

| Forma | Onde funciona | Como ele sabe quem pediu |
|---|---|---|
| `@golem <pedido>` no começo da frase | Em qualquer servidor | O chat chega à ponte só com o nome. O programa liga o nome ao UUID do dono cadastrado |
| `/golem <pedido>` | Onde o `golem-guard` estiver instalado | O servidor confere o UUID e repassa o pedido só ao Golem |

As duas formas fazem a mesma coisa. Uma frase que só cita o Golem no meio não é um pedido. O `/golem` não aparece para os outros jogadores no chat e não dá nenhum poder a mais a quem usa. O repasse vai como mensagem do servidor, que um jogador comum não consegue imitar.

#### Mais de um dono

- Há uma lista de donos, por UUID. Todos podem pedir, e o primeiro da lista é o principal.
- Cada pedido guarda quem pediu, de onde e quando. As respostas citam o nome da pessoa.
- **Trabalhos entram em uma fila**, por ordem de chegada. Se ele estiver ocupado, avisa: "Ana, anotei. Você é a segunda da fila; estou na casa do Beto".
- **Pedidos rápidos**, como `vem`, pausam o trabalho e depois ele volta. Se dois donos chamarem juntos, ele atende um e em seguida o outro. A última ordem dita é a que vale, mesmo que a IA termine de ler uma frase mais antiga depois.
- **`para` vale na hora, venha de qual dono vier.** Pausa sem apagar nada, e quem pediu o trabalho é avisado.
- Cada um cancela os próprios pedidos. O principal pode cancelar e reordenar os de todos.
- Pedidos que se contradizem, como derrubar o que outro dono mandou construir, esperam a confirmação de quem pediu a obra ou do principal.

#### Dois modos

| | Autônomo | Ajudante |
|---|---|---|
| Sem pedidos na fila | Segue com a vida própria | Fica por perto e espera |
| Comer, fugir, defender-se, dormir | Sim | Sim |
| Coletar material e fazer ferramentas | Quando achar útil | Só o necessário para um pedido |
| Projetos próprios e exploração | Sim | Não |
| Revisões periódicas da IA | Sim, sem pedidos na fila | Não: não haveria nada a mudar |

O modo é escolhido ao iniciar e pode ser trocado com o jogo aberto: `@golem modo ajudante` ou pelo painel. Mudar para ajudante guarda os projetos próprios para depois. Os dois modos usam a mesma fila e as mesmas habilidades.

## 7. Segurança

- Só os donos cadastrados dão ordens. A identificação é pelo UUID, não pelo nome exibido. Em servidor sem autenticação, nomes podem ser imitados, então ali é preciso outro controle, como lista de acesso.
- Mensagem de outros jogadores, placas e livros são informação, nunca ordem.
- Áreas protegidas: ele não quebra, abre nem altera o que é de outra pessoa sem autorização.
- Lava, TNT e fogo exigem ordem direta de um dono.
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
- Planejador de tarefas com receitas do jogo e política de estoque.
- Gerente de objetivos com as necessidades básicas, fila com autor em cada pedido e os modos autônomo e ajudante.
- Memória: recursos, biomas, baús, estruturas, mobs, perigos e caminhos, com confiança e correção ao revisitar.
- Detector de "estou preso" com saídas em ordem: recalcular, cavar, pilar, `/kill`.
- Tempo morto aproveitado: a fornalha trabalha enquanto ele faz outra coisa, e um lembrete o traz de volta.
- Economia: ferramenta só no bloco que precisa dela; carne assada em vez de crua; cama para passar a noite e marcar onde renasce.
- Veio de minério começado vai até o último bloco, mesmo com o pedido já atendido (até 64 a mais).
- Sobe degraus que o navegador do MCPFabric calcula errado, como os cobertos por neve alta.
- Com pouca vida, corre até abrir folga, cava três blocos para baixo e tampa. Só ergue paredes se o chão não deixar cavar.

**Prova:** do zero a ferramentas de ferro e abrigo, sem nenhum modelo de IA, em 8 de 10 mundos diferentes. O planejador calcula o caminho até uma picareta de ferro em menos de 50 ms, medido no PC de desenvolvimento.

**Prova da memória:** depois de explorar e reiniciar o programa, ele volta a 9 de 10 lugares sorteados e acha o que lembrava. Se um baú for esvaziado ou um veio minerado por outra pessoa, ele percebe na visita, corrige e usa outra fonte sem ajuda. Buscas levam menos de 10 ms com 100 mil registros.

**Resultado (28/12/2026), com clientes de desenvolvimento e contas de teste:**

| Prova | Resultado |
|---|---|
| Ferro e base, do zero | 10 de 10 mundos (311 a 320), sem mortes. As últimas mudanças foram conferidas em mais 2 mundos (324 e 325): 2 de 2, uma morte. No meio delas, os mundos 321 e 322 também chegaram lá, mas depois de anoitecer, com 10 e 2 mortes |
| O mesmo, começando ao anoitecer | 3 de 3 mundos, com 1 a 3 mortes em cada |
| Memória | 5 de 5 mundos (204 a 208), com 9 ou 10 lugares em 10. O 207 precisou ser repetido, porque na primeira vez só havia 2 lugares para sortear |
| Situações | Todas passam: fome, monstros, cerco, sono, fornalha, donos, baú, ferramentas, veio, neve e prisão |

Limites conhecidos:

- **Noite na superfície:** ele ainda morre algumas vezes antes de ter armadura. Não perde nada, porque o inventário é mantido, mas perde tempo.
- **PC sobrecarregado:** cinco jogos carregando juntos já derrubaram a conexão. Por isso a prova só começa depois que todos entram.
- **Conta de verdade:** a prova da fase 0 em um servidor com autenticação depende da conta do Golem.

### Fase 2: obedecer
- Chamado por `@golem` e por `/golem`, lista de donos e fila compartilhada.
- Interlocutor, Estrategista em segundo plano, revisões periódicas, tetos de gasto.
- Memória ligada à conversa: perguntar, ensinar e esquecer lugares; preferências e lições.
- Conversa pelo terminal, sem abrir o jogo: pedir, perguntar, ver a fila e parar. Usa a mesma fila e as mesmas regras do chat, e só funciona no computador onde o Golem roda.
- Painel mínimo: estado, fila, gasto e PARAR.

**Prova:** 20 ordens variadas pelo chat com pelo menos 17 concluídas; `para` age em até 1 segundo; o programa é encerrado no meio de uma tarefa e a retoma. Com a API desligada por 10 minutos, ele continua trabalhando.

**Prova dos donos:** dois donos pedem ao mesmo tempo, 20 vezes, e nenhum pedido se perde nem é atribuído à pessoa errada; quem não é dono é ignorado. No modo ajudante, 30 minutos sem pedidos passam sem projetos próprios e sem chamadas à IA.

**Resultado (28/12/2026), com clientes de desenvolvimento, contas de teste e uma IA de mentira:**

| Prova | Resultado |
|---|---|
| 20 ordens pelo chat | 20 de 20: 12 frases que o código entende e 8 livres. Na rodada anterior foram 17; as 3 falhas eram o pulo contra a parede, um item entregue que rolou para longe e a cama em barranco |
| `para` | 10 de 10 situações, no máximo 768 ms |
| Queda no meio do trabalho | 3 de 3: coletando, fabricando e entregando, sem repetir nem perder o que já estava feito |
| 10 minutos sem a API | Progresso em 10 de 10 minutos, sem mortes; as frases comuns continuaram valendo, e as livres receberam uma explicação |
| Dois donos ao mesmo tempo | 20 vezes, 40 de 40 pedidos feitos, cada um com quem pediu; intrusos ignorados, até com nome parecido |
| 30 minutos no modo ajudante | Nenhuma chamada à IA, nenhum passo e nenhum projeto próprio |
| Terminal e painel | O programa de verdade, comandado só por eles, cumpriu o pedido no jogo |
| Encosta em que ele pulava sem sair do lugar | Antes, 4 de 6 saídas passavam de 45 s pulando e não chegavam. Agora chega em todas, com no máximo 3,4 s pulando |
| Fase 1 repetida com este código | 2 de 2 mundos: ferro completo e base fechada em 9,5 e 6,9 minutos, sem mortes. Um deles passava de 17 minutos, preso em carvão debaixo d'água e sem comida por perto |
| Entrega em terreno difícil | 8 de 8: na beira de quedas de 6 e de 12 blocos, no mesmo chão e com a pessoa até 2 blocos acima ou abaixo. Se o item rola para longe, ele busca e entrega de novo |

Limites conhecidos:

- **A IA de verdade ainda não foi testada.** As 8 frases livres só provam que o pedido vai, volta e é cumprido; se ela entende bem, e quanto custa por hora, falta medir com uma conta do Claude Console.
- **Computador sobrecarregado:** com cinco jogos abertos, um `para` levou 1,2 s, porque o jogo demorou a entregar a mensagem.
- **Um `para` de 4 s sem explicação:** aconteceu uma vez, com ele seguindo alguém, e não voltou em 6 repetições.
- **Minério debaixo d'água:** cavar ali demora muito mais, e a ponte desiste no meio quando ele perde o pé. Ele prefere um bloco seco e deixa para trás a parte molhada de um veio que já rendeu o pedido.
- **Sem ferramentas em um morro de pedra:** ele abre caminho com a mão, a uns 8 s por bloco. É lento, mas chega.

### Fase 3: construir
- Todo o fluxo de construção, de casas pequenas a grandes.

**Prova:** cinco casas de estilos diferentes, cada uma pedida em uma frase, com 98% dos blocos corretos e sem ajuda.

**Resultado (29/12/2026), com clientes de desenvolvimento, contas de teste e sem IA de verdade:**

| Casa pedida em uma frase, do zero, com noite e monstros | Blocos certos | Tempo | Mortes |
|---|---|---|---|
| "faz uma cabana pequena aqui" | 304 de 304 | 28 min | 1 |
| "ergue uma torre pequena pra mim" | 343 de 343 | 27 min | 1 |
| "quero uma casa de campo pequena" | 247 de 247 | 33 min | 1 |
| "faz uma casa moderna pequena" | 265 de 265 | 25 min | 0 |
| "constrói uma casa pequena de pedra" | 270 de 270 | 22 min | 5 |
| "constrói uma casa de arenito pequena" (extra) | 249 de 249 | 29 min | 2 |

As seis passaram. Cada uma foi feita em um mundo diferente, escolhido por ter perto o material que o estilo pede. Quem conferiu os blocos foi o servidor, não o Golem.

| Outras provas | Resultado |
|---|---|
| Obras com o material dado, em terreno natural | Cabana grande 967 de 967 em 8,7 min; casa de pedra grande 872 de 872 em 8,3 min; moderna média 479 de 480 em 4,4 min; deserto média 356 de 356 em 2,9 min; torre grande 730 de 730 em 5,4 min; casa de campo grande 876 de 876 em 7,9 min |
| Os seis estilos nos três tamanhos | 18 de 18 completos em um mundo simulado, sem sobrar andaime |
| Ritmo | Cerca de 0,2 s por bloco posto e 1,4 s por pedra minerada |
| Árvore inteira | 29 de 29 troncos, nenhum flutuando, e o machado não se gasta mais nas folhas |

**Casas rústicas prontas (29/12/2026).** Seis desenhos fixos, escolhidos por quem usa: `faz um chalé`, `faz a casa do pastor`, `faz um celeiro`. Com o material dado, em mundo plano, sem monstros, conferidas pelo servidor:

| Casa | Blocos certos | Tempo da obra |
|---|---|---|
| Cabana do lenhador | 438 de 438 | 5,5 min |
| Casa de pedra do pastor | 517 de 517 | 5,9 min |
| Casa de fazenda | 590 de 590 | 6,1 min |
| Chalé em A | 603 de 603 | 6,0 min |
| Estalagem | 908 de 908 | 9,0 min |
| Celeiro | 940 de 940 | 10,2 min |

Do zero, de mãos vazias e com monstros, uma rodada de cada: cabana 436 de 436 em 62 min e 1 morte; casa do pastor 515 de 515 em 42 min; chalé 603 de 603 em 44 min e 3 mortes.

As madeiras são as da região, uma ou várias. Musgo, feno e outros enfeites só entram se ele já os tiver ou se houver por perto.

O que as provas no jogo ensinaram, já corrigido:

- **Escada de mão comprida.** Na subida, o vigia de pulos achava que ele pulava no lugar; na descida, ele parava com o calcanhar na borda e não caía nos degraus.
- **Janela esquecida.** Com uma fornalha aberta sem querer, o jogo ignora toda troca de item e responde que deu certo. Agora fecha antes de trocar.
- **Móvel não é chão.** Ele tentava trabalhar, e até erguer andaime, de pé na cama ou no baú.
- **Ele se emparedava.** De pé num vão da fundação, punha o bloco acima da própria cabeça. Agora não põe e, se mesmo assim ficar preso, abre o teto e sai.
- **Blocos que falharam ganham outra chance** no fim, com o resto de pé e o andaime fora.
- **Material enterrado embaixo da obra, ou no fundo do mar,** custava minutos de tentativas. Agora ele se afasta e procura outro.
- **O jogo ficava até seis vezes mais lento** quando ninguém mexia no teclado. O `golem-cliente` tira essa economia de energia.
- **O servidor às vezes desfaz um bloco recém-posto.** Ele relê a obra inteira antes de dizer que terminou.

Limites conhecidos:

- **A IA de verdade ainda não projetou nenhuma casa.** As casas acima vêm dos estilos prontos. O Arquiteto só foi testado com uma IA de mentira; falta medir a qualidade, o custo e a diferença entre os níveis de esforço.
- **Juntar material é a parte demorada:** a obra sobe em poucos minutos, e o resto do tempo é madeira, pedra, areia e lã. Longe de árvores ou de ovelhas, demora mais.
- **Noite e fome ainda matam** quando ele anda longe sem armadura nem comida. Ele renasce com tudo e continua, mas perde tempo. Isso é assunto das fases 4 e 5.
- **Arquivos `.schem`** foram testados só com plantas geradas aqui, não com uma baixada da internet.
- **Árvores gigantes** são cortadas até 10 blocos de altura; o resto da copa fica.
- **Derrubar ou reformar** uma construção pronta ainda não existe. Ele repara a própria obra se você pedir para terminá-la.

### Fase 4: cultivar
- Plantações irrigadas, colheita contínua, animais, estoque de comida.

**Prova:** uma fazenda se mantém por 10 dias do jogo e sobra comida.

**Resultado (29/12/2026): passou, com ressalva.** Do zero, no modo normal e sem ninguém mexer, a plantação ficou pronta em 13 minutos e chegou ao dia 10 com 44 pés de trigo, 86 pontos de comida na mochila e 10 pães. Nenhuma das 99 medições pegou a fome zerada, mas em 48 delas não havia comida na mochila e em 13 a fome estava abaixo de 6. Ele morreu 7 vezes, longe da plantação. A prova rodou com uma versão anterior aos consertos das mortes à noite.

Na versão rápida, com material dado: duas colheitas com replantio e um cercado em que nasceu filhote.

Como ficou:

- **Pedido:** `@golem faz uma plantação aqui`, `@golem faz um cercado pras vacas`, `@golem colhe o trigo`. A plantação e o cercado são obras como as outras, com projeto, material e conferência.
- **Rotina em código:** colhe só o pé maduro, replanta na hora, faz pão, junta mais semente quando há lugar vazio, e dá trigo aos bichos para nascerem filhotes. Sempre deixa um casal.
- **Conta o que já está no fogo** antes de caçar mais.

O que as provas no jogo ensinaram, já corrigido:

- **A água caía na beirada do poço.** Agora ele mira na parede do outro lado e confere se o balde esvaziou.
- **A vaca saía junto com ele.** Ele voltava para a porteira com trigo na mão, e ela seguia. Agora guarda a isca antes de sair.
- **A mochila cheia travava tudo.** A bancada não tinha onde entregar e o baú também estava cheio. Agora ele joga fora o lixo antes de fabricar e põe outro baú quando o dele enche.

Limites conhecidos:

- No modo ajudante, a plantação só é cuidada quando alguém pede. No autônomo, ele cuida sozinho.
- Só o trigo vira comida pronta (pão). Cenoura, batata e beterraba são plantadas entre as fileiras dele, para tudo crescer mais rápido, e comidas como estão.

**Fileiras alternadas (29/12/2026):** fileiras da mesma planta separadas por outra crescem no dobro da velocidade. As do meio recebem cenoura, batata ou beterraba, uma de cada; sem muda, ficam vazias, que já vale o mesmo para o trigo. As primeiras mudas ele colhe em hortas de aldeões, sem levar tudo. Provado no jogo com 4 cenouras e 4 batatas dadas: em duas colheitas, 18 de cada na terra. Tirar mudas de uma horta de aldeão só foi provado no mundo simulado.

### Fase 5: vida própria
- Todas as necessidades, projetos propostos pela IA, diário, regras do que exige permissão.

**Prova:** 8 horas sozinho, sem ficar preso por mais de 5 minutos, sem tocar em área protegida e dentro do teto de gasto.

**Resultado (29/12/2026): parcial, 4,4 das 8 horas.** Sozinho e do zero, ele fez armadura de ferro completa e escudo, uma plantação e uma casa de 304 blocos. Não tocou na área protegida nenhuma vez. A maior parada foi de 4,6 minutos. Morreu 15 vezes, sete delas afogado; na maioria, tentando chegar ao mesmo diamante embaixo d'água. Isso foi corrigido depois, e ainda não foi medido em uma rodada longa. A prova foi encerrada antes da hora.

Como ficou:

- **Vontades com nota, em código:** comida, sono, ferramentas, armadura, base, plantação, casa própria, estoque e passeio. A maior nota vira a próxima ação. A IA pode subir uma vontade ou propor um projeto, mas não baixar o que mantém ele vivo.
- **Diário** com conquistas, mortes e lugares novos, e um resumo por dia do jogo.
- **Áreas protegidas** valem para tudo: cavar, pegar de baú, usar bancada e caçar o bicho de um cercado.
- **Vigia:** parado por 100 segundos sem motivo, ele larga o que fazia e tenta outra coisa.

O que as provas no jogo ensinaram, já corrigido:

- **Ele usava a bancada de dentro da área protegida.** A proteção barrou, mas ele insistia. Agora nem considera.
- **Ele não sabia a hora.** A ponte não informa. O `golem-cliente` agora diz a hora do mundo, como quem olha o céu, e os passeios longos ficam para o dia enquanto ele não tem armadura.
- **Repetia "não tenho fornalha"** por lembrar de uma que já tinha levado embora.
- **À noite, sem armadura,** ele junta pedra e minério antes de madeira e caça.

Limites conhecidos:

- **Com pouca vida e sem comida, ele prefere arriscar a esperar.** Morrer custa pouco, porque ele renasce com tudo, então ainda morre algumas vezes na primeira hora.
- **A IA de verdade não participou.** As revisões vieram de uma IA de mentira; o gasto foi zero, e o teto de gasto só foi conferido nos testes de unidade.

### Fase 6: vila e equipe
- Plano diretor, obras em sequência, estilo comum, aldeões.
- Orquestrador: você fala com ele pelo terminal ou pelo chat, e ele divide o trabalho entre vários Golems no mesmo mundo. O planejamento é da IA; a divisão e a entrega das tarefas são código.
- O orquestrador não precisa de conta nem de personagem no jogo. Ele é um programa à parte, que vê tudo pelo que os Golems informam (posição, inventário, memória do mundo, andamento) e fala com você pelo terminal e pelo painel. No chat, quem responde por ele é um dos Golems.
- Cada Golem reserva a obra, o veio ou o baú em que vai mexer, para dois não disputarem o mesmo bloco. Se um cair ou travar, a tarefa volta para a fila e outro assume.
- Memória do mundo e estoque compartilhados; inventário, vida e reflexos de cada um.

**Prova:** uma vila com 6 construções, ruas, luz e plantação, pedida pelo terminal, com uma mudança de plano no meio.

**Prova da equipe:** três Golems fazem a mesma vila em até metade do tempo de um só, sem bloco disputado; um deles é desligado no meio e a obra termina.

**Resultado (29/12/2026): a vila ficou pronta.** Três Golems, do zero, com noite e monstros, a pedido do terminal: 12 de 12 obras em 120 minutos (6 construções, praça, 4 trechos de rua, plantação). O servidor conferiu bloco por bloco: de 98,9% a 100% em cada obra, 16 de 16 luzes acesas. No meio, uma casa foi trocada por uma torre. Nunca houve dois na mesma obra.

O que essa rodada não prova:

- Ela foi parada e retomada duas vezes para receber consertos no código. Uma rodada do começo ao fim sem mexer ainda falta.
- Cinco das seis construções saíram sem cama, por falta de ovelhas, e foram 46 mortes somando os três.
- **A comparação de tempo não terminou.** Um Golem só tinha 2 obras prontas aos 81 minutos; os três tinham 5 aos 80. O dele usou código mais novo.
- **Desligar um deles no meio** só foi provado no mundo simulado.

O que as provas no jogo ensinaram, já corrigido:

- **Cada jogo dá um nome diferente ao mesmo mundo,** e cada Golem acabava com um quadro só seu. Agora o quadro é um só por equipe.
- **Mochila cheia de bolas de neve** fazia a bancada "não entregar". Ele joga o lixo fora antes de fabricar.
- **A picareta quebrava no meio,** e ele seguia minerando com a mão, sem ganhar nada.
- **Descia a montanha cavando por dentro** e se perdia em cavernas. Agora anda pela encosta.
- **Atravessava o mapa** atrás de um bicho lembrado. Agora procura por perto primeiro.
- **Atrás de madeira,** vai primeiro à mata certa que já conhece, e pega terra do chão para alcançar os galhos altos.
- **Uma viagem à areia ou às ovelhas** rende para as próximas casas também.

Como ficou:

- **O chefe** (`apps/chefe`) só fala com os Golems pela porta local que cada um já tinha, com o segredo dela. Ele não vê o mundo: o primeiro pedido a um Golem é olhar o terreno.
- **A IA lê o pedido e escolhe as construções; o lugar de cada uma é código:** o mesmo pedido no mesmo terreno dá sempre a mesma vila. Cada casa, a praça, a plantação e cada trecho de rua é uma obra independente. Entre duas casas há 8 blocos, para o andaime de uma não cair na outra.
- **Uma obra, um construtor.** Quem não tem obra livre junta pedra e madeira para os baús ao lado da praça. Rua e praça esperam as casas coladas nelas.
- **Reservas** ficam em um arquivo comum da pasta `equipe` e vencem em 45 s sem sinal de vida. O chefe só passa a tarefa de quem caiu depois de 60 s, quando a reserva já venceu. Quem responde mas não avança por 15 min também perde a tarefa.
- **O que já se sabe** (veios, baús, perigos, construções e áreas protegidas por donos) passa de um Golem para os outros pelo mesmo arquivo.

#### Luz e terreno

- **Luz:** `ilumina aqui`, `ilumina 40 por 60 aqui`, `ilumina a vila`. Ele mede a luz como o jogo faz, acha cada bloco em que um monstro nasceria e espalha tochas em xadrez, o mais longe possível umas das outras. Depois mede de novo e completa. Na vila, o chefe manda fazer isso no fim, em postes da madeira dela.
- **Prova (29/12/2026):** numa área de 33 por 33 com material dado, de 895 pontos escuros para 0 em 86 segundos, contados pela luz que o próprio servidor gravou. À noite, em 60 segundos, nasceram 4 monstros ali antes e nenhum depois, com 48 em volta. A luz da vila inteira pelo chefe só foi provada no mundo simulado.
- **Terreno:** `aplaina 20 por 30 aqui`, `aplaina aqui e faz um chalé`. Escolhe a altura em que o que sai do morro enche os buracos, e termina em degraus de um bloco. Vai até 48 por 48. Não serve para a vila inteira: nela, cada lote já nivela o seu pedaço.
- **Prova (29/12/2026):** 16 por 16 numa encosta, com ferramentas dadas: 256 de 256 colunas na mesma altura e a cabana em cima. É lento: 20 minutos para aplainar e 3 para a cabana.

#### Lugares úteis

Cada um é um lote com porta para a rua, da madeira e no jeito da vila, e se pede sozinho também. A vila de 4 casas ou mais já nasce com bosque, armazém e mina (`sem mina` tira); dá para pedir outros depois (`mais um armazém`).

| Lugar | Para quê | Situação |
|---|---|---|
| Plantação | Trigo, cenoura, batata, beterraba | feita |
| Cercado | Carne, couro, lã, ovos | feito, também como lote da vila: 96 de 96 blocos com o material dado, e depois ele levou 2 de 3 galinhas soltas para dentro |
| Bosque | Madeira sem sair procurando: planta em malha, corta a que cresceu e replanta | feito |
| Armazém | Sala de baús. Pronto, vira o estoque comum da equipe | provado: 478 de 479 em 13,5 min com o material dado, e guardou lá |
| Mineradora | Pedra e minério, com entrada no estilo da vila | feita: do zero, a casa em 32 min e um turno de 25 min até y -31 |
| Ferraria | Fornalhas em fila | depois |
| Farm de pedra | Só onde faltar pedra: a mina já dá de sobra | depois |
| Farm de ferro | Precisa trazer e prender aldeões, que ele ainda não faz | mais tarde |
| Sala de poções | Precisa ir ao Nether e voltar | mais tarde |

Limites conhecidos:

- Todos os Golems e o chefe rodam no mesmo computador.
- O bosque foi provado no jogo com material dado: 4 mudas, dois cortes (23 e 25 toras) e 4 de 4 replantadas nas duas vezes.
- Na vila, a mina cava só para trás do seu lote. Numa vila de 2 casas com material dado: 738 células abertas de y 94 a y -54, nenhuma embaixo de casa, rua, praça ou plantação.
- A mina para quando os baús da casa dela enchem, até alguém esvaziar.
- O bosque só planta árvores que crescem de uma muda: carvalho, bétula, pinheiro, selva, acácia e cerejeira.
- O armazém só existe em estilo rústico, com a madeira da vila.
- A vila tem uma rua só, reta, com a praça no meio.
- Aldeões não são trazidos: as casas têm porta, cama e estação de trabalho, e é só isso.
- A IA escolhe o que a vila tem, mas não vê o terreno: quem posiciona é o código, que usa uma vila mais simples, ou menor, quando a dela não cabe.

### Fase 7: modo justo e servidor do seu amigo
- **Modo justo:** a percepção passa por um filtro que só entrega o que esteve na linha de visão ou está na memória, menos as lembranças marcadas como raio-X. Uma chave alterna entre `total` e `justo`.
- **Mundo do amigo:** perfil próprio por servidor, com memória, áreas e regras separadas. Se o amigo instalar o `golem-guard`, `/kill` e `/tp` funcionam. Se não, ele usa os dois do mesmo jeito, limitado pelo próprio código (`apps/golem/src/limites.ts`), e desiste do que o mundo recusar. Ninguém deve dar OP a ele como atalho.
- Combinar antes com o amigo se o raio-X é aceito.

**Resultado (29/12/2026): passou.** Ferramentas de ferro do zero em 36 minutos, sem raio-X, sem `/kill` nem `/tp`, com 2 mortes. O fiscal conferiu 74 vistas de minério e não reprovou nenhuma. Falta repetir as provas das fases 2 e 3 no modo justo.

**No mundo do amigo (29/12/2026):** dois Golems entraram por uma rede LAN virtual num mundo aberto em outro computador, sem `golem-guard`, e jogaram uns 20 minutos no modo autônomo com a IA. Aquele mundo aceitou o `/tp` até um jogador. Não foi medido mais nada ali.

**Como ficou:**

- **Filtro.** `CorpoJusto` fica entre as habilidades e a ponte. A linha de visão sai dos olhos até as faces do bloco, lendo os blocos do caminho em lotes de até 200, com orçamento de 300 ms por varredura e 120 ms por leitura avulsa ou de bichos. O que não couber no orçamento conta como não visto.
- **Fronteira.** `blocos` responde sobre qualquer posição, porque andar, cavar e construir dependem disso. O que ele esconde é o tesouro: minério nunca visto vem disfarçado da rocha em volta, até durante a escavação.
- **Memória.** Com o raio-X ligado, minério, baú alheio e bicho são gravados como `raio-x`. No modo justo eles não aparecem em busca nenhuma, e nada novo entra com essa origem. Minério gravado como visto por versões antigas passa a raio-X, porque ninguém conferia.
- **Sem raio-X para achar minério.** Galeria: escada até a altura do minério, corredor de dois blocos de altura e ramais de 6 blocos a cada 4. Olha atrás de cada parede antes de abri-la, recusa água e lava, nunca cava sob os pés e guarda o trajeto para continuar depois.
- **Servidor.** Perfis em `data/perfis.json`. Com ou sem `golem-guard`, uma última camada no código só deixa sair `/kill` sem alvo e `/tp` até um nome. Provado sem o mod (`node ferramentas/prova-sem-guard.ts`): com o servidor aceitando tudo dele, `/kill Ana`, `/kill @e`, `/tp 0 200 0` e outros seis não saíram.
- **O que o filtro não alcança.** O navegador do MCPFabric calcula rotas com o terreno todo.

**Prova:** `npm run prova:justo` (ferro completo do zero, conferido por um fiscal independente) e as provas das fases 2 e 3 repetidas no modo justo e no mundo do amigo.

### Fase 8: acabamento
- Voz, instalação guiada, documentação, demonstração em vídeo, primeira versão pública.

**Prova:** alguém de fora instala e recebe a primeira casa sem ajuda.

**Situação (29/12/2026):** o código está pronto, e a prova ainda não foi feita, porque depende de uma pessoa de fora.

- **Instalação guiada:** `npm run instalar` explica cada passo, pergunta antes de mexer e guarda o arquivo antigo. `npm run conferir` só olha e diz o que falta; rodado nesta máquina, apontou certo o que ainda não está instalado.
- **`Golem.cmd`** liga o Golem com dois cliques.
- **Voz:** `npm run conversar -- --voz` lê as respostas com a voz em português do Windows. Para falar com ele, o ditado do Windows (Win+H) escreve na conversa.

Ainda não verificado: os downloads feitos pelo assistente, a compilação dos mods por ele, o duplo clique em `Golem.cmd` e a voz falando de verdade. O vídeo de demonstração não foi feito.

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
| Custo foge do controle | Tetos desde a fase 2, contexto enxuto e rotina em código |
| IA lenta ou fora do ar | Roda em segundo plano, com prazo; o código segue com o último plano |
| Código só resolve o que foi previsto | A falha vai para a IA com o motivo; casos repetidos viram código novo |
| Memória desatualizada leva a viagens perdidas | Confiança por tipo, correção ao revisitar e segunda fonte pronta |
| Vida própria irrita outros jogadores | Áreas protegidas e tabela de permissões |

## 11. O que cortar primeiro

Do mais fácil de perder ao mais caro:

1. Voz.
2. Esforço do Arquiteto: já está em `medium`; `low` ainda não foi medido.
3. Vida própria contínua: usar o modo ajudante, ou reduzir o teto.
4. Estrategista no Opus 5.6: aumentar o intervalo das revisões ou testar o Sonnet 5.6 (US$ 2 / US$ 10), que custa metade por token.
5. Painel completo: ficar com chat e a tela mínima da fase 2.
6. Equipe: um Golem sozinho faz a vila, mais devagar.
7. Vila: ficar com casas e plantações.

**Não cortar:** `golem-guard`, reflexos, planejador de tarefas, memória, botão de parar, tetos de gasto e verificação de resultado.

## 12. O que depende de você

- **Conta para o Golem.** Ele entra ao mesmo tempo que você, então precisa de uma conta própria do Minecraft em servidores que exigem autenticação. Na equipe da fase 6, é uma conta para cada Golem, e cada um abre um jogo no computador.
- **Acesso à API da Claude**, a partir da fase 2.
- **Conversa com seu amigo**, antes da fase 7, sobre o mod e o raio-X.

## Fontes

- [MCPFabric no GitHub](https://github.com/denfry/mcpfabric) e [documentação do agente](https://github.com/denfry/mcpfabric/blob/main/docs/AGENT.md)
- [Versões do Baritone](https://github.com/cabaletta/baritone/releases)
