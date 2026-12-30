import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOGO, emLetras, escreverGuardada, gerar, lerGuardada, pastaDe, type Planta, problemasNovos, validar } from "../src/index.ts";

const de = (id: string) => CATALOGO.find((c) => c.id === id)!;
const mudanca = (elementos: Planta["elementos"]): Planta => ({ nome: "x", estilo: "rustico", paleta: {}, elementos } as Planta);

test("catálogo: cada construção tem a sua pasta, e a maioria já tem a frase que um Golem entende", () => {
	assert.equal(new Set(CATALOGO.map((c) => c.id)).size, CATALOGO.length);
	for (const c of CATALOGO) assert.equal(pastaDe(c.id), c.id);
	assert.equal(pastaDe("../Chalé do Zé!"), "chale-do-ze");
	assert.ok(de("chale").planta && !de("dragao").planta);
});

test("por cima de uma obra pronta: o que não foi citado fica igual, e a entrada acompanha", () => {
	const dorm = de("dormitorio").projeto();
	const com = gerar(mudanca([{ tipo: "bloco", x: -2, y: 0, z: 0, bloco: "stone_bricks", largura: 2, altura: 3 }] as Planta["elementos"]), { base: dorm });
	assert.equal(com.blocos.length, dorm.blocos.length + 6);
	assert.deepEqual(com.entrada, { ...dorm.entrada, x: dorm.entrada.x + 2 });
	const velhos = new Set(com.blocos.map((b) => `${b.x - 2} ${b.y} ${b.z} ${b.estado}`));
	assert.ok(dorm.blocos.every((b) => velhos.has(`${b.x} ${b.y} ${b.z} ${b.estado}`)));
	assert.deepEqual(validar(com), []);
});

test("mudar uma maluca: os defeitos de antes não contam, os novos sim", () => {
	const antes = de("navio-voador").projeto();
	assert.ok(validar(antes).length > 0);
	assert.deepEqual(problemasNovos(antes, antes), []);
	const solto = gerar(mudanca([{ tipo: "bloco", x: 0, y: 40, z: 0, bloco: "stone" }] as Planta["elementos"]), { base: antes });
	assert.match(problemasNovos(solto, antes).join(), /sem apoio/);
});

test("trocar muda a cor de tudo de uma vez, e cada escada continua virada para o mesmo lado", () => {
	const antes = de("chale").projeto(), caixa = { x: 0, y: 0, z: 0, largura: 40, profundidade: 40, altura: 40 };
	const com = gerar(mudanca([{ tipo: "trocar", ...caixa, de: "dark_oak_stairs", para: "cobblestone_stairs" }]), { base: antes });
	assert.deepEqual(com.blocos.map((b) => b.estado), antes.blocos.map((b) => b.estado.replace("dark_oak_stairs", "cobblestone_stairs")));
	assert.throws(() => gerar(mudanca([{ tipo: "trocar", ...caixa, de: "gold_block", para: "stone" }]), { base: antes }), /não há gold_block/);
});

test("trocar a cor de uma desenhada bloco a bloco não acusa o que já era assim", () => {
	for (const c of CATALOGO.filter((x) => !x.planta)) {
		const antes = c.projeto(), cor = antes.blocos.map((b) => b.estado).find((e) => /^\w+(_planks|_terracotta|_concrete|_wool|_bricks)$/.test(e));
		if (!cor) continue;
		const com = gerar(mudanca([{ tipo: "trocar", x: -9, y: 0, z: -9, largura: 199, profundidade: 199, altura: 199, de: cor, para: "blue_wool" }]), { base: antes });
		assert.deepEqual(problemasNovos(com, antes), [], c.id);
	}
});

test("sem ser casa: um muro não precisa de porta", () => {
	const muro = mudanca([{ tipo: "bloco", x: 0, y: 0, z: 0, bloco: "stone_bricks", largura: 7, altura: 3 }] as Planta["elementos"]);
	assert.throws(() => gerar(muro), /falta a porta/);
	assert.deepEqual(validar(gerar(muro, { livre: true })), []);
});

test("guardar e abrir devolve a mesma construção", () => {
	const chale = { projeto: de("chale").projeto(), planta: de("chale").planta!() };
	assert.deepEqual(lerGuardada(escreverGuardada(chale)), chale);
	const dragao = { projeto: de("dragao").projeto() };
	const texto = escreverGuardada(dragao);
	assert.deepEqual(lerGuardada(texto).projeto.blocos, dragao.projeto.blocos);
	assert.ok(texto.length < 200_000);
	assert.throws(() => lerGuardada('{"tipos":[],"blocos":[],"vazios":[]}'), /estragado/);
});

test("em letras: cabe no pedido e as medidas batem", () => {
	const p = de("dragao").projeto(), l = emLetras(p);
	assert.ok(JSON.stringify(l).length < 60_000);
	assert.deepEqual(l.tamanho, { x: p.tamanho.x, altura: p.tamanho.y, z: p.tamanho.z });
	const c = l.camadas[0]!;
	assert.deepEqual([c.y, c.linhas.length, c.linhas[0]!.length], [0, p.tamanho.z, p.tamanho.x]);
	const b = p.blocos.find((x) => x.y === 0)!;
	assert.equal(l.legenda[c.linhas[b.z]![b.x]!], b.estado.split("[")[0]);
});
