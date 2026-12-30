import type { Bloco, Janela, Pilha, Pos } from "@golem/corpo";
import { COMIDAS, type Passo, type Receita } from "@golem/planejador";
import {
	centro, chave, type Contexto, contar, distancia, esperarAte, Falha, mais, noPlano, olhos, pes, SemSaida, texto,
} from "./contexto.ts";
import { reservaDaEstacao } from "./equipe.ts";
import { type Fornada, fornadas, mesmaFornalha, MS_POR_ITEM, salvarFornadas } from "./fornadas.ts";
import { abrirEspaco, arrumarBarra, BARRA, cabeNaMochila, maxPilha, segurar, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, quebrar, temBloco } from "./minerar.ts";
import { fazerComOQueTem, refazerPicareta } from "./ferramenta.ts";
import { Redondeza } from "./movel.ts";
import { centralizar, DE_ALGUEM, irPara } from "./mover.ts";
import { type Caixa, dentroDe, estacoes, intocavel } from "./protegidas.ts";
import { vestir } from "./vestir.ts";

type Estacao = "crafting_table" | "furnace";
const JANELA: Readonly<Record<Estacao, string>> = { crafting_table: "crafting", furnace: "furnace" };

/** Coloca um bloco e confirma lendo o mundo. */
export async function colocar(ctx: Contexto, onde: Pos, item: string, estado = item): Promise<boolean> {
	if (intocavel(ctx, (await ctx.corpo.estado()).dimensao, onde)) return false;
	await segurar(ctx, item);
	const r = await ctx.corpo.colocar(onde, estado);
	if (!r.aceito) {
		ctx.registrar(`não deu para pôr ${item} em ${texto(onde)}: ${r.motivo}`);
		return false;
	}
	return esperarAte(ctx, 800, async () => (await ctx.corpo.blocos([onde]))[0]?.id === item);
}

export const RUMOS = [["east", 1, 0], ["west", -1, 0], ["south", 0, 1], ["north", 0, -1]] as const;

/** Lugares secos a até 5 blocos onde ele cabe em pé, com `livres` células planas em fila ao lado. Os mais próximos primeiro. */
export async function planosPerto(ctx: Pick<Contexto, "corpo">, p: Pos, livres: number): Promise<Pos[]> {
	const R = 5;
	const celulas: Pos[] = [];
	for (let x = -R - livres; x <= R + livres; x++) for (let z = -R - livres; z <= R + livres; z++) for (let y = -4; y <= 4; y++) celulas.push(mais(p, x, y, z));
	const blocos = new Map<string, Bloco>();
	// Em partes: a ponte recusa listas muito grandes.
	for (let i = 0; i < celulas.length; i += 200) for (const b of await ctx.corpo.blocos(celulas.slice(i, i + 200))) blocos.set(chave(b), b);
	const vazio = (c: Pos) => {
		const b = blocos.get(chave(c));
		return b !== undefined && b.altura === 0 && !/water|lava|fire/.test(b.id);
	};
	const cabe = (c: Pos) => vazio(c) && vazio(mais(c, 0, 1, 0)) && temBloco(blocos.get(chave(mais(c, 0, -1, 0))));
	return celulas.filter((c) => Math.abs(c.x - p.x) <= R && Math.abs(c.z - p.z) <= R && Math.abs(c.y - p.y) <= 3 && cabe(c)
		&& RUMOS.some(([, x, z]) => Array.from({ length: livres }, (_, i) => mais(c, x * (i + 1), 0, z * (i + 1))).every(cabe)))
		.sort((a, b) => distancia(a, p) - distancia(b, p));
}

const SOLO = ["grass_block", "dirt", "coarse_dirt", "podzol", "sand", "red_sand", "gravel", "stone", "sandstone", "terracotta", "snow_block"];

/** Do fundo de um lago ou de um buraco, vai até o chão seco e aberto mais próximo. `false`: não achou, ou não chegou. */
export async function irAoSeco(ctx: Contexto): Promise<boolean> {
	const e = await ctx.corpo.estado();
	const chao = (await ctx.corpo.varrer(4, SOLO, 200)).achados.filter((b) => b.y >= e.y - 1).sort((a, b) => distancia(a, e) - distancia(b, e)).slice(0, 100);
	const acima = await ctx.corpo.blocos(chao.flatMap((b) => [mais(b, 0, 1, 0), mais(b, 0, 2, 0)]));
	const secos = chao.filter((_, i) => acima[2 * i]?.ar && acima[2 * i + 1]?.ar);
	for (const b of secos.filter((_, i) => i % 5 === 0).slice(0, 3)) {
		ctx.registrar(`sem espaço aqui; indo para o seco em ${texto(b)}`);
		try {
			await irPara(ctx, centro(mais(b, 0, 1, 0)), { alcance: 1, prazo: 40 });
			return true;
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
		}
	}
	return false;
}

