/** Quatro camas antes da primeira noite: o que cada um carrega conta para todos, e a ovelha vale mais enquanto falta cama. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Entidade, Pos } from "@golem/corpo";
import { Memoria, Quadro } from "@golem/memoria";
import { andaAte, camaQueDa, colegasSemCama, contarCamas, faltamCamas, laParaJuntar } from "../src/camas.ts";
import type { Contexto } from "../src/contexto.ts";
import { Elos } from "../src/equipe.ts";
import { cacar } from "../src/minerar.ts";
import { Oportunidades } from "../src/oportunidade.ts";
import { planoDeComida } from "../src/passeios.ts";
import { MundoFalso } from "./mundo-falso.ts";

const AQUI = { x: 0, y: 64, z: 0, dimensao: "overworld" };

/** Uma equipe de verdade em torno de um quadro só. `trocar`: todos leem o que os outros contaram. */
function equipe(nomes: readonly string[], fazer: (cs: (Contexto & { m: MundoFalso })[], trocar: () => void) => Promise<void> | void) {
	const pasta = mkdtempSync(join(tmpdir(), "golem-camas-"));
	const quadros = nomes.map((n) => new Quadro(join(pasta, "q.db"), n));
	const cs = quadros.map((q) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
		const elos = new Elos(q);
		elos.estou(AQUI);
		return { ...m.contexto(), memoria: new Memoria(":memory:"), equipe: elos, m } as unknown as Contexto & { m: MundoFalso };
	});
	const trocar = () => { for (let i = 0; i < 2; i++) for (const c of cs) (c.equipe as Elos).pulsar(c, 0); };
	return Promise.resolve(fazer(cs, trocar)).finally(() => {
		for (const c of cs) c.memoria.fechar();
		for (const q of quadros) q.fechar();
		rmSync(pasta, { recursive: true, force: true });
	});
}
const tem = (o: Record<string, number>) => new Map(Object.entries(o));

test("a lã e as camas dos colegas contam no que falta, e só três da mesma cor fazem uma cama", () => equipe(["Ana", "Bia", "Caio", "Duda"], ([a, b, c, d], trocar) => {
	trocar();
	assert.equal(faltamCamas(a!), 4, "ninguém disse nada: falta para todos");
	contarCamas(a!, tem({ white_wool: 2, gray_wool: 2 }));
	contarCamas(b!, tem({ white_wool: 7 }));
	contarCamas(c!, tem({ brown_bed: 1 }));
	d!.memoria.guardar("cama", AQUI);
	contarCamas(d!, tem({}));
	trocar();
	for (const x of [a!, b!, c!, d!]) assert.equal(faltamCamas(x), 0, "a Bia tem lã para duas");
	assert.equal(colegasSemCama(b!), 1, "a Ana tem quatro lãs, mas de duas cores");
	contarCamas(b!, tem({ white_wool: 3 }));
	trocar();
	assert.equal(faltamCamas(a!), 1);
	const bau = { x: 5, y: 64, z: 5 };
	a!.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, dados: { itens: { white_wool: 3 } } });
	a!.memoria.guardar("meus", ["5,64,5"]);
	assert.equal(faltamCamas(a!), 0, "a lã do baú é da equipe");
	assert.equal(camaQueDa(a!, tem({ gray_wool: 3, white_wool: 2 })), "gray_bed");
	assert.equal(camaQueDa(a!, tem({ gray_wool: 2, white_wool: 2 })), undefined);
}));

test("lã repartida: perto da noite, quem tem uma parte das três a leva ao estoque, se ainda chega antes de escurecer", () => equipe(["Ana", "Bia"], async ([a, b], trocar) => {
	bichos(a!, []);
	const bau = { x: 5, y: 64, z: 5 };
	for (const c of [a!, b!]) {
		c.memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", ...bau, dados: { itens: { white_wool: 1, white_bed: 1 } } });
		c.memoria.guardar("meus", ["5,64,5"]);
		c.memoria.guardar("estoque da equipe", [bau]);
	}
	const falta = (min: number) => a!.memoria.guardar("amanheceu", Date.now() - (10.5 - min) * 60_000);
	const olhar = () => new Oportunidades(a!, { pode: () => true }).ver();
	a!.m.dar([["white_wool", 1]]);
	contarCamas(a!, tem({ white_wool: 1 }));
	trocar();
	falta(3);
	assert.equal(await olhar(), false, "duas não fazem cama");
	contarCamas(b!, tem({ white_wool: 1 }));
	trocar();
	assert.equal(laParaJuntar(a!, "overworld", false), "white_wool");
	assert.equal(await olhar(), true);
	falta(6);
	assert.equal(await olhar(), false, "ainda é cedo");
	falta(0.01);
	assert.equal(await olhar(), false, "não chega antes da noite");
	falta(3);
	contarCamas(b!, tem({ white_wool: 1, white_bed: 1 }));
	trocar();
	assert.equal(await olhar(), false, "já há cama para as duas");
}));

test("o caminho de volta conta o /tp até o colega que está ao lado dos baús", () => equipe(["Ana", "Bia"], ([a], trocar) => {
	trocar();
	const longe = { x: 300, y: 64, z: 0, dimensao: "overworld" }, bau = { x: 10, y: 64, z: 0 };
	assert.equal(andaAte(a!, longe, bau), 10);
	assert.equal(andaAte(a!, { ...longe, x: 100 }, bau), 90, "de perto ele anda");
	assert.equal(andaAte({ ...a!, comandos: { kill: false, tp: false, incerto: false } }, longe, bau), 290);
}));

