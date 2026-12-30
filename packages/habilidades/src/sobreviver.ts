import type { Entidade, Estado, Pos } from "@golem/corpo";
import { embravecer, encostaNoQueMachuca, Golpes, hostil, MACHUCA, Perdas } from "./bravos.ts";
import { centro, chave, type Contexto, contar, distancia, esperarAte, Falha, mais, Morreu, noPlano, olhos, pes, texto } from "./contexto.ts";
import { colocar } from "./fabricar.ts";
import { cabecaNaAgua, faltaAr, tomarFolego } from "./folego.ts";
import { BLOCOS_COMUNS, eCrua, melhorArma, melhorComida, segurar } from "./inventario.ts";
import { quebrar, temBloco } from "./minerar.ts";
import { centralizar, irPara } from "./mover.ts";
import { dentroDe, protegidas } from "./protegidas.ts";
import { beirada, Freio, QUEDA_QUE_DOI, rumoSeguro } from "./queda.ts";

/** Abaixo disto a vida não volta sozinha. */
const FOME_PARA_CURAR = 18;
const VIDA_CRITICA = 8;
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
/** Batem só de perto e não escalam. O creeper fica de fora: explode embaixo da coluna. */
const SO_NO_CHAO = new Set(["zombie", "husk", "zombie_villager", "drowned", "slime", "zombified_piglin", "piglin_brute", "vindicator"]);
const DE_LONGE = new Set(["skeleton", "stray", "bogged", "pillager", "witch", "parched"]);

/** A bruxa e o arqueiro só atacam de mais perto que isto. */
const LONGE_DA_MIRA = 16;

/** O que acontece sem pensar, no meio de qualquer tarefa: respirar, lutar, recuar e comer. */
export class Reflexos {
	readonly #ctx: Contexto;
	/** Alvos que ele não alcança, como um zumbi atrás da parede. */
	readonly #ignorar = new Map<string, { ate: number; vida: number }>();
	/** Creepers de que já se afastou ainda longe: atrás de uma parede, eles o fariam fugir sem parar. */
	readonly #evitados = new Map<string, number>();
	readonly #golpes = new Golpes();
	readonly #perdas = new Perdas();
	/** Quantas vezes já fugiu com pouca vida. */
	recuos = 0;
	#ultima: { vida: number; quando: number } | undefined;
	#semComerAte = 0;
	#semAbrigoAte = 0;
	#semDescansoAte = 0;
	#avisouSemCura = -Infinity;
	#saiuAte = 0;
	/** Com esta vida ou menos ele recua. Cai quando não há como se curar: esconder-se só adiaria o problema. */
	#limite = VIDA_CRITICA;

	constructor(ctx: Contexto) {
		this.#ctx = ctx;
	}

