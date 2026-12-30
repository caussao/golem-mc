import { type BlocoDoProjeto, comoSePoe, type Conferencia, confere, ehDormitorio, itemDe, type Obra, type ParteDaObra } from "@golem/construcao";
import type { Pilha, Pos } from "@golem/corpo";
import type { Pedido } from "@golem/planejador";
import { Canteiro, daVez, type Posto, type Tarefinha } from "./canteiro.ts";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, pes, texto } from "./contexto.ts";
import { lembrarTochasDificeis } from "./area.ts";
import { levarBancada } from "./fabricar.ts";
import { meusBaus } from "./guardar.ts";
import { itensLivres, prometidos } from "./promessas.ts";
import { haCamaPorAqui } from "./camas.ts";
import { arrumarBarra, BLOCOS_COMUNS, segurar, semLevantarEscudo, separarAndaime, tenho } from "./inventario.ts";
import { apanhar, quebrar } from "./minerar.ts";
import { quebrarSeguidos } from "./arvore.ts";
import { aguardarTrajeto, centralizar, irPara, soltarNaEscada } from "./mover.ts";
import { proteger } from "./protegidas.ts";
import { anotarPendentes, anotarPontosDificeis, pendentes, pontosDificeis } from "./semcaminho.ts";
import { Freio } from "./queda.ts";
import { eNoite, faltaParaNoite } from "./sobreviver.ts";
import { armadurado } from "./vestir.ts";

export interface MeiosDaObra {
	/** Um passo do planejador rumo a todos os pedidos juntos (`planejarVarios`): o que um pede, outro não gasta. */
	avancar(pedidos: readonly Pedido[]): Promise<"pronto" | "andou" | "esperando">;
	/** Grava a obra em disco. */
	salvar(): void;
}

/** Terra ou pedra sempre à mão, para o andaime. */
const ANDAIME = 32;
/** Espaços do inventário que um lote de material pode ocupar. */
const ESPACOS = 20;
/** Depois disso devolve o controle, para o gerente cuidar da fome e ouvir a fila. */
const TURNO_MS = 45_000;
/** Tentativas por bloco antes de deixá-lo por último. */
const MAX_FALHAS = 4;
/** Quantas vezes, no fim, os blocos que não deram certo ganham outra chance. */
const REPESCAGENS = 2;
/** Idas a um posto sem que nenhum bloco a mais fique certo. */
const MAX_VOLTAS = 12;
/** Quantas vezes cada ponto da obra gastou essas voltas todas sem que nada saísse. */
const semRender = new WeakMap<Obra, Map<string, number>>();
const ACEITAVEL = 0.98;
/** Tão abaixo do chão em volta é caverna ou barranco: ali a tocha tem uma chance só, e por último. */
const FUNDO_DEMAIS = 12;
const EM_VOLTA_DO_PONTO = 8;
const EMPILHA_UM = /_bed$|_boat$|^(cake|water_bucket|lava_bucket)$/;

/** A lã depende de achar ovelhas. Depois disso a casa é entregue sem a cama, e não o contrário. */
const prazoDaCama = (ctx: Contexto) => (ctx.equipe ? 4 : 12) * 60_000;
/** Quem não achou ovelha não procura de novo a cada casa. */
const SEM_OVELHAS_MS = 20 * 60_000;
const semOvelhasAte = new WeakMap<object, number>();
const eMachado = (item: string) => item.endsWith("_axe");
const eCama = (item: string) => item.endsWith("_bed");
const camasNosBaus = (ctx: Contexto, dimensao: string, item: string): number => {
	const deles = prometidos(ctx, dimensao);
	return meusBaus(ctx, dimensao).reduce((s, b) => s + (itensLivres(b, deles).get(item) ?? 0), 0);
};
const camas = new WeakMap<Obra, { desde: number; desistiu?: boolean }>();

/** O que falta trazer para a próxima etapa. Fica só na memória: relendo a obra, refaz-se a conta. */
const lotes = new WeakMap<Obra, Pedido[]>();
const canteiros = new WeakMap<object, Canteiro>();

const noMundo = (obra: Obra, p: Pos): Pos => ({ x: obra.origem!.x + p.x, y: obra.origem!.y + p.y, z: obra.origem!.z + p.z });

async function ler(ctx: Contexto, c: Canteiro, celulas: Iterable<Pos>): Promise<void> {
	let parte: Pos[] = [];
	const enviar = async () => {
		for (const b of await ctx.corpo.blocos(parte)) c.anotar(b);
		parte = [];
	};
	for (const p of celulas) if (parte.push(p) === 500) await enviar();
	if (parte.length > 0) await enviar();
}

/** Quanto este ponto, em medidas da obra, está abaixo do chão em volta dele. */
function abaixoDoChao(obra: Obra, p: Pos): number {
	const { chao, origem } = obra;
	if (!chao || !origem) return 0;
	const [cx, cz] = [origem.x + p.x - chao.x, origem.z + p.z - chao.z];
	const perto: number[] = [];
	for (let z = cz - EM_VOLTA_DO_PONTO; z <= cz + EM_VOLTA_DO_PONTO; z++) for (let x = cx - EM_VOLTA_DO_PONTO; x <= cx + EM_VOLTA_DO_PONTO; x++) {
		const y = x >= 0 && z >= 0 && x < chao.largura ? chao.alturas[z * chao.largura + x] : undefined;
		// Coluna que não se conhece vem com uma altura absurda.
		if (y !== undefined && y < origem.y + 250) perto.push(y);
	}
	return perto.length === 0 ? 0 : perto.sort((a, b) => a - b)[perto.length >> 1]! - origem.y - p.y;
}

/** Por onde se chega à obra: a porta. A luz não tem porta, e a do projeto pode ser um poste no fundo de uma caverna. */
function chegada(obra: Obra): Pos {
	const { entrada, tamanho } = obra.projeto!;
	return noMundo(obra, (obra.pedido.terreno === "luz" && tochaDoMeio(obra, { x: 0, z: 0, largura: tamanho.x, fundo: tamanho.z })) || entrada);
}

/** O poste da superfície mais perto do meio deste pedaço. */
function tochaDoMeio(obra: Obra, { x, z, largura, fundo }: ParteDaObra): Pos | undefined {
	const doMeio = (b: Pos) => Math.hypot(b.x - x - largura / 2, b.z - z - fundo / 2);
	const [melhor] = obra.projeto!.blocos.filter((b) => b.x >= x && b.x < x + largura && b.z >= z && b.z < z + fundo && abaixoDoChao(obra, b) <= FUNDO_DEMAIS)
		.sort((a, b) => doMeio(a) - doMeio(b) || a.y - b.y);
	return melhor;
}

/** Pedaços de no máximo este lado: o que se enxerga e se lê de uma vez sem demora. */
const LADO = 48;
const LADO_INTEIRO = 64;

/** Divide o terreno de uma obra enorme em pedaços parecidos. Obras comuns ficam inteiras. */
export function dividir(tamanho: Pos): ParteDaObra[] | undefined {
	if (Math.max(tamanho.x, tamanho.z) <= LADO_INTEIRO) return undefined;
	const cortes = (lado: number) => {
		const n = Math.ceil(lado / LADO);
		return Array.from({ length: n }, (_, i) => [Math.round(i * lado / n), Math.round((i + 1) * lado / n)] as const);
	};
	return cortes(tamanho.z).flatMap(([z0, z1]) => cortes(tamanho.x).map(([x0, x1]) => ({ x: x0, z: z0, largura: x1 - x0, fundo: z1 - z0 })));
}