/** Acha um lugar para um bloco: ao lado; em túnel apertado, abrindo um; a alguns passos; ou onde for seco. */
async function colocarPerto(ctx: Contexto, item: string): Promise<Pos> {
	const onde = await colocarPorAqui(ctx, item) ?? (await irAoSeco(ctx) ? await colocarPorAqui(ctx, item) : undefined);
	if (!onde) throw new SemSaida(`sem lugar para pôr ${item} perto de ${texto(await ctx.corpo.estado())}`);
	return onde;
}

async function colocarPorAqui(ctx: Contexto, item: string): Promise<Pos | undefined> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	const aqui = await colocarAoLado(ctx, item, false);
	if (aqui) return aqui;
	// Num buraco de dois, a única célula livre pode ser a que ele invade.
	if (noPlano(e, centro(p)) > 0.2) {
		await centralizar(ctx, p);
		const agora = await colocarAoLado(ctx, item, false);
		if (agora) return agora;
	}
	// Dentro da água, cavar demora cinco vezes mais.
	const cavado = e.naAgua ? undefined : await colocarAoLado(ctx, item, true);
	if (cavado) return cavado;
	for (const c of (await planosPerto(ctx, p, 1)).slice(0, 3)) {
		await irPara(ctx, centro(c), { alcance: 0.8, prazo: 20 }).catch((x) => { if (!(x instanceof Falha)) throw x; });
		const la = await colocarAoLado(ctx, item, false);
		if (la) return la;
	}
	// Sem nada seco por perto, vale a demora de cavar um nicho com água em volta.
	return e.naAgua ? colocarAoLado(ctx, item, true) : undefined;
}

/** Na sala da base, o meio é onde ele fica de pé, e a cama precisa dos dois blocos do canto. */
export function reservadoNaBase(ctx: Pick<Contexto, "memoria">, dimensao: string, p: Pos): boolean {
	const b = ctx.memoria.guardado<(Pos & { dimensao: string }) | null>("base");
	if (!b || b.dimensao !== dimensao || p.y !== b.y) return false;
	return [[0, 0], [-1, 0], [-1, -1]].some(([x, z]) => p.x === b.x + x! && p.z === b.z + z!);
}

const MEIO_CORPO = 0.3;
/** O que some quando se põe um bloco ali. Muda, flor e tocha não somem: o jogo recusa. */
const CEDE_O_LUGAR = /^(?:(?:short|tall)_(?:dry_)?grass|(?:large_)?fern|dead_bush|(?:firefly_)?bush|leaf_litter|snow|vine|glow_lichen|hanging_roots|\w+_roots|nether_sprouts)$/;

async function colocarAoLado(ctx: Contexto, item: string, cavar: boolean): Promise<Pos | undefined> {
	const e = await ctx.corpo.estado();
	const p = pes(e);
	const lados = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]] as const;
	// O corpo tem 0,6 de largura: perto da beira da célula ele entra na do lado, e o jogo recusa o bloco ali. O mesmo com bicho e colega.
	const corpos: Pos[] = [e, ...(await ctx.corpo.entidades(4)).filter((x) => x.especie !== "item")];
	const alguem = (c: Pos) => corpos.some((x) => Math.abs(x.x - c.x - 0.5) < 0.5 + MEIO_CORPO && Math.abs(x.z - c.z - 0.5) < 0.5 + MEIO_CORPO && x.y < c.y + 1 && x.y + 1.8 > c.y);
	const celulas = lados.flatMap(([x, z]) => [mais(p, x, 0, z), mais(p, x, -1, z)]);
	const blocos = await ctx.corpo.blocos(celulas);
	const volta = await Redondeza.ver(ctx, p);
	const podem = lados.map((_, i) => i).filter((i) => temBloco(blocos[i * 2 + 1]) && !reservadoNaBase(ctx, e.dimensao, blocos[i * 2]!) && !alguem(blocos[i * 2]!) && !volta.naPorta([blocos[i * 2]!]));
	// Num túnel sem saída qualquer lugar fecha o fundo dele: ali vale o que houver, por último.
	const tranca = new Set(podem.filter((i) => volta.tranca([blocos[i * 2]!])));
	for (const i of [...podem.filter((i) => !tranca.has(i)), ...tranca]) {
		const onde = blocos[i * 2]!;
		const livre = onde.ar || CEDE_O_LUGAR.test(onde.id);
		if (!livre && (!cavar || i > 3 || onde.dureza < 0 || DE_ALGUEM.test(onde.id) || !(await quebrar(ctx, onde)))) continue;
		if (await colocar(ctx, onde, item)) return onde;
	}
	return undefined;
}

