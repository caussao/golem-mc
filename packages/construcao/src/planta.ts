import type { Pos } from "@golem/corpo";
import { CAI, chaoFirme, existe, familia, formaDe } from "./blocos.ts";
import type { BlocoDoProjeto, Estado, Projeto, Rumo } from "./contrato.ts";
import type { Elemento, Planta } from "./elementos.ts";
import { escreverEstado, girar, idDe, lerEstado, oposto, PASSO, RUMOS, virar } from "./estados.ts";

export { acabar, completar, type PedidoCompleto, plantaDoEstilo } from "./estilos.ts";
export { type Elemento, ESQUEMA_PLANTA, type Planta } from "./elementos.ts";
export { GUIA_DA_PLANTA } from "./guia.ts";

type Tipo = Elemento["tipo"];
type De<T extends Tipo> = Extract<Elemento, { tipo: T }>;
interface Celula extends Pos { estado: Estado; de: Tipo; guarda?: boolean }

const MAIOR_LADO = 256;
const chaveDe = (x: number, y: number, z: number): string => `${x},${y},${z}`;
const lugar = (p: Pos) => `(${p.x}, ${p.y}, ${p.z})`;
const temEixo = (id: string) => /_(log|stem|wood|hyphae|pillar)$|^(bamboo_block|stripped_bamboo_block|basalt|polished_basalt|bone_block|hay_block)$/.test(id) && id !== "mushroom_stem";
/** As que o jogo decide sozinho. */
const DO_JOGO = new Set(["shape", "open", "waterlogged", "powered", "lit", "snowy", "persistent", "distance", "in_wall", "north", "east", "south", "west", "up", "hinge", "occupied"]);
const COM_FRENTE = /(^|_)chest$|(^|_)campfire$|_shelf$|^(furnace|smoker|blast_furnace|barrel|stonecutter|loom|lectern|anvil|grindstone|bell|chiseled_bookshelf|ladder|jack_o_lantern|carved_pumpkin)$/;

/**
 * Elementos → blocos. Lança erro legível, uma linha por problema, quando a planta não faz sentido.
 * `base`: uma obra já desenhada, nas coordenadas dela; os elementos são postos por cima. `livre`: fonte, ponte ou estátua, que não precisam de porta.
 */
