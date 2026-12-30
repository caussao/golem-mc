import type { Bloco, Pos } from "@golem/corpo";
import { centro, chave, type Contexto, distancia, esperarAte, Falha, mais, noPlano, olhos, pes, texto } from "./contexto.ts";
import { espacoParaQuebrar, segurar, BLOCOS_COMUNS, tenho } from "./inventario.ts";
import { ALCANCE, apanhar, demoraParaQuebrar, quebrar, temBloco } from "./minerar.ts";
import { aguardarTrajeto, centralizar, irPara } from "./mover.ts";
import { intocavel } from "./protegidas.ts";

const TERRA = /dirt|grass_block|podzol|mud$|moss_block|mycelium|nylium/;
/** Do chão, ao lado do pé, a mão alcança até o sexto tronco. */
export const ALCANCA_DO_CHAO = 5;
/** Quantos blocos ele empilha, no máximo, para colher uma árvore. */
const MAIOR_PILHA = 12;

/** O tronco do pé: o mais baixo, plantado na terra e com mais troncos bem em cima dele. */
export async function peDaArvore(ctx: Pick<Contexto, "corpo">, troncos: readonly Pos[]): Promise<Pos | undefined> {
	const emCima = (b: Pos) => troncos.filter((t) => t.x === b.x && t.z === b.z).length;
	const baixo = Math.min(...troncos.map((t) => t.y));
	const pes = troncos.filter((t) => t.y <= baixo + 1);
	const chao = await ctx.corpo.blocos(pes.map((t) => mais(t, 0, -1, 0)));
	return pes.filter((_, i) => TERRA.test(chao[i]!.id)).sort((a, b) => emCima(b) - emCima(a))[0];
}

/**
 * Quebra vários blocos em fila, sem sair do lugar. O jogo já segura 5 tiques entre um bloco e outro; aqui, cada ida e volta a
 * mais custaria outro tanto. Só tira o que `serve`. Devolve os que ficaram.
 */
export async function quebrarSeguidos(ctx: Contexto, alvos: readonly Pos[], serve: (id: string) => boolean): Promise<Pos[]> {
	const { corpo } = ctx;
	if (alvos.length === 0) return [];
	const [e, pilhas] = await Promise.all([corpo.estado(), corpo.inventario()]);
	const ficaram: Pos[] = [];
	if (e.naAgua) {
		// Na água há que firmar o pé e contar outro tempo.
		for (const b of await corpo.blocos(alvos)) if (serve(b.id) && !(await quebrar(ctx, b))) ficaram.push(b);
		return ficaram;
	}
	let naMao = e.espaco;
	let b: Bloco | undefined = (await corpo.blocos([alvos[0]!], true))[0];
	for (let i = 0; i < alvos.length; i++) {
		const proximo = alvos[i + 1];
		const atual: Bloco | undefined = b;
		const bater = async () => {
			const espaco = espacoParaQuebrar(ctx, pilhas, atual!) ?? naMao;
			if (espaco !== naMao) await corpo.selecionar(naMao = espaco);
			// O mod quebra sem precisar da mira: os dois pedidos cabem no mesmo quadro.
			await Promise.all([corpo.olhar(centro(atual!)), corpo.quebrar(atual!)]);
		};
		if (!atual?.carregado || atual.ar || !serve(atual.id) || atual.dureza < 0 || intocavel(ctx, e.dimensao, atual)) {
			if (atual && serve(atual.id)) ficaram.push(alvos[i]!);
			b = proximo && (await corpo.blocos([proximo], true))[0];
			continue;
		}
		await bater();
		const fim = Date.now() + 2_500 + demoraParaQuebrar(atual, pilhas.find((p) => p.espaco === naMao)?.item, e) * 2_500;
		let caiu = false;
		while (!caiu && Date.now() < fim) {
			if (await ctx.respirar(40)) {
				// Um susto tirou a mão do serviço, e talvez ele do lugar.
				const agora = await corpo.estado();
				if (distancia(olhos(agora), centro(atual)) > ALCANCE + 0.9) return [...ficaram, ...alvos.slice(i)];
				naMao = agora.espaco;
				await bater();
			}
			// O seguinte vem junto: assim ele começa no mesmo instante em que este cai, e com a ferramenta que ainda houver.
			const [visto, depois] = await corpo.blocos(proximo ? [atual, proximo] : [atual], true);
			caiu = visto !== undefined && visto.id !== atual.id;
			b = depois;
		}
		if (caiu) continue;
		await corpo.pararDeQuebrar();
		ficaram.push(alvos[i]!);
		if (ficaram.length >= 3) return [...ficaram, ...alvos.slice(i + 1)];
	}
	return ficaram;
}

