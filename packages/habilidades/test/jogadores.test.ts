import assert from "node:assert/strict";
import { test } from "node:test";
import type { Corpo, OpcoesIr, Pilha, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { ContextoVivo, Interrompida } from "../src/contexto.ts";
import { chegarPerto, entregar, ondeMirar, paraEntregar, proximoGesto, seguir, verJogador } from "../src/jogadores.ts";

const ANA = { nome: "Ana", uuid: "AAAA" };

/** Mochila e um jogador ao lado: o bastante para entregar e seguir sem o jogo. */
function mundo(pilhas: Pilha[], distancia = 3) {
	let mao: Pilha | undefined;
	const m = { caidos: [] as { uuid: string; x: number; quantidade: number }[], largados: 0, toques: 0, paradas: 0, distancia };
	const no = (espaco: number) => pilhas.find((p) => p.espaco === espaco);
	const tirar = (p: Pilha, n: number) => {
		p.quantidade -= n;
		if (p.quantidade === 0) pilhas.splice(pilhas.indexOf(p), 1);
	};
	const corpo = {
		inventario: async () => pilhas.map((p) => ({ ...p })),
		estado: async () => ({ x: 0, y: 64, z: 0, dimensao: "overworld", vida: 20 }),
		entidades: async (_: number, especies: string[]) => (especies[0] === "player" ? [{ uuid: "aaaa", tipo: "player", x: m.distancia, y: 64, z: 0, distancia: m.distancia }]
			: m.caidos.map((c) => ({ uuid: c.uuid, tipo: "item", x: c.x, y: 64, z: 0, distancia: Math.abs(c.x), item: { id: "coal", quantidade: c.quantidade } }))),
		navegacao: async () => ({ ativa: true }),
		ir: async () => true, selecionar: async () => {}, teclas: async () => {}, olhar: async () => {}, fechar: async () => {}, parar: async () => { m.paradas++; },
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

test("acha pelo nome quem está na configuração com outro UUID, e não confunde com outra pessoa", async () => {
	const gente = [{ uuid: "real-bia", tipo: "player", nome: "Bia" }, { uuid: "real-caio", tipo: "player", nome: "Caio" }];
	let leituras = 0;
	const corpo = { entidades: async () => gente, nomesAVista: async () => { leituras++; return gente; } } as unknown as Corpo;
	assert.equal((await verJogador(corpo, { nome: "Bia", uuid: "errado-bia" }, 64))?.uuid, "real-bia");
	assert.equal((await verJogador(corpo, { nome: "Bia", uuid: "errado-bia" }, 64))?.uuid, "real-bia");
	assert.equal(leituras, 1, "depois de achar, não lê os nomes de novo");
	assert.equal(await verJogador(corpo, { nome: "Duda", uuid: "errado-duda" }, 64), undefined);
});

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

test("o que rolou para longe e ele não conseguiu buscar não conta como entregue", async () => {
	const { ctx, m, memoria } = mundo([{ espaco: 0, item: "coal", quantidade: 5 }]);
	const corpo = ctx.corpo as unknown as Record<string, unknown>;
	const largar = corpo["largar"] as (e: number, um: boolean) => Promise<void>;
	corpo["largar"] = async (e: number, um: boolean) => { await largar(e, um); m.caidos.push({ uuid: "c", x: -1.5, quantidade: 5 }); };
	corpo["ir"] = async () => false;
	await assert.rejects(entregar(ctx, ANA, "coal", 5), /não chegou a Ana/);
	memoria.fechar();
});

test("se alguém pega o que caiu antes dele, conta como entregue e não joga de novo", async () => {
	const { ctx, m, memoria } = mundo([{ espaco: 0, item: "coal", quantidade: 10 }]);
	const corpo = ctx.corpo as unknown as Record<string, unknown>;
	const largar = corpo["largar"] as (e: number, um: boolean) => Promise<void>;
	corpo["largar"] = async (e: number, um: boolean) => { await largar(e, um); m.caidos.push({ uuid: `c${m.toques}`, x: 12, quantidade: um ? 1 : 5 }); };
	setTimeout(() => { m.caidos.length = 0; }, 6_500);
	assert.equal(await entregar(ctx, ANA, "coal", 5), 5);
	assert.equal(m.largados, 5);
	memoria.fechar();
});

test("joga nos pés de quem está no mesmo chão, mais alto para quem está acima, e muda se não chegou", () => {
	assert.equal(ondeMirar(0, 2.8, 0), 0.2);
	assert.equal(ondeMirar(-2, 2.8, 0), 0.2);
	assert.equal(ondeMirar(1, 2.4, 0), 1.2);
	assert.equal(ondeMirar(2, 3, 0), 2.6);
	for (const acima of [0, 1, 2]) assert.equal(new Set([0, 1, 2].map((v) => ondeMirar(acima, 2.5, v))).size, 3);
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

test("sem /tp, vai até onde viu o jogador pela última vez, sem mandar comando nenhum", async () => {
	const ditos: string[] = [];
	let eu = { x: 0, y: 64, z: 0 };
	let ana: { x: number; y: number; z: number } | undefined = { x: 20, y: 64, z: 0 };
	const longe = (p: { x: number; z: number }) => Math.hypot(p.x - eu.x, p.z - eu.z);
	const corpo = {
		estado: async () => ({ ...eu, dimensao: "overworld", vida: 20, noChao: true }), inventario: async () => [],
		// Chão liso: antes de andar ele olha se há um buraco à frente.
		blocos: async (ps: { x: number; y: number; z: number }[]) => ps.map((p) => ({ ...p, id: p.y < 64 ? "stone" : "air", estado: "", carregado: true, ar: p.y >= 64, altura: p.y < 64 ? 1 : 0 })),
		// Só a enxerga a até 16 blocos; no primeiro instante ela ainda estava à vista.
		entidades: async () => (ana && (longe(ana) < 16 || eu.x === 0) ? [{ uuid: "aaaa", tipo: "player", ...ana, distancia: longe(ana) }] : []),
		ir: async (p: { x: number; y: number; z: number }, o: { alcance?: number; cavar?: boolean }) => {
			if (o.cavar === false) { ana = { x: 28, y: 64, z: 0 }; eu = { ...eu, x: 1 }; return false; }
			eu = { x: p.x - (o.alcance ?? 0), y: 64, z: p.z };
			return true;
		},
		navegacao: async () => ({ ativa: false, estado: "reached", restante: 0, distancia: 0, movimento: "" }),
		parar: async () => {}, fechar: async () => {}, falar: async (t: string) => void ditos.push(t), selecionar: async () => {},
	} as unknown as Corpo;
	const memoria = new Memoria(":memory:");
	const ctx = new ContextoVivo({ corpo, memoria, jogo: undefined as never, registrar: () => {}, comandos: { kill: false, tp: false } });
	await chegarPerto(ctx, ANA, 3);
	assert.ok(longe(ana!) <= 4, `parou a ${longe(ana!)}`);
	ana = undefined;
	eu = { x: 25, y: 64, z: 0 };
	await assert.rejects(chegarPerto(ctx, ANA, 3), /não vejo Ana daqui/);
	assert.deepEqual(ditos, []);
	memoria.fechar();
});

test("caminhada longa: vai com /tp ao colega mais perto do destino, e só se ele estiver mesmo mais perto", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const { irPara } = await import("../src/mover.ts");
	const ir = async (colegas: { nome: string; dimensao?: string; x: number }[], comandos = { kill: true, tp: true }) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const ctx = m.contexto();
		const ditos: string[] = [];
		const la = colegas.map((c) => ({ dimensao: "overworld", ...c, y: 64, z: 0.5 }));
		const { ir: andar } = ctx.corpo;
		Object.assign(ctx.corpo, {
			falar: async (t: string) => { ditos.push(t); m.eu = { ...la.find((c) => t === `/tp ${c.nome}`)! }; },
			fechar: async () => {},
			// O nome só aparece para quem olha naquela direção.
			nomesAVista: async () => [],
			entidades: async (alcance: number, tipos?: readonly string[]) => (tipos?.[0] !== "player" ? [] : la.map((c) => ({ uuid: `u-${c.nome}`, tipo: "player", x: c.x, y: 64, z: 0.5, distancia: Math.hypot(c.x - m.eu.x, 0.5 - m.eu.z) })).filter((p) => p.distancia <= alcance)),
			ir: async (p: Pos, o: OpcoesIr) => (Math.abs(p.x - m.eu.x) > 60 ? (m.eu = { x: p.x, y: 64, z: p.z }, true) : andar(p, o)),
		});
		Object.assign(ctx, { comandos, equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, alheias: () => new Map(), terras: [], colegas: () => la } });
		await irPara(ctx, { x: 3000, y: 64, z: 0 }, { alcance: 4, prazo: 20 });
		return ditos;
	};
	assert.deepEqual(await ir([{ nome: "Golem2", x: 1200 }, { nome: "Golem4", x: 2950 }]), ["/tp Golem4"]);
	assert.deepEqual(await ir([{ nome: "Golem2", x: -40 }]), [], "ele está mais longe que eu");
	assert.deepEqual(await ir([{ nome: "Golem2", x: 2950, dimensao: "the_nether" }]), []);
	assert.deepEqual(await ir([{ nome: "Golem2", x: 2950 }], { kill: true, tp: false }), [], "o servidor não deixa");
});

test("não vai de /tp para o meio de um bando nem para quem está fugindo; vai ao próximo colega", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const { atalhoPeloColega } = await import("../src/jogadores.ts");
	const { marcarBando } = await import("../src/saqueadores.ts");
	const { Memoria } = await import("@golem/memoria");
	const tentar = async (o: { bando?: number; foge?: string; armadura?: boolean; fundo?: number }) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const memoria = new Memoria(":memory:");
		const ctx = Object.assign(m.contexto(), { memoria });
		const ditos: string[] = [];
		const la = [{ nome: "Golem2", x: 900, y: o.fundo ?? 64 }, { nome: "Golem4", x: 700, y: 64 }].map((c) => ({ dimensao: "overworld", ...c, z: 0.5 }));
		Object.assign(ctx.corpo, {
			vestido: async () => (o.armadura ? ["helmet", "chestplate", "leggings", "boots"].map((x) => `iron_${x}`) : []),
			falar: async (t: string) => { ditos.push(t); }, fechar: async () => {}, parar: async () => {}, nomesAVista: async () => [], entidades: async () => [],
		});
		Object.assign(ctx, { comandos: { kill: true, tp: true }, equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, terras: [], colegas: () => la,
			alheias: () => new Map(o.foge ? [["apuro:x1", o.foge]] : []) } });
		if (o.bando !== undefined) marcarBando(ctx, { x: o.bando, y: 64, z: 20, dimensao: "overworld" });
		await atalhoPeloColega(ctx, { x: 910, y: 64, z: 0 });
		memoria.fechar();
		return ditos;
	};
	assert.deepEqual(await tentar({}), ["/tp Golem2"]);
	assert.deepEqual(await tentar({ bando: 930 }), ["/tp Golem4"], "saqueadores ao lado do primeiro");
	assert.deepEqual(await tentar({ foge: "Golem2" }), ["/tp Golem4"], "o primeiro está fugindo");
	assert.deepEqual(await tentar({ bando: 930, armadura: true }), ["/tp Golem2"]);
	assert.deepEqual(await tentar({ fundo: -20 }), ["/tp Golem4"], "o mais perto está no fundo da mina: a subida custa mais que a caminhada");
	assert.deepEqual(await tentar({ fundo: 58 }), ["/tp Golem2"], "uns degraus não contam");
});