export function gerar(planta: Planta, { base, livre = false }: { base?: Projeto; livre?: boolean } = {}): Projeto {
	const erros: string[] = [];
	const errar = (e: string) => { if (!erros.includes(e)) erros.push(e); };
	const parar = () => { if (erros.length > 0) throw new Error(erros.slice(0, 20).join("\n")); };
	const paleta = new Map(Array.isArray(planta.paleta) ? planta.paleta.map((p) => [p.nome, p.bloco] as const) : Object.entries(planta.paleta));
	const celulas = new Map<string, Celula>();
	const ver = (x: number, y: number, z: number) => celulas.get(chaveDe(x, y, z));
	const daBase = new Set<Celula>();
	for (const b of base?.blocos ?? []) {
		const c: Celula = { ...b, de: "bloco" };
		celulas.set(chaveDe(b.x, b.y, b.z), c);
		daBase.add(c);
	}

	/** Nome da paleta ou id do jogo → estado só com as propriedades que importam. */
	const resolver = (ref: string): { id: string; props: Record<string, string> } | undefined => {
		let lido;
		try {
			lido = lerEstado(paleta.get(ref) ?? ref);
		} catch {
			errar(`"${ref}" não está na paleta nem é um bloco do jogo`);
			return undefined;
		}
		if (!existe(lido.id)) {
			errar(paleta.has(ref) ? `o bloco "${lido.id}", da paleta "${ref}", não existe ou não serve para construir` : `"${ref}" não está na paleta nem é um bloco do jogo`);
			return undefined;
		}
		const props = Object.fromEntries(Object.entries(lido.props).filter(([n]) => !DO_JOGO.has(n)));
		if (lido.id.endsWith("_slab")) props.type ??= "bottom";
		if (/_(stairs|trapdoor)$/.test(lido.id)) props.half ??= "bottom";
		return { id: lido.id, props };
	};
	/** O mesmo, já escrito e com a tora deitada ou em pé. */
	const estadoDe = (ref: string, eixo: "x" | "y" | "z" = "y"): Estado | undefined => {
		const r = resolver(ref);
		if (!r) return undefined;
		if (/_(door|bed)$/.test(r.id)) return void errar(`"${ref}" é porta ou cama: use o elemento porta ou movel`);
		if (/_stairs$|_trapdoor$|_fence_gate$|(^|_)wall_torch$|_wall_(sign|banner|hanging_sign)$|^ladder$/.test(r.id) && !r.props.facing) return void errar(`"${ref}" precisa de rumo: escreva ${r.id}[facing=north]`);
		if (temEixo(r.id)) r.props.axis ??= eixo;
		return escreverEstado(r.id, r.props);
	};
	const por = (x: number, y: number, z: number, estado: Estado | undefined, de: Tipo, guarda?: boolean) => {
		if (estado !== undefined) celulas.set(chaveDe(x, y, z), { x, y, z, estado, de, ...(guarda ? { guarda } : {}) });
	};

	const corpos: De<"paredes">[] = [];
	const dentro = (x: number, y: number, z: number, comAltura = true) => corpos.some((c) =>
		x > c.x && x < c.x + c.largura - 1 && z > c.z && z < c.z + c.profundidade - 1 && (!comAltura || y >= c.y - 1 && y < c.y + c.altura));
	/** Vale também para as paredes que ainda vêm na lista. */
	const dentroDeAlgum = (x: number, y: number, z: number) => planta.elementos.some((c) => c.tipo === "paredes"
		&& x > c.x && x < c.x + c.largura - 1 && z > c.z && z < c.z + c.profundidade - 1 && y >= c.y && y < c.y + c.altura);
	/** O lado de fora de uma parede que corre em `eixo` e passa por aqui, se um dos lados for interno. */
	const foraDe = (x: number, y: number, z: number, eixo: "x" | "z"): Rumo | undefined => {
		const [a, b]: [Rumo, Rumo] = eixo === "x" ? ["north", "south"] : ["west", "east"];
		for (const comAltura of [true, false]) {
			const [da, db] = [a, b].map((r) => dentro(x + PASSO[r].x, y, z + PASSO[r].z, comAltura));
			if (da !== db) return da ? b : a;
		}
		// Casa redonda ou em outro formato, feita de blocos: de um lado dá para sair andando, do outro não.
		const [sa, sb] = [a, b].map((r) => sai(x + PASSO[r].x, y, z + PASSO[r].z, { x, z }));
		return sa === sb ? undefined : sa ? a : b;
	};
	/** Desta célula se chega à volta da obra, na mesma camada, sem atravessar parede. `tampa` conta como parede; cerca, não. */
	const sai = (x: number, y: number, z: number, tampa: { x: number; z: number }): boolean => {
		const daCamada = [...celulas.values()].filter((c) => c.y === y);
		const fechada = new Set(daCamada.filter((c) => formaDe(c.estado) !== "cerca").map((c) => `${c.x} ${c.z}`)).add(`${tampa.x} ${tampa.z}`);
		const xs = daCamada.map((c) => c.x), zs = daCamada.map((c) => c.z);
		const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
		if (fechada.has(`${x} ${z}`)) return false;
		const vistas = new Set([`${x} ${z}`]);
		const falta: [number, number][] = [[x, z]];
		for (let c = falta.pop(); c; c = falta.pop()) {
			if (c[0] < x0 || c[0] > x1 || c[1] < z0 || c[1] > z1) return true;
			for (const r of RUMOS) {
				const n: [number, number] = [c[0] + PASSO[r].x, c[1] + PASSO[r].z], chave = `${n[0]} ${n[1]}`;
				if (!fechada.has(chave) && !vistas.has(chave)) { vistas.add(chave); falta.push(n); }
			}
		}
		return false;
	};
	const portas: (Pos & { rumo: Rumo; externa: boolean })[] = [];
	const luzes: De<"luz">[] = [];

	const fazer: { [T in Tipo]: (e: De<T>) => void } = {
		piso(e) {
			for (let i = 0; i < e.largura; i++) for (let k = 0; k < e.profundidade; k++) {
				const [pontaX, pontaZ] = [i === 0 || i === e.largura - 1, k === 0 || k === e.profundidade - 1];
				por(e.x + i, e.y, e.z + k, e.borda && (pontaX || pontaZ) ? estadoDe(e.borda, pontaZ ? "x" : "z") : estadoDe(e.bloco, "x"), "piso");
			}
		},
		paredes(e) {
			if (e.largura < 3 || e.profundidade < 3) return errar(`as paredes em ${lugar(e)} são estreitas demais: o mínimo é 3 por 3`);
			corpos.push(e);
			const colunas = (lado: number) => {
				const vaos = e.pilares && e.pilares > 1 ? Math.max(1, Math.round((lado - 1) / e.pilares)) : 1;
				return new Set(Array.from({ length: vaos + 1 }, (_, i) => Math.round(i * (lado - 1) / vaos)));
			};
			const [emX, emZ] = [colunas(e.largura), colunas(e.profundidade)];
			const canto = e.cantos ? estadoDe(e.cantos) : undefined;
			for (let j = 0; j < e.altura; j++) for (let i = 0; i < e.largura; i++) for (let k = 0; k < e.profundidade; k++) {
				const [pontaX, pontaZ] = [i === 0 || i === e.largura - 1, k === 0 || k === e.profundidade - 1];
				if (!pontaX && !pontaZ) continue;
				const coluna = pontaX && pontaZ || (pontaZ ? emX.has(i) : emZ.has(k));
				const eixo = pontaZ ? "x" : "z";
				const fiada = j === 0 && e.base ? e.base : j === e.altura - 1 && e.topo ? e.topo : undefined;
				por(e.x + i, e.y + j, e.z + k, fiada && !(coluna && canto && fiada === e.topo) ? estadoDe(fiada, eixo) : coluna && canto ? canto : estadoDe(e.bloco, eixo), "paredes");
			}
		},
		divisoria(e) {
			for (let j = 0; j < e.altura; j++) for (let i = 0; i < e.comprimento; i++) por(e.x + (e.eixo === "x" ? i : 0), e.y + j, e.z + (e.eixo === "z" ? i : 0), estadoDe(e.bloco, e.eixo), "divisoria");
		},
		telhado(e) {
			if (e.beiral < 0) return errar(`o telhado em ${lugar(e)} tem beiral negativo`);
			const cobrir = (x: number, y: number, z: number, estado: Estado | undefined, seVazio = false) => {
				const la = ver(x, y, z);
				// Chaminé e parede atravessam o telhado, e o beiral de uma ala não entra no cômodo vizinho.
				if (la && (seVazio || la.de === "chamine" || la.de === "paredes")) return;
				const beiral = x < e.x || z < e.z || x >= e.x + e.largura || z >= e.z + e.profundidade;
				if (!beiral || !dentroDeAlgum(x, y, z)) por(x, y, z, estado, "telhado");
			};
			if (e.forma === "plano") {
				const b = e.beiral;
				const [laje, borda] = [estadoDe(e.bloco, "x"), e.borda ? estadoDe(e.borda) : undefined];
				for (let x = e.x - b; x < e.x + e.largura + b; x++) for (let z = e.z - b; z < e.z + e.profundidade + b; z++) {
					cobrir(x, e.y, z, laje);
					if (borda && (x === e.x - b || x === e.x + e.largura + b - 1 || z === e.z - b || z === e.z + e.profundidade + b - 1)) cobrir(x, e.y + 1, z, borda);
				}
				return;
			}
			if (e.beiral > 2) return errar(`o telhado em ${lugar(e)} tem beiral ${e.beiral}: em telhado inclinado o máximo é 2`);
			const material = (ref: string) => {
				const r = resolver(ref);
				const f = r && familia(r.id);
				if (r && (!f?.escada || !f.laje)) return void errar(`"${ref}" não serve para telhado inclinado: não existe escada de ${r.id}`);
				return f as { cheio: string; escada: string; laje: string } | undefined;
			};
			const m = material(e.bloco);
			if (!m) return;
			const degrau = (f: { escada: string }, facing: Rumo, half = "bottom") => escreverEstado(f.escada, { facing, half });
			const laje = (f: { laje: string }) => escreverEstado(f.laje, { type: "bottom" });
			if (e.forma === "quatro-aguas") {
				for (let r = -e.beiral; ; r++) {
					const [x0, x1, z0, z1] = [e.x + r, e.x + e.largura - 1 - r, e.z + r, e.z + e.profundidade - 1 - r];
					if (x1 < x0 || z1 < z0) return;
					const y = e.y + Math.max(r, -1);
					// Um apoio sob cada canto: sem ele, o anel de cima não encosta em nada.
					if (r > 0) for (const x of new Set([x0, x1])) for (const z of new Set([z0, z1])) cobrir(x, y - 1, z, m.cheio);
					for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
						if (x !== x0 && x !== x1 && z !== z0 && z !== z1) continue;
						const cume = x0 === x1 || z0 === z1;
						cobrir(x, y, z, r === -2 || cume ? laje(m) : degrau(m, z === z0 ? "south" : z === z1 ? "north" : x === x0 ? "east" : "west"));
					}
				}
			}
			const eixo = e.eixo ?? (e.largura > e.profundidade ? "x" : "z");
			const [vao, comprimento] = eixo === "z" ? [e.largura, e.profundidade] : [e.profundidade, e.largura];
			const em = (i: number, k: number): [number, number] => eixo === "z" ? [e.x + i, e.z + k] : [e.x + k, e.z + i];
			const [sobe, desce]: [Rumo, Rumo] = eixo === "z" ? ["east", "west"] : ["south", "north"];
			const arremate = e.borda ? material(e.borda) : undefined;
			const [k0, k1] = [-(e.avanco ?? e.beiral), comprimento - 1 + e.beiral];
			for (let k = k0; k <= k1; k++) {
				const f: { cheio: string; escada: string; laje: string } = arremate && (k === k0 && k0 < 0 || k === k1 && e.beiral > 0) ? arremate : m;
				const colocar = (i: number, y: number, estado: Estado, seVazio = false) => {
					const [x, z] = em(i, k);
					cobrir(x, y, z, estado, seVazio);
				};
				for (let i = -e.beiral; i <= vao - 1 - i; i++) {
					const [j, y] = [vao - 1 - i, e.y + Math.max(i, -1)];
					if (i === -2 || i === j) {
						colocar(i, y, laje(f));
						if (i !== j) colocar(j, y, laje(f));
						continue;
					}
					colocar(i, y, degrau(f, sobe));
					colocar(j, y, degrau(f, desce));
					if (f === m) continue;
					// Por baixo da ponta, degraus virados dão espessura ao telhado.
					if (i + 1 < j - 1) {
						colocar(i + 1, y, degrau(f, desce, "top"), true);
						colocar(j - 1, y, degrau(f, sobe, "top"), true);
					} else if (i + 1 === j - 1) colocar(i + 1, y, f.cheio, true);
				}
			}
			const empena = estadoDe(e.empena ?? m.cheio, eixo === "z" ? "x" : "z");
			for (const k of [0, comprimento - 1]) for (let i = 0; i < vao; i++) for (let y = e.y; y < e.y + Math.min(i, vao - 1 - i); y++) {
				const [x, z] = em(i, k);
				cobrir(x, y, z, empena, true);
			}
		},
		porta(e) {
			const r = resolver(e.bloco);
			if (!r) return;
			if (!r.id.endsWith("_door")) return errar(`a porta em ${lugar(e)} é de "${e.bloco}", que não é uma porta`);
			const lados = (["x", "z"] as const).filter((eixo) => [-1, 1].every((d) => eixo === "x" ? ver(e.x + d, e.y, e.z) : ver(e.x, e.y, e.z + d)));
			const eixo = lados.length === 2 ? lados.find((l) => foraDe(e.x, e.y, e.z, l)) ?? lados[0] : lados[0];
			if (!eixo) return errar(`a porta em ${lugar(e)} precisa estar no meio de uma parede, com bloco dos dois lados`);
			const fora = foraDe(e.x, e.y, e.z, eixo);
			const rumo = fora ? oposto(fora) : eixo === "x" ? "south" : "east";
			for (const half of ["lower", "upper"]) por(e.x, e.y + (half === "upper" ? 1 : 0), e.z, escreverEstado(r.id, { facing: rumo, half }), "porta");
			portas.push({ x: e.x, y: e.y, z: e.z, rumo, externa: fora !== undefined });
		},
		janela(e) {
			const cabe = (eixo: "x" | "z") => {
				const vao = Array.from({ length: e.largura }, (_, i): [number, number] => eixo === "x" ? [e.x + i, e.z] : [e.x, e.z + i]);
				return vao.every(([x, z]) => Array.from({ length: e.altura }, (_, j) => ver(x, e.y + j, z)).every(Boolean)) ? vao : undefined;
			};
			const eixos = (["x", "z"] as const).filter(cabe);
			const eixo = eixos.find((i) => foraDe(e.x, e.y, e.z, i)) ?? eixos[0];
			const vao = eixo && cabe(eixo);
			if (!vao) return errar(`a janela em ${lugar(e)}, de ${e.largura} por ${e.altura}, não cabe em nenhuma parede`);
			const vidro = estadoDe(e.bloco);
			const fora = foraDe(e.x, e.y, e.z, eixo);
			const p = e.peitoril ? resolver(e.peitoril) : undefined;
			const escada = p && familia(p.id).escada;
			if (p && !escada) errar(`o peitoril "${e.peitoril}" precisa ser de um material que tenha escada`);
			for (const [x, z] of vao) {
				for (let j = 0; j < e.altura; j++) por(x, e.y + j, z, vidro, "janela");
				if (!fora || !escada || e.y < 2) continue;
				const [px, pz] = [x + PASSO[fora].x, z + PASSO[fora].z];
				if (!ver(px, e.y - 1, pz)) por(px, e.y - 1, pz, escreverEstado(escada, { facing: oposto(fora), half: "top" }), "janela");
			}
		},
		escada(e) {
			const r = resolver(e.bloco);
			if (!r) return;
			const passo = PASSO[e.rumo];
			const abrir = (x: number, y: number, z: number) => { if (ver(x, y, z)?.de === "piso") celulas.delete(chaveDe(x, y, z)); };
			if (r.id === "ladder") {
				for (let i = 0; i < e.altura; i++) por(e.x, e.y + i, e.z, escreverEstado("ladder", { facing: oposto(e.rumo) }), "escada");
				return;
			}
			const f = familia(r.id);
			if (!f.escada) return errar(`a escada em ${lugar(e)} é de "${e.bloco}", que não tem escada nem é ladder`);
			for (let i = 0; i < e.altura; i++) {
				const [x, y, z] = [e.x + passo.x * i, e.y + i, e.z + passo.z * i];
				for (let j = 1; j <= 3; j++) abrir(x, y + j, z);
				const apoiado = i === 0 || RUMOS.some((l) => { const v = ver(x + PASSO[l].x, y, z + PASSO[l].z); return v && v.de !== "movel"; }) || ver(x, y - 1, z);
				if (!apoiado) por(x, y - 1, z, escreverEstado(f.escada, { facing: oposto(e.rumo), half: "top" }), "escada");
				por(x, y, z, escreverEstado(f.escada, { facing: e.rumo, half: "bottom" }), "escada");
			}
		},
		pilar(e) {
			for (let j = 0; j < e.altura; j++) por(e.x, e.y + j, e.z, estadoDe(e.bloco), "pilar");
		},
		chamine(e) {
			const r = resolver(e.bloco);
			const muro = r && familia(r.id).muro;
			for (let j = 0; j < e.altura; j++) por(e.x, e.y + j, e.z, muro && j === e.altura - 1 ? muro : estadoDe(e.bloco), "chamine");
		},
		varanda(e) {
			const [x1, z1] = [e.x + e.largura - 1, e.z + e.profundidade - 1];
			const [pilar, guarda, coberta] = [e.pilares, e.guarda, e.cobertura].map((b) => b ? estadoDe(b, e.largura >= e.profundidade ? "x" : "z") : undefined);
			const emPe = e.pilares ? estadoDe(e.pilares) : undefined;
			const seVazio = (x: number, y: number, z: number, estado: Estado | undefined, ehGuarda?: boolean) => { if (!ver(x, y, z)) por(x, y, z, estado, "varanda", ehGuarda); };
			for (let x = e.x; x <= x1; x++) for (let z = e.z; z <= z1; z++) {
				seVazio(x, e.y, z, estadoDe(e.piso, "x"));
				seVazio(x, e.y + e.altura + 1, z, coberta);
				// O lado que encosta na casa fica aberto, sem pilar nem grade.
				const abertos = RUMOS.filter((r) => {
					const [vx, vz] = [x + PASSO[r].x, z + PASSO[r].z];
					return (vx < e.x || vx > x1 || vz < e.z || vz > z1) && !ver(vx, e.y + 1, vz);
				});
				if (pilar && abertos.length >= 2) for (let j = 1; j <= e.altura; j++) seVazio(x, e.y + j, z, emPe);
				else if (guarda && abertos.length > 0) seVazio(x, e.y + 1, z, guarda, true);
			}
		},
		movel(e) {
			const r = resolver(e.bloco);
			if (!r) return;
			const cama = r.id.endsWith("_bed");
			const cabeceira = { x: e.x + PASSO[e.rumo].x, y: e.y, z: e.z + PASSO[e.rumo].z };
			for (const c of cama ? [e, cabeceira] : [e]) {
				const la = ver(c.x, c.y, c.z);
				if (la) return errar(`o móvel "${e.bloco}" em ${lugar(e)} não cabe: ${lugar(c)} já tem ${idDe(la.estado)}`);
			}
			if (cama) {
				por(e.x, e.y, e.z, escreverEstado(r.id, { facing: e.rumo, part: "foot" }), "movel");
				por(cabeceira.x, cabeceira.y, cabeceira.z, escreverEstado(r.id, { facing: e.rumo, part: "head" }), "movel");
			} else por(e.x, e.y, e.z, escreverEstado(r.id, COM_FRENTE.test(r.id) ? { ...r.props, facing: r.props.facing ?? e.rumo } : r.props), "movel");
		},
		luz(e) { luzes.push(e); },
		bloco(e) {
			const [l, a, p] = [e.largura ?? 1, e.altura ?? 1, e.profundidade ?? 1];
			const estado = estadoDe(e.bloco, a >= l && a >= p ? "y" : l >= p ? "x" : "z");
			for (let i = 0; i < l; i++) for (let j = 0; j < a; j++) for (let k = 0; k < p; k++) por(e.x + i, e.y + j, e.z + k, estado, "bloco");
		},
		vazio(e) {
			for (let i = 0; i < e.largura; i++) for (let j = 0; j < e.altura; j++) for (let k = 0; k < e.profundidade; k++) celulas.delete(chaveDe(e.x + i, e.y + j, e.z + k));
		},
		trocar(e) {
			const de = resolver(e.de)?.id, para = resolver(e.para);
			if (!de || !para) return;
			let quantos = 0;
			for (const c of celulas.values()) {
				if (idDe(c.estado) !== de || c.x < e.x || c.y < e.y || c.z < e.z || c.x >= e.x + e.largura || c.y >= e.y + e.altura || c.z >= e.z + e.profundidade) continue;
				// Escada por escada, laje por laje: a peça continua virada para o mesmo lado.
				const { props } = lerEstado(c.estado);
				const mesma = formaDe(c.estado) === formaDe(para.id), novo = mesma ? escreverEstado(para.id, { ...para.props, ...props }) : estadoDe(e.para);
				if (novo === undefined) return;
				c.estado = novo;
				quantos++;
			}
			if (quantos === 0) errar(`não há ${de} para trocar na caixa em ${lugar(e)}`);
		},
	};

	for (const [n, e] of planta.elementos.entries()) {
		const f = fazer[e.tipo] as ((e: Elemento) => void) | undefined;
		if (!f) {
			errar(`o elemento ${n + 1} é de um tipo que não existe: "${(e as { tipo: string }).tipo}"`);
			continue;
		}
		const ruim = Object.entries(e).find(([campo, v]) => typeof v === "number"
			&& (!Number.isSafeInteger(v) || Math.abs(v) > MAIOR_LADO || /^(largura|altura|profundidade|comprimento)$/.test(campo) && v < 1 || campo === "y" && v < 0));
		if (ruim || ![e.x, e.y, e.z].every(Number.isSafeInteger)) errar(`o elemento ${n + 1} (${e.tipo}) tem ${ruim ? `${ruim[0]} = ${ruim[1]}` : "posição incompleta"}: use inteiros, com y a partir de 0 e medidas de 1 a ${MAIOR_LADO}`);
		else f(e);
	}
	parar();
	if (celulas.size === 0) throw new Error("a planta não tem nenhum bloco");

	for (const e of luzes) {
		if (ver(e.x, e.y, e.z)) {
			errar(`a luz em ${lugar(e)} está dentro de ${idDe(ver(e.x, e.y, e.z)!.estado)}`);
			continue;
		}
		const embaixo = ver(e.x, e.y - 1, e.z);
		const parede = RUMOS.find((r) => { const v = ver(e.x + PASSO[r].x, e.y, e.z + PASSO[r].z); return v && formaDe(v.estado) === "cheio" && v.de !== "movel"; });
		if (embaixo ? chaoFirme(formaDe(embaixo.estado)) || formaDe(embaixo.estado) === "cerca" : e.y === 1) por(e.x, e.y, e.z, "torch", "luz");
		else if (parede) por(e.x, e.y, e.z, escreverEstado("wall_torch", { facing: oposto(parede) }), "luz");
		else errar(`a luz em ${lugar(e)} não tem parede ao lado nem bloco embaixo`);
	}
	const entrada = base ? { ...base.entrada, x: base.entrada.x + PASSO[base.entrada.rumo].x, z: base.entrada.z + PASSO[base.entrada.rumo].z }
		: portas.find((p) => p.externa && p.y === 1) ?? (livre ? daFrente([...celulas.values()]) : undefined);
	if (!entrada) errar("falta a porta de entrada: uma porta em y=1, numa parede entre o interior e o lado de fora");
	parar();

	// A grade da varanda abre passagem na frente das portas do térreo.
	for (const p of portas) for (let i = 1; p.externa && p.y === 1 && i <= 8; i++) {
		const passo = PASSO[oposto(p.rumo)];
		const c = ver(p.x + passo.x * i, 1, p.z + passo.z * i);
		if (c?.guarda) celulas.delete(chaveDe(c.x, c.y, c.z));
	}
	// Quem começa em y=1 sem piso ganha um bloco enterrado: o terreno ali pode ter um buraco. Peitoril se segura na parede.
	for (const c of [...celulas.values()]) {
		if (c.y !== 1 || daBase.has(c) || c.de === "janela" || ver(c.x, 0, c.z) || formaDe(c.estado) === "nada") continue;
		const id = idDe(c.estado);
		por(c.x, 0, c.z, formaDe(c.estado) === "cheio" && !temEixo(id) && !CAI.test(id) ? c.estado : "cobblestone", "piso");
	}

	const todas = [...celulas.values()];
	const menor = (f: (c: Celula) => number) => todas.reduce((m, c) => Math.min(m, f(c)), Infinity);
	const maior = (f: (c: Celula) => number) => todas.reduce((m, c) => Math.max(m, f(c)), -Infinity);
	const [mx, mz] = [menor((c) => c.x), menor((c) => c.z)];
	const tamanho = { x: maior((c) => c.x) - mx + 1, y: maior((c) => c.y) + 1, z: maior((c) => c.z) - mz + 1 };
	if (Math.max(tamanho.x, tamanho.y, tamanho.z) > MAIOR_LADO) throw new Error(`a obra ficou com ${tamanho.x} por ${tamanho.z} e ${tamanho.y} de altura: o máximo é ${MAIOR_LADO} por lado`);
	const blocos = todas.map((c): BlocoDoProjeto => ({ x: c.x - mx, y: c.y, z: c.z - mz, estado: c.estado })).sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);

	const vazios = new Map<string, Pos>();
	const livrar = (x: number, y: number, z: number) => { if (y > 0 && !ver(x + mx, y, z + mz)) vazios.set(chaveDe(x, y, z), { x, y, z }); };
	for (const c of arInterno(blocos, tamanho)) livrar(c.x, c.y, c.z);
	for (const c of base?.vazios ?? []) livrar(c.x - mx, c.y, c.z - mz);
	// O miolo das paredes conta mesmo que o telhado tenha um furo: é assim que `validar` descobre o furo.
	for (const c of corpos) if (c.altura >= 3) for (let x = c.x + 1; x < c.x + c.largura - 1; x++) for (let z = c.z + 1; z < c.z + c.profundidade - 1; z++) for (let y = c.y; y < c.y + c.altura; y++) livrar(x - mx, y, z - mz);
	const frente = PASSO[oposto(entrada!.rumo)];
	for (const p of portas) for (const lado of [p.rumo, oposto(p.rumo)]) for (const j of [0, 1]) livrar(p.x + PASSO[lado].x - mx, p.y + j, p.z + PASSO[lado].z - mz);
	for (const j of [1, 2]) livrar(entrada!.x + frente.x * 2 - mx, j, entrada!.z + frente.z * 2 - mz);

	const projeto: Projeto = {
		nome: planta.nome, estilo: planta.estilo, tamanho, blocos, vazios: [...vazios.values()],
		entrada: { x: entrada!.x + frente.x - mx, y: 1, z: entrada!.z + frente.z - mz, rumo: entrada!.rumo },
	};
	if (base) return projeto;
	return girar(projeto, [0, 1, 2, 3].find((v) => virar(entrada!.rumo, v) === "south")!);
}

