import type { Bloco, Estado, Pos } from "@golem/corpo";
import { chave, type Contexto, noPlano, pes } from "./contexto.ts";

/**
 * O navegador desce morro em degraus de até 3 blocos, que não machucam, mas corre: o embalo pula o degrau do meio e
 * dois ou três viram uma queda só. Como ele não olha a altura, segue empurrando para a frente enquanto cai.
 * Aqui se prevê onde o corpo vai bater. Se for fundo demais, desce-se agachado, um degrau por vez; já no ar, freia-se
 * para cair no mais perto.
 */

/** Do ponto mais alto até onde pousa. O jogo só tira vida a partir de 4. */
export const QUEDA_QUE_DOI = 3.6;
const LADO = 3;
const ADIANTE = 5;
const FUNDO = 8;
/** Quanto a velocidade para o lado se mantém no ar a cada tique, e quanto as teclas a mudam. */
const ATRITO = 0.91;
const EMPURRAO = 0.0196;
const LARGURA = 0.3;
const AGARRA = /^(?:ladder|vine|scaffolding|(?:cave|twisting|weeping)_vines(?:_plant)?)$/;
const agua = (b: Bloco) => /^(?:water|bubble_column|kelp(?:_plant)?|(?:tall_)?seagrass)$/.test(b.id);

/** O corpo no ar: onde está e quanto anda por tique. */
export interface Voo { x: number; y: number; z: number; vx: number; vy: number; vz: number }

/** Quanto já caiu a cada tique depois do ponto mais alto. */
const CAIDO: number[] = [0];
const VELOCIDADE: number[] = [0];
for (let i = 1, v = 0, d = 0; i < 80; i++) {
	d -= v;
	v = (v - 0.08) * 0.98;
	CAIDO.push(d);
	VELOCIDADE.push(v);
}
const tiqueDe = (caido: number) => { const i = CAIDO.findIndex((d) => d >= caido - 0.02); return i < 0 ? CAIDO.length - 1 : i; };

type Ver = (x: number, y: number, z: number) => Bloco | undefined;

/** As células que o corpo, com o centro em (x, z), toca. */
function* sob(x: number, z: number): Generator<[number, number]> {
	for (let i = Math.floor(x - LARGURA); i <= Math.floor(x + LARGURA); i++) for (let j = Math.floor(z - LARGURA); j <= Math.floor(z + LARGURA); j++) yield [i, j];
}

function bate(ver: Ver, x: number, y: number, z: number): boolean {
	for (const [i, j] of sob(x, z)) for (let k = Math.floor(y + 0.01); k <= Math.floor(y + 1.79); k++) {
		const b = ver(i, k, j);
		if (b && b.altura > 0 && k + b.altura > y + 0.01) return true;
	}
	return false;
}

/** Segue o corpo até ele tocar algo. `virar` diz para que lado as teclas empurram a cada tique. `undefined`: não há chão à vista. */
export function pouso(ver: Ver, de: Voo, virar: (v: Voo) => { x: number; z: number }): { x: number; y: number; z: number; macio: boolean } | undefined {
	const v = { ...de };
	for (let t = 0; t < 60; t++) {
		const lado = virar(v);
		v.vx += lado.x * EMPURRAO;
		v.vz += lado.z * EMPURRAO;
		if (bate(ver, v.x + v.vx, v.y, v.z)) v.vx = 0;
		if (bate(ver, v.x + v.vx, v.y, v.z + v.vz)) v.vz = 0;
		v.x += v.vx;
		v.z += v.vz;
		const y = v.y + v.vy;
		let topo = -Infinity;
		for (const [i, j] of sob(v.x, v.z)) for (let k = Math.floor(v.y + 0.01); k >= Math.floor(y) - 1; k--) {
			const b = ver(i, k, j);
			if (b && b.altura > 0 && k + b.altura <= v.y + 0.02 && k + b.altura >= y) topo = Math.max(topo, k + b.altura);
		}
		if (topo > -Infinity) return { x: v.x, y: topo, z: v.z, macio: false };
		const dentro = ver(Math.floor(v.x), Math.floor(y), Math.floor(v.z));
		if (dentro && agua(dentro)) return { x: v.x, y, z: v.z, macio: true };
		v.y = y;
		v.vx *= ATRITO;
		v.vz *= ATRITO;
		v.vy = (v.vy - 0.08) * 0.98;
	}
	return undefined;
}

