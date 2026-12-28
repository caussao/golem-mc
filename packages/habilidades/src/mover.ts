import type { Estado, OpcoesIr, Pos } from "@golem/corpo";
import { type Contexto, distancia, esperarAte, Falha, mais, noPlano, pes, texto } from "./contexto.ts";
import { arrumarBarra, espacoSemDesgaste } from "./inventario.ts";
import { quebrar, temBloco, vizinhos } from "./minerar.ts";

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
const emBlocoBaixo = (e: Estado) => e.noChao && e.y - Math.floor(e.y) > 0.2 && e.y - Math.floor(e.y) < 0.95;

/** Espera o trajeto acabar. Devolve o motivo do fim; `reached` é sucesso e `degrau`, um pulo impossível. */
export async function aguardarTrajeto(ctx: Contexto, segundos: number): Promise<string> {
	const fim = Date.now() + segundos * 1000;
	let melhor = Infinity;
	let restante = Infinity;
	let progresso = Date.now();
	// O navegador só troca de item quando ganha velocidade. Com a mão livre, terra não gasta a picareta.
	const livre = espacoSemDesgaste(await ctx.corpo.inventario());
	let cavou = true;
	for (;;) {
		if (await ctx.respirar(120)) return "reflexo";
		const n = await ctx.corpo.navegacao();
		if (!n.ativa) return n.estado;
		const cavando = n.movimento === "dig";
		if (cavou && !cavando && livre !== undefined) await ctx.corpo.selecionar(livre);
		cavou = cavando;
		if (n.restante < restante || n.distancia < melhor - 0.3 || cavando) {
			restante = Math.min(restante, n.restante);
			melhor = Math.min(melhor, n.distancia);
			progresso = Date.now();
		}
		const parado = Date.now() - progresso;
		// O navegador conta neve alta como bloco inteiro e pula de 1 onde faltam quase 2.
		if (parado > 1500 && n.movimento === "jump" && emBlocoBaixo(await ctx.corpo.estado())) {
			await ctx.corpo.parar();
			return "degrau";
		}
		if (parado > 7000 || Date.now() > fim) {
			await ctx.corpo.parar();
			return "preso";
		}
	}
}

/** Pontos de passagem até o destino: direto primeiro, depois abrindo em leque para contornar. */
export function pontosDePassagem(e: Pos & { dimensao: string }, destino: Pos, alcance: number, tentativa: number): { p: Pos; alcance: number }[] {
	const h = noPlano(e, destino);
	const dy = destino.y - e.y;
	const saida: { p: Pos; alcance: number }[] = [];
	if (h <= TRECHO && Math.abs(dy) <= TRECHO_VERTICAL * 2) saida.push({ p: destino, alcance });
	const base = h < 1 ? tentativa * 1.7 : Math.atan2(destino.z - e.z, destino.x - e.x);
	// Descer ou subir pede uma escada: anda para o lado enquanto muda de altura.
	const vertical = Math.abs(dy) > 6 && Math.abs(dy) > h * 0.5;
	const passo = vertical ? Math.max(5, Math.min(h, TRECHO_VERTICAL)) : Math.min(h * 0.7, TRECHO);
	const voltas = tentativa % 2 === 0 ? [0, 35, -35, 75, -75] : [0, -50, 50, -110, 110, 180];
	for (const fator of [1, 0.5]) {
		for (const graus of voltas) {
			const a = base + (graus * Math.PI) / 180;
			const x = e.x + Math.cos(a) * passo * fator;
			const z = e.z + Math.sin(a) * passo * fator;
			let y = e.y;
			if (vertical) {
				y += Math.sign(dy) * Math.min(Math.abs(dy), TRECHO_VERTICAL * fator);
			} else {
				const chao = alturaEm(e.dimensao, { x, z });
				y = chao !== undefined && Math.abs(chao - e.y) <= 24 && Math.abs(dy) < 30 ? chao : e.y + dy * ((passo * fator) / Math.max(h, 1));
			}
			saida.push({ p: { x, y, z }, alcance: vertical ? 2.5 : 5 });
		}
	}
	return saida;
}

