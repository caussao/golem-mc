import type { Bloco, Pilha, Pos } from "@golem/corpo";
import { espreitar } from "./caverna.ts";
import { Planejador, SemPlano } from "@golem/planejador";
import { centro, chave, type Contexto, contar, distancia, esperarAte, Falha, mais, noPlano, olhos, pes, SemPicareta, SemSaida, texto } from "./contexto.ts";
import { executarPasso } from "./executar.ts";
import { explorar } from "./explorar.ts";
import { colocar } from "./fabricar.ts";
import { fazerComOQueTem, refazerPicareta, usosDePicareta } from "./ferramenta.ts";
import { abrirEspaco, arrumarBarra, BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, quebrar, temBloco, vizinhos } from "./minerar.ts";
import { aguardarTrajeto, alturaEm, DE_ALGUEM, irPara } from "./mover.ts";
import { dentroDe, estacoes, protegidas } from "./protegidas.ts";
import { abrigar, recuperar } from "./sobreviver.ts";
import { eTochaDePe, naVila } from "./tochas.ts";

/**
 * Onde abrir o corredor para cada minério: a altura em que ele mais aparece, acima dos lagos de lava do
 * fundo (que enchem as cavernas de -54 para baixo). `minimo`: mais fundo que isto já não há dele.
 */
const NIVEIS: Readonly<Record<string, { y: number; minimo: number }>> = {
	coal: { y: 96, minimo: 5 }, copper: { y: 48, minimo: -10 }, iron: { y: 16, minimo: -20 }, lapis: { y: 0, minimo: -30 },
	gold: { y: -16, minimo: -56 }, redstone: { y: -53, minimo: -58 }, diamond: { y: -53, minimo: -58 },
};
const minerioDe = (bloco: string) => /^(?:deepslate_)?(\w+)_ore$/.exec(bloco)?.[1];
/** Dá para procurar estes blocos em galeria? Esmeralda só existe em montanha; o Nether tem outro terreno. */
export const daParaGarimpar = (dimensao: string, blocos: readonly string[]) =>
	dimensao === "overworld" && blocos.length > 0 && blocos.every((b) => (minerioDe(b) ?? "") in NIVEIS);