/** Para que lado apertar para acabar em cima de `alvo`, contando o embalo que ainda resta. Zero: deixar cair. */
export function rumoPara(v: Voo, alvo: { x: number; y: number; z: number }): { x: number; z: number } {
	let n = 0;
	for (let y = v.y, vy = v.vy; y > alvo.y && n < 40; n++) {
		y += vy;
		vy = (vy - 0.08) * 0.98;
	}
	const resto = (1 - ATRITO ** n) / (1 - ATRITO);
	const x = alvo.x - v.x - v.vx * resto;
	const z = alvo.z - v.z - v.vz * resto;
	const d = Math.hypot(x, z);
	return d < 0.08 ? { x: 0, z: 0 } : { x: x / d, z: z / d };
}

/** O lugar que dá para alcançar freando, com a menor queda. `pico`: de onde a queda começou. */
export function ondePousar(ver: Ver, v: Voo, pico: number): { x: number; y: number; z: number; macio: boolean } | undefined {
	let melhor: { alvo: { x: number; y: number; z: number; macio: boolean }; nota: number } | undefined;
	const [cx, cz] = [Math.floor(v.x), Math.floor(v.z)];
	for (let x = cx - LADO; x <= cx + LADO; x++) for (let z = cz - LADO; z <= cz + LADO; z++) for (let y = Math.floor(v.y); y >= Math.floor(pico) - FUNDO; y--) {
		const b = ver(x, y, z);
		if (!b || (b.altura <= 0 && !agua(b))) continue;
		if (b.altura > 0 && y + b.altura > v.y) break;
		const alvo = { x: x + 0.5, y: y + Math.max(b.altura, 0.5), z: z + 0.5 };
		const fim = pouso(ver, v, (q) => rumoPara(q, alvo));
		if (fim) {
			// Quem mira um lugar e pousa em outro está contando com a quina do vizinho: um triz, e passa direto.
			const quina = Math.abs(fim.y - alvo.y) > 0.6 ? 5 : 0;
			const nota = (fim.macio ? 0 : Math.max(0, pico - fim.y - 3) * 10) + quina + Math.hypot(alvo.x - fim.x, alvo.z - fim.z);
			if (!melhor || nota < melhor.nota) melhor = { alvo: { ...alvo, y: fim.y, macio: fim.macio }, nota };
		}
		break;
	}
	return melhor?.alvo;
}

/** De onde começou uma queda vista já no meio, por quanto o corpo desceu entre duas leituras. */
export function picoDe(antes: number, agora: number, tiques: number): number {
	let melhor = 0;
	const erro = (i: number) => Math.abs(CAIDO[i + tiques]! - CAIDO[i]! - (antes - agora));
	for (let i = 1; i + tiques < CAIDO.length; i++) if (erro(i) < erro(melhor)) melhor = i;
	return agora + CAIDO[melhor + tiques]!;
}

/** Correndo, em blocos por tique. */
const CORRIDA = 0.28;
/** Menos que isto é um degrau que se desce andando. */
const DEGRAU = 0.6;
/** O navegador não planeja descer mais de 3 de uma vez: daqui para cima o caminho se perdeu. A copa que parece aparar a 6 blocos já deixou passar até 10. */
const ABISMO = 5;

/**
 * Seguindo reto e correndo, quantos blocos ele cai de uma vez? Desce de degrau em degrau como o corpo desceria:
 * cada um pode ser baixo e, com o embalo, o seguinte ficar para trás.
 */
export function maiorQueda(ver: Ver, de: Pos, rumo: { x: number; z: number }): number {
	let { x, y, z } = de;
	let maior = 0;
	const chao = Math.floor(y);
	const avista = (v: { x: number; y: number; z: number }) => v.y >= chao - FUNDO && ver(Math.floor(v.x), chao, Math.floor(v.z)) !== undefined;
	for (let passo = 0; passo < 14; passo++) {
		x += rumo.x * CORRIDA;
		z += rumo.z * CORRIDA;
		if (!avista({ x, y, z }) || bate(ver, x, y + DEGRAU, z)) return maior;
		let ultimo = y;
		let saiu = false;
		const la = pouso(ver, { x, y: y + 0.01, z, vx: rumo.x * CORRIDA, vy: 0, vz: rumo.z * CORRIDA }, (v) => {
			saiu ||= !avista(v);
			if (!saiu) ultimo = v.y;
			return rumo;
		});
		// Saiu do pedaço que se olhou: vale o que já tinha caído.
		if (!la) return Math.max(maior, y - ultimo);
		if (la.macio) return maior;
		if (y - la.y <= DEGRAU) continue;
		maior = Math.max(maior, y - la.y);
		({ x, y, z } = la);
	}
	return maior;
}