/** Mais baixo que isto em relação à porta, ele está num buraco, e não na obra. */
const FUNDO = 2.5;
/** Quantas vezes seguidas quis buscar o que já tinha na mão. */
const aToa = new WeakMap<Obra, number>();

/** Chega perto o bastante para enxergar a obra inteira, ou a parte dela. */
async function aproximar(ctx: Contexto, obra: Obra, parte?: ParteDaObra): Promise<void> {
	if (parte) {
		const meio = centro(noMundo(obra, { x: parte.x + parte.largura / 2, y: 1, z: parte.z + parte.fundo / 2 }));
		const e = await ctx.corpo.estado();
		if (e.dimensao !== obra.dimensao) throw new Falha(`a obra fica em outra dimensão (${obra.dimensao})`);
		if (obra.pedido.terreno === "luz") {
			// A base do projeto é o poste mais fundo de todos: o meio dela pode ficar debaixo da terra.
			const tocha = tochaDoMeio(obra, parte);
			const la = tocha && centro(noMundo(obra, tocha));
			if (la && noPlano(e, la) > Math.max(parte.largura, parte.fundo) / 2 + 3) await irPara(ctx, la, { alcance: 6, prazo: 60 + distancia(e, la) });
			return;
		}
		if (noPlano(e, meio) > Math.max(parte.largura, parte.fundo) / 2 + 3 || e.y < meio.y - 1 - FUNDO) await irPara(ctx, meio, { alcance: 6, prazo: 120 + distancia(e, meio) });
		return;
	}
	const porta = centro(chegada(obra));
	const e = await ctx.corpo.estado();
	if (e.dimensao !== obra.dimensao) throw new Falha(`a obra fica em outra dimensão (${obra.dimensao})`);
	const { tamanho } = obra.projeto!;
	const meio = noMundo(obra, { x: tamanho.x / 2, y: 0, z: tamanho.z / 2 });
	if (obra.pedido.terreno === "luz") {
		if (noPlano(e, meio) <= Math.max(tamanho.x, tamanho.z) / 2 + 3) return;
		// A que sobrou pode estar no fundo de um barranco: quem decide desistir dela é quem a põe.
		await irPara(ctx, porta, { alcance: 4, prazo: 60 + distancia(e, porta) }).catch((x: unknown) => {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(`não cheguei perto das tochas: ${x.message}`);
		});
		return;
	}
	// Do fundo de um buraco ao lado, como o de onde tirou carvão, nenhum bloco da obra se alcança.
	if (e.y < porta.y - FUNDO) return void await irPara(ctx, porta, { alcance: 2.5, prazo: 120 + distancia(e, porta) });
	if (noPlano(e, meio) > Math.max(tamanho.x, tamanho.z) / 2 + 3 || Math.abs(e.y - meio.y) > tamanho.y + 3) await irPara(ctx, porta, { alcance: 4, prazo: 120 + distancia(e, porta) });
}

/** Compara a obra com o mundo. Vai até lá, se for preciso. */
export async function conferirObra(ctx: Contexto, obra: Obra): Promise<Conferencia> {
	const soma: Conferencia = { total: 0, certos: 0, faltam: [], sobram: [] };
	for (const parte of dividir(obra.projeto!.tamanho) ?? [undefined]) {
		await aproximar(ctx, obra, parte);
		const c = new Canteiro(obra, parte);
		await ler(ctx, c, c.celulas());
		const r = c.conferir();
		soma.total += r.total;
		soma.certos += r.certos;
		soma.faltam.push(...r.faltam);
		soma.sobram.push(...r.sobram);
	}
	return soma;
}

/** O próximo pedaço da obra: buscar material, limpar, pôr blocos, tirar o andaime. Também serve para reparar. */
export async function avancarObra(ctx: Contexto, obra: Obra, meios: MeiosDaObra): Promise<"pronto" | "andou" | "esperando"> {
	if (!obra.projeto || !obra.origem) throw new Falha("a obra ainda não tem projeto ou terreno");
	const { tamanho, blocos } = obra.projeto;
	ctx.separado = new Set([...blocos.map((b) => itemDe(b.estado).item), "sand", "red_sand", "clay_ball", "cobblestone", ...(obra.pedido.terreno === "plano" ? BLOCOS_COMUNS : [])]);
	// Entre as tochas passa gente e nascem casas: a área iluminada não é uma construção.
	if (obra.pedido.terreno !== "luz") proteger(ctx, { dimensao: obra.dimensao, min: obra.origem, max: noMundo(obra, { x: tamanho.x - 1, y: tamanho.y - 1, z: tamanho.z - 1 }) });
	await levarBancada(ctx, { dimensao: obra.dimensao, min: obra.origem, max: noMundo(obra, { x: tamanho.x - 1, y: tamanho.y - 1, z: tamanho.z - 1 }) });
	obra.comecou ??= Date.now();
	obra.partes ??= dividir(tamanho)?.map((p) => ({ ...p, ...(obra.limpo ? { limpo: true } : {}) }));
	if (!obra.partes) return avancarParte(ctx, obra, meios);
	// Um reparo confere todas de novo.
	if (obra.partes.every((p) => p.pronta)) for (const p of obra.partes) delete p.pronta;
	const parte = obra.partes.find((p) => !p.pronta)!;
	const r = await avancarParte(ctx, obra, meios, parte);
	if (r !== "pronto") return r;
	parte.pronta = true;
	const acabou = obra.partes.every((p) => p.pronta);
	if (acabou) obra.terminou = Date.now();
	meios.salvar();
	return acabou ? "pronto" : "andou";
}

const esperas = new WeakMap<object, number>();
/** Está dentro da casa, à espera do dia: parado de propósito, e não preso. */
export const esperaODia = (ctx: Pick<Contexto, "memoria">): boolean => Date.now() - (esperas.get(ctx.memoria) ?? 0) < 15_000;

