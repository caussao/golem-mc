import type { Bloco, Entidade, Pos } from "@golem/corpo";
import type { Lugar, Tipo } from "@golem/memoria";
import { COMIDAS, Planejador, SemPlano } from "@golem/planejador";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, Interrompida, SemSaida, mais, noPlano, pes, serve, texto } from "./contexto.ts";
import { executarPasso } from "./executar.ts";
import { explorar } from "./explorar.ts";
import { irAoSeco, colocar, marcarMeu, planosPerto, recolher, reservadoNaBase, RUMOS } from "./fabricar.ts";
import { guardarNoBau, meusBaus, porBau } from "./guardar.ts";
import { abrirEspaco, arrumarBarra, eCrua, tenho } from "./inventario.ts";
import { abater, apanhar, quebrar, temBloco } from "./minerar.ts";
import { centralizar, DE_ALGUEM, irPara } from "./mover.ts";
import { estacoes, intocavel } from "./protegidas.ts";
import { observar } from "./observar.ts";
import { acertarRelogio, dormirNaCama, eNoite } from "./sobreviver.ts";
import { camaNaMao, entrarNaToca } from "./toca.ts";

const NOMES_DE_DIMENSAO: Readonly<Record<string, string>> = { overworld: "mundo normal", the_nether: "Nether", the_end: "End" };
const nomeDaDimensao = (d: string) => NOMES_DE_DIMENSAO[d] ?? d;
const soFalha = (x: unknown): Falha => {
	if (x instanceof Falha) return x;
	throw x;
};

/** Viagem longa, em etapas de meio minuto. A cada uma ele olha em volta e confere se está chegando. */
export async function irAoLugar(ctx: Contexto, destino: Pos & { dimensao: string }): Promise<void> {
	let melhor = Infinity;
	for (let semAvanco = 0, lado = 1; ; ) {
		const e = await ctx.corpo.estado();
		if (e.dimensao !== destino.dimensao) {
			throw new Falha(`esse lugar fica no ${nomeDaDimensao(destino.dimensao)} e eu estou no ${nomeDaDimensao(e.dimensao)}; ainda não sei trocar de dimensão`);
		}
		const falha = await irPara(ctx, destino, { alcance: 2.5, prazo: 30 }).then(() => undefined, soFalha);
		await observar(ctx);
		if (!falha) return;
		const agora = await ctx.corpo.estado();
		const falta = distancia(agora, destino);
		if (falta < melhor - 8) {
			melhor = falta;
			semAvanco = 0;
			continue;
		}
		if (++semAvanco >= 5) throw new SemSaida(`não consegui chegar a ${texto(destino)}: parei a ${Math.round(falta)} blocos. ${falha.message}`);
		// Lago, penhasco ou muro no caminho: tenta passar por um lado e depois pelo outro.
		const a = Math.atan2(destino.z - agora.z, destino.x - agora.x) + (lado * Math.PI) / 2;
		lado = -lado;
		if (falta > 12) await irPara(ctx, { x: agora.x + Math.cos(a) * 32, y: agora.y, z: agora.z + Math.sin(a) * 32 }, { alcance: 8, prazo: 20 }).catch(soFalha);
	}
}

/** Explora até conhecer um lugar destes e o devolve. Não vai até ele. `quer`: recusa os que já se sabe que não servem. */
export async function procurar(ctx: Contexto, chaves: readonly string[], tipo: Tipo, vezes = 12, quer: (l: Lugar) => boolean = () => true): Promise<Lugar> {
	const conhecido = async () => ctx.memoria.buscar({
		tipo, chaves, perto: await ctx.corpo.estado(), limite: 1,
		// Bicho anda: o que foi visto há muito tempo não vale como achado.
		aceitar: (l) => serve(ctx, l) && quer(l) && (tipo !== "mob" || Date.now() - l.vistoUltimo < 10 * 60_000),
	})[0];
	await observar(ctx);
	let andou = 0;
	let presas = 0;
	for (let i = 0; ; i++) {
		const l = await conhecido();
		if (l) {
			ctx.registrar(`achei ${l.chave} em ${texto(l)}`);
			return l;
		}
		if (i >= vezes) break;
		const antes = await ctx.corpo.estado();
		const falha = await explorar(ctx).then(() => undefined, soFalha);
		andou += noPlano(antes, await ctx.corpo.estado());
		if (!falha) presas = 0;
		else if (++presas >= 3) throw falha;
	}
	throw new Falha(`andei uns ${Math.round(andou)} blocos e não achei ${chaves.join(" nem ")}`);
}