/** Vai até perto do destino, em trechos, refazendo o caminho quando algo muda. */
export async function irPara(ctx: Contexto, destino: Pos, o: OpcoesIr & { prazo?: number } = {}): Promise<void> {
	const alcance = o.alcance ?? 2;
	const fim = Date.now() + (o.prazo ?? 300) * 1000;
	let falhas = 0;
	let melhor = Infinity;
	for (;;) {
		const e = await ctx.corpo.estado();
		const falta = distancia(e, destino);
		if (falta <= alcance + (alcance < 1 ? 0.3 : 0.8)) return;
		if (falta < melhor - 3) {
			melhor = falta;
			falhas = 0;
		}
		if (Date.now() > fim) throw new Falha(`demorou demais para chegar a ${texto(destino)}`);
		if (falhas >= 6) throw new Falha(`sem caminho de ${texto(e)} até ${texto(destino)}`);

		// Ferramenta que quebrou no caminho: a reserva sai da mochila. O navegador só enxerga a barra.
		await arrumarBarra(ctx);
		let partiu = false;
		for (const c of pontosDePassagem(e, destino, alcance, falhas)) {
			if (distancia(e, c.p) <= c.alcance + 0.8) continue;
			if (await ctx.corpo.ir(c.p, { ...o, alcance: c.alcance, segundos: 60 })) {
				partiu = true;
				break;
			}
			await ctx.respirar(10);
		}
		if (!partiu) {
			falhas++;
			await desencalhar(ctx, destino, falhas);
			continue;
		}
		const motivo = await aguardarTrajeto(ctx, 60);
		if (motivo === "reflexo") await ctx.corpo.parar();
		else if (motivo === "degrau" && await subirDegrau(ctx, destino)) continue;
		else if (motivo !== "reached") {
			falhas++;
			if (falhas >= 2) await desencalhar(ctx, destino, falhas);
		} else if (distancia(await ctx.corpo.estado(), e) < 0.5) {
			falhas++;
		}
	}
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

/** De cima de um bloco baixo, tira o bloco de cima do degrau vizinho e sobe nele. */
async function subirDegrau(ctx: Contexto, destino: Pos): Promise<boolean> {
	const { corpo } = ctx;
	const p = pes(await corpo.estado());
	for (const [dx, dz] of [...LADOS].sort((a, b) => noPlano(mais(p, a[0], 0, a[1]), destino) - noPlano(mais(p, b[0], 0, b[1]), destino))) {
		const pe = mais(p, dx, 0, dz);
		const [base, topo] = await corpo.blocos([pe, mais(pe, 0, 1, 0)]);
		if (!temBloco(base) || !temBloco(topo) || topo!.dureza < 0 || topo!.dureza > 5 || DE_ALGUEM.test(topo!.id)) continue;
		if (!(await quebrar(ctx, topo!))) continue;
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

/**
 * Quando o navegador não acha saída: abre com as mãos a passagem para um lado e anda um bloco.
 * Resolve o que ele não sabe fazer, como quebrar a folha na altura da cabeça e descer de uma árvore.
 */
async function desencalhar(ctx: Contexto, destino: Pos, vez: number): Promise<void> {
	const { corpo } = ctx;
	const e = await corpo.estado();
	const p = pes(e);
	const lados = [...LADOS].sort((a, b) => noPlano(mais(p, a[0], 0, a[1]), destino) - noPlano(mais(p, b[0], 0, b[1]), destino));
	for (let i = 0; i < lados.length; i++) {
		const [dx, dz] = lados[(i + vez - 1) % lados.length]!;
		const pe = mais(p, dx, 0, dz);
		const coluna = await corpo.blocos([pe, mais(pe, 0, 1, 0), mais(pe, 0, -1, 0), mais(pe, 0, -2, 0), mais(pe, 0, -3, 0), mais(pe, 0, -4, 0)]);
		const caminho = coluna.slice(0, 2);
		// Precisa haver chão, ou água, a uma queda que não machuca.
		if (coluna.some((b) => b.id === "lava") || !coluna.slice(2).some((b) => temBloco(b) || b.id === "water")) continue;
		const fechados = caminho.filter((b) => b.altura > 0);
		if (fechados.some((b) => b.dureza < 0 || b.dureza > 5 || DE_ALGUEM.test(b.id))) continue;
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
	// Nada em volta para abrir: um pulo para longe da beirada onde o corpo pode ter ficado preso.
	const a = vez * 2.4;
	await corpo.olhar({ x: e.x + Math.cos(a) * 5, y: e.y + 1.6, z: e.z + Math.sin(a) * 5 });
	await corpo.teclas({ frente: true, pular: true });
	try {
		await ctx.respirar(700);
	} finally {
		await corpo.teclas({});
	}
	await ctx.respirar(150);
}