test("o colega de quem ele ia pegar o atalho já tinha ido embora: tenta outro, uma vez só", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const { atalhoPeloColega } = await import("../src/jogadores.ts");
	const tentar = async (deFato: Record<string, number>) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const ctx = m.contexto(), ditos: string[] = [];
		// O quadro ainda mostra os dois perto da ovelha.
		const la = [{ nome: "Golem3", x: 190 }, { nome: "Golem4", x: 170 }].map((c) => ({ dimensao: "overworld", y: 64, z: 0.5, ...c }));
		Object.assign(ctx.corpo, {
			falar: async (t: string) => { ditos.push(t); m.eu = { x: deFato[t.slice(4)]!, y: 64, z: 0.5 }; }, fechar: async () => {}, parar: async () => {}, nomesAVista: async () => [],
			entidades: async () => (ditos.length > 0 ? [{ uuid: ditos.at(-1)!, tipo: "player", especie: "player", distancia: 0.5, ...m.eu }] : []),
		});
		Object.assign(ctx, { comandos: { kill: true, tp: true }, equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, terras: [], alheias: () => new Map(), colegas: () => la } });
		await atalhoPeloColega(ctx, { x: 200, y: 64, z: 0 });
		return ditos;
	};
	assert.deepEqual(await tentar({ Golem3: 190, Golem4: 170 }), ["/tp Golem3"]);
	assert.deepEqual(await tentar({ Golem3: 3, Golem4: 170 }), ["/tp Golem3", "/tp Golem4"]);
	assert.deepEqual(await tentar({ Golem3: 3, Golem4: 5 }), ["/tp Golem3", "/tp Golem4"]);
});

