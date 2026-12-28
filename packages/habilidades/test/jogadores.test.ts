import assert from "node:assert/strict";
import { test } from "node:test";
import type { Corpo, Pilha } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { ContextoVivo, Interrompida } from "../src/contexto.ts";
import { entregar, paraEntregar, proximoGesto, seguir } from "../src/jogadores.ts";

const ANA = { nome: "Ana", uuid: "AAAA" };

/** Mochila e um jogador ao lado: o bastante para entregar e seguir sem o jogo. */
function mundo(pilhas: Pilha[], distancia = 3) {
	let mao: Pilha | undefined;
	const m = { largados: 0, toques: 0, paradas: 0, distancia };
	const no = (espaco: number) => pilhas.find((p) => p.espaco === espaco);
	const tirar = (p: Pilha, n: number) => {
		p.quantidade -= n;
		if (p.quantidade === 0) pilhas.splice(pilhas.indexOf(p), 1);
	};
	const corpo = {
		inventario: async () => pilhas.map((p) => ({ ...p })),
		estado: async () => ({ x: 0, y: 64, z: 0, dimensao: "overworld", vida: 20 }),
		entidades: async (_: number, especies: string[]) => (especies[0] === "player" ? [{ uuid: "aaaa", tipo: "player", x: m.distancia, y: 64, z: 0, distancia: m.distancia }] : []),
		navegacao: async () => ({ ativa: true }),
		ir: async () => true, olhar: async () => {}, fechar: async () => {}, parar: async () => { m.paradas++; },
		largar: async (espaco: number, um: boolean) => {
			const p = no(espaco)!;
			const n = um ? 1 : p.quantidade;
			tirar(p, n);
			m.largados += n;
			m.toques++;
		},
		clicar: async (espaco: number, _: string, botao = 0) => {
			// Sem janela, a barra fica nos espaços 36 a 44.
			const s = espaco >= 36 ? espaco - 36 : espaco;
			const p = no(s);
			m.toques++;
			if (mao) {
				assert.equal(p, undefined, "soltou em cima de outra pilha");
				pilhas.push({ ...mao, espaco: s });
				mao = undefined;
			} else {
				const n = botao === 1 ? Math.ceil(p!.quantidade / 2) : p!.quantidade;
				mao = { ...p!, quantidade: n };
				tirar(p!, n);
			}
		},
	} as unknown as Corpo;
	const memoria = new Memoria(":memory:");
	const ctx = new ContextoVivo({ corpo, memoria, jogo: undefined as never, registrar: () => {} });
	return { ctx, m, memoria, pilhas };
}

test("entrega a quantidade exata, partindo a pilha em vez de jogar um por um", async () => {
	for (const n of [1, 5, 37, 63, 64, 100]) {
		const { ctx, m, memoria, pilhas } = mundo([{ espaco: 2, item: "iron_ingot", quantidade: 64 }, { espaco: 20, item: "iron_ingot", quantidade: 64 }, { espaco: 0, item: "dirt", quantidade: 9 }]);
		assert.equal(await entregar(ctx, ANA, "iron_ingot", n), n);
		assert.equal(m.largados, n);
		assert.equal(pilhas.filter((p) => p.item === "iron_ingot").reduce((s, p) => s + p.quantidade, 0), 128 - n);
		assert.ok(m.toques <= 20, `${m.toques} gestos para ${n}`);
		memoria.fechar();
	}
});

test("interrompida no meio, conta o que já saiu", async () => {
	const { ctx, m, memoria } = mundo([{ espaco: 0, item: "coal", quantidade: 64 }, { espaco: 1, item: "coal", quantidade: 64 }]);
	const entregando = entregar(ctx, ANA, "coal", 127);
	while (m.largados === 0) await new Promise((ok) => setTimeout(ok, 5));
	ctx.interromper("parado");
	const foi = await entregando;
	assert.equal(foi, m.largados);
	assert.ok(foi < 127);
	memoria.fechar();
});

test("sem nada para entregar, explica", async () => {
	const { ctx, memoria } = mundo([]);
	await assert.rejects(entregar(ctx, ANA, "diamond", 1), /não tenho diamond/);
	memoria.fechar();
});

test("com a mochila cheia, solta um por um", () => {
	const pilha = { espaco: 1, item: "coal", quantidade: 64 };
	assert.equal(proximoGesto([pilha], 40, false)?.gesto, "um");
	assert.equal(proximoGesto([pilha], 40, true)?.gesto, "partir");
	assert.equal(proximoGesto([pilha], 2, true)?.gesto, "um");
	assert.equal(proximoGesto([pilha], 70, true)?.gesto, "pilha");
	assert.equal(proximoGesto([], 3, true), undefined);
});

test("a ferramenta quase quebrada não vai se houver melhor", () => {
	const gasta = { espaco: 1, item: "iron_pickaxe", quantidade: 1, desgaste: 245, resistencia: 250 };
	const boa = { espaco: 9, item: "iron_pickaxe", quantidade: 1, desgaste: 10, resistencia: 250 };
	assert.deepEqual(paraEntregar([gasta, boa], "iron_pickaxe", false), [boa, gasta]);
	assert.deepEqual(paraEntregar([gasta, boa], "iron_pickaxe", true), [boa]);
	assert.deepEqual(paraEntregar([gasta], "iron_pickaxe", true), [gasta]);
	assert.deepEqual(proximoGesto([boa, gasta], 1, true), { gesto: "pilha", pilha: boa });
});

test("seguir solta o corpo logo que mandam parar", async () => {
	const { ctx, m, memoria } = mundo([], 10);
	const seguindo = seguir(ctx, ANA);
	await new Promise((ok) => setTimeout(ok, 400));
	const pediu = Date.now();
	ctx.interromper("parado");
	await assert.rejects(seguindo, Interrompida);
	assert.ok(Date.now() - pediu < 500);
	assert.ok(m.paradas > 0);
	memoria.fechar();
});
