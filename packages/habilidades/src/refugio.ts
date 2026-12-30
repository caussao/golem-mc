import type { Bloco, Estado, Pos } from "@golem/corpo";
import type { Perdas } from "./bravos.ts";
import { hostil } from "./bravos.ts";
import { centro, chave, type Contexto, contar, distancia, Falha, mais, Morreu, noPlano, texto } from "./contexto.ts";
import { deUso, guardarPorTipo } from "./estoque.ts";
import { colocar } from "./fabricar.ts";
import { faltaAr } from "./folego.ts";
import { meusBaus } from "./guardar.ts";
import { temBloco } from "./minerar.ts";
import { irPara } from "./mover.ts";
import { fazerFechado, proximaPeca, reservaDoServico } from "./oficina.ts";
import { type Caixa, protegidas } from "./protegidas.ts";
import { acertarRelogio, comer, faltaClarear } from "./sobreviver.ts";
import { entrouAlguem } from "./subsolo.ts";

/** A casa da vila que já fecha: de noite, quem está perto trabalha dentro dela, e não num buraco. */

/** No escuro e sem armadura, mais longe que isto o caminho custa mais que o chão ao lado. */
const PERTO = 32;
/** A essa distância de um monstro ele não atravessa a rua até a porta. */
const RUA_LIVRE = 12;
const CELULAS_DEMAIS = 6000;
/** O jogo recusa uma lista maior. */
const POR_LEITURA = 512;
const VIDA_PARA_CAVAR = 8;
/** Com menos noite que isto não vale sair para se enterrar. */
const QUASE_DIA_MS = 2 * 60_000;
const PECA_DE_NOVO_MS = 60_000;
const LADOS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

/** Um bloco que ainda falta numa obra. */
export interface Acabamento extends Pos { item: string; estado: string }
const acabamentos = new WeakMap<object, (dimensao: string) => readonly Acabamento[]>();
/** Quem conduz as obras diz o que os projetos daqui pedem: o que cair num vão da casa é o que falta nela. */
export const acabarPorDentro = (ctx: Contexto, quais: (dimensao: string) => readonly Acabamento[]): void => { acabamentos.set(ctx.memoria, quais); };

export interface Refugio {
	caixa: Caixa;
	/** Onde dá para ficar de pé, lá dentro. */
	onde: Pos;
	/** Todo o ar que a casa fecha. */
	vao: ReadonlyMap<string, Pos>;
	/** Desse vão, o que já tem tocha, tapete ou outra coisa que não segura ninguém. */
	ocupadas: ReadonlySet<string>;
}

const ePorta = (b: Bloco) => /_(?:door|trapdoor|fence_gate)$/.test(b.id);

/** O vão fechado desta construção, se há um com porta e em que caiba alguém. */
async function vaoDaCasa(ctx: Contexto, c: Caixa): Promise<Omit<Refugio, "caixa"> | undefined> {
	const lados = { x: c.max.x - c.min.x + 1, y: c.max.y - c.min.y + 1, z: c.max.z - c.min.z + 1 };
	if (lados.x < 4 || lados.z < 4 || lados.y < 3 || lados.x * lados.y * lados.z > CELULAS_DEMAIS) return undefined;
	const celulas = Array.from({ length: lados.x * lados.y * lados.z }, (_, i) => mais(c.min, i % lados.x, Math.floor(i / lados.x) % lados.y, Math.floor(i / (lados.x * lados.y))));
	const lidos = new Map<string, Bloco>();
	for (let i = 0; i < celulas.length; i += POR_LEITURA) for (const b of await ctx.corpo.blocos(celulas.slice(i, i + POR_LEITURA))) lidos.set(chave(b), b);
	const parede = (b: Bloco) => temBloco(b) || ePorta(b);
	const vistos = new Set<string>();
	for (const [k, b] of lidos) {
		if (parede(b) || vistos.has(k)) continue;
		const vao = new Map<string, Pos>([[k, b]]);
		let aberto = false, porta = false;
		// Um mapa cresce enquanto é percorrido: é a própria borda.
		for (const p of vao.values()) for (const [x, y, z] of LADOS) {
			const v = mais(p, x, y, z), q = lidos.get(chave(v));
			if (!q) aberto = true;
			else if (!parede(q)) vao.set(chave(v), { x: v.x, y: v.y, z: v.z });
			else porta ||= q.id.endsWith("_door");
		}
		for (const x of vao.keys()) vistos.add(x);
		if (aberto || !porta) continue;
		const dePe = [...vao.values()].filter((p) => { const chao = lidos.get(chave(mais(p, 0, -1, 0))); return chao && temBloco(chao) && !ePorta(chao) && vao.has(chave(mais(p, 0, 1, 0))); });
		if (dePe.length < 4) continue;
		const meio = { x: (c.min.x + c.max.x) / 2, y: 0, z: (c.min.z + c.max.z) / 2 };
		return { onde: dePe.reduce((a, p) => (p.y < a.y || (p.y === a.y && noPlano(p, meio) < noPlano(a, meio)) ? p : a)), vao, ocupadas: new Set([...vao.keys()].filter((x) => !lidos.get(x)!.ar)) };
	}
	return undefined;
}

