import type { Pos } from "@golem/corpo";
import { ABRE_AO_CLICAR, CAI, chaoFirme, deixaLuz, FORA_DA_SOBREVIVENCIA, type Forma, formaDe, luzDe } from "./blocos.ts";
import type { BlocoDoProjeto, Projeto, Rumo } from "./contrato.ts";
import { lerEstado, oposto, PASSO, RUMOS } from "./estados.ts";

interface Celula extends BlocoDoProjeto { id: string; props: Record<string, string>; forma: Forma }

const texto = (p: Pos) => `(${p.x}, ${p.y}, ${p.z})`;
/** "em (1, 2, 3)" ou "em 5 lugares, como (1, 2, 3)". */
const onde = (l: readonly Pos[]) => l.length === 1 ? `em ${texto(l[0]!)}` : `em ${l.length} lugares, como ${texto(l[0]!)}`;
const ao = (p: Pos, r: Rumo): Pos => ({ x: p.x + PASSO[r].x, y: p.y, z: p.z + PASSO[r].z });
const sobe = (p: Pos, y: number): Pos => ({ x: p.x, y: p.y + y, z: p.z });
/** Número em vez de texto: a validação roda a cada desenho da IA e consulta células aos milhares. */
const chave = (p: Pos) => ((p.y + 8) * 1024 + p.z + 8) * 1024 + p.x + 8;
/** O corpo de alguém passa por aqui; porta se abre com a mão. */
const passa = (f: Forma) => f === "nada" || f === "mao" || f === "porta" || f === "portao";

/** O que impede a obra de ser erguida ou habitada, em frases curtas. Vazia: está boa. */
export function validar(p: Projeto): string[] {
	const problemas: string[] = [];
	const mapa = new Map<number, Celula>();
	const { x: X, y: Y, z: Z } = p.tamanho;
	const repetidos: Pos[] = [];
	const deFora: Pos[] = [];
	for (const b of p.blocos) {
		const { id, props } = lerEstado(b.estado);
		if (mapa.has(chave(b))) repetidos.push(b);
		if (b.x < 0 || b.y < 0 || b.z < 0 || b.x >= X || b.y >= Y || b.z >= Z) deFora.push(b);
		mapa.set(chave(b), { ...b, id, props, forma: formaDe(b.estado) });
	}
	if (mapa.size === 0) return ["a obra não tem nenhum bloco"];
	if (repetidos.length > 0) problemas.push(`dois blocos na mesma célula ${onde(repetidos)}`);
	if (deFora.length > 0) problemas.push(`bloco fora do tamanho da obra ${onde(deFora)}`);

	const ver = (c: Pos) => mapa.get(chave(c));
	/** Fora da obra, e onde ela não põe piso, y=0 para baixo é o terreno. */
	const forma = (c: Pos): Forma => ver(c)?.forma ?? (c.y <= 0 ? "cheio" : "nada");
	const celulas = [...mapa.values()].sort((a, b) => a.y - b.y);

	problemas.push(...pecas(celulas, ver, forma), ...apoio(celulas));

	const vazios = new Map(p.vazios.map((v) => [chave(v), v]));
	/** Ar que tem de ficar livre, mas do lado de fora: diante das portas. */
	const fora = new Set<number>();
	const frente = PASSO[oposto(p.entrada.rumo)];
	for (const i of [0, 1]) for (const j of [0, 1]) fora.add(chave({ x: p.entrada.x + frente.x * i, y: p.entrada.y + j, z: p.entrada.z + frente.z * i }));

	// O ar de fora se espalha por tudo o que não é tapado. Se entrou num cômodo, há um furo.
	const visto = new Set<number>();
	const furos = new Map<number, { onde: Pos; doAlto: boolean }>();
	const fila: Pos[] = [{ x: -1, y: Y, z: -1 }];
	visto.add(chave(fila[0]!));
	const pelaPorta = (c: Pos) => RUMOS.some((r) => [0, -1].some((y) => ver(sobe(ao(c, r), y))?.forma === "porta"));
	for (let i = 0; i < fila.length; i++) {
		const c = fila[i]!;
		for (const [n, doAlto] of [[sobe(c, -1), true], [sobe(c, 1), false], ...RUMOS.map((r) => [ao(c, r), false])] as [Pos, boolean][]) {
			if (n.x < -1 || n.x > X || n.z < -1 || n.z > Z || n.y < 1 || n.y > Y || visto.has(chave(n))) continue;
			const f = forma(n);
			if (f !== "nada" && f !== "mao") continue;
			if (vazios.has(chave(n)) && !fora.has(chave(n)) && !pelaPorta(n)) {
				furos.set(chave(n), { onde: n, doAlto });
				continue;
			}
			visto.add(chave(n));
			fila.push(n);
		}
	}
	const tetos = [...furos.values()].filter((f) => f.doAlto).map((f) => f.onde);
	const lados = [...furos.values()].filter((f) => !f.doAlto).map((f) => f.onde);
	if (tetos.length > 0) problemas.push(`o telhado está aberto ${onde(tetos)}`);
	if (lados.length > 0) problemas.push(`o interior está aberto para fora ${onde(lados)}: feche com parede, vidraça ou porta`);
	const interno = p.vazios.filter((v) => !fora.has(chave(v)) && !visto.has(chave(v)));

	problemas.push(...caminhos(p, forma, interno), ...escuro(p, ver, forma, interno));
	return problemas;
}