test("preso no fundo da mina: vai de /tp até o colega na superfície e termina o caminho a pé; sem ninguém mais perto, diz que não chega", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const { irPara } = await import("../src/mover.ts");
	const { SemSaida } = await import("../src/contexto.ts");
	const tentar = async (colega: { x: number; y: number }) => {
		const m = new MundoFalso({ x: 0.5, y: 28, z: 0.5 }, () => -100);
		const ctx = m.contexto();
		const ditos: string[] = [];
		Object.assign(ctx.corpo, {
			// Lá embaixo, nenhum trecho dá certo.
			ir: async (p: { x: number; y: number; z: number }) => (m.eu.y < 60 ? false : (m.eu = { x: p.x, y: p.y, z: p.z }, true)),
			falar: async (t: string) => { ditos.push(t); m.eu = { x: colega.x, y: colega.y, z: 0.5 }; }, fechar: async () => {}, parar: async () => {}, nomesAVista: async () => [],
			entidades: async () => (ditos.length > 0 ? [{ uuid: "c", tipo: "player", especie: "player", distancia: 0.5, x: colega.x, y: colega.y, z: 0.5 }] : []),
		});
		Object.assign(ctx, { comandos: { kill: true, tp: true }, equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, terras: [], alheias: () => new Map(), colegas: () => [{ nome: "Golem4", dimensao: "overworld", ...colega, z: 0.5 }] } });
		const erro = await irPara(ctx, { x: 32, y: 64, z: 0 }, { cavar: false }).then(() => undefined, (x: unknown) => x);
		return { ditos, erro, eu: m.eu };
	};
	const saiu = await tentar({ x: 50, y: 64 });
	assert.deepEqual(saiu.ditos, ["/tp Golem4"]);
	assert.equal(saiu.erro, undefined);
	assert.ok(Math.abs(saiu.eu.x - 32) < 3, `${saiu.eu.x}`);
	const fundo = await tentar({ x: 4, y: 28 });
	assert.deepEqual(fundo.ditos, []);
	assert.ok(fundo.erro instanceof SemSaida);
});

