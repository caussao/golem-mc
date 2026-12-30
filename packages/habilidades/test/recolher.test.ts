import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Entidade, Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import type { Cerca } from "../src/cercas.ts";
import { type Contexto, Morreu } from "../src/contexto.ts";
import type { ElosDaEquipe } from "../src/equipe.ts";
import { SEM_BICHO } from "../src/alvos.ts";
import { lembrarSuperficie } from "../src/mover.ts";
import { chocar, ovosPrimeiro } from "../src/ovos.ts";
import { planoDeComida } from "../src/passeios.ts";
import { marcarSemCasal, poupado, reservarBicho } from "../src/poupar.ts";
import { ISCAS, trazer } from "../src/rebanho.ts";
import { MundoFalso } from "./mundo-falso.ts";

const PORTEIRA = "4,64,0";
const cerca: Cerca = { dimensao: "overworld", min: { x: 4, y: 63, z: -3 }, max: { x: 11, y: 67, z: 4 }, porteira: { x: 4, y: 64, z: 0 }, fora: { x: 3, y: 64, z: 0 }, dentro: { x: 5, y: 64, z: 0 } };
const dentro = (p: Pos) => p.x >= 5 && p.x < 11 && p.z >= -2 && p.z < 4;

/** O relógio anda só quando ele espera: sem isto cada espera de sete segundos levaria sete segundos. */
let relogio = Date.now();
mock.method(Date, "now", () => relogio);

/**
 * Um cercado com a porteira para oeste e bichos que fazem como no jogo: seguem a comida até dois blocos e meio dela, e o
 * corpo de quem passa os leva junto.
 */
function cena(tipo: string, bichos: Record<string, Pos>, itens: [string, number][], chao?: (x: number, z: number) => number) {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }, chao);
	for (let x = 4; x <= 11; x++) for (let z = -3; z <= 4; z++) if (x === 4 || x === 11 || z === -3 || z === 4) w.mundo.set(`${x},64,${z}`, "oak_fence");
	w.mundo.set(PORTEIRA, "oak_fence_gate[facing=east,open=false]");
	w.dar(itens);
	const vivos = new Map(Object.entries(bichos)), ditos: string[] = [], onde: Pos[] = [], teclas: object[] = [], itensNoChao: Pos[] = [];
	const memoria = new Memoria(":memory:"), ctx: Contexto = { ...w.contexto(), memoria, registrar: (t: string) => void ditos.push(t), respirar: async (ms = 100) => { relogio += ms; return false; } };
	memoria.guardar("cercas", [cerca]);
	const longe = (p: Pos) => Math.hypot(p.x - w.eu.x, p.y - w.eu.y, p.z - w.eu.z), aberta = () => w.estado(cerca.porteira).includes("open=true");
	const separa = (a: Pos, b: Pos) => a.x < 4.5 !== b.x < 4.5 && (dentro(a) || dentro(b)) && !aberta();
	const { ir, usarEm } = ctx.corpo;
	const segue = (p: Pos) => longe(p) <= 10 && ISCAS[tipo]!.includes(w.barra[w.mao] ?? "") && !separa(p, w.eu);
	const seguir = () => {
		for (const [u, p] of vivos) {
			const d = longe(p);
			if (!segue(p) || d <= 2.5) continue;
			const n = Math.min(0.3, d - 2.5) / d;
			vivos.set(u, { x: p.x + (w.eu.x - p.x) * n, y: w.eu.y, z: p.z + (w.eu.z - p.z) * n });
		}
	};
	Object.assign(ctx.corpo, {
		entidades: async (raio: number, especies: string[] = []) => {
			seguir();
			const e = (uuid: string, t: string, p: Pos, extra = {}) => ({ uuid, tipo: t, especie: "passive", ...p, distancia: longe(p), ...extra }) as Entidade;
			return especies.includes("item") ? itensNoChao.map((p) => e("i", "item", p, { item: { id: tipo === "chicken" ? "feather" : "beef", quantidade: 1 } })) : [...vivos].map(([u, p]) => e(u, tipo, p, { vida: 4 })).filter((x) => x.distancia < raio).sort((a, b) => a.distancia - b.distancia);
		},
		ir: async (p: Pos, o: object) => {
			seguir();
			const de = { ...w.eu }, vinham = [...vivos].filter(([, b]) => segue(b)), foi = await ir(p, o as never), ate = w.eu;
			onde.push({ ...ate });
			// Aqui ele anda de uma vez só: quem o seguia vem junto, e na porteira ainda está passando quando ele chega ao fundo.
			for (const [u, b] of vinham) if (!separa(b, ate) && longe(b) > 2.5) vivos.set(u, !dentro(b) && dentro(ate) ? { ...cerca.dentro, x: ate.x > 7 ? 5.2 : 3.2, z: 0.5 } : { x: ate.x + ((b.x - ate.x) / longe(b)) * 2.5, y: ate.y, z: ate.z + ((b.z - ate.z) / longe(b)) * 2.5 });
			const comprido = Math.hypot(ate.x - de.x, ate.z - de.z);
			if (comprido > 0.1) for (const [u, b] of vivos) {
				const n = ((b.x - de.x) * (ate.x - de.x) + (b.z - de.z) * (ate.z - de.z)) / comprido ** 2;
				if (n <= 0 || n > 1 || Math.hypot(de.x + (ate.x - de.x) * n - b.x, de.z + (ate.z - de.z) * n - b.z) > 0.6) continue;
				const novo = { x: ate.x + ((ate.x - de.x) / comprido) * 0.6, y: b.y, z: ate.z + ((ate.z - de.z) / comprido) * 0.6 };
				if (separa(b, novo)) continue;
				// A cerca segura o empurrão.
				vivos.set(u, dentro(novo) || dentro(b) ? { ...novo, x: Math.min(novo.x, 10.7), z: Math.max(-1.7, Math.min(3.7, novo.z)) } : novo);
			}
			return foi;
		},
		usarEm: async (p: Pos) => {
			if (`${p.x},${p.y},${p.z}` !== PORTEIRA) return usarEm(p);
			w.mundo.set(PORTEIRA, aberta() ? w.estado(p).replace("open=true", "open=false") : w.estado(p).replace("open=false", "open=true"));
		},
		teclas: async (t: object) => void teclas.push(t),
		varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }) as never,
	});
	return { w, ctx, memoria, vivos, ditos, onde, teclas, itensNoChao, aberta };
}

