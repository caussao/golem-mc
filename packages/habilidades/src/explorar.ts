import { type Contexto, Falha, noPlano, SemSaida, texto } from "./contexto.ts";
import { alturaEm, irPara } from "./mover.ts";
import { observar } from "./observar.ts";

const CASA = 48;

/** Onde cada madeira costuma crescer. */
const MATAS: Readonly<Record<string, readonly string[]>> = {
	cherry: ["cherry_grove"], birch: ["birch_forest", "old_growth_birch_forest", "forest"], oak: ["forest", "flower_forest", "wooded_badlands"],
	spruce: ["taiga", "snowy_taiga", "old_growth_pine_taiga", "old_growth_spruce_taiga", "grove", "windswept_forest"],
	jungle: ["jungle", "sparse_jungle", "bamboo_jungle"], acacia: ["savanna", "savanna_plateau", "windswept_savanna"],
	dark_oak: ["dark_forest"], pale_oak: ["pale_garden"], mangrove: ["mangrove_swamp"],
};
/** A areia não é anotada bloco por bloco: um deserto encheria a memória. Pelo bioma ele sabe onde procurar. */
const PRAIAS = ["beach", "snowy_beach", "desert", "river"];
export const matasDe = (blocos: readonly string[]) => blocos.flatMap((b) => (b === "sand" ? PRAIAS : MATAS[/^(\w+)_log$/.exec(b)?.[1] ?? ""] ?? []));

/** Anda até a região menos conhecida ao redor, preferindo seguir em frente, e memoriza o que vê. */
export async function explorar(ctx: Contexto, biomas: readonly string[] = []): Promise<void> {
	const e = await ctx.corpo.estado();
	const chave = `explorado:${e.dimensao}`;
	const visitas = ctx.memoria.guardado<Record<string, number>>(chave) ?? {};
	const rumo = ctx.memoria.guardado<number>("rumo") ?? Math.random() * Math.PI * 2;
	const casa = (x: number, z: number) => `${Math.floor(x / CASA)},${Math.floor(z / CASA)}`;
	visitas[casa(e.x, e.z)] = (visitas[casa(e.x, e.z)] ?? 0) + 1;

	// Um pedaço ainda não visitado da mata certa vale mais que qualquer direção nova.
	const [mata] = biomas.length === 0 ? [] : ctx.memoria.buscar({ tipo: "bioma", chaves: [...biomas], perto: e, limite: 1, aceitar: (l) => !visitas[casa(l.x, l.z)] && noPlano(l, e) < 400 });
	if (mata) {
		ctx.registrar(`procurando em ${mata.chave}, em ${texto(mata)}`);
		visitas[casa(mata.x, mata.z)] = 1;
		ctx.memoria.guardar(chave, visitas);
		await irPara(ctx, mata, { alcance: 14, prazo: 60 + noPlano(mata, e) }).catch((f) => { if (!(f instanceof Falha)) throw f; });
		if (noPlano(await ctx.corpo.estado(), e) > 10) return void await observar(ctx, 6);
	}

	const opcoes = Array.from({ length: 12 }, (_, i) => {
		const a = (i * Math.PI) / 6;
		const p = { x: e.x + Math.cos(a) * 56, z: e.z + Math.sin(a) * 56 };
		const agua = ctx.memoria.buscar({ tipo: "bioma", chaves: ["ocean", "deep_ocean", "cold_ocean", "lukewarm_ocean", "warm_ocean", "deep_cold_ocean"], perto: { ...p, y: 64, dimensao: e.dimensao }, limite: 1, raio: 40 }).length;
		return { a, p, nota: (visitas[casa(p.x, p.z)] ?? 0) * 2 + (1 - Math.cos(a - rumo)) + agua * 2.5 + Math.random() * 0.2 };
	}).sort((x, y) => x.nota - y.nota);

	for (const o of opcoes.slice(0, 3)) {
		const destino = { ...o.p, y: alturaEm(e.dimensao, o.p) ?? Math.max(e.y, 64) };
		ctx.registrar(`explorando na direção de ${texto(destino)}`);
		ctx.memoria.guardar("rumo", o.a);
		try {
			await irPara(ctx, destino, { alcance: 12, prazo: 90 });
		} catch (x) {
			if (!(x instanceof Falha)) throw x;
		}
		visitas[casa(o.p.x, o.p.z)] = (visitas[casa(o.p.x, o.p.z)] ?? 0) + 1;
		ctx.memoria.guardar(chave, visitas);
		if (noPlano(await ctx.corpo.estado(), e) > 16) {
			await observar(ctx, 6);
			return;
		}
	}
	// Nem uma direção deu certo: quem chamou decide o que fazer.
	throw new SemSaida(`não consegui sair de ${texto(e)} para explorar`);
}
