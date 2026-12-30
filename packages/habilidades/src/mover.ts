import type { Estado, OpcoesIr, Pos } from "@golem/corpo";
import { espreitar } from "./caverna.ts";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, pes, SemDescida, SemPicareta, SemSaida, texto } from "./contexto.ts";
import { arrumarBarra, espacoSemDesgaste } from "./inventario.ts";
import { quebrar, temBloco, vizinhos } from "./minerar.ts";
import { atravessarCercas } from "./cercas.ts";
import { descerDaCopa } from "./copa.ts";
import { sairDaAgua } from "./folego.ts";
import { descerCavando, subirCavando } from "./galeria.ts";
import { atalhoPeloColega, LONGE_A_PE, saidaPeloColega } from "./jogadores.ts";
import { indefesoNoEscuro } from "./noite.ts";
import { cruza, dentroDe, protegidas } from "./protegidas.ts";
import { beirada, Freio, QUEDA_QUE_DOI, rumoSeguro } from "./queda.ts";
import { semChegada } from "./chegada.ts";
import { levarBancada } from "./fabricar.ts";
import { refazerPicareta } from "./ferramenta.ts";
import { sairDoPoco } from "./poco.ts";
import { renteATocha } from "./tochas.ts";
import { abrirCanto, deitadoEm, levantar } from "./toca.ts";

/** O navegador da ponte procura até 12 mil células: perto disso é melhor ir por partes. */
const TRECHO = 40;
const TRECHO_VERTICAL = 10;

/** Altura do chão no meio de cada pedaço 16×16 já visto, para mirar trechos em lugares pisáveis. */
const superficie = new Map<string, number>();
export function lembrarSuperficie(dimensao: string, cx: number, cz: number, y: number): void {
	if (superficie.size > 20_000) superficie.clear();
	superficie.set(`${dimensao}:${cx},${cz}`, y);
}
export const alturaEm = (dimensao: string, p: { x: number; z: number }) =>
	superficie.get(`${dimensao}:${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}`);

/** Está de pé em algo mais baixo que um bloco, como neve acumulada ou meia laje. */
const emBlocoBaixo = (e: Estado) => e.noChao && e.y - Math.floor(e.y) > 0.2 && e.y - Math.floor(e.y) < 0.9;

/**
 * Percebe quem pula sem sair do lugar, olhando o corpo. O que o navegador informa não serve: ele dá um
 * passo por feito sem conferir a altura e, para quem escorregou para um buraco, diz que está cavando.
 */
export class PuloInutil {
	#de: Pos | undefined;
	#desde = 0;
	#noAr = 0;
	#chao = 0;