test("a ovelha para logo depois da porteira: ele fecha atrás dela e sai sem empurrá-la de volta para fora", async () => {
	const c = cena("sheep", { a: { x: 0.5, y: 64, z: 3.5 } }, [["wheat", 9]]);
	const ficaram = await trazer(c.ctx, cerca, "sheep");
	assert.deepEqual(ficaram.map((x) => x.uuid), ["a"], c.ditos.join("\n"));
	assert.ok(dentro(c.vivos.get("a")!), JSON.stringify(c.vivos.get("a")));
	assert.deepEqual([dentro(c.w.eu), c.aberta()], [false, false], "ele saiu, e a porteira está fechada");
	assert.equal(c.ditos.at(-1), "1 sheep no cercado");
});

test("a ovelha se afasta quando ele já entrou: ele vai buscá-la, em vez de esperar lá dentro por quem não vem", async () => {
	const c = cena("sheep", { a: { x: 0.5, y: 64, z: 3.5 } }, [["wheat", 9]]), { ir } = c.ctx.corpo;
	let fugiu = false;
	c.ctx.corpo.ir = async (p, o) => {
		const foi = await ir(p, o);
		if (!fugiu && dentro(c.w.eu)) {
			fugiu = true;
			c.vivos.set("a", { x: -14.5, y: 64, z: 0.5 });
		}
		return foi;
	};
	await trazer(c.ctx, cerca, "sheep");
	assert.ok(fugiu && dentro(c.vivos.get("a")!), `${JSON.stringify(c.vivos.get("a"))} ${c.ditos.join("\n")}`);
});

test("a que morreu à porta não some calada: ele diz onde estava e o que ficou no chão", async () => {
	const c = cena("chicken", { a: { x: 0.5, y: 64, z: 3.5 } }, [["wheat_seeds", 9]]);
	const { usarEm } = c.ctx.corpo;
	c.ctx.corpo.usarEm = async (p) => { c.vivos.delete("a"); c.itensNoChao.push({ x: 2.5, y: 64, z: 0.5 }); return usarEm(p); };
	await trazer(c.ctx, cerca, "chicken");
	assert.match(c.ditos.at(-1)!, /^0 chicken no cercado: o que eu trazia \(a\) morreu: há feather no chão\. Estava em \(\d+ 64 \d+\), a \d\.\d blocos da porteira$/);
});