export function marcarMeu(ctx: Contexto, p: Pos, meu: boolean): void {
	const meus = new Set(ctx.memoria.guardado<string[]>("meus") ?? []);
	if (meu) meus.add(chave(p));
	else meus.delete(chave(p));
	ctx.memoria.guardar("meus", [...meus].slice(-500));
}

/** Perto e no mesmo chão: ir até ela sai mais barato que pôr e recolher outra. */
export const bancadaAoPe = (b: Pos, e: Pos): boolean => distancia(b, e) < 10 && Math.abs(b.y - e.y) < 3;

/** Abre a janela de uma estação: usa uma próxima ou põe a que está no inventário. */
async function abrirEstacao(ctx: Contexto, qual: Estacao): Promise<{ onde: Pos; pus: boolean }> {
	const ocupadas = fornadas(ctx);
	const deOutros = ctx.equipe?.alheias();
	const livre = (dimensao: string, p: Pos) => qual !== "furnace" || !(deOutros?.has(reservaDaEstacao(dimensao, p)) ?? false);
	const levo = qual === "crafting_table" && ((await tenho(ctx)).get(qual) ?? 0) > 0;
	for (let tentativa = 0; tentativa < 3; tentativa++) {
		const e = await ctx.corpo.estado();
		const perto = (await ctx.corpo.varrer(2, [qual], 8)).achados.filter((b) => (levo ? bancadaAoPe(b, e) : distancia(b, e) < 24) && !ocupadas.some((f) => mesmaFornalha(f.onde, b)) && !intocavel(ctx, e.dimensao, b) && livre(e.dimensao, b))[0];
		let onde: Pos | undefined = perto;
		let pus = false;
		if (onde && distancia(olhos(e), centro(onde)) > ALCANCE - 0.3) {
			try {
				await irPara(ctx, centro(onde), { alcance: 2.4, prazo: 40 });
			} catch (x) {
				if (!(x instanceof Falha)) throw x;
				onde = undefined;
			}
		}
		if (!onde) {
			// As que ele lembrava por aqui já não existem ou estão ocupadas: contar com elas faria o plano pular a fabricação.
			for (const l of estacoes(ctx, e.dimensao)) if (l.chave === qual && distancia(l, e) < 24 && !ocupadas.some((f) => mesmaFornalha(f.onde, l))) ctx.memoria.esquecer(l.id);
			onde = await colocarPerto(ctx, qual);
			pus = true;
			marcarMeu(ctx, onde, true);
		}
		await ctx.corpo.fechar();
		await ctx.corpo.olhar(centro(onde));
		await ctx.corpo.abrir(onde);
		if (await esperarAte(ctx, 2000, async () => (await ctx.corpo.janela()).tipo === JANELA[qual])) {
			// Fica comigo até eu buscar o que pus no fogo.
			if (qual === "furnace") ctx.equipe?.pegar(reservaDaEstacao(e.dimensao, onde));
			return { onde, pus };
		}
	}
	throw new Falha(`não consegui abrir ${qual}`);
}

/** A bancada que ele pôs e ainda não recolheu: com a mão ela leva 4 s para sair, e o próximo passo costuma usá-la também. */
const posta = new WeakMap<object, Pos & { dimensao: string }>();
/** Trabalhando a esta distância dela, ela fica. */
const PERTO_DA_BANCADA = 8;
const ALCANCE_DA_VOLTA = 16;