	/** Há quantos ms ele pula à toa. Zero se está andando, subindo, nadando ou cavando com os pés no chão. */
	ver(e: Estado, agora = Date.now()): number {
		if (!e.noChao) this.#chao = agora;
		// Entre um pulo e outro ele mal toca o chão. Ficou nele: está cavando ou pensando.
		const pousou = agora - this.#chao > 700;
		const saiu = pousou || !this.#de || noPlano(this.#de, e) > 0.8 || (e.noChao && Math.abs(e.y - this.#de.y) > 0.4)
			// Nenhum pulo passa de 1,25: mais que isso é uma escada de mão.
			|| Math.abs(e.y - this.#de.y) > 1.4;
		if (saiu || e.naAgua) {
			this.#de = { x: e.x, y: e.y, z: e.z };
			this.#desde = agora;
			this.#noAr = 0;
		} else if (!e.noChao) {
			this.#noAr++;
		}
		return this.#noAr >= 5 ? agora - this.#desde : 0;
	}
}

/** `comPicareta`: sem ela, chegar lá não adianta. */
type Ida = OpcoesIr & { prazo?: number; comPicareta?: boolean; /** Entre um trecho e outro: já dá para parar por aqui? */ basta?: (e: Estado) => Promise<boolean> };
const VER_PICARETA_MS = 2_000;

/** Espera o trajeto acabar. Devolve o motivo do fim; `reached` é sucesso, `picareta`, a última quebrou no caminho, e `degrau`, um pulo impossível; `escada`, caiu nos degraus, e `freio`, parou em um degrau do morro: é só pedir de novo. */
export async function aguardarTrajeto(ctx: Contexto, segundos: number, { trocarDeMao = true, espiar = false, freio = new Freio() } = {}): Promise<string> {
	const fim = Date.now() + segundos * 1000;
	let melhor = Infinity;
	let restante = Infinity;
	let progresso = Date.now();
	// O navegador só troca de item quando ganha velocidade. Com a mão livre, terra não gasta a picareta.
	const pilhas = await ctx.corpo.inventario();
	const livre = trocarDeMao ? espacoSemDesgaste(pilhas) : undefined;
	const tinha = pilhas.some((p) => p.item.endsWith("_pickaxe"));
	let conferiu = Date.now();
	let cavou = true;
	const pulo = new PuloInutil();
	for (;;) {
		if (await ctx.respirar(70)) return "reflexo";
		await espreitar(ctx);
		const [n, e] = await Promise.all([ctx.corpo.navegacao(), ctx.corpo.estado()]);
		if (!n.ativa) return n.estado;
		const cavando = n.movimento === "dig";
		if (cavou && !cavando && livre !== undefined) await ctx.corpo.selecionar(livre);
		cavou = cavando;
		if (cavando && tinha && Date.now() - conferiu > VER_PICARETA_MS) {
			conferiu = Date.now();
			if (!(await ctx.corpo.inventario()).some((p) => p.item.endsWith("_pickaxe"))) {
				await ctx.corpo.parar();
				return "picareta";
			}
		}
		if (n.restante < restante || n.distancia < melhor - 0.3 || cavando) {
			restante = Math.min(restante, n.restante);
			melhor = Math.min(melhor, n.distancia);
			progresso = Date.now();
		}
		if (espiar && !cavando && await ctx.oportunidades?.ver()) {
			await ctx.corpo.parar();
			return "oportunidade";
		}
		const parado = Date.now() - progresso;
		if (await freio.ver(ctx, e, n.movimento)) return "freio";
		// Se até aqui não subiu, não vai subir: é neve alta, que o navegador conta como bloco inteiro, ou uma parede de 2.
		if (pulo.ver(e) > 1500) {
			await ctx.corpo.parar();
			return "degrau";
		}
		if (parado > 1200 && !cavando && await soltarNaEscada(ctx)) return "escada";
		if (parado > 7000 || Date.now() > fim) {
			await ctx.corpo.parar();
			return "preso";
		}
	}
}

/**
 * Quem chega andando ao alto de uma escada de mão para com o calcanhar na borda dela, e o navegador fica
 * empurrando sem descer. Vai para o meio do vão até cair nos degraus. Devolve se caiu.
 */
export async function soltarNaEscada(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	const e = await corpo.estado();
	if (!e.noChao || Math.abs(e.y - Math.round(e.y)) > 0.05) return false;
	const p = pes(e);
	const [b] = await corpo.blocos([mais(p, 0, -1, 0)]);
	if (b?.id !== "ladder") return false;
	await corpo.parar();
	await corpo.olhar({ x: p.x + 0.5, y: p.y - 1, z: p.z + 0.5 });
	const caiu = async () => (await corpo.estado()).y < e.y - 0.1;
	try {
		// Agachado ele chega à beira sem passar dela; correndo, atravessaria o vão.
		await corpo.teclas({ frente: true, agachar: true });
		await ctx.respirar(350);
		for (let i = 0; i < 4; i++) {
			await corpo.teclas({ frente: true });
			await ctx.respirar(50);
			await corpo.teclas({});
			if (await esperarAte(ctx, 300, caiu)) return true;
		}
		return false;
	} finally {
		await corpo.teclas({});
	}
}

/** Espera os pés no chão. No alto de um pulo, o caminho sairia calculado de um bloco acima. */
async function assentar(ctx: Contexto): Promise<Estado> {
	let e = await ctx.corpo.estado();
	await esperarAte(ctx, 1_000, async () => {
		e = await ctx.corpo.estado();
		return e.noChao || e.naAgua;
	});
	return e;
}

/** Os dois pontos têm terra por cima? Onde ele nunca viu a superfície, conta que não. */
const porBaixoDaTerra = (dimensao: string, ps: readonly Pos[]) => ps.every((p) => { const s = alturaEm(dimensao, p); return s !== undefined && s - p.y > 8; });

/**
 * Pontos de passagem até o destino: direto primeiro, depois abrindo em leque para contornar.
 * `porBaixo`: o desvio continua embaixo da terra em vez de subir para a superfície.
 */
export function pontosDePassagem(e: Pos & { dimensao: string }, destino: Pos, alcance: number, tentativa: number, porBaixo = false): { p: Pos; alcance: number }[] {
	const h = noPlano(e, destino);
	const dy = destino.y - e.y;
	const saida: { p: Pos; alcance: number }[] = [];
	if (h <= TRECHO && Math.abs(dy) <= TRECHO_VERTICAL * 2) saida.push({ p: destino, alcance });
	const base = h < 1 ? tentativa * 1.7 : Math.atan2(destino.z - e.z, destino.x - e.x);
	// Descer ou subir pede uma escada: anda para o lado enquanto muda de altura.
	// Da superfície para a superfície, mesmo morro abaixo, vai-se por cima: cavando ele acabaria em cavernas.
	const naSuperficie = (p: Pos) => { const s = alturaEm(e.dimensao, p); return s !== undefined && Math.abs(s - p.y) <= 9; };
	const porCima = h > 12 && naSuperficie(e) && naSuperficie(destino);
	const vertical = !porCima && Math.abs(dy) > 6 && Math.abs(dy) > h * 0.5;
	// Um bloco para o lado a cada bloco de altura: mais em pé que isso não é escada, e o navegador não acha como cavar.
	const passo = vertical ? TRECHO_VERTICAL : Math.min(h * 0.7, TRECHO);
	const voltas = tentativa % 2 === 0 ? [0, 35, -35, 75, -75] : [0, -50, 50, -110, 110, 180];
	for (const fator of [1, 0.5]) {
		for (const graus of voltas) {
			const a = base + (graus * Math.PI) / 180;
			// A altura conhecida é a do meio de cada pedaço: em encosta, é lá que se mira.
			const meio = (n: number) => (porCima ? Math.floor(n / 16) * 16 + 8 : n);
			const x = meio(e.x + Math.cos(a) * passo * fator);
			const z = meio(e.z + Math.sin(a) * passo * fator);
			let y = e.y;
			if (vertical) {
				y += Math.sign(dy) * Math.min(Math.abs(dy), TRECHO_VERTICAL * fator);
			} else {
				const chao = alturaEm(e.dimensao, { x, z });
				y = chao !== undefined && !porBaixo && (porCima || (Math.abs(chao - e.y) <= 24 && Math.abs(dy) < 30)) ? chao : e.y + dy * ((passo * fator) / Math.max(h, 1));
			}
			saida.push({ p: { x, y, z }, alcance: vertical ? 2.5 : 5 });
		}
	}
	return saida;
}

/** Andando muito tempo, diz para onde: calado, quem olha de fora o toma por parado. */
const CALADO_MS = 45_000;

/** Menos que o tempo da vigia: assim ele desiste sabendo de onde não conseguiu chegar. */
const SEM_AVANCO_MS = 70_000;
/** Ao alcance de um trecho só, o navegador já procura todos os desvios de uma vez: não achando, insistir rende pouco. */
const SEM_AVANCO_PERTO_MS = 40_000;
/** Trechos seguidos que terminaram em outro lugar sem deixá-lo mais perto. */
const MAX_VOLTAS = 10;
const MAX_VOLTAS_PERTO = 4;
/** Dois pontos a menos que isto são o mesmo lugar. */
const MESMO_LUGAR = 7;

/** Um destino a que ele não chegou, e onde parou. */
interface Beco { dimensao: string; destino: Pos; onde: Pos; quando: number }
const becos = new WeakMap<object, Beco[]>();
const BECO_MS = 10 * 60_000;
/** Debaixo da terra, sem se aproximar por este tempo de um lugar mais alto, ele abre uma escada. */
const SUBIR_MS = 12_000;
const SOTERRADO = 5;
const MAX_BECOS = 3;
/** Quase ao lado e fora de alcance, como o fundo de um barranco: dar a volta nele uma vez basta para saber. */
const MAX_BECOS_PERTO = 2;
/** Perto e na mesma altura, a falha é de porta ou de degrau, não do caminho. */
const LONGE = 24;
const OUTRA_ALTURA = 8;
/** Escadas que ele abriu para baixo, e de cujo pé não chegou: voltou a subir ao mesmo lugar. */
const descidasVas = new WeakMap<object, { dimensao: string; de: Pos; ate: Pos; quando: number }[]>();
const MESMA_ESCADA = 4;
const eBeco = (onde: Pos, destino: Pos) => noPlano(onde, destino) > LONGE || Math.abs(onde.y - destino.y) > OUTRA_ALTURA;

/** Depois de sair de onde estava preso, os caminhos que falharam lá de dentro voltam a valer. */
export const esquecerBecos = (ctx: Pick<Contexto, "corpo">): void => void becos.delete(ctx.corpo);

const becosAte = (ctx: Contexto, e: Pos & { dimensao: string }, destino: Pos) => (becos.get(ctx.corpo) ?? [])
	.filter((b) => b.dimensao === e.dimensao && Date.now() - b.quando < BECO_MS && distancia(b.destino, destino) < 8 && noPlano(b.onde, e) < 64 && noCaminho(b.onde, e, destino) && !jaPassou(b, e));
/** Travou perto da reta que ele vai fazer agora. Vindo de outro lado o caminho é outro, e a volta seria à toa. */
function noCaminho(p: Pos, e: Pos, destino: Pos): boolean {
	const [dx, dz] = [destino.x - e.x, destino.z - e.z], l = dx * dx + dz * dz;
	const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - e.x) * dx + (p.z - e.z) * dz) / l));
	return Math.hypot(e.x + dx * t - p.x, e.z + dz * t - p.z) <= FORA_DA_RETA;
}
const FORA_DA_RETA = 20;
/** Quase no destino e fora de onde travou, como quem saiu do túnel e está na praça: aquele beco ficou para trás. */
const jaPassou = (b: Beco, e: Pos) => distancia(b.onde, e) > PERTO_DO_BECO && noPlano(e, b.destino) <= LONGE && Math.abs(e.y - b.destino.y) <= OUTRA_ALTURA;
const PERTO_DO_BECO = 8;

