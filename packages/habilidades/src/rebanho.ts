import type { Entidade, Pos } from "@golem/corpo";
import { alvosBons, chegouLa, conferirUltimo, desistir, indoAte, lugarVazio, naoVeio, procurarBicho, voltou } from "./alvos.ts";
import { type Cerca, cercado, cercaDe, cercas, lembrarCerca, noVao, passarPorteira } from "./cercas.ts";
import { type Contexto, distancia, esperarAte, Falha, mais, noModoJusto, noPlano, texto } from "./contexto.ts";
import { entregarCriacao, iscaGuardada, prepararTosquia, tosquiarRebanho } from "./criacao.ts";
import { espacoSemDesgaste, segurar, tenho } from "./inventario.ts";
import { ovosPrimeiro, ovosQueHa, chocar } from "./ovos.ts";
import { marcarSemCasal, reservarBicho, deColega, soltarBicho } from "./poupar.ts";
import { Freio } from "./queda.ts";
import { porParaDentro, sairSemLevar } from "./recolher.ts";
import type { Campo } from "./lavoura.ts";
import { abater, apanhar } from "./minerar.ts";
import { irPara, pontosDePassagem } from "./mover.ts";
import type { MeiosDaObra } from "./obra.ts";
import { emCercado } from "./passeios.ts";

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

export async function iscaNaMao(ctx: Contexto, bicho: string): Promise<string | undefined> {
	const tem = await tenho(ctx);
	const isca = ISCAS[bicho]!.find((i) => (tem.get(i) ?? 0) > 0);
	if (isca) await segurar(ctx, isca);
	return isca;
}