test("duas vacas lembradas já não estão lá: dali ele segue para a próxima, sem voltar ao cercado a cada uma", async () => {
	const c = cena("cow", { a: { x: 190.5, y: 64, z: 0.5 } }, [["wheat", 9]]);
	for (const x of [70, 130, 190]) c.memoria.lembrar({ tipo: "mob", chave: "cow", dimensao: "overworld", x, y: 64, z: 0 });
	await trazer(c.ctx, cerca, "cow").catch((x) => c.ditos.push((x as Error).message));
	assert.deepEqual(c.ditos.filter((d) => d.startsWith("achei")), ["achei cow em (70 64 0)", "achei cow em (130 64 0)", "achei cow em (190 64 0)"], c.ditos.join("\n"));
	assert.ok(c.ditos.some((d) => /^cow a \d+ blocos daqui e 67 do cercado/.test(d)), c.ditos.join("\n"));
	const ida = c.onde.findIndex((p) => p.x > 160);
	assert.ok(c.onde.slice(c.onde.findIndex((p) => p.x > 50), ida).every((p) => p.x > 30), "entre uma e outra ele não voltou para perto do cercado");
	assert.ok(dentro(c.vivos.get("a")!), "e trouxe a que havia");
});

test("conduzindo rente a um precipício ele vai agachado", async () => {
	const c = cena("cow", { a: { x: -18.5, y: 84, z: 0.5 } }, [["wheat", 9]], (x) => (x <= -15 ? 83 : 63));
	c.w.eu = { x: -15.5, y: 84, z: 0.5 };
	c.ctx.corpo.ir = async () => false;
	await trazer(c.ctx, cerca, "cow").catch(() => {});
	assert.ok(c.teclas.some((t) => (t as { agachar?: boolean }).agachar), "a um passo da quina, já parte devagar");
});

/** A equipe vista por um: o que os outros reservaram. */
const equipe = (dos: Map<string, string>, eu: string): ElosDaEquipe => ({
	nome: eu, terras: [], soltarTodas: () => {}, soltar: (k) => void (dos.get(k) === eu && dos.delete(k)),
	pegar: (k) => { if ((dos.get(k) ?? eu) !== eu) return false; dos.set(k, eu); return true; },
	alheias: () => new Map([...dos].filter(([, de]) => de !== eu)),
});

