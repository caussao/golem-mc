import type { Corpo, Entidade, Pilha, Pos } from "@golem/corpo";
import { type Contexto, distancia, esperarAte, Falha, Interrompida, noPlano, SemSaida, texto } from "./contexto.ts";
import { itensDoBau, meusBaus, tirarDoBau } from "./guardar.ts";
import { espacoNaJanela } from "./fabricar.ts";
import { tenho } from "./inventario.ts";
import { apanhar } from "./minerar.ts";
import { irPara } from "./mover.ts";
import type { Colega } from "@golem/memoria";
import { comBando } from "./saqueadores.ts";
import { APURO, eNoite, voltaAoPerigo } from "./sobreviver.ts";
import { armadurado } from "./vestir.ts";

export interface Jogador { nome: string; uuid: string }

/** Só andando: perto de alguém ele não cava nem empilha blocos. */
const SO_ANDAR = { cavar: false, empilhar: false } as const;
/** Entre um `/tp` e outro. O servidor recusa pedidos a menos de 10 s do último que deu certo. */
const ENTRE_TPS = 4_000;

/** Onde cada jogador apareceu pela última vez. Sem `/tp`, é para lá que ele vai quando o perde de vista. */
const ultimaVista = new Map<string, Pos & { dimensao: string; quando: number }>();
const LEMBRAR_MS = 10 * 60_000;

/** O UUID que o jogo mostra para quem está na configuração com outro, por não ter sido visto quando o Golem entrou na LAN. */
const uuidVisto = new Map<string, string>();

/** Acha pelo UUID; se ele não aparece, pelo nome escrito sobre a cabeça. Serve só para saber onde a pessoa está. */
export async function verJogador(corpo: Corpo, j: Jogador, alcance: number): Promise<Entidade | undefined> {
	const id = j.uuid.toLowerCase();
	const vistos = await corpo.entidades(alcance, ["player"]);
	const pelo = (uuid: string | undefined) => vistos.find((p) => p.uuid.toLowerCase() === uuid);
	const alvo = pelo(id) ?? pelo(uuidVisto.get(id));
	if (alvo || vistos.length === 0) return alvo;
	const real = (await corpo.nomesAVista(alcance)).find((p) => p.tipo === "player" && p.nome === j.nome)?.uuid.toLowerCase();
	if (real) uuidVisto.set(id, real);
	return pelo(real);
}

async function acharJogador(ctx: Contexto, j: Jogador): Promise<Entidade | undefined> {
	const alvo = await verJogador(ctx.corpo, j, 64);
	if (alvo && !podeTp(ctx)) ultimaVista.set(j.uuid.toLowerCase(), { x: alvo.x, y: alvo.y, z: alvo.z, dimensao: (await ctx.corpo.estado()).dimensao, quando: Date.now() });
	return alvo;
}
const podeTp = (ctx: Contexto) => ctx.comandos?.tp !== false;

/** Sem `/tp`: abre caminho até onde o jogador está ou foi visto. `false` se não faz ideia de onde ele esteja. */
async function abrirCaminhoAte(ctx: Contexto, j: Jogador, alcance: number, prazo: number): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const visto = ultimaVista.get(j.uuid.toLowerCase());
	const alvo = await acharJogador(ctx, j) ?? (visto && visto.dimensao === e.dimensao && Date.now() - visto.quando < LEMBRAR_MS && distancia(visto, e) > alcance + 1 ? visto : undefined);
	if (!alvo) return false;
	await irPara(ctx, { x: alvo.x, y: alvo.y, z: alvo.z }, { alcance, prazo }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	return true;
}

/**
 * Pulou para longe e há alguém colado nele: é quem ele procurava. O nome sobre a cabeça só aparece para quem olha
 * naquela direção, e sem isto ele repetia o comando quatro vezes e dizia que não achou ninguém.
 */
async function caiuJunto(ctx: Contexto, j: Jogador, saiu: Pos & { dimensao: string }): Promise<boolean> {
	const e = await ctx.corpo.estado().catch(() => undefined);
	// Antes do comando ele parou: em dois segundos, só o `/tp` o leva a estes passos dali.
	if (!e || (e.dimensao === saiu.dimensao && distancia(e, saiu) < 5)) return false;
	const [junto, outro] = (await ctx.corpo.entidades(4, ["player"]).catch(() => [])).filter((p) => p.distancia < 2);
	if (!junto || outro) return false;
	uuidVisto.set(j.uuid.toLowerCase(), junto.uuid.toLowerCase());
	return true;
}