export const doCercado = async (ctx: Contexto, c: Cerca, bicho: string): Promise<Entidade[]> =>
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
	marcarSemCasal(ctx, bicho, cerca.dimensao, cerca.fora, dentro.length < CASAL);
	if (dentro.length < CASAL) {
		if (bicho === "chicken") {
			const ovos = await ovosQueHa(ctx, meios);
			if (ovos === "esperando" || ovos === "andou") return ovos;
			if (ovos > 0 && await ovosPrimeiro(ctx, cerca)) {
				await chocar(ctx, cerca, CRIAM);
				meios.salvar();
				return "andou";
			}
		}
		const trouxe = await trazer(ctx, cerca, bicho);
		for (const b of trouxe) conhecidos[b.uuid] = 0;
		meios.salvar();
		// Onze vezes seguidas, numa tarde, ele conduziu de longe e não entrou nenhum: a espécie espera, e ele serve para outra coisa.
		if (voltou(ctx, trouxe.length > dentro.length) >= EM_VAO) desistir(ctx, bicho, `${EM_VAO} viagens e nenhum entrou`);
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
	await sairSemLevar(ctx, cerca, bicho);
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

/** Viagens seguidas sem um bicho a mais no cercado. */
const EM_VAO = 3;
/** Passado isto sem trazer nenhum, desiste da espécie por ora. */
const PROCURANDO_MS = 6 * 60_000;

/**
 * Acha um bicho solto, faz com que o siga e entra com ele no cercado. Devolve os que ficaram lá dentro.
 * Onde não havia nenhum, ou de onde ele não veio, segue dali para o próximo lugar: voltar de mãos vazias a cada um
 * custava uns 80 s de ida e volta, e nas vilas foram 35 minutos num dia só atrás de vacas.
 */
export async function trazer(ctx: Contexto, cerca: Cerca, bicho: string): Promise<Entidade[]> {
	const { dimensao } = await ctx.corpo.estado();
	const meus = cercas(ctx, dimensao);
	await conferirUltimo(ctx, dimensao);
	const portao = mais(cerca.fora, 0.5, 0, 0.5);
	const solto = async (): Promise<Entidade | undefined> => {
		const bom = await alvosBons(ctx, cerca);
		const soltos = (await ctx.corpo.entidades(56, ["passive"])).filter((x) => x.tipo === bicho && !meus.some((c) => cercado(c, x)) && bom(x) && !deColega(ctx, x.uuid));
		// No vão da porteira, com ela fechada, a galinha parece presa na cerca de alguém.
		for (const s of soltos.slice(0, 6)) if (noVao(cerca, s) || !(await emCercado(ctx, s))) return s;
		return undefined;
	};
	for (const fim = Date.now() + PROCURANDO_MS; Date.now() < fim;) {
		let alvo = await solto();
		if (!alvo) {
			// Sem isto, o que já está no cercado seria "achado" sem parar.
			const l = await procurarBicho(ctx, cerca, bicho, (x) => !meus.some((c) => cercado(c, x)));
			ctx.registrar(`${bicho} a ${Math.round(noPlano(l, await ctx.corpo.estado()))} blocos daqui e ${Math.round(noPlano(l, cerca.fora))} do cercado: vou buscar`);
			indoAte(ctx, bicho, l);
			await irPara(ctx, l, { alcance: 12 });
			alvo = await solto();
			if (!alvo) {
				ctx.memoria.esgotar(l.id);
				lugarVazio(ctx, bicho, dimensao, l);
				chegouLa(ctx);
				ctx.registrar(`não há mais ${bicho} em ${texto(l)}`);
				continue;
			}
		}
		if (!reservarBicho(ctx, alvo.uuid)) continue;
		ctx.registrar(`atraindo ${bicho} de ${texto(alvo)}`);
		indoAte(ctx, bicho, alvo);
		try {
			await irPara(ctx, alvo, { alcance: 3, prazo: 60 });
			if (!(await iscaNaMao(ctx, bicho))) throw new Falha("acabou a comida para atrair os bichos");
			if (!noVao(cerca, alvo) && !(await conduzir(ctx, alvo, portao, bicho))) {
				// Num buraco ou ao pé de um barranco, o mais perto seria escolhido de novo para sempre.
				naoVeio(ctx, dimensao, alvo);
				chegouLa(ctx);
				ctx.registrar(`${bicho} em ${texto(alvo)} não vem daqui: tento outro`);
				continue;
			}
			const { entrou, ficou } = await porParaDentro(ctx, cerca, bicho, alvo.uuid, (b) => conduzir(ctx, b, portao, bicho));
			chegouLa(ctx);
			const ficaram = await doCercado(ctx, cerca, bicho);
			ctx.registrar(`${ficaram.length} ${bicho} no cercado${entrou ? "" : `: ${ficou}`}`);
			return ficaram;
		} finally {
			soltarBicho(ctx, alvo.uuid);
		}
	}
	return desistir(ctx, bicho, "procurei seis minutos e nenhum veio");
}

/** Conduzindo ele não tem pressa: nada que tire vida. */
const QUEDA_LEVE = 3.1;
/** Tanto tempo sem o bicho chegar uns blocos mais perto do cercado, e ele não chega mais. */
const SEM_GANHO_MS = 60_000;
/** Anda até `destino` devagar o bastante para o bicho acompanhar. */
async function conduzir(ctx: Contexto, alvo: Entidade, destino: Pos, bicho: string): Promise<boolean> {
	const onde = async () => (await ctx.corpo.entidades(40, ["passive"])).find((x) => x.uuid === alvo.uuid);
	let falhas = 0;
	const freio = new Freio(QUEDA_LEVE);
	let maisPerto = Infinity, ganhou = Date.now();
	for (const fim = Date.now() + 120_000 + distancia(alvo, destino) * 1_500; Date.now() < fim;) {
		const e = await ctx.corpo.estado();
		const b = await onde();
		if (!b || falhas > 6) return false;
		if (distancia(b, destino) < maisPerto - 4) [maisPerto, ganhou] = [distancia(b, destino), Date.now()];
		else if (Date.now() - ganhou > SEM_GANHO_MS && maisPerto > 8) return false;
		// Só chegou quando os dois chegaram: sozinho à porteira, ele a abriria para ninguém.
		if (distancia(e, destino) < 1.6 && b.distancia <= 5) return true;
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
		await freio.preparar(ctx);
		let partiu = false;
		for (const c of pontosDePassagem(e, destino, 0.8, falhas)) {
			if (distancia(e, c.p) <= c.alcance + 0.8) continue;
			if (await ctx.corpo.ir(c.p, { alcance: c.alcance, cavar: false, empilhar: false, correr: false, segundos: 30 })) {
				partiu = true;
				break;
			}
		}
		if (!partiu) {
			await freio.soltar(ctx);
			falhas++;
			await ctx.respirar(500);
			continue;
		}
		let de = e;
		for (let desde = Date.now(); ;) {
			if (await ctx.respirar(70)) break;
			const [n, agora] = await Promise.all([ctx.corpo.navegacao(), ctx.corpo.estado()]);
			if (!n.ativa) break;
			// Pela encosta ele emendava os degraus: cinco quedas de 5 a 8 blocos numa viagem só.
			if (await freio.ver(ctx, agora, n.movimento)) break;
			if (distancia(agora, de) > 0.5) [de, desde] = [agora, Date.now()];
			else if (Date.now() - desde > 4_000) {
				falhas++;
				break;
			}
			if (((await onde())?.distancia ?? 99) > 5) break;
		}
		await freio.soltar(ctx);
		await ctx.corpo.parar();
	}
	return false;
}