/** Sem porta, a entrada é o meio do lado da frente: é de lá que se olha para ela. */
function daFrente(l: readonly Celula[]): { x: number; z: number; rumo: Rumo } {
	const [a, b] = l.reduce(([p, q], c) => [Math.min(p, c.x), Math.max(q, c.x)], [Infinity, -Infinity]);
	return { x: Math.floor((a + b) / 2), z: l.reduce((m, c) => Math.min(m, c.z), Infinity), rumo: "south" };
}

/** Células de ar que não se alcança de fora sem abrir porta nem quebrar nada. */
export function arInterno(blocos: readonly BlocoDoProjeto[], tamanho: Pos): Pos[] {
	const [X, Y, Z] = [tamanho.x + 2, tamanho.y + 1, tamanho.z + 2];
	// 0: ar; 1: tapado; 2: bloco que deixa passar; 3: já visto de fora.
	const grade = new Uint8Array(X * Y * Z);
	const em = (x: number, y: number, z: number) => (y * Z + z + 1) * X + x + 1;
	for (let x = -1; x <= tamanho.x; x++) for (let z = -1; z <= tamanho.z; z++) grade[em(x, 0, z)] = 1;
	for (const b of blocos) {
		const f = formaDe(b.estado);
		grade[em(b.x, b.y, b.z)] = f === "nada" || f === "mao" ? 2 : 1;
	}
	const fila: Pos[] = [{ x: -1, y: tamanho.y, z: -1 }];
	for (let i = 0; i < fila.length; i++) {
		const c = fila[i]!;
		if (c.x < -1 || c.x > tamanho.x || c.z < -1 || c.z > tamanho.z || c.y < 1 || c.y > tamanho.y) continue;
		const g = em(c.x, c.y, c.z);
		if (grade[g] === 1 || grade[g] === 3) continue;
		grade[g] = 3;
		fila.push({ ...c, y: c.y + 1 }, { ...c, y: c.y - 1 }, ...RUMOS.map((r) => ({ x: c.x + PASSO[r].x, y: c.y, z: c.z + PASSO[r].z })));
	}
	const dentro: Pos[] = [];
	for (let y = 1; y < tamanho.y; y++) for (let z = 0; z < tamanho.z; z++) for (let x = 0; x < tamanho.x; x++) if (grade[em(x, y, z)] === 0) dentro.push({ x, y, z });
	return dentro;
}