/** Vai sair de perto da bancada que pôs, ou erguer algo ali: leva junto. Com monstro por perto, ela que fique. */
export async function levarBancada(ctx: Contexto, destino: Pos | Caixa): Promise<void> {
	const b = posta.get(ctx.memoria);
	if (!b || ("min" in destino ? !dentroDe(destino, b, 2) : noPlano(destino, b) <= PERTO_DA_BANCADA && Math.abs(destino.y - b.y) <= PERTO_DA_BANCADA)) return;
	const e = await ctx.corpo.estado();
	posta.delete(ctx.memoria);
	const naMao = distancia(olhos(e), centro(b)) <= ALCANCE - 0.3;
	// Fora da vila, com madeira para outra, voltar por ela custa mais que as quatro tábuas.
	const vale = async () => naMao || (ctx.equipe?.terras ?? []).some((c) => c.dimensao === b.dimensao && dentroDe(c, b, 8))
		|| [...await tenho(ctx)].reduce((s, [i, n]) => s + (i.endsWith("_planks") ? n : /_(?:log|stem)$/.test(i) ? n * 4 : 0), 0) < 8;
	if (e.dimensao !== b.dimensao || distancia(e, b) > ALCANCE_DA_VOLTA || !(await vale()) || (await ctx.corpo.entidades(12, ["hostile"])).length > 0) return void ctx.registrar(`deixei a bancada em ${texto(b)}`);
	try {
		if (!naMao) await irPara(ctx, centro(b), { alcance: 2.4, prazo: 15 });
		await recolher(ctx, b, "crafting_table");
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
	}
}

/** Leva embora o que ele mesmo pôs no caminho, como a bancada, para usar no próximo lugar. */
export async function recolher(ctx: Contexto, onde: Pos, item: string): Promise<void> {
	const conta = async () => (await tenho(ctx)).get(item) ?? 0;
	const antes = await conta();
	await arrumarBarra(ctx);
	let [posto] = await ctx.corpo.blocos([onde], true);
	if (posto?.id === item && posto.soltaItem === false && await refazerPicareta(ctx)) [posto] = await ctx.corpo.blocos([onde], true);
	if (posto?.id === item && posto.soltaItem === false) {
		// Com a mão, a fornalha leva 17 segundos para quebrar e não solta nada. De pé, ainda serve.
		ctx.registrar(`sem picareta: deixo ${item} de pé em ${texto(onde)}`);
		return;
	}
	// Com a mochila cheia, o que solta fica no chão.
	if (antes === 0) await abrirEspaco(ctx, 1);
	if (!cabeNaMochila(await ctx.corpo.inventario(), item)) await abrirVaga(ctx, item, []).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
	if (!(await quebrar(ctx, onde))) return;
	marcarMeu(ctx, onde, false);
	const { dimensao } = await ctx.corpo.estado();
	for (const l of ctx.memoria.todos("estacao", dimensao)) if (mesmaFornalha(l, onde)) ctx.memoria.esquecer(l.id);
	const veio = async () => await conta() > antes;
	// Quem mira o item ainda no ar vai para onde ele não está mais: espera cair e, se preciso, tenta de novo.
	for (let i = 0; i < 3 && !(await esperarAte(ctx, 700, veio)); i++) await apanhar(ctx, item, 7);
	// O jogo às vezes desfaz a quebra: o bloco sumiu só na tela dele e voltou.
	if (!(await veio()) && (await ctx.corpo.blocos([onde]))[0]?.id === item && await quebrar(ctx, onde)) {
		for (let i = 0; i < 2 && !(await esperarAte(ctx, 700, veio)); i++) await apanhar(ctx, item, 7);
	}
	if (!(await veio())) ctx.registrar(`deixei ${item} para trás em ${texto(onde)}, com ${(await ctx.corpo.inventario()).length} de 36 espaços ocupados`);
}

/** Onde cada espaço do inventário aparece na janela aberta. */
export function espacoNaJanela(j: Pick<Janela, "aberta" | "tipo" | "tamanho">, espaco: number): number {
	if (!j.aberta) return espaco < 9 ? 36 + espaco : espaco;
	return j.tamanho + (espaco < 9 ? 27 + espaco : espaco - 9);
}

const mesmoItem = (pilhas: readonly Pilha[], item: string) =>
	pilhas.filter((p) => p.item === item).sort((a, b) => b.quantidade - a.quantidade);

/** O resultado terá onde ficar, contando as pilhas que a própria receita esvazia? */
export function cabeOResultado(pilhas: readonly Pilha[], receita: Pick<Receita, "resultado" | "quantidade">, escolha: readonly (string | null)[], vezes: number): boolean {
	const gasto = new Map<string, number>();
	for (const i of escolha) if (i) gasto.set(i, (gasto.get(i) ?? 0) + vezes);
	let livres = 36 - pilhas.length;
	for (const [item, n] of gasto) {
		let falta = n;
		// Na mesma ordem em que ele as pega.
		for (const p of mesmoItem(pilhas, item)) if ((falta -= p.quantidade) >= 0) livres++;
	}
	const maximo = maxPilha(receita.resultado);
	const sobra = pilhas.filter((p) => p.item === receita.resultado).reduce((s, p) => s + Math.max(0, maximo - p.quantidade), 0);
	return livres * maximo + sobra >= vezes * receita.quantidade;
}

