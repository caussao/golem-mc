import type { Entidade, Pos } from "@golem/corpo";
import { abrirPorteira, type Cerca, cercado, cercaDe, cercas, lembrarCerca, passarPorteira, pisar } from "./cercas.ts";
import { type Contexto, distancia, esperarAte, Falha, mais, noModoJusto, noPlano, texto } from "./contexto.ts";
import { entregarCriacao, iscaGuardada, prepararTosquia, tosquiarRebanho } from "./criacao.ts";
import { espacoSemDesgaste, segurar, tenho } from "./inventario.ts";
import type { Campo } from "./lavoura.ts";
import { abater, apanhar } from "./minerar.ts";
import { irPara, pontosDePassagem } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { emCercado, procurar } from "./passeios.ts";

type Avanco = "pronto" | "andou" | "esperando";

/** O que cada bicho segue e come para ter filhote. */
export const ISCAS: Readonly<Record<string, readonly string[]>> = {
	cow: ["wheat"], sheep: ["wheat"], chicken: ["wheat_seeds", "beetroot_seeds", "melon_seeds", "pumpkin_seeds"], pig: ["carrot", "potato", "beetroot"],
};
const CASAL = 2;
/** Ovelha rende viva: só o que passa disto vira carne. */
const LOTACAO = 10;
/** Dos que só rendem abatidos, estes adultos ficam para dar cria, e os outros viram comida e couro. Esperando dez, a primeira carne levava quase três horas. */
const CRIAM = 4;
const CRESCE_MS = 21 * 60_000;
const VOLTAR_MS = 6 * 60_000;

const nomes: Readonly<Record<string, string>> = { wheat: "trigo", wheat_seeds: "sementes", carrot: "cenoura" };

async function iscaNaMao(ctx: Contexto, bicho: string): Promise<string | undefined> {
	const tem = await tenho(ctx);
	const isca = ISCAS[bicho]!.find((i) => (tem.get(i) ?? 0) > 0);
	if (isca) await segurar(ctx, isca);
	return isca;
}

const doCercado = async (ctx: Contexto, c: Cerca, bicho: string): Promise<Entidade[]> =>
	(await ctx.corpo.entidades(56, ["passive"])).filter((x) => x.tipo === bicho && cercado(c, x));

/** Traz bichos soltos até o cercado, dá comida para terem filhotes, tosquia, abate o que passar da lotação e leva tudo aos baús. */
export async function cuidarDoRebanho(ctx: Contexto, o: Campo, meios: MeiosDaObra): Promise<Avanco> {
	const bicho = o.pedido.bicho ?? "cow";
	const cerca = cercaDe(o);
	lembrarCerca(ctx, cerca);
	if (!ISCAS[bicho]) throw new Falha(`ainda não sei criar ${bicho}`);
	// Sem raio-X, só ao lado da cerca dá para contar quantos há: de longe pareceria vazio.
	const e = await ctx.corpo.estado();
	if (!cercado(cerca, e) && noPlano(e, cerca.fora) > (noModoJusto(ctx) ? 6 : 40)) await irPara(ctx, cerca.fora, { alcance: 3 });
	const tem = await tenho(ctx);
	const semIsca = !ISCAS[bicho].some((i) => (tem.get(i) ?? 0) >= CASAL);
	const guardada = semIsca ? iscaGuardada(ctx, e, ISCAS[bicho]) : undefined;
	const jaHa = (await doCercado(ctx, cerca, bicho)).length;
	if (guardada && guardada.quantidade + (tem.get(guardada.item) ?? 0) >= CASAL) {
		const r = await meios.avancar([{ tipo: "ter", item: guardada.item, quantidade: Math.min(LOTACAO, guardada.quantidade + (tem.get(guardada.item) ?? 0)) }]);
		return r === "pronto" ? "andou" : r;
	}
	// Com o rebanho formado, a lã não espera pelo trigo.
	if (semIsca && !(bicho === "sheep" && jaHa >= CASAL)) {
		if (bicho !== "chicken") throw new Falha(`preciso de ${nomes[ISCAS[bicho][0]!] ?? ISCAS[bicho][0]} para atrair e alimentar os bichos: uma plantação resolve`);
		const r = await meios.avancar([{ tipo: "ter", item: "wheat_seeds", quantidade: 6 }]);
		if (r !== "pronto") return r;
	}
	let dentro = await doCercado(ctx, cerca, bicho);
	const tesoura = bicho === "sheep" && dentro.length >= CASAL && await prepararTosquia(ctx);
	const conhecidos = o.bichos ??= {};
	/** Outro cuidou dele até aqui: quem já estava lá pode ter crescido há tempo, e trigo a mais não faz mal a filhote. */
	const primeiraVez = Object.keys(conhecidos).length === 0;
	if (dentro.length < CASAL) {
		const trouxe = await trazer(ctx, cerca, bicho);
		for (const b of trouxe) conhecidos[b.uuid] = 0;
		meios.salvar();
		return "andou";
	}
	for (const b of dentro) conhecidos[b.uuid] ??= Date.now();
	for (const u of Object.keys(conhecidos)) if (!dentro.some((b) => b.uuid === u)) delete conhecidos[u];
	const adultos = (bs: readonly Entidade[]) => bs.filter((b) => Date.now() - (conhecidos[b.uuid] ?? Infinity) > CRESCE_MS);

	if (!cercado(cerca, await ctx.corpo.estado())) await passarPorteira(ctx, cerca, "entrar");
	let filhos = 0;
	const ficam = bicho === "sheep" ? LOTACAO : CRIAM, crescidos = adultos(dentro);
	for (const b of (primeiraVez ? dentro : crescidos).slice(0, ficam)) {
		const isca = await iscaNaMao(ctx, bicho);
		if (!isca) break;
		if (await alimentar(ctx, b, isca)) filhos++;
	}
	const deramLa = tesoura ? await tosquiarRebanho(ctx, await doCercado(ctx, cerca, bicho)) : 0;
	// Só depois de alimentar: assim o rebanho nunca encolhe abaixo do que se repõe.
	dentro = await doCercado(ctx, cerca, bicho);
	// O filhote que acabou de nascer: contado desde já, na próxima visita ele é adulto.
	for (const b of dentro) conhecidos[b.uuid] ??= Date.now();
	const demais = bicho === "sheep" ? adultos(dentro).slice(0, Math.max(0, dentro.length - LOTACAO)) : crescidos.slice(CRIAM).filter((b) => dentro.some((x) => x.uuid === b.uuid));
	for (const b of demais) {
		await abater(ctx, b, true);
		await apanhar(ctx, undefined, 6);
		delete conhecidos[b.uuid];
	}
	const mao = espacoSemDesgaste(await ctx.corpo.inventario());
	if (mao !== undefined) await ctx.corpo.selecionar(mao);
	await passarPorteira(ctx, cerca, "sair");
	ctx.registrar(`cercado: ${dentro.length} ${bicho}, alimentei ${filhos}${deramLa > 0 ? `, tosquiei ${deramLa}` : ""}${demais.length > 0 ? `, abati ${demais.length}` : ""}`);
	o.proxima = Date.now() + VOLTAR_MS;
	meios.salvar();
	return entregarCriacao(ctx, meios);
}