const NUNCA = /^(player|villager|wandering_trader|iron_golem|snow_golem|copper_golem|allay)$/;
/** O jogo não informa se têm dono, então ficam todos de fora. */
const PODE_TER_DONO = /^(wolf|cat|ocelot|parrot|horse|donkey|mule|skeleton_horse|zombie_horse|llama|trader_llama|camel|camel_husk|fox|happy_ghast|nautilus|zombie_nautilus)$/;
export function podeCacar(bicho: string): void {
	if (NUNCA.test(bicho)) throw new Falha(`não ataco ${bicho}`);
	if (PODE_TER_DONO.test(bicho)) throw new Falha(`não caço ${bicho}: pode ter dono, e não tenho como saber`);
}

const nomeDaEspecie = (tipo: string) => tipo.split("_").map((p) => p[0]!.toUpperCase() + p.slice(1)).join(" ");
/**
 * Se o bicho ganhou nome de alguém. O jogo mostra o nome da espécie, no idioma dele, para quem não tem.
 * Dois iguais na mesma espécie dizem qual é esse nome; na dúvida, conta como nome dado.
 */
export function temNome(vistos: readonly { uuid: string; tipo: string; nome: string }[], uuid: string): boolean {
	const v = vistos.find((x) => x.uuid === uuid);
	if (!v) return true;
	return v.nome !== nomeDaEspecie(v.tipo) && !vistos.some((x) => x.uuid !== uuid && x.tipo === v.tipo && x.nome === v.nome);
}

const FEITO_A_MAO = /_wall$|fence|cobble|polished|concrete|iron_bars|hay_block|_log$/;
const MAIOR_CERCADO = 600;
/**
 * O bicho está fechado por cerca, muro ou parede que não é do Golem? Percorre o chão que ele alcança:
 * se der para sair, está solto. Buraco natural não conta.
 */
export async function emCercado(ctx: Pick<Contexto, "corpo" | "memoria">, onde: Pos): Promise<boolean> {
	const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
	const coluna = (p: Pos) => `${p.x},${p.z}`;
	const inicio = pes(onde);
	const vistos = new Set([coluna(inicio)]);
	const muro: Bloco[] = [];
	const alheio = (b: Bloco) => (DE_ALGUEM.test(b.id) || FEITO_A_MAO.test(b.id)) && b.altura > 0;
	for (let borda = [inicio]; borda.length > 0; ) {
		if (vistos.size > MAIOR_CERCADO) return false;
		const lados = new Map(borda.flatMap((p) => [mais(p, 1, 0, 0), mais(p, -1, 0, 0), mais(p, 0, 0, 1), mais(p, 0, 0, -1)]).map((p) => [coluna(p), p]));
		for (const c of vistos) lados.delete(c);
		borda = [];
		const lista = [...lados.values()];
		for (let i = 0; i < lista.length; i += 100) {
			const parte = lista.slice(i, i + 100);
			const blocos = await ctx.corpo.blocos(parte.flatMap((p) => [p, mais(p, 0, 1, 0), mais(p, 0, -1, 0)]));
			parte.forEach((p, k) => {
				const [pe, cabeca, chao] = blocos.slice(k * 3, k * 3 + 3) as [Bloco, Bloco, Bloco];
				vistos.add(coluna(p));
				// Cerca e muro têm 1,5 de altura: ninguém pula. Portão aberto tem 0.
				if (pe.altura > 1 || (pe.altura > 0.6 && cabeca.altura > 0)) muro.push(...[pe, cabeca].filter(alheio));
				else borda.push(pe.altura > 0.6 ? mais(p, 0, 1, 0) : chao.altura === 0 ? mais(p, 0, -1, 0) : p);
			});
		}
	}
	return muro.length > 0 && !muro.every((b) => meus.has(chave(b)));
}