const PRAZO_MS = 4 * 60_000;
/** Abaixo da superfície, no mínimo: menos que isso é terra, areia e raiz. */
const COBERTURA = 12;
const ENTRE_RAMAIS = 4;
const RAMAL = 6;
const ENTRE_TOCHAS = 8;
/** Usos de picareta que ele guarda para sair dali. */
const RESERVA = 12;
const VIDA_BAIXA = 8;
const RUMOS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const CAI = /^(gravel|sand|red_sand|suspicious_\w+|\w+_concrete_powder)$/;
const LIQUIDO = /^(water|lava|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/;
/** Já que está ali, leva. Os outros enchem a mochila sem servir para nada que ele faça. */
const DE_PASSAGEM = /^(deepslate_)?(coal|iron|gold|diamond)_ore$/;

/** O que fica na memória, para continuar de onde parou. */
interface Galeria { dimensao: string; nivel: number; rumo: number; passos: number; ponta: Pos; trilha: Pos[] }
const NOME = "galeria";

const usos = (p: Pilha) => (p.resistencia === undefined ? 100 : p.resistencia - (p.desgaste ?? 0));

/** Está em uma galeria já começada? Dali não vale a pena subir para procurar na superfície. */
export async function estaNaGaleria(ctx: Contexto): Promise<boolean> {
	const g = ctx.memoria.guardado<Galeria | null>(NOME);
	const e = await ctx.corpo.estado();
	return g !== undefined && g !== null && g.dimensao === e.dimensao && distancia(g.ponta, e) < 32;
}

/** Picareta de reserva, bancada e gravetos: lá embaixo há pedra de sobra, mas nenhuma madeira. */
async function prepararse(ctx: Contexto): Promise<void> {
	const planejador = new Planejador(ctx.jogo);
	for (let i = 0; i < 25; i++) {
		const pilhas = await ctx.corpo.inventario();
		const inventario = contar(pilhas);
		const n = (item: string) => inventario.get(item) ?? 0;
		// A que está no fim não conta como reserva.
		const boas = pilhas.filter((p) => /^(stone|iron|diamond|netherite)_pickaxe$/.test(p.item) && usos(p) >= RESERVA * 3).length;
		const pedido = boas < 2 ? { item: "stone_pickaxe", quantidade: n("stone_pickaxe") + 2 - boas }
			: n("crafting_table") < 1 ? { item: "crafting_table", quantidade: 1 }
			: n("stick") < 4 ? { item: "stick", quantidade: 4 }
			// Sem carvão na mochila não faz tocha: buscá-lo podia ser justamente o motivo desta descida.
			: n("torch") < 8 && n("coal") + n("charcoal") >= 2 ? { item: "torch", quantidade: n("torch") + 8 }
			: undefined;
		if (!pedido) return;
		await abrirEspaco(ctx, 2);
		const e = await ctx.corpo.estado();
		const mesa = estacoes(ctx, e.dimensao).some((l) => l.chave === "crafting_table" && distancia(l, e) < 20);
		try {
			const [passo] = planejador.planejar({ tipo: "ter", ...pedido }, { inventario, estacoes: { mesa } });
			if (!passo) return;
			await executarPasso(ctx, passo);
		} catch (x) {
			if (!(x instanceof SemPlano || x instanceof Falha)) throw x;
			ctx.registrar(`desço sem ${pedido.item}: ${x.message}`);
			return;
		}
	}
}

/** Tem com que abrir pedra? Se não tem, faz com o que está na mochila: a de pedra ou, sem pedra, a de madeira. */
async function terPicareta(ctx: Contexto): Promise<boolean> {
	const restam = await usosDePicareta(ctx);
	return restam >= RESERVA || await refazerPicareta(ctx) || restam > 0 || await fazerComOQueTem(ctx, "wooden_pickaxe");
}

const DE_MACHADO = /(?:_log|_wood|_stem|_hyphae|_planks|_wool|pumpkin|melon)$/;
/** Na mão, um destes leva de 4 a 22 s. Terra, areia, cascalho e folha levam um. */
const dura = (b: Bloco) => b.altura > 0 && b.dureza >= 0.75 && !DE_MACHADO.test(b.id);

/** Por que não dá para abrir estas células, ou `undefined` se dá. */
function impedimento(ctx: Contexto, dimensao: string, celulas: readonly Bloco[], emVolta: readonly Bloco[], livre?: (p: Pos) => boolean): string | undefined {
	const obras = protegidas(ctx, dimensao);
	for (const b of celulas) {
		if (b.altura > 0 && !livre?.(b) && naVila(ctx, dimensao, b) && emVolta.some((t) => t.x === b.x && t.z === b.z && t.y === b.y + 1 && eTochaDePe(t))) return "é o apoio de uma tocha da vila";
		if (!b.carregado) return "o mapa acaba ali";
		if (obras.some((c) => dentroDe(c, b, 3))) return "é área protegida";
		if (LIQUIDO.test(b.id) || b.id === "fire") return `há ${b.id} no caminho`;
		if (b.altura > 0 && (b.dureza < 0 || b.dureza > 5 || DE_ALGUEM.test(b.id))) return `${b.id} no caminho`;
	}
	const liquido = emVolta.find((b) => LIQUIDO.test(b.id));
	return liquido && `há ${liquido.id} atrás da parede`;
}

/** Abre as células, de cima para baixo, olhando atrás de cada parede antes. Cascalho que cai é tirado de novo. */
async function abrir(ctx: Contexto, celulas: readonly Pos[], livre?: (p: Pos) => boolean): Promise<boolean> {
	const { dimensao } = await ctx.corpo.estado();
	const minhas = new Set(celulas.map(chave));
	const volta = celulas.flatMap(vizinhos).filter((p) => !minhas.has(chave(p)));
	const acima = mais(celulas[0]!, 0, 1, 0);
	let esperas = 0;
	for (let vez = 0; vez < 24; vez++) {
		const blocos = await ctx.corpo.blocos([...celulas, ...volta, acima]);
		const [dentro, fora] = [blocos.slice(0, celulas.length), blocos.slice(celulas.length)];
		const motivo = impedimento(ctx, dimensao, dentro, fora, livre);
		if (motivo) {
			ctx.registrar(`não cavo em ${texto(celulas[0]!)}: ${motivo}`);
			return false;
		}
		const fechada = dentro.find((b) => b.altura > 0);
		if (!fechada) {
			// O cascalho de cima leva um instante para cair. Se não caiu até agora, está preso.
			if (!CAI.test(fora.at(-1)!.id) || ++esperas > 2) return true;
			await ctx.respirar(400);
			continue;
		}
		if (!(await quebrar(ctx, fechada))) return false;
		esperas = 0;
	}
	return false;
}

/** Piso que não cede. Onde uma caverna passa por baixo, põe um bloco. */
async function firmar(ctx: Contexto, piso: Pos): Promise<boolean> {
	const [b, abaixo] = await ctx.corpo.blocos([piso, mais(piso, 0, -1, 0)]);
	if (temBloco(b) && !(CAI.test(b!.id) && !temBloco(abaixo))) return true;
	if (!b || b.altura > 0 || b.id === "lava") return false;
	const itens = await tenho(ctx);
	const material = BLOCOS_COMUNS.find((m) => (itens.get(m) ?? 0) > 0);
	if (material === undefined) return false;
	// Degrau no ar, sem nada ao lado: o de baixo se apoia no chão em que ele está, e o degrau se apoia nele.
	if (!(await ctx.corpo.blocos(vizinhos(piso))).some(temBloco)) {
		const sob = mais(piso, 0, -1, 0);
		if ((await ctx.corpo.blocos(vizinhos(sob))).some(temBloco) && !(await colocar(ctx, sob, material))) return false;
	}
	return colocar(ctx, piso, material);
}

const estaEm = async (ctx: Contexto, p: Pos) => {
	const e = await ctx.corpo.estado();
	return chave(pes(e)) === chave(p) && e.noChao;
};

/** Anda até a célula ao lado, já aberta. Com as teclas é mais rápido; se um reflexo atrapalhou, o navegador resolve. */
async function andar(ctx: Contexto, para: Pos): Promise<boolean> {
	const { corpo } = ctx;
	const meio = centro(para);
	if (distancia(await corpo.estado(), { ...meio, y: para.y }) < 2.2) {
		await corpo.olhar({ ...meio, y: (await corpo.estado()).y + 1.6 });
		await corpo.teclas({ frente: true });
		try {
			await esperarAte(ctx, 1500, async () => noPlano(await corpo.estado(), meio) < 0.25);
		} finally {
			await corpo.teclas({});
		}
		if (await esperarAte(ctx, 800, () => estaEm(ctx, para))) return true;
	}
	if (await corpo.ir({ ...meio, y: para.y }, { alcance: 0.6, cavar: false, empilhar: false, segundos: 10 })) await aguardarTrajeto(ctx, 10);
	return estaEm(ctx, para);
}

/** Um passo da galeria: na horizontal ou um degrau abaixo. Nunca cava sob os próprios pés. */
async function passo(ctx: Contexto, de: Pos, rumo: number, desce: boolean): Promise<Pos | undefined> {
	await espreitar(ctx);
	const [dx, dz] = RUMOS[rumo % 4]!;
	const para = mais(de, dx, desce ? -1 : 0, dz);
	const celulas = [...(desce ? [mais(para, 0, 2, 0)] : []), mais(para, 0, 1, 0), para];
	if (!(await abrir(ctx, celulas))) return undefined;
	if (!(await firmar(ctx, mais(para, 0, -1, 0)))) {
		ctx.registrar(`sem chão em ${texto(para)}`);
		return undefined;
	}
	return await andar(ctx, para) ? para : undefined;
}

const VOLTA: Pos[] = [];
for (let x = -2; x <= 2; x++) for (let y = -1; y <= 3; y++) for (let z = -2; z <= 2; z++) VOLTA.push({ x, y, z });

/** Leva o que presta e está ao alcance da mão, sem tirar o chão de onde passa. */
async function colherDePassagem(ctx: Contexto, p: Pos, perto: readonly Bloco[]): Promise<void> {
	const eu = olhos(await ctx.corpo.estado());
	const servem = perto.filter((b) => DE_PASSAGEM.test(b.id) && b.y >= p.y && distancia(eu, centro(b)) <= ALCANCE);
	if (servem.length === 0) return;
	let levou = false;
	for (const b of await ctx.corpo.blocos(servem, true)) {
		if (b.soltaItem === false || (await ctx.corpo.blocos(vizinhos(b))).some((v) => LIQUIDO.test(v.id))) continue;
		levou = await quebrar(ctx, b) || levou;
	}
	if (levou) {
		await ctx.respirar(300);
		await apanhar(ctx, undefined, 4);
	}
}

const CONTAR_MS = 30_000;
/** Conta a altura que falta a cada meio minuto. Devolve se vale tentar mais um lado: quem não ganhou altura nesse tempo larga a escada. */
function andamento(ctx: Contexto, verbo: string, ate: number | undefined): (y: number) => boolean {
	let falou = Date.now(), ganhou = falou, altura: number | undefined;
	return (y) => {
		const agora = Date.now();
		if (y !== altura) [altura, ganhou] = [y, agora];
		const parado = agora - ganhou >= CONTAR_MS;
		if (parado || agora - falou >= CONTAR_MS) {
			falou = agora;
			ctx.registrar(`${verbo} cavando: estou na altura ${y}${ate === undefined ? "" : `, faltam ${Math.abs(Math.floor(ate) - y)}`}${parado ? `; sem ganhar altura há ${Math.round((agora - ganhou) / 1000)} s: largo esta escada` : ""}`);
		}
		return !parado;
	};
}

/** Sobe pela escada que abriu, sem precisar cavar. */
async function sair(ctx: Contexto, g: Galeria): Promise<void> {
	ctx.registrar("volto para a superfície pela galeria");
	for (const p of [...g.trilha].reverse()) await irPara(ctx, centro(p), { alcance: 1.2, prazo: 60, cavar: false }).catch((x) => { if (!(x instanceof Falha)) throw x; });
}

/**
 * Preso, sem `/kill`: abre uma escada para cima. Devolve se subiu.
 * Cada degrau tira três blocos: o teto de onde está e os dois do lugar para onde vai.
 * `preso`: não há outra saída, e sem picareta vai na mão. Senão, sem ela, só por chão mole.
 */
export async function subirCavando(ctx: Contexto, degraus = 12, ate?: Pos, preso = ate === undefined): Promise<boolean> {
	const { corpo } = ctx;
	const inicio = pes(await corpo.estado());
	let rumo = 0, daParaFazer = true, picareta = true, avisou = false;
	const segue = andamento(ctx, "subo", ate?.y);
	for (let i = 0; i < degraus; i++) {
		const p = pes(await corpo.estado());
		// Um vão no caminho o faz virar; no degrau seguinte ele volta a mirar o destino, e só desfaz o último passo se não houver outro jeito.
		const custo = (r: number) => (ate ? noPlano(mais(p, RUMOS[r]![0], 0, RUMOS[r]![1]), ate) : 0) + (i > 0 && r === (rumo + 2) % 4 ? 1000 : 0) + (r === rumo ? 0 : 0.01);
		const rumos = [0, 1, 2, 3].sort((a, b) => custo(a) - custo(b));
		// Já vê o céu por cima e tem para onde andar: o navegador faz o resto.
		const chao = alturaEm((await corpo.estado()).dimensao, p);
		if (i > 0 && chao !== undefined && p.y >= chao) break;
		// Na mão, cada degrau de pedra leva uns 20 s.
		const restam = await usosDePicareta(ctx);
		if (daParaFazer && restam < 4) daParaFazer = await refazerPicareta(ctx) || (restam < 1 && await fazerComOQueTem(ctx, "wooden_pickaxe"));
		picareta = restam > 0 || daParaFazer;
		let subiu = false, barrado = false;
		for (const r of rumos) {
			if (subiu || !segue(p.y)) break;
			const [dx, dz] = RUMOS[r]!;
			const para = mais(p, dx, 1, dz);
			if (!picareta && (await ctx.corpo.blocos([mais(p, 0, 2, 0), mais(para, 0, 1, 0), para])).some(dura)) {
				if (!preso) {
					barrado = true;
					continue;
				}
				if (!avisou) ctx.registrar(`preso em ${texto(p)} e sem picareta: abro a saída na mão, uns 20 s por degrau`);
				avisou = true;
			}
			// O teto dele é o mesmo para qualquer lado: com uma tocha em cima, ela cai, ou ele não sai dali.
			if (!(await abrir(ctx, [mais(p, 0, 2, 0), mais(para, 0, 1, 0), para], (b) => b.x === p.x && b.z === p.z)) || !(await firmar(ctx, mais(para, 0, -1, 0)))) continue;
			const meio = centro(para);
			await corpo.olhar({ ...meio, y: para.y + 1.6 });
			// Com um vão depois do degrau, o segundo pulo o levava até lá embaixo: alcançou a altura, segue agachado.
			const vao = (await corpo.blocos([mais(para, dx, 0, dz), mais(para, dx, -1, dz)])).every((b) => !temBloco(b));
			await corpo.teclas({ frente: true, pular: true });
			try {
				let emCima = false;
				await esperarAte(ctx, vao ? 3000 : 1500, async () => {
					const e = await corpo.estado();
					if (vao && !emCima && e.y >= para.y - 0.1) {
						emCima = true;
						await corpo.teclas({ frente: true, agachar: true });
					}
					return noPlano(e, meio) < 0.3 && (!vao || e.noChao);
				});
			} finally {
				await corpo.teclas({});
			}
			subiu = await esperarAte(ctx, 800, () => estaEm(ctx, para));
			if (subiu) rumo = r;
		}
		if (!subiu && barrado) throw new SemPicareta(`preciso de uma picareta para subir até ${texto(ate ?? p)}: em volta de ${texto(p)} é pedra`);
		if (!subiu) break;
	}
	return distancia(pes(await corpo.estado()), inicio) >= 3;
}

/**
 * Desce em escada na direção de `ate`, com a mesma cautela da galeria: nunca abre parede com lava ou água atrás.
 * Serve quando o navegador não acha por onde cavar. Devolve se desceu; `undefined`: não há chão firme onde começar.
 * Sem picareta, só por chão mole: pela pedra seriam uns 20 s por degrau, na mão.
 */
export async function descerCavando(ctx: Contexto, ate: Pos, degraus = 16): Promise<boolean | undefined> {
	let picareta = await terPicareta(ctx);
	const inicio = pes(await ctx.corpo.estado());
	const precisa = (p: Pos) => new SemPicareta(`preciso de uma picareta para descer até ${texto(ate)}: de ${texto(p)} para baixo é pedra`);
	let p = inicio;
	const escada = await ondeDescer(ctx, p, ate, !picareta);
	if (!escada) {
		if (!picareta && await ondeDescer(ctx, p, ate, false)) throw precisa(p);
		ctx.registrar(`embaixo de ${texto(p)} é tudo oco ou molhado: não abro escada aqui`);
		return undefined;
	}
	let rumo = escada.rumo;
	for (let i = 0; i < escada.antes; i++) {
		const foi = await passoFirme(ctx, p, escada.lado, false);
		if (!foi) return false;
		p = foi;
	}
	// Sem picareta são uns 20 s por degrau: quem pediu a descida precisa olhar o prazo dele no meio.
	const fim = Date.now() + DESCIDA_MS, segue = andamento(ctx, "desço", ate.y);
	for (let i = 0; i < degraus && p.y > ate.y && Date.now() < fim; i++) {
		const [dx, dz] = [ate.x - p.x, ate.z - p.z];
		const paraLa = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 0 : 2) : dz > 0 ? 1 : 3;
		// No começo vale o rumo que ele conferiu. Quase em cima do destino tanto faz: segue reto e volta depois.
		const melhor = i < DEGRAUS_VISTOS || Math.hypot(dx, dz) < 10 ? rumo : paraLa;
		let foi: Pos | undefined, barrado = false;
		if (picareta && await usosDePicareta(ctx) < 1) picareta = await terPicareta(ctx);
		for (const r of [melhor, melhor + 1, melhor + 3, melhor + 2]) if (!segue(p.y)) break;
		else if (!picareta && (await ctx.corpo.blocos(degrauAbaixo(p, r % 4))).some(dura)) barrado = true;
		else if ((foi = await passoFirme(ctx, p, r % 4, true))) { rumo = r % 4; break; }
		if (!foi && barrado) throw precisa(p);
		if (!foi) break;
		p = foi;
	}
	return inicio.y - pes(await ctx.corpo.estado()).y >= 3;
}