/**
 * Por onde contornar na tentativa `vez`: recua, abre para um lado e só então avança.
 * Um lado, depois o outro, depois os dois mais abertos. Sem recuar, ele não sairia de dentro de uma enseada.
 */
export function desvio(e: Pos & { dimensao: string }, destino: Pos, vez: number, porBaixo = false): Pos[] {
	const h = Math.max(1, noPlano(e, destino));
	const [dx, dz] = [(destino.x - e.x) / h, (destino.z - e.z) / h];
	const lado = vez % 2 === 1 ? 1 : -1;
	const [atras, abre] = vez <= 2 ? [20, 48] : [56, 80];
	return ([[-atras, 0], [-atras, abre], [Math.min(h / 2, 32), abre]] as const).map(([frente, l]) => {
		const p = { x: e.x + dx * frente - dz * l * lado, z: e.z + dz * frente + dx * l * lado };
		return { ...p, y: porBaixo ? e.y : alturaEm(e.dimensao, p) ?? e.y };
	});
}

/**
 * Vai até perto do destino, em trechos, refazendo o caminho quando algo muda.
 * O que não deu certo há pouco fica lembrado: a tentativa seguinte contorna, e depois de algumas ele desiste na hora.
 */
export async function irPara(ctx: Contexto, destino: Pos, o: Ida = {}): Promise<void> {
	try {
		await irAPe(ctx, destino, o);
	} catch (x) {
		if (!(x instanceof SemSaida) || !ctx.equipe?.colegas || !(await saidaPeloColega(ctx, destino))) throw x;
		await irAPe(ctx, destino, o);
	}
}

async function irAPe(ctx: Contexto, destino: Pos, o: Ida): Promise<void> {
	if (ctx.equipe?.colegas && noPlano(await ctx.corpo.estado(), destino) >= LONGE_A_PE) await atalhoPeloColega(ctx, destino);
	await levarBancada(ctx, destino);
	const e = await ctx.corpo.estado();
	const antes = becosAte(ctx, e, destino);
	/** O contorno sai do mesmo prazo: por fora dele, uma ida de 90 s levava quatro minutos. */
	const comecou = Date.now(), prazo = o.prazo ?? 300;
	const sobra = () => prazo - (Date.now() - comecou) / 1000;
	if (antes.length >= (noPlano(e, destino) > LONGE ? MAX_BECOS : MAX_BECOS_PERTO)) throw new SemSaida(`já tentei ${antes.length} caminhos até ${texto(destino)} e nenhum chega lá`);
	// Antes de dar a volta por longe: se o lugar é fechado, nenhuma volta serve.
	if (antes.length > 0 && await fechado(ctx, e, destino, o)) throw new SemSaida(`não há por onde chegar a ${texto(destino)}`);
	try {
		const voltas = antes.length === 0 ? [] : desvio(e, destino, antes.length, porBaixoDaTerra(e.dimensao, [e, destino]) && await indefesoNoEscuro(ctx));
		if (voltas.length > 0) ctx.registrar(`da outra vez não cheguei a ${texto(destino)}: contorno por ${voltas.map(texto).join(", ")}`);
		try {
			for (const p of voltas) await andarAte(ctx, p, { ...o, alcance: 10, prazo: Math.min(60, sobra() / 2) });
		} catch (x) {
			// Parou no meio do contorno, mas em outro lugar: dali o caminho direto pode servir.
			if (!(x instanceof SemSaida) || noPlano(await ctx.corpo.estado(), e) < 24) throw x;
		}
		await andarAte(ctx, destino, antes.length > 0 ? { ...o, prazo: Math.max(prazo / 3, sobra()) } : o);
		if (antes.length > 0) becos.set(ctx.corpo, becos.get(ctx.corpo)!.filter((b) => !antes.includes(b)));
	} catch (x) {
		const onde = await ctx.corpo.estado().catch(() => e);
		// Com a picareta na mão, o caminho deixa de ser beco.
		if (x instanceof SemSaida && !(x instanceof SemPicareta) && eBeco(onde, destino)) {
			const vivos = (becos.get(ctx.corpo) ?? []).filter((b) => Date.now() - b.quando < BECO_MS);
			becos.set(ctx.corpo, [...vivos, { dimensao: onde.dimensao, destino: { ...destino }, onde: { x: onde.x, y: onde.y, z: onde.z }, quando: Date.now() }]);
		}
		throw x;
	}
}

