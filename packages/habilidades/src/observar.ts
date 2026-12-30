import type { Pos, Varredura } from "@golem/corpo";
import { metadePrincipal, outraMetade } from "@golem/construcao";
import type { NovoLugar } from "@golem/memoria";
import { chave, type Contexto, debaixoDagua, distancia, noPlano } from "./contexto.ts";
import { juntarNaMemoria } from "./guardar.ts";
import { anotarNoMapa, VE_BICHOS } from "./mapa.ts";
import { lembrarSuperficie } from "./mover.ts";

const MINERIOS = ["iron", "coal", "copper", "gold", "diamond", "redstone", "lapis", "emerald"].flatMap((m) => [`${m}_ore`, `deepslate_${m}_ore`]);
/** A ponte só conta minérios e troncos sozinha. O resto precisa ser pedido pelo nome. */
const PROCURADOS = [...MINERIOS, "sugar_cane", "pumpkin", "melon", "sweet_berry_bush", "bamboo", "clay", "bell"];
const LIMITE = 500;
const ESTACOES = new Set(["crafting_table", "furnace", "blast_furnace", "smoker", "smithing_table", "stonecutter", "anvil", "enchanting_table"]);
const ESTRUTURAS: Readonly<Record<string, string>> = {
	bell: "vila", spawner: "masmorra", trial_spawner: "camara_de_desafio", nether_portal: "portal_do_nether", end_portal_frame: "fortaleza",
};

/** Daqui se confere com os olhos se o que ele lembrava ainda está lá. */
const PERTO = 20;

/**
 * Sem raio-X, não aparecer na varredura não quer dizer que acabou. Só o que está perto e tem o lugar exato
 * é conferido, bloco por bloco. Devolve as lembranças que não valem mais.
 */
async function conferirLembrancas(ctx: Contexto, v: Varredura): Promise<{ acabou: number[]; sumiu: number[] }> {
	const { corpo, memoria } = ctx;
	const e = await corpo.estado();
	const tem = (p: { cx: number; cz: number }, id: string) => (v.pedacos.find((x) => x.cx === p.cx && x.cz === p.cz)?.contagem[id] ?? 0) > 0;
	const perto = v.pedacos.filter((p) => noPlano({ x: p.cx * 16 + 8, y: 0, z: p.cz * 16 + 8 }, e) < PERTO + 12);
	const recursos = perto.flatMap((p) => memoria.naCelula(v.dimensao, "recurso", `${p.cx},${p.cz}`).filter((l) => !l.esgotado && !tem(p, l.chave)));
	const lugares = [
		...recursos.map((l) => ({ l, blocos: ((l.dados.blocos ?? []) as [number, number, number][]).map(([x, y, z]) => ({ x, y, z })) })),
		...(["bau", "estacao"] as const).flatMap((t) => memoria.todos(t, v.dimensao)).map((l) => ({ l, blocos: [{ x: l.x, y: l.y, z: l.z }] })),
	].filter(({ l, blocos }) => distancia(l, e) <= PERTO && blocos.every((b) => distancia(b, e) <= PERTO)).slice(0, 60);
	const lidos = new Map<string, string>();
	const todos: Pos[] = lugares.flatMap((x) => x.blocos);
	for (let i = 0; i < todos.length; i += 200) for (const b of await corpo.blocos(todos.slice(i, i + 200))) if (b.carregado) lidos.set(chave(b), b.id);
	const foi = (tipo: "recurso" | "lugar") => lugares.filter(({ l, blocos }) => (l.tipo === "recurso") === (tipo === "recurso")
		// Árvore não tem o lugar exato guardado: estando no meio dela e sem ver nenhuma, acabou.
		&& (blocos.length === 0 || blocos.every((b) => {
			const id = lidos.get(chave(b));
			return id !== undefined && id !== l.chave && !(l.chave === "bed" && id.endsWith("_bed"));
		}))).map(({ l }) => l.id);
	return { acabou: foi("recurso"), sumiu: foi("lugar") };
}

/** A outra metade de cada baú duplo à vista, pelas duas: a varredura mostra dois baús, e é um só. */
async function metades(ctx: Contexto, v: Varredura): Promise<Map<string, Pos>> {
	const baus = v.pontos.filter((p) => p.recipiente && p.id.endsWith("chest")), r = new Map<string, Pos>();
	for (let i = 0; i < baus.length; i += 200) for (const b of await ctx.corpo.blocos(baus.slice(i, i + 200).map(({ x, y, z }) => ({ x, y, z })))) {
		const outra = b.carregado ? outraMetade(b, b.estado) : undefined;
		if (outra) r.set(chave(b), outra);
	}
	return r;
}