/** A pé, isto leva perto de um minuto. Daqui para cima vale perguntar se há um colega mais perto. */
export const LONGE_A_PE = 160;
/** Do fundo de uma mina, os 37 blocos de subida até a vila levaram cinco minutos: cada um vale por vários no plano. */
const caminhada = (de: Pos, ate: Pos): number => noPlano(de, ate) + Math.max(0, Math.abs(de.y - ate.y) - 10) * 5;
/** Depois de um atalho que não deu certo, anda. */
const ATALHO_FALHOU_MS = 60_000;
const atalhoFalhou = new WeakMap<Corpo, number>();

/** Os reflexos perguntam quatro vezes por segundo: um "não" vale por este tempo, e o motivo só é dito de novo depois do outro. */
const NAO_VALE_MS = 5_000;
const DIZER_DE_NOVO_MS = 5 * 60_000;
const recusados = new WeakMap<Corpo, Map<string, { ate: number; ditos: Map<string, number> }>>();
/** Está fugindo, há saqueadores ali, ou foi onde este acabou de morrer: chegar de repente ao lado dele é morrer também. */
export function emApuro(ctx: Contexto, c: Colega, dimensao: string, agora = Date.now()): boolean {
	const todos = recusados.get(ctx.corpo) ?? new Map<string, { ate: number; ditos: Map<string, number> }>();
	recusados.set(ctx.corpo, todos);
	const dele = todos.get(c.nome) ?? { ate: 0, ditos: new Map<string, number>() };
	todos.set(c.nome, dele);
	if (dele.ate > agora) return true;
	const motivo = comBando(ctx, c) ? "há saqueadores por lá" : [...ctx.equipe!.alheias()].some(([k, de]) => k.startsWith(APURO) && de === c.nome) ? "está em apuros" : voltaAoPerigo(ctx, c, dimensao) ? "morri ali perto há pouco" : undefined;
	if (motivo === undefined) return false;
	dele.ate = agora + NAO_VALE_MS;
	if ((dele.ditos.get(motivo) ?? -Infinity) + DIZER_DE_NOVO_MS <= agora) {
		dele.ditos.set(motivo, agora);
		ctx.registrar(`não vou de /tp até ${c.nome}: ${motivo}`);
	}
	return true;
}

/** Antes de uma caminhada longa: se outro Golem está bem mais perto do destino, vai até ele com `/tp`. */
export async function atalhoPeloColega(ctx: Contexto, destino: Pos): Promise<boolean> {
	const foi = new Set<string>();
	// O colega também anda de /tp: um foi até a ovelha dele enquanto ele vinha para cá, e sobraram 187 blocos a pé. Se não adiantou, tenta outro.
	while (foi.size < 2 && await umAtalho(ctx, destino, foi));
	return foi.size > 0 && (atalhoFalhou.get(ctx.corpo) ?? 0) <= Date.now();
}
async function umAtalho(ctx: Contexto, destino: Pos, foi: Set<string>): Promise<boolean> {
	if (!ctx.equipe?.colegas || !podeTp(ctx) || (atalhoFalhou.get(ctx.corpo) ?? 0) > Date.now()) return false;
	const e = await ctx.corpo.estado();
	const falta = noPlano(e, destino);
	if (falta < LONGE_A_PE) return false;
	const nu = !(await armadurado(ctx));
	const [colega] = ctx.equipe.colegas().filter((c) => c.dimensao === e.dimensao && !foi.has(c.nome) && !(nu && emApuro(ctx, c, e.dimensao))).sort((a, b) => caminhada(a, destino) - caminhada(b, destino));
	if (!colega || caminhada(colega, destino) + LONGE_A_PE / 2 > falta) return false;
	ctx.registrar(`${colega.nome} está a ${Math.round(noPlano(colega, destino))} blocos de onde preciso ir, e eu a ${Math.round(falta)}: vou até ele com /tp`);
	const chegou = await teleportar(ctx, { nome: colega.nome, uuid: `nome:${colega.nome.toLowerCase()}` });
	if (!chegou) atalhoFalhou.set(ctx.corpo, Date.now() + ATALHO_FALHOU_MS);
	else foi.add(colega.nome);
	return chegou;
}

