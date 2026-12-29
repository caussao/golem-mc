import { readFile } from "node:fs/promises";
import type { ArquivoDaPorta } from "./porta.ts";

/** Do outro lado não há ninguém. Os outros erros são recusas, com o motivo. */
export class SemContato extends Error {}

/** Fala com a porta local de outro programa do projeto. O arquivo é lido a cada vez: ao religar, endereço e segredo mudam. */
export async function chamarPorta<T>(arquivo: string, rota: `${"GET" | "POST"} /${string}`, corpo?: unknown, prazo = 15_000): Promise<T> {
	let porta: ArquivoDaPorta;
	try {
		porta = JSON.parse(await readFile(arquivo, "utf8")) as ArquivoDaPorta;
	} catch {
		throw new SemContato("está desligado");
	}
	// O segredo só vale neste computador, e só vai para ele.
	if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(porta.endereco)) throw new SemContato("o arquivo da porta aponta para fora deste computador");
	const [metodo, caminho] = rota.split(" ") as [string, string];
	const r = await fetch(porta.endereco + caminho, {
		method: metodo, signal: AbortSignal.timeout(prazo), redirect: "error",
		headers: { authorization: `Bearer ${porta.token}`, ...(corpo === undefined ? {} : { "content-type": "application/json" }) },
		...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
	}).catch((e: unknown) => { throw new SemContato((e as Error).message); });
	const lido = await r.json().catch(() => ({})) as { erro?: string };
	if (r.ok) return lido as T;
	// 401: outro programa ocupou a porta de um que caiu.
	throw r.status === 401 ? new SemContato("a porta é de outro programa") : new Error(lido.erro ?? `erro ${r.status}`);
}

/** "Faz uma vila", "quero criar uma aldeia nova". "Faz uma casa perto da vila" continua sendo com o Golem. */
const PEDE_VILA = /^\s*(?:(?:pode|quero|vamos|podem)\s+)?(?:que\s+)?(?:(?:faz|faça|faca|fazer|façam|facam|constr[oóu]\p{L}*|ergu\p{L}*|cri[ae]\p{L}*|mont[ae]\p{L}*|planej\p{L}*)\s+)?(?:uma|outra|nossa|a)\s+(?:nova\s+|pequena\s+|grande\s+)?(?:vila|vilarejo|aldeia)(?!\p{L})/iu;

/** O que um dono disse ao Golem mas é para o chefe: "chefe, status", "faz uma vila com 6 casas". */
export function recadoAoChefe(frase: string): string | undefined {
	const chamado = /^\s*(?:o\s+)?chefe(?!\p{L})[\s,:]*(.*)$/isu.exec(frase);
	if (chamado) return chamado[1]!.trim() || "status";
	return PEDE_VILA.test(frase) ? frase.trim() : undefined;
}