/** Chega a uma distância de onde se enxerga o bicho e lê os nomes de quem está à vista. `undefined`: não conseguiu vê-lo. */
async function lerNomes(ctx: Contexto, presa: Entidade): Promise<{ uuid: string; tipo: string; nome: string }[] | undefined> {
	const { corpo } = ctx;
	for (const fim = Date.now() + 25_000; Date.now() < fim; ) {
		const agora = (await corpo.entidades(56)).find((x) => x.uuid === presa.uuid);
		if (!agora) return undefined;
		if (agora.distancia <= 9) {
			await corpo.parar();
			await corpo.olhar({ x: agora.x, y: agora.y + 0.6, z: agora.z });
			const vistos = await corpo.nomesAVista(16);
			if (vistos.some((v) => v.uuid === presa.uuid)) return vistos;
		}
		const alcance = agora.distancia <= 9 ? 2 : 6;
		if (!(await corpo.ir(agora, { alcance, cavar: false, segundos: 8 }))) {
			// Em morro ou depois de um barranco, só abrindo caminho.
			try {
				await irPara(ctx, agora, { alcance, prazo: 20 });
			} catch (x) {
				soFalha(x);
				return undefined;
			}
			continue;
		}
		for (let i = 0; i < 8 && (await corpo.navegacao()).ativa; i++) if (await ctx.respirar(120)) break;
	}
	return undefined;
}

/** Na dúvida, conta como de alguém. */
export async function estaComNome(ctx: Contexto, bicho: Entidade): Promise<boolean> {
	const vistos = await lerNomes(ctx, bicho);
	return !vistos || temNome(vistos, bicho.uuid);
}

/** Mata a quantidade pedida do bicho e apanha o que cair. Poupa os que têm nome ou estão em cercado de alguém. */
export async function cacarBichos(ctx: Contexto, bicho: string, quantidade: number): Promise<number> {
	podeCacar(bicho);
	const pular = new Set<string>();
	let poupados = 0;
	let mortos = 0;
	let buscas = 0;
	await arrumarBarra(ctx);
	while (mortos < quantidade) {
		const e = await ctx.corpo.estado();
		const perto = await ctx.corpo.entidades(56);
		const presa = perto.find((x) => x.tipo === bicho && !pular.has(x.uuid) && Math.abs(x.y - e.y) < 20);
		if (presa) {
			pular.add(presa.uuid);
			if (await emCercado(ctx, presa) || intocavel(ctx, e.dimensao, presa)) {
				poupados++;
				ctx.registrar(`poupei ${bicho} em ${texto(presa)}: está em um cercado ou em área protegida`);
				continue;
			}
			const vistos = await lerNomes(ctx, presa);
			if (!vistos) {
				ctx.registrar(`não cheguei perto de ${bicho} em ${texto(presa)}`);
				continue;
			}
			if (temNome(vistos, presa.uuid)) {
				poupados++;
				ctx.registrar(`poupei ${bicho} em ${texto(presa)}: ${vistos.find((v) => v.uuid === presa.uuid)?.nome ?? "não deu para ver se tem nome"}`);
				continue;
			}
			// Só usa a espada se ela não puder acertar de raspão alguém que não é caça.
			const aoLado = (await ctx.corpo.entidades(56, ["passive", "player"])).filter((x) => x.uuid !== presa.uuid && distancia(x, presa) < 10);
			try {
				if (await abater(ctx, presa, aoLado.some((x) => x.tipo !== bicho || temNome(vistos, x.uuid)))) mortos++;
				// O que ele solta leva um instante para aparecer e cair.
				await ctx.respirar(400);
				await apanhar(ctx, undefined, 6);
			} catch (x) {
				// Quem pediu precisa saber dos que já morreram, ou mandaria matar de novo.
				if (mortos === 0 || !(x instanceof Interrompida)) throw x;
				return mortos;
			}
			continue;
		}
		const [l] = ctx.memoria.buscar({ tipo: "mob", chaves: [bicho], perto: e, limite: 1, aceitar: (x) => noPlano(x, e) > 40 && !pular.has(`lugar${x.id}`) });
		if (l && l.confianca > 0.1) {
			pular.add(`lugar${l.id}`);
			ctx.registrar(`lembro de ${bicho} em ${texto(l)}`);
			await irPara(ctx, l, { alcance: 16, prazo: 60 + l.distancia }).catch(soFalha);
			continue;
		}
		if (++buscas > 10) break;
		await explorar(ctx).catch(soFalha);
	}
	if (mortos === 0) throw new Falha(`não achei ${bicho} para caçar${poupados > 0 ? `; poupei ${poupados} que podem ser de alguém` : ""}`);
	return mortos;
}

