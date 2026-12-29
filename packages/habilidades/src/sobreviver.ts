import type { Entidade, Estado, Pos } from "@golem/corpo";
import { centro, type Contexto, contar, distancia, esperarAte, Falha, mais, Morreu, noPlano, olhos, pes, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { cabecaNaAgua, faltaAr, tomarFolego } from "./folego.ts";
import { BLOCOS_COMUNS, eCrua, melhorArma, melhorComida, segurar } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { centralizar, irPara } from "./mover.ts";

const VIDA_CRITICA = 8;
/** Fechar o abrigo leva de 3 a 4 segundos, e um zumbi anda uns 3 blocos por segundo. */
const FOLGA_PARA_ABRIGO = 14;
/** Só atacam se provocados. */
const NEUTROS = new Set(["enderman", "zombified_piglin"]);
/** Batem só de perto e não escalam. O creeper fica de fora: explode embaixo da coluna. */
const SO_NO_CHAO = new Set(["zombie", "husk", "zombie_villager", "drowned", "slime", "zombified_piglin", "piglin_brute", "vindicator"]);
const DE_LONGE = new Set(["skeleton", "stray", "bogged", "pillager", "witch", "parched"]);

/** O que acontece sem pensar, no meio de qualquer tarefa: respirar, lutar, recuar e comer. */
export class Reflexos {
	readonly #ctx: Contexto;
	/** Alvos que ele não alcança, como um zumbi atrás da parede. */
	readonly #ignorar = new Map<string, number>();
	/** Creepers de que já se afastou ainda longe: atrás de uma parede, eles o fariam fugir sem parar. */
	readonly #evitados = new Map<string, number>();
	/** Quantas vezes já fugiu com pouca vida. */
	recuos = 0;
	#semComerAte = 0;
	#semAbrigoAte = 0;
	/** Com esta vida ou menos ele recua. Cai quando não há como se curar: esconder-se só adiaria o problema. */
	#limite = VIDA_CRITICA;

	constructor(ctx: Contexto) {
		this.#ctx = ctx;
	}

	readonly agir = async (): Promise<boolean> => {
		const { corpo } = this.#ctx;
		const e = await corpo.estado();
		if (e.vida <= 0) throw new Morreu("morri");
		if (e.vida > VIDA_CRITICA) this.#limite = VIDA_CRITICA;
		if (await faltaAr(this.#ctx, e)) return this.#respirar();
		const inimigos = await this.#inimigos(e);
		const perto = inimigos.filter((x) => x.distancia <= 4.5);
		// O creeper acende a três blocos e mata de uma vez quem está sem armadura: a hora de sair é antes.
		const vindo = inimigos.find((x) => x.tipo === "creeper" && x.distancia > 4.5 && x.distancia <= 7 && Math.abs(x.y - e.y) < 3 && (this.#evitados.get(x.uuid) ?? 0) < Date.now());
		if (vindo) this.#evitados.set(vindo.uuid, Date.now() + 20_000);
		if (vindo || perto.length > 0 || inimigos.some((x) => DE_LONGE.has(x.tipo) && x.distancia <= 9)) {
			await corpo.parar();
			await corpo.fechar();
			if (e.vida <= this.#limite) return this.#recuar(e, inimigos);
			const creeper = perto.find((x) => x.tipo === "creeper") ?? vindo;
			if (creeper) return this.#afastar(e, [creeper]);
			return this.#lutar();
		}
		const comFome = e.fome <= 14 || (e.vida < e.vidaMaxima - 3 && e.fome < 19);
		if (comFome && Date.now() > this.#semComerAte && !inimigos.some((x) => x.distancia < 8)) {
			if (await comer(this.#ctx)) return true;
			this.#semComerAte = Date.now() + 15_000;
		}
		return false;
	};

	async #inimigos(e: Estado): Promise<Entidade[]> {
		const agora = Date.now();
		for (const [id, ate] of this.#ignorar) if (ate < agora) this.#ignorar.delete(id);
		return (await this.#ctx.corpo.entidades(14, ["hostile"]))
			.filter((x) => !NEUTROS.has(x.tipo) && !this.#ignorar.has(x.uuid) && Math.abs(x.y - e.y) < 5);
	}

	async #respirar(): Promise<boolean> {
		if (!(await tomarFolego(this.#ctx))) this.#ctx.registrar("não consegui voltar a respirar");
		return true;
	}

	async #lutar(): Promise<boolean> {
		const { corpo } = this.#ctx;
		const arma = melhorArma(await corpo.inventario());
		if (arma && arma.espaco < 9) await corpo.selecionar(arma.espaco);
		const espera = arma?.item.endsWith("_axe") ? 1100 : 640;
		let alvo: string | undefined;
		let vidaDoAlvo = Infinity;
		let semAcertar = Date.now();
		let ultimoGolpe = 0;
		try {
			for (const fim = Date.now() + 20_000; Date.now() < fim; ) {
				const e = await corpo.estado();
				if (e.vida <= 0) throw new Morreu("morri lutando");
				if (await faltaAr(this.#ctx, e)) {
					await corpo.teclas({});
					return this.#respirar();
				}
				const inimigos = await this.#inimigos(e);
				if (e.vida <= this.#limite) {
					await corpo.teclas({});
					return inimigos.length > 0 ? this.#recuar(e, inimigos) : true;
				}
				const x = inimigos.find((i) => i.distancia <= (DE_LONGE.has(i.tipo) ? 12 : 6));
				if (!x) return true;
				if (x.tipo === "creeper" && x.distancia < 4) return this.#afastar(e, [x]);
				if (x.uuid !== alvo) {
					alvo = x.uuid;
					vidaDoAlvo = x.vida ?? Infinity;
					semAcertar = Date.now();
				}
				// O jogo aceita o golpe mesmo com uma parede no meio: só vale se a vida do alvo cair.
				if (x.vida !== undefined && x.vida < vidaDoAlvo) {
					vidaDoAlvo = x.vida;
					semAcertar = Date.now();
				}
				if (Date.now() - semAcertar > 4000) {
					this.#ignorar.set(x.uuid, Date.now() + 15_000);
					continue;
				}
				await corpo.olhar({ x: x.x, y: x.y + 1, z: x.z });
				if (x.distancia <= 3) {
					await corpo.teclas({});
					if (Date.now() - ultimoGolpe >= espera && await corpo.atacar(x.uuid)) ultimoGolpe = Date.now();
				} else {
					await corpo.teclas({ frente: true, correr: true, pular: Date.now() - semAcertar > 800 });
				}
				await this.#ctx.respirar(60);
			}
			return true;
		} finally {
			await corpo.teclas({});
		}
	}

	/** Com pouca vida: abre distância, fecha-se em blocos, come e se recupera. */
	async #recuar(e: Estado, inimigos: Entidade[]): Promise<boolean> {
		this.recuos++;
		this.#ctx.registrar(`recuando com ${e.vida.toFixed(0)} de vida de ${inimigos.map((i) => i.tipo).join(", ")}`);
		if (!(await estaFechado(this.#ctx))) {
			// Correndo ele é mais rápido que quase todos: cada arrancada aumenta a folga.
			for (let i = 0; i < 4; i++) {
				const agora = await this.#ctx.corpo.estado();
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				// Dentro de um reflexo ninguém mais olha o ar.
				if (await faltaAr(this.#ctx, agora)) return this.#respirar();
				const perto = (await this.#ctx.corpo.entidades(FOLGA_PARA_ABRIGO, ["hostile"])).filter((x) => !NEUTROS.has(x.tipo) && Math.abs(x.y - agora.y) < 5);
				if (perto.length === 0) break;
				// Um zumbi pequeno corre mais que ele: sozinho e sempre no encalço, é melhor encarar do que morrer correndo.
				if (i >= 1 && perto[0]!.distancia < 7 && perto.every((x) => SO_NO_CHAO.has(x.tipo)) && await subirColuna(this.#ctx)) break;
				if (i >= 2 && perto.length === 1 && perto[0]!.tipo !== "creeper" && perto[0]!.distancia < 7 && melhorArma(await this.#ctx.corpo.inventario())) {
					this.#limite = 0;
					return this.#lutar();
				}
				await this.#afastar(agora, perto);
			}
		}
		if (Date.now() > this.#semAbrigoAte) {
			try {
				await abrigar(this.#ctx);
				if (!(await recuperar(this.#ctx))) {
					this.#limite = this.#limite > 4 ? 4 : 0;
					this.#ctx.registrar("sem comida para me curar: melhor enfrentar do que esperar");
				}
				return true;
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				this.#semAbrigoAte = Date.now() + 20_000;
			}
		}
		return this.#afastar(e, inimigos);
	}

	async #afastar(e: Estado, de: readonly Pos[]): Promise<boolean> {
		const { corpo } = this.#ctx;
		const cx = de.reduce((s, p) => s + p.x, 0) / Math.max(1, de.length);
		const cz = de.reduce((s, p) => s + p.z, 0) / Math.max(1, de.length);
		const a = Math.atan2(e.z - cz, e.x - cx);
		for (const desvio of [0, 0.8, -0.8, 1.6, -1.6]) {
			const p = { x: e.x + Math.cos(a + desvio) * 20, y: e.y, z: e.z + Math.sin(a + desvio) * 20 };
			if (!(await corpo.ir(p, { alcance: 4, cavar: false, empilhar: false, segundos: 6 }))) continue;
			await esperarAte(this.#ctx, 5000, async () => !(await corpo.navegacao()).ativa);
			await corpo.parar();
			return true;
		}
		await corpo.olhar({ x: e.x + Math.cos(a) * 8, y: e.y + 1.6, z: e.z + Math.sin(a) * 8 });
		await corpo.teclas({ frente: true, correr: true, pular: true });
		try {
			await this.#ctx.respirar(1500);
		} finally {
			await corpo.teclas({});
		}
		return true;
	}
}

/** Sobe três blocos empilhando sob os pés: de lá, quem só bate de perto não o alcança. */
async function subirColuna(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	const itens = contar(await corpo.inventario());
	if (BLOCOS_COMUNS.reduce((s, b) => s + (itens.get(b) ?? 0), 0) < 10) return false;
	const e = await corpo.estado();
	const p = pes(e);
	if (!(await corpo.blocos([2, 3, 4].map((y) => mais(p, 0, y, 0)))).every((b) => b.ar)) return false;
	await corpo.parar();
	if (!(await corpo.ir({ ...centro(p), y: p.y + 3 }, { alcance: 0.6, cavar: false, empilhar: true, segundos: 8 }))) return false;
	await esperarAte(ctx, 8_000, async () => !(await corpo.navegacao()).ativa);
	await corpo.parar();
	const subiu = (await corpo.estado()).y - e.y;
	ctx.registrar(`subi ${subiu.toFixed(0)} blocos para fugir`);
	return subiu >= 1.9;
}

export async function comer(ctx: Contexto): Promise<boolean> {
	const comida = melhorComida(await ctx.corpo.inventario());
	const { fome: antes } = await ctx.corpo.estado();
	// Carne crua espera a fornalha: comida na hora, enche três vezes menos, e ele passaria o dia caçando. Frango cru ainda envenena.
	if (!comida || (eCrua(comida.item) && antes > (comida.item === "chicken" ? 0 : 2))) return false;
	await ctx.corpo.parar();
	await ctx.corpo.fechar();
	await segurar(ctx, comida.item);
	await ctx.corpo.segurarUso(true);
	try {
		return await esperarAte(ctx, 3000, async () => (await ctx.corpo.estado()).fome > antes);
	} finally {
		await ctx.corpo.segurarUso(false);
	}
}

/** As células em volta de quem está de pé em `p`: quatro lados em duas alturas, teto e chão. */
export function paredes(p: Pos): Pos[] {
	const lados = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
	return [mais(p, 0, -1, 0), ...lados.map(([x, z]) => mais(p, x, 0, z)), ...lados.map(([x, z]) => mais(p, x, 1, z)), mais(p, 0, 2, 0)];
}

export async function estaFechado(ctx: Contexto): Promise<boolean> {
	return (await ctx.corpo.blocos(paredes(pes(await ctx.corpo.estado())))).every(temBloco);
}

/**
 * Cava três blocos para baixo e tampa. Em terreno firme as paredes já estão prontas, então é mais
 * rápido que erguer um abrigo e funciona em encosta, onde a parede não teria apoio.
 */
async function enterrar(ctx: Contexto, p: Pos, tampar: (onde: Pos) => Promise<boolean>): Promise<boolean> {
	const { corpo } = ctx;
	const fundo = [-1, -2, -3].map((y) => mais(p, 0, y, 0));
	const poco = await corpo.blocos(fundo, true);
	const emVolta = await corpo.blocos([mais(p, 0, -4, 0), ...fundo.flatMap((f) => [mais(f, 1, 0, 0), mais(f, -1, 0, 0), mais(f, 0, 0, 1), mais(f, 0, 0, -1)])]);
	if (!poco.every((b) => temBloco(b) && b.dureza >= 0 && b.dureza <= 2 && b.soltaItem !== false) || !emVolta.every(temBloco)) return false;
	for (const b of fundo) {
		if (!(await quebrar(ctx, b))) return false;
		// Só depois de pousar: no meio da queda a cabeça ainda ocupa o lugar da tampa.
		await esperarAte(ctx, 800, async () => {
			const e = await corpo.estado();
			return e.noChao && pes(e).y <= b.y;
		});
	}
	return await tampar(fundo[0]!) && estaFechado(ctx);
}

/** Abrigo de emergência: enterra-se ou, se o chão não deixar, fecha todos os lados com blocos comuns. */
export async function abrigar(ctx: Contexto): Promise<void> {
	const { corpo } = ctx;
	if (await estaFechado(ctx)) return;
	let p = pes(await corpo.estado());
	const itens = contar(await corpo.inventario());
	const material = BLOCOS_COMUNS.filter((b) => (itens.get(b) ?? 0) > 0).sort((a, b) => itens.get(b)! - itens.get(a)!);
	let postos = 0;
	const por = async (onde: Pos): Promise<boolean> => {
		if (await faltaAr(ctx)) throw new Falha("fiquei sem ar fechando o abrigo");
		if (temBloco((await corpo.blocos([onde]))[0])) return true;
		for (const b of material) {
			if ((contar(await corpo.inventario()).get(b) ?? 0) === 0) continue;
			if (await colocar(ctx, onde, b)) {
				postos++;
				return true;
			}
			// Com um monstro no lugar da parede o jogo recusa o bloco: um golpe o empurra para fora.
			const intruso = (await corpo.entidades(4, ["hostile"])).find((x) => noPlano(x, centro(onde)) < 1.2 && Math.abs(x.y - onde.y) < 2);
			if (!intruso) return false;
			await corpo.olhar({ x: intruso.x, y: intruso.y + 1, z: intruso.z });
			await corpo.atacar(intruso.uuid);
			await ctx.respirar(150);
			if (!(await colocar(ctx, onde, b))) return false;
			postos++;
			return true;
		}
		return false;
	};
	// No meio da célula o corpo não atrapalha a colocação.
	await corpo.parar();
	await centralizar(ctx, p);
	// Boiando não há onde se apoiar, e fechado na água ele se afoga.
	if (await cabecaNaAgua(ctx) || !(await esperarAte(ctx, 800, async () => (await corpo.estado()).noChao))) throw new Falha("aqui não dá para fechar um abrigo: não tenho pé");
	if (material.length > 0 && await enterrar(ctx, p, por)) {
		ctx.registrar(`abrigo cavado em ${texto(p)}`);
		return;
	}
	p = pes(await corpo.estado());
	const abertas = (await corpo.blocos(paredes(p))).filter((b) => !temBloco(b)).length;
	if (material.reduce((s, b) => s + itens.get(b)!, 0) < abertas + 1) throw new Falha("poucos blocos para um abrigo");
	const teto = mais(p, 0, 2, 0);
	// O lado de onde vem o perigo fecha primeiro.
	const perigo = (await corpo.entidades(16, ["hostile"]))[0];
	const ordem = perigo ? paredes(p).sort((a, b) => (a.y === teto.y ? 1 : 0) - (b.y === teto.y ? 1 : 0) || noPlano(centro(a), perigo) - noPlano(centro(b), perigo)) : paredes(p);
	for (let volta = 0; volta < 3; volta++) {
		const antes = postos;
		for (const celula of ordem) {
			if (celula.y === teto.y && !(await por(celula))) await por(mais(p, 1, 2, 0));
			if (!(await por(celula)) && celula.y === p.y) await por(mais(celula, 0, -1, 0));
		}
		// Na beira de uma copa ou de um barranco não há onde encostar bloco nenhum: insistir é ficar apanhando.
		if (await estaFechado(ctx)) {
			ctx.registrar(`abrigo fechado em ${texto(p)}`);
			return;
		}
		if (postos === antes) break;
	}
	throw new Falha("não consegui fechar o abrigo");
}

/**
 * Dentro do abrigo: come e espera a vida voltar e os monstros irem embora.
 * Devolve `false` se não há como se curar, porque a vida só volta com a fome quase cheia.
 */
export async function recuperar(ctx: Contexto, maximoMs = 80_000): Promise<boolean> {
	const inicio = Date.now();
	while (Date.now() - inicio < maximoMs) {
		const e = await ctx.corpo.estado();
		if (e.vida <= 0) throw new Morreu("morri no abrigo");
		if (!(await estaFechado(ctx)) || await faltaAr(ctx)) return true;
		const cercado = (await ctx.corpo.entidades(8, ["hostile"])).some((x) => !NEUTROS.has(x.tipo) && Math.abs(x.y - e.y) < 4);
		if (e.vida >= e.vidaMaxima - 3 && !cercado) return true;
		const semCura = e.fome < 18 && !(await comer(ctx));
		if (semCura && (!cercado || Date.now() - inicio > 15_000)) return false;
		await ctx.respirar(1000);
	}
	return true;
}

const DIA_MS = 20 * 60_000;
const ANOITECE_MS = 10.5 * 60_000;

/**
 * Lê a hora do mundo, que o golem-cliente informa, no máximo uma vez por minuto. Sem ele, só se sabe a hora
 * contando a partir de quando acordou em uma cama. `jaJa`: pergunta mesmo que tenha perguntado há pouco.
 */
export async function acertarRelogio(ctx: Contexto, jaJa = false): Promise<void> {
	if (!jaJa && Date.now() - (relogios.get(ctx.memoria) ?? 0) < 60_000) return;
	relogios.set(ctx.memoria, Date.now());
	try {
		const hora = await ctx.corpo.hora();
		if (hora !== undefined) ctx.memoria.guardar("amanheceu", Date.now() - hora * 50);
	} catch { /* sem a hora ele continua contando */ }
}
const relogios = new WeakMap<object, number>();

/** `undefined` quando ele não tem como saber. */
export function eNoite(ctx: Contexto, agora = Date.now()): boolean | undefined {
	const amanheceu = ctx.memoria.guardado<number>("amanheceu");
	return amanheceu === undefined ? undefined : (agora - amanheceu) % DIA_MS > ANOITECE_MS;
}

/** Quanto falta para anoitecer, em ms. Zero se já é noite; `undefined` quando ele não sabe a hora. */
export function faltaParaNoite(ctx: Contexto, agora = Date.now()): number | undefined {
	const amanheceu = ctx.memoria.guardado<number>("amanheceu");
	return amanheceu === undefined ? undefined : Math.max(0, ANOITECE_MS - ((agora - amanheceu) % DIA_MS));
}

/** Tenta dormir em uma cama próxima. O jogo só deixa à noite e sem monstros por perto. */
export async function dormirNaCama(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	const e = await corpo.estado();
	const cama = (await corpo.varrer(2)).pontos
		.filter((p) => p.id.endsWith("_bed"))
		.sort((a, b) => distancia(a, e) - distancia(b, e))[0];
	ctx.memoria.guardar("tentouDormir", Date.now());
	if (!cama || distancia(cama, e) > 24) return false;
	if (distancia(olhos(e), centro(cama)) > 3) await irPara(ctx, centro(cama), { alcance: 2 });
	await corpo.olhar(centro(cama));
	await corpo.usarEm(cama);
	// Deita a 0,6875 do bloco e assenta em 0,5625. Ao acordar, vai para o chão ao lado.
	const deitado = async () => {
		const p = await corpo.estado();
		return p.y - cama.y > 0.5 && p.y - cama.y < 0.75 && noPlano(p, centro(cama)) < 1.6;
	};
	if (!(await esperarAte(ctx, 1500, deitado))) {
		const p = await corpo.estado();
		ctx.registrar(`não deitou: estou em ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}, cama em ${texto(cama)}, no chão: ${p.noChao}`);
		return false;
	}
	ctx.registrar("dormindo");
	const acordou = await esperarAte(ctx, 30_000, async () => !(await deitado()));
	if (acordou) ctx.memoria.guardar("amanheceu", Date.now());
	return acordou;
}