/** Uma vez por minuto, para dois presos não ficarem pulando um até o outro. */
const usouSaida = new WeakMap<Corpo, number>();
/** Não achou por onde ir: numa mina cercada de água, ele rodou seis minutos com os colegas na superfície. Vai até quem está bem mais perto do destino. */
export async function saidaPeloColega(ctx: Contexto, destino: Pos): Promise<boolean> {
	const agora = Date.now();
	if (!ctx.equipe?.colegas || !podeTp(ctx) || Math.max(atalhoFalhou.get(ctx.corpo) ?? 0, usouSaida.get(ctx.corpo) ?? 0) > agora) return false;
	const e = await ctx.corpo.estado(), falta = caminhada(e, destino);
	if (falta < 40) return false;
	const [colega] = ctx.equipe.colegas().filter((c) => c.dimensao === e.dimensao && caminhada(c, destino) <= falta / 2 && !emApuro(ctx, c, e.dimensao)).sort((a, b) => caminhada(a, destino) - caminhada(b, destino));
	if (!colega) return false;
	ctx.registrar(`não acho saída daqui até (${Math.round(destino.x)} ${Math.round(destino.y)} ${Math.round(destino.z)}): vou de /tp até ${colega.nome}, que está mais perto`);
	const chegou = await teleportar(ctx, { nome: colega.nome, uuid: `nome:${colega.nome.toLowerCase()}` });
	(chegou ? usouSaida : atalhoFalhou).set(ctx.corpo, Date.now() + ATALHO_FALHOU_MS);
	return chegou;
}

/** Mais que isto no escuro e sem armadura já é uma travessia. */
const TRAVESSIA = 12;
const JUNTO_DA_CAMA = 6;
/** O colega ao lado da cama, se dá para ir até ele com `/tp` agora. */
export const quemEstaNaCama = (ctx: Contexto, cama: Pos, dimensao: string): Colega | undefined =>
	!ctx.equipe?.colegas || !podeTp(ctx) || (atalhoFalhou.get(ctx.corpo) ?? 0) > Date.now() ? undefined
		: ctx.equipe.colegas().find((c) => c.dimensao === dimensao && noPlano(c, cama) <= JUNTO_DA_CAMA && Math.abs(c.y - cama.y) < 5 && !emApuro(ctx, c, dimensao));
/** Um colega bem mais perto da cama do que ele: dali falta menos chão no escuro. */
const ADIANTADO = 40;
export async function colegaAdiantado(ctx: Contexto, cama: Pos): Promise<boolean> {
	if (!ctx.equipe?.colegas || eNoite(ctx) !== true || !podeTp(ctx) || (atalhoFalhou.get(ctx.corpo) ?? 0) > Date.now()) return false;
	const e = await ctx.corpo.estado(), falta = noPlano(e, cama);
	const [colega] = ctx.equipe.colegas().filter((c) => c.dimensao === e.dimensao && noPlano(c, cama) <= Math.min(ADIANTADO, falta / 2) && Math.abs(c.y - cama.y) < 12 && !emApuro(ctx, c, e.dimensao))
		.sort((a, b) => noPlano(a, cama) - noPlano(b, cama));
	if (!colega) return false;
	ctx.registrar(`monstro no caminho da cama, e ${colega.nome} está a ${Math.round(noPlano(colega, cama))} blocos dela: vou de /tp até ele`);
	const chegou = await teleportar(ctx, { nome: colega.nome, uuid: `nome:${colega.nome.toLowerCase()}` });
	if (!chegou) atalhoFalhou.set(ctx.corpo, Date.now() + ATALHO_FALHOU_MS);
	return chegou;
}
/** De noite e sem armadura, atravessar o escuro até a cama é onde ele morre: se um colega já está lá, vai até ele com `/tp`. */
export async function colegaNaCama(ctx: Contexto, cama: Pos): Promise<boolean> {
	if (eNoite(ctx) !== true) return false;
	const e = await ctx.corpo.estado();
	if (noPlano(e, cama) <= TRAVESSIA || await armadurado(ctx)) return false;
	const colega = quemEstaNaCama(ctx, cama, e.dimensao);
	if (!colega) return false;
	ctx.registrar(`é noite e a cama está a ${Math.round(noPlano(e, cama))} blocos: ${colega.nome} já está lá, vou de /tp`);
	const chegou = await teleportar(ctx, { nome: colega.nome, uuid: `nome:${colega.nome.toLowerCase()}` });
	if (!chegou) atalhoFalhou.set(ctx.corpo, Date.now() + ATALHO_FALHOU_MS);
	return chegou;
}