test("de noite, longe da cama e sem armadura: vai de /tp até o colega que já está no dormitório; de dia, ou sem colega lá, não", async () => {
	const { MundoFalso } = await import("./mundo-falso.ts");
	const { colegaNaCama } = await import("../src/jogadores.ts");
	const { Memoria } = await import("@golem/memoria");
	const tentar = async (o: { dia?: boolean; colega?: number; perto?: boolean }) => {
		const m = new MundoFalso({ x: o.perto ? 95.5 : 60.5, y: 64, z: 0.5 });
		const memoria = new Memoria(":memory:");
		memoria.guardar("amanheceu", Date.now() - (o.dia ? 60_000 : 13 * 60_000));
		const ctx = Object.assign(m.contexto(), { memoria });
		const ditos: string[] = [];
		Object.assign(ctx.corpo, { vestido: async () => [], falar: async (t: string) => { ditos.push(t); }, fechar: async () => {}, parar: async () => {}, nomesAVista: async () => [], entidades: async () => [] });
		Object.assign(ctx, { comandos: { kill: true, tp: true }, equipe: { pegar: () => true, soltar() {}, soltarTodas() {}, terras: [], alheias: () => new Map(),
			colegas: () => [{ nome: "Golem2", dimensao: "overworld", x: o.colega ?? 102, y: 64, z: 1 }] } });
		await colegaNaCama(ctx, { x: 100, y: 64, z: 0 });
		memoria.fechar();
		return ditos;
	};
	assert.deepEqual(await tentar({}), ["/tp Golem2"]);
	assert.deepEqual([await tentar({ dia: true }), await tentar({ colega: 140 }), await tentar({ perto: true })], [[], [], []]);
});

test("colega em apuros: a recusa vale por uns segundos e o motivo é dito uma vez só, por mais que os reflexos perguntem", async () => {
	const { emApuro } = await import("../src/jogadores.ts");
	const m = mundo([]), ditos: string[] = [];
	let consultas = 0, apuro = true;
	const ctx = Object.assign(m.ctx, { registrar: (t: string) => { ditos.push(t); }, equipe: { alheias: () => { consultas++; return new Map(apuro ? [["apuro:x", "Bia"]] : []); } } }) as never;
	const { APURO } = await import("../src/sobreviver.ts");
	assert.ok("apuro:x".startsWith(APURO), APURO);
	const bia = { nome: "Bia", x: 9, y: 64, z: 9, dimensao: "overworld", quando: 0 } as never, t = Date.now();
	for (let i = 0; i < 240; i++) assert.equal(emApuro(ctx, bia, "overworld", t + i * 250), true);
	assert.equal(ditos.length, 1, ditos.join("\n"));
	assert.ok(consultas <= 12, `${consultas} consultas em um minuto`);
	apuro = false;
	assert.equal(emApuro(ctx, bia, "overworld", t + 70_000), false, "passado o apuro, pode ir");
	m.memoria.fechar();
});

test("um /tp curto também conta: quem estava a dez blocos e caiu colado no colega chegou", async () => {
	const { teleportar } = await import("../src/jogadores.ts");
	const m = mundo([]), eu = { x: 0, y: 64, z: 0 };
	Object.assign(m.ctx.corpo, {
		estado: async () => ({ ...eu, dimensao: "overworld", vida: 20 }), nomesAVista: async () => [],
		entidades: async () => [{ uuid: "real", tipo: "player", x: 10, y: 64, z: 0.1, distancia: Math.abs(10 - eu.x) }],
		falar: async () => { eu.x = 10; }, ir: async () => false,
	});
	assert.equal(await teleportar(m.ctx, { nome: "Beto", uuid: "nome:beto" }), true);
	m.memoria.fechar();
});
