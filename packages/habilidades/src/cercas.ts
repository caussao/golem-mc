import type { Obra } from "@golem/construcao";
import type { Estado, Pos } from "@golem/corpo";
import { type Contexto, distancia, esperarAte, mais, noPlano, pes, SemSaida, texto } from "./contexto.ts";
import { aguardarTrajeto, irPara } from "./mover.ts";
import type { Caixa } from "./protegidas.ts";

/** Um terreno cercado dele, com uma porteira. `fora` e `dentro` são as células dos dois lados dela. */
export interface Cerca extends Caixa { porteira: Pos; fora: Pos; dentro: Pos }

const NOME = "cercas";
export const cercas = (ctx: Pick<Contexto, "memoria">, dimensao: string): Cerca[] =>
	(ctx.memoria.guardado<Cerca[]>(NOME) ?? []).filter((c) => c.dimensao === dimensao);

/** O bosque da vila não tem cerca: segue o terreno. */
export const temCerca = (o: Pick<Obra, "projeto">) => o.projeto!.blocos.some((b) => b.estado.includes("_fence_gate"));

export function cercaDe(o: Obra): Cerca {
	const { origem, projeto } = o;
	const g = projeto!.blocos.find((b) => b.estado.includes("_fence_gate"))!;
	const { entrada, tamanho } = projeto!;
	const porteira = mais(origem!, g.x, g.y, g.z);
	const fora = mais(origem!, entrada.x, entrada.y, entrada.z);
	return {
		dimensao: o.dimensao, min: origem!, max: mais(origem!, tamanho.x - 1, tamanho.y - 1, tamanho.z - 1),
		porteira, fora, dentro: { x: 2 * porteira.x - fora.x, y: porteira.y, z: 2 * porteira.z - fora.z },
	};
}

export function lembrarCerca(ctx: Pick<Contexto, "memoria">, nova: Cerca): void {
	const todas = ctx.memoria.guardado<Cerca[]>(NOME) ?? [];
	if (!todas.some((c) => c.dimensao === nova.dimensao && distancia(c.porteira, nova.porteira) === 0)) ctx.memoria.guardar(NOME, [...todas, nova]);
}

/** Do lado de dentro da cerca. Em cima dela não conta. */
export const cercado = (c: Caixa, p: Pos) =>
	p.x >= c.min.x + 1 && p.x < c.max.x && p.z >= c.min.z + 1 && p.z < c.max.z && p.y >= c.min.y && p.y <= c.max.y + 1;

export const meio = (p: Pos): Pos => ({ x: p.x + 0.5, y: p.y, z: p.z + 0.5 });

/** No vão da porteira ou encostado nela: nem dentro nem fora. */
export const noVao = (c: Cerca, p: Pos) => !passou(c, p) && noPlano(meio(c.porteira), p) < 1.1 && Math.abs(p.y - c.porteira.y) < 1.6;
/** Do vão para dentro o bastante para a porteira fechar atrás do bicho mais largo. */
export const passou = (c: Cerca, p: Pos) => cercado(c, p) && noPlano(meio(c.porteira), p) >= 1.1;

async function aberta(ctx: Contexto, c: Cerca): Promise<boolean | undefined> {
	const [b] = await ctx.corpo.blocos([c.porteira]);
	return b?.id.endsWith("_gate") ? b.estado.includes("open=true") : undefined;
}

/** Abre com a própria mão: o navegador às vezes só empurra a porteira fechada. */
export async function abrirPorteira(ctx: Contexto, c: Cerca): Promise<void> {
	for (let i = 0; i < 3 && await aberta(ctx, c) === false; i++) {
		await ctx.corpo.usarEm(c.porteira);
		await esperarAte(ctx, 500, async () => await aberta(ctx, c) !== false);
	}
}

/** Fecha a porteira se ela estiver aberta e ao alcance. O navegador abre, mas segue em frente sem fechar. */
export async function fecharPorteira(ctx: Contexto, c: Cerca): Promise<boolean> {
	for (let i = 0; i < 3; i++) {
		if (await aberta(ctx, c) !== true) return true;
		const e = await ctx.corpo.estado();
		if (distancia(mais(e, 0, 1.6, 0), mais(meio(c.porteira), 0, 0.5, 0)) > 4.4) return false;
		await ctx.corpo.usarEm(c.porteira);
		await esperarAte(ctx, 500, async () => await aberta(ctx, c) === false);
	}
	return await aberta(ctx, c) !== true;
}