/** O que fica com ele: ferramentas, armadura, um pouco de comida, luz e blocos para se virar no caminho. */
const COMIGO: Readonly<Record<string, number>> = { cobblestone: 32, torch: 16 };
const EQUIPAMENTO = /_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)$|^(shield|bow|crossbow|shears|bucket|water_bucket|flint_and_steel)$/;
export const ficaComigo = (item: string) => (EQUIPAMENTO.test(item) ? Infinity : item in COMIDAS && !eCrua(item) ? 16 : COMIGO[item] ?? 0);
export const sobras = (itens: ReadonlyMap<string, number>, fica: (item: string) => number = ficaComigo) => [...itens].filter(([i, n]) => n > fica(i)).map(([i]) => i);

/** Guarda no baú dele mais perto o que não precisa carregar. Cheio, passa ao próximo; sem nenhum, põe um novo. */
export async function guardarTudo(ctx: Contexto, fica: (item: string) => number = ficaComigo): Promise<void> {
	const cheios = new Set<string>();
	const guardar = async (onde: Pos) => {
		const itens = await tenho(ctx);
		await guardarNoBau(ctx, onde, new Map([...itens.keys()].map((i) => [i, fica(i)])), () => false);
		cheios.add(chave(onde));
		return sobras(await tenho(ctx), fica).length === 0;
	};
	if (sobras(await tenho(ctx), fica).length === 0) throw new Falha("não tenho nada para guardar: só o que uso no dia a dia");
	for (let i = 0; i < 4; i++) {
		const e = await ctx.corpo.estado();
		const [bau] = meusBaus(ctx, e.dimensao).filter((b) => !cheios.has(chave(b)) && noPlano(b, e) < 200).sort((a, b) => distancia(a, e) - distancia(b, e));
		if (!bau) break;
		try {
			if (await guardar(bau)) return;
		} catch (x) {
			ctx.registrar(soFalha(x).message);
			cheios.add(chave(bau));
		}
	}
	await conseguirBau(ctx);
	const onde = await lugarParaBau(ctx).catch(async (x) => {
		if (!(x instanceof Falha) || !(await irAoSeco(ctx))) throw x;
		return lugarParaBau(ctx);
	});
	await porBau(ctx, onde);
	ctx.registrar(`pus um baú em ${texto(onde)}`);
	if (!(await guardar(onde))) throw new Falha("o baú encheu e ainda sobrou coisa para guardar");
}

