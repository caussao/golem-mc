import { appendFileSync, readFileSync, renameSync, statSync } from "node:fs";
import type { Pos } from "@golem/corpo";
import { distancia } from "@golem/habilidades";

/**
 * Onde ele esteve, de dez em dez segundos, e se andou, trabalhou ou esperou nesse meio-tempo. A auditoria do jogo não grava
 * caminhada, e sem isto quem anda calado parece parado. Só nos jogos de teste: quem liga é `passos` na configuração.
 */

const CADA_MS = 10_000;
/** Mais longe que isto por segundo foi /tp: correndo e pulando ele faz 7. */
const CORRIDA = 8;
/** Menos que isto entre duas olhadas é o empurrão de alguém. */
const TREMOR = 0.5;
/** Tantos blocos em dez segundos já são caminhada. */
const ANDOU = 2.5;
/** Sem registro por mais que isto, não se sabe o que ele fez. */
const FURO_MS = 45_000;
/** Umas trinta horas de jogo. Ao encher, o arquivo vira `.1` e começa outro. */
const CABE = 1_000_000;

export interface Passo {
	quando: number; x: number; y: number; z: number;
	/** Blocos andados desde o passo anterior. */
	andou: number;
	/** Blocos postos e quebrados, golpes, usos e cliques desde o passo anterior. */
	gestos: number;
	/** O que ele espera, se está quieto por um motivo. */
	espera?: string;
}

export class Passos {
	readonly #arquivo: string;
	readonly #cabe: number;
	#antes: { quando: number; onde: Pos } | undefined;
	#gravado = 0;
	#gestos = 0;
	#andou = 0;
	#tamanho: number;

	constructor(arquivo: string, cabe = CABE) {
		this.#arquivo = arquivo;
		this.#cabe = cabe;
		this.#tamanho = statSync(arquivo, { throwIfNoEntry: false })?.size ?? 0;
	}