const fechado = (ctx: Contexto, e: Pos & { dimensao: string }, destino: Pos, o: OpcoesIr) =>
	semChegada(ctx, e, destino, { alcance: o.alcance ?? 2, cavar: o.cavar !== false, empilhar: o.empilhar !== false }, protegidas(ctx, e.dimensao));

async function andarAte(ctx: Contexto, destino: Pos, o: Ida): Promise<void> {
	const freio = new Freio();
	try {
		await andarFreando(ctx, destino, o, freio);
	} finally {
		await freio.soltar(ctx);
	}
}

async function andarFreando(ctx: Contexto, destino: Pos, o: Ida, freio: Freio): Promise<void> {
	const alcance = o.alcance ?? 2;
	let fim = Date.now() + (o.prazo ?? 300) * 1000;
	let falhas = 0;
	let espremido = 0;
	/** Os paredões já contados como caminho perdido. */
	let abismos = 0;
	let melhor = Infinity;
	let avancou = Date.now();
	let obras: ReturnType<typeof protegidas> | undefined;
	/** Onde um pulo não subiu da última vez. */
	let degrau: Pos | undefined;
	/** Aonde os trechos já o levaram desde que chegou mais perto. Voltar a um deles é andar em círculos. */
	let vistos: Pos[] = [];
	let voltas = 0;
	let conferiu = false;
	let subidas = 0;
	let descidas = 0;
	/** De onde ele já desceu cavando nesta ida. */
	const desceuDe: Pos[] = [];
	const vas = descidasVas.get(ctx.corpo) ?? [];
	let daPonta = false;
	let deBaixo = 0;
	let destampou = false;
	/** Trechos andados desde que chegou mais perto. */
	let trechos = 0;
	/** O último trecho ia direto ao destino: abrindo caminho na pedra, ele demora a se aproximar. */
	let direto = false;
	/** Quantas vezes não havia onde abrir a escada para baixo. */
	let ocos = 0;
	/** Faltou a picareta: ele ainda tenta chegar andando, e se não chega é isto que diz a quem pediu. */
	let semPicareta: SemPicareta | undefined;
	const semEla = (x: unknown): undefined => {
		if (!(x instanceof SemPicareta)) throw x;
		if (!semPicareta) ctx.registrar(`${x.message}; tento chegar andando`);
		semPicareta = x;
	};
	const semSaida = (motivo: string) => semPicareta ?? new SemSaida(motivo);
	let falou = Date.now();
	for (;;) {
		const e = await assentar(ctx);
		const falta = distancia(e, destino);
		/** Preso no alto de um morro, com o vazio em volta: desce por dentro dele, na direção de aonde vai. */
		const largar = async (motivo: string): Promise<void> => {
			const rumo = noPlano(e, destino), desce = Math.min(e.y - destino.y, 12);
			if (!daPonta && rumo >= 24 && desce > 3 && o.cavar !== false && !e.naAgua && Date.now() < fim && !protegidas(ctx, e.dimensao).some((c) => dentroDe(c, e, 3))) {
				daPonta = true;
				const pe = { x: Math.floor(e.x + (destino.x - e.x) / rumo * desce), y: Math.floor(e.y - desce), z: Math.floor(e.z + (destino.z - e.z) / rumo * desce) };
				ctx.registrar(`${motivo}: desço por dentro do morro, até ${texto(pe)}`);
				if (await descerCavando(ctx, pe).catch((x) => semEla(x) ?? false)) {
					falhas = voltas = 0;
					vistos = [];
					avancou = Date.now();
					return;
				}
			}
			throw semSaida(motivo);
		};
		if (Date.now() - falou > CALADO_MS) {
			falou = Date.now();
			ctx.registrar(`a caminho de ${texto(destino)}: estou em ${texto(e)}, faltam ${Math.round(falta)} blocos`);
		}
		if (falta <= alcance + (alcance < 1 ? 0.3 : 0.8) || await o.basta?.(e)) return;
		if (falta < melhor - 3) {
			melhor = falta;
			falhas = 0;
			voltas = 0;
			vistos = [];
			trechos = 0;
			avancou = Date.now();
		}
		const perto = noPlano(e, destino) <= TRECHO;
		if (!conferiu && perto && falhas + voltas > 0) {
			conferiu = true;
			if (await fechado(ctx, e, destino, o)) throw semSaida(`não há por onde chegar a ${texto(destino)}`);
		}
		// Vai e volta sem se aproximar: cada trecho dá certo, e o caminho inteiro não.
		if (Date.now() - avancou > (perto && !direto ? SEM_AVANCO_PERTO_MS : SEM_AVANCO_MS) || voltas >= (perto ? MAX_VOLTAS_PERTO : MAX_VOLTAS)) {
			await largar(`andando em círculos perto de ${texto(e)}, sem chegar a ${texto(destino)}`);
			continue;
		}
		if (Date.now() > fim) throw semSaida(`demorou demais para chegar a ${texto(destino)}`);
		if (falhas >= (semPicareta ? 4 : 6)) {
			await largar(`sem caminho de ${texto(e)} até ${texto(destino)}`);
			continue;
		}

		// No fundo de um túnel o navegador roda sem achar a saída: para cima, a escada é certa.
		if (subidas < 3 && (falhas >= 2 || Date.now() - avancou > SUBIR_MS) && o.cavar !== false && !e.naAgua && destino.y > e.y + 3 && (alturaEm(e.dimensao, e) ?? e.y) > e.y + SOTERRADO) {
			subidas++;
			ctx.registrar(`subo cavando de ${texto(e)} até ${texto(destino)}`);
			const degraus = Math.ceil(destino.y - e.y) + 1;
			const subiu = await subirCavando(ctx, degraus, destino).catch(semEla)
				// Fechado na pedra, sem ela nem sai dali para buscar madeira.
				?? (await semChegada(ctx, destino, e, { alcance: 0.5, cavar: false, empilhar: false }, []) && await subirCavando(ctx, degraus, destino, true));
			if (subiu) {
				falhas = 0;
				avancou = Date.now();
				continue;
			}
		}
		// Embaixo da própria obra, tudo para cima é piso dela, e perto dela não se cava: o último recurso era morrer.
		if (deBaixo < 2 && (falhas >= 1 || Date.now() - avancou > SUBIR_MS) && o.cavar !== false && !e.naAgua && destino.y > e.y + 1) {
			deBaixo++;
			if (await sairDeBaixo(ctx, e)) {
				falhas = 0;
				avancou = Date.now();
				continue;
			}
		}
		// Fechado no chão, e o caminho cruza uma obra: ali ele não cava, e daqui não há outra saída. Abre a dele, por cima.
		const teto = alturaEm(e.dimensao, e) ?? e.y;
		if (!destampou && falhas >= 1 && o.cavar !== false && !e.naAgua && teto > e.y + 1 && teto <= e.y + SOTERRADO && destino.y >= e.y - 1 && cruza(obras ??= protegidas(ctx, e.dimensao), e, destino)) {
			destampou = true;
			ctx.registrar(`fechado perto de uma obra: abro por cima, de ${texto(e)}`);
			await subirCavando(ctx, Math.ceil(teto - e.y) + 1, destino, true);
			falhas = 0;
			continue;
		}
		// Rodando por cima do minério, os trechos dão certo e ele não desce: depois de um tempo, cava.
		const rodando = descidas < 2 && (voltas >= 2 || trechos >= 3 && Date.now() - avancou > (direto ? 2 : 1) * SUBIR_MS) && (alturaEm(e.dimensao, destino) ?? destino.y) > destino.y + 1;
		if ((rodando || falhas >= 2 && falhas % 2 === 0) && o.cavar !== false && !e.naAgua && destino.y < e.y - 3 && noPlano(e, destino) < 24
			&& !vas.some((v) => v.dimensao === e.dimensao && Date.now() - v.quando < BECO_MS && distancia(v.de, e) < MESMA_ESCADA && distancia(v.ate, destino) < MESMA_ESCADA)) {
			// A escada que ele abriu daqui não o deixou chegar, e ele subiu de volta: outra igual acaba igual.
			if (desceuDe.some((p) => distancia(p, e) < MESMA_ESCADA)) {
				descidasVas.set(ctx.corpo, [...vas, { dimensao: e.dimensao, de: pes(e), ate: { ...destino }, quando: Date.now() }]);
				throw semSaida(`já desci cavando de ${texto(e)}, e do pé da escada não se chega a ${texto(destino)}`);
			}
			descidas++;
			// Em cima da própria obra não se abre escada: a descida começa do lado de fora.
			if (await sairDeCima(ctx, e, destino)) continue;
			ctx.registrar(`desço cavando de ${texto(e)} até ${texto(destino)}`);
			const desceu = await descerCavando(ctx, destino).catch((x) => semEla(x) ?? false);
			if (desceu) {
				desceuDe.push(pes(e));
				falhas = 0;
				voltas = 0;
				avancou = Date.now();
				continue;
			}
			// A um passo dali é a mesma gruta: rodar em volta dela não abre caminho.
			if (desceu === undefined && ++ocos >= 2) throw new SemDescida(`embaixo de ${texto(e)} não há chão firme para descer até ${texto(destino)}`);
		}
		if (falhas >= 2 && falhas % 2 === 0 && o.cavar !== false && e.naAgua && await sairDaAgua(ctx)) {
			falhas = 0;
			continue;
		}
		// Pelas folhas cada trecho dá certo e nenhum aproxima: não chega a contar como falha.
		if ((falhas >= 1 || Date.now() - avancou > 4_000) && o.cavar !== false && await descerDaCopa(ctx)) {
			falhas = 0;
			avancou = Date.now();
			continue;
		}
		// A um passo do lugar, mas no degrau ao lado: para o navegador já chegou, e um contorno o levaria embora.
		if (alcance < 1 && await darUmPasso(ctx, e, destino)) continue;
		if (await atravessarCercas(ctx, e, destino)) continue;
		// Ferramenta que quebrou no caminho: a reserva sai da mochila. O navegador só enxerga a barra.
		await arrumarBarra(ctx);
		await freio.preparar(ctx);
		let partiu = false;
		direto = false;
		// De uma mina para outra à noite, o contorno pela superfície é onde os monstros o acham.
		const porBaixo = porBaixoDaTerra(e.dimensao, [e, destino]) && await indefesoNoEscuro(ctx);
		// Destino enterrado e nenhuma picareta: o navegador abriria pedra com a mão, oito segundos cada. Quem desce é a escada, que confere isso.
		const naMao = o.cavar !== false && destino.y < e.y - 3 && (alturaEm(e.dimensao, destino) ?? destino.y) > destino.y + 1 && !(await ctx.corpo.inventario()).some((p) => p.item.endsWith("_pickaxe"));
		for (const c of pontosDePassagem(e, destino, alcance, falhas, porBaixo)) {
			const eDestino = distancia(c.p, destino) < 0.01;
			if (!eDestino && vistos.some((v) => distancia(v, c.p) < MESMO_LUGAR)) continue;
			// O mesmo limite de quem confere se chegou: com outro, ele pularia o próprio destino a um passo dele.
			if (distancia(e, c.p) <= c.alcance + (c.alcance < 1 ? 0.3 : 0.8)) continue;
			// Perto de uma construção ele contorna ou usa a porta: não abre buraco na parede de ninguém.
			const inteira = cruza(obras ??= protegidas(ctx, e.dimensao), e, c.p);
			const deDono = inteira && cruza(obras.filter((x) => x.dono), e, c.p);
			const como = { ...o, ...(inteira || naMao ? { cavar: false } : {}), ...(deDono ? { empilhar: false } : {}), alcance: c.alcance, segundos: 60 };
			// O navegador não sabe que a tocha cai com o bloco dela: rente a uma da vila, primeiro sem cavar.
			const rente = !inteira && o.cavar !== false && falhas === 0 && await renteATocha(ctx, e, c.p);
			if ((rente && await ctx.corpo.ir(c.p, { ...como, cavar: false })) || await ctx.corpo.ir(c.p, como)) {
				partiu = true;
				trechos++;
				direto = eDestino;
				break;
			}
			await ctx.respirar(10);
		}
		if (!partiu) {
			await freio.soltar(ctx);
			if (espremido < VEZES_ESPREMIDO && await darPassagem(ctx, destino, espremido++)) continue;
			falhas++;
			await desencalhar(ctx, destino, falhas);
			continue;
		}
		const motivo = await aguardarTrajeto(ctx, 60, { espiar: true, freio });
		await freio.soltar(ctx);
		if (!direto && (motivo === "reached" || motivo === "preso")) {
			const { x, y, z } = await ctx.corpo.estado();
			if (distancia({ x, y, z }, destino) > melhor - 3) {
				voltas++;
				vistos.push({ x: e.x, y: e.y, z: e.z }, { x, y, z });
			}
		}
		if (motivo === "reflexo") await ctx.corpo.parar();
		else if (motivo === "picareta") {
			// Com a mão, cada bloco de pedra leva 7 s, e o minério do fim do caminho não solta nada.
			if (await refazerPicareta(ctx)) ctx.registrar("a picareta acabou: fiz outra ali mesmo");
			else if (o.comPicareta) throw new Falha(`a picareta acabou no caminho até ${texto(destino)}`);
		} else if (motivo === "oportunidade") {
			const antes = Date.now();
			await ctx.oportunidades?.pegar();
			// O desvio não conta no prazo de quem estava andando.
			fim += Date.now() - antes;
			avancou += Date.now() - antes;
			melhor = Infinity;
		}
		else if (motivo === "degrau") {
			// Do chão o caminho costuma sair certo. No mesmo lugar outra vez, só cavando a subida.
			const aqui = await assentar(ctx);
			const deNovo = emBlocoBaixo(aqui) || (degrau !== undefined && distancia(degrau, aqui) < 2);
			degrau = aqui;
			if (deNovo && !(await subirDegrau(ctx, destino)) && ++falhas >= 2) await desencalhar(ctx, destino, falhas);
		} else if (motivo === "escada" || (motivo === "freio" && (freio.abismos < 2 || freio.abismos === abismos))) continue;
		else if (motivo !== "reached") {
			abismos = freio.abismos;
			if (espremido < VEZES_ESPREMIDO && await darPassagem(ctx, destino, espremido++)) continue;
			falhas++;
			if (falhas >= 2) await desencalhar(ctx, destino, falhas);
		} else if (distancia(await ctx.corpo.estado(), e) < 0.5) {
			falhas++;
		}
	}
}

