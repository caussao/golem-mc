import type { Varredura } from "@golem/corpo";
import type { NovoLugar } from "@golem/memoria";
import { type Contexto, debaixoDagua } from "./contexto.ts";
import { lembrarSuperficie } from "./mover.ts";

const MINERIOS = ["iron", "coal", "copper", "gold", "diamond", "redstone", "lapis", "emerald"].flatMap((m) => [`${m}_ore`, `deepslate_${m}_ore`]);
/** A ponte só conta minérios e troncos sozinha. O resto precisa ser pedido pelo nome. */
const PROCURADOS = [...MINERIOS, "sugar_cane", "pumpkin", "melon", "sweet_berry_bush", "bamboo", "clay", "bell"];
const LIMITE = 500;
const ESTACOES = new Set(["crafting_table", "furnace", "blast_furnace", "smoker", "smithing_table", "stonecutter", "anvil", "enchanting_table"]);
const ESTRUTURAS: Readonly<Record<string, string>> = {
	bell: "vila", spawner: "masmorra", trial_spawner: "camara_de_desafio", nether_portal: "portal_do_nether", end_portal_frame: "fortaleza",
};

/** Olha em volta e atualiza a memória. Não usa IA nem para a tarefa em andamento. */
export async function observar(ctx: Contexto, raio = 5): Promise<Varredura> {
	const v = await ctx.corpo.varrer(raio, PROCURADOS, LIMITE);
	const vivos = await ctx.corpo.entidades(48, ["passive", "hostile"]);
	const m = ctx.memoria;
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
					origem: onde.length > 0 && !onde.some((a) => a.exposto) ? "raio-x" : "visto",
					dados: { blocos: onde.slice(0, 6).map((a) => [a.x, a.y, a.z]), agua: debaixoDagua(v.dimensao, p) },
				});
			}
			// Lembrava de algo aqui e não está mais: alguém minerou. Fica marcado para não voltar à toa.
			for (const antigo of m.naCelula(v.dimensao, "recurso", celula)) {
				if (antigo.esgotado || contagem.has(antigo.chave)) continue;
				const contado = antigo.chave.endsWith("_log") || antigo.chave.endsWith("_ore");
				if (contado || !truncado) m.esgotar(antigo.id);
			}
		}
		const vistos = new Set<string>();
		for (const p of v.pontos) {
			const l: Omit<NovoLugar, "tipo" | "chave"> = { dimensao: v.dimensao, x: p.x, y: p.y, z: p.z };
			vistos.add(`${p.x},${p.y},${p.z}`);
			if (ESTACOES.has(p.id) || p.id.endsWith("_bed")) m.lembrar({ ...l, tipo: "estacao", chave: p.id.endsWith("_bed") ? "bed" : p.id });
			else if (p.recipiente) m.lembrar({ ...l, tipo: "bau", chave: p.id });
			if (p.id === "spawner") m.lembrar({ ...l, tipo: "perigo", chave: "spawner" });
			const estrutura = ESTRUTURAS[p.id];
			if (estrutura) m.lembrar({ ...l, tipo: "estrutura", chave: estrutura, celula: `${Math.floor(p.x / 64)},${Math.floor(p.z / 64)}` });
		}
		for (const a of v.achados) {
			if (a.id === "bell") m.lembrar({ tipo: "estrutura", chave: "vila", dimensao: v.dimensao, x: a.x, y: a.y, z: a.z, celula: `${Math.floor(a.x / 64)},${Math.floor(a.z / 64)}` });
		}
		const pedacos = new Set(v.pedacos.map((p) => `${p.cx},${p.cz}`));
		if (v.pontos.length < 400) {
			for (const tipo of ["bau", "estacao"] as const) {
				for (const l of m.todos(tipo, v.dimensao)) {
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
			m.lembrar({ tipo: g.tipo, chave: g.chave, dimensao: v.dimensao, x: g.x, y: g.y, z: g.z, quantidade: g.n, celula: celula.split(":")[1]! });
		}
	});
	return v;
}