test("sozinho, nada disso existe", () => {
	const ctx = { ...new MundoFalso({ x: 0.5, y: 64, z: 0.5 }).contexto(), memoria: new Memoria(":memory:") };
	contarCamas(ctx, tem({ white_wool: 9 }));
	assert.equal(faltamCamas(ctx), 0);
	assert.equal(camaQueDa(ctx, tem({ white_wool: 9 })), undefined);
	ctx.memoria.fechar();
});

const bichos = (c: Contexto, vivos: Partial<Entidade>[]) => Object.assign(c.corpo, {
	varrer: async () => ({ dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }),
	entidades: async (raio: number, tipos: readonly string[] = []) => vivos.map((v, i) => ({ uuid: `v${i}`, y: 64, z: 0.5, especie: "passive", distancia: v.x ?? 0, ...v }) as Entidade)
		.filter((v) => v.distancia <= raio && (tipos.length === 0 || tipos.includes(v.especie))),
});

test("quem passa a trinta e cinco blocos de uma ovelha a pega, enquanto falta cama a alguém", () => equipe(["Ana", "Bia"], async ([a, b], trocar) => {
	bichos(a!, [{ tipo: "sheep", x: 35 }]);
	trocar();
	const olhar = () => new Oportunidades(a!, { pode: () => true }).ver();
	assert.equal(await olhar(), true);
	a!.memoria.guardar("amanheceu", Date.now() - 15 * 60_000);
	assert.equal(await olhar(), false, "à noite, não");
	a!.memoria.guardar("amanheceu", Date.now());
	a!.memoria.guardar("cama", AQUI);
	assert.equal(await olhar(), true, "a dele está pronta, a da Bia não");
	contarCamas(b!, tem({ white_wool: 3 }));
	trocar();
	assert.equal(await olhar(), false, "ninguém mais precisa");
	bichos(a!, [{ tipo: "cow", x: 5 }]);
	a!.m.dar([["beef", 5]]);
	assert.equal(await olhar(), true, "com todos servidos, a vaca no caminho vale");
	contarCamas(b!, tem({}));
	trocar();
	assert.equal(await olhar(), false, "faltando cama, ele já tem o que comer e passa reto");
}));

test("atrás de comida, a ovelha um pouco mais longe ganha da vaca, até todos terem cama", () => equipe(["Ana", "Bia"], async ([a, b], trocar) => {
	bichos(a!, [{ tipo: "cow", x: 10 }, { tipo: "sheep", x: 35 }]);
	trocar();
	const pede = async () => JSON.stringify(await planoDeComida(a!));
	assert.match(await pede(), /cooked_mutton/);
	a!.memoria.guardar("cama", AQUI);
	contarCamas(a!, tem({}));
	contarCamas(b!, tem({ white_bed: 1 }));
	trocar();
	assert.match(await pede(), /cooked_beef/);
}));

test("dois no mesmo rebanho: a ovelha que um persegue o outro deixa, e pega outra", () => equipe(["Ana", "Bia"], async ([a, b], trocar) => {
	trocar();
	const vivas = new Set(["v0", "v1"]), bateu: string[] = [];
	let junto = false;
	for (const c of [a!, b!]) {
		bichos(c, [{ tipo: "sheep", x: 2.5 }, { tipo: "sheep", x: 2.6 }]);
		const todas = await c.corpo.entidades(64);
		Object.assign(c.corpo, {
			entidades: async () => todas.filter((x) => vivas.has(x.uuid)),
			atacar: async (u: string) => {
				// No meio da caçada da Ana, a Bia começa a dela.
				if (c === a && !junto) { junto = true; await cacar(b!, "white_wool", 1, ["sheep"]).catch(() => undefined); }
				bateu.push(`${c === a ? "Ana" : "Bia"} ${u}`);
				vivas.delete(u);
				c.m.dar([["white_wool", 1]]);
				return true;
			},
		});
	}
	await cacar(a!, "white_wool", 1, ["sheep"]);
	assert.deepEqual(bateu.slice(0, 2), ["Bia v1", "Ana v0"]);
}));

test("faltando duas camas, com dois ferros faz a tesoura até para duas lãs, e leva do rebanho a lã de todos", () => equipe(["Ana", "Bia", "Caio", "Duda"], async ([a], trocar) => {
	trocar();
	const { m } = a!;
	const receita = { id: "shears", onde: "mesa", resultado: "shears", quantidade: 1, largura: 2, grade: [null, ["iron_ingot"], ["iron_ingot"], null], cabeNoInventario: true };
	Object.assign(a!, { jogo: { classeDe: () => undefined, receitasDe: (i: string) => (i === "shears" ? [receita] : []) } });
	m.dar([["iron_ingot", 2], ["white_wool", 1]]);
	const comLa = new Set(Array.from({ length: 8 }, (_, i) => `v${i}`));
	let mortes = 0, grade = 0;
	bichos(a!, [...comLa].map(() => ({ tipo: "sheep", x: 2.5 })));
	Object.assign(a!.corpo, {
		fechar: async () => {}, janela: async () => ({ aberta: false, tipo: "", tamanho: 0, itens: [] }),
		clicar: async () => { if (++grade === 1) m.dar([["iron_ingot", -2], ["shears", 1]]); return { aberta: false, tipo: "", tamanho: 0, itens: [] }; },
		usarNaEntidade: async (u: string) => { if (comLa.delete(u)) m.dar([["white_wool", 2]]); return true; },
		atacar: async (u: string) => { mortes++; comLa.delete(u); m.dar([["white_wool", 1]]); return true; },
	});
	await cacar(a!, "white_wool", 2, ["sheep"]);
	assert.equal(mortes, 0);
	assert.ok(m.itens.get("white_wool")! >= 12, `${m.itens.get("white_wool")} lãs para quatro camas`);
}));