/** No degrau vizinho ao destino, um bloco acima dele ou no mesmo piso: anda até o meio. Devolve se saiu do lugar. */
async function darUmPasso(ctx: Contexto, e: Estado, destino: Pos): Promise<boolean> {
	const { corpo } = ctx;
	const desce = e.y - destino.y;
	const longe = noPlano(e, destino);
	if (longe < 0.1 || longe > 1.3 || desce < -0.1 || desce > 1.1) return false;
	const alvo = pes(destino);
	if ((await corpo.blocos([alvo, mais(alvo, 0, 1, 0), mais(alvo, 0, 2, 0)])).some((b, i) => temBloco(b) && (i < 2 || desce > 0.5))) return false;
	await corpo.olhar({ x: destino.x, y: destino.y + 1, z: destino.z });
	await corpo.teclas({ frente: true });
	try {
		await esperarAte(ctx, 1_000, async () => {
			const a = await corpo.estado();
			return noPlano(a, destino) < 0.25 || a.y < e.y - 0.4;
		});
	} finally {
		await corpo.teclas({});
	}
	return distancia(await assentar(ctx), e) > 0.3;
}

/** Está em uma obra dele, ou encostado nela? Anda até fora da folga em que não se cava. Devolve se saiu. */
async function sairDeCima(ctx: Contexto, e: Estado, destino: Pos): Promise<boolean> {
	const minhas = protegidas(ctx, e.dimensao).filter((c) => !c.dono);
	const obra = minhas.find((c) => dentroDe(c, e, 3));
	if (!obra) return false;
	const { min, max } = obra;
	// Longe o bastante para a escada, virada para a obra, já passar por baixo da folga.
	const lados = [{ x: min.x - 11, z: e.z }, { x: max.x + 12, z: e.z }, { x: e.x, z: min.z - 11 }, { x: e.x, z: max.z + 12 }]
		.map((p) => ({ ...p, y: alturaEm(e.dimensao, p) ?? e.y })).filter((p) => !minhas.some((c) => dentroDe(c, p, 3)))
		.sort((a, b) => noPlano(a, e) + noPlano(a, destino) - noPlano(b, e) - noPlano(b, destino));
	for (const p of lados) {
		if (!(await ctx.corpo.ir(p, { alcance: 1.5, cavar: false, segundos: 30 }))) continue;
		await aguardarTrajeto(ctx, 30);
		if (!dentroDe(obra, await assentar(ctx), 3)) return true;
	}
	return false;
}

