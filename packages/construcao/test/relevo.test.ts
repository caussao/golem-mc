import assert from "node:assert/strict";
import { test } from "node:test";
import { aplainar, type ColunaDoRelevo, type Relevo } from "../src/relevo.ts";

const relevo = (lado: number, y: (x: number, z: number) => number, mais: (x: number, z: number) => Partial<ColunaDoRelevo> = () => ({})): Relevo => ({
	x: 0, z: 0, largura: lado, fundo: lado,
	colunas: Array.from({ length: lado * lado }, (_, i) => ({ y: y(i % lado, Math.floor(i / lado)), ruim: false, arvore: 0, ...mais(i % lado, Math.floor(i / lado)) })),
});
const area = { x: 10, z: 10, largura: 12, fundo: 12 };

/** Como o chão fica depois da obra. */
function depois(r: Relevo, p: ReturnType<typeof aplainar>) {
	const alturas = r.colunas.map((c) => c.y);
	for (const b of p.projeto.blocos) alturas[(b.z + p.origem.z) * r.largura + b.x + p.origem.x] = b.y + p.origem.y;
	return (x: number, z: number) => alturas[z * r.largura + x]!;
}

test("a área fica numa altura só, com degraus de um bloco em volta", () => {
	const r = relevo(32, (x) => 64 + Math.floor(x / 4));
	const p = aplainar("terreno", area, r, "dirt");
	const chao = depois(r, p);
	for (let z = 10; z < 22; z++) for (let x = 10; x < 22; x++) assert.equal(chao(x, z), p.y);
	for (let x = 5; x < 27; x++) assert.ok(Math.abs(chao(x, 15) - chao(x - 1, 15)) <= 1, `degrau em ${x}`);
	assert.ok(p.corte > 0 && p.aterro > 0);
});

test("escolhe a altura em que o que sai do morro enche o buraco", () => {
	// Um buraco grande em volta de um morro pequeno: na altura do meio faltaria terra.
	const r = relevo(32, (x) => (x < 12 ? 72 : x < 19 ? 66 : 60));
	const p = aplainar("terreno", area, r, "dirt");
	assert.ok(p.corte >= p.aterro * 0.8, `tira ${p.corte} e põe ${p.aterro}`);
	const chao = depois(r, p);
	for (let x = 10; x < 22; x++) assert.equal(chao(x, 15), p.y);
});

test("chão já plano não dá trabalho nenhum", () => {
	const p = aplainar("terreno", area, relevo(32, () => 64), "dirt");
	assert.deepEqual([p.corte, p.aterro, p.ficam, p.y], [0, 0, 0, 64]);
	assert.deepEqual(p.alicerce, []);
});

test("a árvore do morro sai inteira, e não só o pé dela", () => {
	const r = relevo(32, (x, z) => (x === 15 && z === 15 ? 70 : 64), (x, z) => (x === 15 && z === 15 ? { arvore: 6 } : {}));
	const p = aplainar("terreno", area, r, "dirt");
	const topo = Math.max(...p.projeto.vazios.filter((v) => v.x + p.origem.x === 15 && v.z + p.origem.z === 15).map((v) => v.y + p.origem.y));
	assert.ok(topo >= 76, `limpa até ${topo}`);
});

test("água fica como está e é contada; em terreno de pedra o chão que há serve", () => {
	const r = relevo(32, (x) => (x === 12 ? 62 : 64), (x) => (x < 11 ? { ruim: true, agua: true } : {}));
	const p = aplainar("terreno", area, r);
	assert.equal(p.ficam, 12);
	assert.equal(p.projeto.blocos.length, 0);
	assert.ok(p.alicerce.some((a) => a.x + p.origem.x === 12 && a.y + p.origem.y === 63));
	assert.ok(!p.alicerce.some((a) => a.x + p.origem.x < 11 && a.x + p.origem.x >= 10));
});
