import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Uma linha da conversa na janela. `meu`: a pessoa disse, e `de` é para quem. */
export interface Mensagem { quando: number; tipo: "meu" | "fala" | "erro"; texto: string; de: string }

/** Quantas a janela mostra ao abrir. */
const MOSTRAR = 200;
/** O arquivo pode passar disto; ao abrir, só estas ficam. */
const GUARDAR = 2000;

/** A conversa da janela em um arquivo, uma mensagem por linha, para continuar lá quando o programa reabrir. */
export class Conversa {
	readonly #arquivo: string;
	readonly #antes: Mensagem[];

	constructor(arquivo: string) {
		this.#arquivo = arquivo;
		let linhas: string[] = [];
		try {
			linhas = readFileSync(arquivo, "utf8").split("\n").filter(Boolean);
		} catch { /* ainda não houve conversa */ }
		this.#antes = linhas.slice(-GUARDAR).flatMap((l) => ler(l) ?? []);
		if (linhas.length > GUARDAR) writeFileSync(arquivo, this.#antes.map((m) => `${JSON.stringify(m)}\n`).join(""));
	}

	/** As que já estavam lá quando o programa abriu. */
	get anteriores(): Mensagem[] { return this.#antes.slice(-MOSTRAR); }

	anotar({ quando, tipo, texto, de }: Mensagem): void {
		try {
			mkdirSync(dirname(this.#arquivo), { recursive: true });
			appendFileSync(this.#arquivo, `${JSON.stringify({ quando, tipo, texto, de })}\n`);
		} catch { /* disco cheio ou arquivo preso: a conversa segue na tela */ }
	}
}

/** Uma linha cortada por uma queda não estraga o resto. */
function ler(linha: string): Mensagem | undefined {
	try {
		const m = JSON.parse(linha) as Mensagem;
		return Number.isFinite(m.quando) && ["meu", "fala", "erro"].includes(m.tipo) && typeof m.texto === "string" && typeof m.de === "string" ? m : undefined;
	} catch {
		return undefined;
	}
}