/** O que se abre para descer um degrau. */
const degrauAbaixo = (p: Pos, rumo: number) => [1, 0, -1].map((y) => mais(p, RUMOS[rumo]![0], y, RUMOS[rumo]![1]));

const DEGRAUS_VISTOS = 8;
const DESCIDA_MS = 60_000;
/** De que lado, e depois de quantos passos na horizontal, há uma escada inteira de chão firme: o teto de uma caverna não serve. */
async function ondeDescer(ctx: Contexto, p: Pos, ate: Pos, soMole = false): Promise<{ lado: number; antes: number; rumo: number } | undefined> {
	const perto = [0, 1, 2, 3].sort((a, b) => noPlano(mais(p, RUMOS[a]![0] * 8, 0, RUMOS[a]![1] * 8), ate) - noPlano(mais(p, RUMOS[b]![0] * 8, 0, RUMOS[b]![1] * 8), ate));
	for (const antes of [0, 3, 6, 9, 12]) for (const lado of antes === 0 ? [0] : perto) {
		const de = mais(p, RUMOS[lado]![0] * antes, 0, RUMOS[lado]![1] * antes);
		const chaoAte = Array.from({ length: antes }, (_, i) => mais(p, RUMOS[lado]![0] * (i + 1), -1, RUMOS[lado]![1] * (i + 1)));
		for (const rumo of perto) {
			const [dx, dz] = RUMOS[rumo]!;
			const pisos = Array.from({ length: Math.min(DEGRAUS_VISTOS, Math.max(1, p.y - ate.y)) }, (_, i) => mais(de, dx * (i + 1), -(i + 2), dz * (i + 1)));
			if (!(await ctx.corpo.blocos([...chaoAte, ...pisos])).every(temBloco)) continue;
			if (!soMole || !(await ctx.corpo.blocos(pisos.flatMap((q) => [1, 2, 3].map((y) => mais(q, 0, y, 0))))).some(dura)) return { lado, antes, rumo };
		}
		await ctx.respirar(5);
	}
	return undefined;
}

