import type { Bloco, Entidade, Estado, Pilha, Pos } from "@golem/corpo";
import { embravecer, encostaNoQueMachuca, Golpes, hostil, MACHUCA, Perdas } from "./bravos.ts";
import { centro, chave, type Contexto, contar, distancia, esperarAte, Falha, mais, Morreu, noPlano, olhos, pes, texto } from "./contexto.ts";
import { abertoPerto, APAGA_A, ficaParaTras, forcaDoGolpe, passaA, PASSA_LONGE, Pavio, PAVIO_MS, rumosDeDesvio } from "./creeper.ts";
import { colocar } from "./fabricar.ts";
import { chegaEm, passosLivres } from "./fuga.ts";
import { cabecaNaAgua, faltaAr, tomarFolego } from "./folego.ts";
import { BLOCOS_COMUNS, comidaPronta, eCrua, melhorArma, melhorComida, segurar } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { centralizar, irPara } from "./mover.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { beirada, Freio, QUEDA_QUE_DOI, rumoSeguro } from "./queda.ts";
import { faltamCamas } from "./camas.ts";
import { emCasa, entrouAlguem, FOLGA_PARA_CAVAR, noiteAdentro, trabalharFechado } from "./subsolo.ts";
import { colegaAdiantado, colegaNaCama, quemEstaNaCama, refugioNoColega } from "./jogadores.ts";
import type { LugarDeDormir } from "./mutirao.ts";
import { SoDeDia } from "./noite.ts";
import { deitadoEm, largueiACama, levantar } from "./toca.ts";
import { levarParaLonge } from "./isca.ts";
import { cabeceiraDe, matarParaDormir, outraCamaLivre, quemImpede } from "./sono.ts";
import { comBando, marcarBando, SAQUEADORES } from "./saqueadores.ts";
import { armadurado } from "./vestir.ts";

/** Abaixo disto a vida não volta sozinha. */
const FOME_PARA_CURAR = 18;
const VIDA_CRITICA = 8;
const VIDA_COM_MUITOS = 12;
/** Com esta vida ele não segue viagem nem desce à mina: o próximo susto o mataria. */
export const VIDA_DE_PARAR = 6;
/** E só volta a andar com esta. */
const VIDA_DE_SEGUIR = 14;
/** Menos que o tempo parado que a vigia estranha. A cura inteira leva uns 40 s. */
const DESCANSO_MS = 70_000;
/** Se não deu para se curar, segue a vida por este tempo antes de parar de novo. */
const ENTRE_DESCANSOS_MS = 3 * 60_000;
/** Fechar o abrigo leva de 3 a 4 segundos, e um zumbi anda uns 3 blocos por segundo. */
const FOLGA_PARA_ABRIGO = 14;
const FOLGA_DO_ARQUEIRO = 20;
/** Daqui ele chega à cama antes de se enterrar. */
const QUASE_NA_CAMA = 16;
/** Chamado para o dormitório: abaixo disto passa a vez, e abaixo disto prefere desviar a brigar. */
const VIDA_DE_DESISTIR = 8;
const VIDA_DE_BRIGAR = 14;
/** Cavar pede quinze blocos de folga. */
const MONSTRO_NO_CAMINHO = 16;
/** Com esta vida, uma flecha ou duas acabam com ele: não anda a céu aberto perto de quem atira. */
const QUASE_MORTO = 6;
const ATIRADOR_PERTO = 48;
const ATIRADOR_RECENTE_MS = 3 * 60_000;
/** Para recomeçar pela cama só com a vida e a fome no fim: aí não há o que salvar. */
const VIDA_DE_RECOMECAR = 4;
const FOME_DE_RECOMECAR = 6;
const ESPERA_PELO_ARQUEIRO_MS = 90_000;
const TUNEL_DE_FUGA = 30;
const TUNEL_DE_FUGA_MS = 4 * 60_000;
/** Reserva de quem está fugindo. O nome do Golem vem com ela. */
export const APURO = "apuro:";
/** A besta alcança uns quinze blocos, e um bando inteiro vê a trinta: sai antes. */
const VE_BANDO = 64;
const SAIR_DO_BANDO = 40;
const LONGE_DO_BANDO = 56;
/** Batem só de perto e não escalam. O creeper fica de fora: explode embaixo da coluna. */
const SO_NO_CHAO = new Set(["zombie", "husk", "zombie_villager", "drowned", "slime", "zombified_piglin", "piglin_brute", "vindicator"]);
const ARQUEIROS = new Set(["skeleton", "stray", "bogged", "parched"]);
const BANDO_QUE_ATIRA = 3;
const PERTO_DA_URSA = 10;
const DE_LONGE = new Set(["skeleton", "stray", "bogged", "pillager", "witch", "parched"]);

/** A bruxa e o arqueiro só atacam de mais perto que isto. */
const LONGE_DA_MIRA = 16;

/** De mais perto que isto ele cuida do creeper: correndo de encontro a ele, são menos de dois segundos até acender. */
const VE_CREEPER = 9;
/** Antes de cavar, qualquer um que o esteja vendo: fechar-se leva quatro segundos, e ele anda oito blocos nesse tempo. */
const VE_CREEPER_NO_ESCURO = 14;
/** A explosão que o pega fugindo tira uns cinco. */
const VIDA_PARA_O_CREEPER = 12;
/** Mais golpes que isto e ele acende no meio: no soco seriam vinte. */
const GOLPES_NO_CREEPER = 7;
/** De armadura de ferro, a flecha tira pouco mais de um; o fogo e a fome, um por vez. */
const UMA_FLECHA = 1.05;
/** Outro inimigo a menos disto acertaria quem está de olho no creeper. */
const SO_NOS_DOIS = 10;
/** De mais perto que isto não dá tempo de andar: é bater já. */
const LONGE_PARA_LEVAR = 5.5;
/** Além disto o creeper esquece quem perseguia. */
const PERDE_DE_VISTA = 17;
/** Tantas fugas neste tempo, e o serviço espera outra hora. */
const DESPISTES = 3;
const DESPISTES_MS = 90_000;
/** Em linha reta, isto o tira do alcance antes de o pavio acabar. */
const PASSOS_DE_FUGA = 4;
const ENCURRALADO = 4.5;
const CERCO = 3;
const TEMPO_DE_ENTERRAR = 2.8;
/** Quem corre atrás dele a esta distância já o morde; os outros têm de estar mais longe do que `ADIANTADO`. */
const NO_ENCALCO = 4.5;
const ADIANTADO = 5;
const VIDA_PARA_O_ADIANTADO = 5;
const GOLPES_NO_ADIANTADO = 5;
/** Mais perto do que isto, o monstro que acompanha o creeper já alcança quem passa. */
const LONGE_DOS_OUTROS = 4;
/** Quem não está na briga fica daqui para fora: a explosão alcança seis blocos. */
const FORA_DA_EXPLOSAO = 7.5;
/** Um colega a menos disto pode ter acendido o mesmo creeper. */
const PERTO_DO_COLEGA = 14;

/** O que acontece sem pensar, no meio de qualquer tarefa: respirar, lutar, recuar e comer. */
export class Reflexos {
	readonly #ctx: Contexto;
	/** Alvos que ele não alcança, como um zumbi atrás da parede. */
	readonly #ignorar = new Map<string, { ate: number; vida: number }>();
	/** Creepers de que já se afastou ainda longe: atrás de uma parede, eles o fariam fugir sem parar. */
	readonly #evitados = new Map<string, number>();
	/** O último creeper com quem ficou frente a frente, e quanto falta para ele explodir. */
	#visto: { uuid: string; quando: number; pavio: Pavio } | undefined;
	/** Creepers que ele esperou e não vieram, do alto de uma pedra ou atrás de um tronco. */
	readonly #naoVem = new Map<string, number>();
	/** O último creeper por quem ele mudou de lugar antes da briga: uma vez basta. */
	#levado = "";
	#semCercoAte = 0;
	/** Quando fugiu de um creeper por estar sem arma. */
	#despistes: number[] = [];
	/** Onde estava no reflexo anterior: daí sai para que lado ele viaja. */
	#pegada: (Pos & { quando: number }) | undefined;
	readonly #golpes = new Golpes();
	readonly #perdas = new Perdas();
	/** Quantas vezes já fugiu com pouca vida. */
	recuos = 0;
	#ultima: { vida: number; quando: number } | undefined;
	#semComerAte = 0;
	#semAbrigoAte = 0;
	/** Quantas vezes fugiu desde o último abrigo que deu certo. */
	#fugas = 0;
	#semDescansoAte = 0;
	#avisouSemCura = -Infinity;
	#saiuAte = 0;
	/** Por que o serviço de agora não pode continuar onde estava. Quem o conduz lê e apaga. */
	largar: string | undefined;
	/** Volta à vida na cama, se lá for longe do perigo. Quem o conduz sabe se morrer custa algo neste mundo. */
	readonly #recomecar: ((de: Pos) => Promise<boolean>) | undefined;
	/** `/kill` nele mesmo, se ele renasce ao lado de `destino`. */
	readonly #paraCama: ((destino: Pos) => Promise<boolean>) | undefined;
	#atirador: (Pos & { tipo: string; quando: number }) | undefined;
	#olharAtirador = 0;
	#semSaidaAte = 0;
	/** Até quando não volta a atravessar a noite atrás da cama. */
	#desistiuDaCama = 0;
	#olharColega = 0;
	#olharBando = 0;
	#contouBando = 0;
	#socorro = false;
	#socorroAte = 0;
	readonly #chaveDoApuro = `${APURO}${Math.random().toString(36).slice(2)}`;
	#semCavarAte = 0;
	#morto = false;
	/** Onde renasceu: um buraco ali seria uma armadilha para a próxima vez. */
	#berco: Pos | undefined;
	/** Quem decide se ele pode largar o serviço para passar a noite debaixo da terra. Sem isto, nunca. */
	readonly #naTerra: (() => boolean | "cama" | LugarDeDormir) | undefined;
	/** Onde estava na última vez que olhou em volta: daí sai para que lado vai. */
	#passada: Pos | undefined;
	/** Creepers atrás da parede por quem já esperou. */
	readonly #esperados = new Map<string, number>();
	/** Com esta vida ou menos ele recua. Cai quando não há como se curar: esconder-se só adiaria o problema. */
	#limite = VIDA_CRITICA;

	constructor(ctx: Contexto, { noiteNaTerra, recomecar, paraCama }: { paraCama?: (destino: Pos) => Promise<boolean>; noiteNaTerra?: () => boolean | "cama" | LugarDeDormir; recomecar?: (de: Pos) => Promise<boolean> } = {}) {
		this.#ctx = ctx;
		this.#recomecar = recomecar;
		this.#paraCama = paraCama;
		this.#naTerra = noiteNaTerra;
	}