/** Anda até uma célula, sem cavar, empilhar nem pular na terra arada. */
export async function pisar(ctx: Contexto, p: Pos, segundos = 15): Promise<boolean> {
	const la = async () => noPlano(await ctx.corpo.estado(), meio(p)) < 0.75;
	if (await la()) return true;
	if (!(await ctx.corpo.ir(meio(p), { alcance: 0.6, cavar: false, empilhar: false, correr: false, nadar: false, segundos }))) return false;
	// Sem cavar, não há por que trocar o que leva na mão: pode ser a comida que os bichos seguem.
	await aguardarTrajeto(ctx, segundos, { trocarDeMao: false });
	return la();
}

/** Vai reto, sem o navegador nem pulo. Só para onde se sabe que o chão é plano e livre, como dentro da cerca de uma plantação. */
export async function andarReto(ctx: Contexto, p: Pos, segundos = 6): Promise<boolean> {
	const falta = async () => noPlano(await ctx.corpo.estado(), meio(p));
	const fim = Date.now() + segundos * 1000;
	let antes = await falta(), parado = 0;
	try {
		while (antes >= 0.5 && Date.now() < fim && parado < 5) {
			await ctx.corpo.olhar(mais(meio(p), 0, 1.6, 0));
			await ctx.corpo.teclas({ frente: true });
			await ctx.respirar(100);
			const agora = await falta();
			parado = agora > antes - 0.05 ? parado + 1 : 0;
			antes = agora;
		}
	} finally {
		await ctx.corpo.teclas({});
	}
	return antes < 0.75;
}

/** Passa pela porteira para o outro lado e a fecha. */
export async function passarPorteira(ctx: Contexto, c: Cerca, sentido: "entrar" | "sair"): Promise<void> {
	const [de, para] = sentido === "entrar" ? [c.fora, c.dentro] : [c.dentro, c.fora];
	const passou = async () => cercado(c, await ctx.corpo.estado()) === (sentido === "entrar");
	// Lá dentro é plano: se o navegador recusa, dá para ir reto até a porteira.
	const deDentro = async () => sentido === "sair" && (await pisar(ctx, de) || await andarReto(ctx, de));
	if (noPlano(await ctx.corpo.estado(), meio(de)) > 1.5 && !(await deDentro())) await irPara(ctx, meio(de), { alcance: 1, prazo: 90 });
	for (let i = 0; i < 3 && !(await passou()); i++) {
		if (await pisar(ctx, de)) await abrirPorteira(ctx, c);
		await pisar(ctx, para);
		// `pisar` aceita parar a três quartos de bloco do meio da célula, e isso ainda pode ser o vão da porteira.
		if (await passou()) break;
		// Parou no vão, ou o navegador não achou a passagem: abre com a mão e anda reto.
		if (await aberta(ctx, c) === false) await ctx.corpo.usarEm(c.porteira);
		await ctx.corpo.olhar(mais(meio(para), 0, 1.2, 0));
		await ctx.corpo.teclas({ frente: true });
		for (let k = 0; k < 6 && !(await passou()); k++) await ctx.respirar(100);
		await ctx.corpo.teclas({});
	}
	if (!(await passou())) throw new SemSaida(`não consegui passar pela porteira em ${texto(c.porteira)}`);
	await fecharPorteira(ctx, c);
}

/** Se há uma cerca dele entre os dois pontos, passa pela porteira primeiro. `true`: passou, e o caminho precisa ser refeito. */
export async function atravessarCercas(ctx: Contexto, e: Estado, destino: Pos): Promise<boolean> {
	for (const c of cercas(ctx, e.dimensao)) {
		const estou = cercado(c, e);
		const vou = cercado(c, destino);
		// Já ao lado da porteira por fora, `passarPorteira` cuida do resto; de longe, chega até ela antes.
		if (estou === vou || (!estou && noPlano(e, c.fora) > 48)) continue;
		// Só cavada, a obra ainda não tem cerca: procurando a porteira, ele ficou preso num buraco de que sairia andando.
		const [g] = await ctx.corpo.blocos([c.porteira]);
		if (g?.carregado && !g.id.endsWith("_gate")) continue;
		await passarPorteira(ctx, c, estou ? "sair" : "entrar");
		return true;
	}
	return false;
}

/** O que está neste ponto é dele: bicho criado não se caça. */
export const noMeuCercado = (ctx: Pick<Contexto, "memoria">, dimensao: string, p: Pos) => cercas(ctx, dimensao).some((c) => cercado(c, pes(p)));
