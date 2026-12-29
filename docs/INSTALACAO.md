# Como rodar

Estado: fase 1. O Golem sobrevive, faz ferramentas, cava uma base, lembra dos lugares e atende pedidos simples, tudo em código, sem nenhum modelo de IA. Ele ainda **não** entende frases livres ("faz uma casa perto do rio"): isso começa na fase 2.

## O que precisa

- Windows, Linux ou macOS com [Node.js 24+](https://nodejs.org) e [JDK 25](https://adoptium.net).
- Uma conta de Minecraft Java **só para o Golem**. A mesma conta não pode estar em dois jogos ao mesmo tempo.

## 1. Servidor

Na pasta `mods`:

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

## 2. Dizer ao servidor quem é o Golem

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
| `/tp <jogador online>` | `/tp` com coordenadas, com seletores ou movendo outra pessoa |
| | `/gamemode`, `/give`, `/execute` |

## 3. O jogo do Golem

Crie no seu launcher uma instância **separada** da sua, com Minecraft 26.4.1, Fabric Loader 0.20.1 e três mods: [Fabric API](https://modrinth.com/mod/fabric-api), [MCPFabric](https://modrinth.com/mod/mcpfabric) 1.2.0 e o `golem-cliente`, que o `./gradlew build` deixa em `mods/cliente-dev/build/libs`. Sem o `golem-cliente`, o jogo do Golem puxa o mouse do computador toda vez que ele abre um baú. Antes de abrir, crie `config/mcpfabric.config.json` na pasta dessa instância:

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

## 4. Conferir

Com você e o Golem no servidor e algum item na barra dele:

```
npm run sonda -- "<pasta da instância>/config/mcpfabric.config.json" NomeDoGolem SeuNome
```

A sonda pede para você dizer `@golem vem` e `@golem tp` no chat. Ela confere que ele anda até você, usa o `/tp`, tem os comandos proibidos recusados e renasce com o inventário depois do `/kill`.

## 5. Ligar o Golem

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

Com o jogo do Golem aberto e dentro do servidor, escolha um modo:

```
npm start -- --modo autonomo
npm start -- --modo ajudante
```

- **Autônomo:** sem pedidos, ele cuida da própria vida: comida, ferramentas, estoque, base e exploração.
- **Ajudante:** sem pedidos, fica parado. Só se mexe para se defender, comer ou sair da água.

Sem `--modo`, ele usa o último. Ctrl+C encerra; a fila e a memória ficam em `data/mundos`.

### O que dizer

No chat, comece com `@golem`. Com o `golem-guard`, `/golem` faz o mesmo sem aparecer para os outros.

| Frase | O que acontece |
|---|---|
| `@golem vem`, `@golem me segue` | Vai até você, com `/tp` se estiver longe; ou acompanha até você dizer `para` |
| `@golem pega 6 ferros` | Consegue 6 a mais: coleta, fabrica ou funde o que for preciso |
| `@golem me traz 6 ferros` | O mesmo, e leva até você |
| `@golem tenha 1 picareta de ferro` | Só faz se ainda não tiver |
| `@golem mantém 32 tochas` | Repõe sozinho quando faltar |
| `@golem me entrega o ferro` | Leva o que já tem com ele ou nos baús dele |
| `@golem lembra daqui como mina velha`, `@golem vai pra mina velha` | Dá nome a um lugar e volta a ele |
| `@golem onde tem ferro?`, `@golem procura uma vila` | Responde pela memória ou sai para procurar |
| `@golem mata 3 vacas`, `@golem guarda as coisas`, `@golem vai dormir` | |
| `@golem para` e `@golem continua` | Para na hora; o trabalho fica guardado |
| `@golem fila` e `@golem status` | Pedidos com o nome de quem pediu; o que ele está fazendo |
| `@golem cancela` ou `@golem cancela 3` | Cancela os seus pedidos, ou um deles pelo número. O dono principal cancela o de qualquer um |
| `@golem modo ajudante` | Troca de modo com o jogo aberto |

Dá para juntar pedidos: `@golem pega 6 ferros e depois vem`. Essas frases não usam IA. As outras só são entendidas com a IA ligada. Construir e plantar chegam nas próximas fases.

### Conversar sem abrir o jogo

Com o Golem ligado, abra outro terminal no mesmo computador:

```
npm run conversar
npm run conversar -- "pega 6 ferros"
npm run conversar -- --como Beto
```

Dentro da conversa, `/painel` abre uma página com vida, fila, inventário, gasto e o botão PARAR. `/diario` mostra o que ele está fazendo e `/sair` fecha só a conversa. O endereço do painel dá controle do Golem: não o compartilhe. Ele só abre neste computador e muda cada vez que o Golem liga.

### Ligar a IA

A IA entende as frases livres e, no modo autônomo, revê os planos a cada 10 minutos. Ela é paga por uso, em uma conta do [Claude Console](https://platform.claude.com), separada da assinatura do claude.ai.

1. Entre com `ant auth login` (ou defina `ANTHROPIC_API_KEY`). Como instalar o `ant`: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
2. Acrescente `ia` ao `data/golem.json`. Os tetos são em dólares:

```json
"ia": { "tetos": { "hora": 1, "dia": 5, "vidaPropriaDia": 2 } }
```

Sem `ia` no arquivo, ou com `npm start -- --sem-ia`, nada é gasto. Quando um teto chega ou a API cai, ele avisa e continua com o que o código sabe fazer. No modo ajudante, a IA só é chamada para entender uma frase.

## Para quem desenvolve

| Comando | O que faz |
|---|---|
| `npm run tipos` e `npm test` | Tipos e testes do programa |
| `./gradlew build` (em `mods`) | Testes do guard, inclusive dentro de um servidor real |
| `npm run painel` | Só no Windows: uma janela com a imagem ao vivo de todos os jogos de teste e o que cada Golem está fazendo. Enquanto está aberta, os jogos somem da tela e da barra de tarefas |
| `npm run prova:fase0` | Prova completa sem contas: um servidor descartável e dois clientes de desenvolvimento. Abre duas janelas do jogo |
| `npm run prova:fase1` | Do zero ao ferro e à base em 10 mundos, 5 por vez. Pede uns 25 GB de memória livre; use `-- --sementes 1,2` para menos e `--noite` para começar ao anoitecer, o pior caso |
| `npm run prova:memoria` | Explora, reinicia e volta aos lugares; baú esvaziado e veio minerado por outra pessoa |
| `npm run prova:ordens` | Fase 2: 20 ordens pelo chat, tempo do `para`, queda no meio do trabalho e 10 minutos sem a API. Usa uma IA de mentira, que não gasta; `-- --ia real` usa a sua conta |
| `npm run prova:donos` | Dois donos ao mesmo tempo, intrusos e 30 minutos parado no modo ajudante |
| `npm run prova:terminal` | O programa de verdade, comandado só pelo terminal e pelo painel |
| `npm run prova:caminho` | Rotas curtas em terreno natural, medindo quanto tempo ele pula sem sair do lugar. `-- --morro` repete a encosta em que ele ficava preso |
| `npm run prova:habilidades` | Entregar, seguir, viajar, caçar e guardar, com um segundo jogador de verdade |
| `npm run prova:situacoes` | Fome, carne, monstros, morte, sono, cura, fornalha, dois donos, baú, ferramenta certa, veio inteiro, morro de neve e prisão. Use `-- --so cama,fome` para rodar só alguns casos; repetir um nome repete o caso. Com `--vaga 8` em outro terminal, os casos rodam em dois jogos |

Abra no máximo 5 jogos ao mesmo tempo, somando todas as provas: acima disso o computador engasga e o resultado não vale. O diário de cada mundo fica em `run/teste/diarios`.
