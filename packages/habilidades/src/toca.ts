import type { Pos } from "@golem/corpo";
import { centro, chave, type Contexto, contar, Falha, mais, noPlano, pes, texto } from "./contexto.ts";
import { colocar, marcarMeu } from "./fabricar.ts";
import { fornadas, mesmaFornalha } from "./fornadas.ts";
import { porBau } from "./guardar.ts";
import { BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { apanhar, quebrar, temBloco } from "./minerar.ts";
import { alturaEm, centralizar, DE_ALGUEM, irPara } from "./mover.ts";

/** Sala 3×2×3 cavada em terreno firme. Serve de base até a fase de construção. */
const DENTRO: Pos[] = [];
const CASCA: Pos[] = [];
for (let x = -2; x <= 2; x++) for (let y = -1; y <= 2; y++) for (let z = -2; z <= 2; z++) {
	const dentro = Math.abs(x) <= 1 && Math.abs(z) <= 1 && (y === 0 || y === 1);
	const quina = [Math.abs(x) === 2, Math.abs(z) === 2, y === -1 || y === 2].filter(Boolean).length > 1;
	if (dentro) DENTRO.push({ x, y, z });
	else if (!quina) CASCA.push({ x, y, z });
}
const CAI = /sand|gravel|powder|_ore$/;

export async function tocaFechada(ctx: Contexto, c: Pos): Promise<boolean> {
	return (await ctx.corpo.blocos(CASCA.map((d) => mais(c, d.x, d.y, d.z)))).every(temBloco);
}

async function acharTerreno(ctx: Contexto): Promise<Pos> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	const candidatos: Pos[] = [];
	for (let raio = 0; raio <= 24; raio += 4) {
		for (let i = 0; i < Math.max(1, raio * 2); i += 2) {
			const a = (i / Math.max(1, raio * 2)) * Math.PI * 2;
			const x = Math.round(p.x + Math.cos(a) * raio);
			const z = Math.round(p.z + Math.sin(a) * raio);
			const chao = Math.min(alturaEm(e.dimensao, { x, z }) ?? p.y, p.y + 6);
			for (const fundo of [5, 8]) candidatos.push({ x, y: chao - fundo, z });
		}
	}
	for (const c of candidatos) {
		const blocos = await ctx.corpo.blocos([...DENTRO, ...CASCA].map((d) => mais(c, d.x, d.y, d.z)));
		if (blocos.every((b) => temBloco(b) && b.dureza >= 0 && b.dureza < 5 && !CAI.test(b.id) && !DE_ALGUEM.test(b.id))) return c;
		await ctx.respirar(5);
	}
	throw new Falha("nenhum terreno firme por perto para a base");
}

