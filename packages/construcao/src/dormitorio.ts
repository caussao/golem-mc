import type { Pos } from "@golem/corpo";
import { chaoFirme, formaDe, tora } from "./blocos.ts";
import type { BlocoDoProjeto, Projeto } from "./contrato.ts";

/** Por dentro: a menor planta em que, virada para qualquer lado, ainda cabem cinco camas. */
const DENTRO = { x: 6, y: 2, z: 5 };
const PORTA = 2;
const LADOS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const NOME = "dormitório";
/** A obra da primeira noite: quem a ergue fecha primeiro e enfeita depois. */
export const ehDormitorio = (p: Pick<Projeto, "nome">): boolean => p.nome === NOME;

/**
 * O abrigo dos primeiros dias, com a frente para o norte. Do zero, tem de estar fechado antes da primeira noite: por isso é
 * baixo, com o chão que já está lá, e a casca só pede madeira. Do teto nenhum monstro cai: em cima de meia laje eles não nascem.
 * Dois baús guardam as coisas da equipe até haver armazém. As camas não são do projeto: cada um traz e arma a sua.
 */
export function projetoDoDormitorio(madeira: string): Projeto {
	const X = DENTRO.x + 2, Z = DENTRO.z + 2, teto = DENTRO.y + 1;
	const blocos: BlocoDoProjeto[] = [];
	const vazios: Pos[] = [];
	const nome = (x: number, y: number, z: number) => `${x},${y},${z}`;
	// Baús separados, para não virarem um só, e a tocha em cima de um deles: ali ela não toma o lugar de ninguém.
	const moveis: BlocoDoProjeto[] = [
		{ x: 1, y: 1, z: 4, estado: "chest[facing=east]" }, { x: 1, y: 2, z: 4, estado: "wall_torch[facing=east]" },
		{ x: DENTRO.x, y: 1, z: 4, estado: "chest[facing=west]" },
	];
	const ocupados = new Set(moveis.map((b) => nome(b.x, b.y, b.z)));
	// A primeira fileira e a última são de fora, só para as tochas.
	for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) {
		const naFrente = z === 0 && (x === 0 || x === X - 1), parede = x === 0 || z === 0 || x === X - 1 || z === Z - 1;
		// `dirt` aceita a grama que já está lá.
		blocos.push({ x, y: 0, z: z + 1, estado: "dirt" }, { x, y: teto, z: z + 1, estado: `${madeira}_slab[type=bottom]` });
		for (let y = 1; y < teto; y++) {
			if (!parede) { if (!ocupados.has(nome(x, y, z + 1))) vazios.push({ x, y, z: z + 1 }); }
			else if (z === 0 && x === PORTA) blocos.push({ x, y, z: z + 1, estado: `${madeira}_door[facing=south,half=${y === 1 ? "lower" : "upper"}]` });
			else blocos.push({ x, y, z: z + 1, estado: naFrente ? tora(madeira) : `${madeira}_planks` });
		}
	}
	blocos.push(...moveis);
	// Uma na porta e duas nos cantos do fundo: o jogo não deixa deitar com monstro a oito blocos da cama, e no claro eles não nascem.
	blocos.push({ x: PORTA + 1, y: 2, z: 0, estado: "wall_torch[facing=north]" });
	for (const x of [0, X - 1]) blocos.push({ x, y: 2, z: Z + 1, estado: "wall_torch[facing=south]" });
	for (const y of [1, 2]) vazios.push({ x: PORTA, y, z: 0 });
	return { nome: NOME, estilo: "rustico", tamanho: { x: X, y: teto + 1, z: Z + 2 }, blocos, vazios, entrada: { x: PORTA, y: 1, z: 0, rumo: "south" } };
}

/**
 * Onde cabem camas dentro de uma construção, já virada para o terreno: o pé de cada uma, com a cabeceira ao norte e o vão
 * de descer a leste, que é como o Golem arma a dele. Sobra sempre caminho da porta até cada vão.
 */
