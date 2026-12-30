import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

/** O que a pessoa escreveu, com a mesma regra do jogo: número é número, e texto vira o `hashCode` do Java. */
export function lerSeed(escrita: string | number | undefined): bigint | undefined {
	const t = String(escrita ?? "").trim();
	if (t === "") return undefined;
	if (/^[+-]?\d{1,19}$/.test(t)) {
		const n = BigInt(t.replace(/^\+/, ""));
		if (n === BigInt.asIntN(64, n)) return n;
	}
	let h = 0;
	for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0;
	return BigInt(h);
}

/** Um número longo ou um texto de um arquivo NBT, pelo caminho até ele. O resto é pulado. */
export function doNbt(dados: Buffer, caminho: readonly string[]): bigint | string | undefined {
	let i = 0;
	const texto = () => { const n = dados.readUInt16BE(i); i += 2 + n; return dados.toString("utf8", i - n, i); };
	const FIXOS = [0, 1, 2, 4, 8, 4, 8];
	const pular = (tipo: number): void => {
		if (tipo < 7) i += FIXOS[tipo]!;
		else if (tipo === 7) i += 4 + dados.readInt32BE(i);
		else if (tipo === 8) texto();
		else if (tipo === 9) {
			const de = dados[i]!, n = dados.readInt32BE(i + 1);
			i += 5;
			for (let k = 0; k < n; k++) pular(de);
		} else if (tipo === 10) procurar([]);
		else if (tipo === 11 || tipo === 12) i += 4 + dados.readInt32BE(i) * (tipo === 11 ? 4 : 8);
		else throw new Error("não é um arquivo NBT");
	};
	const procurar = (resto: readonly string[]): bigint | string | undefined => {
		for (let tipo; (tipo = dados[i++]!); ) {
			const nome = texto();
			if (nome === resto[0]) {
				if (tipo === 4 && resto.length === 1) return dados.readBigInt64BE(i);
				if (tipo === 8 && resto.length === 1) return texto();
				if (tipo === 10 && resto.length > 1) return procurar(resto.slice(1));
			}
			pular(tipo);
		}
		return undefined;
	};
	if (dados[i++] !== 10) return undefined;
	texto();
	return procurar(caminho);
}

const ler = (arquivo: string, ...caminho: string[]): bigint | string | undefined => {
	try {
		return existsSync(arquivo) ? doNbt(gunzipSync(readFileSync(arquivo)), caminho) : undefined;
	} catch {
		// Pego no meio de um salvamento, ou de um formato que não conhecemos: segue sem atlas.
		return undefined;
	}
};

const NORMAL = "minecraft:overworld";
/** A semente guardada na pasta de um mundo deste computador. Na 26.x ela saiu do level.dat para um arquivo próprio. */
export function seedDaPasta(mundo: string): bigint | undefined {
	const lugares = [[join(mundo, "data", "minecraft", "world_gen_settings.dat"), "data"], [join(mundo, "level.dat"), "Data", "WorldGenSettings"]] as const;
	for (const [arquivo, ...onde] of lugares) {
		const seed = ler(arquivo, ...onde, "seed");
		if (typeof seed !== "bigint") continue;
		// Mundo plano, ampliado ou de biomas grandes: o atlas só conhece o normal, e mentiria nos outros.
		const gerador = [...onde, "dimensions", "minecraft:overworld", "generator"];
		return ler(arquivo, ...gerador, "settings") === NORMAL && ler(arquivo, ...gerador, "biome_source", "preset") === NORMAL ? seed : undefined;
	}
	return undefined;
}

/**
 * De onde a semente pode vir: do que a pessoa escreveu ou da pasta de um mundo dela. Não há terceiro caminho:
 * de servidor alheio não se descobre, e aí o jogo segue sem atlas.
 */
export function seedDoMundo(o: { escrita?: string | number | undefined; mundo?: string | undefined }): bigint | undefined {
	return lerSeed(o.escrita) ?? (o.mundo === undefined ? undefined : seedDaPasta(o.mundo));
}
