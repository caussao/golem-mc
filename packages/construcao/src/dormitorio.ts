import type { Pos } from "@golem/corpo";
import { chaoFirme, formaDe, tora } from "./blocos.ts";
import type { BlocoDoProjeto, Projeto } from "./contrato.ts";

/** Por dentro: duas fileiras de camas e um corredor no meio. */
const DENTRO = { x: 8, y: 3, z: 5 };

/**
 * O abrigo dos primeiros dias, com a frente para o norte: chão de terra, parede de pedra e tábua, teto de laje, porta e luz.
 * Só pede madeira, pedregulho e carvão, e do teto nenhum monstro cai: em cima de meia laje eles não nascem.
 * As camas não são do projeto: cada um traz e arma a sua.
 */
export function projetoDoDormitorio(madeira: string): Projeto {
	const X = DENTRO.x + 2, Z = DENTRO.z + 2, porta = DENTRO.x >> 1, teto = DENTRO.y + 1;
	const blocos: BlocoDoProjeto[] = [];
	const vazios: Pos[] = [];
	// A primeira fileira é a de fora, onde ficam as tochas da porta.
	for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++) {
		const canto = (x === 0 || x === X - 1) && (z === 0 || z === Z - 1), parede = x === 0 || z === 0 || x === X - 1 || z === Z - 1;
		// `dirt` aceita a grama que já está lá.
		blocos.push({ x, y: 0, z: z + 1, estado: "dirt" }, { x, y: teto, z: z + 1, estado: `${madeira}_slab[type=bottom]` });
		for (let y = 1; y < teto; y++) {
			if (!parede) vazios.push({ x, y, z: z + 1 });
			else if (z === 0 && x === porta && y <= 2) blocos.push({ x, y, z: z + 1, estado: `${madeira}_door[facing=south,half=${y === 1 ? "lower" : "upper"}]` });
			else blocos.push({ x, y, z: z + 1, estado: canto ? tora(madeira) : y === 1 ? "cobblestone" : `${madeira}_planks` });
		}
	}
	const tochas = [[1, 3, 3, "east"], [X - 2, 3, 3, "west"], [porta, 3, Z - 1, "north"], [porta - 1, 2, 0, "north"], [porta + 1, 2, 0, "north"]] as const;
	for (const [x, y, z, facing] of tochas) blocos.push({ x, y, z, estado: `wall_torch[facing=${facing}]` });
	for (const y of [1, 2]) vazios.push({ x: porta, y, z: 0 });
	const comTocha = new Set(tochas.map(([x, y, z]) => `${x},${y},${z}`));
	return {
		nome: "dormitório", estilo: "rustico", tamanho: { x: X, y: teto + 1, z: Z + 1 }, blocos, vazios: vazios.filter((v) => !comTocha.has(`${v.x},${v.y},${v.z}`)),
		entrada: { x: porta, y: 1, z: 0, rumo: "south" },
	};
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
	/** Com estas camas, da porta ainda se chega ao vão de todas? */
	const passa = (camas: readonly Pos[]) => {
		const tapadas = new Set(camas.flatMap((c) => [nome(c.x, c.z), nome(c.x, c.z - 1)]));
		const fila = portas.map((b) => [b.x, b.z] as const), visto = new Set(fila.map(([x, z]) => nome(x, z)));
		for (const [x, z] of fila) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			const k = nome(x + dx, z + dz);
			if (visto.has(k) || !dentro.has(k) || tapadas.has(k)) continue;
			visto.add(k);
			fila.push([x + dx, z + dz]);
		}
		// Diante da porta ninguém dorme.
		return portas.every((b) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => !tapadas.has(nome(b.x + dx!, b.z + dz!)))) && camas.every((c) => visto.has(nome(c.x + 1, c.z)));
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
