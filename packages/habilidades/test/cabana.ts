import type { BlocoDoProjeto, Projeto } from "@golem/construcao";
import type { Pos } from "@golem/corpo";

/** Uma cabana 7×7 com telhado de duas águas, feita à mão. */
export function cabana(): Projeto {
	const b = new Map<string, BlocoDoProjeto>();
	const vazios: Pos[] = [];
	const por = (x: number, y: number, z: number, estado: string) => b.set(`${x},${y},${z}`, { x, y, z, estado });
	for (let x = 1; x <= 7; x++) for (let z = 1; z <= 7; z++) {
		por(x, 0, z, "oak_planks");
		const canto = (x === 1 || x === 7) && (z === 1 || z === 7);
		const borda = x === 1 || x === 7 || z === 1 || z === 7;
		for (let y = 1; y <= 3; y++) {
			if (canto) por(x, y, z, "oak_log[axis=y]");
			else if (borda) por(x, y, z, y === 2 && (x + z) % 4 === 1 ? "glass_pane" : "cobblestone");
			else vazios.push({ x, y, z });
		}
	}
	for (let z = 0; z <= 8; z++) for (let i = 0; i < 4; i++) {
		por(i, 3 + i, z, "oak_stairs[facing=east,half=bottom]");
		por(8 - i, 3 + i, z, "oak_stairs[facing=west,half=bottom]");
	}
	for (let z = 0; z <= 8; z++) por(4, 7, z, "oak_slab[type=bottom]");
	for (const z of [1, 7]) for (let y = 4; y <= 6; y++) for (let x = y - 2; x <= 10 - y; x++) por(x, y, z, "oak_planks");
	for (let y = 4; y <= 6; y++) for (let z = 2; z <= 6; z++) for (let x = y - 2; x <= 10 - y; x++) vazios.push({ x, y, z });
	por(4, 1, 1, "oak_door[facing=south,half=lower]");
	por(4, 2, 1, "oak_door[facing=south,half=upper]");
	por(2, 2, 2, "wall_torch[facing=east]");
	por(6, 1, 6, "red_bed[facing=north,part=foot]");
	por(6, 1, 5, "red_bed[facing=north,part=head]");
	por(2, 1, 6, "chest[facing=north]");
	const ocupadas = new Set(b.keys());
	return {
		nome: "cabana", estilo: "cabana", tamanho: { x: 9, y: 8, z: 9 }, blocos: [...b.values()],
		vazios: [...vazios.filter((v) => !ocupadas.has(`${v.x},${v.y},${v.z}`)), { x: 4, y: 1, z: 0 }, { x: 4, y: 2, z: 0 }],
		entrada: { x: 4, y: 1, z: 0, rumo: "south" },
	};
}