/** Ferramenta, armadura, metal, pedra preciosa, cama, balde: isto não se larga por falta de lugar. */
const VALE = /iron|gold|diamond|emerald|netherite|lapis|redstone|quartz|amethyst|ender|blaze|enchanted|potion|_bed$|bucket|^(?:shield|bow|crossbow|trident|shears|saddle|name_tag|flint_and_steel|chest|furnace|crafting_table)$|_(?:pickaxe|axe|shovel|hoe|sword|helmet|chestplate|leggings|boots)$/;
const DE_USO = /^(?:torch|coal|charcoal|wheat)$/;
const DE_CONSTRUIR = /_(?:log|stem|wood|planks|stairs|slab|fence|door|trapdoor|wool)$|stone|glass|dirt|brick/;

/** O que faz menos falta, quando nada na mochila é lixo. */
function menosFaz(ctx: Contexto, pilhas: readonly Pilha[], poupar: readonly string[]): Pilha | undefined {
	const nota = (p: Pilha) => (ctx.separado?.has(p.item) ? 3 : DE_USO.test(p.item) ? 2 : DE_CONSTRUIR.test(p.item) ? 1 : 0);
	return pilhas.filter((p) => !poupar.includes(p.item) && !VALE.test(p.item) && !(p.item in COMIDAS) && p.espaco !== BARRA.blocos).sort((a, b) => nota(a) - nota(b) || a.quantidade - b.quantidade)[0];
}

/** Abre um lugar para `item` numa mochila cheia só do que serve: veste a armadura que carrega e, se não bastar, larga o que faz menos falta. Dos baús, `abrirEspaco` já cuidou. */
async function abrirVaga(ctx: Contexto, item: string, poupar: readonly string[]): Promise<void> {
	const cheia = async () => !cabeNaMochila(await ctx.corpo.inventario(), item);
	await ctx.corpo.fechar();
	if (await vestir(ctx) && !(await cheia())) return;
	const larga = menosFaz(ctx, await ctx.corpo.inventario(), [...poupar, item]);
	if (!larga) throw new Falha(`a mochila está cheia: não coube ${item}`);
	ctx.registrar(`mochila cheia do que serve: deixo ${larga.quantidade} ${larga.item} para caber ${item}`);
	await ctx.corpo.largar(larga.espaco);
	await esperarAte(ctx, 1000, async () => !(await cheia()));
}

export async function fabricar(ctx: Contexto, p: Extract<Passo, { tipo: "fabricar" }>): Promise<void> {
	const { receita } = p;
	const quantos = async () => (await tenho(ctx)).get(receita.resultado) ?? 0;
	const alvo = await quantos() + p.vezes * receita.quantidade;
	const usa = p.escolha.filter((i) => i !== null);
	let estacao: { onde: Pos; pus: boolean } | undefined;
	const abrir = async () => {
		if (!p.mesa) return ctx.corpo.fechar();
		// Um golpe ou outro reflexo fecha a janela; na grade da mochila a receita sairia torta.
		if ((await ctx.corpo.janela()).tipo === JANELA.crafting_table) return;
		const { onde, pus } = await abrirEstacao(ctx, "crafting_table");
		estacao = { onde, pus: pus || (estacao?.pus === true && mesmaFornalha(estacao.onde, onde)) };
	};
	let motivo: Falha | undefined;
	try {
		// O que importa é o que chegou à mochila: uma leva que se perde é refeita daqui mesmo.
		for (let perdidas = 0, tem = await quantos(); tem < alvo && perdidas < 3; ) {
			const vezes = Math.min(Math.ceil((alvo - tem) / receita.quantidade), 64, Math.max(1, Math.floor(64 / receita.quantidade)));
			await abrir();
			// A bancada posta já deixou um lugar.
			if (!cabeOResultado(await ctx.corpo.inventario(), receita, p.escolha, vezes)) {
				await abrirVaga(ctx, receita.resultado, usa);
				await abrir();
			}
			motivo = await montarGrade(ctx, receita, p.escolha, vezes).then(() => undefined, (x: unknown) => { if (x instanceof Falha) return x; throw x; });
			const espero = tem + vezes * receita.quantidade;
			if (!(await esperarAte(ctx, 1500, async () => (tem = await quantos()) >= espero))) perdidas++;
		}
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		motivo = x;
	} finally {
		await ctx.corpo.fechar();
	}
	// Bancada é barata e leve: vai junto quando ele sair dali, a menos que já estivesse posta.
	if (estacao?.pus) {
		const { dimensao } = await ctx.corpo.estado();
		posta.set(ctx.memoria, { ...estacao.onde, dimensao });
		ctx.memoria.lembrar({ tipo: "estacao", chave: "crafting_table", dimensao, x: estacao.onde.x, y: estacao.onde.y, z: estacao.onde.z });
	}
	if (await quantos() < alvo) throw motivo ?? new Falha((await ctx.corpo.inventario()).length >= 36 ? `a mochila está cheia: não coube ${receita.resultado}` : `a bancada não entregou ${receita.resultado}`);
	ctx.registrar(`fiz ${p.vezes * receita.quantidade} ${receita.resultado}`);
	await arrumarBarra(ctx);
}