/** Só abre o degrau que tem chão embaixo. Se ainda assim não deu para passar, fecha o buraco: o navegador cairia nele. */
async function passoFirme(ctx: Contexto, de: Pos, rumo: number, desce: boolean): Promise<Pos | undefined> {
	const [dx, dz] = RUMOS[rumo % 4]!;
	const para = mais(de, dx, desce ? -1 : 0, dz);
	const [antes, piso] = await ctx.corpo.blocos([para, mais(para, 0, -1, 0)]);
	if (!temBloco(piso)) return undefined;
	const foi = await passo(ctx, de, rumo, desce);
	if (!foi && temBloco(antes) && !temBloco((await ctx.corpo.blocos([mais(para, 0, -1, 0)]))[0])) await firmar(ctx, para);
	return foi;
}

/** Um bom lugar para começar: longe da base, das obras e da água. */
async function entrada(ctx: Contexto): Promise<Pos> {
	for (let i = 0; ; i++) {
		const e = await ctx.corpo.estado();
		const base = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
		const perto = (base && base.dimensao === e.dimensao && noPlano(base, e) < 16)
			|| protegidas(ctx, e.dimensao).some((c) => dentroDe({ ...c, min: { ...c.min, y: -64 }, max: { ...c.max, y: 320 } }, e, 10));
		if (!perto && !e.naAgua && e.noChao) return pes(e);
		if (i >= 3) throw new SemSaida("não achei onde abrir uma galeria");
		await explorar(ctx);
	}
}