async function alimentar(ctx: Contexto, b: Entidade, isca: string): Promise<boolean> {
	const antes = (await tenho(ctx)).get(isca) ?? 0;
	for (let i = 0; i < 6; i++) {
		const agora = (await ctx.corpo.entidades(24, ["passive"])).find((x) => x.uuid === b.uuid);
		if (!agora) return false;
		if (agora.distancia <= 2.8) {
			await ctx.corpo.usarNaEntidade(b.uuid);
			// Quem já comeu há pouco recusa: não adianta insistir.
			return esperarAte(ctx, 500, async () => ((await tenho(ctx)).get(isca) ?? 0) < antes);
		}
		await ctx.corpo.ir(agora, { alcance: 1.8, cavar: false, empilhar: false, correr: false, segundos: 6 });
		for (let k = 0; k < 10 && (await ctx.corpo.navegacao()).ativa; k++) await ctx.respirar(150);
		await ctx.corpo.parar();
	}
	return false;
}

const OUTRA_VEZ_MS = 20 * 60_000;
const recusadosDe = new WeakMap<object, Map<string, number>>();
/** Os bichos que não deu para trazer, e até quando não insistir. */
function naoVieram(ctx: Contexto): Map<string, number> {
	const r = recusadosDe.get(ctx.memoria) ?? new Map<string, number>();
	recusadosDe.set(ctx.memoria, r);
	return r;
}

/** Até aqui ele enxerga os bichos todos: o que está preso já foi visto e recusado. */
const JA_VISTO = 40;
/** Bicho anda: o que não veio há pouco ainda está por aqui. */
const MESMO_LUGAR = 24;
const lugaresRecusados = new WeakMap<object, { onde: Pos; ate: number }[]>();
const recusarLugar = (ctx: Contexto, onde: Pos): void =>
	void lugaresRecusados.set(ctx.memoria, [...(lugaresRecusados.get(ctx.memoria) ?? []).filter((r) => r.ate > Date.now()), { onde: { x: onde.x, y: onde.y, z: onde.z }, ate: Date.now() + OUTRA_VEZ_MS }]);
const lugarRecusado = (ctx: Contexto, p: Pos): boolean => (lugaresRecusados.get(ctx.memoria) ?? []).some((r) => r.ate > Date.now() && noPlano(r.onde, p) <= MESMO_LUGAR);

