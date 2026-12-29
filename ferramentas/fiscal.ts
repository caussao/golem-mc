/** Confere por fora se o modo justo cumpre o que promete. Não usa nada do código que está sendo conferido. */
import { type Bloco, type Corpo, CorpoEnvolto, type Pos, type Vista } from "@golem/corpo";

const MINERIO = /_ore$|^ancient_debris$|^raw_\w+_block$/;
const chave = (p: Pos) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
/** Tapa a vista? Água e folhas deixam ver um pouco; quanto, é decisão do outro lado. */
const tapa = (b: Bloco) => !b.carregado || !(b.ar || b.altura <= 0.2 || /water|leaves|kelp|seagrass|bubble|glass|_bars$|fence|chain$|ladder$|cobweb|lantern$/.test(b.id)) || /^(lava|powder_snow|tinted_glass)$/.test(b.id);

export interface Escavado extends Pos { id: string; como: "visto" | "às cegas" | "ESCONDIDO" }

/** Fica entre o programa e o jogo: vê o que o jogo mostra de verdade e tudo o que o programa manda fazer. */
export class Fiscal extends CorpoEnvolto {
	/** O corpo filtrado, como as habilidades o veem. */
	filtrado: Pick<Corpo, "blocos"> | undefined;
	readonly comandos: string[] = [];
	readonly escavados: Escavado[] = [];
	readonly reprovadas: string[] = [];
	readonly escolhasRuins: string[] = [];
	aprovadas = 0;
	escolhas = 0;
	readonly #vistos = new Map<string, Promise<boolean>>();

	/** Recebe cada bloco que o modo justo diz ter visto, e refaz a conta andando pela reta de 5 em 5 cm. */
	readonly aoVer = (v: Vista): void => {
		if (!MINERIO.test(v.id)) return;
		const conta = this.#refazer(v).catch((e) => `não deu para conferir: ${(e as Error).message}`).then((motivo) => {
			if (motivo === undefined) this.aprovadas++;
			else this.reprovadas.push(`${v.id} em ${chave(v)} visto de ${v.olhos.x.toFixed(1)},${v.olhos.y.toFixed(1)},${v.olhos.z.toFixed(1)}: ${motivo}`);
			return motivo === undefined;
		});
		this.#vistos.set(chave(v), conta);
	};

	async #refazer(v: Vista): Promise<string | undefined> {
		if (Math.hypot(v.x + 0.5 - v.ponto.x, v.y + 0.5 - v.ponto.y, v.z + 0.5 - v.ponto.z) > 0.9) return "a reta não termina no bloco";
		const d = Math.hypot(v.ponto.x - v.olhos.x, v.ponto.y - v.olhos.y, v.ponto.z - v.olhos.z);
		const caminho = new Map<string, Pos>();
		for (let i = 1, n = Math.max(1, Math.ceil(d / 0.05)); i <= n; i++) {
			const p = { x: Math.floor(v.olhos.x + ((v.ponto.x - v.olhos.x) * i) / n), y: Math.floor(v.olhos.y + ((v.ponto.y - v.olhos.y) * i) / n), z: Math.floor(v.olhos.z + ((v.ponto.z - v.olhos.z) * i) / n) };
			caminho.set(chave(p), p);
		}
		caminho.delete(chave(v.olhos));
		const lista = [...caminho.values()];
		for (let i = 0; i < lista.length; i += 200) {
			const parede = (await this.dentro.blocos(lista.slice(i, i + 200))).find(tapa);
			if (parede) return `${parede.id} em ${chave(parede)} tapa a vista`;
		}
		return undefined;
	}

	/** Linhas do diário do programa: todo minério que ele diz ir buscar já precisa ter sido visto. */
	lerDiario(linha: string): void {
		const m = /^indo até (\w+) em \((-?\d+) (-?\d+) (-?\d+)\)/.exec(linha);
		if (!m || !MINERIO.test(m[1]!)) return;
		this.escolhas++;
		if (!this.#vistos.has(`${m[2]},${m[3]},${m[4]}`)) this.escolhasRuins.push(linha);
	}

	override async quebrar(p: Pos): Promise<void> {
		const [b] = await this.dentro.blocos([p]);
		if (b && MINERIO.test(b.id) && !this.escavados.some((x) => chave(x) === chave(p))) {
			let como: Escavado["como"] = "visto";
			if (!await this.#vistos.get(chave(p))) {
				// Pode sair minério no caminho da galeria, desde que para o programa aquilo fosse só pedra.
				const [pensava] = await this.filtrado?.blocos([p]) ?? [];
				como = pensava && !MINERIO.test(pensava.id) ? "às cegas" : "ESCONDIDO";
			}
			this.escavados.push({ x: p.x, y: p.y, z: p.z, id: b.id, como });
		}
		return this.dentro.quebrar(p);
	}

	override async falar(texto: string): Promise<void> {
		if (texto.startsWith("/")) this.comandos.push(texto);
		return this.dentro.falar(texto);
	}

	async terminar(): Promise<void> {
		await Promise.all(this.#vistos.values());
	}
}