/** O navegador vira para o passo seguinte ainda no ar: conta também o que há um pouco para cada lado. */
async function quedaAdiante(ctx: Contexto, e: Pos, rumo: { x: number; z: number }): Promise<number> {
	const ver = await olharAdiante(ctx, e, rumo);
	return Math.max(...[0, 0.5, -0.5].map((a) => maiorQueda(ver, e, { x: rumo.x * Math.cos(a) - rumo.z * Math.sin(a), z: rumo.x * Math.sin(a) + rumo.z * Math.cos(a) })));
}

/** Correndo de `e` para o lado de `alvo`, cairia de um lugar alto? */
export async function beirada(ctx: Contexto, e: Pos, alvo: { x: number; z: number }): Promise<boolean> {
	const d = Math.hypot(alvo.x - e.x, alvo.z - e.z);
	if (d < 0.1) return false;
	const rumo = { x: (alvo.x - e.x) / d, z: (alvo.z - e.z) / d };
	return maiorQueda(await olharAdiante(ctx, e, rumo), e, rumo) > QUEDA_QUE_DOI;
}

/**
 * Dos ângulos dados, o primeiro para onde dá para correr uns passos sem cair de um lugar alto.
 * Só um degrau: quem sai do que se olhou já caindo mais que isso pode estar indo para um abismo.
 */
export async function rumoSeguro(ctx: Contexto, e: Pos, angulos: readonly number[], limite = 1.2): Promise<number | undefined> {
	const ver = await olharEmVolta(ctx, e);
	return angulos.find((a) => maiorQueda(ver, e, { x: Math.cos(a), z: Math.sin(a) }) <= limite);
}

const PASSOS = /^(?:fall|walk|jump)$/;

/** Um passo para esse lado e o chão acaba? */
function naBeira(ver: Ver, e: Pos, rumo: { x: number; z: number }, passo = 0.45): boolean {
	const la = pouso(ver, { x: e.x + rumo.x * passo, y: e.y + 0.01, z: e.z + rumo.z * passo, vx: 0, vy: 0, vz: 0 }, () => ({ x: 0, z: 0 }));
	return !bate(ver, e.x + rumo.x * passo, e.y + DEGRAU, e.z + rumo.z * passo) && (!la || e.y - la.y > DEGRAU);
}

const EM_CRUZ = [{ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 }];

/** A um ou dois passos para esse lado, sem parede no meio, o chão some? */
function vazioPerto(ver: Ver, e: Pos, rumo: { x: number; z: number }): boolean {
	for (const n of [1, 2]) {
		const p = { x: e.x + rumo.x * n, y: e.y + 0.01, z: e.z + rumo.z * n };
		// Fora do que se olhou não é vazio: é não saber.
		if (bate(ver, p.x, e.y + DEGRAU, p.z) || !ver(Math.floor(p.x), Math.floor(e.y), Math.floor(p.z))) return false;
		const la = pouso(ver, { ...p, vx: 0, vy: 0, vz: 0 }, () => ({ x: 0, z: 0 }));
		if (!la || (!la.macio && e.y - la.y >= ABISMO)) return true;
	}
	return false;
}

type Leitura = Estado & { quando: number };

/** Os últimos passos de cada corpo: numa queda grande, é o que diz o que ele fazia. */
const rastros = new WeakMap<object, { quando: number; texto: string }[]>();
const PASSOS_NO_RASTRO = 40;
export const rastroDe = (corpo: object, agora = Date.now()): string => (rastros.get(corpo) ?? []).filter((r) => agora - r.quando < 8_000).map((r) => `${((r.quando - agora) / 1000).toFixed(1)}s ${r.texto}`).join("; ");

