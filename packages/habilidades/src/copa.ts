import type { Bloco, Pos } from "@golem/corpo";
import { type Contexto, esperarAte, mais, pes, texto } from "./contexto.ts";
import { quebrar } from "./minerar.ts";
import { aguardarTrajeto, centralizar } from "./mover.ts";

const DE_ARVORE = /_leaves$|_log$|^mangrove_roots$/;
const RAIO = 4;
const FUNDO = 20;
/** Queda que não machuca. */
const LEVE = 3;

export interface Descida { onde: Pos; queda: number; blocos: number }

/**
 * De qual ponto da copa descer cavando sob os pés. Em cima do tronco não há queda nenhuma; nas folhas, sobra o vão
 * entre a copa e o chão. Só conta lugares a que se chega andando pelas folhas.
 */
export function porOndeDescer(ver: (p: Pos) => Bloco | undefined, de: Pos, vida: number): Descida | undefined {
	const livre = (p: Pos) => { const b = ver(p); return b !== undefined && b.altura === 0 && b.id !== "lava"; };
	const deEmPe = (p: Pos) => livre(p) && livre(mais(p, 0, 1, 0));
	const cabe = (p: Pos) => deEmPe(p) && DE_ARVORE.test(ver(mais(p, 0, -1, 0))?.id ?? "");
	const terra = (p: Pos) => { const b = ver(mais(p, 0, -1, 0)); return b !== undefined && b.altura === 1 && !DE_ARVORE.test(b.id) && deEmPe(p); };
	const vistos = new Set([`${de.x},${de.z}`]);
	let melhor: (Descida & { nota: number }) | undefined;
	for (const fila = [{ p: de, passos: 0 }]; fila.length > 0;) {
		const { p, passos } = fila.shift()!;
		let [queda, vao, blocos] = [0, 0, 0];
		for (let y = p.y - 1; y > p.y - FUNDO; y--) {
			const b = ver({ ...p, y });
			if (!b || b.id === "lava") break;
			if (b.altura === 0 && b.id !== "water") { vao++; continue; }
			queda = Math.max(queda, b.id === "water" ? 0 : vao);
			vao = 0;
			if (DE_ARVORE.test(b.id)) { blocos++; continue; }
			const nota = Math.max(0, queda - LEVE) * 10 + blocos + passos;
			// Sobra vida para o tombo, com folga.
			if ((queda <= LEVE || queda - LEVE < vida - 10) && (!melhor || nota < melhor.nota)) melhor = { onde: p, queda, blocos, nota };
			break;
		}
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			// A copa encostada no barranco: um passo para o lado e ele está em terra. Furando as folhas, caiu doze blocos.
			const chao = [0, 1, -1].map((dy) => mais(p, dx, dy, dz)).find(terra);
			if (chao && (!melhor || passos + 1 < melhor.nota)) melhor = { onde: chao, queda: 0, blocos: 0, nota: passos + 1 };
			const v = [0, 1, -1].map((dy) => mais(p, dx, dy, dz)).find(cabe);
			if (!v || vistos.has(`${v.x},${v.z}`) || Math.abs(v.x - de.x) > RAIO || Math.abs(v.z - de.z) > RAIO) continue;
			vistos.add(`${v.x},${v.z}`);
			fila.push({ p: v, passos: passos + 1 });
		}
	}
	return melhor && { onde: melhor.onde, queda: melhor.queda, blocos: melhor.blocos };
}

/** Em cima de uma árvore o navegador só dá voltas pelas folhas. Abre a copa sob os pés até o chão. Devolve se desceu. */
export async function descerDaCopa(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	const e = await corpo.estado();
	const p = pes(e);
	if (!e.noChao || !/_leaves$/.test((await corpo.blocos([mais(p, 0, -1, 0)]))[0]?.id ?? "")) return false;
	const area: Pos[] = [];
	for (let x = -RAIO; x <= RAIO; x++) for (let z = -RAIO; z <= RAIO; z++) for (let y = 4; y > -FUNDO - 4; y--) area.push(mais(p, x, y, z));
	const vistos = new Map<string, Bloco>();
	for (let i = 0; i < area.length; i += 500) for (const b of await corpo.blocos(area.slice(i, i + 500))) vistos.set(`${b.x},${b.y},${b.z}`, b);
	const d = porOndeDescer((q) => vistos.get(`${q.x},${q.y},${q.z}`), p, e.vida);
	if (!d) return false;
	ctx.registrar(`em cima de uma árvore: desço por ${texto(d.onde)}, ${d.blocos} blocos até o chão`);
	const meio = { x: d.onde.x + 0.5, y: d.onde.y, z: d.onde.z + 0.5 };
	if (await corpo.ir(meio, { alcance: 0.6, cavar: false, empilhar: false, segundos: 10 })) await aguardarTrajeto(ctx, 10);
	if (Math.hypot((await corpo.estado()).x - meio.x, (await corpo.estado()).z - meio.z) < 1.5) await centralizar(ctx, d.onde);
	for (let i = 0; i < FUNDO; i++) {
		const aqui = pes(await corpo.estado());
		const [sob] = await corpo.blocos([mais(aqui, 0, -1, 0)]);
		if (!sob || !DE_ARVORE.test(sob.id)) break;
		if (!(await quebrar(ctx, sob))) break;
		await esperarAte(ctx, 2_000, async () => { const n = await corpo.estado(); return n.noChao && pes(n).y < aqui.y; });
	}
	if (d.blocos === 0) return !DE_ARVORE.test((await corpo.blocos([mais(pes(await corpo.estado()), 0, -1, 0)]))[0]?.id ?? "oak_leaves");
	return pes(await corpo.estado()).y < p.y - 1;
}
