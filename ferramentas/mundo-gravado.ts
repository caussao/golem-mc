/** Lê do disco o que o servidor gravou, com a luz que ele mesmo calculou: o Golem não tem como influenciar isto. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { escreverEstado } from "@golem/construcao";
import type { Pos } from "@golem/corpo";

type Nbt = number | bigint | string | Buffer | Nbt[] | { [k: string]: Nbt };

function lerNbt(b: Buffer): { [k: string]: Nbt } {
	let o = 0;
	const texto = () => { const n = b.readUInt16BE(o); o += 2 + n; return b.toString("utf8", o - n, o); };
	const bytes = (cada: number) => { const n = b.readInt32BE(o) * cada; o += 4 + n; return b.subarray(o - n, o); };
	const valor = (tipo: number): Nbt => {
		switch (tipo) {
			case 1: return b.readInt8(o++);
			case 2: o += 2; return b.readInt16BE(o - 2);
			case 3: o += 4; return b.readInt32BE(o - 4);
			case 4: o += 8; return b.readBigInt64BE(o - 8);
			case 5: o += 4; return b.readFloatBE(o - 4);
			case 6: o += 8; return b.readDoubleBE(o - 8);
			case 7: return bytes(1);
			case 8: return texto();
			case 9: { const t = b[o++]!; const n = b.readInt32BE(o); o += 4; return Array.from({ length: n }, () => valor(t)); }
			case 10: { const r: { [k: string]: Nbt } = {}; for (let t; (t = b[o++]!) !== 0; ) { const k = texto(); r[k] = valor(t); } return r; }
			case 11: return bytes(4);
			case 12: return bytes(8);
			default: throw new Error(`NBT com o tipo ${tipo}`);
		}
	};
	o = 1;
	texto();
	return valor(10) as { [k: string]: Nbt };
}

interface Secao { paleta: string[]; dados?: Buffer; bits: number; luz?: Buffer }

/** Sem propriedades, o bloco vem só com o nome; em lista misturada, com o nome dentro de um campo sem nome. */
function estadoDe(n: Nbt): string {
	const { "": so, id = so, properties } = (typeof n === "string" ? { id: n } : n) as { ""?: string; id?: string; properties?: Record<string, string> };
	if (!id) throw new Error(`bloco em formato desconhecido: ${JSON.stringify(n)}`);
	return escreverEstado(id.replace("minecraft:", ""), properties ?? {});
}

/** `estado` e `luz` de bloco de cada célula. Antes, o servidor precisa de um `save-all flush`. */
export function abrirMundo(pasta: string): { estado(p: Pos): string | undefined; luz(p: Pos): number } {
	const regioes = new Map<string, Buffer | undefined>();
	const pedacos = new Map<string, Map<number, Secao> | undefined>();
	const pedaco = (cx: number, cz: number) => {
		const k = `${cx},${cz}`;
		if (pedacos.has(k)) return pedacos.get(k);
		const nome = `r.${cx >> 5}.${cz >> 5}.mca`;
		if (!regioes.has(nome)) {
			const f = join(pasta, "dimensions/minecraft/overworld/region", nome);
			regioes.set(nome, existsSync(f) ? readFileSync(f) : undefined);
		}
		const r = regioes.get(nome);
		const onde = r ? r.readUInt32BE(4 * ((cx & 31) + (cz & 31) * 32)) >>> 8 : 0;
		let secoes: Map<number, Secao> | undefined;
		if (r && onde > 0) {
			const em = onde * 4096;
			if (r[em + 4] !== 2) throw new Error(`pedaço de mundo com a compressão ${r[em + 4]}`);
			const raiz = lerNbt(inflateSync(r.subarray(em + 5, em + 4 + r.readUInt32BE(em))));
			secoes = new Map();
			for (const s of raiz.sections as { [k: string]: Nbt }[]) {
				const b = s.block_states as { palette: Nbt[]; data?: Buffer } | undefined;
				const paleta = (b?.palette ?? ["air"]).map(estadoDe);
				secoes.set(s.Y as number, { paleta, bits: Math.max(4, Math.ceil(Math.log2(paleta.length))), ...(b?.data ? { dados: b.data } : {}), ...(s.BlockLight ? { luz: s.BlockLight as Buffer } : {}) });
			}
		}
		pedacos.set(k, secoes);
		return secoes;
	};
	const achar = ({ x, y, z }: Pos) => ({ s: pedaco(x >> 4, z >> 4)?.get(y >> 4), i: ((y & 15) << 8) | ((z & 15) << 4) | (x & 15) });
	return {
		estado(p) {
			const { s, i } = achar(p);
			if (!s?.dados) return s?.paleta[0];
			const cada = Math.floor(64 / s.bits);
			const longo = s.dados.readBigUInt64BE(Math.floor(i / cada) * 8);
			return s.paleta[Number((longo >> BigInt((i % cada) * s.bits)) & ((1n << BigInt(s.bits)) - 1n))];
		},
		luz(p) {
			const { s, i } = achar(p);
			return s?.luz ? (s.luz[i >> 1]! >> ((i & 1) * 4)) & 15 : 0;
		},
	};
}
