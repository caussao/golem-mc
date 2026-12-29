import assert from "node:assert/strict";
import { test } from "node:test";
import { type BlocoDoProjeto, type Elemento, gerar, type Projeto, validar } from "../src/index.ts";

const tocha: Elemento = { tipo: "luz", x: 3, y: 3, z: 5 };
const casa = (...mais: Elemento[]): Projeto => gerar({
	nome: "t", estilo: "t", paleta: {},
	elementos: [
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: 7, profundidade: 7, bloco: "oak_planks" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 7, profundidade: 7, altura: 3, bloco: "oak_planks" },
		{ tipo: "porta", x: 3, y: 1, z: 0, bloco: "oak_door" },
		{ tipo: "telhado", forma: "plano", x: 0, y: 4, z: 0, largura: 7, profundidade: 7, beiral: 0, bloco: "oak_slab" },
		...mais,
	],
});
/** Tira, troca ou acrescenta blocos num projeto pronto, como viria de um arquivo. */
const mexer = (p: Projeto, tirar: (b: BlocoDoProjeto) => boolean, ...por: BlocoDoProjeto[]): Projeto => ({ ...p, blocos: [...p.blocos.filter((b) => !tirar(b)), ...por] });
const aqui = (x: number, y: number, z: number) => (b: BlocoDoProjeto) => b.x === x && b.y === y && b.z === z;
const nada = () => false;
/** O defeito esperado, e só ele. */
const so = (p: Projeto, e: RegExp) => { const r = validar(p); assert.equal(r.length, 1, r.join(" | ")); assert.match(r[0]!, e); };

test("casa certa não tem problemas", () => assert.deepEqual(validar(casa(tocha)), []));

test("telhado e parede com furo", () => {
	so(mexer(casa(tocha), aqui(3, 4, 3)), /telhado está aberto em \(3, 3, 3\)/);
	so(mexer(casa(tocha), aqui(0, 2, 3)), /aberto para fora em \(1, 2, 3\)/);
	// Vidraça, cerca e porta fecham.
	for (const estado of ["glass_pane", "oak_fence"]) assert.deepEqual(validar(mexer(casa(tocha), aqui(0, 2, 3), { x: 0, y: 2, z: 3, estado })), []);
	assert.match(validar(mexer(casa(tocha), (b) => b.estado.startsWith("oak_door"))).join(), /aberto para fora/);
});

test("escuro", () => {
	so(casa(), /falta luz em 25 lugares/);
	so(casa({ tipo: "movel", x: 1, y: 1, z: 1, bloco: "furnace", rumo: "south" }), /falta luz/);
	// A divisória inteira segura a luz; com passagem, ela chega.
	const parede: Elemento = { tipo: "divisoria", x: 1, y: 1, z: 3, eixo: "x", comprimento: 5, altura: 3, bloco: "oak_planks" };
	assert.match(validar(casa(tocha, parede)).join(" | "), /falta luz.*/);
	assert.deepEqual(validar(casa(tocha, parede, { tipo: "vazio", x: 3, y: 1, z: 3, largura: 1, altura: 2, profundidade: 1 })), []);
});

test("cômodo sem ligação", () => {
	const parede: Elemento = { tipo: "divisoria", x: 1, y: 1, z: 3, eixo: "x", comprimento: 5, altura: 3, bloco: "oak_planks" };
	so(casa(tocha, { tipo: "luz", x: 3, y: 3, z: 1 }, parede), /cômodo em \(1, 1, 4\)/);
	assert.deepEqual(validar(casa(tocha, { tipo: "luz", x: 5, y: 3, z: 1 }, parede, { tipo: "porta", x: 3, y: 1, z: 3, bloco: "oak_door" })), []);
	// Passagem de 1 de altura não serve.
	so(casa(tocha, { tipo: "luz", x: 5, y: 3, z: 1 }, parede, { tipo: "vazio", x: 3, y: 1, z: 3, largura: 1, altura: 1, profundidade: 1 }), /cômodo/);
});

test("andar de cima só com escada que se consegue subir", () => {
	const alta = (...mais: Elemento[]) => gerar({ nome: "t", estilo: "t", paleta: {}, elementos: [
		{ tipo: "piso", x: 0, y: 0, z: 0, largura: 7, profundidade: 9, bloco: "oak_planks" },
		{ tipo: "paredes", x: 0, y: 1, z: 0, largura: 7, profundidade: 9, altura: 7, bloco: "oak_planks" },
		{ tipo: "piso", x: 1, y: 4, z: 1, largura: 5, profundidade: 7, bloco: "oak_planks" },
		{ tipo: "telhado", forma: "plano", x: 0, y: 8, z: 0, largura: 7, profundidade: 9, beiral: 0, bloco: "oak_slab" },
		{ tipo: "porta", x: 3, y: 1, z: 0, bloco: "oak_door" }, { tipo: "luz", x: 5, y: 3, z: 4 }, { tipo: "luz", x: 5, y: 7, z: 4 }, ...mais,
	] });
	so(alta(), /cômodo em/);
	assert.deepEqual(validar(alta({ tipo: "escada", x: 1, y: 1, z: 2, altura: 4, rumo: "south", bloco: "oak_planks" })), []);
	// Faltando dois degraus, o pulo não alcança.
	so(alta({ tipo: "escada", x: 1, y: 1, z: 2, altura: 2, rumo: "south", bloco: "oak_planks" }), /cômodo em/);
	// Escada de mão que para antes do piso não chega lá.
	so(alta({ tipo: "escada", x: 1, y: 1, z: 7, altura: 2, rumo: "south", bloco: "ladder" }), /cômodo em/);
});

