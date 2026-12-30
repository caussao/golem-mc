import type { Pos } from "@golem/corpo";
import { bausDoProjeto, estadoDaMetade, type LugarDeBau } from "./armazem.ts";
import { chaoFirme, formaDe, tora } from "./blocos.ts";
import type { BlocoDoProjeto, Projeto, Rumo } from "./contrato.ts";
import { oposto, PASSO, RUMOS } from "./estados.ts";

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
 * Um baú duplo guarda as coisas da equipe até haver armazém, e ao lado e em cima dele cabem outros. As camas não são do projeto: cada um traz e arma a sua.
 */
export function projetoDoDormitorio(madeira: string): Projeto {
	const X = DENTRO.x + 2, Z = DENTRO.z + 2, teto = DENTRO.y + 1;
	const blocos: BlocoDoProjeto[] = [];
	const vazios: Pos[] = [];
	const nome = (x: number, y: number, z: number) => `${x},${y},${z}`;
	// Neste canto o baú duplo e a tocha do fundo deixam as cinco camas caberem, virado para qualquer lado.
	const [a, b] = [{ x: 1, y: 1, z: 2 }, { x: 1, y: 1, z: 3 }];
	const moveis: BlocoDoProjeto[] = [
		{ ...a, estado: estadoDaMetade(a, b, "east") }, { ...b, estado: estadoDaMetade(b, a, "east") }, { x: DENTRO.x - 1, y: 2, z: DENTRO.z + 1, estado: "wall_torch[facing=north]" },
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
	return comDuplo(p) ? arrumacao(p).camas : camasUmaAUma(p);
}
function camasUmaAUma(p: Projeto): Pos[] {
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
 * caminho da porta até elas. `quantos` dormem ali: as camas que passam disso não contam. No dormitório de antes, que não tem
 * baú duplo, os lugares são os de sempre, um a um: já há baús neles.
 */
export function vagasDeBau(p: Projeto, quantos = Infinity): LugarDeBau[] {
	if (comDuplo(p)) return vagasAosPares(p, quantos);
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

// --- o dormitório de baús duplos ---------------------------------------------------

/** Os projetos de antes não dizem `type`: as camas e os baús deles não mudam de lugar. */
const comDuplo = (p: Projeto) => ehDormitorio(p) && p.blocos.some((b) => /^chest\[.*type=(?:left|right)/.test(b.estado));

/** O chão de dentro, célula a célula: por onde se anda, onde cabe cama e o que encosta em parede. */
function planta(p: Projeto) {
	const nome = (x: number, z: number) => `${x},${z}`;
	const em = (y: number) => new Set(p.vazios.filter((v) => v.y === y).map((v) => nome(v.x, v.z)));
	const [pes, cabeca] = [em(1), em(2)];
	const cobertas = new Set(p.blocos.filter((b) => b.y > 2).map((b) => nome(b.x, b.z)));
	const firmes = new Set(p.blocos.filter((b) => b.y === 0 && chaoFirme(formaDe(b.estado))).map((b) => nome(b.x, b.z)));
	// Tocha na parede não segura ninguém: embaixo dela se passa, só não se dorme.
	const tochas = new Set(p.blocos.filter((b) => b.y === 2 && /torch/.test(b.estado)).map((b) => nome(b.x, b.z)));
	const dentro = new Set([...pes].filter((k) => cobertas.has(k) && firmes.has(k) && (cabeca.has(k) || tochas.has(k))));
	const ler = (k: string) => k.split(",").map(Number) as [number, number];
	const lados = (k: string) => { const [x, z] = ler(k); return LADOS.map(([dx, dz]) => nome(x + dx, z + dz)); };
	const portas = p.blocos.filter((b) => b.y === 1 && formaDe(b.estado) === "porta").map((b) => nome(b.x, b.z));
	const baus = new Set(p.blocos.filter((b) => b.y === 1 && /^(chest|barrel)\b/.test(b.estado)).map((b) => nome(b.x, b.z)));
	/** Até onde se anda, da porta para dentro. */
	const andar = (tapadas: ReadonlySet<string>) => {
		const visto = new Set(portas);
		for (const k of visto) for (const v of lados(k)) if (dentro.has(v) && !tapadas.has(v)) visto.add(v);
		return visto;
	};
	return { nome, ler, lados, dentro, tochas, cabeca, portas, baus, andar, frente: new Set(portas.flatMap(lados)) };
}
type Planta = ReturnType<typeof planta>;

interface Vaga { pe: Pos; meu: string[]; vao: string; cabeceira: string }
/** Da porta se chega ao vão e à cabeceira de cada cama, e a cada baú. Quem acorda na cabeceira, ou chega ali por `/tp`, precisa de por onde sair. */
const passa = (q: Planta, camas: readonly Vaga[], baus: Iterable<string>, tapadas: ReadonlySet<string>) => {
	const visto = q.andar(tapadas), encosta = (k: string) => q.lados(k).some((v) => visto.has(v));
	return camas.every((c) => visto.has(c.vao) && encosta(c.cabeceira)) && [...baus].every(encosta);
};

const CAMAS_DO_DORMITORIO = 5;
const EQUIPE_COMUM = 4;
const arrumadas = new WeakMap<Projeto, { camas: Pos[]; vagas: Map<number, LugarDeBau[]> }>();
/** Entre todas as maneiras de pôr cinco camas, a que deixa mais lugar para baús. A mesma planta dá sempre a mesma arrumação. */
function arrumacao(p: Projeto): { camas: Pos[]; vagas: Map<number, LugarDeBau[]> } {
	const feita = arrumadas.get(p);
	if (feita) return feita;
	const q = planta(p);
	const vagas: Vaga[] = [...q.dentro].map(q.ler).sort((a, b) => a[1] - b[1] || a[0] - b[0]).flatMap(([x, z]) => {
		const v: Vaga = { pe: { x, y: 1, z }, meu: [q.nome(x, z), q.nome(x, z - 1)], vao: q.nome(x + 1, z), cabeceira: q.nome(x, z - 1) };
		return v.meu.every((k) => q.dentro.has(k) && q.cabeca.has(k) && !q.frente.has(k)) && q.dentro.has(v.vao) ? [v] : [];
	});
	let melhor: Vaga[] = [], nota = -1;
	const tentar = (i: number, camas: Vaga[], tapadas: Set<string>) => {
		if (camas.length + vagas.length - i < melhor.length) return;
		if (camas.length === CAMAS_DO_DORMITORIO || i === vagas.length) {
			if (!passa(q, camas, q.baus, new Set([...q.baus, ...tapadas]))) return;
			// A última só se arma com a equipe grande: vale qual delas, vazia, deixa mais lugar.
			for (let u = 0; u < Math.max(1, camas.length); u++) {
				const todas = [...camas.filter((_, k) => k !== u), ...camas.slice(u, u + 1)];
				const n = camas.length * 1000 + 3 * lugarQueDa(aosPares(p, q, todas.slice(0, EQUIPE_COMUM))) + lugarQueDa(aosPares(p, q, todas));
				if (n > nota) [melhor, nota] = [todas, n];
			}
			return;
		}
		const v = vagas[i]!;
		if (![...v.meu, v.vao].some((k) => tapadas.has(k)) && !camas.some((c) => v.meu.includes(c.vao))) tentar(i + 1, [...camas, v], new Set([...tapadas, ...v.meu]));
		tentar(i + 1, camas, tapadas);
	};
	tentar(0, [], new Set());
	const r = { camas: melhor.map((v) => v.pe), vagas: new Map<number, LugarDeBau[]>() };
	arrumadas.set(p, r);
	return r;
}
/** Um duplo vale um pouco mais que dois simples. */
const lugarQueDa = (baus: readonly LugarDeBau[]) => baus.reduce((s, b) => s + (b.outra ? 5 : 2), 0);

function vagasAosPares(p: Projeto, quantos: number): LugarDeBau[] {
	const { camas, vagas } = arrumacao(p), n = Math.min(quantos, camas.length);
	const antes = vagas.get(n);
	if (antes) return antes;
	const q = planta(p);
	const r = aosPares(p, q, camas.slice(0, n).map((c) => ({ pe: c, meu: [q.nome(c.x, c.z), q.nome(c.x, c.z - 1)], vao: q.nome(c.x + 1, c.z), cabeceira: q.nome(c.x, c.z - 1) })), true);
	vagas.set(n, r);
	return r;
}

/**
 * Os baús que ainda cabem com estas camas: primeiro os duplos, depois os simples onde só cabe um, e por fim os de cima.
 * `semCanto`: nenhum fecha um vão entre ele, a cama e a parede. A escolha das camas não conta com isso: mudá-la moveria as de vilas já de pé.
 */
function aosPares(p: Projeto, q: Planta, camas: readonly Vaga[], semCanto = false): LugarDeBau[] {
	const daCama = camas.flatMap((c) => c.meu);
	// O vão de descer e a frente da porta ficam livres. Ao lado da cabeceira cabe um, se do outro lado ainda der para sair.
	const livres = new Set([...camas.map((c) => c.vao), ...q.frente, ...daCama]);
	const postos = new Set(q.baus);
	/** Encosta numa parede atrás e tem a frente livre: o rumo para onde abre. */
	const frenteDe = (ks: readonly string[]) => RUMOS.find((r) => ks.every((k) => {
		const [x, z] = q.ler(k), atras = PASSO[oposto(r)], diante = q.nome(x + PASSO[r].x, z + PASSO[r].z);
		return !q.dentro.has(q.nome(x + atras.x, z + atras.z)) && !q.baus.has(q.nome(x + atras.x, z + atras.z)) && q.dentro.has(diante) && !postos.has(diante) && !daCama.includes(diante);
	}));
	const fechaCanto = (ks: readonly string[]) => {
		const tapadas = [...postos, ...daCama], depois = q.andar(new Set([...tapadas, ...ks]));
		return [...q.andar(new Set(tapadas))].some((k) => !ks.includes(k) && !depois.has(k));
	};
	const cabe = (ks: readonly string[]) => ks.every((k) => q.dentro.has(k) && !livres.has(k) && !postos.has(k) && !q.lados(k).some((v) => postos.has(v)))
		&& passa(q, camas, [...postos, ...ks], new Set([...postos, ...ks, ...daCama])) && !(semCanto && fechaCanto(ks));
	const r: LugarDeBau[] = [];
	const por = (ks: readonly string[], frente: Rumo) => {
		for (const k of ks) postos.add(k);
		const [a, b] = ks.map((k): Pos => { const [x, z] = q.ler(k); return { x, y: 1, z }; });
		r.push({ ...a!, ...(b ? { outra: b } : {}), frente });
	};
	const chao = [...q.dentro].map(q.ler).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
	for (const dois of [true, false]) for (const [x, z] of chao) for (const [dx, dz] of dois ? [[0, 1], [1, 0]] as const : [[0, 0]] as const) {
		const ks = dois ? [q.nome(x, z), q.nome(x + dx, z + dz)] : [q.nome(x, z)];
		if (!cabe(ks)) continue;
		// Dois só se juntam virados para o mesmo lado, e esse lado não pode ser o do vizinho.
		const frente = frenteDe(ks);
		if (frente && (!dois || (PASSO[frente].x !== 0) === (dz === 1))) por(ks, frente);
	}
	const cheio = new Set(p.blocos.filter((b) => b.y === 3 && formaDe(b.estado) === "cheio").map((b) => q.nome(b.x, b.z)));
	const emCima = [...bausDoChao(p), ...r].filter((b) => [b, ...(b.outra ? [b.outra] : [])].every((c) => q.cabeca.has(q.nome(c.x, c.z)) && !cheio.has(q.nome(c.x, c.z))))
		.map((b): LugarDeBau => ({ ...b, y: 2, ...(b.outra ? { outra: { ...b.outra, y: 2 } } : {}) }));
	return [...emCima.filter((b) => b.outra), ...r, ...emCima.filter((b) => !b.outra)];
}
const bausDoChao = (p: Projeto) => bausDoProjeto(p).filter((b) => b.y === 1);