test("quem caça comida poupa a galinha que um colega conduz e as que estão perto de um cercado ainda sem casal", async () => {
	const c = cena("chicken", { a: { x: -9.5, y: 64, z: 0.5 }, b: { x: -14.5, y: 64, z: 0.5 } }, []), dos = new Map<string, string>();
	const criador: Contexto = { ...c.ctx, memoria: new Memoria(":memory:"), equipe: equipe(dos, "Golem") }, cacador: Contexto = { ...c.ctx, equipe: equipe(dos, "Golem3") };
	c.memoria.guardar("cercas", []);
	assert.match((await planoDeComida(cacador)).como, /^caçar chicken em \(-10 /);
	assert.ok(reservarBicho(criador, "a"));
	assert.match((await planoDeComida(cacador)).como, /^caçar chicken em \(-15 /, "a outra serve");
	marcarSemCasal(criador, "chicken", "overworld", cerca.fora, true);
	assert.equal((await planoDeComida(cacador)).como, "procurar comida");
	const poupa = poupado(cacador, "overworld");
	assert.equal(poupa({ uuid: "z", tipo: "cow", x: -9, y: 64, z: 0 }), false, "de outra espécie, não");
	assert.equal(poupa({ uuid: "b", tipo: "chicken", x: -14, y: 64, z: 0 }, true), false, "com fome, ele come a que ninguém conduz");
	marcarSemCasal(criador, "chicken", "overworld", cerca.fora, false);
	assert.match((await planoDeComida(cacador)).como, /^caçar chicken em \(-15 /, "com o casal lá dentro, volta a ser caça");
});

test("ovos: joga de dentro com a porteira fechada, conta os pintinhos e não deixa nenhum sair", async () => {
	const c = cena("chicken", {}, [["egg", 12], ["wheat_seeds", 4]]);
	let jogados = 0;
	c.ctx.corpo.usar = async () => {
		if (c.w.barra[c.w.mao] !== "egg") return;
		assert.ok(dentro(c.w.eu) && !c.aberta() && dentro(c.w.mira), "de dentro, fechada e para dentro");
		c.w.dar([["egg", -1]]);
		if (++jogados % 4 === 0) c.vivos.set(`p${jogados}`, { ...c.w.mira, y: 64 });
	};
	assert.equal(await chocar(c.ctx, cerca, 2), 2);
	assert.deepEqual([jogados, c.w.itens.get("egg")], [8, 4], "com dois lá dentro, guarda o resto");
	assert.equal(c.ditos.at(-1), "joguei 8 ovos no cercado: nasceram 2 pintinhos, e há 2 lá dentro");
	assert.equal([...c.vivos.values()].filter(dentro).length, 2);
	assert.equal(dentro(c.w.eu), false);
});

test("galinha a mais de 120 blocos: os ovos vêm primeiro; mais perto, vai buscá-la", async () => {
	const c = cena("chicken", {}, [["egg", 3]]);
	assert.equal(await ovosPrimeiro(c.ctx, cerca), true, "sem saber de nenhuma");
	c.memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", x: 150, y: 64, z: 0 });
	assert.equal(await ovosPrimeiro(c.ctx, cerca), true);
	c.memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", x: -80, y: 64, z: 0 });
	assert.equal(await ovosPrimeiro(c.ctx, cerca), false);
});

// ---- que bicho vale a viagem ----

const lembrada = (c: ReturnType<typeof cena>, tipo: string, x: number, y = 64) => c.memoria.lembrar({ tipo: "mob", chave: tipo, dimensao: "overworld", x, y, z: 0 });
/** Só interessa aonde ele vai: ninguém chega a ver bicho nenhum. */
const aondeVai = async (c: ReturnType<typeof cena>, tipo: string, ctx = c.ctx) => {
	const de = c.ditos.length;
	await trazer(ctx, cerca, tipo).catch((x) => c.ditos.push(`parou: ${(x as Error).message}`));
	return c.ditos.slice(de).filter((d) => /^(?:achei|parou|procurando|deixo)/.test(d));
};

test("a galinha que está numa caverna não é alvo: ele vai à que está no campo, mesmo mais longe", async () => {
	const c = cena("chicken", {}, [["wheat_seeds", 9]]);
	lembrarSuperficie("overworld", 5, 0, 72);
	lembrada(c, "chicken", 85, 41);
	lembrada(c, "chicken", 130);
	assert.equal((await aondeVai(c, "chicken"))[0], "achei chicken em (130 64 0)", c.ditos.join("\n"));
});

test("galinha a mais de duzentos blocos do cercado: não vai, e larga a espécie com um motivo que o chefe entende", async () => {
	const c = cena("chicken", {}, [["wheat_seeds", 9]]);
	lembrada(c, "chicken", 262);
	const foi = await aondeVai(c, "chicken");
	assert.ok(!foi.some((d) => d.startsWith("achei")), foi.join("\n"));
	assert.ok(foi.at(-1)!.includes(SEM_BICHO), foi.join("\n"));
	assert.ok(c.onde.every((p) => Math.abs(p.x) < 215), "nem passou perto");
});

test("morreu a caminho da galinha: renascido, deixa aquela e os arredores e escolhe outra", async () => {
	const c = cena("chicken", {}, [["wheat_seeds", 9]]), { ir } = c.ctx.corpo;
	lembrada(c, "chicken", -110);
	lembrada(c, "chicken", -140);
	lembrada(c, "chicken", 150);
	c.ctx.corpo.ir = async () => {
		c.memoria.lembrar({ tipo: "acontecimento", chave: "morte", dimensao: "overworld", x: -60, y: 64, z: 0, celula: `${relogio}` });
		throw new Morreu("morri");
	};
	assert.deepEqual((await aondeVai(c, "chicken")).filter((d) => d.startsWith("achei")), ["achei chicken em (-110 64 0)"]);
	c.ctx.corpo.ir = ir;
	relogio += 5_000;
	const foi = await aondeVai(c, "chicken");
	assert.deepEqual(foi.slice(0, 2), ["deixo chicken em (-110 64 0): morri indo para lá", "achei chicken em (150 64 0)"], foi.join("\n"));
});

test("galinha com dois zumbis em volta não é alvo", async () => {
	const c = cena("chicken", { a: { x: -20.5, y: 64, z: 0.5 } }, [["wheat_seeds", 9]]), { entidades } = c.ctx.corpo;
	const bando = [0, 3].map((z) => ({ uuid: `z${z}`, tipo: "zombie", especie: "hostile", x: -24, y: 64, z, distancia: 24 }) as Entidade);
	c.ctx.corpo.entidades = async (r, q = []) => (q.includes("hostile") ? (r >= 24 ? bando : []) : entidades(r, q));
	await aondeVai(c, "chicken");
	assert.ok(!c.ditos.some((d) => d.startsWith("atraindo")), c.ditos.join("\n"));
	c.ctx.corpo.entidades = entidades;
	c.w.eu = { x: 0.5, y: 64, z: 0.5 };
	c.vivos.set("a", { x: -20.5, y: 64, z: 0.5 });
	await aondeVai(c, "chicken");
	assert.ok(dentro(c.vivos.get("a")!), `sem eles, vai buscá-la: ${JSON.stringify(c.vivos.get("a"))} ${c.ditos.join("\n")}`);
});

test("um procurou vaca e não achou: o outro não refaz a volta pelos mesmos lugares, e vai aonde alguém viu um rebanho", async () => {
	const c = cena("cow", {}, [["wheat", 9]]), dos = new Map<string, string>(), mapa = c.memoria.mapa;
	const um: Contexto = { ...c.ctx, equipe: { ...equipe(dos, "Golem2"), mapa } }, outra = new Memoria(":memory:"), outro: Contexto = { ...c.ctx, memoria: outra, equipe: { ...equipe(dos, "Golem4"), mapa } };
	outra.guardar("cercas", [cerca]);
	const primeiro = (await aondeVai(c, "cow", um)).filter((d) => d.startsWith("procurando"));
	assert.ok(primeiro.length > 0 && primeiro.length <= 4, primeiro.join("\n"));
	c.w.eu = { x: 0.5, y: 64, z: 0.5 };
	const lugares = (ds: string[]) => ds.map((d) => /\((-?\d+) \S+ (-?\d+)\)/.exec(d)!.slice(1).map(Number) as [number, number]);
	const segundo = (await aondeVai(c, "cow", outro)).filter((d) => d.startsWith("procurando"));
	for (const [x, z] of lugares(segundo)) assert.ok(lugares(primeiro).every(([a, b]) => Math.hypot(a - x, b - z) > 40), `${primeiro.join("\n")}\n--\n${segundo.join("\n")}`);
	mapa.anotarBichos("overworld", { x: -130, z: 60 }, 40, [{ especie: "cow", x: -130, y: 64, z: 60, n: 4 }]);
	c.w.eu = { x: 0.5, y: 64, z: 0.5 };
	assert.match((await aondeVai(c, "cow", outro)).find((d) => d.startsWith("procurando"))!, /^procurando cow em \(-1[23]\d 64 [56]\d\)/, c.ditos.join("\n"));
});

test("a vaca que não ganha terreno rumo ao cercado é largada em pouco mais de um minuto", async () => {
	const c = cena("cow", { a: { x: -120.5, y: 64, z: 0.5 } }, [["wheat", 9]]), { ir } = c.ctx.corpo;
	c.w.eu = { x: -118.5, y: 64, z: 0.5 };
	// O caminho o leva em voltas ao pé de um barranco.
	let n = 0;
	c.ctx.corpo.ir = async (p, o) => (p.x > -110 ? ir({ x: -118.5, y: 64, z: ++n % 2 ? 3.5 : 0.5 }, o) : ir(p, o));
	const de = relogio;
	let largou = 0;
	const ctx: Contexto = { ...c.ctx, registrar: (d) => { c.ditos.push(d); if (/não vem daqui/.test(d)) largou ||= relogio - de; } };
	await aondeVai(c, "cow", ctx);
	assert.ok(largou > 0 && largou < 100_000, `${largou} ms\n${c.ditos.join("\n")}`);
});

test("ninguém sabe de galinha: um procura, e nem ele nem os colegas dão mais um passo até alguém ver uma", async () => {
	const c = cena("chicken", {}, [["wheat_seeds", 9]]), dos = new Map<string, string>(), ctxs = ["Golem", "Golem2", "Golem4"].map((n, i): Contexto => {
		const memoria = i === 0 ? c.memoria : new Memoria(":memory:");
		memoria.guardar("cercas", [cerca]);
		return { ...c.ctx, memoria, equipe: { ...equipe(dos, n), mapa: c.memoria.mapa } };
	});
	assert.ok((await aondeVai(c, "chicken", ctxs[0])).some((d) => d.startsWith("procurando")));
	c.w.eu = { x: 0.5, y: 64, z: 0.5 };
	const passos = c.onde.length;
	for (const ctx of ctxs) assert.match((await aondeVai(c, "chicken", ctx)).join("\n"), new RegExp(`^parou: já se procurou há pouco: não há chicken ${SEM_BICHO}$`));
	assert.equal(c.onde.length, passos, "não saíram do lugar");
	ctxs[1]!.memoria.lembrar({ tipo: "mob", chave: "chicken", dimensao: "overworld", x: -90, y: 64, z: 0 });
	assert.equal((await aondeVai(c, "chicken", ctxs[1]))[0], "achei chicken em (-90 64 0)");
});