/** O que uma mudança estragou: o que já estava assim na obra de antes não conta. */
export function problemasNovos(p: Projeto, antes: Projeto): string[] {
	const tipo = (frase: string) => frase.replace(/ em (?:\d+ lugares, como )?\(.*?\)| \(.*?\)/, "");
	const quantos = (frase: string) => Number(/ em (\d+) lugares/.exec(frase)?.[1] ?? 1);
	// O oco de antes também é cômodo agora: nas desenhadas bloco a bloco ninguém o anotou, e trocar uma cor acusava o corpo do dragão de escuro.
	const cheios = new Set(antes.blocos.map((b) => `${b.x},${b.y},${b.z}`));
	// O que se põe antes do zero empurra a obra toda, e a entrada vai junto.
	const [dx, dy, dz] = [p.entrada.x - antes.entrada.x, p.entrada.y - antes.entrada.y, p.entrada.z - antes.entrada.z];
	const vazios = p.vazios.map((v) => ({ x: v.x - dx, y: v.y - dy, z: v.z - dz })).filter((v) => !cheios.has(`${v.x},${v.y},${v.z}`));
	const havia = new Map(validar({ ...antes, vazios }).map((f) => [tipo(f), quantos(f)]));
	return validar(p).filter((f) => quantos(f) > (havia.get(tipo(f)) ?? 0));
}

/** O que está solto, incompleto ou não existe em sobrevivência. */
function pecas(celulas: readonly Celula[], ver: (c: Pos) => Celula | undefined, forma: (c: Pos) => Forma): string[] {
	const achados = new Map<string, Pos[]>();
	const anotar = (frase: string, c: Pos) => achados.set(frase, [...achados.get(frase) ?? [], c]);
	for (const c of celulas) {
		const embaixo = forma(sobe(c, -1));
		const atras = c.props.facing && (RUMOS as readonly string[]).includes(c.props.facing) ? ao(c, oposto(c.props.facing as Rumo)) : undefined;
		if (FORA_DA_SOBREVIVENCIA.test(c.id)) anotar(`${c.id} não se consegue em sobrevivência`, c);
		if (CAI.test(c.id) && c.y > 0 && (embaixo === "nada" || embaixo === "mao")) anotar(`${c.id} cai por não ter nada embaixo`, c);
		if (c.id === "ladder" && !(atras && forma(atras) === "cheio")) anotar("escada de mão sem parede atrás", c);
		else if (/(^|_)wall_torch$/.test(c.id) && !(atras && forma(atras) === "cheio")) anotar("tocha sem parede atrás", c);
		else if (/(^|_)torch$/.test(c.id) && !/wall_torch$/.test(c.id) && !chaoFirme(embaixo) && embaixo !== "cerca") anotar("tocha sem bloco embaixo", c);
		else if (c.id.endsWith("_door")) {
			const metade = ver(sobe(c, c.props.half === "upper" ? -1 : 1));
			if (metade?.id !== c.id || metade.props.half === c.props.half) anotar("porta sem uma das metades", c);
			else if (c.props.half !== "upper" && !chaoFirme(embaixo)) anotar("porta sem chão firme", c);
		} else if (c.id.endsWith("_bed")) {
			const rumo = c.props.facing as Rumo | undefined;
			const metade = rumo && ver(ao(c, c.props.part === "head" ? oposto(rumo) : rumo));
			if (!metade || metade.id !== c.id || metade.props.part === c.props.part) anotar("cama sem uma das metades", c);
			else if (embaixo === "nada") anotar("cama sem chão", c);
		}
	}
	return [...achados].map(([frase, l]) => `${frase} ${onde(l)}`);
}