/** Retoma a galeria deste nível, se estiver perto; senão começa outra. */
async function retomar(ctx: Contexto, nivel: number, minimo: number): Promise<Galeria> {
	const e = await ctx.corpo.estado();
	const antiga = ctx.memoria.guardado<Galeria | null>(NOME);
	if (antiga && antiga.dimensao === e.dimensao && antiga.ponta.y >= minimo && noPlano(antiga.ponta, e) < 80) {
		// A que foi aberta mais acima, para outro minério, continua descendo.
		antiga.nivel = Math.min(antiga.nivel, nivel);
		if (await estaEm(ctx, antiga.ponta)) return antiga;
		try {
			await irPara(ctx, centro(antiga.ponta), { alcance: 0.6, prazo: 120 });
			await andar(ctx, antiga.ponta);
			if (await estaEm(ctx, antiga.ponta)) return antiga;
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(`não voltei à galeria: ${x.message}`);
		}
	}
	const ponta = await entrada(ctx);
	if (ponta.y < minimo) throw new Falha("já estou fundo demais para isso");
	const superficie = alturaEm(e.dimensao, ponta) ?? ponta.y;
	return { dimensao: e.dimensao, nivel: Math.min(nivel, superficie - COBERTURA), rumo: Math.floor(Math.random() * 4), passos: 0, ponta, trilha: [ponta] };
}

