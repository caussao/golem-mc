import type { Bloco, Corpo, Entidade, Especie, Estado, Fala, Janela, Navegacao, OpcoesIr, Pilha, Pos, Varredura } from "./corpo.ts";

/** Repassa tudo a outro corpo. Quem herda muda só o que precisa. */
export class CorpoEnvolto implements Corpo {
	protected readonly dentro: Corpo;

	constructor(dentro: Corpo) {
		this.dentro = dentro;
	}

	get percepcao(): "total" | "justo" | undefined { return this.dentro.percepcao; }

	estado(): Promise<Estado> { return this.dentro.estado(); }
	inventario(): Promise<Pilha[]> { return this.dentro.inventario(); }
	vestido(): Promise<(string | undefined)[]> { return this.dentro.vestido(); }
	hora(): Promise<number | undefined> { return this.dentro.hora(); }
	varrer(raio: number, procurar?: readonly string[], limite?: number): Promise<Varredura> { return this.dentro.varrer(raio, procurar, limite); }
	blocos(posicoes: readonly Pos[], comFerramenta?: boolean): Promise<Bloco[]> { return this.dentro.blocos(posicoes, comFerramenta); }
	entidades(raio: number, especies?: readonly Especie[]): Promise<Entidade[]> { return this.dentro.entidades(raio, especies); }

	ir(destino: Pos, opcoes?: OpcoesIr): Promise<boolean> { return this.dentro.ir(destino, opcoes); }
	navegacao(): Promise<Navegacao> { return this.dentro.navegacao(); }
	parar(): Promise<void> { return this.dentro.parar(); }
	olhar(alvo: Pos): Promise<void> { return this.dentro.olhar(alvo); }
	teclas(t: Parameters<Corpo["teclas"]>[0]): Promise<void> { return this.dentro.teclas(t); }

	quebrar(bloco: Pos): Promise<void> { return this.dentro.quebrar(bloco); }
	pararDeQuebrar(): Promise<void> { return this.dentro.pararDeQuebrar(); }
	colocar(onde: Pos, estado: string): Promise<{ aceito: boolean; motivo: string }> { return this.dentro.colocar(onde, estado); }
	atacar(uuid: string): Promise<boolean> { return this.dentro.atacar(uuid); }
	usarEm(bloco: Pos): Promise<void> { return this.dentro.usarEm(bloco); }
	usar(): Promise<void> { return this.dentro.usar(); }
	usarNaEntidade(uuid: string): Promise<boolean> { return this.dentro.usarNaEntidade(uuid); }
	segurarUso(ligado: boolean): Promise<void> { return this.dentro.segurarUso(ligado); }

	selecionar(espaco: number): Promise<void> { return this.dentro.selecionar(espaco); }
	trocar(a: number, b: number): Promise<void> { return this.dentro.trocar(a, b); }
	largar(espaco: number, um?: boolean): Promise<void> { return this.dentro.largar(espaco, um); }

	abrir(bloco: Pos): Promise<void> { return this.dentro.abrir(bloco); }
	janela(): Promise<Janela> { return this.dentro.janela(); }
	clicar(espaco: number, modo: "pegar" | "mover", botao?: 0 | 1): Promise<Janela> { return this.dentro.clicar(espaco, modo, botao); }
	fechar(): Promise<void> { return this.dentro.fechar(); }
	renascer(): Promise<void> { return this.dentro.renascer(); }

	falar(texto: string): Promise<void> { return this.dentro.falar(texto); }
	ouvir(): Promise<Fala[]> { return this.dentro.ouvir(); }
	mundo(): Promise<string> { return this.dentro.mundo(); }
	nomesAVista(alcance: number): Promise<{ uuid: string; tipo: string; nome: string }[]> { return this.dentro.nomesAVista(alcance); }
}