	readonly agir = async (): Promise<boolean> => {
		try {
			return await this.#agir();
		} catch (x) {
			if (x instanceof Morreu) {
				this.#morto = true;
				await deixarQuemMatou(this.#ctx).catch(() => undefined);
			}
			throw x;
		}
	};

	async #agir(): Promise<boolean> {
		const { corpo } = this.#ctx;
		const e = await corpo.estado();
		await this.#perdas.ver(this.#ctx, e);
		if (e.vida <= 0) {
			this.#morto = true;
			throw new Morreu("morri");
		}
		if (this.#morto) {
			this.#morto = false;
			this.#berco = pes(e);
			this.#semCavarAte = 0;
			this.#semAbrigoAte = 0;
		}
		if (e.vida > VIDA_CRITICA && this.#limite < VIDA_CRITICA) this.#limite = VIDA_CRITICA;
		if (await faltaAr(this.#ctx, e)) return this.#respirar();
		if (Date.now() - this.#perdas.ferido < 1_000 && await this.#desenterrar(e)) return true;
		if (Date.now() - this.#perdas.encostado < 1_000 && Date.now() > this.#saiuAte) {
			this.#saiuAte = Date.now() + 1_500;
			if (await this.#sairDoQueMachuca(e)) return true;
		}
		if (await this.#aoDormitorio(e)) return true;
		if (await this.#quaseMorto(e)) return true;
		if (await this.#fugirDoBando(e)) return true;
		if (await this.#ficarEmCasa(e)) return true;
		let inimigos = await this.#inimigos(e);
		if (await this.#cerco(e, inimigos)) return this.#recuar(e, inimigos);
		// Três batendo tiram a vida que falta antes de o abrigo fechar: com muitos, sai mais cedo.
		if (this.#limite >= VIDA_CRITICA) this.#limite = inimigos.filter((x) => x.distancia <= 8).length >= 3 ? VIDA_COM_MUITOS : VIDA_CRITICA;
		const chegando = inimigos.find((x) => x.tipo === "creeper" && x.distancia <= 7);
		const tunel = chegando ? await this.#creeperNoTunel(e, chegando) : "corre";
		if (tunel === "feito") return true;
		if (tunel === "ignora") inimigos = inimigos.filter((x) => x !== chegando);
		const bomba = tunel === "ignora" ? undefined : await this.#cuidarDoCreeper(e, inimigos);
		if (typeof bomba === "boolean") return bomba;
		// Quem não o vê não acende. Fugir de quem está atrás do tronco só o levaria para longe do serviço.
		const atento = bomba === "escondido" ? inimigos.filter((x) => x.tipo !== "creeper" || x.distancia < 3) : inimigos;
		const perto = atento.filter((x) => x.distancia <= 4.5);
		// O creeper acende a três blocos e mata de uma vez quem está sem armadura: a hora de sair é antes.
		const vindo = atento.find((x) => x.tipo === "creeper" && x.distancia > 4.5 && x.distancia <= 7 && Math.abs(x.y - e.y) < 3 && (this.#evitados.get(x.uuid) ?? 0) < Date.now());
		if (vindo) this.#evitados.set(vindo.uuid, Date.now() + 20_000);
		const apanhou = this.#ultima !== undefined && Date.now() - this.#ultima.quando < 2_000 && this.#ultima.vida - e.vida > UMA_FLECHA;
		this.#ultima = { vida: e.vida, quando: Date.now() };
		// Com alguns segundos de folga, o chão esconde melhor que a corrida: três blocos de terra e a tampa levam uns quatro.
		if (inimigos.length > 0 && !inimigos.some((x) => x.distancia < FOLGA_PARA_CAVAR) && await this.#entrarNoChao(e, true)) return true;
		const passo = await this.#passarAoLargo(e, inimigos);
		if (passo === "desviou") return true;
		if (passo === "briga" && (vindo || perto.length > 0 || await this.#noAlvo(e, inimigos, apanhou))) {
			await corpo.parar();
			await corpo.fechar();
			const pilhas = await corpo.inventario();
			const vale = this.#valeMatar(e, inimigos, melhorArma(pilhas) !== undefined);
			if (e.vida <= this.#limite && !vale) return this.#recuar(e, inimigos);
			if (!vale && this.#temParaOndeIr() && !contaFecha(e, inimigos, armaOuFerramenta(pilhas)?.item, await corpo.vestido())) return this.#recuar(e, inimigos);
			const creeper = perto.find((x) => x.tipo === "creeper") ?? vindo;
			if (creeper) return this.#afastar(e, [creeper]);
			return this.#lutar();
		}
		// Com um creeper chegando, os quatro segundos de cavar são os que faltam para ele explodir em cima.
		const creeperVem = inimigos.find((x) => x.tipo === "creeper" && (this.#naoVem.get(x.uuid) ?? 0) < Date.now());
		// Sumiu há pouco atrás de um tronco: continua vindo.
		const seguido = creeperVem !== undefined && this.#visto?.uuid === creeperVem.uuid && Date.now() - this.#visto.quando < 5_000;
		if (!seguido && !(creeperVem && await seVeem(this.#ctx, creeperVem, e)) && await this.#entrarNoChao(e)) return true;
		const comFome = e.fome <= 14 || (e.vida < e.vidaMaxima - 3 && e.fome < 19);
		if (comFome && Date.now() > this.#semComerAte && !inimigos.some((x) => x.distancia < 8)) {
			if (await comer(this.#ctx)) return true;
			this.#semComerAte = Date.now() + 15_000;
		}
		if (e.vida <= VIDA_DE_PARAR && Date.now() > this.#semDescansoAte && inimigos.length === 0) return this.#descansar(e);
		return false;
	}

	/**
	 * Quase morto, sem comida que o cure, e quem atira de longe foi visto há pouco: a pé ele não chega a lugar nenhum.
	 * Recomeça pela cama, vai para o lado de um colega ou cava por baixo até longe dali.
	 */
	async #quaseMorto(e: Estado): Promise<boolean> {
		const agora = Date.now();
		if (e.vida > QUASE_MORTO || e.dimensao !== "overworld") return false;
		const { corpo } = this.#ctx;
		if (agora >= this.#olharAtirador) {
			this.#olharAtirador = agora + 1_000;
			const [visto] = (await corpo.entidades(ATIRADOR_PERTO, ["hostile"])).filter((x) => DE_LONGE.has(x.tipo) && Math.abs(x.y - e.y) < 24 && (x.vida ?? 1) > 0);
			if (visto) this.#atirador = { x: visto.x, y: visto.y, z: visto.z, tipo: visto.tipo, quando: agora };
		}
		const a = this.#atirador;
		if (!a || agora - a.quando > ATIRADOR_RECENTE_MS || noPlano(a, e) > ATIRADOR_PERTO || agora < this.#semSaidaAte) return false;
		// Com o que comer, ou já de barriga cheia, fechado ele se cura: isso é dos outros reflexos.
		if (e.fome >= FOME_PARA_CURAR || (await corpo.inventario()).some((p) => comidaPronta(p.item)) || await armadurado(this.#ctx)) return false;
		await acertarRelogio(this.#ctx);
		const fechado = await estaFechado(this.#ctx);
		// Um deles ali dentro é briga; e de noite, já fechado, basta esperar quieto.
		if (fechado && (eNoite(this.#ctx) === true || (await corpo.entidades(5, ["hostile"])).some((x) => dentroComEle(x, e)))) return false;
		if (e.vida <= VIDA_DE_RECOMECAR && e.fome <= FOME_DE_RECOMECAR && await this.#recomecar?.(a)) throw new Morreu("recomecei pela cama");
		if (await refugioNoColega(this.#ctx, a)) {
			this.recuos++;
			this.#atirador = undefined;
			// Do lado do colega, o que falta é comer: cavar outro túnel dali só gastaria a fome.
			this.#semSaidaAte = Date.now() + 45_000;
			this.largar = `fugi de ${a.tipo} para o lado de um colega`;
			return true;
		}
		// O túnel só começa com ele já fechado: até lá, quem cuida é o recuo.
		if (!fechado) {
			if (noPlano(a, e) < FOLGA_PARA_CAVAR || !e.noChao || protegidas(this.#ctx, e.dimensao).some((c) => dentroDe(c, e, 2))) return false;
			await corpo.parar();
			await corpo.fechar();
			try {
				await abrigar(this.#ctx);
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				this.#ctx.registrar(x.message);
				this.#semSaidaAte = Date.now() + 10_000;
				return false;
			}
		}
		this.#ctx.registrar(`só ${e.vida.toFixed(0)} de vida, nada para comer e ${a.tipo} por perto: cavo para longe antes de subir`);
		const saiu = await corpo.estado();
		const fim = Date.now() + TUNEL_DE_FUGA_MS;
		const cavou = await trabalharFechado(this.#ctx, { perdas: this.#perdas, calado: true, fugirDe: a, pode: (x) => noPlano(x, saiu) >= TUNEL_DE_FUGA || Date.now() > fim });
		const chegou = noPlano(await corpo.estado(), saiu);
		this.#ctx.registrar(`cavei ${Math.round(chegou)} blocos para longe`);
		if (chegou >= TUNEL_DE_FUGA) this.#atirador = undefined;
		else if (!cavou || chegou < 4) this.#semSaidaAte = Date.now() + 15_000;
		return true;
	}

	/** Três ou mais vindo, e a briga não fecha: enquanto o anel está longe ainda dá para sumir no chão; fechado, não há por onde sair. */
	async #cerco(e: Estado, inimigos: readonly Entidade[]): Promise<boolean> {
		if (inimigos.length < CERCO || Date.now() < this.#semCercoAte || e.naAgua || await armadurado(this.#ctx) || await estaFechado(this.#ctx)) return false;
		const vistos = await Promise.all(inimigos.map((x) => naMira(this.#ctx, x, e)));
		if (vistos.filter(Boolean).length < CERCO) return false;
		const arma = armaOuFerramenta(await this.#ctx.corpo.inventario());
		// A conta só olha quem já está perto; aqui o que importa é quando todos chegarem.
		if (contaFecha(e, inimigos.map((x) => ({ ...x, distancia: Math.min(x.distancia, 8) })), arma?.item, await this.#ctx.corpo.vestido())) return false;
		this.#semCercoAte = Date.now() + 3_000;
		return true;
	}

	/** Já no dormitório, quem bate na parede do lado de fora não o tira de lá. */
	async #ficarEmCasa(e: Estado): Promise<boolean> {
		if (this.#naTerra?.() !== true || !(await emCasa(this.#ctx, e))) return false;
		await acertarRelogio(this.#ctx);
		if (eNoite(this.#ctx) !== true || await armadurado(this.#ctx) || await entrouAlguem(this.#ctx, e)) return false;
		return noiteAdentro(this.#ctx, e, { perdas: this.#perdas });
	}

	/** Dois ou mais saqueadores à vista: conta à equipe, e sem a armadura inteira sai antes da primeira flecha. */
	async #fugirDoBando(e: Estado): Promise<boolean> {
		const agora = Date.now();
		if (e.dimensao !== "overworld" || agora < this.#olharBando) return false;
		this.#olharBando = agora + 1_000;
		const { corpo } = this.#ctx;
		const ver = async () => (await corpo.entidades(VE_BANDO, ["hostile"])).filter((x) => SAQUEADORES.has(x.tipo) && (x.vida ?? 1) > 0);
		let bando = await ver();
		if (bando.length < 2) return this.#acalmou(e, bando.length);
		const meio = { x: bando.reduce((s, b) => s + b.x, 0) / bando.length, y: bando[0]!.y, z: bando.reduce((s, b) => s + b.z, 0) / bando.length, dimensao: e.dimensao };
		if (!comBando(this.#ctx, meio) || agora > this.#contouBando) {
			this.#contouBando = agora + 60_000;
			marcarBando(this.#ctx, meio);
		}
		if (bando[0]!.distancia > SAIR_DO_BANDO || await armadurado(this.#ctx) || await estaFechado(this.#ctx)) return false;
		this.recuos++;
		this.largar = `${bando.length} saqueadores a ${Math.round(bando[0]!.distancia)} blocos`;
		this.#ctx.registrar(`${this.largar}, e estou sem armadura: saio já daqui`);
		this.#pedirSocorro();
		await corpo.fechar();
		let presos = 0;
		for (let i = 0; i < 10; i++) {
			const aqui = await corpo.estado();
			if (aqui.vida <= 0) throw new Morreu("morri fugindo dos saqueadores");
			if (await faltaAr(this.#ctx, aqui)) return this.#respirar();
			bando = await ver();
			if (bando.length === 0 || bando[0]!.distancia > LONGE_DO_BANDO) break;
			await this.#afastar(aqui, bando, presos);
			presos = noPlano(aqui, await corpo.estado()) < 2 ? presos + 1 : 0;
			// Encurralado, correr contra a parede não adianta: os outros reflexos cuidam.
			if (presos > 2) break;
		}
		this.#olharBando = Date.now() + (presos > 2 ? 8_000 : 1_000);
		return true;
	}

	#acalmou(e: Estado, vistos: number): false {
		if (this.#socorro && vistos === 0 && Date.now() > this.#socorroAte && e.vida > VIDA_CRITICA) {
			this.#socorro = false;
			this.#ctx.equipe?.soltar(this.#chaveDoApuro);
		}
		return false;
	}

	/** Enquanto isto está de pé, ninguém da equipe vem de /tp para o lado dele. */
	#pedirSocorro(): void {
		this.#socorro = true;
		this.#socorroAte = Date.now() + 10_000;
		this.#ctx.equipe?.pegar(this.#chaveDoApuro);
	}

	/**
	 * Chamado para o dormitório, e com monstro no caminho: vai de `/tp` até quem está lá ou bem mais perto. Sem ninguém assim, segue,
	 * desvia ou luta; só desiste muito ferido.
	 */
	async #aoDormitorio(e: Estado): Promise<boolean> {
		const lugar = this.#naTerra?.();
		if (typeof lugar !== "object" || distancia(lugar.cama, e) <= QUASE_NA_CAMA) return false;
		const { corpo } = this.#ctx, ferido = e.vida < VIDA_DE_DESISTIR;
		const deles = (await corpo.entidades(ferido ? MONSTRO_NO_CAMINHO * 2 : MONSTRO_NO_CAMINHO, ["hostile"])).filter((x) => hostil(corpo, x) && Math.abs(x.y - e.y) < 8);
		if (deles.length === 0) return false;
		await acertarRelogio(this.#ctx);
		if (eNoite(this.#ctx) !== true || await armadurado(this.#ctx)) return false;
		if (Date.now() >= this.#olharColega) {
			this.#olharColega = Date.now() + 5_000;
			if (await colegaNaCama(this.#ctx, lugar.cama)) return true;
			// Quem ainda vai buscar camas num baú teria de voltar por elas.
			const naMao = (await corpo.inventario()).reduce((s, p) => s + (p.item.endsWith("_bed") ? p.quantidade : 0), 0);
			if (naMao >= lugar.armar.length && await colegaAdiantado(this.#ctx, lugar.cama)) return true;
		}
		// Quem já dorme lá renasce inteiro, ao lado da cama.
		if (await this.#paraCama?.(lugar.cama)) throw new Morreu("fui para a cama pelo atalho");
		// A tarefa volta ao chefe, que manda outro; sem ela, a regra da noite o fecha no chão.
		if (ferido) throw new SoDeDia(`fiquei com ${e.vida.toFixed(0)} de vida e há ${deles[0]!.tipo} por perto, a ${Math.round(distancia(lugar.cama, e))} blocos do dormitório: não chego lá`);
		return false;
	}

	/** Indo para a cama, o primeiro monstro no caminho encerra a viagem: fecha-se ali e só tenta outra vez quando clarear. */
	async #largarACama(e: Estado, lugar?: LugarDeDormir): Promise<boolean> {
		const { corpo, memoria } = this.#ctx;
		// A do dormitório só vira a dele quando ele chega lá.
		const cama = lugar?.cama ?? memoria.guardado<Pos | null>("cama");
		if (cama && distancia(cama, e) <= QUASE_NA_CAMA) return false;
		if (lugar && quemEstaNaCama(this.#ctx, lugar.cama, e.dimensao)) return false;
		if (Date.now() < this.#desistiuDaCama) return true;
		if (!(await corpo.entidades(MONSTRO_NO_CAMINHO, ["hostile"])).some((x) => hostil(corpo, x) && Math.abs(x.y - e.y) < 8)) return false;
		await acertarRelogio(this.#ctx);
		if (eNoite(this.#ctx) !== true || await armadurado(this.#ctx)) return false;
		// Um colega já deitado ao lado dela encurta a viagem, e a noite de todos só passa com este também na cama.
		if (cama && await colegaNaCama(this.#ctx, cama)) return false;
		// Fechado no buraco ele estraga a noite de todos: a cama fica a segundos daqui.
		if (cama && await this.#paraCama?.(cama)) throw new Morreu("fui para a cama pelo atalho");
		this.#desistiuDaCama = Date.now() + (faltaClarear(this.#ctx) ?? 0);
		this.#ctx.registrar("monstro no caminho e a cama ainda longe: fecho-me aqui e só tento de novo quando clarear");
		return true;
	}

	/** De noite e sem a armadura inteira, a superfície é onde ele morre: qualquer serviço espera debaixo da terra. */
	async #entrarNoChao(e: Estado, aVista = false): Promise<boolean> {
		const naTerra = this.#naTerra?.();
		if (!naTerra || Date.now() < this.#semCavarAte) return false;
		const chamado = typeof naTerra === "object" ? naTerra : undefined;
		// De quem leva as camas depende a noite de todos: a descoberto, mas a caminho.
		if (chamado && (!chamado.junto || chamado.armar.length > 1)) return false;
		if ((chamado || naTerra === "cama") && !(await this.#largarACama(e, chamado))) return false;
		await acertarRelogio(this.#ctx);
		if (eNoite(this.#ctx) !== true || !e.noChao && !e.naAgua || await armadurado(this.#ctx)) return false;
		// Com cama ao pé, a noite acaba em segundos se todos deitarem: dá esse tempo antes de sumir no chão. Faltando a de alguém, não acaba.
		if (naTerra === true && faltamCamas(this.#ctx, e.dimensao) === 0 && (noiteHa(this.#ctx) ?? Infinity) < ESPERA_PELA_CAMA_MS && !(await emCasa(this.#ctx, e)) && await temCama(this.#ctx, e)) return false;
		try {
			if (await noiteAdentro(this.#ctx, e, { perdas: this.#perdas, aVista, longeDe: this.#berco })) return true;
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			this.#ctx.registrar(x.message);
		}
		this.#semCavarAte = Date.now() + (aVista ? 3_000 : 15_000);
		return false;
	}


	/** O cascalho que caiu em cima dele o sufoca em dez segundos, e descer só o faz cair junto: abre onde está a cabeça até parar de vir. */
	async #desenterrar(e: Estado): Promise<boolean> {
		const { corpo } = this.#ctx, cabeca = { ...pes(e), y: Math.floor(e.y + 1.62) };
		for (let vez = 0; vez < 8; vez++) {
			const [b] = await corpo.blocos([cabeca]);
			if (!b || b.ar || b.altura < 1) return vez > 0;
			if (vez === 0) {
				this.#ctx.registrar(`${b.id} caiu na minha cabeça: abro`);
				await corpo.parar();
				await corpo.fechar();
			}
			if (!(await quebrar(this.#ctx, cabeca))) return false;
			// O de cima leva um instante para cair no lugar.
			await this.#ctx.respirar(250);
		}
		return true;
	}

	/** Fogo, cacto, magma: parado encostado neles ele perde a vida inteira em vinte segundos. Vai para o chão seguro mais perto. */
	async #sairDoQueMachuca(e: Estado): Promise<boolean> {
		const { corpo } = this.#ctx;
		const p = pes(e);
		const volta: Pos[] = [];
		for (let x = -4; x <= 4; x++) for (let y = -2; y <= 3; y++) for (let z = -4; z <= 4; z++) volta.push(mais(p, x, y, z));
		const vistos = new Map((await corpo.blocos(volta)).map((b) => [chave(b), b]));
		const ver = (c: Pos) => vistos.get(chave(c));
		const livre = (c: Pos) => { const b = ver(c); return b !== undefined && b.altura === 0 && !MACHUCA.test(b.id) && b.id !== "water"; };
		const serve = (c: Pos) => temBloco(ver(mais(c, 0, -1, 0))) && !MACHUCA.test(ver(mais(c, 0, -1, 0))!.id) && livre(c) && livre(mais(c, 0, 1, 0))
			&& [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, z]) => [0, 1].every((y) => !MACHUCA.test(ver(mais(c, x!, y, z!))?.id ?? "")));
		const [la] = volta.filter((c) => Math.abs(c.y - p.y) <= 1 && serve(c)).sort((a, b) => distancia(centro(a), e) - distancia(centro(b), e));
		if (!la) return false;
		await corpo.parar();
		await corpo.fechar();
		this.#ctx.registrar(`saio do que me machuca, para ${texto(la)}`);
		const longe = async () => noPlano(await corpo.estado(), centro(la)) < 0.5;
		if (await corpo.ir({ ...centro(la), y: la.y }, { alcance: 0.6, cavar: false, empilhar: false, segundos: 4 })) await esperarAte(this.#ctx, 2_500, async () => !(await corpo.navegacao()).ativa);
		if (!(await longe())) {
			// Sem caminho, ou o navegador recusou a partida: vai em linha reta.
			await corpo.olhar({ ...centro(la), y: la.y + 1.6 });
			await corpo.teclas({ frente: true, pular: la.y > p.y });
			await esperarAte(this.#ctx, 1_200, longe);
			await corpo.teclas({});
		}
		return true;
	}

	/** Quase sem vida, no meio de qualquer tarefa: para, fecha-se e espera a vida voltar. Sem ter como se curar, não adianta esperar. */
	async #descansar(e: Estado): Promise<boolean> {
		const { corpo } = this.#ctx;
		if (!e.noChao || e.naAgua || await encostaNoQueMachuca(this.#ctx, e)) return false;
		const comida = melhorComida(await corpo.inventario());
		if (e.fome < FOME_PARA_CURAR && (!comida || eCrua(comida.item))) {
			// Pode achar comida logo em seguida: aí sim vale parar.
			this.#semDescansoAte = Date.now() + 10_000;
			if (Date.now() < this.#avisouSemCura + ENTRE_DESCANSOS_MS) return false;
			this.#avisouSemCura = Date.now();
			this.#ctx.registrar(`só ${e.vida.toFixed(0)} de vida e nada para comer: parado eu não me curo`);
			return false;
		}
		this.#perdas.dizer(this.#ctx);
		this.#ctx.registrar(`só ${e.vida.toFixed(0)} de vida: me recupero antes de seguir`);
		await corpo.parar();
		await corpo.fechar();
		// Dentro de uma obra o abrigo abriria um buraco no piso.
		if (!protegidas(this.#ctx, e.dimensao).some((c) => dentroDe(c, e, 2))) {
			await abrigar(this.#ctx).catch((x: unknown) => {
				if (!(x instanceof Falha)) throw x;
				this.#ctx.registrar(`descanso sem abrigo: ${x.message}`);
			});
		}
		let maior = 0;
		for (const fim = Date.now() + DESCANSO_MS; Date.now() < fim; await this.#ctx.respirar(1000)) {
			const agora = await corpo.estado();
			await this.#perdas.ver(this.#ctx, agora);
			if (agora.vida <= 0) throw new Morreu("morri descansando");
			if (agora.vida >= Math.min(VIDA_DE_SEGUIR, agora.vidaMaxima)) {
				this.#ctx.registrar(`recuperado: ${agora.vida.toFixed(0)} de vida`);
				return true;
			}
			// Algo o machuca ali, ou chegou alguém: quem cuida disso são os outros reflexos.
			if (agora.vida < maior - 1 || await faltaAr(this.#ctx, agora)) return true;
			maior = Math.max(maior, agora.vida);
			if (!(await estaFechado(this.#ctx)) && (await corpo.entidades(12, ["hostile"])).some((x) => hostil(corpo, x) && naAltura(x, agora))) return true;
			if (agora.fome < FOME_PARA_CURAR && !(await comer(this.#ctx))) break;
		}
		this.#semDescansoAte = Date.now() + ENTRE_DESCANSOS_MS;
		return true;
	}

	/**
	 * Em viagem e sem arma, parar para brigar é apanhar de todos: correndo ele é mais rápido que eles. Dá a volta em quem está
	 * na frente e deixa para trás o resto. "segue": nada a fazer, continua andando.
	 */
	async #passarAoLargo(e: Estado, inimigos: readonly Entidade[]): Promise<"desviou" | "segue" | "briga"> {
		const { corpo } = this.#ctx;
		const antes = this.#passada;
		this.#passada = { x: e.x, y: e.y, z: e.z };
		const perto = inimigos.filter((x) => x.distancia <= 14 && x.tipo !== "creeper");
		if (perto.length === 0 || perto.length < inimigos.length || e.vida <= this.#limite || !e.noChao || e.naAgua) return "briga";
		if (!perto.every((x) => SO_NO_CHAO.has(x.tipo) || ARQUEIROS.has(x.tipo))) return "briga";
		const n = await corpo.navegacao();
		if (!n.ativa || n.distancia < 12 || n.movimento === "dig" || (melhorArma(await corpo.inventario()) && !(typeof this.#naTerra?.() === "object" && e.vida < VIDA_DE_BRIGAR))) return "briga";
		const parado = !antes || noPlano(antes, e) < 0.4 || noPlano(antes, e) > 8;
		if (parado && perto[0]!.distancia > 4) return "segue";
		const rumo = parado ? Math.atan2(e.z - perto[0]!.z, e.x - perto[0]!.x) : Math.atan2(e.z - antes.z, e.x - antes.x);
		const naFrente = perto.filter((x) => SO_NO_CHAO.has(x.tipo) && x.distancia <= 9 && virada(Math.atan2(x.z - e.z, x.x - e.x), rumo) < 1.2);
		if (naFrente.length === 0 && !parado) return "segue";
		const folga = (a: number) => Math.min(...[2, 4, 6, 8, 10].flatMap((d) => perto.map((x) => noPlano({ x: e.x + Math.cos(a) * d, y: 0, z: e.z + Math.sin(a) * d }, x))));
		const angulos = OITO_RUMOS.map((a) => ({ a, vale: Math.min(6, folga(a)) - virada(a, rumo) })).sort((p, q) => q.vale - p.vale);
		for (const { a } of angulos.slice(0, 3)) {
			if (!(await corpo.ir({ x: e.x + Math.cos(a) * 11, y: e.y, z: e.z + Math.sin(a) * 11 }, { alcance: 2, cavar: false, empilhar: false, segundos: 4 }))) continue;
			const freio = new Freio();
			await esperarAte(this.#ctx, 1_800, async () => {
				const [m, agora] = await Promise.all([corpo.navegacao(), corpo.estado()]);
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				return !m.ativa || freio.ver(this.#ctx, agora, m.movimento);
			});
			this.#passada = undefined;
			return "desviou";
		}
		return "briga";
	}

	/** Alguém que ataca de longe já o alcança? A bruxa atira de dez blocos; a flecha, que vem de mais longe, só conta quando acerta. */
	async #noAlvo(e: Estado, inimigos: readonly Entidade[], apanhou: boolean): Promise<boolean> {
		for (const x of inimigos) {
			// Quatro golpes dela matam: a hora de sair é antes do primeiro.
			if (x.tipo === "polar_bear" && x.distancia <= PERTO_DA_URSA) return true;
			if (!DE_LONGE.has(x.tipo)) continue;
			if (x.distancia <= 9 && Math.abs(x.y - e.y) < 5) return true;
			if ((apanhou || (x.tipo === "witch" && x.distancia <= 11.5)) && await naMira(this.#ctx, x, e)) return true;
		}
		return false;
	}

	async #inimigos(e: Estado): Promise<Entidade[]> {
		const agora = Date.now();
		const { corpo } = this.#ctx;
		const vivos = await corpo.entidades(14, ["hostile"]);
		await this.#perdas.ver(this.#ctx, e, vivos);
		// Quem fere de longe e ele não alcança continua ferindo: a poção da bruxa não tem golpe que a denuncie.
		const deLonge = new Set(vivos.filter((x) => DE_LONGE.has(x.tipo)).map((x) => x.uuid));
		for (const [id, i] of this.#ignorar) if (i.ate < agora || (deLonge.has(id) && e.vida < i.vida - 1.5)) this.#ignorar.delete(id);
		// Com filhote por perto, a ursa ataca quem passa, sem ninguém encostar nela.
		const ursos = vivos.filter((x) => x.tipo === "polar_bear");
		if (ursos.length > 1) for (const x of ursos) if (x.distancia <= PERTO_DA_URSA) embravecer(corpo, x, vivos);
		const eraCalmo = new Set(vivos.filter((x) => !hostil(corpo, x)).map((x) => x.uuid));
		const quem = await this.#golpes.sentir(this.#ctx, e, vivos, (id) => this.#ignorar.has(id));
		if (quem && eraCalmo.has(quem.uuid)) this.#ctx.registrar(`${quem.tipo} me bateu: agora é inimigo`);
		// Quem ainda bate não é alvo fora de alcance.
		if (quem) this.#ignorar.delete(quem.uuid);
		return vivos.filter((x) => hostil(corpo, x) && !this.#ignorar.has(x.uuid) && naAltura(x, e));
	}

	async #respirar(): Promise<boolean> {
		if (!(await tomarFolego(this.#ctx))) this.#ctx.registrar("não consegui voltar a respirar");
		return true;
	}

	async #lutar(): Promise<boolean> {
		const { corpo } = this.#ctx;
		const arma = armaOuFerramenta(await corpo.inventario());
		if (arma && arma.espaco < 9) await corpo.selecionar(arma.espaco);
		const espera = esperaDoGolpe(arma?.item);
		const vestido = await corpo.vestido();
		let alvo: string | undefined;
		let vidaDoAlvo = Infinity;
		let semAcertar = Date.now();
		let ultimoGolpe = 0;
		let maisPerto = Infinity;
		let semCaminhoAte = 0;
		let chegadas = 0;
		try {
			for (const fim = Date.now() + 20_000; Date.now() < fim; ) {
				const e = await corpo.estado();
				await this.#perdas.ver(this.#ctx, e);
				if (e.vida <= 0) throw new Morreu("morri lutando");
				if (await faltaAr(this.#ctx, e)) {
					await corpo.teclas({});
					return this.#respirar();
				}
				const inimigos = await this.#inimigos(e);
				const vale = this.#valeMatar(e, inimigos, arma !== undefined && /_(?:sword|axe)$/.test(arma.item));
				if (e.vida <= this.#limite && !vale) {
					await corpo.teclas({});
					return inimigos.length > 0 ? this.#recuar(e, inimigos) : true;
				}
				// Entrou contra um e chegaram mais: sai enquanto ainda tem vida para chegar a um abrigo.
				if (!vale && this.#limite >= VIDA_CRITICA && this.#temParaOndeIr() && !contaFecha(e, inimigos, arma?.item, vestido)) {
					await corpo.teclas({});
					return this.#recuar(e, inimigos);
				}
				const x = inimigos.find((i) => i.distancia <= (DE_LONGE.has(i.tipo) ? 14 : 6));
				if (!x) return true;
				// O creeper que chega por trás do zumbi leva segundo e meio para explodir: larga o zumbi já.
				const bomba = inimigos.find((i) => i.tipo === "creeper" && i.distancia <= APAGA_A);
				if (bomba && bomba !== x && await seVeem(this.#ctx, bomba, e)) {
					await corpo.teclas({});
					const cuidou = await this.#cuidarDoCreeper(e, inimigos);
					if (cuidou === true) return true;
				}
				if (x.tipo === "creeper" && x.distancia < 4) return await this.#creeperNoTunel(e, x) !== "corre" || this.#afastar(e, [x]);
				if (x.uuid !== alvo) {
					alvo = x.uuid;
					vidaDoAlvo = x.vida ?? Infinity;
					semAcertar = Date.now();
					maisPerto = x.distancia;
				}
				// O jogo aceita o golpe mesmo com uma parede no meio: só vale se a vida do alvo cair.
				if (x.vida !== undefined && x.vida < vidaDoAlvo) {
					vidaDoAlvo = x.vida;
					embravecer(corpo, x, []);
					semAcertar = Date.now();
				}
				if (Date.now() - semAcertar > 4000) {
					this.#ignorar.set(x.uuid, { ate: Date.now() + 15_000, vida: e.vida });
					// De longe ele o fere sem ser alcançado: ficar parado ali é morrer aos poucos.
					if (DE_LONGE.has(x.tipo) && await naMira(this.#ctx, x, e)) {
						await corpo.teclas({});
						return this.#sairDaMira(x);
					}
					continue;
				}
				await corpo.olhar({ x: x.x, y: x.y + 1, z: x.z });
				if (x.distancia <= 3 || noBraco(e, x)) {
					await corpo.teclas({});
					if (Date.now() - ultimoGolpe >= espera && await corpo.atacar(x.uuid)) ultimoGolpe = Date.now();
				} else if (DE_LONGE.has(x.tipo) && Date.now() - semAcertar > 700 && Date.now() > semCaminhoAte) {
					if (!(await this.#irAte(e, x))) semCaminhoAte = Date.now() + 1_500;
					const aqui = await corpo.estado();
					const agora = distancia(aqui, x);
					// Dando a volta ele chega lá: não é alvo fora de alcance enquanto se aproxima, nem quando acaba de chegar.
					if (agora < maisPerto - 1 || (noBraco(aqui, x) && chegadas++ < 3)) {
						maisPerto = Math.min(agora, maisPerto);
						semAcertar = Date.now();
					}
				} else {
					// O inimigo lá embaixo não vale um pulo: ele que suba.
					await corpo.teclas(await beirada(this.#ctx, e, x) ? {} : { frente: true, correr: true, pular: Date.now() - semAcertar > 800 });
				}
				await this.#ctx.respirar(60);
			}
			return true;
		} finally {
			await corpo.teclas({});
		}
	}

	/**
	 * Num túnel não há para onde correr, e a três blocos o creeper leva um segundo e meio para explodir. Sem ver o alvo ele
	 * apaga: um bloco na altura dos olhos basta, e por baixo dele ainda dá para bater. "corre": há para onde fugir, ou não deu para fechar.
	 */
	async #creeperNoTunel(e: Estado, x: Entidade): Promise<"feito" | "ignora" | "corre"> {
		const { corpo } = this.#ctx;
		if (await temSaida(this.#ctx, e, x)) return "corre";
		const escondido = !(await seVeem(this.#ctx, x, e));
		// Atrás da pedra ele não acende. Mas o próximo bloco a cair pode ser o último entre os dois.
		if (escondido && (x.distancia > PERTO_DEMAIS || (this.#esperados.get(x.uuid) ?? 0) > Date.now())) return "ignora";
		await corpo.parar();
		await corpo.pararDeQuebrar();
		await corpo.fechar();
		if (escondido) {
			this.#esperados.set(x.uuid, Date.now() + 30_000);
			this.#ctx.registrar(`creeper a ${x.distancia.toFixed(0)} blocos, atrás da parede: paro de cavar até ele se afastar`);
			await esperarAte(this.#ctx, 6_000, async () => {
				const [agora, la] = await Promise.all([corpo.estado(), this.#achar(x)]);
				return agora.vida <= 0 || !la || la.distancia > PERTO_DEMAIS + 1 || await seVeem(this.#ctx, la, agora);
			});
			return "feito";
		}
		if (!(await this.#tapar(x))) return "corre";
		this.#ctx.registrar(`creeper a ${x.distancia.toFixed(0)} blocos e sem saída: fechei o túnel entre nós`);
		await this.#pelaFresta(x);
		return "feito";
	}

	/**
	 * Fugir dele não basta: o creeper vem atrás, e quem volta ao serviço volta de encontro a ele. Com arma, espera-o e o mata;
	 * sem arma, no meio de uma viagem, passa ao largo e o deixa para trás. `undefined`: não é caso disto, seguem os outros reflexos.
	 */
	async #cuidarDoCreeper(e: Estado, inimigos: readonly Entidade[]): Promise<boolean | "escondido" | undefined> {
		const antes = this.#pegada;
		this.#pegada = { x: e.x, y: e.y, z: e.z, quando: Date.now() };
		const naTerra = this.#naTerra?.();
		const x = inimigos.find((i) => i.tipo === "creeper");
		if (!x || x.distancia > (naTerra && eNoite(this.#ctx) === true ? VE_CREEPER_NO_ESCURO : VE_CREEPER) || (this.#naoVem.get(x.uuid) ?? 0) > Date.now()) return undefined;
		// Um tronco entre os dois por um instante não o faz desistir: ele persegue por mais três segundos.
		const pavio = this.#visto?.uuid === x.uuid ? this.#visto.pavio : new Pavio();
		const [vendo, gente] = await Promise.all([seVeem(this.#ctx, x, e), this.#ctx.corpo.entidades(PERTO_DO_COLEGA, ["player"])]);
		// Ele acende por qualquer um que esteja ao lado, e a explosão pega os dois.
		const falta = pavio.ver(Math.min(x.distancia, ...gente.map((g) => distancia(g, x))), vendo, Date.now(), x);
		if (vendo) this.#visto = { uuid: x.uuid, quando: Date.now(), pavio };
		else if (x.distancia > 4.5 || this.#visto?.uuid !== x.uuid || Date.now() - this.#visto.quando > 3_000) return "escondido";
		const { corpo } = this.#ctx;
		const outros = inimigos.filter((i) => i.tipo !== "creeper" && i.distancia <= SO_NOS_DOIS);
		const pilhas = await corpo.inventario(), arma = armaOuFerramenta(pilhas);
		const enfrenta = !e.naAgua && e.vida >= VIDA_PARA_O_CREEPER && Math.ceil((x.vida ?? 20) / forcaDoGolpe(arma?.item)) <= GOLPES_NO_CREEPER;
		// Um golpe de cada lado joga o creeper em cima do outro, e quem não o acendeu não sabe que ele vai explodir: um só o enfrenta.
		const chaveDele = `creeper:${x.uuid}`, dono = this.#ctx.equipe?.alheias().get(chaveDele);
		if (dono) {
			if (x.distancia > FORA_DA_EXPLOSAO) return "escondido";
			this.#ctx.registrar(`${dono} já enfrenta o creeper: saio de perto`);
			return this.#afastar(e, [x, ...outros], 0, async () => ((await this.#achar(x))?.distancia ?? Infinity) > FORA_DA_EXPLOSAO + 1);
		}
		// Quem apanha do zumbi de costas para o creeper morre na explosão: os dois são uma briga só, e o creeper vem primeiro.
		if (outros.length > 0) {
			if (enfrenta && contaFecha(e, inimigos, arma?.item, await corpo.vestido())) return falta === Infinity && await this.#irParaOAberto(e, x, inimigos.filter((i) => i !== x)) || this.#baterERecuar(x, arma!, pavio);
			if (falta < Infinity) return this.#fugirDoPavio(e, [x], pavio);
			return x.distancia <= APAGA_A ? this.#afastar(e, [x, ...outros]) : undefined;
		}
		const n = await corpo.navegacao();
		const andou = antes && Date.now() - antes.quando < 1_500 ? noPlano(antes, e) : 0;
		const viaja = n.ativa && n.distancia > 6 && n.movimento !== "dig";
		const rumo = viaja && andou > 0.5 && andou < 9 ? Math.atan2(e.z - antes!.z, e.x - antes!.x) : undefined;
		// Correndo ele é duas vezes mais rápido: quem já ficou para trás não vale a parada.
		if (falta === Infinity && rumo !== undefined && ficaParaTras(e, x, rumo, e.naAgua)) return false;
		if (enfrenta) return falta === Infinity && await this.#irParaOAberto(e, x) || this.#baterERecuar(x, arma!, pavio);
		// Aceso, só a distância o apaga: seguir viagem ou dar a volta agora é passar o segundo que resta ao lado dele.
		if (falta < Infinity) return this.#fugirDoPavio(e, [x], pavio);
		const voltas = rumo === undefined ? [] : rumosDeDesvio(e, x, rumo, e.naAgua), longe = voltas.filter((a) => passaA(e, x, a, e.naAgua) >= PASSA_LONGE - 0.5);
		// Na água ele fica mais lento que o creeper: a volta é pelo seco, mesmo que mais comprida.
		for (const a of (await secosPrimeiro(this.#ctx, e, longe.length > 0 ? longe : voltas.slice(0, 4))).slice(0, 4)) {
			if (!(await corpo.ir({ x: e.x + Math.cos(a) * 11, y: e.y, z: e.z + Math.sin(a) * 11 }, { alcance: 2, cavar: false, empilhar: false, segundos: 4 }))) continue;
			const freio = new Freio();
			let deEncontro = false, de = x.distancia;
			await esperarAte(this.#ctx, 1_200, async () => {
				const [m, agora, la] = await Promise.all([corpo.navegacao(), corpo.estado(), this.#achar(x)]);
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				// Entre as árvores, o caminho para o lado livre às vezes começa pelo lado dele.
				const d = la?.distancia ?? Infinity;
				deEncontro = d < PASSA_LONGE + 1 && d < de - 0.7;
				de = Math.max(de, Math.min(d, VE_CREEPER));
				return !m.ativa || deEncontro || freio.ver(this.#ctx, agora, m.movimento);
			});
			this.#pegada = undefined;
			if (!deEncontro) return true;
			await corpo.parar();
			const [agora, la] = await Promise.all([corpo.estado(), this.#achar(x)]);
			return la ? this.#afastar(agora, [la]) : true;
		}
		// Uma fuga só não o despista: enquanto os dois se veem, vale a distância de agora, e não a de há vinte segundos.
		return x.distancia <= APAGA_A ? this.#despistar(x) : undefined;
	}

	/** Bate-se e recua-se: com uma parede ou um barranco nas costas, o segundo passo não existe. */
	async #sairDoCanto(e: Estado, x: Entidade): Promise<Pos | undefined> {
		const atras = Math.atan2(e.z - x.z, e.x - x.x), rumos = [atras, ...Array.from({ length: 16 }, (_, i) => i * Math.PI / 8)];
		const [costas, ...livres] = await passosLivres(this.#ctx, e, rumos, 9);
		if (costas! >= PASSOS_DE_FUGA) return undefined;
		const [melhor] = livres.map((n, i) => ({ n, a: rumos[i + 1]! })).filter(({ n, a }) => n >= 7 && passaA(e, x, a) >= PASSA_LONGE - 0.5).sort((p, q) => q.n - p.n || virada(p.a, atras) - virada(q.a, atras));
		return melhor && { x: e.x + Math.cos(melhor.a) * 6, y: e.y, z: e.z + Math.sin(melhor.a) * 6 };
	}

	/** O creeper vem para onde ele está: num canto ou ao lado de uma casa, dá alguns passos para o aberto antes de esperá-lo. Devolve se andou. */
	async #irParaOAberto(e: Estado, x: Entidade, outros: readonly Entidade[] = []): Promise<boolean> {
		const { corpo } = this.#ctx;
		if (x.distancia < LONGE_PARA_LEVAR || this.#levado === x.uuid) return false;
		const onde = abertoPerto(e, x, protegidas(this.#ctx, e.dimensao)) ?? await this.#sairDoCanto(e, x);
		// O lugar aberto não vale atravessar os outros para chegar lá.
		if (!onde || outros.some((o) => passaA(e, o, Math.atan2(onde.z - e.z, onde.x - e.x)) < LONGE_DOS_OUTROS)) return false;
		this.#levado = x.uuid;
		if (!(await corpo.ir(onde, { alcance: 1.5, cavar: false, empilhar: false, segundos: 6 }))) return false;
		this.#ctx.registrar(`creeper a ${x.distancia.toFixed(0)} blocos, e eu num canto ou ao lado de uma obra: espero-o em ${texto(onde)}`);
		const freio = new Freio();
		await esperarAte(this.#ctx, 4_000, async () => {
			const [n, agora, perto] = await Promise.all([corpo.navegacao(), corpo.estado(), corpo.entidades(VE_CREEPER, ["hostile"])]);
			const la = perto.find((i) => i.uuid === x.uuid);
			if (agora.vida <= 0) throw new Morreu("morri fugindo");
			return !n.ativa || !la || la.distancia < PASSA_LONGE || perto.some((i) => i !== la && i.distancia < LONGE_DOS_OUTROS) || freio.ver(this.#ctx, agora, n.movimento);
		});
		await corpo.parar();
		return true;
	}

	/**
	 * Sem arma, sair dez blocos e voltar é rondar o creeper até ele acertar a vez: vai até onde ele o perde de vista. Se volta a
	 * encontrá-lo no mesmo serviço, o serviço é que está no lugar errado.
	 */
	async #despistar(x: Entidade): Promise<boolean> {
		const agora = Date.now(), antes = this.#despistes.filter((quando) => agora - quando < DESPISTES_MS);
		this.#despistes = [...antes, agora];
		if (antes.length === 0) this.#ctx.registrar(`creeper a ${x.distancia.toFixed(0)} blocos e eu sem arma: saio da vista dele`);
		let presos = 0;
		for (let i = 0; i < 5; i++) {
			const [e, la] = await Promise.all([this.#ctx.corpo.estado(), this.#achar(x, PERDE_DE_VISTA + 4)]);
			if (e.vida <= 0) throw new Morreu("morri fugindo");
			if (!la || la.distancia > PERDE_DE_VISTA || (la.distancia > PERDE_DE_VISTA / 2 && !(await seVeem(this.#ctx, la, e)))) break;
			if (await this.#fecharOCanto(e, la)) break;
			// Uma arrancada contra a parede leva dois segundos, e o pavio um e meio: assim que se vê num canto, para e tapa.
			const longe = la.distancia >= ENCURRALADO;
			await this.#afastar(e, [la], presos, !longe ? undefined : async () => {
				const ali = await this.#achar(la);
				return ali !== undefined && ali.distancia < ENCURRALADO && this.#encurralado(await this.#ctx.corpo.estado(), ali);
			});
			presos = noPlano(e, await this.#ctx.corpo.estado()) < 2 ? Math.min(3, presos + 1) : 0;
		}
		if (antes.length + 1 >= DESPISTES) {
			this.#despistes = [];
			this.largar = "um creeper ronda este serviço, e estou sem arma";
			this.#ctx.registrar(this.largar);
		}
		return true;
	}

	/**
	 * Parado, de frente para ele: bate assim que o braço alcança, antes de ele acender, e recua enquanto a arma se
	 * refaz. Se acender, corre até apagar e recomeça.
	 */
	async #baterERecuar(x: Entidade, arma: Pilha, pavio: Pavio): Promise<boolean> {
		const { corpo } = this.#ctx;
		await corpo.parar();
		await corpo.pararDeQuebrar();
		await corpo.fechar();
		await segurar(this.#ctx, arma.item);
		this.#ctx.registrar(`creeper a ${x.distancia.toFixed(0)} blocos: enfrento com ${arma.item}`);
		const espera = esperaDoGolpe(arma.item), forca = forcaDoGolpe(arma.item), vestido = await corpo.vestido();
		const pavios = new Map([[x.uuid, pavio]]), chaveDele = `creeper:${x.uuid}`;
		if (this.#ctx.equipe?.pegar(chaveDele) === false) return true;
		let ondeBati: Pos | undefined, ultimoGolpe = 0, golpes = 0, vida = x.vida ?? 20, maisPerto = Infinity, avancou = Date.now(), olhou = 0, vendo = true, tecla = "";
		const teclar = async (qual: "" | "tras" | "frente" | "manso") => {
			if (qual === tecla) return;
			tecla = qual;
			await corpo.teclas(qual === "" ? {} : qual === "manso" ? { frente: true, agachar: true } : { [qual]: true });
		};
		try {
			for (const fim = Date.now() + 30_000; Date.now() < fim; await this.#ctx.respirar(20)) {
				const [e, deles] = await Promise.all([corpo.estado(), corpo.entidades(16, ["hostile"])]);
				await this.#perdas.ver(this.#ctx, e, deles);
				if (e.vida <= 0) throw new Morreu("morri lutando");
				const vivos = deles.filter((i) => (i.vida ?? 1) > 0 && hostil(corpo, i) && naAltura(i, e));
				const la = vivos.find((i) => i.tipo === "creeper");
				if (!la) {
					this.#ctx.registrar(vida <= forca && Date.now() - ultimoGolpe < 500 ? "matei o creeper" : "o creeper não está mais aqui");
					return true;
				}
				const outros = vivos.filter((i) => i.tipo !== "creeper" && i.distancia <= SO_NOS_DOIS && !this.#ignorar.has(i.uuid)), creepers = vivos.filter((i) => i.tipo === "creeper");
				// Chegou gente demais, ele se feriu ou está sem ar: os outros reflexos cuidam.
				if (e.naAgua || e.vida < VIDA_PARA_O_CREEPER || (outros.length > 0 && !contaFecha(e, vivos, arma.item, vestido))) return true;
				// Cada pergunta ao jogo custa um quadro, e ele anda um palmo em cada um: ao alcance do braço, vale a resposta de há pouco.
				if (la.distancia > APAGA_A || la.distancia < 2) vendo = true;
				else if (Date.now() - olhou > (la.distancia < 4.5 && vendo ? 400 : 0)) {
					olhou = Date.now();
					vendo = await seVeem(this.#ctx, la, e);
				}
				const falta = Math.min(...creepers.map((i) => {
					const p = pavios.get(i.uuid) ?? new Pavio();
					pavios.set(i.uuid, p);
					return p.ver(i.distancia, i.uuid !== la.uuid || vendo, Date.now(), i);
				}));
				vida = la.vida ?? vida;
				const pronto = Date.now() - ultimoGolpe >= espera, alcanca = vendo && noBraco(e, la, BRACO);
				// Ele acende um palmo antes de o braço alcançar. Um que não vem, preso num buraco, nunca levaria o primeiro golpe: recém-aceso, há tempo para um.
				const daTempo = falta < Infinity && falta > PAVIO_MS - 500 && pronto && vendo && la.distancia < BRACO + 0.5;
				if (daTempo && !alcanca && !(await beirada(this.#ctx, e, la))) {
					await corpo.olhar({ x: la.x, y: la.y + 1, z: la.z });
					await teclar("manso");
					continue;
				}
				if (falta < Infinity && !(vida <= forca && alcanca && pronto && falta > 300) && !(daTempo && alcanca)) {
					await teclar("");
					await this.#fugirDoPavio(e, creepers, pavios.get(la.uuid)!);
					maisPerto = Infinity;
					avancou = Date.now();
					continue;
				}
				if (alcanca && pronto) {
					if (await corpo.atacar(la.uuid)) { ultimoGolpe = Date.now(); golpes++; ondeBati = e; }
					maisPerto = Infinity;
					avancou = Date.now();
				} else if (pronto) {
					// O golpe que o creeper ainda não pode levar é de quem já encostou.
					const colado = outros.find((o) => noBraco(e, o));
					if (colado) {
						await corpo.olhar({ x: colado.x, y: colado.y + 1, z: colado.z });
						if (await corpo.atacar(colado.uuid)) ultimoGolpe = Date.now();
						avancou = Date.now();
					}
				}
				await corpo.olhar({ x: la.x, y: la.y + 1, z: la.z });
				if (la.distancia < maisPerto - 0.4) {
					maisPerto = la.distancia;
					avancou = Date.now();
				}
				const parado = Date.now() - avancou;
				// Ele não vem ou não apanha: não é por isso que o serviço para.
				if (parado > 6_000 || golpes >= GOLPES_NO_CREEPER * 2) {
					this.#naoVem.set(la.uuid, Date.now() + 8_000);
					return true;
				}
				// Há algo atrás dele, e de costas não se vê o quê: sai por outro lado, antes que o tempo do pavio acabe.
				if (ondeBati && Date.now() - ultimoGolpe > 300 && la.distancia < RECUA_A - 1) {
					const preso = noPlano(ondeBati, e) < 0.7;
					ondeBati = undefined;
					// Sem saída, o golpe seguinte o empurra de novo: melhor que passar rente a ele à procura de caminho.
					if (preso && !(await this.#encurralado(e, la))) {
						await teclar("");
						await this.#afastar(e, [la], 0, async () => {
							const ali = await this.#achar(la);
							return !ali || ali.distancia > RECUA_A || pavios.get(la.uuid)!.ver(ali.distancia, true, Date.now(), ali) < Infinity;
						});
						maisPerto = Infinity;
						avancou = Date.now();
						continue;
					}
				}
				// Recuar de um para cima do outro é acender o segundo: com um creeper nas costas, sai de lado dos dois.
				if (la.distancia < RECUA_A && creepers.some((i) => i !== la && i.distancia < RECUA_A && (i.x - e.x) * (e.x - la.x) + (i.z - e.z) * (e.z - la.z) > 0)) {
					await teclar("");
					await this.#afastar(e, creepers, 0, async () => !(await corpo.entidades(RECUA_A, ["hostile"])).some((i) => i.tipo === "creeper"));
					maisPerto = Infinity;
					avancou = Date.now();
					continue;
				}
				// Com a arma pronta ele espera parado: recuando, seria mais rápido que o creeper e nunca o alcançaria.
				if (la.distancia < RECUA_A && Date.now() - ultimoGolpe < espera && !(await beirada(this.#ctx, e, { x: 2 * e.x - la.x, z: 2 * e.z - la.z }))) await teclar("tras");
				// Parou ao pé de um degrau ou atrás de um tronco: vai até ele, e o último passo é devagar, para não acendê-lo.
				// Mas só depois do tempo do pavio: parado logo após um golpe, ele pode estar é aceso.
				else await teclar(parado < 900 || Date.now() - ultimoGolpe < PAVIO_MS + 400 || await beirada(this.#ctx, e, la) ? "" : la.distancia > 5 ? "frente" : "manso");
			}
			return true;
		} finally {
			this.#pegada = undefined;
			this.#ctx.equipe?.soltar(chaveDele);
			await corpo.teclas({});
		}
	}

	/** Num canto não há segundo e meio que chegue. Sem ver o alvo ele não acende, e aceso apaga: um bloco entre os dois basta. */
	async #fecharOCanto(e: Estado, x: Entidade): Promise<boolean> {
		if (x.distancia >= ENCURRALADO || !(await this.#encurralado(e, x)) || !(await this.#tapar(x))) return false;
		this.#ctx.registrar(`creeper a ${x.distancia.toFixed(0)} blocos e eu num canto: pus um bloco entre nós`);
		await this.#pelaFresta(x);
		return true;
	}

	/** Em nenhum lado há alguns passos retos que o afastem deste creeper. */
	async #encurralado(e: Estado, x: Entidade): Promise<boolean> {
		const livres = await passosLivres(this.#ctx, e, OITO_RUMOS);
		return OITO_RUMOS.every((a, i) => livres[i]! < PASSOS_DE_FUGA || passaA(e, x, a) < Math.min(x.distancia, PASSA_LONGE) - 0.4);
	}

	/** Corre até o último deles ficar fora de alcance: longe de um só, ele parava ao lado do outro. */
	async #fugirDoPavio(e: Estado, creepers: readonly Entidade[], pavio: Pavio): Promise<boolean> {
		return this.#afastar(e, creepers, 0, async () => {
			const [aqui, vivos] = await Promise.all([this.#ctx.corpo.estado(), this.#ctx.corpo.entidades(16, ["hostile"])]);
			const deles = vivos.filter((v) => creepers.some((c) => c.uuid === v.uuid)), ali = deles.find((v) => v.uuid === creepers[0]!.uuid);
			if (ali) pavio.ver(ali.distancia, ali.distancia > APAGA_A || await seVeem(this.#ctx, ali, aqui));
			return deles.every((v) => v.distancia > APAGA_A);
		});
	}

	async #achar(x: Entidade, raio = 16): Promise<Entidade | undefined> {
		return (await this.#ctx.corpo.entidades(raio, ["hostile"])).find((v) => v.uuid === x.uuid);
	}

	/** Põe blocos entre os olhos de um e os do outro, do mais perto dele para o mais longe. Devolve se o creeper deixou de vê-lo. */
	async #tapar(x: Entidade): Promise<boolean> {
		const { corpo } = this.#ctx;
		for (let i = 0; i < 4; i++) {
			const [e, la, itens] = await Promise.all([corpo.estado(), this.#achar(x), corpo.inventario().then(contar)]);
			if (e.vida <= 0) throw new Morreu("morri fechando o túnel");
			if (!la || !(await seVeem(this.#ctx, la, e))) return true;
			const material = BLOCOS_COMUNS.filter((b) => (itens.get(b) ?? 0) > 0).sort((a, b) => itens.get(b)! - itens.get(a)!)[0];
			if (!material) return false;
			const meus = temBloco((await corpo.blocos([pes(olhos(e))]))[0]) ? olhosDeitado(e) : olhos(e);
			const linha = naLinha(meus, { ...la, y: la.y + OLHO_DO_CREEPER }).filter((c) => !encosta(e, c) && distancia(centro(c), meus) < 3.5).slice(0, 3);
			const celulas = linha.flatMap((c) => [c, mais(c, 0, -1, 0)]).filter((c) => !encosta(e, c));
			const apoios = [[0, -1, 0], [0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as const;
			const vistas = await corpo.blocos(celulas.flatMap((c) => apoios.map(([a, b, d]) => mais(c, a, b, d))));
			const cabe = celulas.filter((_, k) => vistas.slice(k * 6, k * 6 + 6).some(temBloco));
			let pos = false;
			for (const c of cabe) if (await colocar(this.#ctx, c, material)) { pos = true; break; }
			if (!pos) {
				// Já encostado, ele ocupa o lugar do bloco: o golpe o empurra.
				if (la.distancia > 3) return false;
				await corpo.olhar({ x: la.x, y: la.y + 1, z: la.z });
				await corpo.atacar(la.uuid);
				await this.#ctx.respirar(100);
			}
		}
		const [e, la] = await Promise.all([corpo.estado(), this.#achar(x)]);
		return !la || !(await seVeem(this.#ctx, la, e));
	}

	/** Do outro lado do bloco o creeper não acende, e as pernas dele ficam ao alcance. Para quando ele morre, vai embora ou não sente os golpes. */
	async #pelaFresta(x: Entidade): Promise<void> {
		const { corpo } = this.#ctx;
		const arma = armaOuFerramenta(await corpo.inventario());
		if (arma) await segurar(this.#ctx, arma.item);
		const espera = esperaDoGolpe(arma?.item);
		let vida = x.vida ?? Infinity;
		let semSentir = 0;
		let longe = Date.now();
		for (const fim = Date.now() + 30_000; Date.now() < fim; await this.#ctx.respirar(60)) {
			const [e, la] = await Promise.all([corpo.estado(), this.#achar(x)]);
			await this.#perdas.ver(this.#ctx, e);
			if (e.vida <= 0) throw new Morreu("morri no túnel");
			if (!la) return this.#ctx.registrar("o creeper do túnel não está mais lá");
			if (await faltaAr(this.#ctx, e)) return;
			if (await seVeem(this.#ctx, la, e)) {
				if (!(await this.#tapar(la))) return;
				if (arma) await segurar(this.#ctx, arma.item);
				continue;
			}
			if ((la.vida ?? Infinity) < vida) semSentir = 0;
			vida = Math.min(vida, la.vida ?? Infinity);
			if (!noBraco(e, la) || semSentir >= 4) {
				if (Date.now() - longe > 5_000) return;
				continue;
			}
			longe = Date.now();
			await corpo.olhar({ x: la.x, y: la.y + 0.4, z: la.z });
			if (await corpo.atacar(la.uuid)) semSentir++;
			await this.#ctx.respirar(espera - 60);
		}
	}

	/** Em linha reta há um degrau ou um vão, e parado ele só apanha: procura o caminho. Devolve se andou. */
	async #irAte(e: Estado, x: Entidade): Promise<boolean> {
		const { corpo } = this.#ctx;
		// Quem ele não vê não o acerta: atrás da parede, não vale sair à procura.
		if (!(await naMira(this.#ctx, x, e)) || !(await corpo.ir({ x: x.x, y: x.y, z: x.z }, { alcance: 1.5, cavar: false, empilhar: false, segundos: 6 }))) return false;
		const freio = new Freio();
		await esperarAte(this.#ctx, 1_500, async () => {
			const [n, agora] = await Promise.all([corpo.navegacao(), corpo.estado()]);
			return !n.ativa || agora.vida <= 0 || noBraco(agora, x) || agora.vida < e.vida - 4 || freio.ver(this.#ctx, agora, n.movimento);
		});
		await corpo.parar();
		return distancia(await corpo.estado(), e) > 0.5;
	}

	/**
	 * Mesmo com pouca vida: a bruxa ou o arqueiro sozinho e ao alcance da mão. Apanhando ela só bebe, e correr daria a eles
	 * as costas dele por uns dez blocos. O arqueiro, só se cair antes da terceira flecha.
	 */
	#valeMatar(e: Estado, inimigos: readonly Entidade[], armado: boolean): boolean {
		const [x, outro] = inimigos;
		if (!armado || !x || x.distancia > 4 || Math.abs(x.y - e.y) >= 1.5 || (outro && outro.distancia <= (x.tipo === "witch" ? 8 : 5))) return false;
		return x.tipo === "witch" || (ARQUEIROS.has(x.tipo) && e.vida > 4 && (x.vida ?? 20) <= 12);
	}

	/** Sem abrigo, correr ainda os deixa para trás; mas correr sem parar também não resolve. */
	#temParaOndeIr = (): boolean => Date.now() > this.#semAbrigoAte || this.#fugas < 3;

	/** Corre até ficar longe ou atrás de alguma coisa. */
	async #sairDaMira(x: Entidade): Promise<boolean> {
		this.#ctx.registrar(`não alcanço ${x.tipo}: saio da mira`);
		for (let i = 0; i < 4; i++) {
			const e = await this.#ctx.corpo.estado();
			if (e.vida <= 0) throw new Morreu("morri fugindo");
			const la = (await this.#ctx.corpo.entidades(20, ["hostile"])).find((v) => v.uuid === x.uuid);
			if (!la || la.distancia > LONGE_DA_MIRA || !(await naMira(this.#ctx, la, e))) return true;
			await this.#afastar(e, [la]);
		}
		return true;
	}

	/** Com pouca vida: abre distância, fecha-se em blocos, come e se recupera. */
	/** Um só no encalço, e os outros ainda longe: mata-o ali, antes de os outros chegarem. Devolve se bateu. */
	async #baterNoAdiantado(e: Estado, todos: readonly Entidade[]): Promise<boolean> {
		const { corpo } = this.#ctx, [x, ...resto] = todos;
		const cabe = (vida: number, outros: readonly Entidade[]) => vida > VIDA_PARA_O_ADIANTADO && outros.every((o) => o.distancia > (o.tipo === "creeper" ? APAGA_A + 1 : ADIANTADO));
		if (!x || x.tipo === "creeper" || x.distancia > NO_ENCALCO || !cabe(e.vida, resto)) return false;
		const arma = armaOuFerramenta(await corpo.inventario());
		if (!arma || Math.ceil((x.vida ?? 20) / forcaDoGolpe(arma.item)) > GOLPES_NO_ADIANTADO) return false;
		if (arma.espaco < 9) await corpo.selecionar(arma.espaco);
		await corpo.parar();
		let bateu = false, golpe = 0;
		for (const fim = Date.now() + 6_000; Date.now() < fim; await this.#ctx.respirar(50)) {
			const [agora, perto] = await Promise.all([corpo.estado(), corpo.entidades(FOLGA_DO_ARQUEIRO, ["hostile"])]);
			if (agora.vida <= 0) throw new Morreu("morri lutando");
			const la = perto.find((i) => i.uuid === x.uuid && (i.vida ?? 1) > 0);
			if (!la || la.distancia > NO_ENCALCO + 1 || !cabe(agora.vida, perto.filter((i) => i !== la && hostil(corpo, i) && naAltura(i, agora)))) break;
			await corpo.olhar({ x: la.x, y: la.y + 0.6, z: la.z });
			if ((la.distancia <= 3 || noBraco(agora, la)) && Date.now() - golpe >= esperaDoGolpe(arma.item) && await corpo.atacar(la.uuid)) {
				golpe = Date.now();
				bateu = true;
			}
		}
		return bateu;
	}

	async #recuar(e: Estado, inimigos: Entidade[]): Promise<boolean> {
		this.recuos++;
		this.#fugas++;
		this.#pedirSocorro();
		this.#perdas.dizer(this.#ctx);
		this.#ctx.registrar(`recuando com ${e.vida.toFixed(0)} de vida de ${inimigos.map((i) => i.tipo).join(", ")}`);
		const fechado = await estaFechado(this.#ctx);
		if (fechado && inimigos.some((x) => dentroComEle(x, e))) {
			this.#ctx.registrar("um deles ficou aqui dentro comigo: agora é ele ou eu");
			this.#limite = 0;
			return this.#lutar();
		}
		// De um bando que atira não se corre nem se levanta parede a tempo: sete esqueletos tiraram 15 de vida em 6 s.
		const urso = inimigos.some((x) => x.tipo === "polar_bear");
		if (!fechado && (urso || inimigos.filter((x) => DE_LONGE.has(x.tipo)).length >= BANDO_QUE_ATIRA) && await refugioNoColega(this.#ctx, e, 40, urso ? "um urso bravo" : undefined)) return true;
		if (!fechado) {
			// Correndo ele é mais rápido que quase todos: cada arrancada aumenta a folga.
			let antes: Pos | undefined;
			let presos = 0, batidos = 0, semChaoAte = 0;
			for (let i = 0; i < 7; i++) {
				const agora = await this.#ctx.corpo.estado();
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				presos = antes && noPlano(antes, agora) < 1 ? Math.min(2, presos + 1) : 0;
				antes = agora;
				// Dentro de um reflexo ninguém mais olha o ar.
				if (await faltaAr(this.#ctx, agora)) return this.#respirar();
				const todos = (await this.#ctx.corpo.entidades(FOLGA_DO_ARQUEIRO, ["hostile"])).filter((x) => hostil(this.#ctx.corpo, x) && naAltura(x, agora));
				if (i >= 1 && this.#naTerra?.() && todos.every((x) => x.distancia >= FOLGA_PARA_CAVAR)) {
					this.#semCavarAte = 0;
					if (await this.#entrarNoChao(agora, true)) return true;
				}
				// Dois segundos e meio bastam para sumir no chão: se ninguém chega antes, correr só o leva para outros.
				if (todos.length > 1 && agora.noChao && Date.now() > semChaoAte && todos.every((x) => chegaEm(x) > TEMPO_DE_ENTERRAR)) {
					try {
						await abrigar(this.#ctx, true);
						this.#semAbrigoAte = 0;
						break;
					} catch (x) {
						if (!(x instanceof Falha)) throw x;
						semChaoAte = Date.now() + 1_500;
					}
				}
				const mira = await Promise.all(todos.map(async (x) => DE_LONGE.has(x.tipo) && naMira(this.#ctx, x, agora)));
				// O arqueiro vem atrás e atira de quinze blocos: fechar-se à vista dele é ficar parado de alvo.
				const perto = todos.filter((x, k) => x.distancia <= FOLGA_PARA_ABRIGO || mira[k]);
				if (perto.length === 0) break;
				// Dos que só batem de perto, quatro arrancadas bastam.
				if (i >= 4 && !mira.includes(true)) break;
				// Ferido e já sozinho, o arqueiro cai em dois golpes: sai mais barato que levar flechas nas costas.
				const [so] = perto;
				if (i >= 1 && perto.length === 1 && ARQUEIROS.has(so!.tipo) && (so!.vida ?? 20) <= 12 && agora.vida > 5 && melhorArma(await this.#ctx.corpo.inventario())) {
					this.#limite = 0;
					return this.#lutar();
				}
				// Um zumbi pequeno corre mais que ele: sozinho e sempre no encalço, é melhor encarar do que morrer correndo.
				if (i >= 1 && perto[0]!.distancia < 7 && perto.every((x) => SO_NO_CHAO.has(x.tipo)) && await subirColuna(this.#ctx)) return this.#noAlto();
				if (i >= 2 && perto.length === 1 && perto[0]!.tipo !== "creeper" && perto[0]!.distancia < 7 && melhorArma(await this.#ctx.corpo.inventario())) {
					this.#limite = 0;
					return this.#lutar();
				}
				// A aranha corre como ele: quem se adiantou aos outros morde a fuga inteira e não deixa fechar o abrigo.
				if (batidos < 3 && (i > 0 || agora.vida > VIDA_CRITICA) && await this.#baterNoAdiantado(agora, todos)) {
					// Os outros chegaram perto enquanto isso: a folga se abre de novo.
					batidos++;
					i = 0;
					continue;
				}
				await this.#afastar(agora, perto, presos);
			}
		}
		if (Date.now() > this.#semAbrigoAte) {
			try {
				await abrigar(this.#ctx);
				this.#fugas = 0;
				// Já fechado, a noite continua dali: sair para o serviço seria começar tudo de novo.
				this.#semCavarAte = 0;
				if (!(await recuperar(this.#ctx))) await this.#semCura();
				else await this.#esperarOArqueiro();
				return true;
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				this.#ctx.registrar(x.message);
				this.#semAbrigoAte = Date.now() + 20_000;
				const colados = (await this.#ctx.corpo.entidades(FOLGA_PARA_ABRIGO, ["hostile"])).filter((y) => hostil(this.#ctx.corpo, y));
				if (colados.length > 0 && colados.every((y) => SO_NO_CHAO.has(y.tipo)) && await subirColuna(this.#ctx)) return this.#noAlto();
			}
		}
		// Já não está onde estava: fugir da posição antiga seria correr de volta para eles.
		const aqui = await this.#ctx.corpo.estado();
		const agora = (await this.#ctx.corpo.entidades(FOLGA_PARA_ABRIGO, ["hostile"])).filter((x) => hostil(this.#ctx.corpo, x) && naAltura(x, aqui));
		return agora.length === 0 || this.#afastar(aqui, agora);
	}

	/** Fechado, ferido e sem o que comer. Abrir só contra um, com arma e vida para ganhar; senão fica e junta material por dentro. */
	/** Sem arma, o esqueleto lá fora é o mesmo de antes: aqui dentro faz uma espada, se der, ou espera ele ir embora. */
	async #esperarOArqueiro(): Promise<void> {
		const { corpo } = this.#ctx;
		const vestido = await corpo.vestido();
		const desarmado = async () => arqueiroNoSoco(await corpo.entidades(14, ["hostile"]), armaOuFerramenta(await corpo.inventario())?.item, vestido);
		if (!(await desarmado())) return;
		this.#ctx.registrar("sem arma, esqueleto não é briga: espero fechado ele ir embora");
		const fim = Date.now() + ESPERA_PELO_ARQUEIRO_MS;
		await trabalharFechado(this.#ctx, { perdas: this.#perdas, calado: true, pode: (_, calmoHa, armado) => armado || calmoHa > 5_000 || Date.now() > fim });
	}

	async #semCura(): Promise<void> {
		const { corpo } = this.#ctx;
		const e = await corpo.estado();
		const la = (await corpo.entidades(24, ["hostile"])).filter((x) => hostil(corpo, x) && Math.abs(x.y - e.y) < 8);
		const arma = melhorArma(await corpo.inventario());
		const [so] = la;
		if (la.length === 1 && arma && so!.tipo !== "creeper" && custoDaBriga([so!], arma.item, await corpo.vestido()) < e.vida - 3) {
			this.#limite = this.#limite > 4 ? 4 : 0;
			this.#ctx.registrar(`sem comida para me curar, e lá fora só há um ${so!.tipo}: enfrento`);
			return;
		}
		if (await this.#quaseMorto(e)) return;
		this.#ctx.registrar("sem comida para me curar: fico fechado e quieto até eles irem embora");
		await trabalharFechado(this.#ctx, { perdas: this.#perdas, pode: (agora, calmoHa) => calmoHa > 8_000 && (eNoite(this.#ctx) !== true || agora.vida > VIDA_CRITICA) });
	}

	/** Em cima da coluna quem só bate de perto não o alcança: come e se cura ali, e só desce inteiro ou se alguém o acertar. */
	async #noAlto(): Promise<boolean> {
		const { corpo } = this.#ctx;
		const { y } = await corpo.estado();
		let maior = 0;
		for (const fim = Date.now() + CERCADO_MS; Date.now() < fim; await this.#ctx.respirar(400)) {
			const e = await corpo.estado();
			await this.#perdas.ver(this.#ctx, e);
			if (e.vida <= 0) throw new Morreu("morri em cima da coluna");
			if (e.y < y - 1 || e.vida < maior - 1 || e.vida >= e.vidaMaxima - 2) return true;
			maior = Math.max(maior, e.vida);
			const deles = (await corpo.entidades(14, ["hostile"])).filter((x) => hostil(corpo, x));
			if (deles.some((x) => !SO_NO_CHAO.has(x.tipo))) return true;
			// Sem comida a vida não volta, mas descer no meio deles é pior: só quando forem embora.
			if (e.fome < FOME_PARA_CURAR && !(await comer(this.#ctx)) && deles.length === 0) return true;
		}
		return true;
	}

	/** `pular`: quantos dos melhores rumos já não o levaram a lugar nenhum. `basta`: já está longe que chegue. */
	async #afastar(e: Estado, de: readonly Pos[], pular = 0, basta?: () => Promise<boolean>): Promise<boolean> {
		const { corpo } = this.#ctx;
		const melhores = await secosPrimeiro(this.#ctx, e, rumosDeFuga(e, de).slice(0, 5 + pular)), livres = await passosLivres(this.#ctx, e, melhores);
		// Contra a parede, o caminho para longe dá a volta por cima do monstro: antes, os lados em que se corre reto.
		const rumos = [...melhores.filter((_, i) => livres[i]! >= PASSOS_DE_FUGA), ...melhores.filter((_, i) => livres[i]! < PASSOS_DE_FUGA)].slice(pular, pular + 5);
		const [pior] = [...de].sort((p, q) => noPlano(p, e) - noPlano(q, e));
		for (const a of rumos) {
			const p = { x: e.x + Math.cos(a) * 20, y: e.y, z: e.z + Math.sin(a) * 20 };
			if (!(await corpo.ir(p, { alcance: 4, cavar: false, empilhar: false, segundos: 6 }))) continue;
			// Inteiro, um tombo custa menos que ser alcançado; com pouca vida, é o tombo que mata.
			const freio = new Freio(Math.max(QUEDA_QUE_DOI, 2 + e.vida / 3));
			const partiu = Date.now();
			let preso = false, deEncontro = false;
			await esperarAte(this.#ctx, 5000, async () => {
				const [n, agora] = await Promise.all([corpo.navegacao(), corpo.estado()]);
				await this.#perdas.ver(this.#ctx, agora);
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				preso = n.ativa && noPlano(agora, e) < 2;
				// Da água, o caminho para longe às vezes sai pela margem em que o perigo está.
				deEncontro = pior !== undefined && noPlano(agora, pior) < noPlano(e, pior) - 0.6;
				return !n.ativa || deEncontro || (preso && Date.now() - partiu > 900) || await basta?.() || freio.ver(this.#ctx, agora, n.movimento);
			});
			await corpo.parar();
			// Um tronco ou uma parede no caminho: parado ali ele apanha de todos. Tenta outro lado.
			// E se o caminho passa por eles, o seguinte costuma passar também: sai correndo em linha reta.
			if (deEncontro) break;
			if (preso && a !== rumos.at(-1)) continue;
			return true;
		}
		const aqui = await corpo.estado();
		const rumo = await rumoSeguro(this.#ctx, aqui, rumos);
		// Encurralado na beira: pular é pior que ficar.
		if (rumo === undefined) return true;
		const longe = { x: aqui.x + Math.cos(rumo) * 30, z: aqui.z + Math.sin(rumo) * 30 };
		await corpo.olhar({ ...longe, y: aqui.y + 1.6 });
		// Um pulo correndo leva uns quatro blocos, e no ar não se freia: só pula se depois dele ainda há chão.
		const pulo = { x: Math.cos(rumo) * 4, z: Math.sin(rumo) * 4 };
		const correr = async (e: Pos) => corpo.teclas({ frente: true, correr: true, pular: !(await beirada(this.#ctx, { x: e.x + pulo.x, y: Math.floor(e.y + 0.01), z: e.z + pulo.z }, longe)) });
		await correr(aqui);
		try {
			// São uns dez blocos, e o que ele olhou antes de partir acaba na metade.
			await esperarAte(this.#ctx, 1500, async () => {
				const e = await corpo.estado();
				if (!(await beirada(this.#ctx, { ...e, y: Math.floor(e.y + 0.01) }, longe))) {
					await correr(e);
					return false;
				}
				await corpo.teclas({ agachar: true });
				await this.#ctx.respirar(400);
				return true;
			});
		} finally {
			await corpo.teclas({});
		}
		return true;
	}
}

/** Quem o matou costuma sumir dali em poucos minutos, sem ninguém por perto. */
const DEIXAR_MS = 5 * 60_000;
/**
 * Quem o matou ainda está lá, e ele volta com os mesmos itens e o mesmo pedido: por uns minutos, procura o material em
 * outros pedaços do mapa. O creeper que explodiu não conta, porque já não existe.
 */
async function deixarQuemMatou(ctx: Contexto): Promise<void> {
	const e = await ctx.corpo.estado();
	const vivos = (await ctx.corpo.entidades(14, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 6);
	const [saqueador] = (await ctx.corpo.entidades(40, ["hostile"])).filter((x) => SAQUEADORES.has(x.tipo));
	if (saqueador) marcarBando(ctx, { ...saqueador, dimensao: e.dimensao });
	const ate = Date.now() + DEIXAR_MS;
	ondeMorreu.set(ctx.corpo, { x: e.x, y: e.y, z: e.z, dimensao: e.dimensao, ate });
	for (const x of vivos) for (const dx of [-8, 8]) for (const dz of [-8, 8]) {
		const k = pedacoRuim({ x: x.x + dx, z: x.z + dz });
		ctx.evitar.set(k, Math.max(ate, ctx.evitar.get(k) ?? 0));
	}
	if (vivos.length > 0) ctx.registrar(`deixo ${texto(e)} por uns minutos: ${[...new Set(vivos.map((x) => x.tipo))].join(", ")} ainda está lá`);
}
const ondeMorreu = new WeakMap<object, Pos & { dimensao: string; ate: number }>();
/** Morreu ali há pouco e ainda é noite: chegar perto de novo, de repente e sem armadura, é morrer outra vez. */
export function voltaAoPerigo(ctx: Contexto, destino: Pos, dimensao: string, agora = Date.now()): boolean {
	const m = ondeMorreu.get(ctx.corpo);
	return m !== undefined && m.ate > agora && m.dimensao === dimensao && noPlano(m, destino) < 64 && eNoite(ctx, agora) !== false;
}
/** A mesma marca que a mineração põe no pedaço do mapa onde nenhum bloco serve. */
const pedacoRuim = (p: { x: number; z: number }) => `molhado:${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}`;

/** Quanto de vida a briga custa, matando um de cada vez enquanto os outros batem. */
function custoDaBriga(deles: readonly Entidade[], arma = "", vestido: readonly (string | undefined | null)[]): number {
	const golpe = forcaDoGolpe(arma);
	const protecao = vestido.reduce((s, x) => s + (x ? (/_chestplate$/.test(x) ? 6 : /_leggings$/.test(x) ? 5 : 2) * (/^(?:leather|golden|chainmail)_/.test(x) ? 0.6 : 1) : 0), 0) * 0.04;
	let segundos = 0;
	let custo = 0;
	for (const x of deles.toSorted((a, b) => (a.vida ?? 20) - (b.vida ?? 20))) {
		segundos += Math.ceil((x.vida ?? 20) / (golpe * 0.92)) * esperaDoGolpe(arma) / 1000;
		// O golpe o empurra: só uma parte dos ataques dele chega.
		custo += segundos * (ARQUEIROS.has(x.tipo) ? 1.5 : x.tipo === "polar_bear" ? 14 : 3) * 0.35;
	}
	return custo * (1 - protecao);
}
/** Vinte de vida no soco são catorze segundos de flechada; com a picareta, sete. Só acaba com o que já está no fim. */
const arqueiroNoSoco = (inimigos: readonly Entidade[], arma: string | undefined, vestido: readonly (string | undefined | null)[]): boolean =>
	!/_(?:sword|axe)$/.test(arma ?? "") && !vestido.some((v) => v != null && /_(?:chestplate|leggings)$/.test(v))
	&& inimigos.some((x) => ARQUEIROS.has(x.tipo) && x.distancia <= 14 && (x.vida ?? 20) > 3);
/** Um só ele pode enfrentar, menos o arqueiro sem ter arma. De dois em diante, só se sobrar vida no fim. */
function contaFecha(e: Estado, inimigos: readonly Entidade[], arma: string | undefined, vestido: readonly (string | undefined | null)[]): boolean {
	const perto = inimigos.filter((x) => x.distancia <= 9 && x.tipo !== "creeper");
	return !arqueiroNoSoco(inimigos, arma, vestido) && (perto.length < 2 && perto[0]?.tipo !== "polar_bear" || custoDaBriga(perto, arma, vestido) < e.vida - 4);
}

/** Sem espada nem machado, a picareta ainda bate três vezes mais forte que a mão. */
const armaOuFerramenta = (pilhas: readonly Pilha[]) => melhorArma(pilhas) ?? pilhas.find((p) => p.item.endsWith("_pickaxe")) ?? pilhas.find((p) => p.item.endsWith("_shovel"));
/** Antes disto o golpe sai fraco. */
const esperaDoGolpe = (item = "") => (item.endsWith("_axe") ? 1100 : item.endsWith("_shovel") ? 1000 : item.endsWith("_pickaxe") ? 850 : 640);

/**
 * Para onde correr, do melhor para o pior. Só nos quatro lados do mundo e nas diagonais: entre um e outro o navegador vai
 * em zigue-zague, a três blocos por segundo em vez de cinco, e o esqueleto o acompanha.
 */
function rumosDeFuga(e: Pos, deles: readonly Pos[]): number[] {
	// Quem está mais perto pesa mais: entre dois, o meio deles pode ser ele mesmo.
	const peso = (p: Pos) => 1 / Math.max(1, noPlano(p, e)) ** 2;
	const a = Math.atan2(deles.reduce((s, p) => s + (e.z - p.z) * peso(p), 0), deles.reduce((s, p) => s + (e.x - p.x) * peso(p), 0));
	if (deles.length < 2) return OITO_RUMOS.toSorted((p, q) => virada(p, a) - virada(q, a));
	// Só com o peso, fugir do que está na frente leva para cima do que está atrás: vale a folga que sobra de todos.
	const vale = new Map(OITO_RUMOS.map((r) => [r, Math.min(...deles.map((p) => passaA(e, p, r))) - virada(r, a) * 0.3]));
	return OITO_RUMOS.toSorted((p, q) => vale.get(q)! - vale.get(p)!);
}
/** Na água ele anda a metade do passo e não tem onde se fechar: entre dois rumos bons, o do chão. */
async function secosPrimeiro(ctx: Contexto, e: Estado, rumos: number[]): Promise<number[]> {
	if (e.naAgua) return rumos;
	const p = pes(e);
	const ver = rumos.flatMap((a) => [4, 9].flatMap((d) => [0, -1, -2, -3, -4].map((y) => mais(p, Math.round(Math.cos(a) * d), y, Math.round(Math.sin(a) * d)))));
	const vistos = await ctx.corpo.blocos(ver);
	const molhado = (i: number) => [0, 1].some((k) => vistos.slice(i * 10 + k * 5, i * 10 + k * 5 + 5).find((b) => !b.ar)?.id === "water");
	const secos = rumos.filter((_, i) => !molhado(i));
	return [...secos, ...rumos.filter((a) => !secos.includes(a))];
}
const OITO_RUMOS = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4);
const virada = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

const OLHO_DO_CREEPER = 1.45;
/** Atrás da parede, a partir daqui um bloco a menos põe os dois frente a frente. */
const PERTO_DEMAIS = 4;

/** As células por onde passa a linha entre dois pontos, do primeiro para o segundo. */
function naLinha(de: Pos, ate: Pos): Pos[] {
	const passos = Math.max(1, Math.ceil(distancia(de, ate) * 5));
	const celulas = new Map<string, Pos>();
	for (let i = 0; i <= passos; i++) {
		const f = i / passos;
		const c = { x: Math.floor(de.x + (ate.x - de.x) * f), y: Math.floor(de.y + (ate.y - de.y) * f), z: Math.floor(de.z + (ate.z - de.z) * f) };
		celulas.set(chave(c), c);
	}
	return [...celulas.values()];
}

/** O corpo dele toca esta célula: ali o jogo não deixa pôr bloco. */
const encosta = (e: Pos, c: Pos) => Math.abs(c.x + 0.5 - e.x) < 0.8 && Math.abs(c.z + 0.5 - e.z) < 0.8 && c.y + 1 > e.y + 0.01 && c.y < e.y + 1.8;

/** Com um bloco na altura da cabeça (folha, neve) o jogo o deita: os olhos descem, e o creeper o vê por baixo do que parecia escondê-lo. */
const olhosDeitado = (e: Pos): Pos => ({ x: e.x, y: e.y + 0.4, z: e.z });

/** É assim que o creeper decide se acende: dos olhos dele aos olhos do alvo. */
async function seVeem(ctx: Contexto, x: Pos, e: Estado): Promise<boolean> {
	const dele = { ...x, y: x.y + OLHO_DO_CREEPER }, linha = await ctx.corpo.blocos(naLinha(olhos(e), dele));
	if (!linha.some(temBloco)) return true;
	return temBloco(linha[0]) && !(await ctx.corpo.blocos(naLinha(olhosDeitado(e), dele))).some(temBloco);
}

/** Andando, sem cavar, ele chega a mais de 8 blocos do creeper sem passar por ele? */
async function temSaida(ctx: Contexto, e: Estado, x: Pos): Promise<boolean> {
	const p = pes(e);
	const pedir: Pos[] = [];
	for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) for (let y = -4; y <= 6; y++) pedir.push(mais(p, dx, y, dz));
	const partes = await Promise.all(Array.from({ length: Math.ceil(pedir.length / 500) }, (_, i) => ctx.corpo.blocos(pedir.slice(i * 500, i * 500 + 500))));
	const vistos = new Map(partes.flat().map((b) => [chave(b), b]));
	const vazio = (c: Pos) => { const b = vistos.get(chave(c)); return b !== undefined && b.carregado && b.altura === 0 && !MACHUCA.test(b.id); };
	const cabe = (c: Pos) => vazio(c) && vazio(mais(c, 0, 1, 0));
	const fila = [p];
	const jaFoi = new Set([chave(p)]);
	for (const c of fila) {
		if (distancia(centro(c), x) >= 8 || Math.max(Math.abs(c.x - p.x), Math.abs(c.z - p.z)) >= 8) return true;
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			let v = mais(c, dx, 0, dz);
			if (!cabe(v)) {
				if (!vazio(mais(c, 0, 2, 0)) || !cabe(mais(v, 0, 1, 0))) continue;
				v = mais(v, 0, 1, 0);
			}
			for (let k = 0; k < 3 && vazio(mais(v, 0, -1, 0)); k++) v = mais(v, 0, -1, 0);
			if (vazio(mais(v, 0, -1, 0)) || jaFoi.has(chave(v)) || distancia(centro(v), x) < Math.min(2.5, distancia(e, x) - 0.5)) continue;
			jaFoi.add(chave(v));
			fila.push(v);
		}
	}
	return false;
}

/** Quem só bate de perto, cinco blocos acima ou abaixo, não o alcança; a flecha e a poção, sim. */
const naAltura = (x: Entidade, e: Pos) => Math.abs(x.y - e.y) < (DE_LONGE.has(x.tipo) ? 10 : 5);

/** A espada chega a três blocos dos olhos até o corpo do outro, e não até os pés dele. */
function noBraco(e: Pos, x: Pos, alcance = 2.8): boolean {
	const fora = (d: number, folga: number) => Math.max(0, Math.abs(d) - folga);
	const olho = e.y + 1.62;
	const dy = olho > x.y + 1.9 ? olho - x.y - 1.9 : Math.max(0, x.y - olho);
	return Math.hypot(fora(x.x - e.x, 0.3), dy, fora(x.z - e.z, 0.3)) <= alcance;
}
/** O braço inteiro: contra o creeper cada palmo conta, porque ele acende a três blocos. */
const BRACO = 2.98;
/** Enquanto a arma se refaz ele recua até aqui: se o creeper acendeu sem que se visse, a esta distância a explosão já não o alcança. */
const RECUA_A = 6.2;

/** Nada inteiro entre os olhos de um e os do outro. */
export async function naMira(ctx: Contexto, de: Pos, ate: Pos): Promise<boolean> {
	const passos = Math.ceil(distancia(de, ate) * 2);
	const linha = Array.from({ length: Math.max(0, passos - 1) }, (_, i) => {
		const f = (i + 1) / passos;
		return pes({ x: de.x + (ate.x - de.x) * f, y: de.y + 1.6 + (ate.y - de.y) * f, z: de.z + (ate.z - de.z) * f });
	});
	return linha.length === 0 || !(await ctx.corpo.blocos(linha)).some(temBloco);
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
	const agora = await corpo.estado();
	if (agora.vida <= 0) throw new Morreu("morri fugindo");
	const subiu = agora.y - e.y;
	ctx.registrar(`subi ${subiu.toFixed(0)} blocos para fugir`);
	return subiu >= 1.9;
}

/** Com tudo isto de carne crua na mochila, comer uma ou duas não faz falta. */
const SOBRA_DE_CARNE = 8;

export async function comer(ctx: Contexto): Promise<boolean> {
	const pilhas = await ctx.corpo.inventario();
	const { fome: antes } = await ctx.corpo.estado();
	// Carne crua espera a fornalha: comida na hora, enche três vezes menos, e ele passaria o dia caçando. Frango cru ainda envenena.
	const cruas = pilhas.filter((p) => eCrua(p.item) && p.item !== "chicken");
	const comida = melhorComida(cruas.length > 0 ? pilhas.filter((p) => p.item !== "chicken") : pilhas);
	// Com carne de sobra e fome que já não o deixa correr, esperar a fornalha custa mais do que a carne.
	const ate = comida?.item === "chicken" ? 0 : cruas.reduce((s, p) => s + p.quantidade, 0) >= SOBRA_DE_CARNE ? 6 : 2;
	if (!comida || (eCrua(comida.item) && antes > ate)) return false;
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

const VIRA_TERRA = /^(?:grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium)$/;
/** O que sai dele serve para fechar a boca do buraco. */
export const viraTampa = (b: Bloco | undefined): boolean => b !== undefined && b.soltaItem !== false && (VIRA_TERRA.test(b.id) || ((b.id === "stone" || BLOCOS_COMUNS.includes(b.id)) && b.soltaItem === true));
/**
 * Cava três blocos para baixo e tampa. Em terreno firme as paredes já estão prontas, então é mais
 * rápido que erguer um abrigo e funciona em encosta, onde a parede não teria apoio.
 */
async function enterrar(ctx: Contexto, p: Pos, temBlocos: boolean, tampar: (onde: Pos) => Promise<boolean>, depressa = false): Promise<boolean> {
	const { corpo } = ctx;
	// Ao pé de um degrau ou de um tronco a tampa se apoia nele: dois blocos bastam, e é um segundo a menos à mostra.
	const lados = await corpo.blocos([mais(p, 1, 0, 0), mais(p, -1, 0, 0), mais(p, 0, 0, 1), mais(p, 0, 0, -1)]), degrau = lados.some((b) => temBloco(b) && b.altura === 1);
	// Sem degrau, um bloco posto ao lado faz as vezes dele, e custa a quarta parte do terceiro bloco de fundo.
	const escora = depressa && !degrau && temBlocos, rasa = degrau || escora;
	const fundo = (rasa ? [-1, -2] : [-1, -2, -3]).map((y) => mais(p, 0, y, 0));
	const poco = await corpo.blocos(fundo, true);
	const emVolta = await corpo.blocos([mais(p, 0, -fundo.length - 1, 0), ...fundo.flatMap((f) => [mais(f, 1, 0, 0), mais(f, -1, 0, 0), mais(f, 0, 0, 1), mais(f, 0, 0, -1)])]);
	if (!poco.every((b) => temBloco(b) && b.dureza >= 0 && b.dureza <= 2 && b.soltaItem !== false) || !emVolta.every(temBloco)) return false;
	// De mãos vazias, a tampa é a própria terra que sai do buraco.
	if (!temBlocos && !poco.some(viraTampa)) return false;
	if (escora) {
		let pos = false;
		for (const l of lados.filter((b) => b.altura === 0)) if (await tampar(l)) { pos = true; break; }
		if (!pos) return false;
	}
	for (const b of fundo) {
		if (!(await quebrar(ctx, b))) return false;
		// Só depois de pousar: no meio da queda a cabeça ainda ocupa o lugar da tampa.
		await esperarAte(ctx, 800, async () => {
			const e = await corpo.estado();
			return e.noChao && pes(e).y <= b.y;
		});
	}
	if (!temBlocos) await esperarAte(ctx, 2_000, async () => (await corpo.inventario()).some((x) => BLOCOS_COMUNS.includes(x.item)));
	return await tampar(rasa ? p : fundo[0]!) && estaFechado(ctx);
}

/** Abrigo de emergência: enterra-se ou, se o chão não deixar, fecha todos os lados com blocos comuns. `depressa`: eles já vêm, e só vale o chão. */
export async function abrigar(ctx: Contexto, depressa = false): Promise<void> {
	const { corpo } = ctx;
	if (await estaFechado(ctx)) return;
	const inicio = Date.now();
	await corpo.parar();
	// Quem vinha correndo ainda desliza: a célula escolhida antes de parar já não é a dele, e o corpo fica no lugar das paredes.
	const assentar = async (): Promise<Estado> => {
		let agora = await corpo.estado();
		for (let i = 0; i < 6; i++) {
			await ctx.respirar(100);
			const antes = agora;
			agora = await corpo.estado();
			if (agora.noChao && noPlano(antes, agora) < 0.03) break;
		}
		return agora;
	};
	let p = pes(await assentar());
	const itens = contar(await corpo.inventario());
	const material = BLOCOS_COMUNS.filter((b) => (itens.get(b) ?? 0) > 0).sort((a, b) => itens.get(b)! - itens.get(a)!);
	let postos = 0;
	const por = async (onde: Pos): Promise<boolean> => {
		if (await faltaAr(ctx)) throw new Falha("fiquei sem ar fechando o abrigo");
		if (temBloco((await corpo.blocos([onde]))[0])) return true;
		// Com o corpo dele no lugar o jogo recusa qualquer bloco: pedir de novo é perder o tempo de fugir.
		if (encosta(await corpo.estado(), onde)) return false;
		for (const b of material.length > 0 ? material : BLOCOS_COMUNS) {
			if ((contar(await corpo.inventario()).get(b) ?? 0) === 0) continue;
			if (await colocar(ctx, onde, b)) {
				postos++;
				return true;
			}
			// Com um monstro no lugar da parede o jogo recusa o bloco: um golpe o empurra para fora.
			const intruso = (await corpo.entidades(4, ["hostile"])).find((x) => noPlano(x, centro(onde)) < 1.2 && Math.abs(x.y - onde.y) < 2);
			// Empurrar um neutro calmo seria comprar a briga.
			if (!intruso || !hostil(corpo, intruso)) return false;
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
	for (let i = 0; i < 3; i++) {
		await centralizar(ctx, p);
		const e = await assentar();
		// Mais que isto e ele pisa em dois blocos: cavado o de baixo, não desce, e no do lado nada cabe.
		if (Math.max(Math.abs(e.x - centro(p).x), Math.abs(e.z - centro(p).z)) <= 0.2) break;
		p = pes(e);
	}
	// Boiando não há onde se apoiar, e fechado na água ele se afoga.
	if (await cabecaNaAgua(ctx) || !(await esperarAte(ctx, 800, async () => (await corpo.estado()).noChao))) throw new Falha("aqui não dá para fechar um abrigo: não tenho pé");
	// Com um deles encostado, o buraco aberto vira a cova dos dois.
	const colados = (await corpo.entidades(6, ["hostile"])).filter((x) => hostil(corpo, x) && Math.abs(x.y - p.y) < 2);
	if (colados.length >= 2) throw new Falha("cercado demais para fechar um abrigo aqui");
	if (await enterrar(ctx, p, material.length > 0, por, depressa)) {
		ctx.registrar(`abrigo cavado em ${texto(p)}, em ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
		return;
	}
	if (depressa) throw new Falha("este chão não dá para me enterrar depressa");
	p = pes(await corpo.estado());
	const abertas = (await corpo.blocos(paredes(p))).filter((b) => !temBloco(b)).length;
	if (material.reduce((s, b) => s + itens.get(b)!, 0) < abertas + 1) throw new Falha("poucos blocos para um abrigo");
	const teto = mais(p, 0, 2, 0);
	// O lado de onde vem o perigo fecha primeiro.
	const perigo = (await corpo.entidades(16, ["hostile"])).find((x) => hostil(corpo, x));
	const ordem = perigo ? paredes(p).sort((a, b) => (a.y === teto.y ? 1 : 0) - (b.y === teto.y ? 1 : 0) || noPlano(centro(a), perigo) - noPlano(centro(b), perigo)) : paredes(p);
	for (let volta = 0; volta < 3; volta++) {
		const antes = postos;
		if ((await corpo.estado()).vida <= 0) throw new Morreu("morri fechando o abrigo");
		for (const celula of ordem) {
			if (celula.y === teto.y && !(await por(celula))) await por(mais(p, 1, 2, 0));
			if (!(await por(celula)) && celula.y === p.y) await por(mais(celula, 0, -1, 0));
		}
		// Na beira de uma copa ou de um barranco não há onde encostar bloco nenhum: insistir é ficar apanhando.
		if (await estaFechado(ctx)) {
			if ((await corpo.estado()).vida <= 0) throw new Morreu("morri fechando o abrigo");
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
	let tentouSair = false;
	for (let teto = maximoMs; Date.now() - inicio < teto; ) {
		const e = await ctx.corpo.estado();
		if (e.vida <= 0) throw new Morreu("morri no abrigo");
		if (!(await estaFechado(ctx)) || await faltaAr(ctx)) return true;
		const porAqui = (await ctx.corpo.entidades(8, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 4);
		if (porAqui.some((x) => dentroComEle(x, e))) return true;
		const naPorta = porAqui.length;
		const cercado = naPorta > 0;
		// Abrir com dois ou mais do lado de fora é morrer no buraco.
		teto = naPorta >= 2 ? Math.max(maximoMs, CERCADO_MS) : maximoMs;
		if (e.vida >= e.vidaMaxima - 3 && !cercado) return true;
		if (e.vida >= e.vidaMaxima - 3 && naPorta >= 2 && !tentouSair) {
			tentouSair = true;
			// Com eles em cima da tampa, sai cavando de lado, sem abrir para o céu: longe da vista eles o perdem.
			if (await trabalharFechado(ctx, { pode: (_, calmoHa) => calmoHa > 5_000 })) return true;
		}
		const semCura = e.fome < 18 && !(await comer(ctx));
		if (semCura && (!cercado || Date.now() - inicio > 15_000)) return false;
		await ctx.respirar(1000);
	}
	return true;
}

/** No mesmo buraco. Com uma parede no meio ninguém chega a tão perto. */
const dentroComEle = (x: Entidade, e: Pos) => noPlano(x, e) < 1.1 && Math.abs(x.y - e.y) < 1.5;

const CERCADO_MS = 4 * 60_000;
const DIA_MS = 20 * 60_000;
const ANOITECE_MS = 10.5 * 60_000;
/** A mesma hora na conta do jogo. */
const ESCURECE = ANOITECE_MS / 50;

/** A hora pula quando todos dormem ou alguém a muda, e uma leitura pode vir atrasada: um minuto achando que é dia basta para sair do abrigo e morrer. */
const RELER_A_HORA_MS = 15_000;
/**
 * Lê a hora do mundo, que o golem-cliente informa, no máximo uma vez a cada quinze segundos. Sem ele, só se sabe a hora
 * contando a partir de quando acordou em uma cama. `jaJa`: pergunta mesmo que tenha perguntado há pouco.
 */
export async function acertarRelogio(ctx: Contexto, jaJa = false): Promise<void> {
	if (!jaJa && Date.now() - (relogios.get(ctx.memoria) ?? 0) < RELER_A_HORA_MS) return;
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

const ESPERA_PELA_CAMA_MS = 150_000;
/** Há quanto tempo anoiteceu, em ms. */
/** Quanto falta para o sol nascer. */
export function faltaClarear(ctx: Contexto, agora = Date.now()): number | undefined {
	const amanheceu = ctx.memoria.guardado<number>("amanheceu");
	return amanheceu === undefined ? undefined : DIA_MS - (agora - amanheceu) % DIA_MS;
}
function noiteHa(ctx: Contexto, agora = Date.now()): number | undefined {
	const amanheceu = ctx.memoria.guardado<number>("amanheceu");
	return amanheceu === undefined ? undefined : (agora - amanheceu) % DIA_MS - ANOITECE_MS;
}
async function temCama(ctx: Contexto, e: Estado): Promise<boolean> {
	const minha = ctx.memoria.guardado<Pos | null>("cama");
	return (minha != null && distancia(minha, e) < 48) || (await ctx.corpo.inventario()).some((p) => p.item.endsWith("_bed"));
}

/** Quanto falta para anoitecer, em ms. Zero se já é noite; `undefined` quando ele não sabe a hora. */
export function faltaParaNoite(ctx: Contexto, agora = Date.now()): number | undefined {
	const amanheceu = ctx.memoria.guardado<number>("amanheceu");
	return amanheceu === undefined ? undefined : Math.max(0, ANOITECE_MS - ((agora - amanheceu) % DIA_MS));
}

/** O jogo não deixa deitar com monstro a menos disto da cama. */
const PERTO_DA_CAMA = 8;
/** Quantas vezes, de 5 em 5 s, ele espera o monstro ir embora. */
const ESPERAS_PELO_MONSTRO = 12;

/** Tenta dormir na cama dele ou, sem ela por perto, na mais próxima. O jogo só deixa à noite e sem monstros por perto. */
export async function dormirNaCama(ctx: Contexto): Promise<boolean> {
	const { corpo } = ctx;
	const e = await corpo.estado(), minha = ctx.memoria.guardado<Pos | null>("cama");
	const camas = (await corpo.varrer(2)).pontos.filter((p) => p.id.endsWith("_bed")).sort((a, b) => distancia(a, e) - distancia(b, e));
	// No dormitório a mais perto pode ser a de outro, já deitado nela.
	const minhaCama = camas.find((p) => minha && distancia(p, minha) === 0);
	const primeira = minhaCama ?? camas[0];
	ctx.memoria.guardar("tentouDormir", Date.now());
	if (!primeira || distancia(primeira, e) > 24) return false;
	let cama: Pos = primeira;
	const deitado = () => deitadoEm(ctx, cama);
	let { vida } = e, cabeceira = await cabeceiraDe(ctx, cama);
	let ferido = false, dePe = e;
	const apanhou = async () => ferido ||= (await corpo.estado()).vida < vida;
	for (let vez = 0, semMotivo = 0; ; vez++) {
		if (distancia(olhos(await corpo.estado()), centro(cama)) > 3) await irPara(ctx, centro(cama), { alcance: 2 });
		dePe = await corpo.estado();
		await corpo.olhar(centro(cama));
		await corpo.usarEm(cama);
		if (await esperarAte(ctx, 1500, deitado)) break;
		const monstros = () => quemImpede(ctx, cabeceira);
		const [perto] = await monstros();
		// O monstro pode ter saído bem agora: sem motivo à vista, vale mais uma tentativa.
		if ((!perto && ++semMotivo > 1) || vez >= ESPERAS_PELO_MONSTRO || await apanhou()) {
			const p = await corpo.estado();
			ctx.registrar(`não deitou: estou em ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)}, cama em ${texto(cama)}, ${perto ? `${perto.tipo} por perto` : "nenhum monstro por perto"}`);
			return false;
		}
		if (!perto) continue;
		if (vez % 4 === 0) {
			if (await matarParaDormir(ctx, perto, cabeceira)) {
				// O que ele perdeu na briga não é de quem apanha ao lado da cama.
				[vida, ferido, semMotivo] = [(await corpo.estado()).vida, false, 0];
				continue;
			}
			const outra = await outraCamaLivre(ctx, camas, cama);
			if (outra) {
				ctx.registrar(`${perto.tipo} perto demais da minha cama: durmo na de ${texto(outra)}`);
				[cama, cabeceira, vida, ferido] = [outra, await cabeceiraDe(ctx, outra), (await corpo.estado()).vida, false];
				continue;
			}
		}
		if (vez === 0) ctx.registrar(`${perto.tipo} perto demais da cama: espero ele ir embora`);
		await esperarAte(ctx, 5_000, async () => await apanhou() || (await monstros()).length === 0);
		// Dali ele vê gente, e fica. Quem tem armadura sai primeiro; os outros, se ninguém saiu.
		if (vez % 4 === (await armadurado(ctx) ? 0 : 2) && !(await apanhou()) && (await monstros()).some((x) => x.uuid === perto.uuid)) await levarParaLonge(ctx, cama, perto, PERTO_DA_CAMA);
	}
	ctx.registrar("dormindo");
	const [armada] = await corpo.blocos([cama]);
	// Em equipe a noite só passa com o último na cama, e ele pode estar vindo de longe.
	const saiu = await esperarAte(ctx, ctx.equipe ? 180_000 : 30_000, async () => await apanhou() || !(await deitado())).catch(async (x: unknown) => {
		// Mandaram fazer outra coisa, e deitado ele não obedeceria. Sem a cama no lugar, quem pedir cama a ele arma de novo.
		// A quebra leva um instante, e a ordem seguinte a cancelaria: só sai daqui de pé. O serviço já parou, e `ctx` não espera mais.
		for (let i = 0; i < 24 && await deitado(); i++) {
			if (i % 8 === 0) await corpo.quebrar(cama);
			await new Promise((ok) => setTimeout(ok, 200));
		}
		if (armada?.id.endsWith("_bed") && !(await corpo.blocos([cama]))[0]!.id.endsWith("_bed")) largueiACama(ctx, cama, armada.estado);
		throw x;
	});
	if (await deitado()) await levantar(ctx, cama, dePe);
	// Quem apanha acorda no meio da noite. A hora nova chega um instante depois de ele levantar.
	const dia = saiu && !ferido && await esperarAte(ctx, 2000, async () => (await corpo.hora().catch(() => undefined) ?? 0) % 24_000 < ESCURECE);
	if (dia) ctx.memoria.guardar("amanheceu", Date.now());
	else ctx.registrar(ferido ? "me acertaram na cama: levantei" : "a noite não passou: levantei");
	// Quem se deita numa cama passa a renascer nela: volta a marcar a sua.
	if (minhaCama && cama !== minhaCama) {
		await irPara(ctx, centro(minhaCama), { alcance: 2 });
		await corpo.olhar(centro(minhaCama));
		await corpo.usarEm(minhaCama);
	}
	return dia;
}
