import type { Bloco, OpcoesIr, Pos } from "@golem/corpo";
import { chave, type Contexto, distancia, mais, pes } from "./contexto.ts";
import { type Caixa, dentroDe } from "./protegidas.ts";

/** Um lugar de onde se chega a mais que isto de outros não está fechado. */
const ABERTO = 350;
/** O navegador desce de uma vez até aqui. */
const QUEDA = 3;
/** Um vão que se pula. */
const PULO = 4;
/** Empilhando blocos sob os pés. */
const PILHA = 24;
/** O navegador já não cava a esta distância de uma obra; na vertical a folga é maior. */
const FOLGA = { lado: 2, altura: 8 };
/** O jogo responde por no máximo 512 blocos: um cubo de 8 por vez. */
const CUBO = 8;
const MAX_CUBOS = 40;
const SOBE_POR = /^(?:ladder|vine|scaffolding|water|bubble_column|(?:cave|twisting|weeping)_vines(?:_plant)?|kelp(?:_plant)?|(?:tall_)?seagrass)$/;
const ABRE = /_(?:door|trapdoor|fence_gate)$/;
const LADOS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

type Como = Required<Pick<OpcoesIr, "alcance" | "cavar" | "empilhar">>;

/**
 * O destino é um lugar fechado, como o fundo de um poço que não se pode cavar? Anda de trás para a frente: do destino para
 * todo lugar de onde se poderia vir. Só diz que sim se eles acabam sem passar por onde ele está; na dúvida, diz que não.
 */
export async function semChegada(ctx: Pick<Contexto, "corpo">, de: Pos, destino: Pos, como: Como, obras: readonly Caixa[]): Promise<boolean> {
	const vistos = new Map<string, Bloco>();
	let cubos = 0;
	/** Falta um pedaço do mundo, ou já se olhou demais. */
	let incerto = false;
	const ver = async (p: Pos): Promise<Bloco | undefined> => {
		const b = vistos.get(chave(p));
		if (b || incerto) return b;
		if (++cubos > MAX_CUBOS) return void (incerto = true);
		const [x, y, z] = [p.x, p.y, p.z].map((n) => Math.floor(n / CUBO) * CUBO) as [number, number, number];
		for (const v of await ctx.corpo.blocos(Array.from({ length: CUBO ** 3 }, (_, i) => ({ x: x + i % CUBO, y: y + Math.floor(i / CUBO) % CUBO, z: z + Math.floor(i / CUBO ** 2) })))) vistos.set(chave(v), v);
		const novo = vistos.get(chave(p));
		if (!novo?.carregado) incerto = true;
		return novo;
	};
	const cava = (b: Bloco) => como.cavar && b.dureza >= 0 && !obras.some((c) => dentroDe({ ...c, min: mais(c.min, 0, FOLGA.lado - FOLGA.altura, 0), max: mais(c.max, 0, FOLGA.altura - FOLGA.lado, 0) }, b, FOLGA.lado));
	const livre = async (p: Pos) => { const b = await ver(p); return b !== undefined && (b.altura <= 0.2 || ABRE.test(b.id) || SOBE_POR.test(b.id) || cava(b)); };
	const sobe = async (p: Pos) => SOBE_POR.test((await ver(p))?.id ?? "");
	const cabe = async (p: Pos) => await livre(p) && await livre(mais(p, 0, 1, 0));
	/** Dá para estar ali: com chão, ou agarrado, ou nadando. */
	const fica = async (p: Pos) => await cabe(p) && (((await ver(mais(p, 0, -1, 0)))?.altura ?? 0) > 0 || await sobe(p) || await sobe(mais(p, 0, -1, 0)));

	const fila: Pos[] = [];
	const ja = new Set<string>();
	const por = (p: Pos) => { if (!ja.has(chave(p))) { ja.add(chave(p)); fila.push(p); } };
	const [d, r] = [pes(destino), Math.ceil(como.alcance + 1)];
	for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
		const p = mais(d, x, y, z);
		if (distancia({ x: p.x + 0.5, y: p.y, z: p.z + 0.5 }, destino) <= como.alcance + 1 && await fica(p)) por(p);
	}
	// No ar, só empilhando até lá: isso o navegador é que sabe.
	if (fila.length === 0 && como.empilhar) return false;
	while (fila.length > 0) {
		const p = fila.pop()!;
		if (incerto || ja.size > ABERTO || distancia({ x: p.x + 0.5, y: p.y, z: p.z + 0.5 }, de) < 2) return false;
		for (const dy of [1, -1]) if (await sobe(mais(p, 0, Math.min(dy, 0), 0)) && await cabe(mais(p, 0, dy, 0))) por(mais(p, 0, dy, 0));
		// Caindo na água, a altura não importa.
		const queda = await sobe(p) ? PILHA : QUEDA;
		for (const [dx, dz] of LADOS) {
			for (let h = -1; h <= queda; h++) {
				if (h > 0 && !(await livre(mais(p, 0, h + 1, 0)))) break;
				for (let n = 1; n <= PULO; n++) {
					const v = mais(p, dx * n, h, dz * n);
					if (await fica(v)) por(v);
					if (!(await cabe(v))) break;
				}
			}
			// De bem mais embaixo, empilhando ao lado.
			for (let h = -1; como.empilhar && h >= -PILHA && await livre(mais(p, dx, h, dz)); h--) if (await fica(mais(p, dx, h, dz))) por(mais(p, dx, h, dz));
		}
	}
	return !incerto;
}