async function conseguirBau(ctx: Contexto): Promise<void> {
	const planejador = new Planejador(ctx.jogo);
	for (let i = 0; i < 20; i++) {
		const inventario = await tenho(ctx);
		if (inventario.get("chest")) return;
		// Fabricar precisa de lugar na mochila.
		await abrirEspaco(ctx, 2);
		try {
			const e = await ctx.corpo.estado();
			const mesa = estacoes(ctx, e.dimensao).some((l) => l.chave === "crafting_table" && distancia(l, e) < 20);
			const [passo] = planejador.planejar({ tipo: "ter", item: "chest", quantidade: 1 }, { inventario, estacoes: { mesa } });
			if (passo) await executarPasso(ctx, passo);
		} catch (x) {
			if (x instanceof SemPlano) throw new Falha(`não sei como conseguir um baú: ${x.message}`);
			throw x;
		}
	}
	throw new Falha("não consegui fazer um baú");
}

/** Chão firme, dois blocos livres para a tampa abrir e nenhum baú ao lado, que se juntaria a este. */
async function lugarParaBau(ctx: Contexto): Promise<Pos> {
	const e = await ctx.corpo.estado();
	const base = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
	const naBase = base && base.dimensao === e.dimensao && base.y === pes(e).y && noPlano(centro(base), e) < 2;
	// Do meio da sala os lados livres são sempre os mesmos, e o corpo não fica no lugar do baú.
	if (naBase) await centralizar(ctx, base);
	const p = pes(await ctx.corpo.estado());
	const lados = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]] as const;
	for (const cavar of [false, true]) {
		for (const [x, z] of cavar ? lados.slice(0, 4) : lados) {
			const onde = mais(p, x, 0, z);
			const [aqui, acima, chao, ...emVolta] = await ctx.corpo.blocos([onde, mais(onde, 0, 1, 0), mais(onde, 0, -1, 0),
				mais(onde, 1, 0, 0), mais(onde, -1, 0, 0), mais(onde, 0, 0, 1), mais(onde, 0, 0, -1)]);
			if (!temBloco(chao) || /torch|lantern/.test(aqui!.id) || reservadoNaBase(ctx, e.dimensao, onde) || emVolta.some((b) => b.id.endsWith("chest"))) continue;
			const fechados = [acima!, aqui!].filter((b) => b.altura > 0 || /water|lava/.test(b.id));
			if (fechados.length === 0) return onde;
			if (!cavar || fechados.some((b) => b.altura === 0 || b.dureza < 0 || b.dureza > 5 || DE_ALGUEM.test(b.id))) continue;
			let livre = true;
			for (const b of fechados) livre &&= await quebrar(ctx, b);
			if (livre) return onde;
		}
	}
	throw new Falha(`sem lugar para pôr um baú perto de ${texto(p)}`);
}

/** Põe a cama da mochila ao lado dele. A cabeceira fica para o lado oposto. */
async function porCamaAqui(ctx: Contexto, cama: string): Promise<Pos> {
	const { corpo } = ctx;
	const daqui = async (cavar: boolean): Promise<Pos | undefined> => {
		const p = pes(await corpo.estado());
		for (const [rumo, x, z] of RUMOS) {
			const pe = mais(p, x, 0, z);
			const cabeceira = mais(p, x * 2, 0, z * 2);
			const b = await corpo.blocos([pe, cabeceira, mais(pe, 0, 1, 0), mais(cabeceira, 0, 1, 0), mais(pe, 0, -1, 0), mais(cabeceira, 0, -1, 0)]);
			if (!b.slice(4).every(temBloco) || b.slice(0, 4).some((c) => /water|lava/.test(c.id))) continue;
			const fechados = b.slice(0, 4).filter((c) => c.altura > 0);
			if (fechados.length > 0 && (!cavar || fechados.some((c) => c.dureza < 0 || c.dureza > 5 || DE_ALGUEM.test(c.id)))) continue;
			let livre = true;
			for (const c of fechados) livre &&= await quebrar(ctx, c);
			if (livre && await colocar(ctx, pe, cama, `${cama}[facing=${rumo}]`)) {
				marcarMeu(ctx, pe, true);
				return pe;
			}
		}
		return undefined;
	};
	const aqui = await daqui(false);
	if (aqui) return aqui;
	// Em barranco: procura três blocos planos em fila por perto; sem eles, abre espaço no morro.
	const e = await corpo.estado();
	for (const p of (await planosPerto(ctx, pes(e), 2)).slice(0, 3)) {
		await irPara(ctx, centro(p), { alcance: 0.8, prazo: 20 }).catch(soFalha);
		const la = await daqui(false);
		if (la) return la;
	}
	const cavada = await daqui(true);
	if (cavada) return cavada;
	throw new Falha("não achei lugar plano aqui para pôr a cama");
}