/** Fechado no chão embaixo de uma obra dele? Cava de lado até fora dela e sobe ali. Devolve se saiu. */
async function sairDeBaixo(ctx: Contexto, e: Estado): Promise<boolean> {
	const minhas = protegidas(ctx, e.dimensao).filter((c) => !c.dono);
	const obra = minhas.find((c) => e.y < c.min.y && c.min.y - e.y <= 8 && dentroDe(c, { ...e, y: c.min.y }, 2));
	if (!obra || (alturaEm(e.dimensao, e) ?? Infinity) <= e.y + 1) return false;
	const { min, max } = obra;
	// A escada sobe para longe da obra: o ponto de saída já fica fora da folga em que não se cava.
	const lados = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dz]) => ({ x: dx! < 0 ? min.x - 3.5 : dx! > 0 ? max.x + 4.5 : e.x, y: e.y, z: dz! < 0 ? min.z - 3.5 : dz! > 0 ? max.z + 4.5 : e.z, dx: dx!, dz: dz! }))
		.filter((p) => !minhas.some((c) => dentroDe(c, { ...p, y: c.min.y }, 2))).sort((a, b) => noPlano(a, e) - noPlano(b, e));
	for (const { dx, dz, ...p } of lados) {
		ctx.registrar(`estou embaixo da obra: saio de lado, por ${texto(p)}`);
		if (!(await ctx.corpo.ir(p, { alcance: 1, cavar: true, empilhar: false, segundos: 60 }))) continue;
		await aguardarTrajeto(ctx, 60);
		const fora = await assentar(ctx);
		if (dentroDe(obra, { ...fora, y: min.y }, 1)) continue;
		const longe = { x: p.x + dx * 12, y: min.y, z: p.z + dz * 12 };
		return fora.y >= min.y || await subirCavando(ctx, Math.ceil(min.y - fora.y) + 3, longe, true);
	}
	return false;
}