/** Olha em volta e atualiza a memória. Não usa IA nem para a tarefa em andamento. */
export async function observar(ctx: Contexto, raio = 5): Promise<Varredura> {
	const v = await ctx.corpo.varrer(raio, PROCURADOS, LIMITE);
	const todos = await ctx.corpo.entidades(VE_BICHOS, ["passive", "hostile"]), vivos = todos.filter((x) => !(x.distancia > 48));
	await anotarNoMapa(ctx, v, todos);
	const conferidas = v.parcial ? await conferirLembrancas(ctx, v) : undefined;
	const m = ctx.memoria;
	const duplos = await metades(ctx, v);
	const principal = (p: Pos) => { const outra = duplos.get(chave(p)); return !outra || chave(metadePrincipal(p, outra)) === chave(p); };
	if (duplos.size > 0) for (const l of m.todos("bau", v.dimensao)) if (!l.esgotado && !principal(l)) juntarNaMemoria(ctx, v.dimensao, metadePrincipal(l, duplos.get(chave(l))!), { x: l.x, y: l.y, z: l.z });
	/** Com raio-X ligado ninguém confere se dava para ver: só vale como visto o que ele mesmo pôs. */
	const origem = v.parcial ? "visto" as const : "raio-x" as const;
	const meus = new Set(m.guardado<string[]>("meus") ?? []);
	const truncado = v.achados.length >= LIMITE;
	const porPedaco = new Map<string, typeof v.achados>();
	for (const a of v.achados) {
		const c = `${Math.floor(a.x / 16)},${Math.floor(a.z / 16)}`;
		const lista = porPedaco.get(c);
		if (lista) lista.push(a);
		else porPedaco.set(c, [a]);
	}
	m.emLote(() => {
		for (const p of v.pedacos) {
			const celula = `${p.cx},${p.cz}`;
			const meio = { x: p.cx * 16 + 8, z: p.cz * 16 + 8 };
			if (p.y !== undefined) lembrarSuperficie(v.dimensao, p.cx, p.cz, p.y);
			if (p.bioma) {
				const regiao = `${Math.floor(p.cx / 4)},${Math.floor(p.cz / 4)}`;
				m.lembrar({ tipo: "bioma", chave: p.bioma, dimensao: v.dimensao, ...meio, y: p.y ?? 64, celula: regiao });
			}
			const achados = porPedaco.get(celula) ?? [];
			const contagem = new Map(Object.entries(p.contagem));
			for (const a of achados) if (!(a.id in p.contagem) && !(a.id in ESTRUTURAS)) contagem.set(a.id, (contagem.get(a.id) ?? 0) + 1);
			for (const [id, quantidade] of contagem) {
				const onde = achados.filter((a) => a.id === id);
				const ponto = onde[0] ?? { ...meio, y: p.y ?? 64 };
				m.lembrar({
					tipo: "recurso", chave: id, dimensao: v.dimensao, celula, x: ponto.x, y: ponto.y, z: ponto.z, quantidade,
					origem: v.parcial ? "visto" : id.endsWith("_ore") || (onde.length > 0 && !onde.some((a) => a.exposto)) ? "raio-x" : "visto",
					dados: { blocos: onde.slice(0, 6).map((a) => [a.x, a.y, a.z]), agua: debaixoDagua(v.dimensao, p) },
				});
			}
			// Lembrava de algo aqui e não está mais: alguém minerou. Fica marcado para não voltar à toa.
			if (!v.parcial) for (const antigo of m.naCelula(v.dimensao, "recurso", celula)) {
				if (antigo.esgotado || contagem.has(antigo.chave)) continue;
				const contado = antigo.chave.endsWith("_log") || antigo.chave.endsWith("_ore");
				if (contado || !truncado) m.esgotar(antigo.id);
			}
		}
		const vistos = new Set<string>();
		for (const p of v.pontos) {
			const l: Omit<NovoLugar, "tipo" | "chave"> = { dimensao: v.dimensao, x: p.x, y: p.y, z: p.z, origem: meus.has(chave(p)) ? "visto" : origem };
			vistos.add(`${p.x},${p.y},${p.z}`);
			if (ESTACOES.has(p.id) || p.id.endsWith("_bed")) m.lembrar({ ...l, tipo: "estacao", chave: p.id.endsWith("_bed") ? "bed" : p.id });
			else if (p.recipiente && principal(p)) m.lembrar({ ...l, tipo: "bau", chave: p.id, ...(p.id.endsWith("chest") ? { dados: { outra: duplos.get(chave(p)) ?? null } } : {}) });
			if (p.id === "spawner") m.lembrar({ ...l, tipo: "perigo", chave: "spawner" });
			const estrutura = ESTRUTURAS[p.id];
			if (estrutura) m.lembrar({ ...l, tipo: "estrutura", chave: estrutura, celula: `${Math.floor(p.x / 64)},${Math.floor(p.z / 64)}` });
		}
		for (const a of v.achados) {
			if (a.id === "bell") m.lembrar({ tipo: "estrutura", chave: "vila", dimensao: v.dimensao, x: a.x, y: a.y, z: a.z, origem, celula: `${Math.floor(a.x / 64)},${Math.floor(a.z / 64)}` });
		}
		const pedacos = new Set(v.pedacos.map((p) => `${p.cx},${p.cz}`));
		for (const id of conferidas?.acabou ?? []) m.esgotar(id);
		for (const id of conferidas?.sumiu ?? []) m.esquecer(id);
		if (!v.parcial && v.pontos.length < 400) {
			for (const tipo of ["bau", "estacao"] as const) {
				for (const l of m.todos(tipo, v.dimensao)) {
					// O que ele mesmo anotou que saiu dali ainda vai ser contado à equipe.
					if (l.esgotado) continue;
					if (pedacos.has(`${Math.floor(l.x / 16)},${Math.floor(l.z / 16)}`) && !vistos.has(`${l.x},${l.y},${l.z}`)) m.esquecer(l.id);
				}
			}
		}
		const grupos = new Map<string, { tipo: "mob" | "perigo"; chave: string; x: number; y: number; z: number; n: number }>();
		for (const e of vivos) {
			const g = `${e.tipo}:${Math.floor(e.x / 32)},${Math.floor(e.z / 32)}`;
			const atual = grupos.get(g);
			if (atual) atual.n++;
			else grupos.set(g, { tipo: e.especie === "hostile" ? "perigo" : "mob", chave: e.tipo, x: e.x, y: e.y, z: e.z, n: 1 });
		}
		for (const [celula, g] of grupos) {
			m.lembrar({ tipo: g.tipo, chave: g.chave, dimensao: v.dimensao, x: g.x, y: g.y, z: g.z, quantidade: g.n, origem, celula: celula.split(":")[1]! });
		}
	});
	return v;
}