	/** Uma olhada, a cada poucos segundos. `espera` só é perguntado na hora de gravar, e de quem não fez nada. */
	async olhar(agora: number, onde: Pos, gestos: number, espera: () => Promise<string | undefined>): Promise<void> {
		if (this.#antes) {
			const d = distancia(onde, this.#antes.onde);
			if (d >= TREMOR && d <= CORRIDA * (agora - this.#antes.quando) / 1000) this.#andou += d;
		} else this.#gestos = gestos;
		this.#antes = { quando: agora, onde: { x: onde.x, y: onde.y, z: onde.z } };
		// A olhada vem de cinco em cinco segundos e um pouco: sem a folga, gravaria de quinze em quinze.
		if (agora - this.#gravado < CADA_MS - 1000) return;
		const fez = gestos - this.#gestos, andou = Math.round(this.#andou * 10) / 10, motivo = fez > 0 || andou >= ANDOU ? undefined : await espera().catch(() => undefined), r = (n: number) => Math.round(n * 10) / 10;
		const linha = `${JSON.stringify({ quando: agora, x: r(onde.x), y: r(onde.y), z: r(onde.z), andou, gestos: fez, ...(motivo === undefined ? {} : { espera: motivo }) } satisfies Passo)}\n`;
		this.#gravado = agora;
		this.#gestos = gestos;
		this.#andou = 0;
		// Medir não pode derrubar quem joga.
		try {
			if (this.#tamanho + linha.length > this.#cabe) {
				renameSync(this.#arquivo, `${this.#arquivo}.1`);
				this.#tamanho = 0;
			}
			appendFileSync(this.#arquivo, linha);
			this.#tamanho += linha.length;
		} catch {}
	}
}

export function lerPassos(arquivo: string): Passo[] {
	const ler = (a: string) => { try { return readFileSync(a, "utf8").split("\n"); } catch { return []; } };
	return [...ler(`${arquivo}.1`), ...ler(arquivo)].flatMap((l) => { try { return l ? [JSON.parse(l) as Passo] : []; } catch { return []; } });
}

/** Em segundos, menos `andou`, em blocos. */
export interface Tempos { andando: number; trabalhando: number; esperando: number; parado: number; paradoLongo: number; semRegistro: number; andou: number; motivos: Map<string, number> }
/** Parado por menos que isto é fôlego: abrir um baú, pensar no próximo passo. */
const LONGO_S = 60;

/** Como ele gastou o tempo entre dois instantes. Fora do que foi gravado, `semRegistro`. */
export function temposEntre(passos: readonly Passo[], de: number, ate: number): Tempos {
	const t: Tempos = { andando: 0, trabalhando: 0, esperando: 0, parado: 0, paradoLongo: 0, semRegistro: 0, andou: 0, motivos: new Map() };
	let sabido = 0, quieto = 0;
	const fecharQuieto = () => { if (quieto >= LONGO_S) t.paradoLongo += quieto; quieto = 0; };
	for (const [i, p] of passos.entries()) {
		const antes = passos[i - 1];
		if (!antes || p.quando - antes.quando > FURO_MS || p.quando < antes.quando) { fecharQuieto(); continue; }
		const s = (Math.min(p.quando, ate) - Math.max(antes.quando, de)) / 1000;
		if (s <= 0) continue;
		sabido += s;
		const parte = (s * 1000) / (p.quando - antes.quando);
		if (p.andou >= ANDOU) t.andou += p.andou * parte;
		const como = p.gestos > 0 ? "trabalhando" : p.andou >= ANDOU ? "andando" : p.espera !== undefined ? "esperando" : "parado";
		t[como] += s;
		if (como === "parado") quieto += s;
		else fecharQuieto();
		if (como === "esperando") {
			const m = p.espera!.replace(/\d+/g, "N");
			t.motivos.set(m, (t.motivos.get(m) ?? 0) + s);
		}
	}
	fecharQuieto();
	t.semRegistro = Math.max(0, (ate - de) / 1000 - sabido);
	return t;
}
/** Andou ou trabalhou em pelo menos um terço do tempo que se conhece? `undefined` se quase nada foi gravado. */
export function emMovimento(t: Tempos): boolean | undefined {
	const sabido = t.andando + t.trabalhando + t.esperando + t.parado;
	return sabido === 0 || sabido < t.semRegistro ? undefined : t.andando + t.trabalhando >= sabido / 3;
}

/** O diário só traz a hora do dia: vale a última vez que ela passou antes de `fim`, com uma hora de folga. */
export function instanteDe(segundosDoDia: number, fim: number): number {
	const t = new Date(fim).setHours(0, 0, 0, 0) + segundosDoDia * 1000;
	return t > fim + 3_600_000 ? t - 86_400_000 : t;
}

export interface Alarme { golem: string; quando: number; dura: number; de: "ele" | "chefe"; linha: string }
/** Cada vez que o próprio Golem ou o chefe disse que alguém está parado há tempo. */
export function alarmesDe(linhas: readonly string[], fim: number): Alarme[] {
	const achados: Alarme[] = [], donoDe = new Map<string, string>();
	for (const l of linhas) {
		const m = /\[(\w+)\] (\d\d):(\d\d):(\d\d) {2}(.*)$/.exec(l);
		if (!m) continue;
		const [quem, texto] = [m[1]!, m[5]!], quando = instanteDe(Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]), fim);
		if (quem !== "chefe") {
			const s = /^parado há tempo em .*?: (\d+) s sem sair do lugar/.exec(texto);
			if (s) achados.push({ golem: quem, quando, dura: Number(s[1]), de: "ele", linha: texto });
			continue;
		}
		const da = /^(Golem\d*) fica com: (.*?)(?: \(.*)?$/.exec(texto);
		if (da) donoDe.set(da[2]!, da[1]!);
		// O chefe tira o serviço sem dizer de quem: era de quem o recebeu por último.
		const volta = /^de volta para a fila: (.*?) \((?:o |a )?(?:estava )?(?:parado|preso)\b.*?há (\d+) min/.exec(texto), dono = volta && donoDe.get(volta[1]!);
		if (dono) achados.push({ golem: dono, quando, dura: Number(volta[2]) * 60, de: "chefe", linha: texto });
		else if (texto.startsWith("ronda:")) for (const r of texto.matchAll(/(Golem\d*) (?:está|segue|continua) (?:parado|preso)\b[^.;]*? há (\d+) min/g)) achados.push({ golem: r[1]!, quando, dura: Number(r[2]) * 60, de: "chefe", linha: texto });
	}
	return achados;
}