/** Um por viagem: quem espera o corpo andar mostra a ele cada estado que lê. */
export class Freio {
	#pico: number | undefined;
	#anterior: Leitura | undefined;
	readonly #limite: number;
	/** Acabou de descer um degrau devagar: para onde ia. O próximo pode estar a um passo, sem tempo de olhar antes. */
	#descendo: { x: number; z: number } | undefined;
	#desceuEm = 0;
	#agachou = false;
	#segurando = false;
	/** A beira alta demais de que já desistiu uma vez: se o caminho novo voltar a ela, não há outro. */
	#recusado: Pos | undefined;
	/** Onde parou em uma beira há pouco. */
	#beiras: Leitura[] = [];
	/** Quantas vezes o caminho o levou à beira de um paredão. */
	abismos = 0;
	/** A quina do último: a meio bloco dela, quem recomeça correndo já passou antes da primeira leitura. */
	#paredao: { quina: Pos; rumo: { x: number; z: number } } | undefined;
	#corpo: object | undefined;
	/** Até quando deixa o navegador em paz, no chão. */
	#deixar = 0;

	/** `limite`: a maior queda aceita. */
	constructor(limite = QUEDA_QUE_DOI) {
		this.#limite = limite;
	}

	/**
	 * Antes de pedir o caminho: se acabou de descer um degrau, já sai agachado. Entre o pedido e a primeira leitura ele
	 * corre quase um bloco, e o degrau seguinte pode estar a menos que isso.
	 */
	async preparar(ctx: Contexto): Promise<void> {
		this.#corpo = ctx.corpo;
		// Também no morro: do degrau estreito, ou da beira em que outro serviço o deixou, a corrida já começa no vazio.
		const e = await ctx.corpo.estado();
		if (e.noChao && !e.naAgua && !this.#juntoDoParedao(e)) {
			const ver = await olharEmVolta(ctx, e);
			const rumo = EM_CRUZ.find((r) => vazioPerto(ver, e, r));
			if (rumo) this.#paredao = { quina: { x: e.x, y: e.y, z: e.z }, rumo };
		}
		const perto = this.#juntoDoParedao(e);
		const segura = perto || this.#descendo !== undefined && Date.now() >= this.#deixar;
		this.#anotar(`${e.x.toFixed(1)} ${e.y.toFixed(1)} ${e.z.toFixed(1)} parte ${segura ? "agachado" : "solto"}${e.noChao ? "" : " no ar"}`);
		if (!segura) return;
		this.#segurando = true;
		await ctx.corpo.teclas({ agachar: true });
	}

