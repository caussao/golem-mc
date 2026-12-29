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
		else if (await colocar(ctx, onde, item)) marcarMeu(ctx, onde, true);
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
			if (!(await colocar(ctx, b, material))) ctx.registrar(`parede ${chave(b)} não aceitou o bloco`);
		}
		await ctx.respirar(100);
	}
	if (!(await tocaFechada(ctx, c))) throw new Falha("a base ficou com buraco");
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
