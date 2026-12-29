import type { Obra, Projeto } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { avancarObra, escolherTerreno } from "../src/index.ts";
import type { MundoFalso } from "./mundo-falso.ts";

/** Faz a obra inteira no mundo de papel, dando o material que ele pedir. */
export async function erguer(m: MundoFalso, projeto: Projeto, voltas = 60, comeco?: Pos) {
	const ctx = m.contexto();
	const t = await escolherTerreno(ctx, projeto, m.eu);
	/** De que célula da obra ele parte quando o terreno já está limpo e o material, na mão. */
	let largada = comeco && { x: t.origem.x + comeco.x + 0.5, y: t.origem.y + comeco.y, z: t.origem.z + comeco.z + 0.5 };
	const obra: Obra = { id: 1, dono: "x", nomeDoDono: "Ana", nome: projeto.nome, pedido: {}, fase: "erguendo", desenho: "estilo", perto: m.eu, dimensao: "overworld", ...t };
	let viagens = 0;
	const meios = {
		salvar: () => {},
		avancar: async (pedidos: readonly { item: string; quantidade: number }[]) => {
			const falta = pedidos.map((p) => [p.item, p.quantidade - (m.itens.get(p.item) ?? 0)] as const).filter(([, n]) => n > 0);
			if (falta.length === 0) {
				if (largada && obra.limpo) {
					m.eu = largada;
					largada = undefined;
				}
				return "pronto" as const;
			}
			viagens++;
			m.dar(falta);
			return "andou" as const;
		},
	};
	let r = "";
	for (let i = 0; i < voltas && r !== "pronto"; i++) r = await avancarObra(ctx, obra, meios);
	return { r, obra, viagens, ctx };
}