test("entrada tapada ou alta demais", () => {
	assert.match(validar(casa(tocha, { tipo: "bloco", x: 2, y: 1, z: -2, largura: 3, altura: 3, profundidade: 2, bloco: "stone" })).join(), /chegar a pé na entrada/);
	const alta = casa(tocha, { tipo: "bloco", x: 2, y: 1, z: -2, largura: 3, bloco: "oak_fence" }, { tipo: "bloco", x: 2, y: 1, z: -1, bloco: "oak_fence" }, { tipo: "bloco", x: 4, y: 1, z: -1, bloco: "oak_fence" });
	assert.match(validar(alta).join(), /chegar a pé na entrada/);
	assert.deepEqual(validar(casa(tocha, { tipo: "bloco", x: 0, y: 1, z: -2, largura: 7, bloco: "oak_slab" })), []);
});

test("bloco no ar e bloco que só encosta em móvel", () => {
	assert.match(validar(mexer(casa(tocha), nada, { x: 3, y: 6, z: 3, estado: "stone" })).join(), /fora do tamanho/);
	const p = casa(tocha, { tipo: "bloco", x: 0, y: 5, z: 0, bloco: "stone", altura: 3 });
	so(mexer(p, nada, { x: 3, y: 7, z: 3, estado: "stone" }), /sem apoio em \(3, 7, 3\)/);
	so(casa(tocha, { tipo: "movel", x: 3, y: 1, z: 3, bloco: "barrel", rumo: "north" }, { tipo: "bloco", x: 3, y: 2, z: 3, bloco: "oak_planks" }), /sem apoio em \(3, 2, 3\)/);
	// O de baixo é pendurado no de cima: quem ergue chega nele antes de ter onde clicar.
	so(casa(tocha, { tipo: "bloco", x: 3, y: 3, z: 3, bloco: "oak_planks" }), /sem apoio em \(3, 3, 3\)/);
	assert.deepEqual(validar(casa({ tipo: "bloco", x: 3, y: 3, z: 3, bloco: "lantern[hanging=true]" })), []);
});

test("tocha, escada de mão, porta e cama sem suporte", () => {
	const p = casa(tocha);
	assert.match(validar(mexer(p, nada, { x: 3, y: 2, z: 3, estado: "wall_torch[facing=north]" })).join(), /tocha sem parede atrás em \(3, 2, 3\)/);
	assert.match(validar(mexer(p, nada, { x: 3, y: 2, z: 3, estado: "torch" })).join(), /tocha sem bloco embaixo/);
	assert.match(validar(mexer(p, nada, { x: 3, y: 1, z: 3, estado: "ladder[facing=north]" })).join(), /escada de mão sem parede atrás/);
	assert.match(validar(mexer(p, aqui(3, 2, 0), { x: 3, y: 2, z: 0, estado: "oak_planks" })).join(), /porta sem uma das metades/);
	assert.match(validar(mexer(p, aqui(3, 0, 0), { x: 3, y: 0, z: 0, estado: "oak_slab[type=bottom]" })).join(), /porta sem chão firme/);
	assert.match(validar(mexer(p, nada, { x: 2, y: 1, z: 2, estado: "white_bed[facing=east,part=foot]" })).join(), /cama sem uma das metades/);
});

test("bloco que cai e bloco que ninguém consegue", () => {
	const p = casa(tocha);
	so(mexer(p, aqui(3, 4, 3), { x: 3, y: 4, z: 3, estado: "sand" }), /sand cai por não ter nada embaixo em \(3, 4, 3\)/);
	assert.deepEqual(validar(mexer(p, aqui(0, 2, 0), { x: 0, y: 2, z: 0, estado: "gravel" })), []);
	for (const id of ["bedrock", "barrier", "command_block"]) so(mexer(p, aqui(0, 2, 0), { x: 0, y: 2, z: 0, estado: id }), new RegExp(`${id} não se consegue`));
});

test("dois blocos na mesma célula e obra vazia", () => {
	const p = casa(tocha);
	so(mexer(p, nada, { x: 0, y: 0, z: 0, estado: "stone" }), /mesma célula/);
	assert.equal(validar({ ...p, blocos: [] }).length, 1);
});