/** Quanto se espera pela resposta de um servidor lento. */
const RESPOSTA_MS = 3000;

/** Distribui os itens na grade como um jogador faria, o que dispensa ter a receita desbloqueada. */
async function montarGrade(ctx: Contexto, r: Receita, escolha: readonly (string | null)[], vezes: number): Promise<void> {
	const c = ctx.corpo;
	const j = await c.janela();
	const colunas = j.aberta ? 3 : 2;
	const lugar = (i: number) => 1 + Math.floor(i / r.largura) * colunas + (i % r.largura);
	const naGrade = async () => (await c.janela()).itens.filter((s) => s.espaco <= colunas * colunas);
	/** O que ficou na grade volta para a mochila. */
	const esvaziar = async () => { for (const s of await naGrade()) if (s.espaco >= 1) await c.clicar(s.espaco, "mover"); };
	const vazia = async () => (await naGrade()).length === 0;
	if (!(await vazia())) {
		await esvaziar();
		await esperarAte(ctx, RESPOSTA_MS, vazia);
	}
	const porItem = new Map<string, number[]>();
	escolha.forEach((item, i) => { if (item) porItem.set(item, [...(porItem.get(item) ?? []), lugar(i)]); });

	for (const [item, lugares] of porItem) {
		const falta = new Map(lugares.map((l) => [l, vezes]));
		while (falta.size > 0) {
			const pilha = mesmoItem(await c.inventario(), item)[0];
			if (!pilha) {
				await esvaziar();
				throw new Falha(`faltou ${item} para ${r.id}`);
			}
			const origem = espacoNaJanela(j, pilha.espaco);
			await c.clicar(origem, "pegar");
			let naMao = pilha.quantidade;
			if (falta.size === 1 && naMao <= [...falta.values()][0]!) {
				const [l, n] = [...falta][0]!;
				await c.clicar(l, "pegar");
				if (n - naMao <= 0) falta.delete(l);
				else falta.set(l, n - naMao);
				naMao = 0;
			}
			while (naMao > 0 && falta.size > 0) {
				for (const [l, n] of [...falta]) {
					if (naMao === 0) break;
					await c.clicar(l, "pegar", 1);
					naMao--;
					if (n === 1) falta.delete(l);
					else falta.set(l, n - 1);
				}
			}
			if (naMao > 0) await c.clicar(origem, "pegar");
			await ctx.respirar(10);
		}
	}
	const pronto = await esperarAte(ctx, 1500, async () => (await naGrade()).some((s) => s.espaco === 0 && s.item === r.resultado));
	if (pronto) await c.clicar(0, "mover");
	await ctx.respirar(100);
	// O jogo dele desconta uma vez só e espera o servidor fazer o resto. Mexer antes disso é mexer em item que já não
	// está lá: a leva seguinte pegaria da mochila tábuas que o servidor já gastou.
	if (pronto) await esperarAte(ctx, RESPOSTA_MS, vazia);
	// Em caso de erro, nada se perde.
	await esvaziar();
	if (!pronto) throw new Falha(`a receita ${r.id} não foi aceita`);
}

/** Bolas de neve empilham de 16 em 16; quatro viram um bloco, que empilha até 64. */
export async function compactarNeve(ctx: Contexto): Promise<void> {
	const pilhas = await ctx.corpo.inventario();
	const vezes = Math.min(16, Math.floor((contar(pilhas).get("snowball") ?? 0) / 4));
	const receita = ctx.jogo.receitasDe("snow_block").find((r) => r.cabeNoInventario);
	if (pilhas.length < 30 || vezes < 8 || !receita || ctx.separado?.has("snowball")) return;
	await fabricar(ctx, { tipo: "fabricar", receita, vezes, escolha: receita.grade.map((g) => g?.[0] ?? null), mesa: false });
	ctx.registrar(`juntei ${vezes * 4} bolas de neve em ${vezes} blocos`);
}