/** Acerta a posição no meio da célula, para o corpo não ocupar o lugar de um bloco vizinho. */
export async function centralizar(ctx: Contexto, celula: Pos): Promise<void> {
	const { corpo } = ctx;
	const meio = { x: Math.floor(celula.x) + 0.5, y: celula.y, z: Math.floor(celula.z) + 0.5 };
	if (noPlano(await corpo.estado(), meio) <= 0.18) return;
	await corpo.olhar({ ...meio, y: celula.y + 1 });
	await corpo.teclas({ frente: true, agachar: true });
	await esperarAte(ctx, 1200, async () => noPlano(await corpo.estado(), meio) <= 0.18);
	await corpo.teclas({});
}

/** Coisas que alguém, ou ele mesmo, pode ter posto ali. Nunca são quebradas só para abrir espaço. */
export const DE_ALGUEM = /planks|glass|door|chest|barrel|bed$|brick|wool|table|furnace|fence|stairs|slab|carpet|shulker|sign|lantern/;
const LADOS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

/** Cava um degrau na parede ao lado, o espaço do corpo acima dele, e sobe. */
async function subirDegrau(ctx: Contexto, destino: Pos): Promise<boolean> {
	const { corpo } = ctx;
	const e = await corpo.estado();
	const p = pes(e);
	const obras = protegidas(ctx, e.dimensao);
	for (const [dx, dz] of [...LADOS].sort((a, b) => noPlano(mais(p, a[0], 0, a[1]), destino) - noPlano(mais(p, b[0], 0, b[1]), destino))) {
		const pe = mais(p, dx, 0, dz);
		const [base, ...espaco] = await corpo.blocos([pe, mais(p, 0, 2, 0), mais(pe, 0, 2, 0), mais(pe, 0, 1, 0)], true);
		if (!temBloco(base)) continue;
		const fechados = espaco.filter((b) => b.altura > 0);
		if (fechados.some((b) => b.dureza < 0 || b.dureza > 5 || DE_ALGUEM.test(b.id) || obras.some((c) => dentroDe(c, b)))) continue;
		if ((await corpo.blocos(fechados.flatMap(vizinhos))).some((b) => b.id === "lava")) continue;
		let livre = true;
		for (const b of fechados) livre &&= await quebrar(ctx, b);
		if (!livre) continue;
		const meio = { x: pe.x + 0.5, y: pe.y + 1, z: pe.z + 0.5 };
		await corpo.olhar({ ...meio, y: pe.y + 2 });
		await corpo.teclas({ frente: true, pular: true });
		try {
			await esperarAte(ctx, 1500, async () => noPlano(await corpo.estado(), meio) < 0.3);
		} finally {
			await corpo.teclas({});
		}
		if (pes(await corpo.estado()).y > p.y) return true;
	}
	return false;
}

/** Mais que isto não é coluna, é o morro. */
const COLUNA = 40;
/** O navegador empilha terra até onde sabe e para no alto, com o vazio dos quatro lados: desce tirando o bloco de baixo, até haver chão ao lado. */
async function descerDaColuna(ctx: Contexto): Promise<void> {
	const { corpo } = ctx;
	const e = await assentar(ctx);
	const obras = protegidas(ctx, e.dimensao);
	for (let i = 0; i < COLUNA; i++) {
		const p = pes(await corpo.estado());
		const lados = await corpo.blocos(LADOS.flatMap(([x, z]) => [mais(p, x, 0, z), mais(p, x, -1, z), mais(p, x, -2, z)]));
		if (lados.some((b) => temBloco(b) || b.id === "water")) break;
		const [sob, apoio] = await corpo.blocos([mais(p, 0, -1, 0), mais(p, 0, -2, 0)]);
		if (!sob || !apoio || !temBloco(apoio) || sob.dureza < 0 || sob.dureza > 5 || DE_ALGUEM.test(sob.id) || obras.some((c) => dentroDe(c, sob))) break;
		if (i === 0) ctx.registrar(`no alto de uma coluna, sem chão em volta: desço por ela, de ${texto(e)}`);
		if (!(await quebrar(ctx, sob))) break;
		if (!(await esperarAte(ctx, 2_000, async () => { const n = await corpo.estado(); return n.noChao && pes(n).y < p.y; }))) break;
	}
}

const VEZES_ESPREMIDO = 6;
/**
 * Quatro chegando juntos à porta do dormitório travam uns nos outros, e cada um achava que não havia caminho. Espera um pouco,
 * cada um um tanto, para não recomeçarem juntos; se o colega está parado ali, passa por ele.
 */
async function darPassagem(ctx: Contexto, destino: Pos, vez: number): Promise<boolean> {
	const { corpo } = ctx, e = await corpo.estado();
	const colega = (await corpo.entidades(3, ["player"])).find((x) => noPlano(x, e) < 1.6 && Math.abs(x.y - e.y) < 1.5);
	if (!colega) return false;
	if (vez === 0) ctx.registrar(`há um colega no caminho, em ${texto(colega)}: espero a vez`);
	await ctx.respirar(300 + Math.random() * 1_200);
	if (vez % 2 === 0) return true;
	const agora = await corpo.estado(), ainda = (await corpo.entidades(3, ["player"])).some((x) => x.uuid === colega.uuid && noPlano(x, colega) < 0.4);
	if (!ainda || noPlano(destino, agora) < 0.5 || await beirada(ctx, agora, destino)) return true;
	await corpo.olhar({ x: destino.x, y: agora.y + 1.6, z: destino.z });
	await corpo.teclas({ frente: true, correr: true });
	try {
		await ctx.respirar(500);
	} finally {
		await corpo.teclas({});
	}
	return true;
}

