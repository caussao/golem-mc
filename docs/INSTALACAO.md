# Como rodar

Estado: fase 0. O Golem já entra no servidor, ouve o chat, anda até você e tem os comandos limitados. Ele ainda **não** decide nada sozinho: isso começa na fase 1.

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

`whitelist add` grava o UUID de cada conta em `run/servidor/whitelist.json`. Copie o do Golem para `run/servidor/config/golem-guard.json` e reinicie o servidor:

```json
{
  "golems": ["00000000-0000-0000-0000-000000000000"],
  "killCooldownSeconds": 30,
  "tpCooldownSeconds": 10
}
```

**Sem esse passo, o Golem é tratado como um jogador comum** e o `/tp` dele não funciona.

| O Golem pode | Todo o resto é negado, por exemplo |
|---|---|
| `/kill` em si mesmo | `/kill` em outros, `/kill @e` |
| `/tp <jogador online>` | `/tp` com coordenadas, com seletores ou movendo outra pessoa |
| | `/gamemode`, `/give`, `/execute` |

## 3. O jogo do Golem

Crie no seu launcher uma instância **separada** da sua, com Minecraft 26.4.1, Fabric Loader 0.20.1 e dois mods: [Fabric API](https://modrinth.com/mod/fabric-api) e [MCPFabric](https://modrinth.com/mod/mcpfabric) 1.2.0. Antes de abrir, crie `config/mcpfabric.config.json` na pasta dessa instância:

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

## Para quem desenvolve

| Comando | O que faz |
|---|---|
| `npm run tipos` e `npm test` | Tipos e testes do programa |
| `./gradlew build` (em `mods`) | Testes do guard, inclusive dentro de um servidor real |
| `npm run prova:fase0` | Prova completa sem contas: um servidor descartável e dois clientes de desenvolvimento. Abre duas janelas do jogo |