/** Cava, fecha e mobilia a base. Precisa de picareta e de um baú, bancada e fornalha no inventário. */
export async function fazerToca(ctx: Contexto): Promise<Pos> {
	const salvo = ctx.memoria.guardado<Pos>("toca-em-obra");
	const c = salvo && noPlano(salvo, await ctx.corpo.estado()) < 64 ? salvo : await acharTerreno(ctx);
	ctx.memoria.guardar("toca-em-obra", c);
	ctx.registrar(`cavando a base em ${texto(c)}`);
	try {
		await irPara(ctx, { ...centro(c), y: c.y }, { alcance: 0.6, prazo: 120 });
	} catch (x) {
		if (x instanceof Falha) ctx.memoria.guardar("toca-em-obra", null);
		throw x;
	}
	for (const d of [...DENTRO].sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || b.y - a.y)) {
		const alvo = mais(c, d.x, d.y, d.z);
		if (await quebrar(ctx, alvo)) continue;
		const [b] = await ctx.corpo.blocos([alvo], true);
		// Da próxima vez ele escolhe outro lugar.
		ctx.memoria.guardar("toca-em-obra", null);
		throw new Falha(`não consegui cavar a base: ${b?.id} em ${texto(alvo)}, e estou em ${texto(await ctx.corpo.estado())}`);
	}
	await apanhar(ctx, undefined, 5);
	await irPara(ctx, { ...centro(c), y: c.y }, { alcance: 0.6, prazo: 30 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	await centralizar(ctx, c);
	await fecharToca(ctx, c);

	const { dimensao } = await ctx.corpo.estado();
	const itens = await tenho(ctx);
	for (const [item, d] of [["crafting_table", [1, 0, 1]], ["furnace", [1, 0, -1]], ["chest", [-1, 0, 1]], ["torch", [0, 0, -1]]] as const) {
		if (!itens.get(item)) continue;
		const onde = mais(c, ...(d as [number, number, number]));
		if (item === "chest") await porBau(ctx, onde);
		else if (await colocar(ctx, onde, item)) {
			marcarMeu(ctx, onde, true);
			// Sem lembrar já, o passo seguinte faria outra bancada e outra fornalha ao lado destas.
			if (item !== "torch") ctx.memoria.lembrar({ tipo: "estacao", chave: item, dimensao, ...onde });
		}
	}
	await porCama(ctx, c);
	ctx.memoria.lembrar({ tipo: "construcao", chave: "toca", dimensao, ...c, dados: { dono: "golem" } });
	ctx.memoria.guardar("base", { ...c, dimensao });
	ctx.memoria.guardar("toca-em-obra", null);
	ctx.registrar(`base pronta em ${texto(c)}`);
	return c;
}

export async function fecharToca(ctx: Contexto, c: Pos): Promise<void> {
	for (let volta = 0; volta < 3; volta++) {
		const abertas = (await ctx.corpo.blocos(CASCA.map((d) => mais(c, d.x, d.y, d.z))))
			// Um baú ou uma laje no lugar da parede também fecha a passagem.
			.filter((b) => !temBloco(b) && !(b.carregado && !b.ar && b.altura > 0.4));
		if (abertas.length === 0) return;
		for (const b of abertas) {
			const itens = contar(await ctx.corpo.inventario());
			const material = BLOCOS_COMUNS.find((m) => (itens.get(m) ?? 0) > 0);
			if (!material) throw new Falha("sem blocos para fechar a base");
			if (ocupo(await ctx.corpo.estado(), b)) await sairDoBuraco(ctx, c, b);
			if (!(await colocar(ctx, b, material))) ctx.registrar(`parede ${chave(b)} não aceitou o bloco`);
		}
		await ctx.respirar(100);
	}
	if (!(await tocaFechada(ctx, c))) throw new Falha("a base ficou com buraco");
}

/** O corpo tem 0,6 de largura e 1,8 de altura: com ele ali, o jogo recusa o bloco. */
const ocupo = (e: Pos, b: Pos) => Math.abs(b.x + 0.5 - e.x) < 0.8 && Math.abs(b.z + 0.5 - e.z) < 0.8 && b.y + 1 > e.y + 0.01 && b.y < e.y + 1.8;

/** Quem entra cavando por baixo cai no buraco que abriu no piso: sobe para outro canto da sala antes de tapá-lo. */
async function sairDoBuraco(ctx: Contexto, c: Pos, buraco: Pos): Promise<void> {
	const piso = DENTRO.filter((d) => d.y === 0).map((d) => mais(c, d.x, 0, d.z)).filter((p) => p.x !== buraco.x || p.z !== buraco.z);
	const blocos = await ctx.corpo.blocos(piso.flatMap((p) => [mais(p, 0, -1, 0), p, mais(p, 0, 1, 0)]));
	const livres = piso.filter((_, i) => temBloco(blocos[3 * i]) && blocos.slice(3 * i + 1, 3 * i + 3).every((b) => b.altura === 0 && b.id !== "torch"));
	for (const p of livres.sort((a, b) => noPlano(a, buraco) - noPlano(b, buraco)).slice(0, 3)) {
		await irPara(ctx, centro(p), { alcance: 0.6, prazo: 15 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		await centralizar(ctx, p);
		if (!ocupo(await ctx.corpo.estado(), buraco)) return;
	}
}

/** Volta para dentro da base e fecha a passagem. */
export async function entrarNaToca(ctx: Contexto, c: Pos): Promise<void> {
	await irPara(ctx, { ...centro(c), y: c.y }, { alcance: 0.6, prazo: 180 });
	await centralizar(ctx, c);
	await fecharToca(ctx, c);
}

export const camaNaMao = (itens: ReadonlyMap<string, number>) => [...itens.keys()].find((i) => i.endsWith("_bed"));

export async function porCama(ctx: Contexto, c: Pos): Promise<void> {
	const cama = camaNaMao(await tenho(ctx));
	if (!cama) return;
	// Pé ao lado do centro e cabeceira no canto norte: sobra o meio para ficar de pé.
	const pe = mais(c, -1, 0, 0);
	// Uma bancada, uma fornalha apagada ou uma pedra que ficou no lugar dela sai; o baú, não.
	const dimensao = (await ctx.corpo.estado()).dimensao;
	for (const b of await ctx.corpo.blocos([pe, mais(pe, 0, 0, -1)])) {
		const naFornada = fornadas(ctx).some((f) => f.dimensao === dimensao && mesmaFornalha(f.onde, b));
		if (temBloco(b) && !naFornada && !/chest|barrel|shulker|_bed$/.test(b.id)) await quebrar(ctx, b);
	}
	if (!(await colocar(ctx, pe, cama, `${cama}[facing=north]`))) throw new Falha("a cama não coube na base");
	marcarMeu(ctx, pe, true);
	ctx.memoria.guardar("cama", pe);
	// Usar a cama marca onde ele renasce, mesmo de dia, quando o jogo não deixa dormir.
	await ctx.corpo.usarEm(pe);
	await ctx.respirar(300);
}