/** Quanto tempo ele insiste em cada bloco da pilha. */
const POR_DEGRAU_MS = 3_000;
/**
 * Sobe `quantos` blocos empilhando sob os pés, com o pulo preso do começo ao fim: parar em cada um dobrava o tempo. O
 * navegador só sabe empilhar terra e pedra; aqui serve qualquer um. Devolve quantos subiu.
 */
export async function empilhar(ctx: Contexto, quantos: number, blocos: readonly string[]): Promise<number> {
	const { corpo } = ctx;
	const p = pes(await corpo.estado());
	// O corpo inteiro passa por estas células, e o pulo encosta na de cima.
	const teto = (await corpo.blocos(Array.from({ length: quantos }, (_, i) => mais(p, 0, i + 2, 0)))).filter((b) => b.altura > 0);
	if (teto.length > 0) await quebrarSeguidos(ctx, teto, () => true);
	await centralizar(ctx, p);
	const naMao = async () => {
		const tem = await tenho(ctx);
		const item = [...BLOCOS_COMUNS, ...blocos].find((i) => (tem.get(i) ?? 0) > 0);
		if (item) await segurar(ctx, item);
		return item && { item, resta: tem.get(item)! };
	};
	let mao = await naMao();
	if (!mao) return 0;
	let subiu = 0;
	let posto = false;
	let desde = Date.now();
	await corpo.teclas({ pular: true });
	try {
		while (subiu < quantos && mao && Date.now() - desde < POR_DEGRAU_MS) {
			const e = await corpo.estado();
			if (noPlano(e, centro(p)) > 0.8) break;
			const alto = e.y - p.y - subiu;
			if (posto && (alto > 2.05 || (e.noChao && alto > 0.95))) {
				subiu++;
				posto = false;
				desde = Date.now();
				if (--mao.resta === 0) mao = await naMao();
				continue;
			}
			// O servidor às vezes recusa o bloco posto no meio do pulo, e ele cai de volta: põe outra vez.
			if (posto && e.noChao && alto < 0.5) posto = false;
			// O servidor vê o pulo com atraso: perto do ponto mais alto (1,25), ele já tirou os pés dali.
			if (!posto && alto >= 1.1) posto = (await corpo.colocar(mais(p, 0, subiu, 0), /_(log|stem)$/.test(mao.item) ? `${mao.item}[axis=y]` : mao.item)).aceito;
			else await ctx.respirar(30);
		}
	} finally {
		await corpo.teclas({});
	}
	await esperarAte(ctx, 1_500, async () => (await corpo.estado()).noChao);
	return Math.max(0, pes(await corpo.estado()).y - p.y);
}

/** Cava o bloco sob os pés e cai um. */
async function descerUm(ctx: Contexto): Promise<boolean> {
	const p = pes(await ctx.corpo.estado());
	if (!(await quebrar(ctx, mais(p, 0, -1, 0)))) return false;
	return esperarAte(ctx, 1_500, async () => {
		const e = await ctx.corpo.estado();
		return e.noChao && pes(e).y < p.y;
	});
}

/** Subindo isto além do primeiro que alcança, ele ainda alcança os que ficaram na altura dos pés. */
const FAIXA = 3;

/** Quantos blocos falta subir, com os pés em `pe`, para alcançar este. `undefined`: longe demais para o lado. */
export function quantoSubir(pe: Pos, alvo: Pos): number | undefined {
	const lado = noPlano(centro(alvo), centro(pe));
	if (lado > ALCANCE - 0.2) return undefined;
	return Math.max(0, Math.ceil(alvo.y + 0.5 - Math.sqrt((ALCANCE - 0.05) ** 2 - lado ** 2) - (pe.y + 1.62)));
}

/**
 * Colhe uma árvore de um lugar só. Do chão tira tudo o que alcança; se sobrar algo no alto, o tronco do pé fica como
 * base e ele sobe empilhando em cima dela, com terra ou com os próprios troncos, e leva a pilha e a base na volta.
 * Sem `base`, sobe do chão de onde está. Devolve o que ficou de pé: os galhos longe demais para o lado.
 */