/** Quase morto, com quem atira por perto: vai para o lado do colega mais longe de `de` que não esteja ele mesmo em apuros. */
export async function refugioNoColega(ctx: Contexto, de: Pos, longe = 60, quem = "quem atira"): Promise<boolean> {
	// Com esqueleto perto dos dois colegas, ele pulou de um para o outro por 45 s, com 4 de vida, em vez de ir comer.
	if (!ctx.equipe?.colegas || !podeTp(ctx) || Math.max(atalhoFalhou.get(ctx.corpo) ?? 0, refugiado.get(ctx.corpo) ?? 0) > Date.now()) return false;
	const e = await ctx.corpo.estado();
	const casa = ctx.memoria.guardado<Pos | null>("cama");
	const [colega] = ctx.equipe.colegas().filter((c) => c.dimensao === e.dimensao && noPlano(c, de) >= longe && !emApuro(ctx, c, e.dimensao))
		.sort((a, b) => (casa ? noPlano(a, casa) - noPlano(b, casa) : noPlano(b, de) - noPlano(a, de)));
	if (!colega) return false;
	ctx.registrar(`${e.vida <= 10 ? "só " : ""}${e.vida.toFixed(0)} de vida e ${quem} anda por aqui: vou de /tp até ${colega.nome}`);
	const chegou = await teleportar(ctx, { nome: colega.nome, uuid: `nome:${colega.nome.toLowerCase()}` });
	(chegou ? refugiado : atalhoFalhou).set(ctx.corpo, Date.now() + ATALHO_FALHOU_MS);
	return chegou;
}
const refugiado = new WeakMap<Corpo, number>();

/** Pede o `/tp` uma vez e diz se chegou. */
export async function teleportar(ctx: Contexto, j: Jogador): Promise<boolean> {
	const saiu = await ctx.corpo.estado();
	await ctx.corpo.parar();
	await ctx.corpo.fechar();
	await ctx.corpo.falar(`/tp ${j.nome}`);
	// Ao trocar de dimensão, o jogo fica alguns instantes sem mundo e a leitura falha.
	const chegou = await esperarAte(ctx, 2_000, async () => ((await acharJogador(ctx, j).catch(() => undefined))?.distancia ?? Infinity) < 2.5 || await caiuJunto(ctx, j, saiu));
	// O `/tp` põe um dentro do outro, e o jogo empurraria os dois.
	if (chegou) await darEspaco(ctx, j);
	return chegou;
}

/** Sai de cima do jogador e fica a uns 3 blocos dele. */
async function darEspaco(ctx: Contexto, j: Jogador): Promise<void> {
	const { corpo } = ctx;
	const alvo = await acharJogador(ctx, j);
	if (!alvo || alvo.distancia >= 2) return;
	const e = await corpo.estado();
	const base = noPlano(e, alvo) < 0.2 ? Math.random() * Math.PI * 2 : Math.atan2(e.z - alvo.z, e.x - alvo.x);
	for (const desvio of [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4, Math.PI]) {
		const p = { x: alvo.x + Math.cos(base + desvio) * 3, y: e.y, z: alvo.z + Math.sin(base + desvio) * 3 };
		if (!(await corpo.ir(p, { ...SO_ANDAR, alcance: 0.8, correr: false, segundos: 3 }))) continue;
		await esperarAte(ctx, 2_500, async () => !(await corpo.navegacao()).ativa);
		await corpo.parar();
		return;
	}
}

/** Anda até o jogador, corrigindo o rumo se ele se mexer. `false` se perdeu de vista ou não há caminho. */
async function andarAte(ctx: Contexto, j: Jogador, alcance: number): Promise<boolean> {
	const { corpo } = ctx;
	let destino: Pos | undefined;
	let menor = Infinity;
	let avancou = Date.now();
	try {
		for (;;) {
			const alvo = await acharJogador(ctx, j);
			if (!alvo) return false;
			if (alvo.distancia <= alcance) return true;
			if (alvo.distancia < menor - 0.5) {
				menor = alvo.distancia;
				avancou = Date.now();
			}
			if (Date.now() - avancou > 4_000) return false;
			if (!destino || distancia(destino, alvo) > 1.5 || !(await corpo.navegacao()).ativa) {
				if (!(await corpo.ir(alvo, { ...SO_ANDAR, alcance: Math.max(1, alcance - 0.6), segundos: 30 }))) return false;
				destino = alvo;
			}
			if (await ctx.respirar(150)) {
				destino = undefined;
				avancou = Date.now();
			}
		}
	} finally {
		await corpo.parar();
	}
}

