import { type Corpo, CorpoEnvolto, type Fala, type OpcoesIr, type Pos } from "@golem/corpo";
import { type Comandos, type Contexto, cruza, dentroDe, intocavel, pediuParaMorrer, protegidas } from "@golem/habilidades";

/**
 * A última porta antes do jogo. As habilidades já evitam os comandos que o servidor não tem e as áreas dos
 * donos; aqui nada disso passa, mesmo que uma delas esqueça. Também não há como pedir OP: só saem estes comandos.
 */
export class CorpoLimitado extends CorpoEnvolto {
	readonly #memoria: Pick<Contexto, "memoria">;
	readonly #comandos: Comandos;
	readonly #recusei: (o: string) => void;
	/** O último comando que saiu: a recusa do servidor não diz de qual é. */
	ultimo: { qual: "kill" | "tp"; quando: number } | undefined;

	constructor(dentro: Corpo, o: { memoria: Contexto["memoria"]; comandos: Comandos; recusei: (o: string) => void }) {
		super(dentro);
		this.#memoria = { memoria: o.memoria };
		this.#comandos = o.comandos;
		this.#recusei = o.recusei;
	}

	override async falar(texto: string): Promise<void> {
		if (!texto.startsWith("/")) return this.dentro.falar(texto);
		// `/kill` sem alvo só vale para quem digita. `/tp` com um nome só vai até jogadores, e os outros Golems são: coordenadas e `@a` não passam.
		const qual = texto === "/kill" ? "kill" : /^\/tp (?!\d+$)\w{1,16}$/.test(texto) ? "tp" : undefined;
		if (qual && this.#comandos[qual]) {
			this.ultimo = { qual, quando: Date.now() };
			if (qual === "kill") pediuParaMorrer(this.#memoria.memoria);
			return this.dentro.falar(texto);
		}
		this.#recusei(`o comando ${texto.split(" ")[0]} não vale neste servidor`);
	}

	/** Algum dono cuida deste ponto? */
	async #proibido(p: Pos): Promise<boolean> {
		if (!this.#temAreas()) return false;
		return intocavel(this.#memoria, (await this.dentro.estado()).dimensao, p);
	}
	#temAreas(): boolean {
		return ["overworld", "the_nether", "the_end"].some((d) => protegidas(this.#memoria, d).some((c) => c.dono));
	}

	/** O navegador cava e empilha por conta própria: perto de uma área de dono, só anda. */
	override async ir(destino: Pos, opcoes: OpcoesIr = {}): Promise<boolean> {
		if (this.#temAreas()) {
			const e = await this.dentro.estado();
			const deDono = protegidas(this.#memoria, e.dimensao).filter((c) => c.dono);
			if (cruza(deDono, e, destino) || deDono.some((c) => dentroDe(c, e, 2))) return this.dentro.ir(destino, { ...opcoes, cavar: false, empilhar: false });
		}
		return this.dentro.ir(destino, opcoes);
	}

	override async quebrar(bloco: Pos): Promise<void> {
		if (await this.#proibido(bloco)) return this.#recusei("não quebro nada na área de um dono");
		return this.dentro.quebrar(bloco);
	}

	override async colocar(onde: Pos, estado: string): Promise<{ aceito: boolean; motivo: string }> {
		if (await this.#proibido(onde)) return { aceito: false, motivo: "é a área de um dono" };
		return this.dentro.colocar(onde, estado);
	}

	override async abrir(bloco: Pos): Promise<void> {
		if (await this.#proibido(bloco)) return this.#recusei("não abro nada na área de um dono");
		return this.dentro.abrir(bloco);
	}
}

/** Sem o golem-guard, ninguém confere quem mandou um `/golem`: ele poderia ser imitado. */
export class CorpoSemGuard extends CorpoEnvolto {
	override async ouvir(): Promise<Fala[]> {
		return (await this.dentro.ouvir()).filter((f) => f.uuid === undefined);
	}
}