export async function acharRefugio(ctx: Contexto, e: Estado): Promise<Refugio | undefined> {
	const longe = (c: Caixa) => Math.hypot(Math.max(c.min.x - e.x, 0, e.x - c.max.x - 1), Math.max(c.min.z - e.z, 0, e.z - c.max.z - 1));
	for (const caixa of protegidas(ctx, e.dimensao).filter((c) => !c.dono && longe(c) <= PERTO && Math.abs(c.min.y - e.y) < 12).sort((a, b) => longe(a) - longe(b)).slice(0, 5)) {
		const v = await vaoDaCasa(ctx, caixa);
		if (v) return { caixa, ...v };
	}
	return undefined;
}

type Servico = { tipo: "acabar"; b: Acabamento } | { tipo: "fazer"; peca: NonNullable<ReturnType<typeof proximaPeca>> } | { tipo: "guardar"; baus: Pos[] };

/** O que há para fazer lá dentro com o que ele leva. */
async function oQueFazer(ctx: Contexto, r: Refugio, e: Estado, feitos: ReadonlySet<string>, semPecaAte: number): Promise<Servico | undefined> {
	const tem = contar(await ctx.corpo.inventario());
	// Cama e porta são dois blocos, e baú tem tipo: quem ergue a casa é que sabe pôr.
	const b = acabamentos.get(ctx.memoria)?.(e.dimensao).filter((x) => r.vao.has(chave(x)) && !r.ocupadas.has(chave(x)) && !feitos.has(chave(x)) && (tem.get(x.item) ?? 0) > 0 && !/_(?:bed|door)$|chest$|^barrel$/.test(x.item))
		.sort((a, c) => a.y - c.y || distancia(a, e) - distancia(c, e))[0];
	if (b) return { tipo: "acabar", b };
	const reserva = reservaDoServico(ctx);
	const peca = Date.now() < semPecaAte ? undefined : proximaPeca(tem, { fome: e.fome, vestido: await ctx.corpo.vestido(), ultima: true, ...(reserva ? { reserva } : {}) });
	if (peca) return { tipo: "fazer", peca };
	const fica = deUso(tem);
	const baus = feitos.has("baus") ? [] : meusBaus(ctx, e.dimensao).filter((l) => LADOS.some(([x, y, z]) => r.vao.has(chave(mais(l, x, y, z)))));
	return baus.length > 0 && [...tem].some(([i, n]) => n - fica(i) >= 8 && !reserva?.has(i)) ? { tipo: "guardar", baus } : undefined;
}