/**
 * Procura minério às cegas, como um jogador: desce em escada até a altura certa e abre um corredor de dois
 * blocos de altura, com ramais. Devolve `true` quando um dos `blocos` aparece à vista (a chave dele entra em
 * `ja`, para não parar duas vezes no mesmo) e `false` se o tempo acabou ou a picareta está no fim.
 */
export async function garimpar(ctx: Contexto, blocos: readonly string[], ja: Set<string>, prazoMs = PRAZO_MS): Promise<boolean> {
	const alvo = NIVEIS[minerioDe(blocos[0] ?? "") ?? ""];
	if (!alvo) throw new Falha(`não sei em que altura procurar ${blocos.join("/")}`);
	if (await usosDePicareta(ctx) < RESERVA * 4) await prepararse(ctx);
	const g = await retomar(ctx, alvo.y, alvo.minimo);
	const salvar = (ponta: Pos) => {
		g.ponta = ponta;
		ctx.memoria.guardar(NOME, g);
	};
	if (g.passos === 0) await prepararse(ctx);
	// Os preparos podem tê-lo levado longe: a escada começa onde ele está.
	if (g.passos === 0) g.trilha = [g.ponta = await entrada(ctx)];
	const fim = Date.now() + prazoMs;
	let p = g.ponta;
	let sofreu = false;
	let acabou = false;
	ctx.registrar(p.y > g.nivel ? `desço até a altura ${g.nivel} para procurar ${blocos[0]}` : `continuo a galeria em ${texto(p)}`);

	/** Olha as paredes que acabou de abrir e, de vez em quando, mais longe. */
	const apareceu = async (longe: boolean): Promise<boolean> => {
		const perto = await ctx.corpo.blocos(VOLTA.map((v) => mais(p, v.x, v.y, v.z)));
		const vistos = perto.filter((b) => blocos.includes(b.id));
		if (longe) vistos.push(...(await ctx.corpo.varrer(1, blocos, 64)).achados.filter((a) => a.exposto && noPlano(a, p) < 40).map((a) => ({ ...a }) as unknown as Bloco));
		const novo = vistos.find((b) => !ja.has(chave(b)));
		if (novo) {
			for (const b of vistos) ja.add(chave(b));
			ctx.registrar(`apareceu ${novo.id} em ${texto(novo)}`);
			return true;
		}
		await colherDePassagem(ctx, p, perto);
		return false;
	};
	/** Condições para continuar. `false` encerra a visita. */
	const conferir = async () => !(acabou ||= !(await podeSeguir()));
	const podeSeguir = async (): Promise<boolean> => {
		const e = await ctx.corpo.estado();
		if (e.vida <= VIDA_BAIXA) {
			if (sofreu) throw new Falha("estou com pouca vida para continuar na galeria");
			sofreu = true;
			await abrigar(ctx);
			if (!(await recuperar(ctx))) throw new Falha("estou com pouca vida e sem comida para continuar na galeria");
		}
		if (Date.now() > fim) return false;
		if (await usosDePicareta(ctx) < RESERVA) {
			ctx.registrar("a picareta está no fim");
			await sair(ctx, g);
			return false;
		}
		await abrirEspaco(ctx, 2);
		if ((await ctx.corpo.inventario()).length >= 36) {
			await sair(ctx, g);
			throw new Falha("a mochila encheu na galeria");
		}
		await arrumarBarra(ctx);
		if (!(await estaEm(ctx, p))) await irPara(ctx, centro(p), { alcance: 0.6, prazo: 30 });
		return true;
	};
	/** Avança um passo, virando para os lados se for preciso. `undefined`: cercado. */
	const seguir = async (desce: boolean): Promise<Pos | undefined> => {
		for (const giro of [0, 1, 3, ...(desce || g.passos === 0 ? [2] : [])]) {
			const q = await passo(ctx, p, g.rumo + giro, desce);
			if (q) {
				if (giro !== 0) g.trilha.push(p);
				g.rumo = (g.rumo + giro) % 4;
				return q;
			}
			if (!(await estaEm(ctx, p))) await irPara(ctx, centro(p), { alcance: 0.6, prazo: 30 });
		}
		return undefined;
	};
	const tocha = async (onde: Pos) => {
		if ((await tenho(ctx)).get("torch")) await colocar(ctx, onde, "torch");
	};
	/** Um corredor curto para o lado, e volta. */
	const ramal = async (rumo: number): Promise<boolean> => {
		const boca = p;
		for (let i = 0; i < RAMAL; i++) {
			const q = await passo(ctx, p, rumo, false);
			if (!q) break;
			p = q;
			if (await apareceu(false)) return true;
			if (!(await conferir())) return false;
		}
		p = boca;
		await irPara(ctx, centro(boca), { alcance: 0.6, prazo: 30, cavar: false });
		return false;
	};

	if (await apareceu(true)) return true;
	while (await conferir()) {
		const desce = p.y > g.nivel;
		let q = await seguir(desce);
		// Água ou caverna embaixo: anda um pouco nesta altura e tenta descer mais adiante.
		if (!q && desce) q = await seguir(false);
		if (!q) {
			ctx.memoria.guardar(NOME, null);
			throw new SemSaida(`a galeria não tem para onde seguir em ${texto(p)}`);
		}
		const antes = p;
		p = q;
		if (++g.passos % ENTRE_TOCHAS === 0) {
			g.trilha.push(p);
			await tocha(antes);
		}
		salvar(p);
		if (await apareceu(g.passos % 5 === 0)) return true;
		if (desce || g.passos % ENTRE_RAMAIS !== 0) continue;
		for (const lado of [1, 3]) {
			if (await ramal(g.rumo + lado)) return true;
			if (acabou) return false;
		}
	}
	return false;
}