/** Vai até o jogador. Longe, fora de vista ou sem caminho, usa `/tp`. */
export async function chegarPerto(ctx: Contexto, jogador: Jogador, alcance = 3, tpJa = false): Promise<void> {
	// Quem pede para vir pode estar andando: a chegada vale com um passo de folga.
	const perto = async () => ((await acharJogador(ctx, jogador))?.distancia ?? Infinity) <= alcance + 1;
	if (!podeTp(ctx)) {
		for (let i = 0; i < 4; i++) {
			if (await perto() || await andarAte(ctx, jogador, alcance)) return;
			if (!(await abrirCaminhoAte(ctx, jogador, alcance, 120))) break;
		}
		if (await perto()) return;
		const e = await ctx.corpo.estado();
		if (!(await acharJogador(ctx, jogador))) throw new Falha(`não vejo ${jogador.nome} daqui, e neste servidor só chego andando; estou em ${texto(e)}`);
		throw new SemSaida(`não achei caminho até ${jogador.nome}; estou em ${texto(e)}`);
	}
	for (let i = 0; i < 4; i++) {
		if (!(tpJa && i === 0) && (await perto() || await andarAte(ctx, jogador, alcance))) return;
		// O servidor acabou de dizer que não aceita o comando.
		if (!podeTp(ctx)) return chegarPerto(ctx, jogador, alcance);
		const pediu = Date.now();
		if (await teleportar(ctx, jogador)) {
			if (await perto()) return;
			continue;
		}
		await esperarAte(ctx, ENTRE_TPS - (Date.now() - pediu), perto);
	}
	const alvo = await acharJogador(ctx, jogador);
	if (!alvo) throw new Falha(`não encontrei ${jogador.nome}: pode ter saído do servidor`);
	// O `/tp` não deu certo: resta abrir caminho.
	await irPara(ctx, alvo, { alcance, prazo: 60 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
	if (!(await perto())) throw new SemSaida(`não achei caminho até ${jogador.nome}`);
}

const resta = (p: Pilha) => (p.resistencia ? 1 - (p.desgaste ?? 0) / p.resistencia : 1);
/** As pilhas do item, as menos gastas primeiro. Sem quantidade pedida, a quase quebrada fica se houver melhor. */
export function paraEntregar(pilhas: readonly Pilha[], item: string, tudo: boolean): Pilha[] {
	const minhas = pilhas.filter((p) => p.item === item).sort((a, b) => resta(b) - resta(a));
	return tudo && minhas.some((p) => resta(p) >= 0.1) ? minhas.filter((p) => resta(p) >= 0.1) : minhas;
}

/**
 * Guarda o que um programa que caiu deixou preso no cursor ou na grade de fabricar. Nada disso aparece
 * no inventário, e um clique qualquer trocaria os itens de lugar.
 */
export async function recuperarItensPresos(ctx: Contexto): Promise<void> {
	const { corpo } = ctx;
	await corpo.fechar();
	const pilhas = await corpo.inventario();
	const vaga = Array.from({ length: 36 }, (_, s) => s).find((s) => !pilhas.some((p) => p.espaco === s));
	const nenhuma = { aberta: false, tipo: "", tamanho: 0 };
	if (vaga !== undefined) {
		await corpo.clicar(espacoNaJanela(nenhuma, vaga), "pegar");
		// Um item que chegou ali neste instante foi pego em vez de largado: o segundo clique o devolve.
		await new Promise((ok) => setTimeout(ok, 300));
		if (!(await corpo.inventario()).some((p) => p.espaco === vaga)) await corpo.clicar(espacoNaJanela(nenhuma, vaga), "pegar");
	}
	for (let s = 1; s <= 4; s++) await corpo.clicar(s, "mover");
}

/** O próximo gesto para soltar exatamente `falta`: uma pilha inteira, um item só ou partir uma pilha ao meio. */
export function proximoGesto(pilhas: readonly Pilha[], falta: number, temVaga: boolean): { gesto: "pilha" | "um" | "partir"; pilha: Pilha } | undefined {
	const cabem = pilhas.filter((p) => p.quantidade <= falta);
	// Ferramentas não empilham, e a ordem delas já é a de preferência.
	const inteira = cabem.reduce<Pilha | undefined>((m, p) => (!m || p.quantidade > m.quantidade ? p : m), undefined);
	if (inteira) return { gesto: "pilha", pilha: inteira };
	const menor = pilhas.reduce<Pilha | undefined>((m, p) => (!m || p.quantidade < m.quantidade ? p : m), undefined);
	if (!menor) return undefined;
	return { gesto: temVaga && falta > 3 ? "partir" : "um", pilha: menor };
}

const somar = (itens: readonly Entidade[]) => itens.reduce((s, x) => s + (x.item?.quantidade ?? 1), 0);

/**
 * A que altura do corpo dela jogar. No peito de quem está perto, o item passa e cai do outro lado; nos pés de
 * quem está em um degrau acima, bate na parede e volta. Se não chegou, cada nova viagem tenta outra altura.
 */
export function ondeMirar(acima: number, distancia: number, viagem: number): number {
	const alturas = acima > 1.4 ? [2.6, 1.2, 0.2] : acima > 0.4 || distancia > 3.5 ? [1.2, 2.6, 0.2] : [0.2, 1.2, 2.6];
	return alturas[viagem % alturas.length]!;
}

class NadaNoChao extends Error {}

/**
 * Vai atrás do que caiu. Se um item some longe dele, foi outra pessoa que pegou: `pegaram` recebe o total.
 * Só contar a mochila enganaria, porque ele pode minerar mais do mesmo item pelo caminho.
 */
async function buscarCaidos(ctx: Contexto, item: string, caidos: Entidade[], pegaram: (total: number) => void): Promise<void> {
	const { corpo } = ctx;
	const conta = async () => (await tenho(ctx)).get(item) ?? 0;
	const quais = new Set(caidos.map((x) => x.uuid));
	let chao = caidos;
	let comigo = await conta();
	let deOutros = 0;
	let olhou = 0;
	const olhar = async () => {
		const agora = (await corpo.entidades(48, ["item"])).filter((x) => quais.has(x.uuid));
		const [tem, e] = [await conta(), await corpo.estado()];
		const sumiu = somar(chao) - somar(agora);
		const fuiEu = tem > comigo && chao.some((x) => !agora.some((y) => y.uuid === x.uuid) && distancia(x, e) <= 3);
		if (sumiu > 0 && !fuiEu) pegaram(deOutros += sumiu);
		chao = agora;
		comigo = tem;
		if (agora.length === 0) throw new NadaNoChao();
	};
	const atento: Contexto = {
		corpo, memoria: ctx.memoria, jogo: ctx.jogo, registrar: ctx.registrar, evitar: ctx.evitar, procura: ctx.procura,
		respirar: async (ms) => {
			const mexeu = await ctx.respirar(ms);
			if (Date.now() - olhou > 200) {
				await olhar();
				olhou = Date.now();
			}
			return mexeu;
		},
	};
	try {
		await apanhar(atento, item, 24);
		// Lá embaixo o navegador nem sempre acha caminho sozinho.
		await irPara(atento, chao[0]!, { alcance: 1, prazo: 30 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		await apanhar(atento, item, 24);
		await olhar();
		ctx.registrar(`não consegui buscar ${item} em ${texto(chao[0]!)}`);
	} catch (x) {
		if (!(x instanceof NadaNoChao)) throw x;
		await corpo.parar();
	}
}

/**
 * Joga a quantidade exata na direção do jogador e espera ele apanhar. Devolve quanto chegou, também se
 * for interrompido no meio: quem chamou precisa saber, ou entregaria de novo o que já foi.
 */
async function jogar(ctx: Contexto, jogador: Jogador, item: string, quantidade: number, tudo: boolean, viagem: number, encostado: boolean): Promise<{ chegou: number; caiu: boolean }> {
	const { corpo } = ctx;
	const jaEstavam = new Set((await corpo.entidades(24, ["item"])).map((x) => x.uuid));
	const conta = async () => (await tenho(ctx)).get(item) ?? 0;
	const antes = await conta();
	let chegou: number | undefined;
	try {
		for (let i = 0; i < 200; i++) {
			const falta = quantidade - (antes - await conta());
			if (falta <= 0) break;
			const alvo = await acharJogador(ctx, jogador);
			if (!alvo || alvo.distancia > 5) break;
			await corpo.fechar();
			await corpo.olhar({ x: alvo.x, y: alvo.y + ondeMirar(alvo.y - (await corpo.estado()).y, alvo.distancia, encostado ? 0 : viagem), z: alvo.z });
			// O servidor precisa receber para onde ele olha antes de o item sair.
			if (i === 0) await ctx.respirar(200);
			const pilhas = await corpo.inventario();
			const vaga = Array.from({ length: 36 }, (_, s) => s).find((s) => !pilhas.some((p) => p.espaco === s));
			const g = proximoGesto(paraEntregar(pilhas, item, tudo), falta, vaga !== undefined);
			if (!g) break;
			if (g.gesto === "partir") {
				const nenhuma = { aberta: false, tipo: "", tamanho: 0 };
				await corpo.clicar(espacoNaJanela(nenhuma, g.pilha.espaco), "pegar", 1);
				await corpo.clicar(espacoNaJanela(nenhuma, vaga!), "pegar");
			} else {
				await corpo.largar(g.pilha.espaco, g.gesto === "um");
			}
			await ctx.respirar(60);
		}
		// Item recém-jogado só pode ser apanhado depois de 2 s, por qualquer um: até lá ele precisa estar longe.
		await darEspaco(ctx, jogador);
		const nochao = async () => (await corpo.entidades(24, ["item"])).filter((x) => x.item?.id === item && !jaEstavam.has(x.uuid));
		await esperarAte(ctx, 4_000, async () => (await nochao()).length === 0);
		// Em barranco, o que se joga pode rolar para longe de quem ia apanhar.
		const alvo = await acharJogador(ctx, jogador);
		const caidos = alvo ? (await nochao()).filter((x) => distancia(x, alvo) > 4) : [];
		chegou = Math.max(0, antes - await conta() - somar(caidos));
		const caiu = caidos.length > 0;
		if (caiu && alvo) ctx.registrar(`joguei de ${texto(await corpo.estado())} para ${texto(alvo)}, que está a ${alvo.distancia.toFixed(1)}; caiu em ${caidos.map(texto).join(" e ")}`);
		if (caiu && viagem < 2) {
			ctx.registrar(`${item} caiu longe de ${jogador.nome}; vou buscar`);
			const jaTinha = chegou;
			await buscarCaidos(ctx, item, caidos, (n) => { chegou = jaTinha + n; });
		}
		return { chegou, caiu };
	} catch (x) {
		if (!(x instanceof Interrompida) || (chegou ?? antes - await conta()) <= 0) throw x;
	}
	return { chegou: chegou ?? antes - await conta(), caiu: false };
}

/** Traz dos baús dele até `falta` unidades. Devolve quanto trouxe. */
async function buscarNosBaus(ctx: Contexto, item: string, falta: number): Promise<number> {
	const e = await ctx.corpo.estado();
	const conta = async () => (await tenho(ctx)).get(item) ?? 0;
	const antes = await conta();
	const baus = meusBaus(ctx, e.dimensao).filter((b) => (itensDoBau(b).get(item) ?? 0) > 0).sort((a, b) => distancia(a, e) - distancia(b, e));
	for (const b of baus) {
		const ainda = falta - (await conta() - antes);
		if (ainda <= 0) break;
		try {
			await tirarDoBau(ctx, b, item, Math.min(ainda, itensDoBau(b).get(item)!));
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
			ctx.registrar(x.message);
		}
	}
	return await conta() - antes;
}

/**
 * Leva o item até o jogador e joga a quantidade exata; sem quantidade, tudo o que tiver.
 * O que falta na mochila vem dos baús dele. Devolve quanto entregou.
 */
export async function entregar(ctx: Contexto, jogador: Jogador, item: string, quantidade?: number): Promise<number> {
	const tudo = quantidade === undefined;
	let entregue = 0;
	let tive = false;
	/** Na viagem anterior algo rolou para longe, e ele foi buscar. */
	let caiu = false;
	for (let viagem = 0; viagem < 6; viagem++) {
		try {
			const falta = tudo ? Infinity : quantidade - entregue;
			if (falta <= 0) break;
			const comigo = async () => paraEntregar(await ctx.corpo.inventario(), item, tudo).reduce((s, p) => s + p.quantidade, 0);
			const tinha = await comigo();
			const trouxe = tinha < falta ? await buscarNosBaus(ctx, item, falta - tinha) : 0;
			const n = Math.min(falta, await comigo());
			if (n === 0 || (tudo && viagem > 0 && trouxe === 0 && !caiu)) break;
			tive = true;
			// Em barranco, o que cai entre os dois rola para longe: aí ele encosta e deixa nos pés dela.
			await chegarPerto(ctx, jogador, caiu ? 0.8 : 3);
			let encostado = caiu;
			const la = caiu ? undefined : await acharJogador(ctx, jogador);
			if (la && Math.abs(la.y - (await ctx.corpo.estado()).y) > 1.2) {
				encostado = true;
				await chegarPerto(ctx, jogador, 0.8);
			}
			if (!encostado) await darEspaco(ctx, jogador);
			const foi = await jogar(ctx, jogador, item, n, tudo, viagem, encostado);
			caiu = foi.caiu;
			entregue += foi.chegou;
			ctx.registrar(`entreguei ${foi.chegou} de ${n} ${item} a ${jogador.nome}`);
		} catch (x) {
			// O que já saiu está entregue, mesmo que o resto não dê certo.
			if (entregue === 0 || !(x instanceof Falha || x instanceof Interrompida)) throw x;
			return entregue;
		}
	}
	if (entregue === 0) throw new Falha(tive ? `o que joguei não chegou a ${jogador.nome}: caiu longe ou não havia ninguém perto` : `não tenho ${item} para entregar, nem comigo nem nos meus baús`);
	return entregue;
}

/** Acompanha o jogador, a uns 3 blocos, até alguém mandar parar. */
export async function seguir(ctx: Contexto, jogador: Jogador): Promise<void> {
	const { corpo } = ctx;
	let destino: Pos | undefined;
	let ultimoTp = 0;
	let sumiuEm: number | undefined;
	let colado = 0;
	/** Onde ele estava quando se mexeu pela última vez. */
	let marco = { x: 0, y: 0, z: 0, quando: Date.now() };
	try {
		for (;;) {
			const alvo = await acharJogador(ctx, jogador).catch(() => undefined);
			const agora = Date.now();
			if (alvo) sumiuEm = undefined;
			else if (agora - (sumiuEm ??= agora) > 25_000) throw new Falha(`perdi ${jogador.nome} de vista e não consegui ir até lá: pode ter saído do servidor`);

			if (alvo && alvo.distancia <= 3) {
				if (destino) await corpo.parar();
				destino = undefined;
				marco = { ...alvo, quando: agora };
				// Quem está passando por ele não precisa que ele saia da frente.
				colado = alvo.distancia < 1.5 ? colado + 1 : 0;
				if (colado >= 3) await darEspaco(ctx, jogador);
				await ctx.respirar(200);
				continue;
			}
			const e = await corpo.estado().catch(() => undefined);
			// Parado de propósito não conta como empacado.
			if (e && (distancia(e, marco) > 1 || (!destino && alvo && alvo.distancia <= 4))) marco = { x: e.x, y: e.y, z: e.z, quando: agora };
			const empacado = agora - marco.quando > 4_000;
			if ((!alvo || alvo.distancia > 32 || (empacado && alvo.distancia > 5)) && agora - ultimoTp > ENTRE_TPS) {
				ultimoTp = agora;
				destino = undefined;
				if (podeTp(ctx)) await teleportar(ctx, jogador);
				else await abrirCaminhoAte(ctx, jogador, 3, 30);
				continue;
			}
			// Entre 3 e 4 blocos, só termina o trecho que já começou.
			if (alvo && (alvo.distancia > 4 || destino) && (!destino || distancia(destino, alvo) > 1.5 || !(await corpo.navegacao()).ativa)) {
				destino = await corpo.ir(alvo, { ...SO_ANDAR, alcance: 2.6, segundos: 30 }) ? alvo : undefined;
			}
			if (await ctx.respirar(destino ? 120 : 250)) destino = undefined;
		}
	} finally {
		await corpo.parar().catch(() => undefined);
	}
}