export async function colherDoAlto(ctx: Contexto, troncos: readonly Pos[], blocos: readonly string[], base?: Pos, catar: Parameters<typeof apanhar>[1] = (id) => blocos.includes(id)): Promise<Pos[]> {
	const { corpo } = ctx;
	const serve = (id: string) => blocos.includes(id);
	// Quem veio pelas folhas quer a muda que parou em cima delas.
	const caiu = (id = "") => serve(id) || (id.endsWith("_sapling") && blocos.some((b) => b.endsWith("_leaves")));
	const restam = new Map(troncos.filter((t) => !base || chave(t) !== chave(base)).map((t) => [chave(t), t]));
	const quebrarAoAlcance = async (tambem: readonly Pos[] = []) => {
		const e = await corpo.estado();
		const perto = [...restam.values()].filter((t) => distancia(olhos(e), centro(t)) <= ALCANCE).sort((a, b) => a.y - b.y || noPlano(a, e) - noPlano(b, e));
		await quebrarSeguidos(ctx, [...perto, ...tambem], serve);
		for (const t of perto) restam.delete(chave(t));
	};
	/** O que caiu de volta porque o servidor recusou, ou o que a mão não alcançou. */
	const dePe = async () => (await emPartes(ctx, base ? [...troncos, base] : troncos)).filter((b) => serve(b.id));
	const recolher = async () => {
		await apanhar(ctx, catar, 7);
		return dePe();
	};
	let emCima = true;
	if (base) {
		await irPara(ctx, { ...centro(base), y: base.y }, { alcance: 1.2, prazo: 150 });
		await quebrarAoAlcance();
		const deCima = [...restam.values()].some((t) => quantoSubir(mais(base, 0, 1, 0), t) !== undefined);
		if (!deCima) {
			// Nada mais lá em cima: o pé sai do chão mesmo.
			await quebrarSeguidos(ctx, [base], serve);
			return recolher();
		}
		// O que caiu até aqui pode ser a pilha.
		const precisa = Math.max(...[...restam.values()].map((t) => quantoSubir(mais(base, 0, 1, 0), t) ?? 0));
		if (precisa > 0 && await degraus(ctx, blocos) < precisa) await apanhar(ctx, undefined, 4);
		emCima = await subirNoPe(ctx, mais(base, 0, 1, 0));
		if (!emCima) {
			// Largar o topo para buscar galho por galho custava quarenta segundos: tira o pé e sobe do lugar dele.
			await quebrarSeguidos(ctx, [base], serve);
			await irPara(ctx, { ...centro(base), y: base.y }, { alcance: 0.6, prazo: 10 });
			const p = pes(await corpo.estado());
			if (p.x !== base.x || p.z !== base.z || p.y !== base.y) throw new Falha(`não consegui subir no pé da árvore em ${texto(base)}: estou em ${texto(p)}`);
		}
	}
	const coluna = base ? mais(base, 0, emCima ? 1 : 0, 0) : pes(await corpo.estado());
	/** O que ficou em cima das folhas só cai quando a folha sai de baixo. */
	const emFolhas = async () => {
		const altos = (await corpo.entidades(8, ["item"])).filter((x) => x.y > coluna.y + 1 && caiu(x.item?.id)).map((x) => ({ x: Math.floor(x.x), y: Math.floor(x.y - 0.2), z: Math.floor(x.z) }));
		return altos.length === 0 ? [] : (await corpo.blocos(altos)).filter((b) => b.id.endsWith("_leaves"));
	};
	const derrubar = async () => {
		for (let i = 0; i < 12; i++) {
			const e = await corpo.estado();
			const folha = (await emFolhas()).find((b) => distancia(olhos(e), centro(b)) <= ALCANCE);
			if (!folha || !(await quebrar(ctx, folha))) return;
			await ctx.respirar(300);
		}
	};
	const naColuna = async () => {
		const p = pes(await corpo.estado());
		return p.x === coluna.x && p.z === coluna.z && p.y >= coluna.y ? p : undefined;
	};
	let subiu = 0;
	try {
		for (;;) {
			await quebrarAoAlcance();
			const p = await naColuna();
			const faltam = p ? [...restam.values()].map((t) => quantoSubir(p, t) ?? 0).filter((n) => n > 0) : [];
			if (faltam.length === 0 || subiu >= MAIOR_PILHA) break;
			// De uma vez até onde alcança o mais alto, sem passar dos de baixo: de lá de cima a mão não volta a eles.
			const quantos = Math.min(MAIOR_PILHA - subiu, Math.max(...faltam), Math.min(...faltam) + FAIXA);
			if (await degraus(ctx, blocos) === 0) {
				ctx.registrar("faltou bloco para subir mais na árvore");
				break;
			}
			const andou = await empilhar(ctx, quantos, blocos) || await empilhar(ctx, 1, blocos);
			if (andou === 0) {
				ctx.registrar(`não consegui subir mais na árvore, em ${texto(await corpo.estado())}`);
				break;
			}
			subiu += andou;
		}
	} finally {
		// Descer cavando a pilha: pular dela perderia os blocos e, do alto, machuca.
		let p = await naColuna();
		if (p && p.y > coluna.y && (await emFolhas()).length === 0) {
			// Sem nada a derrubar pelo caminho, vai de uma vez: ele cai um bloco enquanto o jogo se prepara para o próximo.
			const pilha = Array.from({ length: p.y - coluna.y }, (_, i) => mais(p!, 0, -1 - i, 0));
			await quebrarSeguidos(ctx, base ? [...pilha, base] : pilha, (id) => serve(id) || BLOCOS_COMUNS.includes(id));
			await esperarAte(ctx, 1_000, async () => (await corpo.estado()).noChao);
			p = await naColuna();
		}
		for (; p && p.y > coluna.y; p = await naColuna()) {
			await derrubar();
			if (!(await descerUm(ctx))) break;
		}
	}
	// Um bloco que o servidor aceitou tarde pode ter ficado na coluna, em cima do pé.
	const naTorre = Array.from({ length: subiu + 3 }, (_, i) => mais(coluna, 0, subiu + 2 - i, 0));
	const resto = [...await corpo.blocos(base ? [...naTorre, base] : naTorre)].filter((b) => serve(b.id) || (subiu > 0 && BLOCOS_COMUNS.includes(b.id)));
	if (resto.length > 0) await quebrarSeguidos(ctx, resto, (id) => serve(id) || BLOCOS_COMUNS.includes(id));
	return recolher();
}

