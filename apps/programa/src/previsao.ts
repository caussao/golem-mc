import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { abrirAtlas, type AtlasAberto, lerSeed, seedDaPasta } from "@golem/atlas";

/** O que a seed diz do mundo, sem ninguém ter ido lá: a camada mais apagada do mapa. */

const MAX_LETRAS = 100;
/** O que a pessoa escreveu, ou nada se ela apagou. */
export function conferirSeed(v: unknown): string | undefined {
	if (v === undefined || v === null || v === "") return undefined;
	if (typeof v !== "string" || v.length > MAX_LETRAS || /[\r\n]/.test(v)) throw new Error("a seed é o número que o comando /seed mostra no jogo");
	return v.trim() || undefined;
}

export const LADO_DA_CELULA = 64;
const RAIO = 2000, LIMITE = 16, MAX_ALVOS = 12;
type Celula = readonly [number, number];
type Abrir = (seed: bigint) => Promise<AtlasAberto | undefined>;
interface Aberto { seed: bigint; atlas?: AtlasAberto | undefined; pronto: boolean }

/** Um atlas de cada vez: o da seed do mundo que está na tela, aberto quando alguém liga a camada. */
export class Previsao {
	readonly #seedDe: (mundo: string) => bigint | undefined;
	readonly #abrir: Abrir;
	#aberto: Aberto | undefined;

	constructor(o: { pasta: string; jar(): string | undefined; seedDe(mundo: string): bigint | undefined; abrir?: Abrir }) {
		this.#seedDe = o.seedDe;
		this.#abrir = o.abrir ?? ((seed) => { const jar = o.jar(); return abrirAtlas({ seed, pasta: o.pasta, ...(jar ? { jar } : {}) }); });
	}

	#atlasDe(seed: bigint): Aberto {
		if (this.#aberto?.seed === seed) return this.#aberto;
		this.fechar();
		const novo: Aberto = { seed, pronto: false };
		this.#aberto = novo;
		this.#abrir(seed).then((a) => { if (this.#aberto === novo) novo.atlas = a; else a?.fechar(); }).catch((e: unknown) => console.error("o atlas não abriu:", e)).finally(() => { novo.pronto = true; });
		return novo;
	}

	/** `espera`: ainda está calculando, vale perguntar de novo. */
	ver(mundo: string, dimensao: string, o: { ids?: string[]; perto?: { x: number; z: number }; celulas?: Celula[] }, vestir: (id: string) => { nome: string; cor: string }) {
		const seed = this.#seedDe(mundo);
		if (seed === undefined) return { seed: false };
		const { atlas, pronto } = this.#atlasDe(seed);
		if (!atlas) return { seed: true, espera: !pronto };
		const biomas: Record<string, { nome: string; cor: string }> = {};
		const pedidas = o.celulas ?? [];
		const celulas = pedidas.flatMap(([cx, cz]) => {
			const b = atlas.biomaEm((cx + 0.5) * LADO_DA_CELULA, (cz + 0.5) * LADO_DA_CELULA, dimensao);
			if (b === undefined) return [];
			biomas[b] ??= vestir(b);
			return [[cx, cz, b] as const];
		});
		const { perto } = o;
		const pontos = perto ? (o.ids ?? []).slice(0, MAX_ALVOS).flatMap((id) => atlas.procurar(id, { ...perto, dimensao }, RAIO, LIMITE)) : [];
		for (const p of pontos) biomas[p.chave] ??= p.chave === "village" ? { nome: "vila", cor: "#c9a26a" } : vestir(p.chave);
		return { seed: true, espera: celulas.length < pedidas.length, celulas, pontos, biomas };
	}

	fechar(): void {
		this.#aberto?.atlas?.fechar();
		this.#aberto = undefined;
	}
}

/** O nome do mundo que o servidor cria, na pasta dele. */
export const mundoDoServidor = (servidor: string): string => join(servidor, "world");
const JUNTOS = 15 * 60_000;

/**
 * A seed de um mundo de teste: a que deram aos Golems, ou a da pasta do servidor da mesma vaga. A vaga é usada por um
 * teste depois do outro: a pasta só vale se parou de ser escrita junto com o quadro.
 */
export function seedDoTeste(teste: string, id: string): bigint | undefined {
	const pasta = join(teste, id);
	try {
		const { semente } = JSON.parse(readFileSync(join(pasta, "golem", "config.json"), "utf8")) as { semente?: string | number };
		if (semente !== undefined) return lerSeed(semente);
	} catch { /* sem configuração, vale a pasta do mundo */ }
	const mundo = mundoDoServidor(join(teste, `servidor${/\d+$/.exec(id)?.[0]}`)), nivel = join(mundo, "level.dat");
	const quadro = Math.max(...["quadro.db", "quadro.db-wal"].map((a) => statSync(join(pasta, "equipe", a), { throwIfNoEntry: false })?.mtimeMs ?? 0));
	return existsSync(nivel) && Math.abs(statSync(nivel).mtimeMs - quadro) < JUNTOS ? seedDaPasta(mundo) : undefined;
}
