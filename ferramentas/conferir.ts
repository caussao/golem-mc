/**
 * Diz o que está funcionando, uma linha por item. Só lê. Rode com o servidor e o jogo do Golem abertos.
 *
 *   npm run conferir
 *   npm run conferir -- --config <outro golem.json> --raiz <outra pasta do projeto>
 */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { diagnosticar, emLinha } from "./instalacao/diagnostico.ts";
import { acessoIA, RAIZ } from "./instalacao/pecas.ts";

const { values } = parseArgs({ options: { config: { type: "string" }, raiz: { type: "string", default: RAIZ } } });
const raiz = resolve(values.raiz);
const itens = await diagnosticar({ raiz, config: resolve(values.config ?? join(raiz, "data", "golem.json")), acessoIA });
for (const i of itens) console.log(emLinha(i));
const falhas = itens.filter((i) => i.estado === "falha").length;
console.log(falhas === 0 ? "\nTudo pronto para ligar o Golem." : `\n${falhas === 1 ? "Uma coisa precisa" : `${falhas} coisas precisam`} de conserto. Comece pela primeira da lista: as outras podem depender dela.`);
process.exitCode = falhas === 0 ? 0 : 1;