/** Clicar na cama já marca onde ele renasce, mesmo de dia, quando o jogo não deixa dormir. */
async function renascerAqui(ctx: Contexto, cama: Pos): Promise<void> {
	if (distancia(await ctx.corpo.estado(), centro(cama)) > 3) await irPara(ctx, centro(cama), { alcance: 2, prazo: 60 + distancia(cama, await ctx.corpo.estado()) });
	await ctx.corpo.olhar(centro(cama));
	await ctx.corpo.usarEm(cama);
	await ctx.respirar(300);
	ctx.memoria.guardar("cama", cama);
	ctx.registrar(`marquei a cama em ${texto(cama)}: é aqui que eu renasço`);
}

/**
 * Dorme na cama dele, em uma da mochila ou em outra que conheça por perto, nessa ordem.
 * `ficar`: a cama da mochila fica posta, e de dia ele ao menos marca nela onde renasce.
 */
export async function dormirAgora(ctx: Contexto, { ficar = false } = {}): Promise<void> {
	const { memoria } = ctx;
	const e = await ctx.corpo.estado();
	if (e.dimensao !== "overworld") throw new Falha(`cama explode no ${nomeDaDimensao(e.dimensao)}: só durmo no mundo normal`);
	await acertarRelogio(ctx, true);
	const camas = estacoes(ctx, e.dimensao).filter((l) => l.chave === "bed").sort((a, b) => distancia(a, e) - distancia(b, e));
	// A conta da hora erra se outra pessoa dormiu ou se mexeram no relógio: com cama ao lado, vale tentar.
	const naMao = camaNaMao(await tenho(ctx));
	const minha = memoria.guardado<Pos | null>("cama");
	const temCama = naMao !== undefined || (minha && distancia(minha, e) < 300);
	if (eNoite(ctx) === false && !(camas[0] && distancia(camas[0], e) < 24) && !(ficar && temCama)) throw new Falha("ainda é de dia: só dá para dormir à noite");
	const conhecida = minha && distancia(minha, e) < 300 ? minha : naMao ? undefined : camas.find((c) => distancia(c, e) < 100);
	let posta: Pos | undefined;
	if (conhecida) {
		const base = memoria.guardado<(Pos & { dimensao: string }) | null>("base");
		if (conhecida === minha && base && distancia(base, minha) < 5) await entrarNaToca(ctx, base);
		else await irPara(ctx, centro(conhecida), { alcance: 2, prazo: 60 + distancia(conhecida, e) });
	} else if (naMao) posta = await porCamaAqui(ctx, naMao);
	else throw new Falha("não tenho cama nem sei de uma por perto");

	const cama = posta ?? conhecida!;
	if (ficar && (posta || conhecida === minha)) await renascerAqui(ctx, cama);
	const dormiu = !(ficar && eNoite(ctx) === false) && await dormirNaCama(ctx);
	// Também o tira de cima dela se a noite não passou.
	if (posta && naMao && !ficar) await recolher(ctx, posta, naMao);
	// De dia não há como dormir, e o que dava para fazer está feito.
	if (!dormiu && ficar && (posta || conhecida === minha) && eNoite(ctx) === false) return;
	if (!dormiu) throw new Falha(eNoite(ctx) === false ? "ainda é de dia: só dá para dormir à noite" : "não consegui dormir: precisa ser noite, sem monstros por perto e com todos os jogadores na cama");
}