	/** Levanta-se, se ficou agachado de `preparar`. */
	async soltar(ctx: Contexto): Promise<void> {
		if (!this.#segurando) return;
		this.#segurando = false;
		await ctx.corpo.teclas({});
	}

	/**
	 * Se ele está caindo, acompanha até o chão; se vai descer uma encosta em que o embalo emendaria os degraus, desce
	 * agachado, parando na beira de cada um. Devolve se precisou parar a navegação: o caminho deve ser pedido de novo.
	 */
	async ver(ctx: Contexto, estado: Estado, movimento = ""): Promise<boolean> {
		this.#agachou = false;
		this.#corpo = ctx.corpo;
		this.#passo = movimento;
		const freou = await this.#olhar(ctx, estado, movimento);
		this.#passo = "";
		if (freou) this.#anotar("freou");
		await this.soltar(ctx);
		// O jogo leva um instante para levantá-lo, e agachado ele não abre baú, bancada nem fornalha.
		return this.#agachou && await ctx.respirar(120) || freou;
	}

	async #olhar(ctx: Contexto, estado: Estado, movimento: string): Promise<boolean> {
		// Leitura velha é de antes de um desvio.
		const antes = this.#anterior && Date.now() - this.#anterior.quando < 800 ? this.#anterior : undefined;
		const e = this.#ler(estado);
		if (e.naAgua) return false;
		if (e.noChao) {
			if (PASSOS.test(movimento) && this.#juntoDoParedao(e)) return this.#descerDevagar(ctx, this.#paredao!.rumo);
			if (movimento === "fall") {
				this.#desceuEm = e.quando;
				if (this.#descendo && e.quando >= this.#deixar) return this.#descerDevagar(ctx, this.#descendo);
			}
			// Ele risca o passo do caminho sem conferir a altura. Descendo, pode estar mais alto do que pensa, e o passo
			// seguinte, que seria plano, sai para o vazio.
			if (e.quando - this.#desceuEm > 3_000 || !PASSOS.test(movimento) || !antes) return false;
			const andou = Math.hypot(e.x - antes.x, e.z - antes.z);
			if (andou < 0.1) return false;
			const rumo = { x: (e.x - antes.x) / andou, z: (e.z - antes.z) / andou };
			// Plano ou subindo, só o abismo bem na frente é sinal de caminho perdido: ao lado de um poço se passa correndo.
			// Em paz com o navegador, também: do paredão ninguém o deixa correr.
			if (movimento !== "fall" || e.quando < this.#deixar ? maiorQueda(await olharAdiante(ctx, e, rumo), e, rumo) < ABISMO : await quedaAdiante(ctx, e, rumo) <= this.#correndo(e)) return false;
			return this.#descerDevagar(ctx, rumo);
		}
		// Descendo de degrau em degrau, às vezes nenhuma leitura o pega com o pé no chão.
		if (this.#pico === undefined && antes && antes.y > e.y) this.#pico = picoDe(antes.y, e.y, Math.min(40, Math.max(1, Math.round((e.quando - antes.quando) / 50))));
		if (this.#pico !== undefined) this.#pico = Math.max(this.#pico, e.y);
		if (this.#pico === undefined || this.#pico - e.y < 0.05 || !(await this.#cair(ctx, e, this.#pico))) return false;
		const andou = antes ? Math.hypot(e.x - antes.x, e.z - antes.z) : 0;
		if (andou > 0.04) this.#descendo = { x: (e.x - antes!.x) / andou, z: (e.z - antes!.z) / andou };
		return true;
	}

	#juntoDoParedao(e: Pos): boolean {
		return this.#paredao !== undefined && noPlano(this.#paredao.quina, e) < 2.5 && Math.abs(this.#paredao.quina.y - e.y) < 1.5;
	}

	/** Terceira vez na mesma beira em pouco tempo: o caminho é por ali mesmo, e parar de novo o prenderia no lugar. */
	#insistiu(e: Leitura): boolean {
		this.#beiras = this.#beiras.filter((b) => e.quando - b.quando < 30_000);
		this.#beiras.push(e);
		return this.#beiras.filter((b) => Math.hypot(b.x - e.x, b.y - e.y, b.z - e.z) < 1.5).length > 2;
	}

	/** Quanto aceita descer correndo. Por um triz, um degrau errado já mata. */
	#correndo(e: Estado): number {
		return e.vida <= 6 ? Math.min(2.1, this.#limite) : this.#limite;
	}

	#passo = "";
	#anotar(texto: string): void {
		if (this.#corpo) rastros.set(this.#corpo, [...(rastros.get(this.#corpo) ?? []), { quando: Date.now(), texto }].slice(-PASSOS_NO_RASTRO));
	}
	#larga(porque: string): false {
		this.#anotar(`solto: ${porque}`);
		return false;
	}
	#ler(e: Estado): Leitura {
		this.#anotar(`${e.x.toFixed(1)} ${e.y.toFixed(1)} ${e.z.toFixed(1)} ${this.#passo}${e.noChao ? "" : " no ar"}`);
		if (e.noChao || e.naAgua) {
			// Pelo corpo, e não pelo nome do passo: embaixo do degrau o navegador já diz que anda no plano.
			if (this.#pico !== undefined && this.#pico - e.y > DEGRAU) this.#desceuEm = Date.now();
			this.#pico = e.y;
		}
		return this.#anterior = { ...e, quando: Date.now() };
	}

	/**
	 * Agachado o corpo não passa da beira. Parou nela: solta o navegador, que empurraria para longe do degrau, dá só o
	 * passo que falta e já cai guiando o corpo.
	 */
	async #descerDevagar(ctx: Contexto, rumo: { x: number; z: number }): Promise<boolean> {
		const { corpo } = ctx;
		this.#descendo = undefined;
		this.#segurando = false;
		this.#agachou = true;
		try {
			await corpo.teclas({ agachar: true });
			this.#passo = "devagar";
			let parado = 0;
			for (let antes = this.#anterior!, fim = Date.now() + 20_000; Date.now() < fim;) {
				if (await ctx.respirar(40)) return true;
				const [bruto, n] = await Promise.all([corpo.estado(), corpo.navegacao()]);
				const e = this.#ler(bruto);
				if (!n.ativa || e.naAgua || e.vida <= 0) return this.#larga("o trajeto acabou");
				if (!e.noChao) {
					this.#pico = Math.max(this.#pico ?? antes.y, e.y);
					if (this.#pico - e.y >= 0.05) return await this.#cair(ctx, e, this.#pico);
					continue;
				}
				if (!PASSOS.test(n.movimento)) return this.#larga(`o passo é ${n.movimento}`);
				const andou = Math.hypot(e.x - antes.x, e.z - antes.z);
				if (andou >= 0.04) {
					rumo = { x: (e.x - antes.x) / andou, z: (e.z - antes.z) / andou };
					// Daqui em diante dá para correr.
					if (await quedaAdiante(ctx, e, rumo) <= this.#correndo(e)) return this.#larga("daqui dá para correr");
				}
				parado = andou < 0.02 ? parado + 1 : 0;
				antes = e;
				if (parado < 2) continue;
				const ver = await olharEmVolta(ctx, e);
				let borda = naBeira(ver, e, rumo);
				if (!borda) {
					// Andava rente à beira e o caminho virou para fora: o que o segura agachado é a quina do lado, e não a da frente.
					const quina = EM_CRUZ.find((r) => naBeira(ver, e, r, 0.1));
					if (quina) [rumo, borda] = [quina, true];
				}
				// Parado por outro motivo, como o degrau de uma subida: agachar só atrapalha.
				const la = borda ? ondePousar(ver, { x: e.x + rumo.x * 0.4, y: e.y + 0.01, z: e.z + rumo.z * 0.4, vx: 0, vy: 0, vz: 0 }, e.y) : undefined;
				// Por um degrau alto se passa, se não há outro caminho. Por um paredão, não: já custou 18 blocos de queda.
				const abismo = borda && !(la && (la.macio || e.y - la.y < ABISMO));
				// O degrau é baixo, mas é estreito e dá no vazio: solto, ele emenda um no outro. Custou 18 blocos a dois Golems no mesmo lugar.
				const emenda = borda && !abismo && !la!.macio && await quedaAdiante(ctx, e, rumo) >= ABISMO;
				const insistiu = borda && !abismo && this.#insistiu(e);
				if (!borda || (insistiu && !emenda)) {
					this.#deixar = Date.now() + 4_000;
					return this.#larga(borda ? "terceira vez na beira" : "não é beira");
				}
				// Juntos: solto por um instante que seja, o embalo guardado na quina o derruba. Já custou 17 blocos.
				await Promise.all([corpo.parar(), corpo.teclas({ agachar: true })]);
				// Não era para descer aqui: o caminho se perdeu, e o próximo sai de onde ele está de verdade.
				const sairDaBeira = async (): Promise<true> => {
					// Solto na quina, o que resta de embalo ainda o derruba.
					await corpo.olhar({ x: e.x - rumo.x * 5, y: e.y + 1.6, z: e.z - rumo.z * 5 });
					await corpo.teclas({ frente: true, agachar: true });
					await ctx.respirar(400);
					return true;
				};
				if (abismo) {
					this.abismos++;
					this.#paredao = { quina: { x: e.x, y: e.y, z: e.z }, rumo };
					this.#anotar("abismo à frente: volto");
				}
				if (abismo || (n.movimento !== "fall" && !insistiu)) return await sairDaBeira();
				if (!insistiu && !(this.#recusado && noPlano(this.#recusado, e) < 1 && this.#recusado.y === e.y)) {
					if (!la || (!la.macio && e.y - la.y > this.#limite)) {
						this.#recusado = { x: e.x, y: e.y, z: e.z };
						return await sairDaBeira();
					}
				}
				await corpo.olhar({ x: e.x + rumo.x * 5, y: e.y + 1.6, z: e.z + rumo.z * 5 });
				await corpo.teclas({ frente: true });
				for (let i = 0; i < 25; i++) {
					if (await ctx.respirar(15)) return true;
					const a = this.#ler(await corpo.estado());
					if (a.noChao) continue;
					this.#descendo = rumo;
					return await this.#cair(ctx, a, e.y, true);
				}
				return true;
			}
			return false;
		} finally {
			await corpo.teclas({});
		}
	}

	/** `freou`: a navegação já está parada, e é daqui que se guia a queda inteira. */
	async #cair(ctx: Contexto, e: Leitura, pico: number, freou = false): Promise<boolean> {
		const { corpo } = ctx;
		this.#passo = "caindo";
		const ver = await olharEmVolta(ctx, e);
		let alvo: Pos | undefined;
		try {
			for (let antes = e, fim = Date.now() + 3_000; Date.now() < fim;) {
				if (await ctx.respirar(freou ? 20 : 40)) return true;
				const a = this.#ler(await corpo.estado());
				if (a.noChao || a.naAgua || a.vida <= 0) break;
				const n = tiqueDe(pico - a.y) - tiqueDe(pico - antes.y);
				if (n <= 0) continue;
				if (AGARRA.test(ver(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z))?.id ?? "")) break;
				const atrito = ATRITO ** ((n + 1) / 2);
				const v: Voo = { x: a.x, y: a.y, z: a.z, vx: ((a.x - antes.x) / n) * atrito, vz: ((a.z - antes.z) / n) * atrito, vy: VELOCIDADE[tiqueDe(pico - a.y)]! };
				antes = a;
				if (!freou) {
					const rapidez = Math.hypot(v.vx, v.vz);
					const frente = rapidez < 0.02 ? { x: 0, z: 0 } : { x: v.vx / rapidez, z: v.vz / rapidez };
					const la = pouso(ver, v, () => frente);
					// Pouso raso, mas com o vazio logo depois: o embalo o levaria adiante.
					if (la && (la.macio || (pico - la.y <= this.#limite && !vazioPerto(ver, la, frente)))) continue;
				}
				alvo = ondePousar(ver, v, pico) ?? alvo;
				if (!alvo) continue;
				const r = rumoPara(v, alvo);
				await Promise.all([
					...(freou ? [] : [corpo.parar()]),
					...(r.x !== 0 || r.z !== 0 ? [corpo.olhar({ x: a.x + r.x * 5, y: a.y + 1.6, z: a.z + r.z * 5 })] : []),
					// Agachado ele não escorrega para fora do degrau em que acabou de pousar.
					corpo.teclas({ frente: r.x !== 0 || r.z !== 0, agachar: a.y - alvo.y < 0.6 }),
				]);
				freou = true;
			}
			if (freou) {
				await corpo.teclas({ agachar: true });
				await ctx.respirar(200);
			}
		} finally {
			if (freou) {
				this.#agachou = true;
				await corpo.teclas({});
			}
		}
		return freou;
	}
}

const olharEmVolta = (ctx: Contexto, e: Pos) => olhar(ctx, e, LADO, () => true);

/** Só a faixa por onde ele vai passar, mas mais longe: correndo, são uns 7 blocos por segundo. */
const olharAdiante = (ctx: Contexto, e: Pos, rumo: { x: number; z: number }) => olhar(ctx, e, ADIANTE + 1, (x, z) => {
	const n = Math.min(ADIANTE, Math.max(0, (x - e.x) * rumo.x + (z - e.z) * rumo.z));
	return Math.hypot(e.x + rumo.x * n - x, e.z + rumo.z * n - z) < 1.2 + n * 0.4;
});

/** O jogo responde por no máximo 512 blocos de cada vez. */
async function olhar(ctx: Contexto, e: Pos, lado: number, coluna: (x: number, z: number) => boolean): Promise<Ver> {
	const p = pes(e);
	const celulas: Pos[] = [];
	for (let x = p.x - lado; x <= p.x + lado; x++) for (let z = p.z - lado; z <= p.z + lado; z++) {
		if (coluna(x + 0.5, z + 0.5)) for (let y = p.y + 1; y >= p.y - FUNDO; y--) celulas.push({ x, y, z });
	}
	const mapa = new Map((await ctx.corpo.blocos(celulas)).map((b) => [chave(b), b]));
	return (x, y, z) => mapa.get(`${x},${y},${z}`);
}