	readonly agir = async (): Promise<boolean> => {
		const { corpo } = this.#ctx;
		const e = await corpo.estado();
		await this.#perdas.ver(this.#ctx, e);
		if (e.vida <= 0) throw new Morreu("morri");
		if (e.vida > VIDA_CRITICA) this.#limite = VIDA_CRITICA;
		if (await faltaAr(this.#ctx, e)) return this.#respirar();
		if (Date.now() - this.#perdas.encostado < 1_000 && Date.now() > this.#saiuAte) {
			this.#saiuAte = Date.now() + 1_500;
			if (await this.#sairDoQueMachuca(e)) return true;
		}
		const inimigos = await this.#inimigos(e);
		const perto = inimigos.filter((x) => x.distancia <= 4.5);
		// O creeper acende a três blocos e mata de uma vez quem está sem armadura: a hora de sair é antes.
		const vindo = inimigos.find((x) => x.tipo === "creeper" && x.distancia > 4.5 && x.distancia <= 7 && Math.abs(x.y - e.y) < 3 && (this.#evitados.get(x.uuid) ?? 0) < Date.now());
		if (vindo) this.#evitados.set(vindo.uuid, Date.now() + 20_000);
		const apanhou = this.#ultima !== undefined && Date.now() - this.#ultima.quando < 2_000 && this.#ultima.vida - e.vida > 1.5;
		this.#ultima = { vida: e.vida, quando: Date.now() };
		if (vindo || perto.length > 0 || await this.#noAlvo(e, inimigos, apanhou)) {
			await corpo.parar();
			await corpo.fechar();
			if (e.vida <= this.#limite && !this.#valeMatar(e, inimigos, melhorArma(await corpo.inventario()) !== undefined)) return this.#recuar(e, inimigos);
			const creeper = perto.find((x) => x.tipo === "creeper") ?? vindo;
			if (creeper) return this.#afastar(e, [creeper]);
			return this.#lutar();
		}
		const comFome = e.fome <= 14 || (e.vida < e.vidaMaxima - 3 && e.fome < 19);
		if (comFome && Date.now() > this.#semComerAte && !inimigos.some((x) => x.distancia < 8)) {
			if (await comer(this.#ctx)) return true;
			this.#semComerAte = Date.now() + 15_000;
		}
		if (e.vida <= VIDA_DE_PARAR && Date.now() > this.#semDescansoAte && inimigos.length === 0) return this.#descansar(e);
		return false;
	};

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

	/** Alguém que ataca de longe já o alcança? A bruxa atira de dez blocos; a flecha, que vem de mais longe, só conta quando acerta. */
	async #noAlvo(e: Estado, inimigos: readonly Entidade[], apanhou: boolean): Promise<boolean> {
		for (const x of inimigos) {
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
		const arma = melhorArma(await corpo.inventario());
		if (arma && arma.espaco < 9) await corpo.selecionar(arma.espaco);
		const espera = arma?.item.endsWith("_axe") ? 1100 : 640;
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
				if (e.vida <= this.#limite && !this.#valeMatar(e, inimigos, arma !== undefined)) {
					await corpo.teclas({});
					return inimigos.length > 0 ? this.#recuar(e, inimigos) : true;
				}
				const x = inimigos.find((i) => i.distancia <= (DE_LONGE.has(i.tipo) ? 14 : 6));
				if (!x) return true;
				if (x.tipo === "creeper" && x.distancia < 4) return this.#afastar(e, [x]);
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
	 * Mesmo com pouca vida: a bruxa sozinha e ao alcance da mão. Apanhando ela só bebe, e correr daria a ela as costas
	 * dele por uns dez blocos de poções.
	 */
	#valeMatar(e: Estado, inimigos: readonly Entidade[], armado: boolean): boolean {
		const [x, outro] = inimigos;
		return armado && x?.tipo === "witch" && x.distancia <= 4 && Math.abs(x.y - e.y) < 1.5 && (!outro || outro.distancia > 8);
	}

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
	async #recuar(e: Estado, inimigos: Entidade[]): Promise<boolean> {
		this.recuos++;
		this.#perdas.dizer(this.#ctx);
		this.#ctx.registrar(`recuando com ${e.vida.toFixed(0)} de vida de ${inimigos.map((i) => i.tipo).join(", ")}`);
		if (!(await estaFechado(this.#ctx))) {
			// Correndo ele é mais rápido que quase todos: cada arrancada aumenta a folga.
			for (let i = 0; i < 7; i++) {
				const agora = await this.#ctx.corpo.estado();
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				// Dentro de um reflexo ninguém mais olha o ar.
				if (await faltaAr(this.#ctx, agora)) return this.#respirar();
				const perto = (await this.#ctx.corpo.entidades(FOLGA_PARA_ABRIGO, ["hostile"])).filter((x) => hostil(this.#ctx.corpo, x) && naAltura(x, agora));
				if (perto.length === 0) break;
				// Dos que só batem de perto, quatro arrancadas bastam. Fechar-se à vista da bruxa é ficar parado para ela.
				const mira = await Promise.all(perto.map(async (x) => DE_LONGE.has(x.tipo) && naMira(this.#ctx, x, agora)));
				if (i >= 4 && !mira.includes(true)) break;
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
		// Já não está onde estava: fugir da posição antiga seria correr de volta para eles.
		const aqui = await this.#ctx.corpo.estado();
		const agora = (await this.#ctx.corpo.entidades(FOLGA_PARA_ABRIGO, ["hostile"])).filter((x) => hostil(this.#ctx.corpo, x) && naAltura(x, aqui));
		return agora.length === 0 || this.#afastar(aqui, agora);
	}

	async #afastar(e: Estado, de: readonly Pos[]): Promise<boolean> {
		const { corpo } = this.#ctx;
		// Quem está mais perto pesa mais: entre dois, o meio deles pode ser ele mesmo.
		const peso = (p: Pos) => 1 / Math.max(1, noPlano(p, e)) ** 2;
		const a = Math.atan2(de.reduce((s, p) => s + (e.z - p.z) * peso(p), 0), de.reduce((s, p) => s + (e.x - p.x) * peso(p), 0));
		for (const desvio of [0, 0.8, -0.8, 1.6, -1.6]) {
			const p = { x: e.x + Math.cos(a + desvio) * 20, y: e.y, z: e.z + Math.sin(a + desvio) * 20 };
			if (!(await corpo.ir(p, { alcance: 4, cavar: false, empilhar: false, segundos: 6 }))) continue;
			// Inteiro, um tombo custa menos que ser alcançado; com pouca vida, é o tombo que mata.
			const freio = new Freio(Math.max(QUEDA_QUE_DOI, 2 + e.vida / 3));
			await esperarAte(this.#ctx, 5000, async () => {
				const [n, agora] = await Promise.all([corpo.navegacao(), corpo.estado()]);
				if (agora.vida <= 0) throw new Morreu("morri fugindo");
				return !n.ativa || freio.ver(this.#ctx, agora, n.movimento);
			});
			await corpo.parar();
			return true;
		}
		const rumo = await rumoSeguro(this.#ctx, e, [0, 0.8, -0.8, 1.6, -1.6].map((desvio) => a + desvio));
		// Encurralado na beira: pular é pior que ficar.
		if (rumo === undefined) return true;
		await corpo.olhar({ x: e.x + Math.cos(rumo) * 8, y: e.y + 1.6, z: e.z + Math.sin(rumo) * 8 });
		await corpo.teclas({ frente: true, correr: true, pular: true });
		try {
			await this.#ctx.respirar(1500);
		} finally {
			await corpo.teclas({});
		}
		return true;
	}
}

/** Quem só bate de perto, cinco blocos acima ou abaixo, não o alcança; a flecha e a poção, sim. */
const naAltura = (x: Entidade, e: Pos) => Math.abs(x.y - e.y) < (DE_LONGE.has(x.tipo) ? 10 : 5);

/** A espada chega a três blocos dos olhos até o corpo do outro, e não até os pés dele. */
function noBraco(e: Pos, x: Pos): boolean {
	const fora = (d: number, folga: number) => Math.max(0, Math.abs(d) - folga);
	const olho = e.y + 1.62;
	const dy = olho > x.y + 1.9 ? olho - x.y - 1.9 : Math.max(0, x.y - olho);
	return Math.hypot(fora(x.x - e.x, 0.3), dy, fora(x.z - e.z, 0.3)) <= 2.8;
}

/** Nada inteiro entre os olhos de um e os do outro. */
async function naMira(ctx: Contexto, de: Pos, ate: Pos): Promise<boolean> {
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
	for (let teto = maximoMs; Date.now() - inicio < teto; ) {
		const e = await ctx.corpo.estado();
		if (e.vida <= 0) throw new Morreu("morri no abrigo");
		if (!(await estaFechado(ctx)) || await faltaAr(ctx)) return true;
		const naPorta = (await ctx.corpo.entidades(8, ["hostile"])).filter((x) => hostil(ctx.corpo, x) && Math.abs(x.y - e.y) < 4).length;
		const cercado = naPorta > 0;
		// Abrir com dois ou mais do lado de fora é morrer no buraco.
		teto = naPorta >= 2 ? Math.max(maximoMs, CERCADO_MS) : maximoMs;
		if (e.vida >= e.vidaMaxima - 3 && !cercado) return true;
		const semCura = e.fome < 18 && !(await comer(ctx));
		if (semCura && (!cercado || Date.now() - inicio > 15_000)) return false;
		await ctx.respirar(1000);
	}
	return true;
}

const CERCADO_MS = 4 * 60_000;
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