async function fazer(ctx: Contexto, s: Servico): Promise<boolean> {
	try {
		if (s.tipo === "fazer") return await fazerFechado(ctx, s.peca);
		if (s.tipo === "guardar") {
			const fica = deUso(contar(await ctx.corpo.inventario())), reserva = reservaDoServico(ctx);
			await guardarPorTipo(ctx, s.baus, (i) => Math.max(fica(i), reserva?.has(i) ? Infinity : 0), false);
			return true;
		}
		const e = await ctx.corpo.estado(), d = distancia(centro(s.b), e);
		if (d > 3.5 || d < 1.6) await irPara(ctx, centro(s.b), { alcance: 3, prazo: 15 });
		return await colocar(ctx, s.b, s.b.item, s.b.estado);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`dentro de casa: ${x.message}`);
		return false;
	}
}

/**
 * Passa a noite na casa fechada mais perto, enquanto houver o que fazer nela. `ficou`: clareou, ou algo aconteceu e os outros
 * reflexos cuidam. `nada`: não há casa, ou o serviço de dentro acabou e a pedra lá embaixo rende mais que esperar.
 */
export async function noRefugio(ctx: Contexto, e: Estado, { perdas, pode, marcar }: { perdas?: Perdas | undefined; pode: () => boolean; marcar: (dentro: boolean) => void }): Promise<"ficou" | "nada"> {
	const { corpo } = ctx;
	const perigo = async () => (await corpo.entidades(RUA_LIVRE, ["hostile"])).some((x) => hostil(corpo, x) && Math.abs(x.y - e.y) < 8);
	const semCavar = async (e: Estado) => e.vida <= VIDA_PARA_CAVAR || !(await corpo.inventario()).some((x) => x.item.endsWith("_pickaxe"));
	if (await perigo()) return "nada";
	const r = await acharRefugio(ctx, e);
	if (!r) return "nada";
	const feitos = new Set<string>();
	// Sem serviço lá dentro, e podendo cavar, o chão rende mais.
	if (!(await semCavar(e)) && !(await oQueFazer(ctx, r, e, feitos, 0))) return "nada";
	ctx.registrar(`escureceu e estou sem armadura: passo a noite dentro da casa em ${texto(r.onde)}, trabalhando nela`);
	try {
		await irPara(ctx, centro(r.onde), { alcance: 1.5, prazo: 40 });
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		ctx.registrar(`não entrei na casa: ${x.message}`);
		return "nada";
	}
	let maior = 0, semPecaAte = 0, disse = false;
	try {
		while (!pode()) {
			e = await corpo.estado();
			await perdas?.ver(ctx, e);
			if (e.vida <= 0) throw new Morreu("morri dentro de casa");
			if (e.vida < maior - 1 || await faltaAr(ctx, e) || await entrouAlguem(ctx, e)) return "ficou";
			maior = Math.max(maior, e.vida);
			await acertarRelogio(ctx);
			if (e.fome < 18) await comer(ctx);
			const s = await oQueFazer(ctx, r, e, feitos, semPecaAte);
			if (s) {
				marcar(false);
				const deu = await fazer(ctx, s);
				if (s.tipo === "acabar") {
					feitos.add(chave(s.b));
					if (deu) ctx.registrar(`dentro de casa: pus ${s.b.item} em ${texto(s.b)}`);
				} else if (s.tipo === "guardar") feitos.add("baus");
				else if (!deu) semPecaAte = Date.now() + PECA_DE_NOVO_MS;
				await ctx.respirar(60);
				continue;
			}
			const falta = faltaClarear(ctx);
			if ((falta === undefined || falta > QUASE_DIA_MS) && !(await semCavar(e)) && !(await perigo())) {
				ctx.registrar("acabei o que havia para fazer dentro de casa: vou cavar até clarear");
				return "nada";
			}
			if (!disse) ctx.registrar(`espero dentro de casa: ${e.vida <= VIDA_PARA_CAVAR ? `estou com ${Math.round(e.vida)} de vida` : falta !== undefined && falta <= QUASE_DIA_MS ? "está quase clareando" : "há monstro lá fora ou não tenho picareta"}`);
			disse = true;
			marcar(true);
			await ctx.respirar(1000);
		}
	} finally {
		marcar(false);
	}
	return "ficou";
}