const PERTO_DO_FOGO = 24;

/** Até aqui, uma fornalha só. Com mais, a segunda se paga: o tempo cai pela metade e ela custa oito pedras. */
export const CABE_EM_UMA = 16;

/** Quantos ainda valem a pena pôr nesta fornada, em vez de abrir outra. */
export const vagasNoFogo = (f: Fornada, e: Pos & { dimensao: string }) =>
	(f.falhas > 0 || f.dimensao !== e.dimensao || distancia(f.onde, e) >= PERTO_DO_FOGO ? 0 : Math.max(0, CABE_EM_UMA - f.quantidade));

/** Vai até a fornalha e abre a janela dela. */
async function abrirFornalha(ctx: Contexto, onde: Pos): Promise<void> {
	const c = ctx.corpo;
	const e = await c.estado();
	if (distancia(olhos(e), centro(onde)) > ALCANCE - 0.3) await irPara(ctx, centro(onde), { alcance: 2.4, prazo: 60 + distancia(e, onde) });
	if ((await c.blocos([onde]))[0]?.id !== "furnace") throw new FornalhaSumiu("a fornalha não está mais lá");
	await c.fechar();
	await c.olhar(centro(onde));
	await c.abrir(onde);
	if (!(await esperarAte(ctx, 2000, async () => (await c.janela()).tipo === "furnace"))) throw new Falha("a fornalha não abriu");
	await ctx.respirar(150);
}
class FornalhaSumiu extends Falha {}

/** Abre a fornalha que já está no fogo com o mesmo item. `undefined` se não há, ou se não deu para usar. */
async function abrirMesmoFogo(ctx: Contexto, p: Extract<Passo, { tipo: "fundir" }>): Promise<Fornada | undefined> {
	const e = await ctx.corpo.estado();
	const f = fornadas(ctx).find((x) => x.item === p.receita.resultado && vagasNoFogo(x, e) >= p.vezes);
	if (!f) return undefined;
	try {
		await abrirFornalha(ctx, f.onde);
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		return undefined;
	}
	const { itens } = await ctx.corpo.janela();
	const no = (espaco: number) => itens.find((s) => s.espaco === espaco)?.item;
	if ((no(0) ?? p.entrada) !== p.entrada || (no(2) ?? p.receita.resultado) !== p.receita.resultado) {
		await ctx.corpo.fechar();
		return undefined;
	}
	// Lenha diferente não se mistura: a de antes volta para a mochila.
	if ((no(1) ?? p.combustivel) !== p.combustivel) await ctx.corpo.clicar(1, "mover");
	return f;
}

/** Com pedra na mochila, a fornalha a mais leva um segundo, e doze ferros esperam um minuto em vez de dois. */
const POR_FORNALHA = 6;
const MAX_FORNALHAS = 3;
const PEDRAS_DA_FORNALHA = 8;

/** Em quantas partes acesas ao mesmo tempo, com as fornalhas, a pedra e a lenha que já estão na mochila. */
export function repartir(p: Pick<Extract<Passo, { tipo: "fundir" }>, "vezes" | "combustivel" | "quantidadeCombustivel">, tem: ReadonlyMap<string, number>): number[] {
	const n = (i: string) => tem.get(i) ?? 0;
	const outras = Math.max(0, n("furnace") - 1) + Math.floor(n("cobblestone") / PEDRAS_DA_FORNALHA);
	for (let fornos = Math.min(MAX_FORNALHAS, Math.ceil(p.vezes / POR_FORNALHA), 1 + outras); fornos > 1; fornos--) {
		const partes = Array.from({ length: fornos }, (_, i) => Math.floor((p.vezes + fornos - 1 - i) / fornos));
		if (partes.reduce((s, v) => s + Math.ceil(p.quantidadeCombustivel * v / p.vezes), 0) <= n(p.combustivel)) return partes;
	}
	return [p.vezes];
}

/** Carrega as fornalhas, anota quando ficam prontas e deixa o corpo livre. */
export async function fundir(ctx: Contexto, p: Extract<Passo, { tipo: "fundir" }>): Promise<void> {
	const partes = repartir(p, await tenho(ctx));
	for (const [i, vezes] of partes.entries()) {
		if (i > 0 && ((await tenho(ctx)).get("furnace") ?? 0) === 0 && !(await fazerComOQueTem(ctx, "furnace"))) return;
		await carregar(ctx, { ...p, vezes, quantidadeCombustivel: Math.ceil(p.quantidadeCombustivel * vezes / p.vezes) }, i > 0);
	}
}

