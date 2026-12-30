import type { Entidade, Pos } from "@golem/corpo";
import { abrirPorteira, type Cerca, fecharPorteira, meio, passarPorteira, passou, pisar } from "./cercas.ts";
import { type Contexto, esperarAte, mais, noPlano, texto } from "./contexto.ts";
import { tenho } from "./inventario.ts";
import { doCercado, iscaNaMao, ISCAS } from "./rebanho.ts";

/**
 * O fim do caminho: passar o bicho pela porteira e sair sem ele. Quem segue a comida para a dois blocos e meio dela, bem no
 * vão, e o Golem que saía em seguida o empurrava de volta para fora com o próprio corpo.
 */

const rumoDe = (c: Cerca) => ({ x: Math.sign(c.dentro.x - c.fora.x), z: Math.sign(c.dentro.z - c.fora.z) });
/** A célula a `n` passos da porteira para dentro, e `lado` para o lado. */
export function celaDeDentro(c: Cerca, n: number, lado = 0): Pos {
	const r = rumoDe(c);
	return mais(c.dentro, r.x * n + r.z * lado, 0, r.z * n + r.x * lado);
}
/** Dali a porteira ainda está ao alcance da mão, e quem para a dois blocos e meio dele já passou do vão. */
const ESPERA = 3;
const TENTATIVAS = 4;
/** Mais longe que isto, o bicho não segue a comida. */
const SEGUE_ATE = 9;

const achar = async (ctx: Contexto, uuid: string) => (await ctx.corpo.entidades(56, ["passive"])).find((x) => x.uuid === uuid);

/** Entra com o bicho, fecha a porteira atrás dele e sai sozinho. `ficou`: onde ele está, se não entrou. */
export async function porParaDentro(ctx: Contexto, cerca: Cerca, bicho: string, uuid: string, buscar: (b: Entidade) => Promise<boolean>): Promise<{ entrou: boolean; ficou: string }> {
	let ultimo: Entidade | undefined;
	const ver = async () => {
		const b = await achar(ctx, uuid);
		if (b) ultimo = b;
		return b;
	};
	const la = async () => { const b = await ver(); return b !== undefined && passou(cerca, b); };
	let entrou = false;
	for (let i = 0; i < TENTATIVAS && !entrou; i++) {
		const b = await ver();
		if (!b) break;
		if (!passou(cerca, b)) {
			// Quem perdeu a comida de vista passa cinco segundos sem ligar para ela, e anda: esperar por ele lá dentro não o traz.
			if (noPlano(b, meio(cerca.fora)) > (i === 0 ? SEGUE_ATE : 3) && !(await buscar(b))) break;
			if (!(await iscaNaMao(ctx, bicho))) break;
			await abrirPorteira(ctx, cerca);
			await pisar(ctx, cerca.dentro);
			await pisar(ctx, celaDeDentro(cerca, ESPERA));
			await esperarAte(ctx, 7_000, async () => await la() || (ultimo!.distancia > SEGUE_ATE));
		}
		if (await la() && !(await fecharPorteira(ctx, cerca))) {
			await pisar(ctx, celaDeDentro(cerca, ESPERA - 1));
			await fecharPorteira(ctx, cerca);
		}
		entrou = await la();
	}
	await sairSemLevar(ctx, cerca, bicho);
	// Saindo, a porteira abriu mais uma vez: só vale o que se vê depois dela fechada.
	entrou = await la();
	return { entrou, ficou: entrou ? "" : await ondeFicou(ctx, cerca, bicho, ultimo) };
}

/** Nada na mão que o bicho siga. */
async function guardarIsca(ctx: Contexto, bicho: string): Promise<void> {
	const pilhas = await ctx.corpo.inventario(), ruins = new Set(pilhas.filter((p) => p.resistencia !== undefined || ISCAS[bicho]?.includes(p.item)).map((p) => p.espaco));
	const mao = [4, 5, 6, 7, 8, 3, 2, 1, 0].find((s) => !ruins.has(s));
	if (mao !== undefined) await ctx.corpo.selecionar(mao);
}

/** Leva os bichos para um canto do fundo, guarda a comida, volta pela outra parede e sai. */
export async function sairSemLevar(ctx: Contexto, cerca: Cerca, bicho: string): Promise<void> {
	const naPorta = async () => (await doCercado(ctx, cerca, bicho)).some((x) => noPlano(x, meio(cerca.dentro)) < 2);
	const isca = await tenho(ctx);
	for (let i = 0; i < 2 && await naPorta(); i++) {
		if (!ISCAS[bicho]?.some((x) => isca.has(x)) || !(await iscaNaMao(ctx, bicho))) break;
		await pisar(ctx, celaDeDentro(cerca, 4, 2), 8);
		await esperarAte(ctx, 4_000, async () => !(await naPorta()));
	}
	await guardarIsca(ctx, bicho);
	await pisar(ctx, celaDeDentro(cerca, 4, -2), 6);
	await pisar(ctx, celaDeDentro(cerca, 0, -2), 6);
	await passarPorteira(ctx, cerca, "sair");
}

/** Diz onde foi parar o que não entrou: calado, "0 no cercado" fazia ele sair atrás de outro com este à porta. */
async function ondeFicou(ctx: Contexto, cerca: Cerca, bicho: string, ultimo: Entidade | undefined): Promise<string> {
	const agora = ultimo && await achar(ctx, ultimo.uuid), b = agora ?? ultimo;
	if (!b) return "o que eu trazia sumiu no caminho";
	const quem = `o que eu trazia (${b.uuid.slice(0, 8)})`, lugar = `${texto(b)}, a ${noPlano(b, meio(cerca.porteira)).toFixed(1)} blocos da porteira`;
	if (agora) return `${quem} está vivo${b.vida === undefined ? "" : `, com ${b.vida} de vida`}, em ${lugar}`;
	const [resto] = (await ctx.corpo.entidades(56, ["item"])).filter((x) => noPlano(x, b) < 8 && RESTOS[bicho]?.includes(x.item?.id ?? ""));
	return `${quem} ${resto ? `morreu: há ${resto.item!.id} no chão` : "não se vê mais: morreu ou foi levado"}. Estava em ${lugar}`;
}
const RESTOS: Readonly<Record<string, readonly string[]>> = { cow: ["beef", "leather"], sheep: ["mutton"], chicken: ["chicken", "feather"], pig: ["porkchop"] };