export function vagasDeCama(p: Projeto): Pos[] {
	const nome = (x: number, z: number) => `${x},${z}`;
	const em = (y: number) => new Set(p.vazios.filter((v) => v.y === y).map((v) => nome(v.x, v.z)));
	const [pes, cabeca] = [em(1), em(2)];
	const altos = p.blocos.filter((b) => b.y > 2);
	const cobertas = new Set(altos.map((b) => nome(b.x, b.z)));
	const firmes = new Set(p.blocos.filter((b) => b.y === 0 && chaoFirme(formaDe(b.estado))).map((b) => nome(b.x, b.z)));
	const portas = p.blocos.filter((b) => b.y === 1 && formaDe(b.estado) === "porta");
	const dentro = new Set([...pes].filter((k) => cabeca.has(k) && cobertas.has(k) && firmes.has(k)));
	const xs = p.vazios.map((v) => v.x), zs = p.vazios.map((v) => v.z);
	const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
	const baus = p.blocos.filter((b) => b.y === 1 && /^(chest|barrel)\b/.test(b.estado));
	/** Até onde se anda, da porta para dentro, com estas camas armadas. */
	const andar = (camas: readonly Pos[]) => {
		const tapadas = new Set(camas.flatMap((c) => [nome(c.x, c.z), nome(c.x, c.z - 1)]));
		const fila = portas.map((b) => [b.x, b.z] as const), visto = new Set(fila.map(([x, z]) => nome(x, z)));
		for (const [x, z] of fila) for (const [dx, dz] of LADOS) {
			const k = nome(x + dx, z + dz);
			if (visto.has(k) || !dentro.has(k) || tapadas.has(k)) continue;
			visto.add(k);
			fila.push([x + dx, z + dz]);
		}
		return { tapadas, visto };
	};
	const encosta = (b: Pos, visto: ReadonlySet<string>) => LADOS.some(([dx, dz]) => visto.has(nome(b.x + dx, b.z + dz)));
	const vazio = andar([]).visto, usados = baus.filter((b) => encosta(b, vazio));
	/** Com estas camas, da porta ainda se chega ao vão de todas e aos baús? */
	const passa = (camas: readonly Pos[]) => {
		const { tapadas, visto } = andar(camas);
		// Diante da porta ninguém dorme.
		return portas.every((b) => LADOS.every(([dx, dz]) => !tapadas.has(nome(b.x + dx, b.z + dz)))) && usados.every((b) => encosta(b, visto)) && camas.every((c) => visto.has(nome(c.x + 1, c.z)));
	};
	let melhor: Pos[] = [];
	for (let a = 0; a < 2; a++) for (let b = 0; b < 3; b++) for (const linhaDepoisDeLinha of [true, false]) {
		const camas: Pos[] = [], postas = new Set<string>();
		const candidatos: Pos[] = [];
		for (let z = z0 + b; z <= z1; z++) for (let x = x0 + a; x <= x1; x++) candidatos.push({ x, y: 1, z });
		if (!linhaDepoisDeLinha) candidatos.sort((m, n) => m.x - n.x || m.z - n.z);
		for (const c of candidatos) {
			const meu = [nome(c.x, c.z), nome(c.x, c.z - 1)];
			if (![...meu, nome(c.x + 1, c.z)].every((k) => dentro.has(k)) || meu.some((k) => postas.has(k)) || !passa([...camas, c])) continue;
			camas.push(c);
			for (const k of meu) postas.add(k);
		}
		if (camas.length > melhor.length) melhor = camas;
	}
	return melhor;
}

/**
 * Onde ainda cabem baús dentro de uma construção: encostados na parede, um em cima do outro, sem tomar o lugar das camas nem o
 * caminho da porta até elas. Nunca lado a lado, que dois viram um só. `quantos` dormem ali: as camas que passam disso não contam.
 */
export function vagasDeBau(p: Projeto, quantos = Infinity): Pos[] {
	const nome = (x: number, z: number) => `${x},${z}`;
	const em = (y: number) => new Set(p.vazios.filter((v) => v.y === y).map((v) => nome(v.x, v.z)));
	const [pes, cabeca] = [em(1), em(2)];
	const cobertas = new Set(p.blocos.filter((b) => b.y > 2).map((b) => nome(b.x, b.z)));
	const firmes = new Set(p.blocos.filter((b) => b.y === 0 && chaoFirme(formaDe(b.estado))).map((b) => nome(b.x, b.z)));
	const dentro = new Set([...pes].filter((k) => cobertas.has(k) && firmes.has(k)));
	const portas = p.blocos.filter((b) => b.y === 1 && formaDe(b.estado) === "porta");
	const camas = vagasDeCama(p).slice(0, quantos), daCama = new Set(camas.flatMap((c) => [nome(c.x, c.z), nome(c.x, c.z - 1)]));
	// O vão de descer da cama e a frente da porta ficam livres.
	const livres = new Set([...camas.map((c) => nome(c.x + 1, c.z)), ...portas.flatMap((b) => LADOS.map(([dx, dz]) => nome(b.x + dx, b.z + dz)))]);
	const baus = new Set(p.blocos.filter((b) => b.y === 1 && /^(chest|barrel)\b/.test(b.estado)).map((b) => nome(b.x, b.z)));
	const vizinhos = (k: string) => { const [x, z] = k.split(",").map(Number) as [number, number]; return LADOS.map(([dx, dz]) => nome(x + dx, z + dz)); };
	const passa = (postos: ReadonlySet<string>) => {
		const visto = new Set(portas.map((b) => nome(b.x, b.z)));
		for (const k of visto) for (const v of vizinhos(k)) if (dentro.has(v) && !daCama.has(v) && !postos.has(v)) visto.add(v);
		return camas.every((c) => visto.has(nome(c.x + 1, c.z))) && [...baus, ...postos].every((k) => vizinhos(k).some((v) => visto.has(v)));
	};
	const postos = new Set<string>();
	for (const k of [...dentro].sort()) {
		if (daCama.has(k) || livres.has(k) || !vizinhos(k).some((v) => !dentro.has(v) && !baus.has(v)) || vizinhos(k).some((v) => baus.has(v) || postos.has(v))) continue;
		if (passa(new Set([...postos, k]))) postos.add(k);
	}
	const lugar = (k: string, y: number): Pos => { const [x, z] = k.split(",").map(Number) as [number, number]; return { x, y, z }; };
	return [...[...postos].map((k) => lugar(k, 1)), ...[...baus, ...postos].filter((k) => cabeca.has(k)).map((k) => lugar(k, 2))];
}