/** Um bloco só se põe clicando em outro. De baixo para cima, cada um precisa de vizinho na mesma camada ou embaixo. */
function apoio(celulas: readonly Celula[]): string[] {
	const postos = new Set<number>();
	const soltos: Pos[] = [];
	const camadas = Map.groupBy(celulas, (c) => c.y);
	for (const camada of camadas.values()) {
		const naCamada = new Map(camada.map((c) => [chave(c), c]));
		const fila = camada.filter((c) => c.y <= 0 || postos.has(chave(sobe(c, -1))));
		const feitos = new Set(fila.map(chave));
		for (let i = 0; i < fila.length; i++) {
			const c = fila[i]!;
			if (!serveDeApoio(c)) continue;
			postos.add(chave(c));
			for (const r of RUMOS) {
				const v = naCamada.get(chave(ao(c, r)));
				if (!v || feitos.has(chave(v))) continue;
				feitos.add(chave(v));
				fila.push(v);
			}
		}
		for (const c of camada) {
			if (feitos.has(chave(c))) continue;
			// A outra metade vem junto com a primeira.
			if (c.props.half === "upper" && c.id.endsWith("_door") || c.props.part === "head") continue;
			// Lampião e corrente penduram-se no teto, que vem depois.
			if (/lantern$|chain$/.test(c.id) && celulas.some((t) => t.x === c.x && t.z === c.z && t.y === c.y + 1)) continue;
			soltos.push(c);
		}
	}
	return soltos.length > 0 ? [`bloco sem apoio ${onde(soltos)}: precisa encostar em outro da mesma camada ou de baixo`] : [];
}
const serveDeApoio = (c: Celula) => c.forma !== "nada" && c.forma !== "mao" && !ABRE_AO_CLICAR.test(c.id);

