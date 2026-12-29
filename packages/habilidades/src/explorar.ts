import { type Contexto, Falha, noPlano, SemSaida, texto } from "./contexto.ts";
import { alturaEm, irPara } from "./mover.ts";
import { observar } from "./observar.ts";

const CASA = 48;

/** Anda até a região menos conhecida ao redor, preferindo seguir em frente, e memoriza o que vê. */
export async function explorar(ctx: Contexto): Promise<void> {
	const e = await ctx.corpo.estado();
	const chave = `explorado:${e.dimensao}`;
	const visitas = ctx.memoria.guardado<Record<string, number>>(chave) ?? {};
	const rumo = ctx.memoria.guardado<number>("rumo") ?? Math.random() * Math.PI * 2;
	const casa = (x: number, z: number) => `${Math.floor(x / CASA)},${Math.floor(z / CASA)}`;
	visitas[casa(e.x, e.z)] = (visitas[casa(e.x, e.z)] ?? 0) + 1;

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
