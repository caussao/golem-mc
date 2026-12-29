import type { Passo } from "@golem/planejador";
import { type Contexto, Falha } from "./contexto.ts";
import { compactarNeve, fabricar, fundir } from "./fabricar.ts";
import { tirarDoBau } from "./guardar.ts";
import { abrirEspaco } from "./inventario.ts";
import { juntarMudas } from "./bosque.ts";
import { juntarSementes } from "./lavoura.ts";
import { cacar, coletar } from "./minerar.ts";

export function descrever(p: Passo): string {
	switch (p.tipo) {
		case "bau": return `pegar ${p.quantidade} ${p.item} no baú`;
		case "coletar": return `coletar ${p.quantidade} ${p.item}`;
		case "cacar": return `caçar para ${p.quantidade} ${p.item}`;
		case "fabricar": return `fabricar ${p.vezes * p.receita.quantidade} ${p.receita.resultado}`;
		case "fundir": return `fundir ${p.vezes} ${p.entrada}`;
	}
}

/** Um passo do plano vira ação no jogo. Só termina bem depois de conferir o resultado. */
export async function executarPasso(ctx: Contexto, p: Passo): Promise<void> {
	await compactarNeve(ctx).catch((x: unknown) => { if (!(x instanceof Falha)) throw x; });
	// Com a mochila cheia, a bancada, a fornalha e o baú não têm onde entregar.
	if (p.tipo === "bau") await abrirEspaco(ctx, 3, [p.item]);
	else if (p.tipo === "fundir") await abrirEspaco(ctx, 2, [p.entrada, p.combustivel]);
	else if (p.tipo === "fabricar") await abrirEspaco(ctx, 2, p.escolha.filter((i) => i !== null));
	switch (p.tipo) {
		case "bau": {
			const [x, y, z] = p.bau.split(",").map(Number) as [number, number, number];
			return tirarDoBau(ctx, { x, y, z }, p.item, p.quantidade);
		}
		case "coletar": return p.item === "wheat_seeds" ? juntarSementes(ctx, p.quantidade) : p.item.endsWith("_sapling") ? juntarMudas(ctx, p.item, p.quantidade) : coletar(ctx, p.item, p.quantidade, p.blocos);
		case "cacar": return cacar(ctx, p.item, p.quantidade, p.mobs);
		case "fabricar": return fabricar(ctx, p);
		case "fundir": return fundir(ctx, p);
	}
}
