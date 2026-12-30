import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { lerGuardada, lerSchem, type Projeto } from "@golem/construcao";
import { semAcento } from "@golem/memoria";

const FIM = /\.schem$/i;
/** Como o nome chega de uma frase: minúsculo, sem acento e sem pontuação. */
const simples = (t: string) => semAcento(t).replace(/[^a-z0-9]+/g, " ").trim();

/** Os arquivos `.schem` que a pessoa pôs na pasta e as construções que ela pediu no programa. Só abre o que está lá dentro: o nome nunca vira caminho. */
export class Plantas {
	readonly #pasta: string | undefined;
	/** Uma pasta por construção, com o `construcao.json` dentro. */
	readonly #minhas: string | undefined;
	constructor(pasta: string | undefined, minhas?: string) { this.#pasta = pasta; this.#minhas = minhas; }

	async #doPrograma(): Promise<string[]> {
		if (!this.#minhas) return [];
		const tudo = await readdir(this.#minhas, { withFileTypes: true }).catch(() => []);
		return tudo.filter((e) => e.isDirectory() && existsSync(join(this.#minhas!, e.name, "construcao.json"))).map((e) => e.name).sort();
	}

	async nomes(): Promise<string[]> {
		const tudo = this.#pasta ? await readdir(this.#pasta, { withFileTypes: true }).catch(() => []) : [];
		return [...tudo.filter((e) => e.isFile() && FIM.test(e.name)).map((e) => e.name.replace(FIM, "")).sort(), ...await this.#doPrograma()];
	}

	async achar(nome: string): Promise<string | undefined> {
		const nomes = await this.nomes();
		return nomes.find((n) => simples(n) === simples(nome));
	}

	/** O que dizer a quem pediu uma planta que não existe. */
	async faltando(nome: string): Promise<string> {
		const nomes = await this.nomes();
		return `não achei a planta ${nome}. Ponha o arquivo ${nome}.schem na pasta data/plantas.${nomes.length > 0 ? ` Tenho: ${nomes.slice(0, 8).join(", ")}.` : ""}`;
	}

	async abrir(nome: string): Promise<Projeto> {
		const certo = await this.achar(nome);
		if (!certo) throw new Error(await this.faltando(nome));
		const [arquivo] = this.#pasta ? (await readdir(this.#pasta).catch(() => [])).filter((a) => FIM.test(a) && a.replace(FIM, "") === certo) : [];
		if (!arquivo) return lerGuardada(await readFile(join(this.#minhas!, certo, "construcao.json"), "utf8")).projeto;
		return lerSchem(await readFile(join(this.#pasta!, arquivo)), certo);
	}
}