/** Anda pela obra como um jogador: 2 de altura, sobe 1 pulando, desce até 3, abre portas, usa escada de mão. */
function caminhos(p: Projeto, forma: (c: Pos) => Forma, interno: readonly Pos[]): string[] {
	const { x: X, y: Y, z: Z } = p.tamanho;
	/** Altura dos pés de quem para nesta célula, a menor e a maior. */
	const pes = (c: Pos): [number, number] | undefined => {
		const f = forma(c);
		if (!passa(forma(sobe(c, 1)))) return undefined;
		if (f === "baixa" || f === "escada") return passa(forma(sobe(c, 2))) ? [c.y + 0.5, c.y + (f === "escada" ? 1 : 0.5)] : undefined;
		if (!passa(f)) return undefined;
		return f === "mao" || chaoFirme(forma(sobe(c, -1))) || forma(sobe(c, -1)) === "mao" ? [c.y, c.y] : undefined;
	};
	const visto = new Set<number>();
	const fila: Pos[] = [];
	const ir = (c: Pos) => {
		if (visto.has(chave(c)) || c.x < -2 || c.x > X + 1 || c.z < -2 || c.z > Z + 1 || c.y < 1 || c.y > Y + 1 || !pes(c)) return;
		visto.add(chave(c));
		fila.push(c);
	};
	ir({ x: -2, y: 1, z: -2 });
	for (let i = 0; i < fila.length; i++) {
		const c = fila[i]!;
		const [, daqui] = pes(c)!;
		if (forma(c) === "mao") ir(sobe(c, 1));
		if (forma(sobe(c, -1)) === "mao") ir(sobe(c, -1));
		for (const r of RUMOS) for (const y of [1, 0, -1, -2, -3]) {
			const n = sobe(ao(c, r), y);
			const la = pes(n)?.[0];
			if (la === undefined) continue;
			if (la - daqui > 1) continue;
			// Para pular, a cabeça precisa de espaço em cima de onde está; para descer, em cima de onde cai.
			const livre = y > 0 ? passa(forma(sobe(c, 2))) : Array.from({ length: -y }, (_, k) => forma(sobe(n, 2 + k))).every(passa);
			if (livre) ir(n);
			if (y <= 0) break;
		}
	}
	const problemas: string[] = [];
	if (!visto.has(chave(p.entrada))) problemas.push(`não dá para chegar a pé na entrada ${texto(p.entrada)}`);
	// Só conta como cômodo o que tem pelo menos 2 por 2 de chão: o alto de uma divisória não é um.
	const chao = new Map(interno.filter((c) => pes(c) && !visto.has(chave(c)) && chaoFirme(forma(sobe(c, -1)))).map((c) => [chave(c), c]));
	const ilhas: Pos[] = [];
	const contados = new Set<number>();
	for (const c of chao.values()) {
		if (contados.has(chave(c))) continue;
		const ilha = [c];
		contados.add(chave(c));
		for (const a of ilha) for (const r of RUMOS) {
			const v = chao.get(chave(ao(a, r)));
			if (v && !contados.has(chave(v))) { contados.add(chave(v)); ilha.push(v); }
		}
		const quadrado = ilha.find((a) => [[1, 0], [0, 1], [1, 1]].every(([x, z]) => chao.has(chave({ x: a.x + x!, y: a.y, z: a.z + z! }))));
		if (quadrado) ilhas.push(quadrado);
	}
	if (ilhas.length > 0) problemas.push(`não dá para chegar a pé ao cômodo ${onde(ilhas)}: falta porta, passagem ou escada`);
	return problemas;
}

/** Monstro nasce em chão firme com 2 de altura e luz de bloco 0. */
function escuro(p: Projeto, ver: (c: Pos) => Celula | undefined, forma: (c: Pos) => Forma, interno: readonly Pos[]): string[] {
	const luz = new Map<number, number>();
	const niveis: Pos[][] = Array.from({ length: 16 }, () => []);
	for (const b of p.blocos) {
		const l = luzDe(b.estado);
		if (l === 0) continue;
		luz.set(chave(b), l);
		niveis[l]!.push(b);
	}
	for (let l = 15; l > 1; l--) for (const c of niveis[l]!) {
		if (luz.get(chave(c)) !== l) continue;
		for (const n of [sobe(c, 1), sobe(c, -1), ...RUMOS.map((r) => ao(c, r))]) {
			if (n.y < 1 || n.y > p.tamanho.y || n.x < -1 || n.x > p.tamanho.x || n.z < -1 || n.z > p.tamanho.z || (luz.get(chave(n)) ?? 0) >= l - 1) continue;
			const b = ver(n);
			if (b && !deixaLuz(b.estado, b.forma)) continue;
			luz.set(chave(n), l - 1);
			niveis[l - 1]!.push(n);
		}
	}
	const escuros = interno.filter((c) => !luz.has(chave(c)) && chaoFirme(forma(sobe(c, -1))) && passa(forma(sobe(c, 1))) && !/glass$|_leaves$/.test(ver(sobe(c, -1))?.id ?? ""));
	return escuros.length > 0 ? [`falta luz ${onde(escuros)}: monstros nascem ali`] : [];
}