async function carregar(ctx: Contexto, p: Extract<Passo, { tipo: "fundir" }>, outra: boolean): Promise<void> {
	const c = ctx.corpo;
	const junto = outra ? undefined : await abrirMesmoFogo(ctx, p);
	const { onde, pus } = junto ?? await abrirEstacao(ctx, "furnace");
	const por = async (espaco: number, item: string, quantidade: number) => {
		const j = await c.janela();
		for (let falta = quantidade; falta > 0; ) {
			const pilha = mesmoItem(await c.inventario(), item)[0];
			if (!pilha) return;
			const origem = espacoNaJanela(j, pilha.espaco);
			await c.clicar(origem, "pegar");
			const n = Math.min(falta, pilha.quantidade);
			if (n === pilha.quantidade) await c.clicar(espaco, "pegar");
			else {
				for (let i = 0; i < n; i++) await c.clicar(espaco, "pegar", 1);
				await c.clicar(origem, "pegar");
			}
			falta -= n;
		}
	};
	// Muita coisa: metade aqui. O planejador vê que falta o resto e abre a outra.
	const dividir = p.vezes > CABE_EM_UMA && !fornadas(ctx).some((x) => x.item === p.receita.resultado);
	const vezes = dividir ? Math.ceil(p.vezes / 2) : p.vezes;
	await por(0, p.entrada, vezes);
	await por(1, p.combustivel, Math.ceil(p.quantidadeCombustivel * vezes / p.vezes));
	await ctx.respirar(150);
	const j = await c.janela();
	const no = (espaco: number) => j.itens.find((s) => s.espaco === espaco)?.quantidade ?? 0;
	const quantidade = no(0) + no(2);
	await c.fechar();
	if (quantidade === 0) {
		if (pus && !junto) await recolher(ctx, onde, "furnace");
		throw new Falha(`a fornalha não aceitou ${p.entrada}`);
	}
	const { dimensao } = await c.estado();
	const f: Fornada = { onde: { x: onde.x, y: onde.y, z: onde.z }, dimensao, item: p.receita.resultado, quantidade, faltaMs: no(0) * MS_POR_ITEM + 500, pus, falhas: 0 };
	salvarFornadas(ctx, [...fornadas(ctx).filter((x) => !mesmaFornalha(x.onde, f.onde)), f]);
	ctx.registrar(`${junto ? "juntei" : "deixei"} ${vezes} ${p.entrada} no fogo em ${texto(onde)}; pronto em ${Math.round(f.faltaMs / 1000)} s`);
}

/** Volta à fornalha, espera o que faltar e traz tudo. */
export async function buscarFornada(ctx: Contexto, f: Fornada): Promise<void> {
	const c = ctx.corpo;
	const largar = () => {
		salvarFornadas(ctx, fornadas(ctx).filter((x) => !mesmaFornalha(x.onde, f.onde)));
		ctx.equipe?.soltar(reservaDaEstacao(f.dimensao, f.onde));
	};
	const abrir = async () => {
		try {
			await abrirFornalha(ctx, f.onde);
		} catch (x) {
			if (x instanceof FornalhaSumiu) largar();
			throw x;
		}
	};
	try {
		await abrir();
		for (let ultimo = -1, mudou = Date.now(); ; await ctx.respirar(400)) {
			// Um reflexo pode ter fechado a janela.
			if ((await c.janela()).tipo !== "furnace") await abrir();
			const { itens } = await c.janela();
			const cru = itens.find((s) => s.espaco === 0)?.quantidade ?? 0;
			if (cru !== ultimo) {
				ultimo = cru;
				mudou = Date.now();
			}
			if (cru === 0 || Date.now() - mudou > 14_000) break;
		}
		for (const espaco of [2, 0, 1]) if ((await c.janela()).itens.some((s) => s.espaco === espaco)) await c.clicar(espaco, "mover");
		await ctx.respirar(200);
		await c.fechar();
	} catch (x) {
		if (!(x instanceof Falha)) throw x;
		const lista = fornadas(ctx);
		const esta = lista.find((y) => mesmaFornalha(y.onde, f.onde));
		if (esta && ++esta.falhas >= 3) largar();
		else if (esta) salvarFornadas(ctx, lista);
		throw x;
	}
	largar();
	ctx.registrar(`busquei a fornada de ${f.item}`);
	if (f.pus) await recolher(ctx, f.onde, "furnace");
}

export { contar };
