import assert from "node:assert/strict";
import { test } from "node:test";
import type { Janela } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { executarPasso } from "../src/executar.ts";
import { meusBaus, tirarDoBau } from "../src/guardar.ts";
import { itensLivres, prometidos } from "../src/promessas.ts";
import { MundoFalso } from "./mundo-falso.ts";

const BAU = { x: 2, y: 64, z: 2 };
/** Dois Golems com o mesmo quadro de reservas e a mesma ideia do que há no baú. */
function vila(lembrado: number, deVerdade: number) {
	const reservas = new Map<string, string>(), baus = { tem: deVerdade };
	const golem = (nome: string) => {
		const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, () => 63);
		w.mundo.set("2,64,2", "chest");
		const memoria = new Memoria(":memory:"), ctx = { ...w.contexto(), memoria };
		memoria.guardar("meus", ["2,64,2"]);
		memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...BAU, dados: { itens: { oak_planks: lembrado }, livres: 20 } });
		ctx.equipe = {
			nome, terras: [],
			pegar: (k) => (reservas.has(k) && reservas.get(k) !== nome ? false : (reservas.set(k, nome), true)),
			soltar: (k) => void (reservas.get(k) === nome && reservas.delete(k)), soltarTodas: () => {},
			alheias: () => new Map([...reservas].filter(([, de]) => de !== nome)),
		};
		let aberta = false;
		Object.assign(ctx.corpo, {
			abrir: async () => { aberta = true; }, fechar: async () => { aberta = false; },
			janela: async () => ({ aberta, tipo: "generic_9x3", tamanho: aberta ? 27 : 0, itens: aberta && baus.tem > 0 ? [{ espaco: 0, item: "oak_planks", quantidade: baus.tem }] : [] }) as unknown as Janela,
			clicar: async () => { w.dar([["oak_planks", baus.tem]]); baus.tem = 0; return ctx.corpo.janela(); },
		});
		const livres = () => itensLivres(meusBaus(ctx, "overworld")[0]!, prometidos(ctx, "overworld")).get("oak_planks") ?? 0;
		return { ctx, w, livres, memoria };
	};
	return { a: golem("Ana"), b: golem("Beto"), reservas };
}

test("quem sai para o baú diz o que vai tirar, e o colega não conta com aquilo", async () => {
	const { a, b, reservas } = vila(16, 16);
	assert.equal(b.livres(), 16);
	let durante = -1, dele = -1;
	const ir = a.ctx.corpo.abrir;
	a.ctx.corpo.abrir = async (p) => { durante = b.livres(); dele = a.livres(); return ir(p); };
	await tirarDoBau(a.ctx, BAU, "oak_planks", 16);
	assert.equal(durante, 0, "o colega viu as tábuas como livres");
	assert.equal(dele, 16, "para ele mesmo elas ainda estão lá");
	assert.deepEqual([...reservas.keys()], [], "a promessa acaba com a viagem");
	for (const g of [a, b]) g.memoria.fechar();
});

test("o colega levou antes: ele refaz a conta em vez de dar a tarefa por falhada", async () => {
	const { a, b } = vila(16, 0);
	await executarPasso(a.ctx, { tipo: "bau", bau: "2,64,2", item: "oak_planks", quantidade: 16 });
	assert.match(a.ctx.diario.join("\n"), /só tinha 0 de 16 oak_planks: refaço a conta/);
	assert.equal(a.livres(), 0, "agora ele sabe que não há");
	for (const g of [a, b]) g.memoria.fechar();
});