/** Acha um bicho solto, faz com que o siga e entra com ele no cercado. Devolve os que ficaram lá dentro. */
export async function trazer(ctx: Contexto, cerca: Cerca, bicho: string): Promise<Entidade[]> {
	const inicio = await ctx.corpo.estado();
	const { dimensao } = inicio;
	const meus = cercas(ctx, dimensao);
	const recusados = naoVieram(ctx);
	const solto = async (): Promise<Entidade | undefined> => {
		const soltos = (await ctx.corpo.entidades(56, ["passive"])).filter((x) => x.tipo === bicho && !meus.some((c) => cercado(c, x)) && (recusados.get(x.uuid) ?? 0) < Date.now());
		for (const s of soltos.slice(0, 6)) if (!(await emCercado(ctx, s))) return s;
		return undefined;
	};
	let alvo = await solto();
	if (!alvo) {
		// Sem isto, o que já está no cercado seria "achado" sem parar.
		const l = await procurar(ctx, [bicho], "mob", 6, (x) => noPlano(x, inicio) > JA_VISTO && !meus.some((c) => cercado(c, x)) && !lugarRecusado(ctx, x));
		await irPara(ctx, l, { alcance: 12 });
		// Quem chama recomeça pelo cercado: devolver daqui o faria voltar para casa sem o bicho, e de novo, e de novo.
		alvo = await solto();
		if (!alvo) {
			ctx.memoria.esgotar(l.id);
			recusarLugar(ctx, l);
			return [];
		}
	}
	ctx.registrar(`atraindo ${bicho} de ${texto(alvo)}`);
	await irPara(ctx, alvo, { alcance: 3, prazo: 60 });
	if (!(await iscaNaMao(ctx, bicho))) throw new Falha("acabou a comida para atrair os bichos");
	if (!(await conduzir(ctx, alvo, mais(cerca.fora, 0.5, 0, 0.5), bicho))) {
		// Num buraco ou ao pé de um barranco, o mais perto seria escolhido de novo para sempre.
		recusados.set(alvo.uuid, Date.now() + OUTRA_VEZ_MS);
		recusarLugar(ctx, alvo);
		ctx.registrar(`${bicho} em ${texto(alvo)} não vem daqui: tento outro`);
		return doCercado(ctx, cerca, bicho);
	}
	// Entra até o fundo, para sobrar lugar atrás dele, e espera quem vem junto.
	const rumo = { x: Math.sign(cerca.dentro.x - cerca.fora.x), z: Math.sign(cerca.dentro.z - cerca.fora.z) };
	const antes = (await doCercado(ctx, cerca, bicho)).length;
	for (let i = 0; i < 3; i++) {
		await iscaNaMao(ctx, bicho);
		await abrirPorteira(ctx, cerca);
		await pisar(ctx, cerca.dentro);
		await pisar(ctx, mais(cerca.dentro, rumo.x * 4, 0, rumo.z * 4));
		if (await esperarAte(ctx, 7_000, async () => (await doCercado(ctx, cerca, bicho)).length > antes)) break;
		// Ficou preso na cerca: volta para buscar.
		await pisar(ctx, cerca.fora);
		await ctx.respirar(1_500);
	}
	// Guarda a comida ainda no fundo: com ela na mão, eles o seguiriam de volta para fora.
	const mao = espacoSemDesgaste(await ctx.corpo.inventario());
	if (mao !== undefined) await ctx.corpo.selecionar(mao);
	await passarPorteira(ctx, cerca, "sair");
	const ficaram = await doCercado(ctx, cerca, bicho);
	ctx.registrar(`${ficaram.length} ${bicho} no cercado`);
	return ficaram;
}

/** Anda até `destino` devagar o bastante para o bicho acompanhar. */
async function conduzir(ctx: Contexto, alvo: Entidade, destino: Pos, bicho: string): Promise<boolean> {
	const onde = async () => (await ctx.corpo.entidades(40, ["passive"])).find((x) => x.uuid === alvo.uuid);
	let falhas = 0;
	for (const fim = Date.now() + 240_000; Date.now() < fim;) {
		const e = await ctx.corpo.estado();
		if (distancia(e, destino) < 1.6) return true;
		const b = await onde();
		if (!b || falhas > 6) return false;
		if (!(await iscaNaMao(ctx, bicho))) return false;
		if (b.distancia > 5) {
			await ctx.corpo.parar();
			// Ele vem sozinho quando vê a comida; se não vier, é preciso voltar.
			if (!(await esperarAte(ctx, 4_000, async () => ((await onde())?.distancia ?? 99) < 3.6))) {
				falhas++;
				await irPara(ctx, b, { alcance: 2, prazo: 30 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
				await iscaNaMao(ctx, bicho);
			}
			continue;
		}
		let partiu = false;
		for (const c of pontosDePassagem(e, destino, 0.8, falhas)) {
			if (distancia(e, c.p) <= c.alcance + 0.8) continue;
			if (await ctx.corpo.ir(c.p, { alcance: c.alcance, cavar: false, empilhar: false, correr: false, segundos: 30 })) {
				partiu = true;
				break;
			}
		}
		if (!partiu) {
			falhas++;
			await ctx.respirar(500);
			continue;
		}
		let de = e;
		for (let desde = Date.now(); (await ctx.corpo.navegacao()).ativa;) {
			if (await ctx.respirar(150)) break;
			const agora = await ctx.corpo.estado();
			if (distancia(agora, de) > 0.5) [de, desde] = [agora, Date.now()];
			else if (Date.now() - desde > 4_000) {
				falhas++;
				break;
			}
			if (((await onde())?.distancia ?? 99) > 5) break;
		}
		await ctx.corpo.parar();
	}
	return false;
}
