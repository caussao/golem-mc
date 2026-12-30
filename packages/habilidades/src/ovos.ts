import type { Pos } from "@golem/corpo";
import { alvosBons } from "./alvos.ts";
import { type Cerca, cercado, cercas, fecharPorteira, passarPorteira, pisar } from "./cercas.ts";
import { centro, type Contexto, esperarAte, mais, noPlano } from "./contexto.ts";
import { iscaGuardada } from "./criacao.ts";
import { segurar, tenho } from "./inventario.ts";
import type { MeiosDaObra } from "./obra.ts";
import { doCercado } from "./rebanho.ts";
import { celaDeDentro, sairSemLevar } from "./recolher.ts";

/** Um ovo jogado choca uma vez em oito. O de tartaruga não se joga. */
const OVOS = ["egg", "brown_egg", "blue_egg"];
/** Até aqui a galinha vem a pé em um par de minutos; mais longe, os ovos vêm primeiro. */
const VALE_BUSCAR = 120;
/** Bicho anda: o que foi visto há mais tempo não vale como certeza. */
const VISTO_MS = 10 * 60_000;
const naMochila = async (ctx: Contexto) => { const t = await tenho(ctx); return OVOS.reduce((s, o) => s + (t.get(o) ?? 0), 0); };

/** Os ovos à mão, já com os dos baús da vila. */
export async function ovosQueHa(ctx: Contexto, meios: Pick<MeiosDaObra, "avancar">): Promise<number | "andou" | "esperando"> {
	const e = await ctx.corpo.estado(), guardados = iscaGuardada(ctx, e, OVOS), tem = guardados ? (await tenho(ctx)).get(guardados.item) ?? 0 : 0;
	if (guardados) {
		const r = await meios.avancar([{ tipo: "ter", item: guardados.item, quantidade: tem + guardados.quantidade }]);
		return r === "pronto" ? "andou" : r;
	}
	return naMochila(ctx);
}

/** Não há galinha solta a uma distância que valha a viagem? */
export async function ovosPrimeiro(ctx: Contexto, cerca: Cerca): Promise<boolean> {
	const meus = cercas(ctx, cerca.dimensao), solta = (p: Pos) => !meus.some((c) => cercado(c, p)), agora = Date.now(), bom = await alvosBons(ctx, cerca);
	if ((await ctx.corpo.entidades(56, ["passive"])).some((x) => x.tipo === "chicken" && solta(x) && bom(x))) return false;
	const [l] = ctx.memoria.buscar({ tipo: "mob", chaves: ["chicken"], perto: { ...cerca.fora, dimensao: cerca.dimensao }, limite: 1, aceitar: (x) => noPlano(x, cerca.fora) > 40 && solta(x) && bom({ x: x.x, y: x.y, z: x.z, tipo: x.chave }) && agora - x.vistoUltimo < VISTO_MS });
	return !l || noPlano(l, cerca.fora) > VALE_BUSCAR;
}

/** Joga os ovos no chão do cercado, de dentro e com a porteira fechada, até haver `quantas` galinhas. Devolve quantos pintinhos nasceram. */
export async function chocar(ctx: Contexto, cerca: Cerca, quantas: number): Promise<number> {
	await passarPorteira(ctx, cerca, "entrar");
	if (!(await fecharPorteira(ctx, cerca))) return 0;
	await pisar(ctx, celaDeDentro(cerca, 1));
	const antes = (await doCercado(ctx, cerca, "chicken")).length;
	let jogados = 0, dentro = antes;
	for (let recusas = 0; dentro < quantas && recusas < 4;) {
		const t = await tenho(ctx), ovo = OVOS.find((o) => (t.get(o) ?? 0) > 0);
		if (!ovo) break;
		await segurar(ctx, ovo);
		// Para o chão, no meio do cercado: por cima da cerca ele se perderia.
		await ctx.corpo.olhar(mais(centro(celaDeDentro(cerca, 3)), 0, -0.5, 0));
		await ctx.corpo.usar();
		if (await esperarAte(ctx, 600, async () => ((await tenho(ctx)).get(ovo) ?? 0) < t.get(ovo)!)) jogados++;
		else recusas++;
		await ctx.respirar(150);
		dentro = (await doCercado(ctx, cerca, "chicken")).length;
	}
	// O último ainda está no ar.
	await ctx.respirar(700);
	dentro = (await doCercado(ctx, cerca, "chicken")).length;
	await sairSemLevar(ctx, cerca, "chicken");
	ctx.registrar(`joguei ${jogados} ovos no cercado: ${dentro - antes === 1 ? "nasceu 1 pintinho" : `nasceram ${dentro - antes} pintinhos`}, e há ${dentro} lá dentro`);
	return dentro - antes;
}