/** O que alguém larga de passagem. Móvel da casa e bloco da obra, não. */
const LARGADO = /^(?:furnace|smoker|blast_furnace|crafting_table|cobblestone|cobbled_deepslate|dirt|coarse_dirt|gravel|sand|stone|andesite|diorite|granite|tuff|netherrack)$/;
const PORTA_PERTO = 7;
const naPorta = new WeakSet<object>();
/** Uma fornalha deixada bem na frente da porta trancou dois no dormitório: tira o que tampa a passagem. */
async function desimpedirPorta(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx, e = await corpo.estado(), p = pes(e), lado = 2 * PORTA_PERTO + 1;
	if (naPorta.has(ctx.memoria)) return false;
	const portas = (await corpo.blocos(Array.from({ length: lado * lado }, (_, i) => mais(p, i % lado - PORTA_PERTO, 0, Math.floor(i / lado) - PORTA_PERTO)))).filter((b) => b.id.endsWith("_door"));
	naPorta.add(ctx.memoria);
	try {
		for (const porta of portas.sort((a, b) => noPlano(a, e) - noPlano(b, e))) {
			const [dx, dz] = /facing=(?:east|west)/.test(porta.estado) ? [1, 0] : [0, 1];
			const lados = await corpo.blocos([1, -1].flatMap((s) => [mais(porta, dx! * s, 0, dz! * s), mais(porta, dx! * s, 1, dz! * s)]));
			const tampa = lados.filter((b) => temBloco(b) && LARGADO.test(b.id));
			if (tampa.length === 0) continue;
			ctx.registrar(`${tampa[0]!.id} na frente da porta em ${texto(porta)}: tiro dali`);
			// Do lado em que ele está, que é o outro.
			const s = Math.sign((e.x - porta.x - 0.5) * dx! + (e.z - porta.z - 0.5) * dz!) || 1, junto = mais(porta, dx! * s, 0, dz! * s);
			if (!tampa.some((b) => chave(b) === chave(junto))) await irPara(ctx, centro(junto), { alcance: 0.8, prazo: 10, cavar: false }).catch((x) => { if (!(x instanceof Falha)) throw x; });
			if (!porta.estado.includes("open=true") && !porta.id.startsWith("iron")) await corpo.usarEm(porta);
			await ctx.respirar(200);
			await refazerPicareta(ctx);
			let tirou = false;
			for (const b of tampa.sort((a, c) => c.y - a.y)) tirou = await quebrar(ctx, b) || tirou;
			if (tirou) return true;
		}
		return false;
	} finally {
		naPorta.delete(ctx.memoria);
	}
}

/**
 * Quando o navegador não acha saída: abre com as mãos a passagem para um lado e anda um bloco.
 * Resolve o que ele não sabe fazer, como quebrar a folha na altura da cabeça e descer de uma árvore.
 */
async function desencalhar(ctx: Contexto, destino: Pos, vez: number): Promise<void> {
	const { corpo } = ctx;
	const e = await corpo.estado();
	const p = pes(e);
	// Deitado, a meio bloco do chão, nada disto o move.
	const acima = e.y - Math.floor(e.y);
	const cama = acima > 0.5 && acima < 0.75 && (await corpo.varrer(1)).pontos.find((b) => b.id.endsWith("_bed") && noPlano(b, e) < 3);
	// Quem veio por `/tp` até um colega deitado cai em cima dele: a cama não é sua, e desarmá-la acordaria o outro.
	const deOutro = cama && (await corpo.entidades(3, ["player"])).some((x) => noPlano(x, e) < 0.8 && Math.abs(x.y - e.y) < 0.4);
	if (cama && !deOutro && await deitadoEm(ctx, cama)) {
		ctx.registrar("estou deitado: levanto antes de andar");
		return levantar(ctx, cama, e);
	}
	if (vez <= 2 && await desimpedirPorta(ctx)) return;
	// Com ela armada em volta do corpo, o navegador não acha por onde sair.
	if (acima < 0.1 && (await corpo.blocos([p]))[0]?.id.endsWith("_bed")) {
		ctx.registrar("estou dentro da cama: tiro-a para sair");
		return levantar(ctx, p, e);
	}
	const obras = protegidas(ctx, e.dimensao);
	const lados = [...LADOS].sort((a, b) => noPlano(mais(p, a[0], 0, a[1]), destino) - noPlano(mais(p, b[0], 0, b[1]), destino));
	for (let i = 0; i < lados.length; i++) {
		const [dx, dz] = lados[(i + vez - 1) % lados.length]!;
		const pe = mais(p, dx, 0, dz);
		const coluna = await corpo.blocos([pe, mais(pe, 0, 1, 0), mais(pe, 0, -1, 0), mais(pe, 0, -2, 0), mais(pe, 0, -3, 0), mais(pe, 0, -4, 0)]);
		const caminho = coluna.slice(0, 2);
		// Precisa haver chão, ou água, a uma queda que não machuca.
		if (coluna.some((b) => b.id === "lava") || !coluna.slice(2).some((b) => temBloco(b) || b.id === "water")) continue;
		// De cima de uma cama passa-se para a outra metade, ou para a do lado, sem abrir nada.
		const fechados = caminho.filter((b) => b.altura > (cama && b.y === p.y && b.id.endsWith("_bed") ? acima + 0.05 : 0));
		if (fechados.some((b) => b.dureza < 0 || b.dureza > 5 || DE_ALGUEM.test(b.id) || obras.some((c) => dentroDe(c, b)))) continue;
		if ((await corpo.blocos(fechados.flatMap(vizinhos))).some((b) => b.id === "lava")) continue;
		let livre = true;
		for (const b of [...fechados].reverse()) livre &&= await quebrar(ctx, b);
		if (!livre) continue;
		const meio = { x: pe.x + 0.5, y: e.y, z: pe.z + 0.5 };
		await corpo.olhar({ ...meio, y: e.y + 1.6 });
		await corpo.teclas({ frente: true });
		try {
			await esperarAte(ctx, 1200, async () => noPlano(await corpo.estado(), meio) < 0.3);
		} finally {
			await corpo.teclas({});
		}
		await ctx.respirar(400);
		if (noPlano(await corpo.estado(), e) > 0.6) return;
	}
	// Aqui só chega quem não achou lado nenhum que possa abrir à vontade: entre camas, ou num poço dentro de uma obra.
	if (vez >= 2 && (await abrirCanto(ctx) || await sairDoPoco(ctx, destino))) return;
	// Nada em volta para abrir: um pulo para longe da beirada onde o corpo pode ter ficado preso.
	const rumos = Array.from({ length: 8 }, (_, i) => vez * 2.4 + i * (Math.PI / 4));
	const a = await rumoSeguro(ctx, e, rumos) ?? await rumoSeguro(ctx, e, rumos, QUEDA_QUE_DOI);
	if (a === undefined) return descerDaColuna(ctx);
	await corpo.olhar({ x: e.x + Math.cos(a) * 5, y: e.y + 1.6, z: e.z + Math.sin(a) * 5 });
	await corpo.teclas({ frente: true, pular: true });
	try {
		await ctx.respirar(700);
	} finally {
		await corpo.teclas({});
	}
	await ctx.respirar(150);
}