/** Fica dentro da casa quase pronta. Quem tem outro pedido na fila passa a ele, porque isto devolve logo a vez. */
async function esperarDentro(ctx: Contexto, obra: Obra): Promise<void> {
	const lugar = obra.projeto!.blocos.find((b) => eCama(itemDe(b.estado).item));
	if (!lugar) return;
	esperas.set(ctx.memoria, Date.now());
	const dentro = centro(noMundo(obra, lugar));
	if (distancia(await ctx.corpo.estado(), dentro) > 4) {
		ctx.registrar("só falta a cama: espero o dia dentro da casa para procurar ovelhas");
		await irPara(ctx, dentro, { alcance: 2.5, prazo: 90 }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
	}
	await ctx.respirar(3000);
}

const USOS_DA_PA = 131;
const PAS_DE_UMA_VEZ = 4;
/** Cada pá que quebra no meio do terreno é outra ida à bancada: leva logo as que a terra desta obra pede. */
async function pasParaA(ctx: Contexto, obra: Obra, parte: ParteDaObra | undefined, aberto: Canteiro | undefined): Promise<number> {
	const c = aberto ?? new Canteiro(obra, parte);
	await ler(ctx, c, c.celulas());
	if (!c.lido) return 1;
	return Math.max(1, Math.min(PAS_DE_UMA_VEZ, Math.ceil(c.pendencias().limpar.length / USOS_DA_PA)));
}

/** Obras de luz para as quais ele já juntou o material todo. */
const luzJunta = new WeakSet<Obra>();
/** O que levam os outros pedaços que ainda não estão prontos: um baú só, e não uma volta por pedaço. */
function outrosPedacos(obra: Obra, parte?: ParteDaObra): Tarefinha[] {
	const faltam = (obra.partes ?? []).filter((p) => !p.pronta && p !== parte);
	return obra.projeto!.blocos.filter((b) => faltam.some((p) => b.x >= p.x && b.x < p.x + p.largura && b.z >= p.z && b.z < p.z + p.fundo))
		.map((b) => ({ ...noMundo(obra, b), fazer: "por" as const, item: itemDe(b.estado).item, estado: b.estado, peso: 0 }));
}

async function avancarParte(ctx: Contexto, obra: Obra, meios: MeiosDaObra, parte?: ParteDaObra): Promise<"pronto" | "andou" | "esperando"> {
	const { tamanho } = obra.projeto!;
	/** Onde fica anotado o andamento: na própria obra ou na parte dela. */
	const ficha: { limpo?: boolean; certos?: number; total?: number } = parte ?? obra;
	const abrigo = ehDormitorio(obra.projeto!), luz = obra.pedido.terreno === "luz";
	if (luz && !luzJunta.has(obra)) {
		luzJunta.add(obra);
		// Com três tochas na mão ele ia até lá, punha as três e voltava ao baú.
		const itens = await tenho(ctx), tudo = obra.certos ? [] : proximoLote(outrosPedacos({ ...obra, partes: obra.partes ?? [{ x: 0, z: 0, largura: tamanho.x, fundo: tamanho.z }] }), itens, (await ctx.corpo.inventario()).length, Infinity);
		if (tudo.some((x) => (itens.get(x.item) ?? 0) < x.quantidade)) lotes.set(obra, tudo);
	}
	if (abrigo && !ficha.limpo && !lotes.has(obra)) {
		const leva = await levarParaOAbrigo(ctx, obra, parte);
		if (leva.length > 0) lotes.set(obra, leva);
	} else if (!ficha.limpo && !lotes.has(obra)) {
		// Centenas de blocos por cavar e cortar: com as mãos, cada um levaria o triplo do tempo.
		const tem = [...(await tenho(ctx)).keys()];
		const faltam = ["pickaxe", "axe", "shovel"].filter((f) => !tem.some((i) => i.endsWith(`_${f}`) && !/^(wooden|golden)_/.test(i)));
		if (faltam.length > 0) {
			const pas = faltam.includes("shovel") ? await pasParaA(ctx, obra, parte, canteiros.get(ficha)) : 1;
			lotes.set(obra, faltam.map((f) => ({ tipo: "ter", item: `stone_${f}`, quantidade: f === "shovel" ? pas : 1 })));
		}
	}
	const lote = lotes.get(obra);
	const soCama = lote?.length === 1 && lote[0]!.tipo === "ter" && eCama(lote[0]!.item);
	if (soCama && !camas.has(obra)) camas.set(obra, { desde: Date.now() });
	const cama = camas.get(obra);
	// Em equipe outro já busca a lã de todas as casas: esta fica de pé sem ela, e quem erguia segue para a próxima.
	const outroBusca = soCama && cama && !cama.desistiu && ctx.equipe && !haCamaPorAqui(ctx, await tenho(ctx), obra.dimensao);
	if (soCama && cama && !cama.desistiu && (outroBusca || Date.now() - cama.desde > prazoDaCama(ctx) || Date.now() < (semOvelhasAte.get(ctx.memoria) ?? 0))) {
		if (Date.now() - cama.desde > prazoDaCama(ctx)) semOvelhasAte.set(ctx.memoria, Date.now() + SEM_OVELHAS_MS);
		cama.desistiu = true;
		obra.semCama = true;
		lotes.delete(obra);
		ctx.registrar(outroBusca ? "só falta a cama, e não há nenhuma nos baús: a casa fica de pé, e ela vem depois" : "sem ovelhas por perto: a casa fica pronta sem a cama");
	} else if (soCama && !ctx.equipe && (await tenho(ctx)).get(lote![0]!.item) === undefined && eNoite(ctx) === true && !(await armadurado(ctx))) {
		// A casa já fecha: caçar ovelha no escuro e sem armadura custou três mortes em uma noite.
		await esperarDentro(ctx, obra);
		cama!.desde = Date.now();
		return "esperando";
	} else if (lote) {
		// A cama do baú, que ele ia trazer junto, um colega levou antes: o resto não espera por outra.
		const itens = await tenho(ctx), semEla = soCama ? lote : lote.filter((x) => !eCama(x.item) || (itens.get(x.item) ?? 0) + camasNosBaus(ctx, obra.dimensao, x.item) >= x.quantidade);
		const r = await meios.avancar(semEla);
		if (r !== "pronto") return r;
		lotes.delete(obra);
	}
	await aproximar(ctx, obra, parte);
	let c = canteiros.get(ficha);
	const novo = !c;
	if (!c) canteiros.set(ficha, c = new Canteiro(obra, parte));
	await ler(ctx, c, c.celulas());
	if (novo) {
		const daqui = { ...await ctx.corpo.estado(), dimensao: obra.dimensao };
		const dificeis = pontosDificeis(ctx, daqui).filter((p) => c!.dentro(p));
		// A cada vistoria a rua voltava aos mesmos blocos enterrados, quarenta posições por vez.
		const parados = pendentes(ctx, daqui).filter((p) => c!.dentro(p) && emVolta(c!, p) === p.volta);
		for (const p of [...dificeis, ...parados]) c.falhas.set(c.indice(p), MAX_FALHAS);
		deOutraVez.set(c, luz ? [...dificeis, ...parados] : parados);
		if (parados.length > 0) ctx.registrar(`${parados.length} blocos sem lugar de onde pôr esperam algo mudar em volta deles`);
		if (dificeis.length > 0) ctx.registrar(`${dificeis.length} pontos a que não se chegou há pouco ficam por último`);
	}
	if (!c.lido) throw new Falha("a obra está fora do que eu enxergo");
	const comeco = Date.now();
	const antes = c.conferir().certos;
	let limpou = 0;
	let releituras = 0;
	let retornos = 0;
	/** Vezes seguidas em que saiu do lugar atrás da terra do fundo, sem pôr nada. */
	let rodeios = 0;
	let marca = { certos: antes, limpou: 0, voltas: 0, tentou: new Map<string, Tarefinha>() };
	for (;;) {
		const { certos, total, faltam } = c.conferir();
		marca = certos > marca.certos || limpou > marca.limpou ? { certos, limpou, voltas: 0, tentou: new Map() } : { ...marca, voltas: marca.voltas + 1 };
		if (certos !== ficha.certos || total !== ficha.total) {
			ficha.certos = certos;
			ficha.total = total;
			if (parte) {
				obra.certos = obra.partes!.reduce((s, p) => s + (p.certos ?? 0), 0);
				obra.total = obra.projeto!.blocos.length;
			}
			meios.salvar();
		}
		if (Date.now() - comeco > TURNO_MS && (certos > antes || limpou > 0 || luz)) return "andou";
		const itens = await tenho(ctx);
		if (obra.pedido.terreno === "plano") c.aterrarCom(itens);
		const p = c.pendencias();
		/** Do abrigo da primeira noite, a terra de fora e o calçamento só depois de ele estar fechado. */
		const depois: Tarefinha[] = [];
		if (abrigo) for (const lista of ["limpar", "estrutura", "andaime"] as const) {
			depois.push(...p[lista].filter((t) => c.ehAcabamento(t)));
			p[lista] = p[lista].filter((t) => !c.ehAcabamento(t));
		}
		if (!ficha.limpo && p.limpar.length === 0) {
			ficha.limpo = true;
			c.limpo = true;
			meios.salvar();
			continue;
		}
		const vivo = (t: Tarefinha) => (c.falhas.get(c.indice(t)) ?? 0) < MAX_FALHAS && (semRender.get(obra)?.get(chave(t)) ?? 0) < 2 && !(cama?.desistiu && eCama(t.item));
		// Andaime se faz com o que sobra da obra.
		const precisa = new Map<string, number>();
		for (const t of [...p.estrutura, ...p.mobilia]) if (t.fazer === "por") precisa.set(t.item, (precisa.get(t.item) ?? 0) + 1);
		const sobras = BLOCOS_COMUNS.map((i) => [i, Math.max(0, (itens.get(i) ?? 0) - (precisa.get(i) ?? 0))] as const);
		const andaime = sobras.reduce((s, [, n]) => s + n, 0);
		c.andaime = sobras.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
		const temMachado = [...itens.keys()].some(eMachado);
		const daMao = (ts: readonly Tarefinha[]) => ts.filter((t) => vivo(t) && (t.fazer === "por" ? (itens.get(t.item) ?? 0) > 0 : t.fazer === "tirar" || !t.item || temMachado));
		// As tochas estão espalhadas, e não em camadas: a mais perto primeiro, em que altura for.
		const tochas = luz ? daMao([...p.estrutura, ...p.mobilia]) : [];
		const etapa = tochas.length > 0 ? tochas
			: p.limpar.some(vivo) ? daVez(p.limpar.filter(vivo), true)
			: p.estrutura.some(vivo) ? daMao(daVez(p.estrutura.filter(vivo)))
			: p.andaime.some(vivo) ? daVez(p.andaime.filter(vivo), true)
			: p.mobilia.some(vivo) ? daMao(p.mobilia)
			: depois.some((t) => vivo(t) && t.fazer === "tirar") ? daVez(depois.filter((t) => vivo(t) && t.fazer === "tirar"), true)
			: daMao(daVez(depois.filter(vivo)));
		const fechar = [...p.limpar, ...p.estrutura, ...p.andaime, ...p.mobilia].filter(vivo);
		const falta = [...p.estrutura, ...p.mobilia, ...(fechar.length > 0 ? [] : depois)].filter(vivo);
		const tochaNaMao = fechar.length > 0 && etapa.length > 0;
		// Em equipe a luz é outro serviço. Atrás de um carvão, com picareta de madeira, ele deixava o dormitório a 92% e todos sem cama.
		// Quem veio só consertar traz o carvão.
		if (abrigo && fechar.some((t) => !eTocha(t.item))) erguidos.add(obra);
		const semCarvao = ctx.equipe !== undefined && erguidos.has(obra) && !itens.get("coal") && !itens.get("charcoal");
		if (abrigo && ficha.limpo && fechar.every((t) => eTocha(t.item)) && !tochaNaMao && falta.length + depois.length > 0
			&& (fechar.length > 0 && semCarvao || (faltaParaNoite(ctx) ?? Infinity) < (fechar.length > 0 ? DIA_PARA_TOCHA : DIA_PARA_ACABAR))) {
			ctx.registrar(`o abrigo já fecha${semCarvao ? "" : " e a noite vem aí"}: ${fechar.length + depois.length} blocos de acabamento ficam para a vistoria`);
			canteiros.delete(ficha);
			ctx.separado = undefined;
			if (!parte) obra.terminou = Date.now();
			meios.salvar();
			return "pronto";
		}
		if (etapa.length === 0 && falta.length === 0) {
			// O que não dava para fazer lá atrás pode dar agora, com o resto de pé e o andaime fora.
			const outraVez = luz ? faltam.filter((b) => abaixoDoChao(obra, b) <= FUNDO_DEMAIS) : faltam;
			if (outraVez.length > 0 && c.repescagens < (luz ? 1 : REPESCAGENS)) {
				c.repescagens++;
				c.falhas.clear();
				c.ruins.clear();
				for (const b of faltam) if (!outraVez.includes(b)) c.falhas.set(c.indice(noMundo(obra, b)), MAX_FALHAS);
				for (const q of deOutraVez.get(c) ?? []) c.falhas.set(c.indice(q), MAX_FALHAS);
				ctx.registrar(`faltam ${faltam.length} blocos: tentando de novo`);
				await ler(ctx, c, c.celulas());
				continue;
			}
			// O jogo mostra o bloco assim que ele é posto, e às vezes o servidor o desfaz logo depois.
			if (faltam.length === 0 && releituras++ < 3) {
				await ctx.respirar(500);
				await ler(ctx, c, c.celulas());
				if (c.conferir().faltam.length > 0 || c.pendencias().andaime.length > 0) continue;
			}
			// O que resta não deu certo de jeito nenhum.
			if (faltam.length > 0) ctx.registrar(`ficaram por fazer: ${faltam.slice(0, 5).map((b) => `${b.estado} em ${texto(noMundo(obra, b))}`).join("; ")}`);
			// Do poste conta o pé: é ali que a próxima medição não deve insistir.
			if (luz) lembrarTochasDificeis(ctx, obra.dimensao, faltam.filter((b) => !faltam.some((o) => o.x === b.x && o.z === b.z && o.y < b.y)).map((b) => noMundo(obra, b)));
			canteiros.delete(ficha);
			ctx.separado = undefined;
			// Uma tocha que não deu para pôr muda de lugar quando a área for olhada de novo.
			if (!luz && certos < total * ACEITAVEL) throw new Falha(`não consegui pôr ${total - certos} dos ${total} blocos`);
			if (!parte) obra.terminou = Date.now();
			meios.salvar();
			return "pronto";
		}
		const buscar = async () => {
			// A cama por último: procurar ovelha não segura o resto da casa.
			const semCama = falta.filter((t) => !eCama(t.item) || t.fazer !== "por");
			// Carvão que demora não segura as paredes. E o abrigo é baixo: dispensa andaime.
			const semTocha = abrigo ? semCama.filter((t) => t.fazer === "por" && !eTocha(t.item)) : [];
			const daqui = semTocha.length > 0 ? semTocha : semCama.some((t) => t.fazer !== "tirar") ? semCama : falta;
			const pedidos = proximoLote(luz ? [...daqui, ...outrosPedacos(obra, parte)] : daqui, itens, (await ctx.corpo.inventario()).length, obra.pedido.terreno === "luz" || abrigo ? Infinity : andaime);
			// Com uma pronta no baú, ela vem na mesma viagem: buscada no fim, custava outra ida e volta.
			const camasQueFaltam = new Map<string, number>();
			for (const t of falta) if (t.fazer === "por" && eCama(t.item) && !pedidos.some((x) => x.item === t.item)) camasQueFaltam.set(t.item, (camasQueFaltam.get(t.item) ?? 0) + 1);
			for (const [item, n] of camasQueFaltam) {
				const quantidade = Math.min(n, (itens.get(item) ?? 0) + camasNosBaus(ctx, obra.dimensao, item));
				if (quantidade > 0 && semCama.some((t) => t.fazer === "por")) pedidos.push({ tipo: "ter", item, quantidade });
			}
			if (pedidos.every((x) => x.tipo === "ter" && (itens.get(x.item) ?? 0) >= x.quantidade)) {
				// Já tem tudo e mesmo assim não alcança nada de onde está: buscar de novo não acabaria nunca.
				const vezes = (aToa.get(obra) ?? 0) + 1;
				aToa.set(obra, vezes);
				ctx.registrar(`tenho o material, mas não alcanço a obra de ${texto(await ctx.corpo.estado())}: ${vezes === 1 ? "volto para a porta" : "deixo este pedaço por último"}`);
				if (vezes > 1) for (const t of etapa) c.falhas.set(c.indice(t), (c.falhas.get(c.indice(t)) ?? 0) + 1);
				await irPara(ctx, centro(chegada(obra)), { alcance: 1.5, prazo: 60 }).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
				return "andou" as const;
			}
			aToa.delete(obra);
			ctx.registrar(`ainda vai nesta obra: ${pedidos.map((x) => `${x.quantidade} ${x.item}`).join(", ")}`);
			lotes.set(obra, pedidos);
			await descerParaSair(ctx, c, obra);
			return "andou" as const;
		};
		if (etapa.length === 0) return buscar();
		if (marca.voltas > MAX_VOLTAS) {
			// O que ele já tentou de doze lugares sai da vez de uma só vez. Na segunda, nem a repescagem o traz de volta.
			const vezes = semRender.get(obra) ?? new Map<string, number>();
			semRender.set(obra, vezes);
			ctx.registrar(`trabalhando sem render em ${texto(etapa[0]!)}: deixo isso por último`);
			for (const t of marca.tentou.size > 0 ? marca.tentou.values() : etapa) {
				// A terra de cima só espera a de baixo, que não se alcança de lugar nenhum: larga a de baixo, e a de cima já pode ir.
				let culpado = t;
				while (c.esperaOFundo(culpado, MAX_FALHAS)) culpado = { ...culpado, y: culpado.y - 1 };
				c.falhas.set(c.indice(culpado), MAX_FALHAS);
				vezes.set(chave(culpado), (vezes.get(chave(culpado)) ?? 0) + 1);
				if (vezes.get(chave(culpado))! >= 2) pendurar(ctx, c, obra, [culpado]);
			}
			marca = { ...marca, voltas: 0, tentou: new Map() };
			continue;
		}
		const limite = Math.min(andaime - 1, tamanho.y + 4);
		const e = await ctx.corpo.estado();
		// A terra que só espera a de baixo não se põe de lugar nenhum: contada aqui, ele andava por quarenta posições sem pôr nada.
		const prontas = etapa.filter((t) => !c.esperaOFundo(t, MAX_FALHAS));
		const posto = c.melhorPosto(pes(e), prontas.length > 0 ? prontas : etapa, luz ? 0 : limite);
		if (!posto && c.ruins.size > 0) {
			c.ruins.clear();
			continue;
		}
		if (!posto && luz) {
			await irAteUmaTocha(ctx, c, obra, etapa);
			continue;
		}
		// Fugiu de um monstro no meio do trabalho: de longe nenhum bloco tem posto, e as tentativas se gastariam à toa.
		if (!posto && !c.dentro(pes(e)) && retornos < 3) {
			retornos++;
			await aproximar(ctx, obra, parte);
			await ler(ctx, c, c.celulas());
			continue;
		}
		if (!posto) {
			if (await apoiar(ctx, c, pes(e), etapa)) continue;
			if (prontas.length > 0 && prontas.length < etapa.length) {
				// Talvez seja ele que não sai da vala em que está: de outro lugar a de baixo pode aparecer.
				if (rodeios++ < RODEIOS) {
					await soltar(ctx, c, obra, prontas);
					continue;
				}
				ctx.registrar(`não há de onde pôr ${prontas[0]!.estado} em ${texto(prontas[0]!)}: tampo por cima`);
				for (const t of prontas) c.falhas.set(c.indice(t), MAX_FALHAS);
				pendurar(ctx, c, obra, prontas);
				continue;
			}
			// O bloco que serviria de apoio é da obra, e o material dele acabou. A cama não: sem ela, sairia para buscar o que já tem.
			if (falta.some((t) => t.fazer === "por" && !eCama(t.item) && !itens.get(t.item) || t.item === "axe" && !temMachado)) return buscar();
			if (p.limpar.length === 0 && andaime < 12) {
				lotes.set(obra, [{ tipo: "ter", item: "dirt", quantidade: (itens.get("dirt") ?? 0) + ANDAIME }]);
				return "andou";
			}
			await soltar(ctx, c, obra, etapa);
			continue;
		}
		retornos = 0;
		const inicio = Date.now();
		const feitas = await trabalharNoPosto(ctx, c, posto);
		if (feitas === 0) for (const t of posto.tarefas) marca.tentou.set(chave(t), t);
		if (feitas > 0) rodeios = 0;
		limpou += feitas;
		ctx.registrar(`obra ${certos}/${total}: ${feitas} de ${posto.tarefas.length} em ${texto(posto.pe)}${posto.subir ? `, andaime ${posto.subir}` : ""}, ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
	}
}

const eTocha = (item: string) => item === "torch";
/** Abrigos que ele mesmo viu abertos. */
const erguidos = new WeakSet<Obra>();
/** Já fechado, o abrigo da primeira noite só espera por isto se ainda houver tanto dia pela frente. A vistoria faz o resto depois. */
const DIA_PARA_TOCHA = 150_000;
const DIA_PARA_ACABAR = 300_000;

/**
 * Tudo o que o abrigo pede antes de fechar, de uma vez: sair duas vezes atrás de madeira custaria meia tarde. Ferramenta de
 * madeira basta, e sai da mesma bancada; as de pedra levavam dois minutos dos dez que ele tem.
 */
async function levarParaOAbrigo(ctx: Contexto, obra: Obra, parte?: ParteDaObra): Promise<Pedido[]> {
	const c = new Canteiro(obra, parte);
	await ler(ctx, c, c.celulas());
	const itens = await tenho(ctx);
	const precisa = new Map<string, number>();
	// Tudo o que ainda falta, também onde hoje há folha ou terra por tirar: por duas lajes ele já voltou à floresta.
	for (const b of c.lido ? c.conferir().faltam : obra.projeto!.blocos) {
		const { item, quantidade } = itemDe(b.estado);
		// O chão de terra e o calçamento, no nível do piso, ficam para depois de fechar.
		if (b.y > 0 && quantidade > 0 && !eTocha(item)) precisa.set(item, (precisa.get(item) ?? 0) + quantidade);
	}
	const pedidos: Pedido[] = [...precisa].map(([item, quantidade]) => ({ tipo: "ter", item, quantidade }));
	for (const f of ["axe", "shovel"]) if (![...itens.keys()].some((i) => i.endsWith(`_${f}`))) pedidos.unshift({ tipo: "ter", item: `wooden_${f}`, quantidade: 1 });
	return pedidos.some((x) => x.tipo === "ter" && (itens.get(x.item) ?? 0) < x.quantidade) ? pedidos : [];
}

/** O material das próximas camadas, até encher a mochila. */
export function proximoLote(falta: readonly Tarefinha[], itens: ReadonlyMap<string, number>, ocupados: number, andaime: number): Pedido[] {
	const precisa = new Map<string, number>();
	const pilha = (i: string) => (EMPILHA_UM.test(i) ? 1 : 64);
	const espacos = () => [...precisa].reduce((s, [i, n]) => s + Math.ceil(n / pilha(i)), 0);
	const jaOcupa = [...itens].reduce((s, [i, n]) => s + (falta.some((t) => t.item === i) ? Math.ceil(n / pilha(i)) : 0), 0);
	const cabem = Math.max(6, Math.min(ESPACOS, 36 - (ocupados - jaOcupa) - 5));
	for (const t of falta) {
		if (t.fazer !== "por") continue;
		precisa.set(t.item, (precisa.get(t.item) ?? 0) + (/type=double/.test(t.estado) ? 2 : 1));
		if (espacos() > cabem) {
			precisa.set(t.item, precisa.get(t.item)! - 1);
			break;
		}
	}
	const pedidos: Pedido[] = [...precisa].filter(([, n]) => n > 0).map(([item, quantidade]) => ({ tipo: "ter", item, quantidade }));
	// O machado gasta um pouco a cada tora descascada.
	if (falta.some((t) => t.item === "axe" || t.estado.startsWith("stripped_")) && ![...itens.keys()].some(eMachado)) pedidos.push({ tipo: "ter", item: "stone_axe", quantidade: 1 });
	if (andaime < ANDAIME) pedidos.push({ tipo: "ter", item: "dirt", quantidade: (precisa.get("dirt") ?? 0) + ANDAIME });
	return pedidos;
}

const RODEIOS = 3;
const PAROU_LONGE = 6;
/** Mais sustos seguidos que isto, e o caminho até lá é que é ruim agora. */
const MAX_SUSTOS = 2;
const sustos = new WeakMap<Canteiro, number>();
/** Tochas a que alguém já não tinha chegado quando este serviço começou: nem na repescagem ele insiste. A casa, sim, tem de ficar inteira. */
const deOutraVez = new WeakMap<Canteiro, readonly Pos[]>();
/** Quantos blocos quebra de uma vez, sem conferir onde está. */
const EM_FILA = 8;

/** Vai ao posto e faz tudo o que alcança dali. Devolve quantas tarefas deram certo. */
async function trabalharNoPosto(ctx: Contexto, c: Canteiro, posto: Posto): Promise<number> {
	const contra = (ts: readonly Tarefinha[], n = 1) => { for (const t of ts) c.falhas.set(c.indice(t), (c.falhas.get(c.indice(t)) ?? 0) + n); };
	const chegou = await chegar(ctx, c, posto), seguidos = chegou === "interrompido" ? (sustos.get(c) ?? 0) + 1 : 0;
	sustos.set(c, seguidos);
	if (chegou !== "chegou") {
		const e = await ctx.corpo.estado();
		ctx.registrar(`${chegou === "não" ? "não cheguei a" : "fui interrompido a caminho de"} ${texto(posto.pe)} (descer ${posto.descer}, subir ${posto.subir}): estou em ${texto(e)}`);
		// Um susto no caminho não é culpa do lugar: dali mesmo ele vai de novo.
		if (seguidos > 0 && seguidos <= MAX_SUSTOS) return 0;
		// Parou longe: os outros postos do mesmo bloco ficam atrás do mesmo obstáculo, e dois bastam para saber.
		contra(posto.tarefas, distancia(e, posto.pe) > PAROU_LONGE ? MAX_FALHAS / 2 : 1);
		if (chegou === "não") anotarPontosDificeis(ctx, e.dimensao, posto.tarefas.filter((t) => c.falhas.get(c.indice(t))! >= MAX_FALHAS));
		c.ruins.add(c.indice(posto.pe));
		return 0;
	}
	let feitas = 0;
	let tentadas = 0, esperam = 0;
	const mexidas = new Map<string, Pos>();
	// De baixo para cima e, na mesma altura, por item: troca menos o que está na mão. Ao tirar, de cima para baixo.
	const lista = [...posto.tarefas].sort((a, b) => (a.fazer === "tirar" ? b.y - a.y : a.y - b.y) || (a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
	for (let voltas = 0, restam = lista; restam.length > 0 && voltas < 6; voltas++) {
		const depois: Tarefinha[] = [];
		for (let i = 0; i < restam.length; i++) {
			const t = restam[i]!;
			// Cada pedido espera um quadro do jogo; juntos, esperam o mesmo.
			const [e, pilhas] = await Promise.all([ctx.corpo.estado(), ctx.corpo.inventario()]);
			const aqui = pes(e);
			// Um reflexo pode tê-lo tirado dali.
			if (distancia(aqui, posto.pe) > 1.6) return feitas;
			if (t.fazer === "por" && c.apoios(t).length === 0) {
				depois.push(t);
				continue;
			}
			if (!c.alcanca(aqui, t)) continue;
			if (c.esperaOFundo(t, MAX_FALHAS)) {
				esperam++;
				continue;
			}
			// Terra e pedra saem em fila; de tantos em tantos, confere se ainda está no lugar.
			const outra = restam.findIndex((x, n) => n > i && x.fazer !== "tirar");
			const fila = t.fazer === "tirar" ? restam.slice(i, Math.min(i + EM_FILA, outra < 0 ? Infinity : outra)).filter((x) => c.alcanca(aqui, x)) : [];
			if (fila.length > 1) {
				i = restam.indexOf(fila.at(-1)!);
				tentadas += fila.length;
				const ficaram = new Set((await quebrarSeguidos(ctx, fila, () => true)).map(chave));
				for (const x of fila) mexidas.set(chave(x), x);
				await ler(ctx, c, fila);
				contra(fila.filter((x) => ficaram.has(chave(x))));
				feitas += fila.length - ficaram.size;
				if (await ctx.respirar(0)) return feitas;
				continue;
			}
			tentadas++;
			const ok = t.fazer === "tirar" ? await quebrar(ctx, t) : t.fazer === "ajeitar" ? await ajeitar(ctx, c, t, e.espaco, pilhas) : await por(ctx, c, t, e.espaco, pilhas);
			mexidas.set(chave(t), t);
			if (/_door|_bed|^chest/.test(t.estado)) for (const [x, y, z] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as const) mexidas.set(`${t.x + x},${t.y + y},${t.z + z}`, { x: t.x + x, y: t.y + y, z: t.z + z });
			if (t.fazer === "tirar") await ler(ctx, c, [t]);
			if (ok) feitas++;
			else contra([t]);
			if (await ctx.respirar(0)) return feitas;
		}
		if (depois.length === restam.length) break;
		restam = depois;
	}
	// Parou um pouco antes do lugar e dali não alcança nada. Da próxima vez, tenta de outro posto.
	if (tentadas === 0) {
		// A terra que só espera a de baixo não tem culpa.
		if (esperam === 0) contra(posto.tarefas);
		c.ruins.add(c.indice(posto.pe));
	}
	// O servidor pode ter desfeito um bloco que o jogo daqui já mostrava.
	await ctx.respirar(120);
	await ler(ctx, c, mexidas.values());
	if (posto.tarefas.some((t) => t.fazer === "tirar") && (await tenho(ctx)).size < 34) await apanhar(ctx, undefined, 3);
	return feitas;
}

async function por(ctx: Contexto, c: Canteiro, t: Tarefinha, mao: number, pilhas: readonly Pilha[]): Promise<boolean> {
	if (!pilhas.some((p) => p.item === t.item)) return false;
	if (!pilhas.some((p) => p.item === t.item && p.espaco === mao)) await segurar(ctx, t.item);
	// O jogo só faz a metade de um duplo ao lado da outra: o primeiro dos dois se põe simples, virado para o lado certo.
	const duplo = /^chest\[.*type=(?:left|right)/.test(t.estado), par = duplo && c.par(t, t.estado) !== undefined;
	const estado = duplo && !par ? t.estado.replace(/,type=\w+|type=\w+,/, "") : comoSePoe(t.estado);
	const r = await ctx.corpo.colocar(t, estado);
	if (!r.aceito) {
		ctx.registrar(`não deu para pôr ${t.estado} em ${texto(t)}: ${r.motivo}`);
		return false;
	}
	return esperarAte(ctx, 600, async () => {
		const [b] = await ctx.corpo.blocos([t]);
		if (b) c.anotar(b);
		return b !== undefined && !b.ar && b.altura >= 0 && b.id === estado.split("[")[0] && (!par || confere(t.estado, b.estado));
	});
}

/** Descasca a tora com o machado, ou abre o alçapão. */
async function ajeitar(ctx: Contexto, c: Canteiro, t: Tarefinha, mao: number, pilhas: readonly Pilha[]): Promise<boolean> {
	if (t.item) {
		const machado = pilhas.find((p) => p.espaco === mao && eMachado(p.item)) ?? pilhas.find((p) => eMachado(p.item));
		if (!machado) return false;
		if (machado.espaco !== mao) await segurar(ctx, machado.item);
	}
	// Um clique repetido fecharia de novo o alçapão: só clica se ainda falta.
	const pronto = async () => {
		const [b] = await ctx.corpo.blocos([t]);
		if (b) c.anotar(b);
		return b !== undefined && confere(t.estado, b.estado);
	};
	if (await pronto()) return true;
	const clicar = async () => {
		await ctx.corpo.usarEm(t);
		return esperarAte(ctx, 600, pronto);
	};
	return t.item === "" ? clicar() : semLevantarEscudo(ctx, clicar);
}

/** O bloco e os 26 vizinhos, resumidos: enquanto não mudar, tentar de novo dá no mesmo. */
function emVolta(c: Canteiro, p: Pos): string {
	const ids: string[] = [];
	for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) ids.push(c.ver(mais(p, x, y, z))?.id ?? "?");
	return ids.join(",");
}
/** Tochas não: a luz já tem a conta dela, dos pontos a que não se chega. */
function pendurar(ctx: Contexto, c: Canteiro, obra: Obra, tarefas: readonly Tarefinha[]): void {
	if (obra.pedido.terreno !== "luz") anotarPendentes(ctx, obra.dimensao, tarefas.filter((t) => t.fazer === "por").map((t) => ({ x: t.x, y: t.y, z: t.z, volta: emVolta(c, t) })));
}

type Chegada = "chegou" | "não" | "interrompido";
/** Num morro ele freia a cada degrau alto, e cada freada pede o caminho de novo. */
const PARTIDAS = 12;
const PARA_CHEGAR_MS = 40_000;

/** Anda até o posto. Freada de encosta, escada de mão e susto não são o fim do caminho: pede de novo de onde parou. */
async function andarAoPosto(ctx: Contexto, base: Pos): Promise<Chegada> {
	const freio = new Freio(), alvo = centroDoPe(base), fim = Date.now() + PARA_CHEGAR_MS;
	let melhor = Infinity, emVao = 0, susto = false;
	for (let i = 0; i < PARTIDAS && Date.now() < fim; i++) {
		let motivo: string;
		await freio.preparar(ctx);
		try {
			if (!(await ctx.corpo.ir(alvo, { alcance: 0.6, cavar: false, empilhar: false, correr: false, segundos: 25 }))) return susto ? "interrompido" : "não";
			motivo = await aguardarTrajeto(ctx, 25, { freio });
		} finally {
			await freio.soltar(ctx);
		}
		if (motivo === "reached") return "chegou";
		if (motivo === "reflexo") await ctx.corpo.parar();
		else if (motivo !== "freio" && motivo !== "escada") return "não";
		susto ||= motivo === "reflexo";
		const falta = distancia(await ctx.corpo.estado(), alvo);
		emVao = falta < melhor - 0.5 ? 0 : emVao + 1;
		melhor = Math.min(melhor, falta);
		if (emVao >= 3 || freio.abismos >= 2) break;
	}
	return susto ? "interrompido" : "não";
}

/** O navegador dá o último passo por feito ainda na borda, três blocos acima do lugar: anda até o meio e cai nele. */
async function cairNoPosto(ctx: Contexto, base: Pos): Promise<void> {
	const { corpo } = ctx, e = await corpo.estado(), meio = centroDoPe(base);
	if (e.y - base.y < 0.8 || e.y - base.y > 3.2 || noPlano(e, meio) > 1.3) return;
	const caiu = async () => (await corpo.estado()).y < e.y - 0.3;
	if (noPlano(e, meio) > 0.1) {
		await corpo.olhar({ ...meio, y: e.y + 1 });
		await corpo.teclas({ frente: true });
	}
	try {
		await esperarAte(ctx, 1_000, async () => noPlano(await corpo.estado(), meio) < 0.15 || await caiu());
	} finally {
		await corpo.teclas({});
	}
	await esperarAte(ctx, 1_000, async () => (await corpo.estado()).noChao && await caiu());
}

/** Desce do andaime, anda e, se for o caso, sobe em outro. */
async function chegar(ctx: Contexto, c: Canteiro, { pe, descer, subir }: Posto): Promise<Chegada> {
	for (let i = 0; i < descer; i++) if (!(await descerUm(ctx, c))) return "não";
	const base = { ...pe, y: pe.y - subir };
	const la = async (p: Pos) => {
		const e = await ctx.corpo.estado();
		return pes(e).x === p.x && pes(e).z === p.z && Math.abs(e.y - p.y) < 0.8;
	};
	if (!(await la(base))) {
		const e = await ctx.corpo.estado();
		if (base.y < e.y - 1) await soltarNaEscada(ctx);
		const foi = await andarAoPosto(ctx, base);
		await esperarAte(ctx, 600, async () => (await ctx.corpo.estado()).noChao);
		await cairNoPosto(ctx, base);
		if (foi !== "chegou" && !(await la(base))) return foi;
	}
	if (distancia(pes(await ctx.corpo.estado()), base) > 1.1) return "não";
	await centralizar(ctx, pes(await ctx.corpo.estado()));
	if (subir === 0) return "chegou";
	if (!(await la(base))) return "não";
	await arrumarBarra(ctx);
	await separarAndaime(ctx, c.andaime);
	const foi = await ctx.corpo.ir(centroDoPe(pe), { alcance: 0.6, cavar: false, empilhar: true, segundos: 8 + subir * 3 });
	if (foi) await aguardarTrajeto(ctx, 8 + subir * 3);
	await esperarAte(ctx, 600, async () => (await ctx.corpo.estado()).noChao);
	const agora = pes(await ctx.corpo.estado());
	await ler(ctx, c, Array.from({ length: subir + 2 }, (_, i) => ({ ...base, y: base.y + i })));
	return foi && distancia(agora, pe) <= 1.1 ? "chegou" : "não";
}

const centroDoPe = (p: Pos): Pos => ({ x: p.x + 0.5, y: p.y, z: p.z + 0.5 });

/** Cava o andaime sob os pés e cai um bloco. */
async function descerUm(ctx: Contexto, c: Canteiro): Promise<boolean> {
	const p = pes(await ctx.corpo.estado());
	const baixo = { ...p, y: p.y - 1 };
	if (!c.ehAndaime(baixo)) return true;
	if (!(await quebrar(ctx, baixo))) return false;
	await ler(ctx, c, [baixo]);
	return esperarAte(ctx, 1200, async () => {
		const e = await ctx.corpo.estado();
		return e.noChao && pes(e).y < p.y;
	});
}

/** Quem vai buscar material sai do alto antes: o navegador não sabe descer de um poste. */
async function descerParaSair(ctx: Contexto, c: Canteiro, obra: Obra): Promise<void> {
	if (obra.pedido.terreno === "luz") return;
	const porta = noMundo(obra, obra.projeto!.entrada);
	const e = await ctx.corpo.estado();
	const caminho = c.alcancaveis(pes(e));
	const saida = [...caminho].map(([i, v]) => ({ p: c.posicao(i), ...v })).filter((x) => Math.abs(x.p.y - porta.y) <= 1 && distancia(x.p, porta) < 4)
		.sort((a, b) => a.custo - b.custo)[0];
	if (saida) await chegar(ctx, c, { pe: saida.p, descer: saida.descer, subir: 0, tarefas: [] });
}

/** Nada tem onde encostar: põe um bloco de apoio, que depois sai com o andaime. */
async function apoiar(ctx: Contexto, c: Canteiro, de: Pos, tarefas: readonly Tarefinha[]): Promise<boolean> {
	const item = c.andaime;
	if (!(await tenho(ctx)).get(item)) return false;
	for (const t of tarefas) {
		if (t.fazer !== "por" || c.apoios(t).length > 0) continue;
		const onde = c.apoioProvisorio(t);
		if (!onde) continue;
		const posto = c.melhorPosto(de, [{ ...onde, fazer: "por", estado: item, item, peso: 1 }], 12);
		if (posto && await trabalharNoPosto(ctx, c, posto) > 0) {
			// Já, antes que o apoio seja visto como bloco fora do lugar.
			const agora = c.melhorPosto(pes(await ctx.corpo.estado()), [t], 12);
			if (agora) await trabalharNoPosto(ctx, c, agora);
			return true;
		}
		c.falhas.set(c.indice(t), (c.falhas.get(c.indice(t)) ?? 0) + 1);
	}
	return false;
}

/** Nenhuma se alcança sem cavar nem empilhar: vai pelo caminho comum até a mais próxima e a põe de lá. O que não deu fica para o fim. */
async function irAteUmaTocha(ctx: Contexto, c: Canteiro, obra: Obra, etapa: readonly Tarefinha[]): Promise<void> {
	const desistir = (ts: readonly Tarefinha[]) => { for (const t of ts) c.falhas.set(c.indice(t), MAX_FALHAS); };
	const e = await ctx.corpo.estado();
	const { x, y, z } = obra.origem!;
	const fundo = (t: Pos) => abaixoDoChao(obra, { x: t.x - x, y: t.y - y, z: t.z - z }) > FUNDO_DEMAIS;
	const [t] = etapa.filter((v) => v.fazer !== "por" || c.apoios(v).length > 0).sort((a, b) => Number(fundo(a)) - Number(fundo(b)) || distancia(a, e) - distancia(b, e));
	if (!t) return desistir(etapa);
	const poste = etapa.filter((v) => v.x === t.x && v.z === t.z);
	try {
		await irPara(ctx, centro(t), { alcance: 3, ...(fundo(t) ? { cavar: false, prazo: 25 } : { prazo: 30 + distancia(e, t) }) });
	} catch (falha) {
		if (!(falha instanceof Falha)) throw falha;
		ctx.registrar(`deixo a tocha de ${texto(t)} por último: ${falha.message}`);
		anotarPontosDificeis(ctx, e.dimensao, poste);
		return desistir(poste);
	}
	await ler(ctx, c, c.celulas());
	const posto = c.melhorPosto(pes(await ctx.corpo.estado()), poste, 4);
	if (posto && await trabalharNoPosto(ctx, c, posto) > 0) return;
	desistir(poste);
}

/** Fechou-se dentro da própria obra, ou no alto sem descida: abre caminho até a porta. O buraco conta como bloco que falta. */
async function soltar(ctx: Contexto, c: Canteiro, obra: Obra, tarefas: readonly Tarefinha[]): Promise<void> {
	const e = await ctx.corpo.estado();
	// Chão plano não tem porta: o que falta diz para onde ir. Do que já está do lado, ir para lá não adiantou.
	const [perto] = obra.pedido.terreno ? tarefas.filter((t) => distancia(t, e) >= 2.5).sort((a, b) => distancia(a, e) - distancia(b, e)) : [];
	const porta = centroDoPe(perto ?? noMundo(obra, obra.projeto!.entrada));
	for (const t of tarefas) c.falhas.set(c.indice(t), (c.falhas.get(c.indice(t)) ?? 0) + 1);
	const [t] = tarefas;
	ctx.registrar(`em ${texto(e)}, sem lugar de onde ${t!.fazer} ${t!.estado} em ${texto(t!)} e mais ${tarefas.length - 1}`);
	// Emparedado: abre o bloco sobre a cabeça e sai pulando. Ele volta ao lugar depois.
	const p = pes(e);
	const teto = c.ver({ ...p, y: p.y + 2 });
	if (c.alcancaveis(p).size <= 2 && teto && !teto.ar && teto.altura > 0.2 && teto.dureza >= 0 && c.dentro(teto)) {
		ctx.registrar(`fiquei preso: abrindo ${teto.id} em ${texto(teto)}`);
		await quebrar(ctx, teto);
		await ler(ctx, c, [teto]);
		return;
	}
	if (distancia(e, porta) < 2.5 || noPlano(e, porta) > 32) {
		// Sem sair do lugar, a conta daria o mesmo outra vez.
		for (const x of tarefas) c.falhas.set(c.indice(x), MAX_FALHAS);
		pendurar(ctx, c, obra, tarefas);
		return;
	}
	if (await ctx.corpo.ir(porta, { alcance: 1.2, cavar: true, empilhar: true, segundos: 40 })) await aguardarTrajeto(ctx, 40);
	await ler(ctx, c, c.celulas());
}