/** Do chão para cima do tronco do pé. Mais alto na mesma coluna também serve: a descida leva o que houver embaixo. */
async function subirNoPe(ctx: Contexto, emCima: Pos): Promise<boolean> {
	const { corpo } = ctx;
	const la = async () => { const p = pes(await corpo.estado()); return p.x === emCima.x && p.z === emCima.z && p.y >= emCima.y; };
	for (let vez = 0; vez < 3; vez++) {
		if (await la()) return true;
		const p = pes(await corpo.estado());
		// No abeto as folhas descem quase ao chão: uma só, na altura da cabeça, fecha o pulo.
		const corpoTodo = [emCima, mais(emCima, 0, 1, 0), mais(p, 0, 2, 0), mais(p, 0, 1, 0)];
		await quebrarSeguidos(ctx, (await corpo.blocos(corpoTodo)).filter((b) => b.altura > 0), (id) => /_(leaves|log|stem)$/.test(id));
		if (await corpo.ir({ ...centro(emCima), y: emCima.y }, { alcance: 0.6, cavar: false, empilhar: false, segundos: 8 })) await aguardarTrajeto(ctx, 8);
		if (await la()) return true;
		const e = await corpo.estado();
		if (noPlano(e, centro(emCima)) > 1.8) continue;
		// A um passo dele, o navegador às vezes dá por feito: pula com as próprias pernas.
		await corpo.olhar({ ...centro(emCima), y: emCima.y + 1.6 });
		await corpo.teclas({ frente: true, pular: true });
		try {
			await esperarAte(ctx, 1_200, la);
		} finally {
			await corpo.teclas({});
		}
		await esperarAte(ctx, 600, async () => (await corpo.estado()).noChao);
	}
	return la();
}

/** A ponte recusa listas muito grandes. */
async function emPartes(ctx: Contexto, ps: readonly Pos[]): Promise<Bloco[]> {
	const saida: Bloco[] = [];
	for (let i = 0; i < ps.length; i += 200) saida.push(...await ctx.corpo.blocos(ps.slice(i, i + 200)));
	return saida;
}

/** Quantos blocos ele tem para empilhar. */
async function degraus(ctx: Contexto, blocos: readonly string[]): Promise<number> {
	const tem = await tenho(ctx);
	return [...BLOCOS_COMUNS, ...blocos].reduce((n, i) => n + (tem.get(i) ?? 0), 0);
}
