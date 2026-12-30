# Instalar e rodar o Golem

Estado: fases 1 a 7 prontas; a 8, de instalação e acabamento, está em andamento. O Golem sobrevive, atende os donos em português, constrói, planta, tem vida própria e trabalha em equipe. As frases comuns são entendidas por código; as livres ("tô com fome, dá um jeito nisso") precisam da IA ligada.

- [O jeito mais fácil](#o-jeito-mais-fácil): comece por aqui, para jogar com ele neste computador.
- [Caminho guiado](#caminho-guiado): para servidores da internet, com uma conta só dele.
- [Jogar com ele](#jogar-com-ele): o que dizer, construir, ligar a IA.
- [Manual completo](#manual-completo): os mesmos passos, feitos à mão.
- [Para quem desenvolve](#para-quem-desenvolve)

## O jeito mais fácil

Um programa com janela liga o mundo, o jogo do Golem e o Golem com um botão. Não precisa de outra conta de Minecraft. Você precisa do [Node.js 24+](https://nodejs.org) e do [JDK 25](https://adoptium.net).

1. Na primeira vez, abra um terminal na pasta do projeto e rode `npm install` e depois `npm run atalho`. O **Golem.exe** aparece na área de trabalho.
2. Dê dois cliques nele, diga o seu nome no Minecraft e aperte **Ligar tudo**. Leva uns 2 minutos. O jogo do Golem fica escondido: para ver o que ele vê, abra a aba **Câmeras**.
3. Com todas as luzes verdes, abra o seu Minecraft **26.4.1** com aquele mesmo nome. Vá em **Multijogador**, **Conexão direta**, escreva `127.0.0.1` e entre.
4. Diga `@golem vem aqui` no chat, ou peça pela janela do programa.

**Desligar tudo** salva o mundo e fecha o que o programa abriu. Fechar só a janela não desliga nada: abra o Golem.exe de novo para voltar a ela.

O jogo do Golem abre com o modpack de otimização [Fabulously Optimized](https://modrinth.com/modpack/fabulously-optimized), baixado do Modrinth na primeira vez. O seu Minecraft não muda. Para jogar sem ele, desmarque **Modpack de otimização** no passo 2 e ligue tudo de novo. Ele roda a 30 quadros por segundo, que gastam perto da metade de 60 sem deixar o Golem mais lento.

Nas outras abas você vê a fila e o diário, escolhe a IA (o seu plano da Claude, outro serviço ou nenhuma) e acompanha o tempo, os gastos e os tokens de cada chamada, separados em entrada, cache e saída.

**Jogar no lugar dele.** Na aba **Câmeras**, clique em um Golem para ampliar e depois em **Assumir**. Ele larga o que fazia, e o teclado e o mouse passam a ser os dele. Para devolver, aperte Esc e clique em **Devolver**: ele volta ao que fazia, e faz o mesmo sozinho em uns 8 segundos se a janela fechar. O chat do jogo e o menu ficam bloqueados enquanto você joga por ele; para falar, use a janela do programa.

**Quem manda.** Na aba Início, "Você é ..." mostra em nome de quem você fala. **Trocar** muda o seu nome, igual ao do seu Minecraft, e diz quem mais pode mandar neles. Vale também no mundo de outra pessoa.

**Conversa.** O que você e eles dizem fica guardado em `data/conversa.jsonl` e volta à janela quando você reabre o programa. O chefe e cada Golem também lembram das últimas mensagens: dá para dizer "isso", "de novo" ou "mais uma".

**Vários Golems.** Em **Quantos Golems**, escolha de 1 a 4. Eles jogam no mesmo mundo e um chefe divide o trabalho; dá para mudar o número com tudo ligado. Cada um abre um jogo só dele, com cerca de 1,3 GB de memória. Na conversa, escolha com quem falar: um deles, todos ou o chefe (`faz uma vila com 4 casas`). No chat do jogo, `@golem` é o primeiro, `@golem2` é o segundo, e `@todos` fala com todos.

O mundo fica em `run/casa` e nunca é apagado pelo programa. Ele **só existe neste computador** e não confere contas, por isso não aceita ninguém de fora. Para jogar com amigos, use um mundo da rede, como está logo abaixo. Quem já tem um `data/golem.json` feito por lá também pode usar a janela: ela não mexe no arquivo e só liga o Golem.

**Mundo aberto na rede (LAN).** Quem abre o mundo, na versão 26.4.1, aperta Esc e escolhe Abrir para LAN. No programa, escolha *Na rede* e clique no mundo; se ele não aparecer, digite o endereço com a porta que o jogo mostrou no chat. O Golem não precisa de conta, e quem abriu o mundo não instala nada. A porta muda a cada vez, mas ele reconhece o mundo pelo nome e continua com a mesma memória. Se quem abriu liberou os comandos, ele usa `/tp` até jogadores e outros Golems e `/kill` só nele mesmo; o próprio código dele barra o resto. Se o mundo recusar, vem andando, e só até onde consegue ver ou lembrar de você. O keep inventory depende de quem abriu o mundo.

Isto foi provado com os dois jogos neste computador. Entre dois computadores ainda não: o Firewall do Windows pode perguntar se o Node.js tem acesso à rede ou esconder o mundo da lista.

Sem Windows, ou sem o atalho, `npm run programa` abre a mesma janela. Se algo falhar, os detalhes ficam em `data/programa.log`.

## Caminho guiado

Você não precisa saber programar. O assistente confere o que já existe, explica o que falta e faz o resto com a sua permissão.

### Antes de começar

- Uma conta de Minecraft Java **só para o Golem**. A mesma conta não pode estar em dois jogos ao mesmo tempo.
- [Node.js 24 ou mais novo](https://nodejs.org).
- [JDK 25](https://adoptium.net), o Java. Ao instalar no Windows, marque **Set JAVA_HOME**.
- Este projeto em uma pasta sua, como Documentos. Evite Arquivos de Programas, onde o Windows não deixa gravar.

### 1. Crie um Minecraft só para o Golem

O jogo dele fica separado do seu, em outra pasta.

1. Instale o [Fabric Loader](https://fabricmc.net/use/installer/) 0.20.1 para o Minecraft 26.4.1. Em launchers como o Prism, escolha essas versões ao criar a instância.
2. No launcher, crie uma instalação com essa versão e, em **Diretório do jogo**, escolha uma pasta nova.
3. Anote o caminho da pasta: o assistente vai pedir.

### 2. Rode o assistente

Abra um terminal na pasta do projeto. No Windows 11: botão direito na pasta, **Abrir no Terminal**. Depois:

```
npm install
npm run instalar
```

Ele pergunta a pasta do jogo do Golem, onde vocês vão jogar, o nome da conta dele e o seu. No fim, mostra uma lista do que ainda falta. **Pode rodar quantas vezes quiser:** ele lembra as respostas e só faz o que falta.

### 3. Ligue o servidor e libere as contas

Pule este passo se vocês já têm outro servidor.

```
npm run servidor
```

Na primeira vez ele baixa o que precisa. Quando aparecer `Done`, digite ali mesmo, com os nomes certos:

```
whitelist add SeuNome
whitelist add NomeDoGolem
```

Desligue com Ctrl+C e rode `npm run instalar` de novo: agora ele sabe quem é quem e termina a configuração. Ligue o servidor outra vez.

### 4. Entre e confira

1. Abra o jogo do Golem no launcher, com a conta dele, e entre em `127.0.0.1`. Entre também com a sua conta, no seu jogo.
2. Em outro terminal:

```
npm run conferir
```

Cada linha diz `[ok]`, `[aviso]` ou `[FALHA]`, com o conserto. Ele só olha: não muda nada, não fala no chat e não gasta IA.

### 5. Ligue o Golem

No Windows, dê dois cliques em **Golem.cmd**, na pasta do projeto. Se algo der errado, a janela fica aberta com o motivo e o resultado do diagnóstico. Para ter o ícone na área de trabalho, use o botão direito nele e **Criar atalho**.

Em qualquer sistema, `npm start` faz o mesmo. Diga `@golem vem` no chat, e bom jogo.

### O que o assistente faz e não faz

- Mostra a lista e pede um sim antes de copiar os mods, baixar ou compilar.
- Não troca um arquivo diferente sem mostrar e perguntar. Mod trocado não é apagado: vai para `mods-antigos`, na pasta do jogo do Golem.
- Baixa só a Fabric API e o MCPFabric, das páginas oficiais, e confere se chegaram inteiros. Compilar os mods deste projeto também baixa o Gradle e o Minecraft.
- Nunca pede senha, token ou chave. Não instala o Java nem o Fabric Loader: diz onde baixar.
- Guarda as respostas em `data/instalacao.json`. Apague esse arquivo para responder tudo de novo.

### Se algo der errado

| O que aparece | O que fazer |
|---|---|
| `npm` não é reconhecido | Instale o Node.js e abra um terminal novo |
| O PowerShell recusa o `npm` por causa de scripts | Use `npm.cmd` no lugar de `npm`, ou o Prompt de Comando |
| O servidor não acha o Java | O assistente mostra o comando que resolve. Depois, abra um terminal novo |
| "não consegui (EBUSY)" ou "(EPERM)" | Feche o jogo do Golem e rode o assistente de novo |
| Outra coisa | `npm run conferir`, e comece pela primeira `[FALHA]` |

## Jogar com ele

Com o jogo do Golem aberto e dentro do servidor, escolha um modo:

```
npm start -- --modo autonomo
npm start -- --modo ajudante
```

- **Autônomo:** sem pedidos, ele cuida da própria vida: comida, ferramentas, estoque, base e exploração.
- **Ajudante:** sem pedidos, fica parado. Só se mexe para se defender, comer ou sair da água.

Sem `--modo`, ou pelo `Golem.cmd`, ele usa o último, e o mesmo vale para o raio-X (veja [Modo justo](#modo-justo-sem-raio-x)). Ctrl+C encerra; a fila e a memória ficam em `data/mundos`.

### O que dizer

No chat, comece com `@golem`. Com o `golem-guard`, `/golem` faz o mesmo sem aparecer para os outros.

| Frase | O que acontece |
|---|---|
| `@golem vem`, `@golem me segue` | Vai até você, com `/tp` se estiver longe; ou acompanha até você dizer `para` |
| `@golem dá tp no Beto`, `@golem vai até o Beto`, `@golem segue o Beto` | O mesmo, com outro jogador ou outro Golem |
| `@golem manda no chat "oi"` | Escreve no chat do jogo, para todos. Comandos com `/` ele recusa |
| `@golem pega 6 ferros` | Consegue 6 a mais: coleta, fabrica ou funde o que for preciso |
| `@golem me traz 6 ferros` | O mesmo, e leva até você |
| `@golem tenha 1 picareta de ferro` | Só faz se ainda não tiver |
| `@golem mantém 32 tochas` | Repõe sozinho quando faltar |
| `@golem me entrega o ferro` | Leva o que já tem com ele ou nos baús dele |
| `@golem lembra daqui como mina velha`, `@golem vai pra mina velha` | Dá nome a um lugar e volta a ele |
| `@golem onde tem ferro?`, `@golem procura uma vila` | Responde pela memória ou sai para procurar |
| `@golem mata 3 vacas`, `@golem guarda as coisas`, `@golem vai dormir` | |
| `@golem faz uma cabana pequena aqui`, `@golem constrói uma casa de pedra de dois andares` | Projeta, junta o material e constrói. Veja [Construir](#construir) |
| `@golem termina a cabana`, `@golem conserta a casa` | Volta a uma obra parada, ou repõe os blocos que faltam |
| `@golem para` e `@golem continua` | Para na hora; o trabalho fica guardado |
| `@golem fila` e `@golem status` | Pedidos com o nome de quem pediu; o que ele está fazendo |
| `@golem cancela` ou `@golem cancela 3` | Cancela os seus pedidos, ou um deles pelo número. O dono principal cancela o de qualquer um |
| `@golem modo ajudante` | Troca de modo com o jogo aberto |
| `@golem modo justo`, `@golem liga o raio-x` | Desliga e liga o raio-X. Só o dono principal |

Dá para juntar pedidos: `@golem pega 6 ferros e depois vem`. Essas frases não usam IA. As outras só são entendidas com a IA ligada. Para plantar, `@golem faz uma plantação`.

### Modo justo, sem raio-X

Normalmente o Golem percebe todos os blocos carregados em volta, inclusive os enterrados. No **modo justo** só vale o que um jogador no lugar dele veria.

```
npm start -- --percepcao justo
npm start -- --percepcao total
```

Com o Golem ligado, o dono principal troca com `@golem modo justo` e `@golem liga o raio-x`. O `status` mostra qual está valendo, e a escolha fica guardada para aquele mundo. Para ser o padrão, ponha `"percepcao": "justo"` no `data/golem.json` ou no perfil do servidor. A ordem dita no jogo vale mais que o arquivo, até alguém mudar o arquivo.

O que muda no modo justo:

- Minérios, baús, árvores, bichos e monstros só contam quando estão em linha de visão, a até 64 blocos, ou já foram vistos antes. As lembranças que vieram do raio-X são ignoradas, e não apagadas.
- Sem nenhum minério conhecido, ele faz uma escada até a altura certa e abre um corredor com ramais. É bem mais lento do que ir direto ao veio.
- Ele continua sabendo se um bloco é firme, vazio, água ou lava, mesmo sem ver, porque precisa disso para andar, cavar e construir com segurança. Um minério que ele ainda não viu aparece para ele como pedra comum.
- Também passam sem ver: o relevo e o bioma, a pedra e a terra a até 24 blocos, o que está a até 5 blocos (dá para ouvir) e os jogadores a até 64 blocos.

**Limite:** quem calcula os caminhos é o MCPFabric, que conhece o terreno inteiro. Uma rota pode ser melhor do que a de um jogador, e ele pode cavar um minério que esteja no trajeto.

### Um perfil para cada servidor

Para jogar no servidor de um amigo, copie `docs/perfis.exemplo.json` para `data/perfis.json`, que fica só neste computador. A memória já é separada por mundo; o perfil diz o que muda em cada um. O que faltar nele vem do `data/golem.json`.

Ao ligar, o Golem mostra `Mundo: ...`. Esse nome é a chave do perfil. Ele não é o endereço do servidor: o MCPFabric entrega um código no lugar. Se preferir, dê um `nome` ao perfil e ligue com `npm start -- --perfil "servidor do amigo"`.

| Campo | O que faz |
|---|---|
| `donos` | Quem manda nele ali. O primeiro é o principal |
| `percepcao` | `"justo"` ou `"total"` |
| `guard` | `true` só se o servidor tem o `golem-guard` |
| `comandos` | Se ele pode usar `/kill` e `/tp`. Sem este campo, pode os dois |
| `semente` | A semente do mundo, entre aspas, se você souber. Com ela ele calcula onde deve haver areia, argila, cada árvore, bichos e vilas, em vez de andar ao acaso. No mundo que o programa abre neste computador ele a lê sozinho; no de outra pessoa, só vale o que estiver escrito aqui |
| `atlas` | `false` desliga essa ajuda, mesmo com a semente à mão |
| `areas` | Onde ele não quebra, não põe e não abre nada. Dois cantos: `[x, z]` vale do fundo ao céu, e `[x, y, z]` limita a altura. Só mudam no arquivo |

Um campo escrito errado impede o Golem de ligar, com o motivo na tela: assim uma proteção não falha em silêncio.

**Sem o `golem-guard` no servidor**, quem limita os comandos é o código do Golem: só saem `/kill`, sem alvo, e `/tp` seguido de um nome. Se o servidor recusar um deles, ele desiste daquele: vai até você andando e, se ficar preso, abre uma escada para cima. Como ali a morte pode custar os itens, ele cava antes de usar o `/kill`, até ver que o mundo guarda o inventário. Depois de ver isso, usa o `/kill` também para voltar para casa quando está a mais de 100 blocos da cama. Não dê OP a ele para contornar uma recusa. Combine antes com o dono do servidor se programas como este são aceitos ali, e se o raio-X é.

### Construir

Diga o tipo e, se quiser, tamanho, material, andares e lugar. Tudo o que você não disser, ele escolhe.

- **Tipos:** casa, cabana, casa de campo, casa de pedra, casa moderna, casa de arenito e torre.
- **Casas rústicas prontas:** `cabana do lenhador`, `casa do pastor`, `casa de fazenda`, `chalé`, `celeiro` e `estalagem` (ou `taverna`). `faz uma casa rústica` escolhe uma que ele ainda não fez. Saem sempre com o mesmo desenho, sem gastar IA; as madeiras são as que há por perto, e musgo, feno, lanternas e vasos só entram se ele tiver ou for fácil conseguir. O celeiro e a estalagem são grandes: ele pede sua aprovação antes.
- **Tamanhos:** pequena, média ou grande.
- **Material:** `de carvalho`, `de abeto`, `de bétula`; paredes `de tijolos`, `de tijolos de pedra`, `de troncos`. Sem isso, ele usa a madeira que mais viu por perto.
- **Lugar:** perto de você, ou em um lugar com nome: `faz uma casa na mina velha`.

As pequenas começam direto. As grandes esperam: ele avisa quando o projeto fica pronto, a prévia aparece no painel, e você responde `@golem pode construir` ou `@golem cancela 3`. Com vários projetos esperando, use o número: `@golem aprova 3`.

**Construção de arquivo.** Ponha um arquivo `.schem` (o formato do WorldEdit) em `data/plantas` e peça pelo nome: `@golem constrói a planta celeiro`. Ele recusa, dizendo o motivo, quando o arquivo tem blocos que ele não sabe conseguir, blocos soltos no ar ou uma construção sem porta.

### Conversar sem abrir o jogo

Com o Golem ligado, abra outro terminal no mesmo computador:

```
npm run conversar
npm run conversar -- "pega 6 ferros"
npm run conversar -- --como Beto
npm run conversar -- --voz
```

Dentro da conversa, `/painel` abre uma página com vida, fila, inventário, gasto e o botão PARAR. `/diario` mostra o que ele está fazendo, `/voz` lê as respostas em voz alta com a voz em português do Windows e `/sair` fecha só a conversa. Para falar em vez de escrever, use o ditado do Windows: aperte Win+H com o cursor na conversa. O endereço do painel dá controle do Golem: não o compartilhe. Ele só abre neste computador e muda cada vez que o Golem liga.

### Vários Golems e a vila

Vários Golems podem fazer uma vila juntos, no mesmo mundo. Quem divide o trabalho é o **chefe**, um programa à parte: ele não tem conta nem personagem no jogo. Um Golem só também serve, mais devagar.

Cada Golem precisa de uma conta de Minecraft própria, de um jogo aberto (passo 3, com uma `port` diferente em cada `mcpfabric.config.json`) e do UUID dele em `golems`, no `golem-guard.json`. Faça um arquivo para cada um, como `data/golem1.json`:

```json
{
  "ponte": "<pasta da instância 1>/config/mcpfabric.config.json",
  "golem": "NomeDoGolem1",
  "donos": [
    { "nome": "SeuNome", "uuid": "11111111-1111-1111-1111-111111111111" }
  ],
  "guard": true,
  "pasta": "data/golem1",
  "porta": 25661,
  "equipe": "data/equipe",
  "chefe": "data/chefe/porta.json"
}
```

- `pasta`: onde este Golem guarda memória e andamento. **Cada um precisa da sua.**
- `porta`: onde a conversa e o painel dele atendem, só neste computador. Se estiver ocupada, ele escolhe outra.
- `equipe`: a pasta comum, **igual em todos**. É por ela que um não mexe no que o outro reservou, e que o que um viu serve para todos. Use uma pasta para cada mundo: ao mudar de mundo, troque a pasta em todos.
- `chefe`: para ele levar ao chefe o que você pedir pelo chat do jogo.

E um para o chefe, `data/chefe.json`:

```json
{
  "donos": [
    { "nome": "SeuNome", "uuid": "11111111-1111-1111-1111-111111111111" }
  ],
  "golems": ["data/golem1/porta.json", "data/golem2/porta.json", "data/golem3/porta.json"]
}
```

Ligue cada um em um terminal, em qualquer ordem:

```
npm start -- --config data/golem1.json --modo ajudante
npm start -- --config data/golem2.json --modo ajudante
npm start -- --config data/golem3.json --modo ajudante
npm run chefe
```

Fale com o chefe no próprio terminal dele, em outro com `npm run conversar -- --arquivo data/chefe/porta.json` (que também abre o painel dele, com `/painel`), ou no chat do jogo: `@golem chefe, status`.

| Frase | O que acontece |
|---|---|
| `faz uma vila com 6 casas de abeto` | Um Golem olha o terreno em volta de si, o chefe faz o plano, e a equipe começa: praça, ruas, postes, plantação e as casas, com cama e uma estação de trabalho em cada uma. Cabem de 1 a 24 casas |
| `faz uma vila com 4 cabanas em 120 -340`, `... perto do Golem2`, `... sem plantação` | O mesmo, dizendo onde e como |
| `status`, `equipe`, `plano` | Quanto falta; o que cada um está fazendo; os lotes, com o número de cada um |
| `troca a casa 3 por uma torre`, `tira a casa 4`, `mais uma cabana`, `muda o estilo para pedra` | Muda o plano no meio. O que já está pronto ou em obra não muda |
| `faz uma vila completa onde o golem 1 está, com casas, torres, plantação e cercado` | Com a IA ligada, ela lê o pedido do seu jeito e escolhe as construções. O código acha o terreno: se ali não couber, procura por perto, e em último caso faz uma vila menor |
| `dá tp em todos no golem 1` | Os outros Golems vão até ele |
| `para` e `continua` | Para a vila inteira e retoma de onde estava |
| `cancela a vila` | Esquece o resto do plano. O que está de pé fica |
| `@Golem2 vem` | Uma ordem para um Golem só |

O chefe prepara a equipe antes de espalhar as obras. Um Golem busca as camas de todos, outro o ferro para as ferramentas, outro a comida, e tudo vai para o baú comum da praça. Cada um pega ali o que lhe falta e arma a cama na vila, para renascer perto. Enquanto isso, um começa pela plantação. Só parte da equipe constrói ao mesmo tempo; o resto traz material. Com a IA ligada, dá para pedir do seu jeito: "a gente precisa de mais carvão", "faz a plantação antes".

Se um Golem cair, em cerca de um minuto outro assume a obra dele de onde ela parou. Se o chefe fechar, os Golems terminam o que têm em mãos, e ele retoma o plano quando voltar. Com `ia` no `data/chefe.json`, igual à do Golem, a IA lê os pedidos e escolhe as construções da vila; sem ela, o chefe entende as frases da tabela e faz uma vila mais simples.

### Ligar a IA

A IA entende as frases livres e, no modo autônomo, revê os planos a cada 10 minutos. Ela é paga por uso, em uma conta do [Claude Console](https://platform.claude.com), separada da assinatura do claude.ai.

1. Entre com `ant auth login` (ou defina `ANTHROPIC_API_KEY`). Como instalar o `ant`: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
2. Rode `npm run instalar -- --ia`, que confere o acesso e liga. Se preferir, acrescente `ia` ao `data/golem.json` à mão. Os tetos são em dólares:

```json
"ia": { "tetos": { "hora": 1, "dia": 5, "vidaPropriaDia": 2 } }
```

**Com o seu plano da Claude, sem API.** Se você tem o [Claude Code](https://code.claude.com/docs) instalado e com login neste computador, ponha no `data/golem.json`:

```json
"ia": { "plano": true }
```

O Golem pergunta ao Claude Code, sem ferramentas e sem acesso aos seus arquivos, e o consumo sai dos limites do seu plano, os mesmos que você usa para o resto. Os tetos continuam valendo, com o preço que a API cobraria. É para o seu próprio Golem, com o seu próprio login: não ligue o seu plano no Golem de outra pessoa. Uma `ANTHROPIC_API_KEY` no sistema é ignorada neste caso.

**Com outro serviço, como o DeepSeek.** Serve qualquer um no formato `/chat/completions`. Guarde a chave, sozinha, no arquivo `.golem/chave-ia.txt` da sua pasta de usuário (nunca dentro do projeto) e ponha no `data/golem.json`:

```json
"ia": { "servico": { "endereco": "https://exemplo.com/v1", "modelo": "nome-do-modelo", "preco": { "entrada": 0.3, "saida": 1.2 } } }
```

O preço é em dólares por 1 milhão de tokens. Copie o do seu serviço: é com ele que os tetos fazem a conta. `arquivoDaChave` muda o lugar da chave; `"imagens": true` é para modelos que enxergam, e deixa o Arquiteto rever o desenho. O que os donos dizem ao Golem e a situação dele no jogo vão para esse serviço. `npm run conferir` testa o acesso sem gastar, e `npm run prova:ia` mostra se o modelo entende as frases.

Sem `ia` no arquivo, ou com `npm start -- --sem-ia`, nada é gasto. Quando um teto chega ou a API cai, ele avisa e continua com o que o código sabe fazer. No modo ajudante, a IA só é chamada para entender uma frase.

## Manual completo

Para quem prefere fazer à mão, ou quer entender o que o assistente faz. Precisa das mesmas coisas de [Antes de começar](#antes-de-começar).

### 1. Servidor

Na pasta `mods` (no Windows, `.\gradlew` no lugar de `./gradlew`):

```
./gradlew :golem-guard:build
```

Leia o [EULA do Minecraft](https://aka.ms/MinecraftEULA). Se aceitar, crie `run/servidor/eula.txt` com a linha `eula=true`. Depois, na raiz do projeto:

```
npm install
npm run servidor
```

Na primeira vez, o servidor e a Fabric API são baixados. Ele abre só neste PC (`127.0.0.1`), com lista de acesso, em sobrevivência e com `keep_inventory` ligado. O que você digitar no terminal vai para o console do servidor. Ctrl+C salva o mundo e desliga.

Libere as duas contas no console:

```
whitelist add SeuNome
whitelist add NomeDoGolem
```

Não dê OP ao Golem: ele não precisa. Se ganhar por engano, o `golem-guard` ignora.

### 2. Dizer ao servidor quem é o Golem

`whitelist add` grava o UUID de cada conta em `run/servidor/whitelist.json`. Copie o do Golem para `golems` e o seu, com o de outros donos, para `owners`, em `run/servidor/config/golem-guard.json`. Depois reinicie o servidor:

```json
{
  "golems": ["00000000-0000-0000-0000-000000000000"],
  "owners": ["11111111-1111-1111-1111-111111111111"],
  "killCooldownSeconds": 30,
  "tpCooldownSeconds": 10
}
```

Só quem está em `owners` pode usar o comando `/golem`. Sem a lista, ninguém usa; o `@golem` no chat continua valendo.

**Sem esse passo, o Golem é tratado como um jogador comum** e o `/tp` dele não funciona.

| O Golem pode | Todo o resto é negado, por exemplo |
|---|---|
| `/kill` em si mesmo | `/kill` em outros, `/kill @e` |
| `/tp <jogador online>`, que pode ser outro Golem | `/tp` com coordenadas, com seletores ou movendo outra pessoa |
| | `/gamemode`, `/give`, `/execute` |

### 3. O jogo do Golem

Crie no seu launcher uma instância **separada** da sua, com Minecraft 26.4.1, Fabric Loader 0.20.1 e três mods: [Fabric API](https://modrinth.com/mod/fabric-api) 0.170.1+26.4.1, [MCPFabric](https://modrinth.com/mod/mcpfabric) 1.2.0 e o `golem-cliente`, que o `./gradlew build` deixa em `mods/cliente-dev/build/libs`. O `golem-cliente` faz três coisas: impede que o jogo do Golem puxe o mouse do computador ao abrir um baú, que ele fique até seis vezes mais lento depois de alguns minutos sem ninguém no teclado, e que o machado se gaste em folhas. Antes de abrir, crie `config/mcpfabric.config.json` na pasta dessa instância:

```json
{
  "port": 25610,
  "instanceName": "golem",
  "writeDiscoveryFile": false,
  "enableWorldWrite": false
}
```

- A porta 25610 evita conflito com o MCPFabric do seu próprio jogo, que usa a 25599.
- `writeDiscoveryFile: false` impede que outros programas confundam o jogo do Golem com o seu.
- O mod cria o `token` na primeira abertura. Ele dá controle do personagem: não o compartilhe.

Entre com a conta do Golem em `127.0.0.1`.

### 4. Conferir

Com você e o Golem no servidor e algum item na barra dele:

```
npm run sonda -- "<pasta da instância>/config/mcpfabric.config.json" NomeDoGolem SeuNome
```

A sonda pede para você dizer `@golem vem` e `@golem tp` no chat. Ela confere que ele anda até você, usa o `/tp`, tem os comandos proibidos recusados e renasce com o inventário depois do `/kill`.

### 5. Ligar o Golem

Crie `data/golem.json`. Os caminhos são relativos à raiz do projeto, e os UUIDs estão em `run/servidor/whitelist.json`:

```json
{
  "ponte": "<pasta da instância>/config/mcpfabric.config.json",
  "golem": "NomeDoGolem",
  "donos": [
    { "nome": "SeuNome", "uuid": "11111111-1111-1111-1111-111111111111" }
  ],
  "guard": true
}
```

O primeiro dono da lista é o principal. `"guard": true` diz que o servidor tem o `golem-guard`; em um servidor sem ele, tire essa linha, porque ali um `/golem` poderia ser falsificado. Se o servidor não for o deste projeto, acrescente `"jogo"` com o caminho do `.jar` do Minecraft 26.4.1, de onde ele lê as receitas.

Depois disso, `npm run conferir` diz se está tudo certo, e [Jogar com ele](#jogar-com-ele) continua daqui.

## Para quem desenvolve

| Comando | O que faz |
|---|---|
| `npm run tipos` e `npm test` | Tipos e testes do programa |
| `npm run instalar -- --raiz <pasta> --launcher <pasta> --java <pasta>` | O assistente em pastas de teste, sem tocar no Minecraft de verdade. Com `GOLEM_DETALHES=1` no ambiente, um erro mostra a pilha |
| `./gradlew build` (em `mods`) | Testes do guard, inclusive dentro de um servidor real |
| `npm run painel` | Só no Windows: uma janela com a imagem ao vivo de todos os jogos de teste e o que cada Golem está fazendo. Enquanto está aberta, os jogos somem da tela e da barra de tarefas |
| `npm run prova:fase0` | Prova completa sem contas: um servidor descartável e dois clientes de desenvolvimento. Abre duas janelas do jogo |
| `npm run prova:fase1` | Do zero ao ferro e à base em 10 mundos, 5 por vez. Pede uns 25 GB de memória livre; use `-- --sementes 1,2` para menos e `--noite` para começar ao anoitecer, o pior caso |
| `npm run prova:memoria` | Explora, reinicia e volta aos lugares; baú esvaziado e veio minerado por outra pessoa |
| `npm run prova:ordens` | Fase 2: 20 ordens pelo chat, tempo do `para`, queda no meio do trabalho e 10 minutos sem a API. Usa uma IA de mentira, que não gasta; `-- --ia real` usa a sua conta |
| `npm run prova:ia` | A IA de verdade, sem abrir o jogo: 14 frases livres e uma revisão da vida própria, com o tempo e o gasto. `-- --desenho` pede também uma casa ao Arquiteto. **Gasta**, até US$ 0,50 |
| `npm run prova:donos` | Dois donos ao mesmo tempo, intrusos e 30 minutos parado no modo ajudante |
| `npm run prova:casas` | Fase 3: cinco casas de estilos diferentes, uma frase para cada, do zero e com monstros. O servidor confere bloco por bloco. `-- --so pedra,torre` roda só algumas; as fotos ficam em `run/teste/casas` |
| `npm run prova:obra` | Só a construção, com o material dado: `-- --semente 5 --so torre:media,cabana:grande` |
| `npm run prova:arvore` | Corta madeira e confere que nenhuma árvore ficou pela metade e que o machado só se gastou em tronco |
| `npm run prova:fazenda` | Fase 4: pede uma plantação do zero e deixa ele cuidar dela sozinho por 10 dias do jogo, umas 3 horas e meia. `-- --dias 2` encurta, `-- --dado` faz a versão rápida com plantação e cercado, e `-- --continuar` segue de onde a última parou |
| `npm run prova:vida` | Fase 5: horas sozinho no modo autônomo, com uma área protegida por perto. Mede paradas, mortes e se ele mexeu no que não é dele: `-- --horas 8` |
| `npm run prova:justo` | Fase 7: ferro completo do zero, sem raio-X e sem `/kill` nem `/tp`. Um fiscal refaz cada linha de visão e confere que nenhum minério foi escolhido sem ter sido visto: `-- --vaga 1 --semente 7 --minutos 90`. O resultado fica em `run/teste/justo` |
| `npm run prova:vila` | Fase 6: três Golems no mesmo mundo fazem uma vila de 6 casas pedida pelo terminal, com uma mudança no meio, e o servidor confere bloco por bloco. `-- --golems 1` faz com um só, para comparar o tempo; `-- --derrubar` desliga um deles no meio de uma casa; `-- --dado` dá o material pelo console; `-- --continuar` segue de onde a última parou. Abre um jogo para cada Golem |
| `npm run prova:terminal` | O programa de verdade, comandado só pelo terminal e pelo painel |
| `npm run prova:caminho` | Rotas curtas em terreno natural, medindo quanto tempo ele pula sem sair do lugar. `-- --morro` repete a encosta em que ele ficava preso |
| `npm run prova:habilidades` | Entregar, seguir, viajar, caçar e guardar, com um segundo jogador de verdade |
| `npm run prova:situacoes` | Fome, carne, monstros, morte, sono, cura, fornalha, dois donos, baú, ferramenta certa, veio inteiro, morro de neve e prisão. Use `-- --so cama,fome` para rodar só alguns casos; repetir um nome repete o caso. Com `--vaga 8` em outro terminal, os casos rodam em dois jogos |

Abra no máximo 5 jogos ao mesmo tempo, somando todas as provas: acima disso o computador engasga e o resultado não vale. O diário de cada mundo fica em `run/teste/diarios`.
